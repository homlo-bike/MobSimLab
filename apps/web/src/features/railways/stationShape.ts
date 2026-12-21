import type { Station, StationEnd, StationShapeView } from "./types";

/**
 * Station shape maths for the grips and the station panel: the curved frame, the bend grip's radius and the
 * end grips' taper length. The engine (`crates/rail-design/src/station.rs`) builds the geometry; this file only
 * turns a pointer position into the document values the engine reads.
 */

/** Radii the bend grip snaps to with Shift, m. */
export const SNAP_RADII = [150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000];

/** Past this the station is drawn straight (the engine's limit too), m. */
export const STRAIGHT_PAST_M = 20_000;

/** The distance of the grips from the station box, m (engine `view.rs`). */
export const GRIP_OFFSET_M = 14;

/** Purpose: the station frame (`a` along the centre line, `n` across, left positive) of a local point. */
export function stationLocal(
  st: Pick<Station, "x" | "y" | "rotation_deg">,
  curveRadius: number | null,
  p: readonly [number, number],
): [number, number] {
  const rot = (st.rotation_deg * Math.PI) / 180;
  const [ux, uy, vx, vy] = [Math.cos(rot), Math.sin(rot), -Math.sin(rot), Math.cos(rot)];
  const [dx, dy] = [p[0] - st.x, p[1] - st.y];
  if (!curveRadius) return [dx * ux + dy * uy, dx * vx + dy * vy];
  const k = 1 / curveRadius;
  // From the centre of the curve, which lies `curveRadius` to the left of the station centre.
  const [wx, wy] = [dx - vx * curveRadius, dy - vy * curveRadius];
  const wu = wx * ux + wy * uy;
  const wv = wx * vx + wy * vy;
  const th = k > 0 ? Math.atan2(wu, -wv) : Math.atan2(-wu, wv);
  return [th / k, (1 - Math.hypot(wx, wy) * Math.abs(k)) / k];
}

/**
 * Purpose: the curve radius for a bend of `sagitta` metres at the platform ends (positive turns left), kept
 * within the mode's limits. Inputs: the sagitta, the platform length, the shape limits, Shift held.
 * Output: the radius (m, signed) or null for straight.
 */
export function bendRadius(
  sagitta: number,
  platformLength: number,
  shape: Pick<StationShapeView, "min_radius_m" | "inner_offset_m">,
  snap: boolean,
): number | null {
  if (Math.abs(sagitta) < 0.25) return null;
  const half = platformLength / 2;
  let r = (half * half) / (2 * Math.abs(sagitta));
  if (r >= STRAIGHT_PAST_M) return null;
  // The grip stops at the mode's smallest radius for the innermost track.
  const least = shape.min_radius_m + shape.inner_offset_m;
  r = Math.max(r, least);
  const snaps = SNAP_RADII.filter((s) => s >= least);
  if (snap && snaps.length) r = snaps.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a));
  else r = r < 1000 ? Math.round(r / 5) * 5 : Math.round(r / 50) * 50;
  // Rounding never takes the radius below the limit.
  if (r < least) r = Math.ceil(least / 5) * 5;
  return Math.sign(sagitta) * r;
}

/** Purpose: the sagitta (m) at the platform ends of a curve of `radius` m (0 when straight). */
export function sagittaOf(radius: number | null | undefined, platformLength: number): number {
  if (!radius) return 0;
  const half = platformLength / 2;
  return (Math.sign(radius) * half * half) / (2 * Math.abs(radius));
}

/** Purpose: the radius of the reverse curves of a taper reaching `past` metres past the platform end, m. */
export function taperRadius(
  past: number,
  shape: Pick<StationShapeView, "max_delta_m" | "taper_min_m" | "min_radius_m">,
) {
  const d = shape.max_delta_m;
  if (d <= 0) return Infinity;
  if (past < shape.taper_min_m) return shape.min_radius_m;
  return ((past / 2) ** 2 + (d / 2) ** 2) / d;
}

/** Purpose: a station's ends, filled with the defaults (both parallel). */
export function stationEnds(st: Pick<Station, "ends">): [StationEnd, StationEnd] {
  return [st.ends?.[0] ?? {}, st.ends?.[1] ?? {}];
}

/**
 * Purpose: a station with one end changed; both ends parallel with no length are dropped, so files stay as
 * they were. Inputs: the station, the end (0 behind, 1 ahead), the change.
 */
export function withEnd<S extends Pick<Station, "ends">>(st: S, end: 0 | 1, change: StationEnd): S {
  const ends = stationEnds(st);
  ends[end] = { ...ends[end], ...change };
  for (const e of ends) {
    if (!e.taper) delete e.taper;
    if (e.taper_length_m === null || e.taper_length_m === undefined) delete e.taper_length_m;
  }
  const plain = ends.every((e) => Object.keys(e).length === 0);
  const next = { ...st };
  if (plain) delete next.ends;
  else next.ends = ends;
  return next;
}

/** Eight compass points, from north clockwise: the message key of each end name. */
const COMPASS = ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const;
export type Compass = (typeof COMPASS)[number];

/**
 * Purpose: the compass point an end of a station faces, from its rotation (counter-clockwise from east) and,
 * on a curve, the turn up to that end. Inputs: rotation in degrees, the end (0 behind, 1 ahead), the extra
 * turn at that end in degrees. Output: one of eight points; the two ends of a straight station are opposite.
 */
export function endCompass(rotationDeg: number, end: 0 | 1, turnDeg = 0): Compass {
  const heading = rotationDeg + turnDeg + (end === 0 ? 180 : 0);
  const bearing = (((90 - heading) % 360) + 360) % 360;
  return COMPASS[Math.round(bearing / 45) % 8] ?? "n";
}

/** Purpose: the turn of the centre line from the centre to an end, degrees (0 when straight). */
export function endTurnDeg(shape: StationShapeView | undefined, end: 0 | 1): number {
  if (!shape?.curve_radius_m) return 0;
  const half = shape.platform_length_m / 2;
  const reach = half + (shape.ends[end]?.past_platform_m ?? 0);
  return ((end === 1 ? reach : -reach) / shape.curve_radius_m) * (180 / Math.PI);
}
