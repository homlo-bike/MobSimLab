import { useMemo } from "react";
import { useI18n } from "../../i18n/i18n";
import { formatLength } from "../street-lines/geojson";
import { type CheckItem, usePublishChecks } from "../../shell/checks";
import type { Network } from "../railways/types";
import type { StreetLinesDoc } from "../street-lines/saved";
import { spacingFindings } from "./spacingChecks";

/**
 * Purpose: list in Checks the stops of the project's lines that are closer or further apart than their mode's stop
 * spacing range (design rule `stop_spacing`): a recommendation, or a warning when below half the shortest or above
 * twice the longest spacing. Renders nothing.
 */
export function StopSpacingChecks({
  streetLines,
  railway,
  values,
}: {
  streetLines: StreetLinesDoc | null | undefined;
  railway: Network | null | undefined;
  values: Readonly<Record<string, number>> | null | undefined;
}) {
  const { t } = useI18n();
  const found = useMemo(() => spacingFindings(streetLines, railway, values), [streetLines, railway, values]);
  const items: CheckItem[] = found.map((f) => ({
    severity: f.far ? "warning" : "info",
    text: t(f.flag === "short" ? "checks.spacingShort" : "checks.spacingLong", {
      line: f.line,
      from: f.from,
      to: f.to,
      distance: formatLength(f.distanceM),
      limit: formatLength(f.limitM),
    }),
    rule: "stop_spacing",
  }));
  usePublishChecks("stop-spacing", t("checkRule.stop_spacing"), items);
  return null;
}
