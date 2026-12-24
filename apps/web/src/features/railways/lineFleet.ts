/**
 * A service line's mixed fleet: the main train type and the other types it runs, each with its number of trains
 * (Rust `rail_plan::ServiceLine::fleet`). Every trip is timed on the slowest type; each train keeps one type all day
 * and runs with its own figures. The main type runs the trains the other types leave.
 */
import type { ServiceLine } from "./types";

/** One train type of a line. */
export interface FleetType {
  /** Catalogue or own train id. */
  vehicle: string;
  /** Units coupled per train. */
  units: number;
  /** Trains of this type asked for; null for the main type, which runs the rest. */
  trains: number | null;
}

/** Most train types one line can run, the main one included. */
export const MAX_LINE_TYPES = 4;

/** Purpose: units coupled per train, as the engine takes them (a whole number from 1). */
export function unitsOf(units: number | undefined): number {
  return Math.max(1, Math.round(Number.isFinite(units) ? (units as number) : 1));
}

/** Purpose: trains asked for of another type, as the engine takes them (a whole number from 0). */
export function trainsOf(trains: number | undefined): number {
  return Math.max(0, Math.round(Number.isFinite(trains) ? (trains as number) : 0));
}

/** Purpose: the train types a line runs: the main type first, then the other types with at least one train. */
export function lineFleet(l: Pick<ServiceLine, "vehicle" | "units" | "other_vehicles">): FleetType[] {
  return [
    { vehicle: l.vehicle, units: unitsOf(l.units), trains: null },
    ...(l.other_vehicles ?? [])
      .filter((o) => o.vehicle && trainsOf(o.trains) > 0)
      .map((o) => ({ vehicle: o.vehicle, units: unitsOf(o.units), trains: trainsOf(o.trains) })),
  ];
}

/** Purpose: whether a line runs more than one train type. */
export function isMixedFleet(l: Pick<ServiceLine, "vehicle" | "units" | "other_vehicles">): boolean {
  return lineFleet(l).length > 1;
}

/**
 * Purpose: how many trains of each type run when the line needs `total`: each other type its number while trains
 * are left, in order, and the main type the rest (as the planner gives them out).
 */
export function splitTrains(fleet: readonly Pick<FleetType, "trains">[], total: number): number[] {
  let left = Math.max(0, Math.round(total));
  const out = fleet.map((f) => {
    if (f.trains === null) return 0;
    const k = Math.min(f.trains, left);
    left -= k;
    return k;
  });
  const main = Math.max(
    0,
    fleet.findIndex((f) => f.trains === null),
  );
  if (out.length) out[main]! += left;
  return out;
}

/** Purpose: mean of a value per train over the types, weighted by their trains; null when no type gives one. */
export function weightedMean<T>(
  types: readonly T[],
  weights: readonly number[],
  value: (t: T) => number | null | undefined,
): number | null {
  let sum = 0;
  let weight = 0;
  types.forEach((t, i) => {
    const v = value(t);
    const w = weights[i] ?? 0;
    if (v === null || v === undefined || !Number.isFinite(v) || !(w > 0)) return;
    sum += v * w;
    weight += w;
  });
  return weight > 0 ? sum / weight : null;
}

/** A train type of a line in the engine's form. */
export interface EngineFleetType {
  vehicle: { id?: string; length_m?: number; top_speed_kmh?: number; capacity?: number };
  units: number;
  trains: number | null;
}

/** A line in the engine's form, the parts the fleet reads (`EngineServiceLine`, or a capacity run's lines). */
export interface EngineFleetLine {
  vehicle?: EngineFleetType["vehicle"] | null;
  units?: number;
  other_vehicles?: readonly { vehicle: EngineFleetType["vehicle"]; units?: number; trains?: number }[];
}

/** Purpose: the types of a line in the engine's form: the main type first, then the others with trains. */
export function engineFleet(l: EngineFleetLine): EngineFleetType[] {
  return [
    ...(l.vehicle ? [{ vehicle: l.vehicle, units: unitsOf(l.units), trains: null }] : []),
    ...(l.other_vehicles ?? [])
      .filter((o) => trainsOf(o.trains) > 0)
      .map((o) => ({ vehicle: o.vehicle, units: unitsOf(o.units), trains: trainsOf(o.trains) })),
  ];
}

/**
 * Purpose: a line's trains in the engine's form: the longest train, the lowest top speed, and the mean length and
 * places per train over the types when the line's number of trains is known (else the main type's).
 * Inputs: the line; the trains it needs, when known (a published report's `trains`).
 */
export function engineTrains(
  l: EngineFleetLine,
  total?: number | null,
): {
  meanLengthM: number | null;
  longestM: number | null;
  meanCapacity: number | null;
  topKmh: number | null;
} {
  const types = engineFleet(l);
  const len = (t: EngineFleetType) =>
    t.vehicle.length_m && t.vehicle.length_m > 0 ? t.vehicle.length_m * t.units : null;
  const cap = (t: EngineFleetType) =>
    t.vehicle.capacity !== undefined ? t.vehicle.capacity * t.units : null;
  const lengths = types.map(len).filter((x): x is number => x !== null);
  const speeds = types.map((t) => t.vehicle.top_speed_kmh).filter((x): x is number => !!x && x > 0);
  const weights = total && total > 0 ? splitTrains(types, total) : types.map((_, i) => (i === 0 ? 1 : 0));
  return {
    meanLengthM: weightedMean(types, weights, len),
    longestM: lengths.length ? Math.max(...lengths) : null,
    meanCapacity: weightedMean(types, weights, cap),
    topKmh: speeds.length ? Math.min(...speeds) : null,
  };
}
