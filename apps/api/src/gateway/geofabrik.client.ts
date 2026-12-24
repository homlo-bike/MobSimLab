import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import {
  answerPlace,
  dropPart,
  md5Of,
  parseMd5,
  partToResume,
  resumeHeaders,
  writePartInfo,
} from "./partial-download";
import { TryAgain, withRetries } from "./retry";
import { type BandedRing, bandRing, inBandedRing } from "../shared/rings";
import { USER_AGENT } from "./user-agent";

/**
 * Geofabrik extracts (06-gis §2.1, PBF path): the region index and the `.osm.pbf` downloads, through the outbound
 * gateway's rules (https only, identifying User-Agent, timeouts, size limits, redirects followed only on the same server).
 * Files are kept on the data volume and reused for `cacheDays`, within `maxCacheBytes` (`prune`). Data © OpenStreetMap
 * contributors, ODbL.
 */

const INDEX_MAX_BYTES = 64 * 1024 * 1024;
const INDEX_MAX_AGE_MS = 24 * 3600 * 1000;

export class GeofabrikError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** A download whose body ended early; the partial file is kept and the next attempt continues it. */
class BrokeOff extends GeofabrikError {
  constructor(message: string) {
    super(message, 502);
  }
}

/** A request that got no answer at all (the connection failed): it may be asked again. */
class NoConnection extends GeofabrikError {}

/** One region a planner can pick, smallest first. */
export interface GeofabrikRegion {
  id: string;
  name: string;
  parent: string | null;
  pbfUrl: string;
  /** Area of the region's bounding box, km², to show which is smallest. */
  bboxKm2: number;
}

type Ring = [number, number][];
interface IndexFeature {
  properties: { id: string; name: string; parent?: string; urls?: { pbf?: string } };
  geometry: { type: "Polygon"; coordinates: Ring[] } | { type: "MultiPolygon"; coordinates: Ring[][] } | null;
}
type GeofabrikIndex = { features?: IndexFeature[] };

/** A region of the index with its box worked out once, and its rings banded on first use. */
interface PreparedRegion {
  region: GeofabrikRegion;
  /** `[west, south, east, north]` round the region's outer rings. */
  box: [number, number, number, number];
  geometry: NonNullable<IndexFeature["geometry"]>;
  polys: { outer: BandedRing; holes: BandedRing[] }[] | null;
}

/** The prepared regions of each index read (the client reads it at most daily; old ones are freed with it). */
const prepared = new WeakMap<GeofabrikIndex, PreparedRegion[]>();

/** Purpose: the regions of an index that have a download, each with its box and size (`PreparedRegion`). */
function prepare(index: GeofabrikIndex): PreparedRegion[] {
  const had = prepared.get(index);
  if (had) return had;
  const out: PreparedRegion[] = [];
  for (const f of index.features ?? []) {
    const g = f.geometry;
    const pbf = f.properties?.urls?.pbf;
    if (!g || !pbf) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    for (const p of polys)
      for (const [x, y] of p[0] ?? []) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    const lat = (((minY + maxY) / 2) * Math.PI) / 180;
    out.push({
      region: {
        id: f.properties.id,
        name: f.properties.name,
        parent: f.properties.parent ?? null,
        pbfUrl: pbf,
        bboxKm2: Math.round((maxX - minX) * 111.32 * Math.cos(lat) * (maxY - minY) * 111.32),
      },
      box: [minX, minY, maxX, maxY],
      geometry: g,
      polys: null,
    });
  }
  prepared.set(index, out);
  return out;
}

/** Purpose: whether a point is inside a prepared region (its polygons, less their holes). */
function inRegion(p: PreparedRegion, x: number, y: number): boolean {
  const [w, s, e, n] = p.box;
  if (x < w || x > e || y < s || y > n) return false;
  if (!p.polys) {
    const g = p.geometry;
    p.polys = (g.type === "Polygon" ? [g.coordinates] : g.coordinates)
      .filter((rings) => rings.length > 0)
      .map((rings) => ({ outer: bandRing(rings[0]!), holes: rings.slice(1).map(bandRing) }));
  }
  return p.polys.some(
    ({ outer, holes }) => inBandedRing(outer, x, y) && !holes.some((h) => inBandedRing(h, x, y)),
  );
}

/**
 * Purpose: the regions of a Geofabrik index that hold a whole box, smallest first.
 * Inputs: the parsed index, `[west, south, east, north]`. The box counts as held when its corners, its centre
 * and the middles of its sides are all inside the region.
 */
export function regionsHolding(
  index: GeofabrikIndex,
  b: [number, number, number, number],
): GeofabrikRegion[] {
  const [w, s, e, n] = b;
  const mx = (w + e) / 2;
  const my = (s + n) / 2;
  const probes: [number, number][] = [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [mx, my],
    [mx, s],
    [mx, n],
    [w, my],
    [e, my],
  ];
  const out: GeofabrikRegion[] = [];
  for (const p of prepare(index)) {
    // A region whose box does not hold the box cannot hold it: most of the world is left out here.
    const [rw, rs, re, rn] = p.box;
    if (w < rw || e > re || s < rs || n > rn) continue;
    if (probes.every(([x, y]) => inRegion(p, x, y))) out.push(p.region);
  }
  return out.sort((a, b2) => a.bboxKm2 - b2.bboxKm2);
}

/** Geofabrik's continents: a polygon is never downloaded as a whole continent, only as the countries it reaches. */
export const CONTINENTS = new Set([
  "africa",
  "antarctica",
  "asia",
  "australia-oceania",
  "central-america",
  "europe",
  "north-america",
  "south-america",
]);

/** Longest the region lookup runs before it pauses to let the server answer other requests, ms. */
const SLICE_MS = 10;

/**
 * Purpose: the regions that together hold a polygon that no single country holds (a corridor across a border):
 * for points along its edges, about every `stepDeg`, the region holding the point, preferring one already in
 * `chosen`, else the smallest that is not a continent. Points no such region holds (open sea) are skipped.
 * Inputs: the parsed index, the ring, the ids already chosen for other polygons. Output: the regions, each once.
 * Side effects: none; it pauses every `SLICE_MS` so a long border never holds up the server.
 */
export async function regionsCovering(
  index: GeofabrikIndex,
  ring: readonly [number, number][],
  chosen: ReadonlySet<string> = new Set(),
  stepDeg = 0.02,
): Promise<GeofabrikRegion[]> {
  // Countries and smaller regions only, smallest first, as `regionsHolding` orders them.
  const regions = prepare(index)
    .filter((p) => !CONTINENTS.has(p.region.id))
    .sort((a, b) => a.region.bboxKm2 - b.region.bboxKm2);
  const out = new Map<string, GeofabrikRegion>();
  let tested = 0;
  let sliceStart = performance.now();
  for (let i = 0; i + 1 < ring.length; i++) {
    const [ax, ay] = ring[i]!;
    const [bx, by] = ring[i + 1]!;
    const n = Math.min(200, Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / stepDeg)));
    for (let k = 0; k < n; k++) {
      const x = ax + ((bx - ax) * k) / n;
      const y = ay + ((by - ay) * k) / n;
      let pick: GeofabrikRegion | undefined;
      let first: GeofabrikRegion | undefined;
      for (const p of regions) {
        if (!inRegion(p, x, y)) continue;
        first ??= p.region;
        if (out.has(p.region.id) || chosen.has(p.region.id)) {
          pick = p.region;
          break;
        }
      }
      pick ??= first;
      if (pick) out.set(pick.id, pick);
      if (++tested % 64 === 0 && performance.now() - sliceStart > SLICE_MS) {
        await new Promise<void>((r) => setImmediate(r));
        sliceStart = performance.now();
      }
    }
  }
  return [...out.values()];
}

/** Codes of a connection that could not be made at all (refused, no route, no such host). */
const UNREACHABLE = new Set(["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN"]);

/** Purpose: the code of a connection that could not be made, from fetch's error or its causes; else null. */
function unreachableCode(e: unknown): string | null {
  for (let c: unknown = e, depth = 0; c && depth < 4; depth++) {
    const o = c as { code?: unknown; errors?: unknown[]; cause?: unknown };
    if (typeof o.code === "string" && UNREACHABLE.has(o.code)) return o.code;
    for (const x of o.errors ?? []) {
      const code = (x as { code?: unknown })?.code;
      if (typeof code === "string" && UNREACHABLE.has(code)) return code;
    }
    c = o.cause;
  }
  return null;
}

/**
 * Purpose: why a request failed, with the network's own code: Node says only "fetch failed" and keeps the
 * cause (ECONNREFUSED, ENETUNREACH…) apart.
 */
function reason(e: unknown): string {
  const msg = (e as Error).message;
  const cause = (e as { cause?: { code?: unknown; message?: unknown } }).cause;
  const code = typeof cause?.code === "string" ? cause.code : null;
  return code && !msg.includes(code) ? `${msg} (${code})` : msg;
}

/** Purpose: "Geofabrik" for Geofabrik's own addresses, else the mirror's host name, for messages. */
function serverName(url: string, base: string): string {
  return url.startsWith(`${base}/`) ? "Geofabrik" : new URL(url).host;
}

export interface GeofabrikOptions {
  baseUrl: string;
  /**
   * Other servers with country extracts, asked in order when Geofabrik cannot give a region's file (default
   * none here; the import passes `MOBSIMLAB_OSM_EXTRACT_MIRRORS`). Each is the root of a tree of folders with
   * `<name>-latest.osm.pbf` files, like OpenStreetMap France's `https://download.openstreetmap.fr/extracts`.
   */
  mirrors?: string[];
  dir: string;
  cacheDays: number;
  /**
   * Disk the downloaded region files may keep between imports, bytes; a function when it may change while the server
   * runs. Absent: no limit. Files older than `cacheDays` are removed whatever the limit (`prune`).
   */
  maxCacheBytes?: number | (() => number);
  /** Largest file, bytes; a function when an Admin may change it while the server runs (config/data-limits.ts). */
  maxBytes: number | (() => number);
  timeoutMs: number;
  fetchImpl: typeof fetch;
  /**
   * Waits before asking again after a connection failed (no answer at all, not a timeout), ms; default
   * `CONNECT_BACKOFF_MS`. Tests pass `[]` or their own `sleep`.
   */
  backoffMs?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
  /** Longest a download may go without receiving a byte before it is taken as broken off, ms; default `STALL_MS`. */
  stallMs?: number;
}

/**
 * A download that receives nothing for this long is taken as broken off and continued where it stopped: a
 * connection that stays open without sending (a proxy, a server that hangs) held the import for up to the six
 * hours a whole download may take.
 */
export const STALL_MS = 2 * 60_000;

/**
 * A connection that failed is asked again after these waits: a short outage or a failed connection attempt (an
 * automatic import at project creation failed in 1.2 s with "fetch failed" while the same address answered a few
 * minutes later, Damascus test) should not fail the import.
 */
export const CONNECT_BACKOFF_MS = [1_000, 3_000, 9_000] as const;

/** A region's downloaded file and the address it came from. */
export interface DownloadedExtract {
  path: string;
  url: string;
}

/** Attempts at one download from one server, each continuing where the last broke off. */
const RESUME_TRIES = 3;

/** Statuses after which another server is asked: the file is gone, or the server is down, busy, slow or unreachable. */
const FAILOVER_STATUS = new Set([404, 502, 503, 504]);
/** Most redirects followed for one request (Geofabrik's `-latest` files redirect to the dated file). */
const MAX_REDIRECTS = 5;

/** Purpose: `location` read against `base`, or null when it is not an address. */
function safeUrl(location: string, base: string): URL | null {
  try {
    return new URL(location, base);
  } catch {
    return null;
  }
}

/** How long a mirror's folder listing is reused, ms. */
const LISTING_MAX_AGE_MS = 24 * 3600 * 1000;
/** Largest folder listing read from a mirror. */
const LISTING_MAX_BYTES = 4 * 1024 * 1024;

/** Geofabrik's top folders that a mirror names differently. */
const MIRROR_FOLDER: Record<string, string> = { "australia-oceania": "oceania" };

/** Purpose: a name reduced for matching across servers ("israel-and-palestine" and "israel_and_palestine" match). */
export function extractKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** A mirror folder's listing: its `-latest.osm.pbf` files by `extractKey`, and its sub-folders. */
export interface MirrorListing {
  files: Map<string, string>;
  folders: string[];
}

/** Purpose: read an HTML folder listing (Apache or nginx autoindex) into files and sub-folders. */
export function parseListing(html: string): MirrorListing {
  const files = new Map<string, string>();
  const folders: string[] = [];
  for (const m of html.matchAll(/href="([^"?#]+)"/g)) {
    const href = decodeURIComponent(m[1]!);
    if (href.includes("/") && !href.endsWith("/")) continue;
    const file = /^([A-Za-z0-9_.-]+)-latest\.osm\.pbf$/.exec(href);
    if (file) files.set(extractKey(file[1]!), href);
    else if (/^[A-Za-z0-9_-]+\/$/.test(href)) folders.push(href.slice(0, -1));
  }
  return { files, folders };
}

/**
 * Purpose: the folders of a mirror to look in for a Geofabrik file, most likely first: the same folders as on
 * Geofabrik (`europe/germany`), then each folder above it.
 * Inputs: the Geofabrik file's path below the server (`europe/germany/berlin-latest.osm.pbf`).
 */
export function mirrorFolders(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  if (parts.length) parts[0] = MIRROR_FOLDER[parts[0]!] ?? parts[0]!;
  const out: string[] = [];
  for (let n = parts.length; n >= 0; n--) out.push(parts.slice(0, n).join("/"));
  return out;
}

/** A partial download older than this, ms, is not continued but removed (`prune`), with `cacheDays` if longer. */
const PART_MAX_AGE_MS = 24 * 3600 * 1000;

/** What `prune` removed and what it left in the folder. */
export interface PruneResult {
  /** Region files removed, by file name. */
  removed: string[];
  /** Bytes the region files left in the folder take. */
  keptBytes: number;
}

export class GeofabrikClient {
  /** Region files an import is downloading or reading, by path, with how many hold each (`prune` leaves them). */
  private readonly busy = new Map<string, number>();
  private index: Promise<{ features?: IndexFeature[] }> | null = null;
  private indexAt = 0;
  private readonly listings = new Map<string, { at: number; listing: Promise<MirrorListing | null> }>();

  constructor(private readonly o: GeofabrikOptions) {}

  /** Purpose: the regions holding a box, smallest first. Side effects: fetches the index at most daily. */
  async regions(b: [number, number, number, number]): Promise<GeofabrikRegion[]> {
    return regionsHolding(await this.loadIndex(), b);
  }

  /** Purpose: the regions that together hold a ring no single country holds (`regionsCovering`). */
  async regionsCovering(
    ring: readonly [number, number][],
    chosen?: ReadonlySet<string>,
  ): Promise<GeofabrikRegion[]> {
    return regionsCovering(await this.loadIndex(), ring, chosen);
  }

  /** Purpose: one region by id, or null. */
  async region(id: string): Promise<GeofabrikRegion | null> {
    const idx = await this.loadIndex();
    const f = (idx.features ?? []).find((x) => x.properties?.id === id);
    if (!f?.properties.urls?.pbf) return null;
    return {
      id,
      name: f.properties.name,
      parent: f.properties.parent ?? null,
      pbfUrl: f.properties.urls.pbf,
      bboxKm2: 0,
    };
  }

  /**
   * Purpose: the region's `.osm.pbf` on the data volume, downloaded when missing or older than `cacheDays`:
   * from Geofabrik, else (Geofabrik down, busy or unreachable) from the first mirror that has the region.
   * Output: the file path and the address it came from. Side effects: streamed downloads of at most `maxBytes`.
   */
  async download(
    region: GeofabrikRegion,
    progress?: (bytes: number, total: number | null) => void,
    /** Aborted when the import is cancelled: stops the download under way and removes the partial file. */
    signal?: AbortSignal,
  ): Promise<DownloadedExtract> {
    if (!region.pbfUrl.startsWith(`${this.o.baseUrl}/`))
      throw new GeofabrikError("The region's download is not on the Geofabrik server", 400);
    const file = join(this.o.dir, `${region.id.replace(/[^a-z0-9_-]/gi, "_")}.osm.pbf`);
    this.busy.set(file, (this.busy.get(file) ?? 0) + 1);
    try {
      return await this.fetchRegion(region, file, progress, signal);
    } catch (e) {
      this.release(file);
      throw e;
    }
  }

  /**
   * Purpose: tell the client an import has finished reading a file `download` gave it, so `prune` may remove it.
   * Every successful `download` is released once.
   */
  release(path: string): void {
    const n = (this.busy.get(path) ?? 0) - 1;
    if (n > 0) this.busy.set(path, n);
    else this.busy.delete(path);
  }

  /**
   * Purpose: keep the downloaded region files within their limits, so whole countries do not pile up on the data
   * volume. Removes files older than `cacheDays` (an import would download them again anyway), then the oldest
   * downloads until the rest fit `maxCacheBytes`, and partial downloads too old to continue. A file an import is
   * downloading or reading is never removed.
   * Output: the files removed and the bytes kept. Side effects: deletes files with their `.source` and `.md5` notes.
   */
  async prune(now = Date.now()): Promise<PruneResult> {
    const names = await readdir(this.o.dir).catch(() => [] as string[]);
    const files: { name: string; path: string; size: number; at: number }[] = [];
    const parts: { path: string; at: number }[] = [];
    for (const name of names) {
      const path = join(this.o.dir, name);
      if (name.endsWith(".osm.pbf") || name.endsWith(".osm.pbf.part")) {
        const st = await stat(path).catch(() => null);
        if (!st?.isFile()) continue;
        if (name.endsWith(".part")) parts.push({ path, at: st.mtimeMs });
        else files.push({ name, path, size: st.size, at: st.mtimeMs });
      }
    }
    const maxAge = this.o.cacheDays * 86_400_000;
    const limit =
      typeof this.o.maxCacheBytes === "function"
        ? this.o.maxCacheBytes()
        : (this.o.maxCacheBytes ?? Infinity);
    const removed: string[] = [];
    let keptBytes = 0;
    // Newest first: the oldest downloads go first once the folder is over its limit.
    files.sort((a, b) => b.at - a.at);
    for (const f of files) {
      const busy = this.busy.has(f.path);
      if (busy || (now - f.at < maxAge && keptBytes + f.size <= limit)) {
        keptBytes += f.size;
        continue;
      }
      await Promise.all([f.path, `${f.path}.source`, `${f.path}.md5`].map((p) => rm(p, { force: true })));
      removed.push(f.name);
    }
    const partAge = Math.max(maxAge, PART_MAX_AGE_MS);
    for (const p of parts) {
      if (this.busy.has(p.path.slice(0, -".part".length)) || now - p.at < partAge) continue;
      await Promise.all([p.path, `${p.path}.json`].map((x) => rm(x, { force: true })));
    }
    return { removed, keptBytes };
  }

  /** Purpose: `download`'s work once the file is marked busy. */
  private async fetchRegion(
    region: GeofabrikRegion,
    file: string,
    progress?: (bytes: number, total: number | null) => void,
    signal?: AbortSignal,
  ): Promise<DownloadedExtract> {
    const from = `${file}.source`;
    try {
      const st = await stat(file);
      if (Date.now() - st.mtimeMs < this.o.cacheDays * 86_400_000) {
        const url = await readFile(from, "utf8").catch(() => region.pbfUrl);
        return { path: file, url: url.trim() || region.pbfUrl };
      }
    } catch {
      // not downloaded yet
    }
    await mkdir(this.o.dir, { recursive: true });
    const failures: string[] = [];
    let first: GeofabrikError | null = null;
    for (const url of [region.pbfUrl, ...(this.o.mirrors ?? [])]) {
      if (signal?.aborted) throw new GeofabrikError("Download cancelled", 499);
      try {
        const at = url === region.pbfUrl ? url : await this.findOnMirror(url, region);
        if (!at) {
          failures.push(`${new URL(url).host} has no file for ${region.name}`);
          continue;
        }
        await this.fetchTo(at, file, region.name, progress, signal);
        await writeFile(from, at);
        return { path: file, url: at };
      } catch (e) {
        const err = e instanceof GeofabrikError ? e : new GeofabrikError(String(e), 502);
        // Cancelled, too large or refused: another server would not help.
        if (!FAILOVER_STATUS.has(err.status)) throw err;
        first ??= err;
        failures.push(`${new URL(url).host}: ${err.message}`);
      }
    }
    if (failures.length === 1) throw first!;
    throw new GeofabrikError(
      `No server gave the OpenStreetMap file of ${region.name}. ${failures.join(". ")}.`,
      first?.status ?? 502,
    );
  }

  /**
   * Purpose: download `url` into `file`, at most `maxBytes`, and keep it only when it is whole: its size is the size
   * the server announced and, where the server publishes an MD5 checksum, the checksum matches. A broken download
   * continues where it stopped (`partial-download.ts`), up to `RESUME_TRIES` times; a file whose checksum does not
   * match is fetched once more from the start (the server may have replaced it meanwhile).
   * Side effects: `file.md5` holds the checksum of the kept file, for later checks.
   */
  private async fetchTo(
    url: string,
    file: string,
    name: string,
    progress?: (bytes: number, total: number | null) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const part = `${file}.part`;
    for (let fresh = 0; ; fresh++) {
      const expected = await this.md5For(url, signal);
      for (let tries = 1; ; tries++) {
        try {
          await this.fetchPart(url, part, name, progress, signal);
          break;
        } catch (e) {
          if (signal?.aborted) {
            await dropPart(part);
            throw new GeofabrikError("Download cancelled", 499);
          }
          const err =
            e instanceof GeofabrikError
              ? e
              : new GeofabrikError(`Download failed: ${(e as Error).message}`, 502);
          if (err.status === 413) await dropPart(part);
          // Only a body that broke off is asked for again here; a server that fails to answer is left for the next.
          if (!(err instanceof BrokeOff) || tries >= RESUME_TRIES) throw err;
        }
      }
      const actual = await md5Of(part);
      if (expected && actual !== expected) {
        await dropPart(part);
        if (fresh < 1) continue;
        throw new GeofabrikError(
          `The file from ${serverName(url, this.o.baseUrl)} does not match its published checksum`,
          502,
        );
      }
      await rename(part, file);
      await rm(`${part}.json`, { force: true });
      await writeFile(`${file}.md5`, `${actual}  ${url}\n`);
      return;
    }
  }

  /**
   * Purpose: one attempt at a download into `part`: the rest of it when an earlier attempt broke off, else all of
   * it. Throws 502 when the body ends before the announced size (the part is kept for the next attempt).
   */
  private async fetchPart(
    url: string,
    part: string,
    name: string,
    progress?: (bytes: number, total: number | null) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const have = await partToResume(part, url);
    let res = await this.get(url, 6 * 3600 * 1000, signal, resumeHeaders(have));
    let place = answerPlace(res, have);
    if (!place) {
      // The answer does not continue the partial file: start again.
      await res.body?.cancel();
      await dropPart(part);
      res = await this.get(url, 6 * 3600 * 1000, signal);
      place = answerPlace(res, null)!;
    }
    const { start, total } = place;
    const max = typeof this.o.maxBytes === "function" ? this.o.maxBytes() : this.o.maxBytes;
    if (total && total > max) {
      await res.body?.cancel();
      throw new GeofabrikError(
        `${name} is ${Math.round(total / 1e6)} MB, more than the ${Math.round(max / 1e6)} MB limit`,
        413,
      );
    }
    if (!start) await dropPart(part);
    await writePartInfo(part, res, url, total);
    let bytes = start;
    const stallMs = this.o.stallMs ?? STALL_MS;
    const stall = new AbortController();
    const quiet = setTimeout(() => stall.abort(), stallMs);
    quiet.unref?.();
    const count = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        quiet.refresh();
        bytes += chunk.length;
        if (bytes > max) return cb(new GeofabrikError("The download is larger than the limit", 413));
        progress?.(bytes, total);
        cb(null, chunk);
      },
    });
    try {
      await pipeline(
        Readable.fromWeb(res.body as WebReadableStream),
        count,
        createWriteStream(part, { flags: start ? "a" : "w" }),
        { signal: signal ? AbortSignal.any([signal, stall.signal]) : stall.signal },
      );
    } catch (e) {
      if (e instanceof GeofabrikError) throw e;
      if (stall.signal.aborted && !signal?.aborted)
        throw new BrokeOff(`Download stalled: nothing received for ${Math.round(stallMs / 1000)} s`);
      throw new BrokeOff(`Download broke off: ${(e as Error).message}`);
    } finally {
      clearTimeout(quiet);
    }
    if (total !== null && bytes !== total)
      throw new BrokeOff(`Download broke off at ${Math.round(bytes / 1e6)} of ${Math.round(total / 1e6)} MB`);
  }

  /**
   * Purpose: the MD5 checksum a server publishes for a file (`<file>.md5`, or without `-latest` as OpenStreetMap
   * France names it); null when it publishes none or it cannot be read.
   */
  private async md5For(url: string, signal?: AbortSignal): Promise<string | null> {
    const tries = [`${url}.md5`];
    if (/-latest\.osm\.pbf$/.test(url)) tries.push(`${url.replace(/-latest\.osm\.pbf$/, ".osm.pbf")}.md5`);
    for (const u of tries) {
      try {
        // Not asked again on a failed connection: the download itself is, and goes on without a checksum.
        const res = await this.get(u, 60_000, signal, {}, false);
        const text = (await res.text()).slice(0, 1000);
        const md5 = parseMd5(text);
        if (md5) return md5;
      } catch (e) {
        if (signal?.aborted) throw new GeofabrikError("Download cancelled", 499);
        if (!(e instanceof GeofabrikError) || e.status !== 404) return null;
      }
    }
    return null;
  }

  /**
   * Purpose: the address of a region's file on a mirror, found by name in the mirror's folders (`mirrorFolders`,
   * then the sub-folders of the top one, where a mirror may group countries differently); null when the mirror
   * has none.
   */
  private async findOnMirror(mirror: string, region: GeofabrikRegion): Promise<string | null> {
    const path = region.pbfUrl.slice(this.o.baseUrl.length + 1);
    const name = path.slice(path.lastIndexOf("/") + 1).replace(/-latest\.osm\.pbf$|\.osm\.pbf$/, "");
    const keys = new Set([extractKey(name), extractKey(region.id), extractKey(region.name)]);
    const folders = mirrorFolders(path);
    const top = folders[folders.length - 2];
    const look = async (folder: string) => {
      const listing = await this.listing(`${mirror}/${folder ? `${folder}/` : ""}`);
      for (const k of keys) {
        const f = listing?.files.get(k);
        if (f) return `${mirror}/${folder ? `${folder}/` : ""}${f}`;
      }
      return null;
    };
    for (const folder of folders) {
      const hit = await look(folder);
      if (hit) return hit;
    }
    if (top) {
      const listing = await this.listing(`${mirror}/${top}/`);
      for (const sub of listing?.folders ?? []) {
        const hit = await look(`${top}/${sub}`);
        if (hit) return hit;
      }
    }
    return null;
  }

  /** Purpose: a mirror folder's listing, kept for a day; null when the folder does not exist. */
  private listing(url: string): Promise<MirrorListing | null> {
    const held = this.listings.get(url);
    if (held && Date.now() - held.at < LISTING_MAX_AGE_MS) return held.listing;
    const listing = (async () => {
      try {
        const res = await this.get(url, 60_000);
        const text = await res.text();
        if (text.length > LISTING_MAX_BYTES) return null;
        return parseListing(text);
      } catch (e) {
        if (e instanceof GeofabrikError && e.status === 404) return null;
        throw e;
      }
    })();
    listing.catch(() => this.listings.delete(url));
    this.listings.set(url, { at: Date.now(), listing });
    return listing;
  }

  private loadIndex(): Promise<{ features?: IndexFeature[] }> {
    if (this.index && Date.now() - this.indexAt < INDEX_MAX_AGE_MS) return this.index;
    this.indexAt = Date.now();
    this.index = this.readIndex();
    this.index.catch(() => {
      this.index = null;
    });
    return this.index;
  }

  private async readIndex(): Promise<{ features?: IndexFeature[] }> {
    const file = join(this.o.dir, "index-v1.json");
    try {
      const st = await stat(file);
      if (Date.now() - st.mtimeMs < INDEX_MAX_AGE_MS) return JSON.parse(await readFile(file, "utf8"));
    } catch {
      // fetch it
    }
    let text: string;
    try {
      const res = await this.get(`${this.o.baseUrl}/index-v1.json`, 120_000);
      text = await res.text();
    } catch (e) {
      // Geofabrik cannot give the index now: an older copy still says which region holds the area, and the
      // files then come from a mirror.
      const old = await readFile(file, "utf8").catch(() => null);
      if (old) return JSON.parse(old) as { features?: IndexFeature[] };
      throw e;
    }
    if (text.length > INDEX_MAX_BYTES) throw new GeofabrikError("The Geofabrik index is too large", 502);
    const parsed = JSON.parse(text) as { features?: IndexFeature[] };
    await mkdir(this.o.dir, { recursive: true });
    await writeFile(file, text);
    return parsed;
  }

  /**
   * Purpose: one GET under the gateway's rules (`getOnce`); a connection that failed (no answer at all, not a
   * timeout, not a cancelled import) is asked again after each of the waits in `backoffMs` unless `retry` is false.
   */
  private async get(
    url: string,
    timeoutMs: number,
    signal?: AbortSignal,
    extra: Record<string, string> = {},
    retry = true,
  ): Promise<Response> {
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref()));
    return withRetries(
      {
        backoffMs: retry ? (this.o.backoffMs ?? CONNECT_BACKOFF_MS) : [],
        sleep: async (ms) => {
          await sleep(ms);
          if (signal?.aborted) throw new GeofabrikError("Download cancelled", 499);
        },
      },
      async () => {
        try {
          return await this.getOnce(url, timeoutMs, signal, extra);
        } catch (e) {
          throw e instanceof NoConnection ? new TryAgain(e) : e;
        }
      },
    );
  }

  /**
   * Purpose: fetch an address, following redirects only to https addresses on the same host (Geofabrik
   * answers `*-latest.osm.pbf` with a redirect to the dated file), at most MAX_REDIRECTS times. Throws
   * GeofabrikError (502) for a redirect elsewhere, without a Location, or one too many.
   */
  private async fetchFollowing(
    url: string,
    signal: AbortSignal,
    extra: Record<string, string>,
  ): Promise<Response> {
    let at = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await this.o.fetchImpl(at, {
        headers: { "User-Agent": USER_AGENT, ...extra },
        signal,
        redirect: "manual",
      });
      if (res.status < 300 || res.status >= 400 || res.status === 304) return res;
      const location = res.headers.get("location");
      await res.body?.cancel().catch(() => undefined);
      const next = location ? safeUrl(location, at) : null;
      if (!next || next.protocol !== "https:" || next.host !== new URL(at).host)
        throw new GeofabrikError(
          `${serverName(url, this.o.baseUrl)} redirected to an address on another server (${(location ?? "none").slice(0, 200)})`,
          502,
        );
      at = next.toString();
    }
    throw new GeofabrikError(
      `${serverName(url, this.o.baseUrl)} redirected more than ${MAX_REDIRECTS} times`,
      502,
    );
  }

  private async getOnce(
    url: string,
    timeoutMs: number,
    signal?: AbortSignal,
    extra: Record<string, string> = {},
  ): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.max(timeoutMs, this.o.timeoutMs));
    timer.unref();
    // A download's long timeout covers reading its body; the answer itself comes within the usual time.
    const answer = timeoutMs > this.o.timeoutMs ? setTimeout(() => ctrl.abort(), this.o.timeoutMs) : null;
    answer?.unref();
    // A cancelled import also stops the request (and, through the same signal, the body being read).
    if (signal?.aborted) ctrl.abort();
    else signal?.addEventListener("abort", () => ctrl.abort(), { once: true });
    try {
      const res = await this.fetchFollowing(url, ctrl.signal, extra);
      if (res.status === 404)
        throw new GeofabrikError(`${serverName(url, this.o.baseUrl)} answered 404`, 404);
      if (!res.ok || !res.body)
        throw new GeofabrikError(`${serverName(url, this.o.baseUrl)} answered ${res.status}`, 502);
      return res;
    } catch (e) {
      if (e instanceof GeofabrikError) throw e;
      if (signal?.aborted) throw new GeofabrikError("Download cancelled", 499);
      // The connection could not be made at all: the server's network, not Geofabrik (Syria test: the app's
      // container was refused while the host reached Geofabrik).
      const code = ctrl.signal.aborted ? null : unreachableCode(e);
      if (code && !url.startsWith(`${this.o.baseUrl}/`))
        throw new NoConnection(`${new URL(url).host} cannot be reached from this server (${code})`, 503);
      if (code)
        throw new NoConnection(
          `Geofabrik (${new URL(url).host}) cannot be reached from this server (${code}). Check the server's ` +
            "network: a container may have no route to the internet although its host has one. An area of up to " +
            "400 km² is read from Overpass instead.",
          503,
        );
      const who = serverName(url, this.o.baseUrl);
      if (ctrl.signal.aborted) throw new GeofabrikError(`${who} did not answer in time`, 504);
      throw new NoConnection(`${who} is unreachable: ${reason(e)}`, 502);
    } finally {
      if (answer) clearTimeout(answer);
      // The body of a download is read after `get` returns; keep the timer for small requests only.
      if (timeoutMs <= 120_000) clearTimeout(timer);
    }
  }
}
