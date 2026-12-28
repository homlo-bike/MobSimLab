import { readdir, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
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
import { type AreaPolygon } from "../projects/area-polygons";
import { dataLimits } from "../config/data-limits";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";

import { type ImportLane, ImportLanes } from "./import-lanes";
import { type Box, OsmTools } from "./osm-tools";
import { type GeodataSettings, geodataDirs, geodataSettings } from "./settings";
import { inBackground } from "../logging/activity";
import { JobQueue, type JobQueueSpec } from "../jobs/job-queue";
import { LiveHub } from "../collab/live.hub";
import { fail, get, mark } from "./import-rows";
import { osmJob, pruneDownloads } from "./osm-import";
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

export { OSM_TABLES, importPolygons } from "./import-rows";
export { OSM_SOURCE, extractVia } from "./osm-import";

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
  /** @internal The service and its parts in this folder (`import-rows.ts`, `osm-import.ts`, `dem-import.ts`, `status.ts`, `start.ts`) read the members so marked. */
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
  private readonly lanes = new ImportLanes();
  /** @internal */
  readonly cancelled = new Set<string>();
  /** @internal One per running import: aborted on Cancel, so a download under way stops at once, not at the next step. */
  readonly aborts = new Map<string, AbortController>();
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
  /** @internal */
  stop(id: string): void {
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

  /** Purpose: run an OpenStreetMap import (`osm-import.ts`). */
  private async osmJob(run: ImportRun, projectId: string, o: Parameters<typeof osmJob>[3]): Promise<void> {
    return osmJob(this, run, projectId, o);
  }

  /** Purpose: keep the downloaded Geofabrik region files within their limits (`osm-import.ts`). Never throws. */
  private async pruneDownloads(): Promise<void> {
    return pruneDownloads(this);
  }

  /** Purpose: run a Copernicus GLO-30 import (`dem-import.ts`). */
  private async demJob(run: ImportRun, projectId: string): Promise<void> {
    return demJob(this, run, projectId);
  }

  /** Purpose: run an import of the planner's own elevation GeoTIFF (`dem-import.ts`). */
  private async demUploadJob(
    run: ImportRun,
    projectId: string,
    file: string,
    o: DemUploadOptions,
  ): Promise<void> {
    return demUploadJob(this, run, projectId, file, o);
  }

  // ---- rows ------------------------------------------------------------------------------------------------

  /** Purpose: record an import's status, start or progress (`import-rows.ts`). */
  private async mark(
    id: string,
    o: { status?: ImportStatus; started?: boolean; progress?: ImportRun["progress"] },
  ): Promise<void> {
    return mark(this, id, o);
  }

  private async fail(id: string, e: unknown): Promise<void> {
    return fail(this, id, e);
  }

  private async get(id: string): Promise<ImportRun | null> {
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
