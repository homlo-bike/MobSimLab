import { useMemo } from "react";
import { useI18n } from "../../i18n/i18n";
import { formatLength } from "../street-lines/geojson";
import { type CheckItem, usePublishChecks } from "../../shell/checks";
import { paramNumber, type PreferencesDoc } from "../../workspace/preferences";
import type { Network } from "../railways/types";
import type { StreetLinesDoc } from "../street-lines/saved";
import { transferFindings } from "./transferChecks";

/**
 * Purpose: list in Checks the pairs of the project's lines that cross but whose nearest stops are further apart than
 * the longest transfer walk (design rule `transfer_walk`, `analysis.transfer_walk_max_m`), as warnings. Renders
 * nothing.
 */
export function TransferWalkChecks({
  streetLines,
  railway,
  values,
}: {
  streetLines: StreetLinesDoc | null | undefined;
  railway: Network | null | undefined;
  values: PreferencesDoc["values"] | undefined;
}) {
  const { t } = useI18n();
  const limit = paramNumber("analysis.transfer_walk_max_m", values);
  const found = useMemo(() => transferFindings(streetLines, railway, limit), [streetLines, railway, limit]);
  const items: CheckItem[] = found.map((f) => ({
    severity: "warning",
    text: t("checks.transferWalk", {
      a: f.a,
      b: f.b,
      from: f.from,
      to: f.to,
      distance: formatLength(f.distanceM),
      limit: formatLength(f.limitM),
    }),
    rule: "transfer_walk",
  }));
  usePublishChecks("transfer-walk", t("checkRule.transfer_walk"), items);
  return null;
}
