/**
 * The map tiles under a railway drawing. The railway editor loads them whatever part of the map is on screen, so
 * the checks against existing railways and streets give the same findings for the same drawing (Syria B082).
 */
import { tileX, tileY } from "../street-lines/tiles";
import type { LonLat, TrackLines } from "./types";

/** A track this close to a tile's edge also takes the tile beyond, m (an existing railway alongside). */
const EDGE_M = 150;
/** Points along each track are checked this often, m (a zoom-14 tile is over 1 km wide). */
const STEP_M = 250;
const M_PER_DEG = 111_195;

/**
 * The tiles under each track's centre line, by the line's points. The editor keeps a track's points as the same
 * array from one build to the next while the track does not change (editorRest.ts), so after an edit only the
 * tracks that changed are walked again: walking every track of a national network after each build took about
 * a second of the page's time over one drag and its undo (Syria, 270 tracks, 17 Dec).
 */
const trackTiles = new WeakMap<LonLat[], string[]>();

/** Purpose: the tiles under one track's centre line, with those within `EDGE_M` of it (memoised by the line). */
function centreTiles(c: LonLat[]): string[] {
  const known = trackTiles.get(c);
  if (known) return known;
  const keys = new Set<string>();
  const add = ([lon, lat]: LonLat) => {
    const dLat = EDGE_M / M_PER_DEG;
    const dLon = dLat / Math.max(0.01, Math.cos((lat * Math.PI) / 180));
    for (const x of new Set([tileX(lon - dLon), tileX(lon + dLon)]))
      for (const y of new Set([tileY(lat + dLat), tileY(lat - dLat)])) keys.add(`${x}/${y}`);
  };
  c.forEach((p, i) => {
    add(p);
    const q = c[i + 1];
    if (!q) return;
    const m = Math.hypot((q[0] - p[0]) * Math.cos((p[1] * Math.PI) / 180), q[1] - p[1]) * M_PER_DEG;
    const n = Math.floor(m / STEP_M);
    for (let k = 1; k <= n; k++)
      add([p[0] + ((q[0] - p[0]) * k) / (n + 1), p[1] + ((q[1] - p[1]) * k) / (n + 1)]);
  });
  const out = [...keys];
  trackTiles.set(c, out);
  return out;
}

/**
 * Purpose: the tiles under the built tracks of a drawing, with those within `EDGE_M` of them.
 * Input: the built drawing, or where its tracks lie. Output: tile keys "x/y", sorted, each once.
 */
export function drawingTiles(view: TrackLines | null | undefined): string[] {
  const keys = new Set<string>();
  for (const tr of view?.tracks ?? []) for (const k of centreTiles(tr.centre)) keys.add(k);
  return [...keys].sort();
}
