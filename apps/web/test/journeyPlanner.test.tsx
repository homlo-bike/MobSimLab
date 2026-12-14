import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

vi.mock("maplibre-gl", () => ({
  Marker: class {
    setLngLat() {
      return this;
    }
    addTo() {
      return this;
    }
    on() {
      return this;
    }
    getLngLat() {
      return { lng: 0, lat: 0 };
    }
    setDraggable() {
      return this;
    }
    remove() {}
  },
}));
vi.mock("../src/features/journey-planner/mapLayers", () => ({
  ensureLayers: vi.fn(),
  removeLayers: vi.fn(),
  drawNetwork: vi.fn(),
  drawJourney: vi.fn(),
  drawZones: vi.fn(),
}));

import { clock, duration, parseClock } from "../src/features/journey-planner/format";
import { JourneyPlanner } from "../src/features/journey-planner/JourneyPlanner";
import {
  DEFAULT_SERVICE_DAY,
  offset,
  servicePeriods,
  streetLineTimetable,
} from "../src/features/journey-planner/network";
import { drawJourney } from "../src/features/journey-planner/mapLayers";
import type {
  Journey,
  Leg,
  LonLat,
  PlannerEngine,
  PlannerLoader,
  RoutedWalks,
  Settings,
  Timetable,
} from "../src/features/journey-planner/types";
import type { WalkEngine } from "../src/features/walk/types";
import type { LineView } from "../src/features/street-lines/types";
import { exampleCity } from "./fixtures/exampleCity";
import { MessageConsoleProvider, useConsoleEntries } from "../src/shell/messageConsole";

const H = 3600;

describe("journey planner helpers", () => {
  it("formats and parses clock times and durations", () => {
    expect(clock(8 * H + 5 * 60)).toBe("08:05");
    expect(clock(24 * H + 15 * 60)).toBe("00:15");
    expect(parseClock("7:30")).toBe(7 * H + 30 * 60);
    expect(parseClock("25:00")).toBeNull();
    expect(duration(40)).toBe("40 s");
    expect(duration(12 * 60)).toBe("12 min");
    expect(duration(65 * 60)).toBe("1 h 05 min");
  });

  it("splits the service day into off-peak, peak and no service", () => {
    const p = servicePeriods(DEFAULT_SERVICE_DAY, 300, 600);
    expect(p.map((x) => [x.kind, x.start_time / H])).toEqual([
      ["off_peak", 5],
      ["peak", 7],
      ["off_peak", 9],
      ["peak", 16],
      ["off_peak", 19],
    ]);
    expect(p[1]!.headway_secs).toBe(300);
    expect(p[4]!.end_time).toBe(24.5 * H + 1);
  });

  it("builds the test city with both directions and a timed connection", () => {
    const tt = exampleCity([10, 50]);
    expect(tt.routes.map((r) => r.route_id)).toEqual(["M1", "T2", "3", "R5"]);
    expect(tt.frequency_patterns).toHaveLength(8);
    expect(new Set(tt.stops.map((s) => s.stop_id)).size).toBe(tt.stops.length);
    expect(tt.transfers.some((t) => t.transfer_type === 1)).toBe(true);
    const central = tt.stops.filter((s) => s.parent_station === "central");
    expect(central.map((s) => s.platform_code).sort()).toEqual(["3", "M", "T"]);
  });

  it("turns a street line into one pattern per direction", () => {
    const pt = (id: number, kind: "stop" | "end_stop" | "via", lon: number) => ({
      id,
      seq: id - 1,
      kind,
      name: `S${id}`,
      lonlat: [lon, 50] as [number, number],
      status: "ok" as const,
      message: null,
      bearing_deg: null,
      bay: null,
    });
    const leg = (index: number, from: number, to: number, time_s: number) => ({
      index,
      from,
      to,
      coords: [],
      length_m: 100,
      time_s,
      direct_m: null,
      status: "ok" as const,
      message: null,
      ways: [],
      crossing_wait_s: 0,
      level_crossings: [],
    });
    const view: LineView = {
      points: [pt(1, "end_stop", 7), pt(2, "via", 7.001), pt(3, "stop", 7.002), pt(4, "end_stop", 7.003)],
      legs: [leg(0, 1, 2, 30), leg(1, 2, 3, 40), leg(2, 3, 4, 50), leg(3, 4, 1, 100)],
      directions: [
        { direction: 0, stops: [1, 3, 4], legs: [0, 1, 2], length_m: 300, time_s: 120 },
        { direction: 1, stops: [4, 1], legs: [3], length_m: 100, time_s: 100 },
      ],
      station_groups: [],
      depot: null,
      depot_trips: [],
      issues: [],
      length_m: 400,
      time_s: 220,
      level_crossings: [],
      crossing_wait_s: 0,
    };
    const tt = streetLineTimetable({
      name: "7",
      mode: "bus",
      color: "#d2392c",
      view,
      dwellS: 20,
      headwayMin: 12,
    })!;
    expect(tt.stops).toHaveLength(3);
    const [d0, d1] = tt.frequency_patterns;
    expect(d0!.stops.map((s) => [s.stop_id, s.run_time])).toEqual([
      ["street-7:1", 0],
      ["street-7:3", 70],
      ["street-7:4", 50],
    ]);
    expect(d1!.stops.map((s) => s.run_time)).toEqual([0, 100]);
    expect(d0!.periods.find((p) => p.kind === "peak")!.headway_secs).toBe(360);
    expect(tt.routes[0]!.route_color).toBe("d2392c");

    // A line with its own first and last departure and peak and off-peak headways runs as set.
    const own = streetLineTimetable({
      name: "7",
      mode: "bus",
      color: "#d2392c",
      view,
      dwellS: 20,
      headwayMin: 8,
      offPeakHeadwayMin: 15,
      firstMin: 6 * 60,
      lastMin: 22 * 60,
    })!;
    const periods = own.frequency_patterns[0]!.periods;
    expect(periods[0]).toMatchObject({ start_time: 6 * 3600, kind: "off_peak", headway_secs: 900 });
    expect(periods.find((p) => p.kind === "peak")!.headway_secs).toBe(480);
    expect(periods.at(-1)!.end_time).toBe(22 * 3600 + 1);
  });
});

function journey(time_s: number): Journey {
  const b = {
    walk_s: 300,
    wait_s: 120,
    in_vehicle_s: 600,
    transfer_walk_s: 60,
    transfer_wait_s: 180,
    early_arrival_s: 0,
  };
  const total = 1260;
  const place = (name: string) => ({ name, lon: 10, lat: 50 });
  return {
    query_s: time_s,
    depart_s: time_s,
    leave_s: time_s + 120,
    arrive_s: time_s + total,
    total_s: total,
    door_to_door_s: total - 120,
    rides: 2,
    transfers: 1,
    walk_m: 500,
    breakdown: b,
    legs: [
      {
        type: "walk",
        kind: "access",
        from: place("A"),
        to: place("Market"),
        start_s: time_s,
        end_s: time_s + 150,
        distance_m: 250,
      },
      { type: "wait", kind: "initial", at: place("Market"), start_s: time_s + 150, end_s: time_s + 270 },
      {
        type: "ride",
        route_id: "M1",
        route_short_name: "M1",
        mode: "metro",
        route_color: "1d4ed8",
        trip_id: "m1",
        from: place("Market"),
        to: place("Central"),
        start_s: time_s + 270,
        end_s: time_s + 570,
        intermediate_stops: 0,
        guaranteed: false,
      },
      {
        type: "walk",
        kind: "transfer",
        from: place("Central"),
        to: { ...place("Central"), platform_code: "T" },
        start_s: time_s + 570,
        end_s: time_s + 630,
        distance_m: 52,
      },
      { type: "wait", kind: "transfer", at: place("Central"), start_s: time_s + 630, end_s: time_s + 810 },
      {
        type: "ride",
        route_id: "T2",
        route_short_name: "T2",
        mode: "tram",
        trip_id: "t2",
        from: place("Central"),
        to: place("Hilltop"),
        start_s: time_s + 810,
        end_s: time_s + 1110,
        intermediate_stops: 2,
        guaranteed: true,
      },
      {
        type: "walk",
        kind: "egress",
        from: place("Hilltop"),
        to: place("B"),
        start_s: time_s + 1110,
        end_s: time_s + 1260,
        distance_m: 250,
      },
    ],
  };
}

function fakeLoader() {
  const calls: { timetable: Timetable; settings?: Partial<Settings> }[] = [];
  const plan = vi.fn((q: { time_s: number }) => ({ query: q, journeys: [journey(q.time_s)] }));
  const loader: PlannerLoader = async (timetable, settings) => {
    calls.push({ timetable, settings });
    const e: PlannerEngine = {
      summary: () => ({
        stops: timetable.stops.length,
        routes: timetable.routes.length,
        trips: 100,
        raptor_routes: 8,
        footpaths: 10,
        first_departure_s: 5 * H,
        last_arrival_s: 25 * H,
        warnings: [],
      }),
      plan: plan as unknown as PlannerEngine["plan"],
      profile: (q) =>
        Array.from({ length: (q.end_s - q.start_s) / q.step_s + 1 }, (_, i) => ({
          time_s: q.start_s + i * q.step_s,
          journey: journey(q.start_s + i * q.step_s),
        })),
      dispose: () => {},
    };
    return e;
  };
  return { loader, calls, plan };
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

const RAIL_JSON = JSON.stringify({
  stops: [
    {
      stop_id: "p1.0.l",
      stop_name: "Central",
      stop_lat: 50.0,
      stop_lon: 10.0,
      parent_station: "group:central",
    },
    {
      stop_id: "p2.0.l",
      stop_name: "Airport",
      stop_lat: 50.05,
      stop_lon: 10.1,
      parent_station: "group:airport",
    },
  ],
  routes: [{ route_id: "S1", route_short_name: "S1", mode: "regional_rail" }],
  trips: [
    {
      trip_id: "S1-0-000",
      route_id: "S1",
      stop_times: [
        { stop_id: "p1.0.l", stop_sequence: 1, arrival_time: 21600, departure_time: 21600, drop_off_type: 1 },
        { stop_id: "p2.0.l", stop_sequence: 2, arrival_time: 22200, departure_time: 22200, pickup_type: 1 },
      ],
    },
  ],
});

describe("JourneyPlanner panel", () => {
  it("plans A to B on the published lines and shows the time split and the day profile", async () => {
    const { loader, calls, plan } = fakeLoader();
    const map = fakeMap();
    render(<JourneyPlanner map={map.map} loadPlanner={loader} railLines={exampleCity([10, 50])} />);
    fireEvent.click(screen.getByRole("button", { name: /^A: / }));
    act(() => map.click(offset([10, 50], -2600, -300)));
    act(() => map.click(offset([10, 50], 300, 1650)));
    await waitFor(() => expect(screen.getByTestId("total").textContent).toBe("21 min"));
    expect(calls[0]!.timetable.routes).toHaveLength(4);
    expect(screen.getByTestId("network-summary").textContent).toContain("4 lines");
    expect(
      screen.getByText("Leave at 08:02 and you won't wait at the stop: 19 min door to door."),
    ).toBeTruthy();
    expect(screen.getByRole("list", { name: "Itinerary" }).textContent).toContain(
      "Change to platform T · 1 min walk, 3 min wait",
    );
    expect(screen.getByText("(timed connection)")).toBeTruthy();
    expect(screen.getByText("On board")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^A: Near / })).toBeTruthy();

    // Arrive-by asks the engine with that mode.
    fireEvent.click(screen.getByRole("radio", { name: "Arrive by" }));
    await waitFor(() =>
      expect(plan).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "arrive_by", time_s: 8 * H })),
    );

    // Clicking a bar of the profile asks that time.
    fireEvent.click(screen.getByTestId(`profile-bar-${10 * H}`));
    expect((screen.getByLabelText("Time of day") as HTMLInputElement).value).toBe("10:00");
    fireEvent.click(screen.getByRole("button", { name: "Show as table" }));
    expect(screen.getAllByRole("row").length).toBeGreaterThan(100);
  });

  it("keeps A and B once both are chosen, until they are cleared", async () => {
    const { loader } = fakeLoader();
    const map = fakeMap();
    render(<JourneyPlanner map={map.map} loadPlanner={loader} railLines={exampleCity([10, 50])} />);
    fireEvent.click(screen.getByRole("button", { name: /^A: / }));
    act(() => map.click(offset([10, 50], -2600, -300)));
    act(() => map.click(offset([10, 50], 300, 1650)));
    await waitFor(() => expect(screen.getByTestId("total").textContent).toBe("21 min"));
    const a = screen.getByRole("button", { name: /^A: / });
    const b = screen.getByRole("button", { name: /^B: / });
    const before = [a.getAttribute("aria-label"), b.getAttribute("aria-label")];
    // Both chosen: the buttons are off and another map click changes nothing.
    expect((a as HTMLButtonElement).disabled).toBe(true);
    expect((b as HTMLButtonElement).disabled).toBe(true);
    act(() => map.click(offset([10, 50], 0, 0)));
    expect([a.getAttribute("aria-label"), b.getAttribute("aria-label")]).toEqual(before);
    // Clear starts over with A.
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("button", { name: "A: Click the map…" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "B: Pick on the map" })).toBeTruthy();
    // Pressing A again while it waits for its click keeps it waiting, so the next map click sets it.
    fireEvent.click(screen.getByRole("button", { name: "A: Click the map…" }));
    expect(screen.getByRole("button", { name: "A: Click the map…" })).toBeTruthy();
    act(() => map.click(offset([10, 50], -2600, -300)));
    expect(screen.getByRole("button", { name: "B: Click the map…" })).toBeTruthy();
    // The same for B, which waits by itself once A is set.
    fireEvent.click(screen.getByRole("button", { name: "B: Click the map…" }));
    act(() => map.click(offset([10, 50], 300, 1650)));
    await waitFor(() => expect(screen.getByTestId("total").textContent).toBe("21 min"));
  });

  it("says when the answer is a walk all the way", async () => {
    const { loader, plan } = fakeLoader();
    plan.mockImplementation((q: { time_s: number }) => ({
      query: q,
      walk_only: true,
      journeys: [
        {
          ...journey(q.time_s),
          total_s: 7500,
          legs: [
            {
              type: "walk" as const,
              kind: "direct" as const,
              from: { name: "A", lon: 10, lat: 50 },
              to: { name: "B", lon: 10.1, lat: 50 },
              start_s: q.time_s,
              end_s: q.time_s + 7500,
              distance_m: 9300,
            },
          ],
        },
      ],
    }));
    const map = fakeMap();
    render(<JourneyPlanner map={map.map} loadPlanner={loader} railLines={exampleCity([10, 50])} />);
    fireEvent.click(screen.getByRole("button", { name: /^A: / }));
    act(() => map.click(offset([10, 50], -2600, -300)));
    act(() => map.click(offset([10, 50], 300, 1650)));
    expect(
      await screen.findByText(/No journey by public transport: A or B is more than 1000 m from a stop/),
    ).toBeTruthy();
  });

  it("asks no engine that has ended while the timetable is compiled again", async () => {
    // Damascus retest, 14 Dec: "the journey planner stopped" three times while the planner compiled again.
    const ended = new Set<number>();
    const compiles: (() => void)[] = [];
    let made = 0;
    const loader: PlannerLoader = async (timetable) => {
      const n = made++;
      // The second compile waits until the test lets it finish.
      if (n > 0) await new Promise<void>((r) => compiles.push(r));
      return {
        summary: () => ({
          stops: timetable.stops.length,
          routes: timetable.routes.length,
          trips: 100,
          raptor_routes: 8,
          footpaths: 10,
          first_departure_s: 5 * H,
          last_arrival_s: 25 * H,
          warnings: [],
        }),
        plan: (q) => {
          if (ended.has(n)) throw new Error("the journey planner stopped");
          return { query: q, journeys: [journey(q.time_s)] } as unknown as ReturnType<PlannerEngine["plan"]>;
        },
        profile: () => [],
        dispose: () => ended.add(n),
      };
    };
    const map = fakeMap();
    const seen: string[] = [];
    function Errors() {
      for (const e of useConsoleEntries()) if (e.kind === "error") seen.push(e.text);
      return null;
    }
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <Errors />
        <JourneyPlanner map={map.map} loadPlanner={loader} railLines={exampleCity([10, 50])} />
      </MessageConsoleProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^A: / }));
    act(() => map.click(offset([10, 50], -2600, -300)));
    act(() => map.click(offset([10, 50], 300, 1650)));
    await waitFor(() => expect(screen.getByTestId("total").textContent).toBe("21 min"));
    // Step-free compiles again; meanwhile another time is asked.
    fireEvent.click(screen.getByRole("checkbox", { name: "Step-free journeys only" }));
    fireEvent.change(screen.getByLabelText("Time of day"), { target: { value: "09:00" } });
    await waitFor(() => expect(compiles.length).toBe(1));
    act(() => compiles[0]!());
    await waitFor(() => expect(screen.getByTestId("total").textContent).toBe("21 min"));
    expect(seen.filter((t) => t.includes("stopped"))).toEqual([]);
  });

  it("plans with the project's walking speed and change times, under the panel's own", async () => {
    const { journeySettingsFrom } = await import("../src/features/journey-planner/projectSettings");
    const own = journeySettingsFrom({
      "demand.walk_speed_kmh": 4,
      "journey.min_change_s": 90,
      "mode.dwell_s": 30,
    });
    expect(own).toEqual({ walk_speed_kmh: 4, min_change_s: 90 });
    const { loader, calls } = fakeLoader();
    render(
      <JourneyPlanner
        map={null}
        loadPlanner={loader}
        railLines={exampleCity([10, 50])}
        projectSettings={own}
      />,
    );
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(calls[0]!.settings).toMatchObject({ walk_speed_kmh: 4, min_change_s: 90 });
  });

  it("rides the rail lines published in the railway tool, and can leave them out", async () => {
    const { loader, calls } = fakeLoader();
    // The railway tool publishes unprefixed ids; the panel keeps them apart from street lines.
    const published = JSON.parse(RAIL_JSON) as Timetable;
    render(<JourneyPlanner map={null} loadPlanner={loader} railLines={published} />);
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]!.timetable.trips.map((t) => t.trip_id)).toEqual(["lines:S1-0-000"]);
    const toggle = screen.getByRole("checkbox", { name: /Rail lines from the railway tool: S1 · 1 trips/ });
    fireEvent.click(toggle);
    expect(screen.getByText(/No timetable yet/)).toBeTruthy();
  });

  it("gives the planner the ground heights of the stops and of A and B, so walks are timed on the slope", async () => {
    const { loader, calls, plan } = fakeLoader();
    const map = fakeMap();
    // Heights rise 1 m every 10 m eastwards from 700 m.
    const fetchHeights = vi.fn(async (pts: [number, number][]) =>
      pts.map(([lon]) => 700 + (lon - 10) * 7000),
    );
    render(
      <JourneyPlanner
        map={map.map}
        loadPlanner={loader}
        railLines={exampleCity([10, 50])}
        fetchHeights={fetchHeights}
      />,
    );
    await waitFor(() =>
      expect(calls.at(-1)!.timetable.stops.every((s) => s.elevation_m !== undefined)).toBe(true),
    );
    fireEvent.click(screen.getByRole("button", { name: /^A: / }));
    act(() => map.click(offset([10, 50], -2600, -300)));
    act(() => map.click(offset([10, 50], 300, 1650)));
    await waitFor(() =>
      expect(plan).toHaveBeenLastCalledWith(
        expect.objectContaining({
          from_elevation_m: expect.any(Number),
          to_elevation_m: expect.any(Number),
        }),
      ),
    );
    expect(screen.getByText(/Walks are timed on the slope between their two ends/)).toBeTruthy();
  });

  it("times walks as flat and says so when the terrain heights do not load", async () => {
    const { loader, calls } = fakeLoader();
    const fetchHeights = vi.fn(async () => {
      throw new Error("offline");
    });
    render(
      <JourneyPlanner
        map={null}
        loadPlanner={loader}
        railLines={exampleCity([10, 50])}
        fetchHeights={fetchHeights}
      />,
    );
    await waitFor(() => expect(screen.getByText(/Terrain heights did not load/)).toBeTruthy());
    expect(calls.at(-1)!.timetable.stops.some((s) => s.elevation_m !== undefined)).toBe(false);
  });

  it("takes the walks from A and to B from the streets and draws them along their paths", async () => {
    const { loader, plan } = fakeLoader();
    const planWithWalks = vi.fn<(q: { time_s: number }, walks: RoutedWalks) => unknown>((q) => ({
      query: q,
      journeys: [journey(q.time_s)],
    }));
    const withWalks: PlannerLoader = async (tt, settings) => ({
      ...(await loader(tt, settings)),
      planWithWalks: planWithWalks as unknown as NonNullable<PlannerEngine["planWithWalks"]>,
    });
    const tiles = vi.fn(async () => "<osm/>");
    const added: string[] = [];
    const walk: WalkEngine = {
      addOsm: (xml) => added.push(xml),
      setJunctions: () => {},
      build: () => {},
      ready: () => true,
      heightCells: () => [],
      setHeights: () => 0,
      coverage: () => {
        throw new Error("not asked");
      },
      catchment: () => ({ type: "FeatureCollection", features: [] }),
      spacing: () => {
        throw new Error("not asked");
      },
      walkPaths: (point, others) =>
        others.map((o) => ({ distance_m: 640, duration_s: 512, path: [point, [point[0], o[1]], o] })),
      dispose: () => {},
    };
    const map = fakeMap();
    render(
      <JourneyPlanner
        map={map.map}
        loadPlanner={withWalks}
        railLines={exampleCity([10, 50])}
        loadWalk={async () => walk}
        fetchWalkTiles={tiles}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^A: / }));
    act(() => map.click(offset([10, 50], -2600, -300)));
    act(() => map.click(offset([10, 50], 300, 1650)));
    await waitFor(() => expect(planWithWalks).toHaveBeenCalled());
    // The first answer is the planner's own estimate; the streets replace it once they are loaded.
    expect(plan).toHaveBeenCalled();
    const walks = planWithWalks.mock.calls.at(-1)![1];
    expect(walks.access.length).toBeGreaterThan(0);
    expect(walks.egress.length).toBeGreaterThan(0);
    expect(walks.access[0]).toMatchObject({ distance_m: 640, duration_s: 512 });
    expect(tiles).toHaveBeenCalled();
    expect(added.length).toBe(tiles.mock.calls.length);
    expect(screen.getByText(/Walks from A and to B follow the streets/)).toBeTruthy();
    // The map draws the walk to the first stop along its path, once it is redrawn with the walks (a moment after the
    // planner's answer with them, so on a slow machine the last drawing may not have them yet).
    const stopId = walks.access[0]!.stop_id;
    await waitFor(() => {
      const [, drawn, paths] = vi.mocked(drawJourney).mock.calls.at(-1)!;
      const first = drawn!.legs[0] as Extract<Leg, { type: "walk" }>;
      expect(paths?.walk?.({ ...first, to: { ...first.to, stop_id: stopId } })).toHaveLength(3);
    });
  });

  it("routes the walks at a change along the streets once a plan uses them, and plans again", async () => {
    const { loader, calls } = fakeLoader();
    const withChange = (q: { time_s: number }) => {
      const stops = calls.at(-1)!.timetable.stops;
      const j = journey(q.time_s);
      const legs = j.legs.map((l) =>
        l.type === "walk" && l.kind === "transfer"
          ? {
              ...l,
              from: { ...l.from, stop_id: stops[0]!.stop_id },
              to: { ...l.to, stop_id: stops[1]!.stop_id },
            }
          : l,
      );
      return { query: q, journeys: [{ ...j, legs }] };
    };
    const planWithWalks = vi.fn<(q: { time_s: number }, walks: RoutedWalks) => unknown>(withChange);
    const withWalks: PlannerLoader = async (tt, settings) => ({
      ...(await loader(tt, settings)),
      plan: withChange as unknown as PlannerEngine["plan"],
      planWithWalks: planWithWalks as unknown as NonNullable<PlannerEngine["planWithWalks"]>,
    });
    const walk = {
      addOsm: () => {},
      setJunctions: () => {},
      build: () => {},
      ready: () => true,
      heightCells: () => [],
      setHeights: () => 0,
      catchment: () => ({ type: "FeatureCollection", features: [] }),
      walkPaths: (point: LonLat, others: LonLat[]) =>
        others.map((o) => ({ distance_m: 140, duration_s: 118.6, path: [point, [point[0], o[1]], o] })),
      dispose: () => {},
    } as unknown as WalkEngine;
    const map = fakeMap();
    render(
      <JourneyPlanner
        map={map.map}
        loadPlanner={withWalks}
        railLines={exampleCity([10, 50])}
        loadWalk={async () => walk}
        fetchWalkTiles={async () => "<osm/>"}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^A: / }));
    act(() => map.click(offset([10, 50], -2600, -300)));
    act(() => map.click(offset([10, 50], 300, 1650)));
    await waitFor(() => expect(planWithWalks.mock.calls.at(-1)?.[1].transfers?.length).toBe(1));
    const stops = calls.at(-1)!.timetable.stops;
    expect(planWithWalks.mock.calls.at(-1)![1].transfers![0]).toEqual({
      from_stop_id: stops[0]!.stop_id,
      to_stop_id: stops[1]!.stop_id,
      distance_m: 140,
      duration_s: 119,
    });
    // The walk at the change is drawn along its path.
    await waitFor(() => {
      const [, drawn, paths] = vi.mocked(drawJourney).mock.calls.at(-1)!;
      const change = drawn!.legs.find((l) => l.type === "walk" && l.kind === "transfer") as Extract<
        Leg,
        { type: "walk" }
      >;
      expect(paths!.walk!(change)).toHaveLength(3);
    });
  });

  it("says so when the streets do not load and keeps the straight-line walks", async () => {
    const { loader, plan } = fakeLoader();
    const planWithWalks = vi.fn();
    const withWalks: PlannerLoader = async (tt, settings) => ({
      ...(await loader(tt, settings)),
      planWithWalks,
    });
    const map = fakeMap();
    render(
      <JourneyPlanner
        map={map.map}
        loadPlanner={withWalks}
        railLines={exampleCity([10, 50])}
        loadWalk={async () => {
          throw new Error("offline");
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^A: / }));
    act(() => map.click(offset([10, 50], -2600, -300)));
    act(() => map.click(offset([10, 50], 300, 1650)));
    await waitFor(() =>
      expect(screen.getByText(/could not be loaded, so walks are straight-line/)).toBeTruthy(),
    );
    expect(plan).toHaveBeenCalled();
    expect(planWithWalks).not.toHaveBeenCalled();
    expect(screen.getByTestId("total").textContent).toBe("21 min");
  });

  it("plans step-free journeys, drives to a park and ride station and shows the fare", async () => {
    const { loader, calls } = fakeLoader();
    const planWithWalks = vi.fn<(q: { time_s: number }, walks: RoutedWalks) => unknown>((q) => ({
      query: q,
      journeys: [journey(q.time_s)],
    }));
    const withWalks: PlannerLoader = async (tt, settings) => ({
      ...(await loader(tt, settings)),
      planWithWalks: planWithWalks as unknown as NonNullable<PlannerEngine["planWithWalks"]>,
    });
    const profiles: string[] = [];
    const walk = (): WalkEngine => ({
      setProfile: (p) => profiles.push(p),
      addOsm: () => {},
      setJunctions: () => {},
      build: () => {},
      ready: () => true,
      heightCells: () => [],
      setHeights: () => 0,
      coverage: () => {
        throw new Error("not asked");
      },
      catchment: () => ({ type: "FeatureCollection", features: [] }),
      spacing: () => {
        throw new Error("not asked");
      },
      walkPaths: (point, others) =>
        others.map((o) => ({ distance_m: 5200, duration_s: 624, path: [point, o] })),
      dispose: () => {},
    });
    const city = exampleCity([10, 50]);
    const westfield = city.stops.find((s) => s.stop_name === "Westfield")!;
    const central = city.stops.find((s) => s.stop_id === "central-r")!;
    const part = (id: string, s: typeof westfield, features: string[]) => ({
      id,
      source: "rail" as const,
      mode: "regional_rail",
      platforms: 1,
      level: null,
      features: features as never,
      lonlat: [s.stop_lon, s.stop_lat] as LonLat,
    });
    const stationNet = {
      stations: [
        {
          key: "W",
          name: "Westfield",
          lonlat: [westfield.stop_lon, westfield.stop_lat] as LonLat,
          parts: [part("rail:w", westfield, [])],
        },
        {
          key: "C",
          name: "Central",
          lonlat: [central.stop_lon, central.stop_lat] as LonLat,
          parts: [part("rail:c", central, ["elevator"])],
        },
      ],
      lines: [],
    };
    const map = fakeMap();
    render(
      <JourneyPlanner
        map={map.map}
        loadPlanner={withWalks}
        railLines={city}
        loadWalk={async () => walk()}
        fetchWalkTiles={async () => "<osm/>"}
        stationNet={stationNet}
        schematic={{ pins: {}, labels: {}, statuses: { W: ["park_and_ride"] } }}
        fares={{ structure: "flat", values: { "fare.flat": 2 } }}
        farePrices={{ currency: "EUR", perIntl: 0.8 }}
      />,
    );
    // The drawn stations mark the stops beside them: Central has a lift, Westfield nothing recorded.
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    const byName = (name: string) =>
      calls
        .at(-1)!
        .timetable.stops.filter((s) => s.stop_name === name)
        .map((s) => s.wheelchair_boarding);
    expect(byName("Westfield")).toEqual([2]);
    expect(
      calls.at(-1)!.timetable.stops.find((s) => s.stop_id === "lines:central-r")?.wheelchair_boarding,
    ).toBe(1);
    // Step-free journeys only: the planner is compiled again with that setting.
    fireEvent.click(screen.getByLabelText("Step-free journeys only"));
    await waitFor(() => expect(calls.at(-1)!.settings?.step_free).toBe(true));
    expect(screen.getByText(/A stop with nothing recorded counts as not step-free/)).toBeTruthy();

    // By car: the drive from A goes to the park and ride station along the streets open to cars.
    fireEvent.change(screen.getByLabelText("To the first station"), { target: { value: "car" } });
    fireEvent.click(screen.getByRole("button", { name: /^A: / }));
    act(() => map.click(offset([10, 50], -2600, -300)));
    act(() => map.click(offset([10, 50], 300, 1650)));
    await waitFor(() => expect(planWithWalks.mock.calls.some(([, w]) => w.park?.length)).toBe(true));
    const park = planWithWalks.mock.calls.find(([, w]) => w.park?.length)![1].park!;
    expect(park).toEqual([
      {
        stop_id: `lines:${westfield.stop_id}`,
        mode: "car",
        distance_m: 5200,
        duration_s: 924,
        park_s: 300,
      },
    ]);
    expect(profiles).toContain("drive");

    // One ticket at the flat fare, in the project's currency.
    await waitFor(() => expect(screen.getByTestId("fare").textContent).toContain("€1.60"));
    expect(screen.getByTestId("fare").textContent).toContain("changes free");
  });
});
