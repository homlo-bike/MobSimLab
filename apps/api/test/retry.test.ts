import { describe, expect, it } from "vitest";
import { TryAgain, withRetries } from "../src/gateway/retry";

describe("the retry rule of the outbound clients", () => {
  it("tries again after each wait and returns the first answer", async () => {
    const waits: number[] = [];
    const sleep = async (ms: number) => void waits.push(ms);
    let n = 0;
    const out = await withRetries({ backoffMs: [100, 200], sleep }, async () => {
      if (++n < 3) throw new TryAgain(new Error(`busy ${n}`));
      return "answer";
    });
    expect(out).toBe("answer");
    expect(n).toBe(3);
    // Each wait is lengthened by up to half.
    expect(waits[0]).toBeGreaterThanOrEqual(100);
    expect(waits[0]).toBeLessThanOrEqual(150);
    expect(waits[1]).toBeGreaterThanOrEqual(200);
    expect(waits[1]).toBeLessThanOrEqual(300);
  });

  it("gives up with the last error when every attempt fails, and at once for any other error", async () => {
    const waits: number[] = [];
    const sleep = async (ms: number) => void waits.push(ms);
    let n = 0;
    const all = withRetries(
      { backoffMs: [10, 20], sleep },
      async () => {
        throw new TryAgain(new Error(`busy ${++n}`));
      },
      { jitter: false },
    );
    await expect(all).rejects.toThrow("busy 3");
    expect(waits).toEqual([10, 20]);

    let tries = 0;
    const once = withRetries({ backoffMs: [10, 20], sleep }, async () => {
      tries += 1;
      throw new Error("no such country");
    });
    await expect(once).rejects.toThrow("no such country");
    expect(tries).toBe(1);
  });
});
