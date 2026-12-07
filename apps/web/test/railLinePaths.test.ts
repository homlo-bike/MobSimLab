import { describe, expect, it } from "vitest";
import {
  cutByChainage,
  publishedLinePaths,
  serviceLinePaths,
  serviceLineStops,
  stretchLines,
} from "../src/features/railways/linePaths";
import type { Network, RailView, SectionTrains } from "../src/features/railways/types";

const doc = {
  lines: [{ id: "L1", name: "T5", color: "#c2410c", stations: [2, 1] }],
} as unknown as Network;

const view = {
  stations: [
    { id: 1, lonlat: [7, 50] },
    { id: 2, lonlat: [7.01, 50] },
  ],
  tracks: [
    {
      id: 9,
      length_m: 1000,
      centre: [
        [7, 50],
        [7.01, 50],
      ],
    },
  ],
} as unknown as RailView;

describe("service lines on the map", () => {
  it("numbers each line's stops in calling order at its stations", () => {
    const stops = serviceLineStops(doc, view).features;
    expect(stops.map((f) => [f.properties.n, (f.geometry as { coordinates: number[] }).coordinates])).toEqual(
      [
        [1, [7.01, 50]],
        [2, [7, 50]],
      ],
    );
    expect(stops[0]!.properties.color).toBe("#c2410c");
    // Without platform zooms the numbered stops show at every zoom from 13.
    expect(stops[0]!.properties.upto).toBe(99);
    // Station 2's platforms take over at 16: its numbered stop goes from there.
    const upto = serviceLineStops(doc, view, new Map([[2, 16]])).features.map((f) => f.properties.upto);
    expect(upto).toEqual([16, 99]);
  });

  it("draws the stretch of track the line's trains use, in the line's colour", () => {
    const hours = Array.from({ length: 24 }, (_, h) => (h >= 6 && h < 22 ? 6 : 0));
    const sectionTrains: SectionTrains[] = [{ section: "s1", line: "L1", hours }];
    const topology = {
      sections: [{ id: "s1", source: { kind: "track", ref: 9, index: 0, chainage_m: [200, 800] } }],
    };
    const paths = serviceLinePaths(doc, view, sectionTrains, topology).features;
    expect(paths).toHaveLength(1);
    expect(paths[0]!.properties).toMatchObject({ line: "L1", color: "#c2410c", name: "T5" });
    const coords = (paths[0]!.geometry as { coordinates: [number, number][] }).coordinates;
    expect(coords[0]![0]).toBeCloseTo(7.002, 4);
    expect(coords[coords.length - 1]![0]).toBeCloseTo(7.008, 4);
  });

  it("draws a line on the side of a double track its trains use, not the middle", () => {
    // A double track 1,000 m long: the left line 2 m north of the centre, the right line 2 m south.
    const left: [number, number, number][] = [
      [7, 50.00002, 0],
      [7.01, 50.00002, 1000],
    ];
    const right: [number, number, number][] = [
      [7, 49.99998, 0],
      [7.01, 49.99998, 1000],
    ];
    const double = {
      ...view,
      tracks: [{ ...view.tracks[0]!, tracks: 2, lines: [left, right] }],
    } as unknown as RailView;
    const hours = Array.from({ length: 24 }, () => 4);
    const topology = {
      sections: [
        { id: "a", source: { kind: "track", ref: 9, index: 0, chainage_m: [0, 500] } },
        { id: "b", source: { kind: "track", ref: 9, index: 1, chainage_m: [0, 500] } },
      ],
    };
    // L1 runs out on the left line and back on the right one; the stretches keep the line of track.
    const paths = publishedLinePaths(
      { ...doc, tracks: [], stations: [] } as unknown as Network,
      [
        { section: "a", line: "L1", hours },
        { section: "b", line: "L1", hours },
      ],
      topology,
    );
    expect(paths.lines.L1).toEqual([
      [9, 0, 500, 0],
      [9, 0, 500, 1],
    ]);
    const drawn = stretchLines(paths.lines.L1!, double);
    expect(drawn[0]!.map((p) => p[1])).toEqual([50.00002, 50.00002]);
    expect(drawn[1]!.map((p) => p[1])).toEqual([49.99998, 49.99998]);
    expect(drawn[0]![1]![0]).toBeCloseTo(7.005, 6);
    // Stretches published before the line of track was kept are drawn on the centre line.
    expect(stretchLines([[9, 0, 500]], double)[0]![0]).toEqual([7, 50]);
  });

  it("cuts a line of track between two chainages", () => {
    const pts: [number, number, number][] = [
      [0, 0, 0],
      [1, 0, 100],
      [1, 1, 200],
    ];
    expect(cutByChainage(pts, 50, 150)).toEqual([
      [0.5, 0],
      [1, 0],
      [1, 0.5],
    ]);
    expect(cutByChainage(pts, 300, 400)).toEqual([]);
  });

  it("has no path for a line that was not published", () => {
    expect(serviceLinePaths(doc, view, [], null).features).toEqual([]);
  });
});
