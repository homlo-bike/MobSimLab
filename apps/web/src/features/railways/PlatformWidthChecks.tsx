import { useMemo } from "react";
import { useI18n } from "../../i18n/i18n";
import { type CheckItem, usePublishChecks } from "../../shell/checks";
import { RAIL_MODES } from "./modes";
import { platformWidthFindings } from "./platformWidth";
import type { Network } from "./types";

/** Purpose: a width in metres with up to two decimals, as "2.5 m". */
function metres(m: number): string {
  return `${Number(m.toFixed(2))} m`;
}

/**
 * Purpose: list in Checks, as warnings, the side and island platforms of the railway's modes that are narrower
 * than the mode's minimum (design rule `platform_width`). Renders nothing.
 */
export function PlatformWidthChecks({
  railway,
  values,
}: {
  railway: Network | null | undefined;
  values: Readonly<Record<string, number>> | null | undefined;
}) {
  const { t } = useI18n();
  const found = useMemo(() => platformWidthFindings(railway, values), [railway, values]);
  const items: CheckItem[] = found.map((f) => {
    const label = RAIL_MODES.find((m) => m.id === f.mode)?.label;
    const shown = f.stations.slice(0, 3).join(", ") + (f.stations.length > 3 ? ", …" : "");
    return {
      severity: "warning",
      text: t(f.kind === "side" ? "checks.platformWidthSide" : "checks.platformWidthIsland", {
        mode: label ? t(label) : f.mode,
        width: metres(f.widthM),
        min: metres(f.minM),
        stations: shown,
      }),
      rule: "platform_width",
    };
  });
  usePublishChecks("platform-width", t("checkRule.platform_width"), items);
  return null;
}
