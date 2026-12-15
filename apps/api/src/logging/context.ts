import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

/** Fields every log entry of one request carries (03 §6). */
export interface LogContext {
  requestId: string;
  /** Internal user ID (pseudonymous: no name or e-mail). */
  userId?: string;
  projectId?: string;
  runId?: string;
  /** The API token a script called with (iam/api-tokens.ts). */
  apiTokenId?: string;
}

const storage = new AsyncLocalStorage<LogContext>();

/** Purpose: the context of the request being handled, if any. */
export function currentLogContext(): LogContext | undefined {
  return storage.getStore();
}

/**
 * Purpose: run something outside any request's context, so the timers and loops it starts do not log as the
 * request that happened to start them. Output: what `f` gives.
 */
export function outsideRequest<T>(f: () => T): T {
  return storage.exit(f);
}

/**
 * Purpose: add fields to the current request's context (the access guard adds the user, project and run).
 * Side effects: changes the context every later log entry of this request reads. Does nothing outside a request.
 */
export function addToLogContext(fields: Partial<Omit<LogContext, "requestId">>): void {
  const ctx = storage.getStore();
  if (!ctx) return;
  for (const [k, v] of Object.entries(fields))
    if (v !== undefined) (ctx as unknown as Record<string, string>)[k] = v;
}

/** Header that tells the caller its request's ID, so a bug report can name the log lines of that request. */
export const REQUEST_ID_HEADER = "X-Request-Id";

/** Where the request keeps its log context, for the request log, which writes after the context has ended. */
export const LOG_CONTEXT = Symbol("mobsimlab.logContext");

/** Purpose: the log context a request ran with, once `requestLogContext` has given it one. */
export function logContextOf(req: Request): LogContext | undefined {
  return (req as Request & { [LOG_CONTEXT]?: LogContext })[LOG_CONTEXT];
}

/**
 * Purpose: Express middleware that gives each request a new request ID and a log context for everything it
 * runs. Registered after the body parsers, so the context reaches the route handlers.
 * Side effects: the answer carries the ID in `X-Request-Id`; the request keeps its context for the request log.
 */
export function requestLogContext(req: Request, res: Response, next: NextFunction): void {
  const ctx: LogContext = { requestId: randomUUID() };
  (req as Request & { [LOG_CONTEXT]?: LogContext })[LOG_CONTEXT] = ctx;
  if (typeof res.setHeader === "function" && !res.headersSent)
    res.setHeader(REQUEST_ID_HEADER, ctx.requestId);
  storage.run(ctx, next);
}
