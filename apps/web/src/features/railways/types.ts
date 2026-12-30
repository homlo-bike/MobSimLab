/** The railway design document (Rust `rail_design::model`) and the view returned by the engine. */

import type { EngineMsg } from "../../i18n/engine";
import type { DayServices } from "../timetables/dayTypes";
import type { NightBand, ShortTurnTrips } from "../street-lines/serviceBands";
import type { Timetable } from "../journey-planner/types";
import type { StreetSetup } from "../street-setup/types";

export type RailMode =
  | "tram"
  | "light_rail"
  | "metro"
  | "commuter_rail"
  | "regional_rail"
  | "long_distance_rail"
  | "high_speed_rail";
/** Levels lowest first; a cutting is below the street but open (a trench between tunnels). */
export type Level = "underground2" | "underground" | "cutting" | "street" | "elevated" | "elevated2";
export type Power = "auto" | "overhead" | "third_rail" | "none";
export type TrackUse = "running" | "storage";
/** What trains stand on a storage track for. */
export type StorageRole = "layover" | "overnight" | "both";
export type Bed = "auto" | "ballast" | "embedded";
/** How underground stretches are built; auto: cut and cover on the first level, TBM on the second. */
export type TunnelMethod = "auto" | "cut_and_cover" | "tbm";

/**
 * What the project does to an existing railway a track is (cost estimate): keep, renew or upgrade; or abandoned, out
 * of use: drawn only, with no trains, checks or cost.
 */
export type ExistingTrack = "keep" | "renew" | "upgrade" | "abandoned";

/** What carries elevated stretches; auto: elevated guideway for tram, light rail and metro, else viaduct. */
export type Structure = "auto" | "elevated" | "viaduct" | "bridge";
export type SwitchKind = "turnout" | "double_junction" | "crossover" | "scissors" | "merge";
export type LonLat = [number, number];

export interface ModeParams {
  label: string;
  gauge_mm: number;
  design_speed_kmh: number;
  track_centre_m: number;
  clearance_marker_m: number;
  min_radius_m: number;
  recommended_radius_m: number;
  max_gradient_permille: number;
  vertical_radius_m: number;
  max_cant_mm: number;
  max_cant_deficiency_mm: number;
  platform_length_m: number;
  platform_height_mm: number;
  side_platform_width_m: number;
  island_platform_width_m: number;
  platform_edge_offset_m: number;
  track_beyond_platform_m: number;
  electrification: string;
  ocl_span_m: number;
  default_turnout: string;
  colour: string;
  [key: string]: number | string;
}

export interface Station {
  id: number;
  name: string;
  x: number;
  y: number;
  rotation_deg: number;
  level: Level;
  side_platforms: number;
  island_platforms: number;
  platform_length_m: number;
  /** Railway system; absent = the network's mode. */
  mode?: RailMode | null;
  /** Facilities (step-free access, elevators and so on; `stations/features.tsx`), shown in the Schematic tab. */
  features?: string[];
  /** The station re-uses an existing structure (an old station box or hall): costed as refurbished, not new. */
  existing?: boolean;
  /**
   * The planner separated it from the stations and stops next to it (O54): it keeps a name of its own and is
   * not renamed with them. Absent = one station with every stop and station within the grouping distance.
   */
  separate?: boolean;
  /** The planner's own notes on this element (reasoning, sources); absent = none. Not used in any calculation. */
  note?: string;
  /** Radius of the station's one constant curve, m: positive turns left looking along the rotation; absent = straight. */
  curve_radius_m?: number | null;
  /** The ends behind and ahead of the rotation: parallel (absent) or tapered. */
  ends?: [StationEnd, StationEnd];
}

/** One end of a station: the tracks round an island close up to the normal spacing when tapered. */
export interface StationEnd {
  taper?: boolean;
  /** How far past the platform end the tracks are back at the normal spacing, m; absent = automatic. */
  taper_length_m?: number | null;
}

export type Anchor =
  | { type: "free"; x: number; y: number; level?: Level | null }
  | { type: "station"; station: number; end: number; tracks: number[] }
  | { type: "switch"; switch: number; leg: number };

export interface Pi {
  x: number;
  y: number;
  radius_m?: number | null;
  /** Length of each transition (clothoid), m; worked out from the speed and cant when absent. */
  transition_m?: number | null;
  level?: Level | null;
}

/** A bridge, viaduct or tunnel on a stretch of a track. */
export interface StructureSpan {
  from_m: number;
  to_m: number;
  kind: "bridge" | "viaduct" | "tunnel";
  /** Rail top on it, m above sea level; absent = a straight grade between the rail tops at its ends. */
  rail_m?: number | null;
}

export interface Track {
  id: number;
  name: string;
  start: Anchor;
  end: Anchor | null;
  points: Pi[];
  tracks: 1 | 2;
  level: Level;
  power: Power;
  use: TrackUse;
  bed: Bed;
  /** How the track's underground stretches are built (cost estimate); absent = auto. */
  tunnel?: TunnelMethod;
  /** What carries the track's elevated stretches (cost estimate); absent = auto. */
  structure?: Structure;
  /**
   * The track re-uses an existing structure (an old railway tunnel, bridge or viaduct): its stretches off street
   * level are costed as refurbished, not new; absent = new.
   */
  existing?: boolean;
  /**
   * The track runs outside public roads and needs land bought (cost estimate, #333): the land along it and
   * under the stations it reaches above ground is costed; absent = no land to buy.
   */
  land?: boolean;
  lead_start_m: number;
  lead_end_m: number;
  radius_start_m?: number | null;
  radius_end_m?: number | null;
  /**
   * How far the track keeps the curve of the curved station it starts at before easing out of it, m: a station
   * placed on a curve, where the track's curve carries on past the station's end. Part of the start lead.
   */
  station_curve_start_m?: number | null;
  /** The same into the curved station at the end, m. Part of the end lead. */
  station_curve_end_m?: number | null;
  directions?: ("forward" | "back" | "both")[];
  /** Railway system; absent = that of the station or switch it starts from, else the network's. */
  mode?: RailMode | null;
  /** Storage tracks: what trains stand there for; absent = not set (inferred). */
  storage_role?: StorageRole | null;
  /** The track is built new on the alignment of an existing railway it replaces: no warning that it lies on top of it. */
  renews_existing?: boolean;
  /** OpenStreetMap ways the track was taken over from: no longer drawn or joined as existing railways. */
  osm_ways?: number[];
  /** Where a taken-over track came from, for the planner and a later OSM refresh. */
  osm_source?: OsmSource;
  /**
   * The track is an existing railway, and what the project does to it (cost estimate and appraisal): kept as it is
   * (no construction cost), renewed like for like, or upgraded. It lies on the existing line on purpose, and its
   * structures count as existing. Abandoned: out of use, drawn only; no trains run on it, it is not checked or costed,
   * and the switches and signals on it go with it. Absent = new construction.
   */
  existing_track?: ExistingTrack;
  /**
   * Double track: stretches built as one track that trains use both ways (a single-track bridge), by their
   * chainages on the centre line, m. A crossover at each end leads the right track onto the left one (B091).
   */
  single?: [number, number][];
  /**
   * Bridges, viaducts and tunnels on stretches of the track, by their chainages (m): the rail top there is the
   * structure's (its own height above sea level, or a straight grade between its ends), for the gradients and
   * the cost (B101).
   */
  structures?: StructureSpan[];
  /**
   * Rail top heights fixed by an imported design (#291): points of intersection by chainage, with the length of the
   * parabolic vertical curve on each; used instead of the profile worked out from the ground.
   */
  design_profile?: { length_m: number; pvis: { s_m: number; z_m: number; curve_m: number }[] } | null;
  /** The planner's own notes on this element (reasoning, sources); absent = none. Not used in any calculation. */
  note?: string;
}

/** A stabling yard: storage tracks grouped as a rail depot (railway tool, track inspector). */
export interface Yard {
  id: number;
  name: string;
  /** Storage track ids. */
  tracks: number[];
  charging: boolean;
  cleaning: boolean;
}

export interface Switch {
  id: number;
  kind: SwitchKind;
  track: number;
  s: number;
  element: string;
  side: 1 | -1;
  direction: 1 | -1;
  flip: boolean;
  /** Made from an OSM three-way switch as one of two turnouts in a row: shown as a finding for the planner to check. */
  osm_three_way?: boolean;
  /** The planner's own notes on this element (reasoning, sources); absent = none. Not used in any calculation. */
  note?: string;
  /**
   * Where the switch start lies on the map, local m, with the chainage `s` it had there: the engine puts the switch
   * at the point of its track nearest the pin, so a change to the track's curves does not move it along the track
   * (`crates/rail-design` `SwitchPin`). It holds only while `s` is the one it was taken with.
   */
  pin?: SwitchPin | null;
}

/** Where a switch start lies on the map, local m, with the chainage it had there (`Switch.pin`). */
export interface SwitchPin {
  x: number;
  y: number;
  s: number;
}

export type SignalKind = "main" | "block" | "shunting" | "distant" | "speed" | "speed_warning";

/** Where a signal stands: on a track line (centre-line chainage), a station track or a switch leg. */
export type SignalAt =
  | { type: "track"; track: number; line: number; s: number }
  | { type: "station"; station: number; track: number; x: number }
  | { type: "leg"; switch: number; leg: number; x: number };

/** A signal of the planner's. `facing` +1 governs trains moving with the chainage. */
export interface Signal {
  id: number;
  at: SignalAt;
  facing: 1 | -1;
  kind: SignalKind;
  name: string;
  /** Speed shown by a speed signal or announced by a speed warning, km/h. */
  speed_kmh?: number | null;
}

/**
 * A system changeover point: a place where tracks of two railway systems join on purpose (a tram-train link),
 * with what may pass it. There, a join of two systems is information instead of a warning.
 */
export interface Changeover {
  id: number;
  name: string;
  /** Local metres east and north. */
  x: number;
  y: number;
  /** Railway systems whose trains may pass; empty or absent: those of the tracks that join here. */
  modes?: RailMode[];
  /** Catalogue vehicles (ids) that may pass; empty or absent: any vehicle of those systems. */
  vehicles?: string[];
}

export interface Network {
  origin: LonLat;
  mode: RailMode;
  params?: ModeParams | null;
  train_length_m?: number | null;
  /** Longest train that stops at each station (by id), m, from the service lines (`stationTrainLengths`). */
  station_train_m?: Record<number, number>;
  stations: Station[];
  tracks: Track[];
  switches: Switch[];
  /**
   * The planner's own signals (placed, or generated ones they edited). They come on top of the
   * signals generated from the design on every build.
   */
  signals?: Signal[] | null;
  /** Generated signals the planner removed or replaced: where they stood and which way they faced. */
  signals_removed?: SignalKey[];
  /** Slips the planner put into diamond crossings. */
  slips?: Slip[];
  /** Stabling yards. */
  yards?: Yard[];
  /** Service lines run on the design; absent until the planner adds one. */
  lines?: ServiceLine[] | null;
  /** Findings the planner accepted, each with a reason; they then count as information. */
  accepted?: AcceptedFinding[];
  /** System changeover points: where the planner joins tracks of two railway systems on purpose. */
  changeovers?: Changeover[];
  /** The highest id the drawing ever gave, kept while it is above every id in use, so no id is given twice. */
  last_id?: number;
}

/**
 * A finding that can be accepted: a tight curve, a stretch steeper than the maximum gradient, a track end on
 * station tracks no track leaves at the other end (a bay or loop track), or a turnout on a curve tighter than it
 * allows (a junction kept there at reduced speed).
 */
export type AcceptKind = "curve" | "gradient" | "station_tracks" | "switch";

/** Where a finding is, as the engine finds it again: its track (for a switch finding, the switch) and place in local metres. */
export interface AcceptAt {
  kind: AcceptKind;
  track: number;
  x: number;
  y: number;
}

/** A finding the planner accepted, with why. */
export interface AcceptedFinding extends AcceptAt {
  reason: string;
}

/** A generated signal the planner removed or replaced. */
export interface SignalKey {
  at: SignalAt;
  facing: 1 | -1;
}

/** A slip in a diamond crossing. */
export interface Slip {
  /** The design's crossing id. */
  crossing: string;
  /** Catalogue element (single or double slip). */
  element: string;
  /** Single slip: which turning route (0 or 1). */
  side?: number;
}

/** A slip element of the catalogue. */
export interface SlipElementView {
  id: string;
  label: string;
  element: "single_slip" | "double_slip";
  crossing_ratio_n: number | null;
  typical_modes: RailMode[];
  diverging_speed_kmh: number | null;
}

/** A slip as built. */
export interface SlipView {
  crossing: string;
  element: string;
  kind: "single_slip" | "double_slip";
  tracks: [number, number];
  routes: number;
  diverging_speed_kmh: number | null;
  /** Passed the checks and is drawn. */
  ok: boolean;
}

/** A rail vehicle of the catalogue (generated into trains.ts by tools/vehicles/rail_trains.py). */
export interface CatalogueTrain {
  id: string;
  name: string;
  mode: RailMode;
  length_m: number;
  top_speed_kmh: number;
  power_kw: number | null;
  empty_mass_t: number | null;
  /** Seats plus standing places at the mode's planning density. */
  capacity: number;
  /** Body width, m; null when the catalogue has none. */
  width_m: number | null;
  /** Floor height above rail at the doors, mm; null when the catalogue has none (the mode's default applies). */
  floor_height_mm: number | null;
  /** Runs only under a wire or on a conductor rail (not diesel, dual-mode or battery); absent for own vehicles. */
  electric_only?: boolean;
  /** Track gauge, mm; null or absent when the catalogue does not say. */
  gauge_mm?: number | null;
  /** Power supply systems it takes (`ocl-25kv-50hz`, `third-rail-750v-dc`…); null or absent when unknown. */
  supply?: string[] | null;
}

/** A service line of the design: the stations it stops at, its train and its headways. */
export interface ServiceLine {
  id: string;
  name: string;
  /** The planner's own notes on the line (reasoning, sources); absent = none. Not used in any calculation. */
  note?: string;
  /** "#rrggbb". */
  color: string;
  /** Station ids of the document, first terminal to last; the return runs them in reverse. */
  stations: number[];
  /** Catalogue train id (trains.ts). */
  vehicle: string;
  /** Units coupled per train. */
  units: number;
  /**
   * Other train types the line runs besides `vehicle` (a mixed fleet), each with its number of trains; `vehicle` runs
   * the rest. Every trip is timed on the slowest type; each train keeps one type all day and runs with its own
   * figures. Absent: one type.
   */
  other_vehicles?: OtherVehicle[];
  /** First departure, minutes after midnight. */
  first_min: number;
  /** Last departure, minutes after midnight (may pass 24:00). */
  last_min: number;
  peak_headway_min: number;
  offpeak_headway_min: number;
  /** Dwell at intermediate stops, s; the mode's when absent. */
  dwell_s?: number | null;
  /** Dwell at particular stops (a border control, a hub), s by station id; the line's dwell elsewhere. */
  stop_dwell_s?: Record<string, number>;
  /** Shortest turnaround at the terminals, min; the project's layover (Project preferences) when absent. */
  turnback_min?: number | null;
  /** Stops between the terminals where the trains reverse and go back the way they came (station ids); passengers
   * stay on board. */
  reverse_at?: number[];
  /** Time standing at a reversal, min; the shortest turnaround at the ends when absent. */
  reverse_min?: number | null;
  /** Recovery margin on the running time, as a share (0.07 = 7 %); the project's when absent. */
  recovery_share?: number | null;
  /** Its own first and last departure and headways on Saturdays, Sundays and holidays; absent: as on a weekday. */
  days?: DayServices;
  /** Service bands (evening, night, ...): each its own headway between its hours, instead of the day service. */
  bands?: NightBand[];
  /** Short turns: some trips from the first terminal turn back at a station (id) before the last one and go
   * back the way they came; which trips as on street lines. */
  short_turns?: RailShortTurn[];
}

/** A train type a service line runs besides its main one (Rust `rail_plan::OtherVehicle`, by id here). */
export interface OtherVehicle {
  /** Catalogue or own train id. */
  vehicle: string;
  /** Units coupled per train. */
  units: number;
  /** Trains of this type the line runs (when it needs that many). */
  trains: number;
}

/** The trains of one type a line needs (Rust `rail_plan::FleetTrains`). */
export interface FleetTrains {
  vehicle: string;
  units: number;
  /** Trains of this type asked for; null for the main type, which runs the rest. */
  asked: number | null;
  /** Trains of this type the line's trips use. */
  trains: number;
}

/** A rail line's short turn: the station its trips turn back at and which trips do. */
export interface RailShortTurn {
  /** Station id, between the first terminal and the last one (and before the first reversal). */
  at: number;
  trips: ShortTurnTrips;
}

/** What publishing found for one line (Rust `rail_plan::LineReport`). */
export interface LineReport {
  id: string;
  trips: number;
  outbound_s: number | null;
  return_s: number | null;
  /** Distinct trains that run its trips; a train shared with other lines counts in each of them. */
  trains: number;
  /** Its trains by type (absent from reports published before mixed fleets: all of the line's one type). */
  fleet?: FleetTrains[];
  /**
   * The trains whose block is the line's (`RailVehicleBlock.line`): each train counts in one line, so the lines'
   * fleets add up to the network's (absent from reports published before it: then `trains`).
   */
  fleet_trains?: number;
  /** What went wrong or was changed, in English. */
  issues: string[];
  /** The same as engine messages, one per entry of `issues` (missing from reports published before them). */
  issue_msgs?: EngineMsg[];
  /** Stations of the first outbound trip with their distance along the track, for the time-distance graph. */
  stations: StationKm[];
  /** The line's length along the track, also without trips; null when no track joins its stops (absent from
   * reports published before it). */
  length_km?: number | null;
  /** The time its trips run, departure to arrival, summed over the day, s (absent from reports published before
   * it: then trips times the running time). */
  service_s?: number;
  /** The distance its trips run along the track, summed over the day, km (absent from older reports). */
  train_km?: number;
  /** Trips moved from their clock-face departure to keep clear of other trains. */
  shifted: ShiftedTrip[];
  /** Trips that could not run, with the reason and, for a conflict, the trip in the way. */
  unplaced: UnplacedTrip[];
}

/**
 * A trip the planner moved (Rust `rail_plan::ShiftedTrip`). `name` is the trip as people name it ("T1 06:12"),
 * absent in timetables published before trips had names.
 */
export interface ShiftedTrip {
  trip: string;
  name?: string;
  name_msg?: EngineMsg;
  by_s: number;
}

/** A trip the planner could not run (Rust `rail_plan::UnplacedTrip`); names as in {@link ShiftedTrip}. */
export interface UnplacedTrip {
  trip: string;
  name?: string;
  name_msg?: EngineMsg;
  reason: string;
  reason_msg?: EngineMsg;
  blocked_by: string | null;
  blocked_by_name?: string | null;
  blocked_by_msg?: EngineMsg | null;
}

/** A station of a line and its distance from the first terminal along the track (Rust `rail_plan::StationKm`). */
export interface StationKm {
  /** The timetable's station id (`group:<key>`, the stops' `parent_station`). */
  station_id: string;
  name: string;
  km: number;
}

/** One run of a train's day (Rust `rail_plan::BlockRun`). */
export interface RailBlockRun {
  kind: "service" | "pull_out" | "pull_in";
  /** Line id. */
  line: string;
  /** Trip id (the timetable's trip id for a passenger trip). */
  trip: string;
  direction: number;
  /** Station name; null for a storage track. */
  from: string | null;
  to: string | null;
  depart_s: number;
  arrive_s: number;
  km: number;
}

/** The runs one train makes in a day (Rust `rail_plan::VehicleBlock`). */
export interface RailVehicleBlock {
  vehicle: number;
  /** Catalogue id of the train's type (absent from plans published before mixed fleets). */
  vehicle_type?: string;
  /** Units coupled (absent from older plans). */
  units?: number;
  /** The line the train belongs to: the one it runs trips of for longest (absent from older publications). */
  line?: string;
  runs: RailBlockRun[];
}

/** Settings of a publication the project can change (Rust `rail_plan::PublishOptions`). */
export interface PublishOptions {
  /** Longest a train waits in a terminal before it goes to stabling instead, s. */
  max_idle_s?: number | null;
  /** Longest a train waits at a station for a train of a higher-ranked line to pass, s. */
  max_overtake_wait_s?: number | null;
}

/** Trains of one line in each clock hour on one section of the topology export (Rust `rail_plan::SectionTrains`). */
export interface SectionTrains {
  section: string;
  line: string;
  /** Trains entering the section in each hour 0–23, both directions. */
  hours: number[];
}

/** Published service lines (Rust `rail_plan::ServicePublication`). */
export interface ServicePublication {
  timetable: Timetable;
  lines: LineReport[];
  notes: string[];
  /** The same as messages, to show in the app language (absent from engines built before messages). */
  note_msgs?: EngineMsg[];
  /** Each train's runs of the day, by first departure (absent from engines built before blocks). */
  blocks?: RailVehicleBlock[];
  /** Trains per hour on each section, for the noise map's timetabled input. */
  section_trains?: SectionTrains[];
  /** The network check's findings from the day's plan: stabling, terminal waits, capacity per line section. */
  checks?: NetworkFinding[];
}

/** One finding of the network check (Rust `rail_plan::Finding`). */
export interface NetworkFinding {
  /** 2 operation of the lines, 3 capacity (layer 1 is the drawing's own checks). */
  layer: 2 | 3;
  severity: "error" | "warning" | "info";
  text: string;
  msg?: EngineMsg | null;
  /** Document id of the station or track it is about. */
  ref_id: number | null;
  /** Id of the service line it is about (a line whose trips could not all run). */
  line?: string;
  /** Planned trips that could not run because of it, to list the costliest first. */
  trips_lost?: number;
}

/** A service line as the engine takes it (Rust `rail_plan::ServiceLine`). */
export interface EngineServiceLine {
  id: string;
  name: string;
  color: string;
  stations: string[];
  vehicle: Omit<CatalogueTrain, "mode" | "width_m" | "floor_height_mm">;
  units: number;
  /** Other train types of a mixed fleet, each with its number of trains. */
  other_vehicles?: {
    vehicle: Omit<CatalogueTrain, "mode" | "width_m" | "floor_height_mm">;
    units: number;
    trains: number;
  }[];
  mode: RailMode;
  first_s: number;
  last_s: number;
  peak_headway_s: number;
  offpeak_headway_s: number;
  dwell_s: number | null;
  /** Dwell at each station of `stations`, s, in the same order; null keeps the line's dwell. */
  stop_dwells_s?: (number | null)[];
  /** Indices into `stations` of the stops between the terminals where the trains reverse. */
  reverse_at?: number[];
  /** Time standing at a reversal, s; the turnaround at the ends when absent. */
  reverse_s?: number;
  /** Peak windows `[from, to)`, s after midnight; the planner's 07–09 and 16–19 when absent. */
  peaks?: [number, number][];
  /** The line's own bands on the service day, s after midnight (past 24:00 after midnight), in the line's order. */
  bands?: { from_s: number; to_s: number; headway_s: number }[];
  /** Short turns: the index into `stations` the trips turn back at, and which trips (a window in s after midnight). */
  short_turns?: {
    at: number;
    trips: { every: number } | { share: number } | { from_s: number; to_s: number };
  }[];
  /** The project's running values (Project preferences); absent ones take the mode's. */
  turnback_s?: number;
  supplement_share?: number;
  accel_ms2?: number;
  decel_ms2?: number;
}

export type Severity = "error" | "warning" | "info" | "ok";

export interface IssueView {
  severity: Severity;
  /** The finding in English. */
  text: string;
  /** The finding as an engine message, for the app language. */
  msg?: EngineMsg | null;
  at: LonLat | null;
  ref_id: number | null;
  /** Present when the planner may accept the finding: what to store with their reason. */
  accept?: AcceptAt;
  /** The planner's reason once they accepted it; the finding is then information. */
  accepted?: string;
  /**
   * Counted in a grouped error of its track (many tight curves are one error): listed as information, still drawn on
   * the map and still accepted on its own, and a project's rule setting does not raise it again.
   */
  grouped?: boolean;
  /** A finding of the network check: its layer (2 operation of the lines, 3 capacity). */
  layer?: 2 | 3;
  /** Id of the service line it is about, which choosing the check opens. */
  line?: string;
  /** Planned trips that could not run because of it. */
  trips_lost?: number;
}

export interface ConnectionView {
  index: number;
  anchor: Anchor;
  lonlat: LonLat;
  tracks: number;
  used: boolean;
  level: Level;
  bearing_deg: number;
  mode: RailMode;
}

export type HandleView =
  | {
      track: number;
      kind: "pi" | "lead_start" | "lead_end" | "end" | "start";
      index: number | null;
      lonlat: LonLat;
      level: Level;
      /** Where a lead's straight starts: the connection, or where the easing out of a curved station ends. */
      lead_from?: LonLat;
      /** The lead's length up to `lead_from` (the easing out of a curved station), m. */
      lead_from_m?: number;
    }
  | { station: number; kind: "rotate" | "bend"; lonlat: LonLat }
  | { station: number; kind: "end_taper" | "end_parallel"; end: 0 | 1; lonlat: LonLat };

/** A station's curve and ends as built, and the limits its grips keep to (engine `station_shape`). */
export interface StationShapeView {
  /** Built radius of the centre line, m (signed like the document's); null = straight. */
  curve_radius_m: number | null;
  /** Smallest radius of a platform track, m; null = straight. */
  platform_radius_m: number | null;
  /** Extra gap at the doors from the curve, mm. */
  door_gap_mm: number;
  /** Platform length at full width, between the tapers, m. */
  usable_platform_m: number;
  platform_length_m: number;
  /** Whether an end can taper (tracks round an island to bring together). */
  can_taper: boolean;
  ends: { taper: boolean; past_platform_m: number; radius_m: number | null; into_platform_m: number }[];
  /** Shortest taper past the platform end before the curves reach into it, and the automatic one, m. */
  taper_min_m: number;
  taper_auto_m: number;
  /** How far the outermost track moves at a tapered end, m. */
  max_delta_m: number;
  min_radius_m: number;
  recommended_radius_m: number;
  platform_min_radius_m: number;
  /** Half the station box width and the largest track offset, m: where the grips sit and the tightest curve. */
  half_width_m: number;
  inner_offset_m: number;
}

export interface CurveView {
  pi: number | null;
  kind: string;
  radius_m: number;
  nominal_radius_m: number;
  deflection_deg: number;
  transition_m: number;
  speed_kmh: number;
  cant_mm: number;
  cant_deficiency_mm: number;
  /** Where the curve (with its transitions) begins and ends on the centre line, m; absent from older engines. */
  s0_m?: number;
  s1_m?: number;
}

/** Where the tracks of a railway lie (`RailEngine.buildLines`). */
export interface TrackLines {
  tracks: Pick<TrackView, "id" | "centre">[];
}

export interface TrackView {
  id: number;
  length_m: number;
  tracks: number;
  curves: CurveView[];
  ramps: { from: Level; to: Level; dh_m: number; length_m: number; gradient_permille?: number }[];
  /** Heights from the levels and ramps, relative to street level: [chainage m, height m]. */
  level_profile?: [number, number][];
  levels: { from_m: number; to_m: number; level: Level | "ramp" }[];
  /** Chainage of each of the planner's points (its curve's middle), by point index; null where none was fitted. */
  pi_s?: (number | null)[];
  spread_m: [number, number];
  mode: RailMode;
  speed: { max_kmh: number; time_s: number; profile: [number, number, number][] } | null;
  centre: LonLat[];
  /**
   * Each line of a double track (left, then right, as the topology numbers them) as
   * `[lon, lat, chainage on the centre line m]`; empty or absent for a single track.
   */
  lines?: [number, number, number][][];
  /** Tram track embedded in paving (the noise estimate adds the embedded-track correction). */
  embedded?: boolean;
  /** Vertical profile from the terrain heights; absent or null until they have loaded. */
  elevation?: TrackElevation | null;
}

/** A track's heights in metres above sea level (EGM2008 geoid). */
export interface TrackElevation {
  rail_min_m: number;
  rail_max_m: number;
  /** Steepest gradient, ‰, positive rising along the track. */
  steepest_permille: number;
  /** The mode's maximum gradient, ‰. */
  max_permille: number;
  /** [chainage m, smoothed ground m, rail top m], at most about 200 points. */
  profile: [number, number, number][];
}

export interface StationView {
  id: number;
  name: string;
  tracks: number;
  platform_edges: number;
  layout: string;
  box_length_m: number;
  box_width_m: number;
  platform_height_mm: number;
  lonlat: LonLat;
  mode: RailMode;
  /** The station's level rail top and the ground along it, m above sea level; absent or null without terrain. */
  height?: { rail_m: number; ground_min_m: number; ground_max_m: number } | null;
  /** Curve and ends as built. */
  shape?: StationShapeView;
}

export interface SwitchView {
  id: number;
  label: string;
  element: string;
  kind: SwitchKind;
  length_m: number;
  diverging_speed_kmh: number;
  crossing_ratio_n: number;
  radius_m: number;
  /** Track the switch sits on. */
  track: number;
  s0: number;
  s1: number;
  /** The pin a save gives the switch: where it was built, with its chainage; absent for a merge. */
  pin?: SwitchPin;
}

export interface TurnoutOption {
  id: string;
  label: string;
  radius_m: number | null;
  crossing_ratio_n: number | null;
  diverging_speed_kmh: number | null;
  total_length_m: number | null;
  length_a_m: number | null;
}

/** Two tracks crossing; a same-level crossing is a conflict one train at a time may occupy. */
export interface ChangeoverView {
  id: number;
  lonlat: LonLat;
  joins: RailMode[];
}

export interface CrossingView {
  id: string;
  kind: "diamond" | "gradeseparated" | "clash";
  tracks: [number, number];
  modes: [RailMode, RailMode];
  angle_deg: number;
  /** Crossing ratio 1:n. */
  ratio_n: number;
  /** Both alignments are single track (a slip is possible). */
  single_tracks: boolean;
  lonlat: LonLat;
}

/** A street-level track crossing a street from OpenStreetMap. */
export interface LevelCrossingView {
  id: string;
  track: number;
  mode: RailMode;
  street: string;
  class: string;
  angle_deg: number;
  /** Streets: barriers or traffic signals; footpaths and cycle paths: gates or a marked crossing. */
  protection: "barriers" | "traffic_signals" | "path_gates" | "marked";
  /** A footpath or cycle path and who uses it; null for a street with road traffic. */
  path: "foot" | "cycle" | "foot_cycle" | null;
  /** Meets the usual rules; otherwise `special_measures` says why it needs special safety measures. */
  standard: boolean;
  special_measures: ("mode" | "third_rail" | "motorway" | "line_speed")[];
  bus: boolean;
  trolley_wire: boolean;
  keep_clear_m: number;
  approach_m: number;
  lonlat: LonLat;
}

/** Tram or light rail track running along a street. */
export interface StreetRunningView {
  id: string;
  track: number;
  /** reserved: own lane; mixed: in road traffic; pedestrian_zone: shared with people on foot. */
  running: "reserved" | "mixed" | "pedestrian_zone";
  speed_limit_kmh: number;
  length_m: number;
  street: string;
  class: string;
  bus: boolean;
  stops: number[];
  lonlat: LonLat | null;
  /** OSM way of the street. */
  way: number;
  /** The tram's own lane is separated from the traffic. */
  separated: boolean;
  /** setup: set in the GIS tab; osm: inferred from the street's width. */
  source: "setup" | "osm";
  bike_lane: boolean;
  /** Expected extra running time in traffic at peak, share of the running time. */
  traffic_delay_share: number;
}

/** Where a free end of new track joins an existing railway from OpenStreetMap. */
export interface ExistingJoinView {
  track: number;
  /** 0 the track's start, 1 its end. */
  end: 0 | 1;
  way: number;
  name: string;
  /** OSM railway kind. */
  railway: string;
  /** Continues the existing way at its end; otherwise a new turnout goes into the existing track. */
  continues: boolean;
  angle_deg: number;
  lonlat: LonLat;
}

/** A drawn signal of the plan: generated (`auto`) or the planner's. */
export interface SignalView {
  id: number;
  kind: SignalKind;
  name: string;
  facing: 1 | -1;
  at: SignalAt;
  /** False for a block marker under cab signalling. */
  lineside: boolean;
  lonlat: LonLat;
  /** Generated from the design, not placed or edited by the planner. */
  auto: boolean;
  /** Speed shown by a speed signal or announced by a speed warning, km/h. */
  speed_kmh?: number | null;
}

export interface FeatureCollection {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    geometry: { type: string; coordinates: unknown };
    properties: Record<string, unknown>;
  }[];
}

export const LAYER_NAMES = [
  "structures",
  "edges",
  "tracks",
  "rails",
  "platforms",
  "wires",
  "masts",
  "markers",
  "level_crossings",
  "signals",
  "street_running",
  "existing",
  "corridors",
  "connections",
  "abandoned",
] as const;
export type LayerName = (typeof LAYER_NAMES)[number];

export interface RailView {
  layers: Record<LayerName, FeatureCollection>;
  connections: ConnectionView[];
  handles: HandleView[];
  stations: StationView[];
  tracks: TrackView[];
  switches: SwitchView[];
  issues: IssueView[];
  params: ModeParams;
  train_length_m: number;
  turnouts: TurnoutOption[];
  /** Design values and catalogue of every mode in the drawing. */
  modes: Partial<Record<RailMode, { params: ModeParams; turnouts: TurnoutOption[] }>>;
  crossings: CrossingView[];
  /** System changeover points, with the railway systems that join at each (none: it marks no join). */
  changeovers?: ChangeoverView[];
  level_crossings: LevelCrossingView[];
  signals: SignalView[];
  street_running: StreetRunningView[];
  /** Joins of new track to existing railways. */
  existing_joins: ExistingJoinView[];
  /** Existing railways loaded around the design. */
  existing_count: number;
  slips: SlipView[];
  /** The catalogue's slips. */
  slip_elements: SlipElementView[];
  /** The planner has added, edited or removed signals. */
  signals_edited: boolean;
  /** How many generated signals the planner removed or replaced. */
  signals_removed: number;
  counts: { errors: number; warnings: number; track_km: number; route_km: number };
  bbox: [number, number, number, number] | null;
  /**
   * A quick build of the geometry only, shown while something is dragged or a track is drawn: no checks, so its
   * issues, signals, level crossings and street running are not the drawing's (the editor keeps the last full
   * build's). Absent: a full build.
   */
  quick?: boolean;
}

export interface TrackHit {
  track: number;
  s: number;
  side: number;
  distance: number;
  tracks: number;
  straight: boolean;
  spacing: number;
  /** The straight stretch around the point, [from, to] m along the track; null on a curve. */
  straight_m?: [number, number] | null;
}

/** A point on an existing railway from OpenStreetMap that a track end can snap to. */
export interface ExistingSnap {
  lonlat: LonLat;
  /** Direction of the existing track there, degrees anticlockwise from east. */
  heading_deg: number;
  /** OSM way id. */
  way: number;
  name: string;
  /** OSM railway kind. */
  railway: string;
}

/** The railway engine (WebAssembly), injectable for tests. */
export interface RailEngine {
  build(doc: Network, draft: number | null): RailView;
  /**
   * Builds only the geometry, without the checks, and gives where the tracks lie: what `missingTerrainTiles` and
   * the street tiles under the drawing are worked out from before the first whole build.
   */
  buildLines?(doc: Network): TrackLines;
  nearestTrack(at: LonLat, maxM: number): TrackHit | null;
  /**
   * The abandoned track nearest to `at` within `maxM` metres, or null. Abandoned tracks are drawn only, so
   * `nearestTrack` never finds them.
   */
  nearestAbandoned?(at: LonLat, maxM: number): { track: number; distance: number } | null;
  chainage(track: number, at: LonLat): number;
  toLocal(origin: LonLat, at: LonLat): [number, number];
  defaultParams(mode: RailMode): ModeParams;
  sample(mode: RailMode, at: LonLat): Network;
  /** Track topology of the last build for railway operations (contracts/rail-topology.schema.json). */
  topology(): unknown;
  /** Add the streets of one OSM XML street tile, so the next build finds level crossings. */
  addStreetTile(xml: string): number;
  /** Forget all streets. */
  clearStreets(): void;
  /** Add the existing railways of one OSM XML railway tile, so new track can join them. */
  addRailTile(xml: string): number;
  /** Forget all existing railways. */
  clearRails(): void;
  /** Terrain tiles the last build needs and that are not loaded yet, as [x, y]. */
  missingTerrainTiles?(): [number, number][];
  /** The grid points of a terrain tile, as [lon, lat], in the order `addTerrainTile` expects. */
  terrainTilePoints?(x: number, y: number): LonLat[];
  /**
   * Add a terrain tile's heights (m, null or NaN without data); the next build gives the tracks their profiles.
   * The heights may be a typed array, as the API keeps them.
   */
  addTerrainTile?(x: number, y: number, heights: ArrayLike<number | null>): void;
  /** The nearest point on an existing railway within `maxM`, to snap a track end onto. */
  existingSnap(at: LonLat, maxM: number): ExistingSnap | null;
  /**
   * The existing railways held (`addRailTile`) as lines to take over as tracks: chained from junction to junction,
   * parallel tracks paired into double track, curves fitted; in local metres around `origin`. Lines with a point
   * inside `area` (polygons of [lon, lat]; empty: all) that the filter keeps.
   */
  takeoverLines?(
    origin: LonLat,
    area: readonly (readonly LonLat[])[],
    filter: TakeoverFilter,
  ): TakeoverLine[];
  /**
   * The stations, switches and tracks a take-over of these lines (read with `through`) makes from the stations,
   * platforms and switches OSM holds with the railways (`addRailTile`), in local metres around `origin`.
   */
  takeoverPlan?(origin: LonLat, lines: readonly TakeoverLine[]): TakeoverPlan;
  /**
   * What changed in OpenStreetMap under taken-over tracks: `xml` is every railway of the project's current OSM
   * import, `taken` every OSM way the drawing has taken over. Absent from older engines.
   */
  takeoverChanges?(xml: string, tracks: readonly TakenTrack[], taken: readonly number[]): OsmChange[];
  /** Applies the planner's street setups from the GIS tab; the next build uses them. */
  setStreetSetups(setups: readonly StreetSetup[]): void;
  /**
   * Design values the project's preferences change, by name for every mode or `<mode>.<name>` for one; numbers,
   * and text for the text values (electrification, colour, level crossings, signalling). The next build uses them.
   */
  setValues?(values: Record<string, number | string>): void;
  /** The project's choice from the switches and crossings catalogue (Project preferences → Switches). */
  setSwitchChoice?(choice: SwitchChoice): void;
  /** A signal plan generated from the last build, with ids continuing the document's. */
  generateSignals(): Signal[];
  /** Where a signal placed at a map position would stand, within `maxM`. */
  signalAnchor(at: LonLat, maxM: number): SignalAt | null;
  /** Plan the service lines on the last build and publish them for the journey planner; throws on errors. */
  publishLines(lines: EngineServiceLine[], serviceId: string, options?: PublishOptions): ServicePublication;
  /**
   * The same as `publishLines`, planned in a Web Worker so the page stays responsive while it plans (a large
   * line held the page for 12 s). Absent where workers are not available (tests); then `publishLines` is used.
   */
  publishLinesInWorker?(
    lines: EngineServiceLine[],
    serviceId: string,
    options?: PublishOptions,
  ): Promise<ServicePublication>;
  /** Whether trains can run from one station (document id) to another on the last build; throws on errors. */
  reachable(from: number, to: number): { ok: boolean; reason: string | null; reason_msg?: EngineMsg | null };
  /**
   * The network check of a day's service lines on the last build, before planning: both directions on the track
   * of their direction, turning at the terminals, places for a faster line to pass. Absent from older engines.
   */
  networkCheck?(lines: EngineServiceLine[]): NetworkFinding[];
  /**
   * The last build's alignments as a file for civil and BIM tools (#291), in the UTM zone of the drawing's
   * origin: LandXML 1.2 or IFC 4.3. `stamp` is the time written (`YYYY-MM-DDThh:mm:ss`). Throws before a
   * build or with nothing drawn. Absent from older engines.
   */
  exportAlignments?(format: AlignmentFormat, project: string, fileName: string, stamp: string): string;
  /**
   * The alignments of a LandXML 1.2 file as tracks to add (#291), in the local metres of `origin` (the drawing's
   * origin) or, with null, of the file's middle. Throws an engine message for a file without a known grid or
   * alignments. Absent from older engines.
   */
  readLandXml?(xml: string, origin: LonLat | null): LandXmlImport;
  /**
   * Corner moves (and radius changes) that lift the last build's tight curves to a target speed, without making
   * another curve tighter; nothing is changed. Throws before a build. Absent from older engines.
   */
  cornerMoves?(ask: CornerMoveAsk): CornerMoves;
  dispose(): void;
}

/** What to look for with `RailEngine.cornerMoves` (crates/rail-design `design::CornerMoveAsk`). */
export interface CornerMoveAsk {
  /** The tracks to look at; absent: every track (with `area`, those with a tight curve in it). */
  tracks?: number[];
  /** Only curves at corner points inside this box, [west, south, east, north] in degrees. */
  area?: [number, number, number, number];
  /** Farthest a corner point may move, m (default 50). */
  max_move_m?: number;
  /** The speed the curves should allow, km/h; absent: the speed each track is checked against. */
  target_speed_kmh?: number;
}

/** A tight curve as it is and as the proposed changes leave it. */
export interface CornerCurveFix {
  /** Its corner point, from 0. */
  corner: number;
  lonlat: LonLat;
  target_radius_m: number;
  radius_m: number | null;
  speed_kmh: number | null;
  squeezed: boolean;
  new_radius_m: number | null;
  new_speed_kmh: number | null;
  reached: boolean;
  /**
   * Why its corner, or a neighbour it needs, stays put: what stands on the stretch a change there would reshape (a
   * switch, a slip, a crossing, a bridge or tunnel, a single-track stretch, a track end that meets another, or a curve the planner accepted); null
   * when nothing does.
   */
  held_by:
    "switch" | "slip" | "crossing" | "structure" | "single_track" | "track_end" | "accepted_curve" | null;
}

/** What `RailEngine.cornerMoves` proposes for one track. */
export interface TrackCornerMoves {
  track: number;
  target_speed_kmh: number;
  curves: CornerCurveFix[];
  moves: { corner: number; from: LonLat; to: LonLat; moved_m: number }[];
  radius_changes: { corner: number; from: number | null; to: number }[];
  /** Other curves of the track that come out tighter than they were. */
  tighter: CornerCurveFix[];
  /** All the track's corner points after the changes, as change_rail_track takes them; null when none change. */
  corners:
    { lonlat: LonLat; radius_m: number | null; transition_m: number | null; level: Level | null }[] | null;
}

/** What `RailEngine.cornerMoves` gives. */
export interface CornerMoves {
  tracks: TrackCornerMoves[];
  /** Tracks asked for that could not be looked at: [id, why]. */
  skipped: [number, string][];
  /** More tracks have tight curves than one answer holds. */
  more_tracks: number[];
}

/** A track read from a LandXML file (`RailEngine.readLandXml`): ends and curve points in local metres. */
export interface LandXmlTrack {
  name: string;
  /** Single or double track, where the file says. */
  tracks: 1 | 2 | null;
  start: [number, number];
  end: [number, number];
  points: { x: number; y: number; radius_m: number; transition_m: number }[];
  design_profile: Track["design_profile"];
}

/** What a LandXML file gave: the drawing's origin, the file's grid ("EPSG:25832"), the tracks, alignments left out. */
export interface LandXmlImport {
  origin: LonLat;
  crs: string;
  tracks: LandXmlTrack[];
  skipped: number;
}

/** The files alignments are exported as: LandXML 1.2 or IFC 4.3. */
export type AlignmentFormat = "landxml" | "ifc";

export type RailEngineLoader = () => Promise<RailEngine>;

/** The project's choice from the switches and crossings catalogue: elements left out, default turnout per mode. */
export interface SwitchChoice {
  off: string[];
  default_turnout: Record<string, string>;
}

/** Where a track taken over from OpenStreetMap came from. */
export interface OsmSource {
  /** OSM nodes along it, in order. */
  nodes: number[];
  /** The day it was taken over, YYYY-MM-DD. */
  taken: string;
  /** OSM status of the line: `active`, `construction`, `disused`, `abandoned` or `preserved`. */
  status: string;
  /** What OSM did not say and the mode fills in: `gauge`, `power`, `speed`. */
  guessed: string[];
  /** Largest distance from the OSM line to the fitted alignment, m. */
  max_offset_m: number;
  /** Speed limit from OSM, km/h. */
  maxspeed_kmh?: number | null;
  /** Gauge from OSM, mm. */
  gauge_mm?: number | null;
  /**
   * Marks of each OSM way's shape and tags when taken over (or last checked), in the order of `osm_ways`;
   * `[0, 0]` for a way known to be gone. A later OSM import is compared with them (`RailEngine.takeoverChanges`).
   */
  marks?: [number, number][];
  /** Other OSM ways that touched it when taken over (or last checked). */
  neighbours?: number[];
  /** The project's OSM import it was taken over from (or last checked against). */
  osm_import?: string | null;
}

/** What changed in OpenStreetMap under a taken-over track since it was taken over or last checked. */
export interface OsmChange {
  track: number;
  /** Its ways no longer in OSM. */
  deleted: number[];
  /** Its ways whose nodes or their positions changed. */
  geometry: number[];
  /** Its ways whose railway tags changed. */
  tags: number[];
  /** New ways along it (one of its ways was split). */
  split: number[];
  /** New ways joining it (a branch, siding or connection). */
  neighbours: number[];
  /** Status, speed and gauge OSM gives now, where they differ from those taken over. */
  now: { status?: string; maxspeed_kmh?: number | null; gauge_mm?: number | null };
  /** The state to keep once the planner has checked the changes. */
  seen: { marks: [number, number][]; neighbours: number[] };
}

/** A taken-over track as the change list compares it (`RailEngine.takeoverChanges`). */
export interface TakenTrack {
  track: number;
  ways: number[];
  nodes: number[];
  status: string;
  maxspeed_kmh: number | null;
  gauge_mm: number | null;
  marks?: [number, number][];
  neighbours?: number[];
}

/** Which existing railways to take over; empty lists take all. */
export interface TakeoverFilter {
  statuses?: string[];
  kinds?: string[];
  ways?: number[];
  /** Lines run on through junctions, so that the other lines there leave them by a switch. */
  through?: boolean;
}

/** An existing railway line as it would be taken over (`RailEngine.takeoverLines`). */
export interface TakeoverLine {
  ways: number[];
  nodes: number[];
  /** A double track's second track's OSM nodes, in the line's order. */
  nodes_other?: number[];
  kind: string;
  status: string;
  service: string;
  usage: string;
  name: string;
  mode: RailMode;
  tracks: 1 | 2;
  start: [number, number];
  end: [number, number];
  /** Level at the start: the track's level. */
  level: Level;
  /** Corner points; radius 0 marks a change of level on a straight. Each carries its level when the line changes level. */
  corners: { x: number; y: number; radius_m: number; level?: Level }[];
  length_m: number;
  max_offset_m: number;
  gauge_mm: number | null;
  electrified: string;
  maxspeed_kmh: number | null;
  guessed: string[];
  /** The OSM line in local metres and in degrees. */
  osm: [number, number][];
  osm_lonlat: LonLat[];
  /** Marks of each way's shape and tags, in the order of `ways` (kept with the track for a later OSM import). */
  marks?: [number, number][];
  /** Other OSM ways that touch the line's ways. */
  neighbours?: number[];
}

/** Where a planned track of a take-over begins or ends; stations and switches by their index in the plan. */
export type TakeoverEnd =
  | { type: "free"; x: number; y: number }
  | { type: "station"; station: number; end: number; tracks: number[] }
  | { type: "switch"; switch: number };

/** The stations, switches and tracks a take-over makes (`RailEngine.takeoverPlan`), in local metres. */
export interface TakeoverPlan {
  /** Tracks: each (a part of) the line `line` (an index into the lines planned). */
  tracks: {
    line: number;
    start: TakeoverEnd;
    end: TakeoverEnd;
    corners: TakeoverLine["corners"];
    level: Level;
    nodes: number[];
  }[];
  stations: {
    node: number;
    name: string;
    x: number;
    y: number;
    rotation_deg: number;
    level: Level;
    side_platforms: number;
    island_platforms: number;
    platform_length_m: number;
    mode: RailMode;
    platforms_from_osm: boolean;
  }[];
  /** Switches: `track` an index into `tracks`. */
  switches: {
    node: number;
    kind: SwitchKind;
    track: number;
    s: number;
    side: 1 | -1;
    direction: 1 | -1;
    flip: boolean;
    element: string;
    three_way: boolean;
  }[];
  /** Slips OSM tags at diamond crossings, for the crossings the build finds there. */
  slips: { node: number; x: number; y: number; lonlat: LonLat; double: boolean }[];
  /** OSM stations by the lines that had no room between switches (names, or node ids). */
  stations_left_out: string[];
}
