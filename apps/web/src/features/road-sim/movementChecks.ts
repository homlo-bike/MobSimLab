/**
 * Movement checks for replays. The server runs them on every replay it makes (capacity/replayFixes.ts) and the
 * tests run them on sample projects. They read a replay in the format the map
 * plays (road-sim/types.ts `Replay`: the system test's combined replay and the road run's replay) and look at
 * what a person watching the map would see:
 *
 * - **Off the path**: a vehicle shown away from the track or street it runs on. The positions are taken where
 *   the map's player (road-sim/replay.ts `vehiclesAt`) puts them, between frames too, so a vehicle that cuts a
 *   curve between two frames counts.
 * - **Teleporting**: a vehicle that moves further between two frames than its speed allows.
 * - **Too fast**: a speed shown above the fastest the vehicle may go.
 * - **Collisions**: two moving vehicles of rail lines shown at the same place.
 * - **Appearing or vanishing**: a vehicle missing from the map at some moment of the replay; every vehicle is
 *   shown all along, parked in its depot when it is not out.
 * - **Jumping on the map**: a vehicle shown further from where it was a moment before than its speed carries it,
 *   where the player puts it (also into and out of its depot slot).
 *
 * Each check returns the problems it found, with the vehicle, the time and what was wrong, so a failing test
 * says where to look.
 */
import { vehiclesAt } from "./replay";
import type { Replay } from "./types";

type LonLat = [number, number];

export type ProblemKind = "offPath" | "teleport" | "tooFast" | "collision" | "appears" | "vanishes";

export interface MovementProblem {
  kind: ProblemKind;
  /** The vehicle's id in the replay (two ids, joined with " + ", for a collision). */
  vehicle: string;
  /** Seconds after midnight. */
  t: number;
  /** What was wrong, in numbers. */
  detail: string;
}

export interface MovementLimits {
  /** Farthest a vehicle may be shown from its path, m. */
  offPathM: number;
  /** Fastest speed of each mode, km/h (modes not listed are not checked for speed). */
  maxSpeedKmh: Record<string, number>;
  /** Slack on the distance between two frames, m (rounding of positions to about 1 m, stops at a frame). */
  jumpSlackM: number;
  /** Two moving rail vehicles closer than this are a collision, m. */
  collisionM: number;
  /** Positions checked per frame interval for the path check (1: at the frames only; 0.2: every fifth frame). */
  substeps: number;
}

export const DEFAULT_LIMITS: MovementLimits = {
  offPathM: 6,
  maxSpeedKmh: {},
  jumpSlackM: 15,
  collisionM: 2,
  substeps: 4,
};

const RAD = Math.PI / 180;
const M_PER_DEG = 111_320;

/** Purpose: metres east and north of a reference latitude (equirectangular, as the app's own `distance`). */
function project(p: LonLat, cosLat: number): [number, number] {
  return [p[0] * cosLat * M_PER_DEG, p[1] * M_PER_DEG];
}

/** Purpose: distance between two points, m. */
export function metres(a: LonLat, b: LonLat): number {
  const x = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD);
  return Math.hypot(x, b[1] - a[1]) * M_PER_DEG;
}

/**
 * The paths vehicles may be on (tracks, or a line's route), with a grid of their segments so the nearest
 * segment of a point is found quickly.
 */
export class PathIndex {
  private readonly cell: number;
  private readonly cosLat: number;
  private readonly grid = new Map<string, [number, number, number, number][]>();
  readonly empty: boolean;

  constructor(lines: readonly (readonly LonLat[])[], cellM = 100) {
    this.cell = cellM;
    const first = lines.find((l) => l.length > 0)?.[0];
    this.cosLat = Math.cos((first?.[1] ?? 0) * RAD);
    let n = 0;
    for (const line of lines) {
      for (let i = 1; i < line.length; i++) {
        const a = project(line[i - 1]!, this.cosLat);
        const b = project(line[i]!, this.cosLat);
        const seg: [number, number, number, number] = [a[0], a[1], b[0], b[1]];
        // Every cell the segment's bounding box touches.
        const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])].map((v) => Math.floor(v / cellM));
        const [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])].map((v) => Math.floor(v / cellM));
        for (let x = x0!; x <= x1!; x++)
          for (let y = y0!; y <= y1!; y++) {
            const k = `${x},${y}`;
            const list = this.grid.get(k);
            if (list) list.push(seg);
            else this.grid.set(k, [seg]);
          }
        n++;
      }
    }
    this.empty = n === 0;
  }

  /** Purpose: distance from a point to the nearest path, m; Infinity when no path is within `within` m. */
  distance(p: LonLat, within: number): number {
    return this.nearest(p, within)?.d ?? Infinity;
  }

  /**
   * Purpose: the nearest point of the paths to a point, and how far it is, m; null when no path is within
   * `within` m.
   */
  nearest(p: LonLat, within: number): { at: LonLat; d: number } | null {
    const [px, py] = project(p, this.cosLat);
    const r = Math.ceil(within / this.cell);
    const cx = Math.floor(px / this.cell);
    const cy = Math.floor(py / this.cell);
    let best = Infinity;
    let bx0 = 0;
    let by0 = 0;
    for (let x = cx - r; x <= cx + r; x++)
      for (let y = cy - r; y <= cy + r; y++)
        for (const [ax, ay, bx, by] of this.grid.get(`${x},${y}`) ?? []) {
          const dx = bx - ax;
          const dy = by - ay;
          const len2 = dx * dx + dy * dy;
          const k = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
          const [qx, qy] = [ax + dx * k, ay + dy * k];
          const d = Math.hypot(px - qx, py - qy);
          if (d < best) [best, bx0, by0] = [d, qx, qy];
        }
    if (best === Infinity || best > within) return null;
    return { at: [bx0 / (this.cosLat * M_PER_DEG), by0 / M_PER_DEG], d: best };
  }
}

/** Purpose: a replay vehicle's samples as positions and speeds, frame by frame from its first frame. */
function frames(v: Replay["vehicles"][number]) {
  const out: { at: LonLat; speed: number }[] = [];
  for (let i = 0; i + 4 < v.s.length; i += 5)
    out.push({ at: [v.s[i]! / 1e5, v.s[i + 1]! / 1e5], speed: v.s[i + 3]! });
  return out;
}

/**
 * Purpose: vehicles shown away from their path, between frames too (where the map's player puts them).
 * Inputs: the replay, the paths of each line (by the line's index in the replay; a line without paths is not
 * checked), the limits. Output: the first problem of each vehicle.
 */
export function offPath(
  r: Replay,
  pathsOf: (line: number) => PathIndex | null,
  limits: MovementLimits = DEFAULT_LIMITS,
): MovementProblem[] {
  const out: MovementProblem[] = [];
  const reported = new Set<string>();
  const step = r.frame_s / (limits.substeps > 0 ? limits.substeps : 1);
  const end = r.begin + (r.frames - 1) * r.frame_s;
  for (let t = r.begin; t <= end; t += step) {
    for (const v of vehiclesAt(r, t)) {
      if (v.parked || reported.has(v.id)) continue;
      const paths = pathsOf(v.line);
      if (!paths || paths.empty) continue;
      const d = paths.distance(v.lonlat, limits.offPathM * 4);
      if (d > limits.offPathM) {
        reported.add(v.id);
        out.push({
          kind: "offPath",
          vehicle: v.id,
          t,
          detail: `${d === Infinity ? `more than ${limits.offPathM * 4}` : d.toFixed(1)} m from its path at ${v.lonlat.map((x) => x.toFixed(5)).join(", ")}`,
        });
      }
    }
  }
  return out;
}

/**
 * Purpose: vehicles that jump: further between two frames than the faster of the two speeds shown carries
 * them (with `jumpSlackM` for rounding and acceleration; the mode's fastest speed when both frames stand), or
 * faster than their mode's fastest speed.
 * Output: the first problem of each kind for each vehicle.
 */
export function jumpsAndSpeeds(r: Replay, limits: MovementLimits = DEFAULT_LIMITS): MovementProblem[] {
  const out: MovementProblem[] = [];
  for (const v of r.vehicles) {
    if (v.f0 < 0) continue;
    const mode = r.lines[v.line]?.mode ?? "";
    const max = limits.maxSpeedKmh[mode];
    const fs = frames(v);
    let jumped = false;
    let fast = false;
    for (let k = 0; k < fs.length; k++) {
      const t = r.begin + (v.f0 + k) * r.frame_s;
      const here = fs[k]!;
      if (!fast && max !== undefined && here.speed > max * 1.02 + 1) {
        fast = true;
        out.push({
          kind: "tooFast",
          vehicle: v.id,
          t,
          detail: `${here.speed} km/h shown, ${max} km/h at most`,
        });
      }
      if (k === 0 || jumped) continue;
      const prev = fs[k - 1]!;
      const d = metres(prev.at, here.at);
      // Standing at both frames: a short leg between two close stops is run within the frame, so the vehicle
      // may have covered up to its mode's fastest speed over the frame.
      const standing = prev.speed <= 5 && here.speed <= 5 && max !== undefined;
      const allowed =
        ((standing ? max : Math.max(prev.speed, here.speed)) / 3.6) * r.frame_s * 1.2 + limits.jumpSlackM;
      if (d > allowed) {
        jumped = true;
        out.push({
          kind: "teleport",
          vehicle: v.id,
          t,
          detail: `moved ${d.toFixed(0)} m in ${r.frame_s} s at ${prev.speed} → ${here.speed} km/h (at most ${allowed.toFixed(0)} m)`,
        });
      }
      if (!fast && max !== undefined && d / r.frame_s > (max * 1.1) / 3.6 + limits.jumpSlackM / r.frame_s) {
        fast = true;
        out.push({
          kind: "tooFast",
          vehicle: v.id,
          t,
          detail: `covered ${d.toFixed(0)} m in ${r.frame_s} s (${((d / r.frame_s) * 3.6).toFixed(0)} km/h), ${max} km/h at most`,
        });
      }
    }
  }
  return out;
}

/**
 * Purpose: rail vehicles shown on top of each other while at least one of them moves. Checked at every frame.
 * Inputs: the replay, which lines are rail lines (by index), the limits. Output: the first problem of each pair.
 */
export function collisions(
  r: Replay,
  isRail: (line: number) => boolean,
  limits: MovementLimits = DEFAULT_LIMITS,
): MovementProblem[] {
  const out: MovementProblem[] = [];
  const reported = new Set<string>();
  for (let f = 0; f < r.frames; f++) {
    const t = r.begin + f * r.frame_s;
    const shown = vehiclesAt(r, t).filter((v) => !v.parked && isRail(v.line));
    const cell = new Map<string, typeof shown>();
    const cosLat = Math.cos((shown[0]?.lonlat[1] ?? 0) * RAD);
    for (const v of shown) {
      const [x, y] = project(v.lonlat, cosLat);
      const cx = Math.floor(x / 50);
      const cy = Math.floor(y / 50);
      for (let dx = -1; dx <= 1; dx++)
        for (const w of [
          ...(cell.get(`${cx + dx},${cy - 1}`) ?? []),
          ...(cell.get(`${cx + dx},${cy}`) ?? []),
          ...(cell.get(`${cx + dx},${cy + 1}`) ?? []),
        ]) {
          if (w.speed_kmh <= 0 && v.speed_kmh <= 0) continue;
          const d = metres(v.lonlat, w.lonlat);
          const pair = [v.id, w.id].sort().join(" + ");
          if (d < limits.collisionM && !reported.has(pair)) {
            reported.add(pair);
            out.push({
              kind: "collision",
              vehicle: pair,
              t,
              detail: `${d.toFixed(1)} m apart at ${v.speed_kmh} and ${w.speed_kmh} km/h`,
            });
          }
        }
      const k = `${cx},${cy}`;
      const list = cell.get(k);
      if (list) list.push(v);
      else cell.set(k, [v]);
    }
  }
  return out;
}

/** Purpose: a short list of problems for a test's failure message. */
export function describeProblems(ps: readonly MovementProblem[], max = 12): string {
  const hhmmss = (t: number) =>
    [Math.floor(t / 3600), Math.floor((t % 3600) / 60), Math.floor(t % 60)]
      .map((x) => String(x).padStart(2, "0"))
      .join(":");
  const lines = ps.slice(0, max).map((p) => `${p.kind} ${p.vehicle} at ${hhmmss(p.t)}: ${p.detail}`);
  if (ps.length > max) lines.push(`… and ${ps.length - max} more`);
  return lines.join("\n");
}

// ---- Trains on the track topology -------------------------------------------------------------------------

type Ranges = { from_m: number; to_m: number; value: number }[];
interface TopologySection {
  id: string;
  from: string;
  to: string;
  length_m: number;
  speed_kmh: Ranges;
}
interface Topology {
  sections: TopologySection[];
  links: {
    node: string;
    a: { section: string; end: "from" | "to" };
    b: { section: string; end: "from" | "to" };
  }[];
}
/** The rail engine's replay (capacity/types.ts `RailReplay`), the parts the checks read. */
interface RailReplayLike {
  begin: number;
  frame_s: number;
  frames: number;
  tracks: [string, number][];
  lines: [string, string][];
  trains: { vehicle: number; line: number; s: number[] }[];
}
/** A service line as the rail engine runs it (railways/serviceLines.ts `engineLines`), the parts the checks read. */
export interface TrainOfLine {
  id: string;
  units: number;
  vehicle: { length_m: number; top_speed_kmh: number };
  /** Other train types of a mixed fleet; the replay does not say which type a train is. */
  other_vehicles?: readonly { vehicle: { length_m: number; top_speed_kmh: number }; units?: number }[];
}

/** Purpose: the lengths a line's trains may have, m (one per type), and the fastest top speed of its types. */
function trainsOf(l: TrainOfLine | undefined): { lengths: number[]; top: number | undefined } {
  if (!l) return { lengths: [0], top: undefined };
  const types = [{ vehicle: l.vehicle, units: l.units }, ...(l.other_vehicles ?? [])];
  const tops = types.map((t) => t.vehicle.top_speed_kmh).filter((x) => x > 0);
  return {
    lengths: types.map((t) => t.vehicle.length_m * Math.max(1, t.units ?? 1)),
    top: tops.length ? Math.max(...tops) : undefined,
  };
}

/**
 * Purpose: the shortest distance along the track between two places, m, following only the topology's links
 * (the connections a train may pass, through switches in either position); Infinity when it is more than
 * `max` m.
 */
function trackDistance(
  bySection: Map<string, TopologySection>,
  linksAt: Map<string, string[]>,
  a: { section: string; at: number },
  b: { section: string; at: number },
  max: number,
): number {
  if (a.section === b.section) return Math.abs(a.at - b.at);
  const sa = bySection.get(a.section);
  if (!sa) return Infinity;
  // Dijkstra over section ends: "id|from" and "id|to".
  const dist = new Map<string, number>();
  const queue: [string, number][] = [];
  const push = (end: string, d: number) => {
    if (d > max || d >= (dist.get(end) ?? Infinity)) return;
    dist.set(end, d);
    queue.push([end, d]);
  };
  push(`${a.section}|from`, a.at);
  push(`${a.section}|to`, sa.length_m - a.at);
  let best = Infinity;
  while (queue.length) {
    queue.sort((x, y) => x[1] - y[1]);
    const [end, d] = queue.shift()!;
    if (d > (dist.get(end) ?? Infinity) || d >= best) continue;
    // Across the node into the linked section ends, then along those sections.
    for (const other of linksAt.get(end) ?? []) {
      const [id, side] = other.split("|") as [string, "from" | "to"];
      const s = bySection.get(id);
      if (!s) continue;
      if (id === b.section) best = Math.min(best, d + (side === "from" ? b.at : s.length_m - b.at));
      push(`${id}|${side === "from" ? "to" : "from"}`, d + s.length_m);
    }
  }
  return best;
}

/**
 * Purpose: the highest speed limit of a range list within 2 m of a place (a train's head is checked against
 * the limit of the stretch it is on; near the end of a range either side's limit counts); undefined outside
 * every range.
 */
const rangeAt = (r: Ranges, at: number) =>
  r
    .filter((x) => at >= x.from_m - 2 && at <= x.to_m + 2)
    .reduce<number | undefined>((m, x) => (m === undefined ? x.value : Math.max(m, x.value)), undefined);

/**
 * Purpose: the speed above which a train counts as too fast for a limit, km/h. The rail engine steps its trains
 * and brakes them onto a lower limit within a step, so a train can be up to about 2 km/h over for a few metres
 * where a limit drops; a train clearly over the limit is a bug.
 */
const overLimit = (limitKmh: number) => limitKmh * 1.05 + 2;

/**
 * Purpose: how much faster than a lower limit a train may be in the first second after the limit drops, km/h:
 * the rail engine moves its trains in steps, so a train can enter a lower limit up to about one second of
 * service braking (about 1 m/s²) too fast.
 */
const BRAKING_STEP_KMH = 3.6;

/**
 * Purpose: what the rail engine's replay says about each train, checked against the track topology: every
 * position is on a real track, no train runs faster than the track or the train allows, no train jumps
 * further along the track between two frames than its speed carries it (or to a track it cannot reach), and
 * no two trains overlap on one track or pass through each other.
 * Inputs: the replay, the topology export (JSON text), the service lines as the engine ran them.
 * Output: the first problem of each kind for each train (each pair for collisions).
 */
export function railReplayProblems(
  r: RailReplayLike,
  topologyText: string,
  lines: readonly TrainOfLine[],
  limits: MovementLimits = DEFAULT_LIMITS,
): MovementProblem[] {
  const t = JSON.parse(topologyText) as Topology;
  const bySection = new Map(t.sections.map((s) => [s.id, s]));
  const linksAt = new Map<string, string[]>();
  for (const l of t.links) {
    const a = `${l.a.section}|${l.a.end}`;
    const b = `${l.b.section}|${l.b.end}`;
    linksAt.set(a, [...(linksAt.get(a) ?? []), b]);
    linksAt.set(b, [...(linksAt.get(b) ?? []), a]);
  }
  const lineOf = new Map(lines.map((l) => [l.id, l]));
  const out: MovementProblem[] = [];
  const timeOf = (k: number) => r.begin + k * r.frame_s;
  type Place = { section: string; at: number; speed: number } | null;
  const placeOf = (tr: RailReplayLike["trains"][number], k: number): Place => {
    const ti = tr.s[k * 3]!;
    if (ti < 0) return null;
    const track = r.tracks[ti];
    if (!track) return { section: `track #${ti}`, at: NaN, speed: tr.s[k * 3 + 2]! };
    return { section: track[0], at: track[1] + tr.s[k * 3 + 1]!, speed: tr.s[k * 3 + 2]! };
  };
  const name = (tr: RailReplayLike["trains"][number]) =>
    `train ${tr.vehicle + 1} (${r.lines[tr.line]?.[1] ?? "?"})`;

  for (const tr of r.trains) {
    const line = lineOf.get(r.lines[tr.line]?.[0] ?? "");
    const { lengths, top } = trainsOf(line);
    const length = Math.max(...lengths);
    const seen = new Set<ProblemKind | "offTrack">();
    const once = (kind: ProblemKind, k: number, detail: string, key: ProblemKind | "offTrack" = kind) => {
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ kind, vehicle: name(tr), t: timeOf(k), detail });
    };
    for (let k = 0; k < r.frames; k++) {
      const p = placeOf(tr, k);
      if (!p) continue;
      const s = bySection.get(p.section);
      if (!s || !(p.at >= -0.5 && p.at <= s.length_m + 0.5)) {
        once(
          "offPath",
          k,
          `at ${p.at.toFixed(1)} m on ${p.section}, which ${s ? `is ${s.length_m.toFixed(1)} m long` : "is not in the topology"}`,
          "offTrack",
        );
        continue;
      }
      const limit = rangeAt(s.speed_kmh, p.at);
      // Where the limit dropped within the last second of running, the engine may still be braking onto it.
      const before = rangeAt(s.speed_kmh, p.at - p.speed / 3.6 - 2);
      const braking = limit !== undefined && before !== undefined && before > limit ? BRAKING_STEP_KMH : 0;
      if (limit !== undefined && p.speed > overLimit(limit) + braking)
        once(
          "tooFast",
          k,
          `${p.speed} km/h on ${s.id} at ${p.at.toFixed(0)} m, where the track allows ${limit} km/h`,
        );
      if (top !== undefined && p.speed > overLimit(top))
        once("tooFast", k, `${p.speed} km/h, the train's top speed is ${top} km/h`);
      const q = k > 0 ? placeOf(tr, k - 1) : null;
      if (q && !seen.has("teleport")) {
        const allowed = (Math.max(p.speed, q.speed) / 3.6) * r.frame_s * 1.2 + limits.jumpSlackM;
        const d = trackDistance(bySection, linksAt, q, p, allowed * 2 + length);
        // A train that reverses has its head at the other end: it moves by its own length.
        if (
          d > allowed &&
          !(lengths.some((len) => Math.abs(d - len) <= allowed) && Math.min(p.speed, q.speed) <= 5)
        )
          once(
            "teleport",
            k,
            `from ${q.section} ${q.at.toFixed(0)} m to ${p.section} ${p.at.toFixed(0)} m: ${d === Infinity ? "not reachable along the track" : `${d.toFixed(0)} m`} in ${r.frame_s} s at ${q.speed} → ${p.speed} km/h (at most ${allowed.toFixed(0)} m)`,
          );
      }
    }
  }

  // Trains on the same section: closer than the shorter train, or swapped order between two frames.
  const lengthOf = (tr: RailReplayLike["trains"][number]) => {
    // A mixed fleet: its shortest type, so a train is not taken for running into another.
    return Math.min(...trainsOf(lineOf.get(r.lines[tr.line]?.[0] ?? "")).lengths);
  };
  const reported = new Set<string>();
  for (let i = 0; i < r.trains.length; i++)
    for (let j = i + 1; j < r.trains.length; j++) {
      const [a, b] = [r.trains[i]!, r.trains[j]!];
      const pair = `${name(a)} + ${name(b)}`;
      const minGap = Math.max(limits.collisionM, Math.min(lengthOf(a), lengthOf(b)) - 1);
      for (let k = 0; k < r.frames && !reported.has(pair); k++) {
        const [pa, pb] = [placeOf(a, k), placeOf(b, k)];
        if (!pa || !pb || pa.section !== pb.section) continue;
        const gap = Math.abs(pa.at - pb.at);
        if (gap < minGap && (pa.speed > 0 || pb.speed > 0)) {
          reported.add(pair);
          out.push({
            kind: "collision",
            vehicle: pair,
            t: timeOf(k),
            detail: `heads ${gap.toFixed(1)} m apart on ${pa.section}, trains ${minGap.toFixed(0)} m long`,
          });
          continue;
        }
        const [qa, qb] = k > 0 ? [placeOf(a, k - 1), placeOf(b, k - 1)] : [null, null];
        if (
          qa &&
          qb &&
          qa.section === pa.section &&
          qb.section === pa.section &&
          Math.sign(qa.at - qb.at) * Math.sign(pa.at - pb.at) < 0
        ) {
          reported.add(pair);
          out.push({
            kind: "collision",
            vehicle: pair,
            t: timeOf(k),
            detail: `passed through each other on ${pa.section}`,
          });
        }
      }
    }
  return out;
}

/** Purpose: the moments the map is checked at: every frame and `substeps` between two frames. */
function moments(r: Replay, substeps: number): number[] {
  const step = r.frame_s / Math.max(1, substeps);
  const end = r.begin + (r.frames - 1) * r.frame_s;
  const out: number[] = [];
  for (let t = r.begin; t <= end + 1e-9; t += step) out.push(t);
  return out;
}

/**
 * Purpose: vehicles that appear or vanish on the map: every vehicle of the replay must be shown at every moment,
 * between frames too. Output: the first problem of each vehicle.
 */
export function appearances(r: Replay, limits: MovementLimits = DEFAULT_LIMITS): MovementProblem[] {
  const out: MovementProblem[] = [];
  const reported = new Set<string>();
  const ever = new Set<string>();
  for (const t of moments(r, limits.substeps)) {
    const shown = new Set(vehiclesAt(r, t).map((v) => v.id));
    for (const v of r.vehicles) {
      if (shown.has(v.id)) {
        ever.add(v.id);
        continue;
      }
      if (reported.has(v.id)) continue;
      reported.add(v.id);
      const kind = ever.has(v.id) ? "vanishes" : "appears";
      out.push({
        kind,
        vehicle: v.id,
        t,
        detail: kind === "vanishes" ? "gone from the map" : "not on the map yet",
      });
    }
  }
  return out;
}

/**
 * Purpose: vehicles that jump on the map: further between two moments than their mode's fastest speed (or the
 * faster speed shown, where higher) carries them (with `jumpSlackM`), where the player puts them, so the way
 * into and out of a depot slot counts.
 * Inputs: the replay, the fastest speed of each mode (`maxSpeedKmh`; other modes are not checked).
 * Output: the first problem of each vehicle.
 */
export function mapJumps(r: Replay, limits: MovementLimits = DEFAULT_LIMITS): MovementProblem[] {
  const out: MovementProblem[] = [];
  const reported = new Set<string>();
  const before = new Map<string, { at: LonLat; t: number; speed: number }>();
  for (const t of moments(r, limits.substeps)) {
    for (const v of vehiclesAt(r, t)) {
      const max = limits.maxSpeedKmh[r.lines[v.line]?.mode ?? ""];
      const prev = before.get(v.id);
      before.set(v.id, { at: v.lonlat, t, speed: v.speed_kmh });
      if (!prev || max === undefined || reported.has(v.id)) continue;
      const d = metres(prev.at, v.lonlat);
      // A vehicle may go faster than the mode's usual top where its route lets it (a motorway leg), as shown.
      const top = Math.max(max, prev.speed, v.speed_kmh);
      const allowed = (top / 3.6) * (t - prev.t) * 1.2 + limits.jumpSlackM;
      if (d > allowed) {
        reported.add(v.id);
        out.push({
          kind: "teleport",
          vehicle: v.id,
          t,
          detail: `shown ${d.toFixed(0)} m from where it was ${(t - prev.t).toFixed(1)} s before (at most ${allowed.toFixed(0)} m)`,
        });
      }
    }
  }
  return out;
}
