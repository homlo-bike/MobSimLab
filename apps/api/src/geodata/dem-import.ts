import { open, rm } from "node:fs/promises";
import { sql } from "kysely";
import { type DemWindow, DemError, TERRAIN_SOURCE, cellName } from "../gateway/copernicus-dem.client";
import { TERRAIN_TILES_SOURCE } from "../gateway/terrain-tiles.client";
import { type AreaPolygon, boxMeetsPolygons } from "../projects/area-polygons";
import { cutTiles, type DemTile, encodeValues, tileBounds } from "./dem-tiles";
import { DemUploadError, resampleDem } from "./dem-upload";
import type { DemUploadOptions, GeodataService, ImportRun } from "./geodata.service";
import { type ImportRowsHost, check, finish, importPolygons, mark } from "./import-rows";

/**
 * The terrain imports (GeodataService): Copernicus GLO-30 heights over the project area's polygons, with Terrain
 * Tiles for cells the bucket cannot give, and the planner's own elevation GeoTIFF resampled over the area. Called
 * with the service itself (`ImportRowsHost`).
 */
export type DemImportHost = ImportRowsHost & Pick<GeodataService, "dem" | "terrainTiles" | "settings">;

/**
 * Purpose: import Copernicus GLO-30 heights over the import's polygons, cell by cell, reading a cell the bucket
 * cannot give from Terrain Tiles and listing a cell no source gives as missing. Side effects: writes elevation tiles
 * and ends the import as done.
 */
export async function demJob(host: DemImportHost, run: ImportRun, projectId: string): Promise<void> {
  const [w, s, e, n] = run.bbox;
  const polygons = importPolygons(run);
  // Only the 1° cells, and in them the 256 px tiles, that touch the project area's polygons.
  const cells: { name: string; box: [number, number, number, number] }[] = [];
  for (let lat = Math.floor(s); lat <= Math.floor(n - 1e-12); lat++)
    for (let lon = Math.floor(w); lon <= Math.floor(e - 1e-12); lon++)
      if (!polygons.length || boxMeetsPolygons([lon, lat, lon + 1, lat + 1], polygons))
        cells.push({
          name: cellName(lon + 0.5, lat + 0.5),
          box: [Math.max(w, lon), Math.max(s, lat), Math.min(e, lon + 1), Math.min(n, lat + 1)],
        });
  let tiles = 0;
  let pixels = 0;
  let missingCells = 0;
  let fallbackCells = 0;
  const missing: string[] = [];
  for (const [i, { name, box }] of cells.entries()) {
    check(host, run.id);
    await mark(host, run.id, { progress: { step: "download", done: i, total: cells.length } });
    let win: DemWindow | null;
    try {
      try {
        win = await host.dem.window(name, run.bbox);
      } catch (err) {
        // The GLO-30 bucket cannot give the cell: its heights come from Terrain Tiles instead.
        if (!(err instanceof DemError) || err.status < 500 || !host.terrainTiles) throw err;
        host.log.warn(`Run ${run.id}: ${name}: ${err.message}. Reading the cell from Terrain Tiles instead.`);
        win = await host.terrainTiles.window(box);
        fallbackCells++;
      }
    } catch (err) {
      // No source gave the cell: the others are imported and this one is listed as missing.
      const status = Number((err as { status?: unknown })?.status ?? 0);
      if (host.cancelled.has(run.id) || status < 500) throw err;
      host.log.warn(`Run ${run.id}: no heights for ${name}: ${(err as Error).message}`);
      missing.push(name);
      continue;
    }
    if (!win) {
      missingCells++;
      continue;
    }
    const cut = inArea(cutTiles(win), polygons);
    await writeTiles(host, run.id, projectId, 0, cut);
    tiles += cut.length;
    pixels += win.width * win.height;
  }
  if (missing.length && missing.length === cells.length)
    throw new DemError(`No source gave heights for ${missing.join(", ")}`, 502);
  await finish(
    host,
    run,
    projectId,
    {
      cells: cells.length,
      cellsWithoutData: missingCells,
      cellsFromFallback: fallbackCells,
      tiles,
      pixels,
      pieces: cells.length,
      ...(missing.length ? { missing: missing.map((c) => ({ piece: "dem_cell", name: c })) } : {}),
    },
    // A grid partly from the fallback carries the fallback's (lower) accuracy, as mixed heights do (C-09).
    { ...(fallbackCells ? TERRAIN_TILES_SOURCE : TERRAIN_SOURCE), retrievedAt: new Date().toISOString() },
  );
}

/**
 * Purpose: import the planner's own elevation GeoTIFF, resampled over the import's area, at a priority above
 * GLO-30. Side effects: writes elevation tiles and ends the import as done.
 */
export async function demUploadJob(
  host: DemImportHost,
  run: ImportRun,
  projectId: string,
  file: string,
  o: DemUploadOptions,
): Promise<void> {
  await mark(host, run.id, { progress: { step: "extract" } });
  const fh = await open(file, "r");
  let res;
  try {
    res = await resampleDem(
      async (offset, len) => {
        const buf = Buffer.alloc(len);
        const { bytesRead } = await fh.read(buf, 0, len, offset);
        if (bytesRead < len) throw new DemUploadError("The file ends early; it may be damaged");
        return buf;
      },
      run.bbox,
      { crs: o.crs, maxCells: host.settings.dem.maxUploadCells },
    );
  } finally {
    await fh.close();
  }
  // Read: removed before the import ends, so an import shown done has no upload left on the data volume. The
  // queue removes it again afterwards, also when the job failed before here.
  await rm(file, { force: true });
  check(host, run.id);
  await mark(host, run.id, { progress: { step: "database" } });
  const cut = inArea(cutTiles(res.window), importPolygons(run));
  await writeTiles(host, run.id, projectId, 1, cut);
  check(host, run.id);
  await finish(
    host,
    run,
    projectId,
    {
      tiles: cut.length,
      pixels: res.window.width * res.window.height,
      cellsWithData: res.cellsWithData,
      notes: res.notes,
    },
    {
      id: "own_geotiff",
      name: o.sourceName ?? o.upload.name,
      kind: "own",
      file: o.upload.name,
      licence: o.licence,
      crs: res.crs,
      resolutionM: Math.round(res.resolutionM * 10) / 10,
      fileResolutionM: Math.round(res.fileResolutionM * 10) / 10,
      ...(o.accuracyM !== null ? { verticalAccuracyM: o.accuracyM } : {}),
      note: "Uploaded by the planner; heights taken as metres.",
      retrievedAt: new Date().toISOString(),
    },
  );
}

/** Purpose: store elevation tiles of an import, 32 rows a statement. Higher `priority` wins when reading. */
export async function writeTiles(
  host: DemImportHost,
  importId: string,
  projectId: string,
  priority: number,
  cut: DemTile[],
) {
  for (let k = 0; k < cut.length; k += 32) {
    const batch = cut.slice(k, k + 32);
    await sql`
      INSERT INTO geo.dem_tile (project_id, import_id, priority, width, height, origin_lon, origin_lat,
        step_lon, step_lat, data, envelope)
      VALUES ${sql.join(
        batch.map((t) => {
          const [bw, bs, be, bn] = tileBounds(t);
          return sql`(${projectId}::uuid, ${importId}::uuid, ${priority}, ${t.width}, ${t.height}, ${t.originLon},
            ${t.originLat}, ${t.stepLon}, ${t.stepLat}, ${encodeValues(t.values)},
            ST_MakeEnvelope(${bw}, ${bs}, ${be}, ${bn}, 4326))`;
        }),
      )}`.execute(host.db);
  }
}

/** Purpose: the elevation tiles touching the polygons; all of them without polygons. */
function inArea(tiles: DemTile[], polygons: readonly AreaPolygon[]): DemTile[] {
  return polygons.length ? tiles.filter((t) => boxMeetsPolygons(tileBounds(t), polygons)) : tiles;
}
