/**
 * Purpose: the road run's scenario from the project: each street line's circuit, departures in the run's
 * window, depot runs and vehicle; the depots the lines use with their driving network and a slot per vehicle
 * (the depot layout engine's `analyse`); the GIS tab's street setup and traffic peaks; the project values.
 */
import { planOf } from "../signal-plan/compute";
import type { ZoneCentre } from "../traffic-counts/csv";
import type { TrafficCount } from "../traffic-counts/types";
import type { SignalCorridor } from "../signal-plan/types";
import { stopName } from "../capacity/streetRun";
import { depotInput, lineVehicle } from "../depots/model";
import { layoutForVehicle } from "../fleet/vehicleLayout";
import type { DepotEngine, DepotReports, Report, SavedDepot } from "../depots/types";
import { projectServiceDay } from "../journey-planner/network";
import { fittingTurns, plannedTrips, type ShortTurn, timingBands } from "../street-lines/serviceBands";
import { paramValue } from "../costs/params";
import { fullTiming } from "../street-lines/modes";
import { type SavedStreetLine, streetLineColor } from "../street-lines/saved";
import { lineServiceDay, vehicleById } from "../street-lines/service";
import type { JunctionSetup, StreetSetup } from "../street-setup/types";
import { LIBRARY_PARAMS, paramLibrary, type PreferencesDoc } from "../../workspace/preferences";
import { scenarioCrossings, scenarioTrams } from "./crossings";
import type { StopDwellHours } from "./dwells";
import { central } from "./params";
import type { Energy, RoadDepot, RoadLine, RoadScenario, SignalPlan } from "./types";

/** Why a street line is left out of the road run. */
export type LineProblem = "notRouted" | "noService";

export interface BuiltScenario {
  scenario: RoadScenario;
  /** Lines left out, by their index in the project's street lines. */
  skipped: { index: number; name: string; problem: LineProblem }[];
  /** Lines that run without a shared depot (they start and end on the street). */
  noDepot: { index: number; name: string }[];
}

/** Purpose: the line's short turns that fit its route (`validShortTurn`), in the order its trips name them. */
export function lineTurns(line: SavedStreetLine): ShortTurn[] {
  return fittingTurns(line.view.points, fullTiming(line.timing).shortTurns);
}

/**
 * Purpose: a line's planned trips from its first stop in `[from, to)`, as the journey planner has them, with
 * its night band and short turns: each trip's departure, and the short turn it makes (an index into
 * `lineTurns`; null: the whole route).
 */
export function lineTrips(
  line: SavedStreetLine,
  from: number,
  to: number,
): { at: number; turn: number | null }[] {
  const t = fullTiming(line.timing);
  if (t.headwayMin <= 0 || t.offPeakHeadwayMin <= 0) return [];
  return plannedTrips(
    lineServiceDay(t),
    t.headwayMin * 60,
    t.offPeakHeadwayMin * 60,
    timingBands(t),
    lineTurns(line),
  )
    .filter((x) => x.at >= from && x.at < to)
    .map((x) => ({ at: x.at, turn: x.turn }));
}

/** Purpose: a line's planned departures from its first stop in `[from, to)` (`lineTrips`), short trips too. */
export function lineDepartures(line: SavedStreetLine, from: number, to: number): number[] {
  return lineTrips(line, from, to).map((x) => x.at);
}

/** Purpose: what a line's vehicle runs on: a trolleybus, a battery vehicle, or anything else. */
export function lineEnergy(line: SavedStreetLine): Energy {
  if (line.profile.mode === "trolleybus") return "trolleybus";
  return lineVehicle(line).battery ? "battery" : "other";
}

/**
 * Purpose: one street line for the road run, or the reason it cannot run. The circuit starts at the line's
 * first end stop (as in the system test); leg k runs from point k to point k + 1, the last back to point 0.
 */
export function roadLine(
  line: SavedStreetLine,
  index: number,
  from: number,
  to: number,
  prefs: PreferencesDoc["values"] | undefined,
  depotIds: ReadonlySet<string>,
): RoadLine | LineProblem {
  const v = line.view;
  const n = v.points.length;
  if (n < 2 || v.legs.length !== n || v.points.filter((p) => p.kind !== "via").length < 2) return "notRouted";
  if (v.legs.some((l) => l.coords.length < 2)) return "notRouted";
  const trips = lineTrips(line, from, to);
  if (!trips.length) return "noService";
  const s = Math.max(
    0,
    v.points.findIndex((p) => p.kind === "end_stop"),
  );
  const order = Array.from({ length: n }, (_, j) => (s + j) % n);
  const at = (pointId: number) => {
    const i = v.points.findIndex((p) => p.id === pointId);
    return i < 0 ? 0 : (i - s + n) % n;
  };
  const trip = (kind: "pull_out" | "pull_in") => {
    const d = v.depot_trips.find((x) => x.kind === kind && x.coords.length >= 2);
    return d ? { coords: d.coords, time_s: d.time_s, at: at(d.stop) } : null;
  };
  const t = fullTiming(line.timing);
  // The short turns, at their points on the circuit from the first end stop, with the route between the stops.
  const turns = lineTurns(line).map((x) => ({
    turn_at: (x.turnAt - s + n) % n,
    back_from: (x.backFrom - s + n) % n,
    coords: x.route && x.route.status !== "error" ? x.route.coords : [],
    time_s: x.route?.time_s ?? 0,
  }));
  const mode = line.profile.mode;
  const energy = lineEnergy(line);
  const veh = lineVehicle(line);
  return {
    index,
    name: line.name || `Street line ${index + 1}`,
    mode,
    color: streetLineColor(line),
    vehicle: {
      length_m: veh.length_m,
      width_m: veh.width_m,
      max_speed_kmh: line.profile.max_speed_kmh,
      weight_t: line.profile.weight_t,
      mass_t: runningMass(line, prefs),
      energy,
      battery_kwh: energy === "other" ? null : central("road.battery_capacity_kwh", mode, prefs),
      hvac_kw: central("energy.hvac_power_kw", mode, prefs),
      accel_ms2: within(central("mode.acceleration_ms2", mode, prefs), 0.1, 3),
      decel_ms2: within(central("mode.service_braking_ms2", mode, prefs), 0.1, 5),
      wheel_power_kw: wheelPower(line, prefs),
      sections: layoutForVehicle(line.vehicle, 1, { mode, length_m: veh.length_m, width_m: veh.width_m })
        .sections,
    },
    dwell_s: t.dwellS,
    layover_s: t.layoverMin * 60,
    points: order.map((i) => {
      const p = v.points[i]!;
      return {
        name: stopName(p),
        kind: p.kind,
        lonlat: p.lonlat,
        // A stop built as a bay: the vehicle pulls off the lane there.
        ...(p.kind !== "via" && p.design === "bay" ? { design: "bay" as const } : {}),
      };
    }),
    legs: order.map((i) => ({ coords: v.legs[i]!.coords, time_s: v.legs[i]!.time_s })),
    departures: trips.map((x) => x.at),
    ...(trips.some((x) => x.turn !== null)
      ? { short_turns: turns, departure_turns: trips.map((x) => x.turn) }
      : {}),
    pull_out: trip("pull_out"),
    pull_in: trip("pull_in"),
    depot: line.depotId && depotIds.has(line.depotId) ? line.depotId : null,
    // Signal priority at the lights on the route, when the line asks for it with at least one action.
    ...(t.signalPriority?.actions.length
      ? { signal_priority: { when: t.signalPriority.when, actions: [...t.signalPriority.actions] } }
      : {}),
  };
}

/**
 * Purpose: the mass a line's vehicle runs at: its gross weight less the passengers it does not carry on average
 * (`road.passenger_load_share` of its places full, `road.passenger_mass_kg` each). Places come from the catalogue
 * vehicle, else the library's (`mode.vehicle_capacity`).
 */
export function runningMass(line: SavedStreetLine, prefs: PreferencesDoc["values"] | undefined): number {
  const mode = line.profile.mode;
  const places = vehicleById(line.vehicle)?.capacity ?? paramValue("mode.vehicle_capacity", mode, prefs)[1];
  const empty = (1 - Math.min(1, central("road.passenger_load_share", mode, prefs))) * places;
  const mass = line.profile.weight_t - (empty * central("road.passenger_mass_kg", mode, prefs)) / 1000;
  return Math.max(1, Math.round(mass * 10) / 10);
}

/**
 * Purpose: the power that reaches a line vehicle's wheels when it speeds up (kW): the catalogue vehicle's rated
 * power times `road.traction_efficiency`. Null when the line has no catalogue vehicle or the vehicle no power,
 * and the run then uses the starting acceleration at every speed.
 */
export function wheelPower(
  line: SavedStreetLine,
  prefs: PreferencesDoc["values"] | undefined,
): number | null {
  const kw = vehicleById(line.vehicle)?.power_kw;
  if (typeof kw !== "number" || !Number.isFinite(kw) || kw <= 0) return null;
  const p = Math.round(kw * central("road.traction_efficiency", line.profile.mode, prefs) * 10) / 10;
  return p >= 1 ? Math.min(p, 2000) : null;
}

/** Purpose: a project value kept within what the road run accepts (a preference of 0 or 9 must not stop it). */
function within(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Purpose: a depot for the road run: its driving network and a slot for each vehicle of its lines. */
export function roadDepot(
  depot: SavedDepot,
  lines: readonly SavedStreetLine[],
  prefs: PreferencesDoc["values"] | undefined,
  engine: DepotReports,
): RoadDepot {
  const report = engine.analyse(depotInput(depot, lines, prefs));
  return {
    id: depot.id,
    name: depot.name,
    network: report.network,
    lanes: (depot.layout?.lanes ?? []).map((l) => ({
      id: l.id,
      slots: l.slots.map((x) => ({
        id: x.id,
        center: x.center,
        heading_deg: x.heading_deg,
        length_m: x.length_m,
        charger: x.charger,
      })),
    })),
    assignments: report.capacity.assignments,
  };
}

/** The emission model of SUMO whose passenger car classes `street.car_emission_class` names. */
const EMISSION_MODEL = "HBEFA4";

/**
 * Purpose: SUMO's emission class of the background cars: the project's choice, else the assumption library's
 * (`street.car_emission_class`), with the model's prefix.
 */
export function carEmissionClass(choices: PreferencesDoc["choices"] | undefined): string {
  const p = LIBRARY_PARAMS.find((x) => x.id === "street.car_emission_class");
  const lib = p ? paramLibrary(p, "*") : "";
  const own = choices?.["street.car_emission_class"];
  const pick = own && (p?.options ?? []).includes(own) ? own : typeof lib === "string" ? lib : "";
  return `${EMISSION_MODEL}/${pick}`;
}

/**
 * Purpose: the depot checks of the laid-out depots, worked out on the server before a road run is built, so
 * `buildScenario` has their driving networks at hand.
 * Inputs: the depot engine, the depots, the street lines and the project's values. Output: the checks by input.
 */
export async function analysedDepots(
  engine: Pick<DepotEngine, "analyse">,
  depots: readonly SavedDepot[],
  lines: readonly SavedStreetLine[],
  prefs: PreferencesDoc["values"] | undefined,
): Promise<DepotReports> {
  const reports = new Map<string, Report>();
  for (const d of depots) {
    if ((d.layout?.lanes.length ?? 0) === 0) continue;
    const input = depotInput(d, lines, prefs);
    reports.set(JSON.stringify(input), await engine.analyse(input));
  }
  return {
    analyse: (input) => {
      const r = reports.get(JSON.stringify(input));
      if (!r) throw new Error("the depot was not checked");
      return r;
    },
  };
}

/**
 * Purpose: the corridors used in road runs with their plans (`signal_plan`), or nothing when none is.
 * Each junction carries its OSM nodes, the corridor street's ways, its two greens and its offset.
 */
/** Where a road run's background traffic comes from (#286). */
export type Background =
  | { source: "streets" }
  /** The car trips of a finished demand run (the worker reads them), fitted to the counts. */
  | { source: "demand"; runId: string; counts: readonly TrafficCount[] }
  /** An uploaded matrix, by zone index, fitted to the counts. */
  | {
      source: "upload";
      zones: ZoneCentre[];
      trips: [number, number, number][];
      counts: readonly TrafficCount[];
    };

/**
 * Purpose: the background traffic part of the scenario for a car matrix: the matrix (a demand run by id, or the
 * uploaded zones and trips), the counts it is fitted to, and the library's values; nothing for the streets'
 * peak values.
 */
export function matrixTraffic(
  b: Background | undefined,
  prefs: PreferencesDoc["values"] | undefined,
): Partial<RoadScenario["traffic"]> {
  if (!b || b.source === "streets") return {};
  if (b.source === "upload" && (b.zones.length < 2 || !b.trips.length)) return {};
  return {
    matrix: b.source === "demand" ? { demand_run_id: b.runId } : { zones: b.zones, trips: b.trips },
    counts: b.counts.map((c) => ({
      id: c.id,
      ...(c.name ? { name: c.name } : {}),
      kind: c.kind,
      ...(c.way !== undefined ? { way: c.way } : {}),
      ...(c.nodes?.length ? { nodes: c.nodes } : {}),
      lonlat: c.lonlat,
      towards_deg: c.towards_deg,
      from_s: c.from_s,
      to_s: c.to_s,
      cars: c.cars,
    })),
    connector_m: central("road.matrix_connector_m", "*", prefs),
    reroute_period_s: central("road.reroute_period_s", "*", prefs),
    geh_ok: central("road.count_geh_ok", "*", prefs),
  };
}

export function signalPlan(
  corridors: readonly SignalCorridor[],
  lines: readonly SavedStreetLine[],
  prefs: PreferencesDoc["values"] | undefined,
): { signal_plan?: SignalPlan } {
  const out: SignalPlan["corridors"] = [];
  for (const c of corridors) {
    if (!c.on) continue;
    const plan = planOf(c, lines, prefs);
    if (!plan) continue;
    out.push({
      name: c.name,
      cycle_s: plan.cycle_s,
      weight_a: c.weight_a,
      junctions: plan.junctions.map((j, i) => ({
        nodes: c.junctions[i]!.nodes,
        ...(c.junctions[i]!.name ? { name: c.junctions[i]!.name } : {}),
        main: j.main,
        main_green_s: j.main_green_s,
        cross_green_s: j.cross_green_s,
        offset_s: j.offset_s,
      })),
    });
  }
  return out.length ? { signal_plan: { corridors: out } } : {};
}

/**
 * Purpose: the whole scenario of a road run for the period `[from, to)` with `warmup` seconds of service
 * before it, with each line's dwells from passengers when `stopDwells` gives them. Lines the planner did not
 * tick are left out without a message, and so are the depots only they use. Depots without a layout are left
 * out (their lines start and end on the street).
 */
export function buildScenario(input: {
  lines: readonly SavedStreetLine[];
  depots: readonly SavedDepot[];
  setups: readonly StreetSetup[];
  /** The GIS tab's junction setups: traffic lights given to or taken from junctions. */
  junctions?: readonly JunctionSetup[];
  /** The GIS tab's signal corridors; those used in road runs go with their plans. */
  corridors?: readonly SignalCorridor[];
  /** Where the background traffic comes from: the streets' peak values (default) or a car matrix (#286). */
  background?: Background;
  prefs: PreferencesDoc["values"] | undefined;
  /** The project's choices among the library's options (the cars' emission class); absent: the library's. */
  choices?: PreferencesDoc["choices"];
  /** Also count the conflicts between vehicles (slower run). */
  conflicts?: boolean;
  from: number;
  to: number;
  warmup: number;
  /**
   * A second peak in the same run (the evening when `[from, to)` is the morning): its lines with their
   * departures and dwells in `[second.from, second.to)`; the run reports both.
   */
  second?: { from: number; to: number };
  /** The lines the planner ticked, by their index in `lines`; left out, every line runs. */
  picked?: (index: number) => boolean;
  /** Null for a preview: which lines run and which depots they use, without the depots' networks. */
  engine: DepotReports | null;
  /**
   * The railway tool's track topology (JSON text, built with the streets under it): its level crossings close
   * the streets for the trains in the run. Absent or empty: no level crossings.
   */
  railTopology?: string | null;
  /**
   * The railway's service lines (JSON text) and its run settings: with a topology that runs trams along streets,
   * the rail kernel hands its trams to the road run there (ADR-0007). Absent: no trams in the streets.
   */
  railLines?: string | null;
  railParams?: Record<string, unknown>;
  /**
   * A simulation of the Sim Lab, which sends the railway itself: the scenario only asks for its trams
   * (`{ from_rail: true }`), and the worker gives them the simulation's railway.
   */
  tramsFromRail?: boolean;
  /**
   * The dwell at each stop of a line in each hour of the run from the people boarding and alighting
   * (`dwells.ts`), or null to keep the line's dwell; absent: every line keeps its dwell.
   */
  stopDwells?: (
    line: SavedStreetLine,
    index: number,
    road: RoadLine,
    fromS: number,
    toS: number,
  ) => StopDwellHours | null;
}): BuiltScenario {
  const { lines, prefs } = input;
  const laidOut = input.depots.filter((d) => (d.layout?.lanes.length ?? 0) > 0);
  const ids = new Set(laidOut.map((d) => d.id));
  const out: RoadLine[] = [];
  const skipped: BuiltScenario["skipped"] = [];
  const noDepot: BuiltScenario["noDepot"] = [];
  const linesOf = (from: number, to: number, report: boolean): RoadLine[] => {
    const these: RoadLine[] = [];
    lines.forEach((line, index) => {
      if (input.picked && !input.picked(index)) return;
      const r = roadLine(line, index, from - input.warmup, to, prefs, ids);
      const name = line.name || `Street line ${index + 1}`;
      if (typeof r === "string") {
        if (report) skipped.push({ index, name, problem: r });
      } else {
        const dwells = input.stopDwells?.(line, index, r, from - input.warmup, to) ?? null;
        if (dwells) r.stop_dwells = dwells;
        these.push(r);
        if (report && !r.depot) noDepot.push({ index, name });
      }
    });
    return these;
  };
  out.push(...linesOf(input.from, input.to, true));
  const second = input.second ? linesOf(input.second.from, input.second.to, false) : [];
  const used = new Set([...out, ...second].map((l) => l.depot).filter((d): d is string => d !== null));
  const engine = input.engine;
  const depots = engine
    ? laidOut.filter((d) => used.has(d.id)).map((d) => roadDepot(d, lines, prefs, engine))
    : [];
  const side = lines.find((l) => l.rules?.traffic_side)?.rules.traffic_side ?? "right";
  const peaks = projectServiceDay().peaks.map(([a, b]) => [a, b] as [number, number]);
  const levelCrossings = scenarioCrossings(input.railTopology, peaks);
  const trams = scenarioTrams(input.railTopology, input.railLines, input.railParams ?? {});
  return {
    scenario: {
      driving_side: side,
      lines: out,
      depots,
      streets: input.setups.map((s) => ({
        way: s.way,
        oneway: s.oneway ?? null,
        traffic_lanes: s.traffic_lanes ?? null,
        bus_lane: s.bus_lane ?? null,
        sections: s.sections ?? null,
        cars_morning_peak: s.cars_morning_peak ?? null,
        cars_evening_peak: s.cars_evening_peak ?? null,
      })),
      junctions: (input.junctions ?? []).map((j) => ({
        nodes: j.nodes,
        ...(typeof j.signals === "boolean" ? { signals: j.signals } : {}),
        ...(j.control ? { control: j.control } : {}),
        ...(j.main?.length ? { main: j.main } : {}),
        ...(typeof j.priority_crossings === "boolean" ? { priority_crossings: j.priority_crossings } : {}),
        ...(typeof j.pedestrians_per_hour === "number"
          ? { pedestrians_per_hour: j.pedestrians_per_hour }
          : {}),
        ...(j.signal_priority ? { signal_priority: j.signal_priority } : {}),
      })),
      traffic: {
        defaults: {
          trunk: central("street.peak_cars_trunk_vph", "*", prefs),
          primary: central("street.peak_cars_primary_vph", "*", prefs),
          secondary: central("street.peak_cars_secondary_vph", "*", prefs),
          tertiary: central("street.peak_cars_tertiary_vph", "*", prefs),
          local: central("street.peak_cars_local_vph", "*", prefs),
        },
        off_peak_share: central("road.off_peak_traffic_share", "*", prefs),
        peaks,
        ...matrixTraffic(input.background, prefs),
      },
      trolley_charge_kw: central("road.trolley_wire_charge_kw", "*", prefs),
      crossing_pedestrians_per_hour: central("road.crossing_pedestrians_per_hour", "*", prefs),
      car_emission_class: carEmissionClass(input.choices),
      junction_report: {
        saturation_pcphpl: central("road.junction_saturation_pcphpl", "*", prefs),
        left_factor: central("road.junction_left_turn_factor", "*", prefs),
        right_factor: central("road.junction_right_turn_factor", "*", prefs),
        lost_s: central("road.junction_lost_time_s", "*", prefs),
        bus_pce: central("road.junction_bus_pce", "*", prefs),
        allway_headway_s: central("road.junction_allway_headway_s", "*", prefs),
      },
      signal_priority: {
        detect_m: central("road.tsp_detect_m", "*", prefs),
        max_extension_s: central("road.tsp_max_extension_s", "*", prefs),
        min_green_s: central("road.tsp_min_green_s", "*", prefs),
        insert_green_s: central("road.tsp_insert_green_s", "*", prefs),
        yellow_s: central("road.tsp_yellow_s", "*", prefs),
        late_s: central("road.tsp_late_min", "*", prefs) * 60,
      },
      ...signalPlan(input.corridors ?? [], input.lines, prefs),
      ...(second.length ? { second: { lines: second } } : {}),
      ...(levelCrossings.length ? { level_crossings: levelCrossings } : {}),
      ...(trams ? { trams: input.tramsFromRail ? { from_rail: true as const } : trams } : {}),
      ...(input.conflicts
        ? {
            conflicts: {
              ttc_s: central("road.conflict_ttc_s", "*", prefs),
              drac_mps2: central("road.conflict_drac_mps2", "*", prefs),
              pet_s: central("road.conflict_pet_s", "*", prefs),
            },
          }
        : {}),
    },
    skipped,
    noDepot,
  };
}
