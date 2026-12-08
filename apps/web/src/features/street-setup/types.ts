/** The planner's street setup from the GIS tab (Rust `street_routing::setup`). */

import type { LonLat } from "../street-lines/types";

/** How a tram along the street shares it with road traffic. */
export type TramShare = "own_lane" | "mixed";

/** What a section of a street laid out by the planner is (Rust `street_routing::SectionKind`). */
export type SectionKind = "lane" | "parking" | "island" | "green" | "protection";

/** Who may use a lane (Rust `street_routing::RoadUser`). More than one is mixed traffic. */
export type RoadUser = "car" | "bus" | "tram" | "bike" | "taxi" | "walk";

/** Which way a lane runs along the OSM way as drawn. */
export type SectionDir = "forward" | "backward" | "both";

/** One strip of a street laid out section by section (Rust `street_routing::Section`). */
export interface Section {
  kind: SectionKind;
  /** Who may use it (lanes only). */
  users?: RoadUser[];
  /** Which way it runs (lanes vehicles or bikes use); `null`: both ways. */
  dir?: SectionDir | null;
  /** Width, m. */
  width: number;
  /** How a protection, island or green strip is built or planted (`kerb`, `trees`...). */
  style?: string | null;
}

/**
 * One street (OSM way) as the planner set it up. `null` or a missing field keeps what OpenStreetMap
 * says. `name` and `at` are for the list in the GIS tab; the engines ignore them.
 */
export interface StreetSetup {
  way: number;
  /**
   * One-way (`true`) or two-way (`false`) for road traffic. A street made one-way keeps the direction OSM
   * gives a one-way street, else runs the way the street is drawn in OSM.
   */
  oneway?: boolean | null;
  /** General traffic lanes over both directions, not counting bus or tram lanes. */
  traffic_lanes?: number | null;
  /** A bus lane in each direction of travel. */
  bus_lane?: boolean | null;
  /** A bike lane in each direction of travel. */
  bike_lane?: boolean | null;
  /** A kerb, barrier or track bed between the bus or tram lane and the traffic. */
  separated?: boolean | null;
  /** A tram along this street: own lane or mixed traffic. */
  tram?: TramShare | null;
  /**
   * The street laid out section by section (custom layout), left to right looking along the way. When set
   * it replaces OSM's lanes and the lane fields above.
   */
  sections?: Section[] | null;
  /**
   * Cars per hour in each direction in the morning peak (the shared peak windows), for the road
   * simulation's background traffic. Unset: the default for the road type (`peakCarsDefault`).
   */
  cars_morning_peak?: number | null;
  /** Cars per hour in each direction in the evening peak; as `cars_morning_peak`. */
  cars_evening_peak?: number | null;
  /** Street name when it was set up, for the list. */
  name?: string;
  /** A point on the street, to show it again. */
  at?: LonLat;
}

/**
 * How traffic is controlled at a junction: traffic lights; a two-way stop (stop signs on the minor streets, the
 * main road goes first); an all-way stop (every street stops, first come first served); or no control (give way
 * by the road rules).
 */
export type JunctionControl = "signals" | "two_way_stop" | "all_way_stop" | "none";

/**
 * One junction the planner set up, overriding OpenStreetMap. A junction is known by its OSM nodes (more than one
 * where osm2streets joined a cluster); without a setup it keeps what OSM maps. `name` and `lonlat` are for the
 * list in the GIS tab.
 */
export interface JunctionSetup {
  nodes: number[];
  /**
   * Traffic lights (`true`) or none (`false`), for the engines that only know lights. Set with `control`;
   * a setup saved before controls had only this. Missing: the lights as OSM maps them.
   */
  signals?: boolean;
  /** The control the planner set; missing: from `signals` where set, else as OSM maps it. */
  control?: JunctionControl;
  /** A two-way stop's main road: the OSM ways that go first. Missing: the biggest streets there. */
  main?: number[];
  /** Zebra crossings where people on foot go first (`true`), or none (`false`); missing: as OSM maps them. */
  priority_crossings?: boolean;
  /**
   * People walking across its priority crossings per hour, all of them together, in the road simulation.
   * Missing: the assumption library's typical number.
   */
  pedestrians_per_hour?: number;
  /**
   * Signal priority for street lines at its traffic lights in the road run: off, or its own actions and
   * detection distance (m). Missing: as each line sets it, from the library's distance.
   */
  signal_priority?: JunctionPriority;
  /** Where it is, to show it again. */
  lonlat: LonLat;
  /** Its streets' names when it was set up, for the list. */
  name?: string;
}

/** A junction's own signal priority (`JunctionSetup.signal_priority`). */
export interface JunctionPriority {
  mode: "off" | "own";
  /** With `own`: the actions its lights may take ("extend", "early", "insert"). */
  actions?: ("extend" | "early" | "insert")[];
  /** Detection distance before the stop line, m; missing: the library's (`road.tsp_detect_m`). */
  detect_m?: number;
}

/** A street as OpenStreetMap describes it (Rust `StreetInfo`). */
export interface StreetInfo {
  way: number;
  name: string;
  /** OSM `highway` value. */
  class: string;
  /** Trunk, primary or secondary road. */
  main_road: boolean;
  oneway: boolean;
  /** OSM `lanes` (bus lanes included), when tagged. */
  lanes: number | null;
  width_m: number | null;
  maxspeed_kmh: number | null;
  bus_lane: boolean;
  bike_lane: boolean;
  /** Tram rails in the street. */
  tram: boolean;
  /** On a bridge (OSM `bridge`); missing: no. */
  bridge?: boolean;
  /** In a tunnel (OSM `tunnel`); missing: no. */
  tunnel?: boolean;
  /** OSM `layer`, above ground over 0; missing: 0. */
  layer?: number;
  coords: LonLat[];
}

/** Parses one OSM XML tile into the streets the GIS tab can set up. */
export type StreetInfoParser = (xml: string) => StreetInfo[];
/** Loads the parser (the street-routing WebAssembly module); tests inject a fake. */
export type StreetInfoLoader = () => Promise<StreetInfoParser>;
