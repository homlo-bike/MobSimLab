/**
 * The replay of a system test on the map: every drawn line's vehicles, trains and street line vehicles, moving
 * together on one clock through the test's period with its warm-up and recovery. It is a replay in the road
 * simulation's format (road-sim/types.ts `Replay`), so the road simulation's player and colours show it.
 *
 * Trains come from the rail engine's replay of the period without random delays (`RailReplay`): the middle of
 * each train on a track, placed on the map along the drawn track (place.ts). Street line vehicles run their
 * timetable as in the test's first run with traffic (streetRun.ts `runTrips`), at constant speed along each
 * leg's route and standing at each stop for as long as they stood there. A vehicle is in service from its first
 * departure until it is back after its last trip; before and after, it is parked at its depot (else at the
 * first stop).
 */
import type { Replay } from "../road-sim/types";
import type { SavedStreetLine } from "../street-lines/saved";
import type { LonLat } from "../street-lines/types";
import type { Locate } from "./place";
import {
  circuit,
  departures,
  plannedOffsets,
  random,
  runTrips,
  type Step,
  type StreetRunParams,
} from "./streetRun";
import type { RailReplay } from "./types";

type Vehicle = Replay["vehicles"][number];
type Line = Replay["lines"][number];

/** Time between frames of the replay, s. */
export const REPLAY_FRAME_S = 10;

const RAD = Math.PI / 180;

/** Purpose: the compass bearing from a to b, degrees. */
function bearing(a: LonLat, b: LonLat): number {
  const y = Math.sin((b[0] - a[0]) * RAD) * Math.cos(b[1] * RAD);
  const x =
    Math.cos(a[1] * RAD) * Math.sin(b[1] * RAD) -
    Math.sin(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((b[0] - a[0]) * RAD);
  return (((Math.atan2(y, x) / RAD) % 360) + 360) % 360;
}

/** Purpose: rough distance between two points, m (equirectangular). */
function distance(a: LonLat, b: LonLat): number {
  const x = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD);
  const y = b[1] - a[1];
  return Math.hypot(x, y) * 111_320;
}

/** Purpose: the point a share `k` (0 to 1) of the way along a polyline, and the bearing there. */
export function alongLine(coords: readonly LonLat[], k: number): { at: LonLat; heading: number } {
  if (coords.length === 0) return { at: [0, 0], heading: 0 };
  if (coords.length === 1) return { at: coords[0]!, heading: 0 };
  const seg = coords.slice(1).map((p, i) => distance(coords[i]!, p));
  const total = seg.reduce((a, b) => a + b, 0);
  let left = Math.max(0, Math.min(1, k)) * total;
  for (let i = 0; i < seg.length; i++) {
    const d = seg[i]!;
    const [a, b] = [coords[i]!, coords[i + 1]!];
    if (left <= d || i === seg.length - 1) {
      const f = d > 0 ? Math.min(1, left / d) : 0;
      return { at: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], heading: bearing(a, b) };
    }
    left -= d;
  }
  return { at: coords.at(-1)!, heading: 0 };
}

/** How far apart the points of a curve between two frames are taken before thinning, m. */
const VIA_STEP_M = 5;
/** How far the line through the kept points may be from those left out, m. */
const VIA_TOLERANCE_M = 0.3;

/** Purpose: distance of point p from the segment a–b, m (equirectangular). */
function offSegment(p: LonLat, a: LonLat, b: LonLat): number {
  const k = Math.cos(a[1] * RAD);
  const [bx, by] = [(b[0] - a[0]) * k, b[1] - a[1]];
  const [px, py] = [(p[0] - a[0]) * k, p[1] - a[1]];
  const l2 = bx * bx + by * by;
  const f = l2 > 0 ? Math.max(0, Math.min(1, (px * bx + py * by) / l2)) : 0;
  return Math.hypot(px - bx * f, py - by * f) * 111_320;
}

/** Purpose: the points of a line needed to keep it within the tolerance (Douglas–Peucker), ends included. */
function thin(pts: readonly LonLat[]): LonLat[] {
  if (pts.length <= 2) return [...pts];
  const keep = new Array<boolean>(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    let worst = -1;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const d = offSegment(pts[k]!, pts[i]!, pts[j]!);
      if (d > worst) [worst, at] = [d, k];
    }
    if (worst > VIA_TOLERANCE_M) {
      keep[at] = true;
      stack.push([i, at], [at, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

/**
 * Purpose: the points a vehicle passed between two frames that a straight line between them would miss, as a
 * replay's `via` (lon·1e5, lat·1e5 pairs); null when the straight line is close enough.
 */
function viaOf(pts: readonly LonLat[]): number[] | null {
  const inner = thin(pts).slice(1, -1);
  return inner.length ? inner.flatMap((p) => [Math.round(p[0] * 1e5), Math.round(p[1] * 1e5)]) : null;
}

/** Purpose: the corners of a polyline strictly between the shares `a` and `b` (a < b) of the way along it. */
function cornersBetween(coords: readonly LonLat[], a: number, b: number): LonLat[] {
  if (coords.length < 3 || !(b > a)) return [];
  const seg = coords.slice(1).map((p, i) => distance(coords[i]!, p));
  const total = seg.reduce((x, y) => x + y, 0);
  const out: LonLat[] = [];
  let at = 0;
  for (let i = 1; i < coords.length - 1; i++) {
    at += seg[i - 1]!;
    if (at > a * total && at < b * total) out.push(coords[i]!);
  }
  return out;
}

/** Purpose: one replay sample: lon·1e5, lat·1e5, heading, speed km/h, no battery. */
const sample = (at: LonLat, heading: number, speedKmh: number) => [
  Math.round(at[0] * 1e5),
  Math.round(at[1] * 1e5),
  Math.round(heading),
  Math.round(speedKmh * 10) / 10,
  -1,
];

/**
 * Purpose: the trains of a rail replay as replay vehicles on a common clock.
 * Inputs: the rail replay, where a chainage of a topology section is on the map, the common first frame (a
 * whole number of frames before or at the rail replay's), the index of its first line in the combined replay.
 * Output: one vehicle per train that has a place on the map.
 */
export function railVehicles(rail: RailReplay, locate: Locate, begin: number, lineBase: number): Vehicle[] {
  const shift = Math.round((rail.begin - begin) / rail.frame_s);
  const out: Vehicle[] = [];
  for (const tr of rail.trains) {
    const at: (LonLat | null)[] = [];
    for (let k = 0; k < rail.frames; k++) {
      const ti = tr.s[k * 3]!;
      const track = ti >= 0 ? rail.tracks[ti] : undefined;
      at.push(track ? locate(track[0], track[1] + tr.s[k * 3 + 1]!) : null);
    }
    const first = at.findIndex((p) => p !== null);
    if (first < 0) continue;
    const s: number[] = [];
    const via: Record<number, number[]> = {};
    let last = at[first]!;
    let heading = 0;
    for (let k = first; k < rail.frames; k++) {
      const p = at[k] ?? last;
      const next = at.slice(k + 1).find((q) => q !== null && distance(p, q) > 1);
      if (next) heading = bearing(p, next);
      s.push(...sample(p, heading, at[k] ? tr.s[k * 3 + 2]! : 0));
      const way = k > first && at[k - 1] && at[k] ? railWay(rail, tr, k, locate) : null;
      if (way) via[k - first] = way;
      last = p;
    }
    out.push({
      id: `rail:${tr.vehicle}`,
      line: lineBase + tr.line,
      number: tr.vehicle + 1,
      slot_out: null,
      slot_in: null,
      f0: shift + first,
      s,
      ...(Object.keys(via).length ? { via } : {}),
      st: tr.st,
    });
  }
  return out;
}

/**
 * Purpose: the points a train passed from frame k − 1 to frame k along the track, as a replay's `via`: along
 * its track when it stayed on one, else along the stretches the rail replay gives; null when it went straight.
 */
function railWay(
  rail: RailReplay,
  tr: RailReplay["trains"][number],
  k: number,
  locate: Locate,
): number[] | null {
  const stretches: [number, number, number][] = [];
  const given = tr.via?.[k];
  if (given)
    for (let j = 0; j + 2 < given.length; j += 3) stretches.push([given[j]!, given[j + 1]!, given[j + 2]!]);
  else if (tr.s[(k - 1) * 3] === tr.s[k * 3])
    stretches.push([tr.s[k * 3]!, tr.s[(k - 1) * 3 + 1]!, tr.s[k * 3 + 1]!]);
  else return null;
  const pts: LonLat[] = [];
  for (const [ti, a, b] of stretches) {
    const track = rail.tracks[ti];
    if (!track) return null;
    const n = Math.max(1, Math.ceil(Math.abs(b - a) / VIA_STEP_M));
    for (let j = 0; j <= n; j++) {
      const p = locate(track[0], track[1] + a + ((b - a) * j) / n);
      if (p) pts.push(p);
    }
  }
  return pts.length > 2 ? viaOf(pts) : null;
}

/**
 * Purpose: a street line's vehicles as replay vehicles: its timetable through the period as the test's first
 * run with traffic has it.
 * Inputs: the line, its index among the project's street lines (for the run's random source), its index in
 * the combined replay, the run's settings, and the replay's first frame and frame count.
 * Output: one vehicle per vehicle the timetable needs that runs a trip; none when the line cannot run.
 */
export function streetVehicles(
  line: SavedStreetLine,
  index: number,
  lineIndex: number,
  p: StreetRunParams,
  begin: number,
  frames: number,
): Vehicle[] {
  const steps = circuit(line);
  if (!steps) return [];
  const deps = departures(line, p.from_s - p.warmup_s, p.to_s + p.recovery_s);
  if (!deps.length) return [];
  const planned = plannedOffsets(steps);
  const headway = Math.min(...deps.map((d) => d.headway));
  const vehicles = Math.ceil(planned.at(-1)! / headway);
  const trips = runTrips(line, steps, deps, planned, vehicles, random(p.seed * 7919 + index * 31));
  const home: LonLat = steps.at(-1)!.at;
  const depot = line.view.depot ?? home;
  const out: Vehicle[] = [];
  for (let v = 0; v < vehicles; v++) {
    const mine = trips.filter((x) => x.vehicle === v);
    if (!mine.length) continue;
    const f0 = Math.max(0, Math.ceil((mine[0]!.start - begin) / REPLAY_FRAME_S));
    const end = mine.at(-1)!.arrive.at(-1)!;
    const f1 = Math.min(frames - 1, Math.floor((end - begin) / REPLAY_FRAME_S));
    if (f1 < f0) continue;
    const s: number[] = [];
    const via: Record<number, number[]> = {};
    let heading = 0;
    let before: ReturnType<typeof placeOnTrips> | null = null;
    for (let f = f0; f <= f1; f++) {
      const t = begin + f * REPLAY_FRAME_S;
      const placed = placeOnTrips(mine, steps, home, t);
      if (placed.moving) heading = placed.heading;
      s.push(...sample(placed.at, heading, placed.speed));
      // Between frames, where it was every second, so the map follows the street round its corners.
      if (before && distance(before.at, placed.at) > 1) {
        const pts: LonLat[] = [before.at];
        let last = before;
        for (let d = 1; d <= REPLAY_FRAME_S; d++) {
          const now = d < REPLAY_FRAME_S ? placeOnTrips(mine, steps, home, t - REPLAY_FRAME_S + d) : placed;
          // The corners of its route passed in this second, then where it is.
          if (last.on && now.on && last.on.path === now.on.path)
            pts.push(...cornersBetween(now.on.path, last.on.k, now.on.k));
          pts.push(now.at);
          last = now;
        }
        const way = viaOf(pts);
        if (way) via[f - f0] = way;
      }
      before = placed;
    }
    out.push({
      id: `street:${index}:${v}`,
      line: lineIndex,
      number: v + 1,
      slot_out: depot,
      slot_in: depot,
      f0,
      s,
      ...(Object.keys(via).length ? { via } : {}),
      st: streetStops(mine, steps, planned),
    });
  }
  return out;
}

/** Purpose: where a street vehicle is at time `t` on its trips, and how fast it goes, km/h. */
function placeOnTrips(
  trips: ReturnType<typeof runTrips>,
  steps: Step[],
  home: LonLat,
  t: number,
): {
  at: LonLat;
  heading: number;
  speed: number;
  moving: boolean;
  /** Where along which path it is, when moving: the path and the share of the way along it. */
  on?: { path: LonLat[]; k: number };
} {
  const still = (at: LonLat) => ({ at, heading: 0, speed: 0, moving: false });
  const trip = [...trips].reverse().find((x) => x.start <= t);
  if (!trip || t >= trip.arrive.at(-1)!) return still(home);
  let from = trip.start;
  for (let i = 0; i < steps.length; i++) {
    const arrive = trip.arrive[i]!;
    if (t < arrive) {
      const s = steps[i]!;
      // The leg's route, else straight from the point before.
      const path = s.coords.length >= 2 ? s.coords : [i === 0 ? home : steps[i - 1]!.at, s.at];
      const span = arrive - from;
      const k = span > 0 ? (t - from) / span : 1;
      const { at, heading } = alongLine(path, k);
      const len = path.slice(1).reduce((a, q, j) => a + distance(path[j]!, q), 0);
      return { at, heading, speed: span > 0 ? (len / span) * 3.6 : 0, moving: true, on: { path, k } };
    }
    if (t < trip.depart[i]!) return still(steps[i]!.at);
    from = trip.depart[i]!;
  }
  return still(home);
}

/**
 * Purpose: a street vehicle's stops in the replay's form (four numbers each: planned departure, arrival,
 * departure, kind): the first stop of each trip (kind 1), its stops along the way (0), and the first stop
 * again after its last trip (2).
 */
function streetStops(trips: ReturnType<typeof runTrips>, steps: Step[], planned: number[]): number[] {
  const st: number[] = [];
  trips.forEach((trip, k) => {
    st.push(trip.at, trip.start, trip.start, 1);
    for (let i = 0; i < steps.length - 1; i++)
      if (steps[i]!.stop) st.push(trip.at + planned[i]!, trip.arrive[i]!, trip.depart[i]!, 0);
    if (k === trips.length - 1) {
      const back = trip.arrive.at(-1)!;
      st.push(trip.at + planned.at(-1)!, back, back, 2);
    }
  });
  return st;
}

/**
 * Purpose: the combined replay of a system test: the trains of the rail replay and the vehicles of the street
 * lines, on one clock from the earlier of the two starts to the later of the two ends.
 * Inputs: the rail replay (null without rail lines) with where a topology chainage is on the map and each rail
 * line's colour by id, the street lines that ran with their index among the project's street lines and their
 * colour, and the street run's settings.
 * Output: the replay, or null when nothing runs.
 */
export function systemReplay(
  rail: { replay: RailReplay; locate: Locate; colors: Record<string, string> } | null,
  streets: readonly { line: SavedStreetLine; index: number; color: string }[],
  p: StreetRunParams,
): Replay | null {
  const streetBegin = p.from_s - p.warmup_s;
  const streetEnd = p.to_s + p.recovery_s;
  const railSpan = rail
    ? [rail.replay.begin, rail.replay.begin + (rail.replay.frames - 1) * rail.replay.frame_s]
    : null;
  const begin = Math.min(streetBegin, railSpan?.[0] ?? Infinity);
  const end = Math.max(streetEnd, railSpan?.[1] ?? -Infinity);
  const frames = Math.floor((end - begin) / REPLAY_FRAME_S) + 1;
  const lines: Line[] = [];
  const vehicles: Vehicle[] = [];
  if (rail) {
    rail.replay.lines.forEach(([id, name], i) =>
      lines.push({ index: i, name, color: rail.colors[id] ?? "#64748b", mode: "rail" }),
    );
    vehicles.push(...railVehicles(rail.replay, rail.locate, begin, 0));
  }
  for (const { line, index, color } of streets) {
    const li = lines.length;
    const own = streetVehicles(line, index, li, p, begin, frames);
    if (!own.length) continue;
    lines.push({ index: li, name: line.name, color, mode: line.profile.mode });
    vehicles.push(...own);
  }
  if (!vehicles.length) return null;
  return { version: 1, begin, frame_s: REPLAY_FRAME_S, frames, lines, vehicles, events: [] };
}
