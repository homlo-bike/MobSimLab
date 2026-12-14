import { describe, expect, it } from "vitest";
import type { ServiceDay } from "../src/features/journey-planner/network";
import {
  nightWindow,
  periodsWithNight,
  plannedTrips,
  validNight,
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
    const timing = {
      night,
      days: { saturday: { firstMin: 360, lastMin: 1380, peakHeadwayMin: 15, offPeakHeadwayMin: 20 } },
    };
    expect(streetTimingFor(timing, "saturday").night).toEqual(night);
    const own = { fromMin: 22 * 60, toMin: 6 * 60, headwayMin: 60 };
    const withOwn = { ...timing, days: { saturday: { ...timing.days.saturday, night: own } } };
    expect(streetTimingFor(withOwn, "saturday").night).toEqual(own);
    expect(streetTimingFor(withOwn, "weekday").night).toEqual(night);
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
