/** Zoom-14 map tiles: the street tiles the server loads and the agents measure. */

/** Street tiles use this web-mercator zoom: about 2.4 km × 2.4 km at the equator, 1.5 km at 50° N. */
export const TILE_ZOOM = 14;

/**
 * Most tiles `tilesFor` lists: about 1,100 km square at the equator, more than any study area needs. A box
 * covering the world is 268 million zoom-14 tiles, and listing them ran the API out of memory (code review
 * 2026-12-21, H2), so callers measure a box with `tileCount` first and the list is refused past this.
 */
export const MAX_TILE_LIST = 262_144;

/** A box covers more tiles than may be listed. */
export class TooManyTilesError extends Error {}

/** Purpose: the first and last tile columns and rows `[x0, x1, y0, y1]` covering a box `[west, south, east, north]`. */
export function tileRange(
  bbox: readonly [number, number, number, number],
  z = TILE_ZOOM,
): [number, number, number, number] {
  const n = 2 ** z;
  const tx = (lon: number) => Math.min(n - 1, Math.max(0, Math.floor(((lon + 180) / 360) * n)));
  const ty = (lat: number) => {
    const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
    return Math.min(n - 1, Math.max(0, Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n)));
  };
  return [tx(bbox[0]), tx(bbox[2]), ty(bbox[3]), ty(bbox[1])];
}

/** Purpose: how many tiles cover a box, worked out from the ranges without listing them. */
export function tileCount(bbox: readonly [number, number, number, number], z = TILE_ZOOM): number {
  const [x0, x1, y0, y1] = tileRange(bbox, z);
  return x1 < x0 || y1 < y0 ? 0 : (x1 - x0 + 1) * (y1 - y0 + 1);
}

/**
 * Purpose: the zoom-14 tiles `[x, y]` covering a bounding box `[west, south, east, north]`.
 * Errors: TooManyTilesError, before anything is listed, when the box covers more than `max` tiles.
 */
export function tilesFor(
  bbox: readonly [number, number, number, number],
  z = TILE_ZOOM,
  max = MAX_TILE_LIST,
): [number, number][] {
  const count = tileCount(bbox, z);
  if (count > max)
    throw new TooManyTilesError(
      `the area covers ${count} map tiles, more than the ${max} that can be used at once; use a smaller area`,
    );
  const [x0, x1, y0, y1] = tileRange(bbox, z);
  const out: [number, number][] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y]);
  return out;
}
