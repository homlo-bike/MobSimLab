import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from "@nestjs/common";
import { createReadStream } from "node:fs";
import type { Response } from "express";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { Requires } from "../iam/requires";
import type { ProjectActor } from "../projects/projects.service";
import { MSLAB_MEDIA_TYPE, MSLAB_ZIP_LIMITS } from "./format.mts";
import { MslabContentsService } from "./contents";
import { MslabService } from "./mslab.service";
import { MslabUpload, mslabMaxBytes } from "./upload";
import { ApiDoc, ApiTag } from "../openapi/doc";

const uuid = z.uuid();
const exportQuery = z.strictObject({
  runs: z.enum(["true", "false"]).optional(),
  map: z.enum(["true", "false"]).optional(),
  results: z.enum(["true", "false"]).optional(),
  vehicles: z.enum(["true", "false"]).optional(),
  comments: z.enum(["true", "false"]).optional(),
  history: z.enum(["true", "false"]).optional(),
  facts: z.enum(["true", "false"]).optional(),
  economy: z.enum(["true", "false"]).optional(),
  otherFetched: z.enum(["true", "false"]).optional(),
  liveTiles: z.enum(["true", "false"]).optional(),
  elevation: z.enum(["true", "false"]).optional(),
  population: z.enum(["true", "false"]).optional(),
  osm: z.enum(["true", "false"]).optional(),
  uploads: z.enum(["true", "false"]).optional(),
});

/**
 * `.mslab` project files (ADR-0021): save a project as a file, and open a file as a new project.
 */
@ApiTag("Project files", "Opening and downloading .mslab project files.")
@Controller("api/projects")
export class MslabController {
  constructor(
    private readonly mslab: MslabService,
    private readonly contents: MslabContentsService,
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

  /**
   * Purpose: download the project as a `.mslab` file. Query: `runs=true` adds the finished simulation runs;
   * `map=true` adds the map data of the project area for the static viewer (format 1.1; may take minutes when the
   * OpenStreetMap tiles are not cached); `results=false` leaves out the results the tools worked out
   * and `vehicles=false` the project's own vehicles and fleet; `comments=false` and `history=false` leave out the
   * comments and the history of changed values (format 1.5); `facts`, `economy`, `otherFetched`, `liveTiles`,
   * `elevation`, `population`, `uploads` and `osm` `=false` leave out that kind of fetched or imported data (format 1.6).
   */
  @Get(":id/mslab")
  @ApiDoc({
    summary: "Download the project as a `.mslab` file",
    description:
      "Query: `runs=true` adds the finished simulation runs; `map=true` adds the map data of the project area for the static viewer (format 1.1; may take minutes when the OpenStreetMap tiles are not cached); `results=false` leaves out the results the tools worked out and `vehicles=false` the project's own vehicles and fleet; `comments=false` and `history=false` leave out the comments and the history of changed values (format 1.5); `facts`, `economy`, `otherFetched`, `liveTiles`, `elevation`, `population`, `uploads` and `osm` `=false` leave out that kind of fetched or imported data (format 1.6).",
    returns: "The `.mslab` file, as an attachment.",
    response: "binary",
    query: exportQuery,
  })
  @Requires("projects.read")
  async export(
    @Param("id") id: string,
    @Query() query: unknown,
    @Req() req: MslRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const q = exportQuery.safeParse(query ?? {});
    const pid = uuid.safeParse(id);
    if (!q.success || !pid.success) throw new BadRequestException("not a valid request");
    const saved = await this.mslab.export(
      this.actor(req),
      pid.data,
      q.data.runs === "true",
      q.data.map === "true",
      q.data.results !== "false",
      q.data.vehicles !== "false",
      q.data.comments !== "false",
      q.data.history !== "false",
      {
        facts: q.data.facts !== "false",
        economy: q.data.economy !== "false",
        otherFetched: q.data.otherFetched !== "false",
        liveTiles: q.data.liveTiles !== "false",
        elevation: q.data.elevation !== "false",
        population: q.data.population !== "false",
        uploads: q.data.uploads !== "false",
        osm: q.data.osm !== "false",
      },
    );
    const { fileName } = saved;
    res.setHeader("Content-Type", MSLAB_MEDIA_TYPE);
    res.setHeader("Content-Length", String(saved.bytes));
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${fileName.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    res.setHeader("Cache-Control", "private, no-store");
    // Sent from disk; the file is removed once the answer is finished or the download stopped.
    const stream = createReadStream(saved.path);
    stream.on("close", () => void saved.done());
    res.on("close", () => stream.destroy());
    return new StreamableFile(stream);
  }

  /**
   * Purpose: what the project holds of each kind of data a `.mslab` file can carry (Project preferences → Saved
   * project files). Output: `{ rows: SavedDataRow[] }` with size, count, date and source.
   */
  @Get(":id/mslab/contents")
  @ApiDoc({
    summary: "What the project holds of each kind of data a `.mslab` file can carry",
    returns: "`{ rows: SavedDataRow[] }` with size, count, date and source.",
  })
  @Requires("projects.read")
  async savedContents(@Param("id") id: string, @Req() req: MslRequest) {
    const pid = uuid.safeParse(id);
    if (!pid.success) throw new BadRequestException("not a valid request");
    return { rows: await this.contents.contents(this.actor(req), pid.data) };
  }

  /**
   * Purpose: how large a `.mslab` file this MobSimLab opens, so the browser can leave out the largest data of a
   * file over it (the data is offered for download afterwards). Output: `{ maxBytes, maxUnpackedBytes }`.
   */
  @Get("import/limits")
  @ApiDoc({
    summary: "The largest `.mslab` file this instance opens",
    description: "So a client can leave out the largest data of a file over it.",
    returns: "`{ maxBytes, maxUnpackedBytes }`.",
  })
  @Requires("projects.create")
  limits() {
    return { maxBytes: mslabMaxBytes(), maxUnpackedBytes: MSLAB_ZIP_LIMITS.totalBytes };
  }

  /**
   * Purpose: open a `.mslab` file as a new project owned by the caller. Body: the file (raw bytes, at most
   * MOBSIMLAB_MSLAB_MAX_MB, at most 1 GB, written to a temporary file by `mslabUpload`). Output: `{ project, skipped, migratedFrom, queued }`. 400 with a plain message when the file cannot be opened.
   */
  @Post("import")
  @ApiDoc({
    summary: "Open a `.mslab` file as a new project owned by the caller",
    description:
      "Body: the file as application/octet-stream, at most the instance's limit (`GET /api/projects/import/limits`, never over 1 GB).",
    request: "binary",
    returns:
      "`{ project, skipped, migratedFrom, queued }`. 400 with a plain message when the file cannot be opened.",
  })
  @Requires("projects.create")
  async import(@Body() body: unknown, @Req() req: MslRequest) {
    if (!(body instanceof MslabUpload) || body.bytes === 0)
      throw new BadRequestException("send the .mslab file as the request body (application/octet-stream)");
    return this.mslab.import(this.actor(req), { file: body.file, bytes: body.bytes });
  }
}
