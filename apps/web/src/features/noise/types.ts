/** Types of the noise plugin's `noise_estimate` calculation (Rust `noise::EstimateInput`, `noise-wasm`). */

import type { EngineMsg } from "../../i18n/engine";

export type LonLat = [number, number];
export type NoiseMode =
  | "bus"
  | "brt"
  | "trolleybus"
  | "intercity_bus"
  | "tram"
  | "light_rail"
  | "metro"
  | "commuter_rail"
  | "regional_rail"
  | "long_distance_rail"
  | "high_speed_rail";
export type Indicator = "lden" | "lnight";
/** Level of detail of the flows and speeds (ADR-0038 §4). */
export type InputLevel = "planned" | "timetabled" | "simulated";

/** Vehicles per hour in each period (day 07–19, evening 19–23, night 23–07 average). */
export interface Flows {
  day: number;
  evening: number;
  night: number;
}

export interface NoiseRange {
  from_m: number;
  to_m: number;
  kind: "underground" | "bridge" | "embedded" | "switch";
  height_m?: number;
}

/** One drawn line as a noise source. */
export interface NoiseLine {
  id: string;
  label?: string;
  mode: NoiseMode;
  electric?: boolean;
  /**
   * Electric road vehicles: the vehicle's own change to the propulsion noise term, dB, in place of
   * `noise.electric_road_propulsion_delta_db` (absent or null: that parameter applies).
   */
  electric_delta_db?: number | null;
  vehicle_length_m: number;
  flows: Flows;
  /** Vehicles in each clock hour 0–23 (timetabled and simulated input); replaces `flows` when given. */
  hourly?: number[];
  points: LonLat[];
  /** `[chainage m, km/h]` along the line. */
  speed?: [number, number][];
  speed_kmh?: number;
  ranges?: NoiseRange[];
  stops_m?: number[];
}

/**
 * A fixed source (Rust `noise::PointSourceInput`): a cable car tower or station, a ferry at a pier, or a leg of a
 * ferry route with the vessels' time there spread over the hour and their sound along the leg.
 */
export interface NoisePointSource {
  id: string;
  label?: string;
  /** Position, longitude and latitude. */
  p: LonLat;
  height_m: number;
  /** Noise parameter with the height, m, which then replaces `height_m`. */
  height_key?: string;
  /** Noise parameter with the sound power while operating, dB(A). */
  lw_key: string;
  /** Contexts to look the parameter up in, most specific first (`cable_car/3s`, `cable_car`). */
  context: string[];
  /** Share of each period it operates, or the mean number operating at once. */
  active: Flows;
  /** Speed of the vessels on a ferry route leg, m/s: the sound power under way rises with it. */
  speed_ms?: number;
  /** The leg a ferry's sound is spread along, as a line source (then `p` is only its start). */
  path?: LonLat[];
}

/** An OSM building footprint (API building tiles); the engine fills a missing height from storeys or a default. */
export interface NoiseBuilding {
  id: string;
  ring: LonLat[];
  height_m?: number;
  levels?: number;
  /** True when OSM tags it as housing, false for another use, absent when not said. */
  homes?: boolean;
}

/**
 * Ground heights on a regular grid (Copernicus GLO-30 through the terrain API): south-west sample
 * `x0` longitude, `y0` latitude, spacing `dx`, `dy` in degrees, heights row by row from the
 * south-west, longitude fastest; null where there is no data.
 */
export interface NoiseTerrain {
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  nx: number;
  ny: number;
  z: (number | null)[];
}

/**
 * People per cell (WorldPop through the population API): south-west corner `x0` longitude, `y0`
 * latitude, cell size `dx`, `dy` in degrees, rows from the south, longitude fastest.
 */
export interface NoisePopulation {
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  nx: number;
  ny: number;
  people: number[];
}

export interface NoiseInput {
  lines: NoiseLine[];
  /** Cable car towers and stations, ferry routes and piers. */
  point_sources?: NoisePointSource[];
  grid?: boolean;
  /** How far the map reaches from the lines, m; the editors leave it to the band edges. */
  grid_reach_m?: number;
  overrides?: Record<string, number>;
  /** Buildings that screen the map (GIS tab noise map). */
  buildings?: NoiseBuilding[];
  /** Ground heights the map stands on (GIS tab noise map). */
  terrain?: NoiseTerrain | null;
  /** People per cell, shared among the buildings; null estimates them from the building size. */
  population?: NoisePopulation | null;
  /** Level of detail of the flows and speeds, stored with the result. */
  input_level?: InputLevel;
  /** Points that set the map grid instead of the sources (two scenarios compared share them). */
  grid_cover?: LonLat[];
  /** Origin of the engine's local projection; two scenarios compared share it. */
  origin?: LonLat;
}

/**
 * Buildings, and the people living in them, counted by the reporting band (Directive 2002/49/EC
 * Annex VI) of their most exposed side.
 */
export interface NoiseExposure {
  count: number;
  /** Buildings the map reaches. */
  reached: number;
  lden: { from_db: number[]; buildings: number[]; people: number[] };
  lnight: { from_db: number[]; buildings: number[]; people: number[] };
  /** Residents: the source used, all of them, those in buildings the map reaches, and grid people in cells without a home building. */
  people: { source: "grid" | "building_size"; total: number; reached: number; unplaced: number } | null;
}

export interface NoiseBand {
  threshold_db: number;
  /** Median distance either side at the low, central and high end of the assumption ranges, m. */
  typical_m: [number, number, number];
  max_m: number;
  max_at: LonLat | null;
  probes: number;
}

export interface NoiseCheck {
  severity: "warning" | "info";
  text: string;
  /** The text as a key and values, for the user's language. */
  msg?: EngineMsg;
  at: LonLat | null;
  line: string | null;
}

export interface NoiseView {
  lden: NoiseBand;
  lnight: NoiseBand;
  checks: NoiseCheck[];
  /** Map picture corners: top left, top right, bottom right, bottom left. */
  image: {
    width: number;
    height: number;
    cell_m: number;
    coordinates: [LonLat, LonLat, LonLat, LonLat];
  } | null;
  input_level: InputLevel;
  /** With buildings only. */
  buildings?: NoiseExposure | null;
  /** `[L_den, L_night]` beside each input building, null where the map does not reach. */
  building_levels?: [number | null, number | null][];
  /** Whether terrain heights shaped the map (flat ground leaves it false). */
  terrain?: boolean;
}

/** The noise engine (WebAssembly), injectable for tests. */
export interface NoiseEngine {
  estimate(input: NoiseInput): NoiseView;
  /** RGBA pixels of the last estimate, north row first; colours start at `fromDb`. */
  image(indicator: Indicator, fromDb: number, alpha: number): Uint8Array;
  /** Grid levels of the last estimate in dB, rows from the south; NaN where not computed. */
  levels?(indicator: Indicator): Float32Array;
  dispose(): void;
}

export type NoiseEngineLoader = () => Promise<NoiseEngine>;
