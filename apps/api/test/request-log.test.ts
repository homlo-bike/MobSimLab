import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { describe, expect, it } from "vitest";
import Transport from "winston-transport";
import type { AuditEntry, AuditService } from "../src/audit/audit.service";
import type { MslRequest } from "../src/auth/session.service";
import type { AppConfig } from "../src/config/env";
import { LogLevelController } from "../src/logging/log-level.controller";
import { createLogger, LOG_LINE, type LogLevel, type LogLine } from "../src/logging/logger";
import { addToLogContext, requestLogContext } from "../src/logging/context";
import { requestLog, requestsInFlight, SLOW_REQUEST_MS } from "../src/logging/request-log";

class Memory extends Transport {
  readonly lines: LogLine[] = [];
  override log(info: Record<symbol, unknown>, next: () => void): void {
    this.lines.push(info[LOG_LINE] as LogLine);
    next();
  }
}

function capture(level: LogLevel) {
  const memory = new Memory();
  const logger = createLogger({ level, console: false });
  logger.add(memory);
  return { logger, lines: memory.lines };
}

/** One request through the middleware, answered with the status after the given time. */
function answer(
  logger: ReturnType<typeof capture>["logger"],
  url: string,
  status: number,
  opts: { tookMs?: number; hangUp?: boolean; context?: Record<string, string> } = {},
) {
  const req: Record<string | symbol, unknown> = {
    method: "GET",
    originalUrl: url,
    requestId: "r-1",
    session: { actor: { userId: "u-1" } },
  };
  const headers: Record<string, string> = {};
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    writableFinished: false,
    headersSent: false,
    setHeader: (k: string, v: string) => void (headers[k] = v),
  });
  let passed = false;
  const realNow = process.hrtime.bigint;
  const start = realNow();
  // The request starts at `start` exactly: a slow machine between here and the middleware's own clock read
  // would otherwise make the duration negative.
  process.hrtime.bigint = () => start;
  try {
    requestLog(logger)(req as unknown as Request, res as unknown as Response, () => {
      passed = true;
    });
  } finally {
    process.hrtime.bigint = realNow;
  }
  if (opts.context) {
    requestLogContext(req as unknown as Request, res as unknown as Response, () => {
      addToLogContext(opts.context!);
    });
  }
  process.hrtime.bigint = () => start + BigInt(Math.round((opts.tookMs ?? 1) * 1e6));
  try {
    if (opts.hangUp) {
      res.emit("close");
    } else {
      res.statusCode = status;
      res.writableFinished = true;
      res.emit("finish");
      res.emit("close");
    }
  } finally {
    process.hrtime.bigint = realNow;
  }
  return { passed, headers };
}

describe("request log (#340)", () => {
  it("writes one DEBUG line per answered request with method, path, status and duration", () => {
    const { logger, lines } = capture("debug");
    expect(answer(logger, "/api/street-network/tiles/14/9838/6658?key=abc", 200).passed).toBe(true);
    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    expect(line.level).toBe("DEBUG");
    expect(line.module).toBe("http");
    // The query string, which can carry search text or keys, is left out.
    expect(line.message).toMatch(/^GET \/api\/street-network\/tiles\/14\/9838\/6658 200 \d+(\.\d)? ms$/);
    expect(line.requestId).toBe("r-1");
    expect(line.userId).toBe("u-1");
    expect(line.context).toMatchObject({ method: "GET", status: 200 });
    expect(typeof line.context?.durationMs).toBe("number");
  });

  it("writes nothing at INFO for a quick answer", () => {
    const { logger, lines } = capture("info");
    answer(logger, "/api/health", 200);
    answer(logger, "/api/projects/p-1", 404);
    expect(lines).toEqual([]);
  });

  it("writes a server error as ERROR at any level, with the request's project", () => {
    const { logger, lines } = capture("warn");
    const { headers } = answer(logger, "/api/projects/p-1/schematic", 500, {
      context: { projectId: "p-1", userId: "u-2" },
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: "ERROR", module: "http", projectId: "p-1", userId: "u-2" });
    expect(lines[0]!.message).toMatch(/^GET \/api\/projects\/p-1\/schematic 500 /);
    // The caller is told the request's ID, the same one the line carries.
    expect(headers["X-Request-Id"]).toBe(lines[0]!.requestId);
    expect(lines[0]!.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("writes a slow request as WARN, except an MCP call, which logs its own slow tools", () => {
    const { logger, lines } = capture("info");
    answer(logger, "/api/projects/p-1/drawings/railway", 200, { tookMs: SLOW_REQUEST_MS + 500 });
    answer(logger, "/mcp", 200, { tookMs: SLOW_REQUEST_MS + 500 });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: "WARN", context: { status: 200 } });
    expect(lines[0]!.message).toMatch(/^GET \/api\/projects\/p-1\/drawings\/railway 200 10500 ms$/);
  });

  it("writes a caller that hung up after waiting long as WARN, and a quick hang-up only at DEBUG", () => {
    const { logger, lines } = capture("info");
    answer(logger, "/api/projects/import", 0, { tookMs: 90_000, hangUp: true });
    answer(logger, "/api/projects/p-1", 0, { tookMs: 20, hangUp: true });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: "WARN", context: { aborted: true } });
    expect(lines[0]!.message).toBe(
      "GET /api/projects/import: the caller hung up after 90000 ms, before the answer",
    );
  });

  it("lists the requests still being answered, longest first", () => {
    const { logger } = capture("info");
    const res = Object.assign(new EventEmitter(), { statusCode: 200 });
    const before = requestsInFlight().length;
    requestLog(logger)(
      { method: "POST", originalUrl: "/api/terrain?x=1" } as unknown as Request,
      res as unknown as Response,
      () => undefined,
    );
    expect(requestsInFlight()).toHaveLength(before + 1);
    expect(requestsInFlight()).toContainEqual(
      expect.objectContaining({ method: "POST", path: "/api/terrain" }),
    );
    res.emit("finish");
    expect(requestsInFlight()).toHaveLength(before);
  });
});

describe("log level without a restart (#340)", () => {
  const setUp = () => {
    const { logger, lines } = capture("info");
    const audited: AuditEntry[] = [];
    const audit = { append: async (e: AuditEntry) => (audited.push(e), "1") } as unknown as AuditService;
    const config = { logging: { level: "info" } } as AppConfig;
    const req = { session: { actor: { userId: "u-1" } }, requestId: "r-1" } as unknown as MslRequest;
    return { logger, lines, audited, req, controller: new LogLevelController(logger, config, audit) };
  };

  it("applies a new level at once, keeps the start level in view and records who changed it", async () => {
    const { logger, lines, audited, req, controller } = setUp();
    expect(controller.get()).toMatchObject({ level: "info", startLevel: "info" });
    answer(logger, "/api/health", 200);
    expect(lines).toEqual([]);

    expect(await controller.set({ level: "debug" }, req)).toMatchObject({
      level: "debug",
      startLevel: "info",
    });
    answer(logger, "/api/health", 200);
    expect(lines.map((l) => l.message)).toEqual([
      "log level changed from info to debug",
      expect.stringMatching(/^GET \/api\/health 200 /),
    ]);
    expect(audited).toEqual([
      expect.objectContaining({
        action: "instance.log_level_changed",
        actorId: "u-1",
        before: { level: "info" },
        after: { level: "debug" },
      }),
    ]);
    // The same level again changes and records nothing.
    await controller.set({ level: "debug" }, req);
    expect(audited).toHaveLength(1);
  });

  it("refuses a level there is not", async () => {
    const { req, controller } = setUp();
    await expect(controller.set({ level: "loud" }, req)).rejects.toThrow(/level must be one of trace, debug/);
    expect(controller.get().level).toBe("info");
  });
});
