import { stat } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "kysely";
import { dataLimits } from "../config/data-limits";
import {
  type AreaDetail,
  type AreaPolygon,
  areaTiles,
  largestPolygon,
  polygonsCover,
  polygonsKm2,
} from "../projects/area-polygons";
import { projectArea } from "../projects/project-area";
import type { ProjectActor } from "../projects/projects.service";
import type { DataProblem, GeodataService, ImportKind, ImportRun, MissingPiece } from "./geodata.service";
import { OSM_TABLES, type Row, importPolygons, toRun } from "./import-rows";

/**
 * What the import panel and the data check read (GeodataService): the project area with the current and latest
 * import of each kind, whether the current imports are whole, and where an OpenStreetMap import keeps its extract.
 * Called with the service itself.
 */
export type ImportStatusHost = Pick<GeodataService, "projects" | "db" | "settings" | "dirs">;

/**
 * Purpose: what the import panel shows: the project area, the current and latest import of each kind, whether
 * the current imports still cover the area, and the limits.
 */
export async function status(host: ImportStatusHost, actor: ProjectActor, projectId: string) {
  const role = await host.projects.access(actor, projectId, "read");
  const area = await projectArea(host.db, projectId);
  const { rows } = await sql<Row>`
    SELECT * FROM geo.import WHERE project_id = ${projectId} ORDER BY created_at DESC LIMIT 30`.execute(
    host.db,
  );
  const runs = rows.map(toRun);
  const of = (kind: ImportKind) => ({
    current: runs.find((r) => r.kind === kind && r.status === "done") ?? null,
    latest: runs.find((r) => r.kind === kind) ?? null,
  });
  // An import covers the area when its polygons hold today's (imports before 2026-11-19 recorded a box only).
  const covers = (r: ImportRun | null) => !!r && !!area && polygonsCover(importPolygons(r), area.polygons);
  // It matches the area when it covers it and holds nothing more: no polygon the planner has since removed or
  // made smaller.
  const matches = (r: ImportRun | null) => covers(r) && polygonsCover(area!.polygons, importPolygons(r!));
  const osm = of("osm");
  // Past the size an import takes the data does not follow the area: no count of tiles still to fetch then.
  const tiles =
    area && osm.current && polygonsKm2(area.polygons) <= dataLimits().osmMaxAreaKm2
      ? await osmTiles(host, osm.current, area.polygons)
      : null;
  const dem = of("dem");
  const demUpload = of("dem_upload");
  const areaKm2 = area ? Math.round(polygonsKm2(area.polygons) * 10) / 10 : null;
  const largest = area ? largestPolygon(area.polygons) : null;
  const largestKm2 = largest ? Math.round(largest.km2 * 10) / 10 : null;
  return {
    canImport: role === "owner" || role === "editor",
    area: area ? { ...area, areaKm2, largestKm2 } : null,
    osm: { ...osm, coversDrawing: covers(osm.current), matchesDrawing: matches(osm.current), tiles },
    dem: { ...dem, coversDrawing: covers(dem.current), matchesDrawing: matches(dem.current) },
    demUpload,
    // Overpass reads each polygon's tiles: it is the size of the largest polygon that counts, not the total.
    suggestedMethod:
      largestKm2 !== null && largestKm2 > host.settings.overpass.maxAreaKm2 ? "geofabrik" : "overpass",
    limits: {
      overpassMaxKm2: host.settings.overpass.maxAreaKm2,
      osmMaxAreaKm2: dataLimits().osmMaxAreaKm2,
      demMaxAreaKm2: dataLimits().demMaxAreaKm2,
      maxPbfMb: dataLimits().osmPbfMaxMb,
      demUploadMaxMb: dataLimits().demUploadMaxMb,
    },
  };
}

/**
 * Purpose: how many of the map tiles the area needs the OpenStreetMap import holds at the detail needed, for Map
 * data's "downloaded for N of M tiles" (the rest is read online). An import from before tile bookkeeping holds the
 * tiles of its polygons. Output: `{ held, needed }`.
 */
async function osmTiles(
  host: ImportStatusHost,
  run: ImportRun,
  polygons: readonly AreaPolygon[],
): Promise<{ held: number; needed: number }> {
  const needed = areaTiles(polygons);
  const { rows } = await sql<{ x: number; y: number; detail: AreaDetail }>`
    SELECT x, y, detail FROM geo.osm_tile WHERE import_id = ${run.id}`.execute(host.db);
  const have = new Map(
    (rows.length ? rows : areaTiles(importPolygons(run))).map((t) => [`${t.x}/${t.y}`, t.detail]),
  );
  const held = needed.filter((t) => {
    const d = have.get(`${t.x}/${t.y}`);
    return d === "full" || (d === "main" && t.detail === "main");
  }).length;
  return { held, needed: needed.length };
}

/** Purpose: the project's current import of a kind, or null. */
export async function current(
  host: ImportStatusHost,
  projectId: string,
  kind: ImportKind,
): Promise<ImportRun | null> {
  const { rows } = await sql<Row>`
    SELECT * FROM geo.import WHERE project_id = ${projectId} AND kind = ${kind} AND status = 'done'
    ORDER BY finished_at DESC LIMIT 1`.execute(host.db);
  return rows[0] ? toRun(rows[0]) : null;
}

/**
 * Purpose: check that the project's current imports are whole: the pieces each one could not get when it ran,
 * the extract file it keeps (there, and as large as when written) and its rows and elevation tiles in the
 * database (as many as it wrote). Output: per kind, the import checked and what is missing or damaged.
 */
export async function checkData(host: ImportStatusHost, actor: ProjectActor, projectId: string) {
  await host.projects.access(actor, projectId, "read");
  const out: { kind: ImportKind; importId: string; pieces: number | null; problems: DataProblem[] }[] = [];
  for (const kind of ["osm", "dem", "dem_upload"] as const) {
    const run = await current(host, projectId, kind);
    if (!run) continue;
    const st = run.stats ?? {};
    const problems: DataProblem[] = Array.isArray(st.missing)
      ? (st.missing as MissingPiece[]).map((m) => ({ problem: "missing" as const, ...m }))
      : [];
    if (kind === "osm") {
      const size = await stat(extractPath(host, projectId, run.id)).then(
        (f) => f.size,
        () => null,
      );
      if (size === null) problems.push({ problem: "file_missing" });
      else if (typeof st.extractBytes === "number" && size !== st.extractBytes)
        problems.push({ problem: "file_damaged" });
      const rows = (st.rows ?? {}) as Record<string, unknown>;
      for (const table of Object.keys(OSM_TABLES)) {
        if (typeof rows[table] !== "number") continue;
        const { rows: found } = await sql<{ n: string }>`
          SELECT count(*) AS n FROM ${sql.table(`geo.${table}`)} WHERE import_id = ${run.id}`.execute(
          host.db,
        );
        const n = Number(found[0]?.n ?? 0);
        if (n !== rows[table]) problems.push({ problem: "rows", table, found: n, expected: rows[table] });
      }
    } else if (typeof st.tiles === "number") {
      const { rows: found } = await sql<{ n: string }>`
        SELECT count(*) AS n FROM geo.dem_tile WHERE import_id = ${run.id}`.execute(host.db);
      const n = Number(found[0]?.n ?? 0);
      if (n !== st.tiles) problems.push({ problem: "tiles", found: n, expected: st.tiles });
    }
    out.push({
      kind,
      importId: run.id,
      pieces: typeof st.pieces === "number" ? st.pieces : null,
      problems,
    });
  }
  return { complete: out.every((c) => !c.problems.length), imports: out };
}

/** Purpose: the extract a finished OSM import keeps for the street tiles. */
export function extractPath(host: ImportStatusHost, projectId: string, importId: string): string {
  return join(host.dirs.project(projectId), `area-${importId}.osm.pbf`);
}
