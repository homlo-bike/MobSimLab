import { useI18n } from "../../i18n/i18n";
import { type CheckItem, usePublishChecks } from "../../shell/checks";
import type { StreetLinesDoc } from "./saved";

/**
 * Purpose: list in Checks, as warnings, the saved street lines that have no points (an empty line left behind, such
 * as Damascus "Line 3"), except the one open in the street line tool, which is being drawn. Renders nothing.
 */
export function EmptyLineChecks({
  streetLines,
  editing,
}: {
  streetLines: StreetLinesDoc | null | undefined;
  /** The index of the line open in the street line tool, or null. */
  editing: number | null;
}) {
  const { t } = useI18n();
  const items: CheckItem[] = (streetLines?.lines ?? []).flatMap((l, i) =>
    i !== editing && (l.view?.points.length ?? 0) === 0
      ? [
          {
            severity: "warning" as const,
            text: t("checks.emptyLine", { name: l.name || t("street.untitled") }),
          },
        ]
      : [],
  );
  usePublishChecks("empty-street-lines", t("checks.emptyLines"), items);
  return null;
}
