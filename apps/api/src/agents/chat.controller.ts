import { Body, Controller, ForbiddenException, Get, Param, Post, Put, Query, Req } from "@nestjs/common";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { Requires } from "../iam/requires";
import { can } from "../iam/policy";
import type { ProjectActor } from "../projects/projects.service";
import { AgentChatService, MAX_CHAT_CHARS, MAX_MENTIONS } from "./chat.service";
import { parse } from "../http/parse";

const uuid = z.uuid();
const listQuery = z.object({
  after: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
});
const postBody = z.object({
  text: z.string().trim().min(1).max(MAX_CHAT_CHARS),
  /** Absent or null: the shared tab; an agent session's id: the private chat with it. */
  to: z.uuid().nullable().optional(),
  /** The people (user ids) and agent sessions the message @-mentions, in the shared tab. */
  mentions: z
    .strictObject({
      people: z.array(z.uuid()).max(MAX_MENTIONS).default([]),
      agents: z.array(z.uuid()).max(MAX_MENTIONS).default([]),
    })
    .optional(),
});
const sharedBody = z.strictObject({ shared: z.boolean() });

/**
 * The person's side of the agents chat of a project (ADR-0035, migration 0036): the message console's Agents tab
 * reads it and writes to it (the shared tab and a private tab with each of the person's agent sessions), and
 * Project preferences open the shared tab to every member and their agents. Agents use the MCP tools instead.
 */
@Controller("api/projects/:id/agent-chat")
export class AgentChatController {
  constructor(
    private readonly chat: AgentChatService,
    private readonly sessions: SessionService,
  ) {}

  private actor(req: MslRequest): ProjectActor {
    const s = req.session;
    if (!s) throw new ForbiddenException();
    return {
      userId: s.actor.userId,
      role: s.actor.role,
      ipHash: this.sessions.ipHash(req.ip),
      requestId: req.requestId ?? null,
    };
  }

  private reader(req: MslRequest) {
    return { canUseAgents: can(req.session?.actor ?? null, "agents.connect") };
  }

  /**
   * Purpose: the chat the person sees in the project, oldest first (`after` a message id for the newer ones only),
   * the person's agent sessions in the project (one private tab each), and whether the shared tab is open to
   * everyone and what the person may do there.
   */
  @Get()
  @Requires("projects.read")
  async list(@Param("id") id: string, @Query() query: unknown, @Req() req: MslRequest) {
    const q = parse(listQuery, query);
    const actor = this.actor(req);
    const projectId = parse(uuid, id);
    const reader = this.reader(req);
    const state = await this.chat.state(actor, projectId, reader);
    return {
      messages: await this.chat.list(actor, projectId, q.after ?? null, reader),
      agents: state.canUseAgents ? await this.chat.agents(actor, projectId) : [],
      participants: await this.chat.participants(actor, projectId, reader),
      ...state,
    };
  }

  /** Purpose: the person writes in the shared tab or to one agent session. Body `{ text, to?, mentions? }`. */
  @Post()
  @Requires("projects.read")
  async post(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(postBody, body);
    return {
      message: await this.chat.post(
        this.actor(req),
        parse(uuid, id),
        b.text,
        this.reader(req),
        null,
        b.to ?? null,
        b.mentions,
      ),
    };
  }

  /** Purpose: open the shared tab to every member and their agents, or close it. Body `{ shared }`. Owners. */
  @Put("shared")
  @Requires("projects.read")
  async setShared(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(sharedBody, body);
    await this.chat.setShared(this.actor(req), parse(uuid, id), b.shared);
    return { shared: b.shared };
  }
}
