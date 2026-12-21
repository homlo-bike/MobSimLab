import { useMemo } from "react";
import { useI18n } from "../i18n/i18n";
import { type CheckItem, usePublishChecks } from "../shell/checks";
import type { Network } from "../features/railways/types";
import type { StreetLinesDoc } from "../features/street-lines/saved";
import { customFindings, customFindingText, type CustomRule } from "./customRules";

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
  const items: CheckItem[] = found.map((f) => ({ severity: f.rule.severity, text: customFindingText(f, t) }));
  usePublishChecks("custom-rules", t("checks.customGroup"), items);
  return null;
}
