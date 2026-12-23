import type { NextFunction, Request, Response } from "express";
import { begin } from "./activity";
import { logContextOf } from "./context";
import type { AppLogger } from "./logger";
import { recordRequest, requestTiming, routeKey } from "./timing";

/** What the request log reads from a request: the guard has filled these in by the time the answer is sent. */
type Logged = Request & { requestId?: string; session?: { actor?: { userId?: string } } };

/** A request that takes at least this long is written as a WARN line, at any log level (ms). */
export const SLOW_REQUEST_MS = 1_000;

/**
 * Paths whose requests may rightly take long, so their time alone is no warning: an MCP request is one tool call,
 * and some tools wait on purpose (read_chat_messages with wait_s). The MCP tools log their own slow calls with
 * the tool's name (agents/tool-log.ts).
 */
const MAY_TAKE_LONG = ["/mcp"];

/** One request the API is still working on. */
export interface InFlight {
  method: string;
  path: string;
  requestId?: string;
  projectId?: string;
  /** How long it has run so far, ms. */
  ageMs: number;
}

/** Requests being answered now, by their start time (process.hrtime.bigint()). */
const inFlight = new Map<object, { method: string; path: string; req: Request; start: bigint }>();

/**
 * Purpose: the requests the API is working on now, longest first, so a memory warning can say what was running.
 * Inputs: how many to list at most. Output: method, path, IDs and age of each.
 */
export function requestsInFlight(limit = 10): InFlight[] {
  const now = process.hrtime.bigint();
  return [...inFlight.values()]
    .map((r) => {
      const ctx = logContextOf(r.req);
      return {
        method: r.method,
        path: r.path,
        requestId: ctx?.requestId ?? (r.req as Logged).requestId,
        projectId: ctx?.projectId,
        ageMs: Math.round(Number(now - r.start) / 1e6),
      };
    })
    .sort((a, b) => b.ageMs - a.ageMs)
    .slice(0, limit);
}

/**
 * Purpose: Express middleware that writes one line per request: method, path, status, how long it took, and the
 * request's user, project and run.
 * - Each line carries the request's database time and query count (timing.ts), and every request is counted in
 *   its route's per-minute summary (MCP calls aside, which wait on purpose).
 * - A server error (5xx) is an ERROR line and a request slower than {@link SLOW_REQUEST_MS} a WARN line, at any
 *   log level, so both reach the database log and the message console.
 * - A caller that hangs up before the answer (a client or proxy timeout) is a WARN line when it waited that long,
 *   so a request that "timed out" but went on working shows both its hang-up and, later, how long it really took.
 * - Every other request is a DEBUG line (#340), written only while the level is DEBUG or TRACE.
 * Inputs: the application logger. Output: the middleware; register it before the body parsers, so the time
 * includes reading the request.
 * Side effects: the path is logged without its query string, which can carry search text or keys. The request is
 * listed in {@link requestsInFlight} until it ends.
 */
export function requestLog(logger: AppLogger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const start = process.hrtime.bigint();
    const path = (req.originalUrl ?? req.url ?? "").split("?")[0]!;
    const key = {};
    const slowMs = MAY_TAKE_LONG.some((p) => path === p || path.startsWith(`${p}/`))
      ? Number.POSITIVE_INFINITY
      : SLOW_REQUEST_MS;
    inFlight.set(key, { method: req.method, path, req, start });
    // Named by route, without IDs, in what a block of the API's thread lists as under way (activity.ts).
    const ended = begin(routeKey(req.method, path));
    let written = false;
    const write = (aborted: boolean) => {
      inFlight.delete(key);
      ended();
      if (written) return;
      written = true;
      const durationMs = Math.round(Number(process.hrtime.bigint() - start) / 1e5) / 10;
      const status = res.statusCode;
      const ctx = logContextOf(req);
      // The database time this request spent, added up by the query hook (timing.ts).
      const timing = requestTiming(ctx);
      if (Number.isFinite(slowMs)) recordRequest(req.method, path, status, durationMs, timing?.dbMs ?? 0);
      const level = aborted
        ? durationMs >= slowMs
          ? "warn"
          : "debug"
        : status >= 500
          ? "error"
          : durationMs >= slowMs
            ? "warn"
            : "debug";
      if (!logger.isLevelEnabled(level)) return;
      const r = req as Logged;
      const message = aborted
        ? `${req.method} ${path}: the caller hung up after ${durationMs} ms, before the answer`
        : `${req.method} ${path} ${status} ${durationMs} ms`;
      logger.log(level, message, {
        module: "http",
        // The request's log context has ended by now, so the IDs are passed on by hand.
        requestId: ctx?.requestId ?? r.requestId,
        userId: ctx?.userId ?? r.session?.actor?.userId,
        projectId: ctx?.projectId,
        runId: ctx?.runId,
        method: req.method,
        path,
        status: aborted ? undefined : status,
        durationMs,
        ...(timing && timing.dbQueries > 0
          ? { dbMs: Math.round(timing.dbMs * 10) / 10, dbQueries: timing.dbQueries }
          : {}),
        ...(aborted ? { aborted: true } : {}),
      });
    };
    res.once("finish", () => write(false));
    // "close" also comes after "finish"; before it, the caller went away while the answer was being worked out.
    res.once("close", () => write(!res.writableFinished));
    next();
  };
}
