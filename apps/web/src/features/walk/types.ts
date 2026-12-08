/**
 * Types of the JSON exchanged with the street-routing WebAssembly walk analysis (Rust crate `street-routing`,
 * module `walk`, ADR-0035 §5–§6), as the GIS tab uses it.
 */
import type { CoverageResult } from "@shared/walk-types";

export type LonLat = [number, number];

/** How people walk (`walk::WalkSettings`). */
export interface WalkSettings {
  walk_speed_kmh: number;
  crossing_delay_s: number;
  step_free: boolean;
  max_snap_m: number;
  /** `journey.walk_slope_k`: Tobler's steepness term; walks are timed on their slopes where heights are set. */
  walk_slope_k: number;
}

/** A stop or station (`walk::StopPoint`). */
export interface StopPoint {
  id: string;
  lon: number;
  lat: number;
}

/** A place where people are, with how many (`walk::DemandPoint`). */
export interface DemandPoint {
  lon: number;
  lat: number;
  weight: number;
}

/** `walk::CoverageRequest`. */
export interface CoverageRequest {
  stops: StopPoint[];
  groups: { label: string; stops: number[]; metric: "time" | "distance"; limit: number }[];
  demand: DemandPoint[] | null;
  study_area: [number, number, number, number];
  settings: WalkSettings;
  list_uncovered: number;
  street_cells_m: number | null;
}

export type { CoverageResult };

/** `walk::SpacingRequest`. */
export interface SpacingRequest {
  stops: StopPoint[];
  route: LonLat[] | null;
  guidance_m: [number, number] | null;
  settings: WalkSettings;
}

/** Summary statistics (`walk::Stats`). */
export interface Stats {
  count: number;
  mean: number;
  median: number;
  p10: number;
  p90: number;
  min: number;
  max: number;
}

/** `walk::SpacingResult`. */
export interface SpacingResult {
  geometry: "route" | "straight";
  segments: {
    from: string;
    to: string;
    along_m: number;
    straight_m: number;
    walk_m: number | null;
    flag: "short" | "long" | null;
  }[];
  along: Stats;
  walk: Stats;
  histogram: { from_m: number; to_m: number; count: number }[];
  short: number;
  long: number;
}

/** Which ways a street graph is built from (`walk::NetworkProfile`). */
export type NetworkProfile = "walk" | "cycle" | "drive";

/** The walk analysis engine: walk tiles go in with `addOsm`, then `build`. */
/** A junction's traffic lights as the planner set them: its OSM nodes, and whether it has lights. */
export interface JunctionSignals {
  nodes: number[];
  signals: boolean;
}

/**
 * The walk analysis as the GIS tab sees it. In the browser it runs in a Web Worker, so every call but `dispose`
 * may answer with a promise (also those without an answer): callers `await` each.
 */
export interface WalkEngine {
  /**
   * Which ways the next `build` uses: walkable ways (the default), ways open to bicycles, or roads open to cars
   * (the journey planner's ride or drive to a station). Absent: walkable ways only.
   */
  setProfile?(profile: NetworkProfile): unknown;
  addOsm(xml: string): unknown;
  /** The planner's junction setup (GIS tab): junctions given traffic lights or without them. Before `build`. */
  setJunctions(junctions: JunctionSignals[]): unknown;
  build(): unknown;
  ready(): boolean | Promise<boolean>;
  /** Points to take ground heights at: the middle of every `cellM` square holding a node of the built network. */
  heightCells(cellM: number): LonLat[] | Promise<LonLat[]>;
  /** Ground heights at `heightCells(cellM)`, in order (null: unknown); until the next `build`. Output: nodes given one. */
  setHeights(cellM: number, heights: (number | null)[]): number | Promise<number>;
  coverage(req: CoverageRequest): CoverageResult | Promise<CoverageResult>;
  /** The walk network within `maxMinutes` of the stops, each edge with `minutes` to the nearest one. */
  catchment(
    stops: StopPoint[],
    maxMinutes: number,
    settings: WalkSettings,
  ): CatchmentGeoJson | Promise<CatchmentGeoJson>;
  /**
   * The quickest walks between `point` and `others` along the built network, with their paths (journey
   * planner): `away` when people walk from the point, else to it; `limitS` the longest walk in seconds.
   * `null` where an end is off the network or the walk is longer.
   */
  walkPaths?(
    point: LonLat,
    others: LonLat[],
    away: boolean,
    limitS: number,
    settings: Partial<WalkSettings>,
  ): (WalkPath | null)[] | Promise<(WalkPath | null)[]>;
  /** Works without a walk network; then the on-foot distances stay empty. */
  spacing(req: SpacingRequest): SpacingResult | Promise<SpacingResult>;
  dispose(): void;
}

/** One walk along the walk network. */
export interface WalkPath {
  /** Metres, with the way to and from the network at both ends. */
  distance_m: number;
  /** Seconds, with slopes and waits at signalised crossings. */
  duration_s: number;
  /** In walking order, from one point to the other. */
  path: LonLat[];
}

export type WalkEngineLoader = () => Promise<WalkEngine>;

/** Fetches the OSM XML with the walkable ways of one zoom-14 tile. */
export type WalkTileFetcher = (x: number, y: number) => Promise<string>;

/** The walk network round the stops: one line per walkable edge with minutes to the nearest stop. */
export interface CatchmentGeoJson {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    geometry: { type: "LineString"; coordinates: LonLat[] };
    properties: { minutes: number; stop: string | null };
  }[];
}
