import { describe, expect, it } from "vitest";
import { railwayPreview, versionStats } from "../src/projects/drawing-versions";

/** Two stations 3 km apart along a track with a corner point, and a branch at a switch 1 km along it. */
const railway = {
  origin: [36.3, 33.5],
  mode: "regional_rail",
  stations: [
    { id: 1, name: "A", x: 0, y: 0 },
    { id: 2, name: "B", x: 2_000, y: 1_000 },
    { id: 3, name: "C", x: 1_000, y: 500 },
  ],
  tracks: [
    {
      id: 10,
      start: { type: "station", station: 1, end: 1, tracks: [0] },
      end: { type: "station", station: 2, end: 0, tracks: [0] },
      points: [{ x: 2_000, y: 0 }],
    },
    {
      id: 11,
      start: { type: "switch", switch: 20, leg: 1 },
      end: { type: "station", station: 3, end: 0, tracks: [0] },
      points: [],
    },
  ],
  switches: [{ id: 20, track: 10, s: 1_000 }],
};

describe("drawing version counts and previews (0046)", () => {
  it("counts a railway's stations, tracks, switches and km, each stretch once", () => {
    // 2 km + 1 km on the first track, 0.5 km on the branch.
    expect(versionStats("railway", railway)).toEqual({ stations: 3, tracks: 2, switches: 1, km: 3.5 });
  });

  it("counts an empty railway as nothing", () => {
    expect(
      versionStats("railway", { origin: [36.3, 33.5], mode: "x", stations: [], tracks: [], switches: [] }),
    ).toEqual({ stations: 0, tracks: 0, switches: 0, km: 0 });
  });

  it("counts street lines, and nothing for other parts", () => {
    expect(versionStats("street-lines", { lines: [{}, {}] })).toEqual({ lines: 2 });
    expect(versionStats("preferences", { a: 1 })).toBeNull();
  });

  it("draws a railway version as track lines and station points in degrees", () => {
    const p = railwayPreview(railway);
    const kinds = p.features.map((f) => (f as { properties: { kind: string } }).properties.kind);
    expect(kinds.filter((k) => k === "track")).toHaveLength(3);
    expect(kinds.filter((k) => k === "station")).toHaveLength(3);
    const first = p.features[0] as { geometry: { coordinates: [number, number][] } };
    expect(first.geometry.coordinates[0]![0]).toBeCloseTo(36.3, 3);
    expect(first.geometry.coordinates[0]![1]).toBeCloseTo(33.5, 3);
  });
});
