import { sql } from "kysely";
import { type AreaPolygon, storedPolygons } from "../projects/area-polygons";
import type { GeodataService, ImportKind, ImportMethod, ImportRun, ImportStatus } from "./geodata.service";
import type { Box } from "./osm-tools";

/**
 * The rows of `geo.import` and the steps every map data import shares (GeodataService): its progress, its end as
 * done or failed, and a Cancel seen between steps. The service and the import parts (`osm-import.ts`) call these
 * with the service itself, so a test that swaps a client or watches `changed` sees every call.
 */
export type ImportRowsHost = Pick<GeodataService, "db" | "log" | "cancelled" | "changed">;

/** Columns copied from each staging table into `geo.<table>`, after osm_type, osm_id and tags. */
export const OSM_TABLES: Record<string, string[]> = {
  osm_way_road: [
    "highway",
    "name",
    "oneway",
    "maxspeed",
    "lanes",
    "bridge",
    "tunnel",
    "layer",
    "is_cycle",
    "is_foot",
  ],
  osm_way_rail: ["railway", "name", "bridge", "tunnel", "layer"],
  osm_building: ["building", "levels", "height"],
  osm_landuse: ["class", "value"],
  osm_water: ["class", "value"],
  osm_pt: ["name", "kind"],
  osm_poi: ["class", "name"],
  osm_barrier: ["barrier"],
  osm_place: ["place", "name"],
  osm_structure: ["kind", "carries", "layer"],
};

/** Raised inside a job when the planner cancelled it. */
export class Cancelled extends Error {}

/** A row of `geo.import` as the database gives it. */
export interface Row {
  id: string;
  kind: ImportKind;
  method: ImportMethod;
  status: ImportStatus;
  bbox: number[];
  buffer_km: string;
  options: Record<string, unknown>;
  progress: ImportRun["progress"];
  stats: Record<string, unknown>;
  source: Record<string, unknown>;
  error: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
}

/** Purpose: an import row as the API gives it. */
export function toRun(r: Row): ImportRun {
  return {
    id: r.id,
    kind: r.kind,
    method: r.method,
    status: r.status,
    bbox: r.bbox.map(Number) as Box,
    bufferKm: Number(r.buffer_km),
    options: r.options,
    progress: r.progress,
    stats: r.stats,
    source: r.source,
    error: r.error,
    createdAt: r.created_at.toISOString(),
    startedAt: r.started_at?.toISOString() ?? null,
    finishedAt: r.finished_at?.toISOString() ?? null,
  };
}

/** Purpose: the polygons an import covers (`options.area`); none for imports from before polygons. */
export function importPolygons(r: ImportRun): AreaPolygon[] {
  return storedPolygons(r.options?.area);
}

/** Purpose: stop a job between steps when its import was cancelled. Throws `Cancelled`. */
export function check(host: ImportRowsHost, id: string): void {
  if (host.cancelled.has(id)) throw new Cancelled();
}

/** Purpose: record an import's status, whether it started now, and its progress; what is not given stays. */
export async function mark(
  host: ImportRowsHost,
  id: string,
  o: { status?: ImportStatus; started?: boolean; progress?: ImportRun["progress"] },
): Promise<void> {
  await sql`
    UPDATE geo.import SET
      status = COALESCE(${o.status ?? null}, status),
      started_at = CASE WHEN ${o.started ?? false} THEN now() ELSE started_at END,
      progress = COALESCE(${o.progress ? JSON.stringify(o.progress) : null}::jsonb, progress)
    WHERE id = ${id}`.execute(host.db);
}

/**
 * Purpose: end an import as cancelled (a Cancel) or failed with its error, and drop the rows and elevation tiles it
 * wrote.
 */
export async function fail(host: ImportRowsHost, id: string, e: unknown): Promise<void> {
  // A request aborted by Cancel fails with its client's error; it is still a cancellation.
  const cancelled = e instanceof Cancelled || host.cancelled.has(id);
  if (!cancelled) host.log.warn(`Import ${id} failed: ${(e as Error).message}`);
  await sql`
    UPDATE geo.import SET status = ${cancelled ? "cancelled" : "failed"}, finished_at = now(),
      error = ${cancelled ? null : String((e as Error).message ?? e).slice(0, 2_000)}
    WHERE id = ${id}`.execute(host.db);
  // Rows written before the failure belong to the failed run; drop them.
  await sql`DELETE FROM geo.dem_tile WHERE import_id = ${id}`.execute(host.db);
  for (const table of Object.keys(OSM_TABLES))
    await sql`DELETE FROM ${sql.table(`geo.${table}`)} WHERE import_id = ${id}`.execute(host.db);
}

/** Purpose: mark a run done and drop the project's earlier finished runs of the same kind with their data. */
export async function finish(
  host: ImportRowsHost,
  run: ImportRun,
  projectId: string,
  stats: Record<string, unknown>,
  source: Record<string, unknown>,
): Promise<void> {
  await host.db.transaction().execute(async (tx) => {
    await sql`
      UPDATE geo.import SET status = 'done', finished_at = now(), progress = '{}'::jsonb,
        stats = ${JSON.stringify(stats)}::jsonb, source = ${JSON.stringify(source)}::jsonb
      WHERE id = ${run.id}`.execute(tx);
    await sql`
      DELETE FROM geo.import WHERE project_id = ${projectId} AND kind = ${run.kind} AND id <> ${run.id}
        AND status IN ('done', 'failed', 'cancelled')`.execute(tx);
  });
  host.changed(projectId);
}

/** Purpose: an import by its id, or null. */
export async function get(host: ImportRowsHost, id: string): Promise<ImportRun | null> {
  const { rows } = await sql<Row>`SELECT * FROM geo.import WHERE id = ${id}`.execute(host.db);
  return rows[0] ? toRun(rows[0]) : null;
}
