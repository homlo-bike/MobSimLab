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
import { checkTokenProject } from "../iam/api-tokens";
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
/** How long a project may keep its agents chat's messages, days (migration 0048); null keeps them for good. */
export const AGENT_CHAT_KEEP_DAYS = [30, 90, 180, 365] as const;
/** Refusal to delete the All tab's history of a project that did not open it to everyone, or by a non-Owner. */
export const NOT_SHARED_OWNER = "only the project's Owners delete the history of a chat open to everyone";
/** Refusal to delete an own chat history by someone whose role has no agents chat of their own. */
export const NO_OWN_CHAT = "your role has no agents chat of your own in this project";

/** Refusal for someone who is not a member of the project. */
export const MEMBERS_ONLY = "the agents chat is for the project's members";
/** Refusal of the shared summary to an agent that does not keep it now. */
export const NOT_KEEPER =
  "you do not keep the shared summary (the project's Owners choose its agent; read_chat_messages says you_keep_the_shared_summary when you do); write your own with own: true";
/** A keeper or fallback not active for this long hands the shared summary on, ms. */
export const KEEPER_IDLE_MS = 30 * 60_000;
/** Longest running summary of the chat, characters. */
export const MAX_SUMMARY_CHARS = 8000;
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

/** The running summary of a shared tab: a text standing for the messages up to `throughId` (migration 0042). */
export interface ChatSummary {
  text: string;
  /** The newest message it covers. */
  throughId: string;
  /** The agent session or the person who last wrote it. */
  by: string;
  byAgent: boolean;
  at: string;
  /** Messages of the shared tab after it. */
  newerMessages: number;
}

/** One page of the chat: the messages, whether older ones remain, and the server's time for `since`. */
export interface ChatPage {
  messages: ChatMessage[];
  /** Messages older than the first one given remain (load them with `before`). */
  hasOlder: boolean;
  /** Read after an id: messages newer than the last one given remain (read on after it). */
  hasNewer?: boolean;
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
  /** The agent session the project's Owners chose to keep the shared summary, or null. */
  summaryKeeper: string | null;
  /** The one they chose to keep it while the keeper is unavailable, or null. */
  summaryFallback: string | null;
  /** The agent session keeping it now (the keeper, else the fallback), or null when neither is available. */
  summaryKeptBy: string | null;
  /** Days the project keeps chat messages (AGENT_CHAT_KEEP_DAYS), or null: for good. Owners change it. */
  keepDays: number | null;
  /** When a chat history of the project was last deleted (windows then read the chat again), or null. */
  clearedAt: string | null;
  /** The reader may delete their own chat history: their private tabs, and their All tab while it is their own. */
  canClearOwn: boolean;
  /** The reader may delete the All tab the project opened to everyone (an Owner). */
  canClearShared: boolean;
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
  /**
   * When each writer (person, or agent session) last wrote in each project, newest last: messages, edits and summary
   * writes alike. Edits of one message and summary writes leave no new rows to count, so the limit keeps its own.
   */
  private readonly writes = new Map<string, number[]>();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
    @Optional() private readonly live?: LiveHub,
  ) {}

  /**
   * Purpose: refuse a chat write by an API token that may only read projects (a script with `projects:read`), so it
   * cannot post, edit, delete, summarise or clear, and cannot write into its person's private agent tabs, where an
   * agent takes messages as its person's own instructions. Nothing for a person's browser or an agent session.
   */
  private tokenMayWrite(projectId: string): void {
    checkTokenProject(projectId, "comment");
  }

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
      .select([
        "agent_chat_shared",
        "agent_chat_summary_keeper",
        "agent_chat_summary_fallback",
        "agent_chat_keep_days",
        "agent_chat_cleared_at",
      ])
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
    return {
      shared: p.agent_chat_shared,
      role,
      canUseAgents,
      teams,
      keeper: p.agent_chat_summary_keeper,
      fallback: p.agent_chat_summary_fallback,
      keepDays: p.agent_chat_keep_days,
      clearedAt: p.agent_chat_cleared_at,
    };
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
      summaryKeeper: g.keeper,
      summaryFallback: g.fallback,
      summaryKeptBy: await this.summaryKeeper(actor, projectId, reader),
      keepDays: g.keepDays,
      clearedAt: g.clearedAt ? g.clearedAt.toISOString() : null,
      canClearOwn: g.canUseAgents && reader.agentConnectionId === undefined,
      canClearShared: g.shared && g.role === "owner" && reader.agentConnectionId === undefined,
    };
  }

  /**
   * Purpose: the agent session that keeps the reader's shared summary now: the keeper the project's Owners chose,
   * else their fallback, while it is in the reader's shared tab and was active in the last KEEPER_IDLE_MS. Null
   * when neither is (no agent writes the shared summary then; the Agents tab warns). Throws: refusals of `gate`.
   */
  async summaryKeeper(actor: ProjectActor, projectId: string, reader: ChatReader): Promise<string | null> {
    const { shared, keeper, fallback } = await this.gate(actor, projectId, reader);
    const chosen = [keeper, fallback].filter((x): x is string => x !== null);
    if (!chosen.length) return null;
    const inTab = (await this.inChat(projectId, shared ? null : actor.userId)).agents.map((a) => a.id);
    const used = await this.db
      .selectFrom("agent.connection")
      .select(["id", "last_used_at"])
      .where("id", "in", chosen)
      .execute();
    const since = Date.now() - KEEPER_IDLE_MS;
    const active = (id: string) =>
      used.some((u) => u.id === id && u.last_used_at !== null && u.last_used_at.getTime() >= since);
    return chosen.find((x) => inTab.includes(x) && active(x)) ?? null;
  }

  /** Purpose: choose the agent sessions that keep the shared summary (keeper, fallback). Owners only (audited). */
  async setSummaryKeeper(
    actor: ProjectActor,
    projectId: string,
    keeper: string | null,
    fallback: string | null,
  ): Promise<void> {
    await this.projects.setAgentChatSummaryKeeper(actor, projectId, keeper, fallback);
    this.live?.chat(projectId, null);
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
          // The shared tab open to everyone holds what was written while it was open; what a person wrote to
          // their own agents while it was private stays theirs, shown to them but not to others or to agent
          // sessions, which could carry it into the shared summary (migration 0052).
          eb.and([
            eb("m.channel_id", "is", null),
            !shared
              ? eb("m.user_id", "=", me)
              : reader.agentConnectionId !== undefined
                ? eb("m.shared", "=", true)
                : eb.or([eb("m.shared", "=", true), eb("m.user_id", "=", me)]),
          ]),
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
      ...(after && more ? { hasNewer: true } : {}),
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

  /**
   * Purpose: which summary a read or write names, and whether the reader may see it: the shared tab's (`of` null;
   * one per project when the tab is open to everyone, else the person's own), or the own summary of one agent
   * session (`of` its id), which only that session and its person see. Throws: 403 for another's session.
   */
  private async summaryScope(actor: ProjectActor, projectId: string, reader: ChatReader, of: string | null) {
    const g = await this.gate(actor, projectId, reader);
    if (of === null) return { ...g, scope: g.shared ? "project" : actor.userId, agent: null };
    const mine =
      reader.agentConnectionId !== undefined
        ? reader.agentConnectionId === of
        : (await this.agents(actor, projectId)).some((x) => x.id === of);
    if (!mine) throw new ForbiddenException(NOT_YOUR_AGENT);
    return { ...g, scope: `agent:${of}`, agent: of };
  }

  /** Purpose: the messages meant for one agent session after an id, as many as `limit` (own summaries). */
  private async forAgentAfter(
    projectId: string,
    shared: boolean,
    me: string,
    agent: string,
    after: string,
    limit: number,
  ) {
    const reader = { agentConnectionId: agent };
    const teams =
      (
        await this.db
          .selectFrom("agent.connection")
          .select("teams")
          .where("id", "=", agent)
          .executeTakeFirst()
      )?.teams ?? [];
    const rows = await this.visible(projectId, shared, me, reader)
      .where("m.id", ">", after)
      .orderBy("m.id")
      .limit(limit)
      .execute();
    return rows
      .map((r) => this.shape(r, me, reader, false, teams))
      .filter(
        (m) =>
          m.channel !== null ||
          m.toReader ||
          (m.author === "person" && m.mine) ||
          (m.author === "agent" && m.canEdit),
      );
  }

  /**
   * Purpose: a running summary (migration 0042), or null when none was written: the shared tab's (`of` null), or
   * the own summary of one agent session (`of` its id: what was meant for it, its private tab included). Its text,
   * the newest message it covers, who wrote it and when, and how many messages it does not cover yet.
   * Throws: the refusals of `gate`; 403 for an agent session that is not the reader or the reader's.
   */
  async summary(
    actor: ProjectActor,
    projectId: string,
    reader: ChatReader,
    of: string | null = null,
  ): Promise<ChatSummary | null> {
    const { shared, scope, agent } = await this.summaryScope(actor, projectId, reader, of);
    const r = await this.db
      .selectFrom("agent.chat_summary as s")
      .leftJoin("iam.user as u", "u.id", "s.user_id")
      .select(["s.body", "s.through_id", "s.agent_name", "s.updated_at", "u.display_name"])
      .where("s.project_id", "=", projectId)
      .where("s.scope", "=", scope)
      .executeTakeFirst();
    if (!r) return null;
    let newerMessages: number;
    if (agent !== null)
      newerMessages = (
        await this.forAgentAfter(projectId, shared, actor.userId, agent, String(r.through_id), 1000)
      ).length;
    else {
      // The shared tab's messages after it, as `visible` gives that tab.
      let newer = this.db
        .selectFrom("agent.chat_message")
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .where("project_id", "=", projectId)
        .where("channel_id", "is", null)
        .where("id", ">", String(r.through_id));
      // The summary of a tab open to everyone covers only what was written while it was open.
      newer = shared ? newer.where("shared", "=", true) : newer.where("user_id", "=", actor.userId);
      newerMessages = Number((await newer.executeTakeFirst())?.n ?? 0);
    }
    return {
      text: r.body,
      throughId: String(r.through_id),
      by: r.agent_name ?? r.display_name ?? "",
      byAgent: r.agent_name !== null,
      at: r.updated_at.toISOString(),
      newerMessages,
    };
  }

  /**
   * Purpose: the own summaries of the person's agent sessions in a project, by session id (each shown in that
   * session's private tab). Throws: the refusals of `gate`.
   */
  async agentSummaries(actor: ProjectActor, projectId: string): Promise<Record<string, ChatSummary>> {
    const out: Record<string, ChatSummary> = {};
    const reader = { canUseAgents: true };
    for (const a of await this.agents(actor, projectId)) {
      const s = await this.summary(actor, projectId, reader, a.id);
      if (s) out[a.id] = s;
    }
    return out;
  }

  /**
   * Purpose: write a running summary: the shared tab's (`of` null; the writer needs the right to write there), or
   * the own summary of one agent session (`of` its id; that session or its person). A text standing for the
   * messages up to `throughId` (absent: the one the summary covered, or the newest the summary's reader sees).
   * Side effects: the summary row; the readers' windows are pinged. Throws: 404 for a message the reader does not
   * see, or a private one for the shared summary; 403 for another's session; the refusals of `gate`.
   */
  async setSummary(
    actor: ProjectActor,
    projectId: string,
    text: string,
    reader: ChatReader,
    agentName: string | null = null,
    throughId: string | null = null,
    of: string | null = null,
  ): Promise<ChatSummary> {
    const { shared, canUseAgents, scope, agent } = await this.summaryScope(actor, projectId, reader, of);
    this.tokenMayWrite(projectId);
    if (agent === null) {
      if (shared) await this.projects.authorize(actor, projectId, "comment");
      else if (!canUseAgents) throw new ForbiddenException(NO_CHAT);
      // Among agents, only the keeper the Owners chose writes the shared summary; people may always edit it.
      if (reader.agentConnectionId !== undefined) {
        if ((await this.summaryKeeper(actor, projectId, reader)) !== reader.agentConnectionId)
          throw new ForbiddenException(NOT_KEEPER);
      }
    }
    // The messages the summary stands for: the shared tab, or all the session sees.
    const seenBy: ChatReader = agent !== null ? { agentConnectionId: agent } : reader;
    let through = throughId;
    if (through === null) {
      const old = await this.db
        .selectFrom("agent.chat_summary")
        .select("through_id")
        .where("project_id", "=", projectId)
        .where("scope", "=", scope)
        .executeTakeFirst();
      let newest = this.visible(projectId, shared, actor.userId, seenBy);
      if (agent === null) newest = newest.where("m.channel_id", "is", null);
      through = old
        ? String(old.through_id)
        : ((await newest.orderBy("m.id", "desc").limit(1).executeTakeFirst())?.id ?? null);
      if (through === null) throw new BadRequestException(NO_SUCH_MESSAGE);
    } else if (
      (await this.one(projectId, shared, actor.userId, seenBy, through)).channel_id !== null &&
      agent === null
    )
      throw new NotFoundException(NO_SUCH_MESSAGE);
    await this.rateLimit(projectId, actor.userId, reader.agentConnectionId);
    const writer = reader.agentConnectionId;
    const row = {
      body: text.trim().slice(0, MAX_SUMMARY_CHARS),
      through_id: String(through),
      user_id: actor.userId,
      connection_id: writer ?? null,
      agent_name: writer !== undefined ? (agentName ?? "").slice(0, 200) || "agent" : null,
      updated_at: new Date(),
    };
    await this.db
      .insertInto("agent.chat_summary")
      .values({ project_id: projectId, scope, ...row })
      .onConflict((oc) => oc.columns(["project_id", "scope"]).doUpdateSet(row))
      .execute();
    this.ping(projectId, actor.userId, agent, shared);
    return (await this.summary(actor, projectId, reader, of))!;
  }

  /**
   * Purpose: refuse a writer past CHAT_PER_MINUTE writes in the last minute (429): new messages, edits (also of the
   * same message again) and summary writes. Counted here as they happen, and against the stored messages too, so
   * the limit holds across a restart. Side effects: the write is counted as soon as this count lets it through.
   */
  private async rateLimit(projectId: string, userId: string, agentId: string | undefined): Promise<void> {
    const now = Date.now();
    const key = `${projectId}/${userId}/${agentId ?? ""}`;
    // Forget writers quiet for a minute, so the map stays as small as the people writing now.
    if (this.writes.size > 10_000)
      for (const [k, ts] of this.writes) if (!ts.some((t) => t > now - 60_000)) this.writes.delete(k);
    const recent = (this.writes.get(key) ?? []).filter((t) => t > now - 60_000);
    // Counted before anything is awaited, so writes sent at the same moment cannot all pass on the same count.
    const over = recent.length >= CHAT_PER_MINUTE;
    if (!over) recent.push(now);
    this.writes.set(key, recent);
    if (over) throw new HttpException(TOO_FAST, 429);
    const since = new Date(now - 60_000);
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
    this.tokenMayWrite(projectId);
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
    this.tokenMayWrite(projectId);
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
    this.tokenMayWrite(projectId);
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
        // Read with the insert, so a message written as an Owner closes the tab is not shown to everyone.
        shared:
          channel === null
            ? sql<boolean>`(SELECT agent_chat_shared FROM project.project WHERE id = ${projectId})`
            : false,
        mention_users: people,
        mention_agents: agents,
        mention_groups: groups,
        author: agentId !== undefined ? "agent" : "person",
        agent_name: agentId !== undefined ? (agentName ?? "").slice(0, 200) || "agent" : null,
        body: text,
      })
      .returning(["id", "shared"])
      .executeTakeFirstOrThrow();
    // Pinged and read back as it was stored: the tab may have opened or closed since `gate` read it.
    const stored = channel === null ? r.shared : shared;
    this.ping(projectId, actor.userId, channel, stored);
    return this.shape(
      await this.one(projectId, stored, actor.userId, reader, String(r.id)),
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

  /**
   * Purpose: choose how long the project keeps its chat's messages (AGENT_CHAT_KEEP_DAYS, or null for good), in
   * every tab. Owners only (audited). Side effects: messages older than that are deleted at once (and then hourly
   * by ChatRetention); every window is pinged.
   */
  async setKeepDays(actor: ProjectActor, projectId: string, days: number | null): Promise<void> {
    await this.projects.setAgentChatKeepDays(actor, projectId, days);
    if (days !== null) await deleteExpiredChat(this.db, projectId);
    this.live?.chat(projectId, null);
  }

  /**
   * Purpose: delete a chat history for good. `own`: the person's private tabs with their agent sessions, and their
   * All tab while the project has not opened it to everyone, with the summaries of those (their own and their
   * sessions'). `shared`: the All tab the project opened to everyone, with its summary (Owners). Private tabs of
   * others are never touched. Output: how many messages were deleted. Side effects: `agent_chat_cleared_at`, so
   * open windows read the chat again; audit `project.agent_chat_cleared` (counts only, no text).
   * Throws: 403 NO_OWN_CHAT / NOT_SHARED_OWNER; the refusals of `gate`.
   */
  async clear(
    actor: ProjectActor,
    projectId: string,
    which: "own" | "shared",
    reader: ChatReader,
  ): Promise<number> {
    const state = await this.state(actor, projectId, reader);
    this.tokenMayWrite(projectId);
    if (which === "own" && !state.canClearOwn) throw new ForbiddenException(NO_OWN_CHAT);
    if (which === "shared") {
      if (!state.canClearShared) throw new ForbiddenException(NOT_SHARED_OWNER);
      // Checked again against the database's role, in case it changed since the state was read.
      await this.projects.authorize(actor, projectId, "manage");
    }
    const me = actor.userId;
    const at = new Date();
    const deleted = await this.db.transaction().execute(async (tx) => {
      let q = tx.deleteFrom("agent.chat_message").where("project_id", "=", projectId);
      // Only the messages written while the tab was open to everyone; what people wrote while it was private
      // stays theirs (migration 0052).
      if (which === "shared") q = q.where("channel_id", "is", null).where("shared", "=", true);
      else {
        // The person's own rows: private tabs, and the All tab too while it is their own. While it is open to
        // everyone, also what they wrote in it while it was private, which only they see.
        q = q.where("user_id", "=", me);
        if (state.shared)
          q = q.where((eb) => eb.or([eb("channel_id", "is not", null), eb("shared", "=", false)]));
      }
      const r = await q.executeTakeFirst();
      const n = Number(r.numDeletedRows ?? 0);
      const own = await tx.selectFrom("agent.connection").select("id").where("user_id", "=", me).execute();
      const scopes =
        which === "shared"
          ? ["project"]
          : [...(state.shared ? [] : [me]), ...own.map((c) => `agent:${c.id}`)];
      if (scopes.length)
        await tx
          .deleteFrom("agent.chat_summary")
          .where("project_id", "=", projectId)
          .where("scope", "in", scopes)
          .execute();
      await tx
        .updateTable("project.project")
        .set({ agent_chat_cleared_at: at })
        .where("id", "=", projectId)
        .execute();
      await this.projects.logProject(
        actor,
        projectId,
        "project.agent_chat_cleared",
        null,
        { chat: which, messages: n },
        tx,
      );
      return n;
    });
    this.live?.chat(projectId, which === "shared" ? null : me);
    return deleted;
  }
}

/** Messages deleted at once by the chat upkeep, so one statement never holds many rows for long. */
const EXPIRE_BATCH = 5000;

/**
 * Purpose: delete the agents chat messages older than their project keeps them (`agent_chat_keep_days`), of one
 * project or of all, a batch at a time. Output: how many were deleted.
 */
export async function deleteExpiredChat(db: Database, projectId: string | null = null): Promise<number> {
  let total = 0;
  for (;;) {
    const { rows } = await sql<{ n: number }>`
      WITH gone AS (
        DELETE FROM agent.chat_message
        WHERE id IN (
          SELECT m.id FROM agent.chat_message m
          JOIN project.project p ON p.id = m.project_id
          WHERE p.agent_chat_keep_days IS NOT NULL
            AND m.created_at < now() - make_interval(days => p.agent_chat_keep_days)
            ${projectId ? sql`AND m.project_id = ${projectId}` : sql``}
          LIMIT ${EXPIRE_BATCH}
        )
        RETURNING 1
      )
      SELECT count(*)::int AS n FROM gone`.execute(db);
    const n = Number(rows[0]?.n ?? 0);
    total += n;
    if (n < EXPIRE_BATCH) return total;
  }
}
