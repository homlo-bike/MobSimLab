/**
 * A street line's night service and short turns (plan "Night service and short turns for street lines", step 1).
 *
 * Service bands (night, evening, ...): from a band's start to its end (past midnight allowed) the line runs every
 * band headway instead of its day service. A line has any number of bands; where two overlap, the later one in
 * the list runs. The first and last departure keep meaning the day service.
 *
 * Short turns: some trips turn back before the end of the route, at two stops of the line (one per direction):
 * they run the route as far as `turnAt`, go from there to `backFrom` the way the line turns at its end stops,
 * and run the rest of the route from `backFrom`. Every Nth trip of the day turns there, or, in a time window,
 * extra trips half a headway after each departure run only to the turn and back.
 */
import { servicePeriods, type ServiceDay } from "../journey-planner/network";
import type { Period } from "../journey-planner/types";
import type { EngineMsg } from "../../i18n/engine";
import { distanceM } from "../../map/geo";
import type { LonLat } from "./types";

const DAY_S = 24 * 3600;

/** A line's service band (the night band), minutes after midnight; `toMin` at or before `fromMin` ends the next morning. */
export interface NightBand {
  fromMin: number;
  toMin: number;
  /** Minutes between departures in the band. */
  headwayMin: number;
}

/** Which trips of a line make a short turn. */
export type ShortTurnTrips =
  /** Every 2nd, 3rd or 4th departure of the day turns short (counted from the first departure). */
  | { every: 2 | 3 | 4 }
  /** In this window (minutes after midnight), extra trips half a headway after each departure turn short. */
  | { fromMin: number; toMin: number }
  /** This share of the day's departures turns short (0 to 1), spread evenly over them. */
  | { share: number };

/** A line's bands: one band (as saved before a line could have several), a list, or none. */
export type Bands = NightBand | readonly NightBand[] | null | undefined;

/** Purpose: the usable bands (`validNight`) of a band or a list of them, in order. */
export function bandList(b: Bands): NightBand[] {
  if (!b) return [];
  const list: readonly NightBand[] = Array.isArray(b) ? b : [b as NightBand];
  return list.filter((x) => validNight(x));
}

/** Purpose: a line's timing's bands: its list, else the one night band saved before lines had several. */
export function timingBands(t: { bands?: NightBand[]; night?: NightBand } | undefined): NightBand[] {
  return bandList(t?.bands ?? t?.night);
}

/** The route a short turn takes from the turn stop to the stop it starts back from, as the line tool routed it. */
export interface TurnRoute {
  coords: [number, number][];
  length_m: number;
  time_s: number;
  status: "ok" | "warning" | "error";
  /** Why it is a warning or an error, in English and as an engine message for the app language. */
  message?: string | null;
  message_msg?: EngineMsg | null;
}

/** A short turn: where its trips turn back, as indexes into the line's points, and which trips do. */
export interface ShortTurn {
  /** The stop the trip turns back at. */
  turnAt: number;
  /** The stop it starts back from (the stop for the other direction; the same stop turns on the spot). */
  backFrom: number;
  trips: ShortTurnTrips;
  /** The route between the two stops, saved by the line tool; absent until it was routed. */
  route?: TurnRoute;
}

/** Purpose: whether a value is a usable night band: times within the day, not equal, a headway of at least a minute. */
export function validNight(n: NightBand | null | undefined): n is NightBand {
  return (
    !!n &&
    [n.fromMin, n.toMin, n.headwayMin].every(Number.isFinite) &&
    n.fromMin >= 0 &&
    n.fromMin < 24 * 60 &&
    n.toMin >= 0 &&
    n.toMin <= 24 * 60 &&
    n.fromMin % (24 * 60) !== n.toMin % (24 * 60) &&
    n.headwayMin >= 1
  );
}

/**
 * Purpose: the night band's window on a service day, seconds `[from, to)`. A band that starts before the day's
 * first departure (01:00 when the first bus leaves at 05:00) is that service day's night after midnight.
 */
export function nightWindow(day: ServiceDay, n: NightBand): [number, number] {
  let from = n.fromMin * 60;
  if (from < day.firstS) from += DAY_S;
  let to = n.toMin * 60;
  while (to <= from) to += DAY_S;
  return [from, to];
}

/**
 * Purpose: a line's service periods with its bands: the day service (peak and off-peak headways) outside the
 * bands, each band's headway inside it (the later band where two overlap). A band may run past the last
 * departure of the day service. Band periods count as off-peak for the journey planner.
 */
export function periodsWithNight(
  day: ServiceDay,
  peakS: number,
  offPeakS: number,
  bands: Bands,
  offsetS = 0,
): Period[] {
  let out = servicePeriods(day, peakS, offPeakS, offsetS);
  for (const band of bandList(bands)) {
    const [from, to] = nightWindow(day, band);
    const next: Period[] = [];
    for (const p of out) {
      if (p.end_time <= from || p.start_time >= to) next.push(p);
      else {
        if (p.start_time < from) next.push({ ...p, end_time: from });
        if (p.end_time > to) next.push({ ...p, start_time: to });
      }
    }
    next.push({
      start_time: from,
      end_time: to,
      headway_secs: Math.round(band.headwayMin * 60),
      offset_secs: offsetS,
      kind: "off_peak",
    });
    out = next;
  }
  return out.sort((a, b) => a.start_time - b.start_time);
}

/** One planned departure of a line from its first stop (each direction leaves at the same times). */
export interface PlannedTrip {
  /** Departure, seconds after midnight of the service day. */
  at: number;
  /** The headway of the period it leaves in, s. */
  headwayS: number;
  /** In one of the line's bands. */
  night: boolean;
  /** The short turn it makes, as an index into the line's short turns; null: the whole route. */
  turn: number | null;
}

/** Purpose: whether a short turn's trips are usable: every 2nd to 4th, or a window that is not empty. */
function validTrips(t: ShortTurnTrips | undefined): t is ShortTurnTrips {
  if (!t) return false;
  if ("every" in t) return t.every === 2 || t.every === 3 || t.every === 4;
  if ("share" in t) return Number.isFinite(t.share) && t.share > 0 && t.share <= 1;
  return Number.isFinite(t.fromMin) && Number.isFinite(t.toMin) && t.toMin > t.fromMin;
}

/**
 * Purpose: whether a short turn fits the line: both stops are stops of the line (not via points) and it says
 * which trips make it. `stops` tells for each point index whether it is a stop.
 */
export function validShortTurn(s: ShortTurn | null | undefined, stops: readonly boolean[]): s is ShortTurn {
  return (
    !!s &&
    Number.isInteger(s.turnAt) &&
    Number.isInteger(s.backFrom) &&
    !!stops[s.turnAt] &&
    !!stops[s.backFrom] &&
    validTrips(s.trips)
  );
}

/** Purpose: whether a short turn's trips are extra trips in a window (not some of the line's own departures). */
export function windowTrips(t: ShortTurnTrips): t is { fromMin: number; toMin: number } {
  return "fromMin" in t;
}

/**
 * Purpose: whether a short turn takes departure `i` (from 0) of the day: every Nth, or a share spread evenly
 * (departure i turns when the share's running count reaches a new whole number there). A window takes none.
 */
function takes(t: ShortTurnTrips, i: number): boolean {
  if ("every" in t) return (i + 1) % t.every === 0;
  if ("share" in t) return Math.floor((i + 1) * t.share + 1e-9) > Math.floor(i * t.share + 1e-9);
  return false;
}

/**
 * Purpose: a line's departures over a service day, with its bands and short turns.
 * Inputs: the service day (first and last departure, peak windows), the peak and off-peak headways (s), the
 * bands, and the short turns that fit the line (`validShortTurn`).
 * Output: the departures in time order. Every Nth departure of the day, or a share of them spread evenly, takes
 * the first short turn that picks it; in a short turn's window an extra trip leaves half a headway after each
 * departure (when that is still in the window and before the next departure).
 */
export function plannedTrips(
  day: ServiceDay,
  peakS: number,
  offPeakS: number,
  bands: Bands,
  turns: readonly ShortTurn[] = [],
): PlannedTrip[] {
  if (!(peakS > 0) || !(offPeakS > 0)) return [];
  const regular: PlannedTrip[] = [];
  const windows = bandList(bands).map((b) => nightWindow(day, b));
  for (const p of periodsWithNight(day, peakS, offPeakS, bands)) {
    for (let at = p.start_time; at < p.end_time; at += p.headway_secs)
      regular.push({
        at,
        headwayS: p.headway_secs,
        night: windows.some(([a, b]) => at >= a && at < b),
        turn: null,
      });
  }
  regular.forEach((trip, i) => {
    const k = turns.findIndex((s) => takes(s.trips, i));
    if (k >= 0) trip.turn = k;
  });
  const extra: PlannedTrip[] = [];
  turns.forEach((s, k) => {
    if (!windowTrips(s.trips)) return;
    const [from, to] = [s.trips.fromMin * 60, s.trips.toMin * 60];
    regular.forEach((trip, i) => {
      const at = trip.at + Math.round(trip.headwayS / 2);
      const next = regular[i + 1]?.at ?? Infinity;
      if (trip.at >= from && at < to && at < next && !extra.some((e) => e.at === at))
        extra.push({ at, headwayS: trip.headwayS, night: trip.night, turn: k });
    });
  });
  return [...regular, ...extra].sort((a, b) => a.at - b.at);
}

/** Purpose: the short turns that fit a route (`validShortTurn`), in the order its trips name them (`plannedTrips`). */
export function fittingTurns(
  points: readonly { kind: string }[],
  turns: readonly ShortTurn[] | undefined,
): ShortTurn[] {
  const isStop = points.map((p) => p.kind !== "via");
  return (turns ?? []).filter((s) => validShortTurn(s, isStop));
}

/** Purpose: the short turns whose trips are usable (every 2nd to 4th, or a window that is not empty). */
export function tripsOfTurns(turns: readonly ShortTurn[] | undefined): ShortTurn[] {
  return (turns ?? []).filter((s) => validTrips(s.trips));
}

/**
 * Purpose: the circuit time of a short turn, min: running time from the first point to the turn stop and from
 * the stop it starts back from to the end of the circuit, dwell at the stops on the way and a layover at each
 * end (the turn counts as an end), and the move between the two turn stops as routed (nothing until it was).
 * Inputs: the route's points (kinds), legs (leg k from point k to point k + 1) and the line's dwell and layover.
 * Output: null when the turn stop does not come before the stop it starts back from on the circuit.
 */
export function shortCycleMin(
  points: readonly { kind: string }[],
  legs: readonly { time_s: number }[],
  turn: ShortTurn,
  dwellS: number,
  layoverMin: number,
): number | null {
  if (turn.turnAt > turn.backFrom || turn.backFrom >= points.length) return null;
  let runS = 0;
  legs.forEach((l, k) => {
    if (k < turn.turnAt || k >= turn.backFrom) runS += l.time_s;
  });
  const stops = points.filter((p, k) => p.kind !== "via" && (k <= turn.turnAt || k >= turn.backFrom)).length;
  return (runS + (turn.route?.time_s ?? 0)) / 60 + (stops * dwellS) / 60 + 2 * layoverMin;
}

/** Farthest a stop may have moved and still be the same stop for a short turn when a line's points change, m. */
const SAME_STOP_M = 25;

/**
 * Purpose: a line's short turns after its points were replaced. A short turn names its two stops by their place in
 * the points, which may now be other stops: each turn is moved to where its two stops are now, found by place (the
 * turn stop at the position nearest its old one when the line passes it twice, the other stop after it, as far on
 * as before) and dropped when either stop is gone or the two no longer come in the same order.
 * Inputs: the old and new points and the turns. Output: the turns that still fit, by their new positions.
 */
export function turnsOnNewPoints(
  before: readonly { lonlat: LonLat; kind: string }[],
  after: readonly { lonlat: LonLat; kind: string }[],
  turns: readonly ShortTurn[] | undefined,
): ShortTurn[] {
  const isStop = after.map((p) => p.kind !== "via");
  /** The new positions of the old point k's stop. */
  const places = (k: number): number[] => {
    const old = before[k];
    if (!old || old.kind === "via") return [];
    return after.flatMap((p, i) =>
      p.kind !== "via" && distanceM(p.lonlat, old.lonlat) <= SAME_STOP_M ? [i] : [],
    );
  };
  const nearest = (xs: number[], to: number): number | null =>
    xs.reduce<number | null>((b, i) => (b === null || Math.abs(i - to) < Math.abs(b - to) ? i : b), null);
  return (turns ?? []).flatMap((s) => {
    const turnAt = nearest(places(s.turnAt), s.turnAt);
    if (turnAt === null) return [];
    const gap = s.backFrom - s.turnAt;
    // The other stop keeps its side of the turn stop: after it, before it, or the same stop.
    const backFrom = nearest(
      places(s.backFrom).filter((i) => Math.sign(i - turnAt) === Math.sign(gap)),
      turnAt + gap,
    );
    if (backFrom === null) return [];
    const next = { ...s, turnAt, backFrom };
    return validShortTurn(next, isStop) ? [next] : [];
  });
}
