import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { tileCount, tileRange, tilesFor } from "../street-network/street-network.service";
import {
  chainages,
  distanceM,
  kinematicRunS,
  type Line,
  type LonLat,
  type Mode,
  modeDefaults,
  type RoutedDirection,
  type RoutedLine,
  type ScenarioDoc,
  STREET_MODES,
  stopsBbox,
} from "./scenario";
import type { DestinationPoint } from "./destinations";
import { type ProjectTrack, routeAlongTrack } from "./project-track";
import { linkedTrack } from "./values";
import {
  newStreetLineEditor,
  newWalkAnalysis,
  type Remote,
  streetLineDefaults,
  type WalkAnalysisWasm,
  wasmGeneration,
} from "./wasm";

/**
 * OSM tiles by kind. The street network service reads them from the project's OpenStreetMap import when the
 * project has one (ADR-0046), else fetches them through the outbound gateway (ADR-0017).
 */
export interface TileSource {
  tile(x: number, y: number, projectId?: string): Promise<string>;
  walkTile(x: number, y: number, projectId?: string): Promise<string>;
  /** JSON `{destinations: DestinationPoint[]}` for the 15-minute city preset. */
  destinationTile(x: number, y: number): Promise<string>;
}
export const TILE_SOURCE = Symbol("TILE_SOURCE");

/** Most zoom-14 tiles one analysis or one line may load (about 12 km × 12 km at 50° N). */
export const MAX_TILES = 64;
/** Most tiles an analysis measured in pieces may need measured (about 50 km × 50 km at 50° N; #M005). */
export const MAX_PIECE_TILES = 1024;
/** Beyond the longest walk, streets this far out are still loaded, so stops and demand snap as they would. */
const SNAP_MARGIN_M = 300;

/**
 * Purpose: the sentence a result carries when only the streets near the stops were loaded.
 * Inputs: what `walkGraphNear` reports, the longest walk in metres. Output: the sentence, or null.
 */
export function nearStopsNote(n: { loaded: number; of: number } | null, reachM: number): string | null {
  return n
    ? `The area spans ${n.of} street tiles, more than the ${MAX_TILES} loaded at once, so streets were loaded ` +
        `within ${Math.round(reachM + SNAP_MARGIN_M)} m of the stops only (${n.loaded} tiles). Walks from the stops ` +
        "are measured as with the whole area. Demand further from a stop is counted only if you give demand " +
        "points; the street-length stand-in covers the loaded streets, so shares are of the surroundings of the " +
        "stops, not of the whole area."
    : null;
}

/** One piece of a large area: the tiles loaded for it, and the box whose demand it measures (#M005). */
export interface WalkPiece {
  /** [west, south, east, north]: the demand and destinations' origins inside it are measured in this piece. */
  core: [number, number, number, number];
  /** The tiles loaded: the core's tiles that are wanted, and every tile within walking reach of them. */
  tiles: [number, number][];
}

/** Purpose: the [west, south, east, north] of a zoom-14 tile. */
export function tileBox(x: number, y: number): [number, number, number, number] {
  const n = 2 ** 14;
  const lon = (i: number) => (i / n) * 360 - 180;
  const lat = (j: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) * 180) / Math.PI;
  return [lon(x), lat(y + 1), lon(x + 1), lat(y)];
}

/** Purpose: the [west, south, east, north] that holds every one of the tiles. */
export function boxOfTiles(tiles: [number, number][]): [number, number, number, number] {
  const b = tiles.map(([x, y]) => tileBox(x, y));
  return [
    Math.min(...b.map((v) => v[0])),
    Math.min(...b.map((v) => v[1])),
    Math.max(...b.map((v) => v[2])),
    Math.max(...b.map((v) => v[3])),
  ];
}

/** Purpose: a test of whether a tile lies in a range `[x0, x1, y0, y1]` (`tileRange`). */
export function inRange([x0, x1, y0, y1]: [number, number, number, number]) {
  return (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

/** Purpose: the tiles of an area within walking reach (with the snap distance) of the points, by "x/y". */
function tilesNear(
  bbox: [number, number, number, number],
  points: { lon: number; lat: number }[],
  reachM: number,
): Map<string, [number, number]> {
  const inArea = inRange(tileRange(bbox));
  const near = new Map<string, [number, number]>();
  for (const p of points)
    for (const [x, y] of tilesFor(stopsBbox([p], reachM + SNAP_MARGIN_M)))
      if (inArea(x, y)) near.set(`${x}/${y}`, [x, y]);
  return near;
}

/**
 * Purpose: split an analysis over more street tiles than are loaded at once into pieces that each load at most
 * MAX_TILES (#M005: suggest_stop_locations and accessibility_to_destinations on Damascus and Syria). The tiles
 * are cut into square blocks; a piece loads the wanted tiles of its block and every area tile within `reachM`
 * (plus the snap distance) of them, so a walk of at most `reachM` from inside the block never leaves the loaded
 * streets. Each point of the plane lies in one block, so demand counted per block is counted once.
 * Inputs: the area, the tiles the analysis needs measured (all of the area's, or those near stops), the longest
 * walk, and a hint added to the message when too many tiles are wanted. Output: the pieces, in tile order.
 * Throws NetworkError when the walk is too long for any block to fit, or more than MAX_PIECE_TILES are wanted.
 */
export function walkPieces(
  area: [number, number, number, number],
  wanted: [number, number][],
  reachM: number,
  hint = "",
): WalkPiece[] {
  const n = 2 ** 14;
  const lat = Math.max(Math.abs(area[1]), Math.abs(area[3]));
  const tileM = (40_075_016.7 * Math.cos((Math.min(lat, 85) * Math.PI) / 180)) / n;
  const ring = Math.ceil((reachM + SNAP_MARGIN_M) / tileM);
  const side = Math.floor(Math.sqrt(MAX_TILES)) - 2 * ring;
  if (side < 1)
    throw new NetworkError(
      `A walk of ${Math.round(reachM)} m reaches more than ${MAX_TILES} street tiles around a point; use a shorter time.`,
    );
  if (wanted.length > MAX_PIECE_TILES)
    throw new NetworkError(
      `The analysis needs ${wanted.length} street tiles measured; at most ${MAX_PIECE_TILES} (about 50 km × 50 km) ` +
        `are measured in pieces. Set a smaller study area (set_study_area)${hint}.`,
    );
  // The area's tiles are a range: test against it instead of listing a large area's tiles (H2).
  const inArea = inRange(tileRange(area));
  const blocks = new Map<string, [number, number][]>();
  for (const [x, y] of wanted) {
    const key = `${Math.floor(x / side)}/${Math.floor(y / side)}`;
    (blocks.get(key) ?? blocks.set(key, []).get(key)!).push([x, y]);
  }
  const out: WalkPiece[] = [];
  const keys = [...blocks.keys()].sort((a, b) => {
    const [ax, ay] = a.split("/").map(Number) as [number, number];
    const [bx, by] = b.split("/").map(Number) as [number, number];
    return ay - by || ax - bx;
  });
  for (const key of keys) {
    const [bx, by] = key.split("/").map(Number) as [number, number];
    const loaded = new Map<string, [number, number]>();
    for (const [x, y] of blocks.get(key)!)
      for (let dx = -ring; dx <= ring; dx++)
        for (let dy = -ring; dy <= ring; dy++) {
          const tx = x + dx;
          const ty = y + dy;
          if (tx >= 0 && ty >= 0 && tx < n && ty < n && inArea(tx, ty)) loaded.set(`${tx}/${ty}`, [tx, ty]);
        }
    const nw = tileBox(bx * side, by * side);
    const se = tileBox(bx * side + side - 1, by * side + side - 1);
    out.push({
      core: [
        Math.max(area[0], nw[0]),
        Math.max(area[1], se[1]),
        Math.min(area[2], se[2]),
        Math.min(area[3], nw[3]),
      ],
      tiles: [...loaded.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    });
  }
  return out;
}

/** Walk graphs kept built in memory. */
const WALK_CACHE = 3;

/** A request is too large or the data is unavailable; the message is shown to the agent. */
export class NetworkError extends Error {}

/** One point of the street line router's view (crates/street-routing `LineView`). */
interface ViewPoint {
  id: number;
  status: "ok" | "warning" | "error";
  message: string | null;
  name: string;
}
interface ViewLeg {
  coords: LonLat[];
  length_m: number;
  time_s: number;
  status: "ok" | "warning" | "error";
  message: string | null;
}
interface LineView {
  points: ViewPoint[];
  legs: ViewLeg[];
  issues: string[];
}

/**
 * Street and walk networks for agent scenarios: routes street lines with the street line router, lays rail
 * lines along their given geometry, and builds the walk graph for an area.
 */
@Injectable()
export class NetworkService {
  private readonly walk = new Map<string, Remote<WalkAnalysisWasm>>();
  /** The analysis thread the kept walk graphs live in (`wasmGeneration`). */
  private walkGeneration = wasmGeneration();

  constructor(@Inject(TILE_SOURCE) private readonly tiles: TileSource) {}

  private tileList(bbox: [number, number, number, number]): [number, number][] {
    const count = tileCount(bbox);
    if (count > MAX_TILES)
      throw new NetworkError(
        `The area needs ${count} street tiles; at most ${MAX_TILES} (about 12 km × 12 km) are loaded at once. ` +
          "Use a smaller study area (set_study_area) or split the scenario.",
      );
    return tilesFor(bbox);
  }

  /**
   * Purpose: the walk graph (or, with `cycle`, the graph of ways open to bicycles) covering a bounding box,
   * built once per tile set and kept in a small cache. Both are built from the walk tiles.
   * Side effects: fetches walk tiles (cached by the street network service).
   */
  async walkGraph(
    bbox: [number, number, number, number],
    profile: "walk" | "cycle" = "walk",
    projectId?: string,
  ): Promise<Remote<WalkAnalysisWasm>> {
    return this.graphOf(this.tileList(bbox), profile, projectId);
  }

  /**
   * Purpose: the walk graph for an analysis that measures walks from stops (#345). An area that fits the tile
   * limit is loaded whole, as `walkGraph` does. A larger one, such as the box round a national rail line, is
   * loaded only where a walk from a stop can reach: the tiles within `reachM` (plus the snap distance) of a
   * point. A walk of at most `reachM` never uses a street further away, so what is measured near the stops is
   * the same as with the whole area loaded.
   * Inputs: the area, the points walks start from, the longest walk in metres.
   * Output: the graph, and `nearStops`: null when the whole area is loaded, else how many of the area's tiles
   * are loaded and how many it has.
   * Side effects: fetches walk tiles. Throws NetworkError when even the tiles near the points are too many.
   */
  async walkGraphNear(
    bbox: [number, number, number, number],
    points: { lon: number; lat: number }[],
    reachM: number,
    profile: "walk" | "cycle" = "walk",
    projectId?: string,
  ): Promise<{ graph: Remote<WalkAnalysisWasm>; nearStops: { loaded: number; of: number } | null }> {
    const all = tileCount(bbox);
    if (all <= MAX_TILES)
      return { graph: await this.graphOf(tilesFor(bbox), profile, projectId), nearStops: null };
    const near = tilesNear(bbox, points, reachM);
    if (near.size > MAX_TILES)
      throw new NetworkError(
        `The area needs ${all} street tiles, and ${near.size} of them lie within walking reach of a stop; ` +
          `at most ${MAX_TILES} (about 12 km × 12 km) are loaded at once. ` +
          "Use a smaller study area (set_study_area) or split the scenario.",
      );
    if (near.size === 0) throw new NetworkError("No stop lies in the study area.");
    const tiles = [...near.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return {
      graph: await this.graphOf(tiles, profile, projectId),
      nearStops: { loaded: tiles.length, of: all },
    };
  }

  /**
   * Purpose: the tiles of an area within walking reach of the points (with the snap distance), as
   * `walkGraphNear` loads them; all the area's tiles when they fit the limit.
   */
  nearTiles(
    bbox: [number, number, number, number],
    points: { lon: number; lat: number }[],
    reachM: number,
  ): [number, number][] {
    if (tileCount(bbox) <= MAX_TILES) return tilesFor(bbox);
    return [...tilesNear(bbox, points, reachM).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }

  /** Purpose: the walk (or cycle) graph of one piece of a large area (`walkPieces`). */
  pieceGraph(
    piece: WalkPiece,
    profile: "walk" | "cycle" = "walk",
    projectId?: string,
  ): Promise<Remote<WalkAnalysisWasm>> {
    return this.graphOf(piece.tiles, profile, projectId);
  }

  /**
   * Purpose: the walk graph of the tiles, from the linked project's OpenStreetMap import when there is one
   * (Syria test M005: the agents' analyses read every tile from Overpass, though the project had imported its
   * streets).
   */
  private async graphOf(
    t: [number, number][],
    profile: "walk" | "cycle",
    projectId?: string,
  ): Promise<Remote<WalkAnalysisWasm>> {
    // Graphs of a thread that was started again are gone with it.
    if (this.walkGeneration !== wasmGeneration()) {
      this.walk.clear();
      this.walkGeneration = wasmGeneration();
    }
    const key = `${profile}:${projectId ?? ""}:${t.map(([x, y]) => `${x}/${y}`).join(",")}`;
    const hit = this.walk.get(key);
    if (hit) {
      this.walk.delete(key);
      this.walk.set(key, hit);
      return hit;
    }
    const xmls = await Promise.all(t.map(([x, y]) => this.tiles.walkTile(x, y, projectId)));
    const w = await newWalkAnalysis();
    try {
      await w.set_profile(profile);
      for (const xml of xmls) await w.add_osm(xml);
      await w.build();
    } catch (e) {
      w.free();
      throw new NetworkError(errorText(e));
    }
    this.walk.set(key, w);
    while (this.walk.size > WALK_CACHE) {
      const old = this.walk.keys().next().value as string;
      this.walk.get(old)?.free();
      this.walk.delete(old);
    }
    return w;
  }

  /**
   * Purpose: the daily-needs destinations from OpenStreetMap inside a bounding box (15-minute city preset).
   * Side effects: fetches destination tiles (cached by the street network service).
   */
  async destinations(
    bbox: [number, number, number, number],
    tiles?: [number, number][],
  ): Promise<DestinationPoint[]> {
    const t = tiles ?? this.tileList(bbox);
    const seen = new Set<string>();
    const out: DestinationPoint[] = [];
    // In batches, so an area measured in pieces (#M005) does not ask for hundreds of tiles at once.
    for (let i = 0; i < t.length; i += 16) {
      const bodies = await Promise.all(t.slice(i, i + 16).map(([x, y]) => this.tiles.destinationTile(x, y)));
      for (const body of bodies)
        for (const d of (JSON.parse(body) as { destinations: DestinationPoint[] }).destinations) {
          const [lon, lat] = d.lonlat;
          if (seen.has(d.id) || lon < bbox[0] || lon > bbox[2] || lat < bbox[1] || lat > bbox[3]) continue;
          seen.add(d.id);
          out.push(d);
        }
    }
    return out;
  }

  /**
   * Purpose: route every line whose stops, mode or geometry changed since it was last routed.
   * Inputs: the document. Output: the document with `routed` up to date (a new object).
   */
  async route(doc: ScenarioDoc): Promise<ScenarioDoc> {
    const routed: Record<string, RoutedLine> = {};
    for (const l of doc.lines) {
      const input = lineInput(doc, l);
      const prev = doc.routed[l.id];
      routed[l.id] = prev && prev.input === input ? prev : await this.routeLine(doc, l, input);
    }
    return { ...doc, routed };
  }

  private async routeLine(doc: ScenarioDoc, l: Line, input: string): Promise<RoutedLine> {
    const stops = l.stop_ids.map((id) => doc.stops.find((s) => s.id === id)!);
    if (!STREET_MODES.includes(l.mode)) return railLine(l, stops, input);
    const t = this.tileList(stopsBbox(stops, 600));
    const xmls = await Promise.all(t.map(([x, y]) => this.tiles.tile(x, y, doc.project_id)));
    const ed = await newStreetLineEditor();
    try {
      for (const xml of xmls) await ed.add_osm(xml);
      try {
        await ed.rebuild();
      } catch (e) {
        return { input, source: "street-router", directions: [], issues: [errorText(e)] };
      }
      const defaults = await streetLineDefaults(l.mode);
      await ed.set_settings(defaults.profile, defaults.rules);
      // Outbound A … Z, then back through the inner stops; the circuit closes at A (ADR-0029).
      const seq = [...stops, ...stops.slice(1, -1).reverse()];
      const last = stops.length - 1;
      for (const [i, s] of seq.entries())
        await ed.insert_point(i, s.lon, s.lat, i === 0 || i === last ? "end_stop" : "stop");
      const view = JSON.parse(await ed.view()) as LineView;
      return streetDirections(
        view,
        stops.map((s) => s.id),
        input,
      );
    } finally {
      ed.free();
    }
  }
}

/**
 * Purpose: hash of what a line's routing depends on: its stops and geometry, and for rail and tram lines the
 * speed, acceleration and braking of the mode (the library's or the linked project's, values.ts).
 */
export function lineInput(doc: ScenarioDoc, l: Line): string {
  const pts = l.stop_ids.map((id) => {
    const s = doc.stops.find((x) => x.id === id);
    return s ? [s.lon, s.lat] : null;
  });
  return createHash("sha256")
    .update(
      JSON.stringify({
        mode: l.mode,
        pts,
        route: STREET_MODES.includes(l.mode) ? null : (l.route ?? null),
        ...(STREET_MODES.includes(l.mode) ? {} : { run: kinematics(l.mode) }),
        // The linked project's drawn track, which a rail line without a geometry of its own follows.
        ...(STREET_MODES.includes(l.mode) || l.route || !linkedTrack() ? {} : { track: linkedTrack()!.key }),
      }),
    )
    .digest("base64url")
    .slice(0, 22);
}

/** Purpose: the values a rail or tram line's running times depend on. */
function kinematics(mode: Mode): number[] {
  const d = modeDefaults(mode);
  return [d.max_speed_kmh, d.acceleration_ms2, d.service_braking_ms2];
}

/** Purpose: both directions from the router's circuit view, whose points are the stops out and back. */
export function streetDirections(view: LineView, stopIds: string[], input: string): RoutedLine {
  const m = stopIds.length;
  const issues = [...view.issues];
  view.points.forEach((p, i) => {
    if (p.status !== "ok" && p.message) issues.push(`stop ${pointStop(stopIds, i)}: ${p.message}`);
  });
  view.legs.forEach((g, i) => {
    if (g.status !== "ok" && g.message)
      issues.push(
        `${pointStop(stopIds, i)} → ${pointStop(stopIds, (i + 1) % view.legs.length)}: ${g.message}`,
      );
  });
  const dir = (legs: ViewLeg[], ids: string[]): RoutedDirection => {
    const coords: LonLat[] = [];
    for (const g of legs) coords.push(...(coords.length ? g.coords.slice(1) : g.coords));
    return {
      stop_ids: ids,
      coords: coords.map(round6),
      length_m: Math.round(legs.reduce((a, g) => a + g.length_m, 0)),
      run_s: [0, ...legs.map((g) => Math.round(g.time_s))],
    };
  };
  const legs = view.legs;
  return {
    input,
    source: "street-router",
    directions:
      legs.length === 2 * m - 2
        ? [dir(legs.slice(0, m - 1), stopIds), dir(legs.slice(m - 1), [...stopIds].reverse())]
        : [],
    issues,
  };
}

function pointStop(stopIds: string[], i: number): string {
  const m = stopIds.length;
  return i < m ? (stopIds[i] ?? "?") : (stopIds[2 * m - 2 - i] ?? "?");
}

/**
 * Purpose: a rail or tram line along its given geometry, else along the drawn track of the project the scenario
 * is linked to (`track`), else straight between stations.
 */
export function railLine(
  l: Line,
  stops: { id: string; lon: number; lat: number }[],
  input: string,
  track: ProjectTrack | null = linkedTrack(),
): RoutedLine {
  const issues: string[] = [];
  const pts: LonLat[] = stops.map((s) => [s.lon, s.lat]);
  let coords: LonLat[] = pts;
  let seg: number[] = pts.slice(1).map((p, i) => distanceM(pts[i]!, p));
  let source: RoutedLine["source"] = "straight";
  if (l.route) {
    const ch = chainages(l.route, pts);
    const far = stops.filter((_, i) => ch.offset[i]! > 200).map((s) => s.id);
    if (far.length) issues.push(`stations more than 200 m from the given route: ${far.join(", ")}`);
    coords = l.route;
    seg = ch.at.slice(1).map((c, i) => Math.max(0, c - ch.at[i]!));
    source = "given-route";
  } else {
    // A scenario linked to a project: along that project's drawn track, where its stations are on it.
    const along = track ? routeAlongTrack(track, stops) : null;
    if (along && "coords" in along) {
      coords = along.coords;
      seg = along.legs_m;
      source = "project-railway";
    } else {
      issues.push(
        along
          ? `${along.reason}; distances are straight lines between stations`
          : "no track geometry given; distances are straight lines between stations",
      );
    }
  }
  const run = [0, ...seg.map((d) => Math.round(kinematicRunS(d, l.mode)))];
  const len = Math.round(seg.reduce((a, b) => a + b, 0));
  return {
    input,
    source,
    directions: [
      { stop_ids: stops.map((s) => s.id), coords: coords.map(round6), length_m: len, run_s: run },
      {
        stop_ids: stops.map((s) => s.id).reverse(),
        coords: [...coords].reverse().map(round6),
        length_m: len,
        run_s: [0, ...run.slice(1).reverse()],
      },
    ],
    issues,
  };
}

function round6(p: LonLat): LonLat {
  return [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6];
}

/** Purpose: the message of an error thrown by WebAssembly or JavaScript. */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export { chainages };
