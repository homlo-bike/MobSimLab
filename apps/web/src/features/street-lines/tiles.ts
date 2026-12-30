/** Street tiles: the editor loads OSM streets for the area on screen, one zoom-14 tile at a time. */

export const TILE_ZOOM = 14;
/** Streets load from this map zoom; below it the area on screen is too large. */
export const MIN_LOAD_ZOOM = 13;
/** At most this many tiles are requested for one view. */
export const MAX_TILES_PER_VIEW = 16;

/** Purpose: web-mercator tile column for a longitude. */
export function tileX(lon: number, z = TILE_ZOOM): number {
  return Math.floor(((lon + 180) / 360) * 2 ** z);
}

/** Purpose: web-mercator tile row for a latitude. */
export function tileY(lat: number, z = TILE_ZOOM): number {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
}

/** The latitude where web-mercator tiles end. */
const MAX_LAT = 85.0511;

/**
 * Purpose: the tile columns and rows `[x0, x1, y0, y1]` covering a box `[west, south, east, north]`, kept on the
 * map (a latitude of 90° has no tile row), and how many tiles that is, worked out without listing them. A box the
 * size of the world is 268 million zoom-14 tiles: measure before listing (code review 2026-12-21, H2).
 */
export function tileSpan(
  [w, s, e, n]: readonly [number, number, number, number],
  z = TILE_ZOOM,
): { range: [number, number, number, number]; count: number } {
  const last = 2 ** z - 1;
  const clampX = (v: number) => Math.min(last, Math.max(0, v));
  const lat = (v: number) => Math.min(MAX_LAT, Math.max(-MAX_LAT, v));
  const range: [number, number, number, number] = [
    clampX(tileX(w, z)),
    clampX(tileX(e, z)),
    clampX(tileY(lat(n), z)),
    clampX(tileY(lat(s), z)),
  ];
  const [x0, x1, y0, y1] = range;
  const count = range.every(Number.isFinite) && x1 >= x0 && y1 >= y0 ? (x1 - x0 + 1) * (y1 - y0 + 1) : 0;
  return { range, count };
}

/**
 * Purpose: tiles covering a view, nearest to the centre first.
 * Inputs: bounds `[west, south, east, north]`. Output: `[x, y]` pairs, at most MAX_TILES_PER_VIEW.
 */
export function tilesFor(bounds: [number, number, number, number]): [number, number][] {
  const { range, count } = tileSpan(bounds);
  if (!count) return [];
  const [x0, x1, y0, y1] = range;
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  // Only the window around the centre is listed: the nearest tiles are all within it, and listing a whole
  // zoomed-out view (millions of tiles) freezes the tab.
  const r = MAX_TILES_PER_VIEW;
  const out: [number, number][] = [];
  for (let x = Math.max(x0, Math.floor(cx) - r); x <= Math.min(x1, Math.ceil(cx) + r); x++)
    for (let y = Math.max(y0, Math.floor(cy) - r); y <= Math.min(y1, Math.ceil(cy) + r); y++)
      out.push([x, y]);
  out.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
  return out.slice(0, MAX_TILES_PER_VIEW);
}
