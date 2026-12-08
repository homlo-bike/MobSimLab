import { describe, expect, it } from "vitest";
import type { MslRequest } from "../src/auth/session.service";
import { createLogger } from "../src/logging/logger";
import { LogsController } from "../src/logging/logs.controller";
import { RECENT_KEEP, RecentLogs } from "../src/logging/recent.transport";

/** Purpose: a logger at DEBUG whose latest lines are kept, and the endpoint that gives them. */
function setup() {
  const recent = new RecentLogs();
  const logger = createLogger({ level: "debug", console: false });
  logger.add(recent);
  return { recent, logger, controller: new LogsController(logger, recent) };
}

const as = (role: "owner" | "user", userId: string) =>
  ({ session: { actor: { userId, role, status: "active" } } }) as unknown as MslRequest;

describe("the server's latest log lines for the message console", () => {
  it("numbers the lines, gives those after a number, and drops the oldest past the limit", () => {
    const { recent, logger } = setup();
    logger.info("one", { module: "a" });
    logger.debug("two", { module: "b" });
    logger.log("trace", "below the level");
    expect(recent.latest()).toBe(2);
    expect(recent.after(1, () => true, 10).map((l) => l.message)).toEqual(["two"]);
    for (let i = 0; i < RECENT_KEEP + 5; i++) logger.info(`line ${i}`);
    expect(recent.after(undefined, () => true, RECENT_KEEP * 2)).toHaveLength(RECENT_KEEP);
  });

  it("gives an administrator every line and others the lines of their own requests", () => {
    const { logger, controller } = setup();
    logger.info("mine", { userId: "u1" });
    logger.info("theirs", { userId: "u2" });
    logger.warn("from the browser", { origin: "frontend", userId: "u1" });
    logger.debug("GET /api/logs/recent 200 1 ms", { module: "http", path: "/api/logs/recent", userId: "u1" });
    const admin = controller.recentLines(undefined, as("owner", "a"));
    expect(admin.items.map((l) => l.message)).toEqual(["mine", "theirs"]);
    expect(admin.level).toBe("debug");
    expect(admin.latest).toBe(4);
    const user = controller.recentLines(undefined, as("user", "u1"));
    expect(user.items.map((l) => l.message)).toEqual(["mine"]);
    expect(controller.recentLines("1", as("owner", "a")).items.map((l) => l.message)).toEqual(["theirs"]);
    expect(controller.recentLines("x", as("owner", "a")).items).toHaveLength(2);
  });
});
