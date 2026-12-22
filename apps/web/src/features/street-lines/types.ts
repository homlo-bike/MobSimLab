import type { EngineMsg } from "../../i18n/engine";
/** Types of the JSON returned by the street-routing WebAssembly module (Rust `LineView`). */

import type { JunctionSetup, StreetSetup } from "../street-setup/types";

export type Mode = "bus" | "brt" | "trolleybus" | "intercity_bus";
export type PointKind = "via" | "stop" | "end_stop";
export type Status = "ok" | "warning" | "error";
export type LonLat = [number, number];

export interface VehicleProfile {
  mode: Mode;
  height_m: number;
  weight_t: number;
  length_m: number;
  max_speed_kmh: number;
  battery_range_m: number;
  doors_both_sides: boolean;
}

/** A street vehicle of the catalogue (generated into vehicles.ts by tools/vehicles/street_vehicles.py). */
export interface CatalogueVehicle {
  id: string;
  name: string;
  mode: Mode;
  length_m: number;
  /** Null when the catalogue has no height; the mode's profile height then stays. */
  height_m: number | null;
  /** Loaded weight, t; null when the catalogue has none. */
  weight_t: number | null;
  top_speed_kmh: number;
  /** Seats plus standing places at the mode's planning density. */
  capacity: number;
  /** Body width, m (2.55 m when the catalogue has none). */
  width_m: number;
  /** Articulation joints: 0 rigid, 1 articulated, 2 double articulated. */
  articulations: number;
  /** Axle positions from the front, m; null when the catalogue has none. */
  axles_m: number[] | null;
  /** Kerb-to-kerb turning circle, m; null when the catalogue has none. */
  turning_circle_m: number | null;
  /** Energy source (`battery`, `diesel`, `overhead-dc`, `dual`…); null when unknown. */
  energy: string | null;
  /**
   * Electric vehicles: change to the propulsion noise term against a diesel vehicle, dB (negative is
   * quieter). Absent or null: the project's `noise.electric_road_propulsion_delta_db` applies.
   */
  noise_delta_db?: number | null;
  /** Traction power, kW; absent when the catalogue has none (the replay then uses its mode's usual power). */
  power_kw?: number;
}

export interface RoutingRules {
  traffic_side: "right" | "left";
  detour_warn_m: number;
  detour_warn_ratio: number;
  grouping_distance_m: number;
  max_snap_m: number;
  /** Warn when a direction is longer than this many times the straight distance between its end stops. */
  directness_warn_ratio?: number;
  /** Directions whose end stops are closer than this (m, straight) are not checked for directness. */
  directness_min_m?: number;
  /** Warn when a stop is closer than this (m, along the street) to the junction ahead; 0 turns it off. */
  stop_junction_clearance_m?: number;
}

export interface PointView {
  id: number;
  seq: number;
  kind: PointKind;
  name: string;
  lonlat: LonLat;
  status: Status;
  message: string | null;
  /** The same as an engine message, for the app language. */
  message_msg?: EngineMsg | null;
  bearing_deg: number | null;
  /** Stops: the waiting area on the sidewalk beside the kerb. */
  bay: LonLat[] | null;
  /** Stops: how the stop is built (absent in lines saved before stop designs). */
  design?: StopDesign;
  /** Stops built as a bay: the recess in the sidewalk where the vehicle stands. */
  recess?: LonLat[] | null;
}

/** How a stop is built: the vehicle stops in the kerb lane, or pulls into a bay cut into the sidewalk. */
export type StopDesign = "curbside" | "bay";

export interface LegView {
  index: number;
  from: number;
  to: number;
  coords: LonLat[];
  /**
   * Legal speed on each segment of `coords` (from point i to point i + 1), km/h, capped at the vehicle's top
   * speed; empty when the leg failed, absent in lines routed before it was kept.
   */
  speeds_kmh?: number[];
  /**
   * The same route in the kerb-side lane of the direction driven, for drawing at street level; empty when the
   * leg failed, and missing in lines saved before it existed (`coords` is drawn then).
   */
  lane_coords?: LonLat[];
  length_m: number;
  time_s: number;
  direct_m: number | null;
  status: Status;
  message: string | null;
  /** The same as an engine message, for the app language. */
  message_msg?: EngineMsg | null;
  ways: number[];
  /** Expected wait at level crossings on this leg, s (included in `time_s`). */
  crossing_wait_s: number;
  level_crossings: { crossing: number; passes: number; wait_s: number }[];
  /** Waits at junctions on this leg; `wait_s` is included in `time_s` (absent in lines saved before). */
  junction_waits?: JunctionWaitView;
  /** Of `time_s`, the expected delay in main-road traffic, s. */
  traffic_delay_s?: number;
  /** Metres on main roads in the general traffic. */
  mixed_traffic_m?: number;
  /** Metres on main roads in a bus lane. */
  bus_lane_m?: number;
  /**
   * The route as drawn when it runs along streets the GIS tab's street layouts close to buses, which the
   * leg now goes round (Rust `line::SetupDetour`); absent or null otherwise.
   */
  setup_detour?: SetupDetour | null;
}

/** The way a leg would go along streets the street layouts close to buses. */
export interface SetupDetour {
  coords: LonLat[];
  /** Names of the closed streets, in order ("" for an unnamed one). */
  streets: string[];
  /** Their OSM way ids. */
  ways: number[];
  /** How much longer the leg is because of the closures, m; null when it has no route now. */
  extra_m: number | null;
}

/** Expected wait of a bus at one level crossing (Rust `crossings::CrossingWait`). */
export interface CrossingWait {
  /** Per pass in the peak (the timetable's busiest hour), s; added to running times. */
  wait_s: number;
  /** Per pass off-peak (the timetable's day average), s. */
  off_peak_wait_s: number;
  closed_share: number;
  closures_per_hour: number;
  mean_closure_s: number;
  /** Start of the busiest hour, s after midnight (timetable only). */
  peak_hour_s: number | null;
  source: "timetable" | "assumed" | "mixed";
}

/** A level crossing with a railway that the line passes. */
export interface LineCrossingView {
  ids: string[];
  street: string;
  modes: string[];
  protection: "barriers" | "traffic_signals";
  lonlat: LonLat;
  wait: CrossingWait;
  passes: number;
  /** Expected wait per circuit, s. */
  wait_s: number;
}

export interface DirectionView {
  direction: number;
  stops: number[];
  legs: number[];
  length_m: number;
  time_s: number;
  /** Straight distance between the first and last stop, m (0 on a circular line; absent in lines saved before). */
  straight_m?: number;
  /** Route directness, length over straight distance; null on a circular line or a short one. */
  directness?: number | null;
}

export interface StationGroupView {
  name: string;
  stops: number[];
}

export interface DepotTripView {
  kind: "pull_out" | "pull_in";
  stop: number;
  coords: LonLat[];
  length_m: number;
  time_s: number;
  crossing_wait_s: number;
  status: Status;
  message: string | null;
  /** The same as an engine message, for the app language. */
  message_msg?: EngineMsg | null;
}

export interface LineView {
  points: PointView[];
  legs: LegView[];
  directions: DirectionView[];
  station_groups: StationGroupView[];
  depot: LonLat | null;
  depot_trips: DepotTripView[];
  issues: string[];
  /** The same as engine messages, one per entry of `issues`. */
  issue_msgs?: EngineMsg[];
  length_m: number;
  /** Running time, s, with the expected wait at level crossings. */
  time_s: number;
  level_crossings: LineCrossingView[];
  /** Expected wait at level crossings per circuit, s (included in `time_s`). */
  crossing_wait_s: number;
  /** Waits at junctions per circuit; `wait_s` is included in `time_s` (absent in lines saved before). */
  junction_waits?: JunctionWaitView;
  /** Of `time_s`, the expected delay in main-road traffic over the circuit, s. */
  traffic_delay_s?: number;
  /** Circuit metres on main roads in the general traffic. */
  mixed_traffic_m?: number;
  /** Circuit metres on main roads in a bus lane. */
  bus_lane_m?: number;
  /** Main roads driven in the general traffic, longest first. */
  mixed_streets?: { way: number; name: string; length_m: number }[];
}

/** The routing engine as the editor sees it. Every edit returns the new line view. */
export interface StreetEngine {
  /** Adds the streets of one tile (OSM XML); call `rebuild` after a batch. */
  addOsm(xml: string): void;
  /** Names the streets added afterwards in a language where OSM has it (`name:en`); absent in test engines. */
  setLanguage?(lang: string): void;
  /** Rebuilds the network from all tiles so far and re-routes the line. */
  rebuild(): LineView;
  ready(): boolean;
  view(): LineView;
  insertPoint(seq: number, lonlat: LonLat, kind: PointKind): LineView;
  movePoint(id: number, lonlat: LonLat): LineView;
  deletePoint(id: number): LineView;
  clear(): LineView;
  setKind(id: number, kind: PointKind): LineView;
  /** Puts a stop on the other sidewalk of its street. */
  switchSide(id: number): LineView;
  /** Metres the circuit gains (positive) or saves (negative) with the stop on the other sidewalk; NaN when unknown. */
  sideCost(id: number): number;
  /** The route of a short turn from point `from` to point `to` (ids); null when a point is not on the line. */
  turnLeg?(from: number, to: number): LegView | null;
  setName(id: number, name: string): LineView;
  /** Sets how a stop is built. */
  setDesign(id: number, design: StopDesign): LineView;
  setDepot(lonlat: LonLat): LineView;
  clearDepot(): LineView;
  /** Depot runs start at the nearest of `exits` and end at the nearest of `entrances` (a shared depot's gates). */
  setDepotGates(exits: LonLat[], entrances: LonLat[]): LineView;
  /**
   * The dead run on the streets loaded from each depot to the line: the shortest pull-out from its exit gates
   * to one of the line's terminals, m (null: no way found, or a gate off the streets loaded). Same order.
   */
  depotDeadRuns?(depots: { id: string; exits: LonLat[] }[]): { depot: string; length_m: number | null }[];
  optimise(): LineView;
  setSettings(profile: VehicleProfile, rules: RoutingRules): LineView;
  /**
   * Level crossings from a track topology (JSON text, contracts/rail-topology.schema.json) with rail
   * timetable closures (contracts/level-crossing-closures.schema.json, or ""); "" removes them.
   */
  setLevelCrossings(topology: string, closures: string): LineView;
  /** Applies the planner's street setups from the GIS tab and re-routes. */
  setStreetSetups(setups: readonly StreetSetup[]): LineView;
  /** Uses the project's delays in traffic (shares of the free-flow running time) and re-routes. */
  setDelayShares?(delays: DelayShares): LineView;
  /** Applies the planner's junction setups from the GIS tab (lights, stop signs, priority crossings). */
  setJunctions?(junctions: readonly JunctionSetup[]): LineView;
  /** Uses the expected waits at junctions by their control. */
  setJunctionWaits?(waits: JunctionWaits): LineView;
  /** Roads the current vehicle may use, as GeoJSON with `oneway`, `wire` and `bus_lane` properties. */
  usableRoads(): object;
  defaultProfile(mode: Mode): VehicleProfile;
  defaultRules(): RoutingRules;
  dispose(): void;
}

/** Expected delay in traffic as shares of the free-flow running time (Project preferences). */
/** Expected waits of a bus at junctions by their control (Rust `junctions::JunctionWaits`), s. */
export interface JunctionWaits {
  /** At traffic lights (`street.junction_wait_signals_s`). */
  signals_s: number;
  /** At a STOP sign from a side street of a two-way stop (`street.junction_wait_stop_s`). */
  stop_s: number;
  /** At an all-way stop (`street.junction_wait_all_way_stop_s`). */
  all_way_stop_s: number;
  /** Slowing down for a zebra crossing where people go first (`street.junction_wait_zebra_s`). */
  zebra_s: number;
  /** How long one person on the crossing holds a bus up (`street.zebra_person_hold_s`). */
  zebra_person_s: number;
  /** People per hour across a junction's crossings without its own number (`road.crossing_pedestrians_per_hour`). */
  people_per_hour: number;
}

/** The waits at junctions the street line tool uses, and the share of the traffic delay they replace. */
export interface JunctionTiming {
  waits: JunctionWaits;
  /**
   * Share of the delay in a main road's traffic that is waiting at lights (`street.mixed_traffic_signal_share`):
   * taken out of the traffic delay, as the lights are counted per junction.
   */
  signal_share: number;
}

/** The waits at junctions on a route (Rust `junctions::JunctionWaitView`). */
export interface JunctionWaitView {
  /** Traffic lights passed. */
  signals: number;
  /** STOP signs of two-way stops the bus stops at. */
  stops: number;
  all_way_stops: number;
  /** Zebra crossings where people go first. */
  zebras: number;
  /** Expected wait at all of them, s (part of the running time). */
  wait_s: number;
}

export interface DelayShares {
  /** In a main road's general traffic (`street.mixed_traffic_delay_share`). */
  mixed_traffic: number;
  /** In a painted bus or tram lane (`street.bus_lane_delay_share`). */
  bus_lane: number;
}

/** Creates an engine with no streets loaded yet. */
export type EngineLoader = () => Promise<StreetEngine>;

/** Fetches the OSM XML of one street tile. */
/** Fetch one zoom-14 street tile as OSM XML; `light` asks for its main roads only. */
export type TileFetcher = (x: number, y: number, light?: boolean) => Promise<string>;

/**
 * The tiles of a project with "Main roads and railways only" polygons, as `x/y` keys: `main` the corridor tiles
 * (served light anyway), `full` the tiles of its Full polygons, loaded light so routes run through towns.
 */
export interface CorridorTiles {
  main: string[];
  full: string[];
}
