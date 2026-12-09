import { BadRequestException, ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { DATABASE, type Database } from "../db/database";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";

/** Longest chat message, characters. */
export const MAX_CHAT_CHARS = 4000;
/** Messages given at once, newest last. */
const PAGE = 200;
/** Refusal when the person writes privately to a session that is not one of their agents in the project. */
export const NOT_YOUR_AGENT = "that agent session does not work for you in this project";
/** Refusal for someone who is not a member of the project. */
export const MEMBERS_ONLY = "the agents chat is for the project's members";
/** Most people and agent sessions one message can @-mention. */
export const MAX_MENTIONS = 50;
/** Refusal of an @-mention of someone who is not in the tab. */
export const NOT_IN_CHAT = "you can only mention people and agents in this chat";

/** Who a message @-mentions: people (user ids) and agent sessions (connection ids). */
export interface Mentions {
  people: string[];
  agents: string[];
}

/** Who takes part in the shared tab: people and agent sessions, by id and name. */
export interface Participants {
  people: { id: string; name: string }[];
  agents: { id: string; name: string; personName: string }[];
}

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
  body: string;
  /** Who it is directed at. */
  mentions: Mentions;
  /** It @-mentions the reader (the person, or the reading agent session). */
  toReader: boolean;
  at: string;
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
    return { shared: p.agent_chat_shared, role, canUseAgents };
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

  /**
   * Purpose: the chat the reader sees in a project, oldest first: the latest 200, or those after a message id. The
   * shared tab (the reader's own, or everyone's when the project opened it) and the reader's private chats; an
   * agent session sees only its own private chat. Throws: the project service's refusal, or a non-member's.
   */
  async list(
    actor: ProjectActor,
    projectId: string,
    after: string | null,
    reader: ChatReader,
  ): Promise<ChatMessage[]> {
    const { shared } = await this.gate(actor, projectId, reader);
    const me = actor.userId;
    let q = this.db
      .selectFrom("agent.chat_message as m")
      .leftJoin("iam.user as u", "u.id", "m.user_id")
      .select([
        "m.id",
        "m.user_id",
        "m.author",
        "m.agent_name",
        "m.channel_id",
        "m.body",
        "m.mention_users",
        "m.mention_agents",
        "m.created_at",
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
    if (after && /^\d{1,18}$/.test(after)) q = q.where("m.id", ">", after);
    const rows = await q.orderBy("m.id", "desc").limit(PAGE).execute();
    return rows.reverse().map((r) => ({
      id: String(r.id),
      author: r.author,
      agentName: r.agent_name,
      personName: r.display_name ?? "",
      mine: r.user_id === me,
      channel: r.channel_id,
      body: r.body,
      mentions: { people: r.mention_users, agents: r.mention_agents },
      toReader:
        reader.agentConnectionId !== undefined
          ? r.mention_agents.includes(reader.agentConnectionId)
          : r.mention_users.includes(me),
      at: r.created_at.toISOString(),
    }));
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
  private async inChat(projectId: string, only: string | null): Promise<Participants> {
    let people = this.db
      .selectFrom("project.member as m")
      .innerJoin("iam.user as u", "u.id", "m.user_id")
      .select(["u.id", "u.display_name"])
      .where("m.project_id", "=", projectId);
    if (only) people = people.where("m.user_id", "=", only);
    let agents = this.db
      .selectFrom("agent.connection as c")
      .innerJoin("agent.session_project as s", "s.connection_id", "c.id")
      .innerJoin("project.member as m", (j) =>
        j.onRef("m.user_id", "=", "c.user_id").on("m.project_id", "=", projectId),
      )
      .innerJoin("iam.user as u", "u.id", "c.user_id")
      .select(["c.id", "c.name", "u.display_name"])
      .where("s.project_id", "=", projectId)
      .where("c.revoked_at", "is", null)
      .where((eb) => eb.or([eb("c.expires_at", "is", null), eb("c.expires_at", ">", new Date())]));
    if (only) agents = agents.where("c.user_id", "=", only);
    return {
      people: (await people.orderBy("u.display_name").execute()).map((r) => ({
        id: r.id,
        name: r.display_name ?? "",
      })),
      agents: (await agents.orderBy("c.created_at").execute()).map((r) => ({
        id: r.id,
        name: r.name,
        personName: r.display_name ?? "",
      })),
    };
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
      .select(["c.id", "c.name"])
      .where("c.user_id", "=", actor.userId)
      .where("s.project_id", "=", projectId)
      .where("c.revoked_at", "is", null)
      .where((eb) => eb.or([eb("c.expires_at", "is", null), eb("c.expires_at", ">", new Date())]))
      .orderBy("c.created_at")
      .execute();
    return rows.map((r) => ({ id: r.id, name: r.name }));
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
    const { shared, canUseAgents } = await this.gate(actor, projectId, reader);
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
    if (channel !== null && (people.length || agents.length)) throw new BadRequestException(NOT_IN_CHAT);
    if (people.length + agents.length > MAX_MENTIONS) throw new BadRequestException(NOT_IN_CHAT);
    if (people.length || agents.length) {
      const all = await this.inChat(projectId, shared ? null : actor.userId);
      if (
        !people.every((id) => all.people.some((x) => x.id === id)) ||
        !agents.every((id) => all.agents.some((x) => x.id === id))
      )
        throw new BadRequestException(NOT_IN_CHAT);
    }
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
        author: agentId !== undefined ? "agent" : "person",
        agent_name: agentId !== undefined ? (agentName ?? "").slice(0, 200) || "agent" : null,
        body: text,
      })
      .returning([
        "id",
        "author",
        "agent_name",
        "channel_id",
        "body",
        "mention_users",
        "mention_agents",
        "created_at",
      ])
      .executeTakeFirstOrThrow();
    const u = await this.db
      .selectFrom("iam.user")
      .select("display_name")
      .where("id", "=", actor.userId)
      .executeTakeFirst();
    return {
      id: String(r.id),
      author: r.author,
      agentName: r.agent_name,
      personName: u?.display_name ?? "",
      mine: true,
      channel: r.channel_id,
      body: r.body,
      mentions: { people: r.mention_users, agents: r.mention_agents },
      toReader: false,
      at: r.created_at.toISOString(),
    };
  }

  /** Purpose: open or close the shared tab to every member and their agents. Owners only (audited). */
  setShared(actor: ProjectActor, projectId: string, shared: boolean): Promise<void> {
    return this.projects.setAgentChatShared(actor, projectId, shared);
  }
}
