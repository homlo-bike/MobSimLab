/**
 * The street line part of the system test: each street line's timetable run along its route, again and
 * again, with the delays of main-road traffic varying from trip to trip.
 *
 * The timetable is the one the journey planner rides (`streetLineTimetable`): a departure from the first
 * end stop every headway (half of it in the peak windows), the circuit's legs at their routed running times,
 * the line's dwell at every stop and its layover at every end stop. A vehicle runs the whole circuit and takes
 * the next departure that is due once it is back; at an end stop it waits for its scheduled departure, so the
 * layover soaks up delay. Each trip meets its own traffic: the routed delay in main-road traffic (from the
 * project's `street.mixed_traffic_delay_share` and `street.bus_lane_delay_share`) is scaled by a factor drawn
 * between the assumption's low and high ends (triangular, most likely the central value).
 *
 * Short turns: a trip that makes one runs the circuit as far as the turn stop, waits there for its scheduled
 * departure (the turn counts as an end), takes the turn's route to the stop it starts back from (its routed
 * time, without traffic) and runs the rest of the circuit from there.
 */
import { projectServiceDay, type ServiceDay } from "../journey-planner/network";
import { fittingTurns, plannedTrips, type ShortTurn, timingBands } from "../street-lines/serviceBands";
import type { SavedStreetLine } from "../street-lines/saved";
import type { LonLat } from "../street-lines/types";
import { distanceM } from "../../map/geo";

/** Settings of the street run (the capacity run's names, so one settings panel serves both). */
export interface StreetRunParams {
  from_s: number;
  to_s: number;
  /** Service before the period, so the line is full when it starts, s. */
  warmup_s: number;
  /** Service after the period, to see whether delays die out, s. */
  recovery_s: number;
  /** Runs with varying traffic. */
  stability_runs: number;
  seed: number;
  /** A departure later than this is late, s. */
  late_threshold_s: number;
  /** Delays die out when less than this is left on average at the end, s. */
  residual_delay_s: number;
}

export const STREET_RUN_DEFAULTS: Omit<StreetRunParams, "from_s" | "to_s"> = {
  warmup_s: 1800,
  recovery_s: 1800,
  stability_runs: 8,
  seed: 1,
  late_threshold_s: 120,
  residual_delay_s: 30,
};

/**
 * Traffic delay of one trip as a multiple of the expected one: `street.mixed_traffic_delay_share` low 0.1,
 * central 0.25, high 0.5 (assumptions/parameters/streets-depots.yaml), so between 0.4 and 2 times.
 */
export const TRAFFIC_FACTOR: [number, number, number] = [0.1 / 0.25, 1, 0.5 / 0.25];

/** The result for one street line. */
export interface StreetLineResult {
  /** Index of the line in the project's street lines. */
  index: number;
  name: string;
  mode: string;
  /** Planned headway in the period (the shortest), s. */
  headway_s: number;
  /** Departures per hour in the period's busiest hour (each runs the whole circuit). */
  per_hour: number;
  /** Planned circuit time with dwell and layover, s. */
  cycle_s: number;
  /** Of the circuit's running time, the expected delay in traffic, s. */
  traffic_delay_s: number;
  /** Vehicles the timetable needs at the shortest headway. */
  vehicles: number;
  /** Trips that start in the period (one run). */
  trips: number;
  /** Share of stop departures in the period no later than the late threshold (all runs). */
  punctuality: number;
  /** Average delay of stop departures in the period, s. */
  mean_delay_s: number;
  /** 95th percentile of the delay of stop departures in the period, s. */
  p95_delay_s: number;
  /**
   * Mean and standard deviation of the lateness of stop departures in the period over every run, s: the delay
   * with early departures as on time (TAG unit A1.3, 6.5.6), for the reliability benefit (#304). Absent in
   * results saved before they were kept.
   */
  mean_lateness_s?: number;
  sd_lateness_s?: number;
  /** Average circuit time as run, s (with traffic, without waiting at the first stop). */
  run_cycle_s: number;
  /** Share of gaps between following vehicles shorter than half the planned gap (bunching). */
  bunched_share: number;
  /** Average delay left at the end of the service after the period, s. */
  residual_delay_s: number;
  /** Delays die out after the period. */
  stable: boolean;
}

/** A stop or via point on the circuit as the run sees it. */
export interface Step {
  /** Running time of the leg to this point: without traffic, and its expected traffic delay, s. */
  free_s: number;
  traffic_s: number;
  /** Planned stop time here (dwell, plus layover at an end stop), s; 0 at a via point. */
  stop_s: number;
  /** The vehicle waits here for its scheduled departure. */
  end: boolean;
  stop: boolean;
  name: string;
  /** The point's id in the line's route (for the replay's stop table). */
  point: number;
  /** Where the point is, and the leg's route to it (for the replay on the map). */
  at: LonLat;
  coords: LonLat[];
  /** The leg's index in the line's route, and the legal speed of each segment of its route, km/h (if known). */
  leg: number;
  speeds_kmh?: number[];
  /** A short trip does not pass this point (a step of the circuit beyond its turn). */
  skip?: boolean;
}

/** A way a trip runs round the circuit: its steps (the whole circuit's, or a short turn's) and planned offsets. */
export interface Way {
  steps: Step[];
  planned: number[];
}

/** Purpose: a stop's name as the journey planner and the Tables tab give it. */
export function stopName(p: { name: string; seq: number }): string {
  return p.name || `Stop ${p.seq + 1}`;
}

/** Purpose: a seeded random source (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Purpose: a draw from the triangular distribution [low, mode, high]. */
export function triangular(u: number, [lo, mode, hi]: [number, number, number]): number {
  const c = (mode - lo) / (hi - lo);
  return u < c
    ? lo + Math.sqrt(u * (hi - lo) * (mode - lo))
    : hi - Math.sqrt((1 - u) * (hi - lo) * (hi - mode));
}

/** Speed over a leg without a route when the line has no routed leg to take it from, m/s (18 km/h). */
const UNROUTED_MPS = 5;

/** Purpose: whether a leg has no route: routing failed, or it has no running time. */
const unrouted = (leg: SavedStreetLine["view"]["legs"][number]) =>
  leg.status === "error" || !(leg.time_s > 0);

/**
 * Purpose: the circuit from its first end stop (else its first point): each point after a leg, with the leg's
 * running time and what the vehicle does there. The first point is the last step (the vehicle comes back).
 * Output: the steps, or null when the line has fewer than two stops or no routed legs.
 */
export function circuit(line: SavedStreetLine): Step[] | null {
  const v = line.view;
  const n = v.points.length;
  if (n < 2 || v.legs.length < n) return null;
  if (v.points.filter((p) => p.kind !== "via").length < 2) return null;
  const startAt = Math.max(
    0,
    v.points.findIndex((p) => p.kind === "end_stop"),
  );
  // A leg without a route (streets missing, or a point off the roads) is run straight at the line's average
  // speed over its routed legs, so a vehicle takes its time over it instead of jumping across it.
  const routed = v.legs.filter((l) => !unrouted(l));
  const lengthM = routed.reduce((a, l) => a + l.length_m, 0);
  const timeS = routed.reduce((a, l) => a + l.time_s, 0);
  const speed = lengthM > 0 && timeS > 0 ? lengthM / timeS : UNROUTED_MPS;
  const steps: Step[] = [];
  for (let k = 1; k <= n; k++) {
    const legIndex = (startAt + k - 1) % n;
    const leg = v.legs[legIndex]!;
    const p = v.points[(startAt + k) % n]!;
    const before = v.points[(startAt + k - 1) % n]!;
    const time = unrouted(leg)
      ? Math.max(leg.time_s, distanceM(before.lonlat, p.lonlat) / speed)
      : leg.time_s;
    const traffic = Math.max(0, leg.traffic_delay_s ?? 0);
    const stop = p.kind !== "via";
    const end = p.kind === "end_stop";
    steps.push({
      free_s: Math.max(0, time - traffic),
      traffic_s: traffic,
      stop_s: (stop ? line.timing.dwellS : 0) + (end ? line.timing.layoverMin * 60 : 0),
      end,
      stop,
      name: stopName(p),
      point: p.id,
      at: p.lonlat,
      coords: leg.coords,
      leg: legIndex,
      ...(unrouted(leg) || !leg.speeds_kmh?.length ? {} : { speeds_kmh: leg.speeds_kmh }),
    });
  }
  return steps;
}

/** A departure from the first end stop: when, the headway it leaves in, and its short turn (null: the whole route). */
export interface Departure {
  at: number;
  headway: number;
  turn: number | null;
}

/** Purpose: the line's short turns that fit its route, in the order its departures name them. */
export function lineShortTurns(line: SavedStreetLine): ShortTurn[] {
  return fittingTurns(line.view.points, line.timing.shortTurns);
}

/**
 * Purpose: the departures from the first end stop in a window, as the journey planner's timetable has them, with
 * the line's night band and its short trips (each with the short turn it makes, an index into `lineShortTurns`).
 */
export function departures(
  line: SavedStreetLine,
  fromS: number,
  toS: number,
  day: ServiceDay = projectServiceDay(),
): Departure[] {
  const off = Math.max(1, Math.round(line.timing.headwayMin * 60));
  const peak = Math.max(60, Math.round(off / 2));
  return plannedTrips(day, peak, off, timingBands(line.timing), lineShortTurns(line))
    .filter((x) => x.at >= fromS && x.at < toS)
    .map((x) => ({ at: x.at, headway: x.headwayS, turn: x.turn }));
}

/**
 * Purpose: the circuit as a short trip runs it: as far as the turn stop, which becomes an end (dwell and layover,
 * and the trip waits there for its scheduled departure), then the turn's route to the stop it starts back from
 * (its routed time; straight at 18 km/h before it was routed), then on round the circuit. The points between are
 * skipped. Output: null when the turn does not fit the circuit from its first end stop (the trip runs it all).
 */
export function turnSteps(line: SavedStreetLine, steps: Step[], turn: ShortTurn): Step[] | null {
  const v = line.view;
  const n = v.points.length;
  const s0 = Math.max(
    0,
    v.points.findIndex((p) => p.kind === "end_stop"),
  );
  const t = (turn.turnAt - s0 + n) % n;
  const b = (turn.backFrom - s0 + n) % n;
  if (t < 1 || b < t || steps.length !== n) return null;
  const layover = line.timing.layoverMin * 60;
  const r = turn.route;
  return steps.map((st, k) => {
    // Step k arrives at point k + 1 of the circuit from its first end stop.
    const q = k + 1;
    if (q === t && !st.end) return { ...st, end: true, stop_s: st.stop_s + layover };
    if (q > t && q < b) return { ...st, skip: true, free_s: 0, traffic_s: 0, stop_s: 0 };
    if (q === b && b > t) {
      const routed = !!r && r.status !== "error" && r.coords.length >= 2;
      const time = r && r.time_s > 0 ? r.time_s : distanceM(steps[t - 1]!.at, st.at) / UNROUTED_MPS;
      const out: Step = { ...st, free_s: time, traffic_s: 0, coords: routed ? r.coords : [], leg: -1 };
      // The turn's route has no legal speeds of its own.
      delete out.speeds_kmh;
      return out;
    }
    return st;
  });
}

/**
 * Purpose: the ways a line's trips run: the whole circuit first, then one per short turn (`lineShortTurns`
 * order; the whole circuit for a turn that does not fit). A departure's way is `ways[turn + 1]`.
 */
export function lineWays(line: SavedStreetLine, steps: Step[]): Way[] {
  const whole = { steps, planned: plannedOffsets(steps) };
  return [
    whole,
    ...lineShortTurns(line).map((s) => {
      const st = turnSteps(line, steps, s);
      return st ? { steps: st, planned: plannedOffsets(st) } : whole;
    }),
  ];
}

/** Purpose: the way a departure runs (`lineWays`). */
export function wayOf(ways: readonly Way[], turn: number | null | undefined): Way {
  return ways[(turn ?? -1) + 1] ?? ways[0]!;
}

/** Purpose: the next step a trip passes after step `i` (a short trip skips some), or the last. */
export function nextStep(steps: readonly Step[], i: number): number {
  let j = i + 1;
  while (j < steps.length - 1 && steps[j]!.skip) j++;
  return j;
}

/** Purpose: the step a trip passed before step `i` (a short trip skips some); -1 before the first. */
export function prevStep(steps: readonly Step[], i: number): number {
  let j = i - 1;
  while (j >= 0 && steps[j]!.skip) j--;
  return j;
}

/**
 * Purpose: how many vehicles a line's departures need: a circuit over the shortest headway, or more when its short
 * trips need them (each departure takes the vehicle planned back first, as the road run gives them out).
 */
export function vehiclesFor(deps: readonly Departure[], ways: readonly Way[]): number {
  if (!deps.length) return 0;
  const headway = Math.min(...deps.map((d) => d.headway));
  const round = Math.ceil(ways[0]!.planned.at(-1)! / headway);
  if (deps.every((d) => d.turn === null)) return round;
  const free: number[] = [];
  for (const d of deps) {
    const back = d.at + wayOf(ways, d.turn).planned.at(-1)!;
    let best = -1;
    for (let i = 0; i < free.length; i++)
      if (free[i]! <= d.at && (best < 0 || free[i]! < free[best]!)) best = i;
    if (best < 0) free.push(back);
    else free[best] = back;
  }
  return Math.max(round, free.length);
}

/** One trip of a street line vehicle as run. */
export interface StreetTrip {
  /** Vehicle, from 0. */
  vehicle: number;
  /** Planned departure from the first stop, s after midnight. */
  at: number;
  /** When it left the first stop, s. */
  start: number;
  /** When it got to each step's point, and when it left it (the last step: when it was back), s. */
  arrive: number[];
  depart: number[];
  /** The short turn it made (an index into `lineShortTurns`); absent or null: the whole circuit. */
  turn?: number | null;
}

/**
 * Purpose: run the departures with traffic that varies from trip to trip: each takes the vehicle that is
 * back first; at an end stop a vehicle waits for its scheduled departure.
 * Inputs: the line, its circuit, the departures, the planned offset of each step's departure from the trip's
 * start, the number of vehicles and the random source.
 * Output: the trips in departure order.
 */
export function runTrips(
  line: SavedStreetLine,
  whole: Step[],
  deps: { at: number; turn?: number | null }[],
  wholePlanned: number[],
  vehicles: number,
  rnd: () => number,
  ways: readonly Way[] = [{ steps: whole, planned: wholePlanned }],
): StreetTrip[] {
  // When each vehicle is back at the first stop and ready.
  const free: number[] = new Array<number>(vehicles).fill(-Infinity);
  const trips: StreetTrip[] = [];
  for (const d of deps) {
    const { steps, planned } = wayOf(ways, d.turn);
    let v = 0;
    for (let i = 1; i < free.length; i++) if (free[i]! < free[v]!) v = i;
    const f = triangular(rnd(), TRAFFIC_FACTOR);
    let at = Math.max(d.at, free[v]!);
    const trip: StreetTrip = {
      vehicle: v,
      at: d.at,
      start: at,
      arrive: [],
      depart: [],
      turn: d.turn ?? null,
    };
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i]!;
      if (s.skip) {
        trip.arrive.push(NaN);
        trip.depart.push(NaN);
        continue;
      }
      at += s.free_s + s.traffic_s * f;
      trip.arrive.push(at);
      if (i === steps.length - 1) {
        trip.depart.push(at);
        // Back at the first stop: ready after the dwell; the layover there is slack before the next trip.
        free[v] = at + line.timing.dwellS;
        break;
      }
      const dep = s.end ? Math.max(at + line.timing.dwellS, d.at + planned[i]!) : at + s.stop_s;
      trip.depart.push(dep);
      at = dep;
    }
    trips.push(trip);
  }
  return trips;
}

/** Purpose: the planned offset of each step's departure from the trip's start, s. */
export function plannedOffsets(steps: Step[]): number[] {
  const planned: number[] = [];
  let t = 0;
  for (const s of steps) {
    t += s.free_s + s.traffic_s + s.stop_s;
    planned.push(t);
  }
  return planned;
}

/** A street line ready to run: its circuit, departures and vehicles. */
interface Prepared {
  line: SavedStreetLine;
  index: number;
  steps: Step[];
  deps: Departure[];
  inPeriod: Departure[];
  planned: number[];
  /** The ways its trips run (`lineWays`). */
  ways: Way[];
  vehicles: number;
  /** The shared stop of each step (index into the stops), -1 at a via point. */
  stopAt: number[];
}

/** A stop as the street lines share it: the stops of the lines with one name close together. */
export interface SharedStop {
  name: string;
  /** Where it is (its first line's stop). */
  at: LonLat;
  /** Buses that can board at the same time. */
  loading_areas: number;
  /** Names of the lines that call there, in the project's order. */
  lines: string[];
}

/** Bus queues at one stop in the period (all runs). */
export interface StopResult extends SharedStop {
  /** Buses that call in the period's busiest hour. */
  per_hour: number;
  /** Share of the buses that call in the period that wait for a loading area. */
  queued_share: number;
  /** Average wait for a loading area of the buses that wait, s. */
  mean_wait_s: number;
  /** Longest wait for a loading area, s. */
  max_wait_s: number;
  /** Most buses waiting behind the stop at once. */
  longest_queue: number;
}

/** The street lines run together: each line's result and each shared stop's queues. */
export interface StreetNetworkResult {
  lines: StreetLineResult[];
  stops: StopResult[];
}

/** Settings of the shared stops: the library's loading areas, and how far apart stops of one name may be. */
export interface StopSettings {
  /** Loading areas of a stop the planner gave none (`street.stop_loading_areas`). */
  loading_areas: number;
  /** Stops of the same name at most this far apart are one stop (`station.same_name_m`), m. */
  same_name_m: number;
}

export const STOP_DEFAULTS: StopSettings = { loading_areas: 1, same_name_m: 150 };

const normName = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** Purpose: a stop's own number of loading areas, as the planner gave it in the street line tool. */
function ownAreas(line: SavedStreetLine, pointIndex: number): number | null {
  const n = line.points[pointIndex]?.loading_areas;
  return typeof n === "number" && Number.isFinite(n) && n >= 1 ? Math.round(n) : null;
}

/** Purpose: a line's circuit, departures in the run's window and its vehicles; null when it cannot run. */
function prepare(line: SavedStreetLine, index: number, p: StreetRunParams): Prepared | null {
  const steps = circuit(line);
  if (!steps) return null;
  const deps = departures(line, p.from_s - p.warmup_s, p.to_s + p.recovery_s);
  const inPeriod = deps.filter((d) => d.at >= p.from_s && d.at < p.to_s);
  if (!inPeriod.length) return null;
  const ways = lineWays(line, steps);
  const planned = ways[0]!.planned;
  const vehicles = vehiclesFor(inPeriod, ways);
  return { line, index, steps, deps, inPeriod, planned, ways, vehicles, stopAt: [] };
}

/**
 * Purpose: the stops the lines share: the stops of a name the planner gave (or the street's name) within
 * `same_name_m` of each other are one stop; a stop without a name is its own. A stop's loading areas are the
 * largest number given at any of its lines' stops, else the library's. Sets each line's `stopAt`.
 */
function shareStops(lines: Prepared[], s: StopSettings): SharedStop[] {
  const stops: (SharedStop & { key: string | null; own: number | null })[] = [];
  for (const l of lines) {
    const n = l.line.view.points.length;
    const startAt = Math.max(
      0,
      l.line.view.points.findIndex((p) => p.kind === "end_stop"),
    );
    l.stopAt = l.steps.map((step, k) => {
      if (!step.stop) return -1;
      const pi = (startAt + k + 1) % n;
      const pt = l.line.view.points[pi]!;
      const key = pt.name ? normName(pt.name) : null;
      const own = ownAreas(l.line, pi);
      let at = key ? stops.findIndex((x) => x.key === key && distanceM(x.at, step.at) <= s.same_name_m) : -1;
      if (at < 0) {
        at = stops.length;
        stops.push({ name: step.name, at: step.at, loading_areas: 0, lines: [], key, own: null });
      }
      const st = stops[at]!;
      if (own !== null) st.own = Math.max(st.own ?? 0, own);
      if (!st.lines.includes(l.line.name)) st.lines.push(l.line.name);
      return at;
    });
  }
  return stops.map((st) => ({
    name: st.name,
    at: st.at,
    lines: st.lines,
    loading_areas: st.own ?? Math.max(1, Math.round(s.loading_areas)),
  }));
}

/** A small binary heap of events by time, first in first out at the same time. */
class Events<T> {
  private h: { t: number; n: number; e: T }[] = [];
  private n = 0;
  get size() {
    return this.h.length;
  }
  push(t: number, e: T) {
    const h = this.h;
    h.push({ t, n: this.n++, e });
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(h[i]!, h[p]!)) break;
      [h[i], h[p]] = [h[p]!, h[i]!];
      i = p;
    }
  }
  pop(): { t: number; e: T } {
    const h = this.h;
    const top = h[0]!;
    const last = h.pop()!;
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const a = 2 * i + 1;
        const b = a + 1;
        let m = i;
        if (a < h.length && this.less(h[a]!, h[m]!)) m = a;
        if (b < h.length && this.less(h[b]!, h[m]!)) m = b;
        if (m === i) break;
        [h[i], h[m]] = [h[m]!, h[i]!];
        i = m;
      }
    }
    return top;
  }
  private less(x: { t: number; n: number }, y: { t: number; n: number }) {
    return x.t < y.t || (x.t === y.t && x.n < y.n);
  }
}

/** One bus's call at a shared stop: when it asked for a loading area and when it got one. */
export interface StopCall {
  stop: number;
  asked: number;
  got: number;
}

/**
 * Purpose: run every line's departures together, so that buses of all lines meet at the stops they share.
 * A bus at a stop boards in a free loading area, else queues behind the stop (first come, first served) until
 * one is free; at an end stop it waits for its scheduled departure off the stop and comes in to board for the
 * dwell before it. A departure from the first stop takes the line's vehicle that is back first; it boards
 * there for the dwell before leaving. Each trip meets its own traffic: `factors[l][k]` for departure k of line
 * l.
 * Output: each line's trips in departure order, and every call at a stop.
 */
function runTogether(
  lines: Prepared[],
  stops: SharedStop[],
  factors: number[][],
): { trips: StreetTrip[][]; calls: StopCall[] } {
  type Ev =
    | { kind: "due"; l: number; k: number }
    | { kind: "ready"; l: number }
    | { kind: "arrive"; l: number; k: number; i: number }
    | { kind: "ask"; l: number; k: number; i: number }
    | { kind: "leave"; stop: number };
  const ev = new Events<Ev>();
  const trips: StreetTrip[][] = lines.map((l) => l.deps.map(() => null as unknown as StreetTrip));
  const calls: StopCall[] = [];
  const ready = lines.map((l) => new Array<number>(l.vehicles).fill(-Infinity));
  const idle = lines.map((l) => new Array<boolean>(l.vehicles).fill(true));
  const waiting: number[][] = lines.map(() => []);
  const areas = stops.map((s) => s.loading_areas);
  const inUse = stops.map(() => 0);
  const queue: { l: number; k: number; i: number; asked: number }[][] = stops.map(() => []);
  const slot = (l: number, i: number) => lines[l]!.stopAt[i]!;
  /** The way departure k of line l runs. */
  const way = (l: number, k: number) => wayOf(lines[l]!.ways, lines[l]!.deps[k]!.turn);

  lines.forEach((L, l) =>
    L.deps.forEach((d, k) => ev.push(d.at - L.line.timing.dwellS, { kind: "due", l, k })),
  );

  /** Boards at step i (-1: the first stop before leaving) from `t`, and goes on. */
  const board = (l: number, k: number, i: number, t: number) => {
    const L = lines[l]!;
    const trip = trips[l]![k]!;
    const dwell = L.line.timing.dwellS;
    if (i < 0) {
      const dep = Math.max(t + dwell, trip.at);
      trip.start = dep;
      const first = slot(l, L.steps.length - 1);
      if (first >= 0) ev.push(dep, { kind: "leave", stop: first });
      ev.push(dep + L.steps[0]!.free_s + L.steps[0]!.traffic_s * factors[l]![k]!, {
        kind: "arrive",
        l,
        k,
        i: 0,
      });
      return;
    }
    const w = way(l, k);
    const s = w.steps[i]!;
    const dep = s.end ? Math.max(t + dwell, trip.at + w.planned[i]!) : t + s.stop_s;
    trip.depart[i] = dep;
    ev.push(dep, { kind: "leave", stop: slot(l, i) });
    const j = nextStep(w.steps, i);
    const n = w.steps[j]!;
    ev.push(dep + n.free_s + n.traffic_s * factors[l]![k]!, { kind: "arrive", l, k, i: j });
  };

  /** Asks for a loading area at step i (-1: the first stop) at `t`. */
  const ask = (l: number, k: number, i: number, t: number) => {
    const L = lines[l]!;
    const at = i < 0 ? L.steps.length - 1 : i;
    const st = slot(l, at);
    // A line that starts at a via point boards there without a stop.
    if (st < 0) board(l, k, i, t);
    else if (inUse[st]! < areas[st]! && !queue[st]!.length) {
      inUse[st]!++;
      calls.push({ stop: st, asked: t, got: t });
      board(l, k, i, t);
    } else queue[st]!.push({ l, k, i, asked: t });
  };

  /** Starts the waiting departures of a line with the vehicles that are back. */
  const dispatch = (l: number, t: number) => {
    const L = lines[l]!;
    while (waiting[l]!.length) {
      let v = -1;
      for (let x = 0; x < L.vehicles; x++)
        if (idle[l]![x] && ready[l]![x]! <= t && (v < 0 || ready[l]![x]! < ready[l]![v]!)) v = x;
      if (v < 0) return;
      const k = waiting[l]!.shift()!;
      idle[l]![v] = false;
      const n = L.steps.length;
      trips[l]![k] = {
        vehicle: v,
        at: L.deps[k]!.at,
        start: 0,
        arrive: new Array<number>(n).fill(NaN),
        depart: new Array<number>(n).fill(NaN),
        turn: L.deps[k]!.turn,
      };
      ask(l, k, -1, t);
    }
  };

  while (ev.size) {
    const { t, e } = ev.pop();
    if (e.kind === "due") {
      waiting[e.l]!.push(e.k);
      dispatch(e.l, t);
    } else if (e.kind === "ready") dispatch(e.l, t);
    else if (e.kind === "leave") {
      inUse[e.stop]!--;
      const next = queue[e.stop]!.shift();
      if (next) {
        inUse[e.stop]!++;
        calls.push({ stop: e.stop, asked: next.asked, got: t });
        board(next.l, next.k, next.i, t);
      }
    } else if (e.kind === "arrive") {
      const L = lines[e.l]!;
      const trip = trips[e.l]![e.k]!;
      const w = way(e.l, e.k);
      const s = w.steps[e.i]!;
      trip.arrive[e.i] = t;
      if (e.i === L.steps.length - 1) {
        // Back at the first stop: ready for its next departure.
        trip.depart[e.i] = t;
        ready[e.l]![trip.vehicle] = t;
        idle[e.l]![trip.vehicle] = true;
        ev.push(t, { kind: "ready", l: e.l });
      } else if (!s.stop) {
        trip.depart[e.i] = t;
        const j = nextStep(w.steps, e.i);
        const n = w.steps[j]!;
        ev.push(t + n.free_s + n.traffic_s * factors[e.l]![e.k]!, {
          kind: "arrive",
          l: e.l,
          k: e.k,
          i: j,
        });
      } else if (s.end) {
        // Waits off the stop for its departure, and comes in to board for the dwell before it.
        const come = Math.max(t, trip.at + w.planned[e.i]! - L.line.timing.dwellS);
        if (come > t) ev.push(come, { kind: "ask", l: e.l, k: e.k, i: e.i });
        else ask(e.l, e.k, e.i, t);
      } else ask(e.l, e.k, e.i, t);
    } else ask(e.l, e.k, e.i, t);
  }
  return { trips: trips.map((x) => x.filter(Boolean)), calls };
}

/** Purpose: the random source of run `r` of the line at `index` (the same as each line alone always had). */
const lineRandom = (p: StreetRunParams, r: number, index: number) =>
  random(p.seed * 7919 + r * 104729 + index * 31);

/** Purpose: each departure's traffic factor, in departure order, from the line's random source. */
const drawFactors = (l: Prepared, rnd: () => number) => l.deps.map(() => triangular(rnd(), TRAFFIC_FACTOR));

/**
 * Purpose: the trips of run `r` of the street lines run together (the replay shows run 0), by line index.
 * Inputs: the lines with their index among the project's street lines, the settings, the shared stops'
 * settings and the run.
 */
export function networkTrips(
  streets: readonly { line: SavedStreetLine; index: number }[],
  p: StreetRunParams,
  s: StopSettings = STOP_DEFAULTS,
  r = 0,
): Map<number, StreetTrip[]> {
  const lines = streets.flatMap(({ line, index }) => prepare(line, index, p) ?? []);
  const stops = shareStops(lines, s);
  const { trips } = runTogether(
    lines,
    stops,
    lines.map((l) => drawFactors(l, lineRandom(p, r, l.index))),
  );
  return new Map(lines.map((l, i) => [l.index, trips[i]!]));
}

/** Purpose: a line's result from its trips in every run. */
function lineResult(L: Prepared, runs: StreetTrip[][], p: StreetRunParams): StreetLineResult {
  const { line, index, steps, planned, inPeriod } = L;
  const end = p.to_s + p.recovery_s;
  const firstStop = line.timing.dwellS + (steps.at(-1)!.end ? line.timing.layoverMin * 60 : 0);
  const cycle = planned.at(-1)!;
  const headway = Math.min(...inPeriod.map((d) => d.headway));
  let perHour = 0;
  for (let h = Math.floor(p.from_s / 3600) * 3600; h < p.to_s; h += 3600)
    perHour = Math.max(perHour, inPeriod.filter((d) => d.at >= h && d.at < h + 3600).length);
  const delays: number[] = [];
  const residual: number[] = [];
  let gaps = 0;
  let bunched = 0;
  let cycles = 0;
  let cycleSum = 0;
  for (const trips of runs) {
    const act: number[][] = steps.map(() => []);
    const plan: number[][] = steps.map(() => []);
    for (const trip of trips) {
      const w = wayOf(L.ways, trip.turn);
      // The circuit as run: whole circuits only (a short trip runs less of it).
      if (w === L.ways[0]) {
        cycles++;
        cycleSum += trip.arrive.at(-1)! - trip.start;
      }
      for (let i = 0; i < steps.length - 1; i++) {
        if (!w.steps[i]!.stop || w.steps[i]!.skip) continue;
        act[i]!.push(trip.depart[i]!);
        plan[i]!.push(trip.at + w.planned[i]!);
      }
    }
    for (let i = 0; i < steps.length; i++) {
      const a = act[i]!;
      const pl = plan[i]!;
      for (let k = 0; k < a.length; k++) {
        const late = a[k]! - pl[k]!;
        if (pl[k]! >= p.from_s && pl[k]! < p.to_s) delays.push(late);
        if (pl[k]! >= end - 900 && pl[k]! < end) residual.push(Math.max(0, late));
      }
      const order = a.map((x, k) => [x, pl[k]!] as const).sort((x, y) => x[0] - y[0]);
      for (let k = 1; k < order.length; k++) {
        const [x, px] = order[k]!;
        const [y, py] = order[k - 1]!;
        if (px < p.from_s || px >= p.to_s) continue;
        gaps++;
        if (x - y < 0.5 * Math.abs(px - py)) bunched++;
      }
    }
  }
  const sorted = [...delays].sort((a, b) => a - b);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const res = mean(residual);
  const late = delays.map((d) => Math.max(0, d));
  const lateMean = mean(late);
  const lateSd = Math.sqrt(Math.max(0, mean(late.map((x) => x * x)) - lateMean * lateMean));
  return {
    index,
    name: line.name,
    mode: line.profile.mode,
    headway_s: headway,
    per_hour: perHour,
    cycle_s: cycle,
    traffic_delay_s: steps.reduce((a, s) => a + s.traffic_s, 0),
    vehicles: L.vehicles,
    trips: inPeriod.length,
    punctuality: delays.length ? delays.filter((d) => d <= p.late_threshold_s).length / delays.length : 1,
    mean_delay_s: Math.max(0, mean(delays)),
    p95_delay_s: Math.max(0, sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0),
    mean_lateness_s: lateMean,
    sd_lateness_s: lateSd,
    run_cycle_s: cycles ? cycleSum / cycles : cycle - firstStop,
    bunched_share: gaps ? bunched / gaps : 0,
    residual_delay_s: res,
    stable: res < p.residual_delay_s,
  };
}

/** Purpose: a stop's queues in the period from its calls in every run. */
function stopResult(stop: SharedStop, calls: StopCall[][], p: StreetRunParams): StopResult {
  const runs = Math.max(1, calls.length);
  const inPeriod = calls.map((c) => c.filter((x) => x.asked >= p.from_s && x.asked < p.to_s));
  let perHour = 0;
  for (let h = Math.floor(p.from_s / 3600) * 3600; h < p.to_s; h += 3600) {
    const n = inPeriod.reduce((a, c) => a + c.filter((x) => x.asked >= h && x.asked < h + 3600).length, 0);
    perHour = Math.max(perHour, n / runs);
  }
  const all = inPeriod.flat();
  const waits = all.map((x) => x.got - x.asked).filter((w) => w > 0.5);
  // The most buses waiting at once: +1 when one asks and is not let in, −1 when it gets a loading area.
  let longest = 0;
  for (const c of inPeriod) {
    const marks = c
      .filter((x) => x.got - x.asked > 0.5)
      .flatMap((x) => [
        [x.asked, 1],
        [x.got, -1],
      ])
      .sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
    let n = 0;
    for (const [, d] of marks) longest = Math.max(longest, (n += d!));
  }
  return {
    ...stop,
    per_hour: Math.round(perHour * 10) / 10,
    queued_share: all.length ? waits.length / all.length : 0,
    mean_wait_s: waits.length ? waits.reduce((a, b) => a + b, 0) / waits.length : 0,
    max_wait_s: waits.length ? Math.max(...waits) : 0,
    longest_queue: longest,
  };
}

/**
 * Purpose: run all the street lines' timetables through the period together, again and again with traffic
 * that varies from trip to trip: buses of every line meet at the stops they share, board in the stop's
 * loading areas and queue behind it when they are all taken.
 * Inputs: the lines with their index among the project's street lines, the settings, the shared stops'
 * settings. Output: the result of every line that can run, and the queues at every stop they call at.
 */
export function runStreetNetwork(
  streets: readonly { line: SavedStreetLine; index: number }[],
  p: StreetRunParams,
  s: StopSettings = STOP_DEFAULTS,
): StreetNetworkResult {
  const lines = streets.flatMap(({ line, index }) => prepare(line, index, p) ?? []);
  const stops = shareStops(lines, s);
  const runs = Math.max(1, Math.round(p.stability_runs));
  const tripsByLine: StreetTrip[][][] = lines.map(() => []);
  const callsByStop: StopCall[][][] = stops.map(() => []);
  for (let r = 0; r < runs; r++) {
    const { trips, calls } = runTogether(
      lines,
      stops,
      lines.map((l) => drawFactors(l, lineRandom(p, r, l.index))),
    );
    trips.forEach((t, i) => tripsByLine[i]!.push(t));
    const mine = stops.map((): StopCall[] => []);
    for (const c of calls) mine[c.stop]!.push(c);
    mine.forEach((c, i) => callsByStop[i]!.push(c));
  }
  return {
    lines: lines.map((l, i) => lineResult(l, tripsByLine[i]!, p)),
    stops: stops.map((st, i) => stopResult(st, callsByStop[i]!, p)).filter((st) => st.per_hour > 0),
  };
}

/**
 * Purpose: run one street line's timetable through the period on its own, with traffic that varies from trip
 * to trip (its buses still queue behind each other at a stop with all loading areas taken).
 * Inputs: the line, its index among the project's street lines, the settings.
 * Output: the result, or null when the line cannot run (fewer than two stops, not routed, no service).
 */
export function runStreetLine(
  line: SavedStreetLine,
  index: number,
  p: StreetRunParams,
  s: StopSettings = STOP_DEFAULTS,
): StreetLineResult | null {
  return runStreetNetwork([{ line, index }], p, s).lines[0] ?? null;
}

/**
 * Purpose: the stop names of a street line as passengers ride it: one list per direction when the router
 * found the line's directions (between its end stops), else the circuit as a loop from its first end stop.
 */
export function streetStops(line: SavedStreetLine): { sequences: string[][]; loop: boolean } {
  const v = line.view;
  const byId = new Map(v.points.map((p) => [p.id, p]));
  const dirs = v.directions
    .map((d) =>
      d.stops
        .map((id) => byId.get(id))
        .filter((p) => p && p.kind !== "via")
        .map((p) => stopName(p!)),
    )
    .filter((s) => s.length >= 2);
  if (dirs.length >= 2) return { sequences: dirs, loop: false };
  const steps = circuit(line) ?? [];
  const loop = steps.filter((s) => s.stop).map((s) => s.name);
  // The circuit's steps end with the first stop; passengers start there.
  if (loop.length) loop.unshift(loop.pop()!);
  return { sequences: loop.length >= 2 ? [loop] : [], loop: true };
}
