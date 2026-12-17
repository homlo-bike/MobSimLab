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

  it("goes on two tracks side by side on a slight curve, as on the whole of both (Damascus airport)", () => {
    // Concentric arcs of 600 m and 605 m radius over 400 m: no straight part at all.
    const arc = (r: number): XY[] =>
      Array.from({ length: 81 }, (_, i) => {
        const a = (i / 80) * (400 / 600);
        return [r * Math.sin(a), 600 - r * Math.cos(a)];
      });
    const lineA = arc(600);
    const lineB = arc(605);
    const p = crossoverBetween(lineA, 200, [0, 400], lineB, [0, 403], ew300);
    if (!p.ok) throw new Error(p.why);
    const len = 2 * ew300.a + p.spacing * ew300.n;
    expect(p.spacing).toBeCloseTo(5, 1);
    expect(p.a.s).toBeCloseTo(200 - len / 2, 6);
    expect(p.b.s).toBeGreaterThan(200);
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

describe("a ladder of crossovers", () => {
  it("starts the next crossover where the last came onto its track and goes on the same way", () => {
    const first = crossoverBetween(east(0), 500, [0, 1000], east(5), [0, 1000], ew300);
    if (!first.ok) throw new Error(first.why);
    expect(first.next).toEqual({ s: first.b.s + 1, way: 1 });
    const step = { from: first.next.s, way: first.next.way };
    const second = crossoverBetween(east(5), first.next.s, [0, 1000], east(10), [0, 1000], ew300, step);
    if (!second.ok) throw new Error(second.why);
    expect(second.a).toMatchObject({ s: first.b.s + 1, direction: 1, side: 1 });
    expect(second.b.direction).toBe(-1);
    // Too near the end of the straight to go on: it says so rather than going back over the last one.
    expect(
      crossoverBetween(east(5), 980, [0, 1000], east(10), [0, 1000], ew300, { from: 980, way: 1 }),
    ).toMatchObject({ ok: false, why: "noRoom" });
  });

  it("goes on along a track drawn the other way", () => {
    const west = (y: number): XY[] => [
      [1000, y],
      [0, y],
    ];
    const first = crossoverBetween(east(0), 500, [0, 1000], west(5), [0, 1000], ew300);
    if (!first.ok) throw new Error(first.why);
    // East along track 1 is down the chainage of the second.
    expect(first.next.way).toBe(-1);
    const second = crossoverBetween(west(5), first.next.s, [0, 1000], east(10), [0, 1000], ew300, {
      from: first.next.s,
      way: first.next.way,
    });
    if (!second.ok) throw new Error(second.why);
    expect(second.a).toMatchObject({ s: first.b.s - 1, direction: -1 });
    // The third, drawn east, has its toe further east than where the ladder came on.
    expect(second.b.s).toBeGreaterThan(1000 - first.b.s);
    expect(second.b.direction).toBe(-1);
  });
});
