/**
 * Tidying a track's hand-drawn corner points: the points that only add small kinks are dropped, so the curves fitted
 * round the rest have room. A line drawn by hand with a point every 60 to 80 m gets a curve at every point, each too
 * tight for the track's speed (Syria, 30 Dec 2026: 202 of 476 errors on two such tracks). The tidied line stays
 * within the given distance of the drawn one, and every point with its own radius, transition or a level change is
 * kept, so the drawing's shape and the planner's choices stay as drawn.
 */
import type { Level, Pi, Track } from "./types";

/** How far the tidied line may lie from the drawn one by default, m. */
export const TIDY_M = 20;

/** Largest distance a tidied line may lie from the drawn one, m: further is a new route, not a tidier drawing. */
export const MAX_TIDY_M = 50;

/** What tidying a track's points gives. */
export interface Tidied {
  /** The points kept, in order. */
  points: Pi[];
  /** How many points were dropped. */
  dropped: number;
  /** Farthest any dropped point lies from the tidied line, m. */
  moved_m: number;
}

/**
 * Purpose: a track's corner points without those that lie within `tolerance` metres of the line through the points
 * kept around them (Douglas-Peucker, run between the points that must stay). Kept always: the first and the last
 * point (the track's ends and leads stay as drawn), every point with its own radius or transition, and the points on
 * each side of a level change. Inputs: the track; the tolerance in metres, clamped to 0 to MAX_TIDY_M.
 * Output: the points kept, how many were dropped and how far the line moved at most (pure).
 */
export function tidyPoints(track: Pick<Track, "points" | "level">, tolerance = TIDY_M): Tidied {
  const tol = Math.min(Math.max(tolerance, 0), MAX_TIDY_M);
  const pts = track.points;
  const n = pts.length;
  if (n < 3 || !(tol > 0)) return { points: pts, dropped: 0, moved_m: 0 };
  const level = (i: number): Level => pts[i]!.level ?? track.level;
  const fixed = (i: number) =>
    i === 0 ||
    i === n - 1 ||
    pts[i]!.radius_m != null ||
    pts[i]!.transition_m != null ||
    level(i) !== level(i - 1) ||
    level(i) !== level(i + 1);
  const keep = new Array<boolean>(n).fill(false);
  let moved = 0;
  let from = 0;
  for (let to = 1; to < n; to++) {
    if (!fixed(to)) continue;
    keep[from] = true;
    keep[to] = true;
    const stack: [number, number][] = [[from, to]];
    while (stack.length) {
      const [a, b] = stack.pop()!;
      let far = -1;
      let d = -1;
      for (let i = a + 1; i < b; i++) {
        const di = offSegment(pts[i]!, pts[a]!, pts[b]!);
        if (di > d) [far, d] = [i, di];
      }
      if (far < 0) continue;
      if (d > tol) {
        keep[far] = true;
        stack.push([a, far], [far, b]);
      } else moved = Math.max(moved, d);
    }
    from = to;
  }
  const points = pts.filter((_, i) => keep[i]);
  return { points, dropped: n - points.length, moved_m: moved };
}

/** Purpose: how far point `q` lies from the segment `a`-`b`, m (pure). */
function offSegment(q: Pi, a: Pi, b: Pi): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 < 1e-12 ? 0 : Math.min(1, Math.max(0, ((q.x - a.x) * dx + (q.y - a.y) * dy) / len2));
  return Math.hypot(q.x - (a.x + t * dx), q.y - (a.y + t * dy));
}
