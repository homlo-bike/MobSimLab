/**
 * The demand model's ridership where the project shows riders (ADR-0019, 09 §2): the benefit tables' ridership
 * rows (and so the service table's Riders column and the fare revenue table), and the system test's passenger
 * loads. The planner picks the run in the Demand section; without one, the Tables tab's formula estimate is used.
 */
import type { Estimate } from "../benefits/model";
import { paramValue, type Triple } from "../benefits/params";
import type { DemandAppraisal, DemandResult } from "./api";

/** A run's weekday boardings: per line id, per line and stop name, and per stop name over all lines. */
export interface DemandRidership {
  runId: string;
  /** When the run finished, for the note. */
  finishedAt: string | null;
  uncalibrated: boolean;
  lines: Record<string, number>;
  stations: Record<string, Record<string, number>>;
  stops: Record<string, number>;
  /** The run's users' benefit and car-km saved, for the appraisal (null for runs made before it). */
  appraisal: DemandAppraisal | null;
  /**
   * Each zone's place, people and users' benefit of the weekday (by where the trips are produced), for who
   * gains (#306); absent for runs made before the run split the benefit by zone.
   */
  zones?: { id?: string; lonlat: [number, number]; people: number; benefit: number }[];
  /** Weekday departures per line id in the run (null for runs made before the run kept its headways). */
  departures?: Record<string, number> | null;
  /**
   * The factor on each line whose departures changed since the run, from the frequency elasticity
   * (`withFrequency`); the line's boardings above already include it. Absent when nothing changed.
   */
  frequency?: Record<string, number>;
  /** The frequency elasticity the factors used. */
  elasticity?: number;
  /**
   * The assignment's riders on board per line id: each stopping pattern's stop names and its riders on each
   * section by period (`am`, `md`, `pm`, `ev`) and for the weekday (`day`), with the hours of each period
   * (`nt` the night). Absent for runs read before the simulator used them.
   */
  sections?: Record<string, DemandSection[]>;
  periodHours?: Record<string, number>;
}

/** One stopping pattern of a line as the demand run loaded it. */
export interface DemandSection {
  stops: string[];
  /** Riders on board between consecutive stops, over each period and the weekday. */
  load: Record<string, number[]>;
}

/** The periods the demand model assigns with a timetable (the night has none). */
const SERVICE_PERIODS = ["am", "md", "pm", "ev"] as const;

/**
 * Purpose: weekday departures per line from its patterns' headways: each period's hours over its headway.
 * Inputs: lines with patterns and headways (s), and the hours of each period. Output: departures per line id.
 */
export function lineDepartures(
  lines: readonly {
    id: string;
    patterns: readonly { headway_s?: Partial<Record<string, number | null>> }[];
  }[],
  hours: Partial<Record<string, number>>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of lines) {
    let n = 0;
    for (const p of l.patterns)
      for (const per of SERVICE_PERIODS) {
        const h = p.headway_s?.[per];
        const len = hours[per] ?? 0;
        if (h && h > 0 && len > 0) n += (len * 3600) / h;
      }
    out[l.id] = (out[l.id] ?? 0) + n;
  }
  return out;
}

/**
 * Purpose: the run's ridership moved with the frequency elasticity on every line whose weekday departures
 * changed since the run (#336): boardings × (departures now / departures in the run) ^ elasticity, per line,
 * per stop of the line and in the stop totals. Lines no longer run, or new since the run, are left as they
 * are, and so are runs that did not keep their headways. A new demand run replaces the estimate.
 * Inputs: the run's ridership, the departures per line now, the elasticity. Output: the ridership. Pure.
 */
export function withFrequency(
  r: DemandRidership,
  now: Record<string, number>,
  elasticity: number,
): DemandRidership {
  if (!r.departures || !Number.isFinite(elasticity)) return r;
  const frequency: Record<string, number> = {};
  for (const id of Object.keys(r.lines)) {
    const was = r.departures[id] ?? 0;
    const is = now[id] ?? 0;
    if (!(was > 0) || !(is > 0) || Math.abs(is / was - 1) < 1e-6) continue;
    frequency[id] = Math.pow(is / was, elasticity);
  }
  if (!Object.keys(frequency).length) return r;
  const lines = { ...r.lines };
  const stations = { ...r.stations };
  const stops = { ...r.stops };
  for (const [id, f] of Object.entries(frequency)) {
    lines[id] = (lines[id] ?? 0) * f;
    const byStop = r.stations[id] ?? {};
    stations[id] = Object.fromEntries(Object.entries(byStop).map(([k, v]) => [k, v * f]));
    for (const [k, v] of Object.entries(byStop)) if (stops[k] !== undefined) stops[k] += v * (f - 1);
  }
  return { ...r, lines, stations, stops, frequency, elasticity };
}

/** Purpose: a demand run's weekday boardings per line, per line and stop name, and per stop name. */
export function demandRidership(
  runId: string,
  finishedAt: string | null,
  result: DemandResult,
): DemandRidership {
  const lines: Record<string, number> = {};
  const stations: Record<string, Record<string, number>> = {};
  const sections: Record<string, DemandSection[]> = {};
  const name = (sid: string) => result.transit.stops[sid]?.name ?? sid;
  for (const l of result.transit.lines) {
    (sections[l.id] ??= []).push(...l.patterns.map((p) => ({ stops: p.stops.map(name), load: p.load })));
    const byStop: Record<string, number> = (stations[l.id] ??= {});
    let total = 0;
    for (const p of l.patterns) {
      const day = p.boardings.day ?? [];
      p.stops.forEach((sid, k) => {
        const v = day[k] ?? 0;
        if (!(v > 0)) return;
        byStop[name(sid)] = (byStop[name(sid)] ?? 0) + v;
        total += v;
      });
    }
    lines[l.id] = (lines[l.id] ?? 0) + total;
  }
  const stops: Record<string, number> = {};
  for (const s of Object.values(result.transit.stops))
    if (s.boardings > 0) stops[s.name] = (stops[s.name] ?? 0) + s.boardings;
  return {
    runId,
    finishedAt,
    uncalibrated: result.uncalibrated,
    lines,
    stations,
    stops,
    appraisal: result.appraisal ?? null,
    sections,
    periodHours: result.period_hours,
    ...(result.zones.some((z) => z.user_benefit !== undefined)
      ? {
          zones: result.zones.flatMap((z) =>
            !z.lonlat
              ? []
              : [
                  {
                    id: z.id,
                    lonlat: z.lonlat,
                    people: z.people ?? 0,
                    benefit: z.user_benefit ?? 0,
                  },
                ],
          ),
        }
      : {}),
    departures: result.transit.lines.some((l) => l.patterns.some((p) => p.headway_s))
      ? lineDepartures(result.transit.lines, result.period_hours)
      : null,
  };
}

/** Purpose: a model value with the low and high of the formula estimate's spread around it. */
function spread(v: number, formula: Triple): Triple {
  const [lo, mid, hi] = formula;
  if (!(mid > 0)) return [v, v, v];
  return [v * (lo / mid), v, v * (hi / mid)];
}

/**
 * Purpose: the benefit estimate with the demand model's ridership: each line the run has gets the model's
 * weekday boardings as its medium value, with the low and high spread of the formula estimate, and a year's
 * boardings by the mode's weekday equivalents a year. Mode and total rows add up their lines; the boardings by
 * station are the model's. Lines the run does not have keep the formula's numbers.
 */
export function withDemandRidership(
  est: Estimate,
  r: DemandRidership,
  prefs: Record<string, number> | undefined,
): Estimate {
  const lineRows = est.rows.filter((row) => row.scope === "line" && r.lines[row.id] !== undefined);
  if (!lineRows.length) return est;
  const daily = new Map<string, Triple>();
  const annual = new Map<string, Triple>();
  for (const row of est.rows) {
    if (row.scope !== "line" || r.lines[row.id] === undefined) continue;
    const d = spread(r.lines[row.id]!, row.values.ridership_daily);
    const days = paramValue("benefit.ridership.days_per_year", row.mode ?? "*", prefs)[1];
    daily.set(row.id, d);
    annual.set(row.id, [d[0] * days, d[1] * days, d[2] * days]);
  }
  const lineOf = new Map(est.rows.filter((row) => row.scope === "line").map((row) => [row.id, row]));
  const sum = (
    ids: string[],
    m: Map<string, Triple>,
    key: "ridership_daily" | "ridership_annual",
  ): Triple => {
    const out: Triple = [0, 0, 0];
    for (const id of ids) {
      const t = m.get(id) ?? lineOf.get(id)?.values[key] ?? [0, 0, 0];
      out[0] += t[0];
      out[1] += t[1];
      out[2] += t[2];
    }
    return out;
  };
  const rows = est.rows.map((row) => {
    let ids: string[];
    if (row.scope === "line") ids = [row.id];
    else if (row.scope === "mode")
      ids = [...lineOf.values()].filter((l) => l.mode === row.mode).map((l) => l.id);
    else ids = [...lineOf.keys()];
    if (!ids.some((id) => daily.has(id))) return row;
    return {
      ...row,
      values: {
        ...row.values,
        ridership_daily: sum(ids, daily, "ridership_daily"),
        ridership_annual: sum(ids, annual, "ridership_annual"),
      },
    };
  });
  const when = r.finishedAt ? new Date(r.finishedAt).toLocaleDateString("en") : "";
  return {
    ...est,
    rows,
    stations: {
      ...est.stations,
      ...Object.fromEntries([...daily.keys()].map((id) => [id, r.stations[id] ?? {}])),
    },
    notes: [
      ...est.notes,
      {
        key: when
          ? r.uncalibrated
            ? "dem.note.runOfUncal"
            : "dem.note.runOf"
          : r.uncalibrated
            ? "dem.note.runUncal"
            : "dem.note.run",
        vars: { date: when },
      },
      ...(r.frequency
        ? [
            {
              key: "dem.note.frequency" as const,
              vars: { n: Object.keys(r.frequency).length, e: r.elasticity ?? 0 },
            },
          ]
        : []),
    ],
  };
}

/**
 * Purpose: weekday boardings at each stop name for the system test, from the demand model run: a stop's
 * boardings shared among the test's lines that call there.
 */
export function demandStopBoardings(
  names: readonly string[],
  r: DemandRidership,
  linesAt: (name: string) => number,
): Record<string, number> {
  const byName = new Map(Object.entries(r.stops).map(([k, v]) => [norm(k), v]));
  const out: Record<string, number> = {};
  for (const n of names) {
    const v = byName.get(norm(n));
    if (v !== undefined) out[n] = v / Math.max(1, linesAt(n));
  }
  return out;
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Purpose: the project's ridership from the demand model: the newer of the riders of the latest full simulation
 * and of the picked demand run, or the one there is; null without either. The server takes the same
 * (`ProjectRunsService.pickedDemandRun`). Pure.
 */
export function newerRidership(
  simulated: DemandRidership | null,
  picked: DemandRidership | null,
): DemandRidership | null {
  if (simulated && picked)
    return (picked.finishedAt ?? "") > (simulated.finishedAt ?? "") ? picked : simulated;
  return simulated ?? picked;
}
