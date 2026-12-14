import { describe, expect, it } from "vitest";
import { parallelCorners } from "../src/features/railways/parallelBranch";
import type { Anchor, Network, Track } from "../src/features/railways/types";

const c = Math.SQRT1_2;
/** A main line from a free start round one left-hand 45° corner (R 300 m) into station 7. */
const main = {
  id: 1,
  start: { type: "free", x: 0, y: 0 },
  end: { type: "station", station: 7, end: 0, tracks: [1, 2] },
  points: [{ x: 500, y: 0, radius_m: 300 }],
} as unknown as Track;
const doc = {
  tracks: [main],
  switches: [{ id: 3, kind: "turnout", track: 1, s: 100, element: "x", side: -1, direction: 1 }],
} as unknown as Network;
const at: Record<string, [number, number]> = {
  "switch:3": [133, -1.8],
  // The station's loop track 0 lies 4.5 m right of the main line's centre.
  "station:7:0": [500 + 400 * c + 4.5 * c, 400 * c - 4.5 * c],
  "station:7:1,2": [500 + 400 * c, 400 * c],
};
const pos = (a: Anchor): [number, number] | null =>
  a.type === "free"
    ? [a.x, a.y]
    : a.type === "switch"
      ? (at[`switch:${a.switch}`] ?? null)
      : a.type === "station"
        ? (at[`station:${a.station}:${a.tracks.join(",")}`] ?? null)
        : null;
const branch = (start: Anchor, end: Anchor) =>
  ({ id: 9, start, end, points: [], tracks: 1 }) as unknown as Track;
const leg: Anchor = { type: "switch", switch: 3, leg: 0 };
const loop: Anchor = { type: "station", station: 7, end: 0, tracks: [0] };

describe("parallelCorners (O65)", () => {
  it("keeps a branch from a turnout to a loop track beside the curved main line, on the outside", () => {
    const pts = parallelCorners(doc, branch(leg, loop), pos);
    expect(pts).toHaveLength(1);
    // The corner moves out along the bisector by 4.5 / cos(22.5°); the curve is concentric, 4.5 m larger.
    const k = 4.5 / Math.cos(Math.PI / 8);
    expect(pts[0]!.x).toBeCloseTo(500 + k * Math.sin(Math.PI / 8), 1);
    expect(pts[0]!.y).toBeCloseTo(-k * Math.cos(Math.PI / 8), 1);
    expect(pts[0]!.radius_m).toBe(305);
  });

  it("works drawn the other way, and leaves other tracks alone", () => {
    expect(parallelCorners(doc, branch(loop, leg), pos)).toHaveLength(1);
    expect(parallelCorners(doc, branch({ type: "free", x: 0, y: 5 } as Anchor, loop), pos)).toEqual([]);
    const shaped = { ...branch(leg, loop), points: [{ x: 1, y: 1 }] };
    expect(parallelCorners(doc, shaped, pos)).toEqual([]);
  });
});
