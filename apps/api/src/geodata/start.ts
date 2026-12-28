import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
  PayloadTooLargeException,
} from "@nestjs/common";
import { sql } from "kysely";
import { refuseWhenProposing } from "../agents/agent-call";
import { agentToolSlots } from "../agents/tool-slots";
import { dataLimits } from "../config/data-limits";
import { CONTINENTS, GeofabrikError, type GeofabrikRegion } from "../gateway/geofabrik.client";
import { type AreaPolygon, largestPolygon, polygonsBox, polygonsKm2 } from "../projects/area-polygons";
import { projectArea } from "../projects/project-area";
import type { ProjectActor } from "../projects/projects.service";
import type {
  DemUploadOptions,
  GeodataService,
  ImportKind,
  ImportMethod,
  ImportRun,
  ImportStatus,
} from "./geodata.service";
import { type Row, toRun } from "./import-rows";
import type { Box } from "./osm-tools";

/**
 * Starting map data imports (GeodataService): the Geofabrik regions an import needs, an OpenStreetMap or elevation
 * import of the project area, an uploaded or restored file, Cancel and removal, and getting again what an import
 * is missing. Each checks access first, records the import and puts it on its queue (`host.enqueue`). Called with
 * the service itself.
 */
export type ImportStartHost = Pick<
  GeodataService,
  "projects" | "db" | "settings" | "dirs" | "geofabrik" | "current" | "changed" | "enqueue" | "stop"
>;

/**
 * Purpose: the Geofabrik regions an import of the project area downloads: for each polygon the smallest region
 * holding it, each region once (a project across a border needs one per country).
 * Throws 400 naming a polygon no region holds, and Geofabrik's own answer (503 when it cannot be reached) when
 * its region index cannot be read.
 */
export async function regions(
  host: ImportStartHost,
  actor: ProjectActor,
  projectId: string,
): Promise<GeofabrikRegion[]> {
  await host.projects.access(actor, projectId, "read");
  const area = await requireArea(host, projectId);
  return regionsFor(host, area.polygons);
}

/**
 * Purpose: the Geofabrik regions whose extracts cover the polygons, one per polygon and never a continent.
 * Output: the regions, each once. Throws BadRequestException when a polygon has none.
 */
export async function regionsFor(
  host: ImportStartHost,
  polygons: readonly AreaPolygon[],
): Promise<GeofabrikRegion[]> {
  const out = new Map<string, GeofabrikRegion>();
  try {
    for (const p of polygons) {
      const box = polygonsBox([p])!;
      // Never a whole continent: a polygon across a border takes the countries it reaches instead.
      const held = (await host.geofabrik.regions(box)).filter((r) => !CONTINENTS.has(r.id));
      // A region already chosen for another polygon is reused when it holds this one too.
      const pick = held.find((r) => out.has(r.id)) ?? held[0];
      const picks = pick ? [pick] : await host.geofabrik.regionsCovering(p.ring, new Set(out.keys()));
      if (!picks.length)
        throw new BadRequestException(
          `No Geofabrik region holds the polygon ${p.name}. Use Overpass or upload an .osm.pbf file.`,
        );
      for (const r of picks) out.set(r.id, r);
    }
  } catch (e) {
    // The index could not be read (Syria test: the server had no route to Geofabrik): its reason, with its
    // status, for the planner, not a 500.
    if (e instanceof GeofabrikError) throw new HttpException(e.message, e.status);
    throw e;
  }
  return [...out.values()];
}

/**
 * Purpose: queue an OpenStreetMap import of the project area.
 * Inputs: the method (Overpass or a Geofabrik region; uploads go through `uploadPbf`), the region id for
 * Geofabrik, and whether planned roads are kept.
 */
export async function startOsm(
  host: ImportStartHost,
  actor: ProjectActor,
  projectId: string,
  o: { method: "overpass" | "geofabrik"; region?: string; planned: boolean },
): Promise<ImportRun> {
  await host.projects.access(actor, projectId, "edit");
  refuseWhenProposing(projectId);
  const area = await requireArea(host, projectId);
  const km2 = polygonsKm2(area.polygons);
  if (km2 > dataLimits().osmMaxAreaKm2)
    throw new BadRequestException(
      `The project area is ${Math.round(km2)} km², more than the ${dataLimits().osmMaxAreaKm2} km² an import accepts`,
    );
  // Overpass is used for each polygon of up to the limit, however many there are (it reads the tiles each one
  // touches).
  const largest = largestPolygon(area.polygons);
  if (o.method === "overpass" && largest && largest.km2 > host.settings.overpass.maxAreaKm2)
    throw new BadRequestException(
      `The polygon ${largest.name} is ${Math.round(largest.km2)} km²; Overpass is used for polygons of up to ${host.settings.overpass.maxAreaKm2} km². Split it into smaller polygons, pick a Geofabrik region or upload an .osm.pbf file.`,
    );
  const regions = o.method === "geofabrik" ? await regionsFor(host, area.polygons) : [];
  const run = await insert(host, actor, projectId, "osm", o.method, area, {
    planned: o.planned,
    ...(regions.length
      ? {
          region: { id: regions.map((r) => r.id).join("+"), name: regions.map((r) => r.name).join(", ") },
          regions: regions.map((r) => ({ id: r.id, name: r.name })),
        }
      : {}),
  });
  await supersedeOsm(host, projectId, run.id);
  host.enqueue(run.id, projectId, o.method === "overpass" ? "own" : "shared", {
    kind: "osm",
    planned: o.planned,
    regions,
  });
  return run;
}

/**
 * Purpose: take an uploaded `.osm.pbf` (streamed to the data volume, at most `maxPbfMb`) and queue its import.
 * Inputs: the request body stream and the file name for the record.
 */
export async function uploadPbf(
  host: ImportStartHost,
  actor: ProjectActor,
  projectId: string,
  body: NodeJS.ReadableStream,
  o: { fileName: string; planned: boolean },
): Promise<ImportRun> {
  await host.projects.access(actor, projectId, "edit");
  refuseWhenProposing(projectId);
  const area = await requireArea(host, projectId);
  const km2 = polygonsKm2(area.polygons);
  if (km2 > dataLimits().osmMaxAreaKm2)
    throw new BadRequestException(
      `The project area is ${Math.round(km2)} km², more than the ${dataLimits().osmMaxAreaKm2} km² an import accepts`,
    );
  await mkdir(host.dirs.uploads, { recursive: true });
  const file = join(host.dirs.uploads, `${randomUUID()}.osm.pbf`);
  const size = await saveUpload(host, body, file, dataLimits().osmPbfMaxMb);
  const run = await insert(host, actor, projectId, "osm", "upload", area, {
    planned: o.planned,
    upload: { name: o.fileName.slice(0, 200), bytes: size },
  });
  await supersedeOsm(host, projectId, run.id);
  host.enqueue(run.id, projectId, "shared", { kind: "osm", planned: o.planned, upload: file });
  return run;
}

/**
 * Purpose: bring back the OpenStreetMap extract a project file carried: queue its import into the new project,
 * as an uploaded file would be, keeping the method and Source the saved import had.
 * Inputs: the extract and what the file says about it. Output: the queued run, or null when the project has no
 * area to import into. Side effects: writes the extract to the data volume until the job has run.
 */
export async function restoreOsm(
  host: ImportStartHost,
  actor: ProjectActor,
  projectId: string,
  body: Buffer,
  o: { method: "overpass" | "geofabrik" | "upload"; planned: boolean; source: Record<string, unknown> },
): Promise<ImportRun | null> {
  await host.projects.access(actor, projectId, "edit");
  refuseWhenProposing(projectId);
  const area = await projectArea(host.db, projectId);
  if (!area) return null;
  await mkdir(host.dirs.uploads, { recursive: true });
  const file = join(host.dirs.uploads, `${randomUUID()}.osm.pbf`);
  await writeFile(file, body);
  const run = await insert(host, actor, projectId, "osm", o.method, area, {
    planned: o.planned,
    fromFile: true,
  });
  await supersedeOsm(host, projectId, run.id);
  host.enqueue(run.id, projectId, "shared", {
    kind: "osm",
    planned: o.planned,
    upload: file,
    restored: o.source,
  });
  return run;
}

/** Purpose: queue a Copernicus GLO-30 import of the project area. */
export async function startDem(
  host: ImportStartHost,
  actor: ProjectActor,
  projectId: string,
): Promise<ImportRun> {
  await host.projects.access(actor, projectId, "edit");
  refuseWhenProposing(projectId);
  const area = await requireArea(host, projectId);
  const km2 = polygonsKm2(area.polygons);
  if (km2 > dataLimits().demMaxAreaKm2)
    throw new BadRequestException(
      `The project area is ${Math.round(km2)} km², more than the ${dataLimits().demMaxAreaKm2} km² an elevation import accepts`,
    );
  const run = await insert(host, actor, projectId, "dem", "copernicus", area, {});
  host.enqueue(run.id, projectId, "shared", { kind: "dem" });
  return run;
}

/**
 * Purpose: take the planner's own elevation GeoTIFF (streamed to the data volume, at most `dem.maxUploadMb`) and
 * queue its import. It replaces the planner's earlier grid and wins over GLO-30 where it has heights.
 * Inputs: the request body and what the planner says about the grid (all optional but the file name).
 */
export async function uploadDem(
  host: ImportStartHost,
  actor: ProjectActor,
  projectId: string,
  body: NodeJS.ReadableStream,
  o: {
    fileName: string;
    crs?: string | null;
    sourceName?: string | null;
    licence?: string | null;
    accuracyM?: number | null;
  },
): Promise<ImportRun> {
  await host.projects.access(actor, projectId, "edit");
  refuseWhenProposing(projectId);
  const area = await requireArea(host, projectId);
  const km2 = polygonsKm2(area.polygons);
  if (km2 > dataLimits().demMaxAreaKm2)
    throw new BadRequestException(
      `The project area is ${Math.round(km2)} km², more than the ${dataLimits().demMaxAreaKm2} km² an elevation import accepts`,
    );
  await mkdir(host.dirs.uploads, { recursive: true });
  const file = join(host.dirs.uploads, `${randomUUID()}.tif`);
  const size = await saveUpload(host, body, file, dataLimits().demUploadMaxMb);
  const options: DemUploadOptions = {
    upload: { name: o.fileName.slice(0, 200), bytes: size },
    crs: o.crs?.trim() || null,
    sourceName: o.sourceName?.trim() || null,
    licence: o.licence?.trim() || null,
    accuracyM: o.accuracyM ?? null,
  };
  const run = await insert(host, actor, projectId, "dem_upload", "geotiff", area, options);
  host.enqueue(run.id, projectId, "shared", { kind: "dem_upload", file, options });
  return run;
}

/** Purpose: cancel a queued or running import. Already finished imports are left as they are. */
export async function cancel(
  host: ImportStartHost,
  actor: ProjectActor,
  projectId: string,
  importId: string,
): Promise<ImportRun> {
  await host.projects.access(actor, projectId, "edit");
  refuseWhenProposing(projectId);
  const { rows } = await sql<Row>`
    UPDATE geo.import SET status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END,
      finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END
    WHERE id = ${importId} AND project_id = ${projectId} RETURNING *`.execute(host.db);
  const row = rows[0];
  if (!row) throw new NotFoundException("import not found");
  if (row.status === "running") host.stop(importId);
  return toRun(row);
}

/**
 * Purpose: remove an import of the project (the planner's own elevation grid, or any finished import) and the
 * data it brought.
 */
export async function remove(
  host: ImportStartHost,
  actor: ProjectActor,
  projectId: string,
  importId: string,
): Promise<void> {
  await host.projects.access(actor, projectId, "edit");
  refuseWhenProposing(projectId);
  const { rows } = await sql<{ status: ImportStatus }>`
    SELECT status FROM geo.import WHERE id = ${importId} AND project_id = ${projectId}`.execute(host.db);
  if (!rows[0]) throw new NotFoundException("import not found");
  if (rows[0].status === "running" || rows[0].status === "queued")
    throw new ConflictException("Cancel the import first");
  await sql`DELETE FROM geo.import WHERE id = ${importId}`.execute(host.db);
  await rm(join(host.dirs.project(projectId), `area-${importId}.osm.pbf`), { force: true });
  host.changed(projectId);
}

/**
 * Purpose: get again what the project's current import of a kind is missing: the same import is run again, and
 * what it already had comes from the download caches (Overpass tiles, region files, GLO-30 cells), so only the
 * missing pieces are downloaded. Throws 404 without an import, 409 for an uploaded file (upload it again).
 */
export async function fetchMissing(
  host: ImportStartHost,
  actor: ProjectActor,
  projectId: string,
  kind: "osm" | "dem",
): Promise<ImportRun> {
  // Checked first: someone who may not change the project learns nothing about it or its imports (code review
  // 2026-12-21, M13).
  await host.projects.access(actor, projectId, "edit");
  const run = await host.current(projectId, kind);
  if (!run) throw new NotFoundException("The project has no such import");
  if (run.method !== "overpass" && run.method !== "geofabrik" && run.method !== "copernicus")
    throw new ConflictException("This data came from an uploaded file: upload the file again");
  if (kind === "dem") return startDem(host, actor, projectId);
  return startOsm(host, actor, projectId, {
    method: run.method === "overpass" ? "overpass" : "geofabrik",
    planned: run.options.planned === true,
  });
}

/**
 * Purpose: cancel the project's OpenStreetMap imports still queued or running when a newer one is asked for:
 * its data would replace theirs, and the planner who gave up on a slow download and uploaded a file instead
 * should not wait for that download.
 */
export async function supersedeOsm(host: ImportStartHost, projectId: string, by: string): Promise<void> {
  const { rows } = await sql<{ id: string; status: ImportStatus }>`
    UPDATE geo.import SET status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END,
      finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END
    WHERE project_id = ${projectId} AND kind = 'osm' AND id <> ${by} AND status IN ('queued', 'running')
    RETURNING id, status`.execute(host.db);
  for (const r of rows) if (r.status === "running") host.stop(r.id);
}

/** Purpose: the project's area, refusing when none is drawn. Output: its box and polygons. */
export async function requireArea(host: ImportStartHost, projectId: string) {
  const area = await projectArea(host.db, projectId);
  if (!area)
    throw new BadRequestException(
      "Draw the project area first (Project preferences, Project area): the import covers it",
    );
  return area;
}

/**
 * Purpose: add a queued import for the project and log it on the project in one transaction.
 * Output: the new import. Side effects: an INSERT into geo.import and a project log entry.
 */
export async function insert(
  host: ImportStartHost,
  actor: ProjectActor,
  projectId: string,
  kind: ImportKind,
  method: ImportMethod,
  area: { bbox: Box; polygons: readonly AreaPolygon[] },
  options: Record<string, unknown>,
): Promise<ImportRun> {
  // The polygons the import covers, for its jobs and for whether it still covers the area later.
  const stored = { ...options, area: area.polygons };
  const run = await host.db.transaction().execute(async (tx) => {
    const { rows } = await sql<Row>`
      INSERT INTO geo.import (project_id, kind, method, bbox, buffer_km, options, requested_by)
      VALUES (${projectId}, ${kind}, ${method}, ${area.bbox}::double precision[], 0,
              ${JSON.stringify(stored)}::jsonb, ${actor.userId})
      RETURNING *`.execute(tx);
    await host.projects.logProject(
      actor,
      projectId,
      `geodata.import.${kind}`,
      null,
      // The polygons' count, not their corners: the audit record says what was asked, the import keeps where.
      { method, options: { ...options, polygons: area.polygons.length } },
      tx,
    );
    return toRun(rows[0]!);
  });
  return run;
}

/** Purpose: stream an upload to a file, refusing more than `maxMb`. Output: bytes written. */
export async function saveUpload(
  host: ImportStartHost,
  body: NodeJS.ReadableStream,
  file: string,
  maxMb: number,
): Promise<number> {
  let bytes = 0;
  const max = maxMb * 1024 * 1024;
  const count = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      bytes += chunk.length;
      if (bytes > max) return cb(new PayloadTooLargeException(`The file is larger than ${maxMb} MB`));
      cb(null, chunk);
    },
  });
  try {
    // An agent's import of a link waits here on the download: its tool slot goes to other agents meanwhile
    // (code review 2026-12-21, M8). Outside an agent's call this just runs.
    await agentToolSlots.outside(() => pipeline(body, count, createWriteStream(file)));
  } catch (e) {
    await rm(file, { force: true });
    throw e;
  }
  if (bytes === 0) {
    await rm(file, { force: true });
    throw new BadRequestException("The file is empty");
  }
  return bytes;
}
