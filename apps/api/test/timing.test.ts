import { describe, expect, it } from "vitest";
import Transport from "winston-transport";
import type { LogEvent } from "kysely";
import { createLogger, LOG_LINE, type LogLine } from "../src/logging/logger";
import { begin, inBackground, underWay } from "../src/logging/activity";
import { outsideRequest, requestLogContext } from "../src/logging/context";
import {
  blockedDuring,
  BLOCK_REPORT_MS,
  noteBlock,
  onQuery,
  requestTiming,
  recordRequest,
  routeKey,
  setTimingLogger,
  SLOW_QUERY_MS,
  takeRouteSummary,
  watchEventLoop,
  writeRouteSummary,
} from "../src/logging/timing";

class Memory extends Transport {
  readonly lines: LogLine[] = [];
  override log(info: Record<symbol, unknown>, next: () => void): void {
    this.lines.push(info[LOG_LINE] as LogLine);
    next();
  }
}

function capture() {
  const memory = new Memory();
  const logger = createLogger({ level: "info", console: false });
  logger.add(memory);
  setTimingLogger(logger);
  return memory.lines;
}

const query = (sql: string, ms: number): LogEvent =>
  ({
    level: "query",
    query: { sql, parameters: ["secret"] },
    queryDurationMillis: ms,
  }) as unknown as LogEvent;

describe("timing (performance plan, Step 0)", () => {
  it("groups paths of one route, with IDs and numbers replaced", () => {
    expect(routeKey("PUT", "/api/projects/d5c32096-ccea-49a6-b096-61fe907b1798/drawings/railway")).toBe(
      "PUT /api/projects/:id/drawings/railway",
    );
    expect(routeKey("GET", "/api/runs/42/results")).toBe("GET /api/runs/:id/results");
    expect(routeKey("GET", "/api/health")).toBe("GET /api/health");
  });

  it("sums each route's times and lists the route with the most total time first", () => {
    takeRouteSummary();
    for (const ms of [10, 20, 30, 40, 1000]) recordRequest("GET", "/api/projects/p1/a", 200, ms, 5);
    recordRequest("PUT", "/api/projects/p1/drawings/railway", 500, 4000, 3000);
    const { routes } = takeRouteSummary();
    expect(routes[0]).toMatchObject({
      route: "PUT /api/projects/p1/drawings/railway",
      errors: 1,
      maxMs: 4000,
      avgDbMs: 3000,
    });
    expect(routes[1]).toMatchObject({
      count: 5,
      p50Ms: 30,
      p90Ms: 1000,
      maxMs: 1000,
      totalMs: 1100,
      avgDbMs: 5,
    });
    expect(takeRouteSummary().routes).toHaveLength(0);
  });

  it("writes slow queries as WARN with their SQL and never their parameters", () => {
    const lines = capture();
    onQuery(query("select 1", SLOW_QUERY_MS - 1));
    onQuery(query('select * from "project"."drawing"', SLOW_QUERY_MS + 50));
    onQuery(query('insert into "logs"."entry" values ($1)', SLOW_QUERY_MS + 50));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: "WARN", module: "db" });
    expect(JSON.stringify(lines[0])).not.toContain("secret");
    setTimingLogger(null);
  });

  it("writes one INFO summary a minute, and nothing when no request came", () => {
    const lines = capture();
    takeRouteSummary();
    writeRouteSummary();
    expect(lines.filter((l) => l.level === "INFO")).toHaveLength(0);
    recordRequest("GET", "/api/x", 200, 12, 0);
    writeRouteSummary();
    const info = lines.filter((l) => l.level === "INFO");
    expect(info).toHaveLength(1);
    expect(info[0]).toMatchObject({
      module: "timing",
      context: { routes: [{ route: "GET /api/x", count: 1 }] },
    });
    setTimingLogger(null);
  });

  it("names what was under way when the API's thread was blocked, and keeps short stalls quiet (23 Dec)", () => {
    const lines = capture();
    const endImport = begin("population import L1");
    const endTool = begin("MCP tool get_project (agent)");
    const now = performance.now();
    noteBlock(now - 50, now);
    noteBlock(now - 500, now);
    expect(lines).toHaveLength(0);
    noteBlock(now - BLOCK_REPORT_MS - 10, now);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: "WARN", module: "timing" });
    const ctx = (lines[0] as unknown as { context: { underWay: { label: string }[] } }).context;
    expect(ctx.underWay.map((a) => a.label)).toEqual([
      "population import L1",
      "MCP tool get_project (agent)",
    ]);
    endImport();
    endTool();
    endTool();
    expect(underWay().map((a) => a.label)).not.toContain("population import L1");
    setTimingLogger(null);
  });

  it("names the request that blocked the thread although it ended before the block was noticed", () => {
    const lines = capture();
    // A handler that blocks answers first: its end runs before the watch's timer fires and reports the block.
    const start = performance.now();
    const end = begin("GET /api/projects/:id/terrain-tiles");
    end();
    noteBlock(start, start + BLOCK_REPORT_MS + 10);
    const ctx = (lines.at(-1) as unknown as { context: { underWay: { label: string; ended?: boolean }[] } })
      .context;
    expect(ctx.underWay).toContainEqual(
      expect.objectContaining({ label: "GET /api/projects/:id/terrain-tiles", ended: true }),
    );
    // What ended before the block began is not named.
    const lines2 = capture();
    noteBlock(performance.now() + 1, performance.now() + BLOCK_REPORT_MS + 20);
    const ctx2 = (lines2.at(-1) as unknown as { context: { underWay: { label: string }[] } }).context;
    expect(ctx2.underWay.map((a) => a.label)).not.toContain("GET /api/projects/:id/terrain-tiles");
    setTimingLogger(null);
  });

  it("says how much of a slow query was the wait for the API's blocked thread", () => {
    const lines = capture();
    watchEventLoop(false); // forgets the blocks of earlier tests
    const now = performance.now();
    noteBlock(now - 3_000, now - 1_000);
    expect(blockedDuring(now - 2_500, now)).toBeCloseTo(1_500, 0);
    expect(blockedDuring(now - 900, now)).toBe(0);
    lines.length = 0; // the block's own line
    onQuery(query("select 2", 2_500));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.message).toMatch(
      /slow database query: 2500 ms, of which the API's thread was blocked for 1[45]\d\d/,
    );
    expect(
      (lines[0] as unknown as { context: { apiBlockedMs: number } }).context.apiBlockedMs,
    ).toBeGreaterThan(1_400);
    setTimingLogger(null);
  });

  it("does not count a background job's queries as the request's that started it", async () => {
    let inside: ReturnType<typeof requestTiming>;
    let job!: Promise<void>;
    await new Promise<void>((done) =>
      requestLogContext({} as never, {} as never, () => {
        inside = requestTiming();
        onQuery(query("select 3", 1));
        job = inBackground("count", async () => {
          await new Promise((r) => setTimeout(r, 1));
          onQuery(query("select 4", 1));
          onQuery(query("select 5", 1));
        });
        done();
      }),
    );
    await job;
    expect(inside!.dbQueries).toBe(1);
    expect(outsideRequest(() => requestTiming())).toBeUndefined();
  });
});
