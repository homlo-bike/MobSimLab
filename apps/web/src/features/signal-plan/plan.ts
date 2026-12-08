/**
 * Corridor signal timing (#282): one common cycle for the traffic lights of a corridor from Webster's formula,
 * green splits by each junction's critical flow ratios, and offsets for a green wave in both directions, for
 * cars at a set speed or for a street line's vehicles with their running times and dwells. Each junction runs
 * two stages: the corridor street, then the cross streets (HCM 7th edition chapter 19; Webster 1958).
 */
import type { LonLat } from "../street-lines/types";

/** One street coming into a corridor junction. */
export interface ApproachInput {
  /** OSM way. */
  way: number;
  /** Direction from the junction out along this street, degrees from north. */
  bearing: number;
  /** Lanes for cars coming in (at least 1 when cars come in). */
  lanes: number;
  /** Cars an hour coming in, in the busier peak. */
  cars_h: number;
}

/** One junction of a corridor, with its streets. */
export interface JunctionInput {
  lonlat: LonLat;
  approaches: ApproachInput[];
}

/** The library values the plan takes (`road.junction_*`, `road.signal_*`). */
export interface PlanValues {
  /** Cars a lane lets through an hour of green (`road.junction_saturation_pcphpl`). */
  saturation: number;
  /** Time lost per stage, s (`road.junction_lost_time_s`). */
  lost_s: number;
  cycle_min_s: number;
  cycle_max_s: number;
  min_green_s: number;
  /** Yellow and all-red between two stages, s. */
  intergreen_s: number;
}

/** A junction's timing in the plan. */
export interface JunctionPlan {
  /** The corridor street's OSM ways at the junction: the first stage. */
  main: number[];
  /** Critical flow ratios (flow over saturation flow) of the two stages. */
  y_main: number;
  y_cross: number;
  /** Webster's cycle for this junction alone, s. */
  own_cycle_s: number;
  /** Green of each stage, s; with two intergreens they make the cycle. */
  main_green_s: number;
  cross_green_s: number;
  /** When in the cycle the corridor street's green starts, s. */
  offset_s: number;
}

/** A corridor's plan. */
export interface CorridorPlan {
  cycle_s: number;
  junctions: JunctionPlan[];
  /** Distance of each junction from the first, m. */
  at_m: number[];
  /** Travel time from the first junction to each (direction A) and from the last to each (B), s. */
  travel_a_s: number[];
  travel_b_s: number[];
  /** Green band through every junction in each direction, s of the cycle. */
  band_a_s: number;
  band_b_s: number;
  /**
   * The longest band each way: its first departure (from the first junction for A, from the last for B) and
   * its length, s.
   */
  runs: { a: [number, number]; b: [number, number] };
}

const R = 6_371_000;

/** Purpose: the distance between two points on the earth, m. */
export function metres(a: LonLat, b: LonLat): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLon = (b[0] - a[0]) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Purpose: the bearing from one point to another, degrees from north (0–360). */
export function bearing(a: LonLat, b: LonLat): number {
  const rad = Math.PI / 180;
  const y = Math.sin((b[0] - a[0]) * rad) * Math.cos(b[1] * rad);
  const x =
    Math.cos(a[1] * rad) * Math.sin(b[1] * rad) -
    Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos((b[0] - a[0]) * rad);
  return (((Math.atan2(y, x) / rad) % 360) + 360) % 360;
}

/** Purpose: the angle between two bearings, 0–180 degrees. */
function apart(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

/** Largest angle between a street and the way to the next junction for it to count as the corridor street. */
const ALONG_DEG = 50;

/**
 * Purpose: the corridor street's ways at each junction: the street that leads to the next and the previous
 * junction, and at the two ends the street straight on.
 * Inputs: the junctions in order along the corridor.
 * Output: per junction, the OSM ways of its first stage (sorted; empty where no street leads on).
 */
export function mainWays(junctions: readonly JunctionInput[]): number[][] {
  return junctions.map((j, i) => {
    const towards = [junctions[i - 1], junctions[i + 1]]
      .filter((n): n is JunctionInput => !!n)
      .map((n) => bearing(j.lonlat, n.lonlat));
    const picked = new Set<ApproachInput>();
    for (const b of towards) {
      const best = closest(j.approaches, b);
      if (best) picked.add(best);
    }
    // An end of the corridor: the street straight on from the one that leads into it.
    if (towards.length === 1) {
      const into = closest(j.approaches, towards[0]!);
      const on = into ? closest(j.approaches, (into.bearing + 180) % 360) : undefined;
      if (on && on !== into) picked.add(on);
    }
    return [...new Set([...picked].map((a) => a.way))].sort((a, b) => a - b);
  });
}

function closest(approaches: readonly ApproachInput[], b: number): ApproachInput | undefined {
  let best: ApproachInput | undefined;
  for (const a of approaches) {
    if (apart(a.bearing, b) > ALONG_DEG) continue;
    if (!best || apart(a.bearing, b) < apart(best.bearing, b)) best = a;
  }
  return best;
}

/** Purpose: an approach's flow ratio: cars an hour over what its lanes let through an hour of green. */
function ratio(a: ApproachInput, v: PlanValues): number {
  return a.cars_h > 0 ? a.cars_h / (v.saturation * Math.max(1, a.lanes)) : 0;
}

/**
 * Purpose: Webster's optimal cycle, (1.5 L + 5) / (1 − Y), for two stages, within the library's limits; the
 * longest cycle when the junction is at or over capacity (Y ≥ 0.95).
 */
export function websterCycle(yMain: number, yCross: number, v: PlanValues): number {
  const lost = 2 * v.lost_s;
  const y = yMain + yCross;
  const c = y < 0.95 ? (1.5 * lost + 5) / (1 - y) : v.cycle_max_s;
  return Math.min(v.cycle_max_s, Math.max(v.cycle_min_s, c));
}

/**
 * Purpose: the two greens of a junction for a cycle: effective green in proportion to the stages' flow ratios,
 * each at least the minimum green, the two with their intergreens filling the cycle.
 * Output: [main green, cross green], s, to a tenth of a second.
 */
export function splits(cycle: number, yMain: number, yCross: number, v: PlanValues): [number, number] {
  const greens = cycle - 2 * v.intergreen_s;
  const y = yMain + yCross;
  const effective = cycle - 2 * v.lost_s;
  const share = y > 0 ? yMain / y : 0.5;
  let main = effective * share + v.lost_s - v.intergreen_s;
  main = Math.min(greens - v.min_green_s, Math.max(v.min_green_s, main));
  const round = (x: number) => Math.round(x * 10) / 10;
  return [round(main), round(greens - main)];
}

/**
 * Purpose: the band through every window: the longest run of departure seconds (round the cycle) that meet green
 * everywhere, as its first second and its length.
 */
function bandRun(windows: readonly { start: number; green: number }[], cycle: number): [number, number] {
  const c = Math.max(1, Math.round(cycle));
  const open = openSeconds(windows, c);
  if (open.every((x) => x === 1)) return [0, c];
  let best: [number, number] = [0, 0];
  // Start just after a closed second, so a run is never cut by the cycle's end.
  const first = open.findIndex((x) => x === 0);
  let run = 0;
  let from = 0;
  for (let k = 1; k <= c; k++) {
    const i = (first + k) % c;
    if (open[i]) {
      if (run === 0) from = i;
      run++;
      if (run > best[1]) best = [from, run];
    } else run = 0;
  }
  return best;
}

function openSeconds(windows: readonly { start: number; green: number }[], c: number): Uint8Array {
  const open = new Uint8Array(c).fill(1);
  for (const w of windows) {
    const s = (((Math.round(w.start) % c) + c) % c) | 0;
    const g = Math.max(0, Math.min(c, Math.round(w.green)));
    for (let k = 0; k < c; k++) if ((k - s + c) % c >= g) open[k] = 0;
  }
  return open;
}

/** Purpose: the length of the part of a cycle open to a band: the departures that meet green everywhere. */
function band(windows: readonly { start: number; green: number }[], cycle: number): number {
  const c = Math.max(1, Math.round(cycle));
  const open = openSeconds(windows, c);
  let n = 0;
  for (let k = 0; k < c; k++) n += open[k]!;
  return n;
}

/**
 * Purpose: the green band each way for a set of offsets.
 * Inputs: offsets and main greens per junction, s; travel times from the first junction (A) and from the last
 * (B) to each; the cycle.
 * Output: [band A, band B], whole seconds of the cycle.
 */
export function bands(
  offsets: readonly number[],
  greens: readonly number[],
  travelA: readonly number[],
  travelB: readonly number[],
  cycle: number,
): [number, number] {
  const a = offsets.map((o, i) => ({ start: o - travelA[i]!, green: greens[i]! }));
  const b = offsets.map((o, i) => ({ start: o - travelB[i]!, green: greens[i]! }));
  return [band(a, cycle), band(b, cycle)];
}

/**
 * Purpose: where each band starts, as a departure from its first junction (the first junction for A, the last
 * for B), and how long it is, s of the cycle: the longest run of departures that meet green everywhere.
 */
export function bandRuns(
  offsets: readonly number[],
  greens: readonly number[],
  travelA: readonly number[],
  travelB: readonly number[],
  cycle: number,
): { a: [number, number]; b: [number, number] } {
  const a = offsets.map((o, i) => ({ start: o - travelA[i]!, green: greens[i]! }));
  const b = offsets.map((o, i) => ({ start: o - travelB[i]!, green: greens[i]! }));
  return { a: bandRun(a, cycle), b: bandRun(b, cycle) };
}

/**
 * Purpose: offsets for the green wave: coordinate descent over whole seconds on the weighted bands, the bands
 * through every junction counting most and the bands between neighbours guiding the search where no band runs
 * through all of them.
 * Inputs: main greens, travel times A and B, the cycle, the weight of direction A (0–1).
 * Output: offsets, s (the first junction's is 0).
 */
export function offsets(
  greens: readonly number[],
  travelA: readonly number[],
  travelB: readonly number[],
  cycle: number,
  weightA: number,
): number[] {
  const n = greens.length;
  const c = Math.max(1, Math.round(cycle));
  const w = Math.min(1, Math.max(0, weightA));
  const score = (o: readonly number[]) => {
    const [a, b] = bands(o, greens, travelA, travelB, c);
    let pa = 0;
    let pb = 0;
    for (let i = 0; i + 1 < n; i++) {
      const pair = [i, i + 1];
      const [x, y] = bands(
        pair.map((k) => o[k]!),
        pair.map((k) => greens[k]!),
        pair.map((k) => travelA[k]!),
        pair.map((k) => travelB[k]!),
        c,
      );
      pa += x;
      pb += y;
    }
    const pairs = Math.max(1, n - 1);
    return w * (a + (0.25 * pa) / pairs) + (1 - w) * (b + (0.25 * pb) / pairs);
  };
  const mod = (x: number) => ((Math.round(x) % c) + c) % c;
  // Start from the wave of the direction that counts more.
  const o = travelA.map((t, i) => mod(w >= 0.5 ? t : travelB[i]!));
  let best = score(o);
  for (let round = 0; round < 4; round++) {
    let better = false;
    for (let i = 1; i < n; i++) {
      const keep = o[i]!;
      let pick = keep;
      for (let x = 0; x < c; x++) {
        if (x === keep) continue;
        o[i] = x;
        const s = score(o);
        if (s > best + 1e-9) {
          best = s;
          pick = x;
          better = true;
        }
      }
      o[i] = pick;
    }
    if (!better) break;
  }
  const first = o[0] ?? 0;
  return o.map((x) => mod(x - first));
}

/** How the travel times between the junctions are taken. */
export type Travel =
  | { kind: "cars"; speed_kmh: number }
  /** Per stretch between neighbours, s, each way; null where the line does not drive it (cars' speed then). */
  | { kind: "line"; a: (number | null)[]; b: (number | null)[]; speed_kmh: number };

/**
 * Purpose: a corridor's plan: the common cycle (the longest Webster cycle of its junctions), each junction's
 * greens and the offsets for the green wave.
 * Inputs: the junctions in order with their streets; how vehicles travel between them; the weight of the
 * direction from the first junction to the last (0–1); the library values.
 * Output: the plan, or null for fewer than two junctions.
 */
export function corridorPlan(
  junctions: readonly JunctionInput[],
  travel: Travel,
  weightA: number,
  v: PlanValues,
): CorridorPlan | null {
  if (junctions.length < 2) return null;
  const main = mainWays(junctions);
  const ys = junctions.map((j, i) => {
    const isMain = (a: ApproachInput) => main[i]!.includes(a.way);
    const max = (xs: ApproachInput[]) => Math.max(0, ...xs.map((a) => ratio(a, v)));
    return [max(j.approaches.filter(isMain)), max(j.approaches.filter((a) => !isMain(a)))] as const;
  });
  const own = ys.map(([m, c]) => websterCycle(m, c, v));
  const cycle = Math.ceil(Math.max(...own));
  const greens = ys.map(([m, c]) => splits(cycle, m, c, v));
  const at = [0];
  for (let i = 1; i < junctions.length; i++)
    at.push(at[i - 1]! + metres(junctions[i - 1]!.lonlat, junctions[i]!.lonlat));
  const mps = travel.speed_kmh / 3.6;
  const stretch = (i: number, dir: "a" | "b") => {
    const d = at[i + 1]! - at[i]!;
    const own = travel.kind === "line" ? travel[dir][i] : null;
    return own ?? d / mps;
  };
  const ta = [0];
  for (let i = 1; i < junctions.length; i++) ta.push(ta[i - 1]! + stretch(i - 1, "a"));
  const tb = new Array<number>(junctions.length).fill(0);
  for (let i = junctions.length - 2; i >= 0; i--) tb[i] = tb[i + 1]! + stretch(i, "b");
  const mainGreens = greens.map((g) => g[0]);
  const off = offsets(mainGreens, ta, tb, cycle, weightA);
  const [bandA, bandB] = bands(off, mainGreens, ta, tb, cycle);
  const runs = bandRuns(off, mainGreens, ta, tb, cycle);
  return {
    cycle_s: cycle,
    junctions: junctions.map((_, i) => ({
      main: main[i]!,
      y_main: round3(ys[i]![0]),
      y_cross: round3(ys[i]![1]),
      own_cycle_s: Math.round(own[i]!),
      main_green_s: greens[i]![0],
      cross_green_s: greens[i]![1],
      offset_s: off[i]!,
    })),
    at_m: at.map((x) => Math.round(x)),
    travel_a_s: ta.map((x) => Math.round(x * 10) / 10),
    travel_b_s: tb.map((x) => Math.round(x * 10) / 10),
    band_a_s: bandA,
    band_b_s: bandB,
    runs,
  };
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

/** A street line as the plan needs it: its circuit's legs and points, and its dwell. */
export interface LineForPlan {
  points: readonly { kind: string; lonlat: LonLat }[];
  legs: readonly { coords: readonly LonLat[]; time_s: number }[];
  dwell_s: number;
}

/** How near the line's path must pass a junction to count as driving through it, m. */
const THROUGH_M = 40;

/**
 * Purpose: a street line's travel times between neighbouring corridor junctions, each way: its running time
 * along the legs plus its dwell at the stops between them.
 * Inputs: the line; the junctions in order.
 * Output: per stretch, the time from junction i to i + 1 (a) and from i + 1 to i (b), s; null where the line
 * does not drive that stretch that way.
 */
export function lineTravel(
  line: LineForPlan,
  junctions: readonly { lonlat: LonLat }[],
): { a: (number | null)[]; b: (number | null)[] } {
  // The circuit as timed points: running time spread along each leg by length, dwell at its stops.
  const path: { at: LonLat; t: number }[] = [];
  let t = 0;
  line.legs.forEach((leg, k) => {
    const p = line.points[k];
    if (p && p.kind !== "via") t += line.dwell_s;
    const c = leg.coords;
    let len = 0;
    for (let i = 1; i < c.length; i++) len += metres(c[i - 1]!, c[i]!);
    let done = 0;
    for (let i = 0; i < c.length; i++) {
      if (i > 0) done += metres(c[i - 1]!, c[i]!);
      path.push({ at: c[i]!, t: t + (len > 0 ? (leg.time_s * done) / len : 0) });
    }
    t += leg.time_s;
  });
  const total = t;
  // Each junction's visits: the time at the nearest point of every pass within reach.
  const visits = junctions.map((j) => {
    const out: number[] = [];
    let run: { d: number; t: number } | null = null;
    for (const p of path) {
      const d = metres(p.at, j.lonlat);
      if (d <= THROUGH_M) {
        if (!run || d < run.d) run = { d, t: p.t };
      } else if (run) {
        out.push(run.t);
        run = null;
      }
    }
    if (run) out.push(run.t);
    return out;
  });
  const between = (from: number, to: number) => {
    const d = metres(junctions[from]!.lonlat, junctions[to]!.lonlat);
    // A pass from one to the other no slower than walking pace, plus two minutes at stops.
    const limit = d / 1.4 + 120;
    let best: number | null = null;
    for (const x of visits[from]!)
      for (const y of visits[to]!) {
        const dt = total > 0 ? (((y - x) % total) + total) % total : y - x;
        if (dt > 0 && dt <= limit && (best === null || dt < best)) best = dt;
      }
    return best === null ? null : Math.round(best * 10) / 10;
  };
  const a: (number | null)[] = [];
  const b: (number | null)[] = [];
  for (let i = 0; i + 1 < junctions.length; i++) {
    a.push(between(i, i + 1));
    b.push(between(i + 1, i));
  }
  return { a, b };
}
