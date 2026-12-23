/**
 * The level crossings of a road run: where the planned railway crosses a street, and when its trains close it.
 *
 * The railway tool's track topology (contracts/rail-topology.schema.json) gives each level crossing with the
 * service it assumes until a timetable gives the real closures (`road_closure`): how long one train closes the
 * street, and how many trains pass an hour in the peaks and outside them. The street line tool turns these into
 * an expected wait; the road run closes the street for each train, so buses and cars queue at the barriers.
 * The trains come evenly spaced, at the peak rate inside the project's peaks and the off-peak rate outside.
 */

import type { LonLat } from "../street-lines/types";
import type { RoadLevelCrossing, RoadTrams } from "./types";

/** Closures are made up to here, s after midnight: a run may go on past midnight (the API takes up to 48 h). */
const LAST_S = 48 * 3600;

interface TopologyCrossing {
  id: string;
  protection: string;
  lonlat?: [number, number] | null;
  street?: { way: number; name?: string; path?: string | null } | null;
  road_closure?: {
    closure_s: number;
    assumed_trains_per_hour_peak: number;
    assumed_trains_per_hour_off_peak: number;
  } | null;
}

/** Purpose: a number in [0, 1) from a crossing's id, so the trains of different crossings do not all come at once. */
function phase(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h / 2 ** 32;
}

/**
 * Purpose: the times one crossing is closed over the service day and the night after it (to 48 h).
 * Inputs: its closure per train and trains an hour in and outside the peaks; the peaks, s after midnight; a
 * phase in [0, 1) that shifts the first train.
 * Output: `[start, end]` pairs in time order, s after midnight.
 */
export function crossingClosures(
  closureS: number,
  peakPerHour: number,
  offPeakPerHour: number,
  peaks: readonly (readonly [number, number])[],
  shift = 0,
): [number, number][] {
  const out: [number, number][] = [];
  if (!(closureS > 0)) return out;
  const inPeak = (t: number) => peaks.some(([a, b]) => t >= a && t < b);
  const rate = (t: number) => (inPeak(t) ? peakPerHour : offPeakPerHour);
  // The first train a phase of the headway after midnight, then each after the headway of its time of day.
  let t = shift * (3600 / Math.max(rate(0), 1));
  while (t < LAST_S) {
    const perHour = rate(t);
    if (!(perHour > 0)) {
      // No trains now: go on at the next change of rate (a peak's start or end).
      const next = peaks.flatMap(([a, b]) => [a, b]).filter((x) => x > t);
      if (!next.length) break;
      t = Math.min(...next);
      continue;
    }
    const end = Math.min(t + closureS, LAST_S);
    const last = out[out.length - 1];
    if (last && t <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([Math.round(t * 10) / 10, Math.round(end * 10) / 10]);
    t += 3600 / perHour;
  }
  return out;
}

/**
 * Purpose: the road run's level crossings from the railway's track topology.
 * Inputs: the topology (JSON text, or empty when the project has no railway); the project's peaks, s.
 * Output: the crossings of streets (not footpaths) whose topology gives a service, with their closures; none
 * when the topology cannot be read.
 */
export function scenarioCrossings(
  topology: string | null | undefined,
  peaks: readonly (readonly [number, number])[],
): RoadLevelCrossing[] {
  if (!topology) return [];
  let doc: { level_crossings?: TopologyCrossing[] };
  try {
    doc = JSON.parse(topology) as typeof doc;
  } catch {
    return [];
  }
  const out: RoadLevelCrossing[] = [];
  for (const lc of doc.level_crossings ?? []) {
    const street = lc.street;
    const closure = lc.road_closure;
    if (!street || street.path || !lc.lonlat || !closure) continue;
    if (lc.protection !== "barriers" && lc.protection !== "traffic_signals") continue;
    out.push({
      id: lc.id,
      way: street.way,
      street: street.name ?? "",
      lonlat: [lc.lonlat[0], lc.lonlat[1]] as LonLat,
      protection: lc.protection,
      closures: crossingClosures(
        closure.closure_s,
        closure.assumed_trains_per_hour_peak,
        closure.assumed_trains_per_hour_off_peak,
        peaks,
        phase(lc.id),
      ),
    });
  }
  return out;
}

/**
 * Purpose: the railway for a road run with trams in its streets.
 * Inputs: the topology and the service lines (JSON texts; null, undefined or empty without a railway), the
 * rail run's settings.
 * Output: the three together when the topology runs trams along streets and the railway has service lines;
 * otherwise null (or when either cannot be read).
 */
export function scenarioTrams(
  topology: string | null | undefined,
  lines: string | null | undefined,
  params: Record<string, unknown>,
): RoadTrams | null {
  if (!topology || !lines) return null;
  try {
    const t = JSON.parse(topology) as { street_running?: unknown[] };
    // The drawn railway's service lines (`service_lines`), or lines as a rail run takes them (`lines`).
    const l = JSON.parse(lines) as { lines?: unknown[]; service_lines?: unknown[] };
    if (!t.street_running?.length || !(l.service_lines?.length || l.lines?.length)) return null;
  } catch {
    return null;
  }
  return { topology, lines, params };
}
