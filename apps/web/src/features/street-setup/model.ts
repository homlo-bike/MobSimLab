import { tNow } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/en";
import type { DelayShares } from "../street-lines/types";
import { layoutOf, type Layout } from "./sections";
import type {
  JunctionControl,
  JunctionPriority,
  JunctionSetup,
  StreetInfo,
  StreetSetup,
  TramShare,
} from "./types";

/** Assumption `street.mixed_traffic_delay_share` (central): extra running time in a main road's traffic. */
export const MIXED_DELAY = 0.25;
/** Assumption `street.bus_lane_delay_share` (central): extra running time in a painted bus or tram lane. */
export const PAINTED_DELAY = 0.08;

/** The assumption library's delays in traffic, used where the project's preferences do not change them. */
export const DEFAULT_DELAYS: DelayShares = { mixed_traffic: MIXED_DELAY, bus_lane: PAINTED_DELAY };

/** What a street is after the planner's setup: each value from the setup, else from OpenStreetMap. */
export interface Effective {
  /** Road traffic runs one way only. */
  oneway: boolean;
  trafficLanes: number;
  busLane: boolean;
  bikeLane: boolean;
  separated: boolean;
  /** `null`: no tram, or the railway editor infers it from the street's width. */
  tram: TramShare | null;
  /** The street has tram rails, or the planner said how a tram shares it. */
  hasTram: boolean;
  /** Cars per hour in each direction in the morning and evening peak. */
  carsMorningPeak: number;
  carsEveningPeak: number;
  /** What the custom layout means for traffic; `null` when the street keeps OSM's lanes. */
  layout: Layout | null;
}

/** Purpose: general traffic lanes as OSM gives them (OSM `lanes` counts bus lanes too). */
export function osmTrafficLanes(info: StreetInfo): number {
  const busLanes = info.bus_lane ? (info.oneway ? 1 : 2) : 0;
  if (info.lanes != null) return Math.max(1, Math.round(info.lanes) - busLanes);
  return info.oneway ? 1 : 2;
}

/** Purpose: the street's values with the setup applied. */
export function effective(info: StreetInfo, setup: StreetSetup | undefined): Effective {
  const s = setup ?? { way: info.way };
  if (s.sections) {
    const l = layoutOf(s.sections);
    const cars = l.carsForward + l.carsBackward;
    return {
      oneway: cars > 0 ? l.carsForward === 0 || l.carsBackward === 0 : !(l.busForward && l.busBackward),
      trafficLanes: cars,
      busLane: l.busLanes > 0,
      bikeLane: l.bikeLane,
      separated: l.separated,
      tram: l.tram ? (l.tramOwnLane ? "own_lane" : "mixed") : null,
      hasTram: l.tram,
      carsMorningPeak: cars ? (s.cars_morning_peak ?? peakCarsDefault(info.class)) : 0,
      carsEveningPeak: cars ? (s.cars_evening_peak ?? peakCarsDefault(info.class)) : 0,
      layout: l,
    };
  }
  const tram = s.tram ?? null;
  return {
    oneway: s.oneway ?? info.oneway,
    trafficLanes: s.traffic_lanes ?? osmTrafficLanes(info),
    busLane: s.bus_lane ?? info.bus_lane,
    bikeLane: s.bike_lane ?? info.bike_lane,
    separated: s.separated ?? (info.class === "busway" || info.class === "bus_guideway"),
    tram,
    hasTram: info.tram || tram !== null,
    carsMorningPeak: s.cars_morning_peak ?? peakCarsDefault(info.class),
    carsEveningPeak: s.cars_evening_peak ?? peakCarsDefault(info.class),
    layout: null,
  };
}

/** Purpose: whether a setup changes anything. */
export function isEmpty(s: StreetSetup): boolean {
  return (
    s.sections == null &&
    s.oneway == null &&
    s.traffic_lanes == null &&
    s.bus_lane == null &&
    s.bike_lane == null &&
    s.separated == null &&
    s.tram == null &&
    s.cars_morning_peak == null &&
    s.cars_evening_peak == null
  );
}

/**
 * Assumptions `street.peak_cars_*_vph` (central): cars per hour in each direction at peak where the
 * planner sets none, by road type. The same value applies to the morning and the evening peak.
 */
export const PEAK_CARS_DEFAULT = {
  trunk: 1500,
  primary: 900,
  secondary: 600,
  tertiary: 300,
  local: 50,
} as const;

/** Largest traffic peak accepted, cars per hour in one direction (about four busy lanes). */
export const MAX_PEAK_CARS = 8000;

/** Purpose: the default cars per hour in each direction at peak for an OSM highway class. */
export function peakCarsDefault(cls: string): number {
  switch (cls) {
    case "motorway":
    case "motorway_link":
    case "trunk":
    case "trunk_link":
      return PEAK_CARS_DEFAULT.trunk;
    case "primary":
    case "primary_link":
      return PEAK_CARS_DEFAULT.primary;
    case "secondary":
    case "secondary_link":
      return PEAK_CARS_DEFAULT.secondary;
    case "tertiary":
    case "tertiary_link":
      return PEAK_CARS_DEFAULT.tertiary;
    // No general traffic: buses only, or people on foot.
    case "busway":
    case "bus_guideway":
    case "pedestrian":
      return 0;
    default:
      return PEAK_CARS_DEFAULT.local;
  }
}

/** Purpose: a typed traffic peak as a value to save: a whole number of cars, `null` when empty or invalid. */
export function parsePeakCars(text: string): number | null {
  const v = Number(text.trim());
  if (text.trim() === "" || !Number.isFinite(v) || v < 0) return null;
  return Math.min(MAX_PEAK_CARS, Math.round(v));
}

/** Purpose: the list with one street's setup replaced (removed when it changes nothing). */
export function upsert(list: readonly StreetSetup[], s: StreetSetup): StreetSetup[] {
  const rest = list.filter((x) => x.way !== s.way);
  return isEmpty(s) ? rest : [...rest, s];
}

/** Purpose: the planner's setup of the junction made of these OSM nodes, if any (any node in common). */
export function junctionSetupOf(
  list: readonly JunctionSetup[],
  nodes: readonly number[],
): JunctionSetup | undefined {
  return list.find((j) => j.nodes.some((n) => nodes.includes(n)));
}

/** What a junction's setup changes; `null` puts that part back to what OSM maps. */
export interface JunctionPatch {
  control?: JunctionControl | null;
  main?: number[] | null;
  priority_crossings?: boolean | null;
  pedestrians_per_hour?: number | null;
  /** Signal priority at its lights; `null`: as the lines set it. */
  signal_priority?: JunctionPriority | null;
}

/**
 * Purpose: the list with one junction's setup changed: its control (lights, two-way stop, all-way stop or none),
 * a two-way stop's main road, its priority crossings, how many people walk across them an hour, or the signal
 * priority of its lights for street lines. A part set to `null` goes back to what OSM maps; a setup
 * left with nothing of its own is removed. `signals` follows the control, for the engines that only know lights.
 */
export function setJunction(
  list: readonly JunctionSetup[],
  junction: Omit<
    JunctionSetup,
    "signals" | "control" | "main" | "priority_crossings" | "pedestrians_per_hour" | "signal_priority"
  >,
  patch: JunctionPatch,
): JunctionSetup[] {
  const old = junctionSetupOf(list, junction.nodes);
  const rest = list.filter((j) => !j.nodes.some((n) => junction.nodes.includes(n)));
  const before = {
    control: old ? storedControl(old) : undefined,
    main: old?.main,
    crossings: old?.priority_crossings,
    people: old?.pedestrians_per_hour,
    priority: old?.signal_priority,
  };
  const control = patch.control === undefined ? before.control : (patch.control ?? undefined);
  const main = patch.main === undefined ? before.main : (patch.main ?? undefined);
  const crossings =
    patch.priority_crossings === undefined ? before.crossings : (patch.priority_crossings ?? undefined);
  const people =
    patch.pedestrians_per_hour === undefined ? before.people : (patch.pedestrians_per_hour ?? undefined);
  const priority =
    patch.signal_priority === undefined ? before.priority : (patch.signal_priority ?? undefined);
  const next: JunctionSetup = { nodes: junction.nodes, lonlat: junction.lonlat };
  if (junction.name) next.name = junction.name;
  if (control) {
    next.control = control;
    next.signals = control === "signals";
  }
  if (control === "two_way_stop" && main?.length) next.main = main;
  if (crossings !== undefined) next.priority_crossings = crossings;
  if (people !== undefined) next.pedestrians_per_hour = people;
  if (priority !== undefined) next.signal_priority = priority;
  return next.control ||
    next.priority_crossings !== undefined ||
    next.pedestrians_per_hour !== undefined ||
    next.signal_priority !== undefined
    ? [...rest, next]
    : rest;
}

/** Purpose: the control a setup sets, if any: its `control`, else what its lights alone said (older setups). */
export function storedControl(setup: JunctionSetup): JunctionControl | undefined {
  if (setup.control) return setup.control;
  if (typeof setup.signals === "boolean") return setup.signals ? "signals" : "none";
  return undefined;
}

/**
 * Purpose: the control a junction has: the planner's where set, else what OSM maps. Lights taken away in an older
 * setup leave OSM's stop signs (they only said "no lights").
 */
export function controlOf(setup: JunctionSetup | undefined, osm: JunctionControl): JunctionControl {
  if (setup?.control) return setup.control;
  if (setup?.signals === true) return "signals";
  if (setup?.signals === false) return osm === "signals" ? "none" : osm;
  return osm;
}

/** Purpose: whether a junction has zebra crossings where people on foot go first: the planner's, else OSM's. */
export function priorityCrossingsOf(setup: JunctionSetup | undefined, osm: boolean): boolean {
  return setup?.priority_crossings ?? osm;
}

/** Rank of a street class for a two-way stop's main road, biggest first. */
const CLASS_RANK = [
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "unclassified",
  "residential",
  "living_street",
  "service",
];

/**
 * Purpose: a two-way stop's main road when the planner chose none: the ways of the biggest street class there,
 * with the next class too when that leaves only one street end (a side street with one way through is not a main
 * road), and OSM's stop signs where they say which streets stop.
 * Inputs: the street ends at the junction (one per approach, by OSM way); the class of each way.
 * Output: the main road's OSM ways (sorted).
 */
export function defaultMain(
  approaches: readonly { way: number; osm_stop?: boolean; across?: readonly number[] }[],
  classOf: (way: number) => string | undefined,
): number[] {
  const sorted = (ws: Iterable<number>) => [...new Set(ws)].sort((a, b) => a - b);
  const stopped = approaches.filter((a) => a.osm_stop);
  if (stopped.length && stopped.length < approaches.length)
    return sorted(approaches.filter((a) => !a.osm_stop).map((a) => a.way));
  const rank = (w: number) => {
    const c = (classOf(w) ?? "").replace(/_link$/, "");
    const i = CLASS_RANK.indexOf(c);
    return i < 0 ? CLASS_RANK.length : i;
  };
  const best = Math.min(...approaches.map((a) => rank(a.way)));
  const top = approaches.filter((a) => rank(a.way) === best);
  if (top.length === 2) return sorted(top.map((a) => a.way));
  if (top.length === 1) {
    // One end of the biggest class: the main road goes on along the next biggest street.
    const next = approaches.filter((a) => a !== top[0]);
    const second = Math.min(...next.map((a) => rank(a.way)));
    const pick = next.filter((a) => rank(a.way) === second);
    return sorted([top[0]!.way, ...(pick.length ? [straightest(top[0]!, pick)!.way] : [])]);
  }
  // Several ends of the same class: the street that goes through, else the two ends most nearly in line.
  const ends = new Map<number, number>();
  for (const a of top) ends.set(a.way, (ends.get(a.way) ?? 0) + 1);
  const through = [...ends].find(([, n]) => n >= 2);
  if (through) return [through[0]];
  let pair: [number, number] = [top[0]!.way, top[1]!.way];
  let score = Infinity;
  for (const a of top) {
    const b = straightest(
      a,
      top.filter((x) => x !== a),
    );
    if (!b) continue;
    const s = alignment(a, b);
    if (s < score) {
      score = s;
      pair = [a.way, b.way];
    }
  }
  return sorted(pair);
}

/** Heading into the junction, radians, from an approach's `across` (left kerb to right kerb); null without one. */
function heading(a: { across?: readonly number[] }): number | null {
  const c = a.across;
  if (!c || c.length < 4) return null;
  // Into the junction is a quarter turn left of left-to-right (lon/lat, y up).
  return Math.atan2(c[2]! - c[0]!, -(c[3]! - c[1]!));
}

/** How far two approaches are from running straight on into each other: 0 in line, π side by side. */
function alignment(a: { across?: readonly number[] }, b: { across?: readonly number[] }): number {
  const ha = heading(a);
  const hb = heading(b);
  if (ha === null || hb === null) return Math.PI;
  const d = Math.abs(((ha - hb + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  return Math.PI - d;
}

function straightest<T extends { across?: readonly number[] }>(a: T, others: readonly T[]): T | undefined {
  let best: T | undefined;
  let score = Infinity;
  for (const o of others) {
    const s = alignment(a, o);
    if (s < score) {
      score = s;
      best = o;
    }
  }
  return best;
}

/** One line of what the setup means for service and safety. */
export interface Verdict {
  level: "ok" | "info" | "warning";
  /** Who it is about. */
  who: "Buses" | "Trams" | "Cyclists" | "Cars";
  text: string;
}

const pct = (x: number) => ({ pct: Math.round(x * 100) });

/**
 * Purpose: what the street's setup means for the reliability of buses and trams and for the safety of
 * cyclists, by the same rules the street line tool and the railway editor apply.
 */
export function verdicts(info: StreetInfo, e: Effective, delays: DelayShares = DEFAULT_DELAYS): Verdict[] {
  const out: Verdict[] = [];
  const main = info.main_road;
  const l = e.layout;
  if (l) {
    const up = l.carsForward;
    const down = l.carsBackward;
    out.push(
      up + down === 0
        ? { level: "info", who: "Cars", text: tNow("setup.v.carsClosed") }
        : {
            level: "ok",
            who: "Cars",
            text: tNow(up && down ? "setup.v.carsTwoWay" : "setup.v.carsOneWay", { up, down }),
          },
    );
  }
  if (l && !l.busForward && !l.busBackward) {
    out.push({ level: "info", who: "Buses", text: tNow("setup.v.busBanned") });
  } else if (l && !l.carsForward && !l.carsBackward) {
    out.push({ level: "ok", who: "Buses", text: tNow("setup.v.busNoCars") });
  } else if (!main) {
    out.push({
      level: "ok",
      who: "Buses",
      text: tNow("setup.v.busNoDelay"),
    });
  } else if (e.busLane && e.separated) {
    out.push({ level: "ok", who: "Buses", text: tNow("setup.v.busSeparated") });
  } else if (e.busLane) {
    out.push({
      level: "info",
      who: "Buses",
      text: tNow("setup.v.busPainted", pct(delays.bus_lane)),
    });
  } else {
    out.push({
      level: "warning",
      who: "Buses",
      text: tNow("setup.v.busMixed", pct(delays.mixed_traffic)),
    });
  }
  if (e.hasTram) {
    if (e.tram === "own_lane" && e.separated) {
      out.push({ level: "ok", who: "Trams", text: tNow("setup.v.tramSeparated") });
    } else if (e.tram === "own_lane") {
      out.push({
        level: "info",
        who: "Trams",
        text: main ? tNow("setup.v.tramPaintedMain", pct(delays.bus_lane)) : tNow("setup.v.tramPainted"),
      });
    } else if (e.tram === "mixed") {
      out.push({
        level: main ? "warning" : "info",
        who: "Trams",
        text: main ? tNow("setup.v.tramMixedMain", pct(delays.mixed_traffic)) : tNow("setup.v.tramMixed"),
      });
    } else {
      out.push({
        level: "info",
        who: "Trams",
        text: tNow("setup.v.tramInferred"),
      });
    }
    if (e.tram === "mixed" && !e.bikeLane) {
      out.push({
        level: main ? "warning" : "info",
        who: "Cyclists",
        text: tNow("setup.v.bikeRails"),
      });
    }
  }
  const noCars = !!l && l.carsForward + l.carsBackward === 0;
  if (main && !noCars && !e.bikeLane && !(e.hasTram && e.tram === "mixed")) {
    out.push({
      level: "info",
      who: "Cyclists",
      text: e.busLane ? tNow("setup.v.bikeBusLane") : tNow("setup.v.bikeTraffic"),
    });
  }
  return out;
}

/** Purpose: where the street's colour on the map comes from: transit priority and how it is protected. */
export function priority(info: StreetInfo, e: Effective): "separated" | "painted" | "mixed" | "other" {
  const lane = e.busLane || e.tram === "own_lane";
  if (lane && e.separated) return "separated";
  if (lane) return "painted";
  if (info.main_road || e.tram === "mixed") return "mixed";
  return "other";
}

const key = (projectId: string) => `mobsimlab.streetSetups.${projectId}`;

/** Purpose: street setups an older release kept in this browser (empty when storage is unavailable). */
export function loadSetups(projectId: string): StreetSetup[] {
  try {
    const raw = localStorage.getItem(key(projectId));
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? (v as StreetSetup[]).filter((s) => typeof s?.way === "number") : [];
  } catch {
    return [];
  }
}

/** Purpose: forget the street setups kept in this browser, once they are saved with the project. */
export function forgetSetups(projectId: string): void {
  try {
    localStorage.removeItem(key(projectId));
  } catch {
    // Storage blocked: nothing was kept.
  }
}

/** Message keys of the labels of OSM highway classes. */
export const CLASS_LABEL: Record<string, MessageKey> = {
  motorway: "setup.class.motorway",
  trunk: "setup.class.trunk",
  trunk_link: "setup.class.trunk_link",
  primary: "setup.class.primary",
  primary_link: "setup.class.primary_link",
  secondary: "setup.class.secondary",
  secondary_link: "setup.class.primary_link",
  tertiary: "setup.class.tertiary",
  tertiary_link: "setup.class.tertiary_link",
  unclassified: "setup.class.unclassified",
  residential: "setup.class.residential",
  living_street: "setup.class.living_street",
  service: "setup.class.service",
  busway: "setup.class.busway",
  road: "setup.class.road",
  pedestrian: "setup.class.pedestrian",
  motorway_link: "setup.class.motorway_link",
  bus_guideway: "setup.class.bus_guideway",
};
