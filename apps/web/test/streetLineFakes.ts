import type { Map as MapLibreMap } from "maplibre-gl";
import { vi } from "vitest";
import type { SavedDepot } from "../src/features/depots/types";
import type { LineView, PointKind, StreetEngine, VehicleProfile } from "../src/features/street-lines/types";

/**
 * Fakes for tests that render the whole street line editor: a line view, an engine that routes it and a map with
 * only what the editor touches. They follow the ones in `streetLineEditor.test.tsx`.
 */

/** A line of the given kinds, 100 m apart near Monaco, each leg 400 m and a minute. */
export function sampleView(kinds: PointKind[]): LineView {
  const points = kinds.map((kind, seq) => ({
    id: seq + 1,
    seq,
    kind,
    name: `Street ${seq + 1}`,
    lonlat: [7 + seq * 0.001, 50] as [number, number],
    status: "ok" as const,
    message: null,
    bearing_deg: 90,
    bay: null,
  }));
  const legs = points.map((p, i) => ({
    index: i,
    from: p.id,
    to: points[(i + 1) % points.length]!.id,
    coords: [p.lonlat, points[(i + 1) % points.length]!.lonlat],
    lane_coords: [p.lonlat, points[(i + 1) % points.length]!.lonlat],
    length_m: 400,
    time_s: 60,
    direct_m: 400,
    status: "ok" as const,
    message: null,
    ways: [1],
    crossing_wait_s: 0,
    level_crossings: [] as LineView["legs"][number]["level_crossings"],
  }));
  return {
    points,
    legs,
    directions: [{ direction: 0, stops: [1, 3], legs: [0, 1], length_m: 800, time_s: 120 }],
    station_groups: [],
    depot: null,
    depot_trips: [],
    issues: [],
    length_m: 400 * points.length,
    time_s: 60 * points.length,
    level_crossings: [],
    crossing_wait_s: 0,
  };
}

/** An engine whose first build routes an end stop, a via point and a stop; `shape` changes each view it gives. */
export function fakeEngine(shape: (v: LineView) => LineView = (v) => v) {
  let view = sampleView([]);
  let built = false;
  const profile: VehicleProfile = {
    mode: "bus",
    height_m: 3.1,
    weight_t: 19,
    length_m: 12,
    max_speed_kmh: 80,
    battery_range_m: 0,
    doors_both_sides: false,
  };
  const update = (kinds: PointKind[]) => (view = shape(sampleView(kinds)));
  const engine = {
    addOsm: vi.fn(),
    rebuild: vi.fn(() => {
      built = true;
      return update(["end_stop", "via", "stop"]);
    }),
    ready: () => built,
    view: () => view,
    insertPoint: vi.fn(() => update([...view.points.map((p) => p.kind), "via"])),
    movePoint: vi.fn(() => view),
    deletePoint: vi.fn(() => update(["end_stop", "stop"])),
    clear: vi.fn(() => update([])),
    setKind: vi.fn((id: number, kind: PointKind) =>
      update(view.points.map((p) => (p.id === id ? kind : p.kind))),
    ),
    switchSide: vi.fn(() => view),
    sideCost: vi.fn(() => 260),
    setName: vi.fn(() => view),
    setDesign: vi.fn(() => view),
    setDepot: vi.fn((at: [number, number]) => (view = { ...view, depot: at })),
    setDepotGates: vi.fn(() => view),
    clearDepot: vi.fn(() => view),
    optimise: vi.fn(() => view),
    setSettings: vi.fn(() => view),
    setLevelCrossings: vi.fn(() => view),
    setStreetSetups: vi.fn(() => view),
    setDelayShares: vi.fn(() => view),
    setJunctions: vi.fn(() => view),
    setJunctionWaits: vi.fn(() => view),
    usableRoads: vi.fn(() => ({ type: "FeatureCollection", features: [] })),
    defaultProfile: (mode: VehicleProfile["mode"]) => ({ ...profile, mode }),
    defaultRules: () => ({
      traffic_side: "right" as const,
      detour_warn_m: 500,
      detour_warn_ratio: 0.25,
      grouping_distance_m: 150,
      max_snap_m: 150,
    }),
    dispose: vi.fn(),
  };
  return engine satisfies StreetEngine;
}

/** What the fake map's layers hold under the pointer, by layer id. */
export type MapHits = Record<string, { properties: Record<string, unknown> }[]>;

/**
 * A map at Monaco with only what the editor touches. `hits` gives the features under any point by layer, and
 * `sources` says whether the editor's sources exist (so the drawing effects run).
 */
export function fakeMap(zoom = 15, opts: { hits?: MapHits; sources?: boolean } = {}) {
  const handlers = new Map<string, (ev: unknown) => void>();
  const hits = opts.hits ?? {};
  const canvas = { style: {} as CSSStyleDeclaration };
  const map = {
    on: (t: string, f: (ev: unknown) => void) => handlers.set(t, f),
    off: (t: string) => handlers.delete(t),
    getZoom: () => zoom,
    getBounds: () => ({
      getWest: () => 7.41,
      getSouth: () => 43.73,
      getEast: () => 7.42,
      getNorth: () => 43.735,
    }),
    getSource: () => (opts.sources ? {} : undefined),
    getLayer: (id: string) => (id in hits ? {} : undefined),
    queryRenderedFeatures: (_box: unknown, o?: { layers?: string[] }) =>
      (o?.layers ?? []).flatMap((l) => hits[l] ?? []),
    getCanvas: () => canvas,
    project: ([x, y]: [number, number]) => ({ x: x * 100000, y: y * 100000 }),
    fitBounds: vi.fn(),
    jumpTo: vi.fn(),
    easeTo: vi.fn(),
    dragPan: { enable: vi.fn(), disable: vi.fn() },
  };
  return { map: map as unknown as MapLibreMap, fake: map, handlers };
}

/** A shared depot near the sample line, for the given modes, with an exit, an entrance and a gate both ways. */
export function sampleDepot(id: string, name: string, modes: SavedDepot["modes"]): SavedDepot {
  return {
    id,
    name,
    modes,
    boundary: [
      [7.41, 43.729],
      [7.412, 43.729],
      [7.412, 43.7305],
      [7.41, 43.7305],
    ],
    gates: [
      { id: "g1", kind: "entrance", lonlat: [7.411, 43.729] },
      { id: "g2", kind: "exit", lonlat: [7.412, 43.73] },
      { id: "g3", kind: "both", lonlat: [7.41, 43.73] },
    ],
    zones: [],
    layout: null,
  };
}
