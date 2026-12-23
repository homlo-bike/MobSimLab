/**
 * The passenger figures of the replay's pop-ups (road-sim/replayRiders.ts, sim-lab/replayRidersSource.ts): each
 * line's riders per link and hour from the passenger loads, matched to the replay's stops; a station's average
 * passengers a day on a weekday, a weekend day and a holiday, in all and by mode; and the station card's row.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { lineLoad, type LineLoad, type LoadLine } from "../src/features/capacity/loads";
import type { Timetable } from "../src/features/journey-planner/types";
import type { ReplayDeck } from "../src/features/road-sim/replayDeck";
import { ridersOnBoard, type Call } from "../src/features/road-sim/replayInfo";
import { ReplayNetwork, type ReplayStation } from "../src/features/road-sim/replayNetwork";
import {
  hourLinkRiders,
  type LineStopBoardings,
  ReplayRiders,
  type ReplayRidersSource,
  stationPassengers,
  useReplayPassengers,
} from "../src/features/road-sim/replayRiders";
import { StationCard } from "../src/features/road-sim/StationCard";
import type { Replay } from "../src/features/road-sim/types";
import { dayShares, forDayType } from "../src/features/sim-lab/replayRidersSource";
import { vehicleVisualsFrom } from "../src/workspace/preferences";

afterEach(cleanup);

const H = 3600;
const SHARES = { peakHour: 0.1, peakDirection: 0.6 };

const REPLAY: Replay = {
  version: 1,
  begin: 7 * H,
  frame_s: 10,
  frames: 720,
  lines: [{ index: 0, name: "12", color: "#dc2626", mode: "bus" }],
  stops: [
    { id: "s0:street-12:1", name: "Central", at: [8.5, 47.37] },
    { id: "s0:street-12:2", name: "  university ", at: [8.54, 47.36] },
    { id: "s0:street-12:3", name: "Airport", at: [8.57, 47.38] },
  ],
  vehicles: [],
  events: [],
};

function load(id: string, hours: LineLoad["hours"]): LineLoad {
  return { id, name: id, daily: 1, busiest: null, left_behind: 0, missing: [], hours };
}

describe("riders on each link and hour", () => {
  it("are kept by hour with the vehicles of the hour, both directions, as the loads count them", () => {
    const line: LoadLine = {
      id: "l",
      name: "L",
      sequences: [
        ["A", "B", "C"],
        ["C", "B", "A"],
      ],
      loop: false,
      boardings: { A: 1000, B: 500, C: 1000 },
      capacity: 100,
      perHour: (h) => (h < 8 * H ? 10 : 6),
    };
    const r = lineLoad(line, 7 * H, 9 * H, SHARES);
    expect(r.hours!.map((h) => [h.hour_s, h.vehicles, h.links.length])).toEqual([
      [7 * H, 10, 4],
      [8 * H, 6, 4],
    ]);
    // The busiest hour's links are the same riders.
    const busiest = r.hours!.find((h) => h.hour_s === r.busiest!.hour_s)!;
    expect(busiest.links.map(([from, to, riders]) => ({ from, to, riders }))).toEqual(
      r.links!.map(({ from, to, riders }) => ({ from, to, riders })),
    );
  });

  it("are matched to the replay's stops by name, adding up every line where no load has the line's name", () => {
    const riders = hourLinkRiders(REPLAY, {
      "street:0": load("street:0", [{ hour_s: 7 * H, vehicles: 6, links: [["Central", "University", 300]] }]),
      "street:1": load("street:1", [
        { hour_s: 7 * H, vehicles: 4, links: [["central", "University", 100]] },
        { hour_s: 8 * H, vehicles: 4, links: [["University", "Airport", 80]] },
      ]),
    })(0);
    expect(riders(7 * H, 0, 1)).toEqual({ riders: 400, vehicles: 10 });
    expect(riders(8 * H, 1, 2)).toEqual({ riders: 80, vehicles: 4 });
    // The other direction, another hour, a stop the replay does not have: none.
    expect(riders(7 * H, 1, 0)).toBeNull();
    expect(riders(9 * H, 0, 1)).toBeNull();
    expect(riders(7 * H, 0, 9)).toBeNull();
  });

  it("keep each line's own figures where a bus and a tram share a link", () => {
    const replay: Replay = {
      ...REPLAY,
      lines: [
        { index: 0, name: "12", color: "#dc2626", mode: "bus" },
        { index: 1, name: "T1", color: "#16a34a", mode: "tram" },
      ],
    };
    const of = hourLinkRiders(replay, {
      "street:0": {
        ...load("street:0", [{ hour_s: 7 * H, vehicles: 6, links: [["Central", "University", 120]] }]),
        name: "12",
      },
      "rail:T1": {
        ...load("rail:T1", [{ hour_s: 7 * H, vehicles: 4, links: [["Central", "University", 800]] }]),
        name: "t1",
      },
    });
    expect(of(0)(7 * H, 0, 1)).toEqual({ riders: 120, vehicles: 6 });
    expect(of(1)(7 * H, 0, 1)).toEqual({ riders: 800, vehicles: 4 });
    // A line without loads of its own: both added up.
    expect(of(7)(7 * H, 0, 1)).toEqual({ riders: 920, vehicles: 10 });
    expect(of(1)).toBe(of(1));
  });

  it("scale by the replay's day type and give the vehicle's crowding on its leg", () => {
    const loads = {
      "street:0": load("street:0", [
        { hour_s: 7 * H, vehicles: 10, links: [["Central", "University", 1000]] },
      ]),
    };
    const call = (i: number, at: number, stop: number): Call => ({
      index: i,
      planned_s: at,
      arrive_s: at,
      depart_s: at,
      kind: i === 0 ? 1 : 0,
      stop,
    });
    const calls = [call(0, 7 * H + 600, 0), call(1, 7 * H + 1200, 1)];
    const at = 7 * H + 900;
    const weekday = ridersOnBoard(calls, at, "in_service", hourLinkRiders(REPLAY, loads)(0), {
      places: 120,
      seats: 40,
    });
    expect(weekday?.riders).toBe(100);
    expect(weekday?.level).toBe("standing");
    const sunday = ridersOnBoard(calls, at, "in_service", hourLinkRiders(REPLAY, loads, 0.3)(0), {
      places: 120,
      seats: 40,
    });
    expect(sunday?.riders).toBeCloseTo(30);
    expect(sunday?.level).toBe("seats_free");
  });
});

const TIMETABLE: Timetable = {
  stops: [
    { stop_id: "s0:street-12:1", stop_name: "Central", stop_lat: 47.37, stop_lon: 8.5 },
    { stop_id: "rail:p0.0.l", stop_name: "Central", stop_lat: 47.3707, stop_lon: 8.5, platform_code: "1" },
    { stop_id: "rail:p0.0.r", stop_name: "Central", stop_lat: 47.3707, stop_lon: 8.5, platform_code: "2" },
  ],
  routes: [
    { route_id: "street:0", route_short_name: "12", mode: "bus" },
    { route_id: "rail:M1", route_short_name: "M1", mode: "metro" },
  ],
  trips: [
    {
      trip_id: "m1",
      route_id: "rail:M1",
      stop_times: [{ stop_id: "rail:p0.0.l", stop_sequence: 1, arrival_time: 0, departure_time: 0 }],
    },
    {
      trip_id: "m2",
      route_id: "rail:M1",
      stop_times: [{ stop_id: "rail:p0.0.r", stop_sequence: 1, arrival_time: 0, departure_time: 0 }],
    },
  ],
  transfers: [],
  frequency_patterns: [
    {
      pattern_id: "p",
      route_id: "street:0",
      stops: [{ stop_id: "s0:street-12:1", run_time: 0, dwell_time: 0 }],
      periods: [],
    },
  ],
};

const STATION: ReplayStation = {
  id: "st0",
  name: "Central",
  at: [8.5, 47.37],
  stopIds: ["s0:street-12:1", "rail:p0.0.l", "rail:p0.0.r"],
  modes: ["bus", "metro"],
  lines: [],
};

const BOARDINGS: Record<string, Record<string, LineStopBoardings>> = {
  "street:0": { Central: { weekday: 1200, source: "estimate" }, Other: { weekday: 99, source: "estimate" } },
  "rail:M1": { central: { weekday: 8800, source: "own" } },
};

describe("a station's passengers a day", () => {
  it("add every line's boardings at its stops once, on a weekday, a weekend day and a holiday, by mode", () => {
    const p = stationPassengers(TIMETABLE, STATION.stopIds, BOARDINGS, { weekend: 0.5, holiday: 0.25 });
    expect(p).toEqual({
      total: { weekday: 10000, weekend: 5000, holiday: 2500 },
      parts: [
        { mode: "metro", weekday: 8800, weekend: 4400, holiday: 2200 },
        { mode: "bus", weekday: 1200, weekend: 600, holiday: 300 },
      ],
      sources: ["own", "estimate"],
    });
  });

  it("are none without boardings at the station", () => {
    expect(stationPassengers(TIMETABLE, STATION.stopIds, {}, { weekend: 1, holiday: 1 })).toBeNull();
    expect(stationPassengers(null, STATION.stopIds, BOARDINGS, { weekend: 1, holiday: 1 })).toBeNull();
  });

  it("take the weekend as the mean of its two days, or the rest day's in a one-day weekend", () => {
    const values = {
      "benefit.ridership.saturday_share": 0.6,
      "benefit.ridership.sunday_share": 0.4,
      "benefit.ridership.holiday_share": 0.3,
    };
    expect(dayShares({ values, calendar: { weekend: { rest: 0, second: 6 } } })).toEqual({
      weekend: 0.5,
      holiday: 0.3,
    });
    expect(dayShares({ values, calendar: { weekend: { rest: 5 } } }).weekend).toBe(0.4);
  });

  it("give a replay of a day type that day's share, and a period test a weekday's", () => {
    const source: ReplayRidersSource = {
      loads: async () => ({}),
      boardings: async () => ({}),
      shares: { weekend: 1, holiday: 1 },
      dayShare: 1,
    };
    const prefs = { values: { "benefit.ridership.holiday_share": 0.3 } };
    expect(forDayType(source, "holiday", prefs)?.dayShare).toBe(0.3);
    expect(forDayType(source, "test", prefs)).toBe(source);
    expect(forDayType(source, "weekday", prefs)).toBe(source);
    expect(forDayType(null, "holiday", prefs)).toBeNull();
  });
});

describe("the pop-ups' passenger figures", () => {
  const source: ReplayRidersSource = {
    loads: async (w) => ({
      "street:0": load("street:0", [
        { hour_s: w.from_s, vehicles: 2, links: [["Central", "University", 50]] },
      ]),
    }),
    boardings: async () => BOARDINGS,
    shares: { weekend: 0.5, holiday: 0.25 },
    dayShare: 1,
  };

  it("are worked out once the replay opens, and none without a source", async () => {
    let seen: ReturnType<typeof useReplayPassengers> = null;
    function Probe() {
      seen = useReplayPassengers(REPLAY);
      return null;
    }
    render(<Probe />);
    expect(seen).toBeNull();
    cleanup();
    await act(async () => {
      render(
        <ReplayRiders.Provider value={source}>
          <Probe />
        </ReplayRiders.Provider>,
      );
    });
    expect(seen!.ridersOf(0)(7 * H, 0, 1)).toEqual({ riders: 50, vehicles: 2 });
    expect(seen!.boardings).toBe(BOARDINGS);
  });

  it("show on the station card, with where they come from", () => {
    const deck = { time: () => 7 * H, onDraw: () => () => undefined };
    render(
      <ReplayNetwork.Provider value={{ timetable: TIMETABLE, sameNameM: 600 }}>
        <StationCard
          deck={deck as unknown as ReplayDeck}
          replay={REPLAY}
          station={STATION}
          visuals={vehicleVisualsFrom(null)}
          passengers={{
            ridersOf: () => () => null,
            boardings: BOARDINGS,
            shares: { weekend: 0.5, holiday: 0.25 },
          }}
        />
      </ReplayNetwork.Provider>,
    );
    const table = screen.getByRole("heading", { name: "Average daily passengers" }).nextElementSibling!;
    expect([...table.querySelectorAll("tr")].map((r) => r.textContent)).toEqual([
      "WeekdayWeekend dayPublic holiday",
      "All10,0005,0002,500",
      "Metro8,8004,4002,200",
      "Bus1,200600300",
    ]);
    expect(screen.getByText("From your own figure and the Tables estimate")).toBeTruthy();
  });

  it("leave the station card's row out without them", () => {
    const deck = { time: () => 7 * H, onDraw: () => () => undefined };
    render(
      <ReplayNetwork.Provider value={{ timetable: TIMETABLE, sameNameM: 600 }}>
        <StationCard
          deck={deck as unknown as ReplayDeck}
          replay={REPLAY}
          station={STATION}
          visuals={vehicleVisualsFrom(null)}
        />
      </ReplayNetwork.Provider>,
    );
    expect(screen.queryByText("Average daily passengers")).toBeNull();
  });
});
