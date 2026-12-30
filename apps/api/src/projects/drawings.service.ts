import { BadRequestException, ConflictException } from "@nestjs/common";
import { sql } from "kysely";
import { recordEdit } from "../agents/edits";
import { agentAccess, agentCall, stopIfCallerGone } from "../agents/agent-call";
import { projectChain } from "../audit/audit.service";
import type { Database } from "../db/database";
import { apiTokenCall } from "../iam/api-tokens";
import { drawing, drawingQuery, type DrawingRow, drawingTextQuery, savedBy } from "./drawing-rows";
import { DRAWING_KINDS, type DrawingKind, MAX_DRAWING_BYTES, sameDocument, withoutThumb } from "./drawings";
import { hasVersion, keepVersion, lastKeptVersion } from "./drawing-versions";
import { keepHiddenSnapshots, OTHER_PROJECTS_KIND } from "./other-projects-access";
import { checkAgentRailSave, checkAgentScenariosSave, heldByRailGuard, savedDoc } from "./rail-guard";
import type { DrawingChange, ProjectActor, ProjectDrawing, ProjectsCore } from "./projects.service";
import type { ProjectProposalsService } from "./proposals.service";
import { VALUE_OBJECT, valueChanges } from "./value-history";

/** A saved part with its document as `T`: the document itself, or its JSON text. */
type Part<T> = Omit<ProjectDrawing, "doc"> & { doc: T };

/**
 * A project's saved drawings (its parts): reading them, listing them, saving one or several at once, and taking
 * one away again. An agent that proposes its changes saves into its proposal (proposals.service.ts). ProjectsService
 * makes it and calls it; controllers and agent tools keep calling ProjectsService.
 */
export class ProjectDrawingsService {
  constructor(
    private readonly core: ProjectsCore,
    private readonly proposalService: ProjectProposalsService,
  ) {}

  /**
   * Purpose: every drawing saved in a project the caller may read, by kind, or only the one of `kind`. Kinds never
   * saved are absent.
   * Inputs: `from`, for a change about to be saved: the part and the version the caller starts from. An agent that
   * proposes its changes reads its proposal's parts; when it starts from the project's own version of a part its
   * proposal holds (not the proposal's), it gets the project's part, so its change starts that part again from it.
   */
  async drawings(
    actor: ProjectActor,
    id: string,
    kind?: DrawingKind,
    from?: { kind: DrawingKind; version: number | null },
  ): Promise<Partial<Record<DrawingKind, ProjectDrawing>>> {
    await this.core.load(actor, id, "read");
    let q = drawingQuery(this.core.db).where("d.project_id", "=", id);
    if (kind) q = q.where("d.kind", "=", kind);
    const out: Partial<Record<DrawingKind, ProjectDrawing>> = await this.withDrafts(
      actor,
      id,
      await q.execute(),
      kind,
      from,
      (doc) => doc,
    );
    const other = out[OTHER_PROJECTS_KIND];
    if (other) out[OTHER_PROJECTS_KIND] = await this.core.asSeenBy(actor, other);
    return out;
  }

  /**
   * Purpose: `drawings` (without `from`) as the JSON text of `{ drawings }`, for the drawings call. Each saved
   * document goes out as the text Postgres gives, not parsed and written out again: for a large drawing that took
   * tens of ms of the API's one thread a call, and the drawings call was the slowest page call at 30 users (load
   * test, 24 Dec).
   */
  async drawingsJson(actor: ProjectActor, id: string, kind?: DrawingKind): Promise<string> {
    await this.core.load(actor, id, "read");
    let q = drawingTextQuery(this.core.db).where("d.project_id", "=", id);
    if (kind) q = q.where("d.kind", "=", kind);
    const out = await this.withDrafts(actor, id, await q.execute(), kind, undefined, (doc) =>
      JSON.stringify(doc),
    );
    const other = out[OTHER_PROJECTS_KIND];
    if (other) {
      const seen = await this.core.asSeenBy(actor, { ...other, doc: JSON.parse(other.doc) as unknown });
      out[OTHER_PROJECTS_KIND] = { ...seen, doc: JSON.stringify(seen.doc) };
    }
    const parts = Object.entries(out).map(([k, part]) => {
      const { doc, ...rest } = part;
      return `${JSON.stringify(k)}:{"doc":${doc},${JSON.stringify(rest).slice(1)}`;
    });
    return `{"drawings":{${parts.join(",")}}}`;
  }

  /**
   * Purpose: the saved parts of `rows` by kind, with an agent's proposal's parts in place of the saved ones (see
   * `drawings`). `draftDoc` turns a proposal's document into the form of the rows' documents.
   */
  private async withDrafts<T>(
    actor: ProjectActor,
    id: string,
    rows: (DrawingRow & { doc: T })[],
    kind: DrawingKind | undefined,
    from: { kind: DrawingKind; version: number | null } | undefined,
    draftDoc: (doc: unknown) => T,
  ): Promise<Partial<Record<DrawingKind, Part<T>>>> {
    const out: Partial<Record<DrawingKind, Part<T>>> = {};
    for (const r of rows)
      if (Object.hasOwn(DRAWING_KINDS, r.kind)) out[r.kind as DrawingKind] = { ...drawing(r), doc: r.doc };
    // An agent that proposes its changes reads its proposal's parts in place of the saved ones, except a part it
    // starts again from the project's own version.
    for (const d of await this.proposalService.drafts(id)) {
      const live = rows.find((r) => r.kind === d.kind)?.version ?? null;
      if (from?.kind === d.kind && from.version !== d.version && from.version === live) {
        // The project's own part, never saved: the agent starts from nothing.
        if (live === null) delete out[d.kind as DrawingKind];
        continue;
      }
      if (Object.hasOwn(DRAWING_KINDS, d.kind) && (!kind || d.kind === kind))
        out[d.kind as DrawingKind] = {
          kind: d.kind as DrawingKind,
          schemaVersion: DRAWING_KINDS[d.kind as DrawingKind].schemaVersion,
          doc: draftDoc(d.doc),
          version: d.version,
          updatedAt: d.updatedAt.toISOString(),
          updatedBy: { id: actor.userId, displayName: null },
          proposal: { id: d.proposalId, liveVersion: live },
        };
    }
    return out;
  }

  /**
   * Purpose: the project's own version of one part now and who saved it, without its document or size: cheap
   * enough to ask every few seconds (wait_for_railway_change). For an agent that proposes its changes, also the
   * version of the part in its open proposal, when it has one.
   * Output: version null when the part was never saved.
   */
  async drawingHead(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
  ): Promise<{
    version: number | null;
    updatedAt?: string;
    updatedBy?: ProjectDrawing["updatedBy"];
    proposal?: { id: string; version: number };
  }> {
    await this.core.load(actor, id, "read");
    const call = agentCall();
    const [r, draft] = await Promise.all([
      this.core.db
        .selectFrom("project.drawing as d")
        .leftJoin("iam.user as du", "du.id", "d.updated_by")
        .leftJoin("project.drawing_version as dv", (j) =>
          j
            .onRef("dv.project_id", "=", "d.project_id")
            .onRef("dv.kind", "=", "d.kind")
            .onRef("dv.version", "=", "d.version"),
        )
        .select([
          "d.version",
          "d.updated_at",
          "d.updated_by",
          "du.display_name as updated_by_name",
          "dv.agent_client",
          "dv.agent_tool",
        ])
        .where("d.project_id", "=", id)
        .where("d.kind", "=", kind)
        .executeTakeFirst(),
      call && agentAccess(id) === "propose"
        ? this.core.db
            .selectFrom("agent.proposal as p")
            .innerJoin("agent.proposal_part as x", "x.proposal_id", "p.id")
            .select(["p.id", "x.version"])
            .where("p.connection_id", "=", call.connectionId)
            .where("p.project_id", "=", id)
            .where("p.status", "=", "open")
            .where("x.kind", "=", kind)
            .executeTakeFirst()
        : undefined,
    ]);
    return {
      version: r?.version ?? null,
      ...(r ? { updatedAt: r.updated_at.toISOString(), updatedBy: savedBy(r) } : {}),
      ...(draft ? { proposal: { id: draft.id, version: draft.version } } : {}),
    };
  }

  /**
   * Purpose: which drawings a project the caller may read has saved, without their documents: kind, version,
   * when and by whom last saved, and size of the document as JSON text. Kinds never saved are absent.
   */
  async drawingList(
    actor: ProjectActor,
    id: string,
  ): Promise<(Omit<ProjectDrawing, "doc"> & { bytes: number })[]> {
    await this.core.load(actor, id, "read");
    const rows: {
      kind: string;
      schema_version: number;
      version: number;
      updated_at: Date;
      updated_by: string | null;
      updated_by_name: string | null;
      agent_client: string | null;
      agent_tool: string | null;
      bytes: number;
    }[] = await this.core.db
      .selectFrom("project.drawing as d")
      .leftJoin("iam.user as du", "du.id", "d.updated_by")
      .leftJoin("project.drawing_version as dv", (j) =>
        j
          .onRef("dv.project_id", "=", "d.project_id")
          .onRef("dv.kind", "=", "d.kind")
          .onRef("dv.version", "=", "d.version"),
      )
      .select([
        "d.kind",
        "d.schema_version",
        "d.version",
        "d.updated_at",
        "d.updated_by",
        "du.display_name as updated_by_name",
        "dv.agent_client",
        "dv.agent_tool",
        sql<number>`octet_length(d.doc::text)`.as("bytes"),
      ])
      .where("d.project_id", "=", id)
      .orderBy("d.kind")
      .execute();
    const drafts = new Map((await this.proposalService.drafts(id)).map((d) => [d.kind, d]));
    const live = new Map(rows.map((r) => [r.kind, r.version]));
    for (const d of drafts.values())
      if (!rows.some((r) => r.kind === d.kind))
        rows.push({
          kind: d.kind,
          schema_version: 1,
          version: d.version,
          updated_at: d.updatedAt,
          updated_by: actor.userId,
          updated_by_name: null,
          agent_client: null,
          agent_tool: null,
          bytes: 0,
        });
    return rows
      .filter((r) => Object.hasOwn(DRAWING_KINDS, r.kind))
      .map((r) =>
        drafts.get(r.kind)
          ? { ...r, ...this.proposalService.draftRow(drafts.get(r.kind)!, actor.userId) }
          : r,
      )
      .map((r) => ({
        kind: r.kind as DrawingKind,
        schemaVersion: r.schema_version,
        version: r.version,
        updatedAt: r.updated_at.toISOString(),
        updatedBy: savedBy(r),
        bytes: Number(r.bytes),
        ...(drafts.has(r.kind)
          ? { proposal: { id: drafts.get(r.kind)!.proposalId, liveVersion: live.get(r.kind) ?? null } }
          : {}),
      }));
  }

  /**
   * Purpose: save one drawing of a project. Owners and Editors (05 §3.2).
   * Inputs: the kind, the whole document (already checked against its outline), and `baseVersion`: the version
   * the caller started from, or null when the caller has never seen a saved drawing of this kind.
   * Output: the saved drawing with its new version, or as it was when the document holds nothing new (a schematic
   * whose card picture alone changed keeps the new picture without a new version).
   * Side effects: replaces the document and bumps its version and the project's `updated_at`; audit
   * `project.drawing_saved` (kind, versions and size, not the document, and the agent when one saved it), and for the preferences one
   * `project.value_changed` or `project.value_reason` per value changed (who, when, old, new, reason). 409 with the current drawing when
   * someone else saved since `baseVersion` (10 §1.2), so the caller can choose whose drawing to keep.
   */
  async saveDrawing(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    doc: unknown,
    baseVersion: number | null,
    opts: { restoredFrom?: number } = {},
  ): Promise<ProjectDrawing> {
    // An agent that proposes its changes to this project saves into its proposal (ADR-0035, agent extras).
    if (actor.agent && agentAccess(id) === "propose")
      return this.proposalService.proposeDrawing(actor, id, kind, doc, baseVersion);
    stopIfCallerGone();
    const result = await this.core.db
      .transaction()
      .execute((tx) => this.saveDrawingIn(tx, actor, id, kind, doc, baseVersion, opts));
    return this.announceSaved(actor, id, kind, result);
  }

  /**
   * Purpose: save several parts of a project, and take away others, all or none: one transaction, so a refused
   * part (409: saved since; a part to take away at another version) leaves every part as it was. For the person's
   * own multi-part changes (undoing an agent's session, accepting a proposal), not for an agent's saves.
   * Inputs: the changes, in order; `first`, more writes of the caller's to make in the same transaction before the
   * parts (marking the session undone, taking the proposal); when it returns false, no part is changed.
   * Output: the saved parts, and what `first` returned. Side effects: as saveDrawing and removeDrawing for each
   * part; the change feed and project lists only once the whole transaction is in.
   */
  async changeDrawings<T>(
    actor: ProjectActor,
    id: string,
    changes: readonly DrawingChange[],
    first: (tx: Database) => Promise<T>,
  ): Promise<{ saved: ProjectDrawing[]; first: T }> {
    if (actor.agent) throw new Error("changeDrawings is for the person's own changes, not an agent's");
    const done = await this.core.db.transaction().execute(async (tx) => {
      const results: { kind: DrawingKind; result: { row: DrawingRow; changed: boolean } }[] = [];
      const before = await first(tx);
      if (before === false) return { results, first: before };
      for (const c of changes) {
        if ("remove" in c) {
          if (!(await this.removeDrawingIn(tx, actor, id, c.kind, c.expectedVersion)))
            throw new ConflictException({
              message: "someone else saved this drawing since you opened it",
              kind: c.kind,
            });
          continue;
        }
        results.push({
          kind: c.kind,
          result: await this.saveDrawingIn(tx, actor, id, c.kind, c.doc, c.baseVersion, {}),
        });
      }
      return { results, first: before };
    });
    const saved: ProjectDrawing[] = [];
    for (const r of done.results) saved.push(await this.announceSaved(actor, id, r.kind, r.result, false));
    if (done.results.length || (done.first !== false && changes.length)) await this.core.listsChanged(id);
    return { saved, first: done.first };
  }

  /** Purpose: the change feed and project lists after a saved part's transaction is in. Output: the part. */
  private async announceSaved(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    result: { row: DrawingRow; changed: boolean },
    lists = true,
  ): Promise<ProjectDrawing> {
    const saved = await this.core.asSeenBy(actor, drawing(result.row));
    if (!result.changed) return saved;
    await this.core.drawingSaved(id, kind, result.row.doc);
    // Everyone with the project open loads the new version (10 §1.2 change feed).
    this.core.live?.saved(id, {
      kind,
      version: saved.version,
      by: saved.updatedBy,
      at: saved.updatedAt,
      ...(actor.agent ? { agent: { client: actor.agent.client, tool: actor.agent.tool } } : {}),
    });
    if (lists) await this.core.listsChanged(id);
    return saved;
  }

  /** Purpose: saveDrawing's checks and writes, inside the caller's transaction. Output: the row, and whether it changed. */
  private async saveDrawingIn(
    tx: Database,
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    doc: unknown,
    baseVersion: number | null,
    opts: { restoredFrom?: number },
  ): Promise<{ row: DrawingRow; changed: boolean }> {
    await this.core.load(actor, id, "edit", tx, true);
    // The lock above can wait behind another save: an agent that hung up meanwhile is not saved for.
    stopIfCallerGone();
    const cur = await drawingQuery(tx)
      .where("d.project_id", "=", id)
      .where("d.kind", "=", kind)
      .executeTakeFirst();
    if ((cur?.version ?? null) !== baseVersion)
      throw new ConflictException({
        message: "someone else saved this drawing since you opened it",
        current: cur ? await this.core.asSeenBy(actor, drawing(cur)) : null,
      });
    // Other projects the saver was not shown keep their stored snapshots.
    if (kind === OTHER_PROJECTS_KIND) doc = keepHiddenSnapshots(doc, cur?.doc ?? null);
    const json = JSON.stringify(doc);
    // Measured again: the snapshots kept above were not in what the saver sent.
    if (Buffer.byteLength(json) > MAX_DRAWING_BYTES)
      throw new BadRequestException(
        "the other projects' layers would be too large to save; remove one of them or show fewer of its elements",
      );
    // The same document again is no change: no new version, audit or change feed (opening the Schematic tab made
    // a new version, O32).
    if (cur && sameDocument(cur.doc, doc)) return { row: cur, changed: false };
    // The project's guard rules for agents' railway saves (rail-guard.ts): protected tracks, switch moves, cool-down.
    if (heldByRailGuard(actor, id)) {
      if (kind === "railway") await checkAgentRailSave(tx, id, cur ?? null, doc);
      if (kind === "scenarios") await checkAgentScenariosSave(tx, id, cur?.doc ?? null, doc);
    }
    // The schematic's card picture follows the network by itself: a new picture alone is kept without a new
    // version, so opening the Schematic tab on another device or after a recalculation is not a change (O32).
    if (cur && kind === "schematic" && sameDocument(withoutThumb(cur.doc), withoutThumb(doc))) {
      await tx
        .updateTable("project.drawing")
        .set({ doc: json })
        .where("project_id", "=", id)
        .where("kind", "=", kind)
        .where("version", "=", cur.version)
        .execute();
      return { row: { ...cur, doc: JSON.parse(json) as unknown }, changed: false };
    }
    const schemaVersion = DRAWING_KINDS[kind].schemaVersion;
    const now = new Date();
    // A part saved before version history began, or copied or imported, keeps the version it replaces too.
    if (cur && !(await hasVersion(tx, id, kind, cur.version)))
      await keepVersion(tx, {
        projectId: id,
        kind,
        version: cur.version,
        schemaVersion: cur.schema_version,
        json: JSON.stringify(cur.doc),
        doc: cur.doc,
        savedBy: cur.updated_by,
        savedAt: cur.updated_at,
      });
    // A part taken away and saved again goes on counting from its history, so its versions stay apart.
    const next = cur ? cur.version + 1 : (await lastKeptVersion(tx, id, kind)) + 1;
    if (cur)
      await tx
        .updateTable("project.drawing")
        .set({
          doc: json,
          schema_version: schemaVersion,
          version: cur.version + 1,
          updated_by: actor.userId,
          updated_at: now,
        })
        .where("project_id", "=", id)
        .where("kind", "=", kind)
        .where("version", "=", cur.version)
        .execute();
    else
      await tx
        .insertInto("project.drawing")
        .values({
          project_id: id,
          kind,
          schema_version: schemaVersion,
          doc: json,
          version: next,
          updated_by: actor.userId,
          updated_at: now,
        })
        .execute();
    await keepVersion(tx, {
      projectId: id,
      kind,
      version: next,
      schemaVersion,
      json,
      doc,
      savedBy: actor.userId,
      savedAt: now,
      agent: actor.agent ? { client: actor.agent.client, tool: actor.agent.tool } : null,
      apiTokenId: apiTokenCall()?.id ?? null,
      restoredFrom: opts.restoredFrom ?? null,
    });
    await tx.updateTable("project.project").set({ updated_at: now }).where("id", "=", id).execute();
    // What an agent changes is kept with what it replaced, so its person can undo it.
    if (actor.agent)
      await recordEdit(tx, {
        connectionId: actor.agent.connectionId,
        userId: actor.userId,
        projectId: id,
        kind,
        tool: actor.agent.tool,
        before: cur ? { version: cur.version, doc: cur.doc } : null,
        afterVersion: next,
      });
    await this.core.log(
      actor,
      id,
      "project.drawing_saved",
      cur ? { kind, version: cur.version } : null,
      {
        kind,
        version: next,
        bytes: Buffer.byteLength(json),
        ...(opts.restoredFrom !== undefined ? { restoredFrom: opts.restoredFrom } : {}),
        ...(actor.agent ? { agent: actor.agent } : {}),
      },
      tx,
    );
    if (kind === "preferences")
      for (const c of valueChanges(cur?.doc ?? null, doc))
        await this.core.audit.append(
          {
            chain: projectChain(id),
            action: c.action,
            objectType: VALUE_OBJECT,
            objectId: c.id,
            projectId: id,
            actorId: actor.userId,
            actorIpHash: actor.ipHash,
            requestId: actor.requestId,
            before: c.before,
            after: c.after,
            reason: c.after.reason,
          },
          tx,
        );
    // Read in the same transaction: read after it, a save by someone else in between gave this caller their
    // version, and its next save then replaced their change without a clash (two saves both v21 from v20).
    const row = await drawingQuery(tx)
      .where("d.project_id", "=", id)
      .where("d.kind", "=", kind)
      .executeTakeFirstOrThrow();
    // Last before the commit: an agent that hung up during the save has it rolled back, not saved unheard.
    stopIfCallerGone();
    return { row, changed: true };
  }

  /**
   * Purpose: take a part away again that an agent saved for the first time, when its person undoes the agent's
   * session (the project then has the part as before: never saved). Owners and Editors.
   * Inputs: the part, and the version it must still be at (null: whatever it is at).
   * Output: false when the part is at another version (someone saved since). Side effects: deletes the part and
   * audit `project.drawing_removed`; windows with the project open keep their copy until they load it again.
   */
  async removeDrawing(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    expectedVersion: number | null,
  ): Promise<boolean> {
    return this.core.db
      .transaction()
      .execute((tx) => this.removeDrawingIn(tx, actor, id, kind, expectedVersion));
  }

  /** Purpose: removeDrawing inside the caller's transaction. */
  private async removeDrawingIn(
    tx: Database,
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    expectedVersion: number | null,
  ): Promise<boolean> {
    await this.core.load(actor, id, "edit", tx, true);
    const cur = await tx
      .selectFrom("project.drawing")
      .select("version")
      .where("project_id", "=", id)
      .where("kind", "=", kind)
      .executeTakeFirst();
    if (!cur) return true;
    if (expectedVersion !== null && cur.version !== expectedVersion) return false;
    // Taking the railway or the scenarios away changes the protected tracks as a save does.
    if (heldByRailGuard(actor, id)) {
      if (kind === "railway") await checkAgentRailSave(tx, id, { doc: await savedDoc(tx, id, kind) }, null);
      if (kind === "scenarios") await checkAgentScenariosSave(tx, id, await savedDoc(tx, id, kind), null);
    }
    await tx.deleteFrom("project.drawing").where("project_id", "=", id).where("kind", "=", kind).execute();
    await tx.updateTable("project.project").set({ updated_at: new Date() }).where("id", "=", id).execute();
    await this.core.log(actor, id, "project.drawing_removed", { kind, version: cur.version }, null, tx);
    return true;
  }
}
