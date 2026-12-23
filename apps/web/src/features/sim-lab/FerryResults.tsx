import { useI18n } from "../../i18n/i18n";
import { pct, perHour, secs } from "../capacity/capacityText";
import { Metric } from "../capacity/SystemResults";
import type { FerryLineResult, FerryResult } from "./ferries";

const mins = (s: number) => (s / 60).toFixed(s < 600 ? 1 : 0);
/** A count per run, whole when it is. */
const perRun = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

/** Purpose: what a simulation's ferry step found: one card per ferry line, and how the lines were run. */
export function FerryResults({ result }: { result: FerryResult }) {
  const { t } = useI18n();
  const first = result.lines[0];
  return (
    <div className="space-y-3" data-testid="ferry-result">
      {result.lines.map((l) => (
        <FerryCard key={l.id} line={l} />
      ))}
      {first && (
        <p className="text-xs text-slate-500">
          {t("simlab.ferry.method", { runs: first.runs, late: secs(result.late_threshold_s, t) })}
        </p>
      )}
    </div>
  );
}

/** Purpose: a ferry line's run: on time, round trip, vessels, and the vessels kept waiting for a berth. */
function FerryCard({ line: l }: { line: FerryLineResult }) {
  const { t } = useI18n();
  const ok = l.recovers;
  const tone = ok
    ? "bg-emerald-100 text-emerald-900 border-emerald-300"
    : "bg-orange-100 text-orange-900 border-orange-300";
  const waits = l.berths.filter((b) => b.holds > 0);
  return (
    <article
      aria-label={t("capacity.line", { name: l.name })}
      className="rounded-xl border border-slate-200 bg-white p-3.5"
    >
      <header className="flex items-center justify-between gap-2">
        <h4 className="font-semibold">
          {l.name}{" "}
          <span className="text-sm font-normal text-slate-500">
            {t("capacity.every", { n: mins(l.headway_s) })} ·{" "}
            {t("capacity.street.perHour", { n: perHour(l.per_hour) })}
          </span>
        </h4>
        <span className={`tag border ${tone}`}>
          {ok ? t("capacity.street.keepsTime") : t("capacity.verdict.delays_pile_up.title")}
        </span>
      </header>
      <dl className="mt-2.5 grid grid-cols-2 gap-1.5">
        <Metric
          label={t("capacity.onTime")}
          value={pct(l.punctuality)}
          hint={t("capacity.street.onTimeHint", { mean: mins(l.mean_delay_s), p95: mins(l.p95_delay_s) })}
        />
        <Metric
          label={t("simlab.ferry.roundTrip")}
          value={t("capacity.minutes", { n: mins(l.cycle_s) })}
          hint={t("simlab.ferry.trips", { n: l.trips })}
        />
        <Metric
          label={t("simlab.ferry.vessels")}
          value={String(l.vessels)}
          hint={t("capacity.every", { n: mins(l.headway_s) })}
        />
        <Metric
          label={t("simlab.ferry.berthWaits")}
          value={perRun(l.holds)}
          hint={t("simlab.ferry.berthWaitsHint", { min: mins(l.held_s) })}
        />
      </dl>
      {waits.length > 0 && (
        <ul className="mt-2 list-disc ps-5 text-xs text-amber-900">
          {waits.map((b) => (
            <li key={b.pier}>
              {t("simlab.ferry.pierWaits", {
                pier: b.name,
                waits: perRun(b.holds),
                berths: b.berths,
                min: mins(b.held_s),
              })}
            </li>
          ))}
        </ul>
      )}
      {!ok && (
        <p className="mt-2 text-xs text-slate-600">
          {t("simlab.ferry.left", { min: mins(l.residual_delay_s) })}
        </p>
      )}
    </article>
  );
}
