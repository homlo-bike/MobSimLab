import { describe, expect, it } from "vitest";
import {
  bendRadius,
  endCompass,
  sagittaOf,
  stationLocal,
  taperRadius,
  withEnd,
} from "../src/features/railways/stationShape";
import type { Station } from "../src/features/railways/types";

const limits = { min_radius_m: 100, inner_offset_m: 1.8 };

describe("station end names", () => {
  it("names the ends of an east-west station east and west", () => {
    expect(endCompass(0, 1)).toBe("e");
    expect(endCompass(0, 0)).toBe("w");
  });
  it("names the ends of a north-south station north and south", () => {
    expect(endCompass(90, 1)).toBe("n");
    expect(endCompass(90, 0)).toBe("s");
  });
  it("names a station at 54 degrees by the nearest of eight points", () => {
    // 54° counter-clockwise from east is a bearing of 36°: north-east, and south-west behind.
    expect(endCompass(54, 1)).toBe("ne");
    expect(endCompass(54, 0)).toBe("sw");
  });
  it("counts the turn of a curve up to the end", () => {
    expect(endCompass(0, 1, 40)).toBe("ne");
    expect(endCompass(-400, 1)).toBe("se");
  });
});

describe("bend grip radius", () => {
  it("stays straight for a tiny bend", () => {
    expect(bendRadius(0.1, 120, limits, false)).toBeNull();
  });
  it("turns left for a positive sagitta and right for a negative one", () => {
    const r = bendRadius(3, 120, limits, false)!;
    expect(r).toBe(600);
    expect(bendRadius(-3, 120, limits, false)).toBe(-600);
    expect(sagittaOf(r, 120)).toBeCloseTo(3, 6);
  });
  it("stops at the smallest radius for the innermost track", () => {
    expect(bendRadius(40, 120, limits, false)).toBe(105);
    expect(bendRadius(40, 120, { min_radius_m: 160, inner_offset_m: 1.8 }, true)).toBe(200);
  });
  it("snaps to round radii with Shift", () => {
    expect(bendRadius(3.4, 120, limits, true)).toBe(500);
  });
  it("is straight past 20 km", () => {
    expect(bendRadius(0.3, 120, limits, false)).not.toBeNull();
    expect(bendRadius(0.3, 1200, limits, false)).toBeNull();
  });
});

describe("taper radius", () => {
  const shape = { max_delta_m: 3.6, taper_min_m: 37.7, min_radius_m: 100 };
  it("uses the smallest radius when the taper is shorter than it allows", () => {
    expect(taperRadius(20, shape)).toBe(100);
  });
  it("grows with the taper length", () => {
    expect(taperRadius(60, shape)).toBeCloseTo((30 ** 2 + 1.8 ** 2) / 3.6, 6);
  });
  it("is infinite when the tracks cannot close up", () => {
    expect(taperRadius(60, { ...shape, max_delta_m: 0 })).toBe(Infinity);
  });
});

describe("station ends in the file", () => {
  it("drops the ends when both go back to parallel", () => {
    const st = withEnd<{ ends?: Station["ends"] }>({}, 1, { taper: true });
    expect(st.ends).toEqual([{}, { taper: true }]);
    expect("ends" in withEnd(st, 1, { taper: false })).toBe(false);
  });
  it("keeps a taper length set on a parallel end", () => {
    const st = withEnd<{ ends?: Station["ends"] }>({}, 0, { taper_length_m: 40 });
    expect(st.ends).toEqual([{ taper_length_m: 40 }, {}]);
    expect(withEnd(st, 0, { taper_length_m: null }).ends).toBeUndefined();
  });
});

describe("station frame", () => {
  const st = { x: 100, y: 50, rotation_deg: 30 };
  it("matches the plain rotation when straight", () => {
    const [a, n] = stationLocal(st, null, [
      100 + Math.cos(Math.PI / 6) * 10,
      50 + Math.sin(Math.PI / 6) * 10,
    ]);
    expect(a).toBeCloseTo(10, 6);
    expect(n).toBeCloseTo(0, 6);
  });
  it("follows the arc on a curve, left and right", () => {
    for (const r of [400, -400]) {
      // A point 60 m along the centre line and 2 m to its left.
      const th = 60 / r;
      const rot = Math.PI / 6;
      const cx = 100 - Math.sin(rot) * r;
      const cy = 50 + Math.cos(rot) * r;
      const ang = rot - Math.PI / 2 + th;
      const rr = r - 2;
      const p: [number, number] = [cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr];
      const [a, n] = stationLocal(st, r, p);
      expect(a).toBeCloseTo(60, 4);
      expect(n).toBeCloseTo(2, 4);
    }
  });
});
