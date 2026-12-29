import { sql } from "kysely";
import { dataLimits } from "../config/data-limits";
import { polygonsKm2 } from "../projects/area-polygons";
import { projectArea } from "../projects/project-area";
import { inBackground } from "../logging/activity";
import type { JobQueueSpec } from "../jobs/job-queue";
import { FREED_GRACE_MS } from "./area-tiles";
import type { GeodataService } from "./geodata.service";

/**
 * Downloaded map data that follows the project area (optional project area, phases 4.3 and 4.4): after the area of
 * a project with an OpenStreetMap or elevation import changes, one follow per project (`GeodataService.followArea`,
 * `followHeights`) fetches the tiles it adds; when a freed tile's 24 hours are over, another removes it. Follows go on their own queue in the jobs process
 * (`MOBSIMLAB_JOBS=queue`, ADR-0054), one per project at a time, or run on a timer in this process. A sweep finds
 * the projects whose import no longer matches their area or holds tiles past their grace, after a restart or a
 * missed announcement. Called with the service itself.
 */
export type AreaFollowHost = Pick<
  GeodataService,
  | "db"
  | "log"
  | "jobs"
  | "followArea"
  | "followHeights"
  | "followers"
  | "planFollow"
  | "followTimers"
  | "followSweep"
  | "sweepFollows"
>;

/** The follows' queue: one per project at a time; a follow that fails is tried once more, then by the sweep. */
export const FOLLOW_QUEUE: JobQueueSpec = {
  name: "map-data-follow",
  atOnce: 2,
  expireInSeconds: 6 * 3600,
  retryLimit: 1,
  policy: "singleton",
};

/** A follow waits this long after an area change, so the changes of a few seconds make one follow, ms. */
export const FOLLOW_DELAY_MS = 30_000;
/** How often the sweep looks for projects whose map data should follow their area, ms. */
export const FOLLOW_SWEEP_MS = 60 * 60_000;

/** When each follow timer of this process is due, ms since 1970. */
const dueAt = new WeakMap<NodeJS.Timeout, number>();

/**
 * Purpose: plan a project's follow in `inMs`, unless one is planned already as soon; a follow planned for later
 * (the end of a grace) is planned sooner. Only projects with a current
 * OpenStreetMap import are followed. Never throws.
 */
export async function planFollow(
  host: AreaFollowHost,
  projectId: string,
  inMs = FOLLOW_DELAY_MS,
): Promise<void> {
  try {
    const { rows } = await sql<{ has: boolean }>`
      SELECT EXISTS (SELECT 1 FROM geo.import WHERE project_id = ${projectId} AND kind IN ('osm', 'dem')
        AND status = 'done')
        OR EXISTS (SELECT 1 FROM geo.population_layer WHERE project_id = ${projectId} AND source = 'worldpop'
          AND status = 'ready') AS has`.execute(host.db);
    if (!rows[0]?.has) return;
    const delay = Math.max(0, inMs);
    // A follow planned soon (an area change, the sweep) takes the place of one planned later (the end of a grace):
    // each follow plans the next grace's end again.
    const soon = delay <= FOLLOW_DELAY_MS;
    if (host.jobs?.queued) {
      // A follow that runs does not count: a change made meanwhile, or the end of a grace it planned, needs another.
      if (soon) await host.jobs.dropWaiting(FOLLOW_QUEUE, projectId);
      else if (await host.jobs.waiting(FOLLOW_QUEUE, projectId)) return;
      await host.jobs.send(
        FOLLOW_QUEUE,
        { projectId },
        { singletonKey: projectId, startAfterSeconds: Math.ceil(delay / 1000) },
      );
      return;
    }
    const planned = host.followTimers.get(projectId);
    if (planned) {
      if ((dueAt.get(planned) ?? 0) <= Date.now() + delay) return;
      clearTimeout(planned);
      host.followTimers.delete(projectId);
    }
    const t = setTimeout(() => {
      host.followTimers.delete(projectId);
      void inBackground(`map data of project ${projectId}`, () => follow(host, projectId));
    }, delay);
    t.unref();
    dueAt.set(t, Date.now() + delay);
    host.followTimers.set(projectId, t);
  } catch (e) {
    host.log.warn(`Project ${projectId}: could not plan the map data's follow: ${String(e)}`);
  }
}

/**
 * Purpose: run one follow and plan the next when a freed tile's grace ends. A failure is logged: the sweep tries
 * again. Throws only on the queue (it tries once more).
 */
export async function follow(host: AreaFollowHost, projectId: string, rethrow = false): Promise<void> {
  // Streets, heights and the other followers (population) follow apart: one that fails leaves the others done.
  let failed: unknown = null;
  let next: Date | null = null;
  const runs: [string, () => Promise<{ nextDropAt: Date | null } | null>][] = [
    ["streets", () => host.followArea(projectId)],
    ["heights", () => host.followHeights(projectId)],
    ...[...host.followers].map(([what, f]): [string, () => ReturnType<typeof f>] => [
      what,
      () => f(projectId),
    ]),
  ];
  for (const [what, run] of runs) {
    try {
      const at = (await run())?.nextDropAt ?? null;
      if (at && (!next || at < next)) next = at;
    } catch (e) {
      host.log.warn(`Project ${projectId}: the ${what} could not follow the area: ${String(e)}`);
      failed ??= e;
    }
  }
  if (next) await host.planFollow(projectId, next.getTime() - Date.now() + 1_000);
  if (failed && rethrow) throw failed;
}

/**
 * Purpose: the projects whose OpenStreetMap import should follow their area now: the import was cut to other
 * polygons than the area has, or holds a tile whose grace is over. Output: their ids.
 */
export async function projectsToFollow(host: AreaFollowHost, now = new Date()): Promise<string[]> {
  return [...new Set((await followsDue(host, now)).map((r) => r.id))];
}

/** Purpose: the imports `projectsToFollow` finds, as their project and kind. */
async function followsDue(
  host: AreaFollowHost,
  now: Date,
): Promise<{ id: string; kind: "osm" | "dem" | "population" }[]> {
  const graceStart = new Date(now.getTime() - FREED_GRACE_MS);
  const { rows } = await sql<{ id: string; kind: "osm" | "dem" | "population" }>`
    SELECT i.project_id AS id, i.kind
    FROM geo.import i JOIN project.project p ON p.id = i.project_id
    WHERE i.kind IN ('osm', 'dem') AND i.status = 'done' AND p.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM geo.import b WHERE b.project_id = i.project_id AND b.kind = i.kind
        AND b.status IN ('queued', 'running'))
      AND (
        (i.options -> 'area') IS DISTINCT FROM
          (CASE WHEN p.area_mode = 'auto' THEN p.auto_area_polygons ELSE p.area_polygons END)
        OR EXISTS (SELECT 1 FROM geo.osm_tile t WHERE t.import_id = i.id
          AND t.freed_at <= ${graceStart})
        OR EXISTS (SELECT 1 FROM geo.dem_tile t WHERE t.import_id = i.id
          AND t.freed_at <= ${graceStart}))
    UNION ALL
    -- The WorldPop layers downloaded for the area (population/population-follow.ts), with no import running.
    SELECT l.project_id AS id, 'population' AS kind
    FROM geo.population_layer l JOIN project.project p ON p.id = l.project_id
    WHERE l.source = 'worldpop' AND l.kind = 'grid' AND l.status = 'ready' AND (l.options ->> 'auto') = 'true'
      AND p.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM geo.population_layer b WHERE b.project_id = l.project_id
        AND b.status = 'importing')
      AND (
        (l.options -> 'area') IS DISTINCT FROM
          (CASE WHEN p.area_mode = 'auto' THEN p.auto_area_polygons ELSE p.area_polygons END)
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(l.options -> 'polygons', '[]'::jsonb)) h
          WHERE (h ->> 'freedAt')::timestamptz <= ${graceStart}))`.execute(host.db);
  return rows;
}

/**
 * Purpose: plan a follow for every project `projectsToFollow` finds, but not for an import whose area is larger than
 * an import of its kind takes (it is not followed: planning it would run a follow every hour that does nothing).
 * Never throws.
 */
export async function sweepFollows(host: AreaFollowHost): Promise<void> {
  try {
    const limit = {
      osm: dataLimits().osmMaxAreaKm2,
      dem: dataLimits().demMaxAreaKm2,
      population: dataLimits().populationMaxAreaKm2,
    };
    const planned = new Set<string>();
    for (const { id, kind } of await followsDue(host, new Date())) {
      if (planned.has(id)) continue;
      const area = await projectArea(host.db, id);
      if (area && polygonsKm2(area.polygons) > limit[kind]) continue;
      planned.add(id);
      await host.planFollow(id, 0);
    }
  } catch (e) {
    host.log.warn(`Could not look for map data to follow its area: ${String(e)}`);
  }
}

/**
 * Purpose: start following: sweep now and every `FOLLOW_SWEEP_MS`; in the jobs process, also work the follows'
 * queue. Side effects: a timer, stopped with the service.
 */
export async function startFollowing(host: AreaFollowHost): Promise<void> {
  if (host.jobs?.queued)
    await host.jobs.work<{ projectId: string }>(FOLLOW_QUEUE, ({ projectId }) =>
      follow(host, projectId, true),
    );
  await host.sweepFollows();
  host.followSweep.timer = setInterval(() => void host.sweepFollows(), FOLLOW_SWEEP_MS);
  host.followSweep.timer.unref();
}
