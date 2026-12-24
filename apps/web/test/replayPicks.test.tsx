/**
 * Clicks on the replay map: what a click picks (a vehicle, a station of the network, or a list when it lands on
 * several vehicles), the selection ring, and the pop-up that ×, Esc and a click on empty map close.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// deck.gl draws and picks with WebGL, which the tests do not have: the overlay keeps its layers and gives back
// the picks a test sets.
let picks: { layer: { id: string }; object: { id: string } }[] = [];
const overlays: { props: { layers: { id: string; props: Record<string, unknown> }[] } }[] = [];
vi.mock("@deck.gl/mapbox", () => ({
  MapboxOverlay: class {
    props: { layers: unknown[] } = { layers: [] };
    constructor() {
      overlays.push(this as never);
    }
    setProps(p: { layers: unknown[] }) {
      this.props = p;
    }
    pickMultipleObjects() {
      return picks;
    }
  },
}));

import type { Map as MapLibreMap } from "maplibre-gl";
import { ReplayDeck } from "../src/features/road-sim/replayDeck";
import { ReplayNetwork, replayStations } from "../src/features/road-sim/replayNetwork";
import { clickOutcome, sameSelection } from "../src/features/road-sim/replayPick";
import { ReplayPlayer } from "../src/features/road-sim/ReplayPlayer";
import type { Replay } from "../src/features/road-sim/types";
import type { Timetable } from "../src/features/journey-planner/types";
import { vehicleVisualsFrom } from "../src/workspace/preferences";

afterEach(() => {
  cleanup();
  picks = [];
  // `layer()` reads the newest overlay: an overlay left from an earlier test must not stand in for this one's.
  overlays.length = 0;
});

const H = 3600;
const visuals = vehicleVisualsFrom({ values: {}, visuals: undefined });

const REPLAY: Replay = {
  version: 1,
  begin: 7 * H,
  frame_s: 2,
  frames: 3,
  lines: [
    { index: 0, name: "Line 2", color: "#123456", mode: "bus", length_m: 18, width_m: 2.55 },
    { index: 1, name: "Metro 1", color: "#0055aa", mode: "rail" },
  ],
  vehicles: [
    {
      id: "street:0:0",
      line: 0,
      number: 1,
      slot_out: null,
      slot_in: null,
      f0: 0,
      s: [850000, 4737000, 90, 30, -1, 850010, 4737000, 90, 30, -1, 850020, 4737000, 90, 30, -1],
    },
    {
      id: "rail:0",
      line: 1,
      number: 4,
      slot_out: null,
      slot_in: null,
      f0: 0,
      s: [850000, 4738000, 0, 0, -1],
    },
  ],
  events: [],
};

/** A bus stop and the metro platform of one interchange (same name, 80 m apart), and a stop elsewhere. */
const TIMETABLE: Timetable = {
  stops: [
    { stop_id: "b1", stop_name: "Hauptbahnhof", stop_lat: 47.37, stop_lon: 8.5 },
    { stop_id: "m1", stop_name: "Hauptbahnhof", stop_lat: 47.3707, stop_lon: 8.5, platform_code: "1" },
    { stop_id: "b2", stop_name: "Bellevue", stop_lat: 47.366, stop_lon: 8.545 },
  ],
  routes: [
    { route_id: "street:0", route_short_name: "2", mode: "bus" },
    { route_id: "rail:M1", route_short_name: "M1", mode: "metro" },
  ],
  trips: [
    {
      trip_id: "t1",
      route_id: "street:0",
      stop_times: [
        { stop_id: "b1", stop_sequence: 1, arrival_time: 7 * H, departure_time: 7 * H },
        { stop_id: "b2", stop_sequence: 2, arrival_time: 7 * H + 600, departure_time: 7 * H + 600 },
      ],
    },
    {
      trip_id: "t2",
      route_id: "rail:M1",
      stop_times: [{ stop_id: "m1", stop_sequence: 1, arrival_time: 7 * H, departure_time: 7 * H }],
    },
  ],
  transfers: [],
  frequency_patterns: [],
};

/** A map that keeps its handlers, with a container the pop-up goes into. */
function fakeMap(zoom = 14) {
  const handlers = new Map<string, Set<(e?: unknown) => void>>();
  const container = document.createElement("div");
  const canvas = document.createElement("canvas");
  canvas.tabIndex = 0;
  container.appendChild(canvas);
  document.body.appendChild(container);
  const map = {
    zoom,
    getZoom: () => map.zoom,
    addControl: vi.fn(),
    removeControl: vi.fn(),
    getBounds: () => ({ getWest: () => 8.4, getEast: () => 8.6, getSouth: () => 47.3, getNorth: () => 47.4 }),
    getCenter: () => ({ toArray: () => [8.5, 47.37] }),
    getContainer: () => container,
    getCanvas: () => canvas,
    project: ([x, y]: [number, number]) => ({ x: (x - 8.4) * 1000, y: (47.4 - y) * 1000 }),
    unproject: ([x, y]: [number, number]) => ({ toArray: () => [8.4 + x / 1000, 47.4 - y / 1000] }),
    on: (e: string, f: (e?: unknown) => void) => handlers.set(e, (handlers.get(e) ?? new Set()).add(f)),
    off: (e: string, f: (e?: unknown) => void) => handlers.get(e)?.delete(f),
    fire: (e: string, arg?: unknown) => handlers.get(e)?.forEach((f) => f(arg)),
    handlers,
    container,
    canvas,
  };
  return map;
}

const layer = (id: string) => overlays.at(-1)!.props.layers.find((l) => l.id === id);
const click = (map: ReturnType<typeof fakeMap>) => act(() => map.fire("click", { point: { x: 100, y: 30 } }));

describe("what a click picks", () => {
  it("opens a vehicle over the station it stands at, and lists several vehicles with the station last", () => {
    const bus = { kind: "vehicle", id: "street:0:0" } as const;
    const train = { kind: "vehicle", id: "rail:0" } as const;
    const station = { kind: "station", id: "st0" } as const;
    expect(clickOutcome([station, bus])).toEqual({ kind: "select", selection: bus });
    // A train's sections are picked one by one: still one train.
    expect(clickOutcome([train, train, train])).toEqual({ kind: "select", selection: train });
    expect(clickOutcome([bus, station, train])).toEqual({ kind: "choose", choices: [bus, train, station] });
    expect(clickOutcome([station])).toEqual({ kind: "select", selection: station });
    expect(clickOutcome([])).toEqual({ kind: "clear" });
    expect(sameSelection(bus, { ...bus })).toBe(true);
    expect(sameSelection(bus, null)).toBe(false);
  });

  it("groups the network's stops into stations as the ridership estimate does", () => {
    const stations = replayStations(TIMETABLE, 600);
    expect(stations).toHaveLength(2);
    const hbf = stations.find((s) => s.name === "Hauptbahnhof")!;
    expect(hbf.stopIds.sort()).toEqual(["b1", "m1"]);
    expect(hbf.modes.sort()).toEqual(["bus", "metro"]);
    // Kept apart when same-name stops must be closer than they are.
    expect(replayStations(TIMETABLE, 50)).toHaveLength(3);
    expect(replayStations(null, 600)).toEqual([]);
  });
});

describe("the replay overlay", () => {
  it("lets a click pick the vehicles and the invisible station points, and rings the chosen one", () => {
    const map = fakeMap();
    const deck = new ReplayDeck(map as unknown as MapLibreMap, REPLAY);
    const heard: unknown[] = [];
    deck.onPick = (hits) => heard.push(hits);
    deck.setStations(replayStations(TIMETABLE, 600));
    deck.setTime(7 * H + 2, visuals);
    expect(layer("replay-dots")!.props.pickable).toBe(true);
    expect(layer("replay-shapes")!.props.pickable).toBe(true);
    const stations = layer("replay-stations")!;
    expect(stations.props.pickable).toBe(true);
    expect((stations.props.data as unknown[]).length).toBe(2);
    expect(stations.props.getFillColor).toEqual([0, 0, 0, 0]);
    expect((layer("replay-selection")!.props.data as unknown[]).length).toBe(0);

    picks = [
      { layer: { id: "replay-dots" }, object: { id: "street:0:0" } },
      { layer: { id: "replay-stations" }, object: { id: "st0" } },
      { layer: { id: "replay-trails" }, object: { id: "street:0:0" } },
    ];
    map.fire("click", { point: { x: 1, y: 2 } });
    expect(heard).toEqual([
      [
        { kind: "vehicle", id: "street:0:0" },
        { kind: "station", id: "st0" },
      ],
    ]);

    // The ring follows the vehicle as the replay moves on.
    const drawn = vi.fn();
    const stop = deck.onDraw(drawn);
    deck.select({ kind: "vehicle", id: "street:0:0" });
    expect((layer("replay-selection")!.props.data as unknown[]).length).toBe(2);
    expect(deck.selectedAt()).toEqual([8.5001, 47.37]);
    deck.setTime(7 * H + 4, visuals);
    expect(deck.selectedAt()).toEqual([8.5002, 47.37]);
    expect(drawn).toHaveBeenCalledTimes(2);
    stop();
    deck.select({ kind: "station", id: "st0" });
    expect(deck.selectedAt()).toEqual(replayStations(TIMETABLE, 600).find((s) => s.id === "st0")!.at);
    deck.select(null);
    expect(deck.selectedAt()).toBeNull();
    expect((layer("replay-selection")!.props.data as unknown[]).length).toBe(0);
    deck.remove();
    expect(map.handlers.get("click")!.size).toBe(0);
  });
});

describe("the pop-up", () => {
  async function player() {
    const map = fakeMap();
    render(
      <ReplayNetwork.Provider value={{ timetable: TIMETABLE, sameNameM: 600 }}>
        <ReplayPlayer load={async () => REPLAY} map={map as unknown as MapLibreMap} visuals={visuals} />
      </ReplayNetwork.Provider>,
    );
    await screen.findByRole("slider");
    // Ready once the pop-ups have handed the network's stations to this replay's overlay: that is the same
    // pass of effects that makes them hear clicks. The player makes its overlay only after the slider shows,
    // so waiting for the slider, or for a stations layer that is still empty, can let a click in too early.
    await waitFor(() =>
      expect((layer("replay-stations")?.props.data as unknown[] | undefined)?.length).toBe(2),
    );
    return map;
  }

  it("opens on a clicked vehicle with its name, and closes with × back to the map", async () => {
    const map = await player();
    picks = [{ layer: { id: "replay-dots" }, object: { id: "street:0:0" } }];
    click(map);
    const card = screen.getByRole("dialog", { name: "Line 2 1" });
    expect(card.textContent).toContain("Vehicle");
    // On the map, beside the vehicle, and the keyboard in it.
    expect(map.container.contains(card)).toBe(true);
    // Placed (and so shown) on the first click, not only after the next frame.
    expect(card.style.visibility).toBe("visible");
    expect(document.activeElement).toBe(card);
    expect((layer("replay-selection")!.props.data as unknown[]).length).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(map.canvas);
    expect((layer("replay-selection")!.props.data as unknown[]).length).toBe(0);
  });

  it("opens a station of the network, and closes with Esc and with a click on empty map", async () => {
    const map = await player();
    const hbf = replayStations(TIMETABLE, 600).find((s) => s.name === "Hauptbahnhof")!;
    picks = [{ layer: { id: "replay-stations" }, object: { id: hbf.id } }];
    click(map);
    expect(screen.getByRole("dialog", { name: "Hauptbahnhof" }).textContent).toContain("Station");
    // An Esc typed in a field of the side panel is not for the pop-up.
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    field.remove();
    screen.getByRole("dialog").focus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    click(map);
    expect(screen.getByRole("dialog")).toBeTruthy();
    picks = [];
    click(map);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks which one when a click lands on several vehicles, then opens the one chosen", async () => {
    const map = await player();
    picks = [
      { layer: { id: "replay-shapes" }, object: { id: "rail:0" } },
      { layer: { id: "replay-dots" }, object: { id: "street:0:0" } },
    ];
    click(map);
    const list = screen.getByRole("dialog", { name: "Which one?" });
    const options = Array.from(list.querySelectorAll("li button")).map((b) => b.textContent);
    expect(options).toEqual(["Metro 1 4Vehicle", "Line 2 1Vehicle"]);
    fireEvent.click(screen.getByRole("button", { name: /Line 2 1/ }));
    expect(screen.getByRole("dialog", { name: "Line 2 1" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Which one?" })).toBeNull();
  });
});
