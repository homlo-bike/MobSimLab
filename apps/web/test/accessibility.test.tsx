import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

const drawAccess = vi.fn();
vi.mock("../src/features/accessibility/mapLayer", async (orig) => ({
  ...(await orig<typeof import("../src/features/accessibility/mapLayer")>()),
  drawAccess: (...a: unknown[]) => drawAccess(...a),
  removeAccess: vi.fn(),
}));

// The tests hand in their own reach engine; the WebAssembly one is not loaded.
vi.mock("../src/features/journey-planner/engine", () => ({ loadWasmReach: vi.fn() }));

import { AccessibilityAnalysis } from "../src/features/accessibility/AccessibilityAnalysis";
import { breaksOf, classOf } from "../src/features/accessibility/mapLayer";
import {
  ACCESS_DEPARTURES_S,
  accessWalk,
  type AccessZone,
  accessZones,
  destinationsFromGeoJson,
  egressOf,
  reachedFrom,
  totals,
} from "../src/features/accessibility/model";
import { reachedOnNetwork } from "../src/features/accessibility/run";
import type { BenefitsApi } from "../src/features/benefits/data";
import type { BundleZone } from "../src/features/demand/bundle";
import type { DemandZone } from "../src/features/demand/zones";
import type { LonLat, ReachEngine, ReachLoader, Timetable } from "../src/features/journey-planner/types";

// The demand model always uses its automatic hexagons; these tests give their own zones instead, so the
// numbers stay small and known.
vi.mock("../src/features/demand/zones", async (original) => {
  const m = await original<typeof import("../src/features/demand/zones")>();
  return {
    ...m,
    activeZones: (doc: import("../src/features/demand/zones").DemandDoc | null, auto: unknown[]) =>
      doc?.source === "own" ? (doc.zones ?? []) : auto,
  };
});

const walk = accessWalk({});

/** Three zones in a row at 50° N, their centres about 2.1 km apart (36 min on foot with the detour). */
const centres: LonLat[] = [
  [7, 50],
  [7.03, 50],
  [7.06, 50],
];

function square([x, y]: LonLat, d = 0.01): LonLat[] {
  return [
    [x - d, y - d],
    [x + d, y - d],
    [x + d, y + d],
    [x - d, y + d],
    [x - d, y - d],
  ];
}

function zone(i: number, opp: Record<string, number>, population = 100): AccessZone {
  return {
    id: `z${i}`,
    name: `Zone ${i}`,
    at: centres[i]!,
    ring: square(centres[i]!),
    population,
    innerS: 300,
    opp,
  };
}

/** A network with one stop at each zone's centre. */
const stops: LonLat[] = centres;

describe("access model", () => {
  it("averages departures every 10 minutes from 07:00 to 09:00", () => {
    expect(ACCESS_DEPARTURES_S[0]).toBe(7 * 3600);
    expect(ACCESS_DEPARTURES_S.at(-1)).toBe(9 * 3600);
    expect(ACCESS_DEPARTURES_S).toHaveLength(13);
  });

  it("counts what is reached on foot within 30, 45 and 60 minutes", () => {
    const zones = [zone(0, { jobs: 10 }), zone(1, { jobs: 20 }), zone(2, { jobs: 40 })];
    const r = reachedFrom(0, zones, ["jobs"], [], [], [], walk);
    // Own zone (5 min) always; the next one at 36 min; the far one at 73 min never.
    expect(r.jobs).toEqual([10, 30, 30]);
  });

  it("takes the faster of walking and the earliest arrival at a stop near the zone, averaged", () => {
    const zones = [zone(0, { jobs: 0 }), zone(1, { jobs: 0 }), zone(2, { jobs: 40 })];
    const egress = egressOf(zones, stops, walk);
    const t0s = [8 * 3600, 8 * 3600 + 600];
    // At the first departure the far stop is reached in 20 min, at the second in 50 min.
    const arrivals = [
      [t0s[0]! + 60, -1, t0s[0]! + 1200],
      [t0s[1]! + 60, -1, t0s[1]! + 3000],
    ];
    const r = reachedFrom(0, zones, ["jobs"], egress, t0s, arrivals, walk);
    expect(r.jobs).toEqual([20, 20, 40]);
  });

  it("totals residents' average reach and the residents who gain", () => {
    const zones = [zone(0, {}, 100), zone(1, {}, 300)];
    const before = [
      { jobs: [0, 0, 0] as [number, number, number] },
      { jobs: [10, 10, 10] as [number, number, number] },
    ];
    const after = [
      { jobs: [5, 5, 5] as [number, number, number] },
      { jobs: [10, 10, 10] as [number, number, number] },
    ];
    const s = totals(zones, before, after, "jobs", 1);
    expect(s.before).toBeCloseTo(7.5);
    expect(s.after).toBeCloseTo(8.75);
    expect(s.gaining).toBe(100);
    expect(s.newly).toBe(100);
    expect(s.population).toBe(400);
  });

  it("puts uploaded destinations in the zone that holds them", () => {
    const geo = JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { category: "Supermarket", count: "3" },
          geometry: { type: "Point", coordinates: [7.06, 50] },
        },
        {
          type: "Feature",
          properties: { category: "Supermarket" },
          geometry: { type: "Point", coordinates: [7.001, 50.001] },
        },
        {
          type: "Feature",
          properties: { type: "Park" },
          geometry: { type: "Polygon", coordinates: [square([7.03, 50], 0.001)] },
        },
        { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [9, 50] } },
        { type: "Feature", properties: {}, geometry: null },
      ],
    });
    const r = destinationsFromGeoJson(geo, "shops.geojson");
    if ("error" in r) throw new Error(r.error);
    expect(r.doc.kinds).toEqual(["Supermarket", "Park", "shops"]);
    expect(r.skipped).toBe(1);
    const bundle: BundleZone[] = centres.map((c, i) => ({
      id: `z${i}`,
      name: `Zone ${i}`,
      centroid: c,
      area_km2: 4,
      population: 100,
      workers: 50,
      children: 10,
      retail_jobs: 5,
      other_jobs: 15,
      schools: 1,
      universities: 0,
      hospitals: 0,
      clinics: 0,
      tourism: 0,
      cbd: null,
    }));
    const rings = new Map(centres.map((c, i) => [`z${i}`, square(c)]));
    const out = accessZones(bundle, rings, r.doc, walk);
    expect(out.outside).toBe(1);
    expect(out.zones[0]!.opp).toMatchObject({ jobs: 20, schools: 1, "up:0": 1, "up:1": 0 });
    expect(out.zones[1]!.opp["up:1"]).toBe(1);
    expect(out.zones[2]!.opp["up:0"]).toBe(3);
  });

  it("refuses files that are not GeoJSON or hold no points", () => {
    expect(destinationsFromGeoJson("nope", "x")).toEqual({ error: "acc.upload.notGeoJson" });
    expect(
      destinationsFromGeoJson(
        JSON.stringify({ type: "FeatureCollection", features: [{ geometry: null }] }),
        "x",
      ),
    ).toEqual({ error: "acc.upload.noPoints" });
  });

  it("shades zones in classes of about equal size", () => {
    const b = breaksOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(classOf(0, b)).toBe(0);
    expect(classOf(1, b)).toBe(1);
    expect(classOf(10, b)).toBe(4);
  });
});

/** A timetable with one stop at each zone's centre. */
const timetable: Timetable = {
  stops: stops.map((p, i) => ({ stop_id: `s${i}`, stop_name: `Stop ${i}`, stop_lon: p[0], stop_lat: p[1] })),
  routes: [{ route_id: "r", route_short_name: "1", mode: "bus" }],
  trips: [],
  transfers: [],
  frequency_patterns: [],
};

/** An engine in a worker that reaches the far stop 10 minutes after leaving. */
const loader: ReachLoader = async () =>
  ({
    reach: () => {
      throw new Error("ask reachMany");
    },
    stopIds: async () => ["s0", "s1", "s2"],
    reachMany: async (from, t0s) =>
      t0s.map((t0) =>
        from[0] === 7 ? Float64Array.from([t0 + 60, -1, t0 + 600]) : Float64Array.from([-1, -1, -1]),
      ),
    dispose: vi.fn(),
  }) satisfies ReachEngine;

describe("access on a network", () => {
  it("asks each zone's departures at once and counts the stops' egress", async () => {
    const zones = [zone(0, { hospitals: 0 }), zone(1, { hospitals: 0 }), zone(2, { hospitals: 1 })];
    const r = await reachedOnNetwork({
      zones,
      kinds: ["hospitals"],
      timetable,
      load: loader,
      settings: {},
      walk,
    });
    expect(r[0]!.hospitals).toEqual([1, 1, 1]);
    // Zone 1 is not served (every stop unreached): the far zone is 36 min away on foot.
    expect(r[1]!.hospitals).toEqual([0, 1, 1]);
  });

  it("walks only without a network", async () => {
    const zones = [zone(0, { hospitals: 0 }), zone(1, { hospitals: 0 }), zone(2, { hospitals: 1 })];
    const r = await reachedOnNetwork({
      zones,
      kinds: ["hospitals"],
      timetable: null,
      load: loader,
      settings: {},
      walk,
    });
    expect(r[0]!.hospitals).toEqual([0, 0, 0]);
  });
});

function fakeApi(): BenefitsApi {
  return {
    indicators: async () => ({
      iso3: "NLD",
      gdpPerCapita: { year: 2023, value: 50_000 },
      employmentRatio: { year: 2023, value: 60 },
      under15Share: { year: 2023, value: 15 },
      population: null,
      source: { name: "World Bank", licence: "CC BY 4.0", url: "" },
    }),
    population: async (areas) => ({
      year: 2020,
      populations: Object.fromEntries(areas.map((a) => [a.id, 100])),
      failed: 0,
      reasons: [],
      source: { name: "WorldPop", licence: "CC BY 4.0", url: "" },
    }),
    buildingTile: async () => [],
    placeTile: async () => [{ id: "h", kind: "hospital", lonlat: [7.06, 50] }],
    osmAreas: async () => [],
  };
}

function fakeMap(): MapLibreMap {
  return {
    isStyleLoaded: () => true,
    once: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    getStyle: () => ({}),
    getLayer: () => undefined,
    getSource: () => undefined,
    addSource: vi.fn(),
    addLayer: vi.fn(),
    flyTo: vi.fn(),
    getZoom: () => 12,
  } as unknown as MapLibreMap;
}

const ownZones: DemandZone[] = centres.map((c, i) => ({
  id: `z${i}`,
  name: `Zone ${i}`,
  ring: square(c),
  values: {},
}));

describe("AccessibilityAnalysis", () => {
  it("shows before and after per zone with the residents who gain", async () => {
    render(
      <AccessibilityAnalysis
        map={fakeMap()}
        timetable={timetable}
        gtfsFeeds={[]}
        preferences={null}
        doc={{ source: "own", zones: ownZones }}
        regions={[]}
        country="NLD"
        api={fakeApi()}
        loadReach={loader}
      />,
    );
    expect(screen.getByText(/Before: walking only/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Calculate access" }));
    await waitFor(() => expect(screen.getByRole("table", { name: "Access per zone" })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Destinations"), { target: { value: "hospitals" } });
    fireEvent.click(screen.getByText("60 min"));
    // Zone 0 reaches the hospital only with the line; zones 1 and 2 already reached it on foot.
    expect(screen.getByText(/100 of 300 residents reach more than before; 100 reach some/)).toBeTruthy();
    const row = screen.getByRole("button", { name: "Zone 0" }).closest("tr")!;
    expect(row.textContent).toContain("+1");
    expect(drawAccess).toHaveBeenCalled();
  });

  it("asks for lines first", () => {
    render(
      <AccessibilityAnalysis
        map={null}
        timetable={null}
        gtfsFeeds={[]}
        preferences={null}
        doc={null}
        regions={[]}
        country={null}
        api={fakeApi()}
        loadReach={loader}
      />,
    );
    expect(screen.getByText("Draw a street line, or run the rail lines in Sim Lab first.")).toBeTruthy();
  });
});
