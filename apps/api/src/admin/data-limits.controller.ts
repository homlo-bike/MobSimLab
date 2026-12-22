import { Body, Controller, ForbiddenException, Get, Put, Req } from "@nestjs/common";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { DATA_LIMIT_KEYS, DATA_LIMITS, type DataLimitKey } from "../config/data-limits";
import { parse } from "../http/parse";
import { Requires } from "../iam/requires";
import { ApiDoc, ApiTag } from "../openapi/doc";
import { DataLimitsService } from "./data-limits.service";

/** A change: each key a whole number within its range, or null for the server default; at least one key. */
const changeBody = z
  .strictObject(
    Object.fromEntries(
      DATA_LIMIT_KEYS.map((k) => [
        k,
        z.number().int().min(DATA_LIMITS[k].min).max(DATA_LIMITS[k].max).nullable().optional(),
      ]),
    ) as Record<DataLimitKey, z.ZodOptional<z.ZodNullable<z.ZodNumber>>>,
  )
  .refine((b) => Object.values(b).some((v) => v !== undefined), "nothing to change");

/**
 * Data limits (Administration → Data limits): how large a project area, map data and uploaded files may be.
 * Owners and Admins change them while the server runs; the environment gives the server defaults.
 */
@ApiTag("Administration: users", "Users, sign-up rules, group mappings and the audit log.")
@Controller("api/admin/data-limits")
export class DataLimitsController {
  constructor(
    private readonly limits: DataLimitsService,
    private readonly sessions: SessionService,
  ) {}

  /** Purpose: each limit with the value in force, the server default and the allowed range. */
  @Get()
  @ApiDoc({
    summary: "The data limits: the value in force, the server default and the allowed range of each",
  })
  @Requires("users.manage")
  get() {
    return this.limits.status();
  }

  /**
   * Purpose: change limits. Body: some of the keys `GET` lists, each a whole number within its range, or null to
   * use the server default again. Takes effect at once; audited.
   */
  @Put()
  @ApiDoc({
    summary: "Change data limits",
    description:
      "Body: some limits by key, each a whole number within its range or null for the server default. Takes effect at once. Audited.",
    body: changeBody,
  })
  @Requires("users.manage")
  async set(@Body() body: unknown, @Req() req: MslRequest) {
    const s = req.session;
    if (!s) throw new ForbiddenException();
    return this.limits.set(
      {
        userId: s.actor.userId,
        role: s.actor.role,
        ipHash: this.sessions.ipHash(req.ip),
        requestId: req.requestId ?? null,
      },
      parse(changeBody, body),
    );
  }
}
