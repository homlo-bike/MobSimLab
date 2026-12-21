import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "kysely";
import { geodataDirs, geodataSettings } from "../geodata/settings";
import {
  draftParts,
  lastProposals,
  openProposalPart,
  otherOpenProposals,
  type OtherProposal,
  proposeDraft,
  recordEdit,
  type ProposalState,
} from "../agents/edits";
import {
  agentAccess,
  agentCall,
  agentProjectFilter,
  grantMadeProject,
  NO_ACCESS,
  noteProposed,
  NOT_PROPOSABLE,
  READ_ONLY,
  refuseWhenProposing,
} from "../agents/agent-call";
import { AuditService, projectChain } from "../audit/audit.service";
import { LiveHub } from "../collab/live.hub";
import {
  DATABASE,
  type Database,
  type InstanceRole,
  type ProjectRole,
  type ProjectVisibility,
} from "../db/database";
import { projectParticipants } from "./participants";
import { DRAWING_KINDS, type DrawingKind, MAX_DRAWING_BYTES, sameDocument, withoutThumb } from "./drawings";
import { keepHiddenSnapshots, OTHER_PROJECTS_KIND, otherProjectsAsSeen } from "./other-projects-access";
import {
  hasVersion,
  keepVersion,
  lastKeptVersion,
  MAX_VERSIONS_LISTED,
  railwayPreview,
  type VersionStats,
  versionStats,
} from "./drawing-versions";
import { VALUE_CHANGED, VALUE_OBJECT, VALUE_REASON, type ValueState, valueChanges } from "./value-history";
import { checkTokenProject, grantTokenProject, narrowToToken } from "../iam/api-tokens";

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
  updatedBy: { id: string; displayName: string | null } | null;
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

/**
 * Purpose: the 409 for a change of a part that started neither from the version the caller reads nor, for an agent
 * that proposes its changes, from the project's own version. Inputs: the part as the caller reads it (absent:
 * never saved). Output: the refusal, with that version (`current`) and the agent's proposal holding the part.
 */
export function savedSince(cur: ProjectDrawing | undefined): ConflictException {
  return new ConflictException({
    message: "someone else saved this drawing since you opened it",
    current: cur?.version ?? null,
    ...(cur?.proposal ? { proposal: cur.proposal } : {}),
  });
}

/** A saved part as the projects service reads it from `project.drawing`. */
type DrawingRow = {
  kind: string;
  schema_version: number;
  doc: unknown;
  version: number;
  updated_at: Date;
  updated_by: string | null;
  updated_by_name: string | null;
};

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

/** Most changes of an opened file's history kept (`project.file_value_history`). */
export const MAX_FILE_HISTORY = 20_000;

/** Purpose: a value and its reason from an audit record's `before` or `after`. */
export function valueState(v: unknown): ValueState {
  const o = (v ?? {}) as { value?: unknown; reason?: unknown };
  return {
    value: typeof o.value === "number" ? o.value : null,
    reason: typeof o.reason === "string" ? o.reason : null,
  };
}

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

/** Projects, their memberships and the actions on the projects home (rename, share, duplicate, archive, delete). */
@Injectable()
export class ProjectsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
    @Optional() private readonly live?: LiveHub,
  ) {}

  /**
   * Purpose: the projects the caller is a member of, newest change first.
   * Inputs: actor; `archived` selects archived projects instead of active ones. Deleted projects never show.
   */
  async list(actor: ProjectActor, archived: boolean): Promise<ProjectSummary[]> {
    // An agent connection does not see the projects its person hid from it (ADR-0035, agent extras), nor an API
    // token the projects it does not reach. Filtered in the query, before the limit: filtered after it, a session's
    // projects outside the person's 500 newest were left out, and the agent got an empty list.
    const seen = narrowToToken(agentProjectFilter());
    const rows = await this.baseQuery()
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
    const rows = await this.baseQuery()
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
    const { row, role, viaPublic } = await this.load(actor, id, "read");
    return this.summary(row, role, viaPublic, actor.role);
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
    patch: { name?: string; description?: string; areaName?: string | null; modes?: string[] },
  ): Promise<ProjectSummary> {
    await this.db.transaction().execute(async (tx) => {
      const { row } = await this.load(actor, id, "edit", tx, true);
      refuseWhenProposing(id);
      const before = {
        name: row.name,
        description: row.description,
        areaName: row.area_name,
        modes: row.modes,
      };
      await tx
        .updateTable("project.project")
        .set({
          ...(patch.name !== undefined && { name: patch.name }),
          ...(patch.description !== undefined && { description: patch.description }),
          ...(patch.areaName !== undefined && { area_name: patch.areaName }),
          ...(patch.modes !== undefined && { modes: patch.modes }),
          updated_at: new Date(),
        })
        .where("id", "=", id)
        .execute();
      await this.log(actor, id, "project.updated", before, patch, tx);
    });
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
    const newId = await this.db.transaction().execute(async (tx) => {
      const { row, viaPublic } = await this.load(actor, id, "read", tx);
      if (viaPublic) throw new ForbiddenException("public projects are read-only; ask the owner for access");
      const copyName = name ?? `${row.name} (copy)`.slice(0, 200);
      // The area's polygons come along, and the imports below.
      const area = await tx
        .selectFrom("project.project")
        .select("area_polygons")
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      const p = await tx
        .insertInto("project.project")
        .values({
          name: copyName,
          description: row.description,
          area_name: row.area_name,
          modes: row.modes,
          area_polygons: JSON.stringify(area.area_polygons ?? []),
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
      await this.log(actor, id, "project.duplicated", null, { copyId: p.id }, tx);
      await this.log(actor, p.id, "project.created", null, { name: copyName, copiedFrom: id }, tx);
      await grantMadeProject(tx, p.id);
      await grantTokenProject(tx, p.id);
      return p.id;
    });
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
   * Purpose: move a project to the bin, for everyone. Owners only; the caller must type the project name.
   * Side effects: sets deleted_at (a purge job removes binned projects after 30 days); audit `project.deleted`.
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

  /**
   * Purpose: the people with access, owner first. Any member may see who else has access; people who only see
   * the project because it is public may not (403), so members' e-mail addresses stay among the members.
   */
  async members(actor: ProjectActor, id: string): Promise<ProjectMember[]> {
    const { viaPublic } = await this.load(actor, id, "read");
    if (viaPublic) throw new ForbiddenException("only members see who has access");
    const rows = await this.db
      .selectFrom("project.member as m")
      .innerJoin("iam.user as u", "u.id", "m.user_id")
      .select(["m.user_id", "m.role", "u.display_name", "u.email"])
      .where("m.project_id", "=", id)
      .where("u.status", "<>", "deleted")
      .orderBy(sql`array_position(array['owner','editor','commenter','viewer'], m.role)`)
      .orderBy("u.display_name")
      .execute();
    return rows.map((r) => ({
      userId: r.user_id,
      displayName: r.display_name,
      email: r.email,
      role: r.role,
    }));
  }

  /**
   * Purpose: give a person access, by the e-mail they sign in with. Owners only. The person must have signed
   * in to this instance at least once. Audit `project.member_added`.
   */
  async addMember(
    actor: ProjectActor,
    id: string,
    email: string,
    role: Exclude<ProjectRole, "owner">,
  ): Promise<ProjectMember[]> {
    await this.db.transaction().execute(async (tx) => {
      await this.load(actor, id, "manage", tx, true);
      const user = await tx
        .selectFrom("iam.user")
        .select(["id", "status", "instance_role"])
        .where(sql`lower(email)`, "=", email.toLowerCase())
        // Only an address the sign-in provider verified: anyone could put another person's e-mail on an
        // account at a provider that does not check it.
        .where("email_verified", "=", true)
        .where("status", "=", "active")
        .orderBy("last_login_at", "desc")
        .executeTakeFirst();
      if (!user)
        throw new NotFoundException(
          "nobody with that verified e-mail has signed in to this MobSimLab yet; they need to sign in once, with a provider that verifies e-mail addresses",
        );
      if (user.instance_role === "restricted") throw new ConflictException("that account is restricted");
      const existing = await tx
        .selectFrom("project.member")
        .select("role")
        .where("project_id", "=", id)
        .where("user_id", "=", user.id)
        .executeTakeFirst();
      if (existing) throw new ConflictException("that person already has access");
      await tx
        .insertInto("project.member")
        .values({ project_id: id, user_id: user.id, role, added_by: actor.userId })
        .execute();
      await this.log(actor, id, "project.member_added", null, { userId: user.id, role }, tx);
    });
    await this.listsChanged(id);
    return this.members(actor, id);
  }

  /**
   * Purpose: people the Owner may want to add, while typing in the share dialog: active users of this instance with
   * a verified e-mail (the only ones `addMember` takes) whose name or e-mail contains `query`, not restricted and not
   * yet in the project, and who already share another project with the Owner: any project's Owner could otherwise
   * list every e-mail address on the instance (code review 2026-12-21, H6; product owner chose this). Anyone else is
   * added by typing their whole e-mail. Owners only (they are the ones who add people). Output: at most 8, by name.
   */
  async memberSuggestions(actor: ProjectActor, id: string, query: string): Promise<MemberSuggestion[]> {
    await this.load(actor, id, "manage");
    const like = `%${query.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await this.db
      .selectFrom("iam.user as u")
      .select(["u.id", "u.display_name", "u.email", "u.picture_hash"])
      .where("u.status", "=", "active")
      .where("u.email_verified", "=", true)
      .where("u.email", "is not", null)
      .where("u.instance_role", "!=", "restricted")
      .where((eb) =>
        eb.or([eb(sql`lower(u.display_name)`, "like", like), eb(sql`lower(u.email)`, "like", like)]),
      )
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom("project.member as m")
              .select("m.user_id")
              .whereRef("m.user_id", "=", "u.id")
              .where("m.project_id", "=", id),
          ),
        ),
      )
      .where(({ exists, selectFrom }) =>
        exists(
          selectFrom("project.member as theirs")
            .innerJoin("project.member as mine", "mine.project_id", "theirs.project_id")
            .innerJoin("project.project as together", "together.id", "theirs.project_id")
            .select("theirs.user_id")
            .where("together.deleted_at", "is", null)
            .whereRef("theirs.user_id", "=", "u.id")
            .where("mine.user_id", "=", actor.userId),
        ),
      )
      .orderBy(sql`lower(coalesce(u.display_name, u.email))`)
      .limit(8)
      .execute();
    return rows.map((r) => ({
      userId: r.id,
      displayName: r.display_name,
      email: r.email ?? "",
      picture: r.picture_hash,
    }));
  }

  /** Purpose: change a member's role. Owners only; the owner's own role cannot change here. */
  async setMemberRole(
    actor: ProjectActor,
    id: string,
    userId: string,
    role: Exclude<ProjectRole, "owner">,
  ): Promise<ProjectMember[]> {
    await this.db.transaction().execute(async (tx) => {
      await this.load(actor, id, "manage", tx, true);
      const m = await this.member(tx, id, userId);
      if (m.role === "owner") throw new ConflictException("the owner's role cannot be changed");
      await tx
        .updateTable("project.member")
        .set({ role })
        .where("project_id", "=", id)
        .where("user_id", "=", userId)
        .execute();
      await this.log(
        actor,
        id,
        "project.member_role_changed",
        { userId, role: m.role },
        { userId, role },
        tx,
      );
    });
    await this.listsChanged(id);
    return this.members(actor, id);
  }

  /** Purpose: remove a member. Owners remove anyone but themselves; any other member may leave. */
  async removeMember(actor: ProjectActor, id: string, userId: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const self = userId === actor.userId;
      await this.load(actor, id, self ? "read" : "manage", tx, true);
      const m = await this.member(tx, id, userId);
      if (m.role === "owner") throw new ConflictException("the owner cannot be removed");
      await tx
        .deleteFrom("project.member")
        .where("project_id", "=", id)
        .where("user_id", "=", userId)
        .execute();
      await this.log(
        actor,
        id,
        self ? "project.member_left" : "project.member_removed",
        { userId, role: m.role },
        null,
        tx,
      );
    });
    // Their open windows stop seeing the project and its people.
    this.live?.kick(id, userId);
    await this.listsChanged(id, [userId]);
  }

  /**
   * Purpose: make a project public or private again. Owners only (10 §1.1).
   * Inputs: the new visibility; `licenceAccepted` must be true to make a project public, after the Owner has seen
   * that its OpenStreetMap-derived data is shared under the ODbL (C-12).
   * Side effects: audit `project.visibility_changed` with the old and new visibility. 409 when nothing changes.
   */
  async setVisibility(
    actor: ProjectActor,
    id: string,
    visibility: ProjectVisibility,
    licenceAccepted: boolean,
  ): Promise<ProjectSummary> {
    await this.db.transaction().execute(async (tx) => {
      const { row } = await this.load(actor, id, "manage", tx, true);
      if (row.visibility === visibility) throw new ConflictException(`project is already ${visibility}`);
      if (visibility === "public" && !licenceAccepted)
        throw new BadRequestException("confirm the licence notice before making the project public");
      await tx.updateTable("project.project").set({ visibility }).where("id", "=", id).execute();
      await this.log(
        actor,
        id,
        "project.visibility_changed",
        { visibility: row.visibility },
        visibility === "public" ? { visibility, licenceAccepted: true } : { visibility },
        tx,
      );
    });
    await this.listsChanged(id, [], true);
    return this.get(actor, id);
  }

  /**
   * Purpose: open the shared tab of the agents chat to every member and all their agent sessions in the project, or
   * close it again so each person's shared tab is their own (ADR-0035, migration 0036). Owners only.
   * Side effects: audit `project.agent_chat_shared_changed` when it changes.
   */
  async setAgentChatShared(actor: ProjectActor, id: string, shared: boolean): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await this.load(actor, id, "manage", tx, true);
      const row = await tx
        .selectFrom("project.project")
        .select("agent_chat_shared")
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      if (row.agent_chat_shared === shared) return;
      await tx
        .updateTable("project.project")
        .set({ agent_chat_shared: shared })
        .where("id", "=", id)
        .execute();
      await this.log(
        actor,
        id,
        "project.agent_chat_shared_changed",
        { shared: row.agent_chat_shared },
        { shared },
        tx,
      );
    });
  }

  /**
   * Purpose: choose how long the project's agents chat keeps its messages: `days` (AGENT_CHAT_KEEP_DAYS), or null
   * to keep them for good (migration 0048). Owners only. Output: the setting before the change.
   * Side effects: audit `project.agent_chat_keep_changed` when it changes.
   */
  async setAgentChatKeepDays(actor: ProjectActor, id: string, days: number | null): Promise<number | null> {
    return this.db.transaction().execute(async (tx) => {
      await this.load(actor, id, "manage", tx, true);
      const row = await tx
        .selectFrom("project.project")
        .select("agent_chat_keep_days")
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      if (row.agent_chat_keep_days === days) return days;
      await tx
        .updateTable("project.project")
        .set({ agent_chat_keep_days: days })
        .where("id", "=", id)
        .execute();
      await this.log(
        actor,
        id,
        "project.agent_chat_keep_changed",
        { days: row.agent_chat_keep_days },
        { days },
        tx,
      );
      return row.agent_chat_keep_days;
    });
  }

  /**
   * Purpose: choose the agent sessions that keep the shared summary of the project's agents chat: the keeper and
   * a fallback (each one of the project's live agent sessions, or null). Owners only.
   * Side effects: audit `project.agent_chat_summary_keeper_changed` when it changes.
   * Throws: 400 for a session that does not work in the project; the refusals of `load`.
   */
  async setAgentChatSummaryKeeper(
    actor: ProjectActor,
    id: string,
    keeper: string | null,
    fallback: string | null,
  ): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await this.load(actor, id, "manage", tx, true);
      const agents = (await projectParticipants(this.db, id, null)).agents;
      for (const x of [keeper, fallback])
        if (x !== null && !agents.some((a) => a.id === x))
          throw new BadRequestException("that agent session does not work in this project");
      const row = await tx
        .selectFrom("project.project")
        .select(["agent_chat_summary_keeper", "agent_chat_summary_fallback"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      if (row.agent_chat_summary_keeper === keeper && row.agent_chat_summary_fallback === fallback) return;
      await tx
        .updateTable("project.project")
        .set({ agent_chat_summary_keeper: keeper, agent_chat_summary_fallback: fallback })
        .where("id", "=", id)
        .execute();
      await this.log(
        actor,
        id,
        "project.agent_chat_summary_keeper_changed",
        { keeper: row.agent_chat_summary_keeper, fallback: row.agent_chat_summary_fallback },
        { keeper, fallback },
        tx,
      );
    });
  }

  /**
   * Purpose: let the project's Viewers comment on its objects, or stop them (Project preferences). Owners only.
   * Side effects: audit `project.viewers_comment_changed` when it changes.
   */
  async setViewersComment(actor: ProjectActor, id: string, allowed: boolean): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await this.load(actor, id, "manage", tx, true);
      const row = await tx
        .selectFrom("project.project")
        .select("viewers_comment")
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      if (row.viewers_comment === allowed) return;
      await tx
        .updateTable("project.project")
        .set({ viewers_comment: allowed })
        .where("id", "=", id)
        .execute();
      await this.log(
        actor,
        id,
        "project.viewers_comment_changed",
        { allowed: row.viewers_comment },
        { allowed },
        tx,
      );
    });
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
    await this.load(actor, id, "read");
    let q = this.drawingQuery(this.db).where("d.project_id", "=", id);
    if (kind) q = q.where("d.kind", "=", kind);
    const rows = await q.execute();
    const out: Partial<Record<DrawingKind, ProjectDrawing>> = {};
    for (const r of rows)
      if (Object.hasOwn(DRAWING_KINDS, r.kind)) out[r.kind as DrawingKind] = this.drawing(r);
    // An agent that proposes its changes reads its proposal's parts in place of the saved ones, except a part it
    // starts again from the project's own version.
    for (const d of await this.drafts(id)) {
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
          doc: d.doc,
          version: d.version,
          updatedAt: d.updatedAt.toISOString(),
          updatedBy: { id: actor.userId, displayName: null },
          proposal: { id: d.proposalId, liveVersion: live },
        };
    }
    const other = out[OTHER_PROJECTS_KIND];
    if (other) out[OTHER_PROJECTS_KIND] = await this.asSeenBy(actor, other);
    return out;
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

  /**
   * Purpose: which drawings a project the caller may read has saved, without their documents: kind, version,
   * when and by whom last saved, and size of the document as JSON text. Kinds never saved are absent.
   */
  async drawingList(
    actor: ProjectActor,
    id: string,
  ): Promise<(Omit<ProjectDrawing, "doc"> & { bytes: number })[]> {
    await this.load(actor, id, "read");
    const rows = await this.db
      .selectFrom("project.drawing as d")
      .leftJoin("iam.user as du", "du.id", "d.updated_by")
      .select([
        "d.kind",
        "d.schema_version",
        "d.version",
        "d.updated_at",
        "d.updated_by",
        "du.display_name as updated_by_name",
        sql<number>`octet_length(d.doc::text)`.as("bytes"),
      ])
      .where("d.project_id", "=", id)
      .orderBy("d.kind")
      .execute();
    const drafts = new Map((await this.drafts(id)).map((d) => [d.kind, d]));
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
          bytes: 0,
        });
    return rows
      .filter((r) => Object.hasOwn(DRAWING_KINDS, r.kind))
      .map((r) => (drafts.get(r.kind) ? { ...r, ...this.draftRow(drafts.get(r.kind)!, actor.userId) } : r))
      .map((r) => ({
        kind: r.kind as DrawingKind,
        schemaVersion: r.schema_version,
        version: r.version,
        updatedAt: r.updated_at.toISOString(),
        updatedBy: r.updated_by ? { id: r.updated_by, displayName: r.updated_by_name } : null,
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
      return this.proposeDrawing(actor, id, kind, doc, baseVersion);
    const result = await this.db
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
    const done = await this.db.transaction().execute(async (tx) => {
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
    if (done.results.length || (done.first !== false && changes.length)) await this.listsChanged(id);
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
    const saved = await this.asSeenBy(actor, this.drawing(result.row));
    if (!result.changed) return saved;
    // Everyone with the project open loads the new version (10 §1.2 change feed).
    this.live?.saved(id, {
      kind,
      version: saved.version,
      by: saved.updatedBy,
      at: saved.updatedAt,
      ...(actor.agent ? { agent: { client: actor.agent.client, tool: actor.agent.tool } } : {}),
    });
    if (lists) await this.listsChanged(id);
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
    await this.load(actor, id, "edit", tx, true);
    const cur = await this.drawingQuery(tx)
      .where("d.project_id", "=", id)
      .where("d.kind", "=", kind)
      .executeTakeFirst();
    if ((cur?.version ?? null) !== baseVersion)
      throw new ConflictException({
        message: "someone else saved this drawing since you opened it",
        current: cur ? await this.asSeenBy(actor, this.drawing(cur)) : null,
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
    await this.log(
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
        await this.audit.append(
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
    const row = await this.drawingQuery(tx)
      .where("d.project_id", "=", id)
      .where("d.kind", "=", kind)
      .executeTakeFirstOrThrow();
    return { row, changed: true };
  }

  /**
   * Purpose: save an agent's change of a part into its open proposal for the project, not the project
   * (ADR-0035, agent extras). Same checks as saveDrawing: role, and the version the agent started from, which is
   * the proposal's own version of the part once the proposal has changed it.
   * Output: the part as the agent now reads it, with the proposal's version. Side effects: audit
   * `project.drawing_proposed` (kind, versions, size and the agent); nobody else's view changes.
   */
  private async proposeDrawing(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    doc: unknown,
    baseVersion: number | null,
  ): Promise<ProjectDrawing> {
    const agent = actor.agent!;
    const json = JSON.stringify(doc);
    const version = await this.db.transaction().execute(async (tx) => {
      await this.load(actor, id, "edit", tx);
      const cur = await this.drawingQuery(tx)
        .where("d.project_id", "=", id)
        .where("d.kind", "=", kind)
        .executeTakeFirst();
      const r = await proposeDraft(tx, {
        connectionId: agent.connectionId,
        userId: actor.userId,
        clientName: agent.client,
        projectId: id,
        kind,
        tool: agent.tool,
        doc,
        baseVersion,
        saved: cur ? { version: cur.version, doc: cur.doc } : null,
      });
      if (r === "conflict") {
        const part = (await draftParts(tx, agent.connectionId, id)).find((x) => x.kind === kind);
        throw savedSince(
          part
            ? {
                kind,
                schemaVersion: DRAWING_KINDS[kind].schemaVersion,
                doc: null,
                version: part.version,
                updatedAt: part.updatedAt.toISOString(),
                updatedBy: null,
                proposal: { id: part.proposalId, liveVersion: cur?.version ?? null },
              }
            : cur && (await this.asSeenBy(actor, this.drawing(cur))),
        );
      }
      await this.log(
        actor,
        id,
        "project.drawing_proposed",
        null,
        { kind, proposal: r.proposalId, version: r.version, bytes: Buffer.byteLength(json), agent },
        tx,
      );
      return { ...r, liveVersion: cur?.version ?? null };
    });
    noteProposed({
      projectId: id,
      kind,
      proposalId: version.proposalId,
      version: version.version,
      liveVersion: version.liveVersion,
    });
    return {
      kind,
      schemaVersion: DRAWING_KINDS[kind].schemaVersion,
      doc,
      version: version.version,
      updatedAt: new Date().toISOString(),
      updatedBy: { id: actor.userId, displayName: null },
      proposal: { id: version.proposalId, liveVersion: version.liveVersion },
    };
  }

  /**
   * Purpose: the kept versions of one part of a project, newest first, for anyone who may read the project
   * (db/migrations/0046_drawing_versions.sql). Inputs: the part, and `before` (a version: list only older ones,
   * for the next page). Output: the parts that have kept versions (with how many), the part's current version
   * (null: not saved now), at most MAX_VERSIONS_LISTED versions, and whether there are older ones.
   */
  async drawingVersions(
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
    const { role } = await this.load(actor, id, "read");
    const parts = await this.db
      .selectFrom("project.drawing_version")
      .select(["kind", (eb) => eb.fn.countAll<string>().as("n")])
      .where("project_id", "=", id)
      .groupBy("kind")
      .orderBy("kind")
      .execute();
    const cur = await this.db
      .selectFrom("project.drawing as d")
      .leftJoin("iam.user as du", "du.id", "d.updated_by")
      .select(["d.version", "d.doc", "d.updated_at", "d.updated_by", "du.display_name as updated_by_name"])
      .where("d.project_id", "=", id)
      .where("d.kind", "=", kind)
      .executeTakeFirst();
    let q = this.db
      .selectFrom("project.drawing_version as v")
      .leftJoin("iam.user as u", "u.id", "v.saved_by")
      .select([
        "v.version",
        "v.saved_at",
        "v.saved_by",
        "u.display_name",
        "v.agent_client",
        "v.agent_tool",
        "v.restored_from",
        "v.stats",
      ])
      .where("v.project_id", "=", id)
      .where("v.kind", "=", kind)
      .orderBy("v.version", "desc")
      .limit(MAX_VERSIONS_LISTED + 1);
    if (before !== undefined) q = q.where("v.version", "<", before);
    const rows = await q.execute();
    const versions: DrawingVersion[] = rows.slice(0, MAX_VERSIONS_LISTED).map((r) => ({
      version: r.version,
      savedAt: r.saved_at.toISOString(),
      savedBy: r.saved_by ? { id: r.saved_by, displayName: r.display_name } : null,
      agent: r.agent_client ? { client: r.agent_client, tool: r.agent_tool } : null,
      restoredFrom: r.restored_from,
      stats: r.stats as VersionStats | null,
    }));
    // A part saved before version history began, or copied or imported, is listed at its current version too.
    if (cur && before === undefined && !versions.some((v) => v.version === cur.version))
      versions.unshift({
        version: cur.version,
        savedAt: cur.updated_at.toISOString(),
        savedBy: cur.updated_by ? { id: cur.updated_by, displayName: cur.updated_by_name } : null,
        agent: null,
        restoredFrom: null,
        stats: versionStats(kind, cur.doc),
      });
    const listed = parts.filter((p) => Object.hasOwn(DRAWING_KINDS, p.kind));
    if (cur && !listed.some((p) => p.kind === kind)) listed.push({ kind, n: "1" });
    return {
      parts: listed.map((p) => ({ kind: p.kind as DrawingKind, versions: Number(p.n) })),
      current: cur?.version ?? null,
      versions,
      more: rows.length > MAX_VERSIONS_LISTED,
      canDeleteOlder: role === "owner",
    };
  }

  /**
   * Purpose: delete every kept version of a part but its current (and newest) one, for good. Owners only. Output: how many
   * versions were deleted. Side effects: audit `project.versions_deleted` (the part and the count).
   */
  async deleteOlderVersions(actor: ProjectActor, id: string, kind: DrawingKind): Promise<number> {
    return this.db.transaction().execute(async (tx) => {
      await this.load(actor, id, "manage", tx, true);
      const cur = await tx
        .selectFrom("project.drawing")
        .select("version")
        .where("project_id", "=", id)
        .where("kind", "=", kind)
        .executeTakeFirst();
      // The newest version stays too: a part taken away keeps its last state, and its numbers go on from it.
      const keep = [await lastKeptVersion(tx, id, kind), ...(cur ? [cur.version] : [])];
      const q = tx
        .deleteFrom("project.drawing_version")
        .where("project_id", "=", id)
        .where("kind", "=", kind)
        .where("version", "not in", keep);
      const n = Number((await q.executeTakeFirst()).numDeletedRows ?? 0);
      if (n) await this.log(actor, id, "project.versions_deleted", null, { kind, versions: n }, tx);
      return n;
    });
  }

  /**
   * Purpose: one kept version of a part with its document, for anyone who may read the project; the current
   * version too when it was saved before version history began. 404 when that version is not kept.
   */
  async drawingVersion(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    version: number,
  ): Promise<DrawingVersionDoc> {
    await this.load(actor, id, "read");
    return this.asSeenBy(actor, await this.keptVersion(this.db, id, kind, version));
  }

  /**
   * Purpose: a railway version as map features (track and stations), to preview it on the map. Anyone who may
   * read the project. 404 when that version is not kept; 400 for another kind of part.
   */
  async drawingVersionPreview(actor: ProjectActor, id: string, kind: DrawingKind, version: number) {
    if (kind !== "railway")
      throw new BadRequestException("only railway versions can be previewed on the map");
    const v = await this.drawingVersion(actor, id, kind, version);
    return railwayPreview(v.doc);
  }

  /**
   * Purpose: restore a kept version of a part: its document is saved again as a new version (so a restore can be
   * undone by restoring the version before it). Owners and Editors. Inputs: the part, the version to restore and
   * `baseVersion`, the version the caller has open (as for a save).
   * Output: the saved part. Side effects: as saveDrawing, with `restoredFrom` in its version and audit entry; 409
   * when someone saved since `baseVersion`; 404 when that version is not kept.
   */
  async restoreDrawingVersion(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    version: number,
    baseVersion: number | null,
  ): Promise<ProjectDrawing> {
    await this.load(actor, id, "edit");
    const v = await this.keptVersion(this.db, id, kind, version);
    const ok = (DRAWING_KINDS[kind].schema as { safeParse(x: unknown): { success: boolean } }).safeParse(
      v.doc,
    );
    if (!ok.success) throw new BadRequestException("this version can no longer be opened by the app");
    return this.saveDrawing(actor, id, kind, v.doc, baseVersion, { restoredFrom: version });
  }

  /** Purpose: a kept version of a part, or its current one when the history does not hold it; 404 when neither. */
  private async keptVersion(
    db: Database,
    id: string,
    kind: DrawingKind,
    version: number,
  ): Promise<DrawingVersionDoc> {
    const r = await db
      .selectFrom("project.drawing_version")
      .select(["version", "doc", "saved_at"])
      .where("project_id", "=", id)
      .where("kind", "=", kind)
      .where("version", "=", version)
      .executeTakeFirst();
    if (r) return { kind, version: r.version, savedAt: r.saved_at.toISOString(), doc: r.doc };
    const cur = await db
      .selectFrom("project.drawing")
      .select(["version", "doc", "updated_at"])
      .where("project_id", "=", id)
      .where("kind", "=", kind)
      .where("version", "=", version)
      .executeTakeFirst();
    if (!cur) throw new NotFoundException("that version is no longer kept");
    return { kind, version: cur.version, savedAt: cur.updated_at.toISOString(), doc: cur.doc };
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
    return this.db.transaction().execute((tx) => this.removeDrawingIn(tx, actor, id, kind, expectedVersion));
  }

  /** Purpose: removeDrawing inside the caller's transaction. */
  private async removeDrawingIn(
    tx: Database,
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    expectedVersion: number | null,
  ): Promise<boolean> {
    await this.load(actor, id, "edit", tx, true);
    const cur = await tx
      .selectFrom("project.drawing")
      .select("version")
      .where("project_id", "=", id)
      .where("kind", "=", kind)
      .executeTakeFirst();
    if (!cur) return true;
    if (expectedVersion !== null && cur.version !== expectedVersion) return false;
    await tx.deleteFrom("project.drawing").where("project_id", "=", id).where("kind", "=", kind).execute();
    await tx.updateTable("project.project").set({ updated_at: new Date() }).where("id", "=", id).execute();
    await this.log(actor, id, "project.drawing_removed", { kind, version: cur.version }, null, tx);
    return true;
  }

  /**
   * Purpose: the history of changed values opened from a `.mslab` file (read-only), newest first, for anyone who
   * may read the project. Output: at most 20 000 changes; empty for a project not opened from a file.
   */
  async fileValueHistory(actor: ProjectActor, id: string): Promise<FileValueHistoryEntry[]> {
    await this.load(actor, id, "read");
    const rows = await this.db
      .selectFrom("project.file_value_history")
      .selectAll()
      .where("project_id", "=", id)
      .orderBy("n")
      .limit(MAX_FILE_HISTORY)
      .execute();
    return rows.map((r) => ({
      n: r.n,
      id: r.value_id,
      kind: r.action,
      before: valueState(r.before),
      after: valueState(r.after),
      reason: r.reason,
      at: r.at.toISOString(),
      byName: r.by_name,
      fromFile: true,
    }));
  }

  /**
   * Purpose: the change history of the project's values, newest first, for anyone who may read the project.
   * Inputs: `valueId` limits it to one assumption id; `before` (a `seq`) pages back; `limit` at most 500.
   * Output: who changed which value when, from what to what, and why.
   */
  async valueHistory(
    actor: ProjectActor,
    id: string,
    opts: { valueId?: string; before?: number; limit: number },
  ): Promise<ValueHistoryEntry[]> {
    await this.load(actor, id, "read");
    let q = this.db
      .selectFrom("audit.record as r")
      .leftJoin("iam.user as u", "u.id", "r.actor_id")
      .select([
        "r.seq",
        "r.at",
        "r.actor_id",
        "u.display_name",
        "r.action",
        "r.object_id",
        "r.before",
        "r.after",
        "r.reason",
      ])
      .where("r.chain", "=", projectChain(id))
      .where("r.object_type", "=", VALUE_OBJECT)
      .where("r.action", "in", [VALUE_CHANGED, VALUE_REASON]);
    if (opts.valueId) q = q.where("r.object_id", "=", opts.valueId);
    if (opts.before !== undefined) q = q.where("r.seq", "<", String(opts.before));
    const rows = await q.orderBy("r.seq", "desc").limit(opts.limit).execute();
    const state = valueState;
    return rows.map((r) => ({
      seq: Number(r.seq),
      id: r.object_id ?? "",
      kind: r.action === VALUE_REASON ? "reason" : "changed",
      before: state(r.before),
      after: state(r.after),
      reason: r.reason,
      at: r.at.toISOString(),
      by: r.actor_id ? { id: r.actor_id, displayName: r.display_name } : null,
    }));
  }

  // ---------------------------------------------------------------------------------------------------------

  /**
   * Purpose: the latest proposals of the agent calling for a project it may read, newest first, so it can tell
   * whether its person accepted or rejected them. None without an agent.
   */
  async agentProposals(actor: ProjectActor, id: string): Promise<ProposalState[]> {
    const call = agentCall();
    if (!call) return [];
    await this.load(actor, id, "read");
    return lastProposals(this.db, call.connectionId, id);
  }

  /**
   * Purpose: the open proposals for a project the agent calling may read, made by the other agents its person
   * connected, so it can check them before the person decides. None without an agent.
   */
  async otherAgentProposals(actor: ProjectActor, id: string): Promise<OtherProposal[]> {
    const call = agentCall();
    if (!call) return [];
    await this.load(actor, id, "read");
    return otherOpenProposals(this.db, call.userId, call.connectionId, id);
  }

  /**
   * Purpose: one part as an open proposal of the agent calling, or of another agent its person connected, has
   * it, for a project the agent may read. Output: null when there is no such open proposal or it does not
   * change the part.
   */
  async agentProposalPart(actor: ProjectActor, id: string, proposalId: string, kind: DrawingKind) {
    const call = agentCall();
    if (!call) return null;
    await this.load(actor, id, "read");
    return openProposalPart(this.db, call.userId, id, proposalId, kind);
  }

  /** Purpose: the open proposal's parts of the agent calling, when it proposes its changes to this project. */
  private async drafts(id: string) {
    const call = agentCall();
    if (!call || agentAccess(id) !== "propose") return [];
    return draftParts(this.db, call.connectionId, id);
  }

  private draftRow(d: { version: number; doc: unknown; updatedAt: Date }, userId: string) {
    return {
      version: d.version,
      updated_at: d.updatedAt,
      updated_by: userId,
      updated_by_name: null,
      bytes: Buffer.byteLength(JSON.stringify(d.doc)),
    };
  }

  private drawingQuery(db: Database) {
    return db
      .selectFrom("project.drawing as d")
      .leftJoin("iam.user as du", "du.id", "d.updated_by")
      .select([
        "d.kind",
        "d.schema_version",
        "d.doc",
        "d.version",
        "d.updated_at",
        "d.updated_by",
        "du.display_name as updated_by_name",
      ]);
  }

  private drawing(r: {
    kind: string;
    schema_version: number;
    doc: unknown;
    version: number;
    updated_at: Date;
    updated_by: string | null;
    updated_by_name: string | null;
  }): ProjectDrawing {
    return {
      kind: r.kind as DrawingKind,
      schemaVersion: r.schema_version,
      doc: r.doc,
      version: r.version,
      updatedAt: r.updated_at.toISOString(),
      updatedBy: r.updated_by ? { id: r.updated_by, displayName: r.updated_by_name } : null,
    };
  }

  private baseQuery(db: Database = this.db) {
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
        "p.visibility",
        "p.agent_chat_shared",
        "p.viewers_comment",
        "p.created_at",
        "p.updated_at",
        "p.archived_at",
        "o.user_id as owner_id",
        "ou.display_name as owner_name",
        sql<number>`(SELECT count(*)::int FROM project.member c WHERE c.project_id = p.id)`.as(
          "member_count",
        ),
        sql<SchematicThumb | null>`(SELECT d.doc->'thumb' FROM project.drawing d WHERE d.project_id = p.id AND d.kind = 'schematic')`.as(
          "thumb",
        ),
      ])
      .where("p.deleted_at", "is", null);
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
  ) {
    let q = this.baseQuery(db)
      .leftJoin("project.member as me", (j) =>
        j.onRef("me.project_id", "=", "p.id").on("me.user_id", "=", actor.userId),
      )
      .select("me.role as my_role")
      .where("p.id", "=", id);
    if (lock) q = q.forUpdate("p");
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

  private async member(db: Database, projectId: string, userId: string) {
    const m = await db
      .selectFrom("project.member")
      .select("role")
      .where("project_id", "=", projectId)
      .where("user_id", "=", userId)
      .executeTakeFirst();
    if (!m) throw new NotFoundException("that person has no access to this project");
    return m;
  }

  private summary(
    r: {
      id: string;
      name: string;
      description: string;
      area_name: string | null;
      modes: string[];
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
