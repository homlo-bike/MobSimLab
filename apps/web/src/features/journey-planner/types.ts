/**
 * Types of the JSON exchanged with the journey-planner WebAssembly module (Rust crate `journey-planner`,
 * ADR-0034). The timetable follows `contracts/published-timetable.schema.json` (GTFS names).
 */
import type { EngineMsg } from "../../i18n/engine";

export type LonLat = [number, number];

export interface Stop {
  stop_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
  parent_station?: string;
  platform_code?: string;
  /** Ground height in metres (not GTFS); walks to and from the stop are timed on its slope. */
  elevation_m?: number;
  /** GTFS: 1 step-free, 2 not; absent: unknown. Step-free journeys use only stops with 1. */
  wheelchair_boarding?: 1 | 2;
}

export interface Route {
  route_id: string;
  route_short_name: string;
  mode: string;
  route_color?: string;
}

export interface StopTime {
  stop_id: string;
  stop_sequence: number;
  arrival_time: number;
  departure_time: number;
  pickup_type?: number;
  drop_off_type?: number;
}

export interface Trip {
  trip_id: string;
  route_id: string;
  direction_id?: number;
  service_id?: string;
  block_id?: string;
  stop_times: StopTime[];
}

export interface Transfer {
  from_stop_id: string;
  to_stop_id: string;
  /** GTFS: 0 recommended, 1 timed (guaranteed), 2 minimum time, 3 not possible. */
  transfer_type?: number;
  min_transfer_time?: number;
  max_wait_s?: number;
  estimated?: boolean;
}

export type PeriodKind = "peak" | "off_peak";

export interface Period {
  start_time: number;
  end_time: number;
  headway_secs: number;
  offset_secs?: number;
  kind: PeriodKind;
}

export interface PatternStop {
  stop_id: string;
  run_time: number;
  dwell_time: number;
}

export interface FrequencyPattern {
  pattern_id: string;
  route_id: string;
  direction_id?: number;
  service_id?: string;
  stops: PatternStop[];
  periods: Period[];
}

export interface Timetable {
  stops: Stop[];
  routes: Route[];
  trips: Trip[];
  transfers: Transfer[];
  frequency_patterns: FrequencyPattern[];
}

export interface Settings {
  walk_speed_kmh: number;
  walk_detour_factor: number;
  /** `journey.walk_slope_k`: steepness term of Tobler's hiking function; 0 times walks as flat. */
  walk_slope_k: number;
  max_access_m: number;
  max_transfer_m: number;
  /** Stops with the same name within this distance are one station (a bus stop named like the railway station). */
  same_name_station_m: number;
  max_walk_only_m: number;
  min_change_s: number;
  level_change_s: number;
  max_rides: number;
  service_id: string | null;
  arrive_by_window_s: number;
  /** Journeys only board and alight at step-free stops (`wheelchair_boarding` 1). */
  step_free: boolean;
}

export type TimeMode = "depart_at" | "arrive_by";

export interface Query {
  from: LonLat;
  to: LonLat;
  /** Ground heights of A and B in metres, when known: walks from A and to B are timed on their slope. */
  from_elevation_m?: number;
  to_elevation_m?: number;
  time_s: number;
  mode: TimeMode;
}

export interface ProfileQuery {
  from: LonLat;
  to: LonLat;
  /** Ground heights of A and B in metres, when known: walks from A and to B are timed on their slope. */
  from_elevation_m?: number;
  to_elevation_m?: number;
  mode: TimeMode;
  start_s: number;
  end_s: number;
  step_s: number;
}

/** One walk routed along the streets between A or B and a stop. */
export interface RoutedWalk {
  stop_id: string;
  distance_m: number;
  duration_s: number;
}

/** How a journey reaches its first station: by car to a park and ride station, or by bicycle. */
export type ParkMode = "car" | "bike";

/** A drive or ride along the streets from A to a station where the car or bicycle is parked. */
export interface RoutedPark {
  stop_id: string;
  mode: ParkMode;
  distance_m: number;
  /** Driving or cycling, then parking and walking to the platform, s (`park_s` included). */
  duration_s: number;
  /** Time to park and walk to the platform, s. */
  park_s: number;
}

/** A walk at a change from one stop to another routed along the streets. */
export interface RoutedTransfer {
  from_stop_id: string;
  to_stop_id: string;
  distance_m: number;
  duration_s: number;
}

/**
 * The walks of one question routed along the streets (the walk graph). They replace the planner's straight
 * line times the detour factor; a stop or change that is not listed keeps that estimate.
 */
export interface RoutedWalks {
  access: RoutedWalk[];
  egress: RoutedWalk[];
  /** Walks at a change; a change time set by the timetable stays. */
  transfers?: RoutedTransfer[];
  direct_m?: number;
  direct_s?: number;
  /** Drives or rides from A to stations to park at; the journey may start with one instead of a walk. */
  park?: RoutedPark[];
}

export interface Place {
  name: string;
  stop_id?: string;
  platform_code?: string;
  lon: number;
  lat: number;
}

export type Leg =
  | {
      type: "walk";
      kind: "access" | "transfer" | "egress" | "direct";
      from: Place;
      to: Place;
      start_s: number;
      end_s: number;
      distance_m: number;
    }
  | { type: "wait"; kind: "initial" | "transfer"; at: Place; start_s: number; end_s: number }
  | {
      type: "park_ride";
      mode: ParkMode;
      from: Place;
      to: Place;
      start_s: number;
      end_s: number;
      distance_m: number;
      /** Of `end_s - start_s`: time to park and walk to the platform. */
      park_s: number;
    }
  | {
      type: "ride";
      route_id: string;
      route_short_name: string;
      mode: string;
      route_color?: string;
      trip_id: string;
      from: Place;
      to: Place;
      start_s: number;
      end_s: number;
      intermediate_stops: number;
      guaranteed: boolean;
    };

export interface Breakdown {
  walk_s: number;
  wait_s: number;
  in_vehicle_s: number;
  transfer_walk_s: number;
  transfer_wait_s: number;
  early_arrival_s: number;
  /** Driving or cycling to the station and parking (park and ride, bike and ride). */
  park_ride_s?: number;
}

export interface Journey {
  query_s: number;
  depart_s: number;
  leave_s: number;
  arrive_s: number;
  total_s: number;
  door_to_door_s: number;
  rides: number;
  transfers: number;
  walk_m: number;
  breakdown: Breakdown;
  legs: Leg[];
}

export interface Plan {
  query: Query;
  journeys: Journey[];
  /** No journey by transit was found, so the one journey is a walk all the way. */
  walk_only?: boolean;
}

export interface ProfilePoint {
  time_s: number;
  journey: Journey | null;
}

export interface NetworkSummary {
  stops: number;
  routes: number;
  trips: number;
  raptor_routes: number;
  footpaths: number;
  /** Stations with more than one stop. */
  stations?: number;
  /** Stops joined into a station because they share its name. */
  joined_by_name?: number;
  first_departure_s: number | null;
  last_arrival_s: number | null;
  warnings: string[];
  /** The warnings as keys and values, for the user's language. */
  warning_msgs?: EngineMsg[];
}

/**
 * The planner as the panel sees it. In the browser it runs in a Web Worker, so its answers may be promises:
 * callers `await` them (or use `useAnswer`).
 */
export interface PlannerEngine {
  summary(): NetworkSummary | Promise<NetworkSummary>;
  plan(q: Query): Plan | Promise<Plan>;
  profile(q: ProfileQuery): ProfilePoint[] | Promise<ProfilePoint[]>;
  /** `plan` with the walks from A and to B taken from the streets. Absent: `plan` is asked. */
  planWithWalks?(q: Query, walks: RoutedWalks): Plan | Promise<Plan>;
  /** `profile` with the walks from A and to B taken from the streets. Absent: `profile` is asked. */
  profileWithWalks?(q: ProfileQuery, walks: RoutedWalks): ProfilePoint[] | Promise<ProfilePoint[]>;
  dispose(): void;
}

/** Compiles a timetable into a planner. */
export type PlannerLoader = (timetable: Timetable, settings: Partial<Settings>) => Promise<PlannerEngine>;

/** Earliest arrival at every stop from one point (accessibility, benefit tables). */
export interface Reach {
  stop_ids: string[];
  /** Seconds after midnight, or null where the stop cannot be reached. */
  arrive_s: (number | null)[];
}

/** A compiled timetable that answers "how soon can I be at each stop". */
export interface ReachEngine {
  reach(from: LonLat, t0: number): Reach;
  /**
   * The same as `reach` for many questions in a row: the stop ids once (`stopIds`), then seconds after
   * midnight per stop in that order, -1 where the stop cannot be reached. Absent: `reach` is used.
   */
  stopIds?(): string[] | Promise<string[]>;
  reachTimes?(from: LonLat, t0: number): Float64Array;
  /**
   * `reachTimes` for several departure times at once, answered later: an engine that runs in a Web Worker has
   * this, and the benefit tables then ask it once per zone. Absent: `reachTimes` or `reach` is used.
   */
  reachMany?(from: LonLat, t0s: readonly number[]): Promise<Float64Array[]>;
  dispose(): void;
}

/** Compiles a timetable for reach questions. */
export type ReachLoader = (timetable: Timetable, settings: Partial<Settings>) => Promise<ReachEngine>;
