import {
  Global,
  Inject,
  Injectable,
  Module,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { sql } from "kysely";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { DATABASE, type Database } from "../db/database";
import { DatabaseTransport } from "./db.transport";
import { type AppLogger, createLogger, LOGGER } from "./logger";
import { AuditService } from "../audit/audit.service";
import { LogLevelController } from "./log-level.controller";
import { LogsController } from "./logs.controller";
import { NestWinstonLogger } from "./nest-logger";
import { RecentLogs } from "./recent.transport";
import { setTimingLogger, SUMMARY_EVERY_MS, watchEventLoop, writeRouteSummary } from "./timing";

/** How often the log partitions are created ahead and old ones dropped. */
const MAINTAIN_EVERY_MS = 60 * 60 * 1000;

/**
 * Longest the upkeep waits for the log table's lock. Adding or dropping a partition locks the whole table, and
 * while it waits behind a long read every log entry waits behind it: past this it gives up until the next hour
 * (partitions are made a week ahead).
 */
export const MAINTAIN_LOCK_TIMEOUT = "30s";

/**
 * Connects the logger to the database once the app is up, and keeps the daily log partitions: makes the next
 * days' partitions and drops those older than 30 days (`logs.maintain`, db/migrations/0010_logs.sql).
 */
@Injectable()
export class LogMaintenance implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly transport: DatabaseTransport;
  private timer: NodeJS.Timeout | null = null;
  /** Writes the per-minute request times (timing.ts). */
  private summaryTimer: NodeJS.Timeout | null = null;
  private running: Promise<void> = Promise.resolve();
  private busy = false;
  /** Longest the upkeep waits for the log table's lock (tests shorten it). */
  lockTimeout = MAINTAIN_LOCK_TIMEOUT;

  constructor(
    @Inject(LOGGER) private readonly logger: AppLogger,
    @Inject(DATABASE) private readonly db: Database,
  ) {
    this.transport = new DatabaseTransport(db);
  }

  onApplicationBootstrap(): void {
    this.logger.add(this.transport);
    setTimingLogger(this.logger);
    watchEventLoop(true);
    this.summaryTimer = setInterval(() => writeRouteSummary(), SUMMARY_EVERY_MS).unref();
    this.running = this.maintain();
    this.timer = setInterval(() => {
      // One upkeep at a time: one still under way is not joined by another.
      if (!this.busy) this.running = this.maintain();
    }, MAINTAIN_EVERY_MS).unref();
  }

  /** Runs before any module's shutdown hook, so the database is still open for the last entries. */
  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    if (this.summaryTimer) clearInterval(this.summaryTimer);
    writeRouteSummary();
    watchEventLoop(false);
    setTimingLogger(null);
    await this.running;
    this.logger.remove(this.transport);
    await this.transport.flush();
  }

  /** Purpose: write waiting entries now (tests use it). */
  flush(): Promise<void> {
    return this.transport.flush();
  }

  /** Purpose: run `logs.maintain()`. Never throws: a failure is logged. */
  async maintain(): Promise<void> {
    try {
      this.busy = true;
      const { rows } = await this.db.transaction().execute(async (tx) => {
        await sql`SELECT set_config('lock_timeout', ${this.lockTimeout}, true)`.execute(tx);
        return sql<{ dropped: number }>`SELECT logs.maintain() AS dropped`.execute(tx);
      });
      const dropped = Number(rows[0]?.dropped ?? 0);
      if (dropped)
        this.logger.info(`dropped ${dropped} log partitions older than 30 days`, { module: "logging" });
    } catch (e) {
      this.logger.warn(`log partition upkeep failed: ${e instanceof Error ? e.message : String(e)}`, {
        module: "logging",
      });
    } finally {
      this.busy = false;
    }
  }
}

/**
 * Logging (ADR-0022, 03 §4 `logging`): the Winston logger every module can inject as LOGGER, the Nest adapter
 * that sends Nest's own and every `new Logger()` message through it, the database sink, and the browser log
 * endpoint, and the latest lines for the message console.
 */
@Global()
@Module({
  controllers: [LogsController, LogLevelController],
  providers: [
    { provide: RecentLogs, useFactory: () => new RecentLogs() },
    {
      provide: LOGGER,
      inject: [APP_CONFIG, RecentLogs],
      useFactory: (config: AppConfig, recent: RecentLogs) => {
        const logger = createLogger(config.logging ?? { level: "info" });
        // The latest lines, for the message console of the web app (GET /api/logs/recent).
        logger.add(recent);
        return logger;
      },
    },
    {
      provide: NestWinstonLogger,
      inject: [LOGGER],
      useFactory: (logger: AppLogger) => new NestWinstonLogger(logger),
    },
    LogMaintenance,
    AuditService,
  ],
  exports: [LOGGER, NestWinstonLogger],
})
export class LoggingModule {}
