import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "kysely";
import { geodataDirs, geodataSettings } from "../geodata/settings";
import type { OtherProposal, ProposalState } from "../agents/edits";
import {
  agentAccess,
  agentProjectFilter,
  grantMadeProject,
  NO_ACCESS,
  NOT_PROPOSABLE,
  READ_ONLY,
  refuseWhenProposing,
} from "../agents/agent-call";
import { AuditService, projectChain } from "../audit/audit.service";
import { LiveHub } from "../collab/live.hub";
import {
  allowLongStatements,
  DATABASE,
  type Database,
  type InstanceRole,
  type ProjectRole,
  type CountrySource,
  type ProjectVisibility,
} from "../db/database";
import { ProjectMembersService } from "./members.service";
import type { RailGuard } from "./rail-guard";
import { ProjectRailGuardService } from "./rail-guard.service";
import { ProjectProposalsService } from "./proposals.service";
import { ProjectDrawingsService } from "./drawings.service";
import { ProjectVersionsService } from "./versions.service";
import type { DrawingKind } from "./drawings";
import { OTHER_PROJECTS_KIND, otherProjectsAsSeen } from "./other-projects-access";
import type { VersionStats } from "./drawing-versions";
import type { ValueState } from "./value-history";
import { checkTokenProject, grantTokenProject, narrowToToken } from "../iam/api-tokens";
import { BIN_DAYS } from "./upkeep";

/** Who is acting, with what they need for the audit record. */
export interface ProjectActor {
  userId: string;
  role: InstanceRole;
  ipHash: string | null;
  requestId: string | null;
  /** The agent connection acting for the person (ADR-0035), for the audit trail; absent when they act themselves. */
  agent?: { connectionId: string; client: string; tool: string };
}

/** Someone the share dialog suggests while the Owner types. */
export interface MemberSuggestion {
  userId: string;
  displayName: string | null;
  email: string;
  /** The profile picture's version, or null when there is none. */
  picture: string | null;
}

/** One project as the projects home and the project header see it. */
export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  areaName: string | null;
  modes: string[];
  /**
   * The project's country, ISO 3166-1 alpha-2, and where it came from: the first thing drawn, the project area or
   * the planner (Project preferences). Null until known.
   */
  country: { code: string; source: CountrySource } | null;
  /** The caller's effective role: project role capped by the instance role (05 §3.2). */
  myRole: ProjectRole;
  /** True when the caller is not a member and reaches the project only because it is public (read-only). */
  viaPublic: boolean;
  owner: { id: string; displayName: string | null };
  memberCount: number;
  /** Private: only members open it. Public: anyone signed in to this instance can open it read-only. */
  visibility: ProjectVisibility;
  /** The agents chat's shared tab is open to every member and their agents: new members see its history. */
  agentChatShared: boolean;
  /** The project's Owners let its Viewers comment (Project preferences). */
  viewersComment: boolean;
  /** The caller may comment on the project's objects: their role, or a Viewer while Viewers may comment. */
  canComment: boolean;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  /**
   * The project's network as the Schematic tab last drew it, small, for the project card; null until the
   * Schematic tab has drawn lines.
   */
  thumb: SchematicThumb | null;
}

/** A project in the bin, as its Owner sees it on the projects home's Bin. */
export interface BinnedProject extends ProjectSummary {
  /** When the project was moved to the bin. */
  deletedAt: string;
  /** When the hourly upkeep removes it for good (BIN_DAYS after deletedAt), unless it is restored first. */
  purgeAt: string;
}

/** A small picture of the schematic network: its lines as polylines in a `w` × `h` box. */
export interface SchematicThumb {
  w: number;
  h: number;
  lines: { color: string; points: [number, number][] }[];
}

/** One person with access, for the share dialog. */
export interface ProjectMember {
  userId: string;
  displayName: string | null;
  email: string | null;
  role: ProjectRole;
}

/** One saved drawing: the document of one kind, with the version a save must be based on. */
export interface ProjectDrawing {
  kind: DrawingKind;
  schemaVersion: number;
  doc: unknown;
  version: number;
  updatedAt: string;
  /** Who saved it last, and the agent when one saved it for that person (its client's name and the tool). */
  updatedBy: {
    id: string;
    displayName: string | null;
    agent?: { client: string; tool: string | null };
  } | null;
  /**
   * Set when this is the calling agent's open proposal's version of the part (Propose changes), not the project's:
   * the proposal, and the part's version in the project, which the proposal leaves alone (null: never saved).
   */
  proposal?: { id: string; liveVersion: number | null };
}

/** One kept version of a project's part, as the History panel lists it (db/migrations/0046_drawing_versions.sql). */
export interface DrawingVersion {
  version: number;
  savedAt: string;
  savedBy: { id: string; displayName: string | null } | null;
  /** The agent that saved it for its person; null when the person saved it. */
  agent: { client: string; tool: string | null } | null;
  /** The version this one restored; null for an ordinary save. */
  restoredFrom: number | null;
  stats: VersionStats | null;
}

/** One kept version's document. */
export interface DrawingVersionDoc {
  kind: DrawingKind;
  version: number;
  savedAt: string;
  doc: unknown;
}

export { savedSince } from "./proposals.service";

/** One change of ProjectsService.changeDrawings: a part saved on its base version, or taken away at a version. */
export type DrawingChange =
  | { kind: DrawingKind; doc: unknown; baseVersion: number | null }
  | { kind: DrawingKind; remove: true; expectedVersion: number | null };

/** One entry of a project value's change history, newest first. */
export interface ValueHistoryEntry {
  /** Position in the project's audit chain; pass as `before` for the next page. */
  seq: number;
  /** Assumption id, for example `street.mixed_traffic_delay_share`. */
  id: string;
  /** `changed`: the number changed (null: the library's applies); `reason`: only a reason was given. */
  kind: "changed" | "reason";
  before: ValueState;
  after: ValueState;
  reason: string | null;
  at: string;
  by: { id: string; displayName: string | null } | null;
}

/**
 * One change of the history opened from a `.mslab` file, newest first: read-only, after the project's own
 * changes. `byName` is the name the file kept; the person may not exist on this instance.
 */
export interface FileValueHistoryEntry extends Omit<ValueHistoryEntry, "seq" | "by"> {
  /** Order in the file, 0 for the newest change. */
  n: number;
  byName: string | null;
  fromFile: true;
}

export { MAX_FILE_HISTORY, valueState } from "./versions.service";

/** What each project role may do. Commenters comment on objects; Owners manage access, archive and delete. */
export type ProjectAction = "read" | "comment" | "edit" | "manage";
const ALLOWED: Record<ProjectAction, readonly ProjectRole[]> = {
  read: ["owner", "editor", "commenter", "viewer"],
  comment: ["owner", "editor", "commenter"],
  edit: ["owner", "editor"],
  manage: ["owner"],
};

/**
 * Purpose: whether someone may comment on a project's objects: Owners, Editors and Commenters; and a member whose
 * project role is Viewer while the project lets Viewers comment, unless their instance role keeps them read-only.
 * Someone who only opens a public project never comments.
 */
export function mayComment(
  role: ProjectRole | null,
  viaPublic: boolean,
  instance: InstanceRole,
  viewersComment: boolean,
): boolean {
  if (!role) return false;
  if (role !== "viewer") return ALLOWED.comment.includes(role);
  return viewersComment && !viaPublic && instance !== "viewer" && instance !== "restricted";
}

/**
 * Purpose: effective project role, the intersection of the instance role ceiling and the project role (05 §3.2).
 * An instance Viewer stays read-only on any project; a Restricted user has no project access.
 */
export function effectiveRole(instance: InstanceRole, project: ProjectRole): ProjectRole | null {
  if (instance === "restricted") return null;
  if (instance === "viewer") return "viewer";
  return project;
}

/** Purpose: whether a project role allows an action. */
export function allows(role: ProjectRole | null, action: ProjectAction): boolean {
  return role !== null && ALLOWED[action].includes(role);
}

/** Keeps an `in` list from being empty when the caller may see no project. */
const NO_PROJECT = "00000000-0000-0000-0000-000000000000";

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** A project row as `load` reads it, with the caller's own project role (null: not a member). */
export interface ProjectRow {
  id: string;
  name: string;
  description: string;
  area_name: string | null;
  modes: string[];
  country: string | null;
  country_source: CountrySource | null;
  visibility: ProjectVisibility;
  agent_chat_shared: boolean;
  viewers_comment: boolean;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
  owner_id: string;
  owner_name: string | null;
  my_role: ProjectRole | null;
}

/** A project the caller may act on, as `load` gives it: the row, the caller's effective role, and whether only public. */
export interface LoadedProject {
  row: ProjectRow;
  role: ProjectRole;
  viaPublic: boolean;
}

/**
 * What ProjectsService hands the services it is split into (members.service.ts and the others): the database, audit
 * and live hub, and its own access check, audit write, project-list refresh and project read.
 */
export interface ProjectsCore {
  db: Database;
  audit: AuditService;
  live?: LiveHub;
  load(
    actor: ProjectActor,
    id: string,
    action: ProjectAction,
    db?: Database,
    lock?: boolean,
    viewersMayComment?: boolean,
  ): Promise<LoadedProject>;
  log(
    actor: ProjectActor,
    projectId: string,
    action: string,
    before: unknown,
    after: unknown,
    tx: Database,
  ): Promise<string>;
  listsChanged(id: string, also?: readonly string[], everyone?: boolean): Promise<void>;
  get(actor: ProjectActor, id: string): Promise<ProjectSummary>;
  asSeenBy<T extends { kind: string; doc: unknown } | null>(actor: ProjectActor, d: T): Promise<T>;
  /** Tells the listeners of `onDrawingSaved` that a part of a project changed; done when their marks are kept. */
  drawingSaved(projectId: string, kind: DrawingKind, doc: unknown): Promise<void>;
}

/**
 * Called after a part of a project was saved with a change (projects.service.ts `onDrawingSaved`). A listener that
 * returns a promise is waited for before the save answers.
 */
export type DrawingSavedListener = (
  projectId: string,
  kind: DrawingKind,
  doc: unknown,
) => void | Promise<void>;

/** Called after the planner set or cleared a project's country (projects.service.ts `onCountryChanged`). */
export type CountryChangedListener = (projectId: string, code: string | null) => void;

/** Projects, their memberships and the actions on the projects home (rename, share, duplicate, archive, delete). */
@Injectable()
export class ProjectsService {
  private readonly logger = new Logger("ProjectsService");
  private readonly memberService: ProjectMembersService;
  private readonly proposalService: ProjectProposalsService;
  private readonly drawingService: ProjectDrawingsService;
  private readonly versionService: ProjectVersionsService;
  private readonly railGuardService: ProjectRailGuardService;
  private readonly savedListeners: DrawingSavedListener[] = [];
  private readonly countryListeners: CountryChangedListener[] = [];

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
    @Optional() private readonly live?: LiveHub,
  ) {
    const core: ProjectsCore = {
      db,
      audit,
      live,
      load: (...a) => this.load(...a),
      log: (...a) => this.log(...a),
      listsChanged: (...a) => this.listsChanged(...a),
      get: (...a) => this.get(...a),
      asSeenBy: (...a) => this.asSeenBy(...a),
      drawingSaved: async (...a) => {
        const waits: Promise<void>[] = [];
        for (const l of this.savedListeners) {
          try {
            const w = l(...a);
            if (w) waits.push(w);
          } catch (e) {
            this.logger.warn(`A listener of saved drawings failed: ${(e as Error).message}`);
          }
        }
        for (const r of await Promise.allSettled(waits))
          if (r.status === "rejected")
            this.logger.warn(
              `A listener of saved drawings failed: ${(r.reason as Error)?.message ?? String(r.reason)}`,
            );
      },
    };
    this.memberService = new ProjectMembersService(core);
    this.proposalService = new ProjectProposalsService(core);
    this.drawingService = new ProjectDrawingsService(core, this.proposalService);
    this.versionService = new ProjectVersionsService(core, this.drawingService);
    this.railGuardService = new ProjectRailGuardService(core);
  }

  /**
   * Purpose: a project's country and where it came from, or null while unknown. No access check: for the
   * services that look the country up (area-facts.ts), not for answering a person.
   */
  async countryOf(id: string): Promise<{ code: string; source: CountrySource } | null> {
    const r = await this.db
      .selectFrom("project.project")
      .select(["country", "country_source"])
      .where("id", "=", id)
      .executeTakeFirst();
    return r?.country && r.country_source ? { code: r.country, source: r.country_source } : null;
  }

  /**
   * Purpose: keep a country found for a project that has none yet: the country of the first thing drawn, or the
   * main country of its area. A country the planner chose, or one found before, stays.
   * Output: whether it was kept. Side effects: the project lists refresh, so open pages see the country.
   */
  async keepFoundCountry(id: string, code: string, source: "first_item" | "area"): Promise<boolean> {
    if (!/^[A-Za-z]{2}$/.test(code)) return false;
    const r = await this.db
      .updateTable("project.project")
      .set({ country: code.toUpperCase(), country_source: source })
      .where("id", "=", id)
      .where("country", "is", null)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    const kept = Number(r.numUpdatedRows) > 0;
    if (kept) await this.listsChanged(id);
    return kept;
  }

  /**
   * Purpose: be told after each saved part of a project that changed (the person's save, an agent's, an accepted
   * proposal), outside its transaction. The listener must not throw. Work that may take long it starts in the
   * background and returns nothing (projects/area-facts.ts: the country of the first thing drawn). A short write
   * that whoever saved must see once the save answers it returns as a promise, and the save waits for it
   * (projects/area-keeper.ts: the mark that the automatic area must be worked out again).
   */
  onDrawingSaved(listener: DrawingSavedListener): void {
    this.savedListeners.push(listener);
  }

  /**
   * Purpose: be told after the planner set (code) or cleared (null) a project's country, outside its transaction.
   * The listener must not throw or wait (projects/area-facts.ts: finds a cleared country again, or fetches the
   * facts of the chosen one).
   */
  onCountryChanged(listener: CountryChangedListener): void {
    this.countryListeners.push(listener);
  }

  /**
   * Purpose: the projects the caller is a member of, newest change first.
   * Inputs: actor; `archived` selects archived projects instead of active ones. Deleted projects never show.
   */
  async list(actor: ProjectActor, archived: boolean): Promise<ProjectSummary[]> {
    // An agent connection does not see the projects its person hid from it (ADR-0035, agent extras), nor an API
    // token the projects it does not reach. Filtered in the query, before the limit: filtered after it, a session's
    // projects outside the person's 500 newest were left out, and the agent got an empty list.
    const seen = narrowToToken(agentProjectFilter());
    const rows = await this.cardQuery()
      .innerJoin("project.member as me", (j) =>
        j.onRef("me.project_id", "=", "p.id").on("me.user_id", "=", actor.userId),
      )
      .select("me.role as my_role")
      .where("p.archived_at", archived ? "is not" : "is", null)
      .$if(seen !== null && "only" in seen, (q) =>
        q.where("p.id", "in", [...(seen as { only: string[] }).only, NO_PROJECT]),
      )
      .$if(seen !== null && "except" in seen, (q) =>
        q.where("p.id", "not in", (seen as { except: string[] }).except),
      )
      .orderBy("p.updated_at", "desc")
      .limit(500)
      .execute();
    return rows.flatMap((r) => {
      const role = effectiveRole(actor.role, r.my_role);
      return role ? [this.summary(r, role, false, actor.role)] : [];
    });
  }

  /**
   * Purpose: the public projects the caller is not a member of, newest change first, for the projects home.
   * Archived and deleted projects never show. The caller opens them read-only (FR-PLAT-02).
   */
  async listPublic(actor: ProjectActor): Promise<ProjectSummary[]> {
    const role = effectiveRole(actor.role, "viewer");
    if (!role) return [];
    const seen = narrowToToken(agentProjectFilter());
    const rows = await this.cardQuery()
      .where("p.visibility", "=", "public")
      .where("p.archived_at", "is", null)
      // Held to the agent's and token's projects in the query, before the limit, as in `list`.
      .$if(seen !== null && "only" in seen, (q) =>
        q.where("p.id", "in", [...(seen as { only: string[] }).only, NO_PROJECT]),
      )
      .$if(seen !== null && "except" in seen, (q) =>
        q.where("p.id", "not in", (seen as { except: string[] }).except),
      )
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom("project.member as me")
              .select("me.user_id")
              .whereRef("me.project_id", "=", "p.id")
              .where("me.user_id", "=", actor.userId),
          ),
        ),
      )
      .orderBy("p.updated_at", "desc")
      .limit(500)
      .execute();
    return rows.map((r) => this.summary(r, role, true, actor.role));
  }

  /** Purpose: one project the caller may read (as a member, or any signed-in person when public). 404 otherwise. */
  async get(actor: ProjectActor, id: string): Promise<ProjectSummary> {
    const { role, viaPublic } = await this.load(actor, id, "read");
    const card = await this.cardQuery().where("p.id", "=", id).executeTakeFirst();
    if (!card) throw new NotFoundException("project not found");
    return this.summary(card, role, viaPublic, actor.role);
  }

  /**
   * Purpose: create a project owned by the caller.
   * Side effects: inserts the project and the owner membership; audit `project.created`.
   */
  async create(
    actor: ProjectActor,
    input: { name: string; description?: string; areaName?: string | null; modes?: string[] },
  ): Promise<ProjectSummary> {
    const id = await this.db.transaction().execute(async (tx) => {
      const p = await tx
        .insertInto("project.project")
        .values({
          name: input.name,
          description: input.description ?? "",
          area_name: input.areaName ?? null,
          modes: input.modes ?? [],
          copied_from: null,
          updated_at: new Date(),
          archived_at: null,
          deleted_at: null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await tx
        .insertInto("project.member")
        .values({ project_id: p.id, user_id: actor.userId, role: "owner", added_by: actor.userId })
        .execute();
      await this.log(
        actor,
        p.id,
        "project.created",
        null,
        { name: input.name, modes: input.modes ?? [] },
        tx,
      );
      await grantMadeProject(tx, p.id);
      await grantTokenProject(tx, p.id);
      return p.id;
    });
    await this.listsChanged(id);
    return this.get(actor, id);
  }

  /** Purpose: rename or describe a project. Owners and Editors. Audit `project.updated`. */
  async update(
    actor: ProjectActor,
    id: string,
    patch: {
      name?: string;
      description?: string;
      areaName?: string | null;
      modes?: string[];
      /** The planner's country, ISO alpha-2; null clears it, so the next look-up finds it again. */
      country?: string | null;
    },
  ): Promise<ProjectSummary> {
    let countryChanged = false;
    await this.db.transaction().execute(async (tx) => {
      const { row } = await this.load(actor, id, "edit", tx, true);
      countryChanged = patch.country !== undefined && (patch.country ?? null) !== (row.country ?? null);
      refuseWhenProposing(id);
      const before = {
        name: row.name,
        description: row.description,
        areaName: row.area_name,
        modes: row.modes,
        ...(patch.country !== undefined && { country: row.country }),
      };
      await tx
        .updateTable("project.project")
        .set({
          ...(patch.name !== undefined && { name: patch.name }),
          ...(patch.description !== undefined && { description: patch.description }),
          ...(patch.areaName !== undefined && { area_name: patch.areaName }),
          ...(patch.modes !== undefined && { modes: patch.modes }),
          ...(patch.country !== undefined && {
            country: patch.country,
            country_source: patch.country === null ? null : ("planner" as const),
          }),
          updated_at: new Date(),
        })
        .where("id", "=", id)
        .execute();
      await this.log(actor, id, "project.updated", before, patch, tx);
    });
    if (countryChanged)
      for (const l of this.countryListeners) {
        try {
          l(id, patch.country ?? null);
        } catch (e) {
          this.logger.warn(`A listener of country changes failed: ${(e as Error).message}`);
        }
      }
    await this.listsChanged(id);
    return this.get(actor, id);
  }

  /**
   * Purpose: copy a project the caller is a member of into a new project the caller owns. Members are not
   * copied, and the copy is private. Public projects are read-only to people who are not members, so they
   * cannot copy them (403).
   * The finished map data imports come along (OpenStreetMap with its features and extract, elevation tiles), so
   * the copy's tools and taken-over railways read the same data; its drawings point at the copied imports.
   * Side effects: audit `project.duplicated` on the source chain and `project.created` on the new one; copies the
   * OpenStreetMap extracts on disk.
   */
  async duplicate(actor: ProjectActor, id: string, name?: string): Promise<ProjectSummary> {
    let extracts: [string, string][] = [];
    // REPEATABLE READ: saves to the project no longer wait for the copy, so every statement below reads the project
    // as it was when the copy started, not drawings from before a save and plugins or imports from after it.
    const newId = await this.db
      .transaction()
      .setIsolationLevel("repeatable read")
      .execute(async (tx) => {
        await allowLongStatements(tx);
        const { row, viaPublic } = await this.load(actor, id, "read", tx);
        if (viaPublic)
          throw new ForbiddenException("public projects are read-only; ask the owner for access");
        // One copy of a project per person at a time. Copying a large project (Syria: its map data imports) takes
        // longer than a reverse proxy waits, so the page got a 504 while the copy went on, and the second click made a
        // second copy. Held until the transaction ends.
        const { rows: free } = await sql<{ ok: boolean }>`
        SELECT pg_try_advisory_xact_lock(hashtext(${`project-duplicate:${actor.userId}:${id}`})) AS ok`.execute(
          tx,
        );
        if (!free[0]?.ok) throw new ConflictException(DUPLICATE_RUNNING);
        const copyName = name ?? `${row.name} (copy)`.slice(0, 200);
        // The area's polygons come along, and the imports below.
        const area = await tx
          .selectFrom("project.project")
          .select([
            "area_polygons",
            "area_mode",
            "auto_area_polygons",
            "area_station_m",
            "area_line_m",
            "area_changed_at",
            "agent_rail_guard",
          ])
          .where("id", "=", id)
          .executeTakeFirstOrThrow();
        const p = await tx
          .insertInto("project.project")
          .values({
            name: copyName,
            description: row.description,
            area_name: row.area_name,
            modes: row.modes,
            country: row.country,
            country_source: row.country_source,
            area_polygons: JSON.stringify(area.area_polygons ?? []),
            // An automatic area comes along with its distances, and is worked out again if it was due.
            area_mode: area.area_mode,
            auto_area_polygons: JSON.stringify(area.auto_area_polygons ?? []),
            area_station_m: area.area_station_m,
            area_line_m: area.area_line_m,
            area_changed_at: area.area_changed_at,
            // The guard rules hold agents in the copy too: its railway has the same protected tracks.
            agent_rail_guard: area.agent_rail_guard ? JSON.stringify(area.agent_rail_guard) : null,
            copied_from: id,
            updated_at: new Date(),
            archived_at: null,
            deleted_at: null,
          })
          .returning("id")
          .executeTakeFirstOrThrow();
        await tx
          .insertInto("project.member")
          .values({ project_id: p.id, user_id: actor.userId, role: "owner", added_by: actor.userId })
          .execute();
        await sql`
        INSERT INTO project.drawing (project_id, kind, schema_version, doc, version, updated_by, updated_at)
        SELECT ${p.id}::uuid, kind, schema_version, doc, 1, ${actor.userId}::uuid, now()
        FROM project.drawing WHERE project_id = ${id}::uuid`.execute(tx);
        // The copy is the caller's own: it keeps only the snapshots of other projects they may open.
        const other = await tx
          .selectFrom("project.drawing")
          .select("doc")
          .where("project_id", "=", p.id)
          .where("kind", "=", OTHER_PROJECTS_KIND)
          .executeTakeFirst();
        if (other) {
          const seen = await this.otherProjectsAsSeenBy(actor, OTHER_PROJECTS_KIND, other.doc, true);
          if (seen !== other.doc)
            await tx
              .updateTable("project.drawing")
              .set({ doc: JSON.stringify(seen) })
              .where("project_id", "=", p.id)
              .where("kind", "=", OTHER_PROJECTS_KIND)
              .execute();
        }
        await sql`
        INSERT INTO project.plugin (project_id, plugin_id, enabled, version, updated_by, updated_at)
        SELECT ${p.id}::uuid, plugin_id, enabled, version, ${actor.userId}::uuid, now()
        FROM project.plugin WHERE project_id = ${id}::uuid`.execute(tx);
        const copies = await copyImports(tx, id, p.id);
        // Taken-over railways remember the OSM import they came from: point them at its copy, so the copy does not
        // see a refreshed import.
        for (const [from, to] of copies)
          await sql`UPDATE project.drawing SET doc = replace(doc::text, ${from}, ${to})::jsonb
          WHERE project_id = ${p.id}::uuid`.execute(tx);
        extracts = copies.filter((c) => c[2] === "osm").map((c) => [c[0], c[1]]);
        await this.log(actor, p.id, "project.created", null, { name: copyName, copiedFrom: id }, tx);
        await grantMadeProject(tx, p.id);
        await grantTokenProject(tx, p.id);
        return p.id;
      });
    // On the source's audit chain in a transaction of its own: under REPEATABLE READ, appending to a chain head that
    // a save to the source moved while the copy ran fails with "could not serialize access" and rolls the copy back.
    // The copy exists by now: a failed record must not make it look failed, or a retry makes a second copy.
    await this.log(actor, id, "project.duplicated", null, { copyId: newId }, this.db).catch((e: unknown) =>
      this.logger.error(`copy ${newId} of ${id}: the copy's audit record failed: ${(e as Error).message}`),
    );
    const dirs = geodataDirs(geodataSettings());
    for (const [from, to] of extracts) {
      try {
        await mkdir(dirs.project(newId), { recursive: true });
        await copyFile(
          join(dirs.project(id), `area-${from}.osm.pbf`),
          join(dirs.project(newId), `area-${to}.osm.pbf`),
        );
      } catch {
        // Imports from before extracts were kept, or a data volume that lost the file: the copy reads its features
        // from the database as the original does.
      }
    }
    await this.listsChanged(newId);
    return this.get(actor, newId);
  }

  /** Purpose: archive (hide from everyone's home, keep everything) or bring back. Owners only. */
  async setArchived(actor: ProjectActor, id: string, archived: boolean): Promise<ProjectSummary> {
    await this.db.transaction().execute(async (tx) => {
      const { row } = await this.load(actor, id, "manage", tx, true);
      if (Boolean(row.archived_at) === archived)
        throw new ConflictException(archived ? "project is already archived" : "project is not archived");
      await tx
        .updateTable("project.project")
        .set({ archived_at: archived ? new Date() : null })
        .where("id", "=", id)
        .execute();
      await this.log(actor, id, archived ? "project.archived" : "project.unarchived", null, null, tx);
    });
    await this.listsChanged(id);
    return this.get(actor, id);
  }

  /**
   * Purpose: the projects in the bin that the caller may bring back: the ones they own, newest deletion first.
   * Output: each with when it was deleted and when it is removed for good (upkeep.ts, BIN_DAYS).
   */
  async listBin(actor: ProjectActor): Promise<BinnedProject[]> {
    // Held to the agent's and token's projects in the query, before the limit, as in `list`.
    const seen = narrowToToken(agentProjectFilter());
    const rows = await this.cardQuery(true)
      .innerJoin("project.member as me", (j) =>
        j.onRef("me.project_id", "=", "p.id").on("me.user_id", "=", actor.userId).on("me.role", "=", "owner"),
      )
      .select(["me.role as my_role", "p.deleted_at"])
      .$if(seen !== null && "only" in seen, (q) =>
        q.where("p.id", "in", [...(seen as { only: string[] }).only, NO_PROJECT]),
      )
      .$if(seen !== null && "except" in seen, (q) =>
        q.where("p.id", "not in", (seen as { except: string[] }).except),
      )
      .orderBy("p.deleted_at", "desc")
      .limit(500)
      .execute();
    return rows.flatMap((r) => {
      const role = effectiveRole(actor.role, r.my_role);
      if (!role || !allows(role, "manage") || !r.deleted_at) return [];
      const purgeAt = new Date(r.deleted_at.getTime() + BIN_DAYS * 24 * 3600 * 1000);
      return [
        {
          ...this.summary(r, role, false, actor.role),
          deletedAt: r.deleted_at.toISOString(),
          purgeAt: purgeAt.toISOString(),
        },
      ];
    });
  }

  /**
   * Purpose: bring a project back from the bin, as it was when it was deleted (still archived if it was). Owners
   * only, as for deleting. 404 when the project is gone (or the caller may not read it), 409 when it is not in the
   * bin. Side effects: clears deleted_at; audit `project.restored`.
   */
  async restore(actor: ProjectActor, id: string): Promise<ProjectSummary> {
    await this.db.transaction().execute(async (tx) => {
      // A binned project is a 404 to anyone who is not a member: once out of the bin, a public one would give them
      // viewer access and a 403, which would tell them the id is a project in the bin.
      const binned = await tx
        .selectFrom("project.project as p")
        .leftJoin("project.member as me", (j) =>
          j.onRef("me.project_id", "=", "p.id").on("me.user_id", "=", actor.userId),
        )
        .select(["p.deleted_at", "me.role"])
        .where("p.id", "=", id)
        .executeTakeFirst();
      if (binned?.deleted_at && !binned.role) throw new NotFoundException("project not found");
      // Taken out of the bin first, so `load` (which never sees binned projects) checks the caller's role; a
      // refusal rolls the change back. The row lock also holds off the upkeep's purge until this commits.
      const back = await tx
        .updateTable("project.project")
        .set({ deleted_at: null })
        .where("id", "=", id)
        .where("deleted_at", "is not", null)
        .returning("name")
        .executeTakeFirst();
      await this.load(actor, id, "manage", tx, true);
      if (!back) throw new ConflictException("project is not in the bin");
      await this.log(actor, id, "project.restored", null, { name: back.name }, tx);
    });
    await this.listsChanged(id);
    return this.get(actor, id);
  }

  /**
   * Purpose: move a project to the bin, for everyone. Owners only; the caller must type the project name.
   * Side effects: sets deleted_at (upkeep.ts removes binned projects after BIN_DAYS; `restore` brings one back); audit `project.deleted`.
   */
  async remove(actor: ProjectActor, id: string, confirmName: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const { row } = await this.load(actor, id, "manage", tx, true);
      if (confirmName.trim() !== row.name.trim())
        throw new BadRequestException("the name you typed does not match the project name");
      await tx.updateTable("project.project").set({ deleted_at: new Date() }).where("id", "=", id).execute();
      await this.log(actor, id, "project.deleted", { name: row.name }, null, tx);
    });
    await this.listsChanged(id);
  }

  // Members and sharing (members.service.ts).

  /** Purpose: the people with access, owner first (ProjectMembersService.members). */
  members(actor: ProjectActor, id: string): Promise<ProjectMember[]> {
    return this.memberService.members(actor, id);
  }

  /** Purpose: give a person access, by the e-mail they sign in with (ProjectMembersService.addMember). */
  addMember(
    actor: ProjectActor,
    id: string,
    email: string,
    role: Exclude<ProjectRole, "owner">,
  ): Promise<ProjectMember[]> {
    return this.memberService.addMember(actor, id, email, role);
  }

  /** Purpose: people the Owner may want to add (ProjectMembersService.memberSuggestions). */
  memberSuggestions(actor: ProjectActor, id: string, query: string): Promise<MemberSuggestion[]> {
    return this.memberService.memberSuggestions(actor, id, query);
  }

  /** Purpose: change a member's role (ProjectMembersService.setMemberRole). */
  setMemberRole(
    actor: ProjectActor,
    id: string,
    userId: string,
    role: Exclude<ProjectRole, "owner">,
  ): Promise<ProjectMember[]> {
    return this.memberService.setMemberRole(actor, id, userId, role);
  }

  /** Purpose: remove a member, or leave (ProjectMembersService.removeMember). */
  removeMember(actor: ProjectActor, id: string, userId: string): Promise<void> {
    return this.memberService.removeMember(actor, id, userId);
  }

  /** Purpose: make a project public or private again (ProjectMembersService.setVisibility). */
  setVisibility(
    actor: ProjectActor,
    id: string,
    visibility: ProjectVisibility,
    licenceAccepted: boolean,
  ): Promise<ProjectSummary> {
    return this.memberService.setVisibility(actor, id, visibility, licenceAccepted);
  }

  /** Purpose: open or close the agents chat's shared tab (ProjectMembersService.setAgentChatShared). */
  setAgentChatShared(actor: ProjectActor, id: string, shared: boolean): Promise<void> {
    return this.memberService.setAgentChatShared(actor, id, shared);
  }

  /** Purpose: how long the agents chat keeps its messages (ProjectMembersService.setAgentChatKeepDays). */
  setAgentChatKeepDays(actor: ProjectActor, id: string, days: number | null): Promise<number | null> {
    return this.memberService.setAgentChatKeepDays(actor, id, days);
  }

  /** Purpose: the agent sessions that keep the chat's shared summary (ProjectMembersService.setAgentChatSummaryKeeper). */
  setAgentChatSummaryKeeper(
    actor: ProjectActor,
    id: string,
    keeper: string | null,
    fallback: string | null,
  ): Promise<void> {
    return this.memberService.setAgentChatSummaryKeeper(actor, id, keeper, fallback);
  }

  /** Purpose: let the project's Viewers comment, or stop them (ProjectMembersService.setViewersComment). */
  setViewersComment(actor: ProjectActor, id: string, allowed: boolean): Promise<void> {
    return this.memberService.setViewersComment(actor, id, allowed);
  }

  /** Purpose: the project's guard rules for agents' railway saves (ProjectRailGuardService.get). */
  agentRailGuard(actor: ProjectActor, id: string): Promise<RailGuard> {
    return this.railGuardService.get(actor, id);
  }

  /** Purpose: set the project's guard rules for agents' railway saves (ProjectRailGuardService.set). */
  setAgentRailGuard(actor: ProjectActor, id: string, rules: RailGuard): Promise<RailGuard> {
    return this.railGuardService.set(actor, id, rules);
  }

  /**
   * Purpose: check that the caller may perform `action` on a project, for other modules' project routes
   * (simulation runs). Same answers as the project routes: 404 when the caller cannot read it, 403 when the
   * role does not allow the action. Output: the caller's effective role.
   */
  async authorize(actor: ProjectActor, id: string, action: ProjectAction): Promise<ProjectRole> {
    return (await this.load(actor, id, action)).role;
  }

  /**
   * Purpose: tell the projects lists that show a project that it changed: its members', and everyone's when it is
   * public or its visibility changed. `also` names people who no longer are members but still show it.
   * Never throws: a projects list that is not told loads the change when the page is opened again.
   */
  private async listsChanged(id: string, also: readonly string[] = [], everyone = false): Promise<void> {
    if (!this.live?.server) return;
    try {
      const row = await this.db
        .selectFrom("project.project")
        .select("visibility")
        .where("id", "=", id)
        .executeTakeFirst();
      if (everyone || row?.visibility === "public") return this.live.projectsChanged("everyone");
      const members = await this.db
        .selectFrom("project.member")
        .select("user_id")
        .where("project_id", "=", id)
        .execute();
      this.live.projectsChanged([...members.map((m) => m.user_id), ...also]);
    } catch {
      // See above.
    }
  }

  /**
   * Purpose: whether a person (or their token) may open a project, without refusing: for the other projects shown as
   * layers. Output: a function asked once per project.
   */
  private canOpen(actor: ProjectActor): (projectId: string) => Promise<boolean> {
    const known = new Map<string, Promise<boolean>>();
    return (projectId) => {
      let r = known.get(projectId);
      if (!r) {
        r = this.load(actor, projectId, "read").then(
          () => true,
          () => false,
        );
        known.set(projectId, r);
      }
      return r;
    };
  }

  /**
   * Purpose: an `other-projects` document as a person may see it: the snapshots of projects they may not open are
   * left out (other-projects-access.ts), or with `drop` the whole layers (a copy or file of their own, where nobody
   * could refresh them). Other documents come back as they are.
   */
  async otherProjectsAsSeenBy(
    actor: ProjectActor,
    kind: string,
    doc: unknown,
    drop = false,
  ): Promise<unknown> {
    if (kind !== OTHER_PROJECTS_KIND) return doc;
    return otherProjectsAsSeen(doc, this.canOpen(actor), drop);
  }

  /** Purpose: a drawing as the caller may see it (`otherProjectsAsSeenBy`). */
  private async asSeenBy<T extends { kind: string; doc: unknown } | null>(
    actor: ProjectActor,
    d: T,
  ): Promise<T> {
    if (!d || d.kind !== OTHER_PROJECTS_KIND) return d;
    return { ...d, doc: await this.otherProjectsAsSeenBy(actor, d.kind, d.doc) };
  }

  // Drawings save and list (drawings.service.ts).

  /** Purpose: every drawing saved in a project the caller may read, or one kind (ProjectDrawingsService.drawings). */
  drawings(
    actor: ProjectActor,
    id: string,
    kind?: DrawingKind,
    from?: { kind: DrawingKind; version: number | null },
  ): Promise<Partial<Record<DrawingKind, ProjectDrawing>>> {
    return this.drawingService.drawings(actor, id, kind, from);
  }

  /** Purpose: `drawings` as the JSON text of `{ drawings }`, for the drawings call (ProjectDrawingsService). */
  drawingsJson(actor: ProjectActor, id: string, kind?: DrawingKind): Promise<string> {
    return this.drawingService.drawingsJson(actor, id, kind);
  }

  /** Purpose: which drawings a project has saved, without their documents (ProjectDrawingsService.drawingList). */
  drawingList(actor: ProjectActor, id: string): Promise<(Omit<ProjectDrawing, "doc"> & { bytes: number })[]> {
    return this.drawingService.drawingList(actor, id);
  }

  /** Purpose: the project's own version of one part now, without its document (ProjectDrawingsService.drawingHead). */
  drawingHead(actor: ProjectActor, id: string, kind: DrawingKind) {
    return this.drawingService.drawingHead(actor, id, kind);
  }

  /** Purpose: save one drawing of a project (ProjectDrawingsService.saveDrawing). */
  saveDrawing(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    doc: unknown,
    baseVersion: number | null,
    opts: { restoredFrom?: number } = {},
  ): Promise<ProjectDrawing> {
    return this.drawingService.saveDrawing(actor, id, kind, doc, baseVersion, opts);
  }

  /** Purpose: save several parts and take away others, all or none (ProjectDrawingsService.changeDrawings). */
  changeDrawings<T>(
    actor: ProjectActor,
    id: string,
    changes: readonly DrawingChange[],
    first: (tx: Database) => Promise<T>,
  ): Promise<{ saved: ProjectDrawing[]; first: T }> {
    return this.drawingService.changeDrawings(actor, id, changes, first);
  }

  /** Purpose: take away a part an agent saved for the first time (ProjectDrawingsService.removeDrawing). */
  removeDrawing(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    expectedVersion: number | null,
  ): Promise<boolean> {
    return this.drawingService.removeDrawing(actor, id, kind, expectedVersion);
  }

  // Versions and value history (versions.service.ts).

  /** Purpose: the kept versions of one part, newest first (ProjectVersionsService.drawingVersions). */
  drawingVersions(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    before?: number,
  ): Promise<{
    parts: { kind: DrawingKind; versions: number }[];
    current: number | null;
    versions: DrawingVersion[];
    more: boolean;
    canDeleteOlder: boolean;
  }> {
    return this.versionService.drawingVersions(actor, id, kind, before);
  }

  /** Purpose: delete every kept version of a part but its current one (ProjectVersionsService.deleteOlderVersions). */
  deleteOlderVersions(actor: ProjectActor, id: string, kind: DrawingKind): Promise<number> {
    return this.versionService.deleteOlderVersions(actor, id, kind);
  }

  /** Purpose: one kept version of a part with its document (ProjectVersionsService.drawingVersion). */
  drawingVersion(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    version: number,
  ): Promise<DrawingVersionDoc> {
    return this.versionService.drawingVersion(actor, id, kind, version);
  }

  /** Purpose: a railway version as map features (ProjectVersionsService.drawingVersionPreview). */
  drawingVersionPreview(actor: ProjectActor, id: string, kind: DrawingKind, version: number) {
    return this.versionService.drawingVersionPreview(actor, id, kind, version);
  }

  /** Purpose: restore a kept version of a part as a new version (ProjectVersionsService.restoreDrawingVersion). */
  restoreDrawingVersion(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    version: number,
    baseVersion: number | null,
  ): Promise<ProjectDrawing> {
    return this.versionService.restoreDrawingVersion(actor, id, kind, version, baseVersion);
  }

  /** Purpose: the value history opened from a `.mslab` file (ProjectVersionsService.fileValueHistory). */
  fileValueHistory(actor: ProjectActor, id: string): Promise<FileValueHistoryEntry[]> {
    return this.versionService.fileValueHistory(actor, id);
  }

  /** Purpose: the change history of the project's values (ProjectVersionsService.valueHistory). */
  valueHistory(
    actor: ProjectActor,
    id: string,
    opts: { valueId?: string; before?: number; limit: number },
  ): Promise<ValueHistoryEntry[]> {
    return this.versionService.valueHistory(actor, id, opts);
  }

  // Agent proposals (proposals.service.ts).

  /** Purpose: the latest proposals of the agent calling (ProjectProposalsService.agentProposals). */
  agentProposals(actor: ProjectActor, id: string): Promise<ProposalState[]> {
    return this.proposalService.agentProposals(actor, id);
  }

  /** Purpose: the open proposals of the person's other agents (ProjectProposalsService.otherAgentProposals). */
  otherAgentProposals(actor: ProjectActor, id: string): Promise<OtherProposal[]> {
    return this.proposalService.otherAgentProposals(actor, id);
  }

  /** Purpose: one part as an open proposal has it (ProjectProposalsService.agentProposalPart). */
  agentProposalPart(actor: ProjectActor, id: string, proposalId: string, kind: DrawingKind) {
    return this.proposalService.agentProposalPart(actor, id, proposalId, kind);
  }

  /**
   * The projects with what a summary shows besides: the member count and the schematic's thumbnail, for which the
   * database reads the whole schematic. Only for answers that show them.
   */
  private cardQuery(binned = false) {
    return this.baseQuery(this.db, binned).select([
      sql<number>`(SELECT count(*)::int FROM project.member c WHERE c.project_id = p.id)`.as("member_count"),
      sql<SchematicThumb | null>`(SELECT d.doc->'thumb' FROM project.drawing d WHERE d.project_id = p.id AND d.kind = 'schematic')`.as(
        "thumb",
      ),
    ]);
  }

  /**
   * The projects with their owner; `binned` selects the ones in the bin instead of the others. Every access check
   * runs it (`load`), so it reads no drawing (code review 2026-12-30, S6).
   */
  private baseQuery(db: Database = this.db, binned = false) {
    return db
      .selectFrom("project.project as p")
      .innerJoin("project.member as o", (j) =>
        j.onRef("o.project_id", "=", "p.id").on("o.role", "=", "owner"),
      )
      .innerJoin("iam.user as ou", "ou.id", "o.user_id")
      .select([
        "p.id",
        "p.name",
        "p.description",
        "p.area_name",
        "p.modes",
        "p.country",
        "p.country_source",
        "p.visibility",
        "p.agent_chat_shared",
        "p.viewers_comment",
        "p.created_at",
        "p.updated_at",
        "p.archived_at",
        "o.user_id as owner_id",
        "ou.display_name as owner_name",
      ])
      .where("p.deleted_at", binned ? "is not" : "is", null);
  }

  /**
   * Purpose: check that the caller may perform `action` on a project, for other services (plugins per project).
   * Output: the caller's effective role. 404 when the caller cannot read the project, 403 when the role is too low.
   */
  async access(
    actor: ProjectActor,
    id: string,
    action: ProjectAction,
    db: Database = this.db,
    lock = false,
  ): Promise<ProjectRole> {
    return (await this.load(actor, id, action, db, lock)).role;
  }

  /**
   * Purpose: check that the caller may comment on a project's objects: Owners, Editors and Commenters, and its
   * member Viewers while the project lets Viewers comment (Project preferences). Same answers as `access`.
   * Output: the caller's effective role.
   */
  async commentAccess(
    actor: ProjectActor,
    id: string,
    db: Database = this.db,
    lock = false,
  ): Promise<ProjectRole> {
    return (await this.load(actor, id, "comment", db, lock, true)).role;
  }

  /** Purpose: append to a project's audit chain, for other services acting on the project. */
  async logProject(
    actor: ProjectActor,
    id: string,
    action: string,
    before: unknown,
    after: unknown,
    db: Database,
  ): Promise<void> {
    await this.log(actor, id, action, before, after, db);
  }

  /**
   * Purpose: load a project and check the caller may perform `action`. Projects the caller cannot read are a
   * 404, so their existence does not leak; readable projects the caller may not change are a 403.
   * `lock` takes a row lock so concurrent changes to one project are serialised.
   */
  private async load(
    actor: ProjectActor,
    id: string,
    action: ProjectAction,
    db: Database = this.db,
    lock = false,
    viewersMayComment = false,
  ): Promise<LoadedProject> {
    let q = this.baseQuery(db)
      .leftJoin("project.member as me", (j) =>
        j.onRef("me.project_id", "=", "p.id").on("me.user_id", "=", actor.userId),
      )
      .select("me.role as my_role")
      .where("p.id", "=", id);
    // FOR NO KEY UPDATE, not FOR UPDATE: it still serialises changes to one project, but does not wait for rows that
    // only point at it (a copy being made inserts rows that reference the project and holds a key-share lock on it
    // until the copy is done; FOR UPDATE stalled every save to the project for the copy's 1-2 minutes).
    if (lock) q = q.forNoKeyUpdate("p");
    const row = await q.executeTakeFirst();
    if (!row) throw new NotFoundException("project not found");
    const viaPublic = !row.my_role && row.visibility === "public";
    const role = row.my_role
      ? effectiveRole(actor.role, row.my_role)
      : viaPublic
        ? effectiveRole(actor.role, "viewer")
        : null;
    if (!allows(role, "read") || !role) throw new NotFoundException("project not found");
    // A script's API token is held to its own projects and permissions (iam/api-tokens.ts).
    checkTokenProject(id, action === "comment" ? "comment" : action);
    const allowed =
      allows(role, action) ||
      (viewersMayComment &&
        action === "comment" &&
        mayComment(role, viaPublic, actor.role, row.viewers_comment));
    if (!allowed) throw new ForbiddenException("your role on this project does not allow this");
    // An agent connection is also held to what its person allowed it in this project (ADR-0035, agent extras).
    const agent = agentAccess(id);
    if (agent === "none") throw new ForbiddenException(NO_ACCESS);
    if (agent === "read" && action !== "read") throw new ForbiddenException(READ_ONLY);
    // Settings only the Owner changes cannot be proposed; saved parts go to the proposal (saveDrawing).
    if (agent === "propose" && action === "manage") throw new ForbiddenException(NOT_PROPOSABLE);
    return { row, role, viaPublic };
  }

  private summary(
    r: {
      id: string;
      name: string;
      description: string;
      area_name: string | null;
      modes: string[];
      country: string | null;
      country_source: CountrySource | null;
      visibility: ProjectVisibility;
      agent_chat_shared: boolean;
      viewers_comment: boolean;
      created_at: Date;
      updated_at: Date;
      archived_at: Date | null;
      owner_id: string;
      owner_name: string | null;
      member_count: number;
      thumb?: SchematicThumb | null;
    },
    role: ProjectRole,
    viaPublic: boolean,
    instance: InstanceRole,
  ): ProjectSummary {
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      areaName: r.area_name,
      modes: r.modes,
      country: r.country && r.country_source ? { code: r.country, source: r.country_source } : null,
      myRole: role,
      viaPublic,
      owner: { id: r.owner_id, displayName: r.owner_name },
      memberCount: Number(r.member_count),
      visibility: r.visibility,
      agentChatShared: r.agent_chat_shared,
      viewersComment: r.viewers_comment,
      canComment: mayComment(role, viaPublic, instance, r.viewers_comment),
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
      archivedAt: iso(r.archived_at),
      thumb: r.thumb ?? null,
    };
  }

  private log(
    actor: ProjectActor,
    projectId: string,
    action: string,
    before: unknown,
    after: unknown,
    tx: Database,
  ): Promise<string> {
    return this.audit.append(
      {
        chain: projectChain(projectId),
        action,
        objectType: "project",
        objectId: projectId,
        projectId,
        actorId: actor.userId,
        actorIpHash: actor.ipHash,
        requestId: actor.requestId,
        before,
        // An agent acting for the person is named on every change it makes (ADR-0035).
        after:
          actor.agent && after && typeof after === "object" && !Array.isArray(after) && !("agent" in after)
            ? { ...after, agent: actor.agent }
            : after,
      },
      tx,
    );
  }
}

/** Tables holding what an import brought, by import. */
const IMPORT_TABLES = [
  "osm_way_road",
  "osm_way_rail",
  "osm_building",
  "osm_landuse",
  "osm_water",
  "osm_pt",
  "osm_poi",
  "osm_barrier",
  "osm_place",
  "osm_structure",
  "dem_tile",
] as const;

/**
 * Purpose: copy a project's finished map data imports, with the rows each brought, to another project.
 * Output: per import, its id, the copy's id and its kind.
 */
/** The answer to a second copy of the same project while the first is still being made (API_MESSAGES). */
export const DUPLICATE_RUNNING =
  "a copy of this project is already being made; it shows in your projects when it is done";

async function copyImports(tx: Database, from: string, to: string): Promise<[string, string, string][]> {
  const { rows: imports } = await sql<{ id: string; kind: string }>`
    SELECT id::text AS id, kind FROM geo.import WHERE project_id = ${from}::uuid AND status = 'done'
    ORDER BY created_at`.execute(tx);
  if (!imports.length) return [];
  const { rows: cols } = await sql<{ t: string; cols: string[] }>`
    SELECT table_name::text AS t, array_agg(column_name::text ORDER BY ordinal_position) AS cols
    FROM information_schema.columns
    WHERE table_schema = 'geo' AND table_name = ANY(${[...IMPORT_TABLES]}::text[])
      AND column_name NOT IN ('id', 'project_id', 'import_id')
    GROUP BY table_name`.execute(tx);
  const out: [string, string, string][] = [];
  for (const imp of imports) {
    const { rows } = await sql<{ id: string }>`
      INSERT INTO geo.import (project_id, kind, method, status, bbox, buffer_km, options, progress, stats, source,
        requested_by, created_at, started_at, finished_at)
      SELECT ${to}::uuid, kind, method, status, bbox, buffer_km, options, progress, stats, source, requested_by,
        created_at, started_at, finished_at
      FROM geo.import WHERE id = ${imp.id}::uuid
      RETURNING id::text AS id`.execute(tx);
    const copy = rows[0]!.id;
    for (const c of cols) {
      const list = sql.raw(c.cols.map((n) => `"${n}"`).join(", "));
      const table = sql.raw(`geo."${c.t}"`);
      await sql`INSERT INTO ${table} (project_id, import_id, ${list})
        SELECT ${to}::uuid, ${copy}::uuid, ${list} FROM ${table} WHERE import_id = ${imp.id}::uuid`.execute(
        tx,
      );
    }
    out.push([imp.id, copy, imp.kind]);
  }
  return out;
}
