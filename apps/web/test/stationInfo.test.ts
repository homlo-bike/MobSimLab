/** What the replay's station pop-up computes about a station at a moment (road-sim/stationInfo.ts). */
import { describe, expect, it } from "vitest";
import type { Timetable } from "../src/features/journey-planner/types";
import type { SchematicNetwork } from "../src/features/schematic/lines";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import {
  destinationsOf,
  partIdOf,
  punctuality,
  stationDepartures,
  stationParts,
  stationSymbols,
} from "../src/features/road-sim/stationInfo";
import type { Replay } from "../src/features/road-sim/types";

const H = 3600;
const M = 60;
const T7 = 7 * H;

/**
 * An interchange "A" (a bus stop and a metro platform) and two stops elsewhere. The bus runs two trips from
 * the bus stop out to Bellevue and back; the metro runs out to the Zoo, turns there and comes back.
 */
const REPLAY: Replay = {
  version: 1,
  begin: T7,
  frame_s: 10,
  frames: 360,
  lines: [
    { index: 0, name: "2", color: "#dc2626", mode: "bus" },
    { index: 1, name: "M1", color: "#1d4ed8", mode: "metro" },
  ],
  stops: [
    { id: "s0:street-2:1", name: "Hauptbahnhof", station: "A", at: [8.5, 47.37] },
    { id: "rail:p3.0.l", name: "Hauptbahnhof", station: "A", platform: "1", at: [8.5, 47.3707] },
    { id: "s0:street-2:2", name: "Bellevue", station: "B", at: [8.545, 47.366] },
    { id: "rail:p4.0.l", name: "Zoo", station: "C", platform: "2", at: [8.57, 47.38] },
  ],
  vehicles: [
    {
      id: "street:0:0",
      line: 0,
      number: 1,
      slot_out: null,
      slot_in: null,
      f0: 0,
      s: [],
      st: [
        [T7, T7, T7, 1, 0],
        [T7 + 10 * M, T7 + 10 * M, T7 + 11 * M, 0, 2],
        [T7 + 20 * M, T7 + 21 * M, T7 + 22 * M, 1, 0],
        [T7 + 30 * M, -1, -1, 0, 2],
        [T7 + 40 * M, -1, -1, 2, 0],
      ].flat(),
    },
    {
      id: "rail:0",
      line: 1,
      number: 4,
      slot_out: null,
      slot_in: null,
      f0: 0,
      s: [],
      st: [
        [T7 + 5 * M, T7 + 4 * M, T7 + 5 * M, 0, 1],
        [T7 + 15 * M, T7 + 15 * M, T7 + 16 * M, 0, 3],
        [T7 + 20 * M, T7 + 19 * M, T7 + 20 * M, 0, 3],
        [T7 + 30 * M, T7 + 30 * M, T7 + 31 * M, 2, 1],
      ].flat(),
    },
  ],
  events: [],
};

const TIMETABLE: Timetable = {
  stops: [
    { stop_id: "s0:street-2:1", stop_name: "Hauptbahnhof", stop_lat: 47.37, stop_lon: 8.5 },
    {
      stop_id: "rail:p3.0.l",
      stop_name: "Hauptbahnhof",
      stop_lat: 47.3707,
      stop_lon: 8.5,
      platform_code: "1",
    },
    {
      stop_id: "rail:p3.0.r",
      stop_name: "Hauptbahnhof",
      stop_lat: 47.3707,
      stop_lon: 8.5,
      platform_code: "2",
    },
    { stop_id: "s0:street-2:2", stop_name: "Bellevue", stop_lat: 47.366, stop_lon: 8.545 },
    { stop_id: "rail:p4.0.l", stop_name: "Zoo Station", stop_lat: 47.38, stop_lon: 8.57 },
  ],
  routes: [
    { route_id: "street:0", route_short_name: "2", mode: "bus" },
    { route_id: "rail:M1", route_short_name: "M1", mode: "metro" },
  ],
  trips: [
    {
      trip_id: "out",
      route_id: "rail:M1",
      stop_times: [
        { stop_id: "rail:p4.0.l", stop_sequence: 2, arrival_time: 0, departure_time: 0 },
        { stop_id: "rail:p3.0.l", stop_sequence: 1, arrival_time: 0, departure_time: 0 },
      ],
    },
    {
      trip_id: "back",
      route_id: "rail:M1",
      stop_times: [
        { stop_id: "rail:p4.0.l", stop_sequence: 1, arrival_time: 0, departure_time: 0 },
        { stop_id: "rail:p3.0.r", stop_sequence: 2, arrival_time: 0, departure_time: 0 },
      ],
    },
  ],
  transfers: [],
  frequency_patterns: [
    {
      pattern_id: "street-2-0",
      route_id: "street:0",
      stops: [
        { stop_id: "s0:street-2:1", run_time: 0, dwell_time: 0 },
        { stop_id: "s0:street-2:2", run_time: 0, dwell_time: 0 },
      ],
      periods: [],
    },
    {
      pattern_id: "street-2-1",
      route_id: "street:0",
      stops: [
        { stop_id: "s0:street-2:2", run_time: 0, dwell_time: 0 },
        { stop_id: "s0:street-2:1", run_time: 0, dwell_time: 0 },
      ],
      periods: [],
    },
  ],
};

describe("the next departures from a station", () => {
  const dest = destinationsOf(TIMETABLE);

  it("lists the calls at all of a merged station's stops, soonest first, with line, destination and stop", () => {
    const d = stationDepartures(REPLAY, "A", T7 + M, dest);
    expect(d.map((x) => [x.vehicle, x.stop.id, x.destination, x.depart_s, x.delay_s, x.estimated])).toEqual([
      ["rail:0", "rail:p3.0.l", "Zoo", T7 + 5 * M, 0, false],
      ["street:0:0", "s0:street-2:1", "Bellevue", T7 + 22 * M, 2 * M, false],
    ]);
  });

  it("leaves out calls the vehicle has left, and where it ends its trip or its service", () => {
    // At 7:23 the bus has left; the metro's call back at the interchange ends its service.
    expect(stationDepartures(REPLAY, "A", T7 + 23 * M, dest)).toEqual([]);
    // At the Zoo the train arrives at 7:15 and turns: it leaves on its way back at 7:20, not at 7:16.
    const zoo = stationDepartures(REPLAY, "C", T7 + 10 * M, dest);
    expect(zoo.map((x) => [x.depart_s, x.destination])).toEqual([[T7 + 20 * M, "Hauptbahnhof"]]);
  });

  it("counts a vehicle standing at the stop, and keeps only the next three", () => {
    const now = stationDepartures(REPLAY, "A", T7 + 4.5 * M, dest);
    expect(now[0]).toMatchObject({ vehicle: "rail:0", here: true });
    expect(stationDepartures(REPLAY, "A", T7 + M, dest, 1)).toHaveLength(1);
  });

  it("estimates a call the vehicle did not reach in the replay from its delay now", () => {
    const d = stationDepartures(REPLAY, "B", T7 + 25 * M, dest);
    // Left its last stop 2 min late: due at Bellevue at 7:30, so 7:32.
    expect(d).toEqual([
      expect.objectContaining({
        depart_s: T7 + 32 * M,
        delay_s: 2 * M,
        estimated: true,
        destination: "Hauptbahnhof",
      }),
    ]);
  });

  it("names the destination from the replay's own trip without a network", () => {
    const d = stationDepartures(REPLAY, "A", T7 + M);
    // The bus runs a circuit: its trip ends back at the interchange.
    expect(d.map((x) => x.destination)).toEqual(["Zoo", "Hauptbahnhof"]);
  });

  it("takes the destination of the vehicle's own line where lines share stops", () => {
    const stop = (id: string, station: string) => ({ id, name: id, station, at: null });
    const r: Replay = {
      ...REPLAY,
      stops: [stop("A", "a"), stop("B", "b"), stop("C", "c"), stop("D", "d")],
      vehicles: [
        {
          ...REPLAY.vehicles[0]!,
          id: "street:2:0",
          st: [
            [T7, -1, T7, 1, 0],
            [T7 + M, -1, T7 + M, 0, 1],
            [T7 + 2 * M, -1, T7 + 2 * M, 0, 3],
            [T7 + 3 * M, -1, -1, 2, 3],
          ].flat(),
        },
      ],
    };
    const tt = (route: string, ids: string[]) => ({
      trip_id: route,
      route_id: route,
      stop_times: ids.map((stop_id, i) => ({
        stop_id,
        stop_sequence: i,
        arrival_time: 0,
        departure_time: 0,
      })),
    });
    const net = destinationsOf({
      ...TIMETABLE,
      stops: ["A", "B", "C", "D"].map((id) => ({ stop_id: id, stop_name: id, stop_lat: 0, stop_lon: 0 })),
      trips: [tt("r1", ["A", "B", "C"]), tt("r2", ["A", "B", "D"])],
      frequency_patterns: [],
    });
    expect(stationDepartures(r, "a", T7 - M, net).map((x) => x.destination)).toEqual(["D"]);
    // A short turn A→B listed before the full trip A→B→D: the full-trip vehicle goes on to D.
    const short = destinationsOf({
      ...TIMETABLE,
      stops: ["A", "B", "D"].map((id) => ({ stop_id: id, stop_name: id, stop_lat: 0, stop_lon: 0 })),
      trips: [tt("short", ["A", "B"]), tt("full", ["A", "B", "D"])],
      frequency_patterns: [],
    });
    expect(stationDepartures(r, "a", T7 - M, short).map((x) => x.destination)).toEqual(["D"]);
  });

  it("leaves out calls a vehicle will not reach once its track has ended, or when it never left", () => {
    // Its track (frames 0 to 9) ends at 7:01:30 and it never got to Bellevue at 7:30.
    const stuck = {
      ...REPLAY.vehicles[0]!,
      f0: 0,
      s: Array.from({ length: 10 }, () => [0, 0, 0, 0, -1]).flat(),
    };
    expect(
      stationDepartures({ ...REPLAY, vehicles: [stuck] }, "B", T7 + 25 * M, destinationsOf(TIMETABLE)),
    ).toEqual([]);
    const never = { ...REPLAY.vehicles[0]!, f0: -1 };
    expect(stationDepartures({ ...REPLAY, vehicles: [never] }, "B", T7 + 25 * M)).toEqual([]);
  });

  it("has none in a replay without stop references, or for a station no stop is part of", () => {
    const old: Replay = {
      ...REPLAY,
      stops: undefined,
      vehicles: REPLAY.vehicles.map((v) => ({ ...v, st: [] })),
    };
    expect(stationDepartures(old, "A", T7)).toEqual([]);
    expect(stationDepartures(REPLAY, "nowhere", T7)).toEqual([]);
  });

  it("puts a delay in the project's punctuality bands", () => {
    const v = { on_time_min: 1, late_min: 3 };
    expect(punctuality(-120, v)).toBe("on_time");
    expect(punctuality(60, v)).toBe("on_time");
    expect(punctuality(61, v)).toBe("late");
    expect(punctuality(181, v)).toBe("very_late");
  });
});

describe("what a station is made of", () => {
  it("lists its modes with their platforms or how many stops", () => {
    const ids = ["s0:street-2:1", "rail:p3.0.l", "rail:p3.0.r"];
    expect(stationParts(TIMETABLE, ids)).toEqual([
      { mode: "bus", platforms: [], stops: 1 },
      { mode: "metro", platforms: ["1", "2"], stops: 2 },
    ]);
    expect(stationParts(null, ids)).toEqual([]);
  });

  it("finds the drawn railway station and street stop of a network stop", () => {
    const lines = [{ view: { points: [{ id: 7 }, { id: 9 }] } }] as unknown as SavedStreetLine[];
    expect(partIdOf("rail:p12.3.r", lines)).toBe("rail:12");
    expect(partIdOf("s0:street-Line 2:9", lines)).toBe("street:0:1");
    expect(partIdOf("s0:street-Line 2:8", lines)).toBeNull();
    expect(partIdOf("plugin:ferry:1", lines)).toBeNull();
  });

  it("gathers the facilities of its stops and the statuses of their diagram stations", () => {
    const lines = [{ view: { points: [{ id: 1 }] } }] as unknown as SavedStreetLine[];
    const part = (id: string, features: string[]) => ({ id, features }) as never;
    const net = {
      stations: [
        {
          key: "hauptbahnhof",
          parts: [part("rail:3", ["elevator", "step_free"]), part("street:0:0", ["toilets"])],
        },
        { key: "zoo", parts: [part("rail:4", ["ramp"])] },
      ],
      lines: [],
    } as unknown as SchematicNetwork;
    const statuses = { hauptbahnhof: ["central_station" as const], zoo: ["closed" as const] };
    expect(stationSymbols(["rail:p3.0.l", "s0:street-2:1"], net, lines, statuses)).toEqual({
      features: ["step_free", "elevator", "toilets"],
      statuses: ["central_station"],
    });
    expect(stationSymbols(["rail:p3.0.l"], null, lines, statuses)).toEqual({ features: [], statuses: [] });
  });
});
