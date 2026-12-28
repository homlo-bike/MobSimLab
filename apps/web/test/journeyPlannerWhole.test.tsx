import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";

// Tests of the journey planner's whole panel and map, for what journeyPlanner.test.tsx does not go through: the
// alternatives, the day profile's step, the network list, short trips, the service day, the A and B markers, what
// is drawn on the map, and failures.

afterEach(cleanup);

/** The A and B markers as made, with their drag handlers, so a test can drag them. */
const markers: {
  el: HTMLElement;
  at: [number, number];
  draggable: boolean;
  removed: boolean;
  on: Map<string, () => void>;
}[] = [];
vi.mock("maplibre-gl", () => ({
  Marker: class {
    m: (typeof markers)[number];
    constructor({ element, draggable }: { element: HTMLElement; draggable: boolean }) {
      this.m = { el: element, at: [0, 0], draggable, removed: false, on: new Map() };
      markers.push(this.m);
    }
    setLngLat(p: [number, number]) {
      this.m.at = p;
      return this;
    }
    addTo() {
      return this;
    }
    on(t: string, f: () => void) {
      this.m.on.set(t, f);
      return this;
    }
    getLngLat() {
      return { lng: this.m.at[0], lat: this.m.at[1] };
    }
    setDraggable(d: boolean) {
      this.m.draggable = d;
      return this;
    }
    remove() {
      this.m.removed = true;
    }
  },
}));
vi.mock("../src/features/journey-planner/mapLayers", () => ({
  ensureLayers: vi.fn(),
  removeLayers: vi.fn(),
  drawNetwork: vi.fn(),
  drawJourney: vi.fn(),
  drawZones: vi.fn(),
}));
vi.mock("../src/features/railways/engine", () => ({
  loadRailEngine: vi.fn(),
  buildRailView: vi.fn(async () => ({ stations: [] })),
}));
vi.mock("../src/features/journey-planner/rides", async (load) => ({
  ...(await load<typeof import("../src/features/journey-planner/rides")>()),
  trackLayerLines: vi.fn(() => []),
  railLinkLines: vi.fn(() => [
    [
      [10, 50],
      [10.1, 50.05],
    ],
  ]),
}));

import { JourneyPlanner } from "../src/features/journey-planner/JourneyPlanner";
import { offset, type PluginLineInput, type StreetLineInput } from "../src/features/journey-planner/network";
import {
  drawJourney,
  drawNetwork,
  drawZones,
  ensureLayers,
  removeLayers,
} from "../src/features/journey-planner/mapLayers";
import { buildRailView } from "../src/features/railways/engine";
import type {
  Journey,
  LonLat,
  NetworkSummary,
  PlannerEngine,
  PlannerLoader,
  Timetable,
} from "../src/features/journey-planner/types";
import type { Network } from "../src/features/railways/types";
import type { LineView } from "../src/features/street-lines/types";
import type { DemandZone } from "../src/kits/ZoneEditor";
import { exampleCity } from "./fixtures/exampleCity";
import { MessageConsoleProvider, useConsoleEntries } from "../src/shell/messageConsole";

const H = 3600;
const place = (name: string, stop_id?: string) => ({
  name,
  lon: 10,
  lat: 50,
  ...(stop_id ? { stop_id } : {}),
});
const NO_WAIT = {
  walk_s: 0,
  wait_s: 0,
  in_vehicle_s: 0,
  transfer_walk_s: 0,
  transfer_wait_s: 0,
  early_arrival_s: 0,
};

/** A journey on one ride, with the trip id given. */
function rideJourney(time_s: number, trip_id = "lines:m1", total = 900): Journey {
  return {
    query_s: time_s,
    depart_s: time_s,
    leave_s: time_s,
    arrive_s: time_s + total,
    total_s: total,
    door_to_door_s: total,
    rides: 1,
    transfers: 0,
    walk_m: 0,
    breakdown: { ...NO_WAIT, in_vehicle_s: total },
    legs: [
      {
        type: "ride",
        route_id: "R",
        route_short_name: "R1",
        mode: "metro",
        trip_id,
        from: place("Market"),
        to: place("Central"),
        start_s: time_s,
        end_s: time_s + total,
        intermediate_stops: 1,
        guaranteed: false,
      },
    ],
  };
}

/** A journey that drives to a park and ride station and rides on, with one change. */
function parkJourney(time_s: number): Journey {
  return {
    ...rideJourney(time_s, "lines:m1", 1500),
    transfers: 1,
    breakdown: { ...NO_WAIT, in_vehicle_s: 900, park_ride_s: 600 },
    legs: [
      {
        type: "park_ride",
        mode: "car",
        from: place("A"),
        to: place("Westfield", "lines:w"),
        start_s: time_s,
        end_s: time_s + 600,
        distance_m: 5200,
        park_s: 300,
      },
      ...rideJourney(time_s + 600).legs,
    ],
  };
}

function engineOf(
  timetable: Timetable,
  plan: (q: { time_s: number; mode: string }) => unknown,
  over: Partial<PlannerEngine> = {},
  summary: Partial<NetworkSummary> = {},
): PlannerEngine {
  return {
    summary: () => ({
      stops: timetable.stops.length,
      routes: timetable.routes.length,
      trips: timetable.trips.length,
      raptor_routes: 1,
      footpaths: 0,
      first_departure_s: 6 * H,
      last_arrival_s: 22 * H,
      warnings: [],
      ...summary,
    }),
    plan: plan as PlannerEngine["plan"],
    profile: (q) =>
      Array.from({ length: (q.end_s - q.start_s) / q.step_s + 1 }, (_, i) => ({
        time_s: q.start_s + i * q.step_s,
        journey: i % 2 ? null : rideJourney(q.start_s + i * q.step_s),
      })),
    dispose: () => {},
    ...over,
  };
}

/** A map that only takes click handlers, and clicks at a place. */
function fakeMap() {
  const handlers: ((e: { lngLat: { lng: number; lat: number } }) => void)[] = [];
  const map = {
    on: (_: string, f: (typeof handlers)[number]) => handlers.push(f),
    off: (_: string, f: (typeof handlers)[number]) => {
      const i = handlers.indexOf(f);
      if (i >= 0) handlers.splice(i, 1);
    },
    getCanvas: () => null,
  } as unknown as MapLibreMap;
  return {
    map,
    click: ([lng, lat]: readonly [number, number]) => handlers.forEach((f) => f({ lngLat: { lng, lat } })),
  };
}

const A = offset([10, 50], -2600, -300);
const B = offset([10, 50], 300, 1650);

function pickAB(map: ReturnType<typeof fakeMap>) {
  fireEvent.click(screen.getByRole("button", { name: /^A: / }));
  act(() => map.click(A));
  act(() => map.click(B));
}

/** A street line of two stops either way. */
function streetLine(name: string): StreetLineInput {
  const pt = (id: number, lon: number) => ({
    id,
    kind: "end_stop" as const,
    name: `S${id}`,
    lonlat: [lon, 50] as [number, number],
    status: "ok" as const,
    message: null,
    bearing_deg: null,
    bay: null,
  });
  const leg = (index: number, from: number, to: number) => ({
    index,
    from,
    to,
    coords: [],
    length_m: 500,
    time_s: 120,
    direct_m: null,
    status: "ok" as const,
    message: null,
    ways: [],
    crossing_wait_s: 0,
    level_crossings: [],
  });
  const view = {
    points: [pt(1, 10), pt(2, 10.01)],
    legs: [leg(0, 1, 2), leg(1, 2, 1)],
    directions: [
      { direction: 0, stops: [1, 2], legs: [0], length_m: 500, time_s: 120 },
      { direction: 1, stops: [2, 1], legs: [1], length_m: 500, time_s: 120 },
    ],
    station_groups: [],
    depot: null,
    depot_trips: [],
    issues: [],
    length_m: 1000,
    time_s: 240,
    level_crossings: [],
    crossing_wait_s: 0,
  } as unknown as LineView;
  return { name, mode: "bus", color: "#d2392c", view, dwellS: 20, headwayMin: 10, offPeakHeadwayMin: 20 };
}

const FERRY: PluginLineInput = {
  id: "ferry",
  name: "Bay",
  mode: "ferry",
  color: "#0369a1",
  stops: [
    { name: "Pier", lonlat: [10, 50.02] },
    { name: "Island", lonlat: [10.02, 50.03] },
  ],
  directions: [
    [
      { stop: 0, run_s: 0, dwell_s: 60 },
      { stop: 1, run_s: 600, dwell_s: 60 },
    ],
  ],
  headwayS: 1800,
  legPaths: [
    [
      [10, 50.02],
      [10.02, 50.03],
    ],
  ],
};

function zone(id: string, name: string, simulated?: DemandZone["simulated"]): DemandZone {
  return {
    id,
    name,
    color: `#${id}`,
    ring: [
      [9, 49],
      [11, 49],
      [11, 51],
      [9, 51],
    ],
    view: { wait_s: 300, ride_s: 600, ride_s_per_km: 60, ride_fixed_s: 120 } as DemandZone["view"],
    ...(simulated ? { simulated } : {}),
  };
}

describe("JourneyPlanner, whole panel", () => {
  it("shows the alternatives and the chosen one's itinerary, and draws it on the map", async () => {
    const plan = vi.fn((q: { time_s: number }) => ({
      query: q,
      journeys: [rideJourney(q.time_s), parkJourney(q.time_s)],
    }));
    const loader: PlannerLoader = async (tt) => engineOf(tt, plan);
    const map = fakeMap();
    render(<JourneyPlanner map={map.map} loadPlanner={loader} railLines={exampleCity([10, 50])} />);
    pickAB(map);
    await waitFor(() => expect(screen.getByTestId("total").textContent).toBe("15 min"));
    const tabs = within(screen.getByRole("tablist", { name: "Alternatives" })).getAllByRole("tab");
    expect(tabs.map((t) => [t.textContent, t.getAttribute("aria-selected")])).toEqual([
      ["15 min · 0 changes", "true"],
      ["25 min · 1 change", "false"],
    ]);
    expect(screen.getByRole("list", { name: "Itinerary" }).textContent).toContain(
      "Market → Central · 15 min, 1 stop",
    );
    await waitFor(() => expect(vi.mocked(drawJourney).mock.lastCall![1]).toMatchObject({ total_s: 900 }));

    fireEvent.click(tabs[1]!);
    expect(screen.getByTestId("total").textContent).toBe("25 min");
    const steps = within(screen.getByRole("list", { name: "Itinerary" })).getAllByRole("listitem");
    expect(steps[0]!.textContent).toBe("08:00Drive 5.2 km → Westfield · 5 min, park 5 min");
    // The park and ride part shows in the split only when the journey has one.
    expect(screen.getByRole("img", { name: /time split/i }).children).toHaveLength(2);
    await waitFor(() => expect(vi.mocked(drawJourney).mock.lastCall![1]).toMatchObject({ total_s: 1500 }));
    // The journey's park leg is drawn along its route when there is one; none here.
    const paths = vi.mocked(drawJourney).mock.lastCall![2];
    expect(paths!.park!(parkJourney(0).legs[0] as never)).toBeUndefined();

    // A new plan (another time) shows its first journey again.
    fireEvent.change(screen.getByLabelText("Time of day"), { target: { value: "09:00" } });
    await waitFor(() => expect(plan).toHaveBeenLastCalledWith(expect.objectContaining({ time_s: 9 * 3600 })));
    await waitFor(() => expect(screen.getByTestId("total").textContent).toBe("15 min"));
    expect(
      within(screen.getByRole("tablist", { name: "Alternatives" }))
        .getAllByRole("tab")
        .map((t) => t.getAttribute("aria-selected")),
    ).toEqual(["true", "false"]);
  });

  it("says when no journey is found after or before the time asked", async () => {
    const loader: PlannerLoader = async (tt) => engineOf(tt, (q) => ({ query: q, journeys: [] }));
    const map = fakeMap();
    render(<JourneyPlanner map={map.map} loadPlanner={loader} railLines={exampleCity([10, 50])} />);
    expect(screen.getByText("Pick A and B on the map to see how long the journey takes.")).toBeTruthy();
    pickAB(map);
    expect(await screen.findByText(/no service after this time/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Arrive by" }));
    expect(await screen.findByText(/no service before this time/)).toBeTruthy();
  });

  it("asks the day profile at the step chosen and lists journeys and gaps in its table", async () => {
    const profile = vi.fn((q: { start_s: number; end_s: number; step_s: number }) =>
      Array.from({ length: (q.end_s - q.start_s) / q.step_s + 1 }, (_, i) => ({
        time_s: q.start_s + i * q.step_s,
        journey: i % 2 ? null : rideJourney(q.start_s + i * q.step_s, "lines:m1", 600 + 60 * (i % 5)),
      })),
    );
    const loader: PlannerLoader = async (tt) =>
      engineOf(tt, (q) => ({ query: q, journeys: [rideJourney(q.time_s)] }), {
        profile: profile as unknown as PlannerEngine["profile"],
      });
    const map = fakeMap();
    render(<JourneyPlanner map={map.map} loadPlanner={loader} railLines={exampleCity([10, 50])} />);
    pickAB(map);
    await waitFor(() => expect(profile).toHaveBeenCalledWith(expect.objectContaining({ step_s: 600 })));
    expect(profile).toHaveBeenLastCalledWith(expect.objectContaining({ start_s: 4 * H, end_s: 25 * H }));
    fireEvent.change(screen.getByRole("combobox", { name: "Profile step" }), { target: { value: "60" } });
    await waitFor(() => expect(profile).toHaveBeenLastCalledWith(expect.objectContaining({ step_s: 3600 })));
    // Fastest, median and slowest of the journeys through the day.
    const day = screen.getByRole("region", { name: "Through the day" });
    expect(within(day).getByText("best 10 · median 12 · worst 14")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show as table" }));
    const rows = within(day).getAllByRole("row");
    expect(rows).toHaveLength(1 + 22);
    expect(rows[1]!.textContent).toBe("04:0010 min0 s0 s10 min0 s0");
    expect(rows[2]!.textContent).toBe("05:00no journey");
    fireEvent.click(screen.getByRole("button", { name: "Hide table" }));
    expect(within(day).queryAllByRole("row")).toHaveLength(0);
  });

  it("lists the network's lines and zones, and leaves out those turned off", async () => {
    const calls: Timetable[] = [];
    const loader: PlannerLoader = async (tt) => {
      calls.push(tt);
      return engineOf(
        tt,
        (q) => ({ query: q, journeys: [] }),
        {},
        { joined_by_name: 2, warnings: ["w1", "w2", "w3", "w4"] },
      );
    };
    vi.mocked(drawZones).mockClear();
    render(
      <JourneyPlanner
        map={fakeMap().map}
        loadPlanner={loader}
        streetLines={[streetLine("7")]}
        pluginLines={[FERRY]}
        demandZones={[zone("z1", "North"), zone("z2", "South", { wait_s: 240, ride_s: 480 })]}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("network-summary")).toBeTruthy());
    expect(screen.getByTestId("network-summary").textContent).toBe(
      "4 stops · 2 lines · 0 trips · service 06:00–22:00 · 2 joined by name",
    );
    // At most three warnings.
    expect(screen.getByText("w3")).toBeTruthy();
    expect(screen.queryByText("w4")).toBeNull();
    expect(screen.getByLabelText("Street line “7” (every 20 min, peak every 10 min)")).toBeTruthy();
    expect(screen.getByLabelText("Ferry “Bay” (every 30 min)")).toBeTruthy();
    expect(screen.getByLabelText("On-demand bus “North” (wait about 5 min, ride about 10 min)")).toBeTruthy();
    expect(screen.getByLabelText("On-demand bus “South” (simulated wait 4 min, ride 8 min)")).toBeTruthy();
    expect(vi.mocked(drawZones).mock.lastCall![1].map((z) => z.color)).toEqual(["#z1", "#z2"]);

    // Off: the zone is not drawn, the ferry and the street line are left out of the timetable.
    fireEvent.click(screen.getByLabelText(/On-demand bus “North”/));
    expect(vi.mocked(drawZones).mock.lastCall![1].map((z) => z.color)).toEqual(["#z2"]);
    fireEvent.click(screen.getByLabelText(/Ferry “Bay”/));
    await waitFor(() => expect(calls.at(-1)!.stops.every((s) => s.stop_id.startsWith("s0:"))).toBe(true));
    fireEvent.click(screen.getByLabelText(/Street line “7”/));
    expect(
      await screen.findByText(
        "No timetable yet: draw a street line, or run the rail lines in Sim Lab. They connect at stations with the same name.",
      ),
    ).toBeTruthy();
    // On again.
    fireEvent.click(screen.getByLabelText(/Street line “7”/));
    await waitFor(() => expect(screen.getByTestId("network-summary")).toBeTruthy());
    expect(calls.at(-1)!.stops.every((s) => s.stop_id.startsWith("s0:"))).toBe(true);
  });

  it("says where a trip that ends short of its line's end really ends", async () => {
    const st = (stop_id: string, t: number) => ({
      stop_id,
      stop_sequence: t,
      arrival_time: 8 * H + t * 300,
      departure_time: 8 * H + t * 300,
    });
    const tt: Timetable = {
      stops: ["a", "b", "c"].map((id, i) => ({
        stop_id: id,
        stop_name: id.toUpperCase(),
        stop_lat: 50,
        stop_lon: 10 + i * 0.01,
      })),
      routes: [{ route_id: "R", route_short_name: "R1", mode: "metro" }],
      trips: [
        { trip_id: "t1", route_id: "R", stop_times: [st("a", 0), st("b", 1), st("c", 2)] },
        { trip_id: "t2", route_id: "R", stop_times: [st("a", 1), st("b", 2), st("c", 3)] },
        { trip_id: "t3", route_id: "R", stop_times: [st("a", 2), st("b", 3)] },
      ],
      transfers: [],
      frequency_patterns: [],
    } as unknown as Timetable;
    const loader: PlannerLoader = async (t) =>
      engineOf(t, (q) => ({ query: q, journeys: [rideJourney(q.time_s, "lines:t3")] }));
    const map = fakeMap();
    render(<JourneyPlanner map={map.map} loadPlanner={loader} railLines={tt} />);
    pickAB(map);
    expect(await screen.findByText("(short trip: ends at B)")).toBeTruthy();
    expect(screen.getByLabelText("Rail: R1 · 3 trips")).toBeTruthy();
  });

  it("takes the service day from its field, and says Weekday without one", async () => {
    const loader: PlannerLoader = async (tt) => engineOf(tt, (q) => ({ query: q, journeys: [] }));
    const onChange = vi.fn();
    const { rerender } = render(
      <JourneyPlanner
        map={fakeMap().map}
        loadPlanner={loader}
        railLines={exampleCity([10, 50])}
        serviceDay={{ date: "2030-03-04", min: "2030-01-01", max: "2039-12-31", onChange }}
      />,
    );
    const day = screen.getByLabelText("Day") as HTMLInputElement;
    expect([day.value, day.min, day.max]).toEqual(["2030-03-04", "2030-01-01", "2039-12-31"]);
    fireEvent.change(day, { target: { value: "2031-06-07" } });
    expect(onChange).toHaveBeenCalledWith("2031-06-07");
    expect(screen.queryByText("Weekday")).toBeNull();
    rerender(<JourneyPlanner map={fakeMap().map} loadPlanner={loader} railLines={exampleCity([10, 50])} />);
    expect(screen.getByText("Weekday")).toBeTruthy();
  });

  it("puts draggable A and B markers on the map, locked once both are set, and removes them", async () => {
    markers.length = 0;
    const loader: PlannerLoader = async (tt) => engineOf(tt, (q) => ({ query: q, journeys: [] }));
    const map = fakeMap();
    const { unmount } = render(
      <JourneyPlanner map={map.map} loadPlanner={loader} railLines={exampleCity([10, 50])} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^A: / }));
    act(() => map.click(A));
    expect(markers).toHaveLength(1);
    const a = markers[0]!;
    expect([a.el.textContent, a.el.getAttribute("aria-label"), a.draggable]).toEqual(["A", "Point A", true]);
    expect(a.at).toEqual(A);
    // Dragged: A is where it was dropped.
    a.at = [10.0123, 50.0045];
    act(() => a.on.get("dragend")!());
    expect(screen.getByRole("button", { name: /^A: / }).getAttribute("aria-label")).toMatch(
      /50\.0045, 10\.0123|Near /,
    );
    act(() => map.click(B));
    expect(markers).toHaveLength(2);
    expect(markers.map((m) => [m.el.textContent, m.draggable])).toEqual([
      ["A", false],
      ["B", false],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(markers.every((m) => m.removed)).toBe(true);
    act(() => map.click(A));
    expect(markers).toHaveLength(3);
    unmount();
    expect(markers[2]!.removed).toBe(true);
  });

  it("draws the network along the railway's tracks and the ferry's legs, and removes its layers on leaving", async () => {
    const loader: PlannerLoader = async (tt) => engineOf(tt, (q) => ({ query: q, journeys: [] }));
    const map = fakeMap();
    const railway = { tracks: [{ id: "t1" }] } as unknown as Network;
    const loadRail = vi.fn();
    vi.mocked(drawNetwork).mockClear();
    const { unmount } = render(
      <JourneyPlanner
        map={map.map}
        loadPlanner={loader}
        railLines={exampleCity([10, 50])}
        railway={railway}
        loadRail={loadRail}
        pluginLines={[FERRY]}
        streetLines={[streetLine("7")]}
      />,
    );
    expect(ensureLayers).toHaveBeenCalledWith(map.map);
    await waitFor(() => expect(vi.mocked(drawNetwork).mock.lastCall![2]!.tracks).toHaveLength(1));
    expect(buildRailView).toHaveBeenCalledWith(railway, loadRail);
    const [, timetable, sources] = vi.mocked(drawNetwork).mock.lastCall!;
    expect(timetable.routes.length).toBeGreaterThan(2);
    expect([...sources!.street!.keys()]).toEqual(["s0:street-7"]);
    expect([...sources!.plugin!.keys()]).toEqual(["plugin:ferry"]);
    // Rail lines off: the railway's tracks are not needed.
    fireEvent.click(screen.getByLabelText(/^Rail: /));
    await waitFor(() => expect(vi.mocked(drawNetwork).mock.lastCall![2]!.tracks).toHaveLength(0));
    unmount();
    expect(removeLayers).toHaveBeenCalledWith(map.map);
  });

  it("says so when the planner does not load, or a plan fails", async () => {
    const seen: string[] = [];
    function Errors() {
      for (const e of useConsoleEntries())
        if (e.kind === "error" && !seen.includes(e.text)) seen.push(e.text);
      return null;
    }
    const map = fakeMap();
    const { unmount } = render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <Errors />
        <JourneyPlanner
          map={map.map}
          loadPlanner={() => Promise.reject(new Error("no wasm"))}
          railLines={exampleCity([10, 50])}
        />
      </MessageConsoleProvider>,
    );
    await waitFor(() => expect(seen).toContain("Planner failed: no wasm"));
    unmount();
    seen.length = 0;
    const loader: PlannerLoader = async (tt) =>
      engineOf(tt, () => {
        throw new Error("plan broke");
      });
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <Errors />
        <JourneyPlanner map={map.map} loadPlanner={loader} railLines={exampleCity([10, 50])} />
      </MessageConsoleProvider>,
    );
    pickAB(map);
    await waitFor(() => expect(seen).toContain("plan broke"));
  });

  it("starts on foot when no park and ride station is in reach, or the streets do not load", async () => {
    const loader: PlannerLoader = async (tt) =>
      engineOf(tt, (q) => ({ query: q, journeys: [] }), {
        planWithWalks: ((q: { time_s: number }) => ({ query: q, journeys: [] })) as never,
      });
    const map = fakeMap();
    render(
      <JourneyPlanner
        map={map.map}
        loadPlanner={loader}
        railLines={exampleCity([10, 50])}
        loadWalk={() => Promise.reject(new Error("no streets"))}
        fetchWalkTiles={async () => "<osm/>"}
      />,
    );
    fireEvent.change(screen.getByLabelText("To first station"), { target: { value: "car" } });
    pickAB(map);
    expect(
      await screen.findByText(
        /No station marked park and ride \(Schematic tab\) within \d+(\.\d)? km of A by road, so the journey starts on foot\./,
      ),
    ).toBeTruthy();
    cleanup();

    // With a park and ride station in reach, but streets that do not load.
    const city = exampleCity([10, 50]);
    const westfield = city.stops.find((s) => s.stop_name === "Westfield")!;
    const lonlat: LonLat = [westfield.stop_lon, westfield.stop_lat];
    const stationNet = {
      stations: [
        {
          key: "W",
          name: "Westfield",
          lonlat,
          parts: [
            {
              id: "rail:w",
              source: "rail" as const,
              mode: "regional_rail",
              platforms: 1,
              level: null,
              features: [] as never,
              lonlat,
            },
          ],
        },
      ],
      lines: [],
    };
    render(
      <JourneyPlanner
        map={map.map}
        loadPlanner={loader}
        railLines={city}
        loadWalk={() => Promise.reject(new Error("no streets"))}
        fetchWalkTiles={async () => "<osm/>"}
        stationNet={stationNet}
        schematic={{ pins: {}, labels: {}, statuses: { W: ["park_and_ride"] } }}
      />,
    );
    fireEvent.change(screen.getByLabelText("To first station"), { target: { value: "car" } });
    pickAB(map);
    expect(
      await screen.findByText(
        "The streets to the stations could not be loaded, so the journey starts on foot.",
      ),
    ).toBeTruthy();
  });
});

describe("JourneyPlanner, what later moves must keep", () => {
  it("turns a ferry, a cable car and an on-demand zone back on", async () => {
    const calls: Timetable[] = [];
    const loader: PlannerLoader = async (tt) => {
      calls.push(tt);
      return engineOf(tt, (q) => ({ query: q, journeys: [] }));
    };
    vi.mocked(drawZones).mockClear();
    const cable: PluginLineInput = {
      ...FERRY,
      id: "cable-car",
      name: "Qasioun",
      mode: "cable_car",
      headwayS: 90,
    };
    render(
      <JourneyPlanner
        map={fakeMap().map}
        loadPlanner={loader}
        railLines={exampleCity([10, 50])}
        pluginLines={[FERRY, cable]}
        demandZones={[zone("z1", "North")]}
      />,
    );
    // Under two minutes, the headway is in seconds.
    expect(screen.getByLabelText("Cable car “Qasioun” (every 90 s)")).toBeTruthy();
    const plugin = () => calls.at(-1)!.stops.filter((s) => s.stop_id.startsWith("plugin:")).length;
    await waitFor(() => expect(plugin()).toBe(4));

    fireEvent.click(screen.getByLabelText(/Ferry “Bay”/));
    await waitFor(() => expect(plugin()).toBe(2));
    fireEvent.click(screen.getByLabelText(/Ferry “Bay”/));
    await waitFor(() => expect(plugin()).toBe(4));
    expect((screen.getByLabelText(/Ferry “Bay”/) as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByLabelText(/On-demand bus “North”/));
    expect(vi.mocked(drawZones).mock.lastCall![1]).toHaveLength(0);
    fireEvent.click(screen.getByLabelText(/On-demand bus “North”/));
    expect(vi.mocked(drawZones).mock.lastCall![1]).toHaveLength(1);
    expect((screen.getByLabelText(/On-demand bus “North”/) as HTMLInputElement).checked).toBe(true);
  });

  it("gives the median of an even number of journeys, and no day profile when it fails", async () => {
    let fail = false;
    const profile = vi.fn((q: { start_s: number; end_s: number; step_s: number }) => {
      if (fail) return Promise.reject(new Error("profile broke"));
      // Four journeys through the day: 10, 12, 14 and 20 min.
      return [600, 720, 840, 1200].map((total, i) => ({
        time_s: q.start_s + i * q.step_s,
        journey: rideJourney(q.start_s + i * q.step_s, "lines:m1", total),
      }));
    });
    const loader: PlannerLoader = async (tt) =>
      engineOf(tt, (q) => ({ query: q, journeys: [rideJourney(q.time_s)] }), {
        profile: profile as unknown as PlannerEngine["profile"],
      });
    const map = fakeMap();
    render(<JourneyPlanner map={map.map} loadPlanner={loader} railLines={exampleCity([10, 50])} />);
    pickAB(map);
    expect(await screen.findByText("best 10 · median 13 · worst 20")).toBeTruthy();
    fail = true;
    fireEvent.change(screen.getByRole("combobox", { name: "Profile step" }), { target: { value: "30" } });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Through the day" })).toBeNull());
    expect(screen.getByTestId("total").textContent).toBe("15 min");
  });

  it("stops drawing rides along the railway's tracks when they cannot be built again", async () => {
    vi.mocked(drawNetwork).mockClear();
    const loader: PlannerLoader = async (tt) => engineOf(tt, (q) => ({ query: q, journeys: [] }));
    const props = {
      map: fakeMap().map,
      loadPlanner: loader,
      railLines: exampleCity([10, 50]),
      loadRail: vi.fn(),
    };
    const { rerender } = render(
      <JourneyPlanner {...props} railway={{ tracks: [{ id: "t1" }] } as unknown as Network} />,
    );
    await waitFor(() => expect(vi.mocked(drawNetwork).mock.lastCall![2]!.tracks).toHaveLength(1));
    // The railway changes and its tracks fail to build: rides are no longer drawn along the old ones.
    vi.mocked(buildRailView).mockRejectedValueOnce(new Error("no rail engine"));
    rerender(<JourneyPlanner {...props} railway={{ tracks: [{ id: "t2" }] } as unknown as Network} />);
    await waitFor(() => expect(vi.mocked(drawNetwork).mock.lastCall![2]!.tracks).toHaveLength(0));
  });
});
