import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Delete,
  HttpCode,
  HttpException,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Response } from "express";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { Requires } from "../iam/requires";
import type { ProjectActor } from "../projects/projects.service";
import { MSLAB_MEDIA_TYPE, MSLAB_ZIP_LIMITS } from "./format.mts";
import { MslabContentsService } from "./contents";
import { type ImportOutcome, MslabService, type SavedMslab } from "./mslab.service";
import { withMsg } from "../i18n/api-message.filter";
import { jobError } from "../http/job-error";
import { MslabUpload, mslabMaxBytes } from "./upload";
import { ApiDoc, ApiTag } from "../openapi/doc";

const uuid = z.uuid();

/** How long the answer of a finished import job is kept for the app to fetch, ms. */
const IMPORT_JOB_KEEP_MS = 60 * 60 * 1000;

/** An import that goes on after its request was answered: who started it, and how it ended. */
interface ImportJob {
  userId: string;
  startedAt: number;
  state: "running" | "done" | "failed";
  outcome?: ImportOutcome;
  /** The error answer the request would have had: status, English message and `msg`. */
  error?: { statusCode: number; message: string; msg?: unknown };
}
/**
 * How long a file made for a save started with `Prefer: respond-async` waits for the app to download it, ms. It
 * is removed sooner once downloaded, or when the save is cancelled.
 */
const EXPORT_JOB_KEEP_MS = 15 * 60 * 1000;
/** Longest a save may take before it is reported as failed, ms (a map-data save takes minutes, not this long). */
const EXPORT_JOB_MAX_MS = 30 * 60 * 1000;
/** Most saves one person may be waiting for at the same time, with or without `Prefer: respond-async`. */
const EXPORTS_PER_USER = 2;
/**
 * Most files made for one person at the same time, cancelled saves included: a cancelled save cannot be stopped
 * and runs on until its file is made (then removed), so it still costs the server work.
 */
const EXPORTS_RUNNING_PER_USER = 4;

/** A save as a `.mslab` file made after its request was answered: whose, which project, and how it ended. */
interface ExportJob {
  userId: string;
  projectId: string;
  startedAt: number;
  state: "running" | "done" | "failed";
  saved?: SavedMslab;
  error?: { statusCode: number; message: string; msg?: unknown };
  /** Downloads of its file under way; the file is removed only once none is left. */
  readers: number;
  /** Removes the job, and its file once it is made and no download reads it. */
  drop: () => void;
}

/** Purpose: send a saved `.mslab` file as an attachment, from disk. Side effect: opens the file at once. */
function sendSaved(saved: SavedMslab, res: Response): ReturnType<typeof createReadStream> {
  const { fileName } = saved;
  res.setHeader("Content-Type", MSLAB_MEDIA_TYPE);
  res.setHeader("Content-Length", String(saved.bytes));
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${fileName.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
  );
  res.setHeader("Cache-Control", "private, no-store");
  const stream = createReadStream(saved.path);
  res.on("close", () => stream.destroy());
  return stream;
}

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
export class MslabController implements OnModuleDestroy {
  private readonly log = new Logger("mslab");
  /** Imports that answered before they were done, by job ID (this process only). */
  private readonly jobs = new Map<string, ImportJob>();
  /** Saves that answered before the file was made, by job ID (this process only). */
  private readonly exportJobs = new Map<string, ExportJob>();
  /** Saves each person waits for that are still being made. */
  private readonly waiting = new Map<string, number>();
  /** Files being made for saves of each person, cancelled ones included. */
  private readonly making = new Map<string, number>();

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
    const actor = this.actor(req);
    const make = (signal: AbortSignal) =>
      this.mslab.export(
        actor,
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
        signal,
      );
    if (/\brespond-async\b/i.test(String(req.headers["prefer"] ?? "")))
      return this.startExport(actor.userId, pid.data, make, res);
    // The same limits as a save that answers first: thirty at once filled /tmp (code review 2026-12-30, M6). It is
    // waited for until its file is made, and counts as being made until the file is removed.
    const place = this.takePlace(actor.userId, res);
    // A caller that hangs up (a reverse proxy giving up after 90 s) stops the save; before, each retry left a full
    // save running and its file behind in /tmp, which is memory in the container (Webtop, 2026-12-23).
    const hungUp = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) hungUp.abort();
    };
    res.on("close", onClose);
    let saved: SavedMslab;
    try {
      saved = await make(hungUp.signal);
    } catch (e) {
      place.stopWaiting();
      place.made();
      res.off("close", onClose);
      if (hungUp.signal.aborted) {
        this.log.warn(`export of ${pid.data} stopped: the caller hung up`);
        return;
      }
      throw e;
    }
    place.stopWaiting();
    res.off("close", onClose);
    if (hungUp.signal.aborted || res.destroyed) {
      // Hung up as the file was finished: nobody will read it.
      this.log.warn(`export of ${pid.data} not sent: the caller hung up`);
      await saved.done().finally(place.made);
      return;
    }
    // Sent from disk; the file is removed once the answer is finished or the download stopped.
    const stream = sendSaved(saved, res);
    stream.on("close", () => void saved.done().finally(place.made));
    return new StreamableFile(stream);
  }

  /**
   * Purpose: count a save of a person who may have at most EXPORTS_PER_USER waited for and EXPORTS_RUNNING_PER_USER
   * being made. Output: what to call once it is no longer waited for, and once its file is made or gone; each counts
   * once. Throws 429 when the person has as many already.
   */
  private takePlace(userId: string, res: Response): { stopWaiting: () => void; made: () => void } {
    if (
      (this.waiting.get(userId) ?? 0) >= EXPORTS_PER_USER ||
      (this.making.get(userId) ?? 0) >= EXPORTS_RUNNING_PER_USER
    ) {
      res.setHeader("Retry-After", "10");
      throw new HttpException(
        {
          statusCode: 429,
          message: "Other project files of yours are still being saved: wait until they are done",
        },
        429,
      );
    }
    const count = (m: Map<string, number>) => {
      m.set(userId, (m.get(userId) ?? 0) + 1);
      let counted = true;
      return () => {
        if (!counted) return;
        counted = false;
        const n = m.get(userId)! - 1;
        if (n > 0) m.set(userId, n);
        else m.delete(userId);
      };
    };
    return { stopWaiting: count(this.waiting), made: count(this.making) };
  }

  /**
   * Purpose: make the file after the request is answered (202 `{ job }`). With map data a file takes minutes,
   * longer than a reverse proxy waits (504), and a failure must reach the app as a message, not as a broken
   * download (Beirut test, bug 3). A save cancelled in the app with DELETE `…/jobs/:job`, or that timed out, is
   * stopped at its next step and its file removed. A person may wait for at most EXPORTS_PER_USER saves at a time,
   * and at most EXPORTS_RUNNING_PER_USER files are made for them, cancelled saves included (429).
   */
  private startExport(
    userId: string,
    projectId: string,
    make: (signal: AbortSignal) => Promise<SavedMslab>,
    res: Response,
  ): { job: string } {
    const place = this.takePlace(userId, res);
    const id = randomUUID();
    const stop = new AbortController();
    let dropped = false;
    let waited = true;
    let keep: NodeJS.Timeout | undefined;
    // No longer waited for: made, failed, timed out or cancelled.
    const stopWaiting = () => {
      if (!waited) return;
      waited = false;
      place.stopWaiting();
      clearTimeout(limit);
    };
    const job: ExportJob = {
      userId,
      projectId,
      startedAt: Date.now(),
      state: "running",
      readers: 0,
      drop: () => {
        if (dropped) return;
        dropped = true;
        stop.abort();
        stopWaiting();
        if (keep) clearTimeout(keep);
        this.exportJobs.delete(id);
        if (job.readers === 0) void job.saved?.done();
      },
    };
    const keepFor = () => {
      if (!dropped) keep = setTimeout(job.drop, EXPORT_JOB_KEEP_MS).unref();
    };
    // A save that hangs (an OpenStreetMap fetch that never answers) is reported as failed instead of running on.
    const limit = setTimeout(() => {
      if (job.state !== "running") return;
      job.state = "failed";
      job.error = jobError(
        new HttpException(
          "Making the project file took more than 30 minutes; try again, or save it without map data",
          504,
        ),
        "",
      );
      this.log.warn(`save ${id}: still not made after ${took()} s; reported as failed`);
      stop.abort();
      stopWaiting();
      keepFor();
    }, EXPORT_JOB_MAX_MS).unref();
    this.exportJobs.set(id, job);
    const took = () => Math.round((Date.now() - job.startedAt) / 1000);
    void make(stop.signal)
      .then(
        (saved) => {
          // Cancelled, timed out, or the API is stopping: nobody will download it.
          if (dropped || job.state !== "running") return void saved.done();
          job.state = "done";
          job.saved = saved;
          this.log.log(`save ${id}: ${Math.round(saved.bytes / 1024 / 1024)} MB made in ${took()} s`);
        },
        (e: unknown) => {
          // Cancelled: stopped on purpose, and nobody asks how it went.
          if (dropped || job.state !== "running") return;
          job.state = "failed";
          job.error = jobError(e, "The project file could not be made");
          if (e instanceof HttpException)
            this.log.warn(`save ${id}: refused after ${took()} s: ${job.error.message}`);
          else
            this.log.error(`save ${id}: failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
        },
      )
      .finally(() => {
        place.made();
        if (waited) {
          stopWaiting();
          keepFor();
        }
      });
    res.status(202);
    return { job: id };
  }

  /** Purpose: the caller's save job for this project, or 404. */
  private exportJob(projectId: string, jobId: string, req: MslRequest): ExportJob {
    const job = uuid.safeParse(jobId).success ? this.exportJobs.get(jobId) : undefined;
    if (!job || job.userId !== this.actor(req).userId || job.projectId !== projectId)
      throw new NotFoundException("save not found");
    return job;
  }

  /**
   * Purpose: how a save started with `Prefer: respond-async` is going. Output: `{ state: "running", seconds }`,
   * `{ state: "done", bytes, fileName }` (download it from `…/file`) or `{ state: "failed", statusCode, message, msg }`.
   * 404 for a job that is not the caller's or no longer kept.
   */
  @Get(":id/mslab/jobs/:job")
  @ApiDoc({
    summary: "How saving the project as a `.mslab` file is going",
    description:
      "For a save started with the header `Prefer: respond-async`, which answers 202 `{ job }` at once. The file is kept 15 minutes after it is made.",
    returns:
      '`{ state: "running", seconds }`, `{ state: "done", bytes, fileName }` or `{ state: "failed", statusCode, message, msg }`.',
  })
  @Requires("projects.read")
  @HttpCode(200)
  exportJobState(@Param("id") id: string, @Param("job") jobId: string, @Req() req: MslRequest) {
    const job = this.exportJob(id, jobId, req);
    if (job.state === "done")
      return { state: "done", bytes: job.saved!.bytes, fileName: job.saved!.fileName };
    if (job.state === "failed") return { state: "failed", ...job.error };
    return { state: "running", seconds: Math.round((Date.now() - job.startedAt) / 1000) };
  }

  /**
   * Purpose: download the file a finished save job made. The caller's access to the project is checked again.
   * 404 while the job runs, after it failed, or once the file is no longer kept.
   */
  @Get(":id/mslab/jobs/:job/file")
  @ApiDoc({
    summary: "Download the `.mslab` file a save job made",
    returns: "The `.mslab` file, as an attachment.",
    response: "binary",
  })
  @Requires("projects.read")
  async exportJobFile(
    @Param("id") id: string,
    @Param("job") jobId: string,
    @Req() req: MslRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.exportJob(id, jobId, req);
    await this.mslab.assertMaySave(this.actor(req), id);
    // Looked up again after the wait: the job may have been cancelled or expired meanwhile.
    const job = this.exportJob(id, jobId, req);
    const saved = job.saved;
    if (job.state !== "done" || !saved) throw new NotFoundException("save not found");
    // The file stays until this download is over, even if the job is dropped meanwhile.
    job.readers++;
    const stream = sendSaved(saved, res);
    stream.on("close", () => {
      job.readers--;
      if (job.readers === 0 && !this.exportJobs.has(jobId)) void saved.done();
    });
    // Downloaded in full: the file has done its work. A download that broke off may be tried again. Told by every
    // byte of the file having been handed to the answer when it closes: `finish`, and even the file stream's end,
    // can come after a client that had all the bytes closed the connection (CI), which kept the file until the
    // job expired.
    res.on("close", () => {
      if (res.writableFinished || stream.bytesRead >= saved.bytes) job.drop();
    });
    return new StreamableFile(stream);
  }

  /**
   * Purpose: cancel a save started with `Prefer: respond-async` (the app's Cancel): it is no longer waited for,
   * and its file is removed once made. 404 for a job that is not the caller's or no longer kept.
   */
  @Delete(":id/mslab/jobs/:job")
  @ApiDoc({
    summary: "Cancel saving the project as a `.mslab` file",
    description:
      "For a save started with the header `Prefer: respond-async`. The file is removed once it is made, or at once when it is already made.",
    returns: "Nothing (204).",
  })
  @Requires("projects.read")
  @HttpCode(204)
  cancelExportJob(@Param("id") id: string, @Param("job") jobId: string, @Req() req: MslRequest): void {
    this.exportJob(id, jobId, req).drop();
  }

  /**
   * Purpose: remove the files of saves nobody downloaded when the API stops. A file still being made is removed
   * when it is done if the process lives that long; otherwise it stays in the temporary folder, which the container
   * clears on restart (compose.yaml mounts /tmp as tmpfs).
   */
  onModuleDestroy(): void {
    for (const j of [...this.exportJobs.values()]) j.drop();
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
    return { rows: await this.contents.contents(this.actor(req), pid.data, true) };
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
  async import(@Body() body: unknown, @Req() req: MslRequest, @Res({ passthrough: true }) res: Response) {
    if (!(body instanceof MslabUpload) || body.bytes === 0)
      throw new BadRequestException("send the .mslab file as the request body (application/octet-stream)");
    const actor = this.actor(req);
    if (!/\brespond-async\b/i.test(String(req.headers["prefer"] ?? "")))
      return this.mslab.import(actor, { file: body.file, bytes: body.bytes });
    // Opening a large file takes minutes, longer than a reverse proxy waits for an answer (Webtop: 504 after
    // 90 s while the project still appeared 5 min later, so people opened the file again). The file moves to a
    // folder of the job's own, the request is answered at once, and the app asks for the outcome.
    const running = [...this.jobs.values()].some((j) => j.userId === actor.userId && j.state === "running");
    if (running) {
      res.setHeader("Retry-After", "10");
      throw new HttpException(
        {
          statusCode: 429,
          message: "Another project file of yours is still being opened: wait until it is done",
        },
        429,
      );
    }
    const dir = await mkdtemp(join(tmpdir(), "msl-import-"));
    const file = join(dir, "upload.mslab");
    await rename(body.file, file);
    const id = randomUUID();
    const job: ImportJob = { userId: actor.userId, startedAt: Date.now(), state: "running" };
    this.jobs.set(id, job);
    this.log.log(`import ${id}: opening a ${Math.round(body.bytes / 1024 / 1024)} MB file`);
    void this.mslab
      .import(actor, { file, bytes: body.bytes })
      .then(
        (outcome) => {
          job.state = "done";
          job.outcome = outcome;
          this.log.log(
            `import ${id}: done in ${Math.round((Date.now() - job.startedAt) / 1000)} s as project ${outcome.project.id}`,
          );
        },
        (e: unknown) => {
          job.state = "failed";
          if (e instanceof HttpException) {
            const r = withMsg(e).getResponse();
            const b = (typeof r === "string" ? { message: r } : r) as { message?: unknown; msg?: unknown };
            const m = Array.isArray(b.message) ? b.message.join("; ") : String(b.message ?? e.message);
            job.error = { statusCode: e.getStatus(), message: m, ...(b.msg ? { msg: b.msg } : {}) };
            this.log.warn(
              `import ${id}: refused after ${Math.round((Date.now() - job.startedAt) / 1000)} s: ${m}`,
            );
          } else {
            job.error = { statusCode: 500, message: "This file could not be opened" };
            this.log.error(
              `import ${id}: failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
            );
          }
        },
      )
      .finally(() => {
        void rm(dir, { recursive: true, force: true });
        setTimeout(() => this.jobs.delete(id), IMPORT_JOB_KEEP_MS).unref();
      });
    res.status(202);
    return { job: id };
  }

  /**
   * Purpose: how an import started with `Prefer: respond-async` is going. Output: `{ state: "running" }`, or
   * `{ state: "done", project, skipped, migratedFrom, queued }`, or `{ state: "failed", statusCode, message, msg }`.
   * 404 for a job that is not the caller's or no longer kept (an hour after it ended, or after a restart).
   */
  @Get("import/jobs/:job")
  @ApiDoc({
    summary: "How opening a `.mslab` file is going",
    description:
      "For an import started with the header `Prefer: respond-async`, which answers 202 `{ job }` at once. Kept an hour after it ends.",
    returns:
      '`{ state: "running" }`, `{ state: "done", project, skipped, migratedFrom, queued }` or `{ state: "failed", statusCode, message, msg }`.',
  })
  @Requires("projects.create")
  @HttpCode(200)
  importJob(@Param("job") jobId: string, @Req() req: MslRequest) {
    const job = uuid.safeParse(jobId).success ? this.jobs.get(jobId) : undefined;
    if (!job || job.userId !== this.actor(req).userId) throw new NotFoundException("import not found");
    if (job.state === "done") return { state: "done", ...job.outcome };
    if (job.state === "failed") return { state: "failed", ...job.error };
    return { state: "running", seconds: Math.round((Date.now() - job.startedAt) / 1000) };
  }
}
