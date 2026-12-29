import { randomUUID } from "node:crypto";
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { BACKGROUND_HEADER, type MslRequest, SessionService } from "../auth/session.service";
import { addToLogContext, currentLogContext } from "../logging/context";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { ApiTokenService } from "./api-token.service";
import { bearerApiToken, setApiTokenCall, tokenAllows } from "./api-tokens";
import { type Action, can } from "./policy";
import { MemoryBuckets, RATE_LIMIT_KEY, RateLimitService } from "./rate-limit.service";
import { BEARER_KEY, CROSS_ORIGIN_KEY, PUBLIC_KEY, REQUIRES_KEY } from "./requires";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Global guard on every route (05 §3.2, §3.4, §3.5):
 * 1. applies the per-IP sign-in rate limit on routes marked `@AuthRateLimit`;
 * 2. resolves the session cookie;
 * 3. for state-changing methods, requires a same-origin `Origin` (or `Referer`) and, with a session, a valid
 *    `X-CSRF-Token`;
 * 4. enforces `@Requires(action)` through the policy table. Routes with neither `@Requires` nor `@Public`
 *    are refused (and a test fails the build);
 * 5. applies the per-user write rate limit to state-changing requests, and the per-user map-data limit to routes
 *    marked `@MapRateLimit`.
 *
 * A request with an API token (`Authorization: Bearer msl_api_…`, docs/api/README.md) is not a browser's: its
 * cookies are ignored, so neither the origin check nor the CSRF token applies. It acts as the token's maker,
 * capped by the token's permissions and projects; a bad token is refused, never treated as signed out.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  /** Refused requests that may be an attack (WARN, so they are also kept in the database for 30 days). */
  private readonly security = new Logger("security");
  /** The per-user map-data buckets (`@MapRateLimit`), in memory: they are checked on every tile. */
  private readonly mapBuckets = new MemoryBuckets();

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly limits: RateLimitService,
    private readonly apiTokens: ApiTokenService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<MslRequest>();
    req.requestId = currentLogContext()?.requestId ?? randomUUID();
    const params = (req.params ?? {}) as Record<string, string | undefined>;
    addToLogContext({
      projectId: req.path.startsWith("/api/projects/") ? params.id : undefined,
      runId: params.runId,
    });
    const targets = [ctx.getHandler(), ctx.getClass()];
    const bucket = this.reflector.getAllAndOverride<string>(RATE_LIMIT_KEY, targets);
    if (bucket === "auth") {
      const key = `auth:${ctx.getHandler().name}:${req.ip ?? "unknown"}`;
      await this.limit(ctx, key, this.config.rateLimits.authPerMinute);
    }
    // Cookie-less machine routes: OAuth endpoints and the bearer-token MCP endpoint (ADR-0035). They never
    // read the session cookie, so a cross-site request cannot ride on it and the origin check is not needed.
    if (
      this.reflector.getAllAndOverride<boolean>(BEARER_KEY, targets) ||
      this.reflector.getAllAndOverride<boolean>(CROSS_ORIGIN_KEY, targets)
    )
      return true;
    const apiToken = bearerApiToken(req.header("authorization"));
    if (apiToken) return this.withApiToken(ctx, req, apiToken, targets);
    const token = (req.cookies as Record<string, string> | undefined)?.[this.sessions.cookieName];
    // A page asking on its own (polls while the person is away) does not count as the person using the app, so it
    // must not keep an unattended tab signed in past the idle timeout (code review 2026-12-21, M1).
    const touch = req.header(BACKGROUND_HEADER) !== "1";
    req.session = token ? ((await this.sessions.resolve(token, new Date(), touch)) ?? undefined) : undefined;
    addToLogContext({ userId: req.session?.actor.userId });

    const unsafe = !SAFE_METHODS.has(req.method);
    if (unsafe && !sameOrigin(req, this.config.publicUrl.origin)) {
      this.refused(req, "cross-origin request");
      throw new ForbiddenException("cross-origin request refused");
    }

    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;
    const action = this.reflector.getAllAndOverride<Action>(REQUIRES_KEY, targets);
    if (!action) throw new ForbiddenException("route has no permission declaration");
    if (!req.session) throw new UnauthorizedException();
    if (unsafe && !this.sessions.checkCsrf(req.session.tokenHash, req.header("x-csrf-token"))) {
      this.refused(req, "missing or invalid CSRF token");
      throw new ForbiddenException("missing or invalid CSRF token");
    }
    if (!can(req.session.actor, action)) {
      this.refused(req, `role ${req.session.actor.role} lacks ${action}`);
      throw new ForbiddenException();
    }
    if (unsafe) {
      await this.limit(
        ctx,
        `${writeBucket(bucket)}:${req.session.actor.userId}`,
        this.config.rateLimits.writesPerMinute,
      );
    }
    if (bucket === "map") this.limitMap(ctx, req.session.actor.userId);
    return true;
  }

  /**
   * Purpose: the checks for a request made with an API token. The route's action must be one the token's
   * permissions open and its maker's role allows; project routes are then held to the token's projects by the
   * project services (iam/api-tokens.ts).
   */
  private async withApiToken(
    ctx: ExecutionContext,
    req: MslRequest,
    raw: string,
    targets: Parameters<Reflector["getAllAndOverride"]>[1],
  ): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;
    const t = await this.apiTokens.resolve(raw);
    if (!t) {
      this.refused(req, "unknown, expired or revoked API token");
      throw new UnauthorizedException("this API token is unknown, expired or revoked");
    }
    req.session = {
      tokenHash: Buffer.alloc(0),
      actor: t.actor,
      email: t.email,
      displayName: t.displayName,
      apiToken: { id: t.call.id, name: t.call.name },
    };
    setApiTokenCall(t.call);
    addToLogContext({ userId: t.actor.userId, apiTokenId: t.call.id });
    const action = this.reflector.getAllAndOverride<Action>(REQUIRES_KEY, targets);
    if (!action) throw new ForbiddenException("route has no permission declaration");
    if (!tokenAllows(t.call.permissions, action) || !can(t.actor, action)) {
      this.refused(req, `API token ${t.call.id} lacks ${action}`);
      throw new ForbiddenException("this API token does not have the permission this needs");
    }
    const bucket = this.reflector.getAllAndOverride<string>(RATE_LIMIT_KEY, targets);
    if (!SAFE_METHODS.has(req.method)) {
      await this.limit(
        ctx,
        `${writeBucket(bucket)}:${t.actor.userId}`,
        this.config.rateLimits.writesPerMinute,
      );
    }
    if (bucket === "map") this.limitMap(ctx, t.actor.userId);
    return true;
  }

  /** Purpose: refuse with 429 and a Retry-After header when the bucket is empty. */
  private async limit(ctx: ExecutionContext, key: string, perMinute: number): Promise<void> {
    if (await this.limits.take(key, perMinute)) return;
    this.tooMany(ctx, key, perMinute);
  }

  /** Purpose: the per-user map-data limit (security review L2); the same 429 as the other limits. */
  private limitMap(ctx: ExecutionContext, userId: string): void {
    const perMinute = this.config.rateLimits.mapPerMinute;
    const key = `map:${userId}`;
    if (!this.mapBuckets.take(key, perMinute)) this.tooMany(ctx, key, perMinute);
  }

  private tooMany(ctx: ExecutionContext, key: string, perMinute: number): never {
    this.refused(ctx.switchToHttp().getRequest<MslRequest>(), `rate limit ${key.split(":")[0]} exceeded`);
    ctx
      .switchToHttp()
      .getResponse<{ setHeader(n: string, v: string): void }>()
      .setHeader("Retry-After", String(Math.ceil(60 / perMinute)));
    throw new HttpException("too many requests, please wait a moment", HttpStatus.TOO_MANY_REQUESTS);
  }

  /**
   * Purpose: log a refused request for the Administration log viewer and the container log. The client address is
   * logged as its keyed hash (as in the audit log), the user as their ID; the request ID comes from the context.
   */
  private refused(req: MslRequest, why: string): void {
    this.security.warn(
      `request refused: ${why} (${req.method} ${req.path}, client ${this.sessions.ipHash(req.ip) ?? "unknown"})`,
    );
  }
}

/**
 * Purpose: Origin check for state-changing requests; falls back to Referer, refuses when both are absent.
 * Inputs: the request and the instance's public origin.
 */
export function sameOrigin(req: Request, expected: string): boolean {
  const origin = req.header("origin");
  if (origin) return origin === expected;
  const referer = req.header("referer");
  if (!referer) return false;
  try {
    return new URL(referer).origin === expected;
  } catch {
    return false;
  }
}

/** Purpose: the per-user bucket of a request that is not a safe method: `read` for a POST that only reads. */
function writeBucket(marked: string | undefined): "read" | "write" {
  return marked === "read" ? "read" : "write";
}
