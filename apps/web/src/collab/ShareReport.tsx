import { useEffect, useMemo, useState } from "react";
import { useCheckGroups } from "../shell/checks";
import { type ConsoleEntry, useConsoleEntries } from "../shell/messageConsole";
import { fitReport, type Report } from "./live";

/** Purpose: a console line as the agents read it: its kind, and a log line's level with it ("log-warn"). */
export function reportedKind(e: ConsoleEntry): string {
  return e.kind === "log" ? `log-${e.log?.level ?? "info"}` : e.kind;
}

/**
 * Tells the agents working in the project what this page shows (ADR-0035): every tool's checks, and every line of
 * the console since the project was opened. Draws nothing.
 * Inputs: `sendReport` of the project's live connection. Rendered once per open project (older lines are left out).
 */
export function ShareReport({ sendReport }: { sendReport: (r: Report) => void }) {
  const [since] = useState(() => Date.now());
  const groups = useCheckGroups();
  const entries = useConsoleEntries();
  const report = useMemo(
    () =>
      fitReport({
        checks: groups.map((g) => ({
          source: g.source,
          label: g.label,
          live: g.live,
          items: g.items.map((i) => ({
            severity: i.severity,
            text: i.text,
            ...(i.detail ? { detail: i.detail } : {}),
            ...(i.rule ? { rule: i.rule } : {}),
          })),
        })),
        messages: entries
          .filter((e) => e.at >= since)
          .map((e) => ({
            at: e.at,
            kind: reportedKind(e),
            source: e.source,
            text: e.text,
            times: e.times,
          })),
      }),
    [groups, entries, since],
  );
  useEffect(() => sendReport(report), [sendReport, report]);
  return null;
}
