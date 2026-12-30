import { rm } from "node:fs/promises";
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { sql } from "kysely";
import { DATABASE, type Database, LONG_STATEMENT_MS } from "../db/database";
import { geodataDirs, geodataSettings } from "../geodata/settings";
import { type AppLogger, LOGGER } from "../logging/logger";
import { deleteExpiredVersions, KEEP_DAYS } from "./drawing-versions";

/** How often the upkeep runs, ms. */
export const UPKEEP_EVERY_MS = 60 * 60 * 1000;
/** Days a deleted project stays in the bin before it is removed for good (the delete dialog says so). */
export const BIN_DAYS = 30;
/** Days an ended sign-in session (expired or signed out) is kept before it is deleted. */
export const ENDED_SESSION_DAYS = 1;
/** Projects removed in one statement: each takes its runs, results, map data and chat with it. */
const PURGE_BATCH = 10;
/** Longest one statement of the upkeep waits for a lock. */
export const UPKEEP_LOCK_TIMEOUT = "30s";

/**
 * Purpose: remove for good the projects that were deleted (moved to the bin) more than BIN_DAYS ago, with
 * everything that belongs to them in the database (by ON DELETE CASCADE) and their folder of OpenStreetMap
 * extracts on disk, a few at a time. Output: the ids removed, and the folders that could not be removed (each
 * is logged by the caller; the rest of the batch is still cleaned). Side effects: deletes rows and files.
 */
export async function purgeBinnedProjects(
  db: Database,
  projectDir: (projectId: string) => string,
  days = BIN_DAYS,
): Promise<{ removed: string[]; leftFolders: string[] }> {
  const removed: string[] = [];
  const leftFolders: string[] = [];
  for (;;) {
    const { rows } = await sql<{ id: string }>`
      DELETE FROM project.project
      -- Checked again on the row itself: a project restored (ProjectsService.restore) while this statement waited
      -- for its row lock is left alone, which the subquery's earlier snapshot alone would not do.
      WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => ${days}) AND id IN (
        SELECT id FROM project.project
        WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => ${days})
        ORDER BY deleted_at
        LIMIT ${PURGE_BATCH}
      )
      RETURNING id`.execute(db);
    for (const { id } of rows) {
      removed.push(id);
      // The id is a uuid from the database, so the path stays inside the projects folder.
      await rm(projectDir(id), { recursive: true, force: true }).catch(() =>
        leftFolders.push(projectDir(id)),
      );
    }
    if (rows.length < PURGE_BATCH) return { removed, leftFolders };
  }
}

/**
 * Purpose: delete the sign-in sessions that ended (idle or absolute expiry, or signed out) more than `days` ago.
 * They can never be used again. Output: how many were deleted.
 */
export async function deleteEndedSessions(db: Database, days = ENDED_SESSION_DAYS): Promise<number> {
  const before = sql<Date>`now() - make_interval(days => ${days})`;
  const r = await db
    .deleteFrom("iam.session")
    .where((eb) =>
      eb.or([
        eb("idle_expires_at", "<", before),
        eb("absolute_expires_at", "<", before),
        eb("revoked_at", "<", before),
      ]),
    )
    .executeTakeFirst();
  return Number(r.numDeletedRows ?? 0);
}

/**
 * Keeps the database and the data folder from growing without bound, once at start and then every hour: removes
 * projects that have been in the bin for BIN_DAYS, versions of saved parts older than KEEP_DAYS (but a part's current
 * one), and sign-in sessions that ended a day ago.
 */
@Injectable()
export class StorageUpkeep implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> = Promise.resolve();
  private busy = false;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(LOGGER) private readonly logger: AppLogger,
  ) {}

  onApplicationBootstrap(): void {
    this.running = this.sweep();
    this.timer = setInterval(() => {
      // One sweep at a time: one still under way is not joined by another.
      if (!this.busy) this.running = this.sweep();
    }, UPKEEP_EVERY_MS).unref();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** Purpose: run the clean-ups. Never throws: a failure is logged, and the next hour tries again. */
  async sweep(): Promise<void> {
    this.busy = true;
    try {
      // Each statement waits at most UPKEEP_LOCK_TIMEOUT for a lock, so a sweep held up by another transaction
      // fails (and is tried the next hour) instead of waiting for good.
      await this.db.connection().execute(async (conn) => {
        // Removing a project takes its map data along, which may take longer than a request's statement may.
        await sql`SELECT set_config('lock_timeout', ${UPKEEP_LOCK_TIMEOUT}, false),
          set_config('statement_timeout', ${String(LONG_STATEMENT_MS)}, false)`.execute(conn);
        try {
          await this.purge(conn);
          await this.versions(conn);
          await this.sessions(conn);
        } finally {
          await sql`RESET lock_timeout`.execute(conn);
          await sql`RESET statement_timeout`.execute(conn);
        }
      });
    } catch (e) {
      this.logger.warn(`storage upkeep failed: ${e instanceof Error ? e.message : String(e)}`, {
        module: "projects",
      });
    } finally {
      this.busy = false;
    }
  }

  private async purge(db: Database): Promise<void> {
    try {
      const dirs = geodataDirs(geodataSettings());
      const { removed, leftFolders } = await purgeBinnedProjects(db, dirs.project);
      if (removed.length)
        this.logger.info(`removed ${removed.length} projects that were in the bin for ${BIN_DAYS} days`, {
          module: "projects",
          projects: removed,
        });
      if (leftFolders.length)
        this.logger.warn(`could not remove the folders of removed projects; delete them by hand`, {
          module: "projects",
          folders: leftFolders,
        });
    } catch (e) {
      this.logger.warn(`bin purge failed: ${e instanceof Error ? e.message : String(e)}`, {
        module: "projects",
      });
    }
  }

  private async versions(db: Database): Promise<void> {
    try {
      const n = await deleteExpiredVersions(db);
      if (n) this.logger.info(`deleted ${n} versions older than ${KEEP_DAYS} days`, { module: "projects" });
    } catch (e) {
      this.logger.warn(`version clean-up failed: ${e instanceof Error ? e.message : String(e)}`, {
        module: "projects",
      });
    }
  }

  private async sessions(db: Database): Promise<void> {
    try {
      const n = await deleteEndedSessions(db);
      if (n) this.logger.info(`deleted ${n} ended sign-in sessions`, { module: "auth" });
    } catch (e) {
      this.logger.warn(`session clean-up failed: ${e instanceof Error ? e.message : String(e)}`, {
        module: "auth",
      });
    }
  }
}
