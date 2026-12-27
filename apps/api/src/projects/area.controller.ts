import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Post, Put, Req } from "@nestjs/common";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { Requires } from "../iam/requires";
import { areaBody, areaModeBody, estimateBody, ProjectAreaService } from "./area.service";
import type { ProjectActor } from "./projects.service";
import { parseNamed } from "../http/parse";
import { ApiDoc, ApiTag } from "../openapi/doc";

const parse = <T>(schema: z.ZodType<T>, value: unknown): T => parseNamed(schema, value, true);

const uuid = z.uuid();

/**
 * The project area from OpenStreetMap regions (#140). Every member reads it; Owners and Editors set it, which
 * queues the area's imports (checked in ProjectAreaService).
 */
@ApiTag("Project area", "A project's area and the map data imported for it.")
@Controller("api/projects/:id/area")
export class ProjectAreaController {
  constructor(
    private readonly area: ProjectAreaService,
    private readonly sessions: SessionService,
  ) {}

  private actor(req: MslRequest): ProjectActor {
    const s = req.session;
    if (!s) throw new ForbiddenException();
    return {
      userId: s.actor.userId,
      role: s.actor.role,
      ipHash: this.sessions.ipHash(req.ip),
      requestId: req.requestId ?? null,
    };
  }

  /** Purpose: the project's regions, the box imports cover and its size. */
  @Get()
  @ApiDoc({ summary: "The project's regions, the box imports cover and its size" })
  @Requires("projects.read")
  async get(@Param("id") id: string, @Req() req: MslRequest) {
    return this.area.get(this.actor(req), parse(uuid, id));
  }

  /**
   * Purpose: set the area (`{polygons, import}` from the area window, or `{regions, import}`) and queue the
   * imports. Answers the area and the imports; 400 when the polygons hold more map data than the limit.
   */
  @Put()
  @ApiDoc({
    summary: "Set the project area and queue its map data imports",
    description:
      "Body: `{ polygons, import }` or `{ regions, import }`. 400 when the polygons hold more map data than the limit.",
    returns: "The area and the imports.",
    body: areaBody,
  })
  @Requires("projects.read")
  async set(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    return this.area.set(this.actor(req), parse(uuid, id), parse(areaBody, body));
  }

  /**
   * Purpose: choose whether the area is the one drawn or worked out from what is drawn, and the automatic area's
   * distances. Answers the area.
   */
  @Put("mode")
  @ApiDoc({
    summary: "Choose a drawn or an automatic project area",
    description:
      "Body: `{ mode, stationM?, lineM? }`. `auto`: the area follows what is drawn, circles of `stationM` m round the " +
      "stations, stops and depots and bands of `lineM` m along the lines, updated a minute after each change. " +
      "`drawn`: the area last drawn.",
    returns: "The area.",
    body: areaModeBody,
  })
  @Requires("projects.read")
  async setMode(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    return this.area.setMode(this.actor(req), parse(uuid, id), parse(areaModeBody, body));
  }

  /** Purpose: download the area's map data again (Refresh map data). Answers what happened to each import. */
  @Post("refresh")
  @ApiDoc({
    summary: "Download the area's map data again",
    description: "Answers what happened to each import.",
  })
  @HttpCode(200)
  @Requires("projects.read")
  async refresh(@Param("id") id: string, @Req() req: MslRequest) {
    return { imports: await this.area.refresh(this.actor(req), parse(uuid, id)) };
  }
}

/**
 * What a drawn area would hold (`POST /api/area/estimate` with `{polygons}`), for the area window while the
 * planner draws, also before the project exists (New project). Pure geometry: nothing is fetched.
 */
@ApiTag("Project area", "A project's area and the map data imported for it.")
@Controller("api/area")
export class AreaEstimateController {
  constructor(private readonly area: ProjectAreaService) {}

  @Post("estimate")
  @ApiDoc({
    summary: "What a drawn area would hold",
    description:
      "For the area window while the planner draws, also before the project exists. Pure geometry: nothing is fetched.",
    body: estimateBody,
  })
  @HttpCode(200)
  @Requires("instance.read")
  estimate(@Body() body: unknown) {
    const b = parse(estimateBody, body);
    return this.area.estimate(b.polygons, b.previous);
  }
}
