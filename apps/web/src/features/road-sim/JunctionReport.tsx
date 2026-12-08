/**
 * The junction capacity report of a road run (#281): every junction a street line drives through that has
 * traffic lights, gives way, has stop signs or is a roundabout, per approach and lane group, with its volume,
 * HCM capacity, volume to capacity, delay, queue and level of service. A sortable table, and the junctions on
 * the map coloured by their worst level of service.
 */
import { useEffect, useMemo, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { withUnit } from "../../i18n/units";
import { num, SortHeader, sorted, type Sort, td, th } from "../costs/CostTables";
import type { LonLat } from "../street-lines/types";
import { drawJunctions, LOS_COLOURS, removeJunctions } from "./junctionMap";
import type { JunctionGroup, JunctionReport, Los } from "./types";

/** Rows shown before "Show all". */
const FIRST_ROWS = 40;

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

/** Purpose: the compass point an approach comes from (N for 0°). */
export function compass(deg: number): (typeof COMPASS)[number] {
  return COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;
}

/** Purpose: a lane group's turns as arrows: left, through, right. */
export function turnArrows(turns: string): string {
  return [...turns].map((c) => (c === "L" ? "↰" : c === "R" ? "↱" : "↑")).join("");
}

/** One row of the table: a lane group of an approach of a junction. */
export interface JunctionRow extends JunctionGroup {
  junction: JunctionReport;
  street: string;
  from: (typeof COMPASS)[number];
}

/** Purpose: the table's rows, junction by junction (worst first, as the run gives them). */
export function junctionRows(junctions: readonly JunctionReport[]): JunctionRow[] {
  return junctions.flatMap((j) =>
    j.approaches.flatMap((a) =>
      a.groups.map((g) => ({ ...g, junction: j, street: a.street, from: compass(a.from_deg) })),
    ),
  );
}

type Key = "junction" | "approach" | "volume" | "capacity" | "vc" | "delay" | "queue" | "los";

function LosTag({ los }: { los: Los }) {
  return (
    <span
      className="inline-block min-w-6 rounded px-1 text-center text-xs font-semibold text-white"
      style={{ background: LOS_COLOURS[los] }}
    >
      {los}
    </span>
  );
}

/**
 * Purpose: the junction report: the table (sortable by every column) and the junctions on the map while it is
 * shown. `onShow` flies the map to a junction.
 */
export function JunctionTable({
  junctions,
  map,
  onShow,
}: {
  junctions: readonly JunctionReport[];
  map: MapLibreMap | null;
  onShow?: (at: LonLat) => void;
}) {
  const { t } = useI18n();
  const [sort, setSort] = useState<Sort<Key>>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (!map) return;
    drawJunctions(map, junctions);
    return () => removeJunctions(map);
  }, [map, junctions]);
  const rows = useMemo(
    () =>
      sorted(junctionRows(junctions), sort, (r, k) => {
        switch (k) {
          case "junction":
            return r.junction.name;
          case "approach":
            return r.street;
          case "volume":
            return r.volume_pcph;
          case "capacity":
            return r.capacity_pcph;
          case "vc":
            return r.vc;
          case "delay":
            return r.delay_s;
          case "queue":
            return r.queue_m;
          case "los":
            return "ABCDEF".indexOf(r.los);
        }
      }),
    [junctions, sort],
  );
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  const head = (k: Key, right = false) => (
    <SortHeader label={t(`road.junctions.col.${k}`)} k={k} sort={sort} setSort={setSort} right={right} />
  );
  return (
    <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="caps mb-1">{t("road.junctions")}</h3>
      <p className="mb-1 flex flex-wrap items-center gap-1 text-xs text-slate-600">
        {t("road.junctions.legend")}
        {(Object.keys(LOS_COLOURS) as Los[]).map((l) => (
          <LosTag key={l} los={l} />
        ))}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-slate-500">
              {head("junction")}
              {head("approach")}
              <th scope="col" className={th}>
                {t("road.junctions.col.turns")}
              </th>
              {head("volume", true)}
              {head("capacity", true)}
              {head("vc", true)}
              {head("delay", true)}
              {head("queue", true)}
              {head("los")}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i} className="border-t border-slate-100">
                <th scope="row" className={`${td} text-start font-normal`}>
                  {onShow ? (
                    <button
                      type="button"
                      className="text-start text-blue-700 underline"
                      onClick={() => onShow(r.junction.lonlat)}
                    >
                      <bdi>{r.junction.name || t("road.junctions.unnamed")}</bdi>
                    </button>
                  ) : (
                    <bdi>{r.junction.name || t("road.junctions.unnamed")}</bdi>
                  )}
                  <span className="block text-slate-500">{t(`road.junctions.kind.${r.junction.kind}`)}</span>
                </th>
                <td className={td}>
                  <bdi>{r.street}</bdi>
                  <span className="block text-slate-500">{t(`road.junctions.from.${r.from}`)}</span>
                </td>
                <td className={td}>
                  <span
                    role="img"
                    aria-label={[...r.turns]
                      .map((c) => t(`road.junctions.turn.${c as "L" | "T" | "R"}`))
                      .join(", ")}
                  >
                    {turnArrows(r.turns)}
                  </span>
                  {r.lanes > 1 ? ` ×${r.lanes}` : ""}
                  {r.bus && <span className="block text-slate-500">{t("road.junctions.bus")}</span>}
                </td>
                <td className={num}>{Math.round(r.volume_pcph)}</td>
                <td className={num}>{Math.round(r.capacity_pcph)}</td>
                <td className={num}>{r.vc.toFixed(2)}</td>
                <td className={num}>{withUnit(r.delay_s.toFixed(1), "s")}</td>
                <td className={num}>{withUnit(r.queue_m.toFixed(0), "m")}</td>
                <td className={td}>
                  <LosTag los={r.los} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > FIRST_ROWS && !all && (
        <button type="button" className="chip mt-1" onClick={() => setAll(true)}>
          {t("road.junctions.showAll", { n: rows.length })}
        </button>
      )}
      <p className="mt-1 text-xs text-slate-500">{t("road.junctions.note")}</p>
    </section>
  );
}
