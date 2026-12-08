import { describe, expect, it, vi } from "vitest";
import { fareValue } from "../src/features/fares/model";
import {
  drawnStops,
  journeyFare,
  rideStops,
  withStopFacts,
  type StopFacts,
} from "../src/features/journey-planner/stations";
import { parkTargets, routePark, PARK_STATIONS } from "../src/features/journey-planner/walks";
import type { SchematicNetwork } from "../src/features/schematic/lines";
import type { Journey, Leg, LonLat, Stop, Timetable } from "../src/features/journey-planner/types";
import type { WalkEngine } from "../src/features/walk/types";

const stop = (stop_id: string, lon: number, lat = 50): Stop => ({
  stop_id,
  stop_name: stop_id,
  stop_lat: lat,
  stop_lon: lon,
});

/** Three stops 1 km apart along a line, run as trips and as a frequency pattern. */
const TT: Timetable = {
  stops: [
    stop("a", 10),
    stop("b", 10.014),
    stop("c", 10.028),
    { ...stop("g", 10.1), wheelchair_boarding: 1 },
  ],
  routes: [{ route_id: "L", route_short_name: "L", mode: "bus" }],
  trips: [
    {
      trip_id: "t1",
      route_id: "L",
      stop_times: ["a", "b", "c"].map((stop_id, i) => ({
        stop_id,
        stop_sequence: i,
        arrival_time: 3600 + i * 120,
        departure_time: 3600 + i * 120,
      })),
    },
  ],
  transfers: [],
  frequency_patterns: [
    {
      pattern_id: "p",
      route_id: "L",
      stops: ["c", "b", "a"].map((stop_id) => ({ stop_id, run_time: 120, dwell_time: 0 })),
      periods: [{ start_time: 3600, end_time: 7200, headway_secs: 600, kind: "peak" }],
    },
  ],
};

const part = (id: string, lonlat: LonLat, features: string[]) => ({
  id,
  source: "street" as const,
  mode: "bus",
  platforms: null,
  level: null,
  features: features as never,
  lonlat,
});

/** Stops a and b drawn: a with a ramp and bike parking at a park and ride station, b with nothing recorded. */
const NET: SchematicNetwork = {
  stations: [
    { key: "A", name: "A", lonlat: [10, 50], parts: [part("s:a", [10.0001, 50], ["ramp", "bike_parking"])] },
    { key: "B", name: "B", lonlat: [10.014, 50], parts: [part("s:b", [10.014, 50.0001], [])] },
  ],
  lines: [],
};

function ride(from: string, to: string, trip_id: string): Extract<Leg, { type: "ride" }> {
  const place = (s: string) => ({ name: s, stop_id: s, lon: 0, lat: 0 });
  return {
    type: "ride",
    route_id: "L",
    route_short_name: "L",
    mode: "bus",
    trip_id,
    from: place(from),
    to: place(to),
    start_s: 0,
    end_s: 0,
    intermediate_stops: 0,
    guaranteed: false,
  };
}

const withRides = (...legs: Leg[]) => ({ legs }) as unknown as Journey;

describe("journey planner stations", () => {
  it("marks stops step-free from the drawn stop beside them and keeps the feed's value elsewhere", () => {
    const drawn = drawnStops(NET, { pins: {}, labels: {}, statuses: { A: ["park_and_ride"] } }, false);
    expect(drawn).toEqual([
      { lonlat: [10.0001, 50], stepFree: true, bike: true, parkRide: true, zone: null },
      { lonlat: [10.014, 50.0001], stepFree: null, bike: false, parkRide: false, zone: null },
    ]);
    const { timetable, facts } = withStopFacts(TT, drawn);
    const wheelchair = Object.fromEntries(timetable.stops.map((s) => [s.stop_id, s.wheelchair_boarding]));
    // Nothing recorded about b counts as not step-free; c has no drawn stop and no value; g keeps its feed's.
    expect(wheelchair).toEqual({ a: 1, b: 2, c: undefined, g: 1 });
    expect(facts.get("a")).toEqual({ bike: true, parkRide: true, zone: null });
    expect(facts.has("c")).toBe(false);
    // Nothing drawn: the timetable is the same.
    expect(withStopFacts(TT, []).timetable).toBe(TT);
  });

  it("lists the stops a ride passes on a trip, a frequency pattern and a trip that runs on", () => {
    expect(rideStops(TT, ride("a", "c", "t1"))).toEqual(["a", "b", "c"]);
    expect(rideStops(TT, ride("c", "b", "p@3600"))).toEqual(["c", "b"]);
    expect(rideStops(TT, ride("b", "b", "t1+p@3840"))).toEqual(["b", "c", "b"]);
    // Not in the timetable: only the ends.
    expect(rideStops(TT, ride("a", "c", "gone"))).toEqual(["a", "c"]);
  });

  it("prices a journey as one ticket under the fare structure, changes free", () => {
    const facts = new Map<string, StopFacts>([
      ["a", { bike: false, parkRide: false, zone: "z1" }],
      ["b", { bike: false, parkRide: false, zone: "z1" }],
      ["c", { bike: false, parkRide: false, zone: "" }],
    ]);
    const j = withRides(ride("a", "b", "t1"), ride("b", "c", "t1"));
    const flat = journeyFare(j, TT, facts, "flat", undefined)!;
    expect(flat.intl).toBeCloseTo(fareValue("fare.flat", undefined)[1]);
    // Two rides, one ticket: z1 and the stop outside every zone.
    const zonal = journeyFare(j, TT, facts, "zonal", {
      "fare.zonal.first_zone": 2,
      "fare.zonal.extra_zone": 0.5,
    })!;
    expect(zonal).toMatchObject({ zones: 2, intl: 2.5 });
    const dist = journeyFare(j, TT, facts, "distance", {
      "fare.distance.base": 1,
      "fare.distance.per_km": 0.5,
      "fare.distance.max": 10,
    })!;
    expect(dist.km).toBeCloseTo(2, 1);
    expect(dist.intl).toBeCloseTo(2, 1);
    // No zones drawn: one zone. No ride: no fare.
    expect(journeyFare(j, TT, new Map(), "zonal", undefined)!.zones).toBe(1);
    expect(journeyFare(withRides(), TT, facts, "flat", undefined)).toBeNull();
  });

  it("drives to the nearest stations within reach along the streets and adds the time to park", async () => {
    const far = stop("far", 11);
    const { stops, tiles } = parkTargets([10, 50], [...TT.stops, far], 8000);
    expect(stops.map((s) => s.stop_id)).toEqual(["a", "b", "c", "g"].slice(0, PARK_STATIONS));
    expect(tiles.length).toBeGreaterThan(0);
    const walkPaths = vi.fn<NonNullable<WalkEngine["walkPaths"]>>((point, others) =>
      others.map((o, i) =>
        i === 1 ? null : { distance_m: i === 3 ? 9000 : 1200, duration_s: 144, path: [point, o] },
      ),
    );
    const got = await routePark({ walkPaths } as unknown as WalkEngine, [10, 50], "car", stops, {
      speedKmh: 30,
      maxM: 8000,
      parkS: 300,
    });
    // b cannot be reached and g is too far by road.
    expect(got.park).toEqual([
      { stop_id: "a", mode: "car", distance_m: 1200, duration_s: 444, park_s: 300 },
      { stop_id: "c", mode: "car", distance_m: 1200, duration_s: 444, park_s: 300 },
    ]);
    expect(got.paths.get("c")).toHaveLength(2);
    // Timed at the driving speed, on the flat, with no waits at crossings (they are in the speed).
    expect(walkPaths.mock.calls[0]![4]).toMatchObject({
      walk_speed_kmh: 30,
      walk_slope_k: 0,
      crossing_delay_s: 0,
    });
  });
});
