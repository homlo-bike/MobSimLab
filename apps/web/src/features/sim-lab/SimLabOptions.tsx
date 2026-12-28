/** The Sim Lab Test tab's options: the whole system or one period, the checks, Run, and why a run cannot go. */
import { useId, type Dispatch, type SetStateAction } from "react";
import { useI18n } from "../../i18n/i18n";
import { clock } from "../journey-planner/format";
import { PERIODS } from "../capacity/loadPlans";
import type { SimulationsApi } from "./api";

export const CHECKS = ["max_capacity", "ridership", "street_peaks", "conflicts"] as const;
export type Check = (typeof CHECKS)[number];
const CHECK_LABEL = {
  max_capacity: "simlab.check.capacity",
  ridership: "simlab.check.ridership",
  street_peaks: "simlab.check.peaks",
  conflicts: "simlab.check.conflicts",
} as const satisfies Record<Check, string>;

/** Purpose: the options of a new simulation, with Run. */
export function SimLabOptions({
  api,
  canRun,
  scope,
  setScope,
  period,
  setPeriod,
  checks,
  setChecks,
  years,
  onOpenPreferences,
  hasLines,
  status,
  start,
  drawnErrors,
  cannotRun,
}: {
  api: SimulationsApi | null;
  canRun: boolean;
  scope: "full" | "period";
  setScope: (s: "full" | "period") => void;
  period: string;
  setPeriod: (p: string) => void;
  checks: Record<Check, boolean>;
  setChecks: Dispatch<SetStateAction<Record<Check, boolean>>>;
  /** The simulation years. */
  years: { first: number; last: number };
  onOpenPreferences?: () => void;
  hasLines: boolean;
  /** What a run being built or sent is doing; null when none is. */
  status: string | null;
  start: () => Promise<void>;
  drawnErrors: readonly string[];
  cannotRun: readonly string[];
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <>
      <p className="text-sm text-slate-600">{t("simlab.intro")}</p>
      <div className="seg" role="radiogroup" aria-label={t("sim.test")}>
        {(["full", "period"] as const).map((s) => (
          <button key={s} type="button" role="radio" aria-checked={scope === s} onClick={() => setScope(s)}>
            {t(s === "full" ? "simlab.full" : "simlab.period")}
          </button>
        ))}
      </div>
      {scope === "full" ? (
        <p className="text-sm">
          {t("calrun.years", { first: years.first, last: years.last })}{" "}
          {onOpenPreferences && (
            <button type="button" className="min-h-10 text-blue-700 underline" onClick={onOpenPreferences}>
              {t("calrun.change")}
            </button>
          )}
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("simlab.period")}>
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              className="chip"
              aria-checked={period === p.id}
              onClick={() => setPeriod(p.id)}
            >
              {t(`capacity.period.${p.id}`)}
              <span className="text-xs font-normal text-slate-500">
                {clock(p.from)}–{clock(p.to)}
              </span>
            </button>
          ))}
        </div>
      )}
      <fieldset className="space-y-1">
        <legend className="sr-only">{t("simlab.run")}</legend>
        {CHECKS.map((c) => (
          <label key={c} className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={checks[c]}
              onChange={(e) => setChecks((x) => ({ ...x, [c]: e.target.checked }))}
            />
            {t(CHECK_LABEL[c])}
          </label>
        ))}
      </fieldset>
      {api && canRun && (
        <div className="space-y-1">
          <button
            type="button"
            className="btn btn-pri min-h-11 w-full"
            disabled={!hasLines || status !== null}
            aria-describedby={hasLines ? undefined : `${id}-why`}
            onClick={() => void start()}
          >
            {t("simlab.run")}
          </button>
          {!hasLines && (
            <p id={`${id}-why`} className="text-xs text-slate-600">
              {t("simlab.noLines")}
            </p>
          )}
        </div>
      )}
      {api && !canRun && <p className="text-sm text-slate-600">{t("calrun.viewer")}</p>}
      {drawnErrors.length > 0 && (
        <ul data-testid="drawn-errors" className="list-disc ps-5 text-sm text-red-800">
          {drawnErrors.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      {cannotRun.length > 0 && (
        <ul data-testid="cannot-run" className="list-disc ps-5 text-sm text-amber-900">
          {cannotRun.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </>
  );
}
