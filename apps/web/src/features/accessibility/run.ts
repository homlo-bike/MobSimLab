/**
 * Runs the accessibility measure (#287) on one network: compiles its timetable for reach questions, asks the
 * earliest arrival at every stop from each zone's centre at every departure, and counts what each zone
 * reaches within the time limits.
 */
import type { ReachEngine, ReachLoader, Settings, Timetable } from "../journey-planner/types";
import {
  ACCESS_DEPARTURES_S,
  type AccessWalk,
  type AccessZone,
  egressOf,
  type Kind,
  type Reached,
  reachedFrom,
  stopPoints,
} from "./model";

export interface RunInput {
  zones: AccessZone[];
  kinds: Kind[];
  /** The network; null for walking only. */
  timetable: Timetable | null;
  load: ReachLoader;
  settings: Partial<Settings>;
  walk: AccessWalk;
  /** Share done, 0–1. */
  onProgress?: (done: number) => void;
  /** Checked between zones; true stops the run with an `AbortError`. */
  cancelled?: () => boolean;
}

/** Purpose: what every zone reaches on one network. */
export async function reachedOnNetwork(input: RunInput): Promise<Reached[]> {
  const { zones, kinds, timetable, walk } = input;
  const t0s = ACCESS_DEPARTURES_S;
  const stop = () => {
    if (input.cancelled?.()) throw new DOMException("cancelled", "AbortError");
  };
  if (!timetable || !timetable.stops.length) {
    const out: Reached[] = [];
    for (let i = 0; i < zones.length; i++) {
      out.push(reachedFrom(i, zones, kinds, [], t0s, [], walk));
      if (i % 50 === 49) {
        stop();
        input.onProgress?.(i / zones.length);
        await pause();
      }
    }
    input.onProgress?.(1);
    return out;
  }
  const engine = await input.load(timetable, input.settings);
  try {
    const points = stopPoints(timetable);
    const ids: string[] = engine.stopIds
      ? await engine.stopIds()
      : zones.length
        ? engine.reach(zones[0]!.at, t0s[0]!).stop_ids
        : [];
    const ask = asker(engine, ids);
    const egress = egressOf(
      zones,
      ids.map((id) => points.get(id) ?? null),
      walk,
    );
    const out: Reached[] = [];
    let since = performance.now();
    for (let i = 0; i < zones.length; i++) {
      stop();
      const arrivals = await ask(zones[i]!.at, t0s);
      out.push(reachedFrom(i, zones, kinds, egress, t0s, arrivals, walk));
      if (performance.now() - since > 50) {
        input.onProgress?.((i + 1) / zones.length);
        await pause();
        since = performance.now();
      }
    }
    input.onProgress?.(1);
    return out;
  } finally {
    engine.dispose();
  }
}

/** Purpose: let the page answer between steps. */
function pause(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

type Ask = (from: [number, number], t0s: readonly number[]) => Promise<ArrayLike<number>[]>;

/**
 * Purpose: the engine's earliest arrivals per departure as lists in the order of its stop ids: `reachMany`
 * (an engine in a worker), else `reachTimes`, else `reach`.
 */
function asker(engine: ReachEngine, ids: string[]): Ask {
  if (engine.reachMany && engine.stopIds) {
    const many = engine.reachMany.bind(engine);
    return (from, t0s) => many(from, t0s);
  }
  if (engine.reachTimes && engine.stopIds) {
    const times = engine.reachTimes.bind(engine);
    return (from, t0s) => Promise.resolve(t0s.map((t0) => times(from, t0)));
  }
  return (from, t0s) =>
    Promise.resolve(
      t0s.map((t0) => {
        const r = engine.reach(from, t0);
        const at = new Map(r.stop_ids.map((id, k) => [id, r.arrive_s[k] ?? null]));
        return ids.map((id) => at.get(id) ?? -1);
      }),
    );
}
