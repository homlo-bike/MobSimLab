import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { z } from "zod";
import { jobError } from "../http/job-error";
import { type MslRequest, SessionService } from "../auth/session.service";
import { PROJECT_VISIBILITIES } from "../db/database";
import { checkTokenProject } from "../iam/api-tokens";
import { Requires } from "../iam/requires";
import { ToolSlots } from "../agents/tool-slots";
import { DRAWING_KINDS, isDrawingKind, MAX_DRAWING_BYTES } from "./drawings";
import {
  DUPLICATE_RUNNING,
  type ProjectActor,
  ProjectsService,
  type ProjectSummary,
} from "./projects.service";
import { parse } from "../http/parse";
import { railGuardSchema } from "./rail-guard";
import { ApiDoc, ApiTag } from "../openapi/doc";

/** Modes a project can plan for (assumptions/parameters/modes.yaml plus the street modes). */
export const PROJECT_MODES = [
  "bus",
  "brt",
  "trolleybus",
  "intercity_bus",
  "tram",
  "light_rail",
  "metro",
  "commuter_rail",
  "regional_rail",
  "intercity_rail",
  "high_speed_rail",
] as const;

const uuid = z.uuid();
const name = z.string().trim().min(1, "a project needs a name").max(200);
const description = z.string().trim().max(2000);
const areaName = z.string().trim().max(200).nullable();
const modes = z
  .array(z.enum(PROJECT_MODES))
  .max(20)
  .transform((m) => [...new Set(m)]);
const memberRole = z.enum(["editor", "commenter", "viewer"]);

const listQuery = z.strictObject({
  archived: z.enum(["true", "false"]).optional(),
  public: z.enum(["true", "false"]).optional(),
  bin: z.enum(["true", "false"]).optional(),
});
const createBody = z.strictObject({
  name,
  description: description.optional(),
  areaName: areaName.optional(),
  modes: modes.optional(),
});
const updateBody = z
  .strictObject({
    name: name.optional(),
    description: description.optional(),
    areaName: areaName.optional(),
    modes: modes.optional(),
    /** The project's country, ISO 3166-1 alpha-2 (chosen in Project preferences); null finds it again. */
    country: z
      .string()
      .regex(/^[A-Za-z]{2}$/, "a two-letter country code")
      .transform((c) => c.toUpperCase())
      .nullable()
      .optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "nothing to change");
const duplicateBody = z.strictObject({ name: name.optional() });
const deleteBody = z.strictObject({ confirmName: z.string().max(200) });
const addMemberBody = z.strictObject({ email: z.email().max(320), role: memberRole });
const roleBody = z.strictObject({ role: memberRole });
const suggestQuery = z.strictObject({ q: z.string().trim().min(2).max(100) });
const viewersCommentBody = z.strictObject({ allowed: z.boolean() });
const visibilityBody = z.strictObject({
  visibility: z.enum(PROJECT_VISIBILITIES),
  licenceAccepted: z.boolean().optional(),
});
const versionsQuery = z.strictObject({ before: z.coerce.number().int().positive().optional() });
const versionParam = z.coerce.number().int().positive();
const restoreBody = z.strictObject({ baseVersion: z.number().int().positive().nullable() });
const historyQuery = z.strictObject({
  id: z
    .string()
    .regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/)
    .max(120)
    .optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
const drawingsQuery = z.strictObject({ kind: z.string().max(40).optional() });
const drawingBody = z.strictObject({
  doc: z.unknown(),
  baseVersion: z.number().int().min(1).nullable(),
});

/** Most copies one person has under way at once. */
const MAX_COPIES_PER_PERSON = 2;
/** The answer past MAX_COPIES_PER_PERSON (API_MESSAGES `api.projects.copies_limit`). */
const COPIES_LIMIT = "you already have 2 projects being copied; wait until one is done";

/**
 * Most copies running at once for everyone. Each holds a database connection for minutes, and the API has 10: more
 * wait for their turn (code review 2026-12-30, S2).
 */
export const MAX_COPIES = 3;

/** How long a finished copy job is kept for the page to read, ms. */
const DUPLICATE_JOB_KEEP_MS = 60 * 60 * 1000;

/** A copy made in the background (`POST :id/duplicate` with `Prefer: respond-async`). */
interface DuplicateJob {
  userId: string;
  source: string;
  startedAt: number;
  state: "running" | "done" | "failed";
  project?: ProjectSummary;
  /** The error answer the request would have had: status, English message and `msg`. */
  error?: { statusCode: number; message: string; msg?: unknown };
}

/**
 * Projects API for the projects home and the project header: list, create, rename, duplicate, archive, delete,
 * and manage access. Project roles are checked in ProjectsService; instance roles by the global guard.
 */
@ApiTag("Projects", "Projects, their members, sharing, saved drawings and value history.")
@Controller("api/projects")
export class ProjectsController {
  private readonly log = new Logger("ProjectsController");
  /** Copies started with `Prefer: respond-async`, by job id (this process only; kept an hour after they end). */
  private readonly copies = new Map<string, DuplicateJob>();
  /** The source projects of each person's copies under way, waiting ones included. */
  private readonly copying = new Map<string, string[]>();
  private readonly copyLine = new ToolSlots(MAX_COPIES);

  constructor(
    private readonly projects: ProjectsService,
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
   * Purpose: the caller's projects. Query: `archived=true` lists archived projects instead; `public=true` lists
   * the public projects the caller is not a member of; `bin=true` lists the projects in the bin the caller owns.
   */
  @Get()
  @ApiDoc({
    summary: "The caller's projects",
    description:
      "Query: `archived=true` lists archived projects instead; `public=true` lists the public projects the caller is not a member of; `bin=true` lists the projects in the bin the caller owns, with `deletedAt` and `purgeAt`.",
    query: listQuery,
  })
  @Requires("projects.read")
  async list(@Query() query: unknown, @Req() req: MslRequest) {
    const q = parse(listQuery, query);
    if (q.public === "true") return { projects: await this.projects.listPublic(this.actor(req)) };
    if (q.bin === "true") return { projects: await this.projects.listBin(this.actor(req)) };
    return { projects: await this.projects.list(this.actor(req), q.archived === "true") };
  }

  /** Purpose: create a project. Body: `{ name, description?, areaName?, modes? }`. */
  @Post()
  @ApiDoc({
    summary: "Create a project",
    body: createBody,
  })
  @Requires("projects.create")
  async create(@Body() body: unknown, @Req() req: MslRequest) {
    return { project: await this.projects.create(this.actor(req), parse(createBody, body)) };
  }

  /** Purpose: one project. */
  @Get(":id")
  @ApiDoc({ summary: "One project" })
  @Requires("projects.read")
  async get(@Param("id") id: string, @Req() req: MslRequest) {
    return { project: await this.projects.get(this.actor(req), parse(uuid, id)) };
  }

  /** Purpose: rename or change details. Body: `{ name?, description?, areaName?, modes? }`. */
  @Patch(":id")
  @ApiDoc({ summary: "Rename a project or change its details", body: updateBody })
  @Requires("projects.read")
  async update(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    return { project: await this.projects.update(this.actor(req), parse(uuid, id), parse(updateBody, body)) };
  }

  /**
   * Purpose: copy into a new project the caller owns. Body: `{ name? }`. Output: `{ project }`; with the header
   * `Prefer: respond-async`, 202 `{ job }` at once while the copy is made (`GET :id/duplicate/jobs/:job`).
   */
  @Post(":id/duplicate")
  @ApiDoc({
    summary: "Copy into a new project the caller owns",
    description:
      "With the header `Prefer: respond-async` the answer is 202 `{ job }` at once and the copy is made after; ask `GET /api/projects/{id}/duplicate/jobs/{job}` how it is going.",
    body: duplicateBody,
  })
  @Requires("projects.create")
  async duplicate(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: MslRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { name: n } = parse(duplicateBody, body);
    const actor = this.actor(req);
    const source = parse(uuid, id);
    if (!/\brespond-async\b/i.test(String(req.headers["prefer"] ?? "")))
      return { project: await this.copy(actor, source, n) };
    // Copying a large project takes longer than a reverse proxy waits (Syria: 75-90 s against the Webtop's 90 s),
    // so the page got a 504 while the copy went on, and a retry made a second copy. The request is answered at once
    // and the page asks how the copy is going.
    const copy = this.copy(actor, source, n);
    const jobId = randomUUID();
    const job: DuplicateJob = { userId: actor.userId, source, startedAt: Date.now(), state: "running" };
    this.copies.set(jobId, job);
    void copy
      .then(
        (project) => {
          job.state = "done";
          job.project = project;
          this.log.log(`copy ${jobId}: done in ${Math.round((Date.now() - job.startedAt) / 1000)} s`);
        },
        (e: unknown) => {
          job.state = "failed";
          job.error = jobError(e, "The project could not be copied");
          if (job.error.statusCode >= 500)
            this.log.error(
              `copy ${jobId}: failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
            );
        },
      )
      .finally(() => setTimeout(() => this.copies.delete(jobId), DUPLICATE_JOB_KEEP_MS).unref());
    res.status(202);
    return { job: jobId };
  }

  /**
   * Purpose: how a copy started with `Prefer: respond-async` is going. Output: `{ state: "running", seconds }`,
   * `{ state: "done", project }` or `{ state: "failed", statusCode, message, msg }`. 404 for a job that is not the
   * caller's or no longer kept (an hour after it ended, or after a restart).
   */
  @Get(":id/duplicate/jobs/:job")
  @ApiDoc({
    summary: "How copying a project is going",
    description:
      "For a copy started with the header `Prefer: respond-async`, which answers 202 `{ job }` at once. Kept an hour after it ends.",
    returns:
      '`{ state: "running", seconds }`, `{ state: "done", project }` or `{ state: "failed", statusCode, message, msg }`.',
  })
  @Requires("projects.create")
  duplicateJob(@Param("id") id: string, @Param("job") jobId: string, @Req() req: MslRequest) {
    const job = uuid.safeParse(jobId).success ? this.copies.get(jobId) : undefined;
    if (!job || job.userId !== this.actor(req).userId || job.source !== id)
      throw new NotFoundException("copy not found");
    if (job.state === "done") return { state: "done", project: job.project };
    if (job.state === "failed") return { state: "failed", ...job.error };
    return { state: "running", seconds: Math.round((Date.now() - job.startedAt) / 1000) };
  }

  /**
   * Purpose: copy a project, one of at most MAX_COPIES_PER_PERSON of the person's and MAX_COPIES of everyone's at
   * once. Output: the copy. Throws 409 at once when the person is copying this project or too many others.
   */
  private copy(actor: ProjectActor, source: string, name?: string): Promise<ProjectSummary> {
    const mine = this.copying.get(actor.userId) ?? [];
    if (mine.includes(source)) throw new ConflictException(DUPLICATE_RUNNING);
    if (mine.length >= MAX_COPIES_PER_PERSON) throw new ConflictException(COPIES_LIMIT);
    this.copying.set(actor.userId, [...mine, source]);
    return this.copyLine
      .run(() => this.projects.duplicate(actor, source, name), actor.userId)
      .finally(() => {
        const left = this.copying.get(actor.userId)!.filter((s) => s !== source);
        if (left.length) this.copying.set(actor.userId, left);
        else this.copying.delete(actor.userId);
      });
  }

  /** Purpose: archive a project for everyone. */
  @Post(":id/archive")
  @ApiDoc({ summary: "Archive a project for everyone" })
  @HttpCode(200)
  @Requires("projects.read")
  async archive(@Param("id") id: string, @Req() req: MslRequest) {
    return { project: await this.projects.setArchived(this.actor(req), parse(uuid, id), true) };
  }

  /** Purpose: bring an archived project back. */
  @Post(":id/unarchive")
  @ApiDoc({ summary: "Bring an archived project back" })
  @HttpCode(200)
  @Requires("projects.read")
  async unarchive(@Param("id") id: string, @Req() req: MslRequest) {
    return { project: await this.projects.setArchived(this.actor(req), parse(uuid, id), false) };
  }

  /** Purpose: bring a project back from the bin (Owners only). */
  @Post(":id/restore")
  @ApiDoc({ summary: "Bring a project back from the bin" })
  @HttpCode(200)
  @Requires("projects.read")
  async restore(@Param("id") id: string, @Req() req: MslRequest) {
    return { project: await this.projects.restore(this.actor(req), parse(uuid, id)) };
  }

  /** Purpose: move to the bin. Body: `{ confirmName }`, the project name typed by the person. */
  @Delete(":id")
  @ApiDoc({
    summary: "Move a project to the bin",
    description: "Body: `confirmName`, the project's name typed by the person.",
    body: deleteBody,
  })
  @Requires("projects.read")
  async remove(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    await this.projects.remove(this.actor(req), parse(uuid, id), parse(deleteBody, body).confirmName);
    return { ok: true };
  }

  /** Purpose: people with access. */
  @Get(":id/members")
  @ApiDoc({ summary: "People with access to a project" })
  @Requires("projects.read")
  async members(@Param("id") id: string, @Req() req: MslRequest) {
    return { members: await this.projects.members(this.actor(req), parse(uuid, id)) };
  }

  /** Purpose: give someone access. Body: `{ email, role }`. */
  @Post(":id/members")
  @ApiDoc({ summary: "Give someone access to a project", body: addMemberBody })
  @Requires("projects.read")
  async addMember(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(addMemberBody, body);
    return { members: await this.projects.addMember(this.actor(req), parse(uuid, id), b.email, b.role) };
  }

  /** Purpose: change someone's role. Body: `{ role }`. */
  /**
   * Purpose: people to suggest while the Owner types in the share dialog. Query: `q`, at least 2 characters of a
   * name or e-mail. Owners only.
   */
  @Get(":id/member-suggestions")
  @ApiDoc({
    summary: "People to suggest while the Owner types in the share dialog",
    description: "Query: `q`, at least 2 characters of a name or e-mail. Owners only.",
    query: suggestQuery,
  })
  @Requires("projects.read")
  async memberSuggestions(@Param("id") id: string, @Query() query: unknown, @Req() req: MslRequest) {
    const { q } = parse(suggestQuery, query);
    return { people: await this.projects.memberSuggestions(this.actor(req), parse(uuid, id), q) };
  }

  @Put(":id/members/:userId")
  @ApiDoc({ summary: "Change someone's project role", description: "Project Owners only.", body: roleBody })
  @Requires("projects.read")
  async setRole(
    @Param("id") id: string,
    @Param("userId") userId: string,
    @Body() body: unknown,
    @Req() req: MslRequest,
  ) {
    const { role } = parse(roleBody, body);
    return {
      members: await this.projects.setMemberRole(this.actor(req), parse(uuid, id), parse(uuid, userId), role),
    };
  }

  /** Purpose: remove someone's access, or leave the project (own user id). */
  @Delete(":id/members/:userId")
  @ApiDoc({ summary: "Remove someone's access, or leave the project (own user id)" })
  @Requires("projects.read")
  async removeMember(@Param("id") id: string, @Param("userId") userId: string, @Req() req: MslRequest) {
    const actor = this.actor(req);
    const pid = parse(uuid, id);
    const member = parse(uuid, userId);
    // Anyone who may read the project may leave it, but a token that may only read must not take its maker out of it
    // (code review 2026-12-30, S10).
    if (member === actor.userId) checkTokenProject(pid, "manage");
    await this.projects.removeMember(actor, pid, member);
    return { ok: true };
  }

  /**
   * Purpose: every drawing saved in the project (street lines, railway, street setups), by kind. Query: `kind`
   * returns that one only (a drawing someone else just saved, 10 §1.2 change feed).
   */
  @Get(":id/drawings")
  @ApiDoc({
    summary: "Every drawing saved in the project (street lines, railway, street setups), by kind",
    description: "Query: `kind` returns that one only (a drawing someone else just saved).",
    query: drawingsQuery,
  })
  @Requires("projects.read")
  @Header("Content-Type", "application/json; charset=utf-8")
  async drawings(@Param("id") id: string, @Query() query: unknown, @Req() req: MslRequest): Promise<string> {
    const { kind } = parse(drawingsQuery, query);
    if (kind !== undefined && !isDrawingKind(kind))
      throw new BadRequestException(`unknown drawing kind "${kind.slice(0, 40)}"`);
    return this.projects.drawingsJson(this.actor(req), parse(uuid, id), kind);
  }

  /**
   * Purpose: save one drawing. Body: `{ doc, baseVersion }`, where `baseVersion` is the version the caller
   * loaded (null if none was saved yet). 409 `{ current }` when someone else saved first.
   */
  @Put(":id/drawings/:kind")
  @ApiDoc({
    summary: "Save one drawing",
    description:
      "Body: `{ doc, baseVersion }`, where `baseVersion` is the version the caller loaded (null if none was saved yet). 409 `{ current }` when someone else saved first.",
    body: drawingBody,
  })
  @Requires("projects.read")
  async saveDrawing(
    @Param("id") id: string,
    @Param("kind") kind: string,
    @Body() body: unknown,
    @Req() req: MslRequest,
  ) {
    if (!isDrawingKind(kind)) throw new BadRequestException(`unknown drawing kind "${kind.slice(0, 40)}"`);
    const b = parse(drawingBody, body);
    const doc = parse(DRAWING_KINDS[kind].schema as z.ZodType<unknown>, b.doc);
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DRAWING_BYTES)
      throw new BadRequestException("the drawing is too large to save");
    return {
      drawing: await this.projects.saveDrawing(this.actor(req), parse(uuid, id), kind, doc, b.baseVersion),
    };
  }

  /**
   * Purpose: the kept versions of one drawing, newest first, with the parts that have versions and the current
   * version. Query: `before` (a version, for the next page).
   */
  @Get(":id/drawings/:kind/versions")
  @ApiDoc({
    summary: "The kept versions of one drawing, newest first",
    description:
      "Every save keeps a version: all of the last 24 hours, then the last of each hour for a week, then the last of each day for 90 days. `canDeleteOlder`: the caller may delete the older versions (an Owner). Also lists the parts that have versions and the current version. Query: `before` (a version, for the next page).",
    query: versionsQuery,
  })
  @Requires("projects.read")
  async drawingVersions(
    @Param("id") id: string,
    @Param("kind") kind: string,
    @Query() query: unknown,
    @Req() req: MslRequest,
  ) {
    if (!isDrawingKind(kind)) throw new BadRequestException(`unknown drawing kind "${kind.slice(0, 40)}"`);
    const q = parse(versionsQuery, query);
    return this.projects.drawingVersions(this.actor(req), parse(uuid, id), kind, q.before);
  }

  /** Purpose: delete every kept version of a drawing but its current one. Owners. */
  @Delete(":id/drawings/:kind/versions")
  @ApiDoc({
    summary: "Delete the older versions of one drawing",
    description: "Project Owners. Deletes every kept version but the current one, for good.",
    returns: "`{ deleted }`, how many versions were deleted.",
  })
  @Requires("projects.read")
  async deleteOlderVersions(@Param("id") id: string, @Param("kind") kind: string, @Req() req: MslRequest) {
    if (!isDrawingKind(kind)) throw new BadRequestException(`unknown drawing kind "${kind.slice(0, 40)}"`);
    return { deleted: await this.projects.deleteOlderVersions(this.actor(req), parse(uuid, id), kind) };
  }

  /** Purpose: one kept version of a drawing with its document. */
  @Get(":id/drawings/:kind/versions/:version")
  @ApiDoc({ summary: "One kept version of a drawing with its document" })
  @Requires("projects.read")
  async drawingVersion(
    @Param("id") id: string,
    @Param("kind") kind: string,
    @Param("version") version: string,
    @Req() req: MslRequest,
  ) {
    if (!isDrawingKind(kind)) throw new BadRequestException(`unknown drawing kind "${kind.slice(0, 40)}"`);
    return {
      version: await this.projects.drawingVersion(
        this.actor(req),
        parse(uuid, id),
        kind,
        parse(versionParam, version),
      ),
    };
  }

  /** Purpose: a kept railway version as GeoJSON (track and stations), to preview it on the map. */
  @Get(":id/drawings/:kind/versions/:version/preview")
  @ApiDoc({ summary: "A kept railway version as GeoJSON (track and stations), to preview it on the map" })
  @Requires("projects.read")
  async drawingVersionPreview(
    @Param("id") id: string,
    @Param("kind") kind: string,
    @Param("version") version: string,
    @Req() req: MslRequest,
  ) {
    if (!isDrawingKind(kind)) throw new BadRequestException(`unknown drawing kind "${kind.slice(0, 40)}"`);
    return {
      preview: await this.projects.drawingVersionPreview(
        this.actor(req),
        parse(uuid, id),
        kind,
        parse(versionParam, version),
      ),
    };
  }

  /**
   * Purpose: restore a kept version of a drawing: it is saved again as a new version. Body: `{ baseVersion }`,
   * the version the caller has open. 409 `{ current }` when someone else saved first.
   */
  @Post(":id/drawings/:kind/versions/:version/restore")
  @ApiDoc({
    summary: "Restore a kept version of a drawing (saved again as a new version)",
    description:
      "Body: `{ baseVersion }`, the version the caller has open. 409 `{ current }` when someone else saved first.",
    body: restoreBody,
  })
  @Requires("projects.read")
  async restoreDrawingVersion(
    @Param("id") id: string,
    @Param("kind") kind: string,
    @Param("version") version: string,
    @Body() body: unknown,
    @Req() req: MslRequest,
  ) {
    if (!isDrawingKind(kind)) throw new BadRequestException(`unknown drawing kind "${kind.slice(0, 40)}"`);
    const b = parse(restoreBody, body);
    return {
      drawing: await this.projects.restoreDrawingVersion(
        this.actor(req),
        parse(uuid, id),
        kind,
        parse(versionParam, version),
        b.baseVersion,
      ),
    };
  }

  /**
   * Purpose: the change history of the project's values (who, when, old and new value, reason), newest first.
   * Query: `id` (one assumption id), `before` (a `seq`, for the next page), `limit` (default 100, max 500).
   */
  @Get(":id/value-history")
  @ApiDoc({
    summary:
      "The change history of the project's values (who, when, old and new value, reason), newest first",
    description:
      "Query: `id` (one assumption id), `before` (a `seq`, for the next page), `limit` (default 100, max 500).",
    query: historyQuery,
  })
  @Requires("projects.read")
  async valueHistory(@Param("id") id: string, @Query() query: unknown, @Req() req: MslRequest) {
    const q = parse(historyQuery, query);
    return {
      history: await this.projects.valueHistory(this.actor(req), parse(uuid, id), {
        valueId: q.id,
        before: q.before,
        limit: q.limit,
      }),
    };
  }

  /**
   * Purpose: the history of changed values opened from a `.mslab` file (read-only), newest first; empty for a
   * project not opened from a file.
   */
  @Get(":id/value-history/file")
  @ApiDoc({
    summary: "The history of changed values opened from a `.mslab` file (read-only), newest first",
    description: "Empty for a project not opened from a file.",
  })
  @Requires("projects.read")
  async fileValueHistory(@Param("id") id: string, @Req() req: MslRequest) {
    return { history: await this.projects.fileValueHistory(this.actor(req), parse(uuid, id)) };
  }

  /**
   * Purpose: make the project public or private. Body: `{ visibility, licenceAccepted? }`; making it public needs
   * `licenceAccepted: true`.
   */
  @Put(":id/visibility")
  @ApiDoc({
    summary: "Make the project public or private",
    description: "Making it public needs `licenceAccepted: true`.",
    body: visibilityBody,
  })
  @Requires("projects.read")
  async setVisibility(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(visibilityBody, body);
    return {
      project: await this.projects.setVisibility(
        this.actor(req),
        parse(uuid, id),
        b.visibility,
        b.licenceAccepted === true,
      ),
    };
  }

  /** Purpose: let the project's Viewers comment on its objects, or stop them (Owners). Body: `{ allowed }`. */
  @Put(":id/viewers-comment")
  @ApiDoc({
    summary: "Let the project's Viewers comment on its objects, or stop them (Owners)",
    body: viewersCommentBody,
  })
  @Requires("projects.read")
  async setViewersComment(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(viewersCommentBody, body);
    const project = parse(uuid, id);
    await this.projects.setViewersComment(this.actor(req), project, b.allowed);
    return { project: await this.projects.get(this.actor(req), project) };
  }

  /** Purpose: the project's guard rules for agents' railway saves (every member). */
  @Get(":id/agent-rail-guard")
  @ApiDoc({ summary: "The project's guard rules for agents' railway saves" })
  @Requires("projects.read")
  async agentRailGuard(@Param("id") id: string, @Req() req: MslRequest) {
    return { rules: await this.projects.agentRailGuard(this.actor(req), parse(uuid, id)) };
  }

  /**
   * Purpose: set the project's guard rules for agents' railway saves (Owners, not agents or API tokens). Body: `{ protectedTracks,
   * maxSwitchMoveM, cooldownMin }`; an empty list or null turns that rule off.
   */
  @Put(":id/agent-rail-guard")
  @ApiDoc({
    summary: "Set the project's guard rules for agents' railway saves (Owners)",
    description:
      "Body: `{ protectedTracks, maxSwitchMoveM, cooldownMin }`: tracks agents may not change, the most one agent save may move a switch (m) and the minutes after a person's railway save during which agents may not save the railway. An empty list or null turns that rule off.",
    body: railGuardSchema,
  })
  @Requires("projects.read")
  async setAgentRailGuard(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const rules = parse(railGuardSchema, body);
    return { rules: await this.projects.setAgentRailGuard(this.actor(req), parse(uuid, id), rules) };
  }
}
