import { useI18n } from "../../i18n/i18n";
import { clock, duration, minutes } from "./format";
import { projectServiceDay } from "./network";
import { ProfileChart } from "./ProfileChart";
import type { ProfilePoint } from "./types";

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

interface Props {
  profile: ProfilePoint[];
  /** The chosen time, marked on the chart. */
  time: number | null;
  stepMin: number;
  setStepMin: (min: number) => void;
  showTable: boolean;
  setShowTable: (show: boolean) => void;
  /** A time picked on the chart. */
  onSelect: (time: number) => void;
}

/** Purpose: the journey time through the day: fastest, median and slowest, the chart and its table. */
export function JourneyDayProfile({
  profile,
  time,
  stepMin,
  setStepMin,
  showTable,
  setShowTable,
  onSelect,
}: Props) {
  const { t } = useI18n();
  const totals = profile.flatMap((p) => (p.journey ? [p.journey.total_s] : []));
  return (
    <section aria-label={t("jp.throughDay")} className="flex flex-col gap-2 border-t border-slate-200 pt-3">
      <div className="flex items-baseline gap-2">
        <h3 className="text-[13px] font-semibold">{t("jp.throughDay")}</h3>
        {totals.length > 0 && (
          <span className="text-xs text-slate-600">
            {t("jp.stats", {
              fast: minutes(Math.min(...totals)),
              median: minutes(median(totals)),
              slow: minutes(Math.max(...totals)),
            })}
          </span>
        )}
      </div>
      <p className="text-xs text-slate-600">{t("jp.chartNote")}</p>
      <ProfileChart points={profile} selected={time} peaks={projectServiceDay().peaks} onSelect={onSelect} />
      <div className="flex items-center gap-3 text-xs text-slate-600">
        <button type="button" className="underline" onClick={() => setShowTable(!showTable)}>
          {t(showTable ? "jp.hideTable" : "jp.showTable")}
        </button>
        <label className="ms-auto">
          {t("jp.every")}{" "}
          <select
            aria-label={t("jp.profileStep")}
            value={stepMin}
            onChange={(e) => setStepMin(Number(e.target.value))}
            className="rounded border border-slate-300"
          >
            {[5, 10, 15, 30, 60].map((s) => (
              <option key={s} value={s}>
                {t("jp.min", { n: s })}
              </option>
            ))}
          </select>
        </label>
      </div>
      {showTable && (
        <table className="w-full text-xs tabular-nums">
          <thead>
            <tr className="text-start text-slate-600">
              <th>{t("jp.time")}</th>
              <th>{t("jp.th.total")}</th>
              <th>{t("jp.part.walkShort")}</th>
              <th>{t("jp.part.waitShort")}</th>
              <th>{t("jp.part.onBoard")}</th>
              <th>{t("jp.th.change")}</th>
              <th>{t("jp.th.changes")}</th>
            </tr>
          </thead>
          <tbody>
            {profile.map((p) => (
              <tr key={p.time_s}>
                <td>{clock(p.time_s)}</td>
                {p.journey ? (
                  <>
                    <td>{duration(p.journey.total_s)}</td>
                    <td>{duration(p.journey.breakdown.walk_s)}</td>
                    <td>{duration(p.journey.breakdown.wait_s + p.journey.breakdown.early_arrival_s)}</td>
                    <td>{duration(p.journey.breakdown.in_vehicle_s)}</td>
                    <td>
                      {duration(p.journey.breakdown.transfer_walk_s + p.journey.breakdown.transfer_wait_s)}
                    </td>
                    <td>{p.journey.transfers}</td>
                  </>
                ) : (
                  <td colSpan={6}>{t("jp.noJourney")}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
