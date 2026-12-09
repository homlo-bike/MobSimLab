import { AsyncLocalStorage } from "node:async_hooks";
import DEFAULTS from "./defaults.json";
import type { ProjectTrack } from "./project-track";

/**
 * The values the agent analyses use: the assumption library's (defaults.json), or those of the project a
 * scenario is linked to, where the project changed them in Project preferences → All parameters.
 *
 * A tool call runs inside `withValues`; when it loads a scenario linked to a project it calls `useValues` with
 * that project's values, and everything the call computes afterwards reads them through `values()`.
 */

export type AgentValues = typeof DEFAULTS;
type ModeRow = AgentValues["modes"]["bus"];

/** The project's preferences document as the API stores it (numbers by id, and enum or text values). */
export interface ProjectPrefs {
  values?: Record<string, unknown>;
  choices?: Record<string, unknown>;
  /** How Checks shows each design rule: off, error, warning or info (absent: as found). */
  checks?: Record<string, unknown>;
}

/** How the project shows one design rule's findings (Project preferences → Design rules). */
export type RuleSetting = "off" | "error" | "warning" | "info";

const store = new AsyncLocalStorage<{
  values: AgentValues;
  track: ProjectTrack | null;
  checks?: Record<string, RuleSetting>;
}>();

/** Purpose: the values of the current tool call: a linked project's, else the library's. */
export function values(): AgentValues {
  return store.getStore()?.values ?? DEFAULTS;
}

/** Purpose: run `fn` with its own values slot (the library's until `useValues` sets a project's). */
export function withValues<T>(fn: () => T): T {
  return store.run({ values: DEFAULTS, track: null }, fn);
}

/** Purpose: use these values for the rest of the current `withValues` call. No effect outside one. */
export function useValues(v: AgentValues): void {
  const s = store.getStore();
  if (s) s.values = v;
}

/** Purpose: use the library's values again, and no project's track, for the rest of the current `withValues` call. */
export function useLibraryValues(): void {
  useValues(DEFAULTS);
  useTrack(null);
  useChecks(null);
}

/** Purpose: the linked project's design rule settings in the current tool call (empty: every rule as found). */
export function ruleSettings(): Record<string, RuleSetting> {
  return store.getStore()?.checks ?? {};
}

/** Purpose: use this project's design rule settings for the rest of the current `withValues` call. */
export function useChecks(prefs: ProjectPrefs | null | undefined): void {
  const s = store.getStore();
  if (!s) return;
  const out: Record<string, RuleSetting> = {};
  for (const [id, v] of Object.entries(prefs?.checks ?? {}))
    if (v === "off" || v === "error" || v === "warning" || v === "info") out[id] = v;
  s.checks = out;
}

/**
 * Purpose: the drawn railway of the project the current tool call's scenario is linked to, which its rail and
 * tram lines without a geometry of their own are laid along; null without a link or a drawing.
 */
export function linkedTrack(): ProjectTrack | null {
  return store.getStore()?.track ?? null;
}

/** Purpose: use this project's drawn railway for the rest of the current `withValues` call. No effect outside one. */
export function useTrack(t: ProjectTrack | null): void {
  const s = store.getStore();
  if (s) s.track = t;
}

/**
 * Purpose: the library's values with the project's own applied. A value for the mode (`<key>.<mode>`) wins over
 * one for every mode (`<key>`). Numbers must be finite and not negative; a range keeps its low and high around
 * the project's central value. The line colour comes from the project's text values.
 * Pure.
 */
export function projectValues(prefs: ProjectPrefs | null | undefined): AgentValues {
  const nums = prefs?.values ?? {};
  const texts = prefs?.choices ?? {};
  const num = (key: string, mode?: string): number | undefined => {
    for (const id of mode ? [`${key}.${mode}`, key] : [key]) {
      const v = nums[id];
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
    }
    return undefined;
  };
  const text = (key: string, mode: string): string | undefined => {
    for (const id of [`${key}.${mode}`, key]) {
      const v = texts[id];
      if (typeof v === "string" && /^#[0-9A-Fa-f]{6}$/.test(v)) return v;
    }
    return undefined;
  };
  const keys = DEFAULTS.keys as Record<string, string>;
  const modes = {} as Record<string, ModeRow>;
  for (const [mode, lib] of Object.entries(DEFAULTS.modes)) {
    const row = { ...lib, stop_spacing_m: [...lib.stop_spacing_m] } as ModeRow;
    for (const [field, key] of Object.entries(keys)) {
      if (field === "colour") {
        const c = text(key, mode);
        if (c) row.colour = c;
      } else if (field === "stop_spacing_m_range") {
        const v = num(key, mode);
        const [lo, , hi] = lib.stop_spacing_m as [number, number, number];
        if (v !== undefined && v > 0) row.stop_spacing_m = [Math.min(lo, v), v, Math.max(hi, v)];
      } else if (field in lib) {
        const v = num(key, mode);
        // Shares, dwell and layover may be zero; speeds, rates and distances may not.
        const zeroOk = field.endsWith("_share") || field === "dwell_s" || field === "layover_min";
        if (v !== undefined && (v > 0 || zeroOk)) (row as Record<string, unknown>)[field] = v;
      }
    }
    // The project's own stop spacing range (Project preferences → Design rules, rule stop_spacing), as the
    // Checks panel's spacingRange takes it: shortest and longest where set, the library's otherwise.
    const own = (k: string) => {
      const v = nums[`${k}.${mode}`];
      return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
    };
    const ownMin = own("check.stop_spacing_min_m");
    const ownMax = own("check.stop_spacing_max_m");
    if (ownMin !== undefined || ownMax !== undefined) {
      const [lo, mid, hi] = row.stop_spacing_m as [number, number, number];
      const a = ownMin ?? lo;
      const b = ownMax ?? hi;
      const [min, max] = [Math.min(a, b), Math.max(a, b)];
      row.stop_spacing_m = [min, Math.min(max, Math.max(min, mid)), max];
    }
    modes[mode] = row;
  }
  const out = { ...DEFAULTS, modes: modes as AgentValues["modes"] };
  for (const [field, key] of Object.entries(keys)) {
    if (field in DEFAULTS && field !== "modes" && field !== "keys") {
      const v = num(key);
      if (v !== undefined && v > 0) (out as Record<string, unknown>)[field] = v;
    }
  }
  return out;
}
