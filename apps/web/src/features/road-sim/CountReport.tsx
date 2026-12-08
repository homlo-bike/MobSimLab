/**
 * How well a road run met the traffic counts (#286): the background cars came from a car matrix fitted to the
 * counts with SUMO's routeSampler; each count shows the cars an hour counted and in the run, and their GEH
 * (UK DMRB TAG Unit M3.1), worst first.
 */
import { useI18n } from "../../i18n/i18n";
import { num, td, th } from "../costs/CostTables";
import { clock } from "../journey-planner/format";
import type { LonLat } from "../street-lines/types";
import { compass } from "../traffic-counts/CountPanel";
import type { CountFit, RoadTraffic } from "./types";

const thEnd = th.replace("text-left", "text-right");

/** Purpose: the counts against the run, worst first, with the share met. */
export function CountReport({
  fit,
  traffic,
  onShow,
}: {
  fit: CountFit;
  traffic?: RoadTraffic | null;
  onShow?: (at: LonLat) => void;
}) {
  const { t } = useI18n();
  const rows = [...fit.counts].sort((a, b) => (b.geh ?? -1) - (a.geh ?? -1));
  const missing = fit.counts.filter((c) => c.geh === null).length;
  return (
    <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="caps mb-1">{t("road.counts")}</h3>
      <p className="mb-1 text-xs text-slate-600">
        {fit.share_ok === null
          ? t("road.counts.noneFound")
          : t("road.counts.summary", { share: Math.round(fit.share_ok * 100), geh: fit.geh_ok })}
        {traffic?.matrix_cars !== undefined &&
          ` ${t("road.counts.cars", { matrix: traffic.matrix_cars, cars: traffic.cars })}`}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-slate-500">
              <th scope="col" className={th}>
                {t("road.counts.col.place")}
              </th>
              <th scope="col" className={th}>
                {t("road.counts.col.window")}
              </th>
              <th scope="col" className={thEnd}>
                {t("road.counts.col.counted")}
              </th>
              <th scope="col" className={thEnd}>
                {t("road.counts.col.run")}
              </th>
              <th scope="col" className={thEnd}>
                GEH
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className="border-t border-slate-100">
                <th scope="row" className={`${td} text-start font-normal`}>
                  <button
                    type="button"
                    className="text-start underline-offset-2 hover:underline"
                    onClick={() => onShow?.(c.lonlat)}
                  >
                    <bdi>{c.name || t(c.kind === "junction" ? "count.junction" : "count.street")}</bdi>
                  </button>
                  {c.towards_deg !== null && (
                    <span className="block text-slate-500">
                      {t(`count.towards.${compass(c.towards_deg)}`)}
                    </span>
                  )}
                </th>
                <td className={td}>
                  {clock(c.from_s)}–{c.to_s >= 86_400 ? "24:00" : clock(c.to_s)}
                </td>
                <td className={num}>{Math.round(c.counted_h)}</td>
                <td className={num}>{c.modelled_h === null ? "–" : Math.round(c.modelled_h)}</td>
                <td className={`${num} ${c.geh !== null && c.geh >= fit.geh_ok ? "text-amber-800" : ""}`}>
                  {c.geh === null ? t("road.counts.notFound") : c.geh.toFixed(1)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {missing > 0 && (
        <p className="mt-1 text-xs text-amber-800">{t("road.counts.missing", { count: missing })}</p>
      )}
      <p className="mt-1 text-xs text-slate-500">{t("road.counts.note")}</p>
    </section>
  );
}
