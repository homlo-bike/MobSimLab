import { describe, expect, it } from "vitest";
import { giveWay } from "../src/give-way";

describe("giving way on the API's thread", () => {
  it("lets other work through once the slice has passed, and not before", async () => {
    const pause = giveWay(5);
    let ran = false;
    setImmediate(() => (ran = true));
    // Within the slice: no turn of the event loop.
    await pause();
    expect(ran).toBe(false);
    const start = performance.now();
    while (performance.now() - start < 10) {
      // busy, as a long loop is
    }
    await pause();
    expect(ran).toBe(true);
  });

  it("keeps a long loop's blocks short", async () => {
    const pause = giveWay(5);
    const gaps: number[] = [];
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      gaps.push(now - last);
      last = now;
    }, 1);
    const start = performance.now();
    while (performance.now() - start < 100) await pause();
    clearInterval(timer);
    // Without giving way, the timer would not have run at all during the 100 ms.
    expect(gaps.length).toBeGreaterThan(5);
  });
});
