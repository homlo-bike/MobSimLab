import rulesData from "./design-rules.generated.json";

/**
 * How a project shows the findings of one check rule: off (not shown), or always as an error, a warning or a
 * recommendation (information). Absent: as the tool finds them.
 */
export type CheckSetting = "off" | "error" | "warning" | "info";

export const CHECK_SETTINGS: readonly CheckSetting[] = ["off", "error", "warning", "info"];

/** One design rule the Checks panel tests (assumptions/check-rules.yaml). */
export interface CheckRule {
  /** Stable id, kept in a project's preferences (`checks`); its label is the message `checkRule.<id>`. */
  id: string;
  /** English name (the app shows the translation). */
  label: string;
  /** Library modes the rule applies to. */
  modes: string[];
  /** Engine message keys of the findings that belong to the rule, or `web.<id>` for checks made in the browser. */
  messages: string[];
  /** Design values of the rule (fields of the design rules per rail mode). */
  fields: string[];
  /** Short citation of the guidelines, shown beside each finding. */
  cite: string;
  /** Ids in assumptions/sources.yaml. */
  sources: string[];
}

/** Every check rule, in the order Project preferences lists them (tools/design-rules/export_defaults.py). */
export const CHECK_RULES = (rulesData as unknown as { checks: CheckRule[] }).checks;

const BY_ID = new Map(CHECK_RULES.map((r) => [r.id, r]));
const BY_MESSAGE = new Map(CHECK_RULES.flatMap((r) => r.messages.map((m) => [m, r.id] as const)));

/** Project mode ids that the assumption library knows by another id. */
const LIBRARY_MODE_OF: Record<string, string> = { intercity_rail: "long_distance_rail" };

/** Purpose: the library mode of a project mode (intercity_rail is long_distance_rail). */
export function libraryMode(projectMode: string): string {
  return LIBRARY_MODE_OF[projectMode] ?? projectMode;
}

/** Purpose: a check rule by id, or undefined. */
export function checkRule(id: string): CheckRule | undefined {
  return BY_ID.get(id);
}

/**
 * Purpose: the rule a finding belongs to, from its engine message key (or `web.<id>`); undefined when the finding is
 * not a design rule (a track that leads nowhere, an unreadable file), so the project cannot turn it off.
 */
export function ruleOfMessage(key: string | null | undefined): string | undefined {
  return key ? BY_MESSAGE.get(key) : undefined;
}

/**
 * Purpose: the check rules of the modes a project uses, in library order. Inputs: the project's modes (project ids,
 * such as intercity_rail). Output: the rules that apply to at least one of them.
 */
export function rulesForModes(projectModes: readonly string[]): CheckRule[] {
  const modes = new Set(projectModes.map(libraryMode));
  return CHECK_RULES.filter((r) => r.modes.some((m) => modes.has(m)));
}

/**
 * Purpose: the project's check settings from its preferences, by rule id; unknown rules and values are left out.
 */
export function checkSettingsFrom(
  doc: { checks?: Record<string, string> } | null | undefined,
): Record<string, CheckSetting> {
  const out: Record<string, CheckSetting> = {};
  for (const [id, v] of Object.entries(doc?.checks ?? {})) {
    if (BY_ID.has(id) && (CHECK_SETTINGS as readonly string[]).includes(v)) out[id] = v as CheckSetting;
  }
  return out;
}

/**
 * Purpose: the preferences document with one rule's setting, or the rule back to "as found" (null).
 * Side effects: none; returns a new document.
 */
export function withCheckSetting<
  D extends { values: Record<string, number>; checks?: Record<string, string> },
>(doc: D | null | undefined, id: string, setting: CheckSetting | null): D {
  const checks = { ...(doc?.checks ?? {}) };
  if (setting === null) delete checks[id];
  else checks[id] = setting;
  const next = { ...(doc ?? {}), values: { ...(doc?.values ?? {}) } } as D;
  if (Object.keys(checks).length) next.checks = checks;
  else delete next.checks;
  return next;
}

/**
 * Purpose: a finding as the project wants it shown. Inputs: the finding's rule (if any), severity and whether the
 * planner accepted it with a reason, and the project's settings. Output: the severity to show, or null when the rule is
 * off. A rule's setting applies to its errors, warnings and notes alike; only a finding the planner accepted stays
 * information.
 */
export function ruledSeverity<S extends string>(
  rule: string | undefined,
  severity: S,
  settings: Readonly<Record<string, CheckSetting>> | undefined,
  accepted = false,
): S | CheckSetting | null {
  const s = rule ? settings?.[rule] : undefined;
  if (!s) return severity;
  if (s === "off") return null;
  return accepted ? severity : s;
}
