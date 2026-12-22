/**
 * The sections of a vehicle placed on the way it drives, for the replay zoomed in (replayDeck.ts): the bodies of
 * an articulated bus, the modules of a tram and the cars of a train each turn on their own axles or bogies, so a
 * long vehicle bends at its joints on a curve instead of standing across it as one straight box.
 *
 * The way is the vehicle's own track in the replay (its frames and the points it passed between them, as its
 * trail). Rail vehicles put every bogie on that track; a module with one bogie lies along the track there, and a
 * hung module spans between the joints of its neighbours. Street vehicles are steered: the front axle follows the
 * lane and everything behind is pulled along (the single-track model with trailers following their hitch, as the
 * swept-path check in crates/depot-layout/src/vehicle.rs), so the rear axles and trailers cut inside a turn as a
 * real bus does. The pull is worked out over the last stretch the vehicle drove, from scratch at every moment, so
 * the picture does not depend on what was shown before (scrubbing and jumping work).
 *
 * The way is split where the vehicle reverses (a train turning back at a terminus): a vehicle is never placed
 * across its own turning point, and before the start or beyond the end of a stretch the way runs straight on.
 */
import type { LonLat } from "../street-lines/types";
import type { LayoutSection } from "../fleet/vehicleLayout";

/** A stretch of a vehicle's way without reversing: points in metres east and north, distance along it, time. */
interface Run {
  x: Float64Array;
  y: Float64Array;
  /** Distance from the run's first point, m (non-decreasing). */
  d: Float64Array;
  /** Time, s after the replay's start (non-decreasing). */
  t: Float64Array;
}

/** A vehicle's way through the replay: its points and when it was there (as `replayTrips`). */
export interface TimedPath {
  path: LonLat[];
  timestamps: number[];
}

/** Turns sharper than this (cosine of the angle between two pieces) count as reversing. */
const REVERSE_COS = -0.8;
/** Step of the pull along the way for street vehicles, m. */
const STEP_M = 0.5;

/** Purpose: metres east and north of a point and back, near `origin` (flat earth: a replay covers a city). */
export class LocalFrame {
  readonly kx: number;
  readonly ky = 111_320;
  constructor(readonly origin: LonLat) {
    this.kx = 111_320 * Math.max(0.01, Math.cos((origin[1] * Math.PI) / 180));
  }
  toXY(p: LonLat): [number, number] {
    return [(p[0] - this.origin[0]) * this.kx, (p[1] - this.origin[1]) * this.ky];
  }
  toLonLat(x: number, y: number): LonLat {
    return [this.origin[0] + x / this.kx, this.origin[1] + y / this.ky];
  }
}

/**
 * Purpose: a vehicle's way as stretches without reversing, each with the distance along it and the time.
 * Inputs: the vehicle's timed path, the frame to measure in.
 */
export function pathRuns(p: TimedPath, frame: LocalFrame): Run[] {
  const runs: Run[] = [];
  let xs: number[] = [];
  let ys: number[] = [];
  let ds: number[] = [];
  let ts: number[] = [];
  let dir: [number, number] | null = null;
  const close = () => {
    if (xs.length)
      runs.push({
        x: Float64Array.from(xs),
        y: Float64Array.from(ys),
        d: Float64Array.from(ds),
        t: Float64Array.from(ts),
      });
  };
  for (let i = 0; i < p.path.length; i++) {
    const [x, y] = frame.toXY(p.path[i]!);
    const t = p.timestamps[i]!;
    if (!xs.length) {
      xs = [x];
      ys = [y];
      ds = [0];
      ts = [t];
      continue;
    }
    const dx = x - xs[xs.length - 1]!;
    const dy = y - ys[ys.length - 1]!;
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) {
      // Standing: the same place, later.
      xs.push(xs[xs.length - 1]!);
      ys.push(ys[ys.length - 1]!);
      ds.push(ds[ds.length - 1]!);
      ts.push(t);
      continue;
    }
    const u: [number, number] = [dx / len, dy / len];
    if (dir && u[0] * dir[0] + u[1] * dir[1] < REVERSE_COS) {
      // Reversing here: the run ends at the turning point and the next starts from it.
      const [lx, ly, lt] = [xs[xs.length - 1]!, ys[ys.length - 1]!, ts[ts.length - 1]!];
      close();
      xs = [lx];
      ys = [ly];
      ds = [0];
      ts = [lt];
    }
    dir = u;
    xs.push(x);
    ys.push(y);
    ds.push(ds[ds.length - 1]! + len);
    ts.push(t);
  }
  close();
  return runs;
}

/** Purpose: the last index i of a non-decreasing array with a[i] ≤ v (0 when v is before the first). */
function floorIndex(a: Float64Array, v: number): number {
  let lo = 0;
  let hi = a.length - 1;
  if (v < a[0]!) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (a[mid]! <= v) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Purpose: the unit direction of the run's first or last piece with a length; east when it has none. */
function endDir(r: Run, atEnd: boolean): [number, number] {
  const n = r.x.length;
  if (atEnd) {
    for (let i = n - 1; i > 0; i--) {
      const l = r.d[i]! - r.d[i - 1]!;
      if (l > 1e-6) return [(r.x[i]! - r.x[i - 1]!) / l, (r.y[i]! - r.y[i - 1]!) / l];
    }
  } else {
    for (let i = 1; i < n; i++) {
      const l = r.d[i]! - r.d[i - 1]!;
      if (l > 1e-6) return [(r.x[i]! - r.x[i - 1]!) / l, (r.y[i]! - r.y[i - 1]!) / l];
    }
  }
  return [1, 0];
}

/**
 * Purpose: the point `s` m along a run and the way's direction there (unit, forward); straight on before its start
 * and beyond its end.
 */
export function pointAt(r: Run, s: number): { x: number; y: number; ux: number; uy: number } {
  const n = r.x.length;
  const total = r.d[n - 1]!;
  if (s <= 0 || n === 1) {
    const [ux, uy] = endDir(r, false);
    const k = Math.min(0, s);
    return { x: r.x[0]! + ux * k, y: r.y[0]! + uy * k, ux, uy };
  }
  if (s >= total) {
    const [ux, uy] = endDir(r, true);
    const k = s - total;
    return { x: r.x[n - 1]! + ux * k, y: r.y[n - 1]! + uy * k, ux, uy };
  }
  // The piece holding s: the last point at or before it, stepped on past pieces with no length.
  let i = floorIndex(r.d, s);
  while (i < n - 1 && r.d[i + 1]! - r.d[i]! < 1e-9) i++;
  i = Math.min(i, n - 2);
  const l = r.d[i + 1]! - r.d[i]!;
  const f = l > 0 ? (s - r.d[i]!) / l : 0;
  const ux = l > 0 ? (r.x[i + 1]! - r.x[i]!) / l : 1;
  const uy = l > 0 ? (r.y[i + 1]! - r.y[i]!) / l : 0;
  return { x: r.x[i]! + (r.x[i + 1]! - r.x[i]!) * f, y: r.y[i]! + (r.y[i + 1]! - r.y[i]!) * f, ux, uy };
}

/** Purpose: the run a vehicle is on at time `t` and how far along it, m (the first or last place outside it). */
export function placeAt(runs: readonly Run[], t: number): { run: Run; s: number } | null {
  if (!runs.length) return null;
  let run = runs[0]!;
  for (const r of runs) {
    if (r.t[0]! <= t) run = r;
    else break;
  }
  const n = run.t.length;
  if (t <= run.t[0]!) return { run, s: 0 };
  if (t >= run.t[n - 1]!) return { run, s: run.d[n - 1]! };
  const i = floorIndex(run.t, t);
  const j = Math.min(n - 1, i + 1);
  const dt = run.t[j]! - run.t[i]!;
  const f = dt > 0 ? (t - run.t[i]!) / dt : 0;
  return { run, s: run.d[i]! + (run.d[j]! - run.d[i]!) * f };
}

/** One section placed: the middle of its front end, the way it faces (unit), its length and width, m. */
export interface PlacedSection {
  fx: number;
  fy: number;
  ux: number;
  uy: number;
  length: number;
  width: number;
  nose: boolean;
}

/** Purpose: each section's distance from the vehicle's front to its own front, m. */
function offsets(sections: readonly LayoutSection[]): number[] {
  const out: number[] = [];
  let at = 0;
  for (const s of sections) {
    out.push(at);
    at += s.lengthM + s.gapToNextM;
  }
  return out;
}

/** Purpose: the overall length of the sections and the gaps between them, m. */
export function layoutLength(sections: readonly LayoutSection[]): number {
  return sections.reduce((a, s) => a + s.lengthM + s.gapToNextM, 0);
}

const unit = (x: number, y: number, fx: number, fy: number): [number, number] => {
  const l = Math.hypot(x, y);
  return l > 1e-9 ? [x / l, y / l] : [fx, fy];
};

/**
 * Purpose: a rail vehicle's sections with every bogie on the track, its front `front` m along the run.
 * A section on two or more bogies lies along the chord between its first and last; on one, along the track
 * there; a hung module from the joint behind the section ahead to the joint ahead of the section behind.
 */
export function placeRail(run: Run, front: number, sections: readonly LayoutSection[]): PlacedSection[] {
  const off = offsets(sections);
  const out: (PlacedSection | null)[] = sections.map((sec, k) => {
    if (!sec.pivotsM.length) return null;
    const p0 = sec.pivotsM[0]!;
    const p1 = sec.pivotsM[sec.pivotsM.length - 1]!;
    const a = pointAt(run, front - off[k]! - p0);
    let [ux, uy] = [a.ux, a.uy];
    if (p1 - p0 > 0.5) {
      const b = pointAt(run, front - off[k]! - p1);
      [ux, uy] = unit(a.x - b.x, a.y - b.y, a.ux, a.uy);
    }
    return {
      fx: a.x + ux * p0,
      fy: a.y + uy * p0,
      ux,
      uy,
      length: sec.lengthM,
      width: sec.widthM,
      nose: k === 0,
    };
  });
  // Hung modules between the joints of their neighbours (on the way itself where a neighbour is hung too).
  return sections.map((sec, k) => {
    const done = out[k];
    if (done) return done;
    const prev = k > 0 ? out[k - 1] : null;
    const next = k + 1 < sections.length ? out[k + 1] : null;
    const gapA = k > 0 ? sections[k - 1]!.gapToNextM / 2 : 0;
    const gapB = sec.gapToNextM / 2;
    const ja = prev
      ? { x: prev.fx - prev.ux * (prev.length + gapA), y: prev.fy - prev.uy * (prev.length + gapA) }
      : pointAt(run, front - off[k]! + gapA);
    const jb = next
      ? { x: next.fx + next.ux * gapB, y: next.fy + next.uy * gapB }
      : pointAt(run, front - off[k]! - sec.lengthM - gapB);
    const along = pointAt(run, front - off[k]! - sec.lengthM / 2);
    const [ux, uy] = unit(ja.x - jb.x, ja.y - jb.y, along.ux, along.uy);
    return {
      fx: ja.x - ux * gapA,
      fy: ja.y - uy * gapA,
      ux,
      uy,
      length: sec.lengthM,
      width: sec.widthM,
      nose: k === 0,
    };
  });
}

/**
 * Purpose: a street vehicle's sections, its front `front` m along the run: the front axle on the lane, the rear
 * axles of the front body pulled after it, and each trailer's axle pulled after its joint, over the stretch it drove
 * before (from standing straight on the way `window` m back).
 */
export function placeRoad(
  run: Run,
  front: number,
  sections: readonly LayoutSection[],
  window?: number,
): PlacedSection[] {
  const first = sections[0];
  if (!first || first.pivotsM.length < 2) return placeRail(run, front, sections);
  const off = offsets(sections);
  const mean = (a: readonly number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  // From the vehicle's front, m: the steered axle, each unit's rear (or only) axle, each joint.
  const steer = first.pivotsM[0]!;
  const axle = sections.map(
    (s, k) =>
      off[k]! + (k === 0 ? mean(s.pivotsM.slice(1)) : s.pivotsM.length ? mean(s.pivotsM) : s.lengthM / 2),
  );
  const hitch = sections.slice(1).map((_, i) => off[i + 1]! - sections[i]!.gapToNextM / 2);
  const total = layoutLength(sections);
  const back = window ?? Math.max(40, 4 * total);
  const start = front - back;
  // Standing straight on the way at the start: every axle on it.
  const ax = axle.map((a) => pointAt(run, start - a));
  const px = ax.map((p) => p.x);
  const py = ax.map((p) => p.y);
  const hx = ax.map((p) => p.ux);
  const hy = ax.map((p) => p.uy);
  const steps = Math.max(1, Math.ceil(back / STEP_M));
  for (let i = 1; i <= steps; i++) {
    const s = start + (back * i) / steps;
    const f = pointAt(run, s - steer);
    // The front body's rear axle keeps its wheelbase behind the steered axle, on the line to it.
    let [ux, uy] = unit(f.x - px[0]!, f.y - py[0]!, hx[0]!, hy[0]!);
    const wb = axle[0]! - steer;
    px[0] = f.x - ux * wb;
    py[0] = f.y - uy * wb;
    hx[0] = ux;
    hy[0] = uy;
    for (let k = 1; k < sections.length; k++) {
      // The joint is fixed to the unit ahead; the trailer's axle follows it at its own distance.
      const jx = px[k - 1]! - hx[k - 1]! * (hitch[k - 1]! - axle[k - 1]!);
      const jy = py[k - 1]! - hy[k - 1]! * (hitch[k - 1]! - axle[k - 1]!);
      [ux, uy] = unit(jx - px[k]!, jy - py[k]!, hx[k]!, hy[k]!);
      const d = axle[k]! - hitch[k - 1]!;
      px[k] = jx - ux * d;
      py[k] = jy - uy * d;
      hx[k] = ux;
      hy[k] = uy;
    }
  }
  return sections.map((sec, k) => {
    const ahead = axle[k]! - off[k]!;
    return {
      fx: px[k]! + hx[k]! * ahead,
      fy: py[k]! + hy[k]! * ahead,
      ux: hx[k]!,
      uy: hy[k]!,
      length: sec.lengthM,
      width: sec.widthM,
      nose: k === 0,
    };
  });
}

/** Purpose: the outline of a placed section as a closed ring of [lon, lat]; the front one slightly narrowed. */
export function sectionRing(p: PlacedSection, frame: LocalFrame): LonLat[] {
  const [rx, ry] = [p.uy, -p.ux];
  const w = p.width / 2;
  const at = (along: number, across: number): LonLat =>
    frame.toLonLat(p.fx + p.ux * along + rx * across, p.fy + p.uy * along + ry * across);
  const ring = p.nose
    ? [at(0, -w * 0.8), at(0, w * 0.8), at(-0.4, w), at(-p.length, w), at(-p.length, -w), at(-0.4, -w)]
    : [at(0, -w), at(0, w), at(-p.length, w), at(-p.length, -w)];
  return [...ring, ring[0]!];
}
