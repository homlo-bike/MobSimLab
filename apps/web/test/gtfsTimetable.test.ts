import { describe, expect, it } from "vitest";
import { feedTimetable } from "../src/features/gtfs/timetable";
import type { GtfsFeed } from "../src/features/gtfs/types";
import type { Timetable } from "../src/features/journey-planner/types";

const at = (h: number, m = 0) => h * 3600 + m * 60;

/** Bus 7 every 10 min 7–9 and every 20 min after; a short-working on another sequence; tram T1 by pattern. */
function timetable(): Timetable {
  const trips: Timetable["trips"] = [];
  let n = 0;
  const bus = (dep: number, stops = ["q", "m", "s"]) =>
    trips.push({
      trip_id: `b${n++}`,
      route_id: "7",
      stop_times: stops.map((stop_id, i) => ({
        stop_id,
        stop_sequence: i + 1,
        arrival_time: dep + i * 240,
        departure_time: dep + i * 240 + (i > 0 && i < stops.length - 1 ? 20 : 0),
      })),
    });
  for (let t = at(7); t < at(9); t += 600) bus(t);
  for (let t = at(9); t <= at(18); t += 1200) bus(t);
  bus(at(12, 5), ["q", "m"]);
  return {
    stops: [
      { stop_id: "q", stop_name: "Quay", stop_lat: 50, stop_lon: 10 },
      { stop_id: "m", stop_name: "Market", stop_lat: 50.004, stop_lon: 10.006 },
      { stop_id: "s", stop_name: "Station", stop_lat: 50.008, stop_lon: 10.012 },
      { stop_id: "t1", stop_name: "West", stop_lat: 50, stop_lon: 10.02 },
      { stop_id: "t2", stop_name: "Centre", stop_lat: 50, stop_lon: 10.035 },
      { stop_id: "t3", stop_name: "East", stop_lat: 50, stop_lon: 10.05 },
    ],
    routes: [
      { route_id: "7", route_short_name: "7", mode: "bus" },
      { route_id: "T1", route_short_name: "T1", mode: "tram", route_color: "C0392B" },
      { route_id: "F", route_short_name: "F", mode: "ferry" },
    ],
    trips,
    transfers: [],
    frequency_patterns: [
      {
        pattern_id: "p1",
        route_id: "T1",
        stops: [
          { stop_id: "t1", run_time: 0, dwell_time: 0 },
          { stop_id: "t2", run_time: 120, dwell_time: 25 },
          { stop_id: "t3", run_time: 120, dwell_time: 0 },
        ],
        periods: [
          { start_time: at(6), end_time: at(9), headway_secs: 300, kind: "peak" },
          { start_time: at(9), end_time: at(23), headway_secs: 600, kind: "off_peak" },
        ],
      },
    ],
  };
}

const feed = (over: Partial<GtfsFeed> = {}): GtfsFeed => ({
  id: "f1",
  name: "harbour.zip",
  importedAt: "2026-11-15T00:00:00Z",
  summary: {
    agencies: ["Harbour"],
    date: "20261118",
    routes: 3,
    stops: 6,
    trips: 0,
    patterns: 1,
    outside: 0,
    warnings: [],
  },
  timetable: timetable(),
  ...over,
});

describe("a feed's timetable", () => {
  it("leaves out the routes earlier versions turned into lines", () => {
    const left = feedTimetable(feed({ converted: ["T1"] }));
    expect(left.routes.map((r) => r.route_id)).toEqual(["7", "F"]);
    expect(left.frequency_patterns).toEqual([]);
    const plain = feed();
    expect(feedTimetable(plain)).toBe(plain.timetable);
  });
});
