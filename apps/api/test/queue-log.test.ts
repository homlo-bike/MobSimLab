import type { Request, Response } from "express";
import { describe, expect, it } from "vitest";
import {
  currentLogContext,
  type LogContext,
  outsideRequest,
  requestLogContext,
} from "../src/logging/context";
import { queueError } from "../src/simulation/queue";

/** Purpose: what `f` sees, run inside a request's log context. */
function inRequest<T>(f: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    requestLogContext({} as Request, {} as Response, () => {
      f().then(resolve, reject);
    });
  });
}

describe("the run queue's logs", () => {
  it("starts the queue's timers outside the request that started it", async () => {
    const seen = await inRequest(async () => {
      const inside = currentLogContext();
      // As pg-boss's start(): an await, then a timer that fires long after the request ended.
      const later = await outsideRequest(async () => {
        await Promise.resolve();
        return new Promise<LogContext | undefined>((r) => setTimeout(() => r(currentLogContext()), 1));
      });
      return { inside, later, after: currentLogContext() };
    });
    expect(seen.inside?.requestId).toBeTruthy();
    expect(seen.later).toBeUndefined();
    // The request itself keeps its context.
    expect(seen.after).toBe(seen.inside);
  });

  it("logs the message of the errors pg-boss reports as plain objects", () => {
    expect(queueError(new Error("Connection terminated due to connection timeout"))).toBe(
      "Connection terminated due to connection timeout",
    );
    expect(
      queueError({ message: "timeout exceeded when trying to connect", stack: "…", queue: "simulation-run" }),
    ).toBe("timeout exceeded when trying to connect (queue simulation-run)");
    expect(queueError({ message: "timeout exceeded when trying to connect" })).toBe(
      "timeout exceeded when trying to connect",
    );
    expect(queueError("down")).toBe("down");
  });
});
