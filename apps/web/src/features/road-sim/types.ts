/**
 * The road simulation as the API and the worker see it (apps/api/src/simulation/road.ts,
 * worker/src/mobsim_worker/jobs/road): the scenario the panel builds, the result and the replay.
 */
import type { LayoutSection } from "../fleet/vehicleLayout";
import type { LonLat, Mode } from "../street-lines/types";
import type { JunctionControl, JunctionPriority, Section } from "../street-setup/types";
import type { RoadMsg, RoadNote } from "./notes";

export type Energy = "battery" | "trolleybus" | "other";

/** One street line as the road run takes it: its circuit from its first end stop, departures, depot runs. */
export interface RoadLine {
  index: number;
  name: string;
  mode: Mode;
  color: string;
  vehicle: {
    length_m: number;
    width_m: number;
    max_speed_kmh: number;
    weight_t: number;
    /** Mass it runs at, with its average passenger load (t). */
    mass_t: number;
    energy: Energy;
    battery_kwh: number | null;
    hvac_kw: number;
    /** Starting acceleration, m/s² (`mode.acceleration_ms2`). */
    accel_ms2: number;
    /** Service braking, m/s² (`mode.service_braking_ms2`). */
    decel_ms2: number;
    /** Power at the wheels when speeding up, kW (catalogue power × `road.traction_efficiency`); null: unknown. */
    wheel_power_kw: number | null;
    /** The vehicle's sections, front to back, passed on to the replay (absent: the mode's usual ones). */
    sections?: LayoutSection[];
  };
  dwell_s: number;
  /**
   * The dwell at each point of the circuit (index as `points`, a via point 0) in each hour from `hour_s`, from
   * the people boarding and alighting (`dwells.ts`); absent: every stop takes `dwell_s`.
   */
  stop_dwells?: { hour_s: number; dwell_s: number[] }[];
  /** Signal priority at the lights on the route: for every vehicle or only late ones, and what the lights may do. */
  signal_priority?: { when: "always" | "late"; actions: ("extend" | "early" | "insert")[] };
  layover_s: number;
  /** The route points; `design: "bay"` on a stop built as a bus bay (the vehicle pulls off the lane there). */
  points: { name: string; kind: "via" | "stop" | "end_stop"; lonlat: LonLat; design?: "bay" }[];
  legs: { coords: LonLat[]; time_s: number }[];
  departures: number[];
  /**
   * The short turns of the line's trips: the turn stop and the stop it starts back from (indexes into `points`)
   * with the route between them, and the turn each departure makes (an index into `short_turns`; null: the
   * whole circuit). Absent: every trip runs the whole circuit.
   */
  short_turns?: { turn_at: number; back_from: number; coords: LonLat[]; time_s: number }[];
  departure_turns?: (number | null)[];
  pull_out: { coords: LonLat[]; time_s: number; at: number } | null;
  pull_in: { coords: LonLat[]; time_s: number; at: number } | null;
  depot: string | null;
}

export interface RoadDepot {
  id: string;
  name: string;
  network: {
    nodes: { id: string; lonlat: LonLat }[];
    edges: {
      id: string;
      kind: "gate" | "aisle" | "lane" | "drive";
      from: string;
      to: string;
      one_way: boolean;
      coords: LonLat[];
      length_m?: number;
      of?: string;
    }[];
  };
  lanes: {
    id: string;
    slots: { id: string; center: LonLat; heading_deg: number; length_m: number; charger: boolean }[];
  }[];
  assignments: { line: string; vehicle: number; lane: string; slot: string; charger: boolean }[];
}

export interface RoadScenario {
  driving_side: "right" | "left";
  lines: RoadLine[];
  depots: RoadDepot[];
  streets: {
    way: number;
    oneway?: boolean | null;
    traffic_lanes?: number | null;
    bus_lane?: boolean | null;
    sections?: Section[] | null;
    cars_morning_peak?: number | null;
    cars_evening_peak?: number | null;
  }[];
  /**
   * The GIS tab's junction setups by their OSM nodes: traffic lights given (`signals: true`) or taken away, the
   * control and a two-way stop's main road (OSM ways). Unset: as OSM maps it.
   */
  junctions?: {
    nodes: number[];
    signals?: boolean;
    control?: JunctionControl;
    main?: number[];
    priority_crossings?: boolean;
    pedestrians_per_hour?: number;
    signal_priority?: JunctionPriority;
  }[];
  traffic: {
    defaults: { trunk: number; primary: number; secondary: number; tertiary: number; local: number };
    off_peak_share: number;
    peaks: [number, number][];
    /** A car matrix instead of the streets' peak values (#286): a demand run's, or uploaded by zone index. */
    matrix?:
      | { demand_run_id: string }
      | { zones: { id: string; lonlat: LonLat }[]; trips: [number, number, number][] };
    /** Traffic counts the matrix's cars are fitted to. */
    counts?: {
      id: string;
      name?: string;
      kind: "street" | "junction";
      way?: number;
      nodes?: number[];
      lonlat: LonLat;
      towards_deg: number | null;
      from_s: number;
      to_s: number;
      cars: number;
    }[];
    connector_m?: number;
    reroute_period_s?: number;
    geh_ok?: number;
  };
  trolley_charge_kw: number;
  /** People walking across a priority crossing junction per hour, where its setup gives none. */
  crossing_pedestrians_per_hour?: number;
  /** SUMO's emission class of the background cars, for example `HBEFA4/PC_petrol_Euro-4`. */
  car_emission_class?: string;
  /**
   * Present when the run also counts the conflicts between vehicles: an encounter is one when the time to
   * collision falls below `ttc_s`, the deceleration to avoid a crash rises above `drac_mps2`, or the
   * post-encroachment time falls below `pet_s`.
   */
  conflicts?: ConflictLimits;
  /** The signal priority values (`road.tsp_*`), s and m. */
  signal_priority?: PriorityValues;
  /** The corridors' signal plans (#282). */
  signal_plan?: SignalPlan;
  /** The junction report's HCM values (`road.junction_*`). */
  junction_report?: JunctionValues;
  /** Where the planned railway crosses a street, with when its trains close it (`crossings.ts`). */
  level_crossings?: RoadLevelCrossing[];
  /**
   * The railway, when its trams run along the run's streets (`street_running` in its topology): the rail
   * kernel runs its day and hands its trams to the road run on those streets (ADR-0007). In a simulation of the
   * Sim Lab, `{ from_rail: true }`: the worker uses the simulation's own railway (sent once, with its dwells).
   */
  trams?: RoadTrams | { from_rail: true };
  /** The second peak of a run of both peaks: its lines with their departures in that peak. */
  second?: { lines: RoadLine[] };
}

/** The railway of a road run with trams in its streets, as the worker's rail runs take it. */
export interface RoadTrams {
  /** The track topology (contracts/rail-topology.schema.json), JSON text. */
  topology: string;
  /** The service lines, JSON text. */
  lines: string;
  /** The rail run's settings as the project sets them (`projectRunSettings`). */
  params: Record<string, unknown>;
}

/** A level crossing of a road run: where the railway crosses a street, and when its trains close it. */
export interface RoadLevelCrossing {
  /** The track topology's id (`lc{track}-{way}-{n}`). */
  id: string;
  /** The street's OSM way. */
  way: number;
  street: string;
  lonlat: LonLat;
  protection: "barriers" | "traffic_signals";
  /** When the street is closed, `[start, end]` s after midnight, in time order. */
  closures: [number, number][];
}

/** What a level crossing did in a run. */
export interface RoadCrossingResult {
  /** The topology ids of the crossings at this place (two railway lines side by side are one place). */
  ids: string[];
  street: string;
  lonlat: LonLat;
  protection: string;
  /** Closed by the railway's own trains as they ran (the railway ran with the road run), not by the timetable. */
  from_trains?: boolean;
  /** Times the street was closed in the run. */
  closures: number;
  /** Seconds closed in the run. */
  closed_s: number;
  /** Most vehicles waiting at it at once. */
  max_queue: number;
  /** Seconds the street line vehicles lost waiting there, all together. */
  lines_lost_s: number;
  /** The lines (their index) that waited there. */
  lines: number[];
}

/** The corridors' signal plans a road run uses (#282). */
export interface SignalPlan {
  corridors: {
    name: string;
    cycle_s: number;
    weight_a: number;
    junctions: {
      nodes: number[];
      name?: string;
      /** The corridor street's OSM ways. */
      main: number[];
      main_green_s: number;
      cross_green_s: number;
      /** When in the cycle the corridor street's green starts, s. */
      offset_s: number;
    }[];
  }[];
}

/** A corridor of a road run's results: its plan as run, with and without (worker `corridor.summary`). */
/** The background cars of a run. */
export interface RoadTraffic {
  cars: number;
  target_car_km: number;
  sampled_car_km: number;
  /** `matrix`: the cars came from a car matrix (#286); absent: from the streets' peak values. */
  source?: "matrix";
  /** The matrix's cars before they were fitted to the counts. */
  matrix_cars?: number;
  kept_share?: number;
}

/** How well a run met the traffic counts: each count's hourly flows and GEH, and the share under `geh_ok`. */
export interface CountFit {
  geh_ok: number;
  share_ok: number | null;
  counts: {
    id: string;
    name: string;
    kind: "street" | "junction";
    lonlat: LonLat;
    towards_deg: number | null;
    from_s: number;
    to_s: number;
    counted_h: number;
    /** Null: the count is not on a street of the run's network. */
    modelled_h: number | null;
    geh: number | null;
  }[];
}

export interface CorridorResult {
  name: string;
  cycle_s: number;
  length_m: number;
  junctions: {
    name: string;
    lonlat: LonLat;
    at_m: number;
    offset_s: number;
    main_green_s: number;
    cross_green_s: number;
    /** When the corridor street had green, s from its offset: (start, end). */
    windows: [number, number][];
    /** False: the light kept its own program (no green of its own for each street). */
    planned: boolean;
    main_delay_s: number | null;
    without_main_delay_s: number | null;
    cross_delay_s: number | null;
    without_cross_delay_s: number | null;
  }[];
  /** Each line's average time through the whole corridor, each way, with and without the plan. */
  lines: {
    index: number;
    name: string;
    dir: "a" | "b";
    passes: number;
    time_s: number;
    without_passes: number;
    without_time_s: number | null;
  }[];
  /** The line vehicles' passes along the corridor with the plan: `[t, m]` points. */
  paths: { line: number; dir: "a" | "b"; points: [number, number][] }[];
}

/** The signal priority values from the assumption library. */
export interface PriorityValues {
  detect_m: number;
  max_extension_s: number;
  min_green_s: number;
  insert_green_s: number;
  yellow_s: number;
  late_s: number;
}

/** A line with signal priority, with and without it (worker `priority.summary`). */
export interface PriorityLine {
  index: number;
  name: string;
  when: "always" | "late";
  run_cycle_s?: number;
  without_run_cycle_s?: number;
  lost_signals_s?: number;
  without_lost_signals_s?: number;
  punctuality?: number;
  without_punctuality?: number;
  mean_delay_s?: number;
  without_mean_delay_s?: number;
  trips_run?: number;
  without_trips_run?: number;
}

/** A junction whose lights gave priority, with its approaches' delay with and without it. */
export interface PriorityJunction {
  id: string;
  name: string;
  lonlat: LonLat;
  /** Times a street line vehicle called. */
  calls: number;
  /** Greens stretched, and the seconds added in all. */
  extended: number;
  extended_s: number;
  /** Reds cut short. */
  early: number;
  /** Phases inserted. */
  inserted: number;
  delay_s: number;
  without_delay_s: number | null;
  approaches: { street: string; from_deg: number; delay_s: number; without_delay_s: number | null }[];
}

/** The results of signal priority: the lines and lights, with and without it. */
export interface PriorityResult {
  lines: PriorityLine[];
  junctions: PriorityJunction[];
}

/** The junction report's values from the assumption library. */
export interface JunctionValues {
  saturation_pcphpl: number;
  left_factor: number;
  right_factor: number;
  lost_s: number;
  bus_pce: number;
  allway_headway_s: number;
}

export interface RoadParams {
  from_s: number;
  to_s: number;
  /** A second peak in the same run (the evening peak of a run of both peaks). */
  second?: { from_s: number; to_s: number };
  warmup_s?: number;
  seed?: number;
  step_s?: number;
}

/** One line's measures (worker `line_results`). */
export interface RoadLineResult {
  index: number;
  name: string;
  mode: string;
  color: string;
  energy: Energy;
  problem: string | null;
  /** Why it cannot run, as a message for the app language (runs saved before messages: absent). */
  problem_msg?: RoadMsg | null;
  notes: RoadNote[];
  vehicles: number;
  cycle_s: number;
  circuit_m: number;
  trips?: number;
  trips_run?: number;
  planned_run_s?: number;
  run_cycle_s?: number;
  speed_kmh?: number;
  punctuality?: number;
  mean_delay_s?: number;
  p95_delay_s?: number;
  bunched_share?: number;
  lost_traffic_s?: number;
  lost_signals_s?: number;
  back_in_depot?: number;
  /**
   * With dwells from passengers: the line's dwell, the average planned dwell at its stops in the period, and
   * its longest stop. Absent when every stop took the line's dwell.
   */
  dwell?: { usual_s: number; mean_s: number; longest_s: number; stop: string };
  energy_use?: {
    kwh: number;
    km: number;
    kwh_per_km: number;
    battery_kwh: number;
    min_charge_share: number | null;
    ran_out: number;
  };
  /**
   * The depot runs as driven, found in traffic, next to the drawn ones (worker `depot_routes`): mean metres
   * per vehicle from the slot to the first stop and back (null: not driven or not drawn), and how many times
   * a vehicle took another way than planned. Absent without a depot, and in runs saved before.
   */
  depot_runs?: {
    out_m: number | null;
    out_drawn_m: number | null;
    in_m: number | null;
    in_drawn_m: number | null;
    rerouted: number;
  };
}

export interface RoadEvent {
  kind: "gridlock" | "energy_out" | "not_back";
  t: number;
  vehicle: string;
  line: number;
  lonlat: LonLat | null;
}

/** A place where street line vehicles stood outside their stops (worker `hotspot_list`), most lost first. */
/** What the cars drove and gave off: on one street, or in the whole network of the run. */
export interface CarEmissions {
  car_km: number;
  fuel_kg: number;
  co2_kg: number;
  nox_g: number;
  /** PM10 from the exhaust and from tyres, brakes and the road. */
  pm_g: number;
}

/** The background cars' fuel use and exhaust in a road run (SUMO's HBEFA 4.2 model). */
export interface RoadEmissions {
  /** SUMO's emission class every car was given. */
  model: string;
  total: CarEmissions;
  /** The named streets with the most CO2, most first. */
  streets: (CarEmissions & { name: string })[];
}

/** When an encounter of two vehicles counts as a conflict. */
export interface ConflictLimits {
  ttc_s: number;
  drac_mps2: number;
  pet_s: number;
}

/** Conflicts counted by the kind of encounter. */
export interface ConflictKinds {
  /** One vehicle behind the other. */
  rear_end: number;
  /** Changing lane or merging. */
  merging: number;
  crossing: number;
  /** Oncoming, a collision, or unknown. */
  other: number;
}

/** The conflicts between vehicles in a road run (SUMO's SSM device). */
export interface RoadConflicts {
  limits: ConflictLimits;
  total: number;
  by_kind: ConflictKinds;
  /** Conflicts a street line vehicle was in. */
  with_lines: number;
  /** "lines": only conflicts a bus or tram was in were looked for; absent in older runs (every vehicle). */
  scope?: "lines";
  /** Junctions and streets with the most conflicts, most first. */
  places: (ConflictKinds & {
    kind: "junction" | "street";
    name: string;
    lonlat: [number, number];
    n: number;
    /** Indexes of the lines whose vehicles were in a conflict there. */
    lines: number[];
  })[];
}

/** How a junction of the report is controlled. */
export type JunctionKind = "signal" | "give_way" | "stop" | "allway_stop" | "roundabout";

/** Level of service, HCM 7th edition. */
export type Los = "A" | "B" | "C" | "D" | "E" | "F";

/** A lane group of an approach: lanes with the same turns, or the bus lanes (worker `junctions.report`). */
export interface JunctionGroup {
  /** The turns its lanes serve: L left, T through, R right. */
  turns: string;
  bus: boolean;
  lanes: number;
  /** Vehicles through the junction per hour, buses and trams counted as `bus_pce` cars. */
  volume_pcph: number;
  capacity_pcph: number;
  vc: number;
  /** Time lost per vehicle on the approach and in the junction, s. */
  delay_s: number;
  /** 95th percentile of the queue of standing vehicles, m. */
  queue_m: number;
  los: Los;
}

/** A junction a street line drives through, with its approaches (worker `junctions.report`). */
export interface JunctionReport {
  id: string;
  kind: JunctionKind;
  /** The streets that meet there, empty when OSM names none. */
  name: string;
  lonlat: LonLat;
  /** Delay per vehicle over all approaches, weighted by their vehicles, s. */
  delay_s: number;
  /** The worst level of service of its lane groups. */
  los: Los;
  approaches: {
    street: string;
    /** Where the approach comes from, degrees clockwise from north. */
    from_deg: number;
    groups: JunctionGroup[];
  }[];
}

/** The results of one peak of a run. */
export interface PeakResult {
  notes: RoadNote[];
  lines: RoadLineResult[];
  events: RoadEvent[];
  hotspots?: RoadHotspot[];
  traffic: RoadTraffic | null;
  /** Each traffic count against the run, when the cars came from a matrix fitted to counts (#286). */
  counts?: CountFit;
  emissions?: RoadEmissions;
  conflicts?: RoadConflicts;
  junctions?: JunctionReport[];
  priority?: PriorityResult;
  corridors?: CorridorResult[];
  level_crossings?: RoadCrossingResult[];
  tram_lines?: RoadTramLineResult[];
  run: RoadResult["run"];
}

export interface RoadHotspot {
  /**
   * `signal`: waiting at a red light; `street`: standing in traffic; `junction`: standing inside a junction;
   * `level_crossing`: waiting for a train.
   */
  kind: "signal" | "street" | "junction" | "level_crossing";
  /** The street's name, empty when OSM gives none. */
  name: string;
  lonlat: LonLat;
  /** Seconds lost there by all street line vehicles together. */
  lost_s: number;
  /** The lines (their index) that lost time there. */
  lines: number[];
}

/** A tram line of the railway on the run's streets, in the reported period (worker `Trams.line_results`). */
export interface RoadTramLineResult {
  line: string;
  /** Trams that drove on the streets. */
  trams: number;
  /** Departures from its stops on the streets. */
  departures: number;
  /** Share of those that left at most 2 min after the plan; null without departures. */
  punctuality: number | null;
  /** Mean lateness of those departures, s (0 when early on average); null without departures. */
  mean_delay_s: number | null;
  /** Time each tram stood at red lights, and in traffic, outside its stops, s. */
  lost_signals_s: number;
  lost_traffic_s: number;
  /** Conflicts its trams were in (only runs that were asked to count them). */
  conflicts?: number;
}

export interface RoadResult {
  notes: RoadNote[];
  lines: RoadLineResult[];
  events: RoadEvent[];
  /** Where the lines lost the most time (runs from before it was recorded: absent). */
  hotspots?: RoadHotspot[];
  network: {
    edges: number;
    km: number;
    signals: number;
    /** Nodes mapped as traffic lights in OSM on the run's streets (runs from before it was counted: absent). */
    osm_signals?: number;
    warnings: number;
  } | null;
  traffic: RoadTraffic | null;
  /** Each traffic count against the run, when the cars came from a matrix fitted to counts (#286). */
  counts?: CountFit;
  /** Fuel use and exhaust of the background cars (runs from before it was measured: absent). */
  emissions?: RoadEmissions;
  /** Conflicts between vehicles (only runs that were asked to count them). */
  conflicts?: RoadConflicts;
  /** The junctions the lines drive through, worst first (runs from before it was reported: absent). */
  junctions?: JunctionReport[];
  /** Signal priority with and without (only runs where a line asked for it). */
  priority?: PriorityResult;
  /** The corridors' signal plans with and without (only runs with a corridor plan). */
  corridors?: CorridorResult[];
  /** The level crossings where trains closed the street (only runs with level crossings). */
  level_crossings?: RoadCrossingResult[];
  /** The railway's tram lines on the streets (only runs with trams in the streets). */
  tram_lines?: RoadTramLineResult[];
  /** The second peak of a run of both peaks. */
  second?: PeakResult;
  run: {
    begin: number;
    end: number;
    from_s: number;
    to_s: number;
    teleports: number;
    collisions: number;
    background_inserted: number;
    vehicles: number;
    back_in_depot: number;
    gridlocks: number;
    wall_s: number;
    speedup: number;
    seed: number;
    step_s: number;
    complete: boolean;
  } | null;
}

/** What the worker is doing now. */
export type RoadStep =
  | { step: "network" | "planning" | "traffic"; period?: 2 }
  /** The server loads the street tiles before the worker takes the run (runs from before it was sent: absent). */
  | { step: "streets"; done: number; of: number }
  | {
      step: "simulating";
      t: number;
      begin: number;
      end: number;
      period?: 2;
      /** The same run without signal priority, for comparison. */
      without_priority?: boolean;
      /** The same run without the corridors' signal plans, for comparison. */
      without_plan?: boolean;
    };

/** A stop or platform of a replay that vehicles call at. */
export interface ReplayStop {
  /**
   * The stop's id in the project's published network (`benefits/timetable.ts` `projectTimetable`): `rail:<platform
   * edge id>` for a train's platform, `s<street line index>:street-<line name>:<point id>` for a street line's stop.
   */
  id: string;
  name: string;
  /**
   * The merged station it is part of: the station's id in the ridership grouping (`benefits/network.ts`
   * `networkOf`, as the replay's station picks have it). That grouping needs the project's whole current network,
   * so it is set when the replay is played against it (`replayStops.ts` `withStations`); absent until then, and
   * where the stop is not in the network.
   */
  station?: string;
  /** The platform label passengers see (trains), if it has one. */
  platform?: string;
  /** Where it is; null where it cannot be placed on the map. */
  at: LonLat | null;
}

/** The replay (worker `pack_replay`): a track per vehicle, one sample per frame while it is out. */
export interface Replay {
  version: 1;
  begin: number;
  frame_s: number;
  frames: number;
  /** The lines, with their vehicle's length and width, m (absent in replays made before they were recorded). */
  lines: {
    index: number;
    name: string;
    color: string;
    mode: string;
    length_m?: number;
    width_m?: number;
    /**
     * The sections of the line's vehicle, front to back (fleet/vehicleLayout.ts), for drawing it bending at its
     * joints; absent in replays made before they were recorded (the mode's usual sections are drawn).
     */
    sections?: LayoutSection[];
  }[];
  vehicles: {
    id: string;
    line: number;
    number: number;
    slot_out: LonLat | null;
    slot_in: LonLat | null;
    /** First frame, -1 when the vehicle never left. */
    f0: number;
    /** Five numbers per frame: lon·1e5, lat·1e5, heading °, speed km/h, charge % (-1 without a battery). */
    s: number[];
    /**
     * Where the vehicle went round a curve or a corner between two frames: under key k, the points it passed
     * from frame k − 1 to frame k (counted from `f0`), lon·1e5 and lat·1e5 each, so the map follows its track
     * or street between frames. Absent where it went straight (and in replays made before it was recorded).
     */
    via?: Record<number, number[]>;
    /**
     * The catalogue vehicle it is (a street line's `vehicle`, a rail line's train type), for its model and
     * specifications; absent where the line has none, and in replays made before it was recorded.
     */
    catalogue?: string;
    /**
     * The vehicle's planned stops in plan order: planned departure, arrival and departure (s after midnight, -1
     * when it did not get there), the kind (0 along a trip, 1 first stop of a trip, 2 back at the first stop
     * after the last trip) and, in replays with `stops`, the index of the stop in `stops` (-1 when not known).
     * Five numbers each with `stops`, four without (replays made before stops were recorded): read them with
     * `replay.ts` `callStride`. Absent in replays of runs made before it was recorded.
     */
    st?: number[];
    /**
     * Drawn only while on its track (its first to its last frame): a tram of the railway on a street, which
     * comes from and goes back to its own track (`withTrams`).
     */
    only_on_track?: boolean;
  }[];
  /**
   * The stops and platforms the vehicles call at; each call in a vehicle's `st` names one by its index here.
   * Absent in replays made before stops were recorded (their calls have four numbers and no stop).
   */
  stops?: ReplayStop[];
  events: RoadEvent[];
  /**
   * The railway's trams on the streets (worker `trams.Trams.tracks`): each stay on a street, with its line's
   * name, first frame and four numbers per frame (lon·1e5, lat·1e5, heading °, speed km/h). Absent without
   * trams in the run.
   */
  trams?: { line: string; f0: number; s: number[] }[];
}
