/**
 * The fit report (batch 8): how well a full simulation's demand model matches what was observed. It compares the
 * run's weekday boardings with the boardings counted per line or stop (Tables → Demand, observed data) and the
 * boardings typed per station (Tables, benefits), and its mode shares and mean car trip with the observed ones.
 * Counts are matched as the worker's calibration matches them (`worker/src/mobsim_worker/demand/calibrate.py`): a
 * line by id, else by name; a stop by id, else every stop of that name. Each matched count gets the GEH statistic
 * of the two weekday figures spread over `demand.calibration.geh_hours` hours (GEH is meant for hourly flows), and
 * each set of counts the share with GEH under 5, the %RMSE and R² (the squared correlation of modelled and
 * observed).
 */
import type { DemandResult, Mode } from "../demand/api";
import { MODES } from "../demand/api";

/** A count or station boardings the planner observed, and the run's for it. */
export interface FitRow {
  kind: "line" | "stop";
  /** The line's or stop's id or name, as it was observed. */
  id: string;
  observed: number;
  /** The run's weekday boardings; null when the run has no such line or stop. */
  modelled: number | null;
  geh: number | null;
}

/** How a set of counts fits: how many the run has, and the usual measures over those. */
export interface FitStats {
  rows: FitRow[];
  matched: number;
  /** Share of the matched counts with GEH under 5; null without any. */
  geh_under_5_share: number | null;
  /** Root mean square error as a percentage of the mean observed value; null without any. */
  rmse_pct: number | null;
  /** Squared correlation of modelled and observed; null with fewer than 2 or without spread. */
  r2: number | null;
}

export interface FitReport {
  /** Whether a full simulation's riders were there to compare (else every modelled value is null). */
  has_run: boolean;
  geh_hours: number;
  /** Weekday boardings counted per line or stop (the demand model's observed data). */
  counts: FitStats;
  /** Weekday boardings typed per station or stop (all lines together). */
  stations: FitStats;
  mode_shares: Record<Mode, { observed: number | null; modelled: number | null }>;
  mean_car_km: { observed: number | null; modelled: number | null };
  notes: string[];
}

/** What the planner observed, as the demand drawing keeps it (mode shares in %). */
export interface ObservedData {
  shares?: Partial<Record<string, number>>;
  meanCarKm?: number | null;
  counts?: { kind: "line" | "stop"; id: string; value: number }[];
}

const norm = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean).join(" ");
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/** Purpose: the GEH statistic of two hourly flows. */
export function geh(modelled: number, observed: number): number {
  const s = modelled + observed;
  return s > 0 ? Math.sqrt((2 * (modelled - observed) ** 2) / s) : 0;
}

/** Purpose: the run's weekday boardings of a counted line or stop, matched as the calibration matches them. */
export function modelledCount(result: DemandResult, kind: "line" | "stop", id: string): number | null {
  const t = result.transit;
  const key = norm(id);
  if (kind === "line") {
    const byId = t.lines.filter((l) => l.id === id);
    const hits = byId.length ? byId : t.lines.filter((l) => norm(l.name) === key);
    if (!hits.length) return null;
    return hits.reduce(
      (s, l) => s + l.patterns.reduce((p, x) => p + (x.boardings.day ?? []).reduce((a, b) => a + b, 0), 0),
      0,
    );
  }
  // Own keys only: a name such as "constructor" is not one of the object's stops.
  if (Object.hasOwn(t.stops, id)) return t.stops[id]!.boardings;
  const named = Object.values(t.stops).filter((s) => norm(s.name) === key);
  return named.length ? named.reduce((s, x) => s + x.boardings, 0) : null;
}

/** Purpose: the measures of a set of observed counts against the run (none matched without a run). */
export function fitStats(
  observed: { kind: "line" | "stop"; id: string; value: number }[],
  result: DemandResult | null,
  hours: number,
): FitStats {
  const h = Math.max(hours, 1e-6);
  const rows: FitRow[] = observed.map((c) => {
    const m = result ? modelledCount(result, c.kind, c.id) : null;
    return {
      kind: c.kind,
      id: c.id,
      observed: c.value,
      modelled: m === null ? null : round(m, 1),
      geh: m === null ? null : round(geh(m / h, c.value / h), 2),
    };
  });
  const pairs = rows.filter((r) => r.modelled !== null) as (FitRow & { modelled: number; geh: number })[];
  const n = pairs.length;
  if (!n) return { rows, matched: 0, geh_under_5_share: null, rmse_pct: null, r2: null };
  const meanObs = pairs.reduce((s, r) => s + r.observed, 0) / n;
  const sq = pairs.reduce((s, r) => s + (r.modelled - r.observed) ** 2, 0);
  return {
    rows,
    matched: n,
    geh_under_5_share: round(pairs.filter((r) => r.geh < 5).length / n, 3),
    rmse_pct: meanObs > 0 ? round((Math.sqrt(sq / n) / meanObs) * 100, 1) : null,
    r2: r2(pairs.map((r) => [r.modelled, r.observed])),
  };
}

/** Purpose: the squared correlation of the pairs; null with fewer than 2 or when one side does not vary. */
export function r2(pairs: [number, number][]): number | null {
  const n = pairs.length;
  if (n < 2) return null;
  const mx = pairs.reduce((s, [x]) => s + x, 0) / n;
  const my = pairs.reduce((s, [, y]) => s + y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const [x, y] of pairs) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
  }
  if (sxx <= 0 || syy <= 0) return null;
  return round((sxy * sxy) / (sxx * syy), 3);
}

/**
 * Purpose: the observed mode shares as the calibration reads them: scaled to add up to 1, a mode left out counting
 * as 0. Null when none is given or they add up to 0.
 */
export function observedShares(shares: ObservedData["shares"]): Record<Mode, number> | null {
  const vals = MODES.map((m) => {
    const v = shares?.[m];
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
  });
  const given = MODES.some((m) => typeof shares?.[m] === "number");
  const total = vals.reduce((a, b) => a + b, 0);
  if (!given || total <= 0) return null;
  return Object.fromEntries(MODES.map((m, i) => [m, vals[i]! / total])) as Record<Mode, number>;
}

/**
 * Purpose: the fit report of a run's riders against what the planner observed.
 * Inputs: the full simulation's demand result (null before one has run), the demand drawing's observed data, the
 * boardings typed per station (by name) and the hours a weekday count is spread over for GEH.
 */
export function fitReport(
  result: DemandResult | null,
  observed: ObservedData | null | undefined,
  stationBoardings: Record<string, number> | null | undefined,
  gehHours: number,
): FitReport {
  const notes: string[] = [];
  const counts = (observed?.counts ?? []).filter((c) => Number.isFinite(c.value));
  const stations = Object.entries(stationBoardings ?? {})
    .filter(([, v]) => Number.isFinite(v))
    .map(([id, value]) => ({ kind: "stop" as const, id, value }));
  if (!result) notes.push("no full simulation with riders yet: run one with Ridership in Sim Lab to compare");
  if (!counts.length && !stations.length && observed?.shares === undefined && observed?.meanCarKm == null)
    notes.push("nothing observed yet: add counts in Tables, Demand, or boardings per station");
  const trips = result ? Math.max(result.totals.trips, 1e-9) : 0;
  const typed = observedShares(observed?.shares);
  const shares = Object.fromEntries(
    MODES.map((m) => {
      return [
        m,
        {
          observed: typed ? round(typed[m], 4) : null,
          modelled: result ? round((result.totals.by_mode[m] ?? 0) / trips, 4) : null,
        },
      ];
    }),
  ) as FitReport["mode_shares"];
  return {
    has_run: !!result,
    geh_hours: gehHours,
    counts: fitStats(counts, result, gehHours),
    stations: fitStats(stations, result, gehHours),
    mode_shares: shares,
    mean_car_km: {
      observed: observed?.meanCarKm && observed.meanCarKm > 0 ? observed.meanCarKm : null,
      modelled: result?.totals.car_km ?? null,
    },
    notes,
  };
}
