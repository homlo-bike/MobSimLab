/**
 * Design rules a project makes itself (Project preferences → Design rules per mode → Checks): a measure of the
 * drawing, the mode it applies to, a minimum or maximum and how Checks shows a break of it. Kept in the preferences
 * document (`customRules`); Checks tests them with the library's rules.
 */
import type { Network } from "../features/railways/types";
import type { StreetLinesDoc } from "../features/street-lines/saved";
import { stopPairs } from "../features/walk/spacingChecks";
import { libraryMode } from "./checkRules";
import type { MessageKey } from "../i18n/messages";

/** What a custom rule measures. */
export type CustomMeasure =
  "stop_spacing" | "line_length" | "platform_length" | "stop_length" | "kerb_height";

/** The measures, with their unit and the modes they exist for. */
export const CUSTOM_MEASURES: readonly {
  id: CustomMeasure;
  unit: "m" | "mm" | "km";
  rail: boolean;
  street: boolean;
}[] = [
  { id: "stop_spacing", unit: "m", rail: true, street: true },
  { id: "line_length", unit: "km", rail: true, street: true },
  { id: "platform_length", unit: "m", rail: true, street: false },
  { id: "stop_length", unit: "m", rail: false, street: true },
  { id: "kerb_height", unit: "mm", rail: false, street: true },
];

/** One rule the project made. */
export interface CustomRule {
  /** Stable id within the project. */
  id: string;
  /** The planner's name for it, shown with each finding. */
  name: string;
  measure: CustomMeasure;
  /** Library mode it applies to, or "*" for every mode the measure has. */
  mode: string;
  /** "min": values below the limit break it; "max": values above. */
  bound: "min" | "max";
  /** In the measure's unit. */
  limit: number;
  severity: "error" | "warning" | "info";
}

const MEASURE_IDS = new Set<string>(CUSTOM_MEASURES.map((m) => m.id));

/** Purpose: the project's custom rules from its preferences; malformed entries are left out. */
export function customRulesFrom(doc: { customRules?: unknown } | null | undefined): CustomRule[] {
  const list = Array.isArray(doc?.customRules) ? (doc.customRules as Partial<CustomRule>[]) : [];
  return list.filter(
    (r): r is CustomRule =>
      typeof r?.id === "string" &&
      typeof r.name === "string" &&
      MEASURE_IDS.has(r.measure ?? "") &&
      typeof r.mode === "string" &&
      (r.bound === "min" || r.bound === "max") &&
      typeof r.limit === "number" &&
      Number.isFinite(r.limit) &&
      (r.severity === "error" || r.severity === "warning" || r.severity === "info"),
  );
}

/** Purpose: the preferences document with these custom rules (none: the field is removed). Returns a new document. */
export function withCustomRules<D extends { values: Record<string, number>; customRules?: CustomRule[] }>(
  doc: D | null | undefined,
  rules: readonly CustomRule[],
): D {
  const next = { ...(doc ?? {}), values: { ...(doc?.values ?? {}) } } as D;
  if (rules.length) next.customRules = [...rules];
  else delete next.customRules;
  return next;
}

/** One measured element of the drawing. */
interface Measured {
  mode: string;
  /** What was measured, for the finding: a line, a stop pair, a station or a stop. */
  what: { line?: string; from?: string; to?: string; station?: string; stop?: string };
  /** In the measure's unit. */
  value: number;
}

/** Purpose: every value of a measure in the project's drawing, in the measure's unit. */
function measure(
  m: CustomMeasure,
  streetLines: StreetLinesDoc | null | undefined,
  railway: Network | null | undefined,
): Measured[] {
  const street = streetLines?.lines ?? [];
  switch (m) {
    case "stop_spacing":
      return stopPairs(streetLines, railway).map((p) => ({
        mode: p.mode,
        what: { line: p.line, from: p.from, to: p.to },
        value: p.distanceM,
      }));
    case "line_length": {
      const out: Measured[] = street.map((l, i) => {
        const legs = l.view.directions[0]?.legs ?? l.view.legs.map((_, k) => k);
        const m = legs.reduce((s, k) => s + (l.view.legs[k]?.length_m ?? 0), 0);
        return { mode: l.profile.mode, what: { line: l.name || `${i + 1}` }, value: m / 1000 };
      });
      const stations = new Map((railway?.stations ?? []).map((s) => [s.id, s]));
      for (const l of railway?.lines ?? []) {
        const st = l.stations.flatMap((id) => (stations.has(id) ? [stations.get(id)!] : []));
        let len = 0;
        for (let k = 1; k < st.length; k++)
          len += Math.hypot(st[k]!.x - st[k - 1]!.x, st[k]!.y - st[k - 1]!.y);
        if (st.length > 1)
          out.push({ mode: st[0]!.mode ?? railway!.mode, what: { line: l.name || l.id }, value: len / 1000 });
      }
      return out;
    }
    case "platform_length":
      return (railway?.stations ?? []).map((s) => ({
        mode: s.mode ?? railway!.mode,
        what: { station: s.name || `${s.id}` },
        value: s.platform_length_m,
      }));
    case "stop_length":
    case "kerb_height":
      return street.flatMap((l, i) =>
        l.points.flatMap((p, k) => {
          const v = m === "stop_length" ? p.length_m : p.kerb_height_mm;
          if (p.kind === "via" || v === undefined) return [];
          const stop = p.name || l.view.points[k]?.name || `${k + 1}`;
          return [{ mode: l.profile.mode, what: { line: l.name || `${i + 1}`, stop }, value: v }];
        }),
      );
  }
}

/** A drawing element that breaks a custom rule. */
export interface CustomFinding {
  rule: CustomRule;
  what: Measured["what"];
  value: number;
}

/**
 * Purpose: the elements of the project's drawing that break its custom rules.
 * Inputs: the rules, the saved street lines and railway. Output: the findings, rule by rule.
 */
export function customFindings(
  rules: readonly CustomRule[],
  streetLines: StreetLinesDoc | null | undefined,
  railway: Network | null | undefined,
): CustomFinding[] {
  const out: CustomFinding[] = [];
  for (const rule of rules) {
    for (const x of measure(rule.measure, streetLines, railway)) {
      if (rule.mode !== "*" && libraryMode(x.mode) !== rule.mode) continue;
      const broken = rule.bound === "min" ? x.value < rule.limit - 1e-9 : x.value > rule.limit + 1e-9;
      if (broken) out.push({ rule, what: x.what, value: x.value });
    }
  }
  return out;
}

/** Purpose: a value in a measure's unit, as "450 m", "12.4 km" or "180 mm". */
export function formatMeasure(value: number, unit: "m" | "mm" | "km"): string {
  return `${Number(value.toFixed(unit === "km" ? 1 : 0))} ${unit}`;
}

/** Purpose: what a finding is about, as "B1, Main St – Market" or "B1, Market" or "Central". */
function describe(w: CustomFinding["what"]): string {
  const parts = [w.line, w.from && w.to ? `${w.from} – ${w.to}` : (w.stop ?? w.station)].filter(Boolean);
  return parts.join(", ");
}

/**
 * Purpose: a custom rule finding as Checks words it, for the panel and for the agents' design checks alike.
 * Inputs: the finding and the translation function.
 */
export function customFindingText(
  f: CustomFinding,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  const unit = CUSTOM_MEASURES.find((m) => m.id === f.rule.measure)!.unit;
  return t(f.rule.bound === "min" ? "checks.customMin" : "checks.customMax", {
    rule: f.rule.name || t(`prefs.customMeasure.${f.rule.measure}` as MessageKey),
    what: describe(f.what),
    value: formatMeasure(f.value, unit),
    limit: formatMeasure(f.rule.limit, unit),
  });
}
