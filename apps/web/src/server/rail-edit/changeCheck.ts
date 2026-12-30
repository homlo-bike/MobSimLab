/**
 * What a railway change would do to the railway's checks, for a change checked without saving (apply_rail_changes
 * with dry_run): the errors and warnings before and after, the rules whose count changes, the errors it adds and
 * the switches it moves. Agents checked their changes with an offline copy of the engine that needed about 13
 * minutes per railway version and often had no copy of the version their change was based on, so their changes
 * waited for hours (Syria, 30 Dec 2026).
 */
import type { RailView } from "../../features/railways/types";
import { engineTextNow } from "../../i18n/engine";
import { ruleOfMessage } from "../../workspace/checkRules";

/** Most new errors listed. */
export const MAX_NEW_ERRORS = 30;
/** A switch whose start moves further than this along its track, or onto another track, is listed as moved, m. */
export const SWITCH_MOVED_M = 1;

/** What a change would do to the railway's checks. */
export interface ChangeCheck {
  errors_before: number;
  errors_after: number;
  warnings_before: number;
  warnings_after: number;
  /** The rules whose count of open findings changes, with the counts before and after. */
  changed_rules: { rule: string; severity: string; before: number; after: number }[];
  /** Errors the change adds (not open before at the same place), at most {@link MAX_NEW_ERRORS}. */
  new_errors: { rule: string | null; text: string; element: number | null; at: [number, number] | null }[];
  /** How many errors the change adds in all. */
  new_errors_total: number;
  /** How many errors open before are gone after it. */
  errors_gone: number;
  /** Switches whose start moves more than {@link SWITCH_MOVED_M} along their track, or onto another track. */
  switches_moved: {
    id: number;
    track_before: number;
    track_after: number;
    s_before: number;
    s_after: number;
  }[];
  /** Switches the change removes. */
  switches_removed: number[];
  /** Whether the change adds no error: the verdict the agents' own pre-save check gave. */
  adds_no_errors: boolean;
}

type Issue = RailView["issues"][number];

/** Purpose: whether a build lists the issue as an open finding (as the Checks list: not accepted, not a pass). */
const open = (i: Issue) => !i.accepted && i.severity !== "ok";

/** Purpose: the key of a finding: its rule (or text), what it is about and where, to tell the same finding apart. */
function key(i: Issue): string {
  const at = i.at ? `${i.at[0].toFixed(5)},${i.at[1].toFixed(5)}` : "-";
  return `${i.severity}|${i.msg?.key ?? i.text}|${i.ref_id ?? "-"}|${at}`;
}

/** Purpose: count each key's findings, so a finding that repeats at one place is compared as often as it occurs. */
function tally(issues: readonly Issue[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const i of issues) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
  return m;
}

const round = (v: number) => Math.round(v * 10) / 10;

/**
 * Purpose: compare the checks of a railway before a change with those after it.
 * Inputs: the build before (null when there was no railway) and after.
 * Output: the {@link ChangeCheck}.
 */
export function changeCheck(before: RailView | null, after: RailView): ChangeCheck {
  const was = (before?.issues ?? []).filter(open);
  const now = after.issues.filter(open);
  const count = (list: Issue[], sev: string) => list.filter((i) => i.severity === sev).length;

  // Counts by rule and severity.
  const byRule = (list: Issue[]) => {
    const m = new Map<string, number>();
    for (const i of list) {
      if (i.severity !== "error" && i.severity !== "warning") continue;
      const k = `${i.severity}|${i.msg?.key ?? i.text}`;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  };
  const rb = byRule(was);
  const ra = byRule(now);
  const changed_rules = [...new Set([...rb.keys(), ...ra.keys()])]
    .filter((k) => (rb.get(k) ?? 0) !== (ra.get(k) ?? 0))
    .map((k) => {
      const [severity, rule] = [k.slice(0, k.indexOf("|")), k.slice(k.indexOf("|") + 1)];
      return { rule, severity, before: rb.get(k) ?? 0, after: ra.get(k) ?? 0 };
    })
    .sort((a, b) =>
      a.severity === b.severity ? a.rule.localeCompare(b.rule) : a.severity === "error" ? -1 : 1,
    );

  // Errors after that were not open before at the same place, and errors before that are gone.
  const left = tally(was.filter((i) => i.severity === "error"));
  const added: Issue[] = [];
  for (const i of now) {
    if (i.severity !== "error") continue;
    const k = key(i);
    const n = left.get(k) ?? 0;
    if (n > 0) left.set(k, n - 1);
    else added.push(i);
  }
  const errors_gone = [...left.values()].reduce((a, b) => a + b, 0);

  // Switches: where their start was built before and after.
  const sb = new Map((before?.switches ?? []).map((w) => [w.id, w]));
  const sa = new Map(after.switches.map((w) => [w.id, w]));
  const switches_moved: ChangeCheck["switches_moved"] = [];
  const switches_removed: number[] = [];
  for (const [id, w] of sb) {
    const n = sa.get(id);
    if (!n) {
      switches_removed.push(id);
      continue;
    }
    if (n.track !== w.track || Math.abs(n.s0 - w.s0) > SWITCH_MOVED_M)
      switches_moved.push({
        id,
        track_before: w.track,
        track_after: n.track,
        s_before: round(w.s0),
        s_after: round(n.s0),
      });
  }

  return {
    errors_before: count(was, "error"),
    errors_after: count(now, "error"),
    warnings_before: count(was, "warning"),
    warnings_after: count(now, "warning"),
    changed_rules,
    new_errors: added.slice(0, MAX_NEW_ERRORS).map((i) => ({
      rule: ruleOfMessage(i.msg?.key) ?? i.msg?.key ?? null,
      text: engineTextNow({ text: i.text, msg: i.msg }),
      element: i.ref_id,
      at: i.at,
    })),
    new_errors_total: added.length,
    errors_gone,
    switches_moved,
    switches_removed: switches_removed.sort((a, b) => a - b),
    adds_no_errors: added.length === 0,
  };
}
