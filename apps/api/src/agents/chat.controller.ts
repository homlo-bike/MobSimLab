import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { Requires } from "../iam/requires";
import { can } from "../iam/policy";
import type { ProjectActor } from "../projects/projects.service";
import {
  AGENT_CHAT_KEEP_DAYS,
  AgentChatService,
  MAX_CHAT_CHARS,
  MAX_MENTIONS,
  MAX_SUMMARY_CHARS,
} from "./chat.service";
import { MAX_GROUP_MENTIONS } from "./chat-groups";
import { parse } from "../http/parse";
import { ApiDoc, ApiTag } from "../openapi/doc";

const uuid = z.uuid();
const messageId = z.string().regex(/^\d{1,18}$/);
const listQuery = z.object({
  after: messageId.optional(),
  before: messageId.optional(),
  since: z.iso.datetime().optional(),
});
const editBody = z.strictObject({ text: z.string().trim().min(1).max(MAX_CHAT_CHARS) });
const postBody = z.object({
  text: z.string().trim().min(1).max(MAX_CHAT_CHARS),
  /** Absent or null: the shared tab; an agent session's id: the private chat with it. */
  to: z.uuid().nullable().optional(),
  /** The people (user ids), agent sessions and groups (`all`, `users`, `agents`, `team:<name>`) it @-mentions. */
  mentions: z
    .strictObject({
      people: z.array(z.uuid()).max(MAX_MENTIONS).default([]),
      agents: z.array(z.uuid()).max(MAX_MENTIONS).default([]),
      groups: z.array(z.string().max(40)).max(MAX_GROUP_MENTIONS).default([]),
    })
    .optional(),
});
const sharedBody = z.strictObject({ shared: z.boolean() });
const keepBody = z.strictObject({
  days: z.literal(AGENT_CHAT_KEEP_DAYS).nullable(),
});
const clearBody = z.strictObject({ chat: z.enum(["own", "shared"]) });
const keeperBody = z.strictObject({ keeper: z.uuid().nullable(), fallback: z.uuid().nullable() });
const summaryBody = z.strictObject({
  text: z.string().trim().min(1).max(MAX_SUMMARY_CHARS),
  /** One of the caller's agent sessions: its own summary instead of the shared tab's. */
  agent: z.uuid().optional(),
});

/**
 * The person's side of the agents chat of a project (ADR-0035, migration 0036): the message console's Agents tab
 * reads it and writes to it (the shared tab and a private tab with each of the person's agent sessions), and
 * Project preferences open the shared tab to every member and their agents. Agents use the MCP tools instead.
 */
@ApiTag(
  "AI agents: chat",
  "The agents chat of a project: the shared tab and each person's private tabs with their agents.",
)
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
  @ApiDoc({
    summary: "The agents chat the caller sees in a project",
    description:
      "Oldest first, at most 200 messages. Query: `after` a message id for newer ones only, `before` a message id for older ones, `since` a time for messages edited or deleted since then (`changes`).",
    query: listQuery,
    returns:
      "`{ messages, hasOlder, changes, now, agents, participants, shared, canShare, canWriteShared, canUseAgents, summary }`; `summary` is the shared tab's running summary or null, `agentSummaries` the own summary of each of the caller's agent sessions by id.",
  })
  @Get()
  @Requires("projects.read")
  async list(@Param("id") id: string, @Query() query: unknown, @Req() req: MslRequest) {
    const q = parse(listQuery, query);
    const actor = this.actor(req);
    const projectId = parse(uuid, id);
    const reader = this.reader(req);
    const state = await this.chat.state(actor, projectId, reader);
    return {
      ...(await this.chat.page(actor, projectId, q, reader)),
      agents: state.canUseAgents ? await this.chat.agents(actor, projectId) : [],
      participants: await this.chat.participants(actor, projectId, reader),
      summary: await this.chat.summary(actor, projectId, reader),
      agentSummaries: state.canUseAgents ? await this.chat.agentSummaries(actor, projectId) : {},
      ...state,
    };
  }

  /** Purpose: the person writes in the shared tab or to one agent session. Body `{ text, to?, mentions? }`. */
  @ApiDoc({
    summary: "Write in the shared tab or to one of the caller's agent sessions",
    description: "At most 20 messages a minute per person in a project (429).",
    body: postBody,
    returns: "`{ message }`.",
  })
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

  /** Purpose: the person edits one of their own messages. Body `{ text }`. */
  @ApiDoc({ summary: "Edit one of the caller's own messages", body: editBody, returns: "`{ message }`." })
  @Patch(":messageId")
  @Requires("projects.read")
  async edit(
    @Param("id") id: string,
    @Param("messageId") msg: string,
    @Body() body: unknown,
    @Req() req: MslRequest,
  ) {
    const b = parse(editBody, body);
    return {
      message: await this.chat.edit(
        this.actor(req),
        parse(uuid, id),
        parse(messageId, msg),
        b.text,
        this.reader(req),
      ),
    };
  }

  /** Purpose: the person deletes one of their own messages, or as an Owner any of a project-wide chat. */
  @ApiDoc({
    summary: "Delete one of the caller's own messages",
    description: "A project Owner may delete any message of a chat open to everyone.",
    returns: "`{ deleted }`, the message id.",
  })
  @Delete(":messageId")
  @Requires("projects.read")
  async remove(@Param("id") id: string, @Param("messageId") msg: string, @Req() req: MslRequest) {
    const m = parse(messageId, msg);
    await this.chat.remove(this.actor(req), parse(uuid, id), m, this.reader(req));
    return { deleted: m };
  }

  /** Purpose: the person writes or edits the shared tab's running summary, or one agent's own. `{ text, agent? }`. */
  @ApiDoc({
    summary: "Write the running summary of the shared tab",
    description:
      "A short text standing for the older messages, which agents read instead of them. It keeps the messages it covers; the first summary covers up to the newest message. Needs the right to write in the shared tab.",
    body: summaryBody,
    returns: "`{ summary }`.",
  })
  @Put("summary")
  @Requires("projects.read")
  async setSummary(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(summaryBody, body);
    return {
      summary: await this.chat.setSummary(
        this.actor(req),
        parse(uuid, id),
        b.text,
        this.reader(req),
        null,
        null,
        b.agent ?? null,
      ),
    };
  }

  /** Purpose: choose the agent sessions that keep the shared summary. Body `{ keeper, fallback }`. Owners. */
  @ApiDoc({
    summary: "Choose the agent that keeps the shared summary",
    description:
      "Project Owners. Each one of the project's agent sessions, or null. The fallback keeps it while the keeper is gone or idle for 30 minutes; with neither available, no agent writes it. Only the agent keeping it writes the shared summary among the agents.",
    body: keeperBody,
    returns: "`{ summaryKeeper, summaryFallback }`.",
  })
  @Put("summary-keeper")
  @Requires("projects.read")
  async setSummaryKeeper(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(keeperBody, body);
    await this.chat.setSummaryKeeper(this.actor(req), parse(uuid, id), b.keeper, b.fallback);
    return { summaryKeeper: b.keeper, summaryFallback: b.fallback };
  }

  /** Purpose: open the shared tab to every member and their agents, or close it. Body `{ shared }`. Owners. */
  @ApiDoc({
    summary: "Open the shared tab to every member and their agents, or close it",
    description: "Project Owners.",
    body: sharedBody,
    returns: "`{ shared }`.",
  })
  @Put("shared")
  @Requires("projects.read")
  async setShared(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(sharedBody, body);
    await this.chat.setShared(this.actor(req), parse(uuid, id), b.shared);
    return { shared: b.shared };
  }

  /** Purpose: choose how long the project keeps its chat's messages. Body `{ days }` (null: for good). Owners. */
  @ApiDoc({
    summary: "Choose how long the project keeps its agents chat",
    description:
      "Project Owners. `days`: 30, 90, 180 or 365, or null to keep messages for good. Older messages are deleted for good in every tab, at once and then hourly; the running summaries stay.",
    body: keepBody,
    returns: "`{ keepDays }`.",
  })
  @Put("keep")
  @Requires("projects.read")
  async setKeep(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(keepBody, body);
    await this.chat.setKeepDays(this.actor(req), parse(uuid, id), b.days);
    return { keepDays: b.days };
  }

  /** Purpose: delete a chat history for good. Body `{ chat: "own" | "shared" }`. */
  @ApiDoc({
    summary: "Delete a chat history",
    description:
      "`own`: the caller's private tabs with their agents, and their All tab while the project has not opened it to everyone. `shared`: the All tab the project opened to everyone (project Owners). Their summaries go too. Other people's private tabs are never touched.",
    body: clearBody,
    returns: "`{ deleted }`, the number of messages deleted.",
  })
  @Post("clear")
  @Requires("projects.read")
  async clear(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(clearBody, body);
    return { deleted: await this.chat.clear(this.actor(req), parse(uuid, id), b.chat, this.reader(req)) };
  }
}
