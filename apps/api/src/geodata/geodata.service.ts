import { randomUUID } from "node:crypto";
import { agentToolSlots } from "../agents/tool-slots";
import { availableParallelism } from "node:os";
import { refuseWhenProposing } from "../agents/agent-call";
import { createWriteStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  BadRequestException,
  ConflictException,
  Inject,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  Optional,
  PayloadTooLargeException,
} from "@nestjs/common";
import { sql } from "kysely";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { DATABASE, type Database } from "../db/database";
import {
  CopernicusDemClient,
  type DemWindow,
  DemError,
  TERRAIN_SOURCE,
  cellName,
} from "../gateway/copernicus-dem.client";
import { TERRAIN_TILES_SOURCE, TerrainTilesClient } from "../gateway/terrain-tiles.client";
import {
  CONTINENTS,
  type DownloadedExtract,
  GeofabrikClient,
  GeofabrikError,
  type GeofabrikRegion,
} from "../gateway/geofabrik.client";
import { OverpassClient, OverpassError, overpassEndpoint } from "../gateway/overpass.client";
import {
  type AreaPolygon,
  boxMeetsPolygons,
  largestPolygon,
  polygonsBox,
  polygonsCover,
  polygonsGeoJson,
  polygonsKm2,
  storedPolygons,
} from "../projects/area-polygons";
import { dataLimits } from "../config/data-limits";
import { projectArea } from "../projects/project-area";
import { mainRoadsOnlyTiles } from "./main-roads";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";

import { cutTiles, type DemTile, encodeValues, tileBounds } from "./dem-tiles";
import { DemUploadError, resampleDem } from "./dem-upload";
import { type ImportLane, ImportLanes } from "./import-lanes";
import { type Box, OsmTools } from "./osm-tools";
import { fetchArea } from "./overpass-import";
import { type GeodataSettings, geodataDirs, geodataSettings } from "./settings";
import { inBackground } from "../logging/activity";
import { JobQueue, type JobQueueSpec } from "../jobs/job-queue";
import { LiveHub } from "../collab/live.hub";

/** Kinds of import (db/migrations/0017). */
export type ImportKind = "osm" | "dem" | "dem_upload";
export type ImportMethod = "overpass" | "geofabrik" | "upload" | "copernicus" | "geotiff";
export type ImportStatus = "queued" | "running" | "done" | "failed" | "cancelled";

/**
 * A piece an import could not get when it ran (`stats.missing`): an Overpass tile ("west,south,east,north"), an
 * OpenStreetMap region (its name) or an elevation cell (its name). The web app words it in the planner's language.
 */
export interface MissingPiece {
  piece: "overpass_tile" | "osm_region" | "dem_cell";
  name: string;
}

/** What Check data finds missing or damaged in a current import, worded by the web app. */
export type DataProblem =
  | ({ problem: "missing" } & MissingPiece)
  | { problem: "file_missing" }
  | { problem: "file_damaged" }
  | { problem: "rows"; table: string; found: number; expected: number }
  | { problem: "tiles"; found: number; expected: number };

/** One import run as the API answers it. */
export interface ImportRun {
  id: string;
  kind: ImportKind;
  method: ImportMethod;
  status: ImportStatus;
  bbox: Box;
  bufferKm: number;
  options: Record<string, unknown>;
  progress: { step?: string; done?: number; total?: number };
  stats: Record<string, unknown>;
  source: Record<string, unknown>;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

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
class Cancelled extends Error {}

interface Row {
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

function toRun(r: Row): ImportRun {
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

/** What a map data import does beyond what its row holds: the regions, an uploaded file and what it says. */
export type MapDataTask =
  | {
      kind: "osm";
      planned: boolean;
      regions?: GeofabrikRegion[];
      /** An uploaded or restored extract on the data volume, removed once the import has run. */
      upload?: string;
      /** The Source of the import a project file's extract came from; the run keeps it. */
      restored?: Record<string, unknown>;
    }
  | { kind: "dem" }
  | { kind: "dem_upload"; file: string; options: DemUploadOptions };

/** What the planner says of their own elevation grid. */
export type DemUploadOptions = {
  upload: { name: string; bytes: number };
  crs: string | null;
  sourceName: string | null;
  licence: string | null;
  accuracyM: number | null;
};

/** A map data import on a queue (ADR-0054): its row, its project and what it does. */
export interface MapDataJob {
  importId: string;
  projectId: string;
  task: MapDataTask;
}

/**
 * The map data imports' queues (ADR-0054), as the lanes run them in the API (`import-lanes.ts`): imports that read
 * shared downloads or an uploaded file one at a time; Overpass imports one at a time per project, several projects
 * at once. A job whose jobs process stopped is not taken again: the import is marked failed (`failLost`), as an API
 * restart did. A cancelled import stops within `renewSeconds`.
 */
export const MAP_DATA_QUEUE: JobQueueSpec = {
  name: "map-data-import",
  atOnce: 1,
  expireInSeconds: 12 * 3600,
  retryLimit: 0,
  renewSeconds: 5,
};
export const OVERPASS_QUEUE: JobQueueSpec = {
  name: "map-data-overpass",
  atOnce: 4,
  expireInSeconds: 12 * 3600,
  retryLimit: 0,
  renewSeconds: 5,
  policy: "singleton",
};

/** How often the jobs process looks for imports whose job ended without ending the import. */
const LOST_IMPORT_SWEEP_MS = 5 * 60_000;

/**
 * Imports OpenStreetMap data and elevation into PostGIS per project area (06-gis §2 and §4, ADR-0046).
 * Imports run in the jobs process from the map data queues (`MOBSIMLAB_JOBS=queue`, ADR-0054), or in the
 * process that starts them, in their lanes (`import-lanes.ts`); their state is in `geo.import`, so the panel shows
 * progress and the result after a reload. An import whose process stopped while it ran is marked failed. Owners and Editors start imports; every member reads them.
 */
@Injectable()
export class GeodataService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("Geodata");
  readonly settings: GeodataSettings;
  private readonly dirs: ReturnType<typeof geodataDirs>;
  private readonly tools: OsmTools;
  private readonly geofabrik: GeofabrikClient;
  private readonly overpass: OverpassClient;
  private readonly lanes = new ImportLanes();
  private readonly cancelled = new Set<string>();
  /** One per running import: aborted on Cancel, so a download under way stops at once, not at the next step. */
  private readonly aborts = new Map<string, AbortController>();
  /** Called when an import finishes, so readers drop what they cached for the project. */
  private readonly listeners: Array<(projectId: string) => void> = [];
  /** Imports being put on their queue (tests wait for them, `idle`). */
  private readonly sending = new Set<Promise<void>>();
  /** The jobs process's look for lost imports (`workQueue`). */
  private sweep: NodeJS.Timeout | null = null;
  /** In the API: projects whose import changes are being looked at, and their finished imports seen last. */
  private readonly moving = new Map<string, NodeJS.Timeout>();
  private readonly finished = new Map<string, string>();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
    private readonly dem: CopernicusDemClient,
    /** Heights for cells the GLO-30 bucket cannot give; none when MOBSIMLAB_TERRAIN_TILES=off. */
    @Optional() private readonly terrainTiles?: TerrainTilesClient,
    @Optional() private readonly jobs?: JobQueue,
    @Optional() live?: LiveHub,
  ) {
    // Imports on the queue end in the jobs process, and are removed in the API: each process learns of the other's
    // changes from the database's announcements, and drops what its readers kept.
    if (jobs?.queued) {
      live?.watch((projectId, kind) => kind === "imports" && this.importsMoved(projectId));
      live?.watchMissed((since) => void this.importsMissed(since));
    }
    this.settings = geodataSettings();
    this.dirs = geodataDirs(this.settings);
    this.tools = new OsmTools(this.settings.toolTimeoutMin * 60_000);
    this.geofabrik = new GeofabrikClient({
      baseUrl: this.settings.geofabrikUrl,
      mirrors: this.settings.extractMirrors,
      dir: this.dirs.geofabrik,
      cacheDays: this.settings.geofabrikCacheDays,
      maxCacheBytes: this.settings.geofabrikCacheMb * 1024 * 1024,
      maxBytes: () => dataLimits().osmPbfMaxMb * 1024 * 1024,
      timeoutMs: 60_000,
      fetchImpl: (...a) => fetch(...a),
    });
    const op = this.settings.overpass;
    this.overpass = new OverpassClient({
      timeoutMs: (op.queryTimeoutS + 30) * 1000,
      maxBytes: op.maxResponseMb * 1024 * 1024,
      minIntervalMs: op.intervalS * 1000,
      backoffMs: [2_000, 4_000, 8_000, 16_000, 32_000],
      retryTimeouts: false,
    });
  }

  /** Purpose: mark imports left queued or running by a stopped server as failed. */
  async onApplicationBootstrap(): Promise<void> {
    // Imports on the queue outlive an API restart; the jobs process settles the ones it lost (`workQueue`).
    if (this.jobs?.queued) return;
    // Before any import starts: a removal must not overlap a download and its cut.
    await this.pruneDownloads();
    try {
      await sql`UPDATE geo.import SET status = 'failed', finished_at = now(),
                error = 'The server restarted during the import. Start it again.'
                WHERE status IN ('queued', 'running')`.execute(this.db);
    } catch (e) {
      this.log.warn(`Could not settle unfinished imports: ${(e as Error).message}`);
    }
  }

  /** Purpose: be told when a project's imported data changes. */
  onChange(fn: (projectId: string) => void): void {
    this.listeners.push(fn);
  }

  /**
   * Purpose: what the import panel shows: the project area, the current and latest import of each kind, whether
   * the current imports still cover the area, and the limits.
   */
  async status(actor: ProjectActor, projectId: string) {
    const role = await this.projects.access(actor, projectId, "read");
    const area = await projectArea(this.db, projectId);
    const { rows } = await sql<Row>`
      SELECT * FROM geo.import WHERE project_id = ${projectId} ORDER BY created_at DESC LIMIT 30`.execute(
      this.db,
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
    const dem = of("dem");
    const demUpload = of("dem_upload");
    const areaKm2 = area ? Math.round(polygonsKm2(area.polygons) * 10) / 10 : null;
    const largest = area ? largestPolygon(area.polygons) : null;
    const largestKm2 = largest ? Math.round(largest.km2 * 10) / 10 : null;
    return {
      canImport: role === "owner" || role === "editor",
      area: area ? { ...area, areaKm2, largestKm2 } : null,
      osm: { ...osm, coversDrawing: covers(osm.current), matchesDrawing: matches(osm.current) },
      dem: { ...dem, coversDrawing: covers(dem.current), matchesDrawing: matches(dem.current) },
      demUpload,
      // Overpass reads each polygon's tiles: it is the size of the largest polygon that counts, not the total.
      suggestedMethod:
        largestKm2 !== null && largestKm2 > this.settings.overpass.maxAreaKm2 ? "geofabrik" : "overpass",
      limits: {
        overpassMaxKm2: this.settings.overpass.maxAreaKm2,
        osmMaxAreaKm2: dataLimits().osmMaxAreaKm2,
        demMaxAreaKm2: dataLimits().demMaxAreaKm2,
        maxPbfMb: dataLimits().osmPbfMaxMb,
        demUploadMaxMb: dataLimits().demUploadMaxMb,
      },
    };
  }

  /**
   * Purpose: the Geofabrik regions an import of the project area downloads: for each polygon the smallest region
   * holding it, each region once (a project across a border needs one per country).
   * Throws 400 naming a polygon no region holds, and Geofabrik's own answer (503 when it cannot be reached) when
   * its region index cannot be read.
   */
  async regions(actor: ProjectActor, projectId: string): Promise<GeofabrikRegion[]> {
    await this.projects.access(actor, projectId, "read");
    const area = await this.requireArea(projectId);
    return this.regionsFor(area.polygons);
  }

  private async regionsFor(polygons: readonly AreaPolygon[]): Promise<GeofabrikRegion[]> {
    const out = new Map<string, GeofabrikRegion>();
    try {
      for (const p of polygons) {
        const box = polygonsBox([p])!;
        // Never a whole continent: a polygon across a border takes the countries it reaches instead.
        const held = (await this.geofabrik.regions(box)).filter((r) => !CONTINENTS.has(r.id));
        // A region already chosen for another polygon is reused when it holds this one too.
        const pick = held.find((r) => out.has(r.id)) ?? held[0];
        const picks = pick ? [pick] : await this.geofabrik.regionsCovering(p.ring, new Set(out.keys()));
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
  async startOsm(
    actor: ProjectActor,
    projectId: string,
    o: { method: "overpass" | "geofabrik"; region?: string; planned: boolean },
  ): Promise<ImportRun> {
    await this.projects.access(actor, projectId, "edit");
    refuseWhenProposing(projectId);
    const area = await this.requireArea(projectId);
    const km2 = polygonsKm2(area.polygons);
    if (km2 > dataLimits().osmMaxAreaKm2)
      throw new BadRequestException(
        `The project area is ${Math.round(km2)} km², more than the ${dataLimits().osmMaxAreaKm2} km² an import accepts`,
      );
    // Overpass is used for each polygon of up to the limit, however many there are (it reads the tiles each one
    // touches).
    const largest = largestPolygon(area.polygons);
    if (o.method === "overpass" && largest && largest.km2 > this.settings.overpass.maxAreaKm2)
      throw new BadRequestException(
        `The polygon ${largest.name} is ${Math.round(largest.km2)} km²; Overpass is used for polygons of up to ${this.settings.overpass.maxAreaKm2} km². Split it into smaller polygons, pick a Geofabrik region or upload an .osm.pbf file.`,
      );
    const regions = o.method === "geofabrik" ? await this.regionsFor(area.polygons) : [];
    const run = await this.insert(actor, projectId, "osm", o.method, area, {
      planned: o.planned,
      ...(regions.length
        ? {
            region: { id: regions.map((r) => r.id).join("+"), name: regions.map((r) => r.name).join(", ") },
            regions: regions.map((r) => ({ id: r.id, name: r.name })),
          }
        : {}),
    });
    await this.supersedeOsm(projectId, run.id);
    this.enqueue(run.id, projectId, o.method === "overpass" ? "own" : "shared", {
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
  async uploadPbf(
    actor: ProjectActor,
    projectId: string,
    body: NodeJS.ReadableStream,
    o: { fileName: string; planned: boolean },
  ): Promise<ImportRun> {
    await this.projects.access(actor, projectId, "edit");
    refuseWhenProposing(projectId);
    const area = await this.requireArea(projectId);
    const km2 = polygonsKm2(area.polygons);
    if (km2 > dataLimits().osmMaxAreaKm2)
      throw new BadRequestException(
        `The project area is ${Math.round(km2)} km², more than the ${dataLimits().osmMaxAreaKm2} km² an import accepts`,
      );
    await mkdir(this.dirs.uploads, { recursive: true });
    const file = join(this.dirs.uploads, `${randomUUID()}.osm.pbf`);
    const size = await this.saveUpload(body, file, dataLimits().osmPbfMaxMb);
    const run = await this.insert(actor, projectId, "osm", "upload", area, {
      planned: o.planned,
      upload: { name: o.fileName.slice(0, 200), bytes: size },
    });
    await this.supersedeOsm(projectId, run.id);
    this.enqueue(run.id, projectId, "shared", { kind: "osm", planned: o.planned, upload: file });
    return run;
  }

  /**
   * Purpose: bring back the OpenStreetMap extract a project file carried: queue its import into the new project,
   * as an uploaded file would be, keeping the method and Source the saved import had.
   * Inputs: the extract and what the file says about it. Output: the queued run, or null when the project has no
   * area to import into. Side effects: writes the extract to the data volume until the job has run.
   */
  async restoreOsm(
    actor: ProjectActor,
    projectId: string,
    body: Buffer,
    o: { method: "overpass" | "geofabrik" | "upload"; planned: boolean; source: Record<string, unknown> },
  ): Promise<ImportRun | null> {
    await this.projects.access(actor, projectId, "edit");
    refuseWhenProposing(projectId);
    const area = await projectArea(this.db, projectId);
    if (!area) return null;
    await mkdir(this.dirs.uploads, { recursive: true });
    const file = join(this.dirs.uploads, `${randomUUID()}.osm.pbf`);
    await writeFile(file, body);
    const run = await this.insert(actor, projectId, "osm", o.method, area, {
      planned: o.planned,
      fromFile: true,
    });
    await this.supersedeOsm(projectId, run.id);
    this.enqueue(run.id, projectId, "shared", {
      kind: "osm",
      planned: o.planned,
      upload: file,
      restored: o.source,
    });
    return run;
  }

  /** Purpose: queue a Copernicus GLO-30 import of the project area. */
  async startDem(actor: ProjectActor, projectId: string): Promise<ImportRun> {
    await this.projects.access(actor, projectId, "edit");
    refuseWhenProposing(projectId);
    const area = await this.requireArea(projectId);
    const km2 = polygonsKm2(area.polygons);
    if (km2 > dataLimits().demMaxAreaKm2)
      throw new BadRequestException(
        `The project area is ${Math.round(km2)} km², more than the ${dataLimits().demMaxAreaKm2} km² an elevation import accepts`,
      );
    const run = await this.insert(actor, projectId, "dem", "copernicus", area, {});
    this.enqueue(run.id, projectId, "shared", { kind: "dem" });
    return run;
  }

  /**
   * Purpose: take the planner's own elevation GeoTIFF (streamed to the data volume, at most `dem.maxUploadMb`) and
   * queue its import. It replaces the planner's earlier grid and wins over GLO-30 where it has heights.
   * Inputs: the request body and what the planner says about the grid (all optional but the file name).
   */
  async uploadDem(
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
    await this.projects.access(actor, projectId, "edit");
    refuseWhenProposing(projectId);
    const area = await this.requireArea(projectId);
    const km2 = polygonsKm2(area.polygons);
    if (km2 > dataLimits().demMaxAreaKm2)
      throw new BadRequestException(
        `The project area is ${Math.round(km2)} km², more than the ${dataLimits().demMaxAreaKm2} km² an elevation import accepts`,
      );
    await mkdir(this.dirs.uploads, { recursive: true });
    const file = join(this.dirs.uploads, `${randomUUID()}.tif`);
    const size = await this.saveUpload(body, file, dataLimits().demUploadMaxMb);
    const options: DemUploadOptions = {
      upload: { name: o.fileName.slice(0, 200), bytes: size },
      crs: o.crs?.trim() || null,
      sourceName: o.sourceName?.trim() || null,
      licence: o.licence?.trim() || null,
      accuracyM: o.accuracyM ?? null,
    };
    const run = await this.insert(actor, projectId, "dem_upload", "geotiff", area, options);
    this.enqueue(run.id, projectId, "shared", { kind: "dem_upload", file, options });
    return run;
  }

  /** Purpose: cancel a queued or running import. Already finished imports are left as they are. */
  async cancel(actor: ProjectActor, projectId: string, importId: string): Promise<ImportRun> {
    await this.projects.access(actor, projectId, "edit");
    refuseWhenProposing(projectId);
    const { rows } = await sql<Row>`
      UPDATE geo.import SET status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END,
        finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END
      WHERE id = ${importId} AND project_id = ${projectId} RETURNING *`.execute(this.db);
    const row = rows[0];
    if (!row) throw new NotFoundException("import not found");
    if (row.status === "running") this.stop(importId);
    return toRun(row);
  }

  /**
   * Purpose: remove an import of the project (the planner's own elevation grid, or any finished import) and the
   * data it brought.
   */
  async remove(actor: ProjectActor, projectId: string, importId: string): Promise<void> {
    await this.projects.access(actor, projectId, "edit");
    refuseWhenProposing(projectId);
    const { rows } = await sql<{ status: ImportStatus }>`
      SELECT status FROM geo.import WHERE id = ${importId} AND project_id = ${projectId}`.execute(this.db);
    if (!rows[0]) throw new NotFoundException("import not found");
    if (rows[0].status === "running" || rows[0].status === "queued")
      throw new ConflictException("Cancel the import first");
    await sql`DELETE FROM geo.import WHERE id = ${importId}`.execute(this.db);
    await rm(join(this.dirs.project(projectId), `area-${importId}.osm.pbf`), { force: true });
    this.changed(projectId);
  }

  /** Purpose: the project's current import of a kind, or null. */
  async current(projectId: string, kind: ImportKind): Promise<ImportRun | null> {
    const { rows } = await sql<Row>`
      SELECT * FROM geo.import WHERE project_id = ${projectId} AND kind = ${kind} AND status = 'done'
      ORDER BY finished_at DESC LIMIT 1`.execute(this.db);
    return rows[0] ? toRun(rows[0]) : null;
  }

  /**
   * Purpose: check that the project's current imports are whole: the pieces each one could not get when it ran,
   * the extract file it keeps (there, and as large as when written) and its rows and elevation tiles in the
   * database (as many as it wrote). Output: per kind, the import checked and what is missing or damaged.
   */
  async checkData(actor: ProjectActor, projectId: string) {
    await this.projects.access(actor, projectId, "read");
    const out: { kind: ImportKind; importId: string; pieces: number | null; problems: DataProblem[] }[] = [];
    for (const kind of ["osm", "dem", "dem_upload"] as const) {
      const run = await this.current(projectId, kind);
      if (!run) continue;
      const st = run.stats ?? {};
      const problems: DataProblem[] = Array.isArray(st.missing)
        ? (st.missing as MissingPiece[]).map((m) => ({ problem: "missing" as const, ...m }))
        : [];
      if (kind === "osm") {
        const size = await stat(this.extractPath(projectId, run.id)).then(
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
            this.db,
          );
          const n = Number(found[0]?.n ?? 0);
          if (n !== rows[table]) problems.push({ problem: "rows", table, found: n, expected: rows[table] });
        }
      } else if (typeof st.tiles === "number") {
        const { rows: found } = await sql<{ n: string }>`
          SELECT count(*) AS n FROM geo.dem_tile WHERE import_id = ${run.id}`.execute(this.db);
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

  /**
   * Purpose: get again what the project's current import of a kind is missing: the same import is run again, and
   * what it already had comes from the download caches (Overpass tiles, region files, GLO-30 cells), so only the
   * missing pieces are downloaded. Throws 404 without an import, 409 for an uploaded file (upload it again).
   */
  async fetchMissing(actor: ProjectActor, projectId: string, kind: "osm" | "dem"): Promise<ImportRun> {
    // Checked first: someone who may not change the project learns nothing about it or its imports (code review
    // 2026-12-21, M13).
    await this.projects.access(actor, projectId, "edit");
    const run = await this.current(projectId, kind);
    if (!run) throw new NotFoundException("The project has no such import");
    if (run.method !== "overpass" && run.method !== "geofabrik" && run.method !== "copernicus")
      throw new ConflictException("This data came from an uploaded file: upload the file again");
    if (kind === "dem") return this.startDem(actor, projectId);
    return this.startOsm(actor, projectId, {
      method: run.method === "overpass" ? "overpass" : "geofabrik",
      planned: run.options.planned === true,
    });
  }

  /** Purpose: the extract a finished OSM import keeps for the street tiles. */
  extractPath(projectId: string, importId: string): string {
    return join(this.dirs.project(projectId), `area-${importId}.osm.pbf`);
  }

  /** Purpose: the osmium/osm2pgsql runner, shared with the readers. */
  get osmTools(): OsmTools {
    return this.tools;
  }

  // ---- jobs ------------------------------------------------------------------------------------------------

  /**
   * Purpose: run an import in its lane: on the queues for the jobs process (`MOBSIMLAB_JOBS=queue`, ADR-0054), or
   * here, in this process's lanes. A queue that cannot be reached fails the import.
   */
  private enqueue(id: string, projectId: string, lane: ImportLane, task: MapDataTask): void {
    const jobs = this.jobs;
    if (jobs?.queued) {
      const job: MapDataJob = { importId: id, projectId, task };
      const sent = jobs
        .send(lane === "own" ? OVERPASS_QUEUE : MAP_DATA_QUEUE, job, {
          singletonKey: lane === "own" ? projectId : id,
        })
        .then(
          () => undefined,
          async (e: unknown) => {
            this.log.warn(`map data import ${id} could not be queued: ${String(e)}`);
            await this.fail(id, new Error("The import could not be started; start it again")).catch(
              () => undefined,
            );
            await this.dropUpload(task);
          },
        );
      this.sending.add(sent);
      void sent.finally(() => this.sending.delete(sent));
      return;
    }
    this.lanes.add(projectId, lane, () =>
      // Outside the request that queued it, noted as under way (activity.ts).
      inBackground(`map data import ${id}`, () => this.runTask(id, projectId, task)),
    );
  }

  /**
   * Purpose: run a queued import (unless it was cancelled meanwhile) and do its work. Its uploaded file is removed
   * afterwards, whatever happened, also when it did not run.
   */
  private async runTask(id: string, projectId: string, task: MapDataTask): Promise<void> {
    try {
      await this.runQueued(id, async () => {
        const run = await this.get(id);
        if (!run) return;
        if (task.kind === "osm") await this.osmJob(run, projectId, { ...task, upload: this.uploaded(task) });
        else if (task.kind === "dem") await this.demJob(run, projectId);
        else await this.demUploadJob(run, projectId, this.uploaded(task)!, task.options);
      });
    } finally {
      await this.dropUpload(task);
    }
  }

  /**
   * Purpose: the uploaded file a task names, checked to lie in the uploads folder (a job's data comes from the
   * queue). Throws for a path elsewhere.
   */
  private uploaded(task: MapDataTask): string | undefined {
    const file = task.kind === "osm" ? task.upload : task.kind === "dem_upload" ? task.file : undefined;
    if (file === undefined) return undefined;
    if (dirname(resolve(file)) !== resolve(this.dirs.uploads))
      throw new Error("The import's uploaded file is not in the uploads folder");
    return file;
  }

  /** Purpose: remove a task's uploaded file, if it has one in the uploads folder. */
  private async dropUpload(task: MapDataTask): Promise<void> {
    let file: string | undefined;
    try {
      file = this.uploaded(task);
    } catch {
      return;
    }
    if (file) await rm(file, { force: true }).catch(() => undefined);
  }

  /**
   * Purpose: stop a running import (Cancel, or a newer import of the project). Its own process stops it at once;
   * on the queue, the jobs process sees its job cancelled within `renewSeconds`.
   */
  private stop(id: string): void {
    // Running here: stop it now. On the queue it runs in the jobs process, which is told through the job.
    if (this.aborts.has(id)) {
      this.cancelled.add(id);
      this.aborts.get(id)?.abort();
    }
    if (this.jobs?.queued)
      for (const q of [MAP_DATA_QUEUE, OVERPASS_QUEUE])
        void this.jobs
          .cancelWhere(q, { data: { importId: id } })
          .catch((e: unknown) => this.log.warn(`could not cancel the job of import ${id}: ${String(e)}`));
  }

  /**
   * Purpose: in the jobs process (`src/jobs.ts`), take the map data imports from their queues and run them.
   * Imports left queued or running with no job are marked failed (`failLost`) first and every few minutes after.
   */
  async workQueue(): Promise<void> {
    const jobs = this.jobs;
    if (!jobs?.queued) throw new Error("map data imports are not on the queue (MOBSIMLAB_JOBS=queue)");
    await this.failLost(jobs);
    // Before the queues are worked: a removal must not overlap a download and its cut.
    await this.pruneDownloads();
    this.sweep = setInterval(
      () =>
        void this.failLost(jobs).catch((e: unknown) =>
          this.log.warn(`could not look for lost map data imports: ${String(e)}`),
        ),
      LOST_IMPORT_SWEEP_MS,
    );
    this.sweep.unref();
    for (const q of [MAP_DATA_QUEUE, OVERPASS_QUEUE])
      await jobs.work<MapDataJob>(q, async (d, job) => {
        // The job's claim is gone: cancelled from the API, then the import stops as a Cancel here would; else
        // (it expired, its heartbeat was lost, the jobs process stops) it fails.
        const stop = () =>
          void jobs
            .state(q, job.id)
            .catch(() => null)
            .then((state) => {
              if (state === "cancelled") this.cancelled.add(d.importId);
              this.aborts.get(d.importId)?.abort();
            });
        job.signal.addEventListener("abort", stop, { once: true });
        try {
          await this.runTask(d.importId, d.projectId, d.task);
        } finally {
          job.signal.removeEventListener("abort", stop);
        }
      });
  }

  /**
   * Purpose: mark failed the imports left queued or running with no job waiting or running for them: started by an
   * API that ran them itself and stopped, or whose jobs process stopped during the import. Imports made in the last
   * minute are left alone: the API may not have queued their job yet.
   */
  private async failLost(jobs: JobQueue): Promise<void> {
    const { rows } = await sql<{ id: string }>`
      SELECT id FROM geo.import WHERE status IN ('queued', 'running')
        AND COALESCE(started_at, created_at) < now() - interval '1 minute'`.execute(this.db);
    for (const { id } of rows) {
      const which = { data: { importId: id } };
      if ((await jobs.pending(MAP_DATA_QUEUE, which)) || (await jobs.pending(OVERPASS_QUEUE, which)))
        continue;
      await sql`UPDATE geo.import SET status = 'failed', finished_at = now(),
                error = 'The import stopped before it ended. Start it again.'
                WHERE id = ${id} AND status IN ('queued', 'running')`.execute(this.db);
    }
    // Uploads whose import ended without removing them (a jobs process that stopped): none waits a day. Not while
    // imports wait or run: one may wait longer than a day behind a busy queue.
    const { rows: busy } = await sql<{ n: string }>`
      SELECT count(*) AS n FROM geo.import WHERE status IN ('queued', 'running')`.execute(this.db);
    if (Number(busy[0]?.n ?? 0) > 0) return;
    const old = Date.now() - 24 * 3600_000;
    for (const f of await readdir(this.dirs.uploads).catch(() => [] as string[])) {
      const file = join(this.dirs.uploads, f);
      const st = await stat(file).catch(() => null);
      if (st && st.mtimeMs < old) await rm(file, { force: true }).catch(() => undefined);
    }
  }

  onModuleDestroy(): void {
    if (this.sweep) clearInterval(this.sweep);
  }

  /**
   * Purpose: in the API, after announcements may have been missed (the listening connection was lost): read again
   * the projects whose imports finished since, so readers drop what they kept of them.
   */
  private async importsMissed(since: Date): Promise<void> {
    const { rows } = await sql<{ project_id: string }>`
      SELECT DISTINCT project_id FROM geo.import
      WHERE finished_at >= ${new Date(since.getTime() - 60_000)}`
      .execute(this.db)
      .catch((e: unknown) => {
        this.log.warn(`could not read the imports finished meanwhile: ${String(e)}`);
        return { rows: [] as { project_id: string }[] };
      });
    for (const { project_id } of rows) {
      this.finished.delete(project_id);
      this.changed(project_id);
    }
  }

  /**
   * Purpose: in the API, when the database announces a change to a project's imports, drop what readers kept of its
   * data if an import finished or went away (an import the jobs process ran). Changes of progress pass by.
   */
  private importsMoved(projectId: string): void {
    if (this.moving.has(projectId)) return;
    const t = setTimeout(() => {
      this.moving.delete(projectId);
      sql<{ ids: string | null }>`
        SELECT string_agg(id::text, ',' ORDER BY id) AS ids FROM geo.import
        WHERE project_id = ${projectId} AND status = 'done'`
        .execute(this.db)
        .then(({ rows }) => {
          const ids = rows[0]?.ids ?? "";
          if (this.finished.get(projectId) === ids) return;
          if (this.finished.size > 1000) this.finished.clear();
          this.finished.set(projectId, ids);
          this.changed(projectId);
        })
        .catch((e: unknown) => this.log.warn(`could not read the imports of ${projectId}: ${String(e)}`));
    }, 1_000);
    t.unref();
    this.moving.set(projectId, t);
  }

  /** Purpose: run a queued import, unless it was cancelled meanwhile; a failure marks it failed. */
  private async runQueued(id: string, job: () => Promise<void>): Promise<void> {
    const { rows } = await sql<{ status: ImportStatus }>`
      SELECT status FROM geo.import WHERE id = ${id}`.execute(this.db);
    if (rows[0]?.status !== "queued") return;
    // Set before it is marked running, so a Cancel that sees it running always finds it here.
    this.aborts.set(id, new AbortController());
    try {
      await this.mark(id, { status: "running", started: true });
      await job();
    } catch (e) {
      await this.fail(id, e);
    } finally {
      this.cancelled.delete(id);
      this.aborts.delete(id);
    }
  }

  /** Purpose: wait until every queued import has run, or been put on its queue (tests). */
  async idle(): Promise<void> {
    while (this.sending.size) await Promise.allSettled([...this.sending]);
    await this.lanes.idle();
  }

  /**
   * Purpose: cancel the project's OpenStreetMap imports still queued or running when a newer one is asked for:
   * its data would replace theirs, and the planner who gave up on a slow download and uploaded a file instead
   * should not wait for that download.
   */
  private async supersedeOsm(projectId: string, by: string): Promise<void> {
    const { rows } = await sql<{ id: string; status: ImportStatus }>`
      UPDATE geo.import SET status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END,
        finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END
      WHERE project_id = ${projectId} AND kind = 'osm' AND id <> ${by} AND status IN ('queued', 'running')
      RETURNING id, status`.execute(this.db);
    for (const r of rows) if (r.status === "running") this.stop(r.id);
  }

  private check(id: string): void {
    if (this.cancelled.has(id)) throw new Cancelled();
  }

  /**
   * Purpose: cut an OSM file to the project area's polygons, each at its detail (large-area projects, step 3):
   * Full polygons keep everything, "Main roads and railways only" polygons keep only `MAIN_FILTERS`.
   * Inputs: the source file, the polygons, a work folder, the output file. Side effects: writes temporary files.
   */
  private async cutToArea(input: string, polygons: readonly AreaPolygon[], work: string, output: string) {
    const full = polygons.filter((p) => p.detail !== "main");
    const main = polygons.filter((p) => p.detail === "main");
    const cut = async (ps: readonly AreaPolygon[], name: string) => {
      const file = join(work, `${name}.geojson`);
      await writeFile(file, polygonsGeoJson(ps));
      const out = join(work, `${name}.osm.pbf`);
      await this.tools.extractPolygons(input, file, out);
      return out;
    };
    if (!main.length) return this.tools.extractPolygons(input, await writePolygons(work, full), output);
    const mainPart = join(work, "main.osm.pbf");
    if (!full.length) {
      const mainRaw = await cut(main, "main-raw");
      await this.tools.tagsFilter(mainRaw, [...MAIN_FILTERS], mainPart);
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
    await this.tools.extractPolygonsTogether(
      input,
      [
        { polygonFile: mainFile, output: mainRaw },
        { polygonFile: fullFile, output: fullPart },
      ],
      join(work, "cuts.json"),
    );
    await this.tools.tagsFilter(mainRaw, [...MAIN_FILTERS], mainPart);
    await rm(mainRaw, { force: true });
    await this.tools.merge([fullPart, mainPart], output);
    await rm(fullPart, { force: true });
    await rm(mainPart, { force: true });
  }

  private async osmJob(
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
    const work = join(this.dirs.work, run.id);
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
        ({ via, dataTimestamp } = await this.overpassExtract(run, polygons, work, area, stats));
      } else if (run.method === "geofabrik" && !o.upload) {
        // One download per region (a project across a border needs one per country), each cut to the polygons.
        const parts: string[] = [];
        const stamps: string[] = [];
        const from: string[] = [];
        const missingRegions: string[] = [];
        let fellBack = false;
        for (const [i, region] of (o.regions ?? []).entries()) {
          this.check(run.id);
          await this.mark(run.id, { progress: { step: "download" } });
          let lastMark = 0;
          let got: DownloadedExtract;
          try {
            got = await this.geofabrik.download(
              region,
              (bytes, total) => {
                if (Date.now() - lastMark < 2_000) return;
                lastMark = Date.now();
                void this.mark(run.id, {
                  progress: { step: "download", done: bytes, total: total ?? undefined },
                });
              },
              this.aborts.get(run.id)?.signal,
            );
          } catch (e) {
            // No server gave the file: an area small enough is read from Overpass instead; else the other
            // regions are imported and this one is listed as missing.
            if (!this.overpassCanTake(e, polygons)) {
              if (!(e instanceof GeofabrikError) || ![404, 502, 503, 504].includes(e.status)) throw e;
              this.log.warn(`Run ${run.id}: ${e.message}`);
              missingRegions.push(region.name);
              continue;
            }
            this.log.warn(`Run ${run.id}: ${(e as Error).message} Reading the area from Overpass instead.`);
            for (const f of parts) await rm(f, { force: true });
            parts.length = 0;
            ({ via, dataTimestamp } = await this.overpassExtract(run, polygons, work, area, stats));
            fellBack = true;
            break;
          }
          held.push(got.path);
          const source = got.path;
          from.push(got.url);
          this.check(run.id);
          await this.mark(run.id, { progress: { step: "extract" } });
          const part = join(work, `part-${i}.osm.pbf`);
          await this.cutToArea(source, polygons, work, part);
          parts.push(part);
          const stamp = await this.tools.dataTimestamp(source);
          if (stamp) stamps.push(stamp);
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
          else await this.tools.merge(parts, area);
          stamps.sort();
          dataTimestamp = stamps[0] ?? null;
          via = extractVia(
            (o.regions ?? []).filter((r) => !missingRegions.includes(r.name)),
            from,
            this.settings.geofabrikUrl,
          );
        }
      } else {
        this.check(run.id);
        await this.mark(run.id, { progress: { step: "extract" } });
        await this.cutToArea(o.upload!, polygons, work, area);
        dataTimestamp = await this.tools.dataTimestamp(o.upload!);
      }
      this.check(run.id);
      stats.extractBytes = (await stat(area)).size;
      await this.mark(run.id, { progress: { step: "database" } });
      const rows = await this.loadIntoDatabase(run, projectId, area, o.planned);
      stats.rows = rows;
      // Parts of a full-detail area where the data has main roads only (an extract made for intercity work).
      if (polygons.length) {
        const only = await mainRoadsOnlyTiles(this.db, run.id, polygons);
        if (only.length) stats.mainRoadsOnly = only;
      }
      this.check(run.id);
      const dir = this.dirs.project(projectId);
      await mkdir(dir, { recursive: true });
      await rename(area, this.extractPath(projectId, run.id));
      await this.finish(
        run,
        projectId,
        stats,
        o.restored
          ? // From a project file: where and when the saved import got the data, not today.
            {
              ...o.restored,
              ...OSM_SOURCE,
              fromProjectFile: true,
              tagMapping: "tools/osm/tag_mapping.lua v2",
            }
          : {
              ...OSM_SOURCE,
              retrievedAt: new Date().toISOString(),
              dataTimestamp,
              via: via ?? `Uploaded file ${String((run.options.upload as { name?: string })?.name ?? "")}`,
              tagMapping: "tools/osm/tag_mapping.lua v2",
            },
      );
      // Keep only the extract of the current import.
      for (const f of await readdir(dir).catch(() => [] as string[]))
        if (f.startsWith("area-") && f !== `area-${run.id}.osm.pbf`) await rm(join(dir, f), { force: true });
    } finally {
      // Given back first, so a failing clean-up of the work folder cannot keep them busy until a restart.
      for (const f of held) this.geofabrik.release(f);
      try {
        await rm(work, { recursive: true, force: true });
      } finally {
        if (held.length) await this.pruneDownloads();
      }
    }
  }

  /**
   * Purpose: keep the downloaded Geofabrik region files within `MOBSIMLAB_GEOFABRIK_CACHE_MB` and
   * `MOBSIMLAB_GEOFABRIK_CACHE_DAYS` (`GeofabrikClient.prune`), so whole countries are not kept for good once their
   * areas are cut. Called after each Geofabrik import and when the process that runs imports starts. Never throws.
   */
  private async pruneDownloads(): Promise<void> {
    try {
      const { removed, keptBytes } = await this.geofabrik.prune();
      if (removed.length)
        this.log.log(
          `Removed downloaded OpenStreetMap regions ${removed.join(", ")}; ${Math.round(keptBytes / 1_048_576)} MB kept`,
        );
    } catch (e) {
      this.log.warn(`Could not tidy the downloaded OpenStreetMap regions: ${(e as Error).message}`);
    }
  }

  /**
   * Purpose: read the import's area from Overpass tile by tile into `area` (the polygons cut out of the merged
   * tiles). Output: the servers the data came from, for the import's record, and the data's age. Side effects:
   * adds the tile counts to `stats`.
   */
  private async overpassExtract(
    run: ImportRun,
    polygons: ReturnType<typeof importPolygons>,
    work: string,
    area: string,
    stats: Record<string, unknown>,
  ): Promise<{ via: string; dataTimestamp: string | null }> {
    const fetched = await fetchArea(this.overpass, run.bbox, join(work, "tiles"), {
      keep: (b) => boxMeetsPolygons(b, polygons),
      tileKm: this.settings.overpass.tileKm,
      minTileKm: this.settings.overpass.minTileKm,
      queryTimeoutS: this.settings.overpass.queryTimeoutS,
      maxBytes: this.settings.overpass.maxResponseMb * 1024 * 1024,
      cacheDir: this.dirs.overpassCache,
      cacheDays: this.settings.overpass.cacheDays,
      endpoint: overpassEndpoint(),
      progress: (done, total) => this.mark(run.id, { progress: { step: "download", done, total } }),
      checkCancelled: () => this.check(run.id),
      signal: this.aborts.get(run.id)?.signal,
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
    await this.mark(run.id, { progress: { step: "merge" } });
    // The tiles are sorted a few at a time: each osmium run uses about one core.
    const sorted = fetched.files.map((_, i) => join(work, `sorted-${i}.osm.pbf`));
    let next = 0;
    let failed = false;
    const sorter = async () => {
      while (!failed && next < fetched.files.length) {
        const i = next++;
        try {
          this.check(run.id);
          await this.tools.sort(fetched.files[i]!, sorted[i]!);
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
    await this.tools.merge(sorted, merged);
    await this.mark(run.id, { progress: { step: "extract" } });
    await this.cutToArea(merged, polygons, work, area);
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
  private overpassCanTake(e: unknown, polygons: ReturnType<typeof importPolygons>): boolean {
    if (!(e instanceof GeofabrikError) || ![404, 502, 503, 504].includes(e.status)) return false;
    const largest = largestPolygon(polygons);
    return !largest || largest.km2 <= this.settings.overpass.maxAreaKm2;
  }

  /**
   * Purpose: run osm2pgsql into the staging schema and copy the rows into the project's tables.
   * Output: rows per table. Side effects: replaces nothing yet; the earlier import is dropped by `finish`.
   */
  private async loadIntoDatabase(
    run: ImportRun,
    projectId: string,
    file: string,
    planned: boolean,
  ): Promise<Record<string, number>> {
    const rows: Record<string, number> = {};
    await this.db.connection().execute(async (conn) => {
      await sql`SELECT pg_advisory_lock(${STAGE_LOCK})`.execute(conn);
      try {
        await this.tools.osm2pgsql(file, {
          schema: STAGE,
          planned,
          db: {
            host: this.config.db.host,
            port: this.config.db.port,
            name: this.config.db.name,
            user: "mobsimlab_app",
            password: this.config.secrets.db_app_password,
          },
        });
        this.check(run.id);
        await conn.transaction().execute(async (tx) => {
          for (const [table, cols] of Object.entries(OSM_TABLES)) {
            const list = ["osm_type", "osm_id", "tags", ...cols, "geom"].map((c) => sql.id(c));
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

  private async demJob(run: ImportRun, projectId: string): Promise<void> {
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
      this.check(run.id);
      await this.mark(run.id, { progress: { step: "download", done: i, total: cells.length } });
      let win: DemWindow | null;
      try {
        try {
          win = await this.dem.window(name, run.bbox);
        } catch (err) {
          // The GLO-30 bucket cannot give the cell: its heights come from Terrain Tiles instead.
          if (!(err instanceof DemError) || err.status < 500 || !this.terrainTiles) throw err;
          this.log.warn(
            `Run ${run.id}: ${name}: ${err.message}. Reading the cell from Terrain Tiles instead.`,
          );
          win = await this.terrainTiles.window(box);
          fallbackCells++;
        }
      } catch (err) {
        // No source gave the cell: the others are imported and this one is listed as missing.
        const status = Number((err as { status?: unknown })?.status ?? 0);
        if (this.cancelled.has(run.id) || status < 500) throw err;
        this.log.warn(`Run ${run.id}: no heights for ${name}: ${(err as Error).message}`);
        missing.push(name);
        continue;
      }
      if (!win) {
        missingCells++;
        continue;
      }
      const cut = inArea(cutTiles(win), polygons);
      await this.writeTiles(run.id, projectId, 0, cut);
      tiles += cut.length;
      pixels += win.width * win.height;
    }
    if (missing.length && missing.length === cells.length)
      throw new DemError(`No source gave heights for ${missing.join(", ")}`, 502);
    await this.finish(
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

  private async demUploadJob(
    run: ImportRun,
    projectId: string,
    file: string,
    o: DemUploadOptions,
  ): Promise<void> {
    await this.mark(run.id, { progress: { step: "extract" } });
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
        { crs: o.crs, maxCells: this.settings.dem.maxUploadCells },
      );
    } finally {
      await fh.close();
    }
    this.check(run.id);
    await this.mark(run.id, { progress: { step: "database" } });
    const cut = inArea(cutTiles(res.window), importPolygons(run));
    await this.writeTiles(run.id, projectId, 1, cut);
    this.check(run.id);
    await this.finish(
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
  private async writeTiles(importId: string, projectId: string, priority: number, cut: DemTile[]) {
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
        )}`.execute(this.db);
    }
  }

  // ---- rows ------------------------------------------------------------------------------------------------

  private async requireArea(projectId: string) {
    const area = await projectArea(this.db, projectId);
    if (!area)
      throw new BadRequestException(
        "Draw the project area first (Project preferences, Project area): the import covers it",
      );
    return area;
  }

  private async insert(
    actor: ProjectActor,
    projectId: string,
    kind: ImportKind,
    method: ImportMethod,
    area: { bbox: Box; polygons: readonly AreaPolygon[] },
    options: Record<string, unknown>,
  ): Promise<ImportRun> {
    // The polygons the import covers, for its jobs and for whether it still covers the area later.
    const stored = { ...options, area: area.polygons };
    const run = await this.db.transaction().execute(async (tx) => {
      const { rows } = await sql<Row>`
        INSERT INTO geo.import (project_id, kind, method, bbox, buffer_km, options, requested_by)
        VALUES (${projectId}, ${kind}, ${method}, ${area.bbox}::double precision[], 0,
                ${JSON.stringify(stored)}::jsonb, ${actor.userId})
        RETURNING *`.execute(tx);
      await this.projects.logProject(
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

  private async mark(
    id: string,
    o: { status?: ImportStatus; started?: boolean; progress?: ImportRun["progress"] },
  ): Promise<void> {
    await sql`
      UPDATE geo.import SET
        status = COALESCE(${o.status ?? null}, status),
        started_at = CASE WHEN ${o.started ?? false} THEN now() ELSE started_at END,
        progress = COALESCE(${o.progress ? JSON.stringify(o.progress) : null}::jsonb, progress)
      WHERE id = ${id}`.execute(this.db);
  }

  private async fail(id: string, e: unknown): Promise<void> {
    // A request aborted by Cancel fails with its client's error; it is still a cancellation.
    const cancelled = e instanceof Cancelled || this.cancelled.has(id);
    if (!cancelled) this.log.warn(`Import ${id} failed: ${(e as Error).message}`);
    await sql`
      UPDATE geo.import SET status = ${cancelled ? "cancelled" : "failed"}, finished_at = now(),
        error = ${cancelled ? null : String((e as Error).message ?? e).slice(0, 2_000)}
      WHERE id = ${id}`.execute(this.db);
    // Rows written before the failure belong to the failed run; drop them.
    await sql`DELETE FROM geo.dem_tile WHERE import_id = ${id}`.execute(this.db);
    for (const table of Object.keys(OSM_TABLES))
      await sql`DELETE FROM ${sql.table(`geo.${table}`)} WHERE import_id = ${id}`.execute(this.db);
  }

  /** Purpose: mark a run done and drop the project's earlier finished runs of the same kind with their data. */
  private async finish(
    run: ImportRun,
    projectId: string,
    stats: Record<string, unknown>,
    source: Record<string, unknown>,
  ): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await sql`
        UPDATE geo.import SET status = 'done', finished_at = now(), progress = '{}'::jsonb,
          stats = ${JSON.stringify(stats)}::jsonb, source = ${JSON.stringify(source)}::jsonb
        WHERE id = ${run.id}`.execute(tx);
      await sql`
        DELETE FROM geo.import WHERE project_id = ${projectId} AND kind = ${run.kind} AND id <> ${run.id}
          AND status IN ('done', 'failed', 'cancelled')`.execute(tx);
    });
    this.changed(projectId);
  }

  private changed(projectId: string): void {
    for (const fn of this.listeners) fn(projectId);
  }

  private async get(id: string): Promise<ImportRun | null> {
    const { rows } = await sql<Row>`SELECT * FROM geo.import WHERE id = ${id}`.execute(this.db);
    return rows[0] ? toRun(rows[0]) : null;
  }

  /** Purpose: stream an upload to a file, refusing more than `maxMb`. Output: bytes written. */
  async saveUpload(body: NodeJS.ReadableStream, file: string, maxMb: number): Promise<number> {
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
}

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

/** Purpose: the polygons an import covers (`options.area`); none for imports from before polygons. */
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

export function importPolygons(r: ImportRun): AreaPolygon[] {
  return storedPolygons(r.options?.area);
}

/** Purpose: the elevation tiles touching the polygons; all of them without polygons. */
function inArea(tiles: DemTile[], polygons: readonly AreaPolygon[]): DemTile[] {
  return polygons.length ? tiles.filter((t) => boxMeetsPolygons(tileBounds(t), polygons)) : tiles;
}
