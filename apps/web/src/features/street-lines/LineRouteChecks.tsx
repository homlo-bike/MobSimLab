import { type Translate, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import type { PanelActions } from "./LinePanel";
import { clock, Section, seconds } from "./panelParts";
import type { Check, Severity } from "./summary";
import type { LineView } from "./types";

const CHIP: Record<Severity, string> = {
  ok: "bg-emerald-700 text-white",
  info: "bg-slate-200 text-slate-700",
  warn: "bg-amber-500 text-white",
  error: "bg-red-600 text-white",
};

const RAIL_MODE: Record<string, MessageKey> = {
  tram: "mode.tram",
  light_rail: "mode.light_rail",
  metro: "mode.metro",
  commuter_rail: "mode.commuter_rail",
  regional_rail: "mode.regional_rail",
  long_distance_rail: "rail.mode.long_distance_rail",
  high_speed_rail: "mode.high_speed_rail",
};

const SOURCE: Record<"timetable" | "assumed" | "mixed", MessageKey> = {
  timetable: "street.source.timetable",
  assumed: "street.source.assumed",
  mixed: "street.source.mixed",
};

/** Purpose: the label of a severity chip in the current language. */
const sevLabel = (t: Translate, s: Severity) => t(s === "warn" ? "severity.warning" : `severity.${s}`);

/**
 * Purpose: the Checks section of the line panel, for a line on its own (in a project they go to the
 * notifications button). Inputs: the checks, worst first, and the panel's actions; a check with a point opens
 * it, one with a spot moves the map there. Output: the section.
 */
export function LineChecks({ checks, actions: a }: { checks: Check[]; actions: PanelActions }) {
  const { t } = useI18n();
  return (
    <Section title={t("rail.checks")}>
      <ul className="flex flex-col gap-1.5" aria-label={t("rail.checks")}>
        {checks.map((c) => (
          <li
            key={c.text}
            className={`flex gap-2 ${c.point !== undefined || c.at ? "cursor-pointer" : ""}`}
            onClick={() => {
              if (c.at) a.showAt(c.at);
              else if (c.point !== undefined) a.select(c.point);
            }}
          >
            <span className={`h-fit rounded px-1 text-[10px] font-bold uppercase ${CHIP[c.sev]}`}>
              {sevLabel(t, c.sev)}
            </span>
            <span className="text-xs">
              {c.text}
              {c.detail && <span className="block text-slate-600">{c.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * Purpose: the level crossings section of the line panel: each crossing the route makes with the railway,
 * with its protection, the wait it adds and how often it closes, and where the crossings come from.
 * Inputs: the line's view and the railway drawing it reads crossings from (null: none). Output: the section.
 */
export function LineCrossings({ view, crossingSource }: { view: LineView; crossingSource?: string | null }) {
  const { t } = useI18n();
  return (
    <Section title={`${t("rail.levelCrossings")} · ${view.level_crossings.length}`}>
      <p className="text-xs text-slate-600">{t("street.crossingsNote")}</p>
      {view.level_crossings.length > 0 && (
        <ul className="flex flex-col gap-1.5" aria-label={t("street.crossingsOnLine")}>
          {view.level_crossings.map((x) => (
            <li key={x.ids.join()} className="flex flex-col">
              <span>
                <b>{x.street || t("rail.unnamedStreet")}</b> ·{" "}
                {x.modes.map((m) => (RAIL_MODE[m] ? t(RAIL_MODE[m]!) : m)).join(", ")} ·{" "}
                {x.protection === "barriers" ? t("rail.barriers") : t("rail.trafficSignals")}
                {x.passes > 1 ? ` · ${t("street.passed", { n: x.passes })}` : ""}
              </span>
              <span className="text-xs text-slate-600">
                {t("street.wait", {
                  wait: seconds(x.wait.wait_s),
                  when:
                    x.wait.peak_hour_s !== null
                      ? t("street.busiestHour", { time: clock(x.wait.peak_hour_s) })
                      : t("street.peak"),
                  offpeak: seconds(x.wait.off_peak_wait_s),
                })}{" "}
                ·{" "}
                {t("street.closures", {
                  n: Math.round(x.wait.closures_per_hour),
                  s: Math.round(x.wait.mean_closure_s),
                  share: Math.round(x.wait.closed_share * 100),
                })}{" "}
                · {t(SOURCE[x.wait.source])}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-600">
        {crossingSource
          ? t("street.railwaySource", {
              railway: crossingSource,
              closures: t("street.source.assumed"),
            })
          : t("street.noRailway")}
        {crossingSource && view.level_crossings.length === 0 && view.legs.length > 0
          ? ` ${t("street.crossesNone")}`
          : ""}
      </p>
    </Section>
  );
}
