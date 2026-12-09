import { BadRequestException, Body, Controller, Get, Inject, Put, Req } from "@nestjs/common";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import type { MslRequest } from "../auth/session.service";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { Requires } from "../iam/requires";
import { type AppLogger, LOG_LEVELS, LOGGER, type LogLevel } from "./logger";
import { ApiDoc, ApiTag } from "../openapi/doc";

const body = z.strictObject({ level: z.enum(LOG_LEVELS) });

/**
 * The server's log level, changed while it runs (#340). The level the server starts with is
 * MOBSIMLAB_LOG_LEVEL; a change here holds until the next restart and applies to this API process only.
 */
@ApiTag("Logs", "Server log lines and browser log entries.")
@Controller("api/admin/log-level")
export class LogLevelController {
  constructor(
    @Inject(LOGGER) private readonly logger: AppLogger,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  /** Purpose: the level in use now, the level the server starts with, and the levels there are. */
  @Get()
  @ApiDoc({ summary: "The level in use now, the level the server starts with, and the levels there are" })
  @Requires("users.manage")
  get() {
    return {
      level: this.logger.level as LogLevel,
      startLevel: this.config.logging?.level ?? "info",
      levels: LOG_LEVELS,
    };
  }

  /**
   * Purpose: set the level. Body `{ level }`.
   * Side effects: the console and the log file take entries from this level on at once (the database keeps
   * WARN and above whatever the level); an audit record names who changed it, from what to what.
   */
  @Put()
  @ApiDoc({
    summary: "Set the server's log level",
    description: "Takes effect at once. The database keeps WARN and above whatever the level. Audited.",
    body: body,
  })
  @Requires("users.manage")
  async set(@Body() raw: unknown, @Req() req: MslRequest) {
    const b = body.safeParse(raw);
    if (!b.success) throw new BadRequestException(`level must be one of ${LOG_LEVELS.join(", ")}`);
    const before = this.logger.level;
    if (before !== b.data.level) {
      await this.audit.append({
        action: "instance.log_level_changed",
        objectType: "instance",
        actorId: req.session?.actor.userId,
        requestId: req.requestId ?? null,
        before: { level: before },
        after: { level: b.data.level },
      });
      this.logger.level = b.data.level;
      this.logger.info(`log level changed from ${before} to ${b.data.level}`, { module: "logging" });
    }
    return this.get();
  }
}
