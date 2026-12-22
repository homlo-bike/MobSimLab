import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NextFunction, Request, Response } from "express";
import { dataLimits } from "../config/data-limits";
import { MAX_MSLAB_BYTES } from "./format.mts";

/** Media types a `.mslab` upload may be sent as. */
const UPLOAD_TYPES = ["application/octet-stream", "application/zip", "application/vnd.mobsimlab.project+zip"];

/**
 * Purpose: the largest `.mslab` file this instance opens: an Admin's value (Administration → Data limits), else
 * MOBSIMLAB_MSLAB_MAX_MB, else the most the format allows (1 GB).
 */
export function mslabMaxBytes(env: NodeJS.ProcessEnv = process.env): number {
  return Math.min(dataLimits(env).mslabMaxMb * 1024 * 1024, MAX_MSLAB_BYTES);
}

/** A `.mslab` upload written to disk by `mslabUpload`: the request's body on the import route. */
export class MslabUpload {
  constructor(
    readonly file: string,
    readonly bytes: number,
  ) {}
}

/**
 * Purpose: middleware that writes an uploaded `.mslab` file to a temporary file instead of memory, so a file of up
 * to a gigabyte is opened without holding it in the API's memory. The body becomes a `MslabUpload`; an upload
 * over `maxBytes` is answered 413 at once. The file is removed when the answer is finished or the request stops.
 * Only a request the route would accept is written: `uploader` answers the ID of the signed-in person when the
 * request is theirs to make (same origin, CSRF token, allowed to create projects) and null otherwise; any other
 * request goes on unread, and the route refuses it. One person uploads one file at a time (429 for a second),
 * so nobody fills the temporary folder with parallel uploads.
 * Inputs: the most bytes (or a function that gives them at each upload), and who uploads. Side effects: writes and removes the temporary file.
 */
export function mslabUpload(
  maxBytes: number | (() => number),
  uploader: (req: Request) => Promise<string | null>,
) {
  const uploading = new Set<string>();
  return (req: Request, res: Response, next: NextFunction) => {
    const type = (req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
    if (req.method !== "POST" || !UPLOAD_TYPES.includes(type)) return next();
    void uploader(req).then(
      (who) => {
        if (who === null) return next();
        if (uploading.has(who)) {
          req.resume();
          res.setHeader("Retry-After", "10");
          res.status(429).json({
            statusCode: 429,
            message: "Another project file of yours is still being opened: wait until it is done",
          });
          return;
        }
        uploading.add(who);
        res.on("close", () => uploading.delete(who));
        receive(req, res, next, typeof maxBytes === "function" ? maxBytes() : maxBytes);
      },
      () => next(),
    );
  };
}

/** Purpose: write the upload to a temporary file and hand it on as the body. */
function receive(req: Request, res: Response, next: NextFunction, maxBytes: number) {
  const declared = Number(req.headers["content-length"] ?? NaN);
  const tooLarge = () =>
    res.status(413).json({
      statusCode: 413,
      message: `This file cannot be opened: it is larger than the ${Math.round(maxBytes / 1024 / 1024)} MB this MobSimLab opens`,
    });
  if (declared > maxBytes) {
    req.resume();
    return tooLarge();
  }
  void (async () => {
    const dir = await mkdtemp(join(tmpdir(), "msl-upload-"));
    res.on("close", () => void rm(dir, { recursive: true, force: true }));
    const file = join(dir, "upload.mslab");
    const out = createWriteStream(file, { flags: "wx", mode: 0o600 });
    let bytes = 0;
    let over = false;
    req.on("data", (c: Buffer) => {
      bytes += c.length;
      if (bytes > maxBytes && !over) {
        over = true;
        req.unpipe(out);
        out.destroy();
        req.resume();
        tooLarge();
      }
    });
    req.on("aborted", () => out.destroy());
    out.on("error", (e) => {
      if (!over && !res.headersSent) next(e);
    });
    out.on("finish", () => {
      if (over) return;
      // Marks the body as read, so no later body parser reads the request again.
      (req as Request & { _body?: boolean })._body = true;
      req.body = new MslabUpload(file, bytes);
      next();
    });
    req.pipe(out);
  })().catch(next);
}
