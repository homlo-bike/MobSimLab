import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DepotReports, SavedDepot } from "../src/features/depots/types";
import { projectRoadRuns, type RoadRunDetail, type RoadRunsApi } from "../src/features/road-sim/api";
import {
  replayGeoJson,
  replaySpan,
  serviceAt,
  vehiclesAt,
  vehicleState,
} from "../src/features/road-sim/replay";
import { DEFAULT_VEHICLE_VISUALS, vehicleVisualsFrom } from "../src/workspace/preferences";
import { CarEmissionsTable, ConflictsTable, RoadSimulation } from "../src/features/road-sim/RoadSimulation";
import {
  buildScenario,
  carEmissionClass,
  lineDepartures,
  roadLine,
  runningMass,
} from "../src/features/road-sim/scenario";
import type { Replay, RoadResult } from "../src/features/road-sim/types";
import { paramValue } from "../src/features/costs/params";
import { DEFAULT_TIMING } from "../src/features/street-lines/modes";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import type { LegView, LineView, PointView } from "../src/features/street-lines/types";
import { renderWithJobs } from "./withJobs";

// The depot layout WebAssembly module is not needed: the tests pass their own engine.
vi.mock("../src/features/depots/engine", () => ({ loadDepotEngine: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const H = 3600;

/** A bus line B – C – D – A: the first point is a plain stop, so the circuit starts at C, the first end stop. */
function bus(over: Partial<SavedStreetLine> = {}, routed = true): SavedStreetLine {
  const kinds = ["stop", "end_stop", "stop", "end_stop"] as const;
  const names = ["B", "C", "D", "A"];
  const points: PointView[] = kinds.map((kind, i) => ({
    id: i + 10,
    seq: i,
    kind,
    name: names[i]!,
    lonlat: [8.5 + i * 0.01, 47.37],
    status: "ok",
    message: null,
    bearing_deg: null,
    bay: null,
  }));
  const legs: LegView[] = points.map((p, i) => ({
    index: i,
    from: p.id,
    to: points[(i + 1) % 4]!.id,
    coords: routed ? [p.lonlat, points[(i + 1) % 4]!.lonlat] : [],
    length_m: 800,
    time_s: 120 + i,
    direct_m: null,
    status: "ok",
    message: null,
    ways: [],
    crossing_wait_s: 0,
    level_crossings: [],
    traffic_delay_s: 0,
  }));
  const view: LineView = {
    points,
    legs,
    directions: [],
    station_groups: [],
    depot: null,
    depot_trips: [
      { kind: "pull_out", stop: 11, coords: [[8.49, 47.36], points[1]!.lonlat], length_m: 900, time_s: 150 },
    ] as unknown as LineView["depot_trips"],
    issues: [],
    length_m: 3200,
    time_s: 480,
    level_crossings: [],
    crossing_wait_s: 0,
    traffic_delay_s: 0,
  };
  return {
    name: "Bus 1",
    profile: {
      mode: "bus",
      height_m: 3.1,
      weight_t: 19,
      length_m: 12,
      max_speed_kmh: 80,
      battery_range_m: 0,
      doors_both_sides: false,
    },
    rules: {
      traffic_side: "left",
      detour_warn_m: 500,
      detour_warn_ratio: 0.25,
      grouping_distance_m: 150,
      max_snap_m: 150,
    },
    timing: { ...DEFAULT_TIMING, headwayMin: 10, dwellS: 25, layoverMin: 4 },
    points: points.map((p) => ({ lonlat: p.lonlat, kind: p.kind, name: p.name })),
    depot: null,
    depotStops: {},
    view,
    ...over,
  } as SavedStreetLine;
}

const DEPOT: SavedDepot = {
  id: "d1",
  name: "North",
  modes: ["bus"],
  boundary: [
    [8.48, 47.35],
    [8.49, 47.35],
    [8.49, 47.36],
  ],
  gates: [],
  zones: [],
  layout: {
    lanes: [
      {
        id: "L1",
        zone: "z1",
        kind: "parking",
        entry: [8.481, 47.355],
        exit: [8.482, 47.355],
        width_m: 3.5,
        aisle_in: null,
        aisle_out: null,
        slots: [
          {
            id: "L1-s1",
            center: [8.4815, 47.355],
            heading_deg: 90,
            length_m: 12,
            width_m: 3.5,
            charger: false,
          },
        ],
      },
    ],
    aisles: [],
  },
};

function fakeEngine() {
  const analyse = vi.fn(() => ({
    lanes: [],
    network: { nodes: [], edges: [] },
    reach: [],
    capacity: { assignments: [{ line: "street:0", vehicle: 0, lane: "L1", slot: "L1-s1", charger: false }] },
    issues: [],
  }));
  return { analyse } as unknown as DepotReports & { analyse: typeof analyse };
}

describe("road scenario", () => {
  it("starts the circuit at the first end stop and keeps the line's dwell and depot run", () => {
    const { scenario, skipped } = buildScenario({
      lines: [bus()],
      depots: [],
      setups: [],
      prefs: undefined,
      from: 7 * H,
      to: 9 * H,
      warmup: 1800,
      engine: null,
    });
    expect(skipped).toEqual([]);
    const l = scenario.lines[0]!;
    expect(l.points.map((p) => p.name)).toEqual(["C", "D", "A", "B"]);
    expect(l.legs.map((x) => x.time_s)).toEqual([121, 122, 123, 120]);
    expect(l.dwell_s).toBe(25);
    expect(l.layover_s).toBe(240);
    expect(l.pull_out).toMatchObject({ at: 0, time_s: 150 });
    expect(l.departures.every((d) => d >= 6.5 * H && d < 9 * H)).toBe(true);
    expect(l.departures.length).toBeGreaterThan(0);
    expect(scenario.driving_side).toBe("left");
    expect(scenario.traffic.off_peak_share).toBeGreaterThan(0);
  });

  it("runs a vehicle at its gross weight less the passengers it does not carry on average", () => {
    const places = paramValue("mode.vehicle_capacity", "bus", undefined)[1];
    expect(runningMass(bus(), undefined)).toBeCloseTo(19 - (0.75 * places * 75) / 1000, 1);
    expect(runningMass(bus(), { "road.passenger_load_share": 1 })).toBe(19);
    expect(
      runningMass(bus({ vehicle: "solaris_urbino-12-electric-stoag" }), { "road.passenger_load_share": 0 }),
    ).toBe(Math.round((19 - (70 * 75) / 1000) * 10) / 10);
    const { scenario } = buildScenario({
      lines: [bus()],
      depots: [],
      setups: [],
      prefs: undefined,
      from: 7 * H,
      to: 9 * H,
      warmup: 0,
      engine: null,
    });
    expect(scenario.lines[0]!.vehicle.mass_t).toBe(runningMass(bus(), undefined));
  });

  it("leaves out lines that are not routed or have no service, and names lines without a depot", () => {
    const built = buildScenario({
      lines: [bus({}, false), bus({ name: "Night", timing: { ...DEFAULT_TIMING, headwayMin: 0 } }), bus()],
      depots: [],
      setups: [],
      prefs: undefined,
      from: 7 * H,
      to: 9 * H,
      warmup: 0,
      engine: null,
    });
    expect(built.skipped.map((s) => s.problem)).toEqual(["notRouted", "noService"]);
    expect(built.scenario.lines.map((l) => l.index)).toEqual([2]);
    expect(built.noDepot.map((n) => n.index)).toEqual([2]);
  });

  it("adds a laid-out depot its lines use, with the engine's slot for each vehicle", () => {
    const engine = fakeEngine();
    const { scenario, noDepot } = buildScenario({
      lines: [bus({ depotId: "d1" } as Partial<SavedStreetLine>)],
      depots: [DEPOT, { ...DEPOT, id: "d2", layout: null }],
      setups: [{ way: 42, cars_morning_peak: 900 } as never],
      prefs: undefined,
      from: 7 * H,
      to: 9 * H,
      warmup: 0,
      engine,
    });
    expect(noDepot).toEqual([]);
    expect(scenario.lines[0]!.depot).toBe("d1");
    expect(scenario.depots.map((d) => d.id)).toEqual(["d1"]);
    expect(scenario.depots[0]!.assignments[0]!.slot).toBe("L1-s1");
    expect(engine.analyse).toHaveBeenCalledTimes(1);
    expect(scenario.streets[0]).toMatchObject({ way: 42, cars_morning_peak: 900, cars_evening_peak: null });
  });

  it("sends the short turns at their points on the circuit and the turn of each departure", () => {
    const route = {
      coords: [
        [8.52, 47.37],
        [8.5, 47.37],
      ] as [number, number][],
      length_m: 300,
      time_s: 90,
      status: "ok" as const,
    };
    const line = bus({
      timing: {
        ...DEFAULT_TIMING,
        headwayMin: 10,
        dwellS: 25,
        layoverMin: 4,
        shortTurns: [{ turnAt: 2, backFrom: 0, trips: { every: 2 }, route }],
      },
    });
    const r = roadLine(line, 0, 7 * H, 8 * H, undefined, new Set());
    if (typeof r === "string") throw new Error(r);
    // The circuit starts at C: D is its point 1, B its point 3.
    expect(r.short_turns).toEqual([{ turn_at: 1, back_from: 3, coords: route.coords, time_s: 90 }]);
    expect(r.departure_turns).toHaveLength(r.departures.length);
    expect(r.departure_turns!.filter((k) => k === 0).length).toBe(Math.floor(r.departures.length / 2));
    // Without short turns nothing more is sent.
    const plain = roadLine(bus(), 0, 7 * H, 8 * H, undefined, new Set());
    expect(typeof plain !== "string" && "short_turns" in plain).toBe(false);
  });

  it("gives no departures without a headway", () => {
    expect(lineDepartures(bus({ timing: { ...DEFAULT_TIMING, headwayMin: 0 } }), 0, 24 * H)).toEqual([]);
  });
});

const REPLAY: Replay = {
  version: 1,
  begin: 7 * H,
  frame_s: 10,
  frames: 4,
  lines: [{ index: 0, name: "Bus 1", color: "#123456", mode: "bus" }],
  vehicles: [
    {
      id: "L0v0",
      line: 0,
      number: 1,
      slot_out: [8.4, 47.3],
      slot_in: [8.41, 47.31],
      f0: 1,
      s: [850000, 4737000, 350, 30, 80, 850100, 4737000, 10, 40, 79],
    },
  ],
  events: [],
};

describe("road run options", () => {
  const base = {
    lines: [bus()],
    depots: [],
    setups: [],
    prefs: undefined,
    from: 7 * H,
    to: 9 * H,
    warmup: 1800,
    engine: null,
  };

  it("gives the cars the library's emission class, or the project's own choice of the listed ones", () => {
    expect(carEmissionClass(undefined)).toBe("HBEFA4/PC_petrol_Euro-4");
    expect(carEmissionClass({ "street.car_emission_class": "PC_diesel_Euro-5" })).toBe(
      "HBEFA4/PC_diesel_Euro-5",
    );
    expect(carEmissionClass({ "street.car_emission_class": "rocket" })).toBe("HBEFA4/PC_petrol_Euro-4");
    expect(buildScenario(base).scenario.car_emission_class).toBe("HBEFA4/PC_petrol_Euro-4");
  });

  it("sends the junction report's values from the library, and a second peak's lines when asked", () => {
    const one = buildScenario(base).scenario;
    expect(one.junction_report).toEqual({
      saturation_pcphpl: 1900,
      left_factor: 0.95,
      right_factor: 0.85,
      lost_s: 4,
      bus_pce: 2,
      allway_headway_s: 4,
    });
    expect(one.second).toBeUndefined();
    const both = buildScenario({ ...base, second: { from: 16 * H, to: 18 * H } }).scenario;
    expect(both.second?.lines).toHaveLength(1);
    const deps = both.second!.lines[0]!.departures;
    expect(Math.min(...deps)).toBeGreaterThanOrEqual(16 * H - base.warmup);
    expect(Math.min(...both.lines[0]!.departures)).toBeLessThan(9 * H);
  });

  it("counts conflicts only when asked, with the library's limits", () => {
    expect(buildScenario(base).scenario.conflicts).toBeUndefined();
    expect(buildScenario({ ...base, conflicts: true }).scenario.conflicts).toEqual({
      ttc_s: 1.5,
      drac_mps2: 3.4,
      pet_s: 2,
    });
  });
});

describe("road results: cars and conflicts", () => {
  const total = { car_km: 1520, fuel_kg: 98.4, co2_kg: 311.2, nox_g: 420, pm_g: 61 };

  it("lists the cars' fuel and emissions for the network and its streets, and names the class", () => {
    renderWithJobs(
      <CarEmissionsTable
        emissions={{
          model: "HBEFA4/PC_petrol_Euro-4",
          total,
          streets: [
            { name: "Baghdad Street", car_km: 12.5, fuel_kg: 0.9, co2_kg: 2.8, nox_g: 3.5, pm_g: 0.6 },
          ],
        }}
      />,
    );
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).getByRole("rowheader").textContent).toBe("Whole network");
    expect(rows[1]!.textContent).toContain("1520");
    expect(rows[1]!.textContent).toContain("311");
    expect(within(rows[2]!).getByRole("rowheader").textContent).toBe("Baghdad Street");
    expect(screen.getByText(/PC petrol Euro-4 car/)).toBeTruthy();
  });

  it("lists the conflicts by kind and place, and shows a place on the map", () => {
    const onShow = vi.fn();
    renderWithJobs(
      <ConflictsTable
        names={new Map([[0, "Bus 1"]])}
        onShow={onShow}
        conflicts={{
          limits: { ttc_s: 1.5, drac_mps2: 3.4, pet_s: 2 },
          total: 14,
          by_kind: { rear_end: 9, merging: 0, crossing: 5, other: 0 },
          with_lines: 3,
          places: [
            {
              kind: "junction",
              name: "",
              lonlat: [36.3, 33.5],
              n: 6,
              rear_end: 1,
              merging: 0,
              crossing: 5,
              other: 0,
              lines: [0],
            },
          ],
        }}
      />,
    );
    expect(screen.getByText(/Conflicts: 14\. With a street line vehicle: 3\./)).toBeTruthy();
    expect(screen.getByText(/Crossing: 5/)).toBeTruthy();
    expect(screen.queryByText(/Merging/)).toBeNull();
    expect(screen.getByText("Bus 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show on map" }));
    expect(onShow).toHaveBeenCalledWith([36.3, 33.5]);
    expect(screen.getByText(/1\.5 s/)).toBeTruthy();
  });
});

describe("road replay", () => {
  it("covers its frames", () => {
    expect(replaySpan(REPLAY)).toEqual([7 * H, 7 * H + 30]);
  });

  it("parks a vehicle at its slot before it leaves and after it is back", () => {
    expect(vehiclesAt(REPLAY, 7 * H)[0]).toMatchObject({ lonlat: [8.4, 47.3], parked: true });
    expect(vehiclesAt(REPLAY, 7 * H + 30)[0]).toMatchObject({ lonlat: [8.41, 47.31], parked: true });
  });

  it("drives out of its slot over the frame before its first and into it over the frame after its last", () => {
    // Halfway through the frame before its first: halfway from the slot (8.4) to its first sample (8.5).
    const out = vehiclesAt(REPLAY, 7 * H + 5)[0]!;
    expect(out.parked).toBe(false);
    expect(out.lonlat[0]).toBeCloseTo(8.45, 6);
    // Halfway through the frame after its last: halfway from its last sample (8.501) to the slot (8.41).
    const back = vehiclesAt(REPLAY, 7 * H + 25)[0]!;
    expect(back.parked).toBe(false);
    expect(back.lonlat[0]).toBeCloseTo((8.501 + 8.41) / 2, 6);
  });

  it("keeps a vehicle without a slot on the map: where its track starts before, where it ends after", () => {
    const r: Replay = {
      ...REPLAY,
      frames: 6,
      vehicles: [{ ...REPLAY.vehicles[0]!, slot_out: null, slot_in: null }],
    };
    for (let t = 7 * H; t <= 7 * H + 50; t += 5) expect(vehiclesAt(r, t).length).toBe(1);
    expect(vehiclesAt(r, 7 * H)[0]).toMatchObject({ lonlat: [8.5, 47.37], parked: true, heading: 350 });
    expect(vehiclesAt(r, 7 * H + 50)[0]).toMatchObject({ lonlat: [8.501, 47.37], speed_kmh: 0 });
  });

  it("interpolates between frames, the heading the short way round", () => {
    const v = vehiclesAt(REPLAY, 7 * H + 15)[0]!;
    expect(v.parked).toBe(false);
    expect(v.lonlat[0]).toBeCloseTo(8.5005, 6);
    expect(v.heading).toBeCloseTo(0, 6);
    expect(v.speed_kmh).toBeCloseTo(35, 6);
    expect(v.charge).toBe(80);
  });

  it("keeps the line's colour on the street in a replay without stop times, and greys parked vehicles", () => {
    const at = (t: number) => replayGeoJson(REPLAY, t, DEFAULT_VEHICLE_VISUALS).features[0]!.properties;
    expect(at(7 * H + 15)).toMatchObject({ color: "#123456", state: "line" });
    expect(at(7 * H)).toMatchObject({ color: DEFAULT_VEHICLE_VISUALS.colors.parked, state: "parked" });
  });
});

describe("vehicle punctuality", () => {
  // Planned departure, arrival, departure, kind: the first stop at 07:05, one along at 07:10, back at 07:20.
  const ST = [
    7 * H + 300,
    7 * H + 240,
    7 * H + 300,
    1,
    7 * H + 600,
    7 * H + 650,
    7 * H + 670,
    0,
    7 * H + 1200,
    7 * H + 1300,
    7 * H + 1320,
    2,
  ];
  const state = (t: number, visuals = DEFAULT_VEHICLE_VISUALS) =>
    vehicleState(
      {
        id: "v",
        line: 0,
        number: 1,
        lonlat: [0, 0],
        heading: 0,
        speed_kmh: 0,
        charge: null,
        parked: false,
        service: serviceAt(ST, t),
      },
      visuals,
    );

  it("is out of service until it reaches its first stop and after it leaves its last one", () => {
    expect(serviceAt(ST, 7 * H + 100)).toEqual({ in_service: false, delay_s: 0 });
    expect(state(7 * H + 100)).toBe("out_of_service");
    expect(state(7 * H + 240)).toBe("on_time");
    expect(state(7 * H + 1310)).not.toBe("out_of_service");
    expect(state(7 * H + 1320)).toBe("out_of_service");
    expect(serviceAt(undefined, 7 * H)).toBeNull();
  });

  it("is as late as its last departure, or the time since the next one was planned if that is more", () => {
    expect(serviceAt(ST, 7 * H + 500)!.delay_s).toBe(0);
    expect(serviceAt(ST, 7 * H + 660)!.delay_s).toBe(60);
    expect(serviceAt(ST, 7 * H + 700)!.delay_s).toBe(70);
    expect(serviceAt(ST, 7 * H + 1290)!.delay_s).toBe(90);
  });

  it("is green on time or early, yellow up to the late limit and red beyond, by the project's minutes", () => {
    expect(state(7 * H + 400)).toBe("on_time");
    expect(state(7 * H + 700)).toBe("late");
    const strict = vehicleVisualsFrom({ values: {}, visuals: { on_time_min: 0.5, late_min: 1 } });
    expect(state(7 * H + 620, strict)).toBe("on_time");
    expect(state(7 * H + 660, strict)).toBe("late");
    expect(state(7 * H + 700, strict)).toBe("very_late");
  });
});

describe("projectRoadRuns", () => {
  it("lists only road runs and asks for the replay of one", async () => {
    const fetch = vi.fn(async (url: string) =>
      url.endsWith("/replay")
        ? new Response(JSON.stringify(REPLAY), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        : new Response(
            JSON.stringify({
              runs: [
                { id: "a", kind: "capacity" },
                { id: "b", kind: "road" },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
    );
    vi.stubGlobal("fetch", fetch);
    const api = projectRoadRuns("p1", "csrf");
    expect((await api.list()).map((r) => r.id)).toEqual(["b"]);
    expect((await api.replay("b")).frames).toBe(4);
    expect(String((fetch.mock.calls[1] as unknown[])[0])).toBe("/api/projects/p1/simulation-runs/b/replay");
  });
});

const RESULT: RoadResult = {
  notes: [],
  lines: [
    {
      index: 0,
      name: "Bus 1",
      mode: "bus",
      color: "#123456",
      problem: null,
      notes: [],
      trips: 12,
      trips_run: 11,
      planned_run_s: 1800,
      run_cycle_s: 1920,
      speed_kmh: 17.4,
      punctuality: 0.82,
      mean_delay_s: 70,
      p95_delay_s: 240,
      bunched_share: 0.1,
      lost_traffic_s: 95,
      lost_signals_s: 130,
      back_in_depot: 3,
      energy_use: null,
    },
  ],
  events: [{ kind: "gridlock", t: 7.5 * H, vehicle: "L0v2", line: 0, lonlat: null }],
  run: {
    begin: 6.5 * H,
    end: 9 * H,
    from_s: 7 * H,
    to_s: 9 * H,
    teleports: 0,
    collisions: 6,
    background_inserted: 1379,
    vehicles: 3,
    back_in_depot: 3,
    gridlocks: 1,
    wall_s: 30,
    speedup: 300,
    seed: 1,
    step_s: 0.5,
    complete: true,
  },
  network: { edges: 400, km: 52, signals: 18, warnings: 0 },
  traffic: { cars: 1379, target_car_km: 9000, sampled_car_km: 8800 },
} as unknown as RoadResult;

function run(over: Partial<RoadRunDetail> = {}): RoadRunDetail {
  return {
    id: "r1",
    kind: "road",
    status: "done",
    network: {
      kind: "road",
      lines: [{ index: 0, name: "Bus 1", mode: "bus", color: "#123456" }],
      depots: 0,
      tiles: 4,
    },
    params: { from_s: 7 * H, to_s: 9 * H, warmup_s: 1800, seed: 1 },
    error: null,
    cancelRequested: false,
    createdBy: { id: "u1", displayName: "Homlo" },
    createdAt: "2026-11-16T08:00:00Z",
    startedAt: null,
    finishedAt: null,
    progress: null,
    result: RESULT,
    ...over,
  } as RoadRunDetail;
}

function fakeApi(runs: RoadRunDetail[] = []): RoadRunsApi {
  return {
    list: vi.fn(async () => runs),
    get: vi.fn(async (id: string) => runs.find((r) => r.id === id) ?? run()),
    start: vi.fn(async () => run({ id: "new", status: "queued", result: null })),
    cancel: vi.fn(async () => run()),
    rerun: vi.fn(async () => run()),
    remove: vi.fn(async () => undefined),
    replay: vi.fn(async () => REPLAY),
    scenario: vi.fn(async () => {
      throw new Error("not used");
    }),
  } as never;
}

describe("RoadSimulation", () => {
  it("starts a run with the scenario of the project's lines and the chosen period", async () => {
    const api = fakeApi();
    renderWithJobs(
      <RoadSimulation
        api={api}
        canRun
        streetLines={[bus()]}
        loadEngine={async () => fakeEngine() as never}
      />,
    );
    expect(screen.getByText("Street lines: 1 · Depots: 0")).toBeTruthy();
    expect(
      screen.getByText("Bus 1 has no laid-out depot: its vehicles start and end on the street."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Midday/i }));
    fireEvent.click(screen.getByRole("button", { name: "Run on the server and save" }));
    await waitFor(() => expect(api.start).toHaveBeenCalledTimes(1));
    const [params, scenario] = vi.mocked(api.start).mock.calls[0]!;
    expect(params).toMatchObject({ from_s: 11 * H, to_s: 13 * H, warmup_s: 1800, seed: 1 });
    expect(scenario.lines).toHaveLength(1);
    expect(await screen.findByTestId("console-job")).toBeTruthy();
  });

  it("asks for the conflict count when the planner ticks it", async () => {
    const api = fakeApi();
    renderWithJobs(
      <RoadSimulation
        api={api}
        canRun
        streetLines={[bus()]}
        prefChoices={{ "street.car_emission_class": "PC_diesel_Euro-6d" }}
        loadEngine={async () => fakeEngine() as never}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: /Also count conflicts/ }));
    fireEvent.click(screen.getByRole("button", { name: "Run on the server and save" }));
    await waitFor(() => expect(api.start).toHaveBeenCalledTimes(1));
    const scenario = vi.mocked(api.start).mock.calls[0]![1];
    expect(scenario.conflicts).toEqual({ ttc_s: 1.5, drac_mps2: 3.4, pet_s: 2 });
    expect(scenario.car_emission_class).toBe("HBEFA4/PC_diesel_Euro-6d");
  });

  it("runs both peaks in one run when the planner picks them", async () => {
    const api = fakeApi();
    renderWithJobs(
      <RoadSimulation
        api={api}
        canRun
        streetLines={[bus()]}
        loadEngine={async () => fakeEngine() as never}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: /Morning and evening peaks/ }));
    fireEvent.click(screen.getByRole("button", { name: "Run on the server and save" }));
    await waitFor(() => expect(api.start).toHaveBeenCalledTimes(1));
    const [params, scenario] = vi.mocked(api.start).mock.calls[0]!;
    expect(params).toMatchObject({ from_s: 7 * H, to_s: 9 * H, second: { from_s: 16 * H, to_s: 18 * H } });
    expect(scenario.second?.lines).toHaveLength(1);
  });

  it("shows the junction report of each peak and switches between the peaks", async () => {
    const junction = (id: string, los: "B" | "F", delay: number) => ({
      id,
      kind: "signal" as const,
      name: `Main / ${id}`,
      lonlat: [8.5, 47.37] as [number, number],
      delay_s: delay,
      los,
      approaches: [
        {
          street: "Main",
          from_deg: 90,
          groups: [
            {
              turns: "LT",
              bus: false,
              lanes: 1,
              volume_pcph: 640,
              capacity_pcph: los === "F" ? 600 : 900,
              vc: los === "F" ? 1.067 : 0.711,
              delay_s: delay,
              queue_m: 42,
              los,
            },
          ],
        },
      ],
    });
    const result = {
      ...RESULT,
      junctions: [junction("Elm", "B", 14)],
      second: {
        ...RESULT,
        notes: [],
        run: { ...RESULT.run!, from_s: 16 * H, to_s: 18 * H },
        junctions: [junction("Oak", "F", 95)],
      },
    } as RoadResult;
    const api = fakeApi([
      run({ result, params: { from_s: 7 * H, to_s: 9 * H, second: { from_s: 16 * H, to_s: 18 * H } } }),
    ]);
    renderWithJobs(<RoadSimulation api={api} canRun />);
    fireEvent.click(await screen.findByRole("button", { name: /07:00–09:00, 16:00–18:00/ }));
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Main / Elm")).toBeTruthy();
    expect(within(table).getByText("from the east")).toBeTruthy();
    expect(within(table).getByRole("img", { name: "left, through" }).textContent).toBe("↰↑");
    expect(within(table).getByText("0.71")).toBeTruthy();
    expect(screen.getByText("The replay shows the first peak, 07:00–09:00.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "16:00–18:00" }));
    expect(await screen.findByText("Main / Oak")).toBeTruthy();
    expect(screen.queryByText("Main / Elm")).toBeNull();
    expect(screen.getByText("1.07")).toBeTruthy();
  });

  it("runs only the ticked lines", async () => {
    const api = fakeApi();
    renderWithJobs(
      <RoadSimulation
        api={api}
        canRun
        streetLines={[
          bus({ id: "a" }),
          bus({ id: "b", name: "Bus 2" }),
          bus({ id: "c", name: "Bus 3" }, false),
        ]}
        loadEngine={async () => fakeEngine() as never}
      />,
    );
    // Only the lines that can run are offered, all ticked.
    expect((screen.getByRole("checkbox", { name: "Bus 1" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Bus 2" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("checkbox", { name: "Bus 3" })).toBeNull();
    expect(screen.getByText("Street lines: 2 · Depots: 0")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "None" }));
    expect(screen.getByText("Tick at least one street line to run.")).toBeTruthy();
    const run = screen.getByRole("button", { name: "Run on the server and save" }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);

    fireEvent.click(screen.getByRole("checkbox", { name: "Bus 2" }));
    expect(screen.getByText("Street lines: 1 · Depots: 0")).toBeTruthy();
    expect(
      screen.queryByText("Bus 1 has no laid-out depot: its vehicles start and end on the street."),
    ).toBeNull();
    fireEvent.click(run);
    await waitFor(() => expect(api.start).toHaveBeenCalledTimes(1));
    const [, scenario] = vi.mocked(api.start).mock.calls[0]!;
    expect(scenario.lines.map((l) => [l.index, l.name])).toEqual([[1, "Bus 2"]]);

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByText("Street lines: 2 · Depots: 0")).toBeTruthy();
  });

  it("cannot run without a runnable line, and viewers cannot start one", () => {
    const { unmount } = renderWithJobs(
      <RoadSimulation api={fakeApi()} canRun streetLines={[bus({}, false)]} />,
    );
    expect(
      (screen.getByRole("button", { name: "Run on the server and save" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText("Bus 1 is left out: it is not routed yet.")).toBeTruthy();
    unmount();
    renderWithJobs(<RoadSimulation api={fakeApi()} canRun={false} streetLines={[bus()]} />);
    expect(screen.queryByRole("button", { name: "Run on the server and save" })).toBeNull();
    expect(screen.getByText("Only Owners and Editors can start a road run.")).toBeTruthy();
  });

  it("shows a saved run's measures, events and the replay controls", async () => {
    const api = fakeApi([run()]);
    const { rerender } = renderWithJobs(<RoadSimulation api={api} canRun streetLines={[bus()]} />);
    fireEvent.click(await screen.findByRole("button", { name: /07:00–09:00 · Bus 1/ }));
    expect(await screen.findByText("Back in the depot: 3 of 3")).toBeTruthy();
    // Drawing the page anew does not load the replay again (O30: asked every 2 min all morning).
    await waitFor(() => expect(api.replay).toHaveBeenCalledTimes(1));
    rerender(<RoadSimulation api={api} canRun streetLines={[bus()]} />);
    rerender(<RoadSimulation api={api} canRun streetLines={[bus()]} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(api.replay).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Background cars: 1379")).toBeTruthy();
    expect(screen.getByText("Collisions: 6")).toBeTruthy();
    expect(screen.getByText("82 %")).toBeTruthy();
    expect(screen.getByText("Bus 1, vehicle 3: stuck for 5 minutes at 07:30")).toBeTruthy();
    // What to improve: the stuck vehicle first (a problem), then the line that keeps badly to time.
    const advice = within(screen.getByRole("region", { name: "What to improve" }));
    const items = advice.getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(items[0]).toContain("Bus 1: vehicles stuck for 5 minutes or more: 1");
    expect(items[1]).toContain("Bus 1: only 82 % of departures on time (advice below 85 %)");
    expect(items[1]).toContain("most of it at the traffic lights listed here");
    expect(items[1]).toContain("The circuit took 32 min against 30 min planned");
    expect(await screen.findByRole("button", { name: "Play" })).toBeTruthy();
    expect(api.replay).toHaveBeenCalledWith("r1");
    const slider = screen.getByRole("slider", { name: "Time" }) as HTMLInputElement;
    fireEvent.change(slider, { target: { value: String(7 * H + 20) } });
    expect(screen.getByText("07:00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(slider.value).toBe(String(7 * H));
    expect(screen.getByText("On time (up to 1 min late)")).toBeTruthy();
    expect(screen.getByText("Parked in the depot")).toBeTruthy();
    expect(screen.getByText(/Run it again to see them by punctuality/)).toBeTruthy();
  });

  it("deletes a run after confirming", async () => {
    const api = fakeApi([run()]);
    renderWithJobs(<RoadSimulation api={api} canRun />);
    fireEvent.click(await screen.findByRole("button", { name: /07:00–09:00/ }));
    await screen.findByText("Back in the depot: 3 of 3");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(dialog.querySelector(".btn-danger")!);
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("r1"));
    await waitFor(() => expect(screen.queryByText("Back in the depot: 3 of 3")).toBeNull());
  });
});
