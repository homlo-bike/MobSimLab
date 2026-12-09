import { useMemo } from "react";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { type CheckItem, usePublishChecks } from "../shell/checks";
import type { Network } from "../features/railways/types";
import type { StreetLinesDoc } from "../features/street-lines/saved";
import { CUSTOM_MEASURES, type CustomFinding, customFindings, type CustomRule } from "./customRules";

/** Purpose: a value in a measure's unit, as "450 m", "12.4 km" or "180 mm". */
export function formatMeasure(value: number, unit: "m" | "mm" | "km"): string {
  return `${Number(value.toFixed(unit === "km" ? 1 : 0))} ${unit}`;
}

/** Purpose: what a finding is about, as "B1, Main St – Market" or "B1, Market" or "Central". */
function describe(w: CustomFinding["what"]): string {
  const parts = [w.line, w.from && w.to ? `${w.from} – ${w.to}` : (w.stop ?? w.station)].filter(Boolean);
  return parts.join(", ");
}

/**
 * Purpose: list in Checks the elements of the drawing that break the project's own design rules, each with the
 * severity its rule chose. Renders nothing.
 */
export function CustomRuleChecks({
  rules,
  streetLines,
  railway,
}: {
  rules: readonly CustomRule[];
  streetLines: StreetLinesDoc | null | undefined;
  railway: Network | null | undefined;
}) {
  const { t } = useI18n();
  const found = useMemo(() => customFindings(rules, streetLines, railway), [rules, streetLines, railway]);
  const items: CheckItem[] = found.map((f) => {
    const unit = CUSTOM_MEASURES.find((m) => m.id === f.rule.measure)!.unit;
    return {
      severity: f.rule.severity,
      text: t(f.rule.bound === "min" ? "checks.customMin" : "checks.customMax", {
        rule: f.rule.name || t(`prefs.customMeasure.${f.rule.measure}` as MessageKey),
        what: describe(f.what),
        value: formatMeasure(f.value, unit),
        limit: formatMeasure(f.rule.limit, unit),
      }),
    };
  });
  usePublishChecks("custom-rules", t("checks.customGroup"), items);
  return null;
}
