import { describe, expect, it } from "vitest";
import type { ServiceDay } from "../src/features/journey-planner/network";
import {
  nightWindow,
  shortCycleMin,
  periodsWithNight,
  plannedTrips,
  validNight,
  turnsOnNewPoints,
  validShortTurn,
  type ShortTurn,
} from "../src/features/street-lines/serviceBands";
import { streetTimingFor } from "../src/features/timetables/dayTypes";

const H = 3600;
const day: ServiceDay = {
  firstS: 5 * H,
  lastS: 24 * H,
  peaks: [
    [7 * H, 9 * H],
    [16 * H, 19 * H],
  ],
};
const night = { fromMin: 23 * 60, toMin: 5 * 60, headwayMin: 30 };

describe("night band", () => {
  it("runs from its start to the next morning, after the day service", () => {
    expect(nightWindow(day, night)).toEqual([23 * H, 29 * H]);
    // A band that starts after midnight belongs to the night after this service day.
    expect(nightWindow(day, { fromMin: 60, toMin: 4 * 60, headwayMin: 30 })).toEqual([25 * H, 28 * H]);
  });

  it("replaces the day service inside its hours with its own headway", () => {
    const periods = periodsWithNight(day, 10 * 60, 20 * 60, night);
    const last = periods[periods.length - 1];
    expect(last).toMatchObject({ start_time: 23 * H, end_time: 29 * H, headway_secs: 30 * 60 });
    expect(periods.filter((p) => p.start_time < 23 * H).every((p) => p.end_time <= 23 * H)).toBe(true);
  });

  it("leaves the day service as it is without a usable band", () => {
    const plain = periodsWithNight(day, 600, 1200, undefined);
    expect(periodsWithNight(day, 600, 1200, { fromMin: 60, toMin: 60, headwayMin: 30 })).toEqual(plain);
    expect(validNight({ fromMin: 23 * 60, toMin: 5 * 60, headwayMin: 0 })).toBe(false);
  });

  it("counts night departures every night headway until the band ends", () => {
    const trips = plannedTrips(day, 600, 1200, night);
    const nightTrips = trips.filter((t) => t.night);
    expect(nightTrips.map((t) => t.at)).toEqual(Array.from({ length: 12 }, (_, i) => 23 * H + i * 1800));
    expect(trips.filter((t) => !t.night).every((t) => t.at < 23 * H)).toBe(true);
  });

  it("a Saturday without its own band runs the weekday's, one with its own runs that", () => {
    // A line saved with one night band, before lines had several: it reads as a list of one.
    const timing = {
      night,
      days: { saturday: { firstMin: 360, lastMin: 1380, peakHeadwayMin: 15, offPeakHeadwayMin: 20 } },
    };
    expect(streetTimingFor(timing, "saturday").bands).toEqual([night]);
    const own = { fromMin: 22 * 60, toMin: 6 * 60, headwayMin: 60 };
    const withOwn = { ...timing, days: { saturday: { ...timing.days.saturday, night: own } } };
    expect(streetTimingFor(withOwn, "saturday").bands).toEqual([own]);
    expect(streetTimingFor(withOwn, "weekday").bands).toEqual([night]);
    // A day type's own empty list: no band that day.
    const none = { ...timing, days: { saturday: { ...timing.days.saturday, bands: [] } } };
    expect(streetTimingFor(none, "saturday").bands).toBeUndefined();
  });

  it("runs several bands, each its own headway, the later one where two overlap", () => {
    const evening = { fromMin: 19 * 60, toMin: 23 * 60 + 30, headwayMin: 15 };
    const trips = plannedTrips(day, 600, 1200, [evening, night]);
    const at = (h: number) => trips.find((t) => t.at === h * H);
    expect(at(19)?.headwayS).toBe(900);
    expect(at(22.75)?.headwayS).toBe(900);
    // From 23:00 the night band runs (it comes later in the list).
    expect(at(23)?.headwayS).toBe(1800);
    expect(trips.some((t) => t.at === 23.25 * H)).toBe(false);
    expect(trips.filter((t) => t.night && t.at < 23 * H).length).toBe(16);
  });
});

describe("short turns", () => {
  const stops = [true, true, false, true, true];

  it("must turn at stops of the line and say which trips turn", () => {
    expect(validShortTurn({ turnAt: 1, backFrom: 3, trips: { every: 2 } }, stops)).toBe(true);
    expect(validShortTurn({ turnAt: 2, backFrom: 3, trips: { every: 2 } }, stops)).toBe(false);
    expect(validShortTurn({ turnAt: 1, backFrom: 9, trips: { every: 2 } }, stops)).toBe(false);
    expect(validShortTurn({ turnAt: 1, backFrom: 3, trips: { every: 5 as 2 } }, stops)).toBe(false);
    expect(validShortTurn({ turnAt: 1, backFrom: 3, trips: { fromMin: 480, toMin: 420 } }, stops)).toBe(
      false,
    );
  });

  it("turns a share of the departures short, spread evenly", () => {
    const turns: ShortTurn[] = [{ turnAt: 1, backFrom: 3, trips: { share: 0.3 } }];
    expect(validShortTurn(turns[0], stops)).toBe(true);
    expect(validShortTurn({ turnAt: 1, backFrom: 3, trips: { share: 0 } }, stops)).toBe(false);
    const trips = plannedTrips(day, 600, 1200, undefined, turns);
    const short = trips.filter((t) => t.turn === 0).length;
    expect(Math.abs(short - 0.3 * trips.length)).toBeLessThanOrEqual(1);
    // Never two short trips in a row at 30 %.
    expect(trips.some((t, i) => t.turn === 0 && trips[i + 1]?.turn === 0)).toBe(false);
  });

  it("turns every Nth departure of the day short", () => {
    const turns: ShortTurn[] = [{ turnAt: 1, backFrom: 3, trips: { every: 3 } }];
    const trips = plannedTrips(day, 600, 1200, undefined, turns);
    const plain = plannedTrips(day, 600, 1200, undefined);
    expect(trips.length).toBe(plain.length);
    expect(trips.map((t) => t.turn).slice(0, 6)).toEqual([null, null, 0, null, null, 0]);
  });

  it("adds short trips half a headway after each departure in its window", () => {
    const turns: ShortTurn[] = [{ turnAt: 1, backFrom: 3, trips: { fromMin: 7 * 60, toMin: 9 * 60 } }];
    const trips = plannedTrips(day, 600, 1200, undefined, turns);
    const extra = trips.filter((t) => t.turn === 0);
    expect(extra.length).toBe(12);
    expect(extra[0]?.at).toBe(7 * H + 300);
    expect(extra.every((t) => t.at >= 7 * H && t.at < 9 * H)).toBe(true);
    expect(trips.length).toBe(plannedTrips(day, 600, 1200, undefined).length + 12);
    // In time order.
    expect(trips.every((t, i) => i === 0 || (trips[i - 1]?.at ?? 0) <= t.at)).toBe(true);
  });
});

describe("night band and short turns in the timetable and the day's service", () => {
  it("the timetable runs the night band's headway after the day service", async () => {
    const { streetLineTimetable } = await import("../src/features/journey-planner/network");
    const point = (id: number, kind: "stop" | "end_stop", x: number) => ({
      id,
      seq: id,
      kind,
      name: `S${id}`,
      lonlat: [7.4 + x, 43.7] as [number, number],
      status: "ok" as const,
      message: null,
      bearing_deg: null,
      bay: null,
    });
    const leg = (index: number, from: number, to: number) =>
      ({ index, from, to, time_s: 300, coords: [], length_m: 1000 }) as never;
    const view = {
      points: [point(0, "end_stop", 0), point(1, "end_stop", 0.01)],
      legs: [leg(0, 0, 1), leg(1, 1, 0)],
      directions: [
        { direction: 0, stops: [0, 1], legs: [0], length_m: 1000, time_s: 300 },
        { direction: 1, stops: [1, 0], legs: [1], length_m: 1000, time_s: 300 },
      ],
      length_m: 2000,
      time_s: 600,
    } as never;
    const tt = streetLineTimetable(
      {
        name: "N",
        mode: "bus",
        color: "#000",
        view,
        dwellS: 20,
        headwayMin: 10,
        offPeakHeadwayMin: 20,
        night,
      },
      day,
    );
    const periods = tt!.frequency_patterns[0]!.periods;
    expect(periods[periods.length - 1]).toMatchObject({
      start_time: 23 * H,
      end_time: 29 * H,
      headway_secs: 1800,
    });
  });

  it("counts night trips, and a short circuit needs fewer vehicle-hours", async () => {
    const { dayService } = await import("../src/features/street-lines/service");
    const timing = { headwayMin: 10, offPeakHeadwayMin: 20, firstMin: 300, lastMin: 1440 };
    const plain = dayService(timing, 40);
    const withNight = dayService({ ...timing, night }, 40);
    expect(withNight.tripsPerDay).toBeGreaterThan(plain.tripsPerDay);
    const turns: ShortTurn[] = [{ turnAt: 1, backFrom: 3, trips: { every: 2 } }];
    const short = dayService({ ...timing, shortTurns: turns }, 40, [10]);
    expect(short.tripsPerDay).toBe(plain.tripsPerDay);
    expect(short.vehicleHours).toBeLessThan(plain.vehicleHours);
    const window: ShortTurn[] = [{ turnAt: 1, backFrom: 3, trips: { fromMin: 420, toMin: 540 } }];
    const extra = dayService({ ...timing, shortTurns: window }, 40, [20]);
    expect(extra.tripsPerDay).toBe(plain.tripsPerDay + 24);
    expect(extra.vehicleHours).toBeGreaterThan(plain.vehicleHours);
  });

  it("a short circuit runs to the turn stop and from the stop it starts back from", () => {
    const pts = [{ kind: "end_stop" }, { kind: "stop" }, { kind: "end_stop" }, { kind: "stop" }];
    const legs = [{ time_s: 600 }, { time_s: 600 }, { time_s: 600 }, { time_s: 600 }];
    // Legs 0 (point 0 to 1) and 3 (point 3 back to 0): 20 min, 3 stops of 30 s, 2 layovers of 5 min.
    expect(shortCycleMin(pts, legs, { turnAt: 1, backFrom: 3, trips: { every: 2 } }, 30, 5)).toBeCloseTo(
      31.5,
    );
    expect(shortCycleMin(pts, legs, { turnAt: 3, backFrom: 1, trips: { every: 2 } }, 30, 5)).toBeNull();
  });
});

describe("short trips in the timetable and the vehicle blocks", () => {
  const point = (id: number, kind: "stop" | "end_stop", x: number) => ({
    id,
    seq: id,
    kind,
    name: `S${id}`,
    lonlat: [7.4 + x, 43.7] as [number, number],
    status: "ok" as const,
    message: null,
    bearing_deg: null,
    bay: null,
  });
  const leg = (index: number, from: number, to: number) =>
    ({ index, from, to, time_s: 300, coords: [], length_m: 1000 }) as never;
  const view = {
    points: [
      point(0, "end_stop", 0),
      point(1, "stop", 0.01),
      point(2, "end_stop", 0.02),
      point(3, "stop", 0.01),
    ],
    legs: [leg(0, 0, 1), leg(1, 1, 2), leg(2, 2, 3), leg(3, 3, 0)],
    directions: [
      { direction: 0, stops: [0, 1, 2], legs: [0, 1], length_m: 2000, time_s: 600 },
      { direction: 1, stops: [2, 3, 0], legs: [2, 3], length_m: 2000, time_s: 600 },
    ],
    depot_trips: [],
    length_m: 4000,
    time_s: 1200,
  } as never;
  const line = {
    name: "T",
    mode: "bus" as const,
    color: "#000",
    view,
    dwellS: 20,
    headwayMin: 10,
    offPeakHeadwayMin: 20,
    shortTurns: [{ turnAt: 1, backFrom: 3, trips: { every: 2 as const } }],
  };

  it("lists short trips as their own patterns, as far as the turn and back from the other stop", async () => {
    const { streetLineTimetable } = await import("../src/features/journey-planner/network");
    const tt = streetLineTimetable(line, day)!;
    const byId = new Map(tt.frequency_patterns.map((p) => [p.pattern_id, p]));
    expect(byId.get("street-T-0-turn0")!.stops.map((s) => s.stop_id)).toEqual(["street-T:0", "street-T:1"]);
    expect(byId.get("street-T-1-turn0")!.stops.map((s) => s.stop_id)).toEqual(["street-T:3", "street-T:0"]);
    const count = (id: string) => byId.get(id)!.periods.length;
    // Every 2nd departure turns short: as many short trips as whole ones (one more when the count is odd).
    expect(Math.abs(count("street-T-0") - count("street-T-0-turn0"))).toBeLessThanOrEqual(1);
  });

  it("a vehicle that turns short starts back from the other turn stop", async () => {
    const { streetBlocks } = await import("../src/features/timetables/blocks");
    const blocks = streetBlocks({ line, layoverMin: 2, hasDepot: false, maxWaitMin: 60 });
    const runs = blocks.flatMap((b) => b.runs.filter((r) => r.kind === "service"));
    const outShort = runs.filter((r) => r.trip.startsWith("street-T-0-turn0@"));
    expect(outShort.length).toBeGreaterThan(0);
    for (const b of blocks) {
      b.runs.forEach((r, i) => {
        if (!r.trip.startsWith("street-T-0-turn0@")) return;
        const next = b.runs[i + 1];
        if (next) expect(next.from).toBe("S3");
      });
    }
    // About half of the direction (its share of the running time).
    // With a 10 min move between the turn stops, the trip back leaves at least that long after the arrival.
    const routed = {
      ...line,
      shortTurns: [
        { ...line.shortTurns[0]!, route: { coords: [], length_m: 3000, time_s: 600, status: "ok" as const } },
      ],
    };
    for (const b of streetBlocks({ line: routed, layoverMin: 2, hasDepot: false, maxWaitMin: 60 }))
      b.runs.forEach((r, i) => {
        const next = b.runs[i + 1];
        if (r.trip.startsWith("street-T-0-turn0@") && next)
          expect(next.departS - r.arriveS).toBeGreaterThanOrEqual(720);
      });
    expect(outShort[0]!.km).toBeGreaterThan(0.9);
    expect(outShort[0]!.km).toBeLessThan(1.1);
  });
});

describe("night band in the simulator", () => {
  it("the road run and the system test leave every night headway in the band", async () => {
    const { lineDepartures } = await import("../src/features/road-sim/scenario");
    const { departures } = await import("../src/features/capacity/streetRun");
    const line = {
      timing: { headwayMin: 10, offPeakHeadwayMin: 20, firstMin: 300, lastMin: 1440, night },
      view: { points: [] },
    } as never;
    expect(lineDepartures(line, 23 * H, 25 * H)).toEqual([23, 23.5, 24, 24.5].map((h) => h * H));
    expect(departures(line, 23 * H, 25 * H, day).map((d) => d.headway)).toEqual([1800, 1800, 1800, 1800]);
  });
});

describe("the routed move between the two turn stops", () => {
  it("counts in the short circuit", () => {
    const pts = [{ kind: "end_stop" }, { kind: "stop" }, { kind: "end_stop" }, { kind: "stop" }];
    const legs = [{ time_s: 600 }, { time_s: 600 }, { time_s: 600 }, { time_s: 600 }];
    const route = { coords: [], length_m: 400, time_s: 120, status: "ok" as const };
    expect(
      shortCycleMin(pts, legs, { turnAt: 1, backFrom: 3, trips: { every: 2 }, route }, 30, 5),
    ).toBeCloseTo(33.5);
  });
});

describe("short turns when a line's points change", () => {
  const stop = (lon: number, kind = "stop") => ({ lonlat: [lon, 33.5] as [number, number], kind });
  const before = [stop(36.0, "end_stop"), stop(36.01), stop(36.02), stop(36.03), stop(36.04, "end_stop")];
  const turn: ShortTurn = { turnAt: 2, backFrom: 3, trips: { every: 2 } };

  it("follow their stops to their new positions", () => {
    // A stop and a via point added before the turn's stops move them two places on.
    const after = [before[0]!, stop(36.005), stop(36.007, "via"), ...before.slice(1)];
    expect(turnsOnNewPoints(before, after, [turn])).toEqual([{ ...turn, turnAt: 4, backFrom: 5 }]);
  });

  it("are dropped when one of their stops is gone", () => {
    const after = [before[0]!, before[1]!, before[3]!, before[4]!];
    expect(turnsOnNewPoints(before, after, [turn])).toEqual([]);
  });

  it("are dropped when a stop became a via point", () => {
    const after = [before[0]!, before[1]!, { ...before[2]!, kind: "via" }, before[3]!, before[4]!];
    expect(turnsOnNewPoints(before, after, [turn])).toEqual([]);
  });

  it("keep their two stops apart on a line that passes a stop twice", () => {
    const b = stop(36.02);
    const loop = [stop(36.0, "end_stop"), stop(36.01), b, stop(36.03), b, stop(36.04, "end_stop")];
    const t: ShortTurn = { turnAt: 2, backFrom: 4, trips: { every: 2 } };
    const after = [stop(35.97), stop(35.98), stop(35.99), ...loop];
    expect(turnsOnNewPoints(loop, after, [t])).toEqual([{ ...t, turnAt: 5, backFrom: 7 }]);
  });

  it("are dropped when the points come in the other order", () => {
    expect(turnsOnNewPoints(before, [...before].reverse(), [turn])).toEqual([]);
  });

  it("follow a stop moved a few metres", () => {
    const after = before.map((p, i) =>
      i === 2 ? { ...p, lonlat: [36.02003, 33.5] as [number, number] } : p,
    );
    expect(turnsOnNewPoints(before, after, [turn])).toEqual([turn]);
  });
});
