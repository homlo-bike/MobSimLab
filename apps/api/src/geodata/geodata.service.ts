import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  Optional,
} from "@nestjs/common";
import { sql } from "kysely";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { DATABASE, type Database } from "../db/database";
import { CopernicusDemClient } from "../gateway/copernicus-dem.client";
import { TerrainTilesClient } from "../gateway/terrain-tiles.client";
import { GeofabrikClient, type GeofabrikRegion } from "../gateway/geofabrik.client";
import { OverpassClient } from "../gateway/overpass.client";
import { type AreaPolygon, polygonsKm2 } from "../projects/area-polygons";
import { projectArea } from "../projects/project-area";
import { dataLimits } from "../config/data-limits";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";

import { type ImportLane, ImportLanes } from "./import-lanes";
import { type Box, OsmTools } from "./osm-tools";
import { type GeodataSettings, geodataDirs, geodataSettings } from "./settings";
import { JobQueue } from "../jobs/job-queue";
import { LiveHub } from "../collab/live.hub";
import { fail, get, mark } from "./import-rows";
import { osmJob, pruneDownloads } from "./osm-import";
import { type FollowOutcome, followArea } from "./osm-tiles";
import { type DemFollowOutcome, followHeights } from "./dem-follow";
import { planFollow, startFollowing, sweepFollows } from "./area-follow";
import { demJob, demUploadJob } from "./dem-import";
import { checkData, current, extractPath, status } from "./status";
import {
  cancel,
  fetchMissing,
  regions,
  regionsFor,
  remove,
  restoreOsm,
  saveUpload,
  startDem,
  startOsm,
  uploadDem,
  uploadPbf,
} from "./start";
import {
  dropUpload,
  enqueue,
  failLost,
  idle,
  importsMissed,
  importsMoved,
  runQueued,
  runTask,
  stop,
  uploaded,
  workQueue,
} from "./queue";

export { OSM_TABLES, importPolygons } from "./import-rows";
export { OSM_SOURCE, extractVia } from "./osm-import";
export { MAP_DATA_QUEUE, OVERPASS_QUEUE } from "./queue";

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
 * Imports OpenStreetMap data and elevation into PostGIS per project area (06-gis §2 and §4, ADR-0046).
 * Imports run in the jobs process from the map data queues (`MOBSIMLAB_JOBS=queue`, ADR-0054), or in the
 * process that starts them, in their lanes (`import-lanes.ts`); their state is in `geo.import`, so the panel shows
 * progress and the result after a reload. An import whose process stopped while it ran is marked failed. Owners and Editors start imports; every member reads them.
 */
@Injectable()
export class GeodataService implements OnApplicationBootstrap, OnModuleDestroy {
  /** @internal The service and its parts in this folder (`import-rows.ts`, `osm-import.ts`, `dem-import.ts`, `status.ts`, `start.ts`, `queue.ts`) read the members so marked. */
  readonly log = new Logger("Geodata");
  readonly settings: GeodataSettings;
  /** @internal */
  readonly dirs: ReturnType<typeof geodataDirs>;
  /** @internal */
  readonly tools: OsmTools;
  /** @internal */
  readonly geofabrik: GeofabrikClient;
  /** @internal */
  readonly overpass: OverpassClient;
  /** @internal */
  readonly lanes = new ImportLanes();
  /** @internal */
  readonly cancelled = new Set<string>();
  /** @internal One per running import: aborted on Cancel, so a download under way stops at once, not at the next step. */
  readonly aborts = new Map<string, AbortController>();
  /** Called when an import finishes, so readers drop what they cached for the project. */
  private readonly listeners: Array<(projectId: string) => void> = [];
  /** @internal Imports being put on their queue (tests wait for them, `idle`). */
  readonly sending = new Set<Promise<void>>();
  /** @internal The jobs process's look for lost imports (`workQueue`). */
  sweep: NodeJS.Timeout | null = null;
  /** @internal In the API: projects whose import changes are being looked at, and their finished imports seen last. */
  readonly moving = new Map<string, NodeJS.Timeout>();
  /** @internal */
  readonly finished = new Map<string, string>();
  /** @internal Follows planned on a timer in this process (no jobs queue), by project (`area-follow.ts`). */
  readonly followTimers = new Map<string, NodeJS.Timeout>();
  /** @internal The sweep for map data that should follow its area (`area-follow.ts`). */
  readonly followSweep: { timer: NodeJS.Timeout | null } = { timer: null };
  /**
   * @internal Other data that follows the project area with the map data (`area-follow.ts`): the population layers
   * register theirs. Each brings a project's data to its area and says when it next needs to run.
   */
  readonly followers = new Map<string, (projectId: string) => Promise<{ nextDropAt: Date | null } | null>>();

  constructor(
    /** @internal */
    @Inject(APP_CONFIG) readonly config: AppConfig,
    /** @internal */
    @Inject(DATABASE) readonly db: Database,
    /** @internal */
    readonly projects: ProjectsService,
    /** @internal */
    readonly dem: CopernicusDemClient,
    /** @internal Heights for cells the GLO-30 bucket cannot give; none when MOBSIMLAB_TERRAIN_TILES=off. */
    @Optional() readonly terrainTiles?: TerrainTilesClient,
    /** @internal */
    @Optional() readonly jobs?: JobQueue,
    @Optional() live?: LiveHub,
  ) {
    // Imports on the queue end in the jobs process, and are removed in the API: each process learns of the other's
    // changes from the database's announcements, and drops what its readers kept.
    // A changed area: the project's downloaded map data follows it (`area-follow.ts`).
    live?.watch((projectId, kind) => {
      if (kind === "area") void this.planFollow(projectId);
    });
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
    await startFollowing(this);
  }

  /** Purpose: be told when a project's imported data changes. */
  onChange(fn: (projectId: string) => void): void {
    this.listeners.push(fn);
  }

  /**
   * Purpose: what the import panel shows: the project area, the current and latest import of each kind, whether
   * the current imports still cover the area, and the limits (`status.ts`).
   */
  async status(actor: ProjectActor, projectId: string) {
    return status(this, actor, projectId);
  }

  /** Purpose: the project's current import of a kind, or null. */
  async current(projectId: string, kind: ImportKind): Promise<ImportRun | null> {
    return current(this, projectId, kind);
  }

  /**
   * Purpose: check that the project's current imports are whole: per kind, the import checked and what is missing
   * or damaged (`status.ts`).
   */
  async checkData(actor: ProjectActor, projectId: string) {
    return checkData(this, actor, projectId);
  }

  /** Purpose: the extract a finished OSM import keeps for the street tiles. */
  extractPath(projectId: string, importId: string): string {
    return extractPath(this, projectId, importId);
  }

  /**
   * Purpose: the Geofabrik regions an import of the project area downloads: for each polygon the smallest region
   * holding it, each region once (a project across a border needs one per country).
   * Throws 400 naming a polygon no region holds, and Geofabrik's own answer (503 when it cannot be reached) when
   * its region index cannot be read.
   */
  async regions(actor: ProjectActor, projectId: string): Promise<GeofabrikRegion[]> {
    return regions(this, actor, projectId);
  }

  private async regionsFor(polygons: readonly AreaPolygon[]): Promise<GeofabrikRegion[]> {
    return regionsFor(this, polygons);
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
    return startOsm(this, actor, projectId, o);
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
    return uploadPbf(this, actor, projectId, body, o);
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
    return restoreOsm(this, actor, projectId, body, o);
  }

  /** Purpose: queue a Copernicus GLO-30 import of the project area. */
  async startDem(actor: ProjectActor, projectId: string): Promise<ImportRun> {
    return startDem(this, actor, projectId);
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
    return uploadDem(this, actor, projectId, body, o);
  }

  /** Purpose: cancel a queued or running import. Already finished imports are left as they are. */
  async cancel(actor: ProjectActor, projectId: string, importId: string): Promise<ImportRun> {
    return cancel(this, actor, projectId, importId);
  }

  /**
   * Purpose: remove an import of the project (the planner's own elevation grid, or any finished import) and the
   * data it brought.
   */
  async remove(actor: ProjectActor, projectId: string, importId: string): Promise<void> {
    return remove(this, actor, projectId, importId);
  }

  /**
   * Purpose: get again what the project's current import of a kind is missing: the same import is run again, and
   * what it already had comes from the download caches (Overpass tiles, region files, GLO-30 cells), so only the
   * missing pieces are downloaded. Throws 404 without an import, 409 for an uploaded file (upload it again).
   */
  async fetchMissing(actor: ProjectActor, projectId: string, kind: "osm" | "dem"): Promise<ImportRun> {
    return fetchMissing(this, actor, projectId, kind);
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
  /** @internal */
  enqueue(id: string, projectId: string, lane: ImportLane, task: MapDataTask): void {
    return enqueue(this, id, projectId, lane, task);
  }

  /** @internal
   * Purpose: run a queued import (unless it was cancelled meanwhile) and do its work. Its uploaded file is removed
   * afterwards, whatever happened, also when it did not run.
   */
  async runTask(id: string, projectId: string, task: MapDataTask): Promise<void> {
    return runTask(this, id, projectId, task);
  }

  /** @internal
   * Purpose: the uploaded file a task names, checked to lie in the uploads folder (a job's data comes from the
   * queue). Throws for a path elsewhere.
   */
  uploaded(task: MapDataTask): string | undefined {
    return uploaded(this, task);
  }

  /** @internal Purpose: remove a task's uploaded file, if it has one in the uploads folder. */
  async dropUpload(task: MapDataTask): Promise<void> {
    return dropUpload(this, task);
  }

  /**
   * Purpose: stop a running import (Cancel, or a newer import of the project). Its own process stops it at once;
   * on the queue, the jobs process sees its job cancelled within `renewSeconds`.
   */
  /** @internal */
  stop(id: string): void {
    return stop(this, id);
  }

  /**
   * Purpose: in the jobs process (`src/jobs.ts`), take the map data imports from their queues and run them.
   * Imports left queued or running with no job are marked failed (`failLost`) first and every few minutes after.
   */
  async workQueue(): Promise<void> {
    await workQueue(this);
    await startFollowing(this);
  }

  /** @internal Purpose: plan a project's follow of its area (`area-follow.ts`). Never throws. */
  async planFollow(projectId: string, inMs?: number): Promise<void> {
    return planFollow(this, projectId, inMs);
  }

  /** @internal Purpose: plan a follow for each project whose map data should follow its area now. Never throws. */
  async sweepFollows(): Promise<void> {
    return sweepFollows(this);
  }

  /** @internal
   * Purpose: mark failed the imports left queued or running with no job waiting or running for them: started by an
   * API that ran them itself and stopped, or whose jobs process stopped during the import. Imports made in the last
   * minute are left alone: the API may not have queued their job yet.
   */
  async failLost(jobs: JobQueue): Promise<void> {
    return failLost(this, jobs);
  }

  onModuleDestroy(): void {
    if (this.sweep) clearInterval(this.sweep);
    if (this.followSweep.timer) clearInterval(this.followSweep.timer);
    for (const t of this.followTimers.values()) clearTimeout(t);
    this.followTimers.clear();
  }

  /** @internal
   * Purpose: in the API, after announcements may have been missed (the listening connection was lost): read again
   * the projects whose imports finished since, so readers drop what they kept of them.
   */
  async importsMissed(since: Date): Promise<void> {
    return importsMissed(this, since);
  }

  /** @internal
   * Purpose: in the API, when the database announces a change to a project's imports, drop what readers kept of its
   * data if an import finished or went away (an import the jobs process ran). Changes of progress pass by.
   */
  importsMoved(projectId: string): void {
    return importsMoved(this, projectId);
  }

  /** @internal Purpose: run a queued import, unless it was cancelled meanwhile; a failure marks it failed. */
  async runQueued(id: string, job: () => Promise<void>): Promise<void> {
    return runQueued(this, id, job);
  }

  /** Purpose: wait until every queued import has run, or been put on its queue (tests). */
  async idle(): Promise<void> {
    return idle(this);
  }

  /** @internal Purpose: run an OpenStreetMap import (`osm-import.ts`). */
  async osmJob(run: ImportRun, projectId: string, o: Parameters<typeof osmJob>[3]): Promise<void> {
    return osmJob(this, run, projectId, o);
  }

  /**
   * Purpose: bring the project's current OpenStreetMap import to its area tile by tile (`osm-tiles.ts`): fetch only
   * the tiles the area adds, and remove the tiles it freed once their 24 hours are over. Inputs: the project, the
   * time (tests). Output: what was done, or null when there is nothing to follow: no current import, no area, an
   * area larger than an import accepts, or an import of the whole area queued or running (it takes the area as it
   * is then).
   */
  async followArea(projectId: string, now?: Date): Promise<FollowOutcome | null> {
    const run = await this.current(projectId, "osm");
    if (!run) return null;
    const { rows } = await sql<{ busy: boolean }>`
      SELECT EXISTS (SELECT 1 FROM geo.import WHERE project_id = ${projectId} AND kind = 'osm'
        AND status IN ('queued', 'running')) AS busy`.execute(this.db);
    if (rows[0]?.busy) return null;
    const area = await projectArea(this.db, projectId);
    if (!area) return null;
    // Past the size an import accepts, the data stays as it is; Map data says how much of the area it holds.
    if (polygonsKm2(area.polygons) > dataLimits().osmMaxAreaKm2) return null;
    return followArea(this, run, projectId, area.polygons, now);
  }

  /**
   * Purpose: bring the project's current Copernicus GLO-30 elevation import to its area (`dem-follow.ts`): fetch
   * heights only where no tile covers the area, and remove tiles it freed once their 24 hours are over. The
   * planner's own elevation grid is not followed. Inputs: the project, the time (tests). Output: what was done, or
   * null when there is nothing to follow, as `followArea`.
   */
  async followHeights(projectId: string, now?: Date): Promise<DemFollowOutcome | null> {
    const run = await this.current(projectId, "dem");
    if (!run) return null;
    const { rows } = await sql<{ busy: boolean }>`
      SELECT EXISTS (SELECT 1 FROM geo.import WHERE project_id = ${projectId} AND kind = 'dem'
        AND status IN ('queued', 'running')) AS busy`.execute(this.db);
    if (rows[0]?.busy) return null;
    const area = await projectArea(this.db, projectId);
    if (!area) return null;
    if (polygonsKm2(area.polygons) > dataLimits().demMaxAreaKm2) return null;
    return followHeights(this, run, projectId, area.polygons, now);
  }

  /** @internal Purpose: keep the downloaded Geofabrik region files within their limits (`osm-import.ts`). Never throws. */
  async pruneDownloads(): Promise<void> {
    return pruneDownloads(this);
  }

  /** @internal Purpose: run a Copernicus GLO-30 import (`dem-import.ts`). */
  async demJob(run: ImportRun, projectId: string): Promise<void> {
    return demJob(this, run, projectId);
  }

  /** @internal Purpose: run an import of the planner's own elevation GeoTIFF (`dem-import.ts`). */
  async demUploadJob(run: ImportRun, projectId: string, file: string, o: DemUploadOptions): Promise<void> {
    return demUploadJob(this, run, projectId, file, o);
  }

  // ---- rows ------------------------------------------------------------------------------------------------

  /** @internal Purpose: record an import's status, start or progress (`import-rows.ts`). */
  async mark(
    id: string,
    o: { status?: ImportStatus; started?: boolean; progress?: ImportRun["progress"] },
  ): Promise<void> {
    return mark(this, id, o);
  }

  /** @internal */
  async fail(id: string, e: unknown): Promise<void> {
    return fail(this, id, e);
  }

  /** @internal */
  async get(id: string): Promise<ImportRun | null> {
    return get(this, id);
  }

  /** @internal */
  changed(projectId: string): void {
    for (const fn of this.listeners) fn(projectId);
  }

  /** Purpose: stream an upload to a file, refusing more than `maxMb`. Output: bytes written. */
  async saveUpload(body: NodeJS.ReadableStream, file: string, maxMb: number): Promise<number> {
    return saveUpload(this, body, file, maxMb);
  }
}
