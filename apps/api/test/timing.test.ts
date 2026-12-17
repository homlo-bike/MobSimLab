import { describe, expect, it } from "vitest";
import Transport from "winston-transport";
import type { LogEvent } from "kysely";
import { createLogger, LOG_LINE, type LogLine } from "../src/logging/logger";
import {
  onQuery,
  recordRequest,
  routeKey,
  setTimingLogger,
  SLOW_QUERY_MS,
  takeRouteSummary,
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
});
