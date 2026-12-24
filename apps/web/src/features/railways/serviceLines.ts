import type { MessageKey } from "../../i18n/messages";
/**
 * Service lines of the railway design (ADR-0032 §2): pure edits of `doc.lines` and the conversion to
 * the engine's form. The engine plans them on the design (timetable planner) and publishes the trips
 * for the journey planner.
 */
import { railVehicles } from "../fleet/registry";
import { paramNumber, usedVehicles } from "../../workspace/preferences";
import type { CatalogueTrain, EngineServiceLine, LineReport, Network, RailMode, ServiceLine } from "./types";
import { gaugeOrPowerMisfit, type InfraView, railInfra } from "./trainFit";
import { bandList, nightWindow } from "../street-lines/serviceBands";
import { type FleetType, lineFleet, splitTrains } from "./lineFleet";

/** Line colours in the order new lines take them. */
export const LINE_COLORS = ["#1d4ed8", "#b91c1c", "#15803d", "#7e22ce", "#c2410c", "#0e7490", "#a16207"];

/** Name prefix of new lines per mode (M1, T1, S1, RE1…). */
const PREFIX: Record<RailMode, string> = {
  tram: "T",
  light_rail: "L",
  metro: "M",
  commuter_rail: "S",
  regional_rail: "RE",
  long_distance_rail: "IC",
  high_speed_rail: "HS",
};

/** Default headways per mode, minutes: [peak, off-peak]. Policy floors of `timetable.policy_headway_*`. */
const HEADWAYS: Record<RailMode, [number, number]> = {
  tram: [6, 10],
  light_rail: [7.5, 15],
  metro: [4, 8],
  commuter_rail: [10, 20],
  regional_rail: [30, 60],
  long_distance_rail: [60, 120],
  high_speed_rail: [60, 120],
};

/** Purpose: the catalogue trains of a mode (all rail trains when the mode has none). */
export function trainsFor(mode: RailMode, all: readonly CatalogueTrain[] = railVehicles()): CatalogueTrain[] {
  const own = all.filter((t) => t.mode === mode);
  return own.length ? own : [...all];
}

/** A train type of a line's fleet with its catalogue entry. */
export interface FleetTrain extends FleetType {
  train: CatalogueTrain;
}

/** Purpose: the train types a line runs with their catalogue entries (`lineFleet`); unknown types are left out. */
export function fleetTrains(l: Pick<ServiceLine, "vehicle" | "units" | "other_vehicles">): FleetTrain[] {
  return lineFleet(l).flatMap((f) => {
    const train = trainById(f.vehicle);
    return train ? [{ ...f, train }] : [];
  });
}

/** Purpose: the longest train a line runs (catalogue length × units coupled, of any of its types), m; null without one. */
export function longestTrainM(l: Pick<ServiceLine, "vehicle" | "units" | "other_vehicles">): number | null {
  const lengths = fleetTrains(l).map((f) => f.train.length_m * f.units);
  return lengths.length ? Math.max(...lengths) : null;
}

/** A train type of a line with the trains of it the line runs. */
export interface FleetCount extends FleetTrain {
  /** Trains of this type in service. */
  count: number;
}

/**
 * Purpose: the trains of each type a published line runs: the planner's count per type where the report gives it,
 * else the line's trains given out as the planner does (`splitTrains`). Types missing from the catalogue are left out.
 * Inputs: the line and its report (`trains`, and `fleet` from engines that give it).
 */
export function fleetCounts(
  l: Pick<ServiceLine, "vehicle" | "units" | "other_vehicles">,
  r: Pick<LineReport, "trains" | "fleet">,
): FleetCount[] {
  const fleet = lineFleet(l);
  const given = r.fleet;
  const counts =
    given && given.length === fleet.length && given.every((g, i) => g.vehicle === fleet[i]!.vehicle)
      ? given.map((g) => g.trains)
      : splitTrains(fleet, r.trains);
  return fleet.flatMap((f, i) => {
    const train = trainById(f.vehicle);
    return train ? [{ ...f, train, count: counts[i] ?? 0 }] : [];
  });
}

/**
 * Catalogue entries that were whole coupled trains until 2026-12-22 and are now one vehicle each, by old id:
 * the vehicle's id and how many of them the old entry coupled. A line sets the number coupled itself (`units`).
 */
export const RETIRED_CONSISTS: Readonly<Record<string, readonly [unit: string, units: number]>> = {
  "siemens_s70-twin-cities-3car": ["siemens_s70-twin-cities", 3],
  "siemens_s700-minneapolis-4car": ["siemens_s700-minneapolis", 4],
  "siemens_s700-san-diego-3car": ["siemens_s700-san-diego", 3],
  "siemens_s70-ultra-short-salt-lake-city-2car": ["siemens_s70-ultra-short-salt-lake-city", 2],
};

/**
 * Purpose: a catalogue train by id. An old coupled-train id (`RETIRED_CONSISTS`) still finds the whole train,
 * built from its vehicle, so a line saved before the change runs as before until it is next opened.
 */
export function trainById(
  id: string,
  all: readonly CatalogueTrain[] = railVehicles(),
): CatalogueTrain | null {
  const own = all.find((t) => t.id === id);
  if (own) return own;
  const retired = RETIRED_CONSISTS[id];
  const unit = retired ? all.find((t) => t.id === retired[0]) : undefined;
  if (!retired || !unit) return null;
  const n = retired[1];
  const times = (v: number | null) => (v === null ? null : Math.round(v * n * 100) / 100);
  return {
    ...unit,
    id,
    name: `${unit.name} ×${n}`,
    length_m: times(unit.length_m) ?? unit.length_m,
    power_kw: times(unit.power_kw),
    empty_mass_t: times(unit.empty_mass_t),
    capacity: unit.capacity * n,
  };
}

/**
 * Purpose: a line that names an old coupled-train id (`RETIRED_CONSISTS`), moved to its vehicle with the units
 * multiplied (a line of two 3-car S70 trains becomes six S70 units); any other line unchanged.
 */
export function upgradeLine(l: ServiceLine): ServiceLine {
  const retired = RETIRED_CONSISTS[l.vehicle];
  if (!retired) return l;
  return { ...l, vehicle: retired[0], units: Math.max(1, Math.round(l.units)) * retired[1] };
}

/** Purpose: the drawing with every line moved off old coupled-train ids (`upgradeLine`); unchanged if none. */
export function upgradeLines(doc: Network): Network {
  const lines = doc.lines;
  if (!lines?.some((l) => RETIRED_CONSISTS[l.vehicle])) return doc;
  return { ...doc, lines: lines.map(upgradeLine) };
}

/**
 * Purpose: the catalogue train that suits the design best: the longest whose train fits the platforms
 * (`train_length_m`), else the shortest of the mode.
 */
export function suggestTrain(
  mode: RailMode,
  maxLengthM: number,
  all: readonly CatalogueTrain[] = railVehicles(),
): CatalogueTrain | null {
  const list = trainsFor(mode, all);
  const fits = list.filter((t) => t.length_m <= maxLengthM).sort((a, b) => b.length_m - a.length_m);
  return fits[0] ?? [...list].sort((a, b) => a.length_m - b.length_m)[0] ?? null;
}

/** Purpose: the mode a line runs in: that of its first station, else the network's. */
export function lineMode(doc: Network, line: ServiceLine): RailMode {
  const first = doc.stations.find((s) => s.id === line.stations[0]);
  return first?.mode ?? doc.mode;
}

/**
 * Purpose: add a line. It starts with the two stations farthest apart (none with `empty`, when the
 * planner picks them), the suggested train and the mode's headways, 05:00–24:00.
 * Output: the document and the new line's id.
 */
export function addLine(
  doc: Network,
  trainLengthM: number,
  opts: {
    empty?: boolean;
    vehiclesOff?: ReadonlySet<string>;
    electrification?: string;
    /** The build: the train is then one for the railway's gauge and power supply (`trainFit.ts`). */
    view?: InfraView | null;
  } = {},
): [Network, string] {
  const lines = doc.lines ?? [];
  let n = lines.length + 1;
  const ids = new Set(lines.map((l) => l.id));
  while (ids.has(`line${n}`)) n++;
  const id = `line${n}`;
  const mode = doc.mode;
  const names = new Set(lines.map((l) => l.name));
  let k = 1;
  while (names.has(`${PREFIX[mode]}${k}`)) k++;
  const [peak, off] = HEADWAYS[mode];
  const st = opts.empty ? [] : endStations(doc);
  // Only trains the project uses (Project preferences → Vehicles).
  const used = usedVehicles(trainsFor(mode), opts.vehiclesOff ?? new Set());
  // On a railway without wires or a conductor rail, a train that needs them cannot run (B025).
  const own = electrified(doc, opts.electrification) ? used : used.filter((t) => !t.electric_only);
  // Of those, the ones for the railway's gauge and power supply (vehicle picker, `trainFit.ts`).
  const infra = opts.view && railInfra(doc, { stations: st } as unknown as ServiceLine, opts.view);
  const fit = infra ? own.filter((t) => !gaugeOrPowerMisfit(t, infra)) : own;
  const train = suggestTrain(mode, trainLengthM, fit.length ? fit : own.length ? own : used);
  const taken = new Set(lines.map((l) => l.color.toLowerCase()));
  const line: ServiceLine = {
    id,
    name: `${PREFIX[mode]}${k}`,
    color: LINE_COLORS.find((c) => !taken.has(c)) ?? LINE_COLORS[lines.length % LINE_COLORS.length]!,
    stations: st,
    vehicle: train?.id ?? "",
    units: 1,
    first_min: 5 * 60,
    last_min: 24 * 60,
    peak_headway_min: peak,
    offpeak_headway_min: off,
  };
  return [{ ...doc, lines: [...lines, line] }, id];
}

/**
 * Purpose: whether any track of the railway is electrified: set to overhead or third rail, or left on
 * auto with the mode's electrification (`electrification`, the engine's id; "none" = none). Without
 * tracks, the mode's electrification alone; unknown counts as electrified.
 */
export function electrified(doc: Network, electrification?: string): boolean {
  const auto = electrification === undefined || electrification !== "none";
  if (!doc.tracks.length) return auto;
  return doc.tracks.some(
    (t) => t.power === "overhead" || t.power === "third_rail" || (t.power === "auto" && auto),
  );
}

/** Purpose: the two stations farthest apart (empty with fewer than two). */
function endStations(doc: Network): number[] {
  const s = doc.stations;
  let best: [number, number, number] | null = null;
  for (let i = 0; i < s.length; i++)
    for (let j = i + 1; j < s.length; j++) {
      const d = Math.hypot(s[i]!.x - s[j]!.x, s[i]!.y - s[j]!.y);
      if (!best || d > best[2]) best = [i, j, d];
    }
  if (!best) return s.slice(0, 1).map((x) => x.id);
  const [a, b] = [s[best[0]]!, s[best[1]]!];
  // West to east (or south to north) reads naturally.
  const flip = Math.abs(a.x - b.x) >= Math.abs(a.y - b.y) ? a.x > b.x : a.y > b.y;
  return flip ? [b.id, a.id] : [a.id, b.id];
}

/** Purpose: replace one line by id with an updated copy. */
export function updateLine(doc: Network, id: string, f: (l: ServiceLine) => ServiceLine): Network {
  return { ...doc, lines: (doc.lines ?? []).map((l) => (l.id === id ? f(l) : l)) };
}

/**
 * Purpose: the drawing as it is saved: the line whose stops are being picked stays out of it until it has two
 * stations (a line needs two, Homlo 14 Dec). Output: the same object when nothing is left out.
 */
export function savable(doc: Network, picking: string | null): Network {
  const l = picking ? doc.lines?.find((x) => x.id === picking) : undefined;
  if (!l || l.stations.length >= 2) return doc;
  return { ...doc, lines: doc.lines!.filter((x) => x !== l) };
}

/** Purpose: remove a line. */
export function removeLine(doc: Network, id: string): Network {
  const lines = (doc.lines ?? []).filter((l) => l.id !== id);
  return { ...doc, lines: lines.length ? lines : null };
}

/**
 * Purpose: add a station to a line where it fits best: between the two consecutive stops it is
 * closest to the straight line between, else at the nearer end. A station already on the line is
 * left out.
 */
export function insertStop(doc: Network, line: ServiceLine, station: number): ServiceLine {
  if (line.stations.includes(station)) return line;
  const at = doc.stations.find((s) => s.id === station);
  if (!at) return line;
  const pos = (id: number) => doc.stations.find((s) => s.id === id);
  const pts = line.stations.map(pos);
  if (pts.length < 2 || pts.some((p) => !p)) return { ...line, stations: [...line.stations, station] };
  const d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  // The cheapest place: before the first stop, between two (the detour), or after the last.
  let best = { i: 0, cost: d(at, pts[0]!) };
  for (let i = 0; i + 1 < pts.length; i++) {
    const cost = d(pts[i]!, at) + d(at, pts[i + 1]!) - d(pts[i]!, pts[i + 1]!);
    if (cost < best.cost) best = { i: i + 1, cost };
  }
  if (d(pts[pts.length - 1]!, at) < best.cost) best = { i: pts.length, cost: 0 };
  const stations = [...line.stations];
  stations.splice(best.i, 0, station);
  return { ...line, stations };
}

/** Purpose: move the stop at `i` by `by` places (−1 earlier, +1 later). */
export function moveStop(line: ServiceLine, i: number, by: number): ServiceLine {
  const j = i + by;
  if (j < 0 || j >= line.stations.length) return line;
  const stations = [...line.stations];
  [stations[i], stations[j]] = [stations[j]!, stations[i]!];
  return { ...line, stations };
}

/**
 * Purpose: what is wrong with a line before it can be published, as a message key; `null` when it can be.
 */
export function lineProblem(doc: Network, line: ServiceLine): MessageKey | null {
  const known = line.stations.filter((id) => doc.stations.some((s) => s.id === id));
  if (known.length < 2) return "rail.line.needsStops";
  if (!trainById(line.vehicle)) return "rail.line.needsTrain";
  if (lineFleet(line).some((f) => !trainById(f.vehicle))) return "rail.line.needsTrain";
  // The weekday and every day type with its own times.
  const days = [
    [line.first_min, line.last_min, line.peak_headway_min, line.offpeak_headway_min],
    ...Object.values(line.days ?? {}).map((d) => [
      d.firstMin,
      d.lastMin,
      d.peakHeadwayMin,
      d.offPeakHeadwayMin,
    ]),
  ];
  if (days.some(([first, last]) => !(last! > first!))) return "rail.line.lastAfterFirst";
  if (days.some(([, , peak, off]) => !(peak! >= 1) || !(off! >= 1))) return "rail.line.headwayMin";
  return null;
}

/** Running values of a rail mode that the project sets in Project preferences → All parameters. */
export interface ServiceValues {
  dwell_s?: number;
  turnback_s?: number;
  supplement_share?: number;
  accel_ms2?: number;
  decel_ms2?: number;
}

/** Library keys of the running values; minutes are turned into seconds. */
const SERVICE_KEYS: [keyof ServiceValues, string, number][] = [
  ["dwell_s", "mode.dwell_s", 1],
  ["turnback_s", "timetable.layover_min", 60],
  ["supplement_share", "timetable.recovery_share", 1],
  ["accel_ms2", "mode.acceleration_ms2", 1],
  ["decel_ms2", "mode.service_braking_ms2", 1],
];

/**
 * Purpose: a rail mode's running values from the project's preference values: the value for the mode, else
 * the one for every mode, else the assumption library's, the same values Service lines shows (Syria test,
 * B083). A value the library lacks is absent, so the planner's apply.
 */
export function serviceValuesFor(values: Readonly<Record<string, number>> | null | undefined, mode: string) {
  const out: ServiceValues = {};
  for (const [field, key, scale] of SERVICE_KEYS) {
    let v: number;
    try {
      v = paramNumber(key, values ?? undefined, mode);
    } catch {
      continue;
    }
    if (Number.isFinite(v) && v >= 0) out[field] = v * scale;
  }
  return out;
}

/**
 * Purpose: the lines in the engine's form (stations as topology ids, the train's catalogue values), with the
 * project's running values (`values`: Project preferences values by id), else the assumption library's.
 */
export function engineLines(
  doc: Network,
  lines: readonly ServiceLine[] = doc.lines ?? [],
  values?: Readonly<Record<string, number>> | null,
): EngineServiceLine[] {
  return lines.flatMap((l) => {
    const t = trainById(l.vehicle);
    if (!t || lineProblem(doc, l)) return [];
    const engineVehicle = (t: CatalogueTrain) => ({
      id: t.id,
      name: t.name,
      length_m: t.length_m,
      top_speed_kmh: t.top_speed_kmh,
      power_kw: t.power_kw,
      empty_mass_t: t.empty_mass_t,
      capacity: t.capacity,
    });
    const vehicle = engineVehicle(t);
    // Other types of a mixed fleet, each with its number of trains.
    const others = lineFleet(l).flatMap((f) => {
      const ot = f.trains === null ? null : trainById(f.vehicle);
      return ot ? [{ vehicle: engineVehicle(ot), units: f.units, trains: f.trains! }] : [];
    });
    const own = serviceValuesFor(values, lineMode(doc, l));
    const stations = l.stations.filter((id) => doc.stations.some((s) => s.id === id));
    const stopDwells = stations.map((id) => stopDwell(l, id));
    const reverseAt = stations.flatMap((id, i) =>
      i > 0 && i < stations.length - 1 && reversesAt(l, id) ? [i] : [],
    );
    const shortTurns = railShortTurns(l, stations);
    return [
      {
        id: l.id,
        name: l.name || l.id,
        color: l.color,
        stations: stations.map((id) => `st${id}`),
        vehicle,
        units: Math.max(1, Math.round(l.units)),
        ...(others.length ? { other_vehicles: others } : {}),
        mode: lineMode(doc, l),
        first_s: l.first_min * 60,
        last_s: l.last_min * 60,
        peak_headway_s: l.peak_headway_min * 60,
        offpeak_headway_s: l.offpeak_headway_min * 60,
        // The line's own bands on its service day (a band before the first departure is that night's).
        ...(bandList(l.bands).length
          ? {
              bands: bandList(l.bands).map((b) => {
                const [from, to] = nightWindow(
                  { firstS: l.first_min * 60, lastS: l.last_min * 60, peaks: [] },
                  b,
                );
                return { from_s: from, to_s: to, headway_s: b.headwayMin * 60 };
              }),
            }
          : {}),
        ...own,
        dwell_s: l.dwell_s ?? own.dwell_s ?? null,
        // The line's own timetable values (Syria test, B047) win over the project's.
        ...(stopDwells.some((d) => d !== null) ? { stop_dwells_s: stopDwells } : {}),
        ...(l.turnback_min != null && l.turnback_min >= 0 ? { turnback_s: l.turnback_min * 60 } : {}),
        ...(l.recovery_share != null && l.recovery_share >= 0 ? { supplement_share: l.recovery_share } : {}),
        // Trains that reverse on the way (Syria test, B065): one train runs the whole line.
        ...(reverseAt.length ? { reverse_at: reverseAt } : {}),
        ...(reverseAt.length && l.reverse_min != null && l.reverse_min >= 0
          ? { reverse_s: l.reverse_min * 60 }
          : {}),
        ...(shortTurns.length ? { short_turns: shortTurns } : {}),
      },
    ];
  });
}

/** Purpose: the stations a line's trips can turn back at: after the first terminal, before the last one and the
 * first reversal. */
export function turnStations(l: ServiceLine): number[] {
  const end = l.stations.findIndex((id, i) => i > 0 && reversesAt(l, id));
  return l.stations.slice(1, end > 0 ? end : l.stations.length - 1);
}

/**
 * Purpose: the planner's short turns of a line: each at a station after the first terminal and before the last
 * one and the first reversal, with usable trips (every 2nd to 4th, a share above 0 up to 1, a window that is not
 * empty), as an index into the stations the line runs and with the window in s.
 * Inputs: the line and its stations (ids, as sent). Output: the short turns, in the line's order.
 */
export function railShortTurns(
  l: ServiceLine,
  stations: readonly number[],
): NonNullable<EngineServiceLine["short_turns"]> {
  const reversal = stations.findIndex((id, i) => i > 0 && reversesAt(l, id));
  const end = reversal > 0 ? reversal : stations.length - 1;
  type Turn = NonNullable<EngineServiceLine["short_turns"]>[number];
  return (l.short_turns ?? []).flatMap((s): Turn[] => {
    const at = stations.indexOf(s.at);
    if (at <= 0 || at >= end) return [];
    const t = s.trips;
    if ("every" in t) return [2, 3, 4].includes(t.every) ? [{ at, trips: { every: t.every } }] : [];
    if ("share" in t)
      return Number.isFinite(t.share) && t.share > 0 && t.share <= 1
        ? [{ at, trips: { share: t.share } }]
        : [];
    return Number.isFinite(t.fromMin) && Number.isFinite(t.toMin) && t.toMin > t.fromMin
      ? [{ at, trips: { from_s: t.fromMin * 60, to_s: t.toMin * 60 } }]
      : [];
  });
}

/** Purpose: whether the line's trains reverse at a stop (not at a terminal: they always turn there). */
export function reversesAt(l: ServiceLine, station: number): boolean {
  return l.reverse_at?.includes(station) ?? false;
}

/** Purpose: mark or unmark a stop where the line's trains reverse; the field goes when no stop is left. */
export function withReversal(l: ServiceLine, station: number, on: boolean): ServiceLine {
  const rest = (l.reverse_at ?? []).filter((s) => s !== station && l.stations.includes(s));
  if (on) rest.push(station);
  const line = { ...l };
  delete line.reverse_at;
  return rest.length ? { ...line, reverse_at: rest } : line;
}

/** Purpose: a line's own dwell at a stop, s, or null when the stop takes the line's dwell. */
export function stopDwell(l: ServiceLine, station: number): number | null {
  const d = l.stop_dwell_s?.[String(station)];
  return typeof d === "number" && Number.isFinite(d) && d >= 0 ? d : null;
}

/** Purpose: set a line's own dwell at a stop, s; null (or the line's dwell, `lineDwell`) takes it away. */
export function withStopDwell(
  l: ServiceLine,
  station: number,
  dwell: number | null,
  lineDwell: number,
): ServiceLine {
  const rest = { ...l.stop_dwell_s };
  delete rest[String(station)];
  if (dwell !== null && Math.abs(dwell - lineDwell) > 1e-9) rest[String(station)] = dwell;
  const line = { ...l };
  delete line.stop_dwell_s;
  return Object.keys(rest).length ? { ...line, stop_dwell_s: rest } : line;
}

/** Purpose: "HH:MM" from minutes after midnight (24:30 stays 24:30). */
export function hhmm(min: number): string {
  const m = Math.round(min);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Purpose: minutes after midnight from "HH:MM" (hours up to 27), or null. */
export function parseHhmm(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h > 27 || mm > 59) return null;
  return h * 60 + mm;
}

/**
 * Purpose: the train length the platforms must take: the longest train (catalogue length × units
 * coupled) of the service lines, or `null` (the mode's default) when no line has a train.
 */
export function linesTrainLength(doc: Network): number | null {
  const lengths = (doc.lines ?? []).flatMap((l) => {
    const len = longestTrainM(l);
    return len === null ? [] : [len];
  });
  return lengths.length ? Math.round(Math.max(...lengths) * 10) / 10 : null;
}

/**
 * Purpose: the longest train (catalogue length × units coupled) that stops at each station, by station id, from the
 * service lines; empty when no line has a train. A platform only has to take the trains that stop at it (Syria test,
 * bug 48: every loop was checked against the intercity train that only passes).
 */
export function stationTrainLengths(doc: Network): Record<number, number> {
  const out: Record<number, number> = {};
  for (const l of doc.lines ?? []) {
    const longest = longestTrainM(l);
    if (longest === null) continue;
    const len = Math.round(longest * 10) / 10;
    for (const id of l.stations) out[id] = Math.max(out[id] ?? 0, len);
  }
  return out;
}

/** Purpose: the drawing with the train lengths its platforms are checked against, from its service lines. */
export function withLineTrains(doc: Network): Network {
  return { ...doc, train_length_m: linesTrainLength(doc), station_train_m: stationTrainLengths(doc) };
}
