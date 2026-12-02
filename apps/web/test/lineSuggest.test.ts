import { describe, expect, it } from "vitest";
import {
  type Centre,
  type Flow,
  gravityFlows,
  suggestLines,
  type SuggestSettings,
} from "../src/features/line-suggest/model";

const LAT = 47.37;
const KM_LON = 1 / (111.32 * Math.cos((LAT * Math.PI) / 180));
const KM_LAT = 1 / 110.574;

/** A town of 7 × 7 centres 1 km apart, ids "x,y". */
function town(people = 2000): Centre[] {
  const out: Centre[] = [];
  for (let y = 0; y < 7; y++)
    for (let x = 0; x < 7; x++)
      out.push({ id: `${x},${y}`, lonlat: [8.5 + x * KM_LON, LAT + y * KM_LAT], people });
  return out;
}

const SETTINGS: SuggestSettings = {
  buses: 12,
  maxLines: 0,
  headwayMin: 10,
  walkM: 400,
  stopSpacingM: 400,
  corridorM: 300,
  minLineM: 2000,
  maxDirectness: 1.4,
  detour: 1.25,
  speedKmh: 20,
  dwellS: 20,
  layoverMin: 5,
  serviceHours: 16,
  transferM: 300,
  transferWeight: 0.6,
  minTripsPerBusHour: 5,
  seed: 1,
};

/** Strong trips along row 3 (west to east) and down column 1, light trips elsewhere. */
function flows(): Flow[] {
  const out: Flow[] = [
    { from: "0,3", to: "6,3", trips: 6000 },
    { from: "1,3", to: "5,3", trips: 3000 },
    { from: "1,0", to: "1,6", trips: 4000 },
  ];
  for (let x = 0; x < 7; x++) out.push({ from: `${x},0`, to: `${x},6`, trips: 50 });
  return out;
}

describe("bus line suggestions", () => {
  it("shares each place's trips out to the others by their people and distance", () => {
    const c = town().slice(0, 3);
    const f = gravityFlows(c, 2, 3000);
    expect(f).toHaveLength(3);
    expect(f.reduce((a, x) => a + x.trips, 0)).toBeCloseTo(3 * 2000 * 2, 6);
    const near = f.find((x) => x.from === "0,0" && x.to === "1,0")!.trips;
    const far = f.find((x) => x.from === "0,0" && x.to === "2,0")!.trips;
    expect(near).toBeGreaterThan(far);
  });

  it("draws lines along the strongest trips, end to end, within the buses", () => {
    const r = suggestLines(town(), flows(), [], { ...SETTINGS, buses: 16 });
    expect(r.problems).toEqual([]);
    const best = r.options[0]!;
    expect(best.kind).toBe("frequent");
    expect(best.headwayMin).toBe(10);
    expect(best.buses).toBeLessThanOrEqual(16);
    const ends = best.lines.map((l) => [l.stops[0]!.centre, l.stops.at(-1)!.centre].sort().join(" "));
    expect(ends).toContain("0,3 6,3");
    expect(ends).toContain("1,0 1,6");
    const row = best.lines.find((l) => l.stops[0]!.centre === "0,3" || l.stops.at(-1)!.centre === "0,3")!;
    expect(row.lengthM).toBeGreaterThan(5900);
    expect(row.lengthM).toBeLessThan(6100);
    expect(row.directness).toBe(1);
    // Stops at most 400 m apart: three to a kilometre.
    expect(row.stops.length).toBe(19);
    expect(row.buses).toBe(7);
    expect(row.cycleMin).toBeCloseTo(2 * (22.5 + (19 * 20) / 60 + 5), 1);
    expect(row.trips).toBeGreaterThanOrEqual(9000);
    expect(best.tripsDirect).toBeGreaterThanOrEqual(13_000);
    expect(best.tripsShare).toBeGreaterThan(0.5);
    expect(best.people).toBeGreaterThan(0);
    // The same input gives the same drafts.
    expect(suggestLines(town(), flows(), [], { ...SETTINGS, buses: 16 })).toEqual(r);
  });

  it("offers fewer frequent lines and more lines less often", () => {
    const r = suggestLines(town(), flows(), [], { ...SETTINGS, buses: 8 });
    expect(r.options.map((o) => o.headwayMin)).toEqual(
      r.options.map((o) => ({ frequent: 10, balanced: 15, coverage: 20 })[o.kind]),
    );
    const first = r.options[0]!;
    const last = r.options.at(-1)!;
    expect(last.lines.length).toBeGreaterThanOrEqual(first.lines.length);
    for (const o of r.options) expect(o.buses).toBeLessThanOrEqual(8);
  });

  it("leaves out trips a line of the project already serves", () => {
    const row = town()
      .filter((c) => c.id.endsWith(",3"))
      .map((c) => c.lonlat);
    const r = suggestLines(town(), flows(), [row], SETTINGS);
    expect(r.tripsServed).toBe(9000);
    for (const o of r.options)
      for (const l of o.lines)
        expect([l.stops[0]!.centre, l.stops.at(-1)!.centre].sort().join(" ")).not.toBe("0,3 6,3");
  });

  it("says so when nothing is worth drawing", () => {
    expect(suggestLines(town(), [], [], SETTINGS).problems).toEqual(["noTrips"]);
    expect(suggestLines(town(), flows(), [], { ...SETTINGS, buses: 1 }).problems).toEqual(["fewBuses"]);
    const weak = suggestLines(town(), flows(), [], { ...SETTINGS, minTripsPerBusHour: 10_000 });
    expect(weak.options).toEqual([]);
    expect(weak.problems).toEqual(["weakLines"]);
    expect(weak.weakDropped).toBeGreaterThan(0);
    const short = suggestLines(town(), [{ from: "0,0", to: "1,0", trips: 500 }], [], SETTINGS);
    expect(short.problems).toEqual(["noCandidates"]);
  });
});
