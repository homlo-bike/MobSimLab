import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import type { MslRequest } from "../auth/session.service";
import { SessionService } from "../auth/session.service";
import { DATABASE, type Database } from "../db/database";
import { Requires } from "../iam/requires";
import { ApiDoc, ApiTag } from "../openapi/doc";

const instanceSchema = z.strictObject({ name: z.string().trim().min(1).max(100) });

/**
 * Setup wizard (05 §3.1): the instance name, then "Finish setup", which lets other users in. The wizard's other
 * steps (sign-up rules and group mappings, basemaps) use the Administration API, so they need nothing here.
 */
@ApiTag("Setup", "The first-run setup wizard.")
@Controller("api/setup")
export class SetupController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
  ) {}

  /** Purpose: wizard state. */
  @Get()
  @ApiDoc({ summary: "The setup wizard's state" })
  @Requires("setup.manage")
  async state() {
    return this.db
      .selectFrom("iam.instance")
      .select(["mode", "name", "setup_finished_at"])
      .executeTakeFirstOrThrow();
  }

  /** Purpose: set the instance name while in setup mode. Input: `{ name }`. */
  @Put("instance")
  @ApiDoc({
    summary: "Set the instance name while in setup mode",
    description: "Inputs: `{ name }`.",
    body: instanceSchema,
  })
  @Requires("setup.manage")
  async setInstance(@Body() body: unknown, @Req() req: MslRequest) {
    const parsed = instanceSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => i.message));
    return this.db.transaction().execute(async (tx) => {
      const before = await tx
        .selectFrom("iam.instance")
        .select(["mode", "name"])
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (before.mode !== "setup") throw new ConflictException("setup is already finished");
      await tx.updateTable("iam.instance").set({ name: parsed.data.name, updated_at: new Date() }).execute();
      await this.audit.append(
        {
          action: "instance.updated",
          objectType: "instance",
          actorId: req.session?.actor.userId,
          actorIpHash: this.sessions.ipHash(req.ip),
          requestId: req.requestId,
          before: { name: before.name },
          after: { name: parsed.data.name },
        },
        tx,
      );
      return { name: parsed.data.name };
    });
  }

  /** Purpose: finish setup. Other users can sign in from now on. */
  @Post("finish")
  @ApiDoc({ summary: "Finish setup", description: "Other users can sign in from now on." })
  @HttpCode(200)
  @Requires("setup.manage")
  async finish(@Req() req: MslRequest) {
    return this.db.transaction().execute(async (tx) => {
      const inst = await tx.selectFrom("iam.instance").select("mode").forUpdate().executeTakeFirstOrThrow();
      if (inst.mode !== "setup") throw new ConflictException("setup is already finished");
      await tx
        .updateTable("iam.instance")
        .set({ mode: "open", setup_finished_at: new Date(), updated_at: new Date() })
        .execute();
      await this.audit.append(
        {
          action: "instance.setup_finished",
          objectType: "instance",
          actorId: req.session?.actor.userId,
          actorIpHash: this.sessions.ipHash(req.ip),
          requestId: req.requestId,
          before: { mode: "setup" },
          after: { mode: "open" },
        },
        tx,
      );
      return { mode: "open" };
    });
  }
}
