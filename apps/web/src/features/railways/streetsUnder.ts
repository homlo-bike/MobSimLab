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

/**
 * Street tiles asked for at once. The API reads the tiles it is asked for together in one statement and cuts those
 * it has not kept in one osmium run (geodata-reader.ts `tileXml`), so many at once load far faster than a few:
 * 6 at a time, a check of the Syrian railway loaded 1,608 of its 2,585 tiles in its 60 s (SYR-B8).
 */
const TILES_AT_ONCE = 48;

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
  const got = have;
  const want = drawingTiles(view).filter((k) => !got.has(k));
  let added = 0;
  let broken = 0;
  let failed: string | null = null;
  const until = budgetMs === undefined ? Infinity : now() + budgetMs;
  let next = 0;
  // False once the budget is spent: a tile answered after that is not read now (the API keeps it for next time).
  let open = true;
  const worker = async () => {
    while (open && next < want.length) {
      // Past the budget no more tiles are asked for: tiles OpenStreetMap is slow to give held a server check of
      // the Syrian railway for minutes, each time (SYR-B1). The ones left are asked for on the next build.
      if (now() >= until) return;
      const k = want[next++]!;
      const [x, y] = k.split("/").map(Number);
      try {
        const xml = await fetchTile(x!, y!);
        if (!open) return;
        await engine.addStreetTile(xml);
        got.add(k);
        added++;
      } catch (e) {
        if (!open) return;
        broken++;
        failed ??= e instanceof Error ? e.message : String(e);
      }
    }
  };
  const all = Promise.all(Array.from({ length: Math.min(TILES_AT_ONCE, want.length) }, worker));
  if (until === Infinity) await all;
  else {
    // The budget also ends the wait for tiles already asked for.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([all, new Promise((r) => (timer = setTimeout(r, Math.max(0, until - now()))))]);
    clearTimeout(timer);
  }
  open = false;
  const left = want.length - added - broken;
  if (left > 0)
    failed ??= `${left} of ${want.length} street tiles did not load within ${Math.round(budgetMs! / 1000)} s`;
  return { added, failed };
}
