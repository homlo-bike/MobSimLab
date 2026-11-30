/**
 * The box round everything drawn in a project, for opening the map on a project that has no project area (a
 * project opened from a file without map data, or one whose area was never drawn). Drawn means the street lines,
 * the railway design, the road depots, the GIS regions, the cargo bike route and the plugin lines (ferries and
 * other modes). The railway is stored in metres on a transverse Mercator centred on its origin
 * (crates/rail-design/src/proj.rs); a spherical inverse is close enough to frame the map.
 */

import { drawnPoints as allDrawnPoints } from "@shared/drawn-points";

export type Bbox = [number, number, number, number];
type LonLat = [number, number];

const EARTH_RADIUS_M = 6_371_008.8;
const DEG = 180 / Math.PI;

/** Purpose: degrees of a point given in metres on a transverse Mercator centred on `origin` (spherical). */
export function fromLocalMetres(origin: LonLat, x: number, y: number): LonLat {
  const lat0 = origin[1] / DEG;
  const d = y / EARTH_RADIUS_M + lat0;
  const k = x / EARTH_RADIUS_M;
  const lat = Math.asin(Math.sin(d) / Math.cosh(k));
  const lon = origin[0] / DEG + Math.atan2(Math.sinh(k), Math.cos(d));
  return [lon * DEG, lat * DEG];
}

/**
 * Purpose: every drawn point of a project's drawings, in degrees.
 * Inputs: the drawing documents by kind (as saved). Output: the points; malformed parts are skipped.
 */
export function drawnPoints(docs: Partial<Record<string, unknown>>): LonLat[] {
  return allDrawnPoints(docs, (origin, xy) => xy.map(([x, y]) => fromLocalMetres(origin, x, y)));
}

/**
 * Purpose: the box round everything drawn, `[west, south, east, north]` in degrees, or null when nothing is drawn.
 * Inputs: the drawings by kind as the API returns them (each with its `doc`).
 */
export function drawnBox(drawings: Partial<Record<string, { doc?: unknown } | undefined>>): Bbox | null {
  const docs: Record<string, unknown> = {};
  for (const [kind, d] of Object.entries(drawings)) docs[kind] = d?.doc;
  const points = drawnPoints(docs);
  if (!points.length) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of points) {
    w = Math.min(w, lon);
    s = Math.min(s, lat);
    e = Math.max(e, lon);
    n = Math.max(n, lat);
  }
  return [w, s, e, n];
}
