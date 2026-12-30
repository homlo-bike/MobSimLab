import { describe, expect, it } from "vitest";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import { MAX_TIDY_M, tidyPoints, tidyTrack } from "../src/features/railways/tidyPoints";
import type { Network, Pi } from "../src/features/railways/types";

/** A line eastwards with a point every 80 m, zigzagging `amp` metres either side. */
const zigzag = (n: number, amp: number): Pi[] =>
  Array.from({ length: n }, (_, i) => ({ x: 80 * i, y: i % 2 ? amp : -amp }));

describe("tidying a track's hand-drawn points", () => {
  it("drops the points that only add kinks within the distance, keeping the ends", () => {
    const pts = zigzag(10, 8);
    const t = tidyPoints({ points: pts, level: "street" }, 20);
    expect(t.points).toEqual([pts[0], pts[9]]);
    expect(t.dropped).toBe(8);
    expect(t.moved_m).toBeGreaterThan(14);
    expect(t.moved_m).toBeLessThanOrEqual(20);
  });

  it("keeps a real bend, and every point when the kinks are wider than the distance", () => {
    const bend: Pi[] = [
      { x: 0, y: 0 },
      { x: 500, y: 5 },
      { x: 1000, y: 0 },
      { x: 1000, y: 600 },
    ];
    expect(tidyPoints({ points: bend, level: "street" }, 20).points).toEqual([bend[0], bend[2], bend[3]]);
    expect(tidyPoints({ points: zigzag(6, 30), level: "street" }, 20).dropped).toBe(0);
  });

  it("keeps points with their own radius or transition and both sides of a level change", () => {
    const pts: Pi[] = zigzag(9, 5);
    pts[2] = { ...pts[2]!, radius_m: 900 };
    pts[4] = { ...pts[4]!, transition_m: 60 };
    pts[6] = { ...pts[6]!, level: "elevated" };
    const kept = tidyPoints({ points: pts, level: "street" }, 20).points;
    expect(kept).toEqual([pts[0], pts[2], pts[4], pts[5], pts[6], pts[7], pts[8]]);
  });

  it("leaves short lines alone and caps the distance", () => {
    const three = zigzag(3, 1);
    expect(tidyPoints({ points: three, level: "street" }, 0).dropped).toBe(0);
    expect(tidyPoints({ points: zigzag(2, 1), level: "street" }).dropped).toBe(0);
    const wide = zigzag(5, 22);
    expect(tidyPoints({ points: wide, level: "street" }, 500).dropped).toBe(3);
    expect(tidyPoints({ points: zigzag(3, 27), level: "street" }, 500).dropped).toBe(0);
    expect(MAX_TIDY_M).toBe(50);
  });
});

describe("tidying a track of a drawing", () => {
  /** A 2 km track wobbling ±10 m every 50 m, with a bridge, a single stretch, a design profile and a signal on it. */
  function wobbly(): { doc: Network; centre: [number, number][] } {
    const d = emptyNetwork("regional_rail", [0, 0]);
    const points: Pi[] = Array.from({ length: 39 }, (_, i) => ({ x: 50 * (i + 1), y: i % 2 ? 10 : -10 }));
    const centre: [number, number][] = [
      [0, 0],
      ...points.map((p): [number, number] => [p.x, p.y]),
      [2000, 0],
    ];
    const t = {
      ...newTrack(
        d,
        { type: "free", x: 0, y: 0 },
        { tracks: 2, level: "street", power: "none", use: "running" },
      ),
      id: 1,
      end: { type: "free" as const, x: 2000, y: 0 },
      points,
      structures: [{ from_m: 1500, to_m: 1600, kind: "bridge" as const }],
      single: [[1500, 1600]] as [number, number][],
      design_profile: { length_m: 2000, pvis: [{ s_m: 1500, z_m: 100, curve_m: 0 }] },
    };
    const signal = {
      id: 7,
      at: { type: "track" as const, track: 1, line: 0, s: 1500 },
      facing: 1 as const,
      kind: "main" as const,
      name: "",
    };
    return { doc: { ...d, tracks: [t], signals: [signal] }, centre };
  }
  /** Where `s` lies on a line of `[x, y]` points, by its x (the test lines run eastwards). */
  const xAt = (line: [number, number][], s: number): number => {
    let left = s;
    for (let i = 1; i < line.length; i++) {
      const seg = Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]);
      if (left <= seg) return line[i - 1]![0] + (left / seg) * (line[i]![0] - line[i - 1]![0]);
      left -= seg;
    }
    return line[line.length - 1]![0];
  };

  it("keeps bridges, single stretches, design profiles and signals where they were", () => {
    const { doc, centre } = wobbly();
    const before = xAt(centre, 1500);
    const r = tidyTrack(doc, 1, 20, centre)!;
    expect(r.dropped).toBe(37);
    const t = r.doc.tracks[0]!;
    expect(t.points).toHaveLength(2);
    const after: [number, number][] = [
      [0, 0],
      [50, -10],
      [1950, -10],
      [2000, 0],
    ];
    // The wobbly line is about 2,160 m long, the tidied one about 2,000 m: unmapped, the bridge would slide back 110 m.
    expect(Math.abs(xAt(after, t.structures![0]!.from_m) - before)).toBeLessThan(1);
    expect(Math.abs(t.structures![0]!.from_m - t.single![0]![0])).toBeLessThan(1e-9);
    expect(Math.abs(t.design_profile!.pvis[0]!.s_m - t.structures![0]!.from_m)).toBeLessThan(1e-9);
    expect(Math.abs(t.design_profile!.length_m - 2002)).toBeLessThan(1);
    const g = r.doc.signals![0]!.at;
    expect(g.type === "track" && Math.abs(g.s - t.structures![0]!.from_m)).toBeLessThan(1e-9);
  });

  it("gives nothing when no point goes or the track is not built", () => {
    const { doc, centre } = wobbly();
    expect(tidyTrack(doc, 1, 5, centre)).toBeNull();
    expect(tidyTrack(doc, 1, 20, [])).toBeNull();
    expect(tidyTrack(doc, 99, 20, centre)).toBeNull();
  });
});
