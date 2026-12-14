/** How a street vehicle drives a leg in the replay (capacity/motion.ts). */
import { describe, expect, it } from "vitest";
import {
  accelAt,
  brakeAt,
  distanceM,
  fitProfile,
  legTrack,
  MODE_MOTION,
  motionSpec,
  profileAt,
  radiusM,
  speedsAlong,
  STEP_M,
  timesAlong,
} from "../src/features/capacity/motion";

type LonLat = [number, number];
const LAT = 50;
const M_LON = 1 / (111_320 * Math.cos((LAT * Math.PI) / 180));
const M_LAT = 1 / 111_320;
/** A point x m east and y m north of (7, 50). */
const at = (x: number, y = 0): LonLat => [7 + x * M_LON, LAT + y * M_LAT];
const bus = motionSpec("bus");

describe("motion spec", () => {
  it("takes the mode's usual values where the vehicle gives none", () => {
    expect(motionSpec("bus")).toEqual(MODE_MOTION.bus);
    expect(motionSpec("brt").massT).toBe(MODE_MOTION.brt!.massT);
    // An unknown mode drives as a bus.
    expect(motionSpec("hovercraft")).toEqual(MODE_MOTION.bus);
  });

  it("uses the vehicle's own top speed, power and weight, and ignores missing or nonsense values", () => {
    const s = motionSpec("bus", { topKmh: 70, powerKw: 300, massT: 20 });
    expect([s.topKmh, s.powerKw, s.massT]).toEqual([70, 300, 20]);
    const t = motionSpec("bus", { topKmh: 0, powerKw: null, massT: -3 });
    expect([t.topKmh, t.powerKw, t.massT]).toEqual([bus.topKmh, bus.powerKw, bus.massT]);
  });
});

describe("geometry", () => {
  it("measures distances in metres", () => {
    expect(distanceM(at(0), at(100))).toBeCloseTo(100, 0);
    expect(distanceM(at(0), at(0, 250))).toBeCloseTo(250, 0);
  });

  it("finds the radius of a corner, and none on a straight line", () => {
    // Three points on a circle of radius 50 m around (0, 50).
    const r = radiusM(at(0, 0), at(50, 50), at(0, 100));
    expect(r).toBeCloseTo(50, 0);
    expect(radiusM(at(0), at(10), at(20))).toBe(Infinity);
    expect(radiusM(at(0), at(0), at(20))).toBe(Infinity);
  });
});

describe("leg track", () => {
  it("puts points about 5 m apart and keeps the leg's length", () => {
    const tr = legTrack([at(0), at(100)], null, null, bus, 50);
    expect(tr.s[0]).toBe(0);
    expect(tr.s.at(-1)).toBeCloseTo(100, 0);
    expect(tr.s.length).toBe(Math.ceil(100 / STEP_M) + 1);
    expect(tr.grade.length).toBe(tr.s.length);
  });

  it("holds each street to its own limit, and the slower one at the corner between them", () => {
    const tr = legTrack([at(0), at(100), at(200)], [30, 50], null, bus, 50);
    const mid = tr.s.findIndex((s) => s > 50);
    const end = tr.s.length - 1;
    expect(tr.vmax[mid]! * 3.6).toBeCloseTo(30, 5);
    expect(tr.vmax[end - 2]! * 3.6).toBeCloseTo(50, 5);
    // A straight joint: only the lower limit applies there.
    const joint = tr.s.findIndex((s) => Math.abs(s - 100) < 0.5);
    expect(tr.vmax[joint]! * 3.6).toBeCloseTo(30, 5);
  });

  it("uses the fallback limit when the streets' limits are missing or do not match the route", () => {
    const tr = legTrack([at(0), at(100)], [30, 40, 50], null, bus, 45);
    expect(tr.vmax[3]! * 3.6).toBeCloseTo(45, 5);
  });

  it("never goes above the vehicle's top speed", () => {
    const slow = motionSpec("bus", { topKmh: 40 });
    const tr = legTrack([at(0), at(100)], [80], null, slow, 80);
    expect(Math.max(...tr.vmax) * 3.6).toBeCloseTo(40, 5);
  });

  it("slows for a sharp corner", () => {
    const tr = legTrack([at(0), at(100), at(100, 100)], null, null, bus, 50);
    const corner = tr.s.findIndex((s) => Math.abs(s - 100) < 0.5);
    // A right angle through points 100 m apart: a circle of about 71 m, about 37 km/h at 1.5 m/s².
    expect(tr.vmax[corner]! * 3.6).toBeLessThan(40);
    expect(tr.vmax[corner + 3]! * 3.6).toBeCloseTo(50, 5);
  });

  it("takes the slope from the heights, at most 15 %", () => {
    const up = legTrack([at(0), at(100)], null, [0, 5], bus, 50);
    expect(up.grade[0]).toBeCloseTo(0.05, 3);
    const cliff = legTrack([at(0), at(100)], null, [0, 80], bus, 50);
    expect(cliff.grade[0]).toBe(0.15);
    const missing = legTrack([at(0), at(100)], null, [0, Number.NaN], bus, 50);
    expect(missing.grade[0]).toBe(0);
  });

  it("gives one point for a route of less than two points", () => {
    expect(legTrack([at(0)], null, null, bus, 50).s).toEqual([0]);
  });
});

describe("acceleration and braking", () => {
  it("is limited by comfort at low speed and by power at high speed", () => {
    expect(accelAt(bus, 0, 0)).toBeCloseTo(bus.accelMps2 - 9.81 * 0.01, 5);
    const fast = accelAt(bus, 20, 0);
    expect(fast).toBeCloseTo((bus.powerKw * 1000) / (bus.massT * 1000 * 20) - 9.81 * 0.01, 5);
    expect(fast).toBeLessThan(accelAt(bus, 5, 0));
  });

  it("is slower uphill and still moves up a slope it lacks the power for", () => {
    expect(accelAt(bus, 5, 0.06)).toBeLessThan(accelAt(bus, 5, 0));
    expect(accelAt(bus, 5, 0.15)).toBe(0.05);
  });

  it("brakes harder uphill and gentler downhill, but always a little", () => {
    expect(brakeAt(bus, 0.05)).toBeGreaterThan(brakeAt(bus, 0));
    expect(brakeAt(bus, -0.05)).toBeLessThan(brakeAt(bus, 0));
    expect(brakeAt(bus, -0.15)).toBe(0.3);
  });
});

describe("speed profile", () => {
  const tr = legTrack([at(0), at(500)], null, null, bus, 50);

  it("starts and ends standing, and stays under the limit", () => {
    const v = speedsAlong(tr, bus, 1, 0, 0);
    expect(v[0]).toBe(0);
    expect(v.at(-1)).toBe(0);
    expect(Math.max(...v) * 3.6).toBeLessThanOrEqual(50 + 1e-9);
    // It reaches the limit in the middle of a long leg.
    expect(v[50]! * 3.6).toBeCloseTo(50, 5);
  });

  it("never speeds up or brakes harder than the vehicle can", () => {
    const v = speedsAlong(tr, bus, 1, 0, 0);
    for (let i = 1; i < v.length; i++) {
      const ds = tr.s[i]! - tr.s[i - 1]!;
      const a = (v[i]! ** 2 - v[i - 1]! ** 2) / (2 * ds);
      expect(a).toBeLessThanOrEqual(bus.accelMps2 + 1e-9);
      expect(a).toBeGreaterThanOrEqual(-bus.brakeMps2 - 1e-9);
    }
  });

  it("cruises lower with a lower cap, and passes through at a given speed", () => {
    expect(Math.max(...speedsAlong(tr, bus, 0.5, 0, 0)) * 3.6).toBeCloseTo(25, 5);
    const through = speedsAlong(tr, bus, 1, 10, 10);
    expect(through[0]).toBe(10);
    expect(through.at(-1)).toBe(10);
  });

  it("adds up the time from the speeds", () => {
    const flat = { s: [0, 10, 20], vmax: [10, 10, 10], grade: [0, 0, 0] };
    expect(timesAlong(flat, [10, 10, 10])).toEqual([0, 1, 2]);
    // Standing still at both ends of a step: crawled over.
    expect(timesAlong(flat, [0, 0, 0])[1]).toBeCloseTo(20, 5);
  });
});

describe("fitting the run's time", () => {
  const tr = legTrack([at(0), at(500)], null, null, bus, 50);

  it("takes exactly the time the run gave the leg", () => {
    for (const time of [60, 90, 300]) {
      const p = fitProfile(tr, bus, time);
      expect(p.t.at(-1)).toBeCloseTo(time, 6);
      expect(p.fits).toBe(true);
      expect(p.s.at(-1)).toBeCloseTo(500, 0);
    }
  });

  it("drives slower with more time", () => {
    const quick = Math.max(...fitProfile(tr, bus, 60).v);
    const slow = Math.max(...fitProfile(tr, bus, 120).v);
    expect(slow).toBeLessThan(quick);
  });

  it("drives at its best and says so when the run gave too little time", () => {
    const p = fitProfile(tr, bus, 10);
    expect(p.fits).toBe(false);
    expect(p.t.at(-1)).toBeCloseTo(10, 6);
  });

  it("needs longer up a hill than on the flat", () => {
    const hill = legTrack([at(0), at(500)], null, [0, 40], bus, 50);
    const flatTime = timesAlong(tr, speedsAlong(tr, bus, 1, 0, 0)).at(-1)!;
    const hillTime = timesAlong(hill, speedsAlong(hill, bus, 1, 0, 0)).at(-1)!;
    expect(hillTime).toBeGreaterThan(flatTime);
  });

  it("stands still over a leg of no length", () => {
    const p = fitProfile({ s: [0], vmax: [10], grade: [0] }, bus, 30);
    expect(p.t).toEqual([0, 30]);
    expect(p.v).toEqual([0, 0]);
  });
});

describe("place on the profile", () => {
  const tr = legTrack([at(0), at(500)], null, null, bus, 50);
  const p = fitProfile(tr, bus, 90);

  it("goes from the start to the end, never backwards", () => {
    expect(profileAt(p, -5).s).toBe(0);
    expect(profileAt(p, 1000).s).toBeCloseTo(500, 0);
    let last = 0;
    for (let t = 0; t <= 90; t += 0.5) {
      const here = profileAt(p, t).s;
      expect(here).toBeGreaterThanOrEqual(last - 1e-9);
      last = here;
    }
  });

  it("is slow near the stops and fastest in the middle", () => {
    expect(profileAt(p, 1).v).toBeLessThan(profileAt(p, 45).v);
    expect(profileAt(p, 89).v).toBeLessThan(profileAt(p, 45).v);
  });
});
