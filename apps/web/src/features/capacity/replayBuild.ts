/**
 * The replay of a system test on the map, made in one call (ADR-0048: the server calculates, the page plays): the
 * rail engine's movement of the trains, the street line vehicles driven as their vehicle can (motion.ts), every
 * vehicle in or out of its depot slot, then the movement checks with their fixes (replayFixes.ts). The server's
 * replay engine (replay.worker.ts) calls it; it is a plain function so a saved run's movement can be played with
 * the same motion and checks.
 */
import type { EngineMsg } from "../../i18n/engine";
import type { OwnVehicle } from "../fleet/model";
import { ownVehicles, setOwnVehicles } from "../fleet/registry";
import { type LayoutSection, layoutForVehicle } from "../fleet/vehicleLayout";
import type { Replay } from "../road-sim/types";
import type { SavedStreetLine } from "../street-lines/saved";
import type { LonLat } from "../street-lines/types";
import { topologyLocator } from "./place";
import { checkAndFix, type ReplayProblem } from "./replayFixes";
import { networkTrips, STOP_DEFAULTS, type StopSettings, type StreetRunParams } from "./streetRun";
import { lineMotionSpec, type Parking, REPLAY_FRAME_S, systemReplay } from "./systemReplay";
import type { CapacityParams, RailReplay } from "./types";
import { trainById } from "../railways/serviceLines";
import { engineFleet, engineTrains } from "../railways/lineFleet";

/** What the replay is made from. */
export interface ReplayInput {
  /**
   * The railway: its topology export (JSON text, for where a chainage is on the map) and each rail line's
   * colour by id, with either the rail engine's replay already made (a saved run's movement) or the service
   * lines as the engine runs them (JSON text), to run it here. Null: no railway.
   */
  rail: {
    topology: string;
    colors: Record<string, string>;
    replay?: RailReplay;
    lines?: string;
  } | null;
  /** The rail engine's settings for the period (with the warm-up and recovery). */
  railParams?: Partial<CapacityParams>;
  /** The street lines' settings for the period. */
  streetParams: StreetRunParams;
  /** The street lines to show, with their index among the project's street lines and their colour. */
  streets: { line: SavedStreetLine; index: number; color: string }[];
  /** The shared stops' settings, for the street lines run together. */
  stopSettings?: StopSettings;
  /** Each street line vehicle's depot slot: street line index, vehicle number from 0, the slot. */
  parking?: [number, number, Parking][];
  /** Ground height at each point of each leg's route, m: by street line index, then by leg (null: flat). */
  heights?: Record<number, (number[] | null)[]>;
  /** The vehicles as planned (every trip with the expected traffic), before any test has run. */
  planned?: boolean;
  /**
   * The project's own vehicles, so a line running one gets its size and sections here too (the replay is made in
   * a worker or on the server, which do not have the page's vehicles).
   */
  ownVehicles?: readonly OwnVehicle[];
}

/** The replay, what the checks found in it, and why the rail engine stopped early, if it did. */
export interface ReplayOutput {
  replay: Replay | null;
  problems: ReplayProblem[];
  stopped: { text: string; msg: EngineMsg | null } | null;
}

/** Runs the rail engine's replay of a network: the server's engine, or a stand-in in tests. */
export type RailReplayer = (
  topology: string,
  lines: string,
  params: Partial<CapacityParams>,
  frameS: number,
) => RailReplay;

/** Width of a train whose catalogue entry gives none, m. */
const TRAIN_WIDTH_M = 2.65;

/** One service line as the rail engine runs it, the parts the replay reads. */
interface EngineLine {
  id: string;
  units?: number;
  vehicle?: { id?: string; length_m?: number; top_speed_kmh?: number };
  other_vehicles?: {
    vehicle: { id?: string; length_m?: number; top_speed_kmh?: number };
    units?: number;
    share: number;
  }[];
}

/**
 * Purpose: each rail line's train length (all its units) and width, m, top speed, km/h, sections and catalogue
 * train, by line id.
 */
export function railLineFacts(
  linesText: string | undefined,
): Record<string, { size: [number, number]; topKmh?: number; sections: LayoutSection[]; vehicle?: string }> {
  if (!linesText) return {};
  let lines: EngineLine[];
  try {
    const parsed = JSON.parse(linesText) as EngineLine[] | { lines?: EngineLine[] };
    lines = Array.isArray(parsed) ? parsed : (parsed.lines ?? []);
  } catch {
    return {};
  }
  const out: Record<
    string,
    { size: [number, number]; topKmh?: number; sections: LayoutSection[]; vehicle?: string }
  > = {};
  for (const l of lines) {
    // A mixed fleet: drawn as its longest and widest train. Its top speed is the fastest type's: each train of the
    // replay runs with its own type's figures, and the movement checks allow the fastest (`trainsOf`).
    const { longestM } = engineTrains(l);
    if (!l.id || longestM === null) continue;
    const fleet = engineFleet(l);
    const speeds = fleet.map((f) => f.vehicle.top_speed_kmh ?? 0).filter((x) => x > 0);
    const topKmh = speeds.length ? Math.max(...speeds) : null;
    const widths = fleet.map((f) => (f.vehicle.id && trainById(f.vehicle.id)?.width_m) || TRAIN_WIDTH_M);
    const lengthOf = (f: (typeof fleet)[number]) => (f.vehicle.length_m ?? 0) * f.units;
    const longest = fleet.reduce((a, b) => (lengthOf(b) > lengthOf(a) ? b : a));
    const train = longest.vehicle.id ? trainById(longest.vehicle.id) : undefined;
    out[l.id] = {
      size: [longestM, Math.max(...widths)],
      // The longest train's cars (all its units), so the map draws it bending between them.
      sections: layoutForVehicle(longest.vehicle.id, longest.units, {
        mode: train?.mode ?? "rail",
        length_m: longest.vehicle.length_m ?? longestM / longest.units,
        width_m: train?.width_m || TRAIN_WIDTH_M,
      }).sections,
      ...(topKmh ? { topKmh } : {}),
      // The catalogue train (the longest of a mixed fleet), for the replay's vehicles.
      ...(longest.vehicle.id ? { vehicle: longest.vehicle.id } : {}),
    };
  }
  return out;
}

/**
 * Purpose: make the replay of a system test, check it and fix what the checks find.
 * Inputs: what it is made from, and the rail engine (needed only when the rail replay is not given).
 * Output: the replay (null when nothing runs), the problems found, why the rail engine stopped early.
 */
export function buildReplay(input: ReplayInput, runRail?: RailReplayer): ReplayOutput {
  if (!input.ownVehicles) return buildWithVehicles(input, runRail);
  const before = ownVehicles();
  setOwnVehicles(input.ownVehicles);
  try {
    return buildWithVehicles(input, runRail);
  } finally {
    setOwnVehicles(before);
  }
}

/** Purpose: `buildReplay` with the project's own vehicles in place. */
function buildWithVehicles(input: ReplayInput, runRail?: RailReplayer): ReplayOutput {
  let rail: Parameters<typeof systemReplay>[0] = null;
  let stopped: ReplayOutput["stopped"] = null;
  const facts = railLineFacts(input.rail?.lines);
  if (input.rail) {
    const locate = topologyLocator(input.rail.topology);
    let replay = input.rail.replay ?? null;
    if (!replay && input.rail.lines && runRail)
      try {
        replay = runRail(input.rail.topology, input.rail.lines, input.railParams ?? {}, REPLAY_FRAME_S);
      } catch (e) {
        // As planned, a network the rail engine cannot plan shows the street lines only; after a run the
        // failure is the replay's.
        if (!input.planned) throw e;
      }
    if (replay?.stopped) stopped = { text: replay.stopped, msg: replay.stopped_msg ?? null };
    if (replay && locate) {
      const sizes = Object.fromEntries(Object.entries(facts).map(([id, f]) => [id, f.size]));
      const sections = Object.fromEntries(Object.entries(facts).map(([id, f]) => [id, f.sections]));
      const catalogues = Object.fromEntries(
        Object.entries(facts).flatMap(([id, f]) => (f.vehicle ? [[id, f.vehicle]] : [])),
      );
      rail = { replay, locate, colors: input.rail.colors, sizes, sections, catalogues };
    }
  }
  const slots = new Map((input.parking ?? []).map(([l, v, p]) => [`${l}|${v}`, p]));
  const streets = input.streets.map((s) => {
    const heights = input.heights?.[s.index];
    return {
      ...s,
      motion: {
        spec: lineMotionSpec(s.line),
        ...(heights ? { heights: (leg: number) => heights[leg] ?? null } : {}),
      },
    };
  });
  const replay = systemReplay(rail, streets, input.streetParams, {
    parking: slots.size ? (line, vehicle) => slots.get(`${line}|${vehicle}`) ?? null : undefined,
    planned: input.planned,
    trips: input.planned
      ? undefined
      : networkTrips(input.streets, input.streetParams, input.stopSettings ?? STOP_DEFAULTS),
  });
  if (!replay) return { replay: null, problems: [], stopped };

  // What the checks hold each line to: its streets (and depot runs) or nothing for a train (the rail engine
  // places trains on their tracks), its vehicle's top speed.
  const railLines = rail ? rail.replay.lines.length : 0;
  const pathsByLine = new Map<number, LonLat[][]>();
  // Which planned line each replay line is: a rail line by its id, a street line by its saved id (else its index).
  const planByLine = new Map<number, string>();
  rail?.replay.lines.forEach(([id], i) => planByLine.set(i, `rail:${id}`));
  const topByLine = new Map<number, number>();
  rail?.replay.lines.forEach(([id], i) => {
    const top = facts[id]?.topKmh;
    if (top) topByLine.set(i, top);
  });
  for (const l of replay.lines) {
    if (l.index < railLines) continue;
    // The street line's index among the project's lines, from its vehicles' ids (street:<index>:<vehicle>).
    const id = replay.vehicles.find((v) => v.line === l.index)?.id ?? "";
    const index = Number(id.split(":")[1]);
    const s = streets.find((x) => x.index === index);
    if (!s) continue;
    planByLine.set(l.index, `street:${s.line.id ?? index}`);
    const view = s.line.view;
    const routes = [
      ...view.legs.filter((g) => g.coords.length >= 2).map((g) => g.coords),
      ...(view.depot_trips ?? []).filter((d) => d.coords.length >= 2).map((d) => d.coords),
    ];
    // The straight ways in a depot yard: from each place a vehicle parks to the depot runs' ends and the
    // first stop (where the circuit starts).
    const ends: LonLat[] = [
      ...(view.depot_trips ?? []).flatMap((d) =>
        d.coords.length >= 2 ? [d.coords[0]!, d.coords.at(-1)!] : [],
      ),
      ...(view.legs[0]?.coords.length ? [view.legs[0].coords[0]!] : []),
    ];
    const parks: LonLat[] = [
      ...(view.depot ? [view.depot] : []),
      ...[...slots.entries()].filter(([k]) => k.startsWith(`${index}|`)).map(([, p]) => p.at),
    ];
    for (const a of parks) for (const b of ends) routes.push([a, b]);
    pathsByLine.set(l.index, routes);
    topByLine.set(l.index, s.motion.spec.topKmh);
  }
  const problems = checkAndFix(replay, {
    paths: (line) => pathsByLine.get(line) ?? null,
    topKmh: (line) => topByLine.get(line),
    isRail: (line) => line < railLines,
    planLine: (line) => planByLine.get(line),
  });
  return { replay, problems, stopped };
}
