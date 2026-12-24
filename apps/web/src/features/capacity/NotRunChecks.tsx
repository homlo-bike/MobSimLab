import { useI18n } from "../../i18n/i18n";
import { useEngineText } from "../../i18n/engine";
import { type CheckItem, usePublishChecks } from "../../shell/checks";
import type { LineState } from "./CapacityResults";

/**
 * Purpose: list in Checks, as errors, the lines of the system test shown whose planned trips did not all run,
 * with the same text as the railway's network check (Homlo, 14 Dec: a system test run puts them in Checks too).
 * Choosing one opens its service line in the railway tool.
 * Inputs: the lines of the run shown. Renders nothing; like every tool's checks, they stay listed after the panel
 * closes, until a run shown again replaces them.
 */
export function NotRunChecks({ lines }: { lines: readonly LineState[] }) {
  const { t, tn } = useI18n();
  const tx = useEngineText();
  const items: CheckItem[] = lines
    .filter((l) => l.planned.unplaced > 0)
    .map((l): CheckItem => {
      const p = l.planned;
      const name = l.info.name;
      // Choosing the check opens the line in the railway tool (before, it opened nothing); the trips it lost put
      // it among the costliest checks.
      const line = { serviceLine: l.info.id, tripsLost: p.unplaced };
      // Runs saved before the count of trips that ran was kept only know how many did not fit.
      if (p.trips === undefined)
        return { severity: "error", text: `${name}: ${tn("capacity.notFit", p.unplaced)}`, ...line };
      const args = { line: name, count: String(p.unplaced), planned: String(p.trips + p.unplaced) };
      return {
        ...line,
        severity: "error",
        text: tx({
          text: `${name}: ${args.count} of ${args.planned} planned trips could not run. The line's report says why.`,
          msg: { key: "rail.check.trips_not_run", args },
        }),
      };
    });
  usePublishChecks("system-test", t("capacity.title"), items);
  return null;
}
