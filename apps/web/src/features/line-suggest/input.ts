/**
 * What the line suggestions start from: the trips of the project's demand run, or an estimate from where people
 * live; the settings from the form and the assumption library; and accepted drafts as street lines.
 */
import type { DemandResult } from "../demand/api";
import { DEFAULT_TIMING } from "../street-lines/modes";
import { nextLineColor, newLineId, type SavedStreetLine } from "../street-lines/saved";
import type { LineView, LonLat, Mode, RoutingRules, VehicleProfile } from "../street-lines/types";
import { peopleDemand, type PeopleGrid, type ProjectNetwork } from "../walk/model";
import { paramNumber, type PreferencesDoc, streetRulesFrom } from "../../workspace/preferences";
import { type Centre, type DraftLine, type Flow, gravityFlows, type SuggestSettings } from "./model";

type Values = PreferencesDoc["values"] | undefined;

/** What the planner sets in the form. */
export interface SuggestForm {
  mode: Mode;
  buses: number;
  /** 0: no limit. */
  maxLines: number;
  headwayMin: number;
  walkM: number;
}

export const MAX_BUSES = 500;

/** Purpose: the form as it opens: 10 buses, the mode's default headway and the mode's walk to a stop. */
export function defaultForm(mode: Mode, prefs: Values): SuggestForm {
  return {
    mode,
    buses: 10,
    maxLines: 0,
    headwayMin: DEFAULT_TIMING.headwayMin,
    walkM: paramNumber("mode.catchment_m", prefs, mode),
  };
}

/** Purpose: the model's settings from the form, the mode's values and the project's parameters. */
export function settingsFrom(form: SuggestForm, doc: PreferencesDoc | null | undefined): SuggestSettings {
  const v = doc?.values;
  const spacing = paramNumber("mode.stop_spacing_m", v, form.mode);
  return {
    buses: Math.max(1, Math.min(MAX_BUSES, Math.round(form.buses))),
    maxLines: Math.max(0, Math.round(form.maxLines)),
    headwayMin: Math.max(1, form.headwayMin),
    walkM: Math.max(50, form.walkM),
    stopSpacingM: spacing,
    corridorM: Math.max(50, form.walkM),
    // At least five stops, and 2 km for city buses.
    minLineM: Math.max(2000, 5 * spacing),
    maxDirectness: streetRulesFrom(doc).directness_warn_ratio,
    detour: paramNumber("analysis.suggest_detour", v),
    speedKmh: paramNumber("analysis.suggest_speed_kmh", v),
    dwellS: paramNumber("mode.dwell_s", v, form.mode),
    layoverMin: paramNumber("timetable.layover_min", v, form.mode),
    serviceHours: paramNumber("cost.service_hours_per_day", v),
    // A change within half the walk to a stop.
    transferM: Math.max(50, form.walkM / 2),
    transferWeight: paramNumber("analysis.suggest_transfer_weight", v),
    minTripsPerBusHour: paramNumber("analysis.suggest_min_trips_per_bus_hour", v),
    seed: 1,
  };
}

export interface SuggestInput {
  centres: Centre[];
  flows: Flow[];
  /** "demand": the trips of a demand run that public transport serves badly; "estimate": a gravity model. */
  source: "demand" | "estimate";
}

/**
 * Purpose: the zones and trips of a finished demand run: the pairs of zones with car and public transport trips
 * that public transport serves badly. Null for runs made before zones had their centre, or without such pairs.
 */
export function demandInput(result: DemandResult): SuggestInput | null {
  const centres = result.zones.flatMap((z): Centre[] =>
    z.lonlat ? [{ id: z.id, lonlat: z.lonlat, people: z.people ?? 0 }] : [],
  );
  if (!centres.length || !result.unserved_lines) return null;
  const flows = result.unserved_lines.map((u) => ({ from: u.from, to: u.to, trips: u.trips }));
  return { centres, flows, source: "demand" };
}

/** Size of the cells people are gathered in for an estimate, m. */
export const ESTIMATE_CELL_M = 800;

/**
 * Purpose: places and trips estimated from where people live in `area`, without a demand run: people gathered
 * in cells of about 800 m, and a gravity model between them.
 */
export function estimateInput(
  grid: PeopleGrid,
  area: [number, number, number, number],
  values: Values,
): SuggestInput {
  const cells = peopleDemand(grid, area, ESTIMATE_CELL_M).filter((c) => c.weight >= 1);
  const centres = cells.map((c, i) => ({ id: `c${i}`, lonlat: [c.lon, c.lat] as LonLat, people: c.weight }));
  const flows = gravityFlows(
    centres,
    paramNumber("analysis.suggest_trips_per_person", values),
    paramNumber("analysis.suggest_reach_m", values),
  );
  return { centres, flows, source: "estimate" };
}

/** Purpose: the stops of each line of the project, so trips they serve are left out. */
export function existingStops(net: ProjectNetwork): LonLat[][] {
  const at = new Map(net.stops.map((s) => [s.id, s.lonlat]));
  return net.lines.map((l) =>
    [...new Set(l.directions.flatMap((d) => d.stops))].flatMap((id) => (at.has(id) ? [at.get(id)!] : [])),
  );
}

/** The typical vehicle of each street mode, as the street router has it (crates/street-routing `default_for`). */
const PROFILES: Record<Mode, Omit<VehicleProfile, "mode">> = {
  bus: {
    height_m: 3.1,
    weight_t: 19,
    length_m: 12,
    max_speed_kmh: 80,
    battery_range_m: 0,
    doors_both_sides: false,
  },
  brt: {
    height_m: 3.2,
    weight_t: 29,
    length_m: 18,
    max_speed_kmh: 80,
    battery_range_m: 0,
    doors_both_sides: false,
  },
  trolleybus: {
    height_m: 3.6,
    weight_t: 29,
    length_m: 18,
    max_speed_kmh: 65,
    battery_range_m: 0,
    doors_both_sides: false,
  },
  intercity_bus: {
    height_m: 3.8,
    weight_t: 24,
    length_m: 13,
    max_speed_kmh: 100,
    battery_range_m: 0,
    doors_both_sides: false,
  },
};

const NO_ROUTE: LineView = {
  points: [],
  legs: [],
  directions: [],
  station_groups: [],
  depot: null,
  depot_trips: [],
  issues: [],
  length_m: 0,
  time_s: 0,
  level_crossings: [],
  crossing_wait_s: 0,
};

/**
 * Purpose: an accepted draft as a street line of the project: its stops (end stops at both ends), the mode's
 * typical vehicle, the project's routing rules and the option's headway. It has no route yet: the street line
 * tool works it out on the streets when the line is opened.
 */
export function draftLine(
  d: DraftLine,
  form: SuggestForm,
  headwayMin: number,
  name: string,
  usedColors: readonly (string | null | undefined)[],
  doc: PreferencesDoc | null | undefined,
): SavedStreetLine {
  const r = streetRulesFrom(doc);
  const rules: RoutingRules = {
    traffic_side: r.traffic_side,
    detour_warn_m: r.detour_warn_m,
    detour_warn_ratio: 0.25,
    grouping_distance_m: r.grouping_distance_m,
    max_snap_m: 150,
    directness_warn_ratio: r.directness_warn_ratio,
    directness_min_m: r.directness_min_m,
    stop_junction_clearance_m: r.stop_junction_clearance_m,
  };
  return {
    id: newLineId(),
    name,
    color: nextLineColor(usedColors),
    profile: { mode: form.mode, ...PROFILES[form.mode] },
    vehicle: null,
    rules,
    timing: { ...DEFAULT_TIMING, headwayMin, offPeakHeadwayMin: headwayMin * 2 },
    points: d.stops.map((s, i) => ({
      lonlat: s.lonlat,
      kind: i === 0 || i === d.stops.length - 1 ? "end_stop" : "stop",
      name: null,
    })),
    depot: null,
    depotStops: {},
    view: NO_ROUTE,
  };
}
