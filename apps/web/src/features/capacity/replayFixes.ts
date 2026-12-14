/**
 * The checks the server runs on every replay it makes for the map (replay.worker.ts), and the fixes it makes
 * so the map shows what the run means: a vehicle shown off its street is put back on it, a speed above what the
 * vehicle may go is shown at its limit, and a vehicle that would jump is moved over the frames it stood still
 * before, so it drives instead of jumping. Every problem found is kept, fixed or not, so the Checks list can
 * say what went wrong and where (CapacityRun.tsx `ReplayChecks`).
 */
import type { LonLat } from "../street-lines/types";
import type { Replay } from "../road-sim/types";
import {
  appearances,
  collisions,
  DEFAULT_LIMITS,
  jumpsAndSpeeds,
  metres,
  type MovementLimits,
  type MovementProblem,
  offPath,
  PathIndex,
  type ProblemKind,
} from "../road-sim/movementChecks";

/** A problem of the replay as the Checks list shows it. */
export interface ReplayProblem {
  kind: ProblemKind;
  /** The line's name and the vehicle's number on it (two, joined with " + ", for a collision). */
  vehicle: string;
  /** Seconds after midnight. */
  t: number;
  /** Where on the map, when known. */
  at: LonLat | null;
  /** The replay was changed so the map no longer shows it. */
  fixed: boolean;
  /** What was wrong, in numbers (English, for the log and the tests). */
  detail: string;
  /** The planned lines the vehicles belong to (ReplayCheckContext.planLine), so the plan can show it too. */
  plan?: string[];
}

/** What the checks need besides the replay. */
export interface ReplayCheckContext {
  /** The streets and tracks of each line, by the line's index in the replay; null: not checked for its path. */
  paths: (line: number) => readonly (readonly LonLat[])[] | null;
  /** The fastest each line's vehicle may go, km/h, by the line's index; undefined: not checked for speed. */
  topKmh: (line: number) => number | undefined;
  /** Which lines are rail lines (checked for collisions). */
  isRail: (line: number) => boolean;
  /** Which planned line a replay line is (such as "street:<id>" or "rail:<id>"); absent: not said. */
  planLine?: (line: number) => string | undefined;
  limits?: MovementLimits;
}

/** A vehicle standing still shows at most this speed, km/h. */
const STANDING_KMH = 5;
/** The most frames a jump is spread over, back from where it lands. */
const SPREAD_FRAMES = 30;

type Vehicle = Replay["vehicles"][number];

/** Purpose: a vehicle's position at its sample i. */
const at = (v: Vehicle, i: number): LonLat => [v.s[i * 5]! / 1e5, v.s[i * 5 + 1]! / 1e5];
/** Purpose: set a vehicle's position at its sample i. */
function put(v: Vehicle, i: number, p: LonLat): void {
  v.s[i * 5] = Math.round(p[0] * 1e5);
  v.s[i * 5 + 1] = Math.round(p[1] * 1e5);
}

/**
 * Purpose: put samples shown off their line's streets or tracks back on the nearest point of them (within four
 * times the limit; further off, the vehicle is on a way of its own, such as a depot yard, and is left).
 * Output: the number of samples moved, by vehicle id.
 */
export function snapToPaths(
  r: Replay,
  pathsOf: (line: number) => PathIndex | null,
  limits: MovementLimits = DEFAULT_LIMITS,
): Map<string, number> {
  const moved = new Map<string, number>();
  for (const v of r.vehicles) {
    const paths = pathsOf(v.line);
    if (!paths || paths.empty || v.f0 < 0) continue;
    const n = Math.floor(v.s.length / 5);
    for (let i = 0; i < n; i++) {
      const near = paths.nearest(at(v, i), limits.offPathM * 4);
      if (!near || near.d <= limits.offPathM) continue;
      put(v, i, near.at);
      moved.set(v.id, (moved.get(v.id) ?? 0) + 1);
    }
  }
  return moved;
}

/** Purpose: show speeds above a line's top speed at the top speed. Output: the ids of the vehicles changed. */
export function capSpeeds(r: Replay, topKmh: (line: number) => number | undefined): Set<string> {
  const changed = new Set<string>();
  for (const v of r.vehicles) {
    const top = topKmh(v.line);
    if (top === undefined) continue;
    for (let i = 3; i < v.s.length; i += 5)
      if (v.s[i]! > top) {
        v.s[i] = top;
        changed.add(v.id);
      }
  }
  return changed;
}

/**
 * Purpose: spread each jump of a vehicle over the frames it stood still before it, so it drives from where it
 * stood to where it lands instead of jumping: positions along the straight line between them, at the speed
 * that takes. A vehicle that was moving before a jump is left as it is (the jump stays in the Checks list).
 * Inputs: the replay, the fastest each line's vehicle may go (km/h; undefined: the faster speed shown).
 * Output: the ids of the vehicles changed.
 */
export function spreadJumps(
  r: Replay,
  topKmh: (line: number) => number | undefined,
  limits: MovementLimits = DEFAULT_LIMITS,
): Set<string> {
  const changed = new Set<string>();
  for (const v of r.vehicles) {
    if (v.f0 < 0) continue;
    const n = Math.floor(v.s.length / 5);
    for (let k = 1; k < n; k++) {
      const d = metres(at(v, k - 1), at(v, k));
      const speed = Math.max(v.s[(k - 1) * 5 + 3]!, v.s[k * 5 + 3]!, topKmh(v.line) ?? 0);
      const allowed = (speed / 3.6) * r.frame_s * 1.2 + limits.jumpSlackM;
      if (d <= allowed) continue;
      // Back over the frames it stood at the same place.
      const from = at(v, k - 1);
      let j = k - 1;
      while (
        j > 0 &&
        k - j < SPREAD_FRAMES &&
        v.s[(j - 1) * 5 + 3]! <= STANDING_KMH &&
        metres(at(v, j - 1), from) < 1
      )
        j--;
      if (j === k - 1) continue;
      const to = at(v, k);
      const frames = k - j;
      const kmh = Math.round((d / (frames * r.frame_s)) * 3.6 * 10) / 10;
      for (let i = j + 1; i < k; i++) {
        const w = (i - j) / frames;
        put(v, i, [from[0] + (to[0] - from[0]) * w, from[1] + (to[1] - from[1]) * w]);
        v.s[i * 5 + 3] = kmh;
        if (v.via) delete v.via[i];
      }
      if (v.via) delete v.via[k];
      changed.add(v.id);
    }
  }
  return changed;
}

/** Purpose: a vehicle's name as the Checks list shows it: its line's name and its number. */
/** Purpose: `{ plan }`: the planned lines of the vehicles a problem names (one or two, joined with " + "). */
function planOf(r: Replay, id: string, planLine: ReplayCheckContext["planLine"]): { plan?: string[] } {
  if (!planLine) return {};
  const keys = id.split(" + ").flatMap((one) => {
    const v = r.vehicles.find((x) => x.id === one);
    const key = v ? planLine(v.line) : undefined;
    return key ? [key] : [];
  });
  return keys.length ? { plan: [...new Set(keys)] } : {};
}

function nameOf(r: Replay, id: string): string {
  return id
    .split(" + ")
    .map((one) => {
      const v = r.vehicles.find((x) => x.id === one);
      const line = v ? r.lines.find((l) => l.index === v.line) : undefined;
      return v && line ? `${line.name} ${v.number}` : one;
    })
    .join(" + ");
}

/** Purpose: where a vehicle is at a moment, for the Checks list to show it. */
function placeOf(r: Replay, id: string, t: number): LonLat | null {
  const v = r.vehicles.find((x) => x.id === id.split(" + ")[0]);
  if (!v || v.f0 < 0) return v?.slot_out ?? null;
  const n = Math.floor(v.s.length / 5);
  const i = Math.max(0, Math.min(n - 1, Math.round((t - r.begin) / r.frame_s) - v.f0));
  return n ? at(v, i) : null;
}

/** How many frames apart the path check looks at a replay (a frame every 10 s at 2 s frames). */
const PATH_EVERY_FRAMES = 5;

/** Purpose: each line's paths as an index, made once per line and kept for the checks that follow. */
function pathIndexes(ctx: ReplayCheckContext): (line: number) => PathIndex | null {
  const indexes = new Map<number, PathIndex | null>();
  return (line) => {
    if (!indexes.has(line)) {
      const p = ctx.paths(line);
      indexes.set(line, p ? new PathIndex(p) : null);
    }
    return indexes.get(line)!;
  };
}

/**
 * Purpose: all checks of a replay, as they find it. The path check looks every `PATH_EVERY_FRAMES` frames
 * (the frames between are on the way between those, along the same streets).
 */
export function replayProblems(
  r: Replay,
  ctx: ReplayCheckContext,
  pathsOf: (line: number) => PathIndex | null = pathIndexes(ctx),
): MovementProblem[] {
  const limits = { ...(ctx.limits ?? DEFAULT_LIMITS), substeps: 1 };
  const maxSpeedKmh: Record<string, number> = {};
  const sparse = { ...limits, substeps: 1 / PATH_EVERY_FRAMES };
  // Speeds are checked per line here (the movement checks take one top speed per mode): the line's own top.
  const perLine: MovementProblem[] = [];
  for (const l of r.lines) {
    const top = ctx.topKmh(l.index);
    if (top === undefined) continue;
    const one: Replay = { ...r, vehicles: r.vehicles.filter((v) => v.line === l.index) };
    perLine.push(...jumpsAndSpeeds(one, { ...limits, maxSpeedKmh: { [l.mode]: top } }));
  }
  return [
    ...perLine,
    ...jumpsAndSpeeds(
      { ...r, vehicles: r.vehicles.filter((v) => ctx.topKmh(v.line) === undefined) },
      { ...limits, maxSpeedKmh },
    ),
    ...offPath(r, pathsOf, sparse),
    ...appearances(r, limits),
    ...collisions(r, ctx.isRail, limits),
  ];
}

/**
 * Purpose: check a replay, fix what can be fixed, and say what was found.
 * Inputs: the replay (changed in place), what the checks need.
 * Output: every problem found, each marked fixed when the replay no longer shows it.
 */
export function checkAndFix(r: Replay, ctx: ReplayCheckContext): ReplayProblem[] {
  const limits = ctx.limits ?? DEFAULT_LIMITS;
  const pathsOf = pathIndexes(ctx);
  const found = replayProblems(r, ctx, pathsOf);
  if (!found.length) return [];
  // Only the vehicles with problems are fixed and checked again.
  const ids = new Set(found.flatMap((p) => p.vehicle.split(" + ")));
  const some: Replay = { ...r, vehicles: r.vehicles.filter((v) => ids.has(v.id)) };
  spreadJumps(some, ctx.topKmh, limits);
  snapToPaths(some, pathsOf, limits);
  capSpeeds(some, ctx.topKmh);
  // What the checks still find after the fixes is not fixed.
  const left = new Set(replayProblems(some, ctx, pathsOf).map((p) => `${p.kind}|${p.vehicle}`));
  return found
    .map((p) => ({
      kind: p.kind,
      vehicle: nameOf(r, p.vehicle),
      t: p.t,
      at: placeOf(r, p.vehicle, p.t),
      fixed: !left.has(`${p.kind}|${p.vehicle}`),
      detail: p.detail,
      ...planOf(r, p.vehicle, ctx.planLine),
    }))
    .sort((a, b) => a.t - b.t);
}
