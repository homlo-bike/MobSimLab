import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CapacityRun } from "../src/features/capacity/CapacityRun";
import {
  demandHourLinks,
  demandLineLoad,
  hourShare,
  lineLoad,
  linkRiders,
  type LoadLine,
  type DemandLoads,
} from "../src/features/capacity/loads";
import { lineCapacities, transitOf } from "../src/features/demand/bundle";
import { demandRidership } from "../src/features/demand/ridership";
import type { DemandResult } from "../src/features/demand/api";
import { projectTimetable } from "../src/features/benefits/timetable";
import { estimatedBoardings, lineBoardings } from "../src/features/capacity/ridership";
import {
  circuit,
  departures,
  networkTrips,
  runStreetLine,
  runStreetNetwork,
  STREET_RUN_DEFAULTS,
  streetStops,
  triangular,
  turnSteps,
} from "../src/features/capacity/streetRun";
import { REPLAY_FRAME_S, streetVehicles, systemReplay } from "../src/features/capacity/systemReplay";
import type { RailReplay } from "../src/features/capacity/types";
import { vehiclesAt } from "../src/features/road-sim/replay";
import type { Zone } from "../src/features/benefits/model";
import { DEFAULT_TIMING } from "../src/features/street-lines/modes";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import type { LegView, LineView, PointView } from "../src/features/street-lines/types";
import { distanceM } from "../src/map/geo";

afterEach(cleanup);

const H = 3600;

/** A bus line A – B – C and back by D: four legs of 5 min, 1 min of each in traffic. */
function bus(trafficS = 60, name = "Bus 1"): SavedStreetLine {
  const kinds = ["end_stop", "stop", "end_stop", "stop"] as const;
  const names = ["A", "B", "C", "D"];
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
    coords: [],
    length_m: 2000,
    time_s: 300,
    direct_m: null,
    status: "ok",
    message: null,
    ways: [],
    crossing_wait_s: 0,
    level_crossings: [],
    traffic_delay_s: trafficS,
  }));
  const view: LineView = {
    points,
    legs,
    directions: [
      { direction: 0, stops: [10, 11, 12], legs: [0, 1], length_m: 4000, time_s: 600 },
      { direction: 1, stops: [12, 13, 10], legs: [2, 3], length_m: 4000, time_s: 600 },
    ],
    station_groups: [],
    depot: null,
    depot_trips: [],
    issues: [],
    length_m: 8000,
    time_s: 1200,
    level_crossings: [],
    crossing_wait_s: 0,
    traffic_delay_s: 4 * trafficS,
  };
  return {
    name,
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
      traffic_side: "right",
      detour_warn_m: 500,
      detour_warn_ratio: 0.25,
      grouping_distance_m: 150,
      max_snap_m: 150,
    },
    timing: { ...DEFAULT_TIMING, headwayMin: 10, dwellS: 20, layoverMin: 5 },
    points: points.map((p) => ({ lonlat: p.lonlat, kind: p.kind, name: p.name })),
    depot: null,
    depotStops: {},
    view,
  };
}

const params = { ...STREET_RUN_DEFAULTS, from_s: 7 * H, to_s: 9 * H };

describe("street line run", () => {
  it("follows the circuit from the first end stop with dwell and layover", () => {
    const c = circuit(bus())!;
    expect(c.map((s) => s.name)).toEqual(["B", "C", "D", "A"]);
    expect(c[1]!.stop_s).toBe(20 + 300);
    expect(c[0]!.stop_s).toBe(20);
  });

  it("runs a leg without a route straight at the line's average speed instead of in no time", () => {
    const line = bus();
    const legs = line.view.legs.map((l, i) =>
      i === 1 ? { ...l, status: "error" as const, time_s: 0, length_m: 0, message: "No legal path" } : l,
    );
    const c = circuit({ ...line, view: { ...line.view, legs } })!;
    // The legs run 2000 m in 300 s; the unrouted leg runs its straight distance at that speed.
    const [a, b] = [line.view.points[1]!.lonlat, line.view.points[2]!.lonlat];
    const straight = distanceM(a, b);
    const run = (k: number) => c[k]!.free_s + c[k]!.traffic_s;
    expect(run(0)).toBe(300);
    expect(run(1)).toBeCloseTo(straight / (2000 / 300), 6);
    expect(c[1]!.free_s).toBeGreaterThan(0);
  });

  it("departs every headway, twice as often in the peak", () => {
    const d = departures(bus(), 6 * H, 8 * H);
    expect(d.filter((x) => x.at < 7 * H)).toHaveLength(6);
    expect(d.filter((x) => x.at >= 7 * H)).toHaveLength(12);
    expect(d.at(-1)!.headway).toBe(300);
  });

  it("keeps to time when the layovers absorb the traffic", () => {
    const r = runStreetLine(bus(), 0, params)!;
    // 4 × 300 s running, 4 × 20 s dwell, 2 × 5 min layover.
    expect(r.cycle_s).toBe(1200 + 80 + 600);
    expect(r.vehicles).toBe(Math.ceil(1880 / 300));
    expect(r.headway_s).toBe(300);
    expect(r.per_hour).toBe(12);
    expect(r.stable).toBe(true);
    expect(r.punctuality).toBeGreaterThan(0.9);
  });

  it("piles up delays when traffic takes more than the timetable allows", () => {
    // The timetable expects 10 s of traffic per leg; the trips meet up to 2× that on top of a bigger share.
    const heavy = bus(250);
    const r = runStreetLine(heavy, 0, { ...params, stability_runs: 4 })!;
    const calm = runStreetLine(bus(10), 0, { ...params, stability_runs: 4 })!;
    expect(r.mean_delay_s).toBeGreaterThan(calm.mean_delay_s);
    expect(r.punctuality).toBeLessThan(calm.punctuality);
    // Lateness for the reliability benefit (#304): early counts as on time, so the mean is at least the
    // mean delay, and heavier traffic spreads it more.
    expect(r.mean_lateness_s!).toBeGreaterThanOrEqual(r.mean_delay_s);
    expect(r.sd_lateness_s!).toBeGreaterThan(calm.sd_lateness_s!);
  });

  it("is the same with the same seed", () => {
    expect(runStreetLine(bus(200), 0, params)).toEqual(runStreetLine(bus(200), 0, params));
  });

  it("draws traffic between the assumption's low and high ends", () => {
    expect(triangular(0, [0.4, 1, 2])).toBeCloseTo(0.4);
    expect(triangular(1, [0.4, 1, 2])).toBeCloseTo(2);
    expect(triangular(0.375, [0.4, 1, 2])).toBeCloseTo(1);
  });

  it("gives the stops by direction", () => {
    expect(streetStops(bus())).toEqual({
      sequences: [
        ["A", "B", "C"],
        ["C", "D", "A"],
      ],
      loop: false,
    });
  });
});

/** Purpose: a copy of a line under another name, its stops moved east by `eastM` metres. */
function another(name: string, eastM = 0, areas: Record<string, number> = {}): SavedStreetLine {
  const b = bus(60, name);
  const dx = eastM / (111_320 * Math.cos((47.37 * Math.PI) / 180));
  const move = (p: [number, number]): [number, number] => [p[0] + dx, p[1]];
  return {
    ...b,
    points: b.points.map((p) => ({
      ...p,
      lonlat: move(p.lonlat),
      ...(p.name && areas[p.name] ? { loading_areas: areas[p.name] } : {}),
    })),
    view: { ...b.view, points: b.view.points.map((p) => ({ ...p, lonlat: move(p.lonlat) })) },
  };
}

describe("street lines together", () => {
  const four = (areas: Record<string, number> = {}) =>
    ["Bus 1", "Bus 2", "Bus 3", "Bus 4"].map((n, index) => ({ line: another(n, 0, areas), index }));

  it("shares a stop between the lines that call at it under one name", () => {
    const r = runStreetNetwork(four(), params);
    expect(r.lines).toHaveLength(4);
    expect(r.stops.map((s) => s.name).sort()).toEqual(["A", "B", "C", "D"]);
    const b = r.stops.find((s) => s.name === "B")!;
    expect(b.lines).toEqual(["Bus 1", "Bus 2", "Bus 3", "Bus 4"]);
    expect(b.loading_areas).toBe(1);
    // Four lines every 5 minutes in the peak (the busiest hour by arrival, so a bus more or less).
    expect(Math.abs(b.per_hour - 48)).toBeLessThanOrEqual(1);
  });

  it("keeps stops of one name far apart as two stops", () => {
    const r = runStreetNetwork(
      [
        { line: another("Bus 1"), index: 0 },
        { line: another("Bus 2", 2000), index: 1 },
      ],
      params,
    );
    expect(r.stops).toHaveLength(8);
    expect(r.stops.every((s) => s.lines.length === 1)).toBe(true);
  });

  it("queues buses behind a stop whose loading areas are taken, and less with more of them", () => {
    const one = runStreetNetwork(four(), params).stops.find((s) => s.name === "B")!;
    // Four buses leave together and arrive close together: many wait behind the first.
    expect(one.queued_share).toBeGreaterThan(0.3);
    expect(one.longest_queue).toBeGreaterThanOrEqual(3);
    expect(one.mean_wait_s).toBeGreaterThan(5);
    // The largest number a line gives the stop counts for all.
    const lines = four();
    lines[2] = { line: another("Bus 3", 0, { B: 4 }), index: 2 };
    const many = runStreetNetwork(lines, params).stops.find((s) => s.name === "B")!;
    expect(many.loading_areas).toBe(4);
    expect(many.queued_share).toBeLessThan(one.queued_share / 4);
  });

  it("makes the buses late when they wait at a shared stop", () => {
    const alone = runStreetLine(another("Bus 1"), 0, params)!;
    const together = runStreetNetwork(four(), params).lines[0]!;
    expect(together.mean_delay_s).toBeGreaterThan(alone.mean_delay_s);
    expect(runStreetNetwork(four({ A: 4, B: 4, C: 4, D: 4 }), params).lines[0]!.mean_delay_s).toBeLessThan(
      together.mean_delay_s,
    );
  });

  it("is the same with the same seed, and gives the replay the first run's trips", () => {
    expect(runStreetNetwork(four(), params)).toEqual(runStreetNetwork(four(), params));
    const trips = networkTrips(four(), params);
    expect([...trips.keys()]).toEqual([0, 1, 2, 3]);
    expect(trips.get(0)!.length).toBe(departures(bus(), 6.5 * H, 9.5 * H).length);
  });
});

describe("passenger loads from the demand model", () => {
  const d: DemandLoads = {
    patterns: [
      { stops: ["A", "B", "C"], load: { am: [600, 300], md: [100, 100], day: [1000, 600] } },
      { stops: ["C", "B", "A"], load: { am: [200, 400], day: [300, 500] } },
    ],
    hours: { am: 2, md: 6, pm: 3, ev: 4, nt: 9 },
    windows: {
      am: [7 * H, 9 * H],
      md: [9 * H, 15 * H],
      pm: [15 * H, 18 * H],
      ev: [18 * H, 22 * H],
    },
    factor: 1,
  };

  it("takes each section's riders in an hour from its period", () => {
    expect(demandHourLinks(d, 7 * H)).toEqual([
      { from: "A", to: "B", riders: 300 },
      { from: "B", to: "C", riders: 150 },
      { from: "C", to: "B", riders: 100 },
      { from: "B", to: "A", riders: 200 },
    ]);
    // Outside the four periods: what the weekday has beyond them, over the night's hours.
    expect(demandHourLinks(d, 23 * H)[0]).toEqual({ from: "A", to: "B", riders: 300 / 9 });
  });

  it("gives the load per vehicle and the load factor of every section", () => {
    const load = demandLineLoad(
      { id: "street:0", name: "Bus 1", capacity: 20, perHour: () => 10 },
      1300,
      d,
      7 * H,
      9 * H,
    );
    expect(load.source).toBe("demand");
    expect(load.busiest).toMatchObject({ from: "A", to: "B", riders: 300, places: 200, occupancy: 1.5 });
    expect(load.left_behind).toBeCloseTo(200);
    const ab = load.links!.find((l) => l.from === "A" && l.to === "B")!;
    expect(ab.per_trip).toBe(30);
    expect(load.links).toHaveLength(4);
  });

  it("reads each line's sections with the stop names from a demand run", () => {
    const result = {
      transit: {
        lines: [
          {
            id: "street:0",
            name: "Bus 1",
            mode: "bus",
            capacity: 75,
            patterns: [
              {
                stops: ["s1", "s2"],
                boardings: { day: [10, 0] },
                alightings: { day: [0, 10] },
                load: { am: [4], day: [10] },
              },
            ],
          },
        ],
        stops: {
          s1: { name: "A", boardings: 10, alightings: 0 },
          s2: { name: "B", boardings: 0, alightings: 10 },
        },
      },
      zones: [],
      period_hours: { am: 2, md: 6, pm: 3, ev: 4, nt: 9 },
      uncalibrated: true,
    } as unknown as DemandResult;
    const r = demandRidership("run", null, result);
    expect(r.sections!["street:0"]).toEqual([{ stops: ["A", "B"], load: { am: [4], day: [10] } }]);
    expect(r.periodHours!.am).toBe(2);
  });

  it("sends each line's places to the demand model", () => {
    const caps = lineCapacities(null, [bus()], undefined);
    expect(caps["street:0"]).toBeGreaterThan(0);
    const t = transitOf(projectTimetable([bus()], null, []), null, caps);
    expect(t.lines[0]!.capacity).toBe(caps["street:0"]);
    expect(transitOf(projectTimetable([bus()], null, []), null).lines[0]!.capacity).toBeUndefined();
  });
});

describe("passenger loads", () => {
  const line = (boardings: Record<string, number>, perHour = 10, capacity = 100): LoadLine => ({
    id: "M1",
    name: "M1",
    sequences: [
      ["A", "B", "C"],
      ["C", "B", "A"],
    ],
    loop: false,
    boardings,
    capacity,
    perHour: () => perHour,
  });

  it("gives a peak hour its share and spreads the rest of the day", () => {
    const s = { peakHour: 0.1, peakDirection: 0.6 };
    expect(hourShare(7 * H, s)).toBe(0.1);
    // 05:00–24:30 is 19.5 h, 5 of them peak: the rest share 50 %.
    expect(hourShare(12 * H, s)).toBeCloseTo(0.5 / 14.5);
    expect(hourShare(2 * H, s)).toBe(0);
  });

  it("splits riders by the boardings at the other stops", () => {
    const l = linkRiders(line({}), { A: 100, B: 0, C: 100 });
    // Everyone from A rides to C and back.
    expect(l).toEqual([
      [100, 100],
      [100, 100],
    ]);
  });

  it("finds the busiest link and who is left behind", () => {
    const r = lineLoad(line({ A: 20000, B: 0, C: 20000 }), 7 * H, 9 * H, {
      peakHour: 0.1,
      peakDirection: 0.6,
    });
    // 2000 an hour from each end; the busier direction carries 60 % of 4000.
    expect(r.busiest!.riders).toBeCloseTo(2400);
    expect(r.busiest!.places).toBe(1000);
    expect(r.busiest!.left_behind).toBeCloseTo(1400);
    expect(r.left_behind).toBeCloseTo(2800);
    expect(r.missing).toEqual(["B"]);
  });

  it("takes the planner's number over the estimate, shared among the lines there", () => {
    const b = lineBoardings(["A", "B"], { A: 500, B: 700 }, { b: 3000 }, (n) => (n === "B" ? 3 : 1));
    expect(b).toEqual({ A: 500, B: 1000 });
  });

  it("estimates boardings like the Tables tab", () => {
    const zone = { name: "A", lines: ["x", "y"], pop: 10000, jobs: 0, students: 0 } as unknown as Zone;
    // Bus: 8 % of residents, 2 trips each, the station shared by two lines.
    expect(estimatedBoardings([zone], "bus", ["A", "Z"], undefined, null)).toEqual({ A: 800 });
  });
});

describe("system test panel with street lines and loads", () => {
  it("runs the street lines and their passengers without a railway", async () => {
    const loadRidership = vi.fn(async () => ({
      zones: ["A", "B", "C", "D"].map(
        (name) => ({ name, lines: ["s"], pop: 20000, jobs: 0, students: 0 }) as unknown as Zone,
      ),
      notes: [],
    }));
    const onOwn = vi.fn();
    render(
      <CapacityRun
        streetLines={[bus()]}
        ridership={{ timetable: null, regions: [], prefs: undefined, doc: null, country: null }}
        loadRidership={loadRidership}
        onOwnBoardings={onOwn}
        ownBoardings={{ A: 1000 }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run the test" }));
    const result = await screen.findByTestId("street-result");
    const card = within(result).getByRole("article", { name: /Bus 1/ });
    expect(within(card).getByText("Keeps to time")).toBeTruthy();
    await waitFor(() => expect(within(card).getByText("Passengers")).toBeTruthy());
    expect(within(card).getByText(/Busiest point/)).toBeTruthy();
    // The planner's own number for A is shown and can be changed.
    fireEvent.click(screen.getByText("Boardings per station or stop"));
    const a = screen.getByRole("spinbutton", { name: "A" }) as HTMLInputElement;
    expect(a.value).toBe("1000");
    fireEvent.change(a, { target: { value: "2500" } });
    expect(onOwn).toHaveBeenLastCalledWith({ A: 2500 });
    fireEvent.change(a, { target: { value: "" } });
    expect(onOwn).toHaveBeenLastCalledWith({});
    expect(screen.getAllByText("Estimate 3,200").length).toBe(4);
  });
});

describe("system test passenger loads after a failed estimate", () => {
  const full = {
    zones: ["A", "B", "C", "D"].map(
      (name) => ({ name, lines: ["s"], pop: 20000, jobs: 0, students: 0 }) as unknown as Zone,
    ),
    notes: [],
  };
  const panel = (loadRidership: () => Promise<{ zones: Zone[]; notes: string[]; incomplete?: boolean }>) =>
    render(
      <CapacityRun
        streetLines={[bus()]}
        ridership={{ timetable: null, regions: [], prefs: undefined, doc: null, country: null }}
        loadRidership={loadRidership}
      />,
    );
  const runOnce = async () => {
    fireEvent.click(screen.getByRole("button", { name: /Run the test|Run again/ }));
    const result = await screen.findByTestId("street-result");
    return within(result).getByRole("article", { name: /Bus 1/ });
  };

  it("asks for the estimate again when it came back missing data", async () => {
    const loadRidership = vi
      .fn()
      .mockResolvedValueOnce({ zones: [], notes: [], incomplete: true })
      .mockResolvedValue(full);
    panel(loadRidership);
    let card = await runOnce();
    await waitFor(() => expect(within(card).getByText(/No boardings for this line/)).toBeTruthy());
    card = await runOnce();
    await waitFor(() => expect(within(card).getByText(/Busiest point/)).toBeTruthy());
    expect(loadRidership).toHaveBeenCalledTimes(2);
  });

  it("keeps an estimate that loaded in full", async () => {
    const loadRidership = vi.fn(async () => full);
    panel(loadRidership);
    let card = await runOnce();
    await waitFor(() => expect(within(card).getByText(/Busiest point/)).toBeTruthy());
    card = await runOnce();
    await waitFor(() => expect(within(card).getByText(/Busiest point/)).toBeTruthy());
    expect(loadRidership).toHaveBeenCalledTimes(1);
  });
});

describe("replay of the system test", () => {
  const params = { ...STREET_RUN_DEFAULTS, from_s: 7 * H, to_s: 9 * H };

  it("drives each street line vehicle along its circuit, stopping at the stops", () => {
    const begin = params.from_s - params.warmup_s;
    const frames = (params.to_s + params.recovery_s - begin) / REPLAY_FRAME_S + 1;
    const vs = streetVehicles(bus(), 0, 2, params, begin, frames);
    // A circuit of 20 min plus dwell and layover, every 5 min in the peak: five vehicles.
    expect(vs.length).toBe(runStreetLine(bus(), 0, { ...params })!.vehicles);
    expect(vs.every((v) => v.line === 2 && v.s.length % 5 === 0)).toBe(true);
    const replay = {
      version: 1 as const,
      begin,
      frame_s: REPLAY_FRAME_S,
      frames,
      lines: [{ index: 2, name: "Bus 1", color: "#d2392c", mode: "bus" }],
      vehicles: vs,
      events: [],
    };
    // Mid-morning every vehicle is out, between A (8.50) and D (8.53), on the street.
    const at = vehiclesAt(replay, 8 * H);
    expect(at.length).toBe(vs.length);
    expect(at.every((v) => !v.parked && v.lonlat[0] >= 8.5 - 1e-6 && v.lonlat[0] <= 8.53 + 1e-6)).toBe(true);
    expect(at.some((v) => v.speed_kmh > 0)).toBe(true);
    expect(at.every((v) => v.service?.in_service)).toBe(true);
    // Before its first departure a vehicle is parked at the first stop (the line has no depot).
    const first = vs.find((v) => v.f0 > 0)!;
    const before = vehiclesAt(replay, begin).find((v) => v.id === first.id)!;
    expect(before.parked).toBe(true);
    expect(before.lonlat).toEqual([8.5, 47.37]);
  });

  it("drives each vehicle out of its depot slot before its first trip and back in after its last", () => {
    // The replay starts an hour before the first departure (5:00).
    const begin = 4 * H;
    const p = { ...params, warmup_s: 2 * H, recovery_s: 2 * H };
    // Two hours after the last departures, so every vehicle is back in.
    const frames = (p.to_s + p.recovery_s + 2 * H - begin) / REPLAY_FRAME_S + 1;
    const line = bus();
    // The depot 0.02° west of A: a straight depot run to A and back.
    const depot: [number, number] = [8.48, 47.37];
    const run = (kind: "pull_out" | "pull_in") => ({
      kind,
      stop: 10,
      coords: (kind === "pull_out" ? [depot, [8.5, 47.37]] : [[8.5, 47.37], depot]) as [number, number][],
      length_m: 1500,
      time_s: 180,
      crossing_wait_s: 0,
      status: "ok" as const,
      message: null,
    });
    const withDepot = { ...line, view: { ...line.view, depot_trips: [run("pull_out"), run("pull_in")] } };
    const slot = (v: number) => ({ at: [8.479, 47.371 + v * 0.0001] as [number, number], heading: 90 });
    const vs = streetVehicles(withDepot, 0, 0, p, begin, frames, { parking: slot });
    const replay = {
      version: 1 as const,
      begin,
      frame_s: REPLAY_FRAME_S,
      frames,
      lines: [{ index: 0, name: "Bus 1", color: "#d2392c", mode: "bus" }],
      vehicles: vs,
      events: [],
    };
    for (const v of vs) {
      // Parked in its own slot at the start and at the end, facing the slot's way.
      const first = vehiclesAt(replay, begin).find((x) => x.id === v.id)!;
      const last = vehiclesAt(replay, begin + (frames - 1) * REPLAY_FRAME_S).find((x) => x.id === v.id)!;
      expect(first).toMatchObject({ lonlat: slot(v.number - 1).at, parked: true, heading: 90 });
      expect(last).toMatchObject({ lonlat: slot(v.number - 1).at, parked: true });
    }
    // Always on the map, and never further from where it was 2 s before than 60 km/h carries it.
    let before = new Map<string, [number, number]>();
    for (let t = begin; t <= begin + (frames - 1) * REPLAY_FRAME_S; t += 2) {
      const at = vehiclesAt(replay, t);
      expect(at.length).toBe(vs.length);
      for (const v of at) {
        const prev = before.get(v.id);
        if (prev) expect(distanceM(prev, v.lonlat), `${v.id} at ${t}`).toBeLessThan((60 / 3.6) * 2 + 5);
      }
      before = new Map(at.map((v) => [v.id, v.lonlat]));
    }
  });

  it("runs every trip with the expected traffic for the vehicles as planned", () => {
    const begin = params.from_s - params.warmup_s;
    const frames = (params.to_s + params.recovery_s - begin) / REPLAY_FRAME_S + 1;
    const a = streetVehicles(bus(), 0, 0, params, begin, frames, { planned: true });
    const b = streetVehicles(bus(), 0, 0, { ...params, seed: 99 }, begin, frames, { planned: true });
    expect(a).toEqual(b);
    // Every trip leaves the first stop on time.
    const st = a.flatMap((v) => v.st ?? []);
    for (let i = 0; i < st.length; i += 4) if (st[i + 3] === 1) expect(st[i + 1]).toBe(st[i]);
  });

  it("puts the trains and the street line vehicles on one clock", () => {
    const rail: RailReplay = {
      begin: 6.5 * H,
      frame_s: REPLAY_FRAME_S,
      frames: 3,
      tracks: [
        ["t1", 0],
        ["t1", 100],
      ],
      lines: [["M1", "Metro 1"]],
      trains: [
        {
          vehicle: 0,
          line: 0,
          s: [0, 50, 0, 1, 0, 36, 1, 50, 36],
          st: [6.5 * H + 20, 6.5 * H, 6.5 * H + 20, 2],
        },
      ],
      stopped: null,
    };
    const locate = (track: string, m: number) =>
      track === "t1" ? ([8 + m / 1e5, 47] as [number, number]) : null;
    const r = systemReplay(
      { replay: rail, locate, colors: { M1: "#0055aa" } },
      [{ line: bus(), index: 0, color: "#d2392c" }],
      params,
    )!;
    expect(r.begin).toBe(6.5 * H);
    expect(r.lines.map((l) => [l.name, l.color])).toEqual([
      ["Metro 1", "#0055aa"],
      ["Bus 1", "#d2392c"],
    ]);
    const train = r.vehicles.find((v) => v.id === "rail:0")!;
    expect(train.f0).toBe(0);
    // The second frame: 100 m into the track's section, at the start of the second track.
    const at = vehiclesAt(r, 6.5 * H + REPLAY_FRAME_S).find((v) => v.id === "rail:0")!;
    expect(at.lonlat[0]).toBeCloseTo(8.001, 5);
    expect(r.vehicles.filter((v) => v.line === 1).length).toBeGreaterThan(0);
  });

  it("follows the track round a curve between two frames, also onto the next track", () => {
    // A quarter circle of 200 m radius round (8, 47) in metres, as track t1 (0 to 314 m) and t2 (on from 0 m).
    const R = 200;
    const kx = 111_320 * Math.cos((47 * Math.PI) / 180);
    const onArc = (m: number): [number, number] => {
      const a = m / R;
      return [8 + (R * Math.sin(a)) / kx, 47 + (R - R * Math.cos(a)) / 111_320];
    };
    const locate = (track: string, m: number) =>
      track === "t1" ? onArc(m) : track === "t2" ? onArc(250 + m) : null;
    const rail: RailReplay = {
      begin: 7 * H,
      frame_s: REPLAY_FRAME_S,
      frames: 3,
      tracks: [
        ["t1", 0],
        ["t2", 0],
      ],
      lines: [["M1", "Metro 1"]],
      trains: [
        {
          vehicle: 0,
          line: 0,
          // 0 m and 200 m on t1, then 50 m on t2, which the train reached through the end of t1.
          s: [0, 0, 72, 0, 200, 72, 1, 50, 72],
          via: { 2: [0, 200, 250, 1, 0, 50] },
          st: [],
        },
      ],
      stopped: null,
    };
    const r = systemReplay({ replay: rail, locate, colors: {} }, [], params)!;
    const train = r.vehicles[0]!;
    expect(Object.keys(train.via ?? {}).map(Number)).toEqual([1, 2]);
    const off = (p: [number, number]) => {
      const dx = (p[0] - 8) * kx;
      const dy = (p[1] - 47) * 111_320 - R;
      return Math.abs(Math.hypot(dx, dy) - R);
    };
    for (const t of [7 * H + 5, 7 * H + 13, 7 * H + 17]) {
      const at = vehiclesAt(r, t).find((v) => v.id === "rail:0")!;
      // On the curve, not on the chord (a straight line would cut it by up to 25 m).
      expect(off(at.lonlat)).toBeLessThan(0.5);
    }
  });

  it("follows a street line's route round its corners between two frames", () => {
    const begin = params.from_s - params.warmup_s;
    const frames = (params.to_s + params.recovery_s - begin) / REPLAY_FRAME_S + 1;
    const line = bus();
    // Every leg goes north first, then east: a corner halfway.
    const at = (id: number) => line.view.points.find((p) => p.id === id)!.lonlat;
    const legs = line.view.legs.map((l) => {
      const [a, b] = [at(l.from), at(l.to)];
      return { ...l, coords: [a, [a[0], a[1] + 0.005], [b[0], a[1] + 0.005], b] as [number, number][] };
    });
    const vs = streetVehicles({ ...line, view: { ...line.view, legs } }, 0, 0, params, begin, frames);
    const replay = {
      version: 1 as const,
      begin,
      frame_s: REPLAY_FRAME_S,
      frames,
      lines: [{ index: 0, name: "Bus 1", color: "#d2392c", mode: "bus" }],
      vehicles: vs,
      events: [],
    };
    expect(vs.some((v) => v.via && Object.keys(v.via).length > 0)).toBe(true);
    // Between frames a vehicle is always on its legs' lines: on a meridian or on the parallel 0.005° north.
    for (let t = 8 * H; t < 8 * H + 600; t += 1)
      for (const v of vehiclesAt(replay, t)) {
        const [x, y] = v.lonlat;
        const onNorth = Math.abs(y - (47.37 + 0.005)) < 1e-6;
        const onMeridian = [8.5, 8.51, 8.52, 8.53].some((m) => Math.abs(x - m) < 1e-6);
        expect(onNorth || onMeridian, `${v.id} at ${t}: ${x}, ${y}`).toBe(true);
      }
  });
});

describe("short trips in the system test and its replay", () => {
  /** The bus line with every 2nd trip turning at B, back from D after a 2 min move. */
  const shortBus = (): SavedStreetLine => {
    const line = bus();
    const route = { coords: [], length_m: 800, time_s: 120, status: "ok" as const };
    return {
      ...line,
      timing: { ...line.timing, shortTurns: [{ turnAt: 1, backFrom: 3, trips: { every: 2 }, route }] },
    };
  };

  it("runs as far as the turn stop, waits there, and comes back from the other stop without the far end", () => {
    const line = shortBus();
    const steps = turnSteps(line, circuit(line)!, line.timing.shortTurns![0]!)!;
    expect(steps.map((s) => s.name)).toEqual(["B", "C", "D", "A"]);
    // B is an end for the short trip: dwell and layover, and it waits for its departure there.
    expect(steps[0]).toMatchObject({ end: true, stop_s: 20 + 300 });
    expect(steps[1]!.skip).toBe(true);
    // The move to D takes the turn's routed time, without traffic.
    expect(steps[2]).toMatchObject({ free_s: 120, traffic_s: 0 });
    // A turn whose stop comes after the other does not fit: its trips run it all.
    expect(turnSteps(line, circuit(line)!, { turnAt: 3, backFrom: 1, trips: { every: 2 } })).toBeNull();
  });

  it("gives every 2nd departure the short turn and runs it in the network test", () => {
    const line = shortBus();
    const deps = departures(line, 7 * H, 9 * H);
    expect(deps.filter((d) => d.turn === 0).length).toBe(Math.floor(deps.length / 2));
    const trips = networkTrips([{ line, index: 0 }], params).get(0)!;
    const short = trips.filter((t) => t.turn === 0);
    const whole = trips.filter((t) => t.turn === null);
    expect(short.length).toBeGreaterThan(0);
    expect(whole.length).toBeGreaterThan(0);
    for (const t of short) {
      // Never at C; at B until its departure there (5 min of running, dwell and layover after its start).
      expect(Number.isNaN(t.arrive[1]!)).toBe(true);
      expect(t.depart[0]!).toBeGreaterThanOrEqual(t.at + 300 + 20 + 300 - 1e-6);
      expect(t.arrive[2]!).toBeGreaterThanOrEqual(t.depart[0]! + 120 - 1e-6);
    }
    for (const t of whole) expect(Number.isFinite(t.arrive[1]!)).toBe(true);
    const r = runStreetLine(line, 0, params)!;
    expect(r.trips).toBe(deps.length);
    expect(r.punctuality).toBeGreaterThan(0);
  });

  it("shows the short trips in the replay without a call at the far end", () => {
    const line = shortBus();
    const begin = params.from_s - params.warmup_s;
    const frames = Math.floor((params.to_s + params.recovery_s - begin) / REPLAY_FRAME_S) + 1;
    const vs = streetVehicles(line, 0, 0, params, begin, frames, { planned: true });
    const plain = streetVehicles(bus(), 0, 0, params, begin, frames, { planned: true });
    const calls = (v: (typeof vs)[number]) => (v.st ?? []).length / 4;
    // Short trips call at two stops on the way instead of three.
    expect(vs.reduce((a, v) => a + calls(v), 0)).toBeLessThan(plain.reduce((a, v) => a + calls(v), 0));
    for (const v of vs) expect(v.s.every(Number.isFinite)).toBe(true);
  });
});
