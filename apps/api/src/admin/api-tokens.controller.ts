import { Body, Controller, Delete, ForbiddenException, Get, Param, Post, Req } from "@nestjs/common";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { parse } from "../http/parse";
import {
  API_TOKEN_DEFAULT_DAYS,
  API_TOKEN_MAX_DAYS,
  API_TOKEN_MAX_PROJECTS,
  ApiTokenService,
} from "../iam/api-token.service";
import { API_PERMISSION_IDS, API_PERMISSIONS, type ApiPermission } from "../iam/api-tokens";
import { Requires } from "../iam/requires";
import { ApiDoc, ApiTag } from "../openapi/doc";
import type { AdminActor } from "./users.service";

const uuid = z.uuid();
const createBody = z.strictObject({
  name: z.string().trim().min(1).max(100),
  permissions: z
    .array(z.enum(API_PERMISSION_IDS as [ApiPermission, ...ApiPermission[]]))
    .min(1)
    .max(API_PERMISSION_IDS.length),
  projects: z.union([z.literal("all"), z.array(uuid).max(API_TOKEN_MAX_PROJECTS)]),
  expiresInDays: z.number().int().min(1).max(API_TOKEN_MAX_DAYS).default(API_TOKEN_DEFAULT_DAYS),
});

/**
 * Administration → API tokens: tokens for scripts that call the REST API (docs/api/README.md). Owners and Admins
 * make them, choosing what each may do and which projects it reaches; any Owner or Admin may revoke any token.
 * These routes need a signed-in Owner or Admin: a token can never make or revoke tokens.
 */
@ApiTag("Administration: API tokens", "Tokens for scripts that call this API, made by Owners and Admins.")
@Controller("api/admin/api-tokens")
export class ApiTokensController {
  constructor(
    private readonly tokens: ApiTokenService,
    private readonly sessions: SessionService,
  ) {}

  private actor(req: MslRequest): AdminActor {
    const s = req.session;
    if (!s) throw new ForbiddenException();
    return {
      userId: s.actor.userId,
      role: s.actor.role,
      ipHash: this.sessions.ipHash(req.ip),
      requestId: req.requestId ?? null,
    };
  }

  /** Purpose: every token, newest first, with the permissions there are. */
  @Get()
  @ApiDoc({
    summary: "List API tokens",
    description:
      "Every token of the instance, newest first, whoever made it. The tokens themselves are never shown again.",
    returns: "`{ tokens, permissions, defaultDays, maxDays }`.",
  })
  @Requires("tokens.manage")
  async list() {
    return {
      tokens: await this.tokens.list(),
      permissions: API_PERMISSION_IDS.map((id) => ({ id, label: API_PERMISSIONS[id] })),
      defaultDays: API_TOKEN_DEFAULT_DAYS,
      maxDays: API_TOKEN_MAX_DAYS,
    };
  }

  /** Purpose: make a token. Output: `{ token, row }`; the token is shown only in this answer. */
  @Post()
  @ApiDoc({
    summary: "Make an API token",
    description:
      '`projects` is `"all"` (every project you are a member of) or the ids of chosen projects you are a member of. The token acts with your rights, capped by its permissions. `expiresInDays` defaults to 90 and is at most 365.',
    returns: "`{ token, row }`. The token is shown only in this answer.",
    body: createBody,
  })
  @Requires("tokens.manage")
  async create(@Body() body: unknown, @Req() req: MslRequest) {
    return this.tokens.create(this.actor(req), parse(createBody, body));
  }

  /** Purpose: revoke a token; scripts using it are refused from their next request. */
  @Delete(":id")
  @ApiDoc({
    summary: "Revoke an API token",
    description: "Scripts using it are refused from their next request.",
  })
  @Requires("tokens.manage")
  async revoke(@Param("id") id: string, @Req() req: MslRequest) {
    return { tokens: await this.tokens.revoke(this.actor(req), parse(uuid, id)) };
  }
}
