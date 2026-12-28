import { describe, expect, it, vi } from "vitest";
import { computeNoise } from "../src/features/noise/compute";
import type { NoiseInput } from "../src/features/noise/types";
import { pluginSources } from "../src/features/noise/sources";
import type { SavedPluginLine, WaterNoiseShape } from "../src/kits/saved";

const gondola: SavedPluginLine = {
  kit: "straight-spans",
  doc: { name: "Gondola" },
  line: null,
  noise: {
    kit: "straight-spans",
    mode: "cable_car",
    system: "3s",
    operation: "continuous",
    headway_s: 60,
    trip_time_s: 400,
    stations: [
      { lonlat: [8.0, 47.0], kind: "terminal" },
      { lonlat: [8.02, 47.0], kind: "terminal" },
    ],
    station_height_m: 8,
    towers: [{ lonlat: [8.01, 47.0], height_m: 30 }],
  },
};

const ferry: SavedPluginLine = {
  kit: "water-route",
  doc: { name: "Harbour ferry" },
  line: null,
  noise: {
    kit: "water-route",
    mode: "ferry",
    vessel: "catamaran",
    headway_s: 1800,
    // 1,000 m east in 200 s.
    legs: [
      {
        path: [
          [8.0, 47.0],
          [8.0 + 1000 / (111_320 * Math.cos((47 * Math.PI) / 180)), 47.0],
        ],
        length_m: 1000,
        time_s: 200,
      },
    ],
    berths: [
      { lonlat: [8.0, 47.0], name: "A", docked_s: 900 },
      { lonlat: [8.013, 47.0], name: "B", docked_s: 0 },
    ],
  },
};

describe("cable car and ferry noise sources", () => {
  it("puts a gondola's towers and stations on the map all day and evening, none at night", () => {
    const s = pluginSources({ "aerial-lift": gondola });
    expect(s.map((x) => x.lw_key)).toEqual([
      "noise.cable_car_tower_lw_db",
      "noise.cable_car_station_lw_db",
      "noise.cable_car_station_lw_db",
    ]);
    expect(s[0]!.height_m).toBe(30);
    expect(s[1]!.height_m).toBe(8);
    expect(s[0]!.context).toEqual(["cable_car/3s", "cable_car"]);
    expect(s[0]!.active).toEqual({ day: 1, evening: 1, night: 0 });
  });

  it("runs an aerial tramway's rope only while the cabins travel", () => {
    const tram: SavedPluginLine = {
      ...gondola,
      noise: {
        ...gondola.noise!,
        mode: "aerial_tramway",
        operation: "reversible",
        headway_s: 800,
      } as SavedPluginLine["noise"],
    };
    const s = pluginSources({ tram });
    expect(s[0]!.active.day).toBeCloseTo(0.5);
  });

  it("spreads a ferry's time along the route and adds the vessels lying at the piers", () => {
    const s = pluginSources({ ferry });
    const route = s.filter((x) => x.lw_key === "noise.ferry_cruise_lw_db");
    const berth = s.filter((x) => x.lw_key === "noise.ferry_berth_lw_db");
    // One source along the leg, which the engine spreads as a line (not a row of points: a dotted band).
    expect(route).toHaveLength(1);
    expect(route[0]!.path).toEqual((ferry.noise as WaterNoiseShape).legs[0]!.path);
    // Two passes per half hour of 200 s each: 400 s of vessel per 1,800 s on the whole route.
    expect(route[0]!.active.day).toBeCloseTo(400 / 1800, 6);
    expect(route[0]!.active.night).toBe(0);
    expect(route[0]!.speed_ms).toBeCloseTo(5);
    // Pier A: 900 s of berth time per round trip, a round trip every 1,800 s: half a vessel there on average.
    expect(berth).toHaveLength(1);
    expect(berth[0]!.active.day).toBeCloseTo(0.5);
    expect(berth[0]!.height_key).toBe("noise.ferry_source_height_m");
    expect(berth[0]!.context).toEqual(["ferry/catamaran", "ferry"]);
  });

  it("leaves out modes without sound powers and lines that are not complete", () => {
    const other: SavedPluginLine = {
      ...gondola,
      noise: { ...gondola.noise!, mode: "other_mode" } as SavedPluginLine["noise"],
    };
    expect(pluginSources({ other, empty: { ...ferry, noise: null } })).toEqual([]);
  });

  it("covers a compared ferry's whole route on the shared grid, not only where its legs start", async () => {
    const points = pluginSources({ ferry });
    const inputs: NoiseInput[] = [];
    const runNoise = vi.fn(async (input: NoiseInput) => {
      inputs.push(input);
      throw new Error("stop here");
    });
    const design = { name: "A", design: { streetLines: null, railway: null }, points };
    await computeNoise(
      {
        main: design,
        other: { ...design, name: "B" },
        level: "planned",
        withBuildings: false,
        withTerrain: false,
      },
      {
        loadRail: vi.fn(),
        fetchTile: vi.fn(),
        fetchTerrain: vi.fn(),
        runNoise,
        roadRun: async () => null,
        people: vi.fn(),
      },
    ).catch(() => undefined);
    const cover = inputs[0]!.grid_cover!;
    // The 1,000 m leg east from 8.0 E: covered every 10 m to its far end.
    const east = Math.max(...cover.map((p) => p[0]));
    expect(east).toBeCloseTo((ferry.noise as WaterNoiseShape).legs[0]!.path[1]![0], 6);
    expect(cover.length).toBeGreaterThanOrEqual(2 * 100);
  });
});
