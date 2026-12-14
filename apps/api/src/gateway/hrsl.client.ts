import { z } from "zod";
import { type GeoTiff, GeoTiffError, openGeoTiff } from "../population/geotiff";
import { Lru } from "./lru";
import { TryAgain, withRetries } from "./retry";
import { USER_AGENT } from "./user-agent";

/**
 * Meta's High Resolution Population Density Maps (Data for Good at Meta and CIESIN, on the AWS Registry of Open
 * Data): the third source of people counts for the noise map, asked when neither WorldPop nor GHSL can give
 * them. The grid has 1 arc-second cells (about 30 m) over more than 160 countries, published as Cloud Optimized
 * GeoTIFFs listed in one GDAL virtual raster (`hrsl_general-latest.vrt`). Only the byte ranges an area needs are
 * read, so nothing is downloaded whole. Same outbound rules as the other clients: https only, identifying
 * User-Agent, timeouts, size limits, retries with backoff on 429/5xx and timeouts. `MOBSIMLAB_HRSL_URL` sets
 * another server with the same layout; `MOBSIMLAB_HRSL=off` turns the source off.
 */

export const DEFAULT_HRSL_URL = "https://dataforgood-fb-data.s3.amazonaws.com/hrsl-cogs/hrsl_general";
const INDEX_NAME = "hrsl_general-latest.vrt";
const INDEX_MAX_BYTES = 4 * 1024 * 1024;
const INDEX_MAX_AGE_MS = 24 * 3600 * 1000;
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
/** Reads are made in blocks of this size, so a file's directory is fetched in a few requests. */
const BLOCK = 64 * 1024;
/** Largest single read (one compressed internal tile). */
const MAX_READ = 16 * 1024 * 1024;

/** Where the people counts come from, shown next to them (C-09). */
export const HRSL_SOURCE = {
  id: "hrsl",
  name: "Meta High Resolution Population Density Maps",
  dataset:
    "High Resolution Settlement Layer, general population, 1 arc second (about 30 m), Data for Good at Meta and CIESIN",
  url: "https://registry.opendata.aws/dataforgood-fb-hrsl/",
  licence: "Data for Good at Meta and CIESIN; CC BY 4.0",
  citation:
    "Facebook Connectivity Lab and Center for International Earth Science Information Network (CIESIN), Columbia University. High Resolution Settlement Layer (HRSL). Source imagery for HRSL © DigitalGlobe.",
} as const;

export class HrslError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface HrslOptions {
  base: string;
  timeoutMs: number;
  backoffMs: number[];
  /** Files whose directory is kept open. */
  fileCacheSize: number;
  /** Blocks of bytes kept. */
  blockCacheSize: number;
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

/** Purpose: the source's settings from the environment; null when it is off. */
export function hrslSettings(env: NodeJS.ProcessEnv = process.env): Partial<HrslOptions> | null {
  if ((env.MOBSIMLAB_HRSL ?? "on") === "off") return null;
  const base = env.MOBSIMLAB_HRSL_URL
    ? z
        .url({ protocol: /^https$/ })
        .parse(env.MOBSIMLAB_HRSL_URL)
        .replace(/\/+$/, "")
    : DEFAULT_HRSL_URL;
  return { base };
}

/** One file of the virtual raster and where it sits in the whole grid (pixels). */
export interface HrslPiece {
  file: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The whole grid: pixel corner to degrees, and its files. */
export interface HrslIndex {
  /** `[west, cell width, 0, north, 0, −cell height]`, as GDAL writes it. */
  transform: [number, number, number, number, number, number];
  pieces: HrslPiece[];
}

/**
 * Purpose: read the virtual raster's georeference and the files it is made of.
 * Throws HrslError when the text is not such a raster.
 */
export function parseVrt(xml: string): HrslIndex {
  const gt = /<GeoTransform>([^<]+)<\/GeoTransform>/
    .exec(xml)?.[1]
    ?.split(",")
    .map((v) => Number(v.trim()));
  if (
    !gt ||
    gt.length !== 6 ||
    gt.some((v) => !Number.isFinite(v)) ||
    gt[2] !== 0 ||
    gt[4] !== 0 ||
    !(gt[5]! < 0)
  )
    throw new HrslError("The HRSL index has no north-up georeference", 502);
  const pieces: HrslPiece[] = [];
  for (const m of xml.matchAll(/<(?:Complex|Simple)Source>([\s\S]*?)<\/(?:Complex|Simple)Source>/g)) {
    const body = m[1]!;
    const file = /<SourceFilename[^>]*>([^<]+)<\/SourceFilename>/.exec(body)?.[1]?.trim();
    const dst = /<DstRect\s+xOff="(\d+)"\s+yOff="(\d+)"\s+xSize="(\d+)"\s+ySize="(\d+)"/.exec(body);
    const src = /<SrcRect\s+xOff="(\d+)"\s+yOff="(\d+)"\s+xSize="(\d+)"\s+ySize="(\d+)"/.exec(body);
    // Files the index places 1:1 from their own top-left corner; nothing else is read.
    if (!file || !dst || !src || !/^[A-Za-z0-9_./-]+\.tif$/.test(file) || file.includes("..")) continue;
    if (src[1] !== "0" || src[2] !== "0" || src[3] !== dst[3] || src[4] !== dst[4]) continue;
    pieces.push({
      file,
      x: Number(dst[1]),
      y: Number(dst[2]),
      width: Number(dst[3]),
      height: Number(dst[4]),
    });
  }
  if (!pieces.length) throw new HrslError("The HRSL index lists no files", 502);
  return { transform: gt as HrslIndex["transform"], pieces };
}

/** A grid cell with people: its box in degrees and the people in it. */
export type HrslSink = (west: number, south: number, east: number, north: number, people: number) => void;

export class HrslClient {
  private readonly o: HrslOptions;
  private index: { at: number; p: Promise<HrslIndex> } | null = null;
  private readonly files: Lru<string, Promise<GeoTiff>>;
  private readonly blocks: Lru<string, Promise<Uint8Array>>;

  constructor(options: Partial<HrslOptions> = {}) {
    this.o = {
      base: DEFAULT_HRSL_URL,
      timeoutMs: 30_000,
      backoffMs: [1_000, 3_000],
      fileCacheSize: 16,
      blockCacheSize: 256,
      fetchImpl: (...a) => fetch(...a),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ...options,
    };
    this.files = new Lru(this.o.fileCacheSize);
    this.blocks = new Lru(this.o.blockCacheSize);
  }

  /**
   * Purpose: every cell with people in a box `[west, south, east, north]`, passed to `sink`.
   * Output: how many of the grid's files the box touched. Side effects: range requests for the index, the
   * directories of those files and the internal tiles the box falls in.
   */
  async read(bbox: [number, number, number, number], sink: HrslSink): Promise<{ files: number }> {
    const idx = await this.loadIndex();
    const [x0, dx, , y0, , dy] = idx.transform;
    const cx0 = Math.floor((bbox[0] - x0) / dx);
    const cx1 = Math.ceil((bbox[2] - x0) / dx);
    const cy0 = Math.floor((bbox[3] - y0) / dy);
    const cy1 = Math.ceil((bbox[1] - y0) / dy);
    // Where files overlap, the later one in the index wins, as GDAL reads the raster.
    const w = Math.max(0, cx1 - cx0);
    const h = Math.max(0, cy1 - cy0);
    const grid = new Float64Array(w * h).fill(Number.NaN);
    let files = 0;
    for (const p of idx.pieces) {
      const xa = Math.max(cx0, p.x);
      const xb = Math.min(cx1, p.x + p.width);
      const ya = Math.max(cy0, p.y);
      const yb = Math.min(cy1, p.y + p.height);
      if (xa >= xb || ya >= yb) continue;
      files++;
      const g = await this.file(p.file);
      if (g.width !== p.width || g.height !== p.height)
        throw new HrslError(`The HRSL file ${p.file} is not the size its index gives`, 502);
      const vals = await g.window(xa - p.x, ya - p.y, xb - p.x, yb - p.y);
      const pw = xb - xa;
      for (let y = ya; y < yb; y++)
        for (let x = xa; x < xb; x++) {
          const v = vals[(y - ya) * pw + (x - xa)]!;
          if (!Number.isNaN(v)) grid[(y - cy0) * w + (x - cx0)] = v;
        }
    }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = grid[y * w + x]!;
        if (!(v > 0)) continue;
        const gx = cx0 + x;
        const gy = cy0 + y;
        sink(x0 + gx * dx, y0 + (gy + 1) * dy, x0 + (gx + 1) * dx, y0 + gy * dy, v);
      }
    return { files };
  }

  private loadIndex(): Promise<HrslIndex> {
    if (this.index && Date.now() - this.index.at < INDEX_MAX_AGE_MS) return this.index.p;
    const p = (async () => {
      const body = await this.get(`${this.o.base}/${INDEX_NAME}`);
      if (body.byteLength > INDEX_MAX_BYTES) throw new HrslError("The HRSL index is too large", 502);
      return parseVrt(new TextDecoder().decode(body));
    })();
    p.catch(() => (this.index = null));
    this.index = { at: Date.now(), p };
    return p;
  }

  private file(name: string): Promise<GeoTiff> {
    let p = this.files.get(name);
    if (!p) {
      p = openGeoTiff((offset, len) => this.bytes(name, offset, len)).catch((e) => {
        if (e instanceof GeoTiffError)
          throw new HrslError(`The HRSL file ${name} cannot be read: ${e.message}`, 502);
        throw e;
      });
      p.catch(() => this.files.delete(name));
      this.files.set(name, p);
    }
    return p;
  }

  /** Purpose: bytes [offset, offset + len) of a file: small reads through cached blocks, large ones directly. */
  private async bytes(name: string, offset: number, len: number): Promise<Uint8Array> {
    if (len > MAX_READ) throw new HrslError("HRSL read too large", 502);
    const url = `${this.o.base}/${name}`;
    if (len > 4 * BLOCK) return this.range(url, offset, len);
    const first = Math.floor(offset / BLOCK);
    const last = Math.floor((offset + len - 1) / BLOCK);
    const parts: Uint8Array[] = [];
    for (let b = first; b <= last; b++) {
      const key = `${name}#${b}`;
      let p = this.blocks.get(key);
      if (!p) {
        p = this.range(url, b * BLOCK, BLOCK, true);
        p.catch(() => this.blocks.delete(key));
        this.blocks.set(key, p);
      }
      parts.push(await p);
    }
    const all = parts.length === 1 ? parts[0]! : Buffer.concat(parts);
    const at = offset - first * BLOCK;
    if (all.byteLength < at + len) throw new GeoTiffError("The file is truncated");
    return all.subarray(at, at + len);
  }

  /** Purpose: GET a byte range; `short` accepts fewer bytes at the end of the file. */
  private range(url: string, from: number, len: number, short = false): Promise<Uint8Array> {
    return withRetries(this.o, async () => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs);
      try {
        const res = await this.o.fetchImpl(url, {
          headers: { "User-Agent": USER_AGENT, Range: `bytes=${from}-${from + len - 1}` },
          signal: ctrl.signal,
          redirect: "error",
        });
        if (RETRY_STATUS.has(res.status))
          throw new TryAgain(new HrslError(`HRSL server answered ${res.status}`, 502));
        if (res.status === 416 && short) return new Uint8Array(0);
        if (res.status !== 206) throw new HrslError(`HRSL server answered ${res.status}`, 502);
        const body = new Uint8Array(await res.arrayBuffer());
        if (body.byteLength > len) throw new HrslError("HRSL server ignored the byte range", 502);
        if (body.byteLength < len && !short) throw new HrslError("HRSL server sent too few bytes", 502);
        return body;
      } catch (e) {
        if (e instanceof HrslError || e instanceof TryAgain) throw e;
        throw new TryAgain(
          ctrl.signal.aborted
            ? new HrslError("HRSL server did not answer in time", 504)
            : new HrslError(e instanceof Error ? e.message : String(e), 502),
        );
      } finally {
        clearTimeout(timer);
      }
    });
  }

  private get(url: string): Promise<Uint8Array> {
    return withRetries(this.o, async () => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs);
      try {
        const res = await this.o.fetchImpl(url, {
          headers: { "User-Agent": USER_AGENT },
          signal: ctrl.signal,
          redirect: "error",
        });
        if (RETRY_STATUS.has(res.status))
          throw new TryAgain(new HrslError(`HRSL server answered ${res.status}`, 502));
        if (!res.ok) throw new HrslError(`HRSL server answered ${res.status}`, 502);
        if (Number(res.headers.get("content-length") ?? 0) > INDEX_MAX_BYTES)
          throw new HrslError("The HRSL index is too large", 502);
        return new Uint8Array(await res.arrayBuffer());
      } catch (e) {
        if (e instanceof HrslError || e instanceof TryAgain) throw e;
        throw new TryAgain(
          ctrl.signal.aborted
            ? new HrslError("HRSL server did not answer in time", 504)
            : new HrslError(e instanceof Error ? e.message : String(e), 502),
        );
      } finally {
        clearTimeout(timer);
      }
    });
  }
}
