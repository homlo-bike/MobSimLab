import { useEffect } from "react";
import type { SavedDepot } from "../src/features/depots/types";
import { MessageConsole, MessageConsoleProvider } from "../src/shell/messageConsole";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

vi.mock("maplibre-gl", () => ({
  Marker: class {
    setLngLat() {
      return this;
    }
    setRotation() {
      return this;
    }
    addTo() {
      return this;
    }
    on() {
      return this;
    }
    remove() {}
  },
}));
vi.mock("../src/features/street-lines/mapLayers", () => ({
  HIT_LAYER: "sl-legs-hit",
  OTHERS_HIT_LAYER: "sl-others-hit",
  ensureLayers: vi.fn(),
  removeLayers: vi.fn(),
  setLineColor: vi.fn(),
  drawLine: vi.fn(),
  drawRoads: vi.fn(),
  drawOtherLines: vi.fn(),
  drawStopNames: vi.fn(),
  drawSwept: vi.fn(),
}));

import {
  depotTripsToGeoJson,
  formatLength,
  formatTime,
  legsToGeoJson,
  setupDetoursToGeoJson,
} from "../src/features/street-lines/geojson";
import { clearPlaces, publishPlaces } from "../src/features/naming/registry";
import { DEFAULT_TIMING } from "../src/features/street-lines/modes";
import {
  beforeLanes,
  closedBySetups,
  keepRoutedLegs,
  lineTiles,
  routeKey,
  routesMore,
  unroutedParts,
  type SavedStreetLine,
} from "../src/features/street-lines/saved";
import { LineList } from "../src/features/street-lines/LineList";
import { dayService, vehicleById, vehiclesFor } from "../src/features/street-lines/service";
import { setProjectServiceDay } from "../src/features/journey-planner/network";
import { StreetLineEditor } from "../src/features/street-lines/StreetLineEditor";
import type { ReplayProblem } from "../src/features/capacity/replayFixes";
import {
  SimulationFindingsProvider,
  useSetSimulationFindings,
} from "../src/features/capacity/simulationFindings";
import { lineChecks, lineStats, nearestTerminal } from "../src/features/street-lines/summary";
import { tilesFor, tileX, tileY } from "../src/features/street-lines/tiles";
import type { LineView, PointKind, StreetEngine, VehicleProfile } from "../src/features/street-lines/types";
import type { SweptInput } from "../src/features/street-setup/lanes";
import { consoleText, withConsole } from "./console";

function sampleView(kinds: PointKind[]): LineView {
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
    status: i === 1 ? ("warning" as const) : ("ok" as const),
    message: i === 1 ? "Turning round adds 900 m" : null,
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

/** The line view with a regional railway level crossing on its first leg. */
function withCrossing(v: LineView, source: "timetable" | "assumed"): LineView {
  if (!v.legs.length) return v;
  const wait = {
    wait_s: 1.7,
    off_peak_wait_s: 0.8,
    closed_share: 0.086,
    closures_per_hour: 8,
    mean_closure_s: 39,
    peak_hour_s: source === "timetable" ? 8 * 3600 : null,
    source,
  };
  const legs = v.legs.map((l, i) =>
    i === 0
      ? {
          ...l,
          time_s: l.time_s + 1.7,
          crossing_wait_s: 1.7,
          level_crossings: [{ crossing: 0, passes: 1, wait_s: 1.7 }],
        }
      : l,
  );
  return {
    ...v,
    legs,
    time_s: v.time_s + 1.7,
    crossing_wait_s: 1.7,
    level_crossings: [
      {
        ids: ["lc3-1001-0"],
        street: "Station Road",
        modes: ["regional_rail"],
        protection: "barriers",
        lonlat: [7, 50],
        wait,
        passes: 1,
        wait_s: 1.7,
      },
    ],
  };
}

function fakeEngine(): StreetEngine {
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
  // Like the engine, keep the level crossings across edits and rebuilds.
  let crossings: "timetable" | "assumed" | null = null;
  const update = (kinds: PointKind[]) => {
    const v = sampleView(kinds);
    return (view = crossings ? withCrossing(v, crossings) : v);
  };
  return {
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
    setDesign: vi.fn((id: number, design: "curbside" | "bay") => {
      view = { ...view, points: view.points.map((p) => (p.id === id ? { ...p, design } : p)) };
      return view;
    }),
    setDepot: vi.fn(() => view),
    setDepotGates: vi.fn(() => view),
    clearDepot: vi.fn(() => view),
    optimise: vi.fn(() => view),
    setSettings: vi.fn(() => view),
    setLevelCrossings: vi.fn((topology: string, closures: string) => {
      crossings = topology ? (closures ? "timetable" : "assumed") : null;
      return update(view.points.map((p) => p.kind));
    }),
    setStreetSetups: vi.fn(() => view),
    setDelayShares: vi.fn(() => view),
    usableRoads: () => ({ type: "FeatureCollection", features: [] }),
    defaultProfile: (mode) => ({ ...profile, mode }),
    defaultRules: () => ({
      traffic_side: "right",
      detour_warn_m: 500,
      detour_warn_ratio: 0.25,
      grouping_distance_m: 150,
      max_snap_m: 150,
    }),
    dispose: vi.fn(),
  };
}

/** A map at Monaco with only what the editor touches. */
function fakeMap(zoom: number) {
  const handlers = new Map<string, (ev: unknown) => void>();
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
    getSource: () => undefined,
    getLayer: () => undefined,
    queryRenderedFeatures: () => [],
    getCanvas: () => ({ style: {} as CSSStyleDeclaration }),
  };
  return { map: map as unknown as MapLibreMap, handlers };
}

async function opened(zoom = 15, railTopology: unknown = null) {
  const engine = fakeEngine();
  const fetchTile = vi.fn(async (x: number, y: number) => `<osm tile="${x}/${y}"/>`);
  const { map, handlers } = fakeMap(zoom);
  render(
    withConsole(
      <StreetLineEditor
        map={map}
        loadEngine={async () => engine}
        fetchTile={fetchTile}
        railTopology={railTopology}
      />,
    ),
  );
  await waitFor(() => expect(screen.getByRole("radiogroup", { name: "Mode" })).toBeTruthy());
  return { engine, fetchTile, handlers };
}

async function openedWithMap() {
  const engine = fakeEngine();
  const { map, handlers } = fakeMap(15);
  render(
    withConsole(
      <StreetLineEditor map={map} loadEngine={async () => engine} fetchTile={async () => "<osm/>"} />,
    ),
  );
  await waitFor(() => expect(screen.getByRole("radiogroup", { name: "Mode" })).toBeTruthy());
  return { engine, handlers, map };
}

describe("Street line editor", () => {
  it("loads the streets on screen automatically and routes the line", async () => {
    const { engine, fetchTile } = await opened();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalledTimes(1));
    expect(fetchTile).toHaveBeenCalledWith(tileX(7.415), tileY(43.733));
    expect(engine.addOsm).toHaveBeenCalledTimes(fetchTile.mock.calls.length);
    expect(screen.getByText("Street 1")).toBeTruthy();
    expect(screen.getByText("Via point 2")).toBeTruthy();
    expect(screen.getByText(/Turning round adds 900 m/)).toBeTruthy();
    expect(screen.queryByText(/OSM XML|Export/)).toBeNull();
  });

  it("routes with the project's delays in traffic", async () => {
    const engine = fakeEngine();
    const { map } = fakeMap(15);
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          delays={{ mixed_traffic: 0.4, bus_lane: 0.05 }}
        />,
      ),
    );
    await waitFor(() =>
      expect(engine.setDelayShares).toHaveBeenCalledWith({ mixed_traffic: 0.4, bus_lane: 0.05 }),
    );
  });

  it("asks to zoom in before loading streets", async () => {
    const { fetchTile } = await opened(10);
    expect(await screen.findByText("Zoom in to street level to load streets.")).toBeTruthy();
    expect(fetchTile).not.toHaveBeenCalled();
  });

  it("loads the corridor tiles of main-roads-only polygons in batches, also zoomed out", async () => {
    const engine = fakeEngine();
    const fetchTile = vi.fn(async (x: number, y: number) => `<osm tile="${x}/${y}"/>`);
    const { map } = fakeMap(8);
    const corridor = Array.from({ length: 60 }, (_, i) => `${9000 + i}/6000`);
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={fetchTile}
          fetchMain={async () => ({ main: corridor, full: [] })}
        />,
      ),
    );
    await waitFor(() => expect(fetchTile).toHaveBeenCalledTimes(60));
    expect(fetchTile).toHaveBeenCalledWith(9059, 6000);
    // Batches of 24: the engine is rebuilt once per batch.
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalledTimes(3));
  });

  it("loads the main roads of the towns between the corridors, and their full streets once on screen", async () => {
    const engine = fakeEngine();
    const fetchTile = vi.fn(async (x: number, y: number) => `<osm tile="${x}/${y}"/>`);
    const { map, handlers } = fakeMap(8);
    const town = `${tileX(7.415)}/${tileY(43.733)}`;
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={fetchTile}
          fetchMain={async () => ({ main: ["9000/6000"], full: ["9100/6100", town] })}
        />,
      ),
    );
    await waitFor(() => expect(fetchTile).toHaveBeenCalledTimes(3));
    expect(fetchTile).toHaveBeenCalledWith(9000, 6000);
    expect(fetchTile).toHaveBeenCalledWith(9100, 6100, true);
    expect(fetchTile).toHaveBeenCalledWith(tileX(7.415), tileY(43.733), true);
    // Zoomed in on the town, its tile loads again with all its streets.
    (map as unknown as { getZoom: () => number }).getZoom = () => 15;
    act(() => handlers.get("moveend")!({}));
    await waitFor(() => expect(fetchTile).toHaveBeenCalledWith(tileX(7.415), tileY(43.733)));
  });

  it("adds a point where the planner clicks", async () => {
    const { engine, handlers } = await opened();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: /Add point/ }));
    act(() => handlers.get("click")!({ lngLat: { lng: 7.415, lat: 43.733 }, point: { x: 10, y: 10 } }));
    expect(engine.insertPoint).toHaveBeenCalledWith(3, [7.415, 43.733], "via");
    expect(screen.getByText("Via point 4")).toBeTruthy();
  });

  /**
   * A new line drawn with Add stop. From point `turn` (its index) on, the points are the way back: each on the other
   * kerb, 22 m from an outbound point and served the other way (bearing 270 against 90).
   */
  async function drawing(turn = Infinity, { viaFlipped = false } = {}) {
    const engine = fakeEngine();
    const back = (v: LineView): LineView => ({
      ...v,
      points: v.points.map((p) =>
        p.seq < turn
          ? // A via point may face either way (the engine routes it both ways round); a stop keeps to its kerb.
            viaFlipped && p.kind === "via"
            ? { ...p, bearing_deg: 270 }
            : p
          : {
              ...p,
              lonlat: [7 + (2 * turn - p.seq - 1) * 0.001, 50.0002] as [number, number],
              bearing_deg: 270,
            },
      ),
    });
    for (const k of ["insertPoint", "setKind", "view"] as const) {
      const f = engine[k] as (...a: unknown[]) => LineView;
      (engine as unknown as Record<string, unknown>)[k] = vi.fn((...a: unknown[]) => back(f(...a)));
    }
    const { map, handlers } = fakeMap(15);
    render(
      withConsole(
        <StreetLineEditor map={map} loadEngine={async () => engine} fetchTile={async () => "<osm/>"} />,
      ),
    );
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    const click = (lng: number) =>
      act(() => handlers.get("click")!({ lngLat: { lng, lat: 43.733 }, point: { x: 10, y: 10 } }));
    // The kinds a point was given, in order (Add stop makes it a stop first, then an end stop if it is one).
    const kinds = (id: number) =>
      (engine.setKind as unknown as { mock: { calls: [number, string][] } }).mock.calls
        .filter(([i]) => i === id)
        .map(([, k]) => k);
    return { engine, click, kinds };
  }

  it("makes the stops added with Add stop at the line's ends its end stops while the way out is drawn", async () => {
    // The sample's stops are 71 m apart, closer than the 150 m that groups stops, but all served the same way.
    const { engine, click, kinds } = await drawing();
    // A new line opens with Add stop in hand. Added after the line's last stop: the far end stop.
    click(7.415);
    expect(engine.insertPoint).toHaveBeenCalledWith(3, [7.415, 43.733], "via");
    await waitFor(() => expect(kinds(4)).toEqual(["stop", "end_stop"]));
    // One more: it is the new far end stop, and the one it passed a plain stop.
    click(7.416);
    await waitFor(() => expect(kinds(5)).toEqual(["stop", "end_stop"]));
    expect(kinds(4)).toEqual(["stop", "end_stop", "stop"]);
  });

  it("reads the kerb from the stop, not from the via point it was a moment before", async () => {
    // The via point faces the other way, as the engine may route it; the stop it becomes faces the way out.
    const { click, kinds } = await drawing(Infinity, { viaFlipped: true });
    click(7.415);
    await waitFor(() => expect(kinds(4)).toEqual(["stop", "end_stop"]));
    click(7.416);
    await waitFor(() => expect(kinds(5)).toEqual(["stop", "end_stop"]));
    expect(kinds(4)).toEqual(["stop", "end_stop", "stop"]);
  });

  it("keeps the far end stop once Add stop draws the way back, on the other kerb", async () => {
    const { click, kinds } = await drawing(4);
    click(7.415);
    await waitFor(() => expect(kinds(4)).toEqual(["stop", "end_stop"]));
    // Opposite the far end stop: the way back starts; the far end stop stays.
    click(7.416);
    await waitFor(() => expect(kinds(5)).toEqual(["stop"]));
    // And the next stop of the way back.
    click(7.417);
    await waitFor(() => expect(kinds(6)).toEqual(["stop"]));
    expect(kinds(4)).toEqual(["stop", "end_stop"]);
  });

  it("pulls a via point out of the line, but not when a point's marker is dragged", async () => {
    const { engine, handlers, map } = await openedWithMap();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    Object.assign(map, {
      getLayer: () => ({}),
      queryRenderedFeatures: () => [{ properties: { index: 0 } }],
      dragPan: { disable: vi.fn(), enable: vi.fn() },
    });
    fireEvent.keyDown(window, { key: "v" });
    const marker = document.createElement("div");
    marker.className = "maplibregl-marker";
    const inner = document.createElement("span");
    marker.appendChild(inner);
    const press = (target: EventTarget) =>
      act(() => handlers.get("mousedown")!({ point: { x: 10, y: 10 }, originalEvent: { target } }));
    const release = () =>
      act(() => handlers.get("mouseup")!({ point: { x: 60, y: 60 }, lngLat: { lng: 7.416, lat: 43.734 } }));
    press(inner);
    release();
    expect(engine.insertPoint).not.toHaveBeenCalled();
    press(document.createElement("canvas"));
    release();
    expect(engine.insertPoint).toHaveBeenCalledWith(1, [7.416, 43.734], "via");
  });

  it("pulls a via point out of the line with a finger, and a tap or a pinch adds none", async () => {
    const { engine, handlers, map } = await openedWithMap();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    const boxes: unknown[] = [];
    const dragPan = { disable: vi.fn(), enable: vi.fn() };
    Object.assign(map, {
      getLayer: () => ({}),
      queryRenderedFeatures: (box: unknown) => {
        boxes.push(box);
        return [{ properties: { index: 0 } }];
      },
      dragPan,
    });
    fireEvent.keyDown(window, { key: "v" });
    const canvas = document.createElement("canvas");
    const preventDefault = vi.fn();
    const touch = (type: string, x: number, fingers: number) =>
      act(() =>
        handlers.get(type)!({
          point: { x, y: 10 },
          lngLat: { lng: 7.416, lat: 43.734 },
          originalEvent: { target: canvas, touches: { length: fingers } },
          preventDefault,
        }),
      );
    // A tap: no via point, and the line is hit 10 px either side of the finger (the hit layer adds 12).
    touch("touchstart", 10, 1);
    expect(boxes.at(-1)).toEqual([
      [0, 0],
      [20, 20],
    ]);
    expect(preventDefault).toHaveBeenCalled();
    expect(dragPan.disable).toHaveBeenCalled();
    touch("touchend", 14, 0);
    expect(engine.insertPoint).not.toHaveBeenCalled();
    expect(dragPan.enable).toHaveBeenCalled();
    // A second finger: a pinch, not a pull.
    touch("touchstart", 10, 1);
    touch("touchstart", 10, 2);
    touch("touchend", 80, 0);
    expect(engine.insertPoint).not.toHaveBeenCalled();
    // A drag: a new via point where the finger lifts.
    touch("touchstart", 10, 1);
    touch("touchend", 80, 0);
    expect(engine.insertPoint).toHaveBeenCalledWith(1, [7.416, 43.734], "via");
  });

  it("promotes a via point to a stop and deletes points", async () => {
    const { engine } = await opened();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Via point 2"));
    const kinds = screen.getByRole("group", { name: "Kind of point 2" });
    fireEvent.click(kinds.querySelectorAll("button")[1]!);
    expect(engine.setKind).toHaveBeenCalledWith(2, "stop");
    expect(screen.getByDisplayValue("Street 2")).toBeTruthy();
    // The panel shows no circuit totals (length, stops, cycle, vehicles).
    expect(screen.queryByText(/circuit · \d+ stops/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete point 2" }));
    expect(engine.deletePoint).toHaveBeenCalledWith(2);
    expect(screen.queryByText("Street 3")).toBeNull();
  });

  it("says what a stop's sidewalk costs and switches it; Esc leaves a tool before the selection", async () => {
    const { engine } = await opened();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Street 3"));
    expect(screen.getByText("Serving this stop from the other sidewalk adds 260 m.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch side" }));
    expect(engine.switchSide).toHaveBeenCalledWith(3);
    // Esc with the Add point tool on: back to Select, the stop stays selected; Esc again clears it.
    fireEvent.keyDown(window, { key: "p" });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Switch side" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Switch side" })).toBeNull();
  });

  it("builds a stop as a bus bay from its panel", async () => {
    const { engine } = await opened();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Street 3"));
    const design = screen.getByRole("combobox", { name: "Stop design" }) as HTMLSelectElement;
    expect(design.value).toBe("curbside");
    fireEvent.change(design, { target: { value: "bay" } });
    expect(engine.setDesign).toHaveBeenCalledWith(3, "bay");
    expect((screen.getByRole("combobox", { name: "Stop design" }) as HTMLSelectElement).value).toBe("bay");
  });

  it("names a new stop after the stop next to it, so they are one stop", async () => {
    const { engine } = await opened();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Via point 2"));
    fireEvent.click(screen.getByRole("group", { name: "Kind of point 2" }).querySelectorAll("button")[1]!);
    // Point 2 is 71 m from stops 1 and 3, inside the 150 m station distance.
    expect(engine.setName).toHaveBeenCalledWith(2, expect.stringMatching(/^Street [13]$/));
    expect(consoleText()).toMatch(/one stop with the stop next to it/);
  });

  it("renames a whole stop group and numbers a name used by a station far away", async () => {
    publishPlaces("rail", [{ id: "rail:9", name: "Harbour", lonlat: [8, 50] }]);
    const { engine } = await opened();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Street 3"));
    const input = screen.getByRole("textbox", { name: "Name of point 3" });
    fireEvent.change(input, { target: { value: "Harbour" } });
    fireEvent.blur(input);
    // Stop 1 is 142 m from stop 3: one stop, so both take the name.
    expect(engine.setName).toHaveBeenCalledWith(3, "Harbour 2");
    expect(engine.setName).toHaveBeenCalledWith(1, "Harbour 2");
    expect(consoleText()).toMatch(/already the name of a stop or station 71\.\d km away/);
    clearPlaces();
  });

  it("re-routes and recolours when the mode changes", async () => {
    const { engine } = await opened();
    // The line's sections show with "Select and move".
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Trolleybus" }));
    expect(engine.setSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: "trolleybus" }),
      expect.anything(),
    );
    expect(screen.getByText(/Battery range/)).toBeTruthy();
    expect(screen.getByText(/green: overhead wire/)).toBeTruthy();
  });

  it("waits at the railway tool's level crossings with the service it assumes", async () => {
    const topology = { schema: "mobsimlab.rail-topology/1", level_crossings: [] };
    const { engine } = await opened(15, topology);
    // The line's sections show with "Select and move".
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    expect(engine.setLevelCrossings).toHaveBeenCalledWith(JSON.stringify(topology), "");
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "Level crossings" }).textContent).toMatch(
        /Station Road · Regional rail · barriers/,
      ),
    );
    expect(screen.getByText(/\+1\.7 s\/pass \(peak\)/)).toBeTruthy();
    expect(screen.getByText(/assumed service$/)).toBeTruthy();
    expect(screen.getByText(/^Railway: /).textContent).toMatch(
      /Railway: railway tool drawing\. Closures: assumed service\./,
    );
    expect(screen.queryByText(/Load track topology|Load rail timetable closures/)).toBeNull();
  });

  it("switches tools from the palette and the keyboard", async () => {
    await opened();
    const pressed = (name: RegExp) => screen.getByRole("button", { name }).getAttribute("aria-pressed");
    // A new line opens with Add stop in hand, and the line drawing tools beside it.
    expect(pressed(/Add stop/)).toBe("true");
    expect(screen.getByRole("toolbar", { name: "Line drawing tools" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "v" });
    expect(pressed(/Select and move/)).toBe("true");
    fireEvent.keyDown(window, { key: "s" });
    expect(pressed(/Add stop/)).toBe("true");
    fireEvent.keyDown(window, { key: "p" });
    expect(pressed(/Add point/)).toBe("true");
    fireEvent.keyDown(window, { key: "v" });
    expect(pressed(/Select and move/)).toBe("true");
    expect(consoleText()).toMatch(/Drag a point/);
    // No Pan tool: the map pans by dragging with any tool.
    expect(screen.queryByRole("button", { name: /Pan/ })).toBeNull();
    fireEvent.keyDown(window, { key: "h" });
    expect(pressed(/Select and move/)).toBe("true");
    fireEvent.keyDown(window, { key: "d" });
    expect(pressed(/Bus depot/)).toBe("true");
    expect(screen.queryByRole("button", { name: /Preview run/ })).toBeNull();
  });

  it("places the bus depot from the palette", async () => {
    const { engine, handlers } = await opened();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: /Bus depot/ }));
    expect(consoleText()).toMatch(/depot gate/);
    act(() => handlers.get("click")!({ lngLat: { lng: 7.412, lat: 43.73 }, point: { x: 1, y: 1 } }));
    expect(engine.setDepot).toHaveBeenCalledWith([7.412, 43.73]);
    expect(screen.getByRole("button", { name: /Select and move/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("opens the shared depot editor from the palette's Bus depot when the workspace has one", async () => {
    const engine = fakeEngine();
    const { map } = fakeMap(15);
    const onOpenDepots = vi.fn();
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={vi.fn(async () => "<osm/>")}
          onOpenDepots={onOpenDepots}
        />,
      ),
    );
    await waitFor(() => expect(screen.getByRole("radiogroup", { name: "Mode" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Bus depot/ }));
    expect(onOpenDepots).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "d" });
    expect(onOpenDepots).toHaveBeenCalledTimes(2);
    // No line-own depot gate is being placed.
    expect(screen.getByRole("button", { name: /Bus depot/ }).getAttribute("aria-pressed")).toBe("false");
    expect(engine.setDepot).not.toHaveBeenCalled();
  });

  it("draws the vehicle's swept path at turns and stops and lists where it hits a kerb (#292)", async () => {
    const engine = fakeEngine();
    const { map } = fakeMap(15);
    const easeTo = vi.fn();
    (map as unknown as { easeTo: typeof easeTo }).easeTo = easeTo;
    const fetchTile = vi.fn(async (x: number, y: number) => `<osm tile="${x}/${y}"/>`);
    const swept = vi.fn(
      async (_keys: readonly string[], _setups: unknown, _side: string, input: SweptInput) => ({
        places: [
          {
            kind: "stop" as const,
            stop: input.stops[input.stops.length - 1]!.id,
            leg: 1,
            at: [7.002, 50] as [number, number],
            turn_deg: 0,
            outlines: [],
            traces: [],
            conflicts: [
              { kind: "kerb" as const, at: [7.0021, 50.0001] as [number, number], depth_m: 0.42 },
              { kind: "kerb" as const, at: [7.0022, 50.0001] as [number, number], depth_m: 0.2 },
            ],
          },
        ],
        min_radius_m: 9,
      }),
    );
    const lanes = { addTile: vi.fn(), build: vi.fn(async () => null), swept, dispose: vi.fn() };
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={fetchTile}
          loadLanes={async () => lanes}
          prefs={{ "depot.swept_clearance_m": 0.5 }}
        />,
      ),
    );
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    // A new line opens with Add stop in hand; the line's sections show with Select.
    fireEvent.keyDown(window, { key: "v" });
    fireEvent.click(await screen.findByRole("checkbox", { name: "Show swept paths" }));
    await waitFor(() => expect(swept).toHaveBeenCalledTimes(1));
    const [keys, , side, input] = swept.mock.calls[0]!;
    // The lanes of the tiles under the route, handed over once each.
    expect(keys).toContain(`${tileX(7)}/${tileY(50)}`);
    expect(lanes.addTile).toHaveBeenCalledTimes(keys.length);
    expect(side).toBe("right");
    expect(input.vehicle.length_m).toBe(12);
    expect(input.turning_circle_m).toBe(24);
    expect(input.clearance_m).toBe(0.5);
    expect(input.legs).toHaveLength(3);
    expect(input.stops.map((s) => s.id)).toEqual([1, 3]);
    const check = await screen.findByText("Swept path at stop 3 · Street 3: over kerb 0.4 m");
    fireEvent.click(check);
    expect(easeTo).toHaveBeenCalledWith(expect.objectContaining({ center: [7.0021, 50.0001] }));
    // Off again: nothing more is worked out and the warning goes.
    fireEvent.click(screen.getByRole("checkbox", { name: "Show swept paths" }));
    await waitFor(() => expect(screen.queryByText(/Swept path at stop 3/)).toBeNull());
  });

  it("shows the mode first, right under the tool choice, and no rules of its own", async () => {
    await opened();
    // With the Add point tool the line's level crossings, depot runs and service are not shown.
    fireEvent.click(screen.getByRole("button", { name: /Add point/ }));
    expect(screen.queryByText("Service")).toBeNull();
    // The line's sections show with "Select and move".
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    const mode = screen.getByRole("radiogroup", { name: "Mode" });
    const name = screen.getByDisplayValue("Line 1");
    expect(mode.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText("Rules")).toBeNull();
    expect(screen.queryByText(/Right-hand|Stops within this distance|Warn when turning round/)).toBeNull();
    expect(screen.getByText("Service")).toBeTruthy();
  });
});

/** What a line's route depends on in a project without street setups, delays, shared depot or railway. */
const AROUND = { setups: "[]", delays: "", gates: "", crossings: "" };

describe("Street line saved with the project", () => {
  const saved: SavedStreetLine = {
    name: "Harbour shuttle",
    profile: {
      mode: "trolleybus",
      height_m: 3.4,
      weight_t: 18,
      length_m: 12,
      max_speed_kmh: 60,
      battery_range_m: 5000,
      doors_both_sides: false,
    },
    rules: {
      traffic_side: "right",
      detour_warn_m: 500,
      detour_warn_ratio: 0.25,
      grouping_distance_m: 150,
      max_snap_m: 150,
    },
    timing: { ...DEFAULT_TIMING, headwayMin: 7.5 },
    points: [
      { lonlat: [7.411, 43.731], kind: "end_stop", name: "Harbour" },
      { lonlat: [7.415, 43.733], kind: "via", name: null },
      { lonlat: [7.419, 43.734], kind: "stop", name: null },
    ],
    depot: [7.412, 43.73],
    depotStops: { out: 0, in: 0 },
    view: sampleView(["end_stop", "via", "stop"]),
  };

  it("shows the vehicle's door channels and the mode's fares, and saves the planner's own", async () => {
    const engine = fakeEngine();
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={saved}
          onSave={onSave}
        />,
      ),
    );
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const field = screen
      .getByText("Door channels (doors × people abreast)")
      .parentElement!.querySelector("input")!;
    expect(field.value).toBe(String(Math.round((40 * saved.profile.length_m) / 100)));
    const fares = screen.getByRole("combobox", { name: "Fares paid" }) as HTMLSelectElement;
    expect(fares.value).toBe("on_board");
    fireEvent.change(field, { target: { value: "7" } });
    fireEvent.change(fares, { target: { value: "off_board" } });
    await waitFor(() =>
      expect(onSave.mock.calls.at(-1)![0]).toMatchObject({
        timing: { doorChannels: 7, fareCollection: "off_board" },
      }),
    );
  });

  it("lists what the last simulation replay found about the line among its checks", async () => {
    const engine = fakeEngine();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const finding = (vehicle: string, plan: string, fixed: boolean): ReplayProblem => ({
      kind: "tooFast",
      vehicle,
      t: 8 * 3600,
      at: [7.001, 50],
      fixed,
      detail: "",
      plan: [plan],
    });
    function Found() {
      const set = useSetSimulationFindings();
      useEffect(
        () => set([finding("Harbour shuttle 2", "street:L7", true), finding("Other 1", "street:L8", false)]),
        [set],
      );
      return null;
    }
    render(
      withConsole(
        <SimulationFindingsProvider>
          <Found />
          <StreetLineEditor
            map={map}
            loadEngine={async () => engine}
            fetchTile={async () => "<osm/>"}
            initial={{ ...saved, id: "L7" }}
          />
        </SimulationFindingsProvider>,
      ),
    );
    expect(await screen.findByText("Harbour shuttle 2 goes faster than it can at 08:00:00.")).toBeTruthy();
    expect(screen.getByText("Map replay · Fixed in the replay.")).toBeTruthy();
    // Another line's finding stays with that line.
    expect(screen.queryByText(/Other 1/)).toBeNull();
  });

  it("routes a line saved before routes had a fingerprint again once, and saves it with one", async () => {
    const engine = fakeEngine();
    const onSave = vi.fn();
    const { map, handlers } = fakeMap(15);
    const fitBounds = vi.fn();
    Object.assign(map, { fitBounds, jumpTo: vi.fn() });
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={saved}
          onSave={onSave}
        />,
      ),
    );
    expect(fitBounds).toHaveBeenCalledWith(
      [
        [7.411, 43.73],
        [7.419, 43.734],
      ],
      expect.objectContaining({ maxZoom: 16 }),
    );
    await waitFor(() => expect(engine.insertPoint).toHaveBeenCalledTimes(3));
    expect(engine.setSettings).toHaveBeenCalledWith(saved.profile, saved.rules);
    expect(engine.insertPoint).toHaveBeenNthCalledWith(1, 0, [7.411, 43.731], "end_stop");
    expect(engine.insertPoint).toHaveBeenNthCalledWith(3, 2, [7.419, 43.734], "stop");
    expect(engine.setName).toHaveBeenCalledWith(1, "Harbour");
    expect(engine.setDepot).toHaveBeenCalledWith([7.412, 43.73]);
    expect(screen.getByDisplayValue("Harbour shuttle")).toBeTruthy();
    // Saved once, with the fingerprint of what the route was worked out from, so it opens as saved next time.
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect((onSave.mock.calls[0]![0] as SavedStreetLine).routedWith).toMatch(/^[0-9a-f]{16}$/);

    // The planner's next change is saved, with the names they gave and the route for the journey planner.
    fireEvent.click(screen.getByRole("button", { name: /Add point/ }));
    act(() => handlers.get("click")!({ lngLat: { lng: 7.42, lat: 43.735 }, point: { x: 10, y: 10 } }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    const line = onSave.mock.calls[1]![0] as SavedStreetLine;
    expect(line).toMatchObject({ name: "Harbour shuttle", timing: { headwayMin: 7.5 } });
    expect(line.points[0]).toMatchObject({ name: "Harbour" });
    expect(line.points.at(-1)).toMatchObject({ kind: "via", name: null });
    expect(line.view.points).toHaveLength(line.points.length);
  });

  it("draws a line saved before routes were drawn in their lane in its lane on opening, and saves it with the first change (O17)", async () => {
    const engine = fakeEngine();
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    const fitBounds = vi.fn();
    Object.assign(map, { fitBounds, jumpTo: vi.fn() });
    const view = sampleView(["end_stop", "via", "stop"]);
    const old = {
      ...saved,
      routedWith: routeKey(saved, AROUND),
      view: { ...view, legs: view.legs.map((l) => ({ ...l, lane_coords: undefined })) },
    };
    expect(beforeLanes(old.view)).toBe(true);
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={old}
          frame={false}
          onSave={onSave}
        />,
      ),
    );
    await waitFor(() => expect(engine.insertPoint).toHaveBeenCalledTimes(3));
    // Opening it saves nothing (Webtop retest 14 Dec: Line 2 was saved v1 to v2 in its lane on opening).
    await new Promise((r) => setTimeout(r, 30));
    expect(onSave).not.toHaveBeenCalled();
    // The planner's first change saves it, in its lane.
    fireEvent.change(screen.getByLabelText(/Line name/i), { target: { value: "Harbour loop" } });
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0]).toMatchObject({ name: "Harbour loop" });
    expect(beforeLanes((onSave.mock.calls[0]![0] as SavedStreetLine).view)).toBe(false);
    // Opened again on a tab or tool switch, the map stays where it is.
    expect(fitBounds).not.toHaveBeenCalled();
  });

  it("saves the route again when more streets complete it, but not a route with fewer legs found", async () => {
    const engine = fakeEngine();
    // The streets load before any point is placed, so the saved points are routed alone.
    const build = engine.rebuild;
    engine.rebuild = vi.fn(() => (build(), engine.clear()));
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    // Saved while the streets around its last point had not loaded: that leg was not found.
    const broken = sampleView(["end_stop", "via", "stop"]);
    broken.legs = broken.legs.map((l, i) => (i === 2 ? { ...l, status: "error" as const, length_m: 0 } : l));
    broken.length_m = 800;
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={{ ...saved, view: broken }}
          onSave={onSave}
        />,
      ),
    );
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const line = onSave.mock.calls[0]![0] as SavedStreetLine;
    expect(line.view.length_m).toBe(1200);
    expect(line.name).toBe("Harbour shuttle");
    expect(line.points).toHaveLength(3);

    // The same route found again is not a change.
    await new Promise((r) => setTimeout(r, 20));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("shows a saved line as saved while its streets cannot load, and keeps it from changes (B094)", async () => {
    const engine = fakeEngine();
    const onSave = vi.fn();
    const { map, handlers } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const broken = sampleView(["end_stop", "via", "stop"]);
    broken.legs = broken.legs.map((l, i) => (i === 2 ? { ...l, status: "error" as const, length_m: 0 } : l));
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={() => Promise.reject(new Error("OpenStreetMap areas are unavailable right now."))}
          initial={{ ...saved, view: broken }}
          onSave={onSave}
        />,
      ),
    );
    await waitFor(() => expect(screen.getByRole("radiogroup", { name: "Mode" })).toBeTruthy());
    await waitFor(() => expect(screen.getByText(/unavailable right now/)).toBeTruthy());
    // Its points, not "No stops yet", with why it cannot be changed yet.
    expect(screen.queryByText(/No stops yet/)).toBeNull();
    expect(screen.getByText("Street 1")).toBeTruthy();
    expect(
      screen.getByText(/shown as saved\. It can be changed once the streets around it have loaded/),
    ).toBeTruthy();
    // A click on the map does not start a new line in its place, and nothing is saved.
    act(() => handlers.get("click")!({ lngLat: { lng: 7.42, lat: 43.735 }, point: { x: 10, y: 10 } }));
    expect(engine.insertPoint).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 20));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText("Street 1")).toBeTruthy();
  });

  it("opens a line saved with its route in its own mode and vehicle profile", async () => {
    const engine = fakeEngine();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const intercity = { ...saved, profile: { ...saved.profile, mode: "intercity_bus" as const } };
    const fresh = { ...intercity, routedWith: routeKey(intercity, AROUND) };
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={fresh}
        />,
      ),
    );
    await waitFor(() => expect(engine.setSettings).toHaveBeenCalled());
    expect(vi.mocked(engine.setSettings).mock.calls[0]![0]).toMatchObject({ mode: "intercity_bus" });
  });

  it("opens a line saved with its whole route and fingerprint without routing or saving it", async () => {
    const engine = fakeEngine();
    // Like the engine: streets loaded before any point is given route nothing.
    const build = engine.rebuild;
    engine.rebuild = vi.fn(() => (build(), engine.clear()));
    const onSave = vi.fn();
    const { map, handlers } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const missing = sampleView(["end_stop", "via", "stop"]);
    missing.legs = missing.legs.map((l, i) => (i === 2 ? { ...l, status: "error" as const } : l));
    const fresh = { ...saved, routedWith: routeKey(saved, AROUND) };
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={fresh}
          onSave={onSave}
        />,
      ),
    );
    // The saved route shows as it is: its points and the leg warning.
    expect(await screen.findByText("Street 1")).toBeTruthy();
    expect(screen.getByText(/Turning round adds 900 m/)).toBeTruthy();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(engine.insertPoint).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Recalculate" })).toBeNull();
    expect(routesMore(missing, saved.view)).toBe(false);
    expect(routesMore(saved.view, missing)).toBe(true);

    // The planner's first change gives the engine the line, applies the change and saves the new route.
    fireEvent.click(screen.getByRole("button", { name: /Add point/ }));
    act(() => handlers.get("click")!({ lngLat: { lng: 7.42, lat: 43.735 }, point: { x: 10, y: 10 } }));
    expect(engine.insertPoint).toHaveBeenCalledTimes(4);
    expect(engine.insertPoint).toHaveBeenNthCalledWith(1, 0, [7.411, 43.731], "end_stop");
    expect(engine.setName).toHaveBeenCalledWith(1, "Harbour");
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const line = onSave.mock.calls[0]![0] as SavedStreetLine;
    expect(line.points).toHaveLength(4);
    expect(line.points[0]).toMatchObject({ name: "Harbour" });
    expect(line.routedWith).toMatch(/^[0-9a-f]{16}$/);
  });

  it("routes a saved line again only once every street under it has loaded (B100)", async () => {
    const engine = fakeEngine();
    const onSave = vi.fn();
    const { map, handlers } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    // One area under the line does not answer the first time (Overpass half answering).
    let first = true;
    const fetchTile = vi.fn(async () => {
      if (first) {
        first = false;
        throw new Error("Streets unavailable");
      }
      return "<osm/>";
    });
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={fetchTile}
          initial={saved}
          onSave={onSave}
        />,
      ),
    );
    await waitFor(() => expect(fetchTile).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    // Not placed on the streets there are: a point would move to another street, and be saved so.
    expect(engine.insertPoint).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
    // The area loads when the map moves: the line is routed again and saved once.
    act(() => handlers.get("moveend")!({}));
    await waitFor(() => expect(engine.insertPoint).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  });

  it("opens a line saved before the project had a rule as saved, without saving it (B100)", async () => {
    const engine = fakeEngine();
    const build = engine.rebuild;
    engine.rebuild = vi.fn(() => (build(), engine.clear()));
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const fresh = { ...saved, routedWith: routeKey(saved, AROUND) };
    // The project's rules as saved, and two the line was saved before (the directness check).
    const projectRules = {
      traffic_side: saved.rules.traffic_side,
      grouping_distance_m: saved.rules.grouping_distance_m,
      detour_warn_m: saved.rules.detour_warn_m,
      directness_warn_ratio: 1.6,
      directness_min_m: 2000,
    };
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={fresh}
          onSave={onSave}
          projectRules={projectRules}
        />,
      ),
    );
    expect(await screen.findByText("Street 1")).toBeTruthy();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/Out of date/)).toBeNull();
    expect(engine.insertPoint).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("opens a line saved before junction waits were routed as saved, without saving it (B100 again)", async () => {
    const engine = fakeEngine();
    const build = engine.rebuild;
    engine.rebuild = vi.fn(() => (build(), engine.clear()));
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const fresh = { ...saved, routedWith: routeKey(saved, AROUND) };
    const junctionTiming = {
      waits: {
        signals_s: 25,
        stop_s: 8,
        all_way_stop_s: 10,
        zebra_s: 3,
        zebra_person_s: 2,
        people_per_hour: 300,
      },
      signal_share: 0.4,
    };
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={fresh}
          onSave={onSave}
          junctions={[]}
          junctionTiming={junctionTiming}
        />,
      ),
    );
    expect(await screen.findByText("Street 1")).toBeTruthy();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/Out of date/)).toBeNull();
    expect(engine.insertPoint).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("routes a line saved with a fingerprint again when its route has a leg not found, and saves the fuller route", async () => {
    const engine = fakeEngine();
    const build = engine.rebuild;
    engine.rebuild = vi.fn(() => (build(), engine.clear()));
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    // Saved while the streets around its last point had not loaded: that leg counts 0 m in Tables.
    const broken = sampleView(["end_stop", "via", "stop"]);
    broken.legs = broken.legs.map((l, i) => (i === 2 ? { ...l, status: "error" as const, length_m: 0 } : l));
    broken.length_m = 800;
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={{ ...saved, view: broken, routedWith: routeKey(saved, AROUND) }}
          onSave={onSave}
        />,
      ),
    );
    await waitFor(() => expect(engine.insertPoint).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const line = onSave.mock.calls[0]![0] as SavedStreetLine;
    expect(line.view.length_m).toBe(1200);
    expect(unroutedParts(line.view)).toBeNull();
    expect(line.routedWith).toMatch(/^[0-9a-f]{16}$/);
  });

  it("opens a line as saved when the project's rules arrive after it opened (O17)", async () => {
    const engine = fakeEngine();
    const build = engine.rebuild;
    engine.rebuild = vi.fn(() => (build(), engine.clear()));
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const fresh = { ...saved, routedWith: routeKey(saved, AROUND) };
    const editor = (projectRules?: Record<string, unknown>) =>
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={fresh}
          onSave={onSave}
          projectRules={projectRules as never}
        />,
      );
    const { rerender } = render(editor());
    expect(await screen.findByText("Street 1")).toBeTruthy();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    // The project's rules, with one the line was saved before (Webtop retest 10 Dec: Line 2 gained
    // stop_junction_clearance_m and was saved v1 to v2 on opening).
    rerender(editor({ ...saved.rules, stop_junction_clearance_m: 20 }));
    await new Promise((r) => setTimeout(r, 30));
    expect(onSave).not.toHaveBeenCalled();
    // A change of the planner's own is saved, with the project's rules.
    fireEvent.change(screen.getByLabelText(/Line name/i), { target: { value: "Harbour loop" } });
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0]).toMatchObject({
      name: "Harbour loop",
      rules: { stop_junction_clearance_m: 20 },
    });
  });

  it("opens a line as saved when the project's rules arrive later and differ from the engine's defaults (O17)", async () => {
    const engine = fakeEngine();
    const defaults = engine.defaultRules;
    // Rules the line was saved before, with the engine's own defaults, which the project's rules then replace
    // (Webtop retest 14 Dec: Line 2 gained directness_min_m, directness_warn_ratio and stop_junction_clearance_m
    // and was saved v1 to v2 on opening).
    engine.defaultRules = () => ({
      ...defaults(),
      directness_min_m: 500,
      directness_warn_ratio: 1.2,
      stop_junction_clearance_m: 15,
    });
    const build = engine.rebuild;
    engine.rebuild = vi.fn(() => (build(), engine.clear()));
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const fresh = { ...saved, routedWith: routeKey(saved, AROUND) };
    const editor = (projectRules?: Record<string, unknown>) =>
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={fresh}
          onSave={onSave}
          projectRules={projectRules as never}
        />,
      );
    const { rerender } = render(editor());
    expect(await screen.findByText("Street 1")).toBeTruthy();
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    rerender(editor({ directness_min_m: 1000, directness_warn_ratio: 1.4, stop_junction_clearance_m: 20 }));
    await new Promise((r) => setTimeout(r, 30));
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Line name/i), { target: { value: "Harbour loop" } });
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0]).toMatchObject({
      name: "Harbour loop",
      rules: { directness_min_m: 1000, directness_warn_ratio: 1.4, stop_junction_clearance_m: 20 },
    });
  });

  it("saves the completed route on opening a line whose points were removed after its route was saved", async () => {
    const engine = fakeEngine();
    const build = engine.rebuild;
    engine.rebuild = vi.fn(() => (build(), engine.clear()));
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    // The route was saved with a fourth point that left a leg not found; that point was then removed from the
    // line's points without routing it again, so the saved route still has the leg not found.
    const stale = sampleView(["end_stop", "via", "stop", "stop"]);
    stale.legs = stale.legs.map((l, i) => (i === 3 ? { ...l, status: "error" as const, length_m: 0 } : l));
    expect(routesMore(saved.view, stale)).toBe(true);
    expect(routesMore(stale, saved.view)).toBe(false);
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={{ ...saved, view: stale, routedWith: routeKey(saved, AROUND) }}
          onSave={onSave}
        />,
      ),
    );
    await waitFor(() => expect(engine.insertPoint).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const line = onSave.mock.calls[0]![0] as SavedStreetLine;
    expect(line.points).toHaveLength(3);
    expect(line.view.points).toHaveLength(3);
    expect(unroutedParts(line.view)).toBeNull();

    // The same route found again is not a change.
    await new Promise((r) => setTimeout(r, 20));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("shows a saved route as out of date when what it depends on changed, and recalculates it", async () => {
    const engine = fakeEngine();
    const build = engine.rebuild;
    engine.rebuild = vi.fn(() => (build(), engine.clear()));
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const old = { ...saved, routedWith: routeKey(saved, AROUND) };
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={old}
          onSave={onSave}
          delays={{ mixed_traffic: 0.4, bus_lane: 0.05 }}
        />,
      ),
    );
    expect(await screen.findByText(/Out of date/)).toBeTruthy();
    // Once its streets load it is routed again to see whether street layouts close its streets; they don't, so
    // it stays shown as saved, out of date, and nothing is saved.
    await waitFor(() => expect(engine.insertPoint).toHaveBeenCalledTimes(3));
    await new Promise((r) => setTimeout(r, 20));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(/Out of date/)).toBeTruthy();
    // The engine forgot the line again: streets that load later route nothing and save nothing.
    expect(engine.clear).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Recalculate" }));
    expect(engine.insertPoint).toHaveBeenCalledTimes(6);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect((onSave.mock.calls[0]![0] as SavedStreetLine).routedWith).not.toBe(old.routedWith);
    expect(screen.queryByRole("button", { name: "Recalculate" })).toBeNull();
  });

  it("routes an out-of-date line again on opening when the street layouts close its streets, and saves it", async () => {
    const engine = fakeEngine();
    const build = engine.rebuild;
    engine.rebuild = vi.fn(() => (build(), engine.clear()));
    // Like the engine with a street layout closing Market St: the first leg goes round it.
    const plain = engine.view;
    const detour = {
      coords: [
        [7.411, 43.731],
        [7.413, 43.732],
      ] as [number, number][],
      streets: ["Market St"],
      ways: [9],
      extra_m: 380,
    };
    engine.view = () => {
      const v = plain();
      if (!v.legs.length) return v;
      return {
        ...v,
        legs: v.legs.map((l, i) =>
          i === 0
            ? {
                ...l,
                status: "warning" as const,
                message:
                  "The street layout in the GIS tab closes Market St to buses; the line goes round it, 380 m longer.",
                setup_detour: detour,
              }
            : l,
        ),
      };
    };
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const old = { ...saved, routedWith: routeKey(saved, AROUND) };
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={old}
          onSave={onSave}
          streetSetups={[{ way: 9, oneway: true }]}
        />,
      ),
    );
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const line = onSave.mock.calls[0]![0] as SavedStreetLine;
    expect(line.view.legs[0]!.setup_detour).toEqual(detour);
    expect(line.routedWith).not.toBe(old.routedWith);
    expect(screen.queryByRole("button", { name: "Recalculate" })).toBeNull();
    expect(closedBySetups(line.view)).toBe(true);
    expect(closedBySetups(saved.view)).toBe(false);
  });

  it("routes a line saved round a closed street again once the layout no longer closes it", async () => {
    const engine = fakeEngine();
    const build = engine.rebuild;
    engine.rebuild = vi.fn(() => (build(), engine.clear()));
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const detoured = sampleView(["end_stop", "via", "stop"]);
    detoured.legs[0] = {
      ...detoured.legs[0]!,
      setup_detour: {
        coords: [
          [7.411, 43.731],
          [7.413, 43.732],
        ],
        streets: ["Market St"],
        ways: [9],
        extra_m: 380,
      },
    };
    const around = { ...AROUND, setups: JSON.stringify([{ way: 9, oneway: true }]) };
    const old = { ...saved, view: detoured, routedWith: routeKey(saved, around) };
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={old}
          onSave={onSave}
        />,
      ),
    );
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const line = onSave.mock.calls[0]![0] as SavedStreetLine;
    expect(closedBySetups(line.view)).toBe(false);
    expect(line.routedWith).not.toBe(old.routedWith);
    expect(screen.queryByRole("button", { name: "Recalculate" })).toBeNull();
  });

  it("runs to and from a shared depot's gates and saves the depot by id", async () => {
    const engine = fakeEngine();
    const onSave = vi.fn();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const ring: [number, number][] = [
      [7.41, 43.729],
      [7.412, 43.729],
      [7.412, 43.7305],
      [7.41, 43.7305],
    ];
    const depot = (modes: SavedDepot["modes"]): SavedDepot => ({
      id: "dp1",
      name: "North depot",
      modes,
      boundary: ring,
      gates: [
        { id: "g1", kind: "entrance", lonlat: [7.411, 43.729] },
        { id: "g2", kind: "exit", lonlat: [7.412, 43.73] },
        { id: "g3", kind: "both", lonlat: [7.41, 43.73] },
      ],
      zones: [],
      layout: null,
    });
    const busOnly: SavedDepot = { ...depot(["bus"]), id: "dp2", name: "Bus depot" };
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={{ ...saved, depot: null }}
          onSave={onSave}
          depots={[depot(["trolleybus", "bus"]), busOnly]}
        />,
      ),
    );
    await waitFor(() => expect(engine.insertPoint).toHaveBeenCalledTimes(3));
    // The line's sections show with "Select and move".
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    const pick = screen.getByRole("combobox", { name: "Depot" }) as HTMLSelectElement;
    // A depot that does not take trolleybuses cannot be chosen.
    const other = [...pick.options].find((o) => o.value === "dp2")!;
    expect(other.disabled).toBe(true);
    expect(other.textContent).toContain("wrong mode");
    fireEvent.change(pick, { target: { value: "dp1" } });
    await waitFor(() =>
      expect(engine.setDepotGates).toHaveBeenCalledWith(
        [
          [7.412, 43.73],
          [7.41, 43.73],
        ],
        [
          [7.411, 43.729],
          [7.41, 43.73],
        ],
      ),
    );
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const line = onSave.mock.calls.at(-1)![0] as SavedStreetLine;
    expect(line).toMatchObject({ depotId: "dp1", depot: null });
    fireEvent.change(pick, { target: { value: "" } });
    expect(engine.clearDepot).toHaveBeenCalled();
  });

  it("saves a new line only once a point is placed", async () => {
    const engine = fakeEngine();
    const onSave = vi.fn();
    const { map, handlers } = fakeMap(15);
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          onSave={onSave}
        />,
      ),
    );
    await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
    // The fake engine routes three sample points on the first build; a real one starts empty.
    act(() => handlers.get("click")!({ lngLat: { lng: 7.42, lat: 43.735 }, point: { x: 10, y: 10 } }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
  });

  it("follows the project's street rules over the rules the line was saved with", async () => {
    const engine = fakeEngine();
    const { map } = fakeMap(15);
    Object.assign(map, { fitBounds: vi.fn(), jumpTo: vi.fn() });
    const projectRules = { traffic_side: "left" as const, grouping_distance_m: 200, detour_warn_m: 300 };
    const { rerender } = render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={saved}
          projectRules={projectRules}
        />,
      ),
    );
    await waitFor(() =>
      expect(engine.setSettings).toHaveBeenCalledWith(saved.profile, { ...saved.rules, ...projectRules }),
    );
    rerender(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          initial={saved}
          projectRules={{ ...projectRules, traffic_side: "right" }}
        />,
      ),
    );
    await waitFor(() =>
      expect(engine.setSettings).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ traffic_side: "right", detour_warn_m: 300 }),
      ),
    );
  });
});

describe("Street line vehicle and service", () => {
  it("offers the mode's catalogue vehicles and drives with the chosen one's size and speed", async () => {
    const engine = fakeEngine();
    const onSave = vi.fn();
    const { map, handlers } = fakeMap(15);
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          onSave={onSave}
        />,
      ),
    );
    const select = (await screen.findByRole("combobox", { name: "Vehicle" })) as HTMLSelectElement;
    expect(select.options).toHaveLength(vehiclesFor("bus").length + 1);
    expect(select.value).toBe("");
    const bus = vehicleById("solaris_urbino-18-gen4")!;
    fireEvent.change(select, { target: { value: bus.id } });
    expect(engine.setSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mode: "bus",
        length_m: bus.length_m,
        height_m: bus.height_m,
        weight_t: bus.weight_t,
        max_speed_kmh: bus.top_speed_kmh,
      }),
      expect.anything(),
    );
    expect(screen.getByTestId("vehicle-facts").textContent).toContain(`${bus.capacity} places`);
    // The line's sections show with "Select and move".
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));

    // First and last departure and the off-peak headway are the planner's to change, and saved. They show once the
    // line has a route.
    fireEvent.change(await screen.findByLabelText("First departure"), { target: { value: "06:15" } });
    fireEvent.change(screen.getByLabelText("Last departure"), { target: { value: "23:00" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Off-peak headway/ }), {
      target: { value: "15" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add point/ }));
    act(() => handlers.get("click")!({ lngLat: { lng: 7.42, lat: 43.735 }, point: { x: 10, y: 10 } }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const line = onSave.mock.calls.at(-1)![0] as SavedStreetLine;
    expect(line.vehicle).toBe(bus.id);
    expect(line.timing).toMatchObject({
      firstMin: 375,
      lastMin: 1380,
      offPeakHeadwayMin: 15,
      headwayMin: 10,
    });

    // Another mode starts again from its typical vehicle.
    fireEvent.click(screen.getByRole("radio", { name: "Trolleybus" }));
    expect(select.value).toBe("");
  });

  it("starts a new line at 05:00 to 00:30 and flags a last departure before the first", async () => {
    await opened();
    // The line's sections show with "Select and move".
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    // The service times show once the line has a route.
    expect(((await screen.findByLabelText("First departure")) as HTMLInputElement).value).toBe("05:00");
    expect((screen.getByLabelText("Last departure") as HTMLInputElement).value).toBe("24:30");
    fireEvent.change(screen.getByLabelText("Last departure"), { target: { value: "04:00" } });
    expect(screen.getByRole("list", { name: "Checks" }).textContent).toContain(
      "The last departure must be after the first.",
    );
  });

  it("saves service bands and short turns from the Service section", async () => {
    const engine = fakeEngine();
    const onSave = vi.fn();
    const { map, handlers } = fakeMap(15);
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => "<osm/>"}
          onSave={onSave}
        />,
      ),
    );
    await screen.findByRole("radiogroup", { name: "Mode" });
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    // The service fields show once the line has a route.
    await screen.findByLabelText("First departure");
    fireEvent.click(screen.getByRole("button", { name: "Add band" }));

    expect((screen.getByLabelText("Band from") as HTMLInputElement).value).toBe("23:00");
    fireEvent.change(screen.getByLabelText("Band to"), { target: { value: "04:30" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Band headway/ }), { target: { value: "40" } });
    // A second band: the evening, every 20 min.
    fireEvent.click(screen.getByRole("button", { name: "Add band" }));
    fireEvent.change(screen.getAllByLabelText("Band from")[1]!, { target: { value: "19:00" } });
    fireEvent.change(screen.getAllByLabelText("Band to")[1]!, { target: { value: "23:00" } });
    fireEvent.change(screen.getAllByRole("spinbutton", { name: /Band headway/ })[1]!, {
      target: { value: "20" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add short turn" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Which trips" }), { target: { value: "share" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Share/ }), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Add short turn" }));
    fireEvent.change(screen.getAllByRole("combobox", { name: "Which trips" })[1]!, {
      target: { value: "window" },
    });
    expect((screen.getByLabelText("Window from") as HTMLInputElement).value).toBe("07:00");
    fireEvent.click(screen.getByRole("button", { name: /Add point/ }));
    act(() => handlers.get("click")!({ lngLat: { lng: 7.42, lat: 43.735 }, point: { x: 10, y: 10 } }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const line = onSave.mock.calls.at(-1)![0] as SavedStreetLine;
    expect(line.timing.bands).toEqual([
      { fromMin: 23 * 60, toMin: 4 * 60 + 30, headwayMin: 40 },
      { fromMin: 19 * 60, toMin: 23 * 60, headwayMin: 20 },
    ]);
    expect(line.timing.shortTurns!.map((x) => x.trips)).toEqual([
      { share: 0.25 },
      { fromMin: 7 * 60, toMin: 9 * 60 },
    ]);

    // Deleting the bands and the short turns leaves none.
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    await screen.findByLabelText("First departure");
    fireEvent.click(screen.getAllByRole("button", { name: "Delete band" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Delete band" }));
    expect(screen.queryByLabelText("Band from")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Delete short turn" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Delete short turn" }));
    expect(screen.queryByRole("combobox", { name: "Which trips" })).toBeNull();
  });

  it("counts trips and vehicle-hours over the peaks and off peak", () => {
    const t = { ...DEFAULT_TIMING, headwayMin: 10, offPeakHeadwayMin: 20 };
    // 05:00–00:30: peaks 07–09 and 16–19 (30 departures), off peak 6 + 21 + 17; a 25 min circuit needs 3
    // vehicles in the peaks and 2 off peak.
    const d = dayService(t, 25);
    expect([d.serviceHours, d.tripsPerDay]).toEqual([19.5, 148]);
    expect(d.vehicleHours).toBeCloseTo(3 * 5 + 2 * 14.5, 2);
  });

  it("uses the project's weekday peaks when the workspace sets them", () => {
    const t = { ...DEFAULT_TIMING, headwayMin: 10, offPeakHeadwayMin: 20 };
    // One peak, 07:00–10:00: 3 h at three vehicles, 16.5 h at two.
    setProjectServiceDay({ firstS: 5 * 3600, lastS: 24.5 * 3600, peaks: [[7 * 3600, 10 * 3600]] });
    try {
      expect(dayService(t, 25).vehicleHours).toBeCloseTo(3 * 3 + 2 * 16.5, 2);
    } finally {
      setProjectServiceDay(null);
    }
    expect(dayService(t, 25).vehicleHours).toBeCloseTo(3 * 5 + 2 * 14.5, 2);
  });
});

describe("Street line list", () => {
  it("keeps the line with Done, undoes it with Cancel and asks before deleting", () => {
    const onDone = vi.fn();
    const onCancel = vi.fn();
    const onDelete = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<LineList name="Harbour" isNew={false} onDone={onDone} onCancel={onCancel} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Delete line" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Harbour"));
    expect(onDelete).toHaveBeenCalledTimes(1);
    confirm.mockRestore();
  });

  it("offers Discard and no delete for a new line", () => {
    const onCancel = vi.fn();
    render(<LineList name="" isNew onDone={vi.fn()} onCancel={onCancel} onDelete={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Delete line" })).toBeNull();
  });
});

describe("Line summary", () => {
  it("runs to and from the end stop nearest the depot unless the planner chose one", () => {
    const trip = (
      kind: "pull_out" | "pull_in",
      stop: number,
      length_m: number,
      status: "ok" | "error" = "ok",
    ) => ({
      kind,
      stop,
      coords: [],
      length_m,
      time_s: 0,
      crossing_wait_s: 0,
      status,
      message: null,
    });
    const trips = [
      trip("pull_out", 1, 14_300),
      trip("pull_out", 9, 1_700),
      trip("pull_in", 1, 900, "error"),
      trip("pull_in", 9, 1_800),
    ];
    expect(nearestTerminal(trips, "pull_out")).toBe(9);
    expect(nearestTerminal(trips, "pull_in")).toBe(9);
    expect(nearestTerminal([], "pull_out")).toBeUndefined();
  });

  it("counts the expected wait at level crossings in the running time", () => {
    const s = lineStats(withCrossing(sampleView(["end_stop", "via", "stop"]), "assumed"), DEFAULT_TIMING);
    expect(s.crossingMin).toBeCloseTo(1.7 / 60);
    expect(s.runMin).toBeCloseTo(3 + 1.7 / 60);
  });

  it("counts cycle time and vehicles for the headway", () => {
    const s = lineStats(sampleView(["end_stop", "via", "stop"]), DEFAULT_TIMING);
    expect(s).toMatchObject({ stops: 2, endStops: 1, runMin: 3, layoverMin: 5 });
    expect(s.cycleMin).toBeCloseTo(3 + 40 / 60 + 5);
    expect(s.vehicles).toBe(1);
  });

  it("lists warnings before advice and confirms a clean line", () => {
    const checks = lineChecks(sampleView(["end_stop", "via", "stop"]));
    expect(checks[0]).toMatchObject({ sev: "warn", point: 2 });
    const clean = sampleView(["stop", "stop"]);
    clean.legs.forEach((l) => Object.assign(l, { status: "ok", message: null }));
    const c = lineChecks(clean);
    expect(c[0]!.sev).toBe("ok");
    expect(c.some((x) => /Mark an end stop/.test(x.text))).toBe(true);
  });

  it("warns about a stop moved off a street closed to buses, and keeps the route as drawn", () => {
    const v = sampleView(["stop", "stop"]);
    v.legs.forEach((l) => Object.assign(l, { status: "ok", message: null }));
    Object.assign(v.points[1]!, {
      status: "warning",
      message:
        "The street layout in the GIS tab closes Market St to buses, so this stop is served from Row 2, 60 m away.",
    });
    v.legs[0]!.setup_detour = {
      coords: [
        [7, 50],
        [7.0005, 50.0005],
        [7.001, 50],
      ],
      streets: ["Market St"],
      ways: [9],
      extra_m: 380,
    };
    const checks = lineChecks(v);
    expect(checks[0]).toMatchObject({ sev: "warn", point: 2 });
    expect(checks[0]!.text).toMatch(/closes Market St to buses/);
    expect(setupDetoursToGeoJson(v).features).toEqual([
      expect.objectContaining({
        properties: { index: 0 },
        geometry: expect.objectContaining({ coordinates: v.legs[0]!.setup_detour!.coords }),
      }),
    ]);
  });
});

describe("Street tiles and map helpers", () => {
  it("picks the tiles on screen, centre first", () => {
    const t = tilesFor([7.41, 43.73, 7.44, 43.75]);
    expect(t.length).toBeGreaterThan(1);
    expect(t.length).toBeLessThanOrEqual(16);
    expect(tilesFor([-10, 40, 10, 60])).toHaveLength(16);
  });

  it("shows only the chosen depot runs", () => {
    const v = sampleView(["stop", "stop"]);
    v.depot_trips = [1, 2].flatMap((stop) =>
      (["pull_out", "pull_in"] as const).map((kind) => ({
        kind,
        stop,
        coords: [
          [7, 50],
          [7.1, 50],
        ],
        length_m: 1,
        time_s: 1,
        status: "ok" as const,
        message: null,
      })),
    ) as LineView["depot_trips"];
    expect(depotTripsToGeoJson(v, { out: 1, in: 2 }).features).toHaveLength(2);
    expect(legsToGeoJson(v).features).toHaveLength(2);
  });

  it("formats lengths and times", () => {
    expect(formatLength(350.4)).toBe("350 m");
    expect(formatLength(1250)).toBe("1.25 km");
    expect(formatTime(45)).toBe("45 s");
    expect(formatTime(600)).toBe("10 min");
  });
});

describe("a saved street route", () => {
  it("keeps a leg's saved route when routing it again fails for want of streets", () => {
    const saved = sampleView(["end_stop", "via", "end_stop"]);
    saved.legs[0]!.coords = [saved.points[0]!.lonlat, [7.0005, 50.0004], saved.points[1]!.lonlat];
    saved.legs[0]!.length_m = 520;
    // Routed again with the first leg's streets not loaded: straight and in error.
    const again = structuredClone(saved);
    again.legs[0] = {
      ...again.legs[0]!,
      coords: [again.points[0]!.lonlat, again.points[1]!.lonlat],
      status: "error",
      message: "No route",
      length_m: 0,
      time_s: 0,
    };
    again.issues = ["No route"];
    again.length_m -= 520;
    const kept = keepRoutedLegs(again, saved);
    expect(kept.legs[0]!.status).toBe("ok");
    expect(kept.legs[0]!.coords).toHaveLength(3);
    expect(kept.length_m).toBe(saved.length_m);
    expect(kept.issues).toEqual([]);
  });

  it("does not bring back the old route of a point that moved", () => {
    const saved = sampleView(["end_stop", "via", "end_stop"]);
    const moved = structuredClone(saved);
    moved.points[1]!.lonlat = [7.5, 50.5];
    moved.legs[0] = { ...moved.legs[0]!, status: "error", message: "No route" };
    expect(keepRoutedLegs(moved, saved).legs[0]!.status).toBe("error");
  });

  it("loads the tiles along a leg not found and along the depot runs", () => {
    const view = sampleView(["end_stop", "end_stop"]);
    // A leg not found is a straight line between its ends, here about 14 km across several tiles.
    view.legs[0] = {
      ...view.legs[0]!,
      status: "error",
      coords: [
        [7, 50],
        [7.2, 50],
      ],
    };
    view.depot_trips = [
      {
        kind: "pull_out",
        stop: 1,
        coords: [
          [7, 50.1],
          [7, 50],
        ],
        length_m: 11000,
        time_s: 900,
        crossing_wait_s: 0,
        status: "ok",
        message: null,
      },
    ];
    const keys = lineTiles({
      points: [
        { lonlat: [7, 50], kind: "end_stop", name: null },
        { lonlat: [7.2, 50], kind: "end_stop", name: null },
      ],
      depot: null,
      view,
    } as unknown as SavedStreetLine);
    for (let x = tileX(7); x <= tileX(7.2); x++) expect(keys).toContain(`${x}/${tileY(50)}`);
    for (let y = tileY(50.1); y <= tileY(50); y++) expect(keys).toContain(`${tileX(7)}/${y}`);
  });

  it("counts the legs and depot runs a saved route has not found", () => {
    const view = sampleView(["end_stop", "via", "stop"]);
    expect(unroutedParts(view)).toBeNull();
    view.legs = view.legs.map((l, i) => (i === 0 ? { ...l, status: "error" as const, length_m: 0 } : l));
    view.depot_trips = [
      {
        kind: "pull_in",
        stop: 3,
        coords: [],
        length_m: 0,
        time_s: 0,
        crossing_wait_s: 0,
        status: "error",
        message: null,
      },
    ];
    const parts = unroutedParts(view)!;
    expect(parts.legs).toBe(1);
    expect(parts.depotRuns).toBe(1);
    // Points 1 and 2 are 0.001° of longitude apart at 50° N: about 71.5 m.
    expect(parts.straightM).toBeGreaterThan(71);
    expect(parts.straightM).toBeLessThan(72);
  });

  it("loads the tiles under the whole line, not only those on screen", () => {
    const view = sampleView(["end_stop", "end_stop"]);
    view.legs[0]!.coords = [
      [7, 50],
      [7.2, 50],
    ];
    const keys = lineTiles({
      points: view.points.map((p) => ({ lonlat: p.lonlat, kind: p.kind, name: null })),
      depot: null,
      view,
    } as unknown as SavedStreetLine);
    expect(keys).toContain(`${tileX(7.2)}/${tileY(50)}`);
    expect(keys).toContain(`${tileX(7)}/${tileY(50)}`);
  });

  it("sends its hint, the engine starting and a failed load to the message console instead of over the map", async () => {
    const engine = fakeEngine();
    const { map } = fakeMap(15);
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <StreetLineEditor
          map={map}
          loadEngine={async () => engine}
          fetchTile={async () => {
            throw new Error("OpenStreetMap streets are unavailable right now.");
          }}
        />
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    await waitFor(() => expect(screen.getByRole("radiogroup", { name: "Mode" })).toBeTruthy());
    const log = screen.getByRole("log");
    await waitFor(() =>
      expect(
        within(log).getByText(/OpenStreetMap streets are unavailable right now\. Move the map/),
      ).toBeTruthy(),
    );
    expect(within(log).getByText("Starting routing…")).toBeTruthy();
    // A new line opens with Add stop in hand: its hint.
    expect(within(log).getByText(/Tap a street to add the next stop/)).toBeTruthy();
    // The hint is not over the map as well.
    expect(screen.getAllByText(/Tap a street to add the next stop/)).toHaveLength(1);
  });
});
