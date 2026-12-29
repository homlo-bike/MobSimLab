/**
 * The OpenStreetMap streets under a railway drawing, for builds away from the railway editor. The editor loads
 * the street tiles under the whole drawing and its engine finds the level crossings where street-level track
 * crosses them (rail-design street.rs). A build on the server (an agent's railway edits and checks, a run) loads
 * the same tiles, so it finds the same level crossings and the run's trains close the streets at them.
 */
import { drawingTiles } from "./drawingTiles";
import type { RailView } from "./types";

/** OSM XML of the streets of tile x/y at zoom 14, as the street line tool loads it. */
export type StreetTileFetcher = (x: number, y: number) => Promise<string>;

/** Street tiles fetched at once. */
const TILES_AT_ONCE = 6;

/** What loading the streets gave. */
export interface StreetsLoaded {
  /** Tiles read into the engine now. */
  added: number;
  /** Why some tiles did not load (the first reason), or null when they all did. */
  failed: string | null;
}

/** Tiles each engine already holds, so a later build of the same engine fetches only new ones. */
const held = new WeakMap<object, Set<string>>();

/**
 * Purpose: read the street tiles under a built drawing into its engine, so the next build finds the level
 * crossings with them.
 * Inputs: the engine (anything with `addStreetTile`), the last build of the drawing, the tile source and, for a
 * build on the server, how long to keep asking for tiles, ms (none: until each tile has answered).
 * Output: how many tiles were read, and why some did not load. A tile that did not load is tried again on the
 * next call. Side effects: fetches tiles; adds them to the engine.
 */
export async function addStreetsUnder(
  engine: { addStreetTile(xml: string): unknown },
  view: Pick<RailView, "tracks">,
  fetchTile: StreetTileFetcher,
  budgetMs?: number,
  now: () => number = Date.now,
): Promise<StreetsLoaded> {
  let have = held.get(engine);
  if (!have) held.set(engine, (have = new Set()));
  const want = drawingTiles(view).filter((k) => !have.has(k));
  let added = 0;
  let failed: string | null = null;
  const until = budgetMs === undefined ? Infinity : now() + budgetMs;
  for (let i = 0; i < want.length; i += TILES_AT_ONCE) {
    // Past the budget no more tiles are asked for: tiles OpenStreetMap is slow to give held a server check of
    // the Syrian railway for minutes, each time (SYR-B1). The ones left are asked for on the next build.
    if (now() >= until) {
      const left = want.length - i;
      failed ??= `${left} of ${want.length} street tiles did not load within ${Math.round(budgetMs! / 1000)} s`;
      break;
    }
    const batch = want.slice(i, i + TILES_AT_ONCE);
    const got = await Promise.allSettled(
      batch.map((k) => {
        const [x, y] = k.split("/").map(Number);
        return fetchTile(x!, y!);
      }),
    );
    for (const [j, r] of got.entries()) {
      try {
        if (r.status === "rejected") throw r.reason;
        await engine.addStreetTile(r.value);
        have.add(batch[j]!);
        added++;
      } catch (e) {
        failed ??= e instanceof Error ? e.message : String(e);
      }
    }
  }
  return { added, failed };
}
