/**
 * The walks of a journey along the streets: from A to the stops round it, from the stops round B to B, and
 * from A to B all the way, routed on the walk graph (the one walk coverage uses). The planner takes their
 * times and distances in place of the straight line times the detour factor, and the map draws their paths.
 * Walks between two stops at a change stay the planner's estimate and a straight line.
 */
import { useEffect, useRef, useState } from "react";
import { walkTiles } from "../walk/model";
import type { WalkEngine, WalkEngineLoader, WalkPath, WalkTileFetcher } from "../walk/types";
import type { HeightFetcher } from "./heights";
import type { Leg, LonLat, RoutedWalks, Stop } from "./types";

/** The streets are loaded this far beyond the walking distance, so a point snaps to a street past it, m. */
const MARGIN_M = 250;
/** A walk along the streets may be this many times the straight line before it is given up. */
const MAX_DETOUR = 3;
/** Most street tiles loaded for one question. */
export const MAX_TILES = 48;
/** Tiles fetched at the same time. */
const TILE_FETCHES = 4;
/** Size of the squares the walk network takes its ground heights in, m (as walk coverage). */
const HEIGHT_CELL_M = 30;
const HEIGHTS_PER_REQUEST = 5000;

export interface StreetWalks {
  walks: RoutedWalks;
  /** Paths in walking order by `walkKey`. */
  paths: ReadonlyMap<string, LonLat[]>;
}

/** Whether the walks follow the streets: not asked, being loaded, loaded, or not available. */
export type StreetWalkState = "idle" | "loading" | "ready" | "failed";

export interface StreetWalkInputs {
  a: LonLat | null;
  b: LonLat | null;
  stops: readonly Stop[];
  maxAccessM: number;
  maxWalkOnlyM: number;
  walkSpeedKmh: number;
  /** `journey.walk_slope_k`; 0 times walks as flat and asks for no heights. */
  walkSlopeK: number;
  loadWalk: WalkEngineLoader | null;
  fetchTile: WalkTileFetcher;
  fetchHeights: HeightFetcher;
}

/** Purpose: the key a walk's path is kept under: the leg's kind and its stop. */
export function walkKey(kind: "access" | "egress" | "direct", stopId?: string): string {
  return kind === "direct" ? "direct" : `${kind}:${stopId ?? ""}`;
}

/** Purpose: the path of a journey's walk along the streets, when it was routed. */
export function walkLegPath(
  leg: Extract<Leg, { type: "walk" }>,
  paths: ReadonlyMap<string, LonLat[]> | undefined,
): LonLat[] | null {
  if (!paths || leg.kind === "transfer") return null;
  const stop = leg.kind === "access" ? leg.to.stop_id : leg.kind === "egress" ? leg.from.stop_id : undefined;
  return paths.get(walkKey(leg.kind, stop)) ?? null;
}

const metresBetween = (p: LonLat, q: LonLat) =>
  Math.hypot((q[0] - p[0]) * Math.cos((p[1] * Math.PI) / 180), q[1] - p[1]) * 111_320;

/** A box `m` metres round some points: `[west, south, east, north]`. */
function boxRound(points: LonLat[], m: number): [number, number, number, number] {
  const lat = points[0]![1];
  const dLat = m / 111_320;
  const dLon = m / (111_320 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  return [
    Math.min(...points.map((p) => p[0])) - dLon,
    Math.min(...points.map((p) => p[1])) - dLat,
    Math.max(...points.map((p) => p[0])) + dLon,
    Math.max(...points.map((p) => p[1])) + dLat,
  ];
}

/** Purpose: the zoom-14 street tiles a question needs: round A, round B, and between them for a walk all the way. */
export function questionTiles(
  a: LonLat,
  b: LonLat,
  maxAccessM: number,
  maxWalkOnlyM: number,
): [number, number][] {
  const boxes = [boxRound([a], maxAccessM + MARGIN_M), boxRound([b], maxAccessM + MARGIN_M)];
  if (metresBetween(a, b) <= maxWalkOnlyM) boxes.push(boxRound([a, b], MARGIN_M));
  const seen = new Set<string>();
  return boxes.flatMap(walkTiles).filter(([x, y]) => {
    const k = `${x}/${y}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The walk network kept between questions: its engine and the tiles it was built from. */
interface Kept {
  engine: WalkEngine;
  tiles: Set<string>;
  /** `walkSlopeK > 0` when the heights were set for the built network. */
  heights: boolean;
}

/** Purpose: add the tiles a question needs to the kept network and build it again when any is new. */
async function loadStreets(kept: Kept, tiles: [number, number][], q: StreetWalkInputs, alive: () => boolean) {
  const fresh = tiles.filter(([x, y]) => !kept.tiles.has(`${x}/${y}`));
  if (fresh.length) {
    const osm: string[] = new Array(fresh.length);
    let next = 0;
    const worker = async () => {
      while (next < fresh.length && alive()) {
        const i = next++;
        osm[i] = await q.fetchTile(fresh[i]![0], fresh[i]![1]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(TILE_FETCHES, fresh.length) }, worker));
    if (!alive()) return;
    for (let i = 0; i < fresh.length; i++) {
      await kept.engine.addOsm(osm[i]!);
      kept.tiles.add(`${fresh[i]![0]}/${fresh[i]![1]}`);
    }
    await kept.engine.build();
    kept.heights = false;
  }
  if (q.walkSlopeK > 0 && !kept.heights) {
    // Without heights the walks are timed as flat: the streets still give their length and their path.
    try {
      const cells = await kept.engine.heightCells(HEIGHT_CELL_M);
      const heights: (number | null)[] = [];
      for (let i = 0; i < cells.length; i += HEIGHTS_PER_REQUEST) {
        const z = await q.fetchHeights(cells.slice(i, i + HEIGHTS_PER_REQUEST));
        for (const h of z) heights.push(typeof h === "number" && Number.isFinite(h) ? h : null);
      }
      await kept.engine.setHeights(HEIGHT_CELL_M, heights);
      kept.heights = true;
    } catch {
      /* flat */
    }
  }
}

/**
 * Purpose: route the walks of one question on the built network.
 * Output: `null` when no walk could be routed (A and B are off the streets that were loaded).
 */
export async function routeWalks(engine: WalkEngine, q: StreetWalkInputs): Promise<StreetWalks | null> {
  const { a, b } = q;
  if (!a || !b || !engine.walkPaths) return null;
  const settings = { walk_speed_kmh: q.walkSpeedKmh, walk_slope_k: q.walkSlopeK };
  const speed = Math.max(0.1, q.walkSpeedKmh / 3.6);
  const limit = (m: number) => (m * MAX_DETOUR + 2 * MARGIN_M) / speed;
  const near = (p: LonLat) =>
    q.stops.filter((s) => metresBetween(p, [s.stop_lon, s.stop_lat]) <= q.maxAccessM);
  const [fromA, toB] = [near(a), near(b)];
  const direct = metresBetween(a, b) <= q.maxWalkOnlyM;
  const at = (s: Stop): LonLat => [s.stop_lon, s.stop_lat];
  const out = await engine.walkPaths(
    a,
    [...fromA.map(at), ...(direct ? [b] : [])],
    true,
    limit(direct ? q.maxWalkOnlyM : q.maxAccessM),
    settings,
  );
  const back = await engine.walkPaths(b, toB.map(at), false, limit(q.maxAccessM), settings);
  const paths = new Map<string, LonLat[]>();
  const walks: RoutedWalks = { access: [], egress: [] };
  const list = (kind: "access" | "egress", stops: Stop[], found: (WalkPath | null)[]) =>
    stops.forEach((s, i) => {
      const w = found[i];
      if (!w) return;
      walks[kind].push({
        stop_id: s.stop_id,
        distance_m: w.distance_m,
        duration_s: Math.round(w.duration_s),
      });
      paths.set(walkKey(kind, s.stop_id), w.path);
    });
  list("access", fromA, out);
  list("egress", toB, back);
  const all = direct ? out[fromA.length] : null;
  if (all) {
    walks.direct_m = all.distance_m;
    walks.direct_s = Math.round(all.duration_s);
    paths.set(walkKey("direct"), all.path);
  }
  return paths.size ? { walks, paths } : null;
}

/**
 * Purpose: the walks of the question from A to B along the streets, loaded as A and B are set. The streets
 * loaded so far are kept, so moving A or B within them asks for no more tiles.
 * Output: the state and, once ready, the routed walks; `null` walks mean the planner's own estimate applies.
 */
export function useStreetWalks(q: StreetWalkInputs): { state: StreetWalkState; walks: StreetWalks | null } {
  const [answer, setAnswer] = useState<{ state: StreetWalkState; walks: StreetWalks | null }>({
    state: "idle",
    walks: null,
  });
  const kept = useRef<Kept | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(q);
  latest.current = q;
  const { a, b, stops, maxAccessM, maxWalkOnlyM, walkSpeedKmh, walkSlopeK, loadWalk } = q;
  useEffect(() => {
    if (!a || !b || !loadWalk) {
      setAnswer({ state: "idle", walks: null });
      return;
    }
    let live = true;
    const alive = () => live;
    setAnswer({ state: "loading", walks: null });
    // One question at a time: the engine is built and asked in turn.
    queue.current = queue.current.then(async () => {
      if (!live) return;
      const now = latest.current;
      try {
        const tiles = questionTiles(a, b, maxAccessM, maxWalkOnlyM);
        if (tiles.length > MAX_TILES) throw new Error("too many street tiles");
        kept.current ??= { engine: await loadWalk(), tiles: new Set(), heights: false };
        await loadStreets(kept.current, tiles, now, alive);
        if (!live) return;
        const walks = await routeWalks(kept.current.engine, now);
        if (live) setAnswer({ state: walks ? "ready" : "failed", walks });
      } catch {
        if (live) setAnswer({ state: "failed", walks: null });
      }
    });
    return () => {
      live = false;
    };
  }, [a, b, stops, maxAccessM, maxWalkOnlyM, walkSpeedKmh, walkSlopeK, loadWalk]);
  useEffect(
    () => () => {
      void queue.current.then(() => {
        kept.current?.engine.dispose();
        kept.current = null;
      });
    },
    [],
  );
  return answer;
}
