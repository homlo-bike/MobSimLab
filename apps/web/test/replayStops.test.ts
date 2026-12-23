/**
 * The replay's stop table (road-sim/replayStops.ts): each producer names the stop of every call, by the stop's id
 * in the project's network timetable, and a replay made before stops were recorded still plays.
 */
import { describe, expect, it } from "vitest";
import { networkOf } from "../src/features/benefits/network";
import { projectTimetable } from "../src/features/benefits/timetable";
import { STREET_RUN_DEFAULTS } from "../src/features/capacity/streetRun";
import {
  REPLAY_FRAME_S,
  StopTable,
  streetVehicles,
  systemReplay,
} from "../src/features/capacity/systemReplay";
import type { RailReplay } from "../src/features/capacity/types";
import { callStride, serviceAt, vehiclesAt } from "../src/features/road-sim/replay";
import { callStop, vehicleCalls, vehicleStatus } from "../src/features/road-sim/replayInfo";
import {
  railStopId,
  roadStopPlace,
  streetStopId,
  withNetworkStops,
  withStations,
} from "../src/features/road-sim/replayStops";
import type { Replay } from "../src/features/road-sim/types";
import type { Timetable } from "../src/features/journey-planner/types";
import { DEFAULT_TIMING } from "../src/features/street-lines/modes";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import type { LegView, LineView, PointView } from "../src/features/street-lines/types";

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

const params = { ...STREET_RUN_DEFAULTS, from_s: 7 * H, to_s: 8 * H };

/** A rail replay of one train calling at two platforms of a line M1, with its platform table. */
function rail(withStops = true): RailReplay {
  const st = [
    [7 * H, 7 * H - 30, 7 * H, 0, 0],
    [7 * H + 120, 7 * H + 110, 7 * H + 130, 0, 1],
    [7 * H + 300, 7 * H + 290, -1, 2, 0],
  ];
  return {
    begin: 7 * H,
    frame_s: REPLAY_FRAME_S,
    frames: 3,
    tracks: [["t1", 0]],
    lines: [["M1", "Metro 1"]],
    trains: [
      {
        vehicle: 0,
        line: 0,
        s: [0, 50, 0, 0, 60, 18, 0, 70, 18],
        st: withStops ? st.flat() : st.flatMap((c) => c.slice(0, 4)),
      },
    ],
    ...(withStops
      ? {
          stops: [
            { id: "pf-a1", name: "Alpha", group: "alpha", platform: "1", track: 0, chainage_m: 50 },
            { id: "pf-b2", name: "Beta", group: "beta", track: 0, chainage_m: 900 },
          ],
        }
      : {}),
    stopped: null,
  };
}

const locate = (track: string, m: number) =>
  track === "t1" ? ([8 + m / 1e5, 47] as [number, number]) : null;

/** Purpose: every call of every vehicle of a replay, as [vehicle id, the call's five numbers]. */
const callsOf = (r: Replay) =>
  r.vehicles.flatMap((v) =>
    Array.from({ length: (v.st ?? []).length / 5 }, (_, i) => [v.id, v.st!.slice(i * 5, i * 5 + 5)] as const),
  );

describe("the system test replay's stop table", () => {
  const line = { ...bus(), vehicle: "solaris-urbino-12" };
  const r = systemReplay(
    { replay: rail(), locate, colors: {}, catalogues: { M1: "alstom-citadis-x05" } },
    [{ line, index: 3, color: "#d2392c" }],
    params,
  )!;

  it("gives every call of every train and bus a stop in the table, five numbers each", () => {
    expect(callStride(r)).toBe(5);
    const calls = callsOf(r);
    expect(calls.length).toBeGreaterThan(10);
    for (const v of r.vehicles) expect((v.st ?? []).length % 5).toBe(0);
    for (const [id, c] of calls) {
      expect(c[4], id).toBeGreaterThanOrEqual(0);
      expect(c[4], id).toBeLessThan(r.stops!.length);
    }
    expect(calls.some(([id]) => id.startsWith("rail:"))).toBe(true);
    expect(calls.some(([id]) => id.startsWith("street:"))).toBe(true);
  });

  it("names each stop by its id in the project's network timetable, placed on the map", () => {
    const tt = projectTimetable(
      Array.from({ length: 4 }, (_, i) => (i === 3 ? line : bus(60, `Other ${i}`))),
      null,
      [],
    );
    const ids = new Set(tt!.stops.map((s) => s.stop_id));
    const street = r.stops!.filter((s) => s.id.startsWith("s3:"));
    expect(street.map((s) => s.name).sort()).toEqual(["A", "B", "C", "D"]);
    for (const s of street) expect(ids.has(s.id), s.id).toBe(true);
    expect(streetStopId(3, "Bus 1", 10)).toBe("s3:street-Bus 1:10");
    const platforms = r.stops!.filter((s) => s.id.startsWith("rail:"));
    expect(platforms).toEqual([
      { id: railStopId("pf-a1"), name: "Alpha", platform: "1", at: [8.0005, 47] },
      { id: "rail:pf-b2", name: "Beta", at: [8.009, 47] },
    ]);
    for (const s of street) expect(s.at).not.toBeNull();
  });

  it("starts and ends a bus trip at its first end stop, and names the train's calls by their platform", () => {
    const bus0 = r.vehicles.find((v) => v.id === "street:3:0")!;
    const calls = vehicleCalls(r, bus0);
    expect(callStop(r, calls[0]!)!.name).toBe("A");
    expect(callStop(r, calls.at(-1)!)!.name).toBe("A");
    expect(calls.slice(1, 4).map((c) => callStop(r, c)!.name)).toEqual(["B", "C", "D"]);
    const train = r.vehicles.find((v) => v.id === "rail:0")!;
    expect(vehicleCalls(r, train).map((c) => callStop(r, c)?.platform ?? null)).toEqual(["1", null, "1"]);
  });

  it("records the catalogue vehicle on each vehicle", () => {
    for (const v of r.vehicles)
      expect(v.catalogue).toBe(v.id.startsWith("rail:") ? "alstom-citadis-x05" : "solaris-urbino-12");
    const plain = systemReplay(null, [{ line: bus(), index: 0, color: "#000" }], params)!;
    expect(plain.vehicles.every((v) => v.catalogue === undefined)).toBe(true);
  });

  it("plays a rail replay saved before platforms were recorded, its calls with no stop", () => {
    const old = systemReplay(
      { replay: rail(false), locate, colors: {} },
      [{ line, index: 3, color: "#000" }],
      params,
    )!;
    const train = old.vehicles.find((v) => v.id === "rail:0")!;
    expect(train.st).toEqual(rail().trains[0]!.st.map((x, i) => (i % 5 === 4 ? -1 : x)));
    expect(vehicleCalls(old, train).every((c) => c.stop === null)).toBe(true);
    expect(old.stops!.every((s) => s.id.startsWith("s3:"))).toBe(true);
    // The train is coloured as in service and on time, as before.
    expect(vehiclesAt(old, 7 * H + 2).find((v) => v.id === "rail:0")!.service).toEqual({
      in_service: true,
      delay_s: 0,
    });
  });

  it("gives the same service and delay as the four-number calls without a stop table", () => {
    const begin = params.from_s - params.warmup_s;
    const frames = Math.floor((params.to_s + params.recovery_s - begin) / REPLAY_FRAME_S) + 1;
    const four = streetVehicles(line, 3, 0, params, begin, frames, { planned: true });
    const five = streetVehicles(line, 3, 0, params, begin, frames, { planned: true, stops: new StopTable() });
    expect(five.length).toBe(four.length);
    four.forEach((v, k) => {
      const w = five[k]!;
      expect(w.st!.filter((_, i) => i % 5 !== 4)).toEqual(v.st);
      for (let t = begin; t < params.to_s; t += 97) expect(serviceAt(w.st, t, 5)).toEqual(serviceAt(v.st, t));
    });
  });
});

describe("a replay made before stops were recorded", () => {
  const old: Replay = {
    version: 1,
    begin: 7 * H,
    frame_s: 10,
    frames: 20,
    lines: [{ index: 0, name: "Line 2", color: "#f00", mode: "bus" }],
    vehicles: [
      {
        id: "L0v0",
        line: 0,
        number: 1,
        slot_out: null,
        slot_in: null,
        f0: 0,
        s: Array.from({ length: 20 }, () => [800000, 4700000, 90, 30, -1]).flat(),
        st: [7 * H, 7 * H, 7 * H + 10, 1, 7 * H + 100, 7 * H + 120, 7 * H + 130, 2],
      },
    ],
    events: [],
  };

  it("still plays: four numbers per call, coloured by service and delay, with no stop names", () => {
    expect(callStride(old)).toBe(4);
    const v = old.vehicles[0]!;
    const calls = vehicleCalls(old, v);
    expect(calls.map((c) => [c.planned_s, c.kind, c.stop])).toEqual([
      [7 * H, 1, null],
      [7 * H + 100, 2, null],
    ]);
    expect(callStop(old, calls[0]!)).toBeNull();
    expect(vehiclesAt(old, 7 * H + 110)[0]!.service).toEqual({ in_service: true, delay_s: 10 });
    expect(vehicleStatus(old, v, 7 * H + 50)).toBe("in_service");
    expect(withStations(old, null, 300)).toBe(old);
    expect(withNetworkStops(old, [])).toBe(old);
  });
});

describe("a road run replay's stops", () => {
  const road: Replay = {
    version: 1,
    begin: 7 * H,
    frame_s: 10,
    frames: 2,
    lines: [{ index: 1, name: "Bus 1", color: "#f00", mode: "bus" }],
    vehicles: [
      {
        id: "L1v0",
        line: 1,
        number: 1,
        slot_out: null,
        slot_in: null,
        f0: 0,
        s: [],
        st: [
          7 * H,
          7 * H,
          7 * H,
          1,
          0,
          7 * H + 360,
          7 * H + 370,
          7 * H + 390,
          0,
          1,
          7 * H + 600,
          -1,
          -1,
          2,
          0,
        ],
      },
    ],
    // The worker counts points from the line's first end stop: A (id 10) is 0, B (id 11) is 1.
    stops: [
      { id: "road:1:0", name: "A", at: [8.5, 47.37] },
      { id: "road:1:1", name: "B", at: [8.51, 47.37] },
    ],
    events: [],
  };

  it("are named by the network's ids from the project's street lines, with the line's catalogue vehicle", () => {
    expect(roadStopPlace("road:1:3")).toEqual({ line: 1, point: 3 });
    expect(roadStopPlace("rail:x")).toBeNull();
    const lines = [bus(60, "Other"), { ...bus(), vehicle: "solaris-urbino-12" }];
    const r = withNetworkStops(road, lines);
    expect(r.stops!.map((s) => s.id)).toEqual(["s1:street-Bus 1:10", "s1:street-Bus 1:11"]);
    expect(r.vehicles[0]!.catalogue).toBe("solaris-urbino-12");
    const tt = projectTimetable(lines, null, [])!;
    for (const s of r.stops!) expect(tt.stops.some((x) => x.stop_id === s.id)).toBe(true);
    expect(vehicleCalls(r, r.vehicles[0]!).map((c) => callStop(r, c)!.name)).toEqual(["A", "B", "A"]);
  });

  it("keep their road id where the line changed since the run", () => {
    const renamed = bus();
    renamed.view = {
      ...renamed.view,
      points: renamed.view.points.map((p) => (p.id === 11 ? { ...p, name: "Bravo" } : p)),
    };
    const r = withNetworkStops(road, [bus(), renamed]);
    expect(r.stops!.map((s) => s.id)).toEqual(["s1:street-Bus 1:10", "road:1:1"]);
  });

  it("get the merged station of the network's grouping", () => {
    const lines = [bus(60, "Other"), bus()];
    const tt = projectTimetable(lines, null, []) as Timetable;
    const r = withStations(withNetworkStops(road, lines), tt, 300);
    const stations = networkOf(tt, 300).stations;
    const a = stations.find((s) => s.stopIds.includes("s1:street-Bus 1:10"))!;
    expect(r.stops![0]!.station).toBe(a.id);
    // Both lines' stop A have the same name at the same place: one station.
    expect(a.stopIds).toContain("s0:street-Other:10");
    // A stop not in the network has none.
    const lone = withStations({ ...road, stops: [{ id: "road:9:0", name: "X", at: null }] }, tt, 300);
    expect(lone.stops![0]!.station).toBeUndefined();
  });
});
