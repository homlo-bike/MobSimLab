import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { TryAgain, withRetries } from "./retry";
import { answerPlace, dropPart, partToResume, resumeHeaders, writePartInfo } from "./partial-download";
import { USER_AGENT } from "./user-agent";

/**
 * Large files of the outbound gateway (ADR-0017) kept on the data volume: population grids from WorldPop and
 * GHSL. A file is downloaded once into its provider's folder and read from there; least recently used files
 * (by modification time, which readers touch) are deleted beyond the folder's size. Same outbound rules as the
 * other clients: https only, identifying User-Agent, timeouts, size limits, retries with backoff on 429/5xx and
 * timeouts, no redirects.
 */

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
/** Attempts at one download, each continuing where the last broke off. */
const RESUME_TRIES = 3;

/**
 * Names this process's partial downloads apart from another process's that shares the cache folder: the API's
 * are `<file>.part`, the jobs process's (ADR-0054) `<file>.part-jobs`, so the two never write the same partial
 * file. Each continues its own after a restart.
 */
let partTag = "";

/** Purpose: set this process's tag for its partial downloads (`src/jobs.ts`: "jobs"). Side effect: global. */
export function setDownloadPartTag(tag: string): void {
  partTag = tag ? `-${tag}` : "";
}

/** Settings of one provider's download folder. */
export interface DownloadCacheOptions {
  /** Provider name in error messages ("WorldPop", "GHSL"). */
  label: string;
  cacheDir: string;
  /** Largest file downloaded, bytes. */
  maxFileBytes: number;
  /** Disk kept for downloaded files, bytes. */
  maxCacheBytes: number;
  timeoutMs: number;
  downloadTimeoutMs: number;
  backoffMs: number[];
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  /** Builds the error thrown, with an HTTP status the API can pass on (502 upstream failure, 504 timeout). */
  error: (message: string, status: number) => Error;
  /** Called with a file's name when it is deleted to make room. */
  onEvict?: (name: string) => void;
}

/** A GET answered with something other than 200; `status` is the provider's answer. */
export class UpstreamStatus extends Error {
  constructor(readonly upstream: number) {
    super(`answered ${upstream}`);
  }
}

/** Purpose: a safe file name for a URL's last path segment. */
export function fileNameOf(url: string): string {
  return url.slice(url.lastIndexOf("/") + 1).replace(/[^A-Za-z0-9._-]/g, "_");
}

export class DownloadCache {
  /** Bytes received of the downloads under way, by URL, so a waiting request can show how far it is. */
  private readonly downloads = new Map<string, { receivedBytes: number; totalBytes: number | null }>();

  constructor(readonly o: DownloadCacheOptions) {}

  /**
   * Purpose: GET with retries. Output: the 200 response and `finish`, which ends its timeout; call it once the
   * body is read (the timeout covers reading the body too). `missing` lists statuses returned as
   * `UpstreamStatus` instead of a provider error (for example 404 for a tile that does not exist).
   */
  async request(
    url: string,
    timeoutMs: number,
    missing: number[] = [],
    extra: Record<string, string> = {},
  ): Promise<{ res: Response; finish: () => void }> {
    const label = this.o.label;
    return withRetries(this.o, async () => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const finish = () => clearTimeout(timer);
      try {
        const res = await this.o.fetchImpl(url, {
          headers: { "User-Agent": USER_AGENT, ...extra },
          signal: ctrl.signal,
          redirect: "error",
        });
        if (RETRY_STATUS.has(res.status))
          throw new TryAgain(this.o.error(`${label} answered ${res.status}`, 502));
        if (missing.includes(res.status)) {
          finish();
          await res.body?.cancel();
          throw new UpstreamStatus(res.status);
        }
        if (res.status !== 200 && !(res.status === 206 && extra.Range))
          throw this.o.error(`${label} answered ${res.status}`, 502);
        return { res, finish };
      } catch (e) {
        finish();
        if (e instanceof UpstreamStatus || e instanceof TryAgain) throw e;
        if (e instanceof Error && "status" in e && !ctrl.signal.aborted) throw e;
        throw new TryAgain(
          ctrl.signal.aborted
            ? this.o.error(`${label} request timed out`, 504)
            : this.o.error(e instanceof Error ? e.message : String(e), 502),
        );
      }
    });
  }

  /** Purpose: the path a URL's file has in the folder, and whether it is there already. */
  async cached(url: string): Promise<{ path: string; present: boolean }> {
    const path = join(this.o.cacheDir, fileNameOf(url));
    return { path, present: !!(await stat(path).catch(() => null)) };
  }

  /**
   * Purpose: how far the download of a URL is, or null when none is under way (not started, finished or
   * failed). `totalBytes` is null when the provider does not say the size.
   */
  progress(url: string): { receivedBytes: number; totalBytes: number | null } | null {
    const d = this.downloads.get(url);
    return d ? { ...d } : null;
  }

  /**
   * Purpose: download a URL to `path` through `path.part`, within the size limit, making room first. A download
   * that broke off is continued where it stopped when the server answers byte ranges for the same version of the
   * file (`partial-download.ts`), else started again; the file is kept only when its size is the size announced.
   * `missing` statuses throw `UpstreamStatus` (see `request`).
   */
  async download(url: string, path: string, missing: number[] = []): Promise<void> {
    await mkdir(this.o.cacheDir, { recursive: true });
    this.downloads.set(url, { receivedBytes: 0, totalBytes: null });
    try {
      const part = `${path}.part${partTag}`;
      for (let tries = 1; ; tries++) {
        const have = await partToResume(part, url);
        const { res, finish } = await this.request(
          url,
          this.o.downloadTimeoutMs,
          missing,
          resumeHeaders(have),
        );
        try {
          await this.save(res, path, url, have);
          return;
        } catch (e) {
          // A body that broke off is asked for again, from where it stopped, a few times.
          const broke = e instanceof Error && "status" in e && (e as { status: number }).status === 502;
          if (!broke || tries >= RESUME_TRIES || !(await partToResume(part, url))) throw e;
        } finally {
          finish();
        }
      }
    } finally {
      this.downloads.delete(url);
    }
  }

  private async save(
    res: Response,
    path: string,
    url: string,
    have: { bytes: number } | null,
  ): Promise<void> {
    const label = this.o.label;
    const part = `${path}.part${partTag}`;
    const place = answerPlace(res, have);
    if (!place) {
      // The answer does not continue the partial file: the next attempt starts again.
      await res.body?.cancel();
      await dropPart(part);
      throw this.o.error(`The ${label} download could not be continued; try again`, 502);
    }
    const { start, total } = place;
    const progress = this.downloads.get(url);
    if (progress) {
      progress.totalBytes = total;
      progress.receivedBytes = start;
    }
    if (total && total > this.o.maxFileBytes) {
      await res.body?.cancel();
      await dropPart(part);
      throw this.o.error(
        `The ${label} file is ${Math.round(total / 1e6)} MB, above the ${Math.round(this.o.maxFileBytes / 1e6)} MB limit`,
        502,
      );
    }
    await this.makeRoom((total ?? 0) - start);
    if (!res.body) throw this.o.error(`${label} answered without a body`, 502);
    if (!start) await dropPart(part);
    await writePartInfo(part, res, url, total);
    let got = start;
    const max = this.o.maxFileBytes;
    const tooBig = this.o.error(`The ${label} file is above the size limit`, 502);
    const limit = new Transform({
      transform(chunk: Buffer, _enc, done) {
        got += chunk.length;
        if (progress) progress.receivedBytes = got;
        if (got > max) done(tooBig);
        else done(null, chunk);
      },
    });
    try {
      await pipeline(
        Readable.fromWeb(res.body as never),
        limit,
        createWriteStream(part, { flags: start ? "a" : "w" }),
      );
    } catch (e) {
      // A part cut short by the network is kept for the next attempt; one over the limit is not.
      if (e === tooBig) await dropPart(part);
      if (e instanceof Error && "status" in e) throw e;
      if (e instanceof Error && e.name === "AbortError")
        throw this.o.error(`The ${label} download timed out`, 504);
      throw this.o.error(`The ${label} download failed: ${e instanceof Error ? e.message : String(e)}`, 502);
    }
    if (total && got !== total) throw this.o.error(`The ${label} download was cut short`, 502);
    await rename(part, path);
    await rm(`${part}.json`, { force: true });
  }

  /** Purpose: delete the least recently used files until `incoming` more bytes fit the folder. */
  async makeRoom(incoming: number): Promise<void> {
    const dir = this.o.cacheDir;
    const names = await readdir(dir).catch(() => [] as string[]);
    const files = (
      await Promise.all(
        names.map(async (n) => {
          const p = join(dir, n);
          const s = await stat(p).catch(() => null);
          return s?.isFile()
            ? { p, size: s.size, used: s.mtimeMs, part: /\.part(-|$|\.json$)/.test(n) }
            : null;
        }),
      )
    ).filter((f): f is NonNullable<typeof f> => !!f);
    // Left-over partial downloads older than the download timeout go first.
    const stale = Date.now() - this.o.downloadTimeoutMs;
    for (const f of files.filter((f) => f.part && f.used < stale)) await rm(f.p, { force: true });
    const kept = files.filter((f) => !f.part).sort((a, b) => a.used - b.used);
    let total = kept.reduce((s, f) => s + f.size, 0) + incoming;
    for (const f of kept) {
      if (total <= this.o.maxCacheBytes) break;
      await rm(f.p, { force: true });
      total -= f.size;
      this.o.onEvict?.(basename(f.p));
    }
  }
}
