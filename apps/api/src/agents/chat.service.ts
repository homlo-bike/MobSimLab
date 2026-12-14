import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { agentLabel } from "./agent-label";
import { sql } from "kysely";
import { LiveHub } from "../collab/live.hub";
import { DATABASE, type Database } from "../db/database";
import { type Participants, projectParticipants } from "../projects/participants";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";
import { CHAT_GROUPS, MAX_GROUP_MENTIONS, groupsReach } from "./chat-groups";

/** Longest chat message, characters. */
export const MAX_CHAT_CHARS = 4000;
/** Messages given at once, newest last. */
const PAGE = 200;
/** Refusal when the person writes privately to a session that is not one of their agents in the project. */
export const NOT_YOUR_AGENT = "that agent session does not work for you in this project";
/** Messages one person, or one agent session, may write a minute (edits included). */
export const CHAT_PER_MINUTE = 20;
/** Refusal past CHAT_PER_MINUTE. */
export const TOO_FAST = `at most ${CHAT_PER_MINUTE} chat messages a minute; wait a moment and write again`;
/** Refusal for a message id the reader does not see. */
export const NO_SUCH_MESSAGE = "no such message";
/** Refusal to edit or delete a message the reader may not change. */
export const NOT_YOURS =
  "you can only change your own messages (an Owner can delete any in a project-wide chat)";
/** Refusal for someone who is not a member of the project. */
export const MEMBERS_ONLY = "the agents chat is for the project's members";
/** Most people and agent sessions one message can @-mention. */
export const MAX_MENTIONS = 50;
/** Refusal of an @-mention of someone who is not in the tab. */
export const NOT_IN_CHAT = "you can only mention people and agents in this chat";

/** Who a message @-mentions: people (user ids), agent sessions (connection ids), and groups and teams. */
export interface Mentions {
  people: string[];
  agents: string[];
  /** `all`, `users`, `agents` or `team:<name>` (chat-groups.ts); absent: none. */
  groups?: string[];
}

/** Who takes part in the shared tab: people and agent sessions, by id and name. */
export type { Participants };

/** Refusal for a person who may not use agents, while the project's shared chat is not open to everyone. */
export const NO_CHAT =
  "your role does not include AI agents, and this project's shared agents chat is not open";

/** One message of the agents chat in a project. */
export interface ChatMessage {
  id: string;
  author: "person" | "agent";
  /** The agent session that wrote it (its client or token name), for an agent's message. */
  agentName: string | null;
  /** The person who wrote it, or whose agent wrote it. */
  personName: string;
  /** True when the reader wrote it, or one of the reader's own agents did. */
  mine: boolean;
  /** Null: the shared chat; else the agent session of the reader's private chat with it. */
  channel: string | null;
  /** The text; empty once deleted. */
  body: string;
  /** Who it is directed at. */
  mentions: Mentions;
  /** It @-mentions the reader (the person, or the reading agent session). */
  toReader: boolean;
  at: string;
  /** When its writer last edited it, or null. */
  editedAt: string | null;
  /** It was deleted (by its writer or a project Owner); only that it was is shown. */
  deleted: boolean;
  /** The reader wrote it (the person themselves, or this agent session) and may edit it. */
  canEdit: boolean;
  /** The reader may delete it: their own, or as an Owner any message of a project-wide chat. */
  canDelete: boolean;
}

/** One page of the chat: the messages, whether older ones remain, and the server's time for `since`. */
export interface ChatPage {
  messages: ChatMessage[];
  /** Messages older than the first one given remain (load them with `before`). */
  hasOlder: boolean;
  /** Messages already given that were edited or deleted since `since`. */
  changes: ChatMessage[];
  /** The server's time: the next read's `since`. */
  now: string;
}

/** Which part of the chat to read: the newest page, after an id, before an id; and changes since a time. */
export interface ChatRange {
  after?: string | null;
  before?: string | null;
  since?: string | null;
}

/** One of the person's agent sessions in a project: it has a private chat with them there. */
export interface ChatAgent {
  id: string;
  name: string;
}

/** Who reads or writes: the person (whether their role includes agents), or one of their agent sessions. */
export type ChatReader =
  { canUseAgents: boolean; agentConnectionId?: undefined } | { agentConnectionId: string };

/** What the person's Agents tab shows besides the messages. */
export interface ChatState {
  /** The shared tab is open to every member and all their agents. */
  shared: boolean;
  /** The reader may open or close it (an Owner). */
  canShare: boolean;
  /** The reader may write in the shared tab (open: Owners, Editors and Commenters; closed: their own chat). */
  canWriteShared: boolean;
  /** The reader's role includes AI agents: private tabs and their own shared chat. */
  canUseAgents: boolean;
}

/**
 * The agents chat of a project (ADR-0035, migration 0036), shown in the message console's Agents tab: a shared tab,
 * which is each person's own chat with all their agent sessions in the project, or, when the project's Owners
 * open it, one chat for every member and all their agents; and a private tab between a person and each of their
 * sessions, which nobody else reads, not even the project's Owners. Only members take part; an agent also only in
 * its session's projects (agent-call.ts).
 */
@Injectable()
export class AgentChatService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
    @Optional() private readonly live?: LiveHub,
  ) {}

  /** Purpose: refuse non-members and give the project's shared setting and the reader's role. */
  private async gate(actor: ProjectActor, projectId: string, reader: ChatReader) {
    const role = await this.projects.authorize(actor, projectId, "read");
    const member = await this.db
      .selectFrom("project.member")
      .select("role")
      .where("project_id", "=", projectId)
      .where("user_id", "=", actor.userId)
      .executeTakeFirst();
    if (!member) throw new ForbiddenException(MEMBERS_ONLY);
    const p = await this.db
      .selectFrom("project.project")
      .select("agent_chat_shared")
      .where("id", "=", projectId)
      .executeTakeFirstOrThrow();
    const canUseAgents = reader.agentConnectionId !== undefined || reader.canUseAgents;
    if (!p.agent_chat_shared && !canUseAgents) throw new ForbiddenException(NO_CHAT);
    // An agent session's team names, for team mentions.
    const teams =
      reader.agentConnectionId !== undefined
        ? ((
            await this.db
              .selectFrom("agent.connection")
              .select("teams")
              .where("id", "=", reader.agentConnectionId)
              .executeTakeFirst()
          )?.teams ?? [])
        : [];
    return { shared: p.agent_chat_shared, role, canUseAgents, teams };
  }

  /**
   * Purpose: what the reader's Agents tab shows besides the messages: whether the shared tab is open to everyone,
   * and what the reader may do. Throws: refusals of non-members and of people without a chat.
   */
  async state(actor: ProjectActor, projectId: string, reader: ChatReader): Promise<ChatState> {
    const g = await this.gate(actor, projectId, reader);
    return {
      shared: g.shared,
      canShare: g.role === "owner",
      canWriteShared: g.shared ? g.role !== "viewer" : g.canUseAgents,
      canUseAgents: g.canUseAgents,
    };
  }

  /** Purpose: the messages the reader sees in a project, with their writer's name, as a query to narrow. */
  private visible(projectId: string, shared: boolean, me: string, reader: ChatReader) {
    return this.db
      .selectFrom("agent.chat_message as m")
      .leftJoin("iam.user as u", "u.id", "m.user_id")
      .select([
        "m.id",
        "m.user_id",
        "m.connection_id",
        "m.author",
        "m.agent_name",
        "m.channel_id",
        "m.body",
        "m.mention_users",
        "m.mention_agents",
        "m.mention_groups",
        "m.created_at",
        "m.edited_at",
        "m.deleted_at",
      ])
      .select("u.display_name")
      .where("m.project_id", "=", projectId)
      .where((eb) =>
        eb.or([
          eb.and([eb("m.channel_id", "is", null), ...(shared ? [] : [eb("m.user_id", "=", me)])]),
          eb.and([
            eb("m.user_id", "=", me),
            reader.agentConnectionId !== undefined
              ? eb("m.channel_id", "=", reader.agentConnectionId)
              : eb("m.channel_id", "is not", null),
          ]),
        ]),
      );
  }

  /** Purpose: a stored message as the reader sees it, with what the reader may do to it. */
  private shape(
    r: {
      id: string;
      user_id: string;
      connection_id: string | null;
      author: "person" | "agent";
      agent_name: string | null;
      channel_id: string | null;
      body: string;
      mention_users: string[];
      mention_agents: string[];
      mention_groups: string[];
      created_at: Date;
      edited_at: Date | null;
      deleted_at: Date | null;
      display_name: string | null;
    },
    me: string,
    reader: ChatReader,
    moderator: boolean,
    teams: readonly string[] = [],
  ): ChatMessage {
    const own =
      reader.agentConnectionId !== undefined
        ? r.connection_id === reader.agentConnectionId
        : r.user_id === me && r.author === "person";
    const deleted = r.deleted_at !== null;
    return {
      id: String(r.id),
      author: r.author,
      agentName: r.agent_name,
      personName: r.display_name ?? "",
      mine: r.user_id === me,
      channel: r.channel_id,
      body: deleted ? "" : r.body,
      mentions: { people: r.mention_users, agents: r.mention_agents, groups: r.mention_groups },
      toReader:
        (reader.agentConnectionId !== undefined
          ? r.mention_agents.includes(reader.agentConnectionId)
          : r.mention_users.includes(me)) ||
        groupsReach(r.mention_groups, reader.agentConnectionId !== undefined, teams),
      at: r.created_at.toISOString(),
      editedAt: r.edited_at ? r.edited_at.toISOString() : null,
      deleted,
      canEdit: own && !deleted,
      canDelete: !deleted && (own || (moderator && r.channel_id === null)),
    };
  }

  /**
   * Purpose: the chat the reader sees in a project, oldest first: the newest 200, the 200 after a message id, or
   * the 200 before one (to load older messages); with `since`, also the given messages edited or deleted since.
   * The shared tab (the reader's own, or everyone's when the project opened it) and the reader's private chats; an
   * agent session sees only its own private chat. Throws: the project service's refusal, or a non-member's.
   */
  async page(
    actor: ProjectActor,
    projectId: string,
    range: ChatRange,
    reader: ChatReader,
  ): Promise<ChatPage> {
    const { shared, role, teams } = await this.gate(actor, projectId, reader);
    const me = actor.userId;
    const moderator = shared && role === "owner" && reader.agentConnectionId === undefined;
    const id = (v?: string | null) => (v && /^\d{1,18}$/.test(v) ? v : null);
    const now = new Date();
    let q = this.visible(projectId, shared, me, reader);
    const after = id(range.after);
    const before = id(range.before);
    if (after) q = q.where("m.id", ">", after);
    if (before) q = q.where("m.id", "<", before);
    const rows = await (after ? q.orderBy("m.id", "asc") : q.orderBy("m.id", "desc"))
      .limit(PAGE + 1)
      .execute();
    const more = rows.length > PAGE;
    const kept = rows.slice(0, PAGE);
    if (!after) kept.reverse();
    let changes: ChatMessage[] = [];
    const since = range.since ? new Date(range.since) : null;
    if (since && !Number.isNaN(since.getTime()) && after) {
      const changed = await this.visible(projectId, shared, me, reader)
        .where("m.changed_at", ">", since)
        .where("m.id", "<=", after)
        .orderBy("m.id")
        .limit(PAGE)
        .execute();
      changes = changed.map((r) => this.shape(r, me, reader, moderator, teams));
    }
    return {
      messages: kept.map((r) => this.shape(r, me, reader, moderator, teams)),
      // After an id the page grows toward the newest; otherwise more rows mean older ones remain.
      hasOlder: after ? false : more,
      changes,
      now: now.toISOString(),
    };
  }

  /** Purpose: the reader's chat, oldest first: the newest 200 or the 200 after a message id (agent tools). */
  async list(
    actor: ProjectActor,
    projectId: string,
    after: string | null,
    reader: ChatReader,
  ): Promise<ChatMessage[]> {
    return (await this.page(actor, projectId, { after }, reader)).messages;
  }

  /**
   * Purpose: chosen messages the reader sees, by id, oldest first (an agent reading the whole text of messages it
   * was given in brief). Ids the reader does not see are left out. Throws: the refusals of `gate`.
   */
  async byIds(
    actor: ProjectActor,
    projectId: string,
    ids: string[],
    reader: ChatReader,
  ): Promise<ChatMessage[]> {
    const { shared, role, teams } = await this.gate(actor, projectId, reader);
    const wanted = [...new Set(ids.filter((v) => /^\d{1,18}$/.test(v)))].slice(0, PAGE);
    if (!wanted.length) return [];
    const moderator = shared && role === "owner" && reader.agentConnectionId === undefined;
    const rows = await this.visible(projectId, shared, actor.userId, reader)
      .where("m.id", "in", wanted)
      .orderBy("m.id")
      .execute();
    return rows.map((r) => this.shape(r, actor.userId, reader, moderator, teams));
  }

  /**
   * Purpose: how far an agent session has read the chat of a project: the id of the newest message it was given,
   * or null before its first read (migration 0040). Throws: the refusals of `gate`.
   */
  async readPosition(actor: ProjectActor, projectId: string, connectionId: string): Promise<string | null> {
    await this.gate(actor, projectId, { agentConnectionId: connectionId });
    const r = await this.db
      .selectFrom("agent.chat_read")
      .select("last_read_id")
      .where("connection_id", "=", connectionId)
      .where("project_id", "=", projectId)
      .executeTakeFirst();
    return r ? String(r.last_read_id) : null;
  }

  /** Purpose: move an agent session's read position forward to a message id (never back). */
  async markRead(projectId: string, connectionId: string, messageId: string): Promise<void> {
    if (!/^\d{1,18}$/.test(messageId)) return;
    await this.db
      .insertInto("agent.chat_read")
      .values({ connection_id: connectionId, project_id: projectId, last_read_id: messageId })
      .onConflict((oc) =>
        oc.columns(["connection_id", "project_id"]).doUpdateSet({
          last_read_id: sql`greatest(agent.chat_read.last_read_id, excluded.last_read_id)`,
          read_at: new Date(),
        }),
      )
      .execute();
  }

  /** Purpose: refuse a writer past CHAT_PER_MINUTE messages and edits in the last minute (429). */
  private async rateLimit(projectId: string, userId: string, agentId: string | undefined): Promise<void> {
    const since = new Date(Date.now() - 60_000);
    const r = await this.db
      .selectFrom("agent.chat_message")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("user_id", "=", userId)
      .where("project_id", "=", projectId)
      .where((eb) =>
        agentId !== undefined
          ? eb("connection_id", "=", agentId)
          : eb.and([eb("connection_id", "is", null), eb("author", "=", "person")]),
      )
      .where((eb) => eb.or([eb("created_at", ">", since), eb("edited_at", ">", since)]))
      .executeTakeFirst();
    if (Number(r?.n ?? 0) >= CHAT_PER_MINUTE) throw new HttpException(TOO_FAST, 429);
  }

  /** Purpose: ping the windows that see a message: everyone in a project-wide chat, else the person's own. */
  private ping(projectId: string, userId: string, channel: string | null, shared: boolean): void {
    this.live?.chat(projectId, channel === null && shared ? null : userId);
  }

  /**
   * Purpose: edit one of the reader's own messages (a person's own, or this agent session's).
   * Output: the message. Side effects: the new text, `edited_at`; the readers' windows are pinged.
   * Throws: 404 for a message the reader does not see; 403 for one they may not edit; 429 when writing too fast.
   */
  async edit(
    actor: ProjectActor,
    projectId: string,
    messageId: string,
    body: string,
    reader: ChatReader,
  ): Promise<ChatMessage> {
    const { shared, teams } = await this.gate(actor, projectId, reader);
    const msg = await this.one(projectId, shared, actor.userId, reader, messageId);
    if (!this.shape(msg, actor.userId, reader, false).canEdit) throw new ForbiddenException(NOT_YOURS);
    await this.rateLimit(projectId, actor.userId, reader.agentConnectionId);
    const at = new Date();
    await this.db
      .updateTable("agent.chat_message")
      .set({ body: body.trim().slice(0, MAX_CHAT_CHARS), edited_at: at, changed_at: at })
      .where("id", "=", messageId)
      .execute();
    this.ping(projectId, actor.userId, msg.channel_id, shared);
    return this.shape(
      await this.one(projectId, shared, actor.userId, reader, messageId),
      actor.userId,
      reader,
      false,
      teams,
    );
  }

  /**
   * Purpose: delete a message: the reader's own, or, for an Owner, any message of a project-wide chat (moderation,
   * audited as `project.chat_message_deleted`). The text is removed; readers see that a message was deleted.
   * Throws: 404 for a message the reader does not see; 403 for one they may not delete.
   */
  async remove(actor: ProjectActor, projectId: string, messageId: string, reader: ChatReader): Promise<void> {
    const { shared, role } = await this.gate(actor, projectId, reader);
    const moderator = shared && role === "owner" && reader.agentConnectionId === undefined;
    const msg = await this.one(projectId, shared, actor.userId, reader, messageId);
    const seen = this.shape(msg, actor.userId, reader, moderator);
    if (!seen.canDelete) throw new ForbiddenException(NOT_YOURS);
    const at = new Date();
    await this.db.transaction().execute(async (tx) => {
      await tx
        .updateTable("agent.chat_message")
        .set({ body: "", deleted_at: at, deleted_by: actor.userId, changed_at: at })
        .where("id", "=", messageId)
        .execute();
      // An Owner deleting someone else's message leaves a trace; the text is not kept.
      if (msg.user_id !== actor.userId)
        await this.projects.logProject(
          actor,
          projectId,
          "project.chat_message_deleted",
          { message: String(msg.id), writer: msg.user_id, agent: msg.agent_name },
          null,
          tx,
        );
    });
    this.ping(projectId, actor.userId, msg.channel_id, shared);
  }

  /** Purpose: one message the reader sees, or 404. */
  private async one(projectId: string, shared: boolean, me: string, reader: ChatReader, messageId: string) {
    if (!/^\d{1,18}$/.test(messageId)) throw new NotFoundException(NO_SUCH_MESSAGE);
    const r = await this.visible(projectId, shared, me, reader)
      .where("m.id", "=", messageId)
      .executeTakeFirst();
    if (!r) throw new NotFoundException(NO_SUCH_MESSAGE);
    return r;
  }

  /**
   * Purpose: who takes part in the reader's shared tab, for @-mentions: every member and their agent sessions in
   * the project when it is open to everyone, else the person and their own sessions.
   */
  async participants(actor: ProjectActor, projectId: string, reader: ChatReader): Promise<Participants> {
    const { shared } = await this.gate(actor, projectId, reader);
    return this.inChat(projectId, shared ? null : actor.userId);
  }

  /** Purpose: the people and live agent sessions of a project, or only one person's (`only`). */
  private inChat(projectId: string, only: string | null): Promise<Participants> {
    return projectParticipants(this.db, projectId, only);
  }

  /**
   * Purpose: the person's agent sessions that work in a project (a session the person ticked it for, not revoked
   * or expired): each has a private chat tab. Inputs: the person, the project. Output: the sessions by name.
   */
  async agents(actor: ProjectActor, projectId: string): Promise<ChatAgent[]> {
    await this.projects.authorize(actor, projectId, "read");
    const rows = await this.db
      .selectFrom("agent.connection as c")
      .innerJoin("agent.session_project as s", "s.connection_id", "c.id")
      .select(["c.id", "c.name", "c.model"])
      .where("c.user_id", "=", actor.userId)
      .where("s.project_id", "=", projectId)
      .where("c.revoked_at", "is", null)
      .where((eb) => eb.or([eb("c.expires_at", "is", null), eb("c.expires_at", ">", new Date())]))
      .orderBy("c.created_at")
      .execute();
    return rows.map((r) => ({ id: r.id, name: agentLabel(r.name, r.model) }));
  }

  /**
   * Purpose: add a message to the agents chat of a project: the person's own, or one of their agent sessions'
   * (`agent`: the session's connection id and name). `channel` null writes to the shared tab (when the project
   * opened it to everyone, this needs a role that may comment); for the person a session id writes privately to
   * that session, and for an agent its own id writes privately to the person.
   * Output: the message. Side effects: a row in agent.chat_message.
   * Throws: 400 when the person names a session that is not one of their agents in the project, or an agent
   * names another session; the refusals of `gate` and of a role that may not comment.
   */
  async post(
    actor: ProjectActor,
    projectId: string,
    body: string,
    reader: ChatReader,
    agentName: string | null = null,
    channel: string | null = null,
    mentions: Mentions = { people: [], agents: [] },
  ): Promise<ChatMessage> {
    const { shared, canUseAgents, teams } = await this.gate(actor, projectId, reader);
    const agentId = reader.agentConnectionId;
    if (channel === null && shared) await this.projects.authorize(actor, projectId, "comment");
    if (channel === null && !shared && !canUseAgents) throw new ForbiddenException(NO_CHAT);
    if (channel !== null) {
      const ok =
        agentId !== undefined
          ? channel === agentId
          : canUseAgents && (await this.agents(actor, projectId)).some((a) => a.id === channel);
      if (!ok) throw new BadRequestException(NOT_YOUR_AGENT);
    }
    // Mentions name people and sessions in the shared tab; a private chat has only two parties.
    const people = [...new Set(mentions.people)];
    const agents = [...new Set(mentions.agents)];
    const groups = [...new Set((mentions.groups ?? []).map((g) => g.trim().toLowerCase()))];
    if (channel !== null && (people.length || agents.length || groups.length))
      throw new BadRequestException(NOT_IN_CHAT);
    if (people.length + agents.length > MAX_MENTIONS) throw new BadRequestException(NOT_IN_CHAT);
    if (groups.length > MAX_GROUP_MENTIONS) throw new BadRequestException(NOT_IN_CHAT);
    if (people.length || agents.length || groups.length) {
      const all = await this.inChat(projectId, shared ? null : actor.userId);
      const teamsInChat = new Set(all.agents.flatMap((x) => x.teams ?? []));
      if (
        !people.every((id) => all.people.some((x) => x.id === id)) ||
        !agents.every((id) => all.agents.some((x) => x.id === id)) ||
        !groups.every(
          (g) =>
            (CHAT_GROUPS as readonly string[]).includes(g) ||
            (g.startsWith("team:") && teamsInChat.has(g.slice(5))),
        )
      )
        throw new BadRequestException(NOT_IN_CHAT);
    }
    await this.rateLimit(projectId, actor.userId, agentId);
    const text = body.trim().slice(0, MAX_CHAT_CHARS);
    const r = await this.db
      .insertInto("agent.chat_message")
      .values({
        project_id: projectId,
        user_id: actor.userId,
        connection_id: agentId ?? null,
        channel_id: channel,
        mention_users: people,
        mention_agents: agents,
        mention_groups: groups,
        author: agentId !== undefined ? "agent" : "person",
        agent_name: agentId !== undefined ? (agentName ?? "").slice(0, 200) || "agent" : null,
        body: text,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    this.ping(projectId, actor.userId, channel, shared);
    return this.shape(
      await this.one(projectId, shared, actor.userId, reader, String(r.id)),
      actor.userId,
      reader,
      false,
      teams,
    );
  }

  /** Purpose: open or close the shared tab to every member and their agents. Owners only (audited). */
  async setShared(actor: ProjectActor, projectId: string, shared: boolean): Promise<void> {
    await this.projects.setAgentChatShared(actor, projectId, shared);
    // Who sees the All tab changed: every window reads its chat again.
    this.live?.chat(projectId, null);
  }
}
