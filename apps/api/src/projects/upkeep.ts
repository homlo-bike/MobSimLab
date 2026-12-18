import { rm } from "node:fs/promises";
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { sql } from "kysely";
import { DATABASE, type Database } from "../db/database";
import { geodataDirs, geodataSettings } from "../geodata/settings";
import { type AppLogger, LOGGER } from "../logging/logger";

/** How often the upkeep runs, ms. */
export const UPKEEP_EVERY_MS = 60 * 60 * 1000;
/** Days a deleted project stays in the bin before it is removed for good (the delete dialog says so). */
export const BIN_DAYS = 30;
/** Days an ended sign-in session (expired or signed out) is kept before it is deleted. */
export const ENDED_SESSION_DAYS = 1;
/** Projects removed in one statement: each takes its runs, results, map data and chat with it. */
const PURGE_BATCH = 10;

/**
 * Purpose: remove for good the projects that were deleted (moved to the bin) more than BIN_DAYS ago, with
 * everything that belongs to them in the database (by ON DELETE CASCADE) and their folder of OpenStreetMap
 * extracts on disk, a few at a time. Output: the ids removed. Side effects: deletes rows and files.
 */
export async function purgeBinnedProjects(
  db: Database,
  projectDir: (projectId: string) => string,
  days = BIN_DAYS,
): Promise<string[]> {
  const removed: string[] = [];
  for (;;) {
    const { rows } = await sql<{ id: string }>`
      DELETE FROM project.project
      WHERE id IN (
        SELECT id FROM project.project
        WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => ${days})
        ORDER BY deleted_at
        LIMIT ${PURGE_BATCH}
      )
      RETURNING id`.execute(db);
    for (const { id } of rows) {
      removed.push(id);
      // The id is a uuid from the database, so the path stays inside the projects folder.
      await rm(projectDir(id), { recursive: true, force: true });
    }
    if (rows.length < PURGE_BATCH) return removed;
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
 * projects that have been in the bin for BIN_DAYS, and sign-in sessions that ended a day ago.
 */
@Injectable()
export class StorageUpkeep implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> = Promise.resolve();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(LOGGER) private readonly logger: AppLogger,
  ) {}

  onApplicationBootstrap(): void {
    this.running = this.sweep();
    this.timer = setInterval(() => {
      this.running = this.sweep();
    }, UPKEEP_EVERY_MS).unref();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** Purpose: run both clean-ups. Never throws: a failure is logged, and the next hour tries again. */
  async sweep(): Promise<void> {
    try {
      const dirs = geodataDirs(geodataSettings());
      const purged = await purgeBinnedProjects(this.db, dirs.project);
      if (purged.length)
        this.logger.info(`removed ${purged.length} projects that were in the bin for ${BIN_DAYS} days`, {
          module: "projects",
          projects: purged,
        });
    } catch (e) {
      this.logger.warn(`bin purge failed: ${e instanceof Error ? e.message : String(e)}`, {
        module: "projects",
      });
    }
    try {
      const n = await deleteEndedSessions(this.db);
      if (n) this.logger.info(`deleted ${n} ended sign-in sessions`, { module: "auth" });
    } catch (e) {
      this.logger.warn(`session clean-up failed: ${e instanceof Error ? e.message : String(e)}`, {
        module: "auth",
      });
    }
  }
}
