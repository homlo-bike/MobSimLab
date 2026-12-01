import { describe, expect, it } from "vitest";
import { shortTrips } from "../src/features/journey-planner/shortTrips";
import type { Timetable } from "../src/features/journey-planner/types";

const stop = (id: string, name: string) => ({ stop_id: id, stop_name: name, stop_lat: 0, stop_lon: 0 });
const trip = (id: string, dir: number, ...stops: string[]) => ({
  trip_id: id,
  route_id: "RE1",
  direction_id: dir,
  stop_times: stops.map((s, i) => ({
    stop_id: s,
    stop_sequence: i + 1,
    arrival_time: i * 60,
    departure_time: i * 60,
  })),
});

describe("short trips", () => {
  it("finds a trip that ends short of where its line usually ends (B084)", () => {
    const tt: Timetable = {
      stops: [stop("d", "Daraa"), stop("q", "Qadam"), stop("h1", "Homs"), stop("h2", "Homs")],
      routes: [],
      trips: [
        trip("a", 0, "d", "q", "h1"),
        trip("b", 0, "d", "q", "h2"),
        trip("c", 0, "d", "q"),
        trip("r", 1, "h1", "q", "d"),
      ],
      transfers: [],
      frequency_patterns: [],
    };
    // Another platform of the usual end is no short trip; the other direction has its own usual end.
    expect([...shortTrips(tt)]).toEqual([["c", "Qadam"]]);
    expect(shortTrips(null).size).toBe(0);
  });
});
