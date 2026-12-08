/**
 * The walks of a journey along the streets: from A to the stops round it, from the stops round B to B, and
 * from A to B all the way, routed on the walk graph (the one walk coverage uses). The planner takes their
 * times and distances in place of the straight line times the detour factor, and the map draws their paths.
 * Walks between two stops at a change are routed once a plan uses them: the streets round both stops are
 * loaded, the walk is routed and the question is planned again with it.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { walkTiles } from "../walk/model";
import type { WalkEngine, WalkEngineLoader, WalkPath, WalkTileFetcher } from "../walk/types";
import type { HeightFetcher } from "./heights";
import type { ParkValues } from "./projectSettings";
import type { Leg, LonLat, ParkMode, RoutedPark, RoutedTransfer, RoutedWalks, Stop } from "./types";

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
  /** Walks avoid steps (step-free journeys). */
  stepFree?: boolean;
  loadWalk: WalkEngineLoader | null;
  fetchTile: WalkTileFetcher;
  fetchHeights: HeightFetcher;
  /** Stop pairs `[from, to]` of the walks at a change in the journeys planned so far. */
  changes?: readonly (readonly [string, string])[];
}

/** Purpose: the key a walk's path is kept under: the leg's kind and its stop. */
export function walkKey(kind: "access" | "egress" | "direct", stopId?: string): string {
  return kind === "direct" ? "direct" : `${kind}:${stopId ?? ""}`;
}

/** Purpose: the key the walk at a change from one stop to another is kept under. */
export function changeKey(fromStopId: string, toStopId: string): string {
  return `transfer:${fromStopId}>${toStopId}`;
}

/** Purpose: the stop pairs of the walks at a change in some journeys, each pair once. */
export function changeWalks(journeys: readonly { legs: readonly Leg[] }[]): [string, string][] {
  const seen = new Map<string, [string, string]>();
  for (const j of journeys)
    for (const l of j.legs) {
      const from = l.type === "walk" && l.kind === "transfer" ? l.from.stop_id : undefined;
      const to = l.type === "walk" ? l.to.stop_id : undefined;
      if (from && to && from !== to) seen.set(changeKey(from, to), [from, to]);
    }
  return [...seen.values()];
}

/** Purpose: the path of a journey's walk along the streets, when it was routed. */
export function walkLegPath(
  leg: Extract<Leg, { type: "walk" }>,
  paths: ReadonlyMap<string, LonLat[]> | undefined,
): LonLat[] | null {
  if (!paths) return null;
  if (leg.kind === "transfer")
    return leg.from.stop_id && leg.to.stop_id
      ? (paths.get(changeKey(leg.from.stop_id, leg.to.stop_id)) ?? null)
      : null;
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
  const settings = { walk_speed_kmh: q.walkSpeedKmh, walk_slope_k: q.walkSlopeK, step_free: !!q.stepFree };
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

/** A walk at a change routed along the streets; `null` when the streets do not join the two stops. */
type ChangeWalk = { walk: RoutedTransfer; path: LonLat[] } | null;

/**
 * Purpose: route walks at a change on the kept network, loading the streets round each pair first.
 * Pairs whose streets would take the network past `MAX_TILES` are left to the planner's estimate (not kept,
 * so a later question may route them). Output: the routed walks by `changeKey`.
 */
async function routeChanges(
  kept: Kept,
  pairs: readonly (readonly [string, string])[],
  q: StreetWalkInputs,
  alive: () => boolean,
): Promise<Map<string, ChangeWalk>> {
  const out = new Map<string, ChangeWalk>();
  const engine = kept.engine;
  if (!engine.walkPaths) return out;
  const byId = new Map(q.stops.map((s) => [s.stop_id, s] as const));
  const at = (s: Stop): LonLat => [s.stop_lon, s.stop_lat];
  const ends = pairs.flatMap(([f, t]) => {
    const from = byId.get(f);
    const to = byId.get(t);
    return from && to ? [{ key: changeKey(f, t), from: at(from), to: at(to) }] : [];
  });
  const tiles = new Set(kept.tiles);
  const need: [number, number][] = [];
  const fits = ends.filter((e) => {
    const fresh = walkTiles(boxRound([e.from, e.to], MARGIN_M)).filter(([x, y]) => !tiles.has(`${x}/${y}`));
    if (tiles.size + fresh.length > MAX_TILES) return false;
    for (const [x, y] of fresh) {
      tiles.add(`${x}/${y}`);
      need.push([x, y]);
    }
    return true;
  });
  if (!fits.length) return out;
  await loadStreets(kept, need, q, alive);
  if (!alive()) return out;
  const settings = { walk_speed_kmh: q.walkSpeedKmh, walk_slope_k: q.walkSlopeK, step_free: !!q.stepFree };
  const speed = Math.max(0.1, q.walkSpeedKmh / 3.6);
  for (const e of fits) {
    const limit = (metresBetween(e.from, e.to) * MAX_DETOUR + 2 * MARGIN_M) / speed;
    const [w] = await engine.walkPaths(e.from, [e.to], true, limit, settings);
    const [from_stop_id, to_stop_id] = e.key.slice("transfer:".length).split(">") as [string, string];
    out.set(
      e.key,
      w
        ? {
            walk: {
              from_stop_id,
              to_stop_id,
              distance_m: w.distance_m,
              duration_s: Math.round(w.duration_s),
            },
            path: w.path,
          }
        : null,
    );
  }
  return out;
}

/**
 * Purpose: the walks of the question from A to B along the streets, loaded as A and B are set. The streets
 * loaded so far are kept, so moving A or B within them asks for no more tiles. The walks at a change in
 * `changes` are routed as they come and added to the answer, so the question is planned again with them.
 * Output: the state and, once ready, the routed walks; `null` walks mean the planner's own estimate applies.
 */
export function useStreetWalks(q: StreetWalkInputs): { state: StreetWalkState; walks: StreetWalks | null } {
  const [answer, setAnswer] = useState<{ state: StreetWalkState; walks: StreetWalks | null }>({
    state: "idle",
    walks: null,
  });
  const kept = useRef<Kept | null>(null);
  /** Walks at a change routed so far, for the walking settings in `changeFor`. */
  const changed = useRef(new Map<string, ChangeWalk>());
  const changeFor = useRef("");
  const [changeVersion, setChangeVersion] = useState(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(q);
  latest.current = q;
  const { a, b, stops, maxAccessM, maxWalkOnlyM, walkSpeedKmh, walkSlopeK, loadWalk } = q;
  const stepFree = !!q.stepFree;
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
  }, [a, b, stops, maxAccessM, maxWalkOnlyM, walkSpeedKmh, walkSlopeK, stepFree, loadWalk]);
  const ready = answer.state === "ready";
  const pairsKey = JSON.stringify(q.changes ?? []);
  useEffect(() => {
    const walking = JSON.stringify([stops.length, walkSpeedKmh, walkSlopeK, stepFree]);
    if (changeFor.current !== walking) {
      changeFor.current = walking;
      changed.current = new Map();
    }
    const pairs = (JSON.parse(pairsKey) as [string, string][]).filter(
      ([f, t]) => !changed.current.has(changeKey(f, t)),
    );
    if (!ready || !pairs.length || !loadWalk) return;
    let live = true;
    const alive = () => live;
    queue.current = queue.current.then(async () => {
      if (!live || !kept.current) return;
      try {
        const found = await routeChanges(kept.current, pairs, latest.current, alive);
        if (!live || !found.size) return;
        for (const [k, w] of found) changed.current.set(k, w);
        setChangeVersion((v) => v + 1);
      } catch {
        /* the planner's estimate stays */
      }
    });
    return () => {
      live = false;
    };
  }, [ready, pairsKey, stops, walkSpeedKmh, walkSlopeK, stepFree, loadWalk]);
  useEffect(
    () => () => {
      void queue.current.then(() => {
        kept.current?.engine.dispose();
        kept.current = null;
      });
    },
    [],
  );
  const base = answer.walks;
  const walks = useMemo((): StreetWalks | null => {
    const routed = [...changed.current.entries()].filter(
      (e): e is [string, NonNullable<ChangeWalk>] => e[1] !== null,
    );
    if (!base || !routed.length) return base;
    const paths = new Map(base.paths);
    for (const [k, w] of routed) paths.set(k, w.path);
    return { walks: { ...base.walks, transfers: routed.map(([, w]) => w.walk) }, paths };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `changeVersion` marks new walks at a change
  }, [base, changeVersion]);
  return { state: answer.state, walks };
}

/** Stations a journey may drive or cycle to: the nearest this many. */
export const PARK_STATIONS = 8;
/** Most street tiles loaded for the drives or rides of one question. */
export const MAX_PARK_TILES = 64;

export interface ParkInputs {
  a: LonLat | null;
  /** How the journey reaches its first station; null: on foot. */
  mode: ParkMode | null;
  /** Stops the car or bicycle may be parked at (park and ride stations, or stops with bike parking). */
  stops: readonly Stop[];
  values: ParkValues;
  loadWalk: WalkEngineLoader | null;
  fetchTile: WalkTileFetcher;
}

/** The drives or rides from A to the stations, with their paths by stop id. */
export interface ParkRoutes {
  park: RoutedPark[];
  paths: ReadonlyMap<string, LonLat[]>;
}

/**
 * Purpose: the stops to route to from A, nearest first, and the street tiles along the way to each: the
 * nearest `PARK_STATIONS` within the longest trip, as long as their tiles stay within `MAX_PARK_TILES`.
 */
export function parkTargets(
  a: LonLat,
  stops: readonly Stop[],
  maxM: number,
): { stops: Stop[]; tiles: [number, number][] } {
  const near = stops
    .map((s) => ({ s, m: metresBetween(a, [s.stop_lon, s.stop_lat]) }))
    .filter((x) => x.m <= maxM)
    .sort((x, y) => x.m - y.m)
    .slice(0, PARK_STATIONS);
  const seen = new Set<string>();
  const tiles: [number, number][] = [];
  const out: Stop[] = [];
  for (const { s } of near) {
    const fresh = walkTiles(boxRound([a, [s.stop_lon, s.stop_lat]], MARGIN_M)).filter(
      ([x, y]) => !seen.has(`${x}/${y}`),
    );
    if (seen.size + fresh.length > MAX_PARK_TILES) continue;
    for (const [x, y] of fresh) {
      seen.add(`${x}/${y}`);
      tiles.push([x, y]);
    }
    out.push(s);
  }
  return { stops: out, tiles };
}

/**
 * Purpose: drive or cycle from A to each target along the streets open to cars or bicycles, at one speed,
 * then park. Trips longer than the longest allowed are left out.
 */
export async function routePark(
  engine: WalkEngine,
  a: LonLat,
  mode: ParkMode,
  stops: readonly Stop[],
  v: ParkValues,
): Promise<ParkRoutes> {
  const paths = new Map<string, LonLat[]>();
  const park: RoutedPark[] = [];
  if (!engine.walkPaths || !stops.length) return { park, paths };
  const speed = Math.max(0.1, v.speedKmh / 3.6);
  const found = await engine.walkPaths(
    a,
    stops.map((s) => [s.stop_lon, s.stop_lat] as LonLat),
    true,
    v.maxM / speed,
    { walk_speed_kmh: v.speedKmh, walk_slope_k: 0, step_free: false, crossing_delay_s: 0 },
  );
  stops.forEach((s, i) => {
    const w = found[i];
    if (!w || w.distance_m > v.maxM) return;
    park.push({
      stop_id: s.stop_id,
      mode,
      distance_m: w.distance_m,
      // Driving or cycling, then parking and walking to the platform.
      duration_s: Math.round(w.duration_s + v.parkS),
      park_s: Math.round(v.parkS),
    });
    paths.set(s.stop_id, w.path);
  });
  return { park, paths };
}

/** Whether the drives or rides are not asked, being loaded, loaded, or not available. */
export type ParkState = StreetWalkState;

/**
 * Purpose: the drives or rides from A to the stations where the car or bicycle may be parked, routed along
 * the streets as A, the way of getting there or the stations change. One street network per mode is kept
 * between questions (cars and bicycles use different streets).
 * Output: the state and, once ready, the routes (none when no station is within reach).
 */
export function useParkRoutes(q: ParkInputs): { state: ParkState; routes: ParkRoutes | null } {
  const [answer, setAnswer] = useState<{ state: ParkState; routes: ParkRoutes | null }>({
    state: "idle",
    routes: null,
  });
  const kept = useRef<Partial<Record<ParkMode, Kept>>>({});
  const queue = useRef<Promise<void>>(Promise.resolve());
  const { a, mode, stops, values, loadWalk, fetchTile } = q;
  const { speedKmh, maxM, parkS } = values;
  useEffect(() => {
    if (!a || !mode || !loadWalk) {
      setAnswer({ state: "idle", routes: null });
      return;
    }
    let live = true;
    const alive = () => live;
    setAnswer({ state: "loading", routes: null });
    queue.current = queue.current.then(async () => {
      if (!live) return;
      try {
        const v = { speedKmh, maxM, parkS };
        const target = parkTargets(a, stops, maxM);
        if (!target.stops.length) {
          if (live) setAnswer({ state: "ready", routes: { park: [], paths: new Map() } });
          return;
        }
        let k = kept.current[mode];
        if (!k) {
          const engine = await loadWalk();
          await engine.setProfile?.(mode === "car" ? "drive" : "cycle");
          k = kept.current[mode] = { engine, tiles: new Set(), heights: true };
        }
        // Flat: no heights are asked for (`walkSlopeK` 0).
        await loadStreets(
          k,
          target.tiles,
          { ...NO_WALK_INPUTS, fetchTile, walkSlopeK: 0, fetchHeights: NO_HEIGHTS },
          alive,
        );
        if (!live) return;
        const routes = await routePark(k.engine, a, mode, target.stops, v);
        if (live) setAnswer({ state: "ready", routes });
      } catch {
        if (live) setAnswer({ state: "failed", routes: null });
      }
    });
    return () => {
      live = false;
    };
  }, [a, mode, stops, speedKmh, maxM, parkS, loadWalk, fetchTile]);
  useEffect(
    () => () => {
      void queue.current.then(() => {
        for (const k of Object.values(kept.current)) k?.engine.dispose();
        kept.current = {};
      });
    },
    [],
  );
  return answer;
}

const NO_HEIGHTS: HeightFetcher = () => Promise.resolve([]);
const NO_WALK_INPUTS: StreetWalkInputs = {
  a: null,
  b: null,
  stops: [],
  maxAccessM: 0,
  maxWalkOnlyM: 0,
  walkSpeedKmh: 4.5,
  walkSlopeK: 0,
  loadWalk: null,
  fetchTile: () => Promise.resolve(""),
  fetchHeights: NO_HEIGHTS,
};
