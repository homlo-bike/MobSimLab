/**
 * A turnout just placed follows the pointer until its branch gets its first point: the side it leaves to and the
 * way it faces come from where the pointer is, so the planner does not have to place it, select it and flip it
 * (Damascus, Hijaz station throat).
 */

type XY = [number, number];

/** Closer than this to the turnout (m), the pointer says nothing about where its branch goes. */
const TOO_CLOSE_M = 2;

/**
 * Purpose: the side and facing a turnout at chainage `s` of a track needs for its branch to go towards a point.
 * Inputs: the track's centre line in local metres (drawing direction), the turnout's chainage (m) and the point.
 * Output: `side` 1 when the point is left of the drawing direction, −1 when right; `direction` 1 when it lies
 * ahead along the chainage, −1 when behind; null when the point is too close to tell or the line too short.
 */
export function turnoutToward(centre: XY[], s: number, to: XY): { side: 1 | -1; direction: 1 | -1 } | null {
  if (centre.length < 2) return null;
  let run = 0;
  let p: XY = centre[0]!;
  let dir: XY = [1, 0];
  for (let i = 1; i < centre.length; i++) {
    const a = centre[i - 1]!;
    const b = centre[i]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-9) continue;
    dir = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const u = Math.min(1, Math.max(0, (s - run) / len));
    p = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
    if (s <= run + len) break;
    run += len;
  }
  const v: XY = [to[0] - p[0], to[1] - p[1]];
  if (Math.hypot(v[0], v[1]) < TOO_CLOSE_M) return null;
  const along = v[0] * dir[0] + v[1] * dir[1];
  const across = dir[0] * v[1] - dir[1] * v[0];
  return { side: across >= 0 ? 1 : -1, direction: along >= 0 ? 1 : -1 };
}

/** A point on the side of a drawn track, where a track drawn to it leaves that track by a turnout. */
export interface SideHit {
  track: number;
  /** Chainage on the track's centre line, m. */
  s: number;
  /** The track's centre line in local metres. */
  centre: XY[];
  /** Number of tracks of the track hit. */
  tracks: number;
}

/**
 * Purpose: the drawn track whose side a click is on, for a track started or finished there to leave it by a
 * turnout: the nearest track within `maxM` of its outer rail line (half the track spacing more on a double
 * track), at `level` there (a track crossing over or under it is not joined to it), other than `exclude` (the track
 * being drawn, which the last build holds up to the pointer).
 * Inputs: the last build's tracks, the drawing's track ids, the click in local metres, the track to leave out, the
 * level wanted, the distance (m), the track spacing (m) and the conversion to local metres. Output: the hit or null.
 */
export function sideTrackAt(
  views: {
    id: number;
    tracks: number;
    length_m: number;
    centre: [number, number][];
    levels: { from_m: number; to_m: number; level: string }[];
  }[],
  ids: ReadonlySet<number>,
  at: XY,
  exclude: number | null,
  level: string,
  maxM: number,
  spacingM: number,
  toLocal: (ll: [number, number]) => XY,
): SideHit | null {
  let best: (SideHit & { d: number }) | null = null;
  for (const v of views) {
    if (v.id === exclude || !ids.has(v.id) || v.centre.length < 2) continue;
    const reach = maxM + (v.tracks === 2 ? spacingM / 2 : 0);
    const centre = v.centre.map(toLocal);
    let run = 0;
    let near: { d: number; s: number } | null = null;
    for (let i = 1; i < centre.length; i++) {
      const a = centre[i - 1]!;
      const b = centre[i]!;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l2 = dx * dx + dy * dy;
      const u = l2 > 0 ? Math.min(1, Math.max(0, ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / l2)) : 0;
      const d = Math.hypot(a[0] + dx * u - at[0], a[1] + dy * u - at[1]);
      if (d <= reach && (!near || d < near.d)) near = { d, s: run + Math.sqrt(l2) * u };
      run += Math.sqrt(l2);
    }
    if (!near || (best && near.d >= best.d)) continue;
    // The centre line's samples measure the chainage the engine gives; scale for the small difference.
    const s = run > 0 ? (near.s * v.length_m) / run : near.s;
    const there = v.levels.find((z) => s >= z.from_m && s <= z.to_m)?.level;
    if (there !== level) continue;
    best = { track: v.id, s, centre, tracks: v.tracks, d: near.d };
  }
  return best && { track: best.track, s: best.s, centre: best.centre, tracks: best.tracks };
}
