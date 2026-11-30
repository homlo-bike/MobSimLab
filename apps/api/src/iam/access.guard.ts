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
import { type MslRequest, SessionService } from "../auth/session.service";
import { addToLogContext, currentLogContext } from "../logging/context";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { type Action, can } from "./policy";
import { RATE_LIMIT_KEY, RateLimitService } from "./rate-limit.service";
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
 * 5. applies the per-user write rate limit to state-changing requests.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  /** Refused requests that may be an attack (WARN, so they are also kept in the database for 30 days). */
  private readonly security = new Logger("security");

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly limits: RateLimitService,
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
    if (this.reflector.getAllAndOverride<string>(RATE_LIMIT_KEY, targets) === "auth") {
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
    const token = (req.cookies as Record<string, string> | undefined)?.[this.sessions.cookieName];
    req.session = token ? ((await this.sessions.resolve(token)) ?? undefined) : undefined;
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
      await this.limit(ctx, `write:${req.session.actor.userId}`, this.config.rateLimits.writesPerMinute);
    }
    return true;
  }

  /** Purpose: refuse with 429 and a Retry-After header when the bucket is empty. */
  private async limit(ctx: ExecutionContext, key: string, perMinute: number): Promise<void> {
    if (await this.limits.take(key, perMinute)) return;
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
