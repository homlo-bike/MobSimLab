import { describe, expect, it } from "vitest";
import { limitMapData, MAX_MAP_REQUESTS } from "../src/geodata/mapRequests";

describe("map data requests", () => {
  it("are made a few at a time, in the order asked, also after one fails", async () => {
    let running = 0;
    let most = 0;
    const started: number[] = [];
    const ends: (() => void)[] = [];
    const request = (i: number) => () =>
      new Promise<number>((resolve, reject) => {
        started.push(i);
        most = Math.max(most, ++running);
        ends.push(() => {
          running--;
          if (i === 1) reject(new Error("502"));
          else resolve(i);
        });
      });
    const all = Promise.allSettled([0, 1, 2, 3, 4, 5, 6, 7].map((i) => limitMapData(request(i))));
    await Promise.resolve();
    expect(started).toEqual([0, 1, 2]);
    // Each one that ends lets the next one start.
    for (let i = 0; i < 8; i++) {
      ends[i]!();
      await new Promise((r) => setTimeout(r, 0));
    }
    const done = await all;
    expect(most).toBe(MAX_MAP_REQUESTS);
    expect(started).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(done.map((d) => d.status)).toEqual([
      "fulfilled",
      "rejected",
      ...Array.from({ length: 6 }, () => "fulfilled"),
    ]);
    // Nothing is left counted: the next three start at once.
    const again: number[] = [];
    void Promise.all([0, 1, 2].map((i) => limitMapData(async () => again.push(i))));
    await Promise.resolve();
    expect(again).toEqual([0, 1, 2]);
  });
});
