import type { LonLat } from "./types";

/** Grid points of terrain tiles worked out so far, by tile (they depend on the tile alone). */
const kept = new Map<string, LonLat[]>();
/**
 * Most tiles whose points are kept, about 90 KB each. A railway with more works them out again for each build, a
 * fraction of a second; the 9,000 tiles of the Syria railway held 820 MB, which slowed all that ran after (SYR-B12).
 */
export const MAX_TILES = 1_000;

/**
 * Purpose: a terrain tile's grid points from the rail engine's own `terrain_tile_points`, worked out once: every
 * build of a large railway asked the engine again for the points of the same tiles, on the page (Syria, 17 Dec: a
 * fifth of a second for each build).
 * Inputs: the tile; the engine's static `terrain_tile_points` (JSON text). Output: the points, shared: not changed.
 */
export function wasmTilePoints(x: number, y: number, points: (x: number, y: number) => string): LonLat[] {
  const key = `${x},${y}`;
  let p = kept.get(key);
  if (!p) {
    p = JSON.parse(points(x, y)) as LonLat[];
    if (kept.size >= MAX_TILES) kept.clear();
    kept.set(key, p);
  }
  return p;
}
