import { describe, expect, it } from "vitest";
import { closestDepot } from "../src/features/depots/model";
import type { SavedDepot } from "../src/features/depots/types";
import { replayGeoJson, vehicleRing, vehicleShape } from "../src/features/road-sim/replay";
import type { Replay } from "../src/features/road-sim/types";
import { legsToGeoJson } from "../src/features/street-lines/geojson";
import type { LineView } from "../src/features/street-lines/types";
import { DEFAULT_VEHICLE_VISUALS } from "../src/workspace/preferences";

const depot = (id: string, gate: [number, number]): SavedDepot =>
  ({
    id,
    name: id,
    modes: ["bus"],
    boundary: [],
    gates: [{ id: "g", kind: "both", lonlat: gate }],
    zones: [],
    layout: null,
  }) as unknown as SavedDepot;

describe("street and bus display", () => {
  it("Auto picks the depot whose gate is closest to the line", () => {
    const near = depot("near", [36.3, 33.51]);
    const far = depot("far", [36.35, 33.6]);
    expect(closestDepot([far, near], [36.301, 33.511])).toBe("near");
    expect(closestDepot([], [36.3, 33.5])).toBeNull();
  });

  it("draws a vehicle to scale behind its front, turned to its heading", () => {
    // Heading east: the body runs 12 m west of the front, 2.55 m wide.
    const ring = vehicleRing([0, 0], 90, 12, 2.55);
    const lons = ring.map((p) => p[0]);
    const lats = ring.map((p) => p[1]);
    expect(Math.max(...lons)).toBeCloseTo(0, 9);
    expect(Math.min(...lons) * 111_320).toBeCloseTo(-12, 1);
    expect((Math.max(...lats) - Math.min(...lats)) * 111_320).toBeCloseTo(2.55, 1);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });

  it("draws a train around its middle and a street vehicle behind its front", () => {
    // Heading east, 60 m long: a train spans 30 m either side of its position.
    const lons = (ring: [number, number][]) => ring.map((p) => p[0] * 111_320);
    const train = lons(vehicleShape([0, 0], 90, 60, 2.65, "rail"));
    expect(Math.max(...train)).toBeCloseTo(30, 1);
    expect(Math.min(...train)).toBeCloseTo(-30, 1);
    const bus = lons(vehicleShape([0, 0], 90, 12, 2.55, "bus"));
    expect(Math.max(...bus)).toBeCloseTo(0, 6);
    expect(Math.min(...bus)).toBeCloseTo(-12, 1);
    expect(vehicleShape([0, 0], 90, 12, 2.55, undefined)).toEqual(vehicleRing([0, 0], 90, 12, 2.55));
  });

  it("gives each vehicle a dot and a to-scale shape, with the line's size", () => {
    const r = {
      version: 1,
      begin: 0,
      frame_s: 2,
      frames: 2,
      lines: [{ index: 0, name: "L1", color: "#123456", mode: "bus", length_m: 18, width_m: 2.55 }],
      vehicles: [
        {
          id: "v",
          line: 0,
          number: 1,
          slot_out: null,
          slot_in: null,
          f0: 0,
          s: [0, 0, 0, 20, -1, 0, 10, 0, 20, -1],
        },
      ],
      events: [],
    } as unknown as Replay;
    const fc = replayGeoJson(r, 0, DEFAULT_VEHICLE_VISUALS);
    expect(fc.features.map((f) => f.geometry.type)).toEqual(["Point", "Polygon"]);
    const ring = (fc.features[1]!.geometry as { coordinates: [number, number][][] }).coordinates[0]!;
    const south = Math.min(...ring.map((p) => p[1]));
    expect(-south * 111_320).toBeCloseTo(18, 0);
  });

  it("draws a leg in its lane where the engine gives the lane, else along the street", () => {
    const leg = (lane?: [number, number][]) => ({
      index: 0,
      status: "ok",
      coords: [
        [0, 0],
        [1, 0],
      ],
      ...(lane ? { lane_coords: lane } : {}),
    });
    const view = (l: object) => ({ legs: [l] }) as unknown as LineView;
    const lane: [number, number][] = [
      [0, -0.1],
      [1, -0.1],
    ];
    expect(legsToGeoJson(view(leg(lane))).features[0]!.geometry.coordinates).toEqual(lane);
    expect(legsToGeoJson(view(leg())).features[0]!.geometry.coordinates).toEqual([
      [0, 0],
      [1, 0],
    ]);
  });
});

describe("stops built as bays", () => {
  it("draws a bay's recess under its waiting area", async () => {
    const { baysToGeoJson } = await import("../src/features/street-lines/geojson");
    const ring: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
    ];
    const view = {
      points: [
        { id: 1, kind: "stop", bay: ring, recess: ring, design: "bay" },
        { id: 2, kind: "stop", bay: ring, recess: null, design: "curbside" },
        { id: 3, kind: "via", bay: null },
      ],
    } as unknown as LineView;
    const parts = baysToGeoJson(view).features.map((f) => `${f.properties.id}:${f.properties.part}`);
    expect(parts).toEqual(["1:recess", "1:wait", "2:wait"]);
  });
});

describe("saved stops on every map tab", () => {
  it("draws each stop as a dot and, where it has one, its shape to scale, which takes over at street zoom", async () => {
    const { streetLinesGeoJson } = await import("../src/workspace/OtherModesLayer");
    const { STOP_RULES } = await import("../src/map/stopRules");
    const ring: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
    ];
    const view = {
      points: [
        { id: 1, kind: "end_stop", lonlat: [0, 0], bay: ring, recess: ring, design: "bay" },
        { id: 2, kind: "via", lonlat: [1, 0], bay: null },
        { id: 3, kind: "stop", lonlat: [2, 0], bay: null },
      ],
      legs: [
        {
          index: 0,
          status: "ok",
          coords: [
            [0, 0],
            [2, 0],
          ],
          lane_coords: [
            [0, 0],
            [2, 0],
          ],
        },
      ],
    } as unknown as LineView;
    const line = { id: "a", name: "A", profile: { mode: "bus" }, view } as never;
    const kinds = (stopsOnly: boolean) =>
      streetLinesGeoJson([line], stopsOnly).map(
        (f) =>
          `${(f.geometry as { type: string }).type}:${f.properties.part ?? f.properties.shape ?? f.properties.off}`,
      );
    expect(kinds(false)).toEqual([
      "LineString:0",
      "Polygon:recess",
      "Polygon:wait",
      "Point:true",
      "Point:false",
    ]);
    // In the street tool the routes are its own: only the stops are drawn.
    expect(kinds(true)).toEqual(["Polygon:recess", "Polygon:wait", "Point:true", "Point:false"]);
    // A bus stop's shape takes over from its dot at street zoom.
    expect(STOP_RULES.bus.shape).toBe(17);
  });
});
