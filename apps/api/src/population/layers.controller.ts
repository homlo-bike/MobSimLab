import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { BenefitsService } from "../benefits/benefits.service";
import { OverpassError } from "../gateway/overpass.client";
import { WorldPopError } from "../gateway/worldpop.client";
import { Requires } from "../iam/requires";
import type { ProjectActor } from "../projects/projects.service";
import { layerDetails, PopulationLayersService, viewImportRequest, viewRequest } from "./layers.service";
import { type Bbox, PopulationService } from "./population.service";
import { uploadMeta } from "./uploads";
import { parse } from "../http/parse";
import { ApiDoc, ApiTag } from "../openapi/doc";

const uuid = z.uuid();
const primaryBody = z.strictObject({ layerId: z.uuid().nullable() });
const patchBody = layerDetails.partial().refine((b) => Object.keys(b).length > 0, "nothing to change");
const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const gridBody = z.strictObject({
  bbox: z.tuple([
    z.number().min(-180).max(180),
    z.number().min(-89.999).max(89.999),
    z.number().min(-180).max(180),
    z.number().min(-89.999).max(89.999),
  ]),
});
const catchmentsBody = z.strictObject({
  areas: z
    .array(z.object({ id: z.string().min(1).max(100), ring: z.array(lonLat).min(4).max(200) }))
    .min(1)
    .max(400),
});
/** The `info` query parameter of an upload: the layer's details and how to read the file (JSON). */
const uploadInfo = z.strictObject({ details: layerDetails, file: uploadMeta });

/**
 * Population layers of a project (06-gis §3, FR-GIS-04): WorldPop and GHSL imports for the project area, the
 * planners' own files, the primary layer and the difference layer. Every member reads; Owners and Editors
 * change (checked in PopulationLayersService).
 */
@ApiTag("Population", "Population layers of a project and people counts over areas.")
@Controller("api/projects/:id/population")
export class PopulationLayersController {
  constructor(
    private readonly layers: PopulationLayersService,
    private readonly population: PopulationService,
    private readonly benefits: BenefitsService,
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

  /** Purpose: the project area, the layers and the choices an import offers. */
  @Get()
  @ApiDoc({ summary: "The project area, the layers and the choices an import offers" })
  @Requires("projects.read")
  async overview(@Param("id") id: string, @Req() req: MslRequest) {
    return this.layers.overview(this.actor(req), parse(uuid, id));
  }

  /**
   * Purpose: import WorldPop or GHSL for the project area. Body: `{ source: "worldpop", year? }` or
   * `{ source: "ghsl", epoch?, resolution? }`, with optional `name` and `confidence`.
   * Output: `{ layer }`, importing; poll `GET layers/:layerId` until it is ready or failed.
   */
  @Post("imports")
  @ApiDoc({
    summary: "Import WorldPop or GHSL for the project area",
    description:
      'Body: `{ source: "worldpop", year? }` or `{ source: "ghsl", epoch?, resolution? }`, with optional `name` and `confidence`.',
    returns: "`{ layer }`, importing; poll `GET layers/:layerId` until it is ready or failed.",
    body: viewImportRequest,
  })
  @Requires("projects.read")
  async startImport(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    return {
      layer: await this.layers.startImport(this.actor(req), parse(uuid, id), parse(viewImportRequest, body)),
    };
  }

  /**
   * Purpose: upload the planner's own population file as a new layer. Body: the raw file
   * (`application/octet-stream`). Query: `info`, JSON `{ details: { name, licence, sourceUrl, citation,
   * confidence, referenceYear }, file: { format: "geotiff" | "geojson" | "csv", … } }`.
   */
  @Post("uploads")
  @ApiDoc({
    summary: "Upload the planner's own population file as a new layer",
    description:
      'Body: the raw file as application/octet-stream. Query: `info`, JSON `{ details: { name, licence, sourceUrl, citation, confidence, referenceYear }, file: { format: "geotiff" | "geojson" | "csv", … } }`.',
    request: "binary",
  })
  @Requires("projects.read")
  async upload(
    @Param("id") id: string,
    @Query("info") info: unknown,
    @Body() body: unknown,
    @Req() req: MslRequest,
  ) {
    if (typeof info !== "string" || info.length > 32_768) throw new BadRequestException("info is missing");
    let json: unknown;
    try {
      json = JSON.parse(info);
    } catch {
      throw new BadRequestException("info is not JSON");
    }
    const { details, file } = parse(uploadInfo, json);
    if (!Buffer.isBuffer(body)) throw new BadRequestException("send the file as application/octet-stream");
    return { layer: await this.layers.upload(this.actor(req), parse(uuid, id), details, file, body) };
  }

  /** Purpose: one layer (to follow an import). */
  @Get("layers/:layerId")
  @ApiDoc({ summary: "One layer (to follow an import)" })
  @Requires("projects.read")
  async layer(@Param("id") id: string, @Param("layerId") layerId: string, @Req() req: MslRequest) {
    return { layer: await this.layers.get(this.actor(req), parse(uuid, id), parse(uuid, layerId)) };
  }

  /**
   * Purpose: start a failed WorldPop or GHSL import again, for the area it was started for.
   * Output: `{ layer }`, importing; poll `GET layers/:layerId` until it is ready or failed.
   */
  @Post("layers/:layerId/retry")
  @ApiDoc({
    summary: "Start a failed WorldPop or GHSL import again",
    returns: "`{ layer }`, importing; poll `GET layers/:layerId` until it is ready or failed.",
  })
  @Requires("projects.read")
  async retry(@Param("id") id: string, @Param("layerId") layerId: string, @Req() req: MslRequest) {
    return { layer: await this.layers.retry(this.actor(req), parse(uuid, id), parse(uuid, layerId)) };
  }

  /** Purpose: change a layer's details. Body: any of `{ name, licence, sourceUrl, citation, confidence, referenceYear }`. */
  @Patch("layers/:layerId")
  @ApiDoc({
    summary: "Change a layer's details",
    description: "Body: any of `{ name, licence, sourceUrl, citation, confidence, referenceYear }`.",
    body: patchBody,
  })
  @Requires("projects.read")
  async update(
    @Param("id") id: string,
    @Param("layerId") layerId: string,
    @Body() body: unknown,
    @Req() req: MslRequest,
  ) {
    return {
      layer: await this.layers.update(
        this.actor(req),
        parse(uuid, id),
        parse(uuid, layerId),
        parse(patchBody, body),
      ),
    };
  }

  /** Purpose: delete a layer. */
  @Delete("layers/:layerId")
  @ApiDoc({ summary: "Delete a layer" })
  @Requires("projects.read")
  async remove(@Param("id") id: string, @Param("layerId") layerId: string, @Req() req: MslRequest) {
    await this.layers.remove(this.actor(req), parse(uuid, id), parse(uuid, layerId));
    return { ok: true };
  }

  /** Purpose: choose the primary layer, or none (WorldPop's live grid). Body: `{ layerId }`. */
  @Put("primary")
  @ApiDoc({
    summary: "Choose the primary layer, or none (WorldPop's live grid)",
    body: primaryBody,
  })
  @Requires("projects.read")
  async setPrimary(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    return {
      layers: await this.layers.setPrimary(
        this.actor(req),
        parse(uuid, id),
        parse(primaryBody, body).layerId,
      ),
    };
  }

  /**
   * Purpose: a layer, or a layer minus another (the difference layer), on a lattice over the project area.
   * Body: `{ layerId, minusId?, cellM? }`.
   */
  @Post("lattice")
  @ApiDoc({
    summary: "A layer, or a layer minus another (the difference layer), on a lattice over the project area",
    body: viewRequest,
  })
  @HttpCode(200)
  @Requires("projects.read")
  async lattice(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    return this.layers.lattice(this.actor(req), parse(uuid, id), parse(viewRequest, body));
  }

  /**
   * Purpose: people per 100 m cell over a box for the project's readers (noise map, walk analysis): its primary
   * layer, or WorldPop's live grid when it has none. Body: `{ bbox }`, at most 0.3° on a side.
   * Output: as `POST /api/population/grid`.
   */
  @Post("grid")
  @ApiDoc({
    summary: "People per 100 m cell over a box, from the project's primary population layer",
    description:
      "Uses WorldPop's live grid when the project has no primary layer. The box is at most 0.3° on a side.",
    returns: "As `POST /api/population/grid`.",
    body: gridBody,
  })
  @HttpCode(200)
  @Requires("projects.read")
  async grid(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const projectId = parse(uuid, id);
    const { bbox } = parse(gridBody, body);
    await this.layers.checkRead(this.actor(req), projectId);
    try {
      return await this.population.gridFor(bbox as Bbox, projectId);
    } catch (e) {
      if (e instanceof RangeError) throw new BadRequestException(e.message);
      if (e instanceof OverpassError)
        throw new HttpException("OpenStreetMap cannot place the area right now", e.status);
      if (e instanceof WorldPopError) throw new HttpException("WorldPop is unavailable right now", e.status);
      throw e;
    }
  }

  /**
   * Purpose: people inside each area (station catchments) for the benefit tables, from the project's primary
   * layer or WorldPop. Body: `{ areas: [{ id, ring }] }`. Output: as `POST /api/benefits/population`.
   */
  @Post("catchments")
  @ApiDoc({
    summary: "People inside each area, from the project's primary population layer",
    returns: "As `POST /api/benefits/population`.",
    body: catchmentsBody,
  })
  @HttpCode(200)
  @Requires("projects.read")
  async catchments(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const projectId = parse(uuid, id);
    const { areas } = parse(catchmentsBody, body);
    await this.layers.checkRead(this.actor(req), projectId);
    return this.benefits.population(areas as { id: string; ring: [number, number][] }[], projectId);
  }
}
