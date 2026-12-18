import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { sql } from "kysely";
import { DATABASE, type Database } from "../db/database";
import { type AppLogger, LOGGER } from "../logging/logger";
import { deleteExpiredChat } from "./chat.service";

/** How often the agents chat messages past their project's time limit are deleted, ms. */
export const CHAT_RETENTION_EVERY_MS = 60 * 60 * 1000;

/** Longest one batch of the sweep waits for a lock. */
export const CHAT_RETENTION_LOCK_TIMEOUT = "30s";

/**
 * Deletes the agents chat messages older than their project keeps them (`agent_chat_keep_days`, migration 0048),
 * once at start and then every hour. Projects that keep their chat for good are not touched.
 */
@Injectable()
export class ChatRetention implements OnApplicationBootstrap, BeforeApplicationShutdown {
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
    }, CHAT_RETENTION_EVERY_MS).unref();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** Purpose: delete the expired messages of every project. Never throws: a failure is logged. */
  async sweep(): Promise<void> {
    this.busy = true;
    try {
      // Each batch waits at most CHAT_RETENTION_LOCK_TIMEOUT for a lock, so a sweep held up by another
      // transaction fails (and is tried the next hour) instead of waiting, and keeping the next sweeps out, for good.
      const n = await this.db.connection().execute(async (conn) => {
        await sql`SELECT set_config('lock_timeout', ${CHAT_RETENTION_LOCK_TIMEOUT}, false)`.execute(conn);
        try {
          return await deleteExpiredChat(conn);
        } finally {
          await sql`RESET lock_timeout`.execute(conn);
        }
      });
      if (n)
        this.logger.info(`deleted ${n} agents chat messages past their project's time limit`, {
          module: "agents",
        });
    } catch (e) {
      this.logger.warn(`agents chat upkeep failed: ${e instanceof Error ? e.message : String(e)}`, {
        module: "agents",
      });
    } finally {
      this.busy = false;
    }
  }
}
