/**
 * A corridor's signal plan in a road run's results (#282): the same run was done again without the plan, so
 * each line shows its time through the corridor each way without and with it, each junction the delay per car
 * on the corridor street and on the cross streets without and with it, and the time-space diagram shows the
 * plan's greens with the line vehicles' paths.
 */
import { useMemo, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { withUnit } from "../../i18n/units";
import { num, td, th } from "../costs/CostTables";
import { CorridorDiagram, type DiagramPath, type DiagramRow } from "../signal-plan/CorridorDiagram";
import type { LonLat } from "../street-lines/types";
import { clock } from "../journey-planner/format";
import type { CorridorResult, RoadLineResult } from "./types";

const thEnd = th.replace("text-left", "text-right");

/** Purpose: seconds as minutes and seconds, such as 3:05. */
function minSec(s: number): string {
  const r = Math.round(Math.abs(s));
  return `${s < 0 ? "−" : ""}${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`;
}

/** Purpose: "without → with", or a dash where either is missing. */
function pair(without: number | null | undefined, w: number | null | undefined, f: (x: number) => string) {
  return `${without == null ? "–" : f(without)} → ${w == null ? "–" : f(w)}`;
}

/** Length of the time shown in the diagram, s. */
const SPAN_S = 600;

/** Purpose: one corridor's results: lines, junctions and the diagram. */
export function CorridorReport({
  corridor: c,
  lines,
  onShow,
}: {
  corridor: CorridorResult;
  lines: readonly Pick<RoadLineResult, "index" | "color">[];
  onShow?: (at: LonLat) => void;
}) {
  const { t } = useI18n();
  const unnamed = t("road.junctions.unnamed");
  const first = c.junctions[0]?.name || unnamed;
  const last = c.junctions.at(-1)?.name || unnamed;
  const secs = (x: number) => withUnit(x.toFixed(1), "s");
  const colour = useMemo(() => new Map(lines.map((l) => [l.index, l.color])), [lines]);
  const [lo, hi] = useMemo(() => {
    const ts = c.paths.flatMap((p) => p.points.map((q) => q[0]));
    return ts.length ? [Math.min(...ts), Math.max(...ts)] : [0, 0];
  }, [c.paths]);
  const [from, setFrom] = useState<number | null>(null);
  const start = from ?? lo;
  const rows: DiagramRow[] = c.junctions.map((j) => ({
    name: j.name || unnamed,
    at_m: j.at_m,
    greens: j.windows.map(([a, b]) => [j.offset_s + a, j.offset_s + b] as const),
  }));
  const paths: DiagramPath[] = c.paths.map((p) => ({
    color: colour.get(p.line) ?? "#334155",
    points: p.points,
  }));
  return (
    <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="caps mb-1">{t("road.corridor", { name: c.name })}</h3>
      <p className="mb-1 text-xs text-slate-600">
        {t("road.corridor.summary", {
          cycle: withUnit(String(Math.round(c.cycle_s)), "s"),
          km: (c.length_m / 1000).toFixed(2),
        })}
      </p>
      {c.lines.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <caption className="caps text-start text-slate-500">{t("road.corridor.lines")}</caption>
            <thead>
              <tr className="text-slate-500">
                <th scope="col" className={th}>
                  {t("road.priority.col.line")}
                </th>
                <th scope="col" className={th}>
                  {t("road.corridor.col.towards")}
                </th>
                <th scope="col" className={thEnd}>
                  {t("road.corridor.col.time")}
                </th>
                <th scope="col" className={thEnd}>
                  {t("road.priority.col.saved")}
                </th>
              </tr>
            </thead>
            <tbody>
              {c.lines.map((l) => (
                <tr key={`${l.index}-${l.dir}`} className="border-t border-slate-100">
                  <th scope="row" className={`${td} text-start font-normal`}>
                    <bdi>{l.name}</bdi>
                  </th>
                  <td className={td}>
                    <bdi>{l.dir === "a" ? last : first}</bdi>
                  </td>
                  <td className={num}>{pair(l.without_time_s, l.time_s, minSec)}</td>
                  <td className={num}>
                    {l.without_time_s == null ? "–" : minSec(l.without_time_s - l.time_s)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-xs">
          <caption className="caps text-start text-slate-500">{t("road.corridor.junctions")}</caption>
          <thead>
            <tr className="text-slate-500">
              <th scope="col" className={th}>
                {t("road.priority.col.junction")}
              </th>
              <th scope="col" className={thEnd}>
                {t("road.corridor.col.greens")}
              </th>
              <th scope="col" className={thEnd}>
                {t("road.corridor.col.offset")}
              </th>
              <th scope="col" className={thEnd}>
                {t("road.corridor.col.main")}
              </th>
              <th scope="col" className={thEnd}>
                {t("road.corridor.col.cross")}
              </th>
            </tr>
          </thead>
          <tbody>
            {c.junctions.map((j, i) => {
              const name = <bdi>{j.name || unnamed}</bdi>;
              return (
                <tr key={i} className="border-t border-slate-100">
                  <th scope="row" className={`${td} text-start font-normal`}>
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
                    {!j.planned && <span className="block text-amber-800">{t("road.corridor.kept")}</span>}
                  </th>
                  <td className={num}>
                    {withUnit(String(Math.round(j.main_green_s)), "s")} /{" "}
                    {withUnit(String(Math.round(j.cross_green_s)), "s")}
                  </td>
                  <td className={num}>{withUnit(String(Math.round(j.offset_s)), "s")}</td>
                  <td className={num}>{pair(j.without_main_delay_s, j.main_delay_s, secs)}</td>
                  <td className={num}>{pair(j.without_cross_delay_s, j.cross_delay_s, secs)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-2">
        <CorridorDiagram
          title={t("corridor.diagram", { name: c.name })}
          cycle_s={c.cycle_s}
          rows={rows}
          from_s={start}
          span_s={SPAN_S}
          paths={paths}
        />
        {hi - lo > SPAN_S && (
          <label className="mt-1 flex items-center gap-2 text-xs text-slate-600">
            <span className="shrink-0">{t("road.corridor.from", { time: clock(start) })}</span>
            <input
              type="range"
              className="min-w-0 flex-1"
              min={Math.floor(lo)}
              max={Math.ceil(hi - SPAN_S)}
              step={30}
              value={Math.round(start)}
              onChange={(e) => setFrom(Number(e.target.value))}
            />
          </label>
        )}
      </div>
      <p className="mt-1 text-xs text-slate-500">{t("road.corridor.note")}</p>
    </section>
  );
}
