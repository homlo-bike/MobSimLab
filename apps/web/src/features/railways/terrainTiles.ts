/**
 * Terrain heights for the rail engine (ADR-0033 decision 18): the tiles a build needs, fetched from the
 * shared terrain source. Every place that plans trains on the drawn railway loads them all first, because
 * gradients slow trains or stall them; planning on flat ground instead would show trips that cannot run.
 */
import { withLineTrains } from "./serviceLines";
import { fetchElevations } from "../../terrain/terrain";
import { tNow } from "../../i18n/i18n";
import type { RailEngineAway } from "./engine";
import { terrainDataKey } from "../../geodata/projectData";
import { hashText } from "../../projects/inputKey";
import { answersReady, recallAnswer, rememberAnswer } from "../../projects/keptAnswers";
import type { LonLat, Network, RailEngine, RailView } from "./types";
import { addStreetsUnder, type StreetTileFetcher } from "./streetsUnder";

/** Terrain tiles fetched in one request (1,089 points each; the API takes up to 20,000). */
const TERRAIN_TILES_PER_REQUEST = 18;
/**
 * Requests for terrain tiles one load has under way at once: as many as the API works on at once (its
 * `HEIGHTS_AT_ONCE`). The points of a request are made when it is sent. Sent all at once, the points of the 9,000
 * tiles of the Syria railway filled 820 MB of a build's thread, and each block of heights given to the engine then
 * had it collect garbage over all of them: 107 s of the first change after a restart (SYR-B12).
 */
const TERRAIN_REQUESTS_AT_ONCE = 8;
/** Rebuilds over new tiles at most: a profile now known can reach tiles the build did not need before. */
const MAX_PASSES = 8;

/** Ground heights at points, m (null without data). */
export type HeightsFetcher = (points: LonLat[]) => Promise<(number | null)[]>;

/** A terrain tile asked for by its place in the engine's grid ("x/y"), with its points when they are to be read. */
export interface TerrainTileAsk {
  key: string;
  points?: LonLat[];
}

/**
 * Ground heights of whole terrain tiles, from a source that keeps them between builds (the API, for the agents'
 * railway tools): a tile's heights in the order of its points (a list, or the API's kept `Float64Array` with NaN
 * where it has no data), or null for a tile asked without its points that the source does not hold.
 */
export type TileHeightsFetcher = (tiles: TerrainTileAsk[]) => Promise<(ArrayLike<number | null> | null)[]>;

/**
 * Where a build's terrain heights come from: heights at points, or whole tiles kept between builds, with the keys
 * of the tiles the source keeps when it can list them (`kept`).
 */
export type HeightsSource = HeightsFetcher | { tiles: TileHeightsFetcher; kept?: () => Promise<string[]> };

/**
 * Height requests under way at once, over every build of the page. A large railway needs hundreds of them
 * (Syria: 256 in one Calculate and Schematic); sent all at once they kept the server busy for minutes, and every
 * other request of the project waited up to 50 s behind them (retest O14, 14 Dec 2026).
 */
const HEIGHT_REQUESTS_AT_ONCE = 3;
let heightRequests = 0;
const waitingForHeights: (() => void)[] = [];

/** Purpose: run a height request when fewer than `HEIGHT_REQUESTS_AT_ONCE` are under way. */
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (heightRequests >= HEIGHT_REQUESTS_AT_ONCE) await new Promise<void>((r) => waitingForHeights.push(r));
  else heightRequests++;
  try {
    return await work();
  } finally {
    const next = waitingForHeights.shift();
    if (next) next();
    else heightRequests--;
  }
}

/** Format of heights kept with the project; another one is read again. */
const KEPT_HEIGHTS = "heights-1";

/**
 * Purpose: ground heights at points from the shared terrain source (Copernicus GLO-30, or the project's
 * imported elevation). With a project open they are kept with it (projects/keptAnswers.ts), found by the
 * points and the project's elevation imports: the Tables and the Schematic waited for every tile of a large
 * railway to be read again on each visit before they could show its saved results.
 * Side effects: reads the heights from the API when they are not kept; keeps them.
 */
export const fetchTerrainHeights: HeightsFetcher = async (points) => {
  const [data] = await Promise.all([terrainDataKey(), answersReady()]);
  const key = data === null ? null : hashText(`${KEPT_HEIGHTS}\u0000${data}\u0000${JSON.stringify(points)}`);
  const kept = key === null ? undefined : recallAnswer(key);
  if (kept !== undefined)
    try {
      const h = JSON.parse(kept) as (number | null)[];
      if (Array.isArray(h) && h.length === points.length) return h;
    } catch {
      // Not readable: read from the API again.
    }
  const r = await inTurn(() => fetchElevations(points));
  if (key !== null) rememberAnswer(key, JSON.stringify(r.elevationsM));
  return r.elevationsM;
};

/**
 * Purpose: fetch the heights of terrain tiles from the terrain source and add them to the engine.
 * Output: how many tiles were added, and why some did not load (null when all did).
 */
export async function loadTerrainTiles(
  e: Pick<RailEngine, "terrainTilePoints" | "addTerrainTile">,
  tiles: [number, number][],
  source: HeightsSource,
): Promise<{ added: number; failed: string | null }> {
  const tileKey = ([x, y]: [number, number]) => `${x}/${y}`;
  let added = 0;
  if (typeof source !== "function") {
    // Tiles the source kept from an earlier build need neither their points nor a read: a large railway has
    // thousands, and reading all of them again made every change of the Syria railway slower (log, 15 Dec 2026).
    let kept: (ArrayLike<number | null> | null)[] = [];
    try {
      kept = await source.tiles(tiles.map((t) => ({ key: tileKey(t) })));
    } catch {
      // Not answered: every tile is read.
    }
    const rest: [number, number][] = [];
    tiles.forEach((t, i) => {
      const h = kept[i];
      if (h) {
        e.addTerrainTile!(t[0], t[1], h);
        added++;
      } else rest.push(t);
    });
    tiles = rest;
  }
  const read = async (b: [number, number][], pts: LonLat[][]): Promise<ArrayLike<number | null>[]> => {
    if (typeof source !== "function") {
      const got = await source.tiles(b.map((t, i) => ({ key: tileKey(t), points: pts[i] })));
      if (got.length !== b.length || got.some((h, i) => h?.length !== pts[i]!.length))
        throw new Error("Terrain heights did not load.");
      return got as ArrayLike<number | null>[];
    }
    const heights = await source(pts.flat());
    let k = 0;
    return pts.map((p) => heights.slice((k += p.length) - p.length, k));
  };
  const batches: [number, number][][] = [];
  for (let i = 0; i < tiles.length; i += TERRAIN_TILES_PER_REQUEST)
    batches.push(tiles.slice(i, i + TERRAIN_TILES_PER_REQUEST));
  const load = async (b: [number, number][]) => {
    const pts = b.map(([x, y]) => e.terrainTilePoints!(x, y));
    const heights = await read(b, pts);
    return b.map(([x, y], i) => ({ x, y, h: heights[i]! }));
  };
  const res: PromiseSettledResult<Awaited<ReturnType<typeof load>>>[] = [];
  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const i = next++;
      [res[i]] = await Promise.allSettled([load(batches[i]!)]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(TERRAIN_REQUESTS_AT_ONCE, batches.length) }, worker));
  let failed: string | null = null;
  for (const r of res) {
    if (r.status === "rejected") {
      failed ??= r.reason instanceof Error ? r.reason.message : "Terrain heights did not load.";
      continue;
    }
    for (const t of r.value) {
      e.addTerrainTile!(t.x, t.y, t.h);
      added++;
    }
  }
  return { added, failed };
}

/**
 * Purpose: load every terrain tile the engine's last build needs, rebuilding after each batch, so that
 * trains planned on the next build climb the real gradients.
 * Inputs: the engine after a build; `rebuild` builds the drawing again; the height source.
 * Output: why the heights did not load (null when they all did, or the engine takes no terrain) and how
 * many tiles were added. Side effects: fetches heights; adds tiles to the engine; rebuilds.
 */
export async function loadAllTerrain(
  e: RailEngine,
  rebuild: () => void,
  fetchHeights: HeightsSource,
): Promise<{ failed: string | null; added: number }> {
  if (!e.missingTerrainTiles || !e.terrainTilePoints || !e.addTerrainTile) return { failed: null, added: 0 };
  let added = 0;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const want = e.missingTerrainTiles();
    if (!want.length) break;
    const r = await loadTerrainTiles(e, want, fetchHeights);
    if (r.added) {
      added += r.added;
      rebuild();
    }
    if (r.failed || !r.added) return { failed: r.failed ?? "Terrain heights did not load.", added };
  }
  return { failed: null, added };
}

/** Engines that were given the tiles under a railway before their first whole build. */
const tilesLoaded = new WeakSet<RailEngine>();

/**
 * Purpose: build a railway with every terrain height it needs, before trains are planned on it; with `streets`,
 * also with the streets under it, so it has the level crossings the railway editor finds.
 * Output: the view of the build with heights. Throws, with the reason in the app language, when the heights
 * did not load, so no view plans trains as if the line were flat.
 * Side effects: builds with the engine; fetches heights (and street tiles).
 */
export async function buildWithTerrain(
  engine: RailEngine,
  railway: Network,
  fetchHeights: HeightsSource = fetchTerrainHeights,
  streets?: StreetsUnder,
): Promise<RailView> {
  // Platforms checked against the trains of the service lines, as in the editor.
  railway = withLineTrains(railway);
  await addKeptTiles(engine, fetchHeights);
  // The first build of an engine on the server is only to learn which tiles lie under the tracks, so it builds the
  // geometry alone: built with its checks too, a dry run built the whole Syria railway three times (SYR-B11). A
  // later build of the same engine has nearly all its tiles, so it builds at once.
  if (typeof fetchHeights !== "function" && engine.buildLines && !tilesLoaded.has(engine)) {
    const lines = engine.buildLines(railway);
    const want = engine.missingTerrainTiles?.() ?? [];
    if (want.length) {
      const { failed } = await loadTerrainTiles(engine, want, fetchHeights);
      if (failed) throw new Error(tNow("rail.terrainRequired", { reason: failed }));
    }
    if (streets) {
      const r = await addStreetsUnder(engine, lines, streets.fetch, streets.budgetMs);
      if (r.failed) {
        // Asked for again by the next build, not by this one: the time to wait for them is spent.
        streets.failed?.(r.failed);
        streets = undefined;
      }
    }
    tilesLoaded.add(engine);
  }
  let view = engine.build(railway, null);
  const { failed } = await loadAllTerrain(engine, () => (view = engine.build(railway, null)), fetchHeights);
  if (failed) throw new Error(tNow("rail.terrainRequired", { reason: failed }));
  if (streets) {
    // The streets under the drawing, for its level crossings, as the railway editor loads them.
    const r = await addStreetsUnder(engine, view, streets.fetch, streets.budgetMs);
    if (r.added) view = engine.build(railway, null);
    if (r.failed) streets.failed?.(r.failed);
  }
  return view;
}

/**
 * Purpose: give the engine, before its first build, the tiles the source kept from earlier builds. Built without
 * them, a railway was built twice on every change, the first time only to learn which tiles it needs: about 30 of
 * the 57 s an accept_rail_findings of the Syria railway took (29 Dec). A tile kept that the railway no longer needs
 * is never read by the build. Side effects: adds tiles to the engine; nothing when the source keeps no tiles or
 * cannot list them, or the listing fails (the tiles are then asked for after the first build, as before).
 */
export async function addKeptTiles(
  e: Pick<RailEngine, "addTerrainTile">,
  source: HeightsSource,
): Promise<void> {
  if (typeof source === "function" || !source.kept || !e.addTerrainTile) return;
  try {
    const keys = await source.kept();
    if (!keys.length) return;
    const heights = await source.tiles(keys.map((key) => ({ key })));
    keys.forEach((key, i) => {
      const h = heights[i];
      const [x, y] = key.split("/").map(Number);
      if (h && Number.isInteger(x) && Number.isInteger(y)) e.addTerrainTile!(x!, y!, h);
    });
  } catch {
    // Asked for after the first build instead.
  }
}

/** The streets to build a railway with, for its level crossings (streetsUnder.ts). */
export interface StreetsUnder {
  fetch: StreetTileFetcher;
  /** How long to keep asking for tiles, ms (none: until each tile has answered). */
  budgetMs?: number;
  /** Told why some street tiles did not load: the build then has no level crossings there. */
  failed?: (reason: string) => void;
}

/**
 * Purpose: {@link loadAllTerrain} for an engine in a Web Worker: build a railway there with every terrain
 * height it needs.
 * Output: the view of the last build, and why the heights did not load (null when they all did; no trains
 * may then be planned on it). Side effects: builds in the worker; fetches heights.
 */
export async function buildWithTerrainAway(
  e: RailEngineAway,
  railway: Network,
  fetchHeights: HeightsFetcher = fetchTerrainHeights,
): Promise<{ view: RailView; failed: string | null }> {
  // Platforms checked against the trains of the service lines, as in the editor.
  railway = withLineTrains(railway);
  let view = await e.build(railway);
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const want = await e.missingTerrainTiles();
    if (!want.length) break;
    const r = await loadTerrainTiles(e, want, fetchHeights);
    if (r.added) view = await e.build(railway);
    if (r.failed || !r.added) return { view, failed: r.failed ?? "Terrain heights did not load." };
  }
  return { view, failed: null };
}
