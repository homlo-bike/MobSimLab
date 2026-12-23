/**
 * What the replay's station pop-up shows about a station at a moment, computed from the replay and the project's
 * network: the next departures from its stops (line, destination, platform or stop, time and delay), the parts it
 * is merged from (platforms and stops by mode), and the facilities and special statuses recorded for it in the
 * Create and Schematic tabs. Nothing here draws anything.
 *
 * A station is the ridership grouping's (`benefits/network.ts` `networkOf`, as the replay's station picks have
 * it); the replay's stops carry the station they are part of (`ReplayStop.station`, `replayStops.ts`
 * `withStations`).
 */
import type { Timetable } from "../journey-planner/types";
import type { SchematicNetwork } from "../schematic/lines";
import { cleanFeatures, type StationFeature, type StationStatus } from "../stations/features";
import type { SavedStreetLine } from "../street-lines/saved";
import type { VehicleState, VehicleVisuals } from "../../workspace/preferences";
import {
  CALL_FIRST,
  CALL_LAST,
  type Call,
  delayAt,
  skippedCalls,
  trackTimes,
  vehicleCalls,
} from "./replayInfo";
import type { Replay, ReplayStop } from "./types";

/** One departure from a station. */
export interface Departure {
  vehicle: string;
  /** The replay line's index. */
  line: number;
  /** The stop it leaves from. */
  stop: ReplayStop;
  /** The stop the trip ends at; null when it cannot be told. */
  destination: string | null;
  /** Planned departure, s after midnight. */
  planned_s: number;
  /** When it leaves, s after midnight: from the replay, else its planned departure plus its delay now. */
  depart_s: number;
  /** Not in the replay: estimated from the vehicle's delay now. */
  estimated: boolean;
  /** Standing at the stop now. */
  here: boolean;
  /** depart_s − planned_s, s (negative: early). */
  delay_s: number;
}

/** Where the trips through two consecutive stops end (each last stop's id and name, each once), by the pair. */
export type Destinations = ReadonlyMap<string, readonly { id: string; name: string }[]>;

const pair = (a: string, b: string) => `${a}\u0000${b}`;

/**
 * Purpose: where trips end, by any two consecutive stops of them: for each pair of consecutive stops of the
 * timetable's trips and frequency patterns, the last stops of the trips and patterns through it, in the order
 * they are listed. Lines that share stops (a corridor, a trunk with branches, a short turn) give a pair several.
 */
export function destinationsOf(tt: Timetable | null): Destinations {
  const out = new Map<string, { id: string; name: string }[]>();
  if (!tt) return out;
  const names = new Map(tt.stops.map((s) => [s.stop_id, s.stop_name]));
  const add = (ids: readonly string[]) => {
    const id = ids.at(-1);
    if (id === undefined) return;
    const last = { id, name: names.get(id) || id };
    for (let i = 0; i + 1 < ids.length; i++) {
      const k = pair(ids[i]!, ids[i + 1]!);
      const l = out.get(k);
      if (!l) out.set(k, [last]);
      else if (!l.some((x) => x.id === id)) l.push(last);
    }
  };
  for (const tr of tt.trips)
    add([...tr.stop_times].sort((a, b) => a.stop_sequence - b.stop_sequence).map((s) => s.stop_id));
  for (const p of tt.frequency_patterns ?? []) add(p.stops.map((s) => s.stop_id));
  return out;
}

/**
 * Purpose: whether a call ends its trip, so no one boards there: the vehicle's last call, the call that ends
 * its service, the call before the first stop of its next trip at the same stop, or a call followed by one at
 * the same stop (a train turning at its terminus, which the rail engine marks no first stops for).
 */
function endsTrip(calls: readonly Call[], i: number): boolean {
  const c = calls[i]!;
  const next = calls[i + 1];
  if (!next || c.kind === CALL_LAST) return true;
  return c.stop !== null && next.stop === c.stop;
}

/** Purpose: the index of the call that ends the trip of call `i`, by the replay alone; -1 when none does. */
function tripEnd(calls: readonly Call[], i: number): number {
  for (let j = i + 1; j < calls.length; j++) {
    const c = calls[j]!;
    if (c.kind === CALL_FIRST || endsTrip(calls, j)) return j;
  }
  return -1;
}

/** The vehicles that call at each station, with their calls, read once per replay (the card reads them each tick). */
const calling = new WeakMap<Replay, Map<string, { v: Replay["vehicles"][number]; calls: Call[] }[]>>();

/** Purpose: the vehicles of a replay that call at a station (`ReplayStop.station`), with their calls. */
function callingAt(r: Replay, stationId: string): { v: Replay["vehicles"][number]; calls: Call[] }[] {
  let byStation = calling.get(r);
  if (!byStation) {
    byStation = new Map();
    for (const v of r.vehicles) {
      const calls = vehicleCalls(r, v);
      const at = new Set<string>();
      for (const c of calls) {
        const st = c.stop !== null ? r.stops?.[c.stop]?.station : undefined;
        if (st !== undefined) at.add(st);
      }
      for (const st of at) {
        const l = byStation.get(st);
        if (l) l.push({ v, calls });
        else byStation.set(st, [{ v, calls }]);
      }
    }
    calling.set(r, byStation);
  }
  return byStation.get(stationId) ?? [];
}

/**
 * Purpose: the next `count` departures from a station at time `t`, soonest first: each call of a vehicle at one
 * of the station's stops that it has not left yet, and where it does not end its trip. A call it did not reach
 * within the replay leaves at its planned departure plus the vehicle's delay now (`estimated`); calls it passed
 * without a recorded stop are left out, and so are those it has not reached once its track has ended (or when
 * it never left), as it will not get there. The destination is the last stop of a network trip through this
 * stop and the next (`destinations`) that the vehicle itself calls at before its trip ends, the one it reaches last
 * (lines sharing stops and short turns give several), else the stop where the replay's trip ends. Empty in a replay without stop references. A stop
 * is named as the replay names it, else as the network does.
 */
export function stationDepartures(
  r: Replay,
  stationId: string,
  t: number,
  destinations: Destinations = new Map(),
  count = 3,
): Departure[] {
  const stops = r.stops;
  if (!stops?.length) return [];
  const here = new Set<number>();
  stops.forEach((s, i) => {
    if (s.station === stationId) here.add(i);
  });
  if (!here.size) return [];
  const nameOf = (id: string) => stops.find((s) => s.id === id)?.name ?? null;
  const out: Departure[] = [];
  for (const { v, calls } of callingAt(r, stationId)) {
    const skipped = skippedCalls(calls, t);
    const delay = Math.max(0, delayAt(calls, t));
    const track = trackTimes(r, v);
    const gone = v.f0 < 0 || (track !== null && !track.reaches_end && t > track.last_s);
    calls.forEach((c, i) => {
      if (c.stop === null || !here.has(c.stop) || skipped.has(c.index)) return;
      if (c.depart_s !== null && c.depart_s <= t) return;
      if (endsTrip(calls, i)) return;
      const stop = stops[c.stop]!;
      const estimated = c.depart_s === null;
      if (estimated && gone) return;
      const depart = c.depart_s ?? Math.max(t, c.planned_s + delay);
      const next = calls[i + 1];
      const nextStop = next?.stop != null ? stops[next.stop] : undefined;
      const end = tripEnd(calls, i);
      // Where each stop ahead is reached last before the trip ends: of the network's destinations the vehicle
      // calls at, the one it reaches last (a full trip, not the short turn sharing its first stops).
      const ahead = new Map<string, number>();
      const last = end < 0 ? calls.length - 1 : end;
      for (let j = i + 1; j <= last; j++) {
        const x = calls[j]!.stop;
        if (x !== null) ahead.set(stops[x]!.id, j);
      }
      let via: { id: string; name: string } | undefined;
      for (const x of (nextStop && destinations.get(pair(stop.id, nextStop.id))) || []) {
        const at = ahead.get(x.id);
        if (at !== undefined && (via === undefined || at > ahead.get(via.id)!)) via = x;
      }
      const endCall = end >= 0 ? calls[end]! : undefined;
      const endStop = endCall?.stop != null ? stops[endCall.stop] : undefined;
      out.push({
        vehicle: v.id,
        line: v.line,
        stop,
        destination: via ? (nameOf(via.id) ?? via.name) : (endStop?.name ?? null),
        planned_s: c.planned_s,
        depart_s: depart,
        estimated,
        here: c.arrive_s !== null && c.arrive_s <= t,
        delay_s: depart - c.planned_s,
      });
    });
  }
  return out
    .sort((a, b) => a.depart_s - b.depart_s || a.line - b.line || a.vehicle.localeCompare(b.vehicle))
    .slice(0, count);
}

/** Purpose: how late a departure is, in the project's punctuality bands (as the map's colours have them). */
export function punctuality(
  delayS: number,
  visuals: Pick<VehicleVisuals, "on_time_min" | "late_min">,
): VehicleState {
  if (delayS <= visuals.on_time_min * 60) return "on_time";
  return delayS <= visuals.late_min * 60 ? "late" : "very_late";
}

/** One mode of a station: the platforms its trains stop at, or the stops of its buses, trams and so on. */
export interface StationPart {
  mode: string;
  /** Platform labels, in order; empty where its stops have none. */
  platforms: string[];
  /** How many stops (or platforms) of this mode. */
  stops: number;
}

/**
 * Purpose: the parts a station is merged from, by mode in the order the timetable's routes first call there:
 * each with its platform labels (`platform_code`) and how many stops. A stop that no route calls at is left out.
 */
export function stationParts(tt: Timetable | null, stopIds: readonly string[]): StationPart[] {
  if (!tt) return [];
  const ids = new Set(stopIds);
  const modeOf = new Map(tt.routes.map((r) => [r.route_id, r.mode]));
  const modesAt = new Map<string, string[]>();
  const add = (route: string, stop: string) => {
    if (!ids.has(stop)) return;
    const m = modeOf.get(route);
    if (!m) return;
    const l = modesAt.get(stop) ?? [];
    if (!l.includes(m)) l.push(m);
    modesAt.set(stop, l);
  };
  for (const tr of tt.trips) for (const s of tr.stop_times) add(tr.route_id, s.stop_id);
  for (const p of tt.frequency_patterns ?? []) for (const s of p.stops) add(p.route_id, s.stop_id);
  const parts = new Map<string, { platforms: Set<string>; stops: number }>();
  for (const s of tt.stops) {
    if (!ids.has(s.stop_id)) continue;
    for (const m of modesAt.get(s.stop_id) ?? []) {
      const p = parts.get(m) ?? { platforms: new Set<string>(), stops: 0 };
      p.stops += 1;
      if (s.platform_code) p.platforms.add(s.platform_code);
      parts.set(m, p);
    }
  }
  const order = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  return [...parts].map(([mode, p]) => ({ mode, platforms: [...p.platforms].sort(order), stops: p.stops }));
}

/**
 * Purpose: the diagram part id (`schematic/lines.ts` `StationPart.id`) of a network timetable stop id: a rail
 * platform (`rail:p<station>.<track>.<side>`) is part of its railway station (`rail:<station>`), a street line
 * stop (`s<line>:street-<name>:<point id>`) is the line's point at its place in the line's points. Null for
 * anything else (plugin lines record no facilities).
 */
export function partIdOf(stopId: string, streetLines: readonly SavedStreetLine[]): string | null {
  const rail = /^rail:p(\d+)\.\d+\.[lr]$/.exec(stopId);
  if (rail) return `rail:${rail[1]}`;
  const street = /^s(\d+):street-.*:(\d+)$/.exec(stopId);
  if (street) {
    const line = Number(street[1]);
    const id = Number(street[2]);
    const k = streetLines[line]?.view?.points?.findIndex((p) => p.id === id) ?? -1;
    return k >= 0 ? `street:${line}:${k}` : null;
  }
  return null;
}

/** A station's facilities and special statuses. */
export interface StationSymbols {
  features: StationFeature[];
  statuses: StationStatus[];
}

/**
 * Purpose: the facilities recorded for a station's stops (Create tab) and the special statuses given to the
 * diagram stations they are part of (Schematic tab, by the diagram station's key), each once, in the order of
 * `STATION_FEATURES` and `STATION_STATUSES`'s first appearance.
 */
export function stationSymbols(
  stopIds: readonly string[],
  net: SchematicNetwork | null,
  streetLines: readonly SavedStreetLine[],
  statuses: Readonly<Record<string, readonly StationStatus[]>> | undefined,
): StationSymbols {
  if (!net) return { features: [], statuses: [] };
  const parts = new Set(
    stopIds.map((id) => partIdOf(id, streetLines)).filter((x): x is string => x !== null),
  );
  const features: string[] = [];
  const st: StationStatus[] = [];
  for (const s of net.stations) {
    const mine = s.parts.filter((p) => parts.has(p.id));
    if (!mine.length) continue;
    for (const p of mine) features.push(...p.features);
    for (const x of statuses?.[s.key] ?? []) if (!st.includes(x)) st.push(x);
  }
  return { features: cleanFeatures(features), statuses: st };
}
