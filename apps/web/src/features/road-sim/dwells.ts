/**
 * How long a street line's vehicle stands at each stop in the road run, from the people boarding and alighting
 * there (07-simulation §3.3, TCQSM chapter 6).
 *
 * Boardings per stop are a weekday's, as the system test's passenger loads have them (`capacity/loads.ts`): the
 * Tables tab's estimate, the demand model run the planner picked, or the planner's own number for a stop. Each
 * hour of the run carries its share of them, split by direction and between the line's stops in the same way,
 * and divided by the run's departures in that hour: every trip of the hour gets the same count at a stop.
 *
 * A vehicle stands for its doors to open and close, plus the time the people take to get off and on:
 * - fares paid **off board**: everyone uses every door, as on the rail side (`capacity/dwells.ts`):
 *   door + peaking × (boarders × board + alighters × alight) / channels;
 * - fares paid **on board**: everyone boards through the front door (one channel, `board on board` each) while
 *   the others get off through the other doors: door + max(boarders × board on board,
 *   peaking × alighters × alight / (channels − 1)); with a single channel, one after the other.
 *
 * The line's own dwell is the least a stop takes, and the timetable keeps it: busy stops make vehicles late.
 */
import type { BenefitsDoc } from "../benefits/formulas";
import type { Zone } from "../benefits/model";
import { streetLoadPlans } from "../capacity/loadPlans";
import { hourBoardings, hourFlows, type LoadLine, type LoadShares, peakDirection } from "../capacity/loads";
import { type Boardings, estimatedBoardings, lineBoardings } from "../capacity/ridership";
import { type DemandRidership, demandStopBoardings } from "../demand/ridership";
import { projectServiceDay, type ServiceDay } from "../journey-planner/network";
import { defaultDoorChannels, defaultFareCollection, type FareCollection } from "../street-lines/modes";
import type { SavedStreetLine } from "../street-lines/saved";
import { paramNumber } from "../../workspace/preferences";
import { lineVehicle } from "../depots/model";
import type { RoadLine } from "./types";

type Prefs = Record<string, number> | undefined;

/** The dwell model's values for a street line. */
export interface BusDwellModel {
  door_s: number;
  /** Boarding time per passenger per channel with the fare paid off board. */
  board_s: number;
  /** Boarding time per passenger through the front door, paying on board. */
  board_on_board_s: number;
  alight_s: number;
  peaking: number;
  channels: number;
  fare: FareCollection;
}

/** Purpose: the line's fare collection: its own setting, else its mode's usual way. */
export function lineFareCollection(line: Pick<SavedStreetLine, "profile" | "timing">): FareCollection {
  return line.timing?.fareCollection ?? defaultFareCollection(line.profile.mode);
}

/** Purpose: the line's door channels: its own number, else the default for its vehicle. */
export function lineDoorChannels(
  line: Pick<SavedStreetLine, "profile" | "vehicle" | "timing">,
  prefs: Prefs,
): number {
  const own = line.timing?.doorChannels;
  return typeof own === "number" && Number.isFinite(own) && own >= 1
    ? Math.round(own)
    : defaultDoorChannels(line.profile.mode, lineVehicle(line).length_m, prefs);
}

/** Purpose: the dwell model of a street line from its settings and the project's values. */
export function busDwellModel(
  line: Pick<SavedStreetLine, "profile" | "vehicle" | "timing">,
  prefs: Prefs,
): BusDwellModel {
  const mode = line.profile.mode;
  return {
    door_s: paramNumber("dwell.door_open_close_s", prefs, mode),
    board_s: paramNumber("dwell.board_s_per_pax", prefs, mode),
    board_on_board_s: paramNumber("dwell.board_s_per_pax_on_board_fare", prefs, mode),
    alight_s: paramNumber("dwell.alight_s_per_pax", prefs, mode),
    peaking: paramNumber("dwell.door_peaking", prefs, mode),
    channels: lineDoorChannels(line, prefs),
    fare: lineFareCollection(line),
  };
}

/** Purpose: one vehicle's dwell at a stop, s, for the people boarding and alighting it (before the minimum). */
export function busDwell(boarders: number, alighters: number, m: BusDwellModel): number {
  const ch = Math.max(1, Math.round(m.channels));
  const peaking = Math.max(1, m.peaking);
  if (m.fare === "off_board")
    return Math.ceil(m.door_s + (peaking * (boarders * m.board_s + alighters * m.alight_s)) / ch);
  const on = boarders * m.board_on_board_s;
  if (ch === 1) return Math.ceil(m.door_s + on + alighters * m.alight_s);
  return Math.ceil(m.door_s + Math.max(on, (peaking * alighters * m.alight_s) / (ch - 1)));
}

/**
 * Purpose: where each stop of the road run's circuit sits in the line's directions, so the people boarding
 * and alighting there can be added up.
 * Inputs: the circuit's points (from the first end stop), the directions' stop names (as the loads have them),
 * whether the line is a loop. Output: per point, the `[direction, index]` pairs it serves (a via point none);
 * null when the circuit's stops do not follow the directions.
 */
export function circuitPlaces(
  points: readonly { name: string; kind: string }[],
  sequences: readonly string[][],
  loop: boolean,
): [number, number][][] | null {
  const stops = points.flatMap((p, i) => (p.kind === "via" ? [] : [i]));
  const names = stops.map((i) => points[i]!.name);
  const out: [number, number][][] = points.map(() => []);
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((x, i) => x === b[i]);
  if (loop || sequences.length === 1) {
    const s = sequences[0] ?? [];
    for (let r = 0; r < s.length; r++) {
      const turned = [...s.slice(r), ...s.slice(0, r)];
      if (!same(turned, names)) continue;
      stops.forEach((p, k) => out[p]!.push([0, (k + r) % s.length]));
      return out;
    }
    return null;
  }
  if (sequences.length !== 2) return null;
  for (const [a, b] of [
    [0, 1],
    [1, 0],
  ] as const) {
    const A = sequences[a]!;
    const B = sequences[b]!;
    // Out along A to its last stop, where B starts, and back along B to the stop before A's first.
    if (A.length < 2 || B.length < 2 || A[A.length - 1] !== B[0] || B[B.length - 1] !== A[0]) continue;
    if (!same([...A, ...B.slice(1, -1)], names)) continue;
    stops.forEach((p, k) => {
      if (k < A.length) out[p]!.push([a, k]);
      if (k >= A.length - 1) out[p]!.push([b, k - (A.length - 1)]);
    });
    // Back at the first stop: B's riders get off there.
    out[stops[0]!]!.push([b, B.length - 1]);
    return out;
  }
  return null;
}

/** The road run's passenger dwells of one line: per hour, the dwell at each point of its circuit (s). */
export type StopDwellHours = NonNullable<RoadLine["stop_dwells"]>;

/**
 * Purpose: the dwell at each stop of a street line in each hour of the road run, from its boardings.
 * Inputs: the saved line and its index, its road run circuit, its weekday boardings by stop name, the
 * project's values, the run's window (s after midnight, warm-up included), the load shares, the service day.
 * Output: per hour, a dwell per circuit point (a via point 0, never less than the line's dwell elsewhere);
 * null when the line has no boardings or its circuit's stops do not follow its directions.
 */
export function roadStopDwells(
  line: SavedStreetLine,
  index: number,
  road: Pick<RoadLine, "points" | "dwell_s" | "departures">,
  boardings: Record<string, number>,
  prefs: Prefs,
  fromS: number,
  toS: number,
  shares: LoadShares,
  day: ServiceDay = projectServiceDay(),
): StopDwellHours | null {
  if (!Object.values(boardings).some((b) => b > 0)) return null;
  const plan = streetLoadPlans([{ line, index }], prefs)[0];
  if (!plan) return null;
  const places = circuitPlaces(road.points, plan.sequences, plan.loop);
  if (!places) return null;
  const load: LoadLine = { ...plan, boardings };
  const model = busDwellModel(line, prefs);
  const usual = road.dwell_s;
  const out: StopDwellHours = [];
  for (let h = Math.floor(fromS / 3600) * 3600; h < toS; h += 3600) {
    // The run's own departures in the hour (as the journey planner has them).
    const vehicles = road.departures.filter((d) => d >= h && d < h + 3600).length;
    if (!(vehicles > 0)) continue;
    const f = hourFlows(load, hourBoardings(load, h, shares, day));
    peakDirection(load, f, h, shares, day);
    const dwell_s = road.points.map((p, i) => {
      if (p.kind === "via") return 0;
      let on = 0;
      let off = 0;
      for (const [d, k] of places[i]!) {
        on += f.on[d]?.[k] ?? 0;
        off += f.off[d]?.[k] ?? 0;
      }
      return Math.max(usual, busDwell(on / vehicles, off / vehicles, model));
    });
    out.push({ hour_s: h, dwell_s });
  }
  return out.length ? out : null;
}

/** What the road run needs to work out its dwells from passengers. */
export interface RoadPassengers {
  /** The Tables tab's estimate's zones (none: no estimate). */
  zones: readonly Zone[];
  /** The demand model run the planner picked: its boardings by stop replace the estimate. */
  demand: DemandRidership | null;
  /** The planner's own weekday boardings per stop. */
  own: Boardings | undefined;
  /** The project's formulas (the estimate's `ridership_daily`). */
  doc: BenefitsDoc | null;
  prefs: Prefs;
}

/**
 * Purpose: the dwells from passengers of the lines in a road run, as `buildScenario` asks for them: each line's
 * weekday boardings as the system test has them (the planner's own number for a stop, shared among the run's
 * lines that call there, else the demand run's, else the estimate), then `roadStopDwells`.
 * Inputs: the passengers' sources, the run's saved lines (with their index in the project), the load shares.
 */
export function passengerDwells(
  p: RoadPassengers,
  lines: readonly { line: SavedStreetLine; index: number }[],
  shares: LoadShares,
): (
  line: SavedStreetLine,
  index: number,
  road: RoadLine,
  fromS: number,
  toS: number,
) => StopDwellHours | null {
  const plans = streetLoadPlans(lines, p.prefs);
  const linesAt = (n: string) => plans.filter((x) => x.sequences.some((s) => s.includes(n))).length;
  return (line, index, road, fromS, toS) => {
    const plan = plans.find((x) => x.id === `street:${index}`);
    if (!plan) return null;
    const names = [...new Set(plan.sequences.flat())];
    const est = {
      ...estimatedBoardings(p.zones, line.profile.mode, names, p.prefs, p.doc),
      ...(p.demand ? demandStopBoardings(names, p.demand, linesAt) : {}),
    };
    const boardings = lineBoardings(names, est, p.own, linesAt);
    return roadStopDwells(line, index, road, boardings, p.prefs, fromS, toS, shares);
  };
}
