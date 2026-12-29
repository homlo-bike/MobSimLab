import { availableParallelism } from "node:os";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "kysely";
import { type DownloadedExtract, GeofabrikError, type GeofabrikRegion } from "../gateway/geofabrik.client";
import { OverpassError, overpassEndpoint } from "../gateway/overpass.client";
import {
  type AreaPolygon,
  boxMeetsPolygons,
  largestPolygon,
  polygonsGeoJson,
} from "../projects/area-polygons";
import type { GeodataService, ImportRun } from "./geodata.service";
import { type ImportRowsHost, OSM_TABLES, check, finish, importPolygons, mark } from "./import-rows";
import { mainRoadsOnlyTiles } from "./main-roads";
import { fetchArea } from "./overpass-import";
import { oldestFirst } from "./osm-tools";

/**
 * The OpenStreetMap import (GeodataService): an Overpass read of the area tile by tile, the Geofabrik regions it
 * needs, or an uploaded or restored extract, cut to the project area's polygons and loaded into the project's
 * tables with osm2pgsql. Called with the service itself (`ImportRowsHost`).
 */
export type OsmImportHost = ImportRowsHost &
  Pick<
    GeodataService,
    "config" | "settings" | "dirs" | "tools" | "geofabrik" | "overpass" | "aborts" | "extractPath"
  >;

/** The OSM licence and attribution recorded with every OpenStreetMap import (06-gis §2.1). */
export const OSM_SOURCE = {
  name: "OpenStreetMap",
  url: "https://www.openstreetmap.org/copyright",
  licence: "© OpenStreetMap contributors, ODbL 1.0",
} as const;

/** The staging schema osm2pgsql writes into (db/migrations/0017). */
const STAGE = "geo_stage";
/** pg_advisory_lock key: one osm2pgsql run uses the staging schema at a time, across processes. */
const STAGE_LOCK = 7_316_525_311;
/** Overpass tiles sorted at once: each osmium sort uses about one core, and a core is left for the rest. */
const SORT_AT_ONCE = Math.max(1, Math.min(3, availableParallelism() - 1));

/**
 * What a "Main roads and railways only" polygon keeps of OpenStreetMap: main roads with their links and turn
 * restrictions, railways, and the coastline (water on the map).
 */
const MAIN_FILTERS = [
  "w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link",
  "r/type=restriction",
  "w/railway=rail,light_rail,tram,subway,narrow_gauge,monorail,funicular,construction,disused,abandoned,preserved",
  "w/natural=coastline",
] as const;

/** Purpose: write polygons as the GeoJSON file osmium cuts with; output: its path. */
async function writePolygons(work: string, polygons: readonly AreaPolygon[]): Promise<string> {
  const file = join(work, "area.geojson");
  await writeFile(file, polygonsGeoJson(polygons));
  return file;
}

/**
 * Purpose: where an import's region files came from, for its record: "Geofabrik: Syria, Lebanon" when Geofabrik
 * gave them all, else each server's host with the regions it gave ("Geofabrik: Lebanon; download.openstreetmap.fr:
 * Cyprus").
 */
export function extractVia(
  regions: readonly { name: string }[],
  urls: readonly string[],
  geofabrik: string,
): string {
  const by = new Map<string, string[]>();
  regions.forEach((r, i) => {
    const url = urls[i] ?? "";
    const who = !url || url.startsWith(`${geofabrik}/`) ? "Geofabrik" : new URL(url).host;
    by.set(who, [...(by.get(who) ?? []), r.name]);
  });
  return [...by].map(([who, names]) => `${who}: ${names.join(", ")}`).join("; ");
}

/**
 * Purpose: cut an OSM file to the project area's polygons, each at its detail (large-area projects, step 3):
 * Full polygons keep everything, "Main roads and railways only" polygons keep only `MAIN_FILTERS`.
 * Inputs: the source file, the polygons, a work folder, the output file. Side effects: writes temporary files.
 */
export async function cutToArea(
  host: OsmImportHost,
  input: string,
  polygons: readonly AreaPolygon[],
  work: string,
  output: string,
) {
  const full = polygons.filter((p) => p.detail !== "main");
  const main = polygons.filter((p) => p.detail === "main");
  const cut = async (ps: readonly AreaPolygon[], name: string) => {
    const file = join(work, `${name}.geojson`);
    await writeFile(file, polygonsGeoJson(ps));
    const out = join(work, `${name}.osm.pbf`);
    await host.tools.extractPolygons(input, file, out);
    return out;
  };
  if (!main.length) return host.tools.extractPolygons(input, await writePolygons(work, full), output);
  const mainPart = join(work, "main.osm.pbf");
  if (!full.length) {
    const mainRaw = await cut(main, "main-raw");
    await host.tools.tagsFilter(mainRaw, [...MAIN_FILTERS], mainPart);
    await rm(mainRaw, { force: true });
    return rename(mainPart, output);
  }
  // Both kinds: one read of the source file makes both cuts (a country's file takes minutes to read).
  const mainRaw = join(work, "main-raw.osm.pbf");
  const fullPart = join(work, "full.osm.pbf");
  const mainFile = join(work, "main-raw.geojson");
  const fullFile = join(work, "full.geojson");
  await writeFile(mainFile, polygonsGeoJson(main));
  await writeFile(fullFile, polygonsGeoJson(full));
  await host.tools.extractPolygonsTogether(
    input,
    [
      { polygonFile: mainFile, output: mainRaw },
      { polygonFile: fullFile, output: fullPart },
    ],
    join(work, "cuts.json"),
  );
  await host.tools.tagsFilter(mainRaw, [...MAIN_FILTERS], mainPart);
  await rm(mainRaw, { force: true });
  await host.tools.merge([fullPart, mainPart], output);
  await rm(fullPart, { force: true });
  await rm(mainPart, { force: true });
}

export async function osmJob(
  host: OsmImportHost,
  run: ImportRun,
  projectId: string,
  o: {
    planned: boolean;
    regions?: GeofabrikRegion[];
    upload?: string;
    /** The Source of the import a project file's extract came from; the run keeps it. */
    restored?: Record<string, unknown>;
  },
): Promise<void> {
  const work = join(host.dirs.work, run.id);
  await mkdir(work, { recursive: true });
  // Region files this import downloaded or reused: given back at the end, so the folder can be kept in its limits.
  const held: string[] = [];
  try {
    const area = join(work, "area.osm.pbf");
    // Only the project area's polygons are imported (osmium cuts to them, keeping whole ways at the edges).
    const polygons = importPolygons(run);
    const stats: Record<string, unknown> = {};
    let dataTimestamp: string | null = null;
    let via: string | null = null;
    if (run.method === "overpass" && !o.upload) {
      ({ via, dataTimestamp } = await overpassExtract(host, run, polygons, work, area, stats));
    } else if (run.method === "geofabrik" && !o.upload) {
      // One download per region (a project across a border needs one per country), each cut to the polygons.
      const parts: string[] = [];
      const stamps: string[] = [];
      // The data date of each part, by its path: the parts are merged oldest first, so newest copies win.
      const partStamps = new Map<string, string>();
      const from: string[] = [];
      const missingRegions: string[] = [];
      let fellBack = false;
      for (const [i, region] of (o.regions ?? []).entries()) {
        check(host, run.id);
        await mark(host, run.id, { progress: { step: "download" } });
        let lastMark = 0;
        let got: DownloadedExtract;
        try {
          got = await host.geofabrik.download(
            region,
            (bytes, total) => {
              if (Date.now() - lastMark < 2_000) return;
              lastMark = Date.now();
              void mark(host, run.id, {
                progress: { step: "download", done: bytes, total: total ?? undefined },
              });
            },
            host.aborts.get(run.id)?.signal,
          );
        } catch (e) {
          // No server gave the file: an area small enough is read from Overpass instead; else the other
          // regions are imported and this one is listed as missing.
          if (!overpassCanTake(host, e, polygons)) {
            if (!(e instanceof GeofabrikError) || ![404, 502, 503, 504].includes(e.status)) throw e;
            host.log.warn(`Run ${run.id}: ${e.message}`);
            missingRegions.push(region.name);
            continue;
          }
          host.log.warn(`Run ${run.id}: ${(e as Error).message} Reading the area from Overpass instead.`);
          for (const f of parts) await rm(f, { force: true });
          parts.length = 0;
          ({ via, dataTimestamp } = await overpassExtract(host, run, polygons, work, area, stats));
          fellBack = true;
          break;
        }
        held.push(got.path);
        const source = got.path;
        from.push(got.url);
        check(host, run.id);
        await mark(host, run.id, { progress: { step: "extract" } });
        const part = join(work, `part-${i}.osm.pbf`);
        await cutToArea(host, source, polygons, work, part);
        parts.push(part);
        const stamp = await host.tools.dataTimestamp(source);
        if (stamp) {
          stamps.push(stamp);
          partStamps.set(part, stamp);
        }
      }
      if (!fellBack) {
        if (!parts.length)
          throw new GeofabrikError(
            `No server gave the OpenStreetMap file of ${missingRegions.join(", ")}`,
            502,
          );
        stats.pieces = (o.regions ?? []).length;
        if (missingRegions.length)
          stats.missing = missingRegions.map((r) => ({ piece: "osm_region", name: r }));
        if (parts.length === 1) await rename(parts[0]!, area);
        else await host.tools.mergeNewest(oldestFirst(parts, partStamps), area);
        stamps.sort();
        dataTimestamp = stamps[0] ?? null;
        via = extractVia(
          (o.regions ?? []).filter((r) => !missingRegions.includes(r.name)),
          from,
          host.settings.geofabrikUrl,
        );
      }
    } else {
      check(host, run.id);
      await mark(host, run.id, { progress: { step: "extract" } });
      await cutToArea(host, o.upload!, polygons, work, area);
      dataTimestamp = await host.tools.dataTimestamp(o.upload!);
      // Read: removed before the import ends, so an import shown done has no upload left on the data volume.
      // The queue removes it again afterwards, also when the job failed before here.
      await rm(o.upload!, { force: true });
    }
    check(host, run.id);
    stats.extractBytes = (await stat(area)).size;
    await mark(host, run.id, { progress: { step: "database" } });
    const rows = await loadIntoDatabase(host, run, projectId, area, o.planned);
    stats.rows = rows;
    // Parts of a full-detail area where the data has main roads only (an extract made for intercity work).
    if (polygons.length) {
      const only = await mainRoadsOnlyTiles(host.db, run.id, polygons);
      if (only.length) stats.mainRoadsOnly = only;
    }
    check(host, run.id);
    const dir = host.dirs.project(projectId);
    await mkdir(dir, { recursive: true });
    await rename(area, host.extractPath(projectId, run.id));
    await finish(
      host,
      run,
      projectId,
      stats,
      o.restored
        ? // From a project file: where and when the saved import got the data, not today.
          {
            ...o.restored,
            ...OSM_SOURCE,
            fromProjectFile: true,
            tagMapping: "tools/osm/tag_mapping.lua v3",
          }
        : {
            ...OSM_SOURCE,
            retrievedAt: new Date().toISOString(),
            dataTimestamp,
            via: via ?? `Uploaded file ${String((run.options.upload as { name?: string })?.name ?? "")}`,
            tagMapping: "tools/osm/tag_mapping.lua v3",
          },
    );
    // Keep only the extract of the current import.
    for (const f of await readdir(dir).catch(() => [] as string[]))
      if (f.startsWith("area-") && f !== `area-${run.id}.osm.pbf`) await rm(join(dir, f), { force: true });
  } finally {
    // Given back first, so a failing clean-up of the work folder cannot keep them busy until a restart.
    for (const f of held) host.geofabrik.release(f);
    try {
      await rm(work, { recursive: true, force: true });
    } finally {
      if (held.length) await pruneDownloads(host);
    }
  }
}

/**
 * Purpose: keep the downloaded Geofabrik region files within `MOBSIMLAB_GEOFABRIK_CACHE_MB` and
 * `MOBSIMLAB_GEOFABRIK_CACHE_DAYS` (`GeofabrikClient.prune`), so whole countries are not kept for good once their
 * areas are cut. Called after each Geofabrik import and when the process that runs imports starts. Never throws.
 */
export async function pruneDownloads(host: OsmImportHost): Promise<void> {
  try {
    const { removed, keptBytes } = await host.geofabrik.prune();
    if (removed.length)
      host.log.log(
        `Removed downloaded OpenStreetMap regions ${removed.join(", ")}; ${Math.round(keptBytes / 1_048_576)} MB kept`,
      );
  } catch (e) {
    host.log.warn(`Could not tidy the downloaded OpenStreetMap regions: ${(e as Error).message}`);
  }
}

/**
 * Purpose: read the import's area from Overpass tile by tile into `area` (the polygons cut out of the merged
 * tiles). Output: the servers the data came from, for the import's record, and the data's age. Side effects:
 * adds the tile counts to `stats`.
 */
export async function overpassExtract(
  host: OsmImportHost,
  run: ImportRun,
  polygons: ReturnType<typeof importPolygons>,
  work: string,
  area: string,
  stats: Record<string, unknown>,
): Promise<{ via: string; dataTimestamp: string | null }> {
  const fetched = await fetchArea(host.overpass, run.bbox, join(work, "tiles"), {
    keep: (b) => boxMeetsPolygons(b, polygons),
    tileKm: host.settings.overpass.tileKm,
    minTileKm: host.settings.overpass.minTileKm,
    queryTimeoutS: host.settings.overpass.queryTimeoutS,
    maxBytes: host.settings.overpass.maxResponseMb * 1024 * 1024,
    cacheDir: host.dirs.overpassCache,
    cacheDays: host.settings.overpass.cacheDays,
    endpoint: overpassEndpoint(),
    progress: (done, total) => mark(host, run.id, { progress: { step: "download", done, total } }),
    checkCancelled: () => check(host, run.id),
    signal: host.aborts.get(run.id)?.signal,
    keepGoing: true,
  });
  if (!fetched.files.length) throw new OverpassError("No Overpass server gave any tile of the area", 502);
  Object.assign(stats, {
    tiles: fetched.tiles,
    cachedTiles: fetched.cachedTiles,
    downloadBytes: fetched.bytes,
    pieces: fetched.tiles + fetched.missing.length,
    ...(fetched.missing.length
      ? { missing: fetched.missing.map((b) => ({ piece: "overpass_tile", name: b })) }
      : {}),
  });
  await mark(host, run.id, { progress: { step: "merge" } });
  // The tiles are sorted a few at a time: each osmium run uses about one core.
  const sorted = fetched.files.map((_, i) => join(work, `sorted-${i}.osm.pbf`));
  let next = 0;
  let failed = false;
  const sorter = async () => {
    while (!failed && next < fetched.files.length) {
      const i = next++;
      try {
        check(host, run.id);
        await host.tools.sort(fetched.files[i]!, sorted[i]!);
        await rm(fetched.files[i]!, { force: true });
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  // Every sort has ended before the work folder can be removed.
  const ends = await Promise.allSettled(
    Array.from({ length: Math.min(SORT_AT_ONCE, fetched.files.length) }, sorter),
  );
  const failure = ends.find((e) => e.status === "rejected");
  if (failure) throw failure.reason;
  const merged = join(work, "merged.osm.pbf");
  await host.tools.merge(sorted, merged);
  await mark(host, run.id, { progress: { step: "extract" } });
  await cutToArea(host, merged, polygons, work, area);
  await rm(merged, { force: true });
  // The servers that answered; a fetch served wholly from the cache names the first server, as before.
  return {
    via: fetched.servers.length ? fetched.servers.join(", ") : overpassEndpoint(),
    dataTimestamp: fetched.dataTimestamp,
  };
}

/**
 * Purpose: whether an import that could not download its regions' files can read the area from Overpass
 * instead: no server gave a file (not a cancel or a file too large), and every polygon is within Overpass's
 * size.
 */
export function overpassCanTake(
  host: OsmImportHost,
  e: unknown,
  polygons: ReturnType<typeof importPolygons>,
): boolean {
  if (!(e instanceof GeofabrikError) || ![404, 502, 503, 504].includes(e.status)) return false;
  const largest = largestPolygon(polygons);
  return !largest || largest.km2 <= host.settings.overpass.maxAreaKm2;
}

/**
 * Purpose: run osm2pgsql into the staging schema and copy the rows into the project's tables.
 * Inputs: `replaceHeld` when the rows join an import that already holds rows (tiles the area adds, `osm-tiles.ts`):
 * an object the import holds is replaced by the new copy, so each object is kept once.
 * Output: rows per table. Side effects: replaces nothing else; the earlier import is dropped by `finish`.
 */
export async function loadIntoDatabase(
  host: OsmImportHost,
  run: ImportRun,
  projectId: string,
  file: string,
  planned: boolean,
  o: { replaceHeld?: boolean } = {},
): Promise<Record<string, number>> {
  const rows: Record<string, number> = {};
  await host.db.connection().execute(async (conn) => {
    await sql`SELECT pg_advisory_lock(${STAGE_LOCK})`.execute(conn);
    try {
      await host.tools.osm2pgsql(file, {
        schema: STAGE,
        planned,
        db: {
          host: host.config.db.host,
          port: host.config.db.port,
          name: host.config.db.name,
          user: "mobsimlab_app",
          password: host.config.secrets.db_app_password,
        },
      });
      check(host, run.id);
      await conn.transaction().execute(async (tx) => {
        for (const [table, cols] of Object.entries(OSM_TABLES)) {
          const list = ["osm_type", "osm_id", "tags", ...cols, "geom"].map((c) => sql.id(c));
          if (o.replaceHeld)
            await sql`
              DELETE FROM ${sql.table(`geo.${table}`)} h
              USING (SELECT DISTINCT osm_type, osm_id FROM ${sql.table(`${STAGE}.${table}`)}) s
              WHERE h.import_id = ${run.id}::uuid AND h.osm_type = s.osm_type AND h.osm_id = s.osm_id`.execute(
              tx,
            );
          const res = await sql`
            INSERT INTO ${sql.table(`geo.${table}`)} (project_id, import_id, ${sql.join(list)})
            SELECT ${projectId}::uuid, ${run.id}::uuid, ${sql.join(list)}
            FROM ${sql.table(`${STAGE}.${table}`)}`.execute(tx);
          rows[table] = Number(res.numAffectedRows ?? 0);
        }
      });
    } finally {
      try {
        for (const table of [...Object.keys(OSM_TABLES), "osm2pgsql_properties"])
          await sql`DROP TABLE IF EXISTS ${sql.table(`${STAGE}.${table}`)}`.execute(conn);
      } finally {
        await sql`SELECT pg_advisory_unlock(${STAGE_LOCK})`.execute(conn);
      }
    }
  });
  return rows;
}
