import { useEngineText } from "../../i18n/engine";
import { tNow, useI18n } from "../../i18n/i18n";
import type { DemandZone } from "../../kits/ZoneEditor";
import { clock, duration } from "./format";
import { type PluginLineInput, streetHeadways, type StreetLineInput } from "./network";
import type { NetworkSummary, Timetable } from "./types";

/** Purpose: a headway as "45 s" or "15 min". */
const formatHeadway = (s: number) =>
  s < 120 ? tNow("jp.s", { n: Math.round(s) }) : tNow("jp.min", { n: Math.round(s / 60) });

interface Props {
  streetLines: readonly StreetLineInput[];
  railLines: Timetable | null;
  useRailLines: boolean;
  setUseRailLines: (use: boolean) => void;
  pluginLines: readonly PluginLineInput[];
  demandZones: readonly DemandZone[];
  skipped: ReadonlySet<string>;
  /** Turns one line or zone on or off. */
  toggle: (id: string, use: boolean) => void;
  timetable: Timetable | null;
  summary: NetworkSummary | null;
  /** Where the rail lines come from ("Scenario … · Run of …"), or why there are none; null: nothing to say. */
  railNote?: string | null;
}

/** Purpose: the journey planner's network list: each line and zone with a box to leave it out, and the summary. */
export function NetworkControls({
  streetLines,
  railLines,
  useRailLines,
  setUseRailLines,
  pluginLines,
  demandZones,
  skipped,
  toggle,
  timetable,
  summary,
  railNote = null,
}: Props) {
  const { t, tn } = useI18n();
  const engineText = useEngineText();
  return (
    <div className="space-y-2">
      {streetLines.map((l, i) => {
        const key = `street:${i}`;
        const { peakS, offPeakS } = streetHeadways(l);
        return (
          <label key={key} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={!skipped.has(key)}
              onChange={(e) => toggle(key, e.target.checked)}
            />
            {t("jp.streetLine", {
              name: l.name,
              headway: Math.round(offPeakS / 6) / 10,
              peak: Math.round(peakS / 6) / 10,
            })}
          </label>
        );
      })}
      {railLines && (railLines.trips.length > 0 || railLines.frequency_patterns?.length > 0) && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={useRailLines} onChange={(e) => setUseRailLines(e.target.checked)} />
          {t("jp.railLines", {
            names: railLines.routes.map((r) => r.route_short_name).join(t("setup.x.sep")),
            trips: railLines.trips.length,
          })}
        </label>
      )}
      {railNote && (
        <p className="text-xs text-slate-600" data-testid="rail-from">
          {railNote}
        </p>
      )}
      {pluginLines.map((l) => (
        <label key={l.id} className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!skipped.has(l.id)}
            onChange={(e) => toggle(l.id, e.target.checked)}
          />
          {t(l.mode === "ferry" ? "jp.ferry" : "jp.cableCar", {
            name: l.name,
            headway: formatHeadway(l.headwayS),
          })}
        </label>
      ))}
      {demandZones.map((z) => (
        <label key={z.id} className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!skipped.has(`zone:${z.id}`)}
            onChange={(e) => toggle(`zone:${z.id}`, e.target.checked)}
          />
          {z.simulated
            ? t("jp.drtZoneSim", {
                name: z.name,
                wait: duration(z.simulated.wait_s),
                ride: duration(z.simulated.ride_s),
              })
            : z.view.wait_s === null
              ? t("jp.drtZoneShort", { name: z.name })
              : t("jp.drtZone", {
                  name: z.name,
                  wait: duration(z.view.wait_s),
                  ride: duration(z.view.ride_s),
                })}
        </label>
      ))}
      {!timetable && <p className="text-xs text-slate-600">{t("jp.noTimetable")}</p>}
      {summary && (
        <p className="text-xs text-slate-600" data-testid="network-summary">
          {t("jp.summary", { stops: summary.stops, routes: summary.routes, trips: summary.trips })}
          {summary.first_departure_s !== null &&
            t("jp.service", {
              from: clock(summary.first_departure_s),
              to: clock(summary.last_arrival_s ?? 0),
            })}
          {summary.joined_by_name ? tn("jp.joined", summary.joined_by_name) : ""}
        </p>
      )}
      {summary?.warnings.slice(0, 3).map((w, k) => (
        <p key={w} className="text-xs text-amber-700">
          {engineText({ text: w, msg: summary.warning_msgs?.[k] })}
        </p>
      ))}
    </div>
  );
}
