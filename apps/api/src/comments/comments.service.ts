import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { agentCall, agentProjectFilter } from "../agents/agent-call";
import { type ExpressionBuilder, sql } from "kysely";
import { LiveHub } from "../collab/live.hub";
import { DATABASE, type Database, type DB } from "../db/database";
import { type Participants, projectParticipants } from "../projects/participants";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";
import { narrowToToken } from "../iam/api-tokens";

/** A project id no project has, so an empty list of projects still makes valid SQL. */
const NO_PROJECT = "00000000-0000-0000-0000-000000000000";

/**
 * Objects a comment can be on (10 §1.2): the railway tool's stations, tracks, switches and signals, the street
 * lines, the railway tool's service lines and the depots. Ids are the ids those editors give their objects.
 * Placed on the map (migration 0039): a map pin (its id made by the server), an OpenStreetMap street (the way's
 * id) and a junction (its OSM node ids, smallest first, joined by commas). These keep a point, so they show where they were whatever the map data says now.
 * A simulation of the Sim Lab (`simulation-run`, the run's id): its threads are deleted with the run.
 */
/** Refusal to an agent deleting a thread that others replied to (the replies would go with it). */
export const OTHERS_REPLIED =
  "others replied to this thread, and deleting its first comment deletes their replies; only people may do that";

export const COMMENT_OBJECT_TYPES = [
  "station",
  "track",
  "switch",
  "signal",
  "street-line",
  "service-line",
  "depot",
  "map-pin",
  "street",
  "junction",
  "simulation-run",
] as const;
export type CommentObjectType = (typeof COMMENT_OBJECT_TYPES)[number];

/** Objects placed on the map: a new thread on one gives the point it is at. */
export const PLACED_OBJECT_TYPES: readonly CommentObjectType[] = ["map-pin", "street", "junction"];

/** Ids a street or junction must have: an OSM way id, or OSM node ids joined by commas. */
const PLACED_ID: Partial<Record<CommentObjectType, RegExp>> = {
  street: /^[1-9][0-9]{0,18}$/,
  junction: /^[1-9][0-9]{0,18}(,[1-9][0-9]{0,18})*$/,
};

/** Ids a simulation run has: the run's uuid. */
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Refusal of a comment on a simulation run the project does not have. */
export const NO_SUCH_RUN = "the project has no such simulation run";

/** Refusal of a new pin, street or junction thread without its point, or an id that is not OSM's. */
export const NEEDS_POINT = "a map pin, street or junction comment needs the point it is at";
export const BAD_STREET_ID =
  "a street is known by its OpenStreetMap way id, a junction by its node ids joined by commas";

/** A point, WGS84 longitude and latitude. */
export type CommentPoint = [number, number];

/**
 * The status of a thread, kept on its first comment (migration 0038): open; resolved (dealt with); dismissed (closed
 * without action); archived (hidden from its object, still listed in the Comments tab).
 */
export const COMMENT_STATUSES = ["open", "resolved", "dismissed", "archived"] as const;
export type CommentStatus = (typeof COMMENT_STATUSES)[number];

/** Most people and agent sessions one comment can @-mention. */
export const MAX_COMMENT_MENTIONS = 50;
/** Refusal of an @-mention of someone who is not a member or agent session of the project. */
export const NOT_IN_PROJECT = "you can only mention the project's members and their agent sessions in it";

/** Who a comment @-mentions: people (user ids) and agent sessions (connection ids). */
export interface CommentMentions {
  people: string[];
  agents: string[];
}

/** Most comments a project can hold, so one project cannot fill the database. */
export const MAX_COMMENTS_PER_PROJECT = 20_000;

/** One comment as the web app sees it. Replies carry `parentId`; only a thread's first comment has a status. */
export interface ProjectComment {
  id: string;
  objectType: CommentObjectType;
  objectId: string;
  parentId: string | null;
  body: string;
  author: { id: string; displayName: string | null } | null;
  /** The agent session that wrote it for `author` (its client's name), or null when the person wrote it. */
  agent: { name: string } | null;
  createdAt: string;
  editedAt: string | null;
  /** The thread's status (a reply is always open). */
  status: CommentStatus;
  /** When and by whom the status last left open (resolved, dismissed or archived); null while open. */
  resolvedAt: string | null;
  resolvedBy: { id: string; displayName: string | null } | null;
  /** Who it @-mentions. */
  mentions: CommentMentions;
  /** It @-mentions the reader (the person, or the reading agent session). */
  toReader: boolean;
  /** Where a map pin, street or junction thread is (WGS84 longitude, latitude); null otherwise and on replies. */
  at: CommentPoint | null;
  /** The name a street or junction thread is listed by (the street names); null otherwise. */
  label: string | null;
  /** Opened from a .mslab file: its author and resolver are the names the file kept (`fileAuthor`, `fileResolvedBy`). */
  fromFile: boolean;
  fileAuthor: string | null;
  fileResolvedBy: string | null;
}

/** How far back the notices of new comments look. */
export const NOTICE_DAYS = 30;
/** Most new comments one notices request lists (the total still counts them all, up to `NOTICE_COUNT_CAP`). */
export const MAX_NOTICES = 50;
/** The count of new comments stops here; the bell shows "99+" well before. */
export const NOTICE_COUNT_CAP = 1000;

/** A new comment or reply on one of the caller's projects, for the console (`GET /api/comments/new`). */
export interface CommentNotice extends ProjectComment {
  projectId: string;
  projectName: string;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/**
 * Comments on the objects of a project. Everyone who can read a project reads its comments; Owners, Editors and
 * Commenters write (05 §3.2). Authors edit and delete their own comments, Owners delete any. Every change is
 * audited on the project's chain with the object and the text length, not the text.
 */
@Injectable()
export class CommentsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
    @Optional() private readonly live?: LiveHub,
  ) {}

  /** Purpose: every comment of a project the caller may read, oldest first. */
  async list(actor: ProjectActor, projectId: string): Promise<ProjectComment[]> {
    await this.projects.access(actor, projectId, "read");
    const rows = await this.query(this.db)
      .where("c.project_id", "=", projectId)
      .orderBy("c.created_at")
      .orderBy("c.id")
      .limit(MAX_COMMENTS_PER_PROJECT)
      .execute();
    return rows.map((r) => this.comment(r, actor));
  }

  /**
   * Purpose: who can be @-mentioned in a project's comments: its members and their live agent sessions in it.
   * Anyone who may read the project. Reads only.
   */
  async participants(actor: ProjectActor, projectId: string): Promise<Participants> {
    await this.projects.access(actor, projectId, "read");
    return projectParticipants(this.db, projectId);
  }

  /** Purpose: the given mentions without repeats, refused unless all are members or agent sessions of the project. */
  private async checkMentions(
    db: Database,
    projectId: string,
    m?: CommentMentions,
  ): Promise<CommentMentions> {
    const people = [...new Set(m?.people ?? [])];
    const agents = [...new Set(m?.agents ?? [])];
    if (!people.length && !agents.length) return { people, agents };
    if (people.length + agents.length > MAX_COMMENT_MENTIONS) throw new BadRequestException(NOT_IN_PROJECT);
    const all = await projectParticipants(db, projectId);
    if (
      !people.every((id) => all.people.some((x) => x.id === id)) ||
      !agents.every((id) => all.agents.some((x) => x.id === id))
    )
      throw new BadRequestException(NOT_IN_PROJECT);
    return { people, agents };
  }

  /** Purpose: tell everyone with the project open that its comments changed, so their pages read them again. */
  private changed(projectId: string): void {
    this.live?.comments(projectId);
  }

  /**
   * Purpose: add a comment: a new thread on an object, or a reply to a thread (`parentId`, its first comment).
   * Owners, Editors and Commenters. A reply takes the object of its thread. A new thread on a map pin, street or
   * junction gives `at` (and may give `label`); a map pin's id is made here, whatever `objectId` says.  A draft sent
   * again with the same `requestKey` (a retry after a lost answer) gives back the comment already saved.
   * Audit `comment.added`.
   */
  async add(
    actor: ProjectActor,
    projectId: string,
    input: {
      objectType: CommentObjectType;
      objectId: string;
      body: string;
      parentId?: string;
      mentions?: CommentMentions;
      at?: CommentPoint;
      label?: string;
      /** The key of the draft it is sent from: the same key again gives back the comment already saved. */
      requestKey?: string;
    },
  ): Promise<ProjectComment> {
    const added = await this.db.transaction().execute(async (tx) => {
      await this.projects.commentAccess(actor, projectId, tx, true);
      const mentions = await this.checkMentions(tx, projectId, input.mentions);
      let objectType = input.objectType;
      let objectId = input.objectId;
      let place: { lng: number; lat: number; object_label: string | null } | null = null;
      if (input.parentId) {
        const parent = await this.row(tx, projectId, input.parentId);
        if (parent.parent_id) throw new BadRequestException("reply to the first comment of the thread");
        objectType = parent.object_type as CommentObjectType;
        objectId = parent.object_id;
      } else if (PLACED_OBJECT_TYPES.includes(objectType)) {
        if (!input.at) throw new BadRequestException(NEEDS_POINT);
        const re = PLACED_ID[objectType];
        if (re && !re.test(objectId)) throw new BadRequestException(BAD_STREET_ID);
        if (objectType === "map-pin") objectId = randomUUID();
        const label = input.label?.trim().slice(0, 200);
        place = { lng: input.at[0], lat: input.at[1], object_label: label || null };
      } else if (objectType === "simulation-run") {
        // A thread on a run is about a simulation the project has: its comments go when the run is deleted.
        const run = RUN_ID.test(objectId)
          ? await tx
              .selectFrom("simulation.run")
              .select("id")
              .where("project_id", "=", projectId)
              .where("id", "=", objectId)
              .where("kind", "=", "simulation")
              // Holds the run until the comment is saved: a delete of the run waits, and then takes its threads.
              .forKeyShare()
              .executeTakeFirst()
          : undefined;
        if (!run) throw new BadRequestException(NO_SUCH_RUN);
      }
      // A phone on a slow link can give up on a comment the server already saved, and the person then sends the
      // same draft again (two identical map pins, 23 Dec 2026). A draft's key makes that resend give back the
      // comment already saved. The lock makes a second copy sent at once wait for the first.
      if (input.requestKey) {
        await sql`SELECT pg_advisory_xact_lock(hashtext(${`comment-add:${projectId}:${actor.userId}:${input.requestKey}`}))`.execute(
          tx,
        );
        const resent = await tx
          .selectFrom("collab.comment")
          .select("id")
          .where("project_id", "=", projectId)
          .where("author_id", "=", actor.userId)
          .where("request_key", "=", input.requestKey)
          .executeTakeFirst();
        if (resent) return { id: resent.id, resent: true };
      }
      const count = await tx
        .selectFrom("collab.comment")
        .select((eb) => eb.fn.countAll<number>().as("n"))
        .where("project_id", "=", projectId)
        .executeTakeFirstOrThrow();
      if (Number(count.n) >= MAX_COMMENTS_PER_PROJECT)
        throw new BadRequestException("this project has too many comments");
      const c = await tx
        .insertInto("collab.comment")
        .values({
          project_id: projectId,
          object_type: objectType,
          object_id: objectId,
          parent_id: input.parentId ?? null,
          body: input.body,
          author_id: actor.userId,
          edited_at: null,
          resolved_at: null,
          resolved_by: null,
          connection_id: actor.agent?.connectionId ?? null,
          agent_name: actor.agent ? actor.agent.client.slice(0, 200) || "agent" : null,
          mention_users: mentions.people,
          mention_agents: mentions.agents,
          request_key: input.requestKey ?? null,
          ...(place ?? {}),
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await this.projects.logProject(
        actor,
        projectId,
        "comment.added",
        null,
        {
          id: c.id,
          objectType,
          objectId,
          parentId: input.parentId ?? null,
          length: input.body.length,
          mentions: mentions.people.length + mentions.agents.length,
        },
        tx,
      );
      return { id: c.id, resent: false };
    });
    if (!added.resent) this.changed(projectId);
    return this.one(projectId, added.id, actor);
  }

  /**
   * Purpose: change the text of one's own comment, and with `mentions` who it @-mentions. The author only, while
   * they may still comment; a comment an agent wrote is its session's to change, not its person's.
   */
  async edit(
    actor: ProjectActor,
    projectId: string,
    id: string,
    body: string,
    mentions?: CommentMentions,
  ): Promise<ProjectComment> {
    await this.db.transaction().execute(async (tx) => {
      await this.projects.commentAccess(actor, projectId, tx, true);
      const c = await this.row(tx, projectId, id);
      if (c.author_id !== actor.userId || c.connection_id !== (actor.agent?.connectionId ?? null))
        throw new ForbiddenException("you can only edit your own comments");
      const m = mentions ? await this.checkMentions(tx, projectId, mentions) : null;
      await tx
        .updateTable("collab.comment")
        .set({
          body,
          edited_at: new Date(),
          ...(m ? { mention_users: m.people, mention_agents: m.agents } : {}),
        })
        .where("id", "=", id)
        .execute();
      await this.projects.logProject(
        actor,
        projectId,
        "comment.edited",
        { id, length: c.body.length },
        { id, length: body.length },
        tx,
      );
    });
    this.changed(projectId);
    return this.one(projectId, id, actor);
  }

  /**
   * Purpose: mark a thread resolved, or open it again (`setStatus` with resolved or open).
   */
  async resolve(
    actor: ProjectActor,
    projectId: string,
    id: string,
    resolved: boolean,
  ): Promise<ProjectComment> {
    return this.setStatus(actor, projectId, id, resolved ? "resolved" : "open");
  }

  /**
   * Purpose: set a thread's status: open, resolved, dismissed or archived. Anyone who may comment. `id` must be the
   * thread's first comment. Audit `comment.resolved`, `comment.dismissed`, `comment.archived` or `comment.reopened`.
   */
  async setStatus(
    actor: ProjectActor,
    projectId: string,
    id: string,
    status: CommentStatus,
  ): Promise<ProjectComment> {
    let changed = false;
    await this.db.transaction().execute(async (tx) => {
      await this.projects.commentAccess(actor, projectId, tx, true);
      const c = await this.row(tx, projectId, id);
      if (c.parent_id) throw new BadRequestException("only a whole thread has a status");
      if (c.status === status) return;
      changed = true;
      await tx
        .updateTable("collab.comment")
        .set(
          status === "open"
            ? { status, resolved_at: null, resolved_by: null, file_resolved_by: null }
            : { status, resolved_at: new Date(), resolved_by: actor.userId, file_resolved_by: null },
        )
        .where("id", "=", id)
        .execute();
      await this.projects.logProject(
        actor,
        projectId,
        status === "open" ? "comment.reopened" : `comment.${status}`,
        { id, status: c.status },
        { id, objectType: c.object_type, objectId: c.object_id, status },
        tx,
      );
    });
    if (changed) this.changed(projectId);
    return this.one(projectId, id, actor);
  }

  /**
   * Purpose: delete a comment. Its author (while they may comment) or the project's Owners and Editors. An agent
   * deletes only the comments it wrote itself: not its person's own, nor others' as their Owner or Editor, nor a
   * thread whose replies are not all its own. Deleting a thread's first comment deletes its replies. Audit `comment.deleted` with the number of
   * replies removed.
   */
  async remove(actor: ProjectActor, projectId: string, id: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const role = await this.projects.commentAccess(actor, projectId, tx, true);
      const c = await this.row(tx, projectId, id);
      // A person's own include those their agents wrote for them; an agent's own are only those it wrote.
      const mine =
        c.author_id === actor.userId && (!actor.agent || c.connection_id === actor.agent.connectionId);
      const moderator = !actor.agent && (role === "owner" || role === "editor");
      if (!mine && !moderator) throw new ForbiddenException("you can only delete your own comments");
      const replies = await tx
        .selectFrom("collab.comment")
        .select((eb) => eb.fn.countAll<number>().as("n"))
        .where("parent_id", "=", id)
        .executeTakeFirstOrThrow();
      // Deleting a thread's first comment deletes its replies, so an agent may do it only when they are all its own.
      if (actor.agent) {
        const others = await tx
          .selectFrom("collab.comment")
          .select("id")
          .where("parent_id", "=", id)
          .where((eb) =>
            eb.or([
              eb("author_id", "is", null),
              eb("author_id", "!=", actor.userId),
              eb("connection_id", "is", null),
              eb("connection_id", "!=", actor.agent!.connectionId),
            ]),
          )
          .limit(1)
          .executeTakeFirst();
        if (others) throw new ForbiddenException(OTHERS_REPLIED);
      }
      await tx.deleteFrom("collab.comment").where("id", "=", id).execute();
      await this.projects.logProject(
        actor,
        projectId,
        "comment.deleted",
        {
          id,
          objectType: c.object_type,
          objectId: c.object_id,
          authorId: c.author_id,
          replies: Number(replies.n),
        },
        null,
        tx,
      );
    });
    this.changed(projectId);
  }

  /**
   * Purpose: the new comments and replies on the projects the caller is a member of: written by someone else in
   * the last `NOTICE_DAYS` days, after the caller joined the project, and not yet read by the caller. Projects in
   * the bin or archived are left out, and so are public projects the caller only opens through their link.
   * Output: up to `MAX_NOTICES`, newest first, and the total (capped at `NOTICE_COUNT_CAP`). Reads only.
   */
  async notices(userId: string): Promise<{ total: number; mentions: number; comments: CommentNotice[] }> {
    const seen = narrowToToken(agentProjectFilter());
    const me = agentCall()?.connectionId ?? null;
    const base = this.db
      .selectFrom("collab.comment as c")
      .innerJoin("project.member as m", (j) =>
        j.onRef("m.project_id", "=", "c.project_id").on("m.user_id", "=", userId),
      )
      .innerJoin("project.project as p", "p.id", "c.project_id")
      .where("p.deleted_at", "is", null)
      .where("p.archived_at", "is", null)
      // An agent connection does not hear of projects its person hid from it (ADR-0035, agent extras).
      .$if(seen !== null && "only" in seen, (q) =>
        q.where("c.project_id", "in", [...(seen as { only: string[] }).only, NO_PROJECT]),
      )
      .$if(seen !== null && "except" in seen, (q) =>
        q.where("c.project_id", "not in", (seen as { except: string[] }).except),
      )
      .where((eb) => this.byOthers(eb, userId, me))
      .whereRef("c.created_at", ">", "m.created_at")
      .where("c.created_at", ">", sql<Date>`now() - make_interval(days => ${NOTICE_DAYS})`)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom("collab.comment_read as r")
              .select("r.comment_id")
              .whereRef("r.comment_id", "=", "c.id")
              .where("r.user_id", "=", userId),
          ),
        ),
      );
    const counted = await this.db
      .selectFrom(base.select("c.id").limit(NOTICE_COUNT_CAP).as("x"))
      .select((eb) => eb.fn.countAll<number>().as("n"))
      .executeTakeFirstOrThrow();
    const mentioned = await this.db
      .selectFrom(
        base
          .select("c.id")
          .where(
            me
              ? sql<boolean>`${me}::uuid = ANY(c.mention_agents)`
              : sql<boolean>`${userId}::uuid = ANY(c.mention_users)`,
          )
          .limit(NOTICE_COUNT_CAP)
          .as("x"),
      )
      .select((eb) => eb.fn.countAll<number>().as("n"))
      .executeTakeFirstOrThrow();
    const rows = await base
      .leftJoin("iam.user as a", "a.id", "c.author_id")
      .leftJoin("iam.user as rb", "rb.id", "c.resolved_by")
      .select([
        "c.id",
        "c.project_id",
        "p.name as project_name",
        "c.object_type",
        "c.object_id",
        "c.parent_id",
        "c.body",
        "c.author_id",
        "c.created_at",
        "c.edited_at",
        "c.resolved_at",
        "c.resolved_by",
        "a.display_name as author_name",
        "rb.display_name as resolved_by_name",
        "c.from_file",
        "c.file_author",
        "c.file_resolved_by",
        "c.status",
        "c.agent_name",
        "c.mention_users",
        "c.mention_agents",
        "c.lng",
        "c.lat",
        "c.object_label",
      ])
      .orderBy("c.created_at", "desc")
      .orderBy("c.id", "desc")
      .limit(MAX_NOTICES)
      .execute();
    const reader = { userId, agent: me };
    return {
      total: Number(counted.n),
      mentions: Number(mentioned.n),
      comments: rows.map((r) => ({
        ...this.comment(r, reader),
        projectId: r.project_id,
        projectName: r.project_name,
      })),
    };
  }

  /**
   * Purpose: mark comments as read by the caller, so they leave the bell: the given ids, or every new comment
   * (`all`). Ids of comments on projects the caller is not a member of are ignored. Side effect: writes
   * `collab.comment_read` rows (once per comment).
   */
  async markRead(userId: string, input: { ids?: string[]; all?: boolean }): Promise<void> {
    let ids = input.ids ?? [];
    if (input.all) {
      // Every comment that can be new, not only the first page the bell shows.
      const rest = await this.db
        .selectFrom("collab.comment as c")
        .innerJoin("project.member as m", (j) =>
          j.onRef("m.project_id", "=", "c.project_id").on("m.user_id", "=", userId),
        )
        .select("c.id")
        .where((eb) => this.byOthers(eb, userId, agentCall()?.connectionId ?? null))
        .whereRef("c.created_at", ">", "m.created_at")
        .where("c.created_at", ">", sql<Date>`now() - make_interval(days => ${NOTICE_DAYS})`)
        .limit(NOTICE_COUNT_CAP)
        .execute();
      ids = [...new Set([...ids, ...rest.map((r) => r.id)])];
    }
    if (ids.length === 0) return;
    const seen = narrowToToken(agentProjectFilter());
    const allowed = await this.db
      .selectFrom("collab.comment as c")
      .innerJoin("project.member as m", (j) =>
        j.onRef("m.project_id", "=", "c.project_id").on("m.user_id", "=", userId),
      )
      .select("c.id")
      .where("c.id", "in", ids)
      .$if(seen !== null && "only" in seen, (q) =>
        q.where("c.project_id", "in", [...(seen as { only: string[] }).only, NO_PROJECT]),
      )
      .$if(seen !== null && "except" in seen, (q) =>
        q.where("c.project_id", "not in", (seen as { except: string[] }).except),
      )
      .execute();
    if (allowed.length === 0) return;
    await this.db
      .insertInto("collab.comment_read")
      .values(allowed.map((r) => ({ user_id: userId, comment_id: r.id })))
      .onConflict((oc) => oc.columns(["user_id", "comment_id"]).doNothing())
      .execute();
  }

  // ---------------------------------------------------------------------------------------------------------

  /**
   * Purpose: the condition "written by someone other than the reader": by another person, or by an agent session
   * (one of the reader's own agents too, unless that session is the reader).
   */
  private byOthers(
    eb: ExpressionBuilder<{ c: DB["collab.comment"] }, "c">,
    userId: string,
    agent: string | null,
  ) {
    return eb.or([
      eb("c.author_id", "is", null),
      eb("c.author_id", "!=", userId),
      agent
        ? eb.and([eb("c.connection_id", "is not", null), eb("c.connection_id", "!=", agent)])
        : eb("c.connection_id", "is not", null),
    ]);
  }

  private async one(projectId: string, id: string, actor: ProjectActor): Promise<ProjectComment> {
    const r = await this.query(this.db)
      .where("c.project_id", "=", projectId)
      .where("c.id", "=", id)
      .executeTakeFirstOrThrow();
    return this.comment(r, actor);
  }

  private async row(db: Database, projectId: string, id: string) {
    const c = await db
      .selectFrom("collab.comment")
      .selectAll()
      .where("project_id", "=", projectId)
      .where("id", "=", id)
      .executeTakeFirst();
    if (!c) throw new NotFoundException("comment not found");
    return c;
  }

  private query(db: Database) {
    return db
      .selectFrom("collab.comment as c")
      .leftJoin("iam.user as a", "a.id", "c.author_id")
      .leftJoin("iam.user as rb", "rb.id", "c.resolved_by")
      .select([
        "c.id",
        "c.object_type",
        "c.object_id",
        "c.parent_id",
        "c.body",
        "c.author_id",
        "c.created_at",
        "c.edited_at",
        "c.resolved_at",
        "c.resolved_by",
        "a.display_name as author_name",
        "rb.display_name as resolved_by_name",
        "c.from_file",
        "c.file_author",
        "c.file_resolved_by",
        "c.status",
        "c.agent_name",
        "c.mention_users",
        "c.mention_agents",
        "c.lng",
        "c.lat",
        "c.object_label",
      ]);
  }

  private comment(
    r: {
      id: string;
      object_type: string;
      object_id: string;
      parent_id: string | null;
      body: string;
      author_id: string | null;
      created_at: Date;
      edited_at: Date | null;
      resolved_at: Date | null;
      resolved_by: string | null;
      author_name: string | null;
      resolved_by_name: string | null;
      from_file: boolean;
      file_author: string | null;
      file_resolved_by: string | null;
      status: CommentStatus;
      agent_name: string | null;
      mention_users: string[];
      mention_agents: string[];
      lng: number | null;
      lat: number | null;
      object_label: string | null;
    },
    reader: ProjectActor | { userId: string; agent: string | null },
  ): ProjectComment {
    const agent = "role" in reader ? (reader.agent?.connectionId ?? null) : reader.agent;
    return {
      id: r.id,
      objectType: r.object_type as CommentObjectType,
      objectId: r.object_id,
      parentId: r.parent_id,
      body: r.body,
      author: r.author_id ? { id: r.author_id, displayName: r.author_name } : null,
      agent: r.agent_name ? { name: r.agent_name } : null,
      createdAt: r.created_at.toISOString(),
      editedAt: iso(r.edited_at),
      status: r.status,
      resolvedAt: iso(r.resolved_at),
      resolvedBy: r.resolved_by ? { id: r.resolved_by, displayName: r.resolved_by_name } : null,
      mentions: { people: r.mention_users, agents: r.mention_agents },
      toReader: agent ? r.mention_agents.includes(agent) : r.mention_users.includes(reader.userId),
      at: r.lng !== null && r.lat !== null ? [r.lng, r.lat] : null,
      label: r.object_label,
      fromFile: r.from_file,
      fileAuthor: r.file_author,
      fileResolvedBy: r.file_resolved_by,
    };
  }
}
