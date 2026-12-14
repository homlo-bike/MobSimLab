import type { Anchor, Network, Pi, Track } from "./types";

type XY = [number, number];

/** Host corners this near the switch or the far end are left to the branch's own curves, m. */
const CLEAR_M = 20;

/**
 * Purpose: the corner points that keep a branch beside a curved main line. A branch drawn from a turnout
 * straight to a station track had no corners, so where the main line curves between the turnout and the
 * station it cut across the curve, crossed the main tracks and got a radius far below the main's (Syria test,
 * B087 / O65: loop throats at Kherbet Ghazalah, Damir, Abu al-Duhur, Mislay and Hamdanieh).
 * Inputs: the drawing, the branch (start and end set, no corners of its own) and the local position of an
 * anchor (null when unknown). Output: the branch's corners: the main line's corners between the turnout and
 * the branch's other end, moved sideways to where the other end lies beside the main line, each with the
 * main line's radius made larger or smaller by that offset (concentric curves); none when the branch already
 * has corners, does not run from a turnout on the main line to a station, or the main line runs straight there.
 */
export function parallelCorners(doc: Network, branch: Track, pos: (a: Anchor) => XY | null): Pi[] {
  if (branch.points.length || !branch.end) return [];
  const fromStart = branch.start.type === "switch" && branch.end.type === "station";
  const fromEnd = branch.end.type === "switch" && branch.start.type === "station";
  if (!fromStart && !fromEnd) return [];
  const leg = (fromStart ? branch.start : branch.end) as Extract<Anchor, { type: "switch" }>;
  const far = fromStart ? branch.end : branch.start;
  const sw = doc.switches.find((s) => s.id === leg.switch);
  const host = sw && doc.tracks.find((t) => t.id === sw.track);
  if (!host || !host.end || host.points.length === 0) return [];
  const a = pos(host.start);
  const b = pos(host.end);
  const p = pos(leg);
  const q = pos(far);
  if (!a || !b || !p || !q) return [];
  const line: XY[] = [a, ...host.points.map((v) => [v.x, v.y] as XY), b];
  const at = along(line);
  const [sp] = project(line, at, p);
  const [sq, e] = project(line, at, q);
  const lo = Math.min(sp, sq) + CLEAR_M;
  const hi = Math.max(sp, sq) - CLEAR_M;
  const out: Pi[] = [];
  for (let i = 1; i < line.length - 1; i++) {
    if (at[i]! <= lo || at[i]! >= hi) continue;
    const u1 = unit(line[i - 1]!, line[i]!);
    const u2 = unit(line[i]!, line[i + 1]!);
    const n1: XY = [-u1[1], u1[0]];
    const n2: XY = [-u2[1], u2[0]];
    const k = e / (1 + n1[0] * n2[0] + n1[1] * n2[1]);
    const v = host.points[i - 1]!;
    // Turning left (cross > 0), the left side is the inside of the curve.
    const turn = Math.sign(u1[0] * u2[1] - u1[1] * u2[0]);
    const radius = v.radius_m ? Math.round(Math.max(1, v.radius_m - turn * e)) : null;
    out.push({
      x: v.x + k * (n1[0] + n2[0]),
      y: v.y + k * (n1[1] + n2[1]),
      ...(radius ? { radius_m: radius } : {}),
      ...(v.level ? { level: v.level } : {}),
    });
  }
  // In the branch's own order: from its start to its end.
  const ascending = fromStart ? sp < sq : sq < sp;
  return ascending ? out : out.reverse();
}

/** Purpose: chainage of each vertex of a polyline, m. */
function along(line: readonly XY[]): number[] {
  const at = [0];
  for (let i = 1; i < line.length; i++)
    at.push(at[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  return at;
}

/** Purpose: the unit vector from one point to another (east when they coincide). */
function unit(a: XY, b: XY): XY {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return d > 0 ? [(b[0] - a[0]) / d, (b[1] - a[1]) / d] : [1, 0];
}

/**
 * Purpose: where a point lies along a polyline: its chainage at the nearest point, and its distance from the
 * line, positive to the left looking along it. Inputs: the polyline, its vertex chainages, the point.
 */
function project(line: readonly XY[], at: readonly number[], q: XY): [number, number] {
  let best: [number, number, number] = [Infinity, 0, 0];
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i]!;
    const [bx, by] = line[i + 1]!;
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const f = l2 > 0 ? Math.min(1, Math.max(0, ((q[0] - ax) * dx + (q[1] - ay) * dy) / l2)) : 0;
    const px = ax + f * dx;
    const py = ay + f * dy;
    const d = Math.hypot(q[0] - px, q[1] - py);
    if (d < best[0]) {
      const side = Math.sign(dx * (q[1] - ay) - dy * (q[0] - ax)) || 1;
      best = [d, at[i]! + f * Math.sqrt(l2), side * d];
    }
  }
  return [best[1], best[2]];
}
