import { readdir, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { sql } from "kysely";
import { inBackground } from "../logging/activity";
import type { JobQueue, JobQueueSpec } from "../jobs/job-queue";
import type { GeodataService, ImportStatus, MapDataJob, MapDataTask } from "./geodata.service";
import type { ImportLane } from "./import-lanes";

/**
 * The map data imports' queues and lanes (GeodataService): an import is put on its queue for the jobs process
 * (`MOBSIMLAB_JOBS=queue`, ADR-0054) or run in this process's lanes, run unless it was cancelled meanwhile, and
 * stopped on Cancel. In the jobs process the queues are worked and lost imports marked failed; in the API, readers
 * drop what they kept when the jobs process finishes an import. Called with the service itself; the steps they take
 * are the service's methods (`host.runQueued`, `host.fail` and the rest), as before the move.
 */
export type ImportQueueHost = Pick<
  GeodataService,
  | "db"
  | "log"
  | "dirs"
  | "jobs"
  | "lanes"
  | "cancelled"
  | "aborts"
  | "sending"
  | "sweep"
  | "moving"
  | "finished"
  | "enqueue"
  | "runTask"
  | "uploaded"
  | "dropUpload"
  | "stop"
  | "workQueue"
  | "failLost"
  | "importsMissed"
  | "importsMoved"
  | "runQueued"
  | "idle"
  | "osmJob"
  | "demJob"
  | "demUploadJob"
  | "get"
  | "mark"
  | "fail"
  | "pruneDownloads"
  | "changed"
>;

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

/** @internal */
export function enqueue(
  host: ImportQueueHost,
  id: string,
  projectId: string,
  lane: ImportLane,
  task: MapDataTask,
): void {
  const jobs = host.jobs;
  if (jobs?.queued) {
    const job: MapDataJob = { importId: id, projectId, task };
    const sent = jobs
      .send(lane === "own" ? OVERPASS_QUEUE : MAP_DATA_QUEUE, job, {
        singletonKey: lane === "own" ? projectId : id,
      })
      .then(
        () => undefined,
        async (e: unknown) => {
          host.log.warn(`map data import ${id} could not be queued: ${String(e)}`);
          await host
            .fail(id, new Error("The import could not be started; start it again"))
            .catch(() => undefined);
          await host.dropUpload(task);
        },
      );
    host.sending.add(sent);
    void sent.finally(() => host.sending.delete(sent));
    return;
  }
  host.lanes.add(projectId, lane, () =>
    // Outside the request that queued it, noted as under way (activity.ts).
    inBackground(`map data import ${id}`, () => host.runTask(id, projectId, task)),
  );
}

/**
 * Purpose: run a queued import (unless it was cancelled meanwhile) and do its work. Its uploaded file is removed
 * afterwards, whatever happened, also when it did not run.
 */
export async function runTask(
  host: ImportQueueHost,
  id: string,
  projectId: string,
  task: MapDataTask,
): Promise<void> {
  try {
    await host.runQueued(id, async () => {
      const run = await host.get(id);
      if (!run) return;
      if (task.kind === "osm") await host.osmJob(run, projectId, { ...task, upload: host.uploaded(task) });
      else if (task.kind === "dem") await host.demJob(run, projectId);
      else await host.demUploadJob(run, projectId, host.uploaded(task)!, task.options);
    });
  } finally {
    await host.dropUpload(task);
  }
}

/**
 * Purpose: the uploaded file a task names, checked to lie in the uploads folder (a job's data comes from the
 * queue). Throws for a path elsewhere.
 */
export function uploaded(host: ImportQueueHost, task: MapDataTask): string | undefined {
  const file = task.kind === "osm" ? task.upload : task.kind === "dem_upload" ? task.file : undefined;
  if (file === undefined) return undefined;
  if (dirname(resolve(file)) !== resolve(host.dirs.uploads))
    throw new Error("The import's uploaded file is not in the uploads folder");
  return file;
}

/** Purpose: remove a task's uploaded file, if it has one in the uploads folder. */
export async function dropUpload(host: ImportQueueHost, task: MapDataTask): Promise<void> {
  let file: string | undefined;
  try {
    file = host.uploaded(task);
  } catch {
    return;
  }
  if (file) await rm(file, { force: true }).catch(() => undefined);
}

/** @internal */
export function stop(host: ImportQueueHost, id: string): void {
  // Running here: stop it now. On the queue it runs in the jobs process, which is told through the job.
  if (host.aborts.has(id)) {
    host.cancelled.add(id);
    host.aborts.get(id)?.abort();
  }
  if (host.jobs?.queued)
    for (const q of [MAP_DATA_QUEUE, OVERPASS_QUEUE])
      void host.jobs
        .cancelWhere(q, { data: { importId: id } })
        .catch((e: unknown) => host.log.warn(`could not cancel the job of import ${id}: ${String(e)}`));
}

/**
 * Purpose: in the jobs process (`src/jobs.ts`), take the map data imports from their queues and run them.
 * Imports left queued or running with no job are marked failed (`failLost`) first and every few minutes after.
 */
export async function workQueue(host: ImportQueueHost): Promise<void> {
  const jobs = host.jobs;
  if (!jobs?.queued) throw new Error("map data imports are not on the queue (MOBSIMLAB_JOBS=queue)");
  await host.failLost(jobs);
  // Before the queues are worked: a removal must not overlap a download and its cut.
  await host.pruneDownloads();
  host.sweep = setInterval(
    () =>
      void host
        .failLost(jobs)
        .catch((e: unknown) => host.log.warn(`could not look for lost map data imports: ${String(e)}`)),
    LOST_IMPORT_SWEEP_MS,
  );
  host.sweep.unref();
  for (const q of [MAP_DATA_QUEUE, OVERPASS_QUEUE])
    await jobs.work<MapDataJob>(q, async (d, job) => {
      // The job's claim is gone: cancelled from the API, then the import stops as a Cancel here would; else
      // (it expired, its heartbeat was lost, the jobs process stops) it fails.
      const stop = () =>
        void jobs
          .state(q, job.id)
          .catch(() => null)
          .then((state) => {
            if (state === "cancelled") host.cancelled.add(d.importId);
            host.aborts.get(d.importId)?.abort();
          });
      job.signal.addEventListener("abort", stop, { once: true });
      try {
        await host.runTask(d.importId, d.projectId, d.task);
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
export async function failLost(host: ImportQueueHost, jobs: JobQueue): Promise<void> {
  const { rows } = await sql<{ id: string }>`
    SELECT id FROM geo.import WHERE status IN ('queued', 'running')
      AND COALESCE(started_at, created_at) < now() - interval '1 minute'`.execute(host.db);
  for (const { id } of rows) {
    const which = { data: { importId: id } };
    if ((await jobs.pending(MAP_DATA_QUEUE, which)) || (await jobs.pending(OVERPASS_QUEUE, which))) continue;
    await sql`UPDATE geo.import SET status = 'failed', finished_at = now(),
              error = 'The import stopped before it ended. Start it again.'
              WHERE id = ${id} AND status IN ('queued', 'running')`.execute(host.db);
  }
  // Uploads whose import ended without removing them (a jobs process that stopped): none waits a day. Not while
  // imports wait or run: one may wait longer than a day behind a busy queue.
  const { rows: busy } = await sql<{ n: string }>`
    SELECT count(*) AS n FROM geo.import WHERE status IN ('queued', 'running')`.execute(host.db);
  if (Number(busy[0]?.n ?? 0) > 0) return;
  const old = Date.now() - 24 * 3600_000;
  for (const f of await readdir(host.dirs.uploads).catch(() => [] as string[])) {
    const file = join(host.dirs.uploads, f);
    const st = await stat(file).catch(() => null);
    if (st && st.mtimeMs < old) await rm(file, { force: true }).catch(() => undefined);
  }
}

/**
 * Purpose: in the API, after announcements may have been missed (the listening connection was lost): read again
 * the projects whose imports finished or followed their area since, so readers drop what they kept of them.
 */
export async function importsMissed(host: ImportQueueHost, since: Date): Promise<void> {
  const { rows } = await sql<{ project_id: string }>`
    SELECT DISTINCT project_id FROM geo.import
    WHERE GREATEST(finished_at, (stats->>'followedAt')::timestamptz) >= ${new Date(since.getTime() - 60_000)}`
    .execute(host.db)
    .catch((e: unknown) => {
      host.log.warn(`could not read the imports finished meanwhile: ${String(e)}`);
      return { rows: [] as { project_id: string }[] };
    });
  for (const { project_id } of rows) {
    host.finished.delete(project_id);
    host.changed(project_id);
  }
}

/**
 * Purpose: in the API, when the database announces a change to a project's imports, drop what readers kept of its
 * data if an import finished, went away or followed its project's area (in the jobs process). Changes of progress
 * pass by. An import that follows its area keeps its ID, so the time it did is compared too (`stats.followedAt`,
 * osm-tiles.ts): by the IDs alone the API kept the street tiles of the old area.
 */
export function importsMoved(host: ImportQueueHost, projectId: string): void {
  if (host.moving.has(projectId)) return;
  const t = setTimeout(() => {
    host.moving.delete(projectId);
    sql<{ ids: string | null }>`
      SELECT string_agg(concat_ws('@', id::text, stats->>'followedAt'), ',' ORDER BY id) AS ids FROM geo.import
      WHERE project_id = ${projectId} AND status = 'done'`
      .execute(host.db)
      .then(({ rows }) => {
        const ids = rows[0]?.ids ?? "";
        if (host.finished.get(projectId) === ids) return;
        if (host.finished.size > 1000) host.finished.clear();
        host.finished.set(projectId, ids);
        host.changed(projectId);
      })
      .catch((e: unknown) => host.log.warn(`could not read the imports of ${projectId}: ${String(e)}`));
  }, 1_000);
  t.unref();
  host.moving.set(projectId, t);
}

/** Purpose: run a queued import, unless it was cancelled meanwhile; a failure marks it failed. */
export async function runQueued(host: ImportQueueHost, id: string, job: () => Promise<void>): Promise<void> {
  const { rows } = await sql<{ status: ImportStatus }>`
    SELECT status FROM geo.import WHERE id = ${id}`.execute(host.db);
  if (rows[0]?.status !== "queued") return;
  // Set before it is marked running, so a Cancel that sees it running always finds it here.
  host.aborts.set(id, new AbortController());
  try {
    await host.mark(id, { status: "running", started: true });
    await job();
  } catch (e) {
    await host.fail(id, e);
  } finally {
    host.cancelled.delete(id);
    host.aborts.delete(id);
  }
}

/** Purpose: wait until every queued import has run, or been put on its queue (tests). */
export async function idle(host: ImportQueueHost): Promise<void> {
  while (host.sending.size) await Promise.allSettled([...host.sending]);
  await host.lanes.idle();
}
