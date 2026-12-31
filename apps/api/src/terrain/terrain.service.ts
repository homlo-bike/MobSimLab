import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { ProjectDataCache } from "../projects/data-cache";
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  Optional,
} from "@nestjs/common";
import { CopernicusDemClient, DemError, TERRAIN_SOURCE, cellName } from "../gateway/copernicus-dem.client";
import { OPEN_ELEVATION_SOURCE, OpenElevationClient } from "../gateway/open-elevation.client";
import { TERRAIN_TILES_SOURCE, TerrainTilesClient } from "../gateway/terrain-tiles.client";
import { OverpassClient } from "../gateway/overpass.client";
import { type DemTile, decodeValues, encodeValues, sample, tileBounds } from "../geodata/dem-tiles";
import { GeodataReader } from "../geodata/geodata-reader";
import type { HeightCursor } from "../geodata/shared-data";
import { type BuildingCrossing, buildingQuery, crossings } from "./buildings";

/** Where the heights come from, shown next to every result that uses them (06-gis §4, C-09). */
export const BUILDING_SOURCE = {
  name: "OpenStreetMap buildings",
  note: "Heights from height, else building:levels × 3 m + 2 m roof; buildings without either are assumed 10 m and marked estimated.",
  licence: "© OpenStreetMap contributors, ODbL 1.0",
  url: "https://www.openstreetmap.org/copyright",
} as const;

/** Where the heights come from (moved to the GLO-30 client so the import can record it too). */
export { TERRAIN_SOURCE };

export const MAX_SAMPLES = 20_000;
/** Points read live from the GLO-30 bucket at once (TerrainService `liveHeights`). */
const LIVE_BATCH = 500;
/**
 * Height requests worked on at once for the whole server. Each holds several MB of keys, rows and heights while
 * it is worked on, and a page asks for the terrain of a whole railway at once: about 50 requests of 20,000
 * points for Syria N1, which filled the API's heap (alpha retest, 10 Dec).
 */
export const HEIGHTS_AT_ONCE = 8;
/**
 * Rail engine terrain tiles whose heights are kept in memory between the agents' railway changes, over every
 * project (1,089 heights, about 9 KB, each: about 105 MB in all). Syria's 950 km railway needed about 1,600 on
 * 7 Dec; its drawing was ten times as large on 29 Dec, about 9,000 tiles, more than the 4,000 kept then, so each
 * change pushed out the tiles the next one needed and read all their heights again (`tileHeights`).
 */
export const MAX_KEPT_TILES = 12_000;

/** Runs at most `max` tasks at once; the others start in the order they came as earlier ones end. */
export class Turns {
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly max: number) {}

  /** Purpose: run `task` once a turn is free. Output: what it returns. */
  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.running < this.max) this.running++;
    else await new Promise<void>((go) => this.waiting.push(go));
    try {
      return await task();
    } finally {
      // The turn passes straight to the next one waiting, so `running` stays as it is.
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
/** Building lookups cost an Overpass request per line; keep them to lines a cable car could have. */
export const MAX_BUILDING_LINES = 50;
export const MAX_BUILDING_LINE_M = 20_000;
const EARTH_RADIUS_M = 6_371_008.8;

export type LonLat = [number, number];

export interface ProfileSample {
  distM: number;
  lon: number;
  lat: number;
  /** Null where the DEM has no data (open sea, outside coverage). */
  elevationM: number | null;
}

/** Purpose: great-circle distance between two points in metres. */
export function distanceM(a: LonLat, b: LonLat): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Purpose: points along a line every `spacingM` metres, plus every vertex (06-gis §4).
 * Output: positions with their distance from the start; consecutive duplicates are dropped.
 */
export function samplePositions(
  line: LonLat[],
  spacingM: number,
): Array<{ distM: number; lon: number; lat: number }> {
  const out: Array<{ distM: number; lon: number; lat: number }> = [];
  if (line.length === 0) return out;
  const push = (distM: number, lon: number, lat: number) => {
    const last = out[out.length - 1];
    if (last && distM - last.distM < 1e-6) return;
    out.push({ distM: Math.round(distM * 100) / 100, lon, lat });
  };
  push(0, line[0]![0], line[0]![1]);
  let start = 0;
  let next = spacingM;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const len = distanceM(a, b);
    while (next < start + len - 1e-6) {
      const t = (next - start) / len;
      push(next, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
      next += spacingM;
    }
    start += len;
    push(start, b[0], b[1]);
  }
  return out;
}

/** A Source record of heights (GLO-30, the planner's own grid, Open-Elevation), as answers carry it. */
export type HeightSource = Record<string, unknown> & { verticalAccuracyM?: number };

/** Heights at points, and every source that gave one of them. */
export interface Heights {
  values: Array<number | null>;
  sources: HeightSource[];
  /** How many heights were read live because neither the project's import nor its cache held them. */
  live?: number;
}

/** A rail engine terrain tile asked for by its key ("x/y"), with its points when they are to be read. */
export interface TileAsk {
  key: string;
  points?: LonLat[];
}

/** Purpose: the cache key of a point: lon,lat to 5 decimals (about a metre). */
const heightKey = (p: LonLat) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;

/** Size of the tiles live heights are kept in, in units of 1e-5 degree: 0.01° (about 1 km). */
const HEIGHT_TILE_UNITS = 1000;
/**
 * Most heights a kept tile holds; heights beyond are read live each time. A rail engine terrain tile, the densest
 * use, is 1,089 points of the same 0.01°, so a tile normally holds one or two thousand; the cap keeps a tile that
 * points were asked for without end from making every later write of it slow.
 */
export const MAX_TILE_HEIGHTS = 20_000;

/**
 * Purpose: the cache key of the tile a point's height is kept in ("t:" and its south-west corner counted in
 * 0.01° tiles), worked out from the point's own key, so two points with the same key are always in the same tile.
 */
export const heightTileKey = (p: LonLat) => {
  const [lon, lat] = heightKey(p).split(",");
  // A 5-decimal number times 1e5 rounds to its exact whole number of units.
  const cell = (s: string) => Math.floor(Math.round(Number(s) * 1e5) / HEIGHT_TILE_UNITS);
  return `t:${cell(lon!)},${cell(lat!)}`;
};

/** Purpose: a kept tile's heights by point key (a JSON object of heights, null where there is no data). */
function parseHeightTile(body: string): Map<string, number | null> {
  const out = new Map<string, number | null>();
  try {
    const o = JSON.parse(body) as Record<string, unknown>;
    for (const [k, v] of Object.entries(o))
      if (v === null || (typeof v === "number" && Number.isFinite(v))) out.set(k, v);
  } catch {
    // A tile that cannot be read is a miss: its heights are read live and kept again.
  }
  return out;
}

/**
 * Height grids kept per project outside its elevation import: the GLO-30 pixels of a 0.01° tile (about 1 km; 38 × 38
 * pixels of 1″ with the edge pixels around it, a few KB), read once and then shared by every tool. Each tool
 * asked for its own points before (the railway a 33 × 33 lattice per tile, walking 100 m cells, noise its grid,
 * the road run every street node), and each kept its own: 3.5 MB of points in the Syria project next to 4.9 MB of
 * imported grids (OpenStreetMap data plan, part 1e). A grid gives the same height at every point as reading
 * it live (the same pixels, interpolated the same way), so all tools see one ground.
 */
const GRID_PER_DEGREE = 100;
/** Grids read live from the GLO-30 bucket at once for one request. */
const GRIDS_AT_ONCE = 8;
/** Decoded grids kept in memory over every project (each about 6 KB). */
export const MAX_KEPT_GRIDS = 4_000;
/** Keys of a project's kept height tiles: the grids (`g:`) and the point tiles from before (`t:`). */
const HEIGHT_TILE_KEY = "^[gt]:-?[0-9]+,-?[0-9]+$";

/** Purpose: the 0.01° tile a point lies in, as whole numbers of 0.01° from 0° (west and south edges). */
const gridCell = (p: LonLat): [number, number] => [
  Math.floor(p[0] * GRID_PER_DEGREE),
  Math.floor(p[1] * GRID_PER_DEGREE),
];

/** Purpose: the cache key of the height grid a point is read from ("g:" and its tile, numbered as the `t:` tiles). */
export const heightGridKey = (p: LonLat) => {
  const [x, y] = gridCell(p);
  return `g:${x},${y}`;
};

/**
 * Purpose: the height at a point from its grid, interpolated as the live reader does. A point on the grid's edge
 * (the edge of a 1° cell, where the reader clamps too) is taken onto it, so rounding of the edge never misses it.
 */
function gridHeight(g: DemTile, p: LonLat): number | null {
  const [w, s, e, n] = tileBounds(g);
  return sample(g, Math.min(Math.max(p[0], w), e), Math.min(Math.max(p[1], s), n));
}

/** Purpose: whether a grid lies over the whole 0.01° tile of its key (within a hundredth of its pixel). */
function overTile(g: DemTile, key: string): boolean {
  const [w, s, e, n] = tileBounds(g);
  const [tw, ts, te, tn] = gridBox(key);
  const ex = g.stepLon / 100;
  const ey = g.stepLat / 100;
  return w <= tw + ex && s <= ts + ey && e >= te - ex && n >= tn - ey;
}

/** Purpose: a tile's `[west, south, east, north]` from its key (`g:x,y` or `t:x,y`). */
function gridBox(key: string): [number, number, number, number] {
  const [x, y] = key.slice(2).split(",").map(Number) as [number, number];
  return [x / GRID_PER_DEGREE, y / GRID_PER_DEGREE, (x + 1) / GRID_PER_DEGREE, (y + 1) / GRID_PER_DEGREE];
}

/** Purpose: a grid as kept: its pixels (float32, deflated, base64) and where they lie; `{}` where GLO-30 has no data. */
export function encodeGrid(g: DemTile | null): string {
  if (!g) return "{}";
  return JSON.stringify({
    w: g.width,
    h: g.height,
    lon: g.originLon,
    lat: g.originLat,
    dlon: g.stepLon,
    dlat: g.stepLat,
    z: encodeValues(g.values).toString("base64"),
  });
}

/** Purpose: a kept grid; null where GLO-30 has no data there; undefined when it cannot be read (read live again). */
export function decodeGrid(body: string): DemTile | null | undefined {
  try {
    const o = JSON.parse(body) as Record<string, unknown>;
    if (Object.keys(o).length === 0) return null;
    const n = (k: string) => (typeof o[k] === "number" && Number.isFinite(o[k]) ? (o[k] as number) : NaN);
    const [w, h] = [n("w"), n("h")];
    if (!(w >= 1 && h >= 1 && w * h <= 1_000_000) || typeof o.z !== "string") return undefined;
    const g = {
      width: w,
      height: h,
      originLon: n("lon"),
      originLat: n("lat"),
      stepLon: n("dlon"),
      stepLat: n("dlat"),
    };
    if (![g.originLon, g.originLat].every(Number.isFinite) || !(g.stepLon > 0) || !(g.stepLat > 0))
      return undefined;
    return { ...g, values: decodeValues(Buffer.from(o.z, "base64"), w, h) };
  } catch {
    return undefined;
  }
}

/**
 * Purpose: the source to show next to a result: the least accurate of those used (C-09 shows the accuracy
 * next to every gradient, so a mixed result shows the worst), else GLO-30.
 */
export function mainSource(sources: HeightSource[]): HeightSource {
  let best: HeightSource | null = null;
  for (const s of sources)
    if (!best || Number(s.verticalAccuracyM ?? 0) > Number(best.verticalAccuracyM ?? 0)) best = s;
  return best ?? TERRAIN_SOURCE;
}

/**
 * Heights kept a point at a time that one move takes into their tiles (`movePoints`). Small enough that each of
 * its statements stays well within the 20 s limit while the database is busy with other work (20,000 took 18 s
 * during an import on the Webtop, 23 Dec 2026).
 */
const MOVE_POINTS_BATCH = 5_000;
/** Longest one round of moving keeps starting new batches, ms; the next round starts a minute later. */
const MOVE_POINTS_BUDGET_MS = 5_000;
const MOVE_POINTS_AGAIN_MS = 60_000;
/** When a pass left points it could not move (a tile could not be written, or the store failed): again in an hour. */
const MOVE_POINTS_RETRY_MS = 60 * 60_000;

/**
 * Terrain heights for alignments: one shared source for the railway, cable car and other tools. With a project,
 * heights come first from the project's imported grids (the planner's own GeoTIFF, then GLO-30; ADR-0046); outside
 * them from the project's height grids (`heightGridKey`: GLO-30 pixels of a 0.01° tile, read live once and kept),
 * so every tool reads the same ground; when GLO-30 cannot be read, from Terrain Tiles on AWS, and when that cannot
 * be read either, from Open-Elevation (each fallback can be turned off; their heights are not kept).
 */
@Injectable()
export class TerrainService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly buildingCache = new Map<string, BuildingCrossing[]>();
  private readonly turns = new Turns(HEIGHTS_AT_ONCE);
  /** Heights of rail engine terrain tiles by project and tile, least recently used first (NaN: no data). */
  private readonly keptTiles = new Map<string, Float64Array>();
  /** The tile writes under way, by project: one at a time (`keepTiles`). */
  private readonly tileWrites = new Map<string, Promise<void>>();
  /** Tile writes run at once for the whole server: each holds a database connection. */
  private readonly writeTurns = new Turns(HEIGHTS_AT_ONCE);
  /** The next round of moving heights kept a point at a time into their tiles (`movePoints`). */
  private moveTimer: ReturnType<typeof setTimeout> | undefined;
  /** Where the walk through the projects is (`movePoints`): the project and the last key read in it. */
  private moveAt: HeightCursor = { project: null, key: null };
  /** Whether this pass through the projects left points it could not move. */
  private moveLeft = false;
  /** Decoded height grids by project and key, least recently used first (null: GLO-30 has no data there). */
  private readonly grids = new Map<string, DemTile | null>();
  /** The drops of kept tiles an import covers now, by project: one at a time (`dropCovered`). */
  private readonly drops = new Map<string, Promise<void>>();
  private readonly log = new Logger("terrain");

  constructor(
    private readonly dem: CopernicusDemClient,
    private readonly overpass: OverpassClient,
    @Optional() private readonly imported?: GeodataReader,
    @Optional() private readonly fallback?: OpenElevationClient,
    @Optional() private readonly kept?: ProjectDataCache,
    @Optional() private readonly tiles?: TerrainTilesClient,
    @Optional() @Inject(APP_CONFIG) private readonly config?: AppConfig,
  ) {
    // A new or removed elevation import changes the project's heights.
    imported?.onChange?.((projectId) => {
      for (const k of this.keptTiles.keys()) if (k.startsWith(`${projectId}\u0000`)) this.keptTiles.delete(k);
      for (const k of this.grids.keys()) if (k.startsWith(`${projectId}\u0000`)) this.grids.delete(k);
      if (!this.config?.jobsProcess) void this.dropCovered(projectId);
    });
  }

  /**
   * Purpose: start moving heights kept a point at a time into their tiles, a minute after the API starts (not in
   * the jobs process, which loads road runs' heights only).
   */
  onApplicationBootstrap(): void {
    if (this.kept && !this.config?.jobsProcess) this.scheduleMove(MOVE_POINTS_AGAIN_MS);
  }

  onModuleDestroy(): void {
    clearTimeout(this.moveTimer);
  }

  private scheduleMove(ms: number): void {
    clearTimeout(this.moveTimer);
    this.moveTimer = setTimeout(() => {
      void this.movePoints(MOVE_POINTS_BUDGET_MS).then(
        (r) => {
          if (r !== "done") this.scheduleMove(r === "more" ? MOVE_POINTS_AGAIN_MS : MOVE_POINTS_RETRY_MS);
        },
        (e: unknown) => {
          this.log.warn(
            `moving heights kept a point at a time into their tiles failed; trying again in an hour: ${String(e)}`,
          );
          this.scheduleMove(MOVE_POINTS_RETRY_MS);
        },
      );
    }, ms);
    this.moveTimer.unref?.();
  }

  /**
   * Purpose: move heights still kept a point at a time (one project.data_use row and one geo.shared_data row per
   * point, before #829) into the projects' tiles, a batch at a time until `budgetMs` has passed. #829 moved them
   * only when they were read again, so the 18.9 million rows on the Webtop (4.7 GB, writes up to 32 s, 23 Dec)
   * stayed. The projects are walked in ID order, one at a time, and each project's points in key order; points
   * that cannot be moved are stepped over, so they never hold up the rest. A point is forgotten once its tile holds it, or when its tile is
   * full (it is then read live, as any point beyond `MAX_TILE_HEIGHTS`); the copies nothing points at then go with
   * the hourly sweep. Output: "more" while the walk is under way, "done" after a pass that left nothing, "stuck"
   * after a pass that left points it could not move (tried again later). Throws when the store cannot be read.
   */
  async movePoints(budgetMs: number): Promise<"done" | "more" | "stuck"> {
    const kept = this.kept;
    if (!kept) return "done";
    const until = Date.now() + budgetMs;
    for (;;) {
      const batch = await kept.heightPoints(this.moveAt, MOVE_POINTS_BATCH);
      if (!batch) {
        // The end of a pass through the projects: the next pass starts from the first again.
        const left = this.moveLeft;
        this.moveAt = { project: null, key: null };
        this.moveLeft = false;
        return left ? "stuck" : "done";
      }
      const { projectId, points } = batch;
      if (points.length === 0) {
        // This project has no more: on to the next.
        this.moveAt = { project: projectId, key: null };
        if (Date.now() >= until) return "more";
        continue;
      }
      const added = new Map<string, Map<string, number | null>>();
      // Points whose kept height cannot be read: forgotten, and read live when asked for again.
      const gone: string[] = [];
      const tileOf = new Map<string, string>();
      for (const [key, body] of points) {
        const [lon, lat] = key.split(",").map(Number);
        const h = body === "" ? null : Number(body);
        if (!Number.isFinite(lon) || !Number.isFinite(lat) || (h !== null && !Number.isFinite(h))) {
          gone.push(key);
          continue;
        }
        const t = heightTileKey([lon!, lat!]);
        tileOf.set(key, t);
        let tile = added.get(t);
        if (!tile) added.set(t, (tile = new Map()));
        tile.set(key, h);
      }
      // A tile whose grid is kept already: its points are only forgotten (the grid is read before them).
      const grids = await kept.getOwn(
        projectId,
        "height",
        [...added.keys()].map((t) => `g:${t.slice(2)}`),
      );
      for (const [key, t] of tileOf)
        if (grids.has(`g:${t.slice(2)}`)) {
          gone.push(key);
          tileOf.delete(key);
          added.delete(t);
        }
      if (added.size) await this.keepTiles(projectId, added);
      // What the tiles hold now: a point is forgotten when its tile holds it or is full.
      const tiles = new Map(
        [...(await kept.getOwn(projectId, "height", [...added.keys()]))].map(([t, body]) => [
          t,
          parseHeightTile(body),
        ]),
      );
      for (const [key, t] of tileOf) {
        const tile = tiles.get(t);
        if (tile && (tile.has(key) || tile.size >= MAX_TILE_HEIGHTS)) gone.push(key);
      }
      if (gone.length) await kept.forget(projectId, "height", gone);
      // Some of this project's points could not be moved: they are tried again next pass.
      if (gone.length < points.length) this.moveLeft = true;
      // On from the last point read, past those moved (gone, but in the index until the table is vacuumed).
      this.moveAt = { project: projectId, key: points[points.length - 1]![0] };
      if (Date.now() >= until) return "more";
    }
  }

  /**
   * Purpose: buildings each line passes over, from the project's OpenStreetMap import when it holds the line,
   * else from Overpass. Side effects: one Overpass request per line not yet cached.
   */
  async buildings(lines: LonLat[][], projectId?: string): Promise<BuildingCrossing[][]> {
    if (lines.length > MAX_BUILDING_LINES)
      throw new RangeError(`Buildings for at most ${MAX_BUILDING_LINES} lines per request`);
    for (const l of lines) {
      let len = 0;
      for (let i = 1; i < l.length; i++) len += distanceM(l[i - 1]!, l[i]!);
      if (len > MAX_BUILDING_LINE_M)
        throw new RangeError(`Buildings only along lines up to ${MAX_BUILDING_LINE_M / 1000} km`);
    }
    const out: BuildingCrossing[][] = [];
    for (const l of lines) {
      if (l.length < 2) {
        out.push([]);
        continue;
      }
      if (projectId && this.imported) {
        const pad = 0.001;
        const box: [number, number, number, number] = [
          Math.min(...l.map((p) => p[0])) - pad,
          Math.min(...l.map((p) => p[1])) - pad,
          Math.max(...l.map((p) => p[0])) + pad,
          Math.max(...l.map((p) => p[1])) + pad,
        ];
        const json = await this.imported.buildings(projectId, box);
        if (json !== null) {
          out.push(crossings(l, json));
          continue;
        }
      }
      const key = JSON.stringify(l.map(([x, y]) => [x.toFixed(6), y.toFixed(6)]));
      let hit = this.buildingCache.get(key);
      if (!hit) {
        hit = crossings(l, await this.overpass.run(buildingQuery(l)));
        if (this.buildingCache.size >= 512)
          this.buildingCache.delete(this.buildingCache.keys().next().value!);
        this.buildingCache.set(key, hit);
      }
      out.push(hit);
    }
    return out;
  }

  /**
   * Purpose: heights at the given points, in order; null where no source has data. At most `HEIGHTS_AT_ONCE`
   * requests are worked on at once; the others wait their turn. The heights read live are kept once the turn is
   * given back, so a project's writes waiting on each other never hold up another project's heights.
   */
  async heights(points: LonLat[], projectId?: string): Promise<Heights> {
    const { heights, keep } = await this.turns.run(() => this.heightsNow(points, projectId));
    // Keeping never fails the request: heights not kept are read live again next time.
    if (keep) await keep().catch(() => {});
    return heights;
  }

  /**
   * Purpose: add heights to the project's kept tiles: one row a tile, not one a point (a row a point made 18 million
   * rows on the Webtop, and keeping one request's heights took 15 to 44 s, 22 Dec). Each tile is read and kept
   * whole with the new heights added in one transaction, one write of the project at a time, so two requests
   * adding to the same tile at once both keep theirs. The tiles are the project's own
   * (`ProjectDataCache.changeOwn`): never handed to another project, which would show it the points this one asked
   * for and could carry heights from an imported file, and replaced in place rather than copied. A tile holding
   * `MAX_TILE_HEIGHTS` takes no more. Used by `movePoints` only: heights read live are kept as grids now.
   */
  private keepTiles(projectId: string, added: Map<string, Map<string, number | null>>): Promise<void> {
    const kept = this.kept!;
    const run = async () => {
      await kept.changeOwn(projectId, "height", [...added.keys()], (now) =>
        [...added].flatMap(([t, heights]): [string, string][] => {
          const tile = now.has(t) ? parseHeightTile(now.get(t)!) : new Map<string, number | null>();
          let changed = !now.has(t);
          for (const [k, h] of heights) {
            if (tile.size >= MAX_TILE_HEIGHTS && !tile.has(k)) continue;
            if (tile.get(k) !== h) changed = true;
            tile.set(k, h);
          }
          // A tile nothing was added to is not written again.
          return changed ? [[t, JSON.stringify(Object.fromEntries(tile))]] : [];
        }),
      );
    };
    return this.writeInTurn(projectId, run);
  }

  /**
   * Purpose: run a write of the project's kept heights once the project's earlier writes from this process are
   * done, and a write turn is free: one write of a project at a time, so its waiting writes hold no database
   * connections. Output: what `run` gives.
   */
  private writeInTurn(projectId: string, run: () => Promise<void>): Promise<void> {
    const turn = () => this.writeTurns.run(run);
    const next = (this.tileWrites.get(projectId) ?? Promise.resolve()).then(turn, turn);
    const done = next.catch(() => {});
    this.tileWrites.set(projectId, done);
    void done.then(() => {
      if (this.tileWrites.get(projectId) === done) this.tileWrites.delete(projectId);
    });
    return next;
  }

  /** Purpose: `heights` once it is this request's turn, and what keeps the grids it read live, if any. */
  private async heightsNow(
    points: LonLat[],
    projectId?: string,
  ): Promise<{ heights: Heights; keep?: () => Promise<void> }> {
    const values: Array<number | null | undefined> = new Array(points.length).fill(undefined);
    const sources: HeightSource[] = [];
    const missing = () => values.flatMap((v, i) => (v === undefined ? [i] : []));
    if (projectId && this.imported) {
      const r = await this.imported.heights(projectId, points);
      r.values.forEach((v, i) => (values[i] = v));
      sources.push(...(r.sources as HeightSource[]));
    }
    // Outside the import: the project's height grids (`heightGridKey`), kept, else read live and kept. Only the
    // project's own copies are read: another project's are not taken (the GLO-30 file ranges they were read from
    // are, so nothing is downloaded twice).
    let live = 0;
    const read = new Map<string, DemTile | null>();
    let gloError: unknown;
    if (projectId && this.kept) {
      const want = missing();
      const grids = await this.keptGrids(projectId, [...new Set(want.map((i) => heightGridKey(points[i]!)))]);
      let found = false;
      for (const i of want) {
        const g = grids.get(heightGridKey(points[i]!));
        if (g === undefined) continue;
        values[i] = g ? gridHeight(g, points[i]!) : null;
        found = true;
      }
      // Heights kept a point at a time before the grids (point tiles, and points from before #829) are still read,
      // so a project that has them needs no network for them.
      if (await this.readPointTiles(projectId, points, values)) found = true;
      if (found) sources.push(TERRAIN_SOURCE);
      const left = missing();
      if (left.length) {
        const keys = [...new Set(left.map((i) => heightGridKey(points[i]!)))];
        const got = await this.liveGrids(keys);
        for (const [k, g] of got.grids) read.set(k, g);
        gloError = got.error;
        let any = false;
        for (const i of left) {
          const g = read.get(heightGridKey(points[i]!));
          if (g === undefined) continue;
          values[i] = g ? gridHeight(g, points[i]!) : null;
          live++;
          any = true;
        }
        if (any) sources.push(TERRAIN_SOURCE);
      }
    }
    const rest = missing();
    if (rest.length) {
      const { zs, source } = await this.liveWithFallbacks(
        rest.map((i) => points[i]!),
        gloError === undefined ? undefined : { error: gloError },
      );
      rest.forEach((i, k) => (values[i] = zs[k] ?? null));
      sources.push(source);
      live += rest.length;
    }
    const seen = new Set<string>();
    const heights: Heights = {
      live,
      values: values.map((v) => v ?? null),
      sources: sources.filter((s) => {
        const k = `${String(s.id ?? s.name)}|${String(s.retrievedAt ?? "")}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }),
    };
    return projectId && read.size ? { heights, keep: () => this.keepGrids(projectId, read) } : { heights };
  }

  /**
   * Purpose: the project's kept grids among `keys`, from memory, else from the store (then kept in memory).
   * Output: by key: the grid, or null where GLO-30 has no data; absent where none is kept or it cannot be read.
   */
  private async keptGrids(projectId: string, keys: string[]): Promise<Map<string, DemTile | null>> {
    const out = new Map<string, DemTile | null>();
    const ask: string[] = [];
    for (const k of keys) {
      const id = `${projectId}\u0000${k}`;
      const g = this.grids.get(id);
      if (g === undefined) ask.push(k);
      else {
        this.grids.delete(id);
        this.grids.set(id, g);
        out.set(k, g);
      }
    }
    if (ask.length)
      for (const [k, body] of await this.kept!.getOwn(projectId, "height", ask)) {
        const g = decodeGrid(body);
        // A grid that cannot be read or does not lie over its tile (a damaged project file) is read live again.
        if (g === undefined || (g && !overTile(g, k))) continue;
        out.set(k, g);
        this.remember(projectId, k, g);
      }
    return out;
  }

  /** Purpose: keep a decoded grid in memory, forgetting the least recently used beyond `MAX_KEPT_GRIDS`. */
  private remember(projectId: string, key: string, g: DemTile | null): void {
    this.grids.set(`${projectId}\u0000${key}`, g);
    for (const old of this.grids.keys()) {
      if (this.grids.size <= MAX_KEPT_GRIDS) break;
      this.grids.delete(old);
    }
  }

  /**
   * Purpose: fill `values` still undefined from the heights the project kept a point at a time before the grids:
   * its point tiles (`heightTileKey`), then single points. Output: whether any height was found. Nothing is
   * written: the grid read for the rest of the tile replaces them, and the points are moved in the background
   * (`movePoints`).
   */
  private async readPointTiles(
    projectId: string,
    points: LonLat[],
    values: Array<number | null | undefined>,
  ): Promise<boolean> {
    const want = values.flatMap((v, i) => (v === undefined ? [i] : []));
    if (!want.length) return false;
    let found = false;
    const tiles = new Map<string, Map<string, number | null>>();
    for (const [key, body] of await this.kept!.getOwn(projectId, "height", [
      ...new Set(want.map((i) => heightTileKey(points[i]!))),
    ]))
      tiles.set(key, parseHeightTile(body));
    const left: number[] = [];
    for (const i of want) {
      const h = tiles.get(heightTileKey(points[i]!))?.get(heightKey(points[i]!));
      if (h === undefined) left.push(i);
      else {
        values[i] = h;
        found = true;
      }
    }
    if (!left.length) return found;
    const hits = await this.kept!.getOwn(projectId, "height", [
      ...new Set(left.map((i) => heightKey(points[i]!))),
    ]);
    for (const i of left) {
      const h = hits.get(heightKey(points[i]!));
      if (h === undefined) continue;
      const v = h === "" ? null : Number(h);
      if (v !== null && !Number.isFinite(v)) continue;
      values[i] = v;
      found = true;
    }
    return found;
  }

  /**
   * Purpose: read grids live from the GLO-30 bucket, a few at a time, each with a pixel more on every side so every
   * point of the tile is interpolated as `CopernicusDemClient.elevation` does. Output: the grids read (null where
   * GLO-30 has no data), and the DEM error of those that could not be read (their points go to the fallbacks).
   * Throws any other error.
   */
  private async liveGrids(keys: string[]): Promise<{ grids: Map<string, DemTile | null>; error?: unknown }> {
    const grids = new Map<string, DemTile | null>();
    let error: unknown;
    for (let k = 0; k < keys.length; k += GRIDS_AT_ONCE) {
      const part = keys.slice(k, k + GRIDS_AT_ONCE);
      const got = await Promise.allSettled(
        part.map((key) => {
          const box = gridBox(key);
          return this.dem.window(cellName((box[0] + box[2]) / 2, (box[1] + box[3]) / 2), box, 1);
        }),
      );
      got.forEach((r, j) => {
        if (r.status === "fulfilled") grids.set(part[j]!, r.value);
        else if (r.reason instanceof DemError) error = r.reason;
        else throw r.reason;
      });
    }
    return { grids, error };
  }

  /**
   * Purpose: keep grids read live for the project (`ProjectDataCache.changeOwn`: its own, never handed to another
   * project), and forget the point tiles of the same 0.01° the grids replace. One write of the project at a time.
   */
  private keepGrids(projectId: string, read: Map<string, DemTile | null>): Promise<void> {
    for (const [k, g] of read) this.remember(projectId, k, g);
    const kept = this.kept!;
    return this.writeInTurn(projectId, async () => {
      const entries = [...read].map(([k, g]): [string, string] => [k, encodeGrid(g)]);
      const ok = await kept.changeOwn(projectId, "height", [...read.keys()], () => entries);
      if (ok)
        await kept.forget(
          projectId,
          "height",
          [...read.keys()].map((k) => `t:${k.slice(2)}`),
        );
    });
  }

  /**
   * Purpose: forget the project's kept height tiles (grids and point tiles) that its elevation import now covers
   * whole: its heights are read from the import there, so they would only be carried along in the database and
   * the project file. A tile counts as covered when the import has a grid at its corners and centre. One drop of a
   * project at a time; a failing drop changes nothing (tried again at the next change of the imports).
   */
  dropCovered(projectId: string): Promise<void> {
    const run = async () => {
      if (!this.kept || !this.imported) return;
      const keys = await this.kept.keysMatching(projectId, "height", HEIGHT_TILE_KEY);
      if (!keys.length) return;
      const e = 1e-7;
      const probes = keys.flatMap((k): LonLat[] => {
        const [w, s, east, n] = gridBox(k);
        return [
          [w + e, s + e],
          [east - e, s + e],
          [w + e, n - e],
          [east - e, n - e],
          [(w + east) / 2, (s + n) / 2],
        ];
      });
      const { values } = await this.imported.heights(projectId, probes);
      const covered = keys.filter((_, j) => values.slice(j * 5, j * 5 + 5).every((v) => v !== undefined));
      if (!covered.length) return;
      await this.kept.forget(projectId, "height", covered);
      for (const k of covered) this.grids.delete(`${projectId}\u0000${k}`);
    };
    const next = (this.drops.get(projectId) ?? Promise.resolve()).then(run).catch((e: unknown) => {
      this.log.warn(`could not forget the heights an import now covers: ${String(e)}`);
    });
    this.drops.set(projectId, next);
    void next.then(() => {
      if (this.drops.get(projectId) === next) this.drops.delete(projectId);
    });
    return next;
  }

  /**
   * Purpose: heights read live from the first source that answers: GLO-30 (unless it just failed: `glo30`), then
   * Terrain Tiles, then Open-Elevation. Output: the heights in order and the source that gave them. Throws the
   * last source's error when none answers.
   */
  private async liveWithFallbacks(
    points: LonLat[],
    glo30?: { error: unknown },
  ): Promise<{ zs: Array<number | null>; source: HeightSource }> {
    // GLO-30 is not asked again when it just failed for these points (`glo30`).
    if (glo30) {
      if (!this.tiles && !this.fallback) throw glo30.error;
    } else
      try {
        return { zs: await this.liveHeights(points), source: TERRAIN_SOURCE };
      } catch (e) {
        if (!(e instanceof DemError) || (!this.tiles && !this.fallback)) throw e;
      }
    if (this.tiles) {
      try {
        return { zs: await this.tiles.elevations(points), source: TERRAIN_TILES_SOURCE };
      } catch (e) {
        if (!this.fallback) throw e;
      }
    }
    return { zs: await this.fallback!.elevations(points), source: OPEN_ELEVATION_SOURCE };
  }

  /**
   * Purpose: heights read live from the GLO-30 bucket, in order, a few hundred points at a time: every point
   * being read holds its own promises until its tiles are in, so 20,000 points read at once held about 40 MB
   * per request, and the 50 requests of a national railway's terrain crashed the API (alpha retest, 10 Dec).
   * Throws the DEM client's errors.
   */
  private async liveHeights(points: LonLat[]): Promise<Array<number | null>> {
    const out: Array<number | null> = [];
    for (let k = 0; k < points.length; k += LIVE_BATCH) {
      const part = points.slice(k, k + LIVE_BATCH);
      for (const z of await Promise.all(part.map(([lon, lat]) => this.dem.elevation(lon, lat)))) out.push(z);
    }
    return out;
  }

  /**
   * Purpose: heights of the rail engine's terrain tiles for a project, kept in memory between calls: each change
   * of a railway by an agent builds it in a new thread, which asked for every height of the whole railway again
   * (1.8 million for Syria's 950 km, read from the cache a few hundred at a time; up to 5 minutes a change).
   * Inputs: the tiles by key, with their points when they are to be read. Output: each tile's heights in the order
   * of its points, or null for a tile asked without points that is not kept. A kept tile comes as a copy of its
   * `Float64Array` (NaN where no source has data): a build thread gets it as one block of memory, where a list of
   * numbers and nulls took seconds of the API's own thread to make and send for the 4,400 tiles of the Syria
   * railway on each change (SYR-B10). A tile read now comes the same way: the lists of the 9,000 tiles read after a
   * restart took over 200 MB of the build's thread, a number an object (SYR-B12).
   * Heights from a fallback source are not kept, as for `heights`. Side effects: reads heights; keeps tiles.
   */
  async tileHeights(projectId: string, asks: TileAsk[]): Promise<Array<Float64Array | null>> {
    const out = asks.map((a): Float64Array | null => {
      const id = `${projectId}\u0000${a.key}`;
      const h = this.keptTiles.get(id);
      if (!h || (a.points && a.points.length !== h.length)) return null;
      this.keptTiles.delete(id);
      this.keptTiles.set(id, h);
      return h.slice();
    });
    const read = asks.flatMap((a, i) => (out[i] === null && a.points?.length ? [i] : []));
    const values: Array<number | null> = [];
    let keep = true;
    const points = read.flatMap((i) => asks[i]!.points!);
    for (let k = 0; k < points.length; k += MAX_SAMPLES) {
      const h = await this.heights(points.slice(k, k + MAX_SAMPLES), projectId);
      values.push(...h.values);
      if (h.sources.some((s) => s === TERRAIN_TILES_SOURCE || s === OPEN_ELEVATION_SOURCE)) keep = false;
    }
    let k = 0;
    for (const i of read) {
      const from = k;
      k += asks[i]!.points!.length;
      out[i] = Float64Array.from({ length: k - from }, (_, j) => values[from + j] ?? NaN);
    }
    if (keep)
      this.keepRailTiles(
        projectId,
        read.map((i) => [asks[i]!.key, out[i]!]),
      );
    return out;
  }

  /** Purpose: the keys of the rail engine terrain tiles kept in memory for a project (`tileHeights`). */
  keptTileKeys(projectId: string): string[] {
    const own = `${projectId}\u0000`;
    const out: string[] = [];
    for (const id of this.keptTiles.keys()) if (id.startsWith(own)) out.push(id.slice(own.length));
    return out;
  }

  /**
   * Purpose: keep tiles of a project in memory for `tileHeights`, making room from the other projects' tiles,
   * least recently used first. A project's own tiles are never pushed out for more of its own: a railway with more
   * tiles than {@link MAX_KEPT_TILES} keeps those it has and reads the rest each time. Pushed out in turn, as
   * before, each change of the Syria railway (about 9,000 tiles, 29 Dec) pushed out the tiles it would ask for
   * next, so none were ever found and every change read all its heights again on the API's thread.
   * Inputs: the project, and the tiles by key with their heights (NaN where no source has data), kept as
   * copies. Side effects: changes `keptTiles`.
   */
  private keepRailTiles(projectId: string, tiles: readonly (readonly [string, Float64Array])[]): void {
    const own = `${projectId}\u0000`;
    const fresh = tiles.filter(([key]) => !this.keptTiles.has(own + key)).length;
    if (this.keptTiles.size + fresh > MAX_KEPT_TILES)
      for (const old of this.keptTiles.keys()) {
        if (this.keptTiles.size + fresh <= MAX_KEPT_TILES) break;
        if (!old.startsWith(own)) this.keptTiles.delete(old);
      }
    for (const [key, h] of tiles) {
      const id = own + key;
      if (!this.keptTiles.has(id) && this.keptTiles.size >= MAX_KEPT_TILES) continue;
      this.keptTiles.delete(id);
      this.keptTiles.set(id, h.slice());
    }
  }

  /** Purpose: heights at the given points, in order; null where the DEM has no data. */
  async points(points: LonLat[], projectId?: string): Promise<Array<number | null>> {
    return (await this.heights(points, projectId)).values;
  }

  /** Purpose: a height profile per line, sampled every `spacingM` metres and at every vertex. */
  async profiles(lines: LonLat[][], spacingM: number, projectId?: string): Promise<ProfileSample[][]> {
    return (await this.profilesWithSources(lines, spacingM, projectId)).profiles;
  }

  /** Purpose: profiles as `profiles` makes them, with the sources of their heights. */
  async profilesWithSources(
    lines: LonLat[][],
    spacingM: number,
    projectId?: string,
  ): Promise<{ profiles: ProfileSample[][]; sources: HeightSource[] }> {
    // From the lines' lengths first: a line round the world every 5 m is millions of samples.
    let atLeast = 0;
    for (const l of lines)
      for (let i = 1; i < l.length; i++) atLeast += distanceM(l[i - 1]!, l[i]!) / spacingM;
    // Each line may round down to one sample less than its length holds.
    if (atLeast - lines.length > MAX_SAMPLES)
      throw new RangeError(`About ${Math.round(atLeast)} samples; at most ${MAX_SAMPLES} per request`);
    const positions = lines.map((l) => samplePositions(l, spacingM));
    const total = positions.reduce((s, p) => s + p.length, 0);
    if (total > MAX_SAMPLES) throw new RangeError(`${total} samples; at most ${MAX_SAMPLES} per request`);
    const flat = positions.flat();
    const h = await this.heights(
      flat.map((p) => [p.lon, p.lat]),
      projectId,
    );
    let k = 0;
    return {
      profiles: positions.map((ps) => ps.map((p) => ({ ...p, elevationM: h.values[k++] ?? null }))),
      sources: h.sources,
    };
  }
}
