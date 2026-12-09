import {
  Controller,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Req,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { DATABASE, type Database } from "../db/database";
import { parse } from "../http/parse";
import { Requires } from "../iam/requires";
import { ProjectsService } from "../projects/projects.service";
import { LiveHub } from "./live.hub";
import { ApiDoc, ApiTag } from "../openapi/doc";

const uuid = z.uuid();

/** What the people bar of a shared project loads besides the live connection (apps/api/src/collab). */
@ApiTag("Projects", "Projects, their members, sharing, saved drawings and value history.")
@Controller("api/projects/:id/people")
export class LiveController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly sessions: SessionService,
    private readonly hub: LiveHub,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  /**
   * Purpose: the profile picture of someone in a project, for the people bar. Only for those who may read the
   * project, and only of its members or of someone who has it open now (a visitor of a public project): a picture
   * of anyone else on the instance is 404. The address carries the picture's version (`?v=`), so the browser may
   * keep it.
   */
  @Get(":userId/picture")
  @ApiDoc({
    summary: "The profile picture of someone in a project, for the people bar",
    description:
      "Only for those who may read the project, and only of its members or of someone who has it open now (a visitor of a public project): a picture of anyone else on the instance is 404. The address carries the picture's version (`?v=`), so the browser may keep it.",
    returns: "The image.",
    response: "image",
  })
  @Requires("projects.read")
  async picture(
    @Param("id") id: string,
    @Param("userId") userId: string,
    @Req() req: MslRequest,
    @Res() res: Response,
  ): Promise<void> {
    const s = req.session;
    if (!s) throw new ForbiddenException();
    const projectId = parse(uuid, id);
    const person = parse(uuid, userId);
    await this.projects.authorize(
      { userId: s.actor.userId, role: s.actor.role, ipHash: this.sessions.ipHash(req.ip), requestId: null },
      projectId,
      "read",
    );
    const member = await this.db
      .selectFrom("project.member")
      .select("user_id")
      .where("project_id", "=", projectId)
      .where("user_id", "=", person)
      .executeTakeFirst();
    if (!member && !(await this.hub.isHere(projectId, person))) throw new NotFoundException();
    const row = await this.db
      .selectFrom("iam.user")
      .select(["picture", "picture_type"])
      .where("id", "=", person)
      .executeTakeFirst();
    if (!row?.picture || !row.picture_type) throw new NotFoundException();
    res.setHeader("Content-Type", row.picture_type);
    res.setHeader("Cache-Control", "private, max-age=604800, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    // An SVG opened on its own runs nothing and loads nothing (as for one's own picture).
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.end(row.picture);
  }
}
