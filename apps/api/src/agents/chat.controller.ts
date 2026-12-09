import { Body, Controller, ForbiddenException, Get, Param, Post, Query, Req } from "@nestjs/common";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { Requires } from "../iam/requires";
import type { ProjectActor } from "../projects/projects.service";
import { AgentChatService, MAX_CHAT_CHARS } from "./chat.service";
import { parse } from "../http/parse";

const uuid = z.uuid();
const listQuery = z.object({
  after: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
});
const postBody = z.object({ text: z.string().trim().min(1).max(MAX_CHAT_CHARS) });

/**
 * The person's side of their chat with their AI agents in a project (ADR-0035, migration 0036): the message
 * console's Agents tab reads it and writes to it. Only people who may connect agents have one.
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

  /** Purpose: the person's chat in the project, oldest first; `after` a message id for the newer ones only. */
  @Get()
  @Requires("agents.connect")
  async list(@Param("id") id: string, @Query() query: unknown, @Req() req: MslRequest) {
    const q = parse(listQuery, query);
    return { messages: await this.chat.list(this.actor(req), parse(uuid, id), q.after ?? null) };
  }

  /** Purpose: the person writes to their agents in the project. Body `{ text }`. */
  @Post()
  @Requires("agents.connect")
  async post(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(postBody, body);
    return { message: await this.chat.post(this.actor(req), parse(uuid, id), b.text) };
  }
}
