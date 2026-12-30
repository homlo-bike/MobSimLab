import { describe, expect, it } from "vitest";
import { MAX_TIDY_M, tidyPoints } from "../src/features/railways/tidyPoints";
import type { Pi } from "../src/features/railways/types";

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
