import { useMemo } from "react";
import { useI18n } from "../../i18n/i18n";
import { type CheckItem, usePublishChecks } from "../../shell/checks";
import { brtFindings } from "./brtChecks";
import type { StreetLinesDoc } from "./saved";

/**
 * Purpose: list in Checks, as recommendations, the BRT lines whose busway runs along the kerbs or whose stations
 * have no passing lane (design rule `brt_corridor`). Renders nothing.
 */
export function BrtChecks({ streetLines }: { streetLines: StreetLinesDoc | null | undefined }) {
  const { t } = useI18n();
  const found = useMemo(() => brtFindings(streetLines), [streetLines]);
  const items: CheckItem[] = found.map((f) => ({
    severity: "info",
    text: t(f.issue === "side_running" ? "checks.brtSide" : "checks.brtNoPassing", { line: f.line }),
    rule: "brt_corridor",
  }));
  usePublishChecks("brt-corridor", t("checkRule.brt_corridor"), items);
  return null;
}
