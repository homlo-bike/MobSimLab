import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpException,
  Param,
  Post,
  Query,
  Req,
  Res,
  Optional,
  UseInterceptors,
} from "@nestjs/common";
import { z } from "zod";
import type { MslRequest } from "../auth/session.service";
import type { DataSource } from "../projects/data-cache";
import { OverpassError } from "../gateway/overpass.client";
import { ProjectGate } from "../geodata/project-gate";
import { AreaDetailService } from "../geodata/area-detail";
import { ToolError } from "../geodata/osm-tools";
import { Requires } from "../iam/requires";
import { NoStoreOnError } from "./no-store-on-error";
import { EMPTY_OSM_XML, StreetNetworkService, TILE_ZOOM } from "./street-network.service";
import { type Bbox, MAX_WATER_SPAN_DEG } from "./water";
import { type ClashItem, clashBody, NEAR_M, tooManyPieces } from "./building-clashes";
import { type ClashAnswer, ClashTooLargeError, clashKey, startClashThread } from "./clash-runs";
import { ApiDoc, ApiTag } from "../openapi/doc";
import { MapRateLimit } from "../iam/rate-limit.service";

/**
 * Street tiles for the map editor. Read-only public OSM data, but members only: each uncached tile
 * costs a request to the Overpass service. With `?project=<id>` (a project the caller can read) the tiles,
 * buildings, places and water come from that project's OpenStreetMap import where it covers them (ADR-0046).
 */
/** The railway overview answers boxes up to this many degrees a side (a country such as Syria). */
const RAIL_OVERVIEW_SPAN_DEG = 12;
/** Largest street overview box: a view at zoom 13 on a wide screen, with room to spare. */
const STREET_OVERVIEW_SPAN_DEG = 1;
/** Why a building check is refused. */
const TOO_LONG = "The network is too long to check its buildings in one go";

@ApiTag("Map data", "Streets, railways, buildings, places and water from OpenStreetMap.")
@Controller("api/street-network")
@UseInterceptors(NoStoreOnError)
@MapRateLimit()
export class StreetNetworkController {
  constructor(
    private readonly streets: StreetNetworkService,
    @Optional() private readonly gate?: ProjectGate,
    @Optional() private readonly details?: AreaDetailService,
  ) {}

  /** Purpose: whether a tile of the project is held at "Main roads and railways only" (light data). */
  private async main(projectId: string | undefined, x: number, y: number): Promise<boolean> {
    return (await this.details?.isMain(projectId, x, y)) ?? false;
  }

  /**
   * Purpose: the zoom-14 tiles of a project held at "Main roads and railways only" (large-area projects, step 3),
   * as `x/y` keys: the street line editor loads them all so a line can be routed between towns. `full` lists the
   * tiles of the Full polygons too: the editor loads their main roads (`?light=1`), so the route also runs through
   * the towns it does not show.
   * Inputs: `?project=` (read access checked). Output: `{ tiles, full }`, both empty without main polygons; 400 without a project.
   */
  @Get("main-tiles")
  @ApiDoc({
    summary: 'The zoom-14 tiles of a project held at "Main roads and railways only"',
    description:
      "As `x/y` keys. `full` lists the tiles of the Full polygons too. Query: `project` (read access checked).",
    returns: "`{ tiles, full }`, both empty without main polygons.",
  })
  @Requires("instance.read")
  async mainTiles(@Query("project") project: string | undefined, @Req() req: MslRequest) {
    const projectId = await this.gate?.readable(req, project);
    if (!projectId) throw new BadRequestException("project must be a project ID");
    const t = await this.details?.tiles(projectId);
    return { tiles: t?.main ? [...t.main].sort() : [], full: t?.main ? [...t.full].sort() : [] };
  }

  /**
   * Purpose: OSM XML with the streets of one web-mercator tile at zoom 14.
   * Inputs: tile x and y; `?light=1` for its main roads only, as in a main-only tile. Output: `application/xml`;
   * 400 for an invalid tile, 502/504 when OSM is unavailable.
   */
  @Get(`tiles/${TILE_ZOOM}/:x/:y`)
  @ApiDoc({
    summary: "OSM XML with the streets of one web-mercator tile at zoom 14",
    description: "Query: `light=1` for its main roads only.",
    returns: "OSM XML; 502 or 504 when OpenStreetMap is unavailable.",
    response: "xml",
  })
  @Requires("instance.read")
  @Header("Content-Type", "application/xml; charset=utf-8")
  @Header("Cache-Control", "private, max-age=86400")
  async tile(
    @Param("x") xs: string,
    @Param("y") ys: string,
    @Query("project") project: string | undefined,
    @Req() req: MslRequest,
    @Query("light") light?: string,
  ): Promise<string> {
    const [x, y] = parseTile(xs, ys);
    const projectId = await this.gate?.readable(req, project);
    const main = light === "1" || (await this.main(projectId, x, y));
    try {
      return await this.streets.tile(x, y, projectId, sourceHeader(req), main);
    } catch (e) {
      if (e instanceof OverpassError)
        throw new HttpException("OpenStreetMap streets are unavailable right now", e.status);
      if (e instanceof ToolError)
        throw new HttpException("The project's OpenStreetMap import could not be read", 502);
      throw e;
    }
  }

  /**
   * Purpose: OSM XML with the ways people may walk or cycle in one web-mercator tile at zoom 14 (roads,
   * cycleways, paths, tracks and footways), for the cargo bike plugin's routes (plugins/cargo-bike).
   * Inputs: tile x and y. Output: `application/xml`; 400 for an invalid tile, 502/504 when OSM is unavailable.
   */
  @Get(`walk-tiles/${TILE_ZOOM}/:x/:y`)
  @ApiDoc({
    summary: "OSM XML with the ways people may walk or cycle in one zoom-14 tile",
    description: "Roads, cycleways, paths, tracks and footways.",
    returns: "OSM XML; 502 or 504 when OpenStreetMap is unavailable.",
    response: "xml",
  })
  @Requires("instance.read")
  @Header("Content-Type", "application/xml; charset=utf-8")
  @Header("Cache-Control", "private, max-age=86400")
  async walkTile(
    @Param("x") xs: string,
    @Param("y") ys: string,
    @Query("project") project: string | undefined,
    @Req() req: MslRequest,
  ): Promise<string> {
    const [x, y] = parseTile(xs, ys);
    const projectId = await this.gate?.readable(req, project);
    try {
      // A main-only tile holds no walkways, buildings or places (large-area projects, step 3).
      if (await this.main(projectId, x, y)) return EMPTY_OSM_XML;
      return await this.streets.walkTile(x, y, projectId, sourceHeader(req));
    } catch (e) {
      if (e instanceof OverpassError)
        throw new HttpException("OpenStreetMap streets are unavailable right now", e.status);
      if (e instanceof ToolError)
        throw new HttpException("The project's OpenStreetMap import could not be read", 502);
      throw e;
    }
  }

  /**
   * Purpose: OSM XML with the railway tracks of one web-mercator tile at zoom 14, for the railway
   * design tool (existing railways new track can join).
   * Inputs: tile x and y. Output: `application/xml`; 400 for an invalid tile, 502/504 when OSM is unavailable.
   */
  @Get(`rail-tiles/${TILE_ZOOM}/:x/:y`)
  @ApiDoc({
    summary: "OSM XML with the railway tracks of one zoom-14 tile",
    returns: "OSM XML; 502 or 504 when OpenStreetMap is unavailable.",
    response: "xml",
  })
  @Requires("instance.read")
  @Header("Content-Type", "application/xml; charset=utf-8")
  @Header("Cache-Control", "private, max-age=86400")
  async railTile(
    @Param("x") xs: string,
    @Param("y") ys: string,
    @Query("project") project: string | undefined,
    @Req() req: MslRequest,
  ): Promise<string> {
    const [x, y] = parseTile(xs, ys);
    const projectId = await this.gate?.readable(req, project);
    try {
      return await this.streets.railTile(x, y, projectId, sourceHeader(req));
    } catch (e) {
      if (e instanceof OverpassError)
        throw new HttpException("OpenStreetMap railways are unavailable right now", e.status);
      if (e instanceof ToolError)
        throw new HttpException("The project's OpenStreetMap import could not be read", 502);
      throw e;
    }
  }

  /**
   * Purpose: OSM XML with every railway of the project's OpenStreetMap import, for taking existing railways over as
   * project tracks; read live for a project area without an import, up to `LIVE_RAIL_AREA_MAX_KM2`.
   * Inputs: `?project=` (read access checked); `bbox=west,south,east,north`, the map view, read instead for a
   * project without an area yet (one that follows its drawing, with nothing drawn), cut to its middle
   * `LIVE_RAIL_AREA_MAX_KM2`. Output: `application/xml`; 204 without an import and without an area (or view)
   * small enough to read live; 400 for an invalid box; 502/504 when OpenStreetMap is unavailable.
   */
  @Get("rail-area")
  @ApiDoc({
    summary: "OSM XML with every railway of the project's OpenStreetMap import, or read live for its area",
    description:
      "Query: `project` (read access checked) and, optionally, `bbox=west,south,east,north`: the map view, read for a project without an area yet.",
    returns:
      "OSM XML; 204 when the project has no import and no area small enough to read live; 502 or 504 when OpenStreetMap is unavailable.",
    response: "xml",
  })
  @Requires("instance.read")
  @Header("Content-Type", "application/xml; charset=utf-8")
  @Header("Cache-Control", "private, max-age=3600")
  async railArea(
    @Query("project") project: string | undefined,
    @Query("bbox") bbox: string | undefined,
    @Req() req: MslRequest,
    @Res({ passthrough: true })
    res: { status(code: number): unknown; setHeader(name: string, value: string): unknown },
  ): Promise<string> {
    const projectId = await this.gate?.readable(req, project);
    if (!projectId) throw new HttpException("A project is needed", 400);
    const view = bbox === undefined ? undefined : parseBbox(bbox, RAIL_OVERVIEW_SPAN_DEG);
    try {
      const got = await this.streets.railAreaWithImport(projectId, view);
      // Read live (or none): not kept by the browser, since a changed area or a new import answers at the same
      // address. The server keeps what it read live for the project.
      if (!got?.importId) res.setHeader("Cache-Control", "no-store");
      if (!got) res.status(204);
      return got?.xml ?? "";
    } catch (e) {
      if (e instanceof OverpassError)
        throw new HttpException("OpenStreetMap railways are unavailable right now", e.status);
      if (e instanceof ToolError)
        throw new HttpException("The project's OpenStreetMap import could not be read", 502);
      throw e;
    }
  }

  /**
   * Purpose: the streets of the project's OpenStreetMap import inside a box as OSM XML, for the street lines every
   * map tab draws from zoom 13 to 16: one answer for the view instead of a street tile per zoom-14 tile.
   * Inputs: `bbox=west,south,east,north`, at most STREET_OVERVIEW_SPAN_DEG a side; `?project=` (read access
   * checked). Output: `application/xml`; 204 without an import holding the whole box (read the street tiles then);
   * 400 for an invalid box.
   */
  @Get("street-overview")
  @ApiDoc({
    summary: "The streets of the project's OpenStreetMap import inside a box, as OSM XML",
    description: "Query: `bbox=west,south,east,north` (a limited span) and `project` (read access checked).",
    returns: "OSM XML; 204 when no import holds the whole box.",
    response: "xml",
  })
  @Requires("instance.read")
  @Header("Content-Type", "application/xml; charset=utf-8")
  @Header("Cache-Control", "private, max-age=3600")
  async streetOverview(
    @Query("bbox") bbox: string | undefined,
    @Query("project") project: string | undefined,
    @Req() req: MslRequest,
    @Res({ passthrough: true }) res: { status(code: number): unknown },
  ): Promise<string> {
    const b = parseBbox(bbox, STREET_OVERVIEW_SPAN_DEG);
    const projectId = await this.gate?.readable(req, project);
    const xml = await this.streets.streetOverview(b, projectId);
    if (xml === null) {
      res.status(204);
      return "";
    }
    return xml;
  }

  /**
   * Purpose: the existing railways of the project's OpenStreetMap import inside a box, simplified, for the railway
   * design tool's overview when the map is zoomed out past where it loads railway tiles: a GeoJSON FeatureCollection
   * with `covered` (false without an import there). Inputs: `bbox=west,south,east,north`, at most
   * RAIL_OVERVIEW_SPAN_DEG a side. Output: 400 for an invalid box.
   */
  @Get("rail-overview")
  @ApiDoc({
    summary: "The existing railways of the project's OpenStreetMap import inside a box, simplified",
    description: "Query: `bbox=west,south,east,north` (a limited span).",
    returns: "A GeoJSON FeatureCollection with `covered` (false without an import there).",
  })
  @Requires("instance.read")
  @Header("Content-Type", "application/json; charset=utf-8")
  @Header("Cache-Control", "private, max-age=3600")
  async railOverview(
    @Query("bbox") bbox: string | undefined,
    @Query("project") project: string | undefined,
    @Req() req: MslRequest,
  ): Promise<string> {
    const b = parseBbox(bbox, RAIL_OVERVIEW_SPAN_DEG);
    const projectId = await this.gate?.readable(req, project);
    return this.streets.railOverview(b, projectId);
  }

  /**
   * Purpose: the building footprints of one web-mercator tile at zoom 14, for the noise map in the GIS
   * tab: JSON `{buildings: [{id, ring: [[lon, lat], …], height_m?, levels?}]}`.
   * Inputs: tile x and y. Output: 400 for an invalid tile, 502/504 when OSM is unavailable.
   */
  @Get(`building-tiles/${TILE_ZOOM}/:x/:y`)
  @ApiDoc({
    summary: "The building footprints of one zoom-14 tile",
    returns:
      "`{ buildings: [{ id, ring, height_m?, levels? }] }`; 502 or 504 when OpenStreetMap is unavailable.",
  })
  @Requires("instance.read")
  @Header("Content-Type", "application/json; charset=utf-8")
  @Header("Cache-Control", "private, max-age=86400")
  async buildingTile(
    @Param("x") xs: string,
    @Param("y") ys: string,
    @Query("project") project: string | undefined,
    @Req() req: MslRequest,
  ): Promise<string> {
    const [x, y] = parseTile(xs, ys);
    const projectId = await this.gate?.readable(req, project);
    try {
      if (await this.main(projectId, x, y)) return JSON.stringify({ buildings: [] });
      return await this.streets.buildingTile(x, y, projectId, sourceHeader(req));
    } catch (e) {
      if (e instanceof OverpassError)
        throw new HttpException("OpenStreetMap buildings are unavailable right now", e.status);
      throw e;
    }
  }

  /**
   * Purpose: the buildings the project's infrastructure comes near, touches or runs through (map helper layer
   * "Buildings near infrastructure"), worked out here from the OSM buildings under it.
   * Inputs: JSON `{items: [{kind: "line" | "point" | "route", level: "below" | "street" | "above", coords}], near_m?}`
   * (building-clashes.ts) and `?project=` for the project's import. Output: a GeoJSON FeatureCollection of the
   * buildings with `clash` ("through", "touching", "under" or "near"), and `truncated` when the items span more
   * than MAX_TILES tiles (only the first are read). 400 for a malformed body or items too long to check
   * (MAX_PIECES), 429 when too many checks wait, 502/504 when OSM is unavailable.
   */
  @Post("building-clashes")
  @ApiDoc({
    summary: "The buildings that infrastructure comes near, touches or runs through",
    description:
      "Body: `{ items: [{ kind, level, coords }], near_m? }`. Query: `project` for the project's import.",
    returns:
      "A GeoJSON FeatureCollection of the buildings with `clash` (through, touching, under or near) and `truncated` when the items span too many tiles.",
    body: clashBody,
  })
  @Requires("instance.read")
  @Header("Cache-Control", "no-store")
  async buildingClashes(
    @Body() body: unknown,
    @Query("project") project: string | undefined,
    @Req() req: MslRequest,
    @Res({ passthrough: true })
    res?: { on(event: "close", f: () => void): unknown; writableFinished?: boolean },
  ): Promise<ClashAnswer> {
    const parsed = clashBody.safeParse(body);
    if (!parsed.success) throw new BadRequestException(z.prettifyError(parsed.error));
    const { items } = parsed.data;
    const near = parsed.data.near_m ?? NEAR_M;
    if (tooManyPieces(items)) throw new BadRequestException(TOO_LONG);
    const projectId = await this.gate?.readable(req, project);
    // Stopped for this caller when it hangs up; the check itself goes on while others wait for it.
    const ended = new AbortController();
    res?.on("close", () => {
      if (!res.writableFinished) ended.abort();
    });
    try {
      return await this.streets.clashes.get(
        clashKey(projectId, items, near),
        (stop) => this.workOutClashes(items, near, projectId, stop),
        ended.signal,
        req.session?.actor.userId,
      );
    } catch (e) {
      if (e instanceof ClashTooLargeError) throw new BadRequestException(TOO_LONG);
      if (e instanceof OverpassError)
        throw new HttpException("OpenStreetMap buildings are unavailable right now", e.status);
      throw e;
    }
  }

  /**
   * Purpose: read the building tiles under the items and check them in a thread of its own (clash-runs.ts), so
   * the main thread stays free for other requests. Stops reading when `stop` is aborted or the thread ends early.
   */
  private async workOutClashes(
    items: readonly ClashItem[],
    near: number,
    projectId: string | undefined,
    stop: AbortSignal,
  ): Promise<ClashAnswer> {
    const thread = startClashThread(items, near);
    const end = () => thread.stop();
    stop.addEventListener("abort", end, { once: true });
    try {
      const { keys: tiles, truncated } = await thread.tiles();
      // A few tiles at a time: uncached tiles each cost an Overpass request.
      for (let i = 0; i < tiles.length; i += 6) {
        // Stopped, or out of memory or time: no more tiles are read for it, and its turn goes to the next check.
        const failed = thread.failure();
        if (failed) throw failed;
        await Promise.all(
          tiles.slice(i, i + 6).map(async (key) => {
            const [x, y] = key.split("/").map(Number) as [number, number];
            if (await this.main(projectId, x, y)) return;
            thread.add(await this.streets.buildingTile(x, y, projectId));
          }),
        );
      }
      return { ...(await thread.finish()), truncated };
    } finally {
      stop.removeEventListener("abort", end);
      thread.stop();
    }
  }

  /**
   * Purpose: the schools, universities, hospitals and clinics of one web-mercator tile at zoom 14, for the
   * benefit tables: JSON `{places: [{id, kind, lonlat, name?}]}`.
   * Inputs: tile x and y. Output: 400 for an invalid tile, 502/504 when OSM is unavailable.
   */
  @Get(`place-tiles/${TILE_ZOOM}/:x/:y`)
  @ApiDoc({
    summary: "Schools, universities, hospitals and clinics of one zoom-14 tile",
    returns: "`{ places: [{ id, kind, lonlat, name? }] }`; 502 or 504 when OpenStreetMap is unavailable.",
  })
  @Requires("instance.read")
  @Header("Content-Type", "application/json; charset=utf-8")
  @Header("Cache-Control", "private, max-age=86400")
  async placeTile(
    @Param("x") xs: string,
    @Param("y") ys: string,
    @Query("project") project: string | undefined,
    @Req() req: MslRequest,
  ): Promise<string> {
    const [x, y] = parseTile(xs, ys);
    const projectId = await this.gate?.readable(req, project);
    try {
      if (await this.main(projectId, x, y)) return JSON.stringify({ places: [] });
      return await this.streets.placeTile(x, y, projectId, sourceHeader(req));
    } catch (e) {
      if (e instanceof OverpassError)
        throw new HttpException("OpenStreetMap places are unavailable right now", e.status);
      throw e;
    }
  }

  /**
   * Purpose: sea, lakes and rivers from OSM inside a box, simplified, for the Schematic tab's network map:
   * JSON `{areas, rivers, sea}` (water.ts). Inputs: `bbox=west,south,east,north`, at most 1° a side.
   * Output: 400 for an invalid box, 502/504 when OSM is unavailable.
   */
  @Get("water")
  @ApiDoc({
    summary: "Sea, lakes and rivers inside a box, simplified",
    description: "Query: `bbox=west,south,east,north`, at most 1° a side.",
    returns: "`{ areas, rivers, sea }`; 502 or 504 when OpenStreetMap is unavailable.",
  })
  @Requires("instance.read")
  @Header("Content-Type", "application/json; charset=utf-8")
  @Header("Cache-Control", "private, max-age=86400")
  async water(
    @Query("bbox") bbox: string | undefined,
    @Query("project") project: string | undefined,
    @Req() req: MslRequest,
  ): Promise<string> {
    const b = parseBbox(bbox);
    const projectId = await this.gate?.readable(req, project);
    try {
      return await this.streets.water(b, projectId, sourceHeader(req));
    } catch (e) {
      if (e instanceof OverpassError)
        throw new HttpException("OpenStreetMap water is unavailable right now", e.status);
      throw e;
    }
  }

  /**
   * Purpose: the bridges and locks from OSM inside a box, for the ferry route checks: JSON `{bridges: [{name,
   * line, clearance_m, movable}], locks: [{name, line}]}` (water-crossings.ts). Inputs: `bbox=west,south,east,
   * north`, at most 1° a side. Output: 400 for an invalid box, 502/504 when OSM is unavailable.
   */
  @Get("water-crossings")
  @ApiDoc({
    summary: "Bridges and locks inside a box",
    description: "Query: `bbox=west,south,east,north`, at most 1° a side.",
    returns: "`{ bridges: [{ name, line, clearance_m, movable }], locks: [{ name, line }] }`.",
  })
  @Requires("instance.read")
  @Header("Content-Type", "application/json; charset=utf-8")
  @Header("Cache-Control", "private, max-age=86400")
  async waterCrossings(@Query("bbox") bbox: string | undefined): Promise<string> {
    const b = parseBbox(bbox);
    try {
      return await this.streets.waterCrossings(b);
    } catch (e) {
      if (e instanceof OverpassError)
        throw new HttpException("OpenStreetMap bridges and locks are unavailable right now", e.status);
      throw e;
    }
  }

  /**
   * Purpose: the bicycle charging points and the secure or cargo bike parkings of one zoom-14 tile, for the
   * cargo bike plugin: JSON `{amenities: [{id, kind, lonlat, name?, hours?, fee?, capacity?}]}`.
   * Inputs: tile x and y. Output: 400 for an invalid tile, 502/504 when OSM is unavailable.
   */
  @Get(`bike-amenity-tiles/${TILE_ZOOM}/:x/:y`)
  @ApiDoc({
    summary: "Bicycle charging points and secure or cargo bike parking of one zoom-14 tile",
    returns: "`{ amenities: [{ id, kind, lonlat, name?, hours?, fee?, capacity? }] }`.",
  })
  @Requires("instance.read")
  @Header("Content-Type", "application/json; charset=utf-8")
  @Header("Cache-Control", "private, max-age=86400")
  async bikeAmenityTile(@Param("x") xs: string, @Param("y") ys: string): Promise<string> {
    const [x, y] = parseTile(xs, ys);
    try {
      return await this.streets.bikeAmenityTile(x, y);
    } catch (e) {
      if (e instanceof OverpassError)
        throw new HttpException("OpenStreetMap bike parkings are unavailable right now", e.status);
      throw e;
    }
  }
}

/**
 * Purpose: a water box from `west,south,east,north`, rounded outward to 0.01° so nearby requests share the
 * cache; a 400 when it is not one valid box or larger than MAX_WATER_SPAN_DEG on a side.
 */
export function parseBbox(v: unknown, maxSpan = MAX_WATER_SPAN_DEG): Bbox {
  // A repeated `bbox=` arrives as a list, which is no box either.
  const n = (typeof v === "string" ? v : "")
    .split(",")
    .map((x) => (/^-?\d+(\.\d+)?$/.test(x.trim()) ? Number(x) : NaN));
  const [w, s, e, nn] = n;
  if (
    n.length !== 4 ||
    n.some((x) => !Number.isFinite(x)) ||
    w! < -180 ||
    e! > 180 ||
    s! < -85 ||
    nn! > 85 ||
    w! >= e! ||
    s! >= nn! ||
    e! - w! > maxSpan ||
    nn! - s! > maxSpan
  )
    throw new BadRequestException(`bbox must be west,south,east,north and at most ${maxSpan}° on a side`);
  const down = (x: number) => Math.floor(x * 100) / 100;
  const up = (x: number) => Math.ceil(x * 100) / 100;
  return [down(w!), down(s!), up(e!), up(nn!)];
}

/** Purpose: tile x and y from the path, or a 400 for an invalid tile. */
function parseTile(xs: string, ys: string): [number, number] {
  const max = 2 ** TILE_ZOOM;
  const [x, y] = [xs, ys].map((v) => (/^\d+$/.test(v) ? Number(v) : NaN));
  if (!Number.isInteger(x) || !Number.isInteger(y) || x! >= max || y! >= max) {
    throw new BadRequestException("Invalid tile");
  }
  return [x!, y!];
}

/** Header saying where map data came from: the project's import, its cache, or live (#140 step 5). */
export const DATA_SOURCE_HEADER = "X-MSL-Data-Source";

/** Purpose: a callback that sets the data source header on the request's response. */
function sourceHeader(req: MslRequest): (s: DataSource) => void {
  return (s) => {
    const res = (req as { res?: { setHeader?: (k: string, v: string) => void; headersSent?: boolean } }).res;
    if (res?.setHeader && !res.headersSent) res.setHeader(DATA_SOURCE_HEADER, s);
  };
}
