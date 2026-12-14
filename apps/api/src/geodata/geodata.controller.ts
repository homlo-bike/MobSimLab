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
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { GeofabrikError } from "../gateway/geofabrik.client";
import { Requires } from "../iam/requires";
import type { ProjectActor } from "../projects/projects.service";
import { GeodataService } from "./geodata.service";
import { parse } from "../http/parse";
import { ApiDoc, ApiTag } from "../openapi/doc";

const uuid = z.uuid();
const osmBody = z.strictObject({
  method: z.enum(["overpass", "geofabrik"]),
  region: z.string().trim().min(1).max(200).optional(),
  planned: z.boolean().default(false),
});

const fetchMissingBody = z.strictObject({ kind: z.enum(["osm", "dem"]) });

const text = (max: number) => z.string().trim().min(1).max(max).optional().catch(undefined);
const demUploadQuery = z.object({
  name: text(200),
  crs: z.string().trim().max(10_000).optional(),
  source: text(200),
  licence: text(500),
  accuracy: z.coerce.number().min(0).max(1000).optional(),
});

/**
 * OpenStreetMap and elevation imported per project area (06-gis §2 and §4, ADR-0046). Every member reads the
 * import state; Owners and Editors start, cancel and remove imports (checked in GeodataService).
 */
@ApiTag("Map data imports", "OpenStreetMap and elevation imports of a project.")
@Controller("api/projects/:id/geodata")
export class GeodataController {
  constructor(
    private readonly geodata: GeodataService,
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

  /** Purpose: the project area, the current and latest import of each kind, and the limits. */
  @Get()
  @ApiDoc({ summary: "The project area, the current and latest import of each kind, and the limits" })
  @Requires("projects.read")
  async status(@Param("id") id: string, @Req() req: MslRequest) {
    return this.geodata.status(this.actor(req), parse(uuid, id));
  }

  /** Purpose: the Geofabrik regions an import of the project area downloads (one per country it needs). */
  @Get("geofabrik-regions")
  @ApiDoc({
    summary: "The Geofabrik regions an import of the project area downloads (one per country it needs)",
  })
  @Requires("projects.read")
  async regions(@Param("id") id: string, @Req() req: MslRequest) {
    try {
      return { regions: await this.geodata.regions(this.actor(req), parse(uuid, id)) };
    } catch (e) {
      if (e instanceof GeofabrikError) throw new HttpException(e.message, e.status);
      throw e;
    }
  }

  /** Purpose: start an OpenStreetMap import. Body: `{ method: "overpass" | "geofabrik", region?, planned? }`. */
  @Post("osm")
  @ApiDoc({
    summary: "Start an OpenStreetMap import",
    body: osmBody,
  })
  @Requires("projects.read")
  async osm(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    return { import: await this.geodata.startOsm(this.actor(req), parse(uuid, id), parse(osmBody, body)) };
  }

  /**
   * Purpose: import an uploaded `.osm.pbf` file, sent as `application/octet-stream`.
   * Query: `name` (the file name, for the record) and `planned=true` to keep planned roads.
   */
  @Post("osm/upload")
  @ApiDoc({
    summary: "Import an uploaded `.osm.pbf` file",
    description:
      "Body: the file as application/octet-stream. Query: `name` (the file name) and `planned=true` to keep planned roads.",
    request: "binary",
  })
  @Requires("projects.read")
  async osmUpload(
    @Param("id") id: string,
    @Query("name") name: string | undefined,
    @Query("planned") planned: string | undefined,
    @Req() req: MslRequest,
  ) {
    if (!/^application\/octet-stream\b/.test(req.headers["content-type"] ?? ""))
      throw new BadRequestException("Send the .osm.pbf file as application/octet-stream");
    const run = await this.geodata.uploadPbf(this.actor(req), parse(uuid, id), req, {
      fileName: (name ?? "upload.osm.pbf").trim() || "upload.osm.pbf",
      planned: planned === "true",
    });
    return { import: run };
  }

  /** Purpose: start a Copernicus GLO-30 elevation import. */
  @Post("dem")
  @ApiDoc({ summary: "Start a Copernicus GLO-30 elevation import" })
  @Requires("projects.read")
  async dem(@Param("id") id: string, @Req() req: MslRequest) {
    return { import: await this.geodata.startDem(this.actor(req), parse(uuid, id)) };
  }

  /**
   * Purpose: import the planner's own elevation GeoTIFF (such as a LiDAR terrain model), sent as
   * `application/octet-stream`. It wins over GLO-30 where it has heights. Query, all optional but `name`:
   * `name` (file name), `crs` (PROJ string, WKT or EPSG:n when the file does not name its system), `source`,
   * `licence` and `accuracy` (vertical accuracy, metres), kept as the grid's Source record.
   */
  @Post("dem/upload")
  @ApiDoc({
    summary: "Import one's own elevation GeoTIFF",
    description:
      "Body: the GeoTIFF as application/octet-stream. It wins over GLO-30 where it has heights. Query: `name` (required), and optionally `crs`, `source`, `licence` and `accuracy` (vertical, metres).",
    request: "binary",
    query: demUploadQuery,
  })
  @Requires("projects.read")
  async demUpload(
    @Param("id") id: string,
    @Query() q: Record<string, string | undefined>,
    @Req() req: MslRequest,
  ) {
    if (!/^application\/octet-stream\b/.test(req.headers["content-type"] ?? ""))
      throw new BadRequestException("Send the GeoTIFF file as application/octet-stream");
    const m = parse(demUploadQuery, q);
    const run = await this.geodata.uploadDem(this.actor(req), parse(uuid, id), req, {
      fileName: m.name ?? "elevation.tif",
      crs: m.crs ?? null,
      sourceName: m.source ?? null,
      licence: m.licence ?? null,
      accuracyM: m.accuracy ?? null,
    });
    return { import: run };
  }

  /** Purpose: check that the current imports are whole (pieces they could not get, kept file, database rows). */
  @Get("check")
  @ApiDoc({
    summary: "Check that the current imports are whole",
    description:
      "Lists, per current import, the pieces it could not get when it ran, and whether its kept map file and its rows and elevation tiles in the database are all there.",
  })
  @Requires("projects.read")
  async check(@Param("id") id: string, @Req() req: MslRequest) {
    return this.geodata.checkData(this.actor(req), parse(uuid, id));
  }

  /**
   * Purpose: get again what the current import of a kind is missing. Body: `{ kind: "osm" | "dem" }`. The same
   * import runs again; what it already had comes from the download caches.
   */
  @Post("fetch-missing")
  @ApiDoc({
    summary: "Get again what the current import is missing",
    description:
      "Runs the current OpenStreetMap or elevation import again; what it already had comes from the download caches, so only the missing pieces are downloaded. Refused (409) for an uploaded file.",
    body: fetchMissingBody,
  })
  @Requires("projects.read")
  async fetchMissing(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const { kind } = parse(fetchMissingBody, body);
    return { import: await this.geodata.fetchMissing(this.actor(req), parse(uuid, id), kind) };
  }

  /** Purpose: cancel a queued or running import. */
  @Post("imports/:importId/cancel")
  @ApiDoc({ summary: "Cancel a queued or running import" })
  @HttpCode(200)
  @Requires("projects.read")
  async cancel(@Param("id") id: string, @Param("importId") importId: string, @Req() req: MslRequest) {
    return { import: await this.geodata.cancel(this.actor(req), parse(uuid, id), parse(uuid, importId)) };
  }

  /** Purpose: remove an import and its data (such as the planner's own elevation grid). */
  @Delete("imports/:importId")
  @ApiDoc({ summary: "Remove an import and its data (such as the planner's own elevation grid)" })
  @HttpCode(204)
  @Requires("projects.read")
  async remove(@Param("id") id: string, @Param("importId") importId: string, @Req() req: MslRequest) {
    await this.geodata.remove(this.actor(req), parse(uuid, id), parse(uuid, importId));
  }
}
