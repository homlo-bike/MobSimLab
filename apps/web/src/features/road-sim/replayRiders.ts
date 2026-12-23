/**
 * The passenger figures of the replay's pop-ups: the riders on board a vehicle (its crowding level) and the
 * average passengers a day at a station. Both are worked out when the replay opens, from the same inputs and
 * functions as the simulation's passenger loads in its results (`sim-lab/archive.ts` `simulationLoads`), so the
 * pop-ups agree with the results tables. The Sim Lab gives where they come from through `ReplayRiders`; without
 * it (a run without the ridership estimates) the pop-ups leave the rows out.
 *
 * Riders on board: each line's riders on each link (stop to next stop, one direction) in each hour of the
 * replay, over the vehicles that ran it in the hour. Links are matched by their stops' names, and where several
 * lines run the same link their riders and vehicles add up, so a vehicle there carries the average of them.
 * The loads are a weekday's; a replay of another day type scales them by its share of a weekday's riders.
 *
 * Daily passengers: the boardings at the station's stops of every line that calls there, a weekday's and the
 * average weekend day and holiday (`benefit.ridership.*_share`), for the station and for each mode in it.
 */
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { HourLink, HourLinkRiders } from "./replayInfo";
import type { Timetable } from "../journey-planner/types";
import type { LineLoad } from "../capacity/loads";
import { replaySpan } from "./replay";
import type { Replay } from "./types";

/** Where a stop's weekday boardings come from: the planner's own number, the demand model, or the estimate. */
export type PassengerSource = "own" | "demand" | "estimate";

/** A line's weekday boardings at one of its stops, and where they come from. */
export interface LineStopBoardings {
  weekday: number;
  source: PassengerSource;
}

/** What the replay's passenger figures are worked out from (given by the Sim Lab). */
export interface ReplayRidersSource {
  /** Every line's weekday passenger loads through a window (s after midnight), by line key; per hour in `hours`. */
  loads: (w: { from_s: number; to_s: number }) => Promise<Record<string, LineLoad>>;
  /** Each line's weekday boardings at its stops, by line key (the network timetable's route id), by stop name. */
  boardings: () => Promise<Record<string, Record<string, LineStopBoardings>>>;
  /** The riders of an average weekend day and of a holiday as a share of a weekday's. */
  shares: { weekend: number; holiday: number };
  /** The replay's day's riders as a share of a weekday's (1 for a weekday or a period test). */
  dayShare: number;
}

export const ReplayRiders = createContext<ReplayRidersSource | null>(null);

/** Stop names compared without accents, case or extra spaces, as the ridership estimate compares them. */
export const normStop = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const linkKey = (hourS: number, from: string, to: string) =>
  `${hourS}\u0000${normStop(from)}\u0000${normStop(to)}`;

/** The riders of each link and hour, by the link's stops' names. */
type LinkTable = Map<string, HourLink>;

function addLinks(table: LinkTable, load: LineLoad, dayShare: number) {
  for (const h of load.hours ?? []) {
    for (const [from, to, riders] of h.links) {
      const k = linkKey(h.hour_s, from, to);
      const was = table.get(k);
      if (was) {
        was.riders += riders * dayShare;
        was.vehicles += h.vehicles;
      } else table.set(k, { riders: riders * dayShare, vehicles: h.vehicles });
    }
  }
}

/**
 * Purpose: the riders of each link and hour for the vehicle pop-up, for the vehicles of one replay line, by the
 * replay's stops at the link's ends. A replay line takes the loads of the line of the same name (lines of the
 * same name add up); only a line no load is named after takes every line's riders and vehicles on the link
 * added up, so a tram and a bus on the same street keep their own figures.
 * Inputs: the replay (its stop table names the stops), every line's loads with their `hours`, and the share of a
 * weekday's riders on the replay's day. Output: by the replay line's index, the lookup (null for a link and hour
 * without riders).
 */
export function hourLinkRiders(
  replay: Replay,
  loads: Readonly<Record<string, LineLoad>>,
  dayShare = 1,
): (line: number) => HourLinkRiders {
  const pooled: LinkTable = new Map();
  const byName = new Map<string, LinkTable>();
  for (const load of Object.values(loads)) {
    addLinks(pooled, load, dayShare);
    const n = normStop(load.name);
    const own = byName.get(n) ?? new Map();
    addLinks(own, load, dayShare);
    byName.set(n, own);
  }
  const stops = replay.stops ?? [];
  const made = new Map<number, HourLinkRiders>();
  return (line) => {
    let f = made.get(line);
    if (f) return f;
    const name = replay.lines.find((l) => l.index === line)?.name;
    const table = (name !== undefined ? byName.get(normStop(name)) : undefined) ?? pooled;
    f = (hourS, fromStop, toStop) => {
      const a = stops[fromStop];
      const b = stops[toStop];
      if (!a || !b) return null;
      return table.get(linkKey(hourS, a.name, b.name)) ?? null;
    };
    made.set(line, f);
    return f;
  };
}

/** A station's average passengers a day (boardings), on a weekday, an average weekend day and a holiday. */
export interface DayPassengers {
  weekday: number;
  weekend: number;
  holiday: number;
}

/** The passengers of a station: in all, and of each mode in it, and where the numbers come from. */
export interface StationPassengers {
  total: DayPassengers;
  /** Each mode that calls there, in the order of `stationParts` (the timetable's stops). */
  parts: ({ mode: string } & DayPassengers)[];
  /** Where the numbers come from, each once. */
  sources: PassengerSource[];
}

/**
 * Purpose: the average passengers a day at a station: the boardings of every line that calls at its stops (each
 * line and stop name once), on a weekday and, by the shares, on a weekend day and a holiday; in all and by mode.
 * Inputs: the network timetable, the station's timetable stops, each line's boardings by stop name, the shares.
 * Output: null when no line has boardings at the station.
 */
export function stationPassengers(
  tt: Timetable | null,
  stopIds: readonly string[],
  boardings: Readonly<Record<string, Readonly<Record<string, LineStopBoardings>>>>,
  shares: { weekend: number; holiday: number },
): StationPassengers | null {
  if (!tt) return null;
  const ids = new Set(stopIds);
  const nameOf = new Map(tt.stops.filter((s) => ids.has(s.stop_id)).map((s) => [s.stop_id, s.stop_name]));
  const modeOf = new Map(tt.routes.map((r) => [r.route_id, r.mode]));
  // Each line and stop name at the station once, whichever of its platforms or directions the line uses.
  const seen = new Map<string, { route: string; name: string }>();
  const add = (route: string, stop: string) => {
    const name = nameOf.get(stop);
    if (name === undefined) return;
    seen.set(`${route}\u0000${normStop(name)}`, { route, name });
  };
  for (const tr of tt.trips) for (const s of tr.stop_times) add(tr.route_id, s.stop_id);
  for (const p of tt.frequency_patterns ?? []) for (const s of p.stops) add(p.route_id, s.stop_id);

  const byMode = new Map<string, number>();
  const sources = new Set<PassengerSource>();
  let weekday = 0;
  let found = false;
  for (const { route, name } of seen.values()) {
    const line = boardings[route];
    if (!line) continue;
    const n = normStop(name);
    const b = line[name] ?? Object.entries(line).find(([k]) => normStop(k) === n)?.[1];
    if (!b || !Number.isFinite(b.weekday)) continue;
    found = true;
    weekday += b.weekday;
    sources.add(b.source);
    const mode = modeOf.get(route) ?? "";
    byMode.set(mode, (byMode.get(mode) ?? 0) + b.weekday);
  }
  if (!found) return null;
  const day = (w: number): DayPassengers => ({
    weekday: w,
    weekend: w * shares.weekend,
    holiday: w * shares.holiday,
  });
  return {
    total: day(weekday),
    parts: [...byMode].map(([mode, w]) => ({ mode, ...day(w) })),
    sources: (["own", "demand", "estimate"] as const).filter((s) => sources.has(s)),
  };
}

/** The passenger figures of one replay, once worked out. */
export interface ReplayPassengers {
  /** The riders of each link and hour for a replay line's vehicles, by the replay's stops (vehicle pop-up). */
  ridersOf: (line: number) => HourLinkRiders;
  /** Each line's weekday boardings at its stops (for the station pop-up). */
  boardings: Record<string, Record<string, LineStopBoardings>>;
  shares: { weekend: number; holiday: number };
}

/**
 * Purpose: the passenger figures of a replay, from what the Sim Lab gives (`ReplayRiders`): the loads and
 * boardings worked out once per replay, then scaled to its day type. Null without a source, while they are
 * worked out, and when that fails (the rows are then left out).
 * Side effects: works out the loads of the replay's whole span and the boardings, in the background.
 */
export function useReplayPassengers(replay: Replay): ReplayPassengers | null {
  const source = useContext(ReplayRiders);
  const loadsOf = source?.loads;
  const boardingsOf = source?.boardings;
  const [found, setFound] = useState<{
    replay: Replay;
    loadsOf: ReplayRidersSource["loads"];
    boardingsOf: ReplayRidersSource["boardings"];
    loads: Record<string, LineLoad>;
    boardings: Record<string, Record<string, LineStopBoardings>>;
  } | null>(null);
  useEffect(() => {
    if (!loadsOf || !boardingsOf) return;
    let live = true;
    const [from, to] = replaySpan(replay);
    Promise.all([loadsOf({ from_s: from, to_s: Math.max(to, from + 1) }), boardingsOf()]).then(
      ([loads, boardings]) => {
        if (live) setFound({ replay, loadsOf, boardingsOf, loads, boardings });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [replay, loadsOf, boardingsOf]);
  const current =
    found && found.replay === replay && found.loadsOf === loadsOf && found.boardingsOf === boardingsOf
      ? found
      : null;
  const dayShare = source?.dayShare ?? 1;
  const shares = source?.shares;
  // Another day type or other shares only scale the figures: the loads are not worked out again.
  return useMemo(
    () =>
      current && shares
        ? {
            ridersOf: hourLinkRiders(replay, current.loads, dayShare),
            boardings: current.boardings,
            shares,
          }
        : null,
    [current, replay, dayShare, shares],
  );
}
