/**
 * The replay of a system test on the map: every drawn line's vehicles, trains and street line vehicles, moving
 * together on one clock through the test's period with its warm-up and recovery. It is a replay in the road
 * simulation's format (road-sim/types.ts `Replay`), so the road simulation's player and colours show it.
 *
 * Trains come from the rail engine's replay of the period without random delays (`RailReplay`): the middle of
 * each train on a track, placed on the map along the drawn track (place.ts). Street line vehicles run their
 * timetable as in the test's first run with traffic (streetRun.ts `runTrips`), driving each leg's route as
 * their vehicle can (motion.ts: each street's legal speed, speeding up from a stop and braking into the next,
 * slower in curves and uphill) and standing at each stop, on the street, for as long as they stood there. A vehicle is in service from its first
 * departure until it is back after its last trip; before, it drives out of its depot to the first stop, and
 * after, back in, and it is parked in its depot slot (else at the line's depot point or its depot's gate, else
 * at the first stop) the rest of the time. No vehicle appears or disappears on the map: a train stands where the rail replay
 * first places it until then, and where it last places it afterwards.
 */
import { type LayoutSection, layoutForVehicle } from "../fleet/vehicleLayout";
import type { Replay, ReplayStop } from "../road-sim/types";
import { railStopId, streetStopId } from "../road-sim/stopIds";
import type { SavedStreetLine } from "../street-lines/saved";
import type { LonLat } from "../street-lines/types";
import type { Locate } from "./place";
import {
  circuit,
  departures,
  lineWays,
  nextStep,
  prevStep,
  random,
  runTrips,
  vehiclesFor,
  type Way,
  wayOf,
  type StreetTrip,
  TRAFFIC_FACTOR,
  type Step,
  type StreetRunParams,
} from "./streetRun";
import type { RailReplay } from "./types";
import { vehicleById } from "../street-lines/service";
import { fitProfile, legTrack, type MotionSpec, motionSpec, profileAt, type Profile } from "./motion";

type Vehicle = Replay["vehicles"][number];
type Line = Replay["lines"][number];

/** Time between frames of the replay, s: short enough that speeding up and braking show on the map. */
export const REPLAY_FRAME_S = 2;

/** How a street line's vehicles drive: what the vehicle can do, and the ground height along each leg. */
export interface StreetMotion {
  spec: MotionSpec;
  /** Ground height at each point of a leg's route (by the leg's index in the line's route), m; null: flat. */
  heights?: (leg: number) => readonly number[] | null;
}

/**
 * Purpose: what a street line's vehicle can do: its catalogue vehicle's top speed, power and loaded weight,
 * else the line's routing profile's, else its mode's usual values.
 */
export function lineMotionSpec(line: SavedStreetLine): MotionSpec {
  const v = vehicleById(line.vehicle);
  return motionSpec(line.profile.mode, {
    topKmh: v?.top_speed_kmh ?? line.profile.max_speed_kmh,
    powerKw: v?.power_kw ?? null,
    massT: v?.weight_t ?? line.profile.weight_t,
  });
}

/** Purpose: a street line's vehicle length and width, m: its catalogue vehicle's, else its profile's length. */
export function lineSize(line: SavedStreetLine): [number, number] {
  const v = vehicleById(line.vehicle);
  return [v?.length_m ?? line.profile.length_m, v?.width_m ?? 2.55];
}

/** Purpose: a street line's vehicle sections, front to back, at its length and width (`lineSize`). */
export function lineSections(line: SavedStreetLine): LayoutSection[] {
  const [length_m, width_m] = lineSize(line);
  return layoutForVehicle(line.vehicle, 1, { mode: line.profile.mode, length_m, width_m }).sections;
}

/**
 * Purpose: a rail replay with frames `frameS` apart, for a replay made with frames further apart (a saved run's
 * movement at 10 s): each train's chainage in between is taken along its track, through the stretches it passed
 * where it changed tracks, and its speed in proportion.
 */
export function resampleRail(rail: RailReplay, frameS: number): RailReplay {
  if (rail.frame_s === frameS || rail.frames < 2) return rail;
  const end = rail.begin + (rail.frames - 1) * rail.frame_s;
  const frames = Math.floor((end - rail.begin) / frameS) + 1;
  const trains = rail.trains.map((tr) => {
    const s: number[] = [];
    for (let f = 0; f < frames; f++) {
      const q = (f * frameS) / rail.frame_s;
      const k = Math.min(rail.frames - 1, Math.floor(q));
      const w = q - k;
      const a = k * 3;
      if (w < 1e-9 || k + 1 >= rail.frames) {
        s.push(tr.s[a]!, tr.s[a + 1]!, tr.s[a + 2]!);
        continue;
      }
      const b = a + 3;
      const speed = tr.s[a + 2]! + (tr.s[b + 2]! - tr.s[a + 2]!) * w;
      if (tr.s[a]! < 0 || tr.s[b]! < 0) {
        // Not on the map at one end: where it is at the nearer frame.
        const c = w < 0.5 ? a : b;
        s.push(tr.s[c]!, tr.s[c + 1]!, tr.s[c + 2]!);
      } else if (tr.s[a] === tr.s[b] && !tr.via?.[k + 1]) {
        s.push(tr.s[a]!, tr.s[a + 1]! + (tr.s[b + 1]! - tr.s[a + 1]!) * w, speed);
      } else {
        // Along the stretches it passed: the share of the way in metres.
        const via = tr.via?.[k + 1];
        const parts: [number, number, number][] = [];
        if (via) for (let j = 0; j + 2 < via.length; j += 3) parts.push([via[j]!, via[j + 1]!, via[j + 2]!]);
        else parts.push([tr.s[a]!, tr.s[a + 1]!, tr.s[a + 1]!], [tr.s[b]!, tr.s[b + 1]!, tr.s[b + 1]!]);
        const total = parts.reduce((x, [, from, to]) => x + Math.abs(to - from), 0);
        let left = total * w;
        let placed = false;
        for (const [ti, from, to] of parts) {
          const len = Math.abs(to - from);
          if (left <= len || ti === parts.at(-1)![0]) {
            const f2 = len > 0 ? Math.min(1, left / len) : 0;
            s.push(ti, from + (to - from) * f2, speed);
            placed = true;
            break;
          }
          left -= len;
        }
        if (!placed) s.push(tr.s[b]!, tr.s[b + 1]!, speed);
      }
    }
    // Its frames in between follow the stretches it passed: the frames' own ways are not kept.
    const rest = { ...tr };
    delete rest.via;
    return { ...rest, s };
  });
  return { ...rail, frame_s: frameS, frames, trains };
}

/** Speed limit of a street whose own limit is not known (a line routed before limits were kept), km/h. */
const URBAN_KMH = 50;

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

/** The lengths of a polyline's segments and its total length, m, worked out once per polyline. */
const measured = new WeakMap<readonly LonLat[], { seg: number[]; total: number }>();

/** Purpose: the lengths of a polyline's segments and its total, m (kept, as a replay asks again and again). */
function measure(coords: readonly LonLat[]): { seg: number[]; total: number } {
  let m = measured.get(coords);
  if (!m) {
    const seg = coords.slice(1).map((p, i) => distance(coords[i]!, p));
    m = { seg, total: seg.reduce((a, b) => a + b, 0) };
    measured.set(coords, m);
  }
  return m;
}

/** Purpose: the point a share `k` (0 to 1) of the way along a polyline, and the bearing there. */
export function alongLine(coords: readonly LonLat[], k: number): { at: LonLat; heading: number } {
  if (coords.length === 0) return { at: [0, 0], heading: 0 };
  if (coords.length === 1) return { at: coords[0]!, heading: 0 };
  const { seg, total } = measure(coords);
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
  const { seg, total } = measure(coords);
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
 * The combined replay's stop table as it is made: each stop once, by its id in the project's network timetable,
 * in order of first call.
 */
export class StopTable {
  readonly stops: ReplayStop[] = [];
  private readonly index = new Map<string, number>();

  /** Purpose: the index of a stop in the table, added on first use. */
  add(stop: ReplayStop): number {
    let k = this.index.get(stop.id);
    if (k === undefined) {
      k = this.stops.length;
      this.index.set(stop.id, k);
      this.stops.push(stop);
    }
    return k;
  }
}

/**
 * Purpose: a rail replay's calls with their stop in the combined replay's stop table: each platform of the rail
 * replay added to the table (by its network id, `rail:<platform edge id>`, placed on the map), and each call's
 * fifth number made the platform's index in it. A replay made before platforms were recorded gives four numbers
 * per call; each gets -1 (stop not known).
 */
export function railCalls(rail: RailReplay, locate: Locate, table: StopTable): (st: number[]) => number[] {
  if (!rail.stops)
    return (st) =>
      Array.from({ length: Math.floor(st.length / 4) }, (_, i) => [...st.slice(i * 4, i * 4 + 4), -1]).flat();
  const at = rail.stops.map((p) => {
    const track = rail.tracks[p.track];
    const lonlat = track ? locate(track[0], track[1] + p.chainage_m) : null;
    return table.add({
      id: railStopId(p.id),
      name: p.name,
      ...(p.platform ? { platform: p.platform } : {}),
      at: lonlat,
    });
  });
  return (st) => st.map((x, i) => (i % 5 === 4 ? (x >= 0 ? (at[x] ?? -1) : -1) : x));
}

/**
 * Purpose: the trains of a rail replay as replay vehicles on a common clock.
 * Inputs: the rail replay, where a chainage of a topology section is on the map, the common first frame (a
 * whole number of frames before or at the rail replay's), the index of its first line in the combined replay,
 * and optionally the combined replay's stop table (the calls then name their platform in it, five numbers each)
 * and each rail line's catalogue train by line id.
 * Output: one vehicle per train that has a place on the map.
 */
export function railVehicles(
  rail: RailReplay,
  locate: Locate,
  begin: number,
  lineBase: number,
  stops?: StopTable,
  catalogues?: Record<string, string>,
): Vehicle[] {
  const shift = Math.round((rail.begin - begin) / rail.frame_s);
  const calls = stops ? railCalls(rail, locate, stops) : (st: number[]) => st;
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
    // The next frame at least a metre away, kept while the train stands (a search from each frame of a long
    // stand again, copying the frames each time, made a day at 2 s frames take minutes).
    let ahead = -1;
    let aheadOf: LonLat | null = null;
    for (let k = first; k < rail.frames; k++) {
      const p = at[k] ?? last;
      if (ahead <= k || aheadOf === null || aheadOf[0] !== p[0] || aheadOf[1] !== p[1]) {
        ahead = k + 1;
        while (ahead < rail.frames && (at[ahead] === null || distance(p, at[ahead]!) <= 1)) ahead++;
        aheadOf = p;
      }
      const next = ahead < rail.frames ? at[ahead]! : null;
      if (next) heading = bearing(p, next);
      s.push(...sample(p, heading, at[k] ? tr.s[k * 3 + 2]! : 0));
      const way = k > first && at[k - 1] && at[k] ? railWay(rail, tr, k, locate) : null;
      if (way) via[k - first] = way;
      last = p;
    }
    // The train's catalogue type (one per line today; per train once lines run several types).
    const catalogue = catalogues?.[rail.lines[tr.line]?.[0] ?? ""];
    out.push({
      id: `rail:${tr.vehicle}`,
      line: lineBase + tr.line,
      number: tr.vehicle + 1,
      slot_out: null,
      slot_in: null,
      f0: shift + first,
      s,
      ...(Object.keys(via).length ? { via } : {}),
      ...(catalogue ? { catalogue } : {}),
      st: calls(tr.st),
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

/** Where a street line vehicle parks: a depot slot's centre and the way the vehicle faces there, degrees. */
export interface Parking {
  at: LonLat;
  heading: number;
}

/** Speed inside a depot, between a slot and the gate, m/s (the road run's `DEPOT_SPEED_MPS`). */
const DEPOT_MPS = 3;
/** Speed over a depot run the line has no route for, m/s (18 km/h, as an unrouted leg). */
const STRAIGHT_MPS = 5;
/** How long before its first departure a vehicle is planned to be at the first stop, s (the road run's). */
const READY_BEFORE_S = 180;

/**
 * Purpose: where a vehicle stands at a step's point: the end of the leg's route, on the street (the point as
 * drawn may be off it, by up to the snapping distance), else the point.
 */
export function standAt(step: Step): LonLat {
  return step.coords.length >= 2 ? step.coords.at(-1)! : step.at;
}

/** One stretch of a vehicle's way to or from its depot: its points and how long it takes, s. */
interface Piece {
  coords: LonLat[];
  time_s: number;
  /** Legal speed of each segment, km/h, and ground heights at the points, when known. */
  speeds?: readonly number[];
  heights?: readonly number[] | null;
}

/** Purpose: the length of a polyline, m. */
const lengthOf = (coords: readonly LonLat[]) => measure(coords).total;

/** Purpose: a straight stretch from a to b at a speed, m/s; null when a and b are the same place. */
function straight(a: LonLat, b: LonLat, mps: number): Piece | null {
  const d = distance(a, b);
  return d > 0.5 ? { coords: [a, b], time_s: d / mps } : null;
}

/**
 * Purpose: a street line vehicle's way out of its depot to the first stop, and back from it to the depot after
 * its last trip, as the road run drives them: from the slot to the depot gate, the line's pull-out run (to the
 * stop it serves), then on along the circuit to the first stop; back the other way round with the pull-in run.
 * A line without depot runs drives straight between where it parks and the first stop.
 * Inputs: the line, its circuit, where the vehicle parks. Output: the pieces of the way out and of the way in.
 */
function depotWays(
  line: SavedStreetLine,
  steps: Step[],
  park: LonLat,
  heights?: StreetMotion["heights"],
): { out: Piece[]; in: Piece[] } {
  const v = line.view;
  const n = v.points.length;
  const home = standAt(steps.at(-1)!);
  const s0 = Math.max(
    0,
    v.points.findIndex((p) => p.kind === "end_stop"),
  );
  // The step that arrives at a point (the circuit's steps start after its first end stop).
  const stepOf = (pointId: number) => {
    const q = v.points.findIndex((p) => p.id === pointId);
    return q < 0 ? n - 1 : (q - s0 - 1 + n) % n;
  };
  const legPiece = (j: number): Piece => {
    const st = steps[j]!;
    const coords = st.coords.length >= 2 ? st.coords : [j === 0 ? home : standAt(steps[j - 1]!), st.at];
    return {
      coords,
      time_s: st.free_s + st.traffic_s,
      ...(st.coords.length >= 2 ? { speeds: st.speeds_kmh, heights: heights?.(st.leg) ?? null } : {}),
    };
  };
  const run = (kind: "pull_out" | "pull_in") =>
    (v.depot_trips ?? []).find((d) => d.kind === kind && d.status !== "error" && d.coords.length >= 2) ??
    null;
  const pieces = (ps: (Piece | null)[]) => ps.filter((x): x is Piece => x !== null && x.coords.length >= 2);

  const po = run("pull_out");
  const out: (Piece | null)[] = [];
  if (po) {
    out.push(straight(park, po.coords[0]!, DEPOT_MPS));
    out.push({ coords: po.coords, time_s: po.time_s > 0 ? po.time_s : lengthOf(po.coords) / STRAIGHT_MPS });
    // On from the stop it pulls out to round the circuit to the first stop, out of service.
    const j = stepOf(po.stop);
    if (j !== n - 1) for (let k = j + 1; k < n; k++) out.push(legPiece(k));
    else out.push(straight(po.coords.at(-1)!, home, DEPOT_MPS));
  } else out.push(straight(park, home, STRAIGHT_MPS));

  const pi = run("pull_in");
  const back: (Piece | null)[] = [];
  if (pi) {
    // From the first stop round the circuit to the stop it pulls in from.
    const j = stepOf(pi.stop);
    if (j !== n - 1) for (let k = 0; k <= j; k++) back.push(legPiece(k));
    else back.push(straight(home, pi.coords[0]!, DEPOT_MPS));
    back.push({ coords: pi.coords, time_s: pi.time_s > 0 ? pi.time_s : lengthOf(pi.coords) / STRAIGHT_MPS });
    back.push(straight(pi.coords.at(-1)!, park, DEPOT_MPS));
  } else back.push(straight(home, park, STRAIGHT_MPS));
  return { out: pieces(out), in: pieces(back) };
}

/**
 * Purpose: how a vehicle drives a route in a time: speeding up from `v0`, braking to `v1` (m/s), under its
 * streets' limits (kept per route, time and end speeds, as a replay asks again and again).
 */
const profiles = new WeakMap<readonly LonLat[], Map<string, Profile>>();
/** The profiles of straight ways, by their two ends (kept to a bound, as a server worker makes replay after replay). */
const straightProfiles = new Map<string, Map<string, Profile>>();
const MAX_STRAIGHT_KEPT = 5000;
function driven(
  coords: readonly LonLat[],
  timeS: number,
  spec: MotionSpec,
  speeds: readonly number[] | undefined,
  heights: readonly number[] | null | undefined,
  v0: number,
  v1: number,
): Profile {
  // A straight way is made again for each moment asked (from the point before), so it is kept by its ends.
  const ends2 =
    coords.length === 2 ? `${coords[0]![0]},${coords[0]![1]},${coords[1]![0]},${coords[1]![1]}` : null;
  let byKey = ends2 !== null ? straightProfiles.get(ends2) : profiles.get(coords);
  if (!byKey) {
    byKey = new Map();
    if (ends2 === null) profiles.set(coords, byKey);
    else {
      if (straightProfiles.size >= MAX_STRAIGHT_KEPT) straightProfiles.clear();
      straightProfiles.set(ends2, byKey);
    }
  }
  const ends = `${v0.toFixed(2)}|${v1.toFixed(2)}|${spec.topKmh}|${spec.powerKw}`;
  const key = `${Math.round(timeS * 100)}|${ends}`;
  let p = byKey.get(key);
  if (p) return p;
  // Worked out by the whole second: a trip's time differs from the next one's by its traffic, and the profile
  // of the nearest whole second, stretched to the exact time, differs from its own by far less than a map shows.
  const whole = timeS > 0.5 ? Math.round(timeS) : timeS;
  const wholeKey = `s${whole}|${ends}`;
  let base = byKey.get(wholeKey);
  if (!base) {
    const total = lengthOf(coords);
    // Where the streets' own limits are not known: the urban limit, or the leg's own average where faster.
    const fallback = Math.max(URBAN_KMH, whole > 0 ? (total / whole) * 3.6 * 1.1 : 0);
    base = fitProfile(legTrack(coords, speeds, heights, spec, fallback), spec, whole, v0, v1);
    byKey.set(wholeKey, base);
  }
  const k = whole > 0 && whole !== timeS ? timeS / whole : 1;
  p =
    k === 1 ? base : { s: base.s, t: base.t.map((x) => x * k), v: base.v.map((x) => x / k), fits: base.fits };
  byKey.set(key, p);
  return p;
}

/** Purpose: the place, heading and speed (km/h) `dt` seconds into driving a route as profiled. */
function onProfile(coords: LonLat[], p: Profile, dt: number): ReturnType<typeof placeOnTrips> {
  const total = p.s.at(-1)!;
  const { s, v } = profileAt(p, dt);
  const k = total > 0 ? s / total : 1;
  const { at, heading } = alongLine(coords, k);
  return { at, heading, speed: v * 3.6, moving: true, on: { path: coords, k } };
}

/**
 * Purpose: where a vehicle is `dt` seconds into a way of pieces, driving each as the vehicle does: out of a
 * standstill at the start of the way, braking to a stop at its end, and on through the pieces between.
 */
function alongPieces(
  pieces: readonly Piece[],
  dt: number,
  spec: MotionSpec,
): ReturnType<typeof placeOnTrips> {
  let left = dt;
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i]!;
    if (left < p.time_s || i === pieces.length - 1) {
      // Through a joint between two pieces at the slower of their speeds there.
      const v0 = i === 0 ? 0 : joint(pieces[i - 1]!, p, spec);
      const v1 = i === pieces.length - 1 ? 0 : joint(p, pieces[i + 1]!, spec);
      const prof = driven(p.coords, p.time_s, spec, p.speeds, p.heights, v0, v1);
      return onProfile(p.coords, prof, Math.min(left, p.time_s));
    }
    left -= p.time_s;
  }
  return { at: [0, 0], heading: 0, speed: 0, moving: false };
}

/** Purpose: the speed a vehicle passes from one stretch to the next, m/s: the slower of their average speeds. */
function joint(a: Piece, b: Piece, spec: MotionSpec): number {
  const avg = (p: Piece) => (p.time_s > 0 ? lengthOf(p.coords) / p.time_s : 0);
  return Math.min(avg(a), avg(b), spec.topKmh / 3.6);
}

/** Purpose: how many vehicles a street line runs in the replay of a period (0 when it cannot run). */
export function lineVehicleCount(line: SavedStreetLine, p: StreetRunParams): number {
  const steps = circuit(line);
  if (!steps) return 0;
  const deps = departures(line, p.from_s - p.warmup_s, p.to_s + p.recovery_s);
  return vehiclesFor(deps, lineWays(line, steps));
}

/**
 * Purpose: a street line's vehicles as replay vehicles: its timetable through the period as the test's first
 * run with traffic has it, with every vehicle on the map the whole time: parked in its depot slot (else at the
 * line's depot point, else at its depot's gate, else at the first stop), driving out to the first stop before
 * its first trip, waiting there between trips, and driving back in to its slot after its last trip.
 * Inputs: the line, its index among the project's street lines (for the run's random source), its index in
 * the combined replay, the run's settings, the replay's first frame and frame count, and optionally where each
 * vehicle parks (a depot slot, by vehicle number from 0) and `planned` to run every trip with the expected
 * traffic instead of traffic that varies (the vehicles as planned, before any test has run).
 * Output: one vehicle per vehicle the timetable needs; none when the line cannot run.
 */
export function streetVehicles(
  line: SavedStreetLine,
  index: number,
  lineIndex: number,
  p: StreetRunParams,
  begin: number,
  frames: number,
  opts: {
    parking?: (vehicle: number) => Parking | null;
    planned?: boolean;
    trips?: StreetTrip[];
    motion?: StreetMotion;
    /** The combined replay's stop table: each call then names its stop in it (five numbers per call). */
    stops?: StopTable;
  } = {},
): Vehicle[] {
  const steps = circuit(line);
  if (!steps) return [];
  const motion = opts.motion ?? { spec: lineMotionSpec(line) };
  const deps = departures(line, p.from_s - p.warmup_s, p.to_s + p.recovery_s);
  if (!deps.length) return [];
  const routes = lineWays(line, steps);
  const planned = routes[0]!.planned;
  const vehicles = vehiclesFor(deps, routes);
  // As planned: every trip meets the expected traffic (the factor's most likely value).
  const [lo, mode, hi] = TRAFFIC_FACTOR;
  const rnd = opts.planned ? () => (mode - lo) / (hi - lo) : random(p.seed * 7919 + index * 31);
  // The trips as the street lines ran together when given, else this line on its own.
  const trips = opts.trips ?? runTrips(line, steps, deps, planned, vehicles, rnd, routes);
  const home: LonLat = standAt(steps.at(-1)!);
  const out: Vehicle[] = [];
  const last = frames - 1;
  // Where its depot runs start: the depot's gate (a shared depot without slots parks its vehicles there).
  const gate =
    (line.view.depot_trips ?? []).find(
      (d) => d.kind === "pull_out" && d.status !== "error" && d.coords.length >= 2,
    )?.coords[0] ?? null;
  for (let v = 0; v < vehicles; v++) {
    const slot = opts.parking?.(v) ?? null;
    const park: LonLat = slot?.at ?? line.view.depot ?? gate ?? home;
    const ways = depotWays(line, steps, park, motion.heights);
    const parkedHeading = slot?.heading ?? (ways.out[0] ? alongLine(ways.out[0].coords, 0).heading : 0);
    const mine = trips.filter((x) => x.vehicle === v);
    if (!mine.length) {
      // No trip in the period: parked all along.
      out.push({
        id: `street:${index}:${v}`,
        line: lineIndex,
        number: v + 1,
        slot_out: park,
        slot_in: park,
        f0: -1,
        s: [],
        ...(line.vehicle ? { catalogue: line.vehicle } : {}),
      });
      continue;
    }
    const outS = ways.out.reduce((a, x) => a + x.time_s, 0);
    const inS = ways.in.reduce((a, x) => a + x.time_s, 0);
    const leave = mine[0]!.start - READY_BEFORE_S - outS;
    const back = mine.at(-1)!.arrive.at(-1)! + line.timing.dwellS;
    const parkedAgain = back + inS;
    const place = (t: number): ReturnType<typeof placeOnTrips> => {
      if (t < leave) return { at: park, heading: parkedHeading, speed: 0, moving: false };
      if (t < leave + outS) return alongPieces(ways.out, t - leave, motion.spec);
      if (t < back) return placeOnTrips(mine, routes, home, t, motion);
      if (t < parkedAgain) return alongPieces(ways.in, t - back, motion.spec);
      return { at: park, heading: parkedHeading, speed: 0, moving: false };
    };
    // Out of its slot from the frame it leaves (or the first), back in it from the frame it is parked again.
    const f0 = Math.min(last, Math.max(0, Math.floor((leave - begin) / REPLAY_FRAME_S)));
    const f1 = Math.max(f0, Math.min(last, Math.ceil((parkedAgain - begin) / REPLAY_FRAME_S)));
    const s: number[] = [];
    const via: Record<number, number[]> = {};
    let heading = parkedHeading;
    let before: ReturnType<typeof placeOnTrips> | null = null;
    for (let f = f0; f <= f1; f++) {
      const t = begin + f * REPLAY_FRAME_S;
      const placed = place(t);
      if (placed.moving) heading = placed.heading;
      else if (t < leave || t >= parkedAgain) heading = parkedHeading;
      s.push(...sample(placed.at, heading, placed.speed));
      // Between frames, where it was every second, so the map follows the street round its corners.
      if (before && distance(before.at, placed.at) > 1) {
        const pts: LonLat[] = [before.at];
        let prev = before;
        for (let d = 1; d <= REPLAY_FRAME_S; d++) {
          const now = d < REPLAY_FRAME_S ? place(t - REPLAY_FRAME_S + d) : placed;
          // The corners of its way passed in this second, then where it is.
          if (prev.on && now.on && prev.on.path === now.on.path)
            pts.push(...cornersBetween(now.on.path, prev.on.k, now.on.k));
          pts.push(now.at);
          prev = now;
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
      slot_out: park,
      slot_in: park,
      f0,
      s,
      ...(Object.keys(via).length ? { via } : {}),
      ...(line.vehicle ? { catalogue: line.vehicle } : {}),
      st: streetStops(mine, routes, opts.stops ? streetStopOf(line, index, opts.stops) : undefined),
    });
  }
  return out;
}

/**
 * Purpose: where a street vehicle is at time `t` on its trips, and how fast it goes, km/h: it leaves each stop
 * from a standstill, brakes to a stop at the next, and passes a via point without stopping.
 */
function placeOnTrips(
  trips: ReturnType<typeof runTrips>,
  ways: readonly Way[],
  home: LonLat,
  t: number,
  motion: StreetMotion = { spec: motionSpec("bus") },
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
  const { steps } = wayOf(ways, trip.turn);
  let from = trip.start;
  for (let i = 0; i < steps.length; i++) {
    // A short trip does not pass the points beyond its turn.
    if (steps[i]!.skip) continue;
    const arrive = trip.arrive[i]!;
    if (t < arrive) {
      const s = steps[i]!;
      const b = prevStep(steps, i);
      // The leg's route (or the turn's), else straight from the point before.
      const routed = s.coords.length >= 2;
      const path = routed ? s.coords : [b < 0 ? home : standAt(steps[b]!), s.at];
      const span = arrive - from;
      // From a standstill after a stop (and at the start), braking to one at a stop; on through a via point.
      const before = b < 0 ? null : steps[b]!;
      const after = i + 1 < steps.length ? steps[nextStep(steps, i)]! : null;
      const avg = (x: Step) => {
        const len = lengthOf(x.coords.length >= 2 ? x.coords : [x.at, x.at]);
        const time = x.free_s + x.traffic_s;
        return time > 0 ? len / time : 0;
      };
      const spanAvg = span > 0 ? lengthOf(path) / span : 0;
      const v0 = !before || before.stop ? 0 : Math.min(avg(before), spanAvg);
      const v1 = s.stop || !after ? 0 : Math.min(avg(after), spanAvg);
      const prof = driven(
        path,
        span,
        motion.spec,
        routed ? s.speeds_kmh : undefined,
        routed ? (motion.heights?.(s.leg) ?? null) : null,
        v0,
        v1,
      );
      return onProfile(path, prof, t - from);
    }
    if (t < trip.depart[i]!) return still(standAt(steps[i]!));
    from = trip.depart[i]!;
  }
  return still(home);
}

/**
 * Purpose: the index in the combined replay's stop table of a street line's stop at a step, added on first use:
 * by its id in the project's network timetable (`s<line index>:street-<line name>:<point id>`).
 */
function streetStopOf(line: SavedStreetLine, index: number, table: StopTable): (step: Step) => number {
  return (step) =>
    table.add({ id: streetStopId(index, line.name, step.point), name: step.name, at: step.at });
}

/**
 * Purpose: a street vehicle's stops in the replay's form (planned departure, arrival, departure, kind, and with
 * `stopOf` the stop's index in the replay's stop table): the first stop of each trip (kind 1), its stops along
 * the way (0), and the first stop again after its last trip (2). Four numbers each without `stopOf`, five with.
 */
function streetStops(
  trips: ReturnType<typeof runTrips>,
  ways: readonly Way[],
  stopOf?: (step: Step) => number,
): number[] {
  const st: number[] = [];
  const call = (planned: number, arrive: number, depart: number, kind: number, step: Step) => {
    st.push(planned, arrive, depart, kind);
    if (stopOf) st.push(stopOf(step));
  };
  trips.forEach((trip, k) => {
    const { steps, planned } = wayOf(ways, trip.turn);
    // A trip starts and ends at the first end stop, where the circuit's last step arrives.
    const home = steps.at(-1)!;
    call(trip.at, trip.start, trip.start, 1, home);
    for (let i = 0; i < steps.length - 1; i++)
      if (steps[i]!.stop && !steps[i]!.skip)
        call(trip.at + planned[i]!, trip.arrive[i]!, trip.depart[i]!, 0, steps[i]!);
    if (k === trips.length - 1) {
      const back = trip.arrive.at(-1)!;
      call(trip.at + planned.at(-1)!, back, back, 2, home);
    }
  });
  return st;
}

/**
 * Purpose: the combined replay of a system test: the trains of the rail replay and the vehicles of the street
 * lines, on one clock from the earlier of the two starts to the later of the two ends.
 * Inputs: the rail replay (null without rail lines) with where a topology chainage is on the map and each rail
 * line's colour by id, the street lines that ran with their index among the project's street lines and their
 * colour, and the street run's settings; optionally where each street line vehicle parks (by the line's index
 * among the project's street lines and the vehicle's number from 0), and `planned` for the vehicles as planned
 * (every street trip with the expected traffic).
 * Output: the replay, or null when nothing runs.
 */
export function systemReplay(
  rail: {
    replay: RailReplay;
    locate: Locate;
    colors: Record<string, string>;
    /** Each rail line's train length and width, m, by the line's id. */
    sizes?: Record<string, [number, number]>;
    /** Each rail line's train sections, front to back, all its units (by line id). */
    sections?: Record<string, LayoutSection[]>;
    /** Each rail line's catalogue train (by line id). */
    catalogues?: Record<string, string>;
  } | null,
  streets: readonly { line: SavedStreetLine; index: number; color: string; motion?: StreetMotion }[],
  p: StreetRunParams,
  opts: {
    parking?: (line: number, vehicle: number) => Parking | null;
    planned?: boolean;
    /** The street lines' trips as they ran together, by the line's index among the project's street lines. */
    trips?: ReadonlyMap<number, StreetTrip[]>;
  } = {},
): Replay | null {
  if (rail) rail = { ...rail, replay: resampleRail(rail.replay, REPLAY_FRAME_S) };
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
  // The stops every vehicle calls at: each call names one (its fifth number).
  const stops = new StopTable();
  if (rail) {
    const r = rail;
    r.replay.lines.forEach(([id, name], i) => {
      const size = r.sizes?.[id];
      const sections = r.sections?.[id];
      lines.push({
        index: i,
        name,
        color: r.colors[id] ?? "#64748b",
        mode: "rail",
        ...(size ? { length_m: size[0], width_m: size[1] } : {}),
        ...(sections?.length ? { sections } : {}),
      });
    });
    vehicles.push(...railVehicles(r.replay, r.locate, begin, 0, stops, r.catalogues));
  }
  for (const { line, index, color, motion } of streets) {
    const li = lines.length;
    const own = streetVehicles(line, index, li, p, begin, frames, {
      parking: opts.parking ? (v) => opts.parking!(index, v) : undefined,
      planned: opts.planned,
      trips: opts.planned ? undefined : opts.trips?.get(index),
      motion,
      stops,
    });
    if (!own.length) continue;
    const [length_m, width_m] = lineSize(line);
    lines.push({
      index: li,
      name: line.name,
      color,
      mode: line.profile.mode,
      length_m,
      width_m,
      sections: lineSections(line),
    });
    vehicles.push(...own);
  }
  if (!vehicles.length) return null;
  return {
    version: 1,
    begin,
    frame_s: REPLAY_FRAME_S,
    frames,
    lines,
    vehicles,
    stops: stops.stops,
    events: [],
  };
}
