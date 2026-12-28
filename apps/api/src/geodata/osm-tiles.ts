import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { sql } from "kysely";
import polygonClipping, { type MultiPolygon, type Polygon } from "polygon-clipping";
import {
  type AreaDetail,
  type AreaPolygon,
  type AreaTile,
  ESTIMATE_ZOOM,
  areaTiles,
  largestPolygon,
  polygonsBox,
  tileBox,
} from "../projects/area-polygons";
import { type TileChange, applyTileChange, heldTiles, tileChange, tilesChange } from "./area-tiles";
import type { ImportRun } from "./geodata.service";
import { OSM_TABLES, check, importPolygons, mark } from "./import-rows";
import { type OsmImportHost, cutToArea, loadIntoDatabase, overpassExtract } from "./osm-import";
import { SharedDataStore } from "./shared-data";
import { regionsFor, type ImportStartHost } from "./start";

/**
 * OpenStreetMap that follows the project area tile by tile (optional project area, phase 4.2): when the area of a
 * project with an OpenStreetMap import changes, only the tiles it adds are fetched, from Overpass or cut from the
 * Geofabrik region files, and loaded into the same import; a tile it frees keeps its data for 24 hours
 * (`area-tiles.ts`), then its rows go and the extract is cut to the tiles still held. Called with the service itself.
 */
export type OsmTilesHost = OsmImportHost & Pick<ImportStartHost, "geofabrik">;

/** What following the area did. */
export interface FollowOutcome {
  /** Tiles fetched, freed, kept, dropped and demoted. */
  fetched: number;
  freed: number;
  kept: number;
  dropped: number;
  demoted: number;
  /** Rows added and removed per table. */
  added: Record<string, number>;
  removed: Record<string, number>;
  /** When the next freed tile's grace ends: follow the area again then. */
  nextDropAt: Date | null;
}

/** Purpose: some tiles' squares, joined into outlines (polygon-clipping). */
function tileOutlines(tiles: readonly AreaTile[]): MultiPolygon {
  const squares: Polygon[] = tiles.map((t) => {
    const [w, s, e, n] = tileBox(t.x, t.y, ESTIMATE_ZOOM);
    return [
      [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ],
    ];
  });
  return squares.length ? polygonClipping.union(squares[0]!, ...squares.slice(1)) : [];
}

/** Purpose: the outer rings of a multipolygon as area polygons at a detail, named after `name`. */
function asPolygons(m: MultiPolygon, detail: AreaDetail, name: string, prefix: string): AreaPolygon[] {
  return m.map((p, i) => ({
    id: `${prefix}${i}`,
    name,
    detail,
    ring: p[0]!.map(([x, y]) => [x, y] as [number, number]),
  }));
}

/**
 * Purpose: the parts of the area's polygons inside some tiles, each at its polygon's detail: what is fetched for the
 * tiles an area change adds.
 */
export function polygonsInTiles(polygons: readonly AreaPolygon[], tiles: readonly AreaTile[]): AreaPolygon[] {
  const outlines = tileOutlines(tiles);
  if (!outlines.length) return [];
  return polygons.flatMap((p, i) =>
    asPolygons(polygonClipping.intersection([p.ring], outlines), p.detail, p.name, `${p.id}t${i}`),
  );
}

/** Purpose: the tiles an import holds as polygons at their detail: what its extract is cut to once tiles go. */
export function heldPolygons(tiles: readonly AreaTile[]): AreaPolygon[] {
  const full = tiles.filter((t) => t.detail === "full");
  const main = tiles.filter((t) => t.detail === "main");
  return [
    ...asPolygons(tileOutlines(full), "full", "Held tiles", "af"),
    ...asPolygons(tileOutlines(main), "main", "Held tiles", "am"),
  ];
}

/**
 * Purpose: fetch the OpenStreetMap data of some polygons into `out`: from Overpass when every polygon is within its
 * size and the import did not come from a Geofabrik region, else cut from the Geofabrik region files (downloaded
 * once and kept, `GeofabrikClient`). Output: the region files to give back.
 */
async function fetchPolygons(
  host: OsmTilesHost,
  run: ImportRun,
  polygons: readonly AreaPolygon[],
  work: string,
  out: string,
): Promise<string[]> {
  const largest = largestPolygon(polygons);
  const small = !largest || largest.km2 <= host.settings.overpass.maxAreaKm2;
  if (run.method !== "geofabrik" && small) {
    const box = polygonsBox(polygons)!;
    await overpassExtract(host, { ...run, bbox: box }, [...polygons], work, out, {});
    return [];
  }
  const held: string[] = [];
  const parts: string[] = [];
  for (const [i, region] of (await regionsFor(host as unknown as ImportStartHost, [...polygons])).entries()) {
    check(host, run.id);
    const got = await host.geofabrik.download(region, () => undefined, host.aborts.get(run.id)?.signal);
    held.push(got.path);
    const part = join(work, `region-${i}.osm.pbf`);
    await cutToArea(host, got.path, polygons, work, part);
    parts.push(part);
  }
  if (parts.length === 1) await rename(parts[0]!, out);
  else await host.tools.merge(parts, out);
  return held;
}

/** Purpose: the rows an import holds per table, for its record (Check data compares them). */
async function rowCounts(host: OsmTilesHost, importId: string): Promise<Record<string, number>> {
  const rows: Record<string, number> = {};
  for (const table of Object.keys(OSM_TABLES)) {
    const { rows: r } = await sql<{ n: string }>`
      SELECT count(*) AS n FROM ${sql.table(`geo.${table}`)} WHERE import_id = ${importId}`.execute(host.db);
    rows[table] = Number(r[0]?.n ?? 0);
  }
  return rows;
}

/**
 * Purpose: bring a project's current OpenStreetMap import to the area's polygons tile by tile: fetch the tiles the
 * area adds into the import (each object kept once, the newer copy winning), start the grace of the tiles it frees,
 * and remove the rows and extract of tiles past their grace.
 * Inputs: the import, the project, the area's polygons now, and the time (tests). Output: what was done.
 * Side effects: downloads, writes the import's rows, tiles and extract, and its record (area, box, row counts);
 * forgets the tiles cut from the old extract; announces the change. Throws when a fetch fails: nothing is changed
 * then, and the next try fetches the same tiles.
 */
export async function followArea(
  host: OsmTilesHost,
  run: ImportRun,
  projectId: string,
  polygons: readonly AreaPolygon[],
  now = new Date(),
): Promise<FollowOutcome> {
  const held = await heldTiles(host.db, run.id, importPolygons(run));
  const change: TileChange = tileChange(held, areaTiles(polygons), now);
  const outcome: FollowOutcome = {
    fetched: change.fetch.length,
    freed: change.free.length,
    kept: change.keep.length,
    dropped: change.drop.length,
    demoted: change.demote.length,
    added: {},
    removed: {},
    nextDropAt: change.nextDropAt,
  };
  if (!tilesChange(change)) return outcome;
  const extract = host.extractPath(projectId, run.id);
  const work = join(host.dirs.work, `${run.id}-follow`);
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  const regionFiles: string[] = [];
  try {
    if (change.fetch.length) {
      const part = join(work, "added.osm.pbf");
      regionFiles.push(
        ...(await fetchPolygons(host, run, polygonsInTiles(polygons, change.fetch), work, part)),
      );
      check(host, run.id);
      await mark(host, run.id, { progress: { step: "database" } });
      outcome.added = await loadIntoDatabase(host, run, projectId, part, run.options.planned === true, {
        replaceHeld: true,
      });
      // The extract takes the added data; an object in both keeps the newer copy.
      const rest = join(work, "rest.osm.pbf");
      await host.tools.removeIds(extract, part, rest);
      await host.tools.merge([rest, part], join(work, "merged.osm.pbf"));
      await rename(join(work, "merged.osm.pbf"), extract);
    }
    outcome.removed = await applyTileChange(host.db, run.id, change, now);
    if (change.drop.length || change.demote.length) {
      const still = await heldTiles(host.db, run.id, []);
      const cut = join(work, "cut.osm.pbf");
      await cutToArea(host, extract, heldPolygons(still), work, cut);
      await rename(cut, extract);
    }
    const tiles = await heldTiles(host.db, run.id, []);
    const box = polygonsBox(heldPolygons(tiles)) ?? run.bbox;
    const stats = {
      ...run.stats,
      rows: await rowCounts(host, run.id),
      extractBytes: (await stat(extract)).size,
      followedAt: now.toISOString(),
    };
    await sql`
      UPDATE geo.import SET bbox = ${sql.raw(`ARRAY[${box.map(Number).join(",")}]::double precision[]`)},
        options = jsonb_set(options, '{area}', ${JSON.stringify(polygons)}::jsonb),
        stats = ${JSON.stringify(stats)}::jsonb, progress = '{}'::jsonb
      WHERE id = ${run.id}`.execute(host.db);
    // The filtered copies of the old extract go (`OsmTools.filteredExtract` names new ones after the new extract).
    const stem = basename(extract).replace(/\.osm\.pbf$/, "");
    for (const f of await readdir(dirname(extract)).catch(() => [] as string[]))
      if (f.startsWith(`${stem}.only-`)) await rm(join(dirname(extract), f), { force: true });
    // Tiles cut from the old extract are kept with the project by their import: cut them again from the new one.
    const store = new SharedDataStore(host.db);
    const stale = await store.keysMatching(projectId, "osm", `^import:${run.id}:`);
    if (stale.length) await store.forget(projectId, "osm", stale);
    host.changed(projectId);
    return outcome;
  } finally {
    for (const f of regionFiles) host.geofabrik.release(f);
    await rm(work, { recursive: true, force: true });
  }
}
