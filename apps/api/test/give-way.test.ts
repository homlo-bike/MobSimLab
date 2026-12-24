import { describe, expect, it } from "vitest";
import { giveWay } from "../src/give-way";

describe("giving way on the API's thread", () => {
  it("lets other work through once the slice has passed, and not before", async () => {
    // A slice far longer than the test needs, so a slow runner cannot pass it by accident.
    const pause = giveWay(60_000);
    let ran = false;
    setImmediate(() => (ran = true));
    await pause();
    expect(ran).toBe(false);
    const soon = giveWay(5);
    const start = performance.now();
    while (performance.now() - start < 10) {
      // busy, as a long loop is
    }
    await soon();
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
    // The loop runs until the timer has run 6 times. Without giving way the timer never runs while the loop does, so
    // the loop would go on until its 5 s limit. The count does not depend on how busy the machine is: a fixed 100 ms
    // loop let the timer through only 5 times on a busy CI runner (main at ffa3aba, 24 Dec).
    const start = performance.now();
    while (gaps.length <= 5 && performance.now() - start < 5_000) await pause();
    clearInterval(timer);
    expect(gaps.length).toBeGreaterThan(5);
    // Six turns of a 5 ms slice take about 30 ms: a loop that held the thread much longer between turns would not.
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});
