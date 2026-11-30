import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { describe, expect, it } from "vitest";
import Transport from "winston-transport";
import type { AuditEntry, AuditService } from "../src/audit/audit.service";
import type { MslRequest } from "../src/auth/session.service";
import type { AppConfig } from "../src/config/env";
import { LogLevelController } from "../src/logging/log-level.controller";
import { createLogger, LOG_LINE, type LogLevel, type LogLine } from "../src/logging/logger";
import { requestLog } from "../src/logging/request-log";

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

/** One request through the middleware, answered with the status. */
function answer(logger: ReturnType<typeof capture>["logger"], url: string, status: number) {
  const req = { method: "GET", originalUrl: url, requestId: "r-1", session: { actor: { userId: "u-1" } } };
  const res = Object.assign(new EventEmitter(), { statusCode: 200 });
  let passed = false;
  requestLog(logger)(req as unknown as Request, res as unknown as Response, () => {
    passed = true;
  });
  res.statusCode = status;
  res.emit("finish");
  return passed;
}

describe("request log (#340)", () => {
  it("writes one DEBUG line per answered request with method, path, status and duration", () => {
    const { logger, lines } = capture("debug");
    expect(answer(logger, "/api/street-network/tiles/14/9838/6658?key=abc", 503)).toBe(true);
    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    expect(line.level).toBe("DEBUG");
    expect(line.module).toBe("http");
    // The query string, which can carry search text or keys, is left out.
    expect(line.message).toMatch(/^GET \/api\/street-network\/tiles\/14\/9838\/6658 503 \d+(\.\d)? ms$/);
    expect(line.requestId).toBe("r-1");
    expect(line.userId).toBe("u-1");
    expect(line.context).toMatchObject({ method: "GET", status: 503 });
    expect(typeof line.context?.durationMs).toBe("number");
  });

  it("writes nothing at INFO", () => {
    const { logger, lines } = capture("info");
    answer(logger, "/api/health", 200);
    expect(lines).toEqual([]);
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
