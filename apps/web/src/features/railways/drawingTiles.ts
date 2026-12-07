/**
 * The map tiles under a railway drawing. The railway editor loads them whatever part of the map is on screen, so
 * the checks against existing railways and streets give the same findings for the same drawing (Syria B082).
 */
import { tileX, tileY } from "../street-lines/tiles";
import type { LonLat, RailView } from "./types";

/** A track this close to a tile's edge also takes the tile beyond, m (an existing railway alongside). */
const EDGE_M = 150;
/** Points along each track are checked this often, m (a zoom-14 tile is over 1 km wide). */
const STEP_M = 250;
const M_PER_DEG = 111_195;

/**
 * Purpose: the tiles under the built tracks of a drawing, with those within `EDGE_M` of them.
 * Input: the built drawing. Output: tile keys "x/y", sorted, each once.
 */
export function drawingTiles(view: Pick<RailView, "tracks"> | null | undefined): string[] {
  const keys = new Set<string>();
  const add = ([lon, lat]: LonLat) => {
    const dLat = EDGE_M / M_PER_DEG;
    const dLon = dLat / Math.max(0.01, Math.cos((lat * Math.PI) / 180));
    for (const x of new Set([tileX(lon - dLon), tileX(lon + dLon)]))
      for (const y of new Set([tileY(lat + dLat), tileY(lat - dLat)])) keys.add(`${x}/${y}`);
  };
  for (const tr of view?.tracks ?? []) {
    const c = tr.centre;
    c.forEach((p, i) => {
      add(p);
      const q = c[i + 1];
      if (!q) return;
      const m = Math.hypot((q[0] - p[0]) * Math.cos((p[1] * Math.PI) / 180), q[1] - p[1]) * M_PER_DEG;
      const n = Math.floor(m / STEP_M);
      for (let k = 1; k <= n; k++)
        add([p[0] + ((q[0] - p[0]) * k) / (n + 1), p[1] + ((q[1] - p[1]) * k) / (n + 1)]);
    });
  }
  return [...keys].sort();
}
