/**
 * The fit report in the Tables tab (batch 8): how well the shown scenario's full simulation matches what the
 * planner observed (`report.ts`), with the two places to say what was observed: a CSV of weekday boardings
 * counted per line or stop (the demand drawing's observed counts, which runs also calibrate to) and the
 * boardings typed per stop (the benefit drawing's, which the Tables tab uses in place of its estimate).
 */
import { useMemo, useState } from "react";
import { formatDecimal, formatInt, tNow, useI18n } from "../../i18n/i18n";
import type { PreferencesDoc } from "../../workspace/preferences";
import { BoardingsEditor } from "../capacity/SystemResults";
import type { Boardings } from "../capacity/ridership";
import { card, num, td, th } from "../costs/CostTables";
import type { DemandResult } from "../demand/api";
import { MODES } from "../demand/api";
import { MAX_COUNTS, parseCountsCsv } from "../demand/Calibration";
import { demandValue } from "../demand/params";
import type { DemandDoc } from "../demand/zones";
import type { Timetable } from "../journey-planner/types";
import { type FitStats, fitReport } from "./report";

/** Purpose: a share (0–1) as a whole percentage, or a dash. */
function pct(v: number | null): string {
  return v === null ? "–" : `${formatInt(Math.round(v * 100))}%`;
}

/** Purpose: a figure with up to `digits` decimals, or a dash. */
function figure(v: number | null, digits = 0): string {
  return v === null || !Number.isFinite(v)
    ? "–"
    : digits
      ? formatDecimal(v, digits)
      : formatInt(Math.round(v));
}

/** Purpose: a distance in km with one decimal, or a dash. */
function km(v: number | null): string {
  return v === null || !Number.isFinite(v) ? "–" : `${formatDecimal(v, 1)} km`;
}

/**
 * Purpose: the stop names the planner can type boardings for: the network's, the run's and those already
 * typed (so boardings of a stop since removed can still be cleared), sorted.
 */
function stopNames(
  timetable: Timetable | null,
  result: DemandResult | null,
  typed: Boardings | undefined,
): string[] {
  const names = new Set<string>(Object.keys(typed ?? {}));
  for (const s of timetable?.stops ?? []) if (s.stop_name) names.add(s.stop_name);
  for (const s of Object.values(result?.transit.stops ?? {})) if (s.name) names.add(s.name);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** Purpose: the run's weekday boardings per stop name, all lines together (empty without a run). */
function boardingsByName(result: DemandResult | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of Object.values(result?.transit.stops ?? {})) out[s.name] = (out[s.name] ?? 0) + s.boardings;
  return out;
}

/** Purpose: one set of observations compared: its measures, and each row behind a disclosure. */
function FitRows({
  stats,
  label,
  rowsKey,
  hasRun,
}: {
  stats: FitStats;
  label: string;
  rowsKey: "fit.rows" | "fit.rowsTyped";
  hasRun: boolean;
}) {
  const { t } = useI18n();
  if (!stats.rows.length) return null;
  // The worst matches first, and those the run lacks after them, so what needs a look is on top.
  const rows = [...stats.rows].sort((a, b) => (b.geh ?? -1) - (a.geh ?? -1));
  return (
    <details className="mt-3">
      <summary className="cursor-pointer text-sm font-medium">
        {label} · {t(rowsKey, { n: stats.rows.length })}
      </summary>
      <div className="mt-2 max-h-96 overflow-auto">
        <table className="min-w-full text-sm" aria-label={label}>
          <thead>
            <tr className="border-b border-slate-200">
              <th className={th}>{t("fit.col.item")}</th>
              <th className={`${th} text-right`}>{t("fit.col.observed")}</th>
              <th className={`${th} text-right`}>{t("fit.col.modelled")}</th>
              <th className={`${th} text-right`}>{t("fit.col.gehValue")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.kind}:${r.id}:${i}`} className="border-b border-slate-100">
                <td className={td}>
                  <span className="bidi-name">{r.id}</span>
                  <span className="block text-xs text-slate-600">{t(`fit.kind.${r.kind}`)}</span>
                </td>
                <td className={num}>{figure(r.observed)}</td>
                <td className={num}>
                  {r.modelled === null && hasRun ? t("fit.notInRun") : figure(r.modelled)}
                </td>
                <td
                  className={`${num} ${r.geh !== null && r.geh >= 5 ? "font-semibold text-amber-800" : ""}`}
                >
                  {figure(r.geh, 1)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/**
 * Purpose: the Tables tab's fit report: the measures for the observed counts and the typed boardings, each
 * count and stop, the mode shares and the mean car trip when observed, and where to add what was observed.
 * Inputs: the shown scenario's full simulation (null before one), the demand and benefit drawings' observed
 * data, the preferences (GEH hours), the network (stop names) and where to save (absent when read-only).
 */
export function FitSection({
  simulated,
  demand,
  boardings,
  preferences,
  timetable,
  onDemand,
  onBoardings,
}: {
  simulated: { finishedAt: string | null; result: DemandResult } | null | undefined;
  demand: DemandDoc | null | undefined;
  boardings: Boardings | undefined;
  preferences: PreferencesDoc | null | undefined;
  timetable: Timetable | null;
  onDemand?: (doc: DemandDoc) => void;
  onBoardings?: (b: Boardings) => void;
}) {
  const { t } = useI18n();
  const [notes, setNotes] = useState<string[]>([]);
  const result = simulated?.result ?? null;
  const hours = demandValue("demand.calibration.geh_hours", preferences);
  const report = useMemo(
    () => fitReport(result, demand?.observed ?? null, boardings ?? null, hours),
    [result, demand?.observed, boardings, hours],
  );
  const names = useMemo(() => stopNames(timetable, result, boardings), [timetable, result, boardings]);
  const estimate = useMemo(() => boardingsByName(result), [result]);
  const counts = demand?.observed?.counts ?? [];
  const sets = [
    { stats: report.counts, label: t("fit.counts"), rowsKey: "fit.rows" as const },
    { stats: report.stations, label: t("fit.stations"), rowsKey: "fit.rowsTyped" as const },
  ].filter((s) => s.stats.rows.length > 0);
  const sharesObserved = MODES.some((m) => report.mode_shares[m].observed !== null);
  const carObserved = report.mean_car_km.observed !== null;
  const nothing = !sets.length && !sharesObserved && !carObserved;

  const saveCounts = (next: DemandDoc["observed"]) =>
    onDemand?.({ ...(demand ?? { source: "auto" }), observed: next });
  const upload = async (f: File) => {
    let text = "";
    try {
      text = typeof f.text === "function" ? await f.text() : await new Response(f).text();
    } catch {
      // An unreadable file reads as an empty one: "0 counts read", and nothing saved.
    }
    const r = parseCountsCsv(text);
    if (r.counts.length) saveCounts({ ...(demand?.observed ?? {}), counts: r.counts.slice(0, MAX_COUNTS) });
    setNotes([tNow("dem.countsRead", { count: r.counts.length, file: f.name }), ...r.errors]);
  };

  return (
    <div className={card} aria-labelledby="fit-title" role="region">
      <h3 id="fit-title" className="caps m-0">
        {t("fit.title")}
      </h3>
      <p className="mt-2 text-sm text-slate-600">{t("fit.intro", { hours: figure(hours, 1) })}</p>
      {!report.has_run && <p className="mt-2 text-sm text-amber-800">{t("fit.noRun")}</p>}
      {nothing && <p className="mt-2 text-sm text-slate-600">{t("fit.nothing")}</p>}
      {sets.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={th}>{t("fit.col.set")}</th>
                <th className={`${th} text-right`}>{t("fit.col.compared")}</th>
                <th className={`${th} text-right`}>{t("fit.col.geh")}</th>
                <th className={`${th} text-right`}>{t("fit.col.rmse")}</th>
                <th className={`${th} text-right`}>{t("fit.col.r2")}</th>
              </tr>
            </thead>
            <tbody>
              {sets.map((s) => (
                <tr key={s.rowsKey} className="border-b border-slate-100">
                  <th scope="row" className={`${td} text-left font-normal`}>
                    {s.label}
                  </th>
                  <td className={num}>
                    {t("fit.matched", { matched: s.stats.matched, total: s.stats.rows.length })}
                  </td>
                  <td className={num}>{pct(s.stats.geh_under_5_share)}</td>
                  <td className={num}>
                    {s.stats.rmse_pct === null ? "–" : `${figure(s.stats.rmse_pct, 1)}%`}
                  </td>
                  <td className={num}>{figure(s.stats.r2, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {sets.map((s) => (
        <FitRows
          key={s.rowsKey}
          stats={s.stats}
          label={s.label}
          rowsKey={s.rowsKey}
          hasRun={report.has_run}
        />
      ))}
      {(sharesObserved || carObserved) && (
        <div className="mt-4 overflow-x-auto">
          <table className="min-w-full text-sm" aria-label={t("fit.shares")}>
            <thead>
              <tr className="border-b border-slate-200">
                <th className={th}>{t("fit.col.mode")}</th>
                <th className={`${th} text-right`}>{t("fit.col.observed")}</th>
                <th className={`${th} text-right`}>{t("fit.col.modelled")}</th>
              </tr>
            </thead>
            <tbody>
              {sharesObserved &&
                MODES.map((m) => (
                  <tr key={m} className="border-b border-slate-100">
                    <th scope="row" className={`${td} text-left font-normal`}>
                      {t(`fit.mode.${m}`)}
                    </th>
                    <td className={num}>{pct(report.mode_shares[m].observed)}</td>
                    <td className={num}>{pct(report.mode_shares[m].modelled)}</td>
                  </tr>
                ))}
              {carObserved && (
                <tr className="border-b border-slate-100">
                  <th scope="row" className={`${td} text-left font-normal`}>
                    {t("fit.carKm")}
                  </th>
                  <td className={num}>{km(report.mean_car_km.observed)}</td>
                  <td className={num}>{km(report.mean_car_km.modelled)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {onDemand && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-2">
            <label className="btn min-h-11 cursor-pointer outline-offset-2 outline-blue-700 has-[input:focus-visible]:outline-2">
              {t("fit.upload")}
              <input
                type="file"
                accept=".csv,text/csv,text/plain"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void upload(f);
                }}
              />
            </label>
            {counts.length > 0 && (
              <button
                type="button"
                className="btn min-h-11"
                onClick={() => {
                  saveCounts({ ...(demand?.observed ?? {}), counts: [] });
                  setNotes([]);
                }}
              >
                {t("fit.remove")}
              </button>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-600">{t("fit.uploadHelp")}</p>
          <div role="status" className="mt-1 text-xs text-slate-700">
            {notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </div>
        </div>
      )}
      <div className="mt-4">
        <BoardingsEditor
          names={names}
          estimate={estimate}
          own={boardings ?? {}}
          onOwn={onBoardings ?? null}
        />
      </div>
    </div>
  );
}
