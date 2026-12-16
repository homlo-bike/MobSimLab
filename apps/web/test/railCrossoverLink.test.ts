import { describe, expect, it } from "vitest";
import { crossoverBetween } from "../src/features/railways/crossoverLink";

type XY = [number, number];
const ew300: { a: number; b: number; n: number } = { a: 16.616, b: 16.616, n: 9 };
const east = (y: number): XY[] => [
  [0, y],
  [1000, y],
];

describe("a crossover between two separate tracks", () => {
  it("faces the turnouts towards each other, centred on the click, with their branches in one line", () => {
    const p = crossoverBetween(east(0), 500, [0, 1000], east(5), [0, 1000], ew300);
    if (!p.ok) throw new Error(p.why);
    const len = 2 * ew300.a + 5 * ew300.n;
    expect(p.a).toEqual({ s: 500 - len / 2, side: 1, direction: 1 });
    expect(p.b.side).toBe(-1);
    expect(p.b.direction).toBe(-1);
    expect(p.b.s).toBeCloseTo(500 + len / 2, 6);
    expect(p.spacing).toBeCloseTo(5, 6);
  });

  it("works with the second track drawn the other way", () => {
    const west: XY[] = [
      [1000, -5],
      [0, -5],
    ];
    const p = crossoverBetween(east(0), 500, [0, 1000], west, [0, 1000], ew300);
    if (!p.ok) throw new Error(p.why);
    const len = 2 * ew300.a + 5 * ew300.n;
    // South of the first track, which is the second one's left (it runs west).
    expect(p.a).toMatchObject({ side: -1, direction: 1 });
    expect(p.b).toMatchObject({ side: -1, direction: 1 });
    expect(p.b.s).toBeCloseTo(500 - len / 2, 6);
  });

  it("moves onto the straight both share, or says how much it needs", () => {
    const p = crossoverBetween(east(0), 990, [0, 1000], east(5), [0, 1000], ew300);
    if (!p.ok) throw new Error(p.why);
    expect(p.b.s).toBeCloseTo(1000, 6);
    expect(crossoverBetween(east(0), 500, [480, 520], east(5), [0, 1000], ew300)).toMatchObject({
      ok: false,
      why: "noRoom",
      need: 79,
      have: 40,
    });
  });

  it("refuses tracks out of parallel or too close for the turnouts' branches", () => {
    const skew: XY[] = [
      [0, 5],
      [1000, 60],
    ];
    expect(crossoverBetween(east(0), 500, [0, 1000], skew, [0, 1000], ew300)).toEqual({
      ok: false,
      why: "notParallel",
    });
    expect(crossoverBetween(east(0), 500, [0, 1000], east(3.5), [0, 1000], ew300)).toMatchObject({
      ok: false,
      why: "tooClose",
    });
  });
});
