import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import type { MslRequest } from "../auth/session.service";
import { can } from "../iam/policy";
import { Requires } from "../iam/requires";
import { type AppLogger, LOG_LEVELS, LOGGER, type LogLevel } from "./logger";
import { RecentLogs, type RecentLine } from "./recent.transport";
import { ApiDoc, ApiTag } from "../openapi/doc";

/** Most lines in one answer of `GET /api/logs/recent`. */
export const MAX_RECENT = 200;

/** The path the message console asks: its own request lines are left out, or every poll would show one. */
const RECENT_PATH = "/api/logs/recent";

/** Most entries in one batch from a browser. */
export const MAX_FRONTEND_BATCH = 50;

/** One browser log entry, as the web app's logger sends it (apps/web/src/logging/logger.ts). */
const entrySchema = z.object({
  level: z.enum(LOG_LEVELS),
  message: z.string().max(2000),
  /** When the browser wrote it (ms since 1970). */
  time: z.number().int().min(0).max(8.64e15).optional(),
  module: z.string().max(100).optional(),
  projectId: z.uuid().optional(),
  context: z
    .record(z.string().max(100), z.unknown())
    .refine((c) => JSON.stringify(c).length <= 4000, "context is larger than 4,000 characters")
    .optional(),
});

const batchSchema = z.object({ entries: z.array(entrySchema).min(1).max(MAX_FRONTEND_BATCH) });

/**
 * Browser logs (FR-LOG-02, 03 §6): the web app sends its entries here in batches. They are stored like the
 * API's own, with `origin` frontend and the signed-in user, after the same redaction.
 */
@ApiTag("Logs", "Server log lines and browser log entries.")
@Controller("api/logs")
export class LogsController {
  constructor(
    @Inject(LOGGER) private readonly logger: AppLogger,
    private readonly recent: RecentLogs,
  ) {}

  /**
   * Purpose: the server's latest log lines for the message console of the web app (App settings → Show logs), so
   * a planner can debug the server from the browser. The server writes lines at its log level and above
   * (Administration, or the console's settings for an administrator).
   * Inputs: `after`, the number of the last line the console has (absent or not a number: the latest lines).
   * Output: `{ latest, level, items }`: the newest line's number, the server's log level, and the lines after
   * `after`, oldest first, at most 200. Administrators get every line; others only the lines of their own
   * requests. Lines the browser sent (`origin` frontend) and the console's own requests are left out.
   */
  @Get("recent")
  @ApiDoc({
    summary: "The server's latest log lines, for the web app's message console",
    description:
      "Query: `after`, the number of the last line the client has. Administrators get every line; others only the lines of their own requests.",
    returns:
      "`{ latest, level, items }`: the newest line's number, the server's log level, and at most 200 lines after `after`, oldest first.",
  })
  @Requires("session.own")
  recentLines(@Query("after") rawAfter: string | undefined, @Req() req: MslRequest) {
    // A number the console cannot have (not a whole number): the latest lines, as on its first call.
    const n = Number(rawAfter);
    const after = rawAfter && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
    const actor = req.session?.actor ?? null;
    const all = can(actor, "users.manage");
    const keep = (l: RecentLine) =>
      l.origin !== "frontend" &&
      l.context?.path !== RECENT_PATH &&
      (all || (actor !== null && l.userId === actor.userId));
    const items = this.recent.after(after, keep, MAX_RECENT).map((l) => ({
      seq: l.seq,
      time: l.time,
      level: l.level.toLowerCase(),
      origin: l.origin,
      module: l.module ?? null,
      message: l.message,
    }));
    return { latest: this.recent.latest(), level: this.logger.level as LogLevel, items };
  }

  /**
   * Purpose: take a batch of browser log entries.
   * Inputs: `{ entries }`, at most 50, schema-checked; the body size cap is the API's 100 kB.
   * Side effects: writes each entry through the logger. Authenticated, CSRF-checked and rate-limited by the
   * global guard like every other write.
   */
  @Post()
  @ApiDoc({
    summary: "Take a batch of browser log entries",
    description:
      "At most 50 entries; the body is capped at 100 kB. Each entry goes through the server logger.",
    body: batchSchema,
  })
  @HttpCode(204)
  @Requires("session.own")
  ingest(@Body() body: unknown, @Req() req: MslRequest): void {
    const parsed = batchSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => i.message).join("; "));
    // Which browser and device sent them: a crash on a phone could not be told apart in the logs (23 Dec 2026).
    const userAgent = req.header("user-agent")?.slice(0, 300) || undefined;
    for (const e of parsed.data.entries) {
      this.logger.log(e.level, e.message, {
        origin: "frontend",
        module: e.module ?? "web",
        projectId: e.projectId,
        clientTime: e.time === undefined ? undefined : new Date(e.time).toISOString(),
        userAgent,
        // Kept under its own key, so a browser cannot set the user, request or origin of an entry.
        details: e.context,
      });
    }
  }
}
