import { Inject, Injectable, Optional } from "@nestjs/common";
import { AuditService, projectChain } from "../audit/audit.service";
import { DATABASE, type Database, type InstanceRole } from "../db/database";
import { DRAWING_KINDS, type DrawingKind } from "../projects/drawings";
import { type DrawingChange, type ProjectActor, ProjectsService } from "../projects/projects.service";
import { type DiffEntry, jsonDiff, KEEP_EDITS_DAYS } from "./edits";
import { mergeJson } from "./merge";
import { OTHER_PROJECTS_KIND } from "../projects/other-projects-access";
import {
  POPULATION_IMPORT_PART,
  POPULATION_UPLOAD_PART,
  PopulationLayersService,
} from "../population/layers.service";

/** The person in the web app, acting on what their agents did. */
export interface EditsActor {
  userId: string;
  role: InstanceRole;
  ipHash: string | null;
  requestId: string | null;
}

/** One session of an agent's changes in one project, newest first in the history. */
export interface EditSession {
  sessionId: string;
  projectId: string;
  projectName: string;
  from: string;
  to: string;
  /** The tools the agent changed the project with. */
  tools: string[];
  /** The saved parts changed, with how many saves each. */
  parts: { kind: string; saves: number }[];
  /** True when the session was undone. */
  undone: boolean;
}

/** A part whose saved version is no longer the one the undo or proposal starts from. */
export interface PartConflict {
  kind: string;
  version: number | null;
  savedBy: string | null;
  savedAt: string | null;
  /**
   * For a proposal: the places the agent and the later saves both changed, differently (`stations › id 46 › x`),
   * so its changes cannot be merged onto the saved part; empty when the proposal is too old to merge at all.
   */
  objects?: string[];
}

/** One open proposal with what each of its parts changes against what the project has saved. */
export interface ProposalView {
  id: string;
  connectionId: string;
  clientName: string;
  projectId: string;
  projectName: string;
  createdAt: string;
  updatedAt: string;
  parts: {
    kind: string;
    tools: string[];
    /** True when someone saved the part since the agent started from it. */
    conflict: boolean;
    changes: DiffEntry[];
    totalChanges: number;
  }[];
}

const isKind = (k: string): k is DrawingKind => Object.hasOwn(DRAWING_KINDS, k);

/**
 * What agents changed, with one-click undo, and the proposals of agents that propose their changes
 * (ADR-0035, agent extras). Only the person who connected the agent sees and acts on them, as themselves, with
 * their own role on the project: an undo or an accepted proposal is saved like any change of theirs.
 */
@Injectable()
export class AgentEditsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
    @Optional() private readonly layers?: PopulationLayersService,
  ) {}

  private actor(a: EditsActor): ProjectActor {
    return { userId: a.userId, role: a.role, ipHash: a.ipHash, requestId: a.requestId };
  }

  /**
   * Purpose: the sessions of changes one of the user's connections made in the last KEEP_EDITS_DAYS days,
   * newest first (at most 50). Output: null when the connection is not the user's.
   */
  async history(userId: string, connectionId: string): Promise<EditSession[] | null> {
    const c = await this.db
      .selectFrom("agent.connection")
      .select("id")
      .where("id", "=", connectionId)
      .where("user_id", "=", userId)
      .executeTakeFirst();
    if (!c) return null;
    const rows = await this.db
      .selectFrom("agent.edit as e")
      .innerJoin("project.project as p", "p.id", "e.project_id")
      .select(["e.session_id", "e.project_id", "p.name", "e.kind", "e.tool", "e.at", "e.undone_at"])
      .where("e.connection_id", "=", connectionId)
      .where("e.user_id", "=", userId)
      .where("e.at", ">", new Date(Date.now() - KEEP_EDITS_DAYS * 86_400_000))
      .orderBy("e.id", "desc")
      .limit(2000)
      .execute();
    const sessions = new Map<string, EditSession>();
    for (const r of rows) {
      let s = sessions.get(r.session_id);
      if (!s) {
        if (sessions.size >= 50) continue;
        s = {
          sessionId: r.session_id,
          projectId: r.project_id,
          projectName: r.name,
          from: r.at.toISOString(),
          to: r.at.toISOString(),
          tools: [],
          parts: [],
          undone: r.undone_at !== null,
        };
        sessions.set(r.session_id, s);
      }
      s.from = r.at.toISOString();
      if (!s.tools.includes(r.tool)) s.tools.push(r.tool);
      const part = s.parts.find((x) => x.kind === r.kind);
      if (part) part.saves++;
      else s.parts.push({ kind: r.kind, saves: 1 });
    }
    return [...sessions.values()];
  }

  /**
   * Purpose: undo every change of an agent's session in one go: each part it changed goes back to what it was
   * before the session's first save (a part it saved for the first time is taken away again).
   * Inputs: the person; the session; `force` to undo even parts someone saved since the agent's last save
   * (their later changes to those parts are then lost).
   * Output: null when the session is not one of the person's; else the parts undone, or, without force, the
   * parts saved since by someone else, in which case nothing is undone.
   * Side effects: each part saved as the person's own change (audit `project.drawing_saved`, the change feed),
   * the session marked undone, and audit `agent.session_undone` in the project's trail.
   */
  async undo(
    a: EditsActor,
    sessionId: string,
    force: boolean,
  ): Promise<{ undone: string[]; conflicts: PartConflict[] } | null> {
    const edits = await this.db
      .selectFrom("agent.edit")
      .select([
        "id",
        "project_id",
        "connection_id",
        "kind",
        "before_version",
        "before_doc",
        "after_version",
        "undone_at",
      ])
      .where("session_id", "=", sessionId)
      .where("user_id", "=", a.userId)
      .orderBy("id")
      .execute();
    if (!edits.length) return null;
    const open = edits.filter((e) => e.undone_at === null);
    if (!open.length) return { undone: [], conflicts: [] };
    const projectId = open[0]!.project_id;
    const actor = this.actor(a);
    const kinds = [...new Set(open.map((e) => e.kind))].filter(isKind);
    const plan = kinds.map((kind) => {
      const mine = open.filter((e) => e.kind === kind);
      return { kind, first: mine[0]!, last: mine[mine.length - 1]! };
    });
    const saved = await this.projects.drawings(actor, projectId);
    const conflicts: PartConflict[] = plan.flatMap(({ kind, last }) => {
      const cur = saved[kind];
      return (cur?.version ?? null) === last.after_version
        ? []
        : [
            {
              kind,
              version: cur?.version ?? null,
              savedBy: cur?.updatedBy?.displayName ?? null,
              savedAt: cur?.updatedAt ?? null,
            },
          ];
    });
    if (conflicts.length && !force) return { undone: [], conflicts };
    // Every part and the session's mark are one transaction: a part saved meanwhile (409) undoes nothing, so a
    // session is never left half undone with no record of it.
    const changes: DrawingChange[] = plan.map(({ kind, first, last }) =>
      first.before_version === null
        ? { kind, remove: true, expectedVersion: force ? null : last.after_version }
        : { kind, doc: first.before_doc, baseVersion: saved[kind]?.version ?? null },
    );
    const undone = plan.map((x) => x.kind as string);
    // The session is marked first: an undo that finds it already undone (a double click) changes nothing.
    const { first: marked } = await this.projects.changeDrawings(
      actor,
      projectId,
      changes,
      async (tx) =>
        Number(
          (
            await tx
              .updateTable("agent.edit")
              .set({ undone_at: new Date() })
              .where("session_id", "=", sessionId)
              .where("undone_at", "is", null)
              .executeTakeFirst()
          ).numUpdatedRows,
        ) > 0,
    );
    if (!marked) return { undone: [], conflicts: [] };
    await this.audit.append({
      chain: projectChain(projectId),
      action: "agent.session_undone",
      objectType: "agent_connection",
      objectId: open[0]!.connection_id,
      projectId,
      actorId: a.userId,
      actorIpHash: a.ipHash,
      requestId: a.requestId,
      after: { session: sessionId, parts: undone, forced: force && conflicts.length > 0 },
    });
    return { undone, conflicts: force ? conflicts : [] };
  }

  /**
   * Purpose: the user's open proposals, newest change first, with what each part changes. Only in projects the user
   * may still read: the changes are shown against the project's saved parts, which a person removed from it must no
   * longer see (code review 2026-12-21, M12).
   */
  async proposals(a: EditsActor): Promise<ProposalView[]> {
    const userId = a.userId;
    const actor = this.actor(a);
    const rows = await this.db
      .selectFrom("agent.proposal as p")
      .innerJoin("project.project as j", "j.id", "p.project_id")
      .innerJoin("agent.connection as c", "c.id", "p.connection_id")
      .select([
        "p.id",
        "p.connection_id",
        "p.client_name",
        "p.project_id",
        "j.name",
        "p.created_at",
        "p.updated_at",
      ])
      .where("p.user_id", "=", userId)
      .where("p.status", "=", "open")
      .where("c.revoked_at", "is", null)
      .where("j.deleted_at", "is", null)
      .orderBy("p.updated_at", "desc")
      .limit(50)
      .execute();
    const out: ProposalView[] = [];
    const readable = new Map<string, boolean>();
    for (const p of rows) {
      if (!readable.has(p.project_id))
        readable.set(
          p.project_id,
          await this.projects.authorize(actor, p.project_id, "read").then(
            () => true,
            () => false,
          ),
        );
      if (!readable.get(p.project_id)) continue;
      const parts = await this.parts(p.id);
      const saved = await this.saved(p.project_id);
      // Snapshots of other projects the person may not open are left out of the comparison too.
      for (const [kind, r] of saved) r.doc = await this.projects.otherProjectsAsSeenBy(actor, kind, r.doc);
      // ...on both sides: the part the agent started from was kept with every snapshot.
      const seen = new Map<string, { from: unknown; to: unknown }>();
      for (const x of parts)
        if (x.kind === OTHER_PROJECTS_KIND) {
          const base =
            x.base_doc !== null || x.base_version === null ? x.base_doc : (saved.get(x.kind)?.doc ?? null);
          seen.set(x.kind, {
            from: await this.projects.otherProjectsAsSeenBy(actor, x.kind, base),
            to: await this.projects.otherProjectsAsSeenBy(actor, x.kind, x.doc),
          });
        }
      out.push({
        id: p.id,
        connectionId: p.connection_id,
        clientName: p.client_name,
        projectId: p.project_id,
        projectName: p.name,
        createdAt: p.created_at.toISOString(),
        updatedAt: p.updated_at.toISOString(),
        parts: parts.map((x) => {
          const cur = saved.get(x.kind);
          // What the agent changed: from the part it started from when it is kept (0045), else from the saved part.
          const from = x.base_doc !== null || x.base_version === null ? x.base_doc : (cur?.doc ?? null);
          const d = jsonDiff(seen.get(x.kind)?.from ?? from, seen.get(x.kind)?.to ?? x.doc);
          return {
            kind: x.kind,
            tools: x.tools,
            conflict: (cur?.version ?? null) !== x.base_version,
            changes: d.entries,
            totalChanges: d.total,
          };
        }),
      });
    }
    return out;
  }

  private parts(proposalId: string) {
    return this.db
      .selectFrom("agent.proposal_part")
      .select(["kind", "base_version", "base_doc", "doc", "tools"])
      .where("proposal_id", "=", proposalId)
      .orderBy("kind")
      .execute();
  }

  /** Purpose: the saved parts of a project, without access checks (the caller has checked). */
  private async saved(projectId: string) {
    const rows = await this.db
      .selectFrom("project.drawing")
      .select(["kind", "version", "doc"])
      .where("project_id", "=", projectId)
      .execute();
    return new Map(rows.map((r) => [r.kind, r]));
  }

  private async open(userId: string, id: string) {
    return this.db
      .selectFrom("agent.proposal")
      .select(["id", "project_id", "connection_id", "client_name"])
      .where("id", "=", id)
      .where("user_id", "=", userId)
      .where("status", "=", "open")
      .executeTakeFirst();
  }

  /**
   * Purpose: accept a proposal: every part it changed is saved as the person's own change, with their role on the
   * project. A part someone saved since the agent started from it gets only the agent's changes, merged onto the
   * saved part (`mergeJson`), so the later saves stay (Syria bug log, 15 Dec: a stale proposal replaced them).
   * Inputs: the person; the proposal. There is no "accept anyway": a proposal never replaces newer saves.
   * Output: null when it is not an open proposal of the person's; else the parts saved, or the parts that cannot
   * be merged (both sides changed the same places, named in `objects`, or a proposal from before its parts kept
   * what they started from), in which case nothing is saved.
   * Side effects: the saves (audit, change feed), the proposal marked accepted, audit `agent.proposal_accepted`.
   */
  async accept(a: EditsActor, id: string): Promise<{ saved: string[]; conflicts: PartConflict[] } | null> {
    const p = await this.open(a.userId, id);
    if (!p) return null;
    const actor = this.actor(a);
    const parts = (await this.parts(p.id)).filter((x) => isKind(x.kind));
    const cur = await this.projects.drawings(actor, p.project_id);
    const docs: { kind: DrawingKind; doc: unknown }[] = [];
    const merged: string[] = [];
    const conflicts: PartConflict[] = [];
    for (const x of parts) {
      const kind = x.kind as DrawingKind;
      const c = cur[kind];
      if ((c?.version ?? null) === x.base_version) {
        docs.push({ kind, doc: x.doc });
        continue;
      }
      const about = {
        kind: x.kind,
        version: c?.version ?? null,
        savedBy: c?.updatedBy?.displayName ?? null,
        savedAt: c?.updatedAt ?? null,
      };
      // A proposal from before its parts kept what they started from cannot be merged.
      if (x.base_version !== null && x.base_doc === null) {
        conflicts.push({ ...about, objects: [] });
        continue;
      }
      const m = mergeJson(x.base_doc ?? undefined, x.doc, c?.doc ?? undefined);
      if ("conflicts" in m) {
        conflicts.push({
          ...about,
          objects: m.more ? [...m.conflicts, `+${m.more}`] : m.conflicts,
        });
        continue;
      }
      docs.push({ kind, doc: m.doc });
      merged.push(kind);
    }
    if (conflicts.length) return { saved: [], conflicts };
    // Every part is checked by the role first, so a person who may not change the project saves nothing.
    await this.projects.authorize(actor, p.project_id, "edit");
    // The proposal is taken (locked, still open) and every part saved in one transaction: a part saved meanwhile
    // (409) saves none of them and leaves the proposal open, and a second click waits for the first and then
    // finds the proposal accepted, so it neither saves again nor starts the population import twice.
    const { first: taken } = await this.projects.changeDrawings(
      actor,
      p.project_id,
      // Saved on the version read above: a save meanwhile is refused (409), not overwritten.
      docs.map((x) => ({ kind: x.kind, doc: x.doc, baseVersion: cur[x.kind]?.version ?? null })),
      async (tx) => {
        const row = await tx
          .selectFrom("agent.proposal")
          .select("id")
          .where("id", "=", p.id)
          .where("status", "=", "open")
          .forUpdate()
          .executeTakeFirst();
        if (!row) return false;
        await tx
          .updateTable("agent.proposal")
          .set({ status: "accepted", decided_at: new Date(), decided_by: a.userId })
          .where("id", "=", p.id)
          .execute();
        return true;
      },
    );
    if (!taken) return null;
    const done: string[] = docs.map((x) => x.kind);
    // The population import or upload the agent proposed starts now, as the person's own (O89), once: after the
    // proposal is taken, so only the click that took it starts them. When the first of them is refused, the
    // proposal is open again, so accepting it again tries once more (its saved parts are then no change).
    const all = await this.parts(p.id);
    let started = false;
    try {
      const importPart = all.find((x) => x.kind === POPULATION_IMPORT_PART);
      if (importPart && this.layers) {
        const req = (importPart.doc as { request: Parameters<PopulationLayersService["startImport"]>[2] })
          .request;
        await this.layers.startImport(actor, p.project_id, req);
        started = true;
        done.push(POPULATION_IMPORT_PART);
      }
      const upload = all.find((x) => x.kind === POPULATION_UPLOAD_PART);
      if (upload && this.layers) {
        const f = await this.db
          .selectFrom("agent.proposal_part")
          .select("file")
          .where("proposal_id", "=", p.id)
          .where("kind", "=", POPULATION_UPLOAD_PART)
          .executeTakeFirst();
        const doc = upload.doc as {
          details: Parameters<PopulationLayersService["upload"]>[2];
          format: Parameters<PopulationLayersService["upload"]>[3];
        };
        if (f?.file) {
          await this.layers.upload(actor, p.project_id, doc.details, doc.format, f.file);
          done.push(POPULATION_UPLOAD_PART);
        }
      }
    } catch (e) {
      if (!started)
        await this.db
          .updateTable("agent.proposal")
          .set({ status: "open", decided_at: null, decided_by: null })
          .where("id", "=", p.id)
          .execute()
          .catch(() => undefined);
      // With the import started and the upload refused, the proposal stays accepted, and the trail says so.
      else
        await this.decided(a, p, "accepted", { parts: done, merged, failed: POPULATION_UPLOAD_PART }).catch(
          () => undefined,
        );
      throw e;
    }
    await this.decided(a, p, "accepted", { parts: done, merged });
    return { saved: done, conflicts: [] };
  }

  /** Purpose: reject a proposal; nothing is saved. Output: false when it is not an open proposal of the person's. */
  async reject(a: EditsActor, id: string): Promise<boolean> {
    const p = await this.open(a.userId, id);
    if (!p) return false;
    await this.decide(a, p, "rejected", {});
    return true;
  }

  private async decide(
    a: EditsActor,
    p: { id: string; project_id: string; connection_id: string; client_name: string },
    status: "accepted" | "rejected",
    after: object,
  ) {
    await this.db
      .updateTable("agent.proposal")
      .set({ status, decided_at: new Date(), decided_by: a.userId })
      .where("id", "=", p.id)
      .execute();
    await this.decided(a, p, status, after);
  }

  /** Purpose: the decision on a proposal in the project's trail, `agent.proposal_accepted` or `_rejected`. */
  private async decided(
    a: EditsActor,
    p: { id: string; project_id: string; connection_id: string; client_name: string },
    status: "accepted" | "rejected",
    after: object,
  ) {
    await this.audit.append({
      chain: projectChain(p.project_id),
      action: `agent.proposal_${status}`,
      objectType: "agent_proposal",
      objectId: p.id,
      projectId: p.project_id,
      actorId: a.userId,
      actorIpHash: a.ipHash,
      requestId: a.requestId,
      after: { ...after, connection: p.connection_id, client: p.client_name },
    });
  }
}
