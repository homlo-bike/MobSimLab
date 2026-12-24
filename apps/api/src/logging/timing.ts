import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";
import type { LogEvent } from "kysely";
import { underWay, underWayCount } from "./activity";
import { currentLogContext } from "./context";
import type { AppLogger } from "./logger";

/**
 * Always-on timing of the API (performance plan, Step 0): how long each route and each database query takes, so
 * any wait can be traced to its cause from the logs alone.
 * - Each request adds up its database time and query count in its log context; the request log writes both.
 * - A query that takes at least {@link SLOW_QUERY_MS} is a WARN line with its SQL (never its parameters).
 * - Every route's times are summed per minute and written as one INFO line, so a route's typical and worst times
 *   can be read without logging every request.
 * - A block of the API's thread of at least {@link BLOCK_REPORT_MS} is a WARN line at once, naming what was under
 *   way (activity.ts). A slow query that waited through a block says so: its time is then mostly that wait, not
 *   the database's (Webtop, 23 Dec: thousands of "slow" lookups while PostgreSQL was idle).
 */

/** A database query that takes at least this long is written as a WARN line (ms). */
export const SLOW_QUERY_MS = 100;

/** How often the per-route summary is written (ms). */
export const SUMMARY_EVERY_MS = 60_000;

/** Most routes in one summary line; the rest are counted together. */
const SUMMARY_ROUTES = 40;

/** Most characters of SQL kept in a slow-query line. */
const SQL_CHARS = 2_000;

/** Times a request has collected so far: kept on its log context. */
export interface RequestTiming {
  /** Time spent in database queries, ms. */
  dbMs: number;
  /** Number of database queries. */
  dbQueries: number;
}

const TIMING = Symbol("mobsimlab.timing");

let logger: AppLogger | null = null;

/**
 * Purpose: give the timing module the logger it writes slow queries and summaries with.
 * Inputs: the application logger, or null to stop. Side effects: until called, slow queries are not written.
 */
export function setTimingLogger(l: AppLogger | null): void {
  logger = l;
}

/**
 * Purpose: the database time and query count of the request being handled.
 * Inputs: a log context (default: the current one). Output: the times, or undefined outside a request.
 */
export function requestTiming(ctx: object | undefined = currentLogContext()): RequestTiming | undefined {
  if (!ctx) return undefined;
  const holder = ctx as { [TIMING]?: RequestTiming };
  return (holder[TIMING] ??= { dbMs: 0, dbQueries: 0 });
}

/**
 * Purpose: Kysely's `log` hook: adds each query's time to the current request and writes slow queries.
 * Inputs: Kysely's log event. Side effects: changes the request's timing; may write a WARN or ERROR line.
 */
export function onQuery(event: LogEvent): void {
  const ms = event.queryDurationMillis;
  const t = requestTiming();
  if (t) {
    t.dbMs += ms;
    t.dbQueries += 1;
  }
  // The log sink's own writes are not logged again, which could loop.
  if (!logger || event.query.sql.includes('"logs"."entry"') || event.query.sql.includes("logs.entry")) return;
  if (event.level === "error") {
    logger.log("error", `database query failed after ${round(ms)} ms`, {
      module: "db",
      durationMs: round(ms),
      sql: event.query.sql.slice(0, SQL_CHARS),
      error: event.error instanceof Error ? event.error.message : String(event.error),
    });
    return;
  }
  if (ms >= SLOW_QUERY_MS) {
    const end = performance.now();
    const blocked = round(blockedDuring(end - ms, end));
    logger.log(
      "warn",
      `slow database query: ${round(ms)} ms` +
        (blocked > 0 ? `, of which the API's thread was blocked for ${blocked} ms` : ""),
      {
        module: "db",
        durationMs: round(ms),
        ...(blocked > 0 ? { apiBlockedMs: blocked } : {}),
        sql: event.query.sql.slice(0, SQL_CHARS),
      },
    );
  }
}

/** Times of one route within the current minute. */
interface RouteStats {
  count: number;
  errors: number;
  times: number[];
  dbMs: number;
}

const routes = new Map<string, RouteStats>();

/**
 * Purpose: the route a path belongs to, with IDs and numbers replaced, so requests of one route add up together.
 * Inputs: method and path without query string. Output: e.g. "PUT /api/projects/:id/drawings/railway".
 */
export function routeKey(method: string, path: string): string {
  const parts = path
    .split("/")
    .map((p) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p) ||
      /^\d+$/.test(p) ||
      /^[0-9a-f]{24,}$/i.test(p) ||
      /^[A-Za-z0-9_-]{20,}$/.test(p)
        ? ":id"
        : p,
    );
  return `${method} ${parts.join("/")}`;
}

/**
 * Purpose: count one finished request in its route's summary.
 * Inputs: method, path, status, total time and database time (ms). Side effects: kept until the next summary.
 */
export function recordRequest(method: string, path: string, status: number, ms: number, dbMs: number): void {
  const key = routeKey(method, path);
  let s = routes.get(key);
  if (!s) routes.set(key, (s = { count: 0, errors: 0, times: [], dbMs: 0 }));
  s.count += 1;
  if (status >= 500) s.errors += 1;
  s.times.push(ms);
  s.dbMs += dbMs;
}

/** One route in a summary line. */
export interface RouteSummary {
  route: string;
  count: number;
  errors: number;
  p50Ms: number;
  p90Ms: number;
  maxMs: number;
  totalMs: number;
  avgDbMs: number;
}

/**
 * Purpose: the routes' times since the last summary, the routes with the most total time first, and start over.
 * Output: the summary rows (at most {@link SUMMARY_ROUTES}) and how many routes were left out.
 */
export function takeRouteSummary(): { routes: RouteSummary[]; otherRoutes: number } {
  const rows: RouteSummary[] = [];
  for (const [route, s] of routes) {
    const sorted = s.times.sort((a, b) => a - b);
    const total = sorted.reduce((a, b) => a + b, 0);
    rows.push({
      route,
      count: s.count,
      errors: s.errors,
      p50Ms: round(quantile(sorted, 0.5)),
      p90Ms: round(quantile(sorted, 0.9)),
      maxMs: round(sorted[sorted.length - 1] ?? 0),
      totalMs: round(total),
      avgDbMs: round(s.dbMs / s.count),
    });
  }
  routes.clear();
  rows.sort((a, b) => b.totalMs - a.totalMs);
  return { routes: rows.slice(0, SUMMARY_ROUTES), otherRoutes: Math.max(0, rows.length - SUMMARY_ROUTES) };
}

/**
 * Purpose: write the per-route summary of the last minute as one INFO line, if any request came in.
 * Side effects: writes with the timing logger and starts a new minute.
 */
export function writeRouteSummary(): void {
  const { routes: rows, otherRoutes } = takeRouteSummary();
  const loop = takeEventLoopDelay();
  if (!logger) return;
  // The API's one thread was blocked: every request waited meanwhile.
  if (loop && loop.maxMs >= BLOCKED_LOOP_MS)
    logger.log("warn", `the API was blocked for up to ${loop.maxMs} ms in the last minute`, {
      module: "timing",
      eventLoop: loop,
    });
  if (rows.length === 0) return;
  const requests = rows.reduce((a, r) => a + r.count, 0);
  logger.log("info", `request times of the last minute: ${requests} requests on ${rows.length} routes`, {
    module: "timing",
    routes: rows,
    otherRoutes,
    ...(loop ? { eventLoop: loop } : {}),
  });
}

/** The API's thread blocked at least this long in one go is a WARN line (ms). */
export const BLOCKED_LOOP_MS = 200;

/** A block of the API's thread at least this long is written at once, with what was under way (ms). */
export const BLOCK_REPORT_MS = 1_000;

/** How often the block watch looks (ms): a tick this much later than due means the thread was blocked. */
const BLOCK_TICK_MS = 100;

/** Most blocks kept to compare slow queries with. */
const BLOCKS_KEPT = 100;

let loopDelay: IntervalHistogram | null = null;
let blockTimer: NodeJS.Timeout | null = null;
/** The latest blocks of at least BLOCKED_LOOP_MS, oldest first, as performance.now() times. */
const blocks: { start: number; end: number }[] = [];

/**
 * Purpose: start or stop measuring how long the API's thread is blocked (work that makes every request wait).
 * Inputs: true to start, false to stop. Side effects: a Node.js event loop delay histogram, and a timer that notes
 * each block and writes the long ones at once (`noteBlock`).
 */
export function watchEventLoop(on: boolean): void {
  if (on && !loopDelay) {
    loopDelay = monitorEventLoopDelay({ resolution: 20 });
    loopDelay.enable();
    let last = performance.now();
    blockTimer = setInterval(() => {
      const now = performance.now();
      const late = now - last - BLOCK_TICK_MS;
      last = now;
      noteBlock(now - late, now);
    }, BLOCK_TICK_MS).unref();
  } else if (!on) {
    loopDelay?.disable();
    loopDelay = null;
    if (blockTimer) clearInterval(blockTimer);
    blockTimer = null;
    blocks.length = 0;
  }
}

/**
 * Purpose: note that the API's thread was blocked from `start` to `end` (performance.now() times). Kept when at
 * least BLOCKED_LOOP_MS, to compare slow queries with; written at once as a WARN line, with what was under way,
 * when at least BLOCK_REPORT_MS.
 */
export function noteBlock(start: number, end: number): void {
  const ms = end - start;
  if (ms < BLOCKED_LOOP_MS) return;
  blocks.push({ start, end });
  if (blocks.length > BLOCKS_KEPT) blocks.shift();
  if (ms >= BLOCK_REPORT_MS && logger)
    logger.log("warn", `the API's thread was blocked for ${round(ms)} ms`, {
      module: "timing",
      blockedMs: round(ms),
      // What ran during the block, including what ended since: the work that blocked usually ends first.
      underWay: underWay(10, start),
      underWayCount: underWayCount(),
    });
}

/** Purpose: how long the API's thread was blocked between `start` and `end` (performance.now() times), ms. */
export function blockedDuring(start: number, end: number): number {
  let ms = 0;
  for (const b of blocks) ms += Math.max(0, Math.min(end, b.end) - Math.max(start, b.start));
  return ms;
}

/** Purpose: the event loop delay since the last call (p99 and max, ms), and start over; undefined when off. */
function takeEventLoopDelay(): { p99Ms: number; maxMs: number } | undefined {
  if (!loopDelay || loopDelay.count === 0) return undefined;
  const out = { p99Ms: round(loopDelay.percentile(99) / 1e6), maxMs: round(loopDelay.max / 1e6) };
  loopDelay.reset();
  return out;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}

function round(ms: number): number {
  return Math.round(ms * 10) / 10;
}
