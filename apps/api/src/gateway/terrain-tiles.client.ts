import { inflateSync } from "node:zlib";
import { z } from "zod";
import type { DemWindow } from "./copernicus-dem.client";
import { Lru } from "./lru";
import { TryAgain, withRetries } from "./retry";
import { USER_AGENT } from "./user-agent";

/**
 * Terrain Tiles on AWS (Mapzen/Tilezen, registry.opendata.aws/terrain-tiles): the second source of heights,
 * asked when the Copernicus GLO-30 bucket cannot be read and before Open-Elevation. The heights come as
 * "Terrarium" PNG tiles in the web map's tile grid (256 × 256 pixels, red × 256 + green + blue / 256 − 32768
 * metres). Tiles are read at zoom 12, about 38 m a pixel at the equator and 31 m at 35°, close to the SRTM and
 * national grids they are made from. Same outbound rules as the other clients: https only, identifying
 * User-Agent, timeouts, size limits, retries with backoff on 429/5xx and timeouts; tiles are kept in a small LRU
 * cache. `MOBSIMLAB_TERRAIN_TILES_URL` sets another server with the same layout; `MOBSIMLAB_TERRAIN_TILES=off`
 * turns the source off.
 */

export const DEFAULT_TERRAIN_TILES_URL = "https://elevation-tiles-prod.s3.amazonaws.com/terrarium";
/** Zoom level the tiles are read at. */
export const TERRAIN_TILES_ZOOM = 12;
/** Heights below this are sea floor (the tiles carry bathymetry), not land: no data, like GLO-30 over sea. */
const SEA_FLOOR_M = -500;
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
const TILE_PX = 256;
/** Largest PNG accepted for one tile. */
const MAX_PNG_BYTES = 2 * 1024 * 1024;

/** Where the heights come from, shown next to results that use them (C-09). */
export const TERRAIN_TILES_SOURCE = {
  id: "terrain_tiles",
  name: "Terrain Tiles on AWS",
  kind: "DEM",
  note: "Fallback used because the Copernicus DEM could not be read. Terrain Tiles combine SRTM, GMTED, ETOPO1 and national elevation models; most places outside the US and Europe come from SRTM.",
  resolutionM: 30,
  verticalAccuracyM: 16,
  verticalAccuracyNote: "SRTM absolute vertical accuracy is specified as 16 m (90 % linear error).",
  url: "https://registry.opendata.aws/terrain-tiles/",
  licence:
    "Terrain Tiles by Mapzen (Linux Foundation); sources and their attributions: https://github.com/tilezen/joerd/blob/master/docs/attribution.md",
} as const;

export class TerrainTilesError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface TerrainTilesOptions {
  endpoint: string;
  zoom: number;
  timeoutMs: number;
  backoffMs: number[];
  tileCacheSize: number;
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

/** Purpose: the source's settings from the environment; null when it is off. */
export function terrainTilesSettings(
  env: NodeJS.ProcessEnv = process.env,
): Partial<TerrainTilesOptions> | null {
  if ((env.MOBSIMLAB_TERRAIN_TILES ?? "on") === "off") return null;
  const endpoint = env.MOBSIMLAB_TERRAIN_TILES_URL
    ? z
        .url({ protocol: /^https$/ })
        .parse(env.MOBSIMLAB_TERRAIN_TILES_URL)
        .replace(/\/+$/, "")
    : DEFAULT_TERRAIN_TILES_URL;
  return { endpoint };
}

/** Purpose: the web map tile and pixel position (fractional, pixel centres at .5) of a point at a zoom. */
export function tilePixel(lon: number, lat: number, zoom: number): { x: number; y: number } {
  const n = 2 ** zoom * TILE_PX;
  const rad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n,
  };
}

/**
 * Purpose: decode a Terrarium PNG (8-bit RGB or RGBA, not interlaced) into heights in metres, row by row.
 * Throws TerrainTilesError when the bytes are not such a PNG.
 */
export function decodeTerrarium(png: Uint8Array): Float32Array {
  const bad = (why: string) => new TerrainTilesError(`Terrain tile is not readable: ${why}`, 502);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.length < 33 || sig.some((b, i) => png[i] !== b)) throw bad("not a PNG");
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 8 <= png.length;) {
    const len = dv.getUint32(at);
    const type = String.fromCharCode(png[at + 4]!, png[at + 5]!, png[at + 6]!, png[at + 7]!);
    const data = png.subarray(at + 8, at + 8 + len);
    if (data.length < len) throw bad("truncated");
    if (type === "IHDR") {
      width = dv.getUint32(at + 8);
      height = dv.getUint32(at + 12);
      const depth = png[at + 16];
      const colour = png[at + 17];
      if (depth !== 8 || (colour !== 2 && colour !== 6) || png[at + 20] !== 0)
        throw bad("not an 8-bit RGB image");
      channels = colour === 2 ? 3 : 4;
      if (width < 1 || height < 1 || width * height > 1024 * 1024) throw bad("unexpected size");
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    at += 12 + len;
  }
  if (!channels || !idat.length) throw bad("no image data");
  const stride = width * channels;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat), { maxOutputLength: (stride + 1) * height });
  } catch {
    throw bad("damaged image data");
  }
  if (raw.length < (stride + 1) * height) throw bad("truncated image data");
  const px = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const o = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? px[o + i - channels]! : 0;
      const b = y > 0 ? px[o - stride + i]! : 0;
      const c = i >= channels && y > 0 ? px[o - stride + i - channels]! : 0;
      let pred = 0;
      if (filter === 1) pred = a;
      else if (filter === 2) pred = b;
      else if (filter === 3) pred = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw bad(`unknown filter ${filter}`);
      px[o + i] = (line[i]! + pred) & 0xff;
    }
  }
  const out = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = px[i * channels]!;
    const g = px[i * channels + 1]!;
    const b = px[i * channels + 2]!;
    out[i] = r * 256 + g + b / 256 - 32768;
  }
  return out;
}

/** Purpose: the four pixels around a position (pixel centres at .5): north-west, north-east, south-west, south-east. */
function corners(x: number, y: number): [number, number][] {
  const x0 = Math.floor(x - 0.5);
  const y0 = Math.floor(y - 0.5);
  return [
    [x0, y0],
    [x0 + 1, y0],
    [x0, y0 + 1],
    [x0 + 1, y0 + 1],
  ];
}

export class TerrainTilesClient {
  private readonly o: TerrainTilesOptions;
  private readonly tiles: Lru<string, Promise<Float32Array | null>>;

  constructor(options: Partial<TerrainTilesOptions> = {}) {
    this.o = {
      endpoint: DEFAULT_TERRAIN_TILES_URL,
      zoom: TERRAIN_TILES_ZOOM,
      timeoutMs: 30_000,
      backoffMs: [1_000, 3_000],
      tileCacheSize: 64,
      fetchImpl: (...a) => fetch(...a),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ...options,
    };
    this.tiles = new Lru(this.o.tileCacheSize);
  }

  /**
   * Purpose: heights at points, in order, interpolated bilinearly between the four nearest pixels; null over the
   * sea floor and where no tile exists. Side effects: one request per tile not yet cached.
   */
  async elevations(points: [number, number][]): Promise<Array<number | null>> {
    const out: Array<number | null> = [];
    for (const [lon, lat] of points) {
      if (!(Math.abs(lat) < 85) || !(Math.abs(lon) <= 180)) {
        out.push(null);
        continue;
      }
      const { x, y } = tilePixel(lon, lat, this.o.zoom);
      const need = new Map<string, Float32Array | null>();
      for (const [px, py] of corners(x, y)) {
        const k = this.tileOf(px, py);
        if (k && !need.has(k.key)) need.set(k.key, await this.tile(k.col, k.row));
      }
      out.push(this.sample(x, y, need));
    }
    return out;
  }

  /**
   * Purpose: heights over a box on a regular grid of `step` degrees (1 arc second by default, the GLO-30 grid
   * outside high latitudes), for an elevation import when GLO-30 cannot be read. Output: the window row by row
   * from the north-west, NaN where there is no data; null when the box is empty. Side effects: one request per
   * tile the box touches.
   */
  async window(box: [number, number, number, number], step = 1 / 3600): Promise<DemWindow | null> {
    const [w, s, e, n] = box;
    const width = Math.round((e - w) / step);
    const height = Math.round((n - s) / step);
    if (!(width > 0 && height > 0)) return null;
    const originLon = w + step / 2;
    const originLat = n - step / 2;
    // Every tile the box touches, read once, one at a time.
    const nw = tilePixel(w, Math.min(n, 85), this.o.zoom);
    const se = tilePixel(e, Math.max(s, -85), this.o.zoom);
    const tiles = new Map<string, Float32Array | null>();
    for (let row = Math.floor((nw.y - 1) / TILE_PX); row <= Math.floor((se.y + 1) / TILE_PX); row++)
      for (let col = Math.floor((nw.x - 1) / TILE_PX); col <= Math.floor((se.x + 1) / TILE_PX); col++) {
        const k = this.tileOf(col * TILE_PX, row * TILE_PX);
        if (k && !tiles.has(k.key)) tiles.set(k.key, await this.tile(k.col, k.row));
      }
    const values = new Float32Array(width * height).fill(Number.NaN);
    for (let r = 0; r < height; r++) {
      const lat = originLat - r * step;
      if (!(Math.abs(lat) < 85)) continue;
      for (let c = 0; c < width; c++) {
        const { x, y } = tilePixel(originLon + c * step, lat, this.o.zoom);
        const v = this.sample(x, y, tiles);
        if (v !== null) values[r * width + c] = v;
      }
    }
    return { width, height, originLon, originLat, stepLon: step, stepLat: step, values };
  }

  /** Purpose: the tile holding a pixel of the zoom's whole-world grid, or null outside it. */
  private tileOf(px: number, py: number): { col: number; row: number; key: string } | null {
    const n = 2 ** this.o.zoom;
    const col = ((Math.floor(px / TILE_PX) % n) + n) % n;
    const row = Math.floor(py / TILE_PX);
    if (row < 0 || row >= n) return null;
    return { col, row, key: `${col}/${row}` };
  }

  /** Purpose: the bilinear height at a pixel position from tiles already read; null without data. */
  private sample(x: number, y: number, tiles: Map<string, Float32Array | null>): number | null {
    const fx = x - 0.5;
    const fy = y - 0.5;
    const tx = fx - Math.floor(fx);
    const ty = fy - Math.floor(fy);
    const ws = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
    let sum = 0;
    let wsum = 0;
    corners(x, y).forEach(([px, py], i) => {
      const k = this.tileOf(px, py);
      const tile = k ? tiles.get(k.key) : null;
      if (!tile || !(ws[i]! > 0)) return;
      const v =
        tile[(((py % TILE_PX) + TILE_PX) % TILE_PX) * TILE_PX + (((px % TILE_PX) + TILE_PX) % TILE_PX)]!;
      if (Number.isFinite(v) && v > SEA_FLOOR_M) {
        sum += v * ws[i]!;
        wsum += ws[i]!;
      }
    });
    return wsum > 0 ? Math.round((sum / wsum) * 100) / 100 : null;
  }

  private tile(x: number, y: number): Promise<Float32Array | null> {
    const key = `${x}/${y}`;
    let p = this.tiles.get(key);
    if (!p) {
      p = this.fetchTile(x, y);
      p.catch(() => this.tiles.delete(key));
      this.tiles.set(key, p);
    }
    return p;
  }

  private async fetchTile(x: number, y: number): Promise<Float32Array | null> {
    const url = `${this.o.endpoint}/${this.o.zoom}/${x}/${y}.png`;
    return withRetries(this.o, async () => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs);
      try {
        const res = await this.o.fetchImpl(url, {
          headers: { "User-Agent": USER_AGENT },
          signal: ctrl.signal,
          redirect: "error",
        });
        if (res.status === 404) return null;
        if (RETRY_STATUS.has(res.status))
          throw new TryAgain(new TerrainTilesError(`Terrain Tiles answered ${res.status}`, 502));
        if (!res.ok) throw new TerrainTilesError(`Terrain Tiles answered ${res.status}`, 502);
        if (Number(res.headers.get("content-length") ?? 0) > MAX_PNG_BYTES)
          throw new TerrainTilesError("Terrain tile too large", 502);
        const body = new Uint8Array(await res.arrayBuffer());
        if (body.byteLength > MAX_PNG_BYTES) throw new TerrainTilesError("Terrain tile too large", 502);
        return decodeTerrarium(body);
      } catch (e) {
        if (e instanceof TerrainTilesError || e instanceof TryAgain) throw e;
        throw new TryAgain(
          ctrl.signal.aborted
            ? new TerrainTilesError("Terrain Tiles did not answer in time", 504)
            : new TerrainTilesError(e instanceof Error ? e.message : String(e), 502),
        );
      } finally {
        clearTimeout(timer);
      }
    });
  }
}
