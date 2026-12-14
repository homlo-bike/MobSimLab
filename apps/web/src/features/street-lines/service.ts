/**
 * The service a street line runs through the day, from its timing: the service day for the journey planner
 * and the benefit timetable, and the trips and vehicle-hours a weekday for the tables and the costs.
 */
import { projectServiceDay, type ServiceDay } from "../journey-planner/network";
import { fullTiming, type Timing } from "./modes";
import {
  periodsWithNight,
  plannedTrips,
  shortCycleMin,
  timingBands,
  tripsOfTurns,
  windowTrips,
} from "./serviceBands";
import { streetVehicles } from "../fleet/registry";
import type { CatalogueVehicle, Mode, VehicleProfile } from "./types";

/** Purpose: the line's service day: its first and last departure, with the project's peak windows. */
export function lineServiceDay(timing: Partial<Timing> | undefined): ServiceDay {
  const t = fullTiming(timing);
  return { ...projectServiceDay(), firstS: t.firstMin * 60, lastS: t.lastMin * 60 };
}

/** What the line runs on a weekday. */
export interface DayService {
  /** Hours from the first to the last departure. */
  serviceHours: number;
  /** Departures a weekday in each direction, both directions together. */
  tripsPerDay: number;
  /** Vehicle-hours a weekday: in each period, the vehicles its headway needs, for as long as it lasts. */
  vehicleHours: number;
}

/**
 * Purpose: hours, trips and vehicle-hours a weekday of a line with a circuit of `cycleMin` minutes.
 * Each direction leaves once per headway in each period (peak, off peak or a band); a period of the
 * service day needs `ceil(cycle / headway)` vehicles on the road. Short turns: every Nth trip (or a share of
 * them) runs the short circuit of its turn (`shortCycles`, min, by turn; absent: the whole circuit), so the
 * period needs that share of vehicles less; the extra trips of a window need `ceil(short circuit / headway)` vehicles more while it lasts.
 */
export function dayService(
  timing: Partial<Timing> | undefined,
  cycleMin: number,
  shortCycles: readonly (number | null)[] = [],
): DayService {
  const t = fullTiming(timing);
  const day = lineServiceDay(t);
  const serviceHours = Math.max(0, day.lastS - day.firstS) / 3600;
  if (t.headwayMin <= 0 || t.offPeakHeadwayMin <= 0 || day.lastS <= day.firstS)
    return { serviceHours, tripsPerDay: 0, vehicleHours: 0 };
  const peakS = t.headwayMin * 60;
  const offS = t.offPeakHeadwayMin * 60;
  const turns = tripsOfTurns(t.shortTurns);
  const cycleOf = (k: number) => shortCycles[k] ?? cycleMin;
  // The share of trips each short circuit runs instead of the whole one (the first turn that picks a trip).
  const trips = plannedTrips(day, peakS, offS, timingBands(t), turns);
  const regular = trips.filter((x) => x.turn === null || !windowTrips(turns[x.turn]!.trips));
  const saved = turns.reduce((sum, s, k) => {
    if (windowTrips(s.trips)) return sum;
    const share = regular.filter((x) => x.turn === k).length / Math.max(1, regular.length);
    return sum + share * Math.max(0, cycleMin - cycleOf(k));
  }, 0);
  let vehicleHours = 0;
  for (const p of periodsWithNight(day, peakS, offS, timingBands(t))) {
    const span = p.end_time - p.start_time;
    const vehicles = cycleMin > 0 ? Math.ceil(((cycleMin - saved) * 60) / p.headway_secs) : 0;
    vehicleHours += (vehicles * span) / 3600;
  }
  turns.forEach((s, k) => {
    if (!windowTrips(s.trips)) return;
    const extra = trips.filter((x) => x.turn === k);
    if (!extra.length || cycleMin <= 0) return;
    const spanS = extra[extra.length - 1]!.at - extra[0]!.at + extra[0]!.headwayS;
    vehicleHours += (Math.ceil((cycleOf(k) * 60) / extra[0]!.headwayS) * spanS) / 3600;
  });
  return { serviceHours, tripsPerDay: trips.length * 2, vehicleHours };
}

/** Purpose: the circuit time of each of the line's usable short turns (`shortCycleMin`), in `tripsOfTurns` order. */
export function shortCycles(
  view: { points: readonly { kind: string }[]; legs: readonly { time_s: number }[] },
  timing: Partial<Timing> | undefined,
): (number | null)[] {
  const t = fullTiming(timing);
  return tripsOfTurns(t.shortTurns).map((s) =>
    shortCycleMin(view.points, view.legs, s, t.dwellS, t.layoverMin),
  );
}

/** Purpose: the catalogue and own vehicles of a street mode. */
export function vehiclesFor(
  mode: Mode,
  all: readonly CatalogueVehicle[] = streetVehicles(),
): CatalogueVehicle[] {
  return all.filter((v) => v.mode === mode);
}

/** Purpose: a catalogue vehicle by id, or null (none chosen, or no longer in the catalogue). */
export function vehicleById(
  id: string | null | undefined,
  all: readonly CatalogueVehicle[] = streetVehicles(),
): CatalogueVehicle | null {
  return (id && all.find((v) => v.id === id)) || null;
}

/**
 * Purpose: the routing profile with a catalogue vehicle's length, height, weight and top speed; the mode's
 * values stay where the catalogue has none. Battery range and doors stay as the planner set them.
 */
export function profileWith(profile: VehicleProfile, v: CatalogueVehicle): VehicleProfile {
  return {
    ...profile,
    length_m: v.length_m,
    height_m: v.height_m ?? profile.height_m,
    weight_t: v.weight_t ?? profile.weight_t,
    max_speed_kmh: v.top_speed_kmh,
  };
}
