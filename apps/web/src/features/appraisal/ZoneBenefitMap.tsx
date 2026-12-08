// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useMemo, useState } from "react";
import { formatInt, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import type { AccessResult } from "../accessibility/AccessibilityAnalysis";
import { fmtMoney } from "../costs/CostTables";
import { demandValue } from "../demand/params";
import { activeZones, type DemandDoc, hexZones, linePoints } from "../demand/zones";
import type { Timetable } from "../journey-planner/types";
import type { PreferencesDoc } from "../../workspace/preferences";
import { gainClasses, ZONE_MEASURES, type ZoneMapInput, type ZoneMeasure, zoneMapValues } from "./zoneMap";
import {
  BAND_COLORS,
  BAND_NONE,
  drawZoneMap,
  LOSS_COLOR,
  NONE_COLOR,
  removeZoneMap,
  ZONE_COLORS,
} from "./zoneMapLayer";

type LonLat = [number, number];

const MEASURE_LABEL: Record<ZoneMeasure, MessageKey> = {
  benefit: "zmap.m.benefit",
  perResident: "zmap.m.perResident",
  jobs: "zmap.m.jobs",
  schools: "zmap.m.schools",
  hospitals: "zmap.m.hospitals",
};
const CASES = ["ben.col.low", "ben.col.medium", "ben.col.high"] as const;

/**
 * Purpose: where the benefits land (#315): a map of the demand zones in the GIS tab, shaded by the users'
 * benefit a year (total or per resident, low, medium or high as in the appraisal's draws) or by the gain in
 * jobs, schools or hospitals reachable within 45 minutes, optionally outlined by the zone's income band, with
 * a legend in the measure's units.
 * Inputs: the map, what the appraisal handed over (null until it has run with a demand run's zones), the
 * last access-to-opportunities result, and the project's lines, values and `demand` drawing for the zones'
 * outlines. Side effects: draws the zones on the map while shown and takes them off when closed.
 */
export function ZoneBenefitMap({
  map,
  input,
  access,
  timetable,
  preferences,
  doc,
}: {
  map: MapLibreMap | null;
  input: ZoneMapInput | null;
  access: AccessResult | null;
  timetable: Timetable | null;
  preferences: PreferencesDoc | null;
  doc: DemandDoc | null;
}) {
  const { t } = useI18n();
  const [measure, setMeasure] = useState<ZoneMeasure>("benefit");
  const [at, setAt] = useState<0 | 1 | 2>(1);
  const [bands, setBands] = useState(false);
  const buffer = demandValue("demand.area_buffer_m", preferences);
  const maxZones = demandValue("demand.zone_max_count", preferences);
  const points = useMemo(() => linePoints(timetable), [timetable]);
  const rings = useMemo(() => {
    const out = new Map<string, LonLat[]>();
    for (const z of activeZones(doc, hexZones(points, buffer, maxZones).zones))
      out.set(z.id, z.ring as LonLat[]);
    for (const z of access?.zones ?? []) if (!out.has(z.id)) out.set(z.id, z.ring as LonLat[]);
    return out;
  }, [doc, points, buffer, maxZones, access]);
  const money = measure === "benefit" || measure === "perResident";
  const values = useMemo(
    () => (input ? zoneMapValues(input, rings, access, measure, money ? at : 1) : []),
    [input, rings, access, measure, money, at],
  );
  const bounds = useMemo(() => gainClasses(values.map((v) => v.value)), [values]);
  const shown = values.some((v) => v.value !== null);

  useEffect(() => {
    if (!map) return;
    const draw = () => {
      if (!shown) removeZoneMap(map);
      else drawZoneMap(map, values, bounds, bands);
    };
    if (map.isStyleLoaded()) draw();
    else map.once("load", draw);
    return () => {
      map.off("load", draw);
    };
  }, [map, shown, values, bounds, bands]);
  useEffect(
    () => () => {
      if (map?.getStyle()) removeZoneMap(map);
    },
    [map],
  );

  if (!input) return <p className="text-xs text-slate-600">{t("zmap.needAppraisal")}</p>;
  const fmt = (v: number) => (money ? fmtMoney(v, input.currency) : formatInt(Math.round(v)));
  const unit =
    measure === "benefit"
      ? t("zmap.unit.year")
      : measure === "perResident"
        ? t("zmap.unit.resident")
        : t("zmap.unit.reach");
  const loss = values.some((v) => v.value !== null && v.value < 0);
  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-slate-600">{t("zmap.note")}</p>
      <label className="block">
        <span className="mb-1 block text-xs font-semibold text-slate-700">{t("zmap.measure")}</span>
        <select
          className="w-full rounded border border-slate-300 bg-white px-2 py-1"
          value={measure}
          onChange={(e) => setMeasure(e.target.value as ZoneMeasure)}
        >
          {ZONE_MEASURES.map((m) => (
            <option key={m} value={m}>
              {t(MEASURE_LABEL[m])}
            </option>
          ))}
        </select>
      </label>
      {money && (
        <fieldset className="flex gap-3">
          <legend className="sr-only">{t("zmap.case")}</legend>
          {CASES.map((k, i) => (
            <label key={k} className="flex items-center gap-1 text-xs">
              <input
                type="radio"
                name="zmap-case"
                checked={at === i}
                onChange={() => setAt(i as 0 | 1 | 2)}
              />
              {t(k)}
            </label>
          ))}
        </fieldset>
      )}
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={bands} onChange={(e) => setBands(e.target.checked)} />
        {t("zmap.bands")}
      </label>
      {!money && !access && <p className="text-xs text-slate-600">{t("zmap.needAccess")}</p>}
      {input.zones.length > 0 && values.length === 0 && (
        <p className="text-xs text-amber-800">{t("zmap.noZones")}</p>
      )}
      {shown && (
        <div aria-label={t("zmap.legend")}>
          <p className="mb-1 text-xs font-semibold text-slate-700">{unit}</p>
          <ul className="space-y-0.5 text-xs text-slate-700">
            {loss && <LegendRow color={LOSS_COLOR} text={t("zmap.legend.loss")} />}
            <LegendRow color={NONE_COLOR} text={t("zmap.legend.none")} />
            {bounds.map((b, i) => (
              <LegendRow
                key={b}
                color={ZONE_COLORS[i]!}
                text={
                  i === 0 ? t("zmap.legend.upTo", { value: fmt(b) }) : `${fmt(bounds[i - 1]!)} – ${fmt(b)}`
                }
              />
            ))}
          </ul>
          {bands && (
            <ul className="mt-2 space-y-0.5 text-xs text-slate-700">
              <li className="font-semibold">{t("apr.gains.col.band")}</li>
              {BAND_COLORS.map((c, i) => (
                <LegendRow key={c} color={c} outline text={t(`apr.gains.band.${i + 1}` as MessageKey)} />
              ))}
              <LegendRow color={BAND_NONE} outline text={t("apr.gains.unknown")} />
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function LegendRow({ color, text, outline }: { color: string; text: string; outline?: boolean }) {
  return (
    <li className="flex items-center gap-2">
      <span
        aria-hidden="true"
        className="inline-block h-3 w-5 rounded-sm"
        style={outline ? { border: `2.5px solid ${color}` } : { background: color }}
      />
      {text}
    </li>
  );
}
