/**
 * Signal priority in a road run's results (#283): the same run was done again without priority, so each line
 * with priority shows its circuit, time lost at lights and punctuality without and with it, and each light that
 * gave priority shows how often it was called, what it did, and the delay per car on each approach without and
 * with priority.
 */
import { Fragment } from "react";
import { useI18n } from "../../i18n/i18n";
import { withUnit } from "../../i18n/units";
import { num, td, th } from "../costs/CostTables";
import type { LonLat } from "../street-lines/types";
import { compass } from "./JunctionReport";
import type { PriorityResult } from "./types";

/** A column header of numbers. */
const thEnd = th.replace("text-left", "text-right");

/** Purpose: seconds as minutes and seconds, such as 3:05. */
function minSec(s: number): string {
  const r = Math.round(Math.abs(s));
  return `${s < 0 ? "−" : ""}${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`;
}

/** Purpose: "without → with", or a dash when either is missing. */
function pair(without: number | null | undefined, w: number | null | undefined, f: (x: number) => string) {
  return `${without == null ? "–" : f(without)} → ${w == null ? "–" : f(w)}`;
}

/** Purpose: the signal priority tables: lines, then the lights that gave priority. */
export function PriorityReport({
  priority,
  onShow,
}: {
  priority: PriorityResult;
  onShow?: (at: LonLat) => void;
}) {
  const { t } = useI18n();
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const secs = (x: number) => withUnit(x.toFixed(1), "s");
  return (
    <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="caps mb-1">{t("road.priority")}</h3>
      {priority.lines.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <caption className="caps text-start text-slate-500">{t("road.priority.lines")}</caption>
            <thead>
              <tr className="text-slate-500">
                <th scope="col" className={th}>
                  {t("road.priority.col.line")}
                </th>
                <th scope="col" className={thEnd}>
                  {t("road.priority.col.cycle")}
                </th>
                <th scope="col" className={thEnd}>
                  {t("road.priority.col.saved")}
                </th>
                <th scope="col" className={thEnd}>
                  {t("road.priority.col.signals")}
                </th>
                <th scope="col" className={thEnd}>
                  {t("road.priority.col.onTime")}
                </th>
              </tr>
            </thead>
            <tbody>
              {priority.lines.map((l) => {
                const saved =
                  l.run_cycle_s != null && l.without_run_cycle_s != null
                    ? l.without_run_cycle_s - l.run_cycle_s
                    : null;
                return (
                  <tr key={l.index} className="border-t border-slate-100">
                    <th scope="row" className={`${td} text-start font-normal`}>
                      <bdi>{l.name}</bdi>
                      <span className="block text-slate-500">{t(`road.priority.when.${l.when}`)}</span>
                    </th>
                    <td className={num}>{pair(l.without_run_cycle_s, l.run_cycle_s, minSec)}</td>
                    <td className={num}>{saved == null ? "–" : minSec(saved)}</td>
                    <td className={num}>{pair(l.without_lost_signals_s, l.lost_signals_s, minSec)}</td>
                    <td className={num}>{pair(l.without_punctuality, l.punctuality, pct)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {priority.junctions.length > 0 && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-xs">
            <caption className="caps text-start text-slate-500">{t("road.priority.junctions")}</caption>
            <thead>
              <tr className="text-slate-500">
                <th scope="col" className={th}>
                  {t("road.priority.col.junction")}
                </th>
                <th scope="col" className={thEnd}>
                  {t("road.priority.col.calls")}
                </th>
                <th scope="col" className={thEnd}>
                  {t("road.priority.col.extended")}
                </th>
                <th scope="col" className={thEnd}>
                  {t("road.priority.col.early")}
                </th>
                <th scope="col" className={thEnd}>
                  {t("road.priority.col.inserted")}
                </th>
                <th scope="col" className={th}>
                  {t("road.priority.col.approach")}
                </th>
                <th scope="col" className={thEnd}>
                  {t("road.priority.col.delay")}
                </th>
                <th scope="col" className={thEnd}>
                  {t("road.priority.col.change")}
                </th>
              </tr>
            </thead>
            <tbody>
              {priority.junctions.map((j) => {
                const span = Math.max(1, j.approaches.length);
                const name = <bdi>{j.name || t("road.junctions.unnamed")}</bdi>;
                const head = (
                  <>
                    <th scope="row" rowSpan={span} className={`${td} text-start font-normal`}>
                      {onShow ? (
                        <button
                          type="button"
                          className="text-start text-blue-700 underline"
                          onClick={() => onShow(j.lonlat)}
                        >
                          {name}
                        </button>
                      ) : (
                        name
                      )}
                    </th>
                    <td rowSpan={span} className={num}>
                      {j.calls}
                    </td>
                    <td rowSpan={span} className={num}>
                      {j.extended} · {secs(j.extended_s)}
                    </td>
                    <td rowSpan={span} className={num}>
                      {j.early}
                    </td>
                    <td rowSpan={span} className={num}>
                      {j.inserted}
                    </td>
                  </>
                );
                if (!j.approaches.length)
                  return (
                    <tr key={j.id} className="border-t border-slate-100">
                      {head}
                      <td className={td} />
                      <td className={num}>{pair(j.without_delay_s, j.delay_s, secs)}</td>
                      <td className={num}>
                        {j.without_delay_s == null ? "–" : secs(j.delay_s - j.without_delay_s)}
                      </td>
                    </tr>
                  );
                return (
                  <Fragment key={j.id}>
                    {j.approaches.map((a, n) => (
                      <tr key={n} className={n === 0 ? "border-t border-slate-100" : undefined}>
                        {n === 0 && head}
                        <td className={td}>
                          <bdi>{a.street}</bdi>
                          <span className="block text-slate-500">
                            {t(`road.junctions.from.${compass(a.from_deg)}`)}
                          </span>
                        </td>
                        <td className={num}>{pair(a.without_delay_s, a.delay_s, secs)}</td>
                        <td className={num}>
                          {a.without_delay_s == null ? "–" : secs(a.delay_s - a.without_delay_s)}
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-1 text-xs text-slate-500">{t("road.priority.note")}</p>
    </section>
  );
}
