import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { Requires } from "../iam/requires";
import { ApiDoc, ApiTag } from "../openapi/doc";
import { AssignmentsService } from "./assignments.service";
import { type Scope, SCOPE_IDS } from "./oauth";
import { MAX_SESSION_PROJECTS, OAuthError } from "./oauth.service";

const createBody = z
  .strictObject({
    name: z.string().trim().min(1).max(100),
    scopes: z.array(z.enum(SCOPE_IDS as [Scope, ...Scope[]])).min(1),
    expiresInDays: z.number().int().min(1).max(365),
    /** The one person the agent is for, or null when it is for a group. */
    userId: z.uuid().nullable(),
    /** The sign-in provider group the agent is for, or null when it is for one person. */
    group: z.string().trim().min(1).max(200).nullable(),
  })
  .refine((b) => (b.userId === null) !== (b.group === null), "give either userId or group");

const acceptBody = z.strictObject({
  /** The projects the agent's session works in, or null for an account session (chosen on purpose). */
  projectIds: z.array(z.uuid()).min(1).max(MAX_SESSION_PROJECTS).nullable(),
});

const UUID = /^[0-9a-f-]{36}$/i;

/** Purpose: a 400 with the Zod issues of a body that does not fit. */
function badRequest(e: z.ZodError): HttpException {
  return new HttpException(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "), 400);
}

/**
 * Agents Admins set up for people (ADR-0035, migration 0037) and the Admins' list of every connected agent.
 *
 * Admins: `GET /api/agents/admin/connections`, `GET /api/agents/admin/assignments`,
 * `POST /api/agents/admin/assignments`, `GET /api/agents/admin/groups`.
 * The person: `GET /api/agents/offers`, `POST /api/agents/offers/:id/accept`, `POST /api/agents/offers/:id/decline`.
 */
@ApiTag("AI agents", "The agent endpoint, agent connections, tokens, changes and proposals.")
@Controller("api/agents")
export class AssignmentsController {
  constructor(
    private readonly assignments: AssignmentsService,
    private readonly sessions: SessionService,
  ) {}

  private meta(req: MslRequest) {
    return {
      userId: req.session!.actor.userId,
      ipHash: this.sessions.ipHash(req.ip),
      requestId: req.requestId ?? null,
    };
  }

  /** Purpose: every connected agent of the instance and the person it belongs to (Admins). */
  @ApiDoc({
    summary: "Every connected agent of the instance and the person it belongs to",
    description: "Admins.",
  })
  @Get("admin/connections")
  @Requires("agents.manage")
  async allConnections() {
    return { connections: await this.assignments.allConnections() };
  }

  /** Purpose: the agents Admins set up, with how people answered (Admins). */
  @ApiDoc({ summary: "The agents Admins set up, with how people answered", description: "Admins." })
  @Get("admin/assignments")
  @Requires("agents.manage")
  async list() {
    return { assignments: await this.assignments.list() };
  }

  /** Purpose: group names to pick from when setting up an agent for a group (Admins). */
  @ApiDoc({
    summary: "Group names to pick from when setting up an agent for a group",
    description: "Admins.",
  })
  @Get("admin/groups")
  @Requires("agents.manage")
  async groups() {
    return { groups: await this.assignments.knownGroups() };
  }

  /**
   * Purpose: set up an agent for one person or a group (Admins). Body `{ name, scopes, expiresInDays, userId, group }`
   * with exactly one of userId and group. No token is made: each person accepts it in Connected agents.
   */
  @ApiDoc({
    summary: "Set up an agent for one person or a group",
    description:
      "Admins. Exactly one of `userId` and `group`. No token is made: each person accepts it in Connected agents.",
    body: createBody,
  })
  @Post("admin/assignments")
  @Requires("agents.manage")
  async create(@Body() body: unknown, @Req() req: MslRequest) {
    const b = createBody.safeParse(body);
    if (!b.success) throw badRequest(b.error);
    try {
      return await this.assignments.create(this.meta(req), b.data);
    } catch (e) {
      if (e instanceof OAuthError) throw new HttpException(e.description, e.status);
      throw e;
    }
  }

  /** Purpose: the agents Admins set up for the caller that wait for their answer. */
  @ApiDoc({
    summary: "The agents Admins set up for the caller that wait for their answer",
    returns: "`{ offers }`.",
  })
  @Get("offers")
  @Requires("agents.connect")
  async offers(@Req() req: MslRequest) {
    return { offers: await this.assignments.offers(req.session!.actor.userId) };
  }

  /**
   * Purpose: accept an agent an Admin set up. Body `{ projectIds }` (null for an account session). Output: the personal
   * access token, shown once, as for `POST /api/agents/tokens`.
   */
  @ApiDoc({
    summary: "Accept an agent an Admin set up",
    description: "`projectIds` are the projects its session works in, or null for an account session.",
    body: acceptBody,
    returns: "The personal access token, shown once, as for `POST /api/agents/tokens`.",
  })
  @Post("offers/:id/accept")
  @Requires("agents.connect")
  async accept(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    if (!UUID.test(id)) throw new NotFoundException();
    const b = acceptBody.safeParse(body);
    if (!b.success) throw badRequest(b.error);
    try {
      const r = await this.assignments.accept(this.meta(req), id, b.data.projectIds);
      if (!r) throw new NotFoundException();
      return r;
    } catch (e) {
      if (e instanceof OAuthError) throw new HttpException(e.description, e.status);
      throw e;
    }
  }

  /** Purpose: decline an agent an Admin set up. */
  @ApiDoc({ summary: "Decline an agent an Admin set up" })
  @Post("offers/:id/decline")
  @Requires("agents.connect")
  @HttpCode(200)
  async decline(@Param("id") id: string, @Req() req: MslRequest) {
    if (!UUID.test(id) || !(await this.assignments.decline(this.meta(req), id)))
      throw new NotFoundException();
    return { ok: true };
  }
}
