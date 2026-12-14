/** The checks the server runs on every replay, and their fixes (capacity/replayFixes.ts). */
import { describe, expect, it } from "vitest";
import {
  capSpeeds,
  checkAndFix,
  replayProblems,
  snapToPaths,
  spreadJumps,
} from "../src/features/capacity/replayFixes";
import { metres, PathIndex } from "../src/features/road-sim/movementChecks";
import type { Replay } from "../src/features/road-sim/types";

type LonLat = [number, number];
const M_LON = 1 / (111_320 * Math.cos((50 * Math.PI) / 180));
const M_LAT = 1 / 111_320;
const at = (x: number, y = 0): LonLat => [7 + x * M_LON, 50 + y * M_LAT];
/** One replay sample at (x, y) m, heading east, at a speed. */
const sample = (x: number, kmh: number, y = 0) => {
  const p = at(x, y);
  return [Math.round(p[0] * 1e5), Math.round(p[1] * 1e5), 90, kmh, -1];
};
/** A replay of one bus line along the x axis, one vehicle with the given samples, frames 2 s apart. */
function replay(samples: number[][], mode = "bus"): Replay {
  return {
    version: 1,
    begin: 8 * 3600,
    frame_s: 2,
    frames: samples.length,
    lines: [{ index: 0, name: "Line 2", color: "#f00", mode }],
    vehicles: [
      { id: "street:0:2", line: 0, number: 3, slot_out: null, slot_in: null, f0: 0, s: samples.flat() },
    ],
    events: [],
  };
}
const route: LonLat[][] = [[at(-100), at(1000)]];
const ctx = {
  paths: () => route,
  topKmh: () => 60,
  isRail: () => false,
};
const smooth = () => replay(Array.from({ length: 20 }, (_, k) => sample(k * 10, 18)));

describe("replay checks", () => {
  it("find nothing wrong with a bus driving along its route", () => {
    expect(replayProblems(smooth(), ctx)).toEqual([]);
    expect(checkAndFix(smooth(), ctx)).toEqual([]);
  });

  it("find a jump, a vehicle off its route and one too fast", () => {
    const r = replay([
      sample(0, 0),
      sample(0, 0),
      sample(0, 0),
      sample(400, 0),
      sample(410, 90),
      sample(420, 18, 30),
    ]);
    const kinds = replayProblems(r, ctx).map((p) => p.kind);
    expect(kinds).toContain("teleport");
    expect(kinds).toContain("tooFast");
    expect(kinds).toContain("offPath");
  });
});

describe("fixes", () => {
  it("put a sample shown off the route back on it", () => {
    const r = replay([sample(0, 18), sample(10, 18, 15), sample(20, 18)]);
    const moved = snapToPaths(r, () => new PathIndex(route));
    expect(moved.get("street:0:2")).toBe(1);
    const p: LonLat = [r.vehicles[0]!.s[5]! / 1e5, r.vehicles[0]!.s[6]! / 1e5];
    expect(metres(p, at(10))).toBeLessThan(1.5);
  });

  it("leave a vehicle far from the route alone (a depot yard)", () => {
    const r = replay([sample(0, 18), sample(10, 18, 200)]);
    expect(snapToPaths(r, () => new PathIndex(route)).size).toBe(0);
  });

  it("show a speed above the top speed at the top speed", () => {
    const r = replay([sample(0, 18), sample(10, 95)]);
    expect([...capSpeeds(r, () => 60)]).toEqual(["street:0:2"]);
    expect(r.vehicles[0]!.s[8]).toBe(60);
    expect(capSpeeds(r, () => undefined).size).toBe(0);
  });

  it("spread a jump over the frames the vehicle stood still before it", () => {
    const r = replay([sample(0, 0), sample(0, 0), sample(0, 0), sample(0, 0), sample(300, 0)]);
    expect([...spreadJumps(r, () => 60)]).toEqual(["street:0:2"]);
    const xs = [0, 1, 2, 3, 4].map((i) => metres(at(0), [r.vehicles[0]!.s[i * 5]! / 1e5, 50]));
    // It now leaves at the first frame and drives the 300 m evenly.
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeCloseTo(75, -1);
    expect(r.vehicles[0]!.s[8]).toBeGreaterThan(0);
  });

  it("leave a jump of a moving vehicle (nothing to spread it over)", () => {
    const r = replay([sample(0, 30), sample(10, 30), sample(400, 30)]);
    expect(spreadJumps(r, () => 60).size).toBe(0);
  });
});

describe("check and fix", () => {
  it("lists every problem with the line and vehicle number, the time and the place, fixed or not", () => {
    // Standing long enough before the jump for it to be driven at no more than the top speed.
    const r = replay([...Array.from({ length: 12 }, () => sample(0, 0)), sample(300, 0), sample(310, 95)]);
    const found = checkAndFix(r, ctx);
    expect(found.length).toBeGreaterThan(0);
    for (const p of found) {
      expect(p.vehicle).toBe("Line 2 3");
      expect(p.t).toBeGreaterThanOrEqual(8 * 3600);
      expect(p.at).not.toBeNull();
    }
    expect(found.find((p) => p.kind === "teleport")?.fixed).toBe(true);
    expect(found.find((p) => p.kind === "tooFast")?.fixed).toBe(true);
    // In time order.
    expect(found.map((p) => p.t)).toEqual([...found.map((p) => p.t)].sort((a, b) => a - b));
  });

  it("names both vehicles of a collision of trains", () => {
    const r = replay([sample(0, 30), sample(10, 30)], "rail");
    r.vehicles.push({ ...r.vehicles[0]!, id: "rail:1", number: 4, s: [...r.vehicles[0]!.s] });
    const found = checkAndFix(r, { paths: () => null, topKmh: () => undefined, isRail: () => true });
    const hit = found.find((p) => p.kind === "collision");
    expect(hit?.vehicle).toMatch(/Line 2 [34] \+ Line 2 [34]/);
    expect(hit?.fixed).toBe(false);
  });

  it("says which planned line each problem is about, once for two vehicles of one line", () => {
    const r = replay([sample(0, 30), sample(10, 30)], "rail");
    r.vehicles.push({ ...r.vehicles[0]!, id: "rail:1", number: 4, s: [...r.vehicles[0]!.s] });
    const base = { paths: () => null, topKmh: () => undefined, isRail: () => true };
    const found = checkAndFix(r, { ...base, planLine: (line) => `rail:L${line}` });
    expect(found.find((p) => p.kind === "collision")?.plan).toEqual([`rail:L${r.vehicles[0]!.line}`]);
    // Without a planned line: nothing said.
    expect(checkAndFix(r, base).find((p) => p.kind === "collision")?.plan).toBeUndefined();
  });
});
