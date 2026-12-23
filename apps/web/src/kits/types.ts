/** Types of the mode-kits WebAssembly module (crates/mode-kits); field names follow the Rust structs. */

import type { EngineMsg } from "../i18n/engine";

export type LonLat = [number, number];

export interface Issue {
  level: "error" | "warning" | "info";
  code: string;
  message: string;
  /** The message as a key and values, for the user's language. */
  msg?: EngineMsg;
  station?: number;
  section?: number;
  parameter?: string;
}

export interface SpanSystem {
  id: string;
  operation: "continuous" | "reversible";
  line_speed_ms: number;
  cabin_interval_s: number;
  cabin_capacity: number;
  max_span_m: number;
  max_station_angle_deg: number;
  min_clearance_m: number;
  recommended_clearance_m: number;
  tower_height_m: number;
  max_tower_height_m: number;
  station_rope_height_m: number;
  cabin_hang_m: number;
  sag_ratio: number;
  station_passage_s: number;
  terminal_dwell_s: number;
  reserve_share: number;
  capacity_ceiling_pphpd?: number;
  /** Within this distance of a station the cabin only has to clear the ground and buildings, m. */
  station_approach_m?: number;
  /** Prefix of the plugin parameters the findings name (default `ropeway`). */
  parameter_prefix?: string;
}

export type StationKind = "terminal" | "intermediate" | "angle";

export interface SpanStation {
  name: string;
  lonlat: LonLat;
  kind: StationKind;
  boarding: boolean;
  elevation_m: number;
}

export interface TowerInput {
  at_m: number;
  height_m?: number | null;
}

/** A point of the ground under a section, from the terrain model (crates/mode-kits `GroundSample`). */
export interface GroundSample {
  at_m: number;
  z_m: number;
  obstacle_m: number;
}

export interface SpanLine {
  stations: SpanStation[];
  system: SpanSystem;
  towers: (TowerInput[] | null)[];
  /** Per section: ground samples, or null for a straight line between the station heights. */
  ground?: (GroundSample[] | null)[];
}

export interface SpanView {
  stations: { kind: StationKind; boarding: boolean; at_m: number; deflection_deg: number }[];
  sections: {
    length_m: number;
    towers: { at_m: number; lonlat: LonLat; height_m: number; auto: boolean }[];
    spans_m: number[];
    min_clearance_m: number;
    manual: boolean;
  }[];
  profile: { at_m: number; ground_m: number; obstacle_m: number; rope_m: number; cabin_m: number }[];
  length_m: number;
  trip_time_s: number;
  headway_s: number;
  capacity_pphpd: number;
  cabin_spacing_m: number;
  cabins: number;
  tower_count: number;
  stops: { station: number; run_s: number; dwell_s: number }[];
  issues: Issue[];
}

export interface VesselType {
  id: string;
  service_speed_kn: number;
  berthing_s: number;
  boarding_pax_per_min_per_gangway: number;
  min_dwell_s: number;
  capacity: number;
  /** `ferry.air_draft_m`, for the bridge check. */
  air_draft_m?: number | null;
  /** `ferry.draught_m`, for the depth check. */
  draught_m?: number | null;
  /** `ferry.under_keel_clearance_m`, for the depth check. */
  under_keel_m?: number | null;
}

/** A ferry of the vehicle catalogue (vehicles/ferry/), as the ferry tool offers it (kits/vessels.ts). */
export interface CatalogueVessel {
  /** Catalogue file name, also the side view's id. */
  id: string;
  name: string;
  /** The ferry plugin's vessel type (`monohull`, `catamaran`, `hydrofoil`). */
  vessel_type: string;
  length_m: number;
  service_speed_kn: number;
  passengers: number;
  /** Null when the catalogue has none: the plugin's `ferry.draught_m` / `ferry.air_draft_m` apply. */
  draught_m: number | null;
  air_draft_m: number | null;
}

/** A cabin of the vehicle catalogue (vehicles/cable-car/), as the cable car tool offers it (kits/cabins.ts). */
export interface CatalogueCabin {
  /** Catalogue file name, also the side view's id. */
  id: string;
  name: string;
  /** The aerial-lift plugin's ropeway system (`mgd`, `2s`, `3s`, `funitel`, `pulsed`, `reversible`). */
  ropeway_system: string;
  length_m: number;
  /** Places per cabin, seated and standing. */
  places: number;
  /** Highest line speed of the system the cabin runs on, m/s: caps the plugin's line speed. */
  max_line_speed_ms: number;
}

export interface Pier {
  name: string;
  lonlat: LonLat;
  berths: number;
  gangways: number;
}

export interface WaterCall {
  pier: number;
  via: LonLat[];
}

export interface SpeedZone {
  name: string;
  ring: LonLat[];
  max_kn: number;
}

export interface WaterLine {
  piers: Pier[];
  calls: WaterCall[];
  vessel: VesselType;
  headway_s: number;
  layover_s: number;
  pax_per_call: number;
  speed_zones: SpeedZone[];
  check_window_s?: number;
  /** OpenStreetMap water, bridges and locks around the line, and GEBCO depths, for the route checks. */
  surroundings?: Surroundings | null;
}

/** A bridge from OpenStreetMap, for the water route checks. */
export interface WaterBridge {
  name: string;
  line: LonLat[];
  /** Height above the water a vessel passes under (closed), m; null when OpenStreetMap does not give it. */
  clearance_m: number | null;
  movable: boolean;
}

/** A lock (gate or chamber) from OpenStreetMap. */
export interface WaterLock {
  name: string;
  line: LonLat[];
}

/** A breakwater, mole or groyne from OpenStreetMap: a leg must not sail through it. */
export interface WaterBreakwater {
  name: string;
  line: LonLat[];
}

/** What lies around a ferry line (`mode_kits::water_checks::Surroundings`). */
export interface Surroundings {
  /** `[west, south, east, north]` the data covers. */
  bbox: [number, number, number, number];
  areas: LonLat[][];
  sea: LonLat[][];
  rivers: LonLat[][];
  bridges: WaterBridge[];
  locks: WaterLock[];
  /** Absent in surroundings fetched before breakwaters were checked. */
  breakwaters?: WaterBreakwater[];
  /** Depths (m below sea level, GEBCO) at the points the kit asked for. */
  depths: { lonlat: LonLat; depth_m: number | null }[];
}

export interface WaterStop {
  pier: number;
  run_s: number;
  dwell_s: number;
}

export interface WaterView {
  legs: { path: LonLat[]; length_m: number; sail_s: number; slow_m: number; time_s: number }[];
  length_m: number;
  trip_time_s: number;
  dwell_s: number;
  layover_first_s: number;
  layover_last_s: number;
  cycle_s: number;
  vessels: number;
  capacity_pphpd: number;
  directions: WaterStop[][];
  berths: { pier: number; berths: number; peak: number; holds: number; held_s: number }[];
  holds: number;
  held_s: number;
  /** Points on open sea whose depth the depth check needs. */
  depth_points: { leg: number; lonlat: LonLat }[];
  issues: Issue[];
}

/** The kits as the editors use them; tests can inject a fake. */
/** The on-demand system of the service zone kit, from the plugin's `drt.*` values. */
export interface ZoneSystem {
  speed_kmh: number;
  network_factor: number;
  stop_dwell_s: number;
  vehicle_places: number;
  target_utilisation: number;
  pooling_detour_share: number;
  max_wait_s: number;
  riders_per_request: number;
}

export interface ZoneInput {
  ring: LonLat[];
  requests_per_hour: number;
  fleet: number;
  start_s: number;
  end_s: number;
  system: ZoneSystem;
  parameter_prefix?: string;
}

/** The service zone kit's estimate (`mode_kits::zone::ZoneView`). */
export interface ZoneView {
  area_km2: number;
  mean_straight_km: number;
  mean_trip_km: number;
  vehicles_needed: number;
  utilisation: number;
  /** null when the fleet cannot keep up. */
  wait_s: number | null;
  ride_s: number;
  door_to_door_s: number | null;
  mean_occupancy: number;
  ride_s_per_km: number;
  ride_fixed_s: number;
  service_hours: number;
  requests_per_day: number;
  vehicle_hours_per_day: number;
  vehicle_km_per_day: number;
  issues: Issue[];
}

/** The dispatcher's limits (`mode_kits::dispatch::DispatchRules`), from the plugin's `drt.*` values. */
export interface DispatchRules {
  max_wait_s: number;
  max_detour_share: number;
  max_detour_fixed_s: number;
  seed?: number;
}

export interface DispatchHour {
  start_s: number;
  requests: number;
  served: number;
  mean_wait_s: number;
  busy_vehicles: number;
}

/** One simulated service day of a zone (`mode_kits::dispatch::DispatchResult`). */
export interface DispatchResult {
  requests: number;
  served: number;
  rejected: number;
  mean_wait_s: number;
  p90_wait_s: number;
  mean_ride_s: number;
  mean_detour_factor: number;
  vehicle_km: number;
  empty_share: number;
  mean_occupancy: number;
  riders_per_vehicle_hour: number;
  shared_share: number;
  hours: DispatchHour[];
}

/** The kits' answers: from the server later, or at once from kits in the page (tests). */
type Answer<T> = T | Promise<T>;

export interface Kits {
  buildSpanLine(line: SpanLine): Answer<SpanView>;
  buildWaterLine(line: WaterLine): Answer<WaterView>;
  estimateZone(zone: ZoneInput): Answer<ZoneView>;
  simulateZone(day: { zone: ZoneInput; rules: DispatchRules }): Answer<DispatchResult>;
}

export type KitsLoader = () => Promise<Kits>;
