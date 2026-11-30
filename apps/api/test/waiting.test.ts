import type { Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { Waiting } from "../src/gateway/waiting";
import { addToLogContext, requestLogContext } from "../src/logging/context";

/** Runs `f` as a request of the given person would. */
const as = <T>(userId: string | undefined, f: () => T): T => {
  let out!: T;
  requestLogContext({} as Request, {} as Response, () => {
    addToLogContext({ userId });
    out = f();
  });
  return out;
};

describe("each person's share of the line for an outside service (code review S4)", () => {
  it("refuses a person's requests above the limit and lets the others through", async () => {
    const waiting = new Waiting(2);
    const open: (() => void)[] = [];
    const slow = () => new Promise<string>((ok) => open.push(() => ok("tile")));
    const first = as("ann", () => waiting.run(slow));
    const second = as("ann", () => waiting.run(slow));
    await expect(as("ann", () => waiting.run(slow))).rejects.toMatchObject({ status: 429 });
    // Another person is not held up by them.
    const other = as("ben", () => waiting.run(slow));
    expect(open).toHaveLength(3);
    open.forEach((answer) => answer());
    expect(await Promise.all([first, second, other])).toEqual(["tile", "tile", "tile"]);
    // Once answered, the person may ask again.
    await expect(as("ann", () => waiting.run(async () => "again"))).resolves.toBe("again");
  });

  it("frees the place of a request that failed, and never refuses work outside a person's request", async () => {
    const waiting = new Waiting(1);
    await expect(as("ann", () => waiting.run(() => Promise.reject(new Error("busy"))))).rejects.toThrow(
      "busy",
    );
    await expect(as("ann", () => waiting.run(async () => 1))).resolves.toBe(1);
    const jobs = [0, 1, 2].map(() =>
      waiting.run(() => new Promise<number>((ok) => setTimeout(() => ok(1), 5))),
    );
    expect(await Promise.all(jobs)).toEqual([1, 1, 1]);
  });
});
