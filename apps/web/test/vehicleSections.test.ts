/**
 * The sections of a vehicle seen from above (fleet/vehicleLayout.ts) and their places on the way it drives in the
 * replay (road-sim/sections.ts): buses bend at their joints with the trailers cutting inside a turn, trains and
 * trams keep every bogie on the track, and nothing folds back where a train reverses.
 */
import { describe, expect, it } from "vitest";
import { layoutForVehicle, type LayoutSection, vehicleLayout } from "../src/features/fleet/vehicleLayout";
import {
  layoutLength,
  LocalFrame,
  pathRuns,
  type PlacedSection,
  placeAt,
  placeRail,
  placeRoad,
  sectionRing,
} from "../src/features/road-sim/sections";

const total = (s: readonly LayoutSection[]) => layoutLength(s);
/** Pivots as distances from the vehicle's front. */
const pivotsFromFront = (s: readonly LayoutSection[]) => {
  const out: number[][] = [];
  let at = 0;
  for (const x of s) {
    out.push(x.pivotsM.map((p) => +(at + p).toFixed(3)));
    at += x.lengthM + x.gapToNextM;
  }
  return out;
};

describe("vehicleLayout", () => {
  it("lays out the Van Hool ExquiCity 24 on its listed axles", () => {
    const l = layoutForVehicle("van-hool_exquicity-24-hybrid", 1, {
      mode: "brt",
      length_m: 23.82,
      width_m: 2.55,
    });
    expect(l.kind).toBe("road");
    expect(l.sections).toHaveLength(3);
    expect(total(l.sections)).toBeCloseTo(23.82, 6);
    expect(pivotsFromFront(l.sections)).toEqual([[1.9, 8.5], [15.21], [21.92]]);
    expect(l.sections.slice(0, 2).map((s) => s.jointToNext)).toEqual(["articulation", "articulation"]);
    expect(l.sections[2]!.jointToNext).toBeNull();
    expect(l.assumed).not.toContain("axles");
    expect(l.assumed).not.toContain("joints");
  });

  it("hangs the Flexity Outlook's two modules between its wheeled ones", () => {
    const l = layoutForVehicle("bombardier_flexity-outlook-toronto", 1, {
      mode: "tram",
      length_m: 30.2,
      width_m: 2.54,
    });
    expect(l.kind).toBe("rail");
    expect(l.sections.map((s) => s.hung)).toEqual([false, true, false, true, false]);
    expect(l.sections.map((s) => s.pivotsM.length)).toEqual([1, 0, 1, 0, 1]);
    // Researched (vehicles/_import/additions.yaml): read off the side view from the cab end.
    expect(pivotsFromFront(l.sections)).toEqual([[4.55], [], [15.1], [], [25.8]]);
    expect(total(l.sections)).toBeCloseTo(30.2, 6);
    expect(l.sections.slice(0, 4).every((s) => s.jointToNext === "articulation")).toBe(true);
  });

  it("gives the Toronto Rocket its four cars by their lengths, two bogies each", () => {
    const l = layoutForVehicle("bombardier_toronto-rocket-4-car", 1, {
      mode: "metro",
      length_m: 92.1,
      width_m: 3.14,
    });
    expect(l.sections).toHaveLength(4);
    expect(total(l.sections)).toBeCloseTo(92.1, 6);
    const [a, b, c, d] = l.sections.map((s) => s.lengthM);
    expect(a).toBeCloseTo(d!, 6);
    expect(b).toBeCloseTo(c!, 6);
    expect(a! / b!).toBeCloseTo(23.04 / 22.56, 6);
    expect(l.sections.every((s) => s.pivotsM.length === 2 && s.jointToNext !== "articulation")).toBe(true);
    expect(l.assumed).not.toContain("section_lengths");
  });

  it("couples units one behind the other within their total length", () => {
    const l = layoutForVehicle("bombardier_toronto-rocket-4-car", 2, {
      mode: "metro",
      length_m: 92.1,
      width_m: 3.14,
    });
    expect(l.sections).toHaveLength(8);
    expect(total(l.sections)).toBeCloseTo(184.2, 6);
    expect(l.sections[3]!.jointToNext).toBe("coupler");
  });

  it("joins an articulated train on shared bogies, and reads researched sections before any rule", () => {
    const emu = vehicleLayout({
      mode: "regional_rail",
      length_m: 60,
      width_m: 2.8,
      cars: 3,
      articulations: 2,
    });
    expect(emu.sections.map((s) => s.jointToNext)).toEqual(["jacobs", "jacobs", null]);
    // A bogie under each joint, shared by the sections either side.
    const p = pivotsFromFront(emu.sections);
    expect(p[0]![1]).toBeCloseTo(p[1]![0]!, 6);
    expect(p[1]![1]).toBeCloseTo(p[2]![0]!, 6);
    const given = vehicleLayout({
      mode: "tram",
      length_m: 20.4,
      width_m: 2.4,
      cars: 9,
      sections: [
        { length: 8, wheels: [4], joint: "articulation" },
        { length: 4, wheels: [], joint: "articulation" },
        { length: 8, wheels: [4] },
      ],
    });
    expect(given.sections).toHaveLength(3);
    expect(given.sections.map((s) => s.hung)).toEqual([false, true, false]);
    expect(total(given.sections)).toBeCloseTo(20.4, 6);
    expect(given.sections[0]!.gapToNextM).toBeCloseTo(0.2, 6);
    expect(given.assumed).toEqual([]);
    // A FLIRT-like train: three cars on Jacobs bogies listed in neither car's wheels.
    const flirt = vehicleLayout({
      mode: "regional_rail",
      length_m: 59,
      width_m: 2.88,
      sections: [
        { length: 19.5, wheels: [2.5], joint: "jacobs" },
        { length: 19, wheels: [], joint: "jacobs" },
        { length: 19.5, wheels: [17] },
      ],
    });
    expect(flirt.sections.map((s) => s.hung)).toEqual([false, false, false]);
    const q = pivotsFromFront(flirt.sections);
    expect(q[0]![1]).toBeCloseTo(q[1]![0]!, 6);
    expect(q[1]![1]).toBeCloseTo(q[2]![0]!, 6);
    expect(q[0]![1]).toBeCloseTo(19.75, 6);
  });

  it("never makes a body too short or an axle outside its body, whatever the facts say", () => {
    const crowded = vehicleLayout({ mode: "bus", length_m: 18, articulations: 1, axles_m: [2.5, 6, 6.2] });
    expect(crowded.assumed).toContain("axles");
    const tiny = vehicleLayout({ mode: "bus", length_m: 4, articulations: 3 });
    for (const l of [crowded, tiny])
      for (const s of l.sections) {
        expect(s.lengthM).toBeGreaterThanOrEqual(2);
        for (const p of s.pivotsM) expect(p >= 0 && p <= s.lengthM).toBe(true);
      }
    expect(tiny.sections).toHaveLength(1);
  });

  it("puts an unresearched articulated tram on one bogie per section, never two side by side at a joint", () => {
    const tram = vehicleLayout({ mode: "tram", length_m: 30.1, cars: 5 });
    expect(tram.assumed).toContain("bogies");
    expect(tram.sections).toHaveLength(5);
    let at = 0;
    const bogies: number[] = [];
    for (const s of tram.sections) {
      expect(s.pivotsM).toEqual([s.lengthM / 2]);
      bogies.push(at + s.pivotsM[0]!);
      at += s.lengthM + s.gapToNextM;
    }
    for (let i = 1; i < bogies.length; i++) expect(bogies[i]! - bogies[i - 1]!).toBeGreaterThan(4);
  });

  it("fills a vehicle known only by its mode and length, and says so", () => {
    const bus = vehicleLayout({ mode: "bus", length_m: 18 });
    expect(bus.sections).toHaveLength(2);
    expect(bus.sections[0]!.pivotsM).toHaveLength(2);
    expect(bus.sections[1]!.pivotsM).toHaveLength(1);
    expect(total(bus.sections)).toBeCloseTo(18, 6);
    expect(bus.assumed).toEqual(expect.arrayContaining(["width", "joints", "axles"]));
    const train = vehicleLayout({ mode: "rail", length_m: 66, width_m: 2.8 });
    expect(train.sections).toHaveLength(3);
    expect(train.assumed).toContain("sections");
    expect(vehicleLayout({ mode: "bus", length_m: 12 }).sections).toHaveLength(1);
  });
});

// A way in metres around a local origin, as lon/lat, with a time for each point (1 m/s).
const frame = new LocalFrame([10, 50]);
const timed = (pts: [number, number][]) => {
  const path = pts.map(([x, y]) => frame.toLonLat(x, y));
  const timestamps: number[] = [0];
  for (let i = 1; i < pts.length; i++)
    timestamps.push(
      timestamps[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]),
    );
  return { path, timestamps };
};
/** East along y = 0 for 100 m, then a quarter circle of radius r to the north, then north. */
const curve = (r: number) => {
  const pts: [number, number][] = [];
  for (let x = -100; x <= 0; x += 5) pts.push([x, 0]);
  for (let a = 3; a <= 90; a += 3) {
    const t = (a * Math.PI) / 180;
    pts.push([r * Math.sin(t), r - r * Math.cos(t)]);
  }
  for (let y = r + 5; y <= r + 100; y += 5) pts.push([r, y]);
  return pts;
};
const frontPoint = (p: PlacedSection) => [p.fx, p.fy];
const rearPoint = (p: PlacedSection) => [p.fx - p.ux * p.length, p.fy - p.uy * p.length];

describe("sections on the way", () => {
  it("puts every bogie of a train on the track around a curve", () => {
    const runs = pathRuns(timed(curve(60)), frame);
    expect(runs).toHaveLength(1);
    const sections = vehicleLayout({ mode: "metro", length_m: 80, width_m: 3, cars: 4 }).sections;
    // The front well into the curve: each car points its own way.
    const placed = placeRail(runs[0]!, 100 + 60 * (Math.PI / 4) + 40, sections);
    const headings = placed.map((p) => Math.atan2(p.uy, p.ux));
    for (let i = 1; i < headings.length; i++) expect(headings[i - 1]!).toBeGreaterThan(headings[i]! + 0.05);
    // Bogies on the circle (or the straight before it).
    for (const [k, p] of placed.entries())
      for (const off of sections[k]!.pivotsM) {
        const [x, y] = [p.fx - p.ux * off, p.fy - p.uy * off];
        const onCircle = Math.abs(Math.hypot(x, y - 60) - 60) < 0.05;
        const onStraight = x <= 0.01 && Math.abs(y) < 0.05;
        expect(onCircle || onStraight).toBe(true);
      }
    // Cars follow one another with their gap between.
    for (let i = 1; i < placed.length; i++) {
      const [ax, ay] = rearPoint(placed[i - 1]!);
      const [bx, by] = frontPoint(placed[i]!);
      expect(Math.hypot(ax! - bx!, ay! - by!)).toBeLessThan(1.5);
    }
  });

  it("hangs a tram's suspended modules between the joints of their neighbours", () => {
    const runs = pathRuns(timed(curve(25)), frame);
    const sections = layoutForVehicle("bombardier_flexity-outlook-toronto", 1, {
      mode: "tram",
      length_m: 30.2,
      width_m: 2.54,
    }).sections;
    const placed = placeRail(runs[0]!, 100 + 25 * (Math.PI / 4) + 12, sections);
    for (let i = 1; i < placed.length; i++) {
      const [ax, ay] = rearPoint(placed[i - 1]!);
      const [bx, by] = frontPoint(placed[i]!);
      expect(Math.hypot(ax! - bx!, ay! - by!)).toBeLessThan(1);
    }
  });

  it("lets an articulated bus's rear axles cut inside a turn", () => {
    const r = 15;
    const runs = pathRuns(timed(curve(r)), frame);
    const sections = vehicleLayout({ mode: "bus", length_m: 18, width_m: 2.55, articulations: 1 }).sections;
    const placed = placeRoad(runs[0]!, 100 + r * (Math.PI / 2) - 2, sections);
    // The steered axle on the lane, the trailer's axle inside it (closer to the turn's centre).
    const steer = sections[0]!.pivotsM[0]!;
    const f = placed[0]!;
    expect(Math.abs(Math.hypot(f.fx - f.ux * steer, f.fy - f.uy * steer - r) - r)).toBeLessThan(0.1);
    const t = placed[1]!;
    const axle = sections[1]!.pivotsM[0]!;
    const [x, y] = [t.fx - t.ux * axle, t.fy - t.uy * axle];
    expect(Math.hypot(x, y - r)).toBeLessThan(r - 0.5);
    // On the straight, long after the turn, everything is back on the lane.
    const later = placeRoad(runs[0]!, 100 + r * (Math.PI / 2) + 90, sections);
    for (const p of later) expect(Math.abs(p.fx - r)).toBeLessThan(0.05);
  });

  it("does not fold a train back over itself where it reverses", () => {
    const pts: [number, number][] = [];
    for (let x = 0; x <= 200; x += 10) pts.push([x, 0]);
    for (let x = 190; x >= 0; x -= 10) pts.push([x, 0]);
    const runs = pathRuns(timed(pts), frame);
    expect(runs).toHaveLength(2);
    // 30 m back after the turn (time 230), a 60 m train by its middle: all of it west of the turning point.
    const at = placeAt(runs, 230)!;
    expect(at.run).toBe(runs[1]);
    const sections = vehicleLayout({ mode: "rail", length_m: 60, width_m: 2.8, cars: 3 }).sections;
    const placed = placeRail(at.run, at.s + 30, sections);
    for (const p of placed) {
      expect(p.ux).toBeCloseTo(-1, 6);
      // From 200 (the turn) − 30 (gone back) + 30 (half the train) = 200 to 140, never beyond 200.
      expect(p.fx).toBeLessThanOrEqual(200.01);
      expect(p.fx - p.ux * p.length).toBeLessThanOrEqual(200.01);
    }
    expect(placed[0]!.fx).toBeCloseTo(140, 1);
  });

  it("draws a closed outline, narrowed at the front", () => {
    const ring = sectionRing({ fx: 0, fy: 0, ux: 1, uy: 0, length: 10, width: 2.5, nose: true }, frame);
    expect(ring).toHaveLength(7);
    expect(ring[0]).toEqual(ring[6]);
  });
});
