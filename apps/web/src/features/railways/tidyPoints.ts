/**
 * Tidying a track's hand-drawn corner points: the points that only add small kinks are dropped, so the curves fitted
 * round the rest have room. A line drawn by hand with a point every 60 to 80 m gets a curve at every point, each too
 * tight for the track's speed (Syria, 30 Dec 2026: 202 of 476 errors on two such tracks). The tidied line stays
 * within the given distance of the drawn one, and every point with its own radius, transition or a level change is
 * kept, so the drawing's shape and the planner's choices stay as drawn.
 */
import type { Level, Network, Pi, Track } from "./types";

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

/** A line in local metres, as `[x, y]` points. */
type Line = [number, number][];

/** Purpose: the cumulative length at each point of a line, m (pure). */
function lengths(line: Line): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++)
    out.push(out[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  return out;
}

/** Purpose: the point `s` metres along a line, clamped to its ends (pure). */
function pointAlong(line: Line, cum: number[], s: number): [number, number] {
  if (s <= 0 || line.length < 2) return line[0]!;
  for (let i = 1; i < line.length; i++) {
    if (s <= cum[i]! || i === line.length - 1) {
      const seg = cum[i]! - cum[i - 1]!;
      const t = seg < 1e-9 ? 0 : Math.min(1, (s - cum[i - 1]!) / seg);
      return [
        line[i - 1]![0] + t * (line[i]![0] - line[i - 1]![0]),
        line[i - 1]![1] + t * (line[i]![1] - line[i - 1]![1]),
      ];
    }
  }
  return line[line.length - 1]!;
}

/** Purpose: how far along a line its nearest place to `p` lies, m (pure). */
function along(line: Line, cum: number[], p: [number, number]): number {
  let best = Infinity;
  let at = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1]!;
    const dx = line[i]![0] - ax;
    const dy = line[i]![1] - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 < 1e-12 ? 0 : Math.min(1, Math.max(0, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2));
    const d = Math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy));
    if (d < best) [best, at] = [d, cum[i - 1]! + t * Math.sqrt(len2)];
  }
  return at;
}

/** What tidying a track of a drawing gives: the drawing, and what went. */
export interface TidiedTrack extends Tidied {
  doc: Network;
}

/**
 * Purpose: a drawing with one track's points tidied (`tidyPoints`), and with what is saved on that track by
 * chainage moved to the same place on the tidied track: its bridges, viaducts and tunnels, its single-track
 * stretches, its imported design profile and the signals on its track lines. Dropping points shortens a hand-drawn
 * track, so without this they would slide back along it (PR 1190 review: up to 49 m on a 10 km track). Each
 * chainage is taken to its place on the track as built (`centre`, local metres, from the build of `doc`) and then
 * to the nearest place on the tidied track, whose curves are gentle enough that the line through its ends and points
 * stands for it within about a metre. Switches are pinned by position (`pinSwitches`) and stay put on their own.
 * Inputs: the drawing, the track's id, the tolerance in metres, the track's built centre line. Output: null when
 * tidying drops no point (pure).
 */
export function tidyTrack(doc: Network, id: number, tolerance: number, centre: Line): TidiedTrack | null {
  const track = doc.tracks.find((t) => t.id === id);
  if (!track || centre.length < 2) return null;
  const tidied = tidyPoints(track, tolerance);
  if (!tidied.dropped) return null;
  const oldCum = lengths(centre);
  const after: Line = [
    centre[0]!,
    ...tidied.points.map((p): [number, number] => [p.x, p.y]),
    centre[centre.length - 1]!,
  ];
  const newCum = lengths(after);
  const newLength = newCum[newCum.length - 1]!;
  const move = (s: number) =>
    Math.min(newLength, Math.max(0, along(after, newCum, pointAlong(centre, oldCum, s))));
  const round = (s: number) => Math.round(move(s) * 10) / 10;
  const next: Track = {
    ...track,
    points: tidied.points,
    ...(track.structures
      ? { structures: track.structures.map((x) => ({ ...x, from_m: round(x.from_m), to_m: round(x.to_m) })) }
      : {}),
    ...(track.single ? { single: track.single.map(([a, b]): [number, number] => [round(a), round(b)]) } : {}),
    ...(track.design_profile
      ? {
          design_profile: {
            ...track.design_profile,
            length_m: Math.round(newLength * 10) / 10,
            pvis: track.design_profile.pvis.map((v) => ({ ...v, s_m: round(v.s_m) })),
          },
        }
      : {}),
  };
  const signals = doc.signals?.map((g) =>
    g.at.type === "track" && g.at.track === id ? { ...g, at: { ...g.at, s: round(g.at.s) } } : g,
  );
  return {
    ...tidied,
    doc: { ...doc, tracks: doc.tracks.map((t) => (t.id === id ? next : t)), ...(signals ? { signals } : {}) },
  };
}
