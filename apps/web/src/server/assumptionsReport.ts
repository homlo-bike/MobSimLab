/**
 * The assumptions report of Project preferences (FR-ASM-04), for the API (MCP `get_assumptions_report`). Built by
 * `vite build -c vite.report.config.ts` into apps/api/wasm/assumptions-report, so agents read the same report as
 * the Preferences tab instead of a copy of its rules.
 *
 * Pure: the API passes the project's preferences document, its modes and its plugins list, and gets plain data
 * back (ids and English library labels; the page translates labels, the agent reads ids).
 */
import sourcesData from "../workspace/assumptions-report.generated.json";
import { otherChoices, type ReportSources, reportRows } from "../workspace/assumptionsReport";
import type { PreferencesDoc } from "../workspace/preferences";
import { calendarFrom, englishParamLabel, weekendOf } from "../workspace/calendar";
import { chosenCurrency, RATE_PREF } from "../features/costs/currency";
import { pluginsOfProject, type ProjectPlugin } from "../plugins/registry";
import { TRAINS } from "../features/railways/trains";
import { VEHICLES } from "../features/street-lines/vehicles";

const SOURCES = sourcesData as unknown as ReportSources;

const VEHICLE_NAMES = new Map<string, string>([
  ...VEHICLES.map((v) => [v.id, v.name] as [string, string]),
  ...TRAINS.map((v) => [v.id, v.name] as [string, string]),
]);

/** One line of the report as the API returns it. */
export interface ReportLine {
  param: string;
  label: string;
  group: string;
  unit: string;
  /** "*" for every mode, else the library mode id. */
  mode: string;
  traction?: string;
  value: number | string;
  /** The library's [low, central, high] (numbers) or value (enum, text). */
  library: [number, number, number] | string;
  changed: boolean;
  /** The value comes from the project's own value for every mode. */
  from_all_modes: boolean;
  /** The preference id the project's own value is kept under (value history uses it). */
  preference_id: string;
  reason: string;
  basis: string | null;
  check: string | null;
  sources: { title: string; publisher: string; url: string }[];
  rationale: string | null;
  used_by: string[];
}

/**
 * Purpose: the project's assumptions report: every library value it uses, its library range, basis, sources and
 * whether the project changed it, plus the project's other choices (currency, vehicles and switches it does not
 * use, default turnouts).
 * Inputs: the preferences document (null when never saved), the project's modes, and its plugins as the API lists
 * them (absent: the bundled plugins).
 */
export function projectReport(
  preferences: unknown,
  modes: readonly string[],
  plugins: readonly ProjectPlugin[] = [],
) {
  const doc = (preferences ?? null) as PreferencesDoc | null;
  const rows = reportRows(SOURCES, doc, modes, pluginsOfProject(plugins));
  const weekend = weekendOf(calendarFrom(doc));
  const lines: ReportLine[] = rows.map((r) => ({
    param: r.param.id,
    label: englishParamLabel(r.param.id, r.param.label, weekend),
    group: r.param.group,
    unit: r.param.unit,
    mode: r.mode,
    ...(r.traction ? { traction: r.traction } : {}),
    value: r.value,
    library: r.library,
    changed: r.changed,
    from_all_modes: r.fromAll,
    preference_id: r.prefId,
    reason: r.reason,
    basis: r.source?.basis ?? null,
    check: r.source?.check ?? null,
    sources: (r.source?.sources ?? [])
      .map((k) => SOURCES.sources[k])
      .filter((s) => s !== undefined)
      .map((s) => ({ title: s.title, publisher: s.publisher, url: s.url })),
    rationale: r.source?.rationale || null,
    used_by: r.usedBy,
  }));
  const other = otherChoices(doc, modes, VEHICLE_NAMES, chosenCurrency(doc), RATE_PREF);
  return { lines, other };
}
