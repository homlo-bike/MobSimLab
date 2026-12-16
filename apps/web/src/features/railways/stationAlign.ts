/**
 * Turning a station to lie along a drawn track next to it, and its direction as a compass bearing. Turning a
 * station by its handle or by its angle was slow and hard to get right (Damascus, Hijaz).
 */
import type { Network, RailView, Station } from "./types";

type XY = [number, number];

/** A track this far from the station's centre (m) at most is one to align it with. */
export const ALIGN_NEAR_M = 60;

/** Purpose: a station's rotation (counter-clockwise from east, degrees) as a compass bearing (clockwise from north). */
export const bearingOf = (rotationDeg: number) =>
  Math.round(((((90 - rotationDeg) % 360) + 360) % 360) * 10) / 10;

/** Purpose: the rotation (counter-clockwise from east, degrees) for a compass bearing. */
export const rotationOf = (bearingDeg: number) => (((90 - bearingDeg) % 360) + 360) % 360;

/**
 * Purpose: the rotation that lays a station along the nearest drawn track that does not start or end at it, within
 * `maxM` of its centre: the track's direction there, of the two ways the one nearer to the station's rotation now,
 * so its ends and the tracks joined to them stay on their side.
 * Inputs: the station, the drawing, the last build's view, degrees to local metres, and the distance (m).
 * Output: the rotation in degrees (0 to 360, to 0.01°), or null when no such track is near.
 */
export function rotationAlongTrack(
  st: Station,
  doc: Network,
  view: RailView,
  local: (ll: [number, number]) => XY,
  maxM = ALIGN_NEAR_M,
): number | null {
  const own = new Set(
    doc.tracks
      .filter((t) => [t.start, t.end].some((a) => a?.type === "station" && a.station === st.id))
      .map((t) => t.id),
  );
  const ids = new Set(doc.tracks.map((t) => t.id));
  let best: { d: number; dir: XY } | null = null;
  for (const v of view.tracks) {
    if (own.has(v.id) || !ids.has(v.id)) continue;
    const pts = v.centre.map(local);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l2 = dx * dx + dy * dy;
      if (l2 < 1e-9) continue;
      const u = Math.min(1, Math.max(0, ((st.x - a[0]) * dx + (st.y - a[1]) * dy) / l2));
      const d = Math.hypot(a[0] + dx * u - st.x, a[1] + dy * u - st.y);
      if (d <= maxM && (!best || d < best.d)) best = { d, dir: [dx, dy] };
    }
  }
  if (!best) return null;
  const deg = (Math.atan2(best.dir[1], best.dir[0]) * 180) / Math.PI;
  const now = st.rotation_deg;
  // Of the two ways along the track, the one within 90° of the station's rotation now.
  const off = ((((deg - now) % 360) + 540) % 360) - 180;
  const turned = Math.abs(off) > 90 ? deg + 180 : deg;
  return Math.round((((turned % 360) + 360) % 360) * 100) / 100;
}
