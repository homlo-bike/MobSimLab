/**
 * How a street line vehicle drives one leg of its route in the replay: it speeds up from a stop as its power,
 * weight and the slope allow, keeps under each street's legal speed, its own top speed and the speed a curve
 * allows, brakes in time for the next stop, and climbs slower than it drives downhill. The run decides when it
 * gets to each stop (streetRun.ts `runTrips`); the profile spreads that time along the leg the way the vehicle
 * would drive it, so the map shows it slow at the stops and fast on the open street instead of at one speed.
 *
 * The profile is worked out on points about `STEP_M` apart: a speed limit at each point, the fastest speed the
 * vehicle can reach going forward from the start (speeding up) and back from the end (braking), then a cap on
 * the cruising speed found by bisection so the leg takes the time the run gave it. A leg the run gives less
 * time than the vehicle needs is driven at the vehicle's best, with its time shortened to fit (`fits` false).
 */
import type { LonLat } from "../street-lines/types";

/** What a vehicle can do, for its speed profile. */
export interface MotionSpec {
  /** Top speed, km/h. */
  topKmh: number;
  /** Traction power, kW. */
  powerKw: number;
  /** Mass with its passengers, t. */
  massT: number;
  /** Highest acceleration from a standstill, m/s² (passenger comfort). */
  accelMps2: number;
  /** Service braking, m/s² (passenger comfort). */
  brakeMps2: number;
  /** Highest sideways acceleration in a curve, m/s² (passenger comfort). */
  lateralMps2: number;
}

/** Usual values of a street vehicle of each mode where the catalogue has none. */
export const MODE_MOTION: Record<string, MotionSpec> = {
  bus: { topKmh: 80, powerKw: 220, massT: 16, accelMps2: 1.2, brakeMps2: 1.2, lateralMps2: 1.5 },
  trolleybus: { topKmh: 70, powerKw: 250, massT: 17, accelMps2: 1.2, brakeMps2: 1.2, lateralMps2: 1.5 },
  brt: { topKmh: 80, powerKw: 270, massT: 26, accelMps2: 1.0, brakeMps2: 1.1, lateralMps2: 1.5 },
  intercity_bus: { topKmh: 100, powerKw: 300, massT: 18, accelMps2: 1.0, brakeMps2: 1.1, lateralMps2: 1.5 },
};

/**
 * Purpose: a street vehicle's motion from what is known about it: its mode's usual values, with its top
 * speed, power and weight where they are given.
 */
export function motionSpec(
  mode: string,
  v: { topKmh?: number | null; powerKw?: number | null; massT?: number | null } = {},
): MotionSpec {
  const base = MODE_MOTION[mode] ?? MODE_MOTION.bus!;
  const pos = (x: number | null | undefined) => (typeof x === "number" && x > 0 ? x : undefined);
  return {
    ...base,
    topKmh: pos(v.topKmh) ?? base.topKmh,
    powerKw: pos(v.powerKw) ?? base.powerKw,
    massT: pos(v.massT) ?? base.massT,
  };
}

/** Distance between the points a profile is worked out on, m. */
export const STEP_M = 5;
/** Gravity, m/s². */
const G = 9.81;
/** Rolling resistance of a bus tyre on asphalt (share of its weight). */
const ROLLING = 0.01;
/** Slowest a vehicle crawls up a slope it lacks the power for, m/s² (so it still gets up). */
const MIN_ACCEL = 0.05;
/** Gentlest braking, m/s² (down a steep slope the brakes still hold). */
const MIN_BRAKE = 0.3;
/** Slowest a vehicle drives on a leg, m/s (a leg the run gives a long time is driven at least this fast). */
const CRAWL_MPS = 0.5;
/** A curve sharper than this radius is taken at walking pace, m. */
const MIN_RADIUS_M = 5;

const RAD = Math.PI / 180;
const M_PER_DEG = 111_320;

/** Purpose: rough distance between two points, m (equirectangular, as the replay's own). */
export function distanceM(a: LonLat, b: LonLat): number {
  const x = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD);
  return Math.hypot(x, b[1] - a[1]) * M_PER_DEG;
}

/** Purpose: the radius of the circle through three points, m; Infinity when they lie on a line. */
export function radiusM(a: LonLat, b: LonLat, c: LonLat): number {
  const k = Math.cos(b[1] * RAD) * M_PER_DEG;
  const [ax, ay] = [(a[0] - b[0]) * k, (a[1] - b[1]) * M_PER_DEG];
  const [cx, cy] = [(c[0] - b[0]) * k, (c[1] - b[1]) * M_PER_DEG];
  const ab = Math.hypot(ax, ay);
  const bc = Math.hypot(cx, cy);
  const ac = Math.hypot(cx - ax, cy - ay);
  const cross = Math.abs(ax * cy - ay * cx);
  if (cross < 1e-9 || ab < 1e-6 || bc < 1e-6) return Infinity;
  return (ab * bc * ac) / (2 * cross);
}

/** The points a leg's profile is worked out on. */
export interface LegTrack {
  /** Distance from the leg's start, m (first 0, last the leg's length). */
  s: number[];
  /** Highest speed at each point: legal, top and curve speed, m/s. */
  vmax: number[];
  /** Slope from each point to the next (rise over run; the last repeats the one before). */
  grade: number[];
}

/**
 * Purpose: the points of a leg about `STEP_M` apart, with the highest speed and the slope at each.
 * Inputs: the leg's route, the legal speed of each of its segments (km/h; absent: `fallbackKmh` everywhere),
 * the ground height at each route point (m; absent: flat), the vehicle, and its speed limit where the street's
 * is unknown (km/h).
 * Output: the leg's track; a route of less than two points gives one point at 0.
 */
export function legTrack(
  coords: readonly LonLat[],
  speedsKmh: readonly number[] | null | undefined,
  heights: readonly number[] | null | undefined,
  spec: MotionSpec,
  fallbackKmh: number,
): LegTrack {
  const top = spec.topKmh / 3.6;
  if (coords.length < 2) return { s: [0], vmax: [top], grade: [0] };
  const hasSpeeds = !!speedsKmh && speedsKmh.length === coords.length - 1;
  const hasHeights = !!heights && heights.length === coords.length && heights.every(Number.isFinite);
  const legal = (i: number) => {
    const kmh = hasSpeeds ? speedsKmh![i]! : fallbackKmh;
    return (kmh > 0 ? Math.min(kmh, spec.topKmh) : spec.topKmh) / 3.6;
  };
  // The speed a corner of the route allows, by the circle through it and its neighbours.
  const corner = (i: number) => {
    if (i <= 0 || i >= coords.length - 1) return Infinity;
    const r = Math.max(MIN_RADIUS_M, radiusM(coords[i - 1]!, coords[i]!, coords[i + 1]!));
    return Math.sqrt(spec.lateralMps2 * r);
  };
  const s: number[] = [0];
  const vmax: number[] = [Math.min(legal(0), top)];
  const grade: number[] = [];
  let at = 0;
  for (let i = 0; i + 1 < coords.length; i++) {
    const d = distanceM(coords[i]!, coords[i + 1]!);
    const g = hasHeights && d > 0.5 ? (heights![i + 1]! - heights![i]!) / d : 0;
    // A slope steeper than any street (a height error, a bridge over a valley) is taken as 15 %.
    const slope = Math.max(-0.15, Math.min(0.15, g));
    const n = Math.max(1, Math.ceil(d / STEP_M));
    for (let j = 1; j <= n; j++) {
      grade.push(slope);
      s.push(at + (d * j) / n);
      const atCorner = j === n ? corner(i + 1) : Infinity;
      // At a corner the slower of the two streets' limits.
      const lim = j === n && i + 2 < coords.length ? Math.min(legal(i), legal(i + 1)) : legal(i);
      vmax.push(Math.min(lim, atCorner, top));
    }
    at += d;
  }
  grade.push(grade.at(-1) ?? 0);
  return { s, vmax, grade };
}

/** Purpose: the acceleration a vehicle has at a speed on a slope, m/s². */
export function accelAt(spec: MotionSpec, v: number, grade: number): number {
  const traction = v > 0.1 ? (spec.powerKw * 1000) / (spec.massT * 1000 * v) : Infinity;
  return Math.max(MIN_ACCEL, Math.min(spec.accelMps2, traction) - G * (grade + ROLLING));
}

/** Purpose: the braking a vehicle has on a slope, m/s² (uphill helps, downhill takes away). */
export function brakeAt(spec: MotionSpec, grade: number): number {
  return Math.max(MIN_BRAKE, spec.brakeMps2 + G * grade);
}

/**
 * Purpose: the fastest speeds along a track with the cruising speed held to `cap` × each point's limit,
 * starting at `v0` and ending at `v1`, m/s.
 */
export function speedsAlong(
  track: LegTrack,
  spec: MotionSpec,
  cap: number,
  v0: number,
  v1: number,
): number[] {
  const n = track.s.length;
  const lim = track.vmax.map((v) => Math.max(CRAWL_MPS, v * cap));
  const v = new Array<number>(n);
  v[0] = Math.min(v0, lim[0]!);
  // Forward: as fast as it can speed up.
  for (let i = 1; i < n; i++) {
    const ds = track.s[i]! - track.s[i - 1]!;
    const a = accelAt(spec, v[i - 1]!, track.grade[i - 1]!);
    v[i] = Math.min(lim[i]!, Math.sqrt(v[i - 1]! ** 2 + 2 * a * ds));
  }
  v[n - 1] = Math.min(v[n - 1]!, v1);
  // Backward: slow enough to brake for what comes.
  for (let i = n - 2; i >= 0; i--) {
    const ds = track.s[i + 1]! - track.s[i]!;
    const b = brakeAt(spec, track.grade[i]!);
    v[i] = Math.min(v[i]!, Math.sqrt(v[i + 1]! ** 2 + 2 * b * ds));
  }
  return v;
}

/** Steps of the search for the cruising cap: 2^-24 of the limits, far below what a map shows. */
const BISECT_STEPS = 24;

/** Purpose: the time to drive a whole track as speedsAlong would, s, using `v` as scratch (no arrays made). */
function timeWith(
  track: LegTrack,
  spec: MotionSpec,
  cap: number,
  v0: number,
  v1: number,
  v: number[],
): number {
  const n = track.s.length;
  const lim = (i: number) => Math.max(CRAWL_MPS, track.vmax[i]! * cap);
  v[0] = Math.min(v0, lim(0));
  for (let i = 1; i < n; i++) {
    const ds = track.s[i]! - track.s[i - 1]!;
    const a = accelAt(spec, v[i - 1]!, track.grade[i - 1]!);
    v[i] = Math.min(lim(i), Math.sqrt(v[i - 1]! ** 2 + 2 * a * ds));
  }
  v[n - 1] = Math.min(v[n - 1]!, v1);
  let t = 0;
  for (let i = n - 2; i >= 0; i--) {
    const ds = track.s[i + 1]! - track.s[i]!;
    v[i] = Math.min(v[i]!, Math.sqrt(v[i + 1]! ** 2 + 2 * brakeAt(spec, track.grade[i]!) * ds));
    const mean = (v[i]! + v[i + 1]!) / 2;
    t += mean > 1e-6 ? ds / mean : ds > 0 ? ds / CRAWL_MPS : 0;
  }
  return t;
}

/** Purpose: the time at each point of a track driven at the given speeds, s (constant acceleration between). */
export function timesAlong(track: LegTrack, v: readonly number[]): number[] {
  const t = [0];
  for (let i = 1; i < track.s.length; i++) {
    const ds = track.s[i]! - track.s[i - 1]!;
    const mean = (v[i - 1]! + v[i]!) / 2;
    t.push(t[i - 1]! + (mean > 1e-6 ? ds / mean : ds > 0 ? ds / CRAWL_MPS : 0));
  }
  return t;
}

/** How a vehicle drives a leg: where it is and how fast at each point's time. */
export interface Profile {
  /** Distance from the leg's start, m. */
  s: number[];
  /** Time after leaving the leg's start, s (last: the leg's time). */
  t: number[];
  /** Speed, m/s. */
  v: number[];
  /** False when the run gave the leg less time than the vehicle needs: its times were shortened to fit. */
  fits: boolean;
}

/**
 * Purpose: how the vehicle drives a leg in `timeS` seconds: as it can, under the limits, starting at `v0` and
 * ending at `v1` m/s (0 at a stop), and no faster than it must to take the whole time.
 * Output: the profile; a leg of no length stands still for its time.
 */
export function fitProfile(track: LegTrack, spec: MotionSpec, timeS: number, v0 = 0, v1 = 0): Profile {
  const n = track.s.length;
  const total = track.s[n - 1]!;
  if (n < 2 || total <= 0 || !(timeS > 0))
    return { s: [0, total], t: [0, Math.max(0, timeS)], v: [0, 0], fits: total <= 0 || timeS > 0 };
  const timeOf = (cap: number) => {
    const v = speedsAlong(track, spec, cap, v0, v1);
    const t = timesAlong(track, v);
    return { v, t };
  };
  let best = timeOf(1);
  const fastest = best.t[n - 1]!;
  if (fastest > timeS) {
    // Not enough time: at its best, with the times shortened to the time the run gave.
    const k = timeS / fastest;
    return { s: track.s, t: best.t.map((x) => x * k), v: best.v.map((x) => x / k), fits: false };
  }
  // Slower cruising takes longer: find the cap whose time is the leg's (only the time while searching, which
  // spares building the arrays each step).
  const scratch = new Array<number>(n);
  let [lo, hi] = [0, 1];
  for (let it = 0; it < BISECT_STEPS; it++) {
    const mid = (lo + hi) / 2;
    if (timeWith(track, spec, mid, v0, v1, scratch) > timeS) lo = mid;
    else hi = mid;
  }
  best = timeOf(hi);
  // The small rest of the time (the bisection's tolerance, or a leg so slow even crawling is too fast) is
  // spread over the leg.
  const k = timeS / best.t[n - 1]!;
  return { s: track.s, t: best.t.map((x) => x * k), v: best.v.map((x) => x / k), fits: true };
}

/** Purpose: where along a leg a vehicle is `dt` seconds after leaving its start, m, and its speed, m/s. */
export function profileAt(p: Profile, dt: number): { s: number; v: number } {
  const { s, t, v } = p;
  const n = t.length;
  if (dt <= 0) return { s: 0, v: v[0]! };
  if (dt >= t[n - 1]!) return { s: s[n - 1]!, v: v[n - 1]! };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid]! <= dt) lo = mid;
    else hi = mid;
  }
  const span = t[hi]! - t[lo]!;
  if (span <= 0) return { s: s[hi]!, v: v[hi]! };
  // Constant acceleration between the two points.
  const tau = dt - t[lo]!;
  const a = (v[hi]! - v[lo]!) / span;
  const at = s[lo]! + v[lo]! * tau + 0.5 * a * tau * tau;
  return { s: Math.min(s[hi]!, Math.max(s[lo]!, at)), v: Math.max(0, v[lo]! + a * tau) };
}
