import { Inject, Injectable } from "@nestjs/common";
import { DATABASE, type Database } from "../db/database";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";

/** Longest chat message, characters. */
export const MAX_CHAT_CHARS = 4000;
/** Messages given at once, newest last. */
const PAGE = 200;

/** One message of a person's chat with their agents in a project. */
export interface ChatMessage {
  id: string;
  author: "person" | "agent";
  /** The agent session that wrote it (its client or token name), for an agent's message. */
  agentName: string | null;
  body: string;
  at: string;
}

/**
 * A chat between a person and their AI agents in one project (ADR-0035, migration 0036), shown in the message
 * console's Agents tab. Private to the person: their own agent sessions of that project read and write it, and
 * nobody else does, not even the project's Owners. Reading and writing need read access to the project (for an
 * agent, also its session's project, agent-call.ts).
 */
@Injectable()
export class AgentChatService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
  ) {}

  /**
   * Purpose: the person's chat in a project, oldest first: the latest 200, or those after a message id.
   * Inputs: the person (or their agent), the project, and the id of the last message seen.
   * Throws: the project service's refusal (not found, no access).
   */
  async list(actor: ProjectActor, projectId: string, after?: string | null): Promise<ChatMessage[]> {
    await this.projects.authorize(actor, projectId, "read");
    let q = this.db
      .selectFrom("agent.chat_message")
      .select(["id", "author", "agent_name", "body", "created_at"])
      .where("project_id", "=", projectId)
      .where("user_id", "=", actor.userId);
    if (after && /^\d{1,18}$/.test(after)) q = q.where("id", ">", after);
    const rows = await q.orderBy("id", "desc").limit(PAGE).execute();
    return rows.reverse().map((r) => ({
      id: String(r.id),
      author: r.author,
      agentName: r.agent_name,
      body: r.body,
      at: r.created_at.toISOString(),
    }));
  }

  /**
   * Purpose: add a message to the person's chat in a project: the person's own, or one of their agent sessions'
   * (`agent`: the session's connection id and name). Output: the message. Side effects: a row in agent.chat_message.
   */
  async post(
    actor: ProjectActor,
    projectId: string,
    body: string,
    agent?: { connectionId: string; name: string },
  ): Promise<ChatMessage> {
    await this.projects.authorize(actor, projectId, "read");
    const text = body.trim().slice(0, MAX_CHAT_CHARS);
    const r = await this.db
      .insertInto("agent.chat_message")
      .values({
        project_id: projectId,
        user_id: actor.userId,
        connection_id: agent?.connectionId ?? null,
        author: agent ? "agent" : "person",
        agent_name: agent ? agent.name.slice(0, 200) || "agent" : null,
        body: text,
      })
      .returning(["id", "author", "agent_name", "body", "created_at"])
      .executeTakeFirstOrThrow();
    return {
      id: String(r.id),
      author: r.author,
      agentName: r.agent_name,
      body: r.body,
      at: r.created_at.toISOString(),
    };
  }
}
