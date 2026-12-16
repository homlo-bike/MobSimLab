import { describe, expect, it } from "vitest";
import { straightNeeds } from "../src/features/railways/straightNeeds";
import type { Network, RailView } from "../src/features/railways/types";

// 200 m east along the equator, a point every 10 m.
const M = 1 / 111_320;
const centre = Array.from({ length: 21 }, (_, i) => [i * 10 * M, 0] as [number, number]);

const doc = {
  tracks: [
    {
      id: 1,
      start: { type: "station", station: 9, end: 1, tracks: [0] },
      end: { type: "free", x: 200, y: 0 },
      points: [],
    },
    { id: 2, start: { type: "switch", switch: 5, leg: 0 }, end: { type: "free", x: 0, y: 50 }, points: [] },
  ],
} as unknown as Network;

const view = {
  tracks: [
    {
      id: 1,
      centre,
      curves: [{ s0_m: 80, s1_m: 150 }],
      levels: [
        { from_m: 0, to_m: 150, level: 0 },
        { from_m: 150, to_m: 190, level: "ramp" },
      ],
    },
  ],
  switches: [{ id: 5, track: 1, s0: 20, s1: 53 }],
} as unknown as RailView;

const label = (kind: string, m: number) => `${kind} ${m}`;
const labels = (ids: number[]) =>
  straightNeeds(doc, view, ids, label).features.map((f) => f.properties.label as string);

describe("what a track needs room for", () => {
  it("shows the straight out of a station up to the first curve, its ramps and its turnouts", () => {
    const fc = straightNeeds(doc, view, [1], label);
    expect(fc.features.map((f) => f.properties.label)).toEqual(["straight 80", "ramp 40", "turnout 33"]);
    const straight = fc.features[0]!.geometry as { coordinates: [number, number][] };
    expect(straight.coordinates[0]![0]).toBeCloseTo(0, 9);
    expect(straight.coordinates.at(-1)![0]).toBeCloseTo(80 * M, 9);
  });

  it("shows the turnout a track leaves from, on the track the turnout is on", () => {
    expect(labels([2])).toEqual(["turnout 33"]);
  });

  it("shows nothing for no track", () => {
    expect(labels([])).toEqual([]);
  });
});
