import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  Optional,
} from "@nestjs/common";
import { sql } from "kysely";
import { AuditService, projectChain } from "../audit/audit.service";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { DATABASE, type Database } from "../db/database";
import { JobQueue, type JobQueueSpec } from "../jobs/job-queue";
import { inBackground } from "../logging/activity";
import { type AreaPolygon, areaLimitMb, estimateArea, polygonsKm2 } from "./area-polygons";
import { autoArea, autoAreaTiles, drawnNetwork } from "./auto-area";
import type { DrawingKind } from "./drawings";
import { areaPolygonsOf } from "./project-area";
import type { ProjectsService } from "./projects.service";

/**
 * The area keeper (optional project area, phase 3.2): a project in automatic mode has its area worked out from
 * what is drawn (projects/auto-area.ts). Saving a part that the area follows marks the project
 * (`area_changed_at`); the area is worked out a minute after the last change, and at most every five minutes, so
 * a planner drawing a line does not start one update per click. The update compares the new area with the kept
 * one, saves it only when it changed, and writes one log entry when its tiles changed. With the jobs process
 * (MOBSIMLAB_JOBS=queue, ADR-0054) the update runs there, off the API's thread; otherwise in this process. The mark
 * is in the database, so an update that was due when the server stopped is made when it starts again.
 */

/** The parts of a project the automatic area follows. */
const FOLLOWED: ReadonlySet<DrawingKind> = new Set<DrawingKind>([
  "railway",
  "street-lines",
  "depots",
  "plugin-lines",
  "cargo-bike",
]);

/** The area is worked out this long after the last change, ms. */
export const QUIET_MS = 60_000;
/** And at most this often, ms. */
export const MIN_GAP_MS = 5 * 60_000;
/** How often marked projects are looked for (after a restart, or an update that failed), ms. */
export const SWEEP_MS = 5 * 60_000;
/** Projects looked for at once. */
const SWEEP_BATCH = 500;
/**
 * The demand model's area round stations, stops and lines, m: when the planner downloads map data, the automatic
 * area covers it too, so the ridership estimate reads the project's own data (Homlo, 24 Dec 2026).
 */
export const DEMAND_M = 2000;

/** The queue the updates go on in the jobs process: one update per project at a time. */
export const AREA_QUEUE: JobQueueSpec = {
  name: "project-area",
  atOnce: 2,
  expireInSeconds: 10 * 60,
  retryLimit: 2,
  policy: "singleton",
};

/** Purpose: when a marked project's area is due: QUIET_MS after its last change, MIN_GAP_MS after the last update. */
export function dueAt(changedAt: Date, lastAt: Date | null): number {
  return Math.max(changedAt.getTime() + QUIET_MS, lastAt ? lastAt.getTime() + MIN_GAP_MS : 0);
}

/** Purpose: the tiles of an area as `detail x/y` keys, sorted, to compare two areas. */
export function tileKeys(polygons: readonly AreaPolygon[]): string[] {
  return autoAreaTiles(polygons)
    .map((t) => `${t.detail} ${t.x}/${t.y}`)
    .sort();
}

/** What one update did. */
export interface AreaUpdate {
  /** skipped: not marked or not in automatic mode; early: not due yet; same: worked out, no change; changed: saved. */
  outcome: "skipped" | "early" | "same" | "changed";
  /** When to try again (the project changed again meanwhile, or it was not due), ms from now; absent: done. */
  againInMs?: number;
}

/** Projects with timers in this process (MOBSIMLAB_JOBS=here), so each has at most one. */
const timers = new Map<string, NodeJS.Timeout>();
/** The projects services listened to, so a service shared by two modules is listened to once. */
const listening = new WeakSet<object>();

@Injectable()
export class AreaKeeper implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly log = new Logger("AreaKeeper");
  private sweeper: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Optional() private readonly jobs?: JobQueue,
  ) {}

  /**
   * Purpose: mark a project after each save of a part its automatic area follows (projects.service
   * `onDrawingSaved`). The save waits for the mark, so the area reads "updating" as soon as the save has answered.
   */
  listen(projects: ProjectsService): void {
    if (listening.has(projects)) return;
    listening.add(projects);
    projects.onDrawingSaved((id, kind) => {
      if (!FOLLOWED.has(kind)) return;
      // Only the mark is waited for; planning the update (a queue job) goes on in the background.
      return this.markRow(id, {})
        .then((row) => {
          if (row)
            this.planMarked(id, row).catch((e: unknown) =>
              this.log.warn(`Project ${id}: could not plan the area: ${String(e)}`),
            );
        })
        .catch((e: unknown) => this.log.warn(`Project ${id}: could not mark the area: ${String(e)}`));
    });
  }

  /**
   * Purpose: mark a project in automatic mode as changed now and plan its update; `now` makes it due at once (the
   * planner just switched to the automatic area). Nothing happens for a project with a drawn area.
   */
  async mark(projectId: string, o: { now?: boolean } = {}): Promise<void> {
    const row = await this.markRow(projectId, o);
    if (row) await this.planMarked(projectId, row, !!o.now);
  }

  /** Purpose: write the mark of `mark`. Output: the marks, or null for a project with a drawn area. */
  private async markRow(
    projectId: string,
    o: { now?: boolean },
  ): Promise<{ area_changed_at: Date; auto_area_at: Date | null } | null> {
    // Kept to the millisecond, as a JavaScript date holds it, so the update can tell whether it changed since.
    const at = o.now
      ? sql<Date>`date_trunc('milliseconds', now()) - make_interval(secs => ${QUIET_MS / 1000})`
      : sql<Date>`date_trunc('milliseconds', now())`;
    const row = await this.db
      .updateTable("project.project")
      .set({ area_changed_at: at, ...(o.now ? { auto_area_at: null } : {}) })
      .where("id", "=", projectId)
      .where("area_mode", "=", "auto")
      .where("deleted_at", "is", null)
      .returning(["area_changed_at", "auto_area_at"])
      .executeTakeFirst();
    return row?.area_changed_at
      ? { area_changed_at: row.area_changed_at, auto_area_at: row.auto_area_at }
      : null;
  }

  /** Purpose: plan the update of a project just marked, when it is due. */
  private planMarked(
    projectId: string,
    row: { area_changed_at: Date; auto_area_at: Date | null },
    sooner = false,
  ): Promise<void> {
    return this.plan(projectId, dueAt(row.area_changed_at, row.auto_area_at) - Date.now(), sooner);
  }

  /**
   * Purpose: work out a marked project's automatic area when it is due, and keep it when it changed.
   * Inputs: the project id; `now` (tests). Output: what was done, and when to try again. Side effects: saves the
   * polygons, clears the mark unless the project changed meanwhile, and logs a change of tiles.
   */
  async update(projectId: string, now = Date.now()): Promise<AreaUpdate> {
    const p = await this.db
      .selectFrom("project.project")
      .select([
        "area_mode",
        "auto_area_polygons",
        "area_station_m",
        "area_line_m",
        "area_changed_at",
        "auto_area_at",
      ])
      .where("id", "=", projectId)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    if (!p || p.area_mode !== "auto" || !p.area_changed_at) return { outcome: "skipped" };
    const due = dueAt(p.area_changed_at, p.auto_area_at);
    if (due > now) return { outcome: "early", againInMs: due - now };
    const docs = Object.fromEntries(
      (
        await this.db
          .selectFrom("project.drawing")
          .select(["kind", "doc"])
          .where("project_id", "=", projectId)
          .where("kind", "in", [...FOLLOWED])
          .execute()
      ).map((d) => [d.kind, d.doc]),
    );
    // The planner downloads map data (as the area window says): the demand model's area is covered too.
    const downloads = await sql<{ on: boolean }>`
      SELECT EXISTS (SELECT 1 FROM geo.import WHERE project_id = ${projectId} AND kind = 'osm') AS on`
      .execute(this.db)
      .then((r) => !!r.rows[0]?.on);
    const network = drawnNetwork(docs);
    const distances = { stationM: p.area_station_m, lineM: p.area_line_m };
    let polygons = autoArea(network, { ...distances, demandM: downloads ? DEMAND_M : null });
    // The demand band only while the area stays within the map data a project may hold (the area window's limit).
    if (downloads && estimateArea(polygons, areaLimitMb()).overLimit) polygons = autoArea(network, distances);
    const before = areaPolygonsOf({ area_mode: "auto", auto_area_polygons: p.auto_area_polygons });
    const changed = JSON.stringify(before) !== JSON.stringify(polygons);
    const tilesBefore = tileKeys(before);
    const tilesAfter = changed ? tileKeys(polygons) : tilesBefore;
    const tilesChanged = tilesBefore.join(",") !== tilesAfter.join(",");
    const saved = await this.db.transaction().execute(async (tx) => {
      const r = await tx
        .updateTable("project.project")
        .set({
          ...(changed ? { auto_area_polygons: JSON.stringify(polygons) } : {}),
          auto_area_at: new Date(now),
          // Cleared only when nothing was saved since it was read; otherwise the newer change is worked out next.
          area_changed_at: sql<Date | null>`CASE WHEN area_changed_at = ${p.area_changed_at} THEN NULL ELSE area_changed_at END`,
        })
        .where("id", "=", projectId)
        .where("area_mode", "=", "auto")
        // Another update that read the same state and saved first wins; this one leaves everything as it is.
        .where(sql<boolean>`auto_area_at IS NOT DISTINCT FROM ${p.auto_area_at}`)
        .returning(["area_changed_at"])
        .executeTakeFirst();
      if (!r) return null;
      if (tilesChanged) {
        const summary = (ps: AreaPolygon[], tiles: string[]) => ({
          mode: "auto",
          polygons: ps.length,
          km2: Math.round(polygonsKm2(ps) * 10) / 10,
          tiles: tiles.length,
        });
        await this.audit.append(
          {
            chain: projectChain(projectId),
            action: "project.area_updated",
            objectType: "project",
            objectId: projectId,
            projectId,
            actorId: null,
            before: summary(before, tilesBefore),
            after: summary(polygons, tilesAfter),
          },
          tx,
        );
      }
      return { left: r.area_changed_at };
    });
    if (!saved) {
      // Another update saved first, or the planner chose again meanwhile (which asks for an update at once): when
      // the project is still marked, its update is planned again, so it does not wait for the next sweep.
      const still = await this.db
        .selectFrom("project.project")
        .select(["area_changed_at", "auto_area_at"])
        .where("id", "=", projectId)
        .where("area_mode", "=", "auto")
        .executeTakeFirst();
      return still?.area_changed_at
        ? {
            outcome: "skipped",
            againInMs: Math.max(0, dueAt(still.area_changed_at, still.auto_area_at) - now),
          }
        : { outcome: "skipped" };
    }
    const { left } = saved;
    const outcome = changed ? "changed" : "same";
    return left ? { outcome, againInMs: Math.max(0, dueAt(left, new Date(now)) - now) } : { outcome };
  }

  /**
   * Purpose: plan a project's update in `inMs` ms: on the jobs queue unless one waits or runs for it already (that
   * one plans the next when the project changed meanwhile), else with a timer in this process. `sooner`: an update
   * waiting for later is dropped first, so this one is not held up by it (the planner just chose the automatic area
   * or new distances).
   */
  private async plan(projectId: string, inMs: number, sooner = false): Promise<void> {
    if (this.stopped) return;
    const delay = Math.max(0, inMs);
    if (this.jobs?.queued) {
      if (sooner) await this.jobs.dropWaiting(AREA_QUEUE, projectId);
      if (await this.jobs.pending(AREA_QUEUE, projectId)) return;
      await this.jobs.send(
        AREA_QUEUE,
        { projectId },
        { singletonKey: projectId, startAfterSeconds: Math.ceil(delay / 1000) },
      );
      return;
    }
    const waiting = timers.get(projectId);
    if (waiting && !sooner) return;
    if (waiting) clearTimeout(waiting);
    const t = setTimeout(() => {
      timers.delete(projectId);
      void inBackground(`project area ${projectId}`, () => this.update(projectId))
        .then((r) => (r.againInMs === undefined ? undefined : this.plan(projectId, r.againInMs)))
        .catch((e: unknown) =>
          this.log.warn(`Project ${projectId}: the area could not be updated: ${String(e)}`),
        );
    }, delay);
    t.unref();
    timers.set(projectId, t);
  }

  /** Purpose: in the jobs process, take the updates from the queue; each plans the next when one is needed. */
  async workQueue(): Promise<void> {
    const queue = this.jobs;
    if (!queue?.queued) throw new Error("area updates are not on the queue (MOBSIMLAB_JOBS=queue)");
    await queue.work<{ projectId: string }>(AREA_QUEUE, async ({ projectId }) => {
      const r = await this.update(projectId);
      if (r.againInMs !== undefined)
        await queue.send(
          AREA_QUEUE,
          { projectId },
          { singletonKey: projectId, startAfterSeconds: Math.ceil(r.againInMs / 1000) },
        );
    });
  }

  /** Purpose: in the API, plan the updates of marked projects now and every SWEEP_MS. */
  onApplicationBootstrap(): void {
    if (this.config.jobsProcess) return;
    void this.sweep();
    this.sweeper = setInterval(() => void this.sweep(), SWEEP_MS);
    this.sweeper.unref();
  }

  beforeApplicationShutdown(): void {
    this.stopped = true;
    if (this.sweeper) clearInterval(this.sweeper);
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
  }

  /** Purpose: plan the update of every marked project (left by a restart, or by an update that failed). Never throws. */
  async sweep(): Promise<void> {
    try {
      const rows = await this.db
        .selectFrom("project.project")
        .select(["id", "area_changed_at", "auto_area_at"])
        .where("area_changed_at", "is not", null)
        .where("area_mode", "=", "auto")
        .where("deleted_at", "is", null)
        .orderBy("area_changed_at")
        .limit(SWEEP_BATCH)
        .execute();
      for (const r of rows) await this.plan(r.id, dueAt(r.area_changed_at!, r.auto_area_at) - Date.now());
    } catch (e) {
      this.log.warn(`marked project areas could not be looked for: ${String(e)}`);
    }
  }
}
