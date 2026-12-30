/**
 * The Checks panel for an agent: the findings of the street line tool, the railway tool and the depot tool for a
 * project's saved drawings, each with the design rule it belongs to (checkRules.ts) and shown as the project wants
 * it (its rule settings in Project preferences: off, or always an error, a warning or a recommendation).
 */
import { tNow } from "../i18n/i18n";
import type { LonLat } from "../features/street-lines/types";
import type { SavedStreetLine } from "../features/street-lines/saved";
import { lineChecks, type Check } from "../features/street-lines/summary";
import type { StreetLinesDoc } from "../features/street-lines/saved";
import type { Network } from "../features/railways/types";
import { spacingFindings } from "../features/walk/spacingChecks";
import { formatLength } from "../features/street-lines/geojson";
import { sweptChecks, sweptInput, sweptTiles } from "../features/street-lines/swept";
import type { SweptOutput } from "../features/street-setup/lanes";
import { depotRules, lineVehicle } from "../features/depots/model";
import { type FleetHomes, type FleetInput, homeChecks, homeCheckText } from "../features/depots/fleetHomes";
import { shownDay, streetWeekday } from "../features/timetables/dayTypes";
import { DAY_TYPES } from "../workspace/calendar";
import {
  checkRule,
  checkSettingsFrom,
  ruledSeverity,
  rulesForModes,
  type CheckSetting,
} from "../workspace/checkRules";
import type { PreferencesDoc } from "../workspace/preferences";
import { customFindings, customFindingText, customRulesFrom } from "../workspace/customRules";

/** The tools whose checks an agent can ask for. */
export const CHECK_PARTS = ["street_lines", "railway", "depots", "stop_spacing", "custom_rules"] as const;
export type CheckPart = (typeof CHECK_PARTS)[number];

/** Most street tiles the swept path check of one call loads. */
export const MAX_SWEPT_TILES = 64;
/** Most findings given back. */
export const MAX_DESIGN_FINDINGS = 300;

export interface DesignChecksAsk {
  /** The project's modes (project ids): which rules apply. */
  modes: string[];
  /** The tools to check; absent: all of them. */
  parts?: CheckPart[];
  /** Only this street line (id or name). */
  line?: string;
  /** Also check street lines' swept paths at their turns and stops, as the tool's Swept path does. */
  swept?: boolean;
  /** Also list the findings of rules the project turned off. */
  include_off?: boolean;
  /** Position of the first finding to give, in the order errors, warnings, information (default 0). */
  from?: number;
  /** How many findings to give (default MAX_DESIGN_FINDINGS). */
  count?: number;
}

export type FindingSeverity = "error" | "warning" | "info";

/** One finding as the Checks panel shows it. */
export interface DesignFinding {
  part: CheckPart;
  /** The street line, depot or "railway" it is in. */
  about: string;
  /** The street line's or depot's id. */
  id?: string;
  severity: FindingSeverity;
  /** The severity the tool found, when the project's rule setting shows it another way. */
  found_as?: FindingSeverity;
  /** The design rule, or absent when the finding is not a design rule (it cannot be turned off). */
  rule?: string;
  /** Present with include_off: the rule is turned off, so the Checks panel does not show it. */
  off?: true;
  text: string;
  at?: LonLat;
  /** The street line point's position in its points (from 0), or the railway's station, track or switch id. */
  point?: number;
  element?: number | null;
  /** A railway finding that may be accepted with a reason: pass it to accept_rail_finding as it is. */
  accept?: unknown;
  /** A tight curve counted in its track's grouped error: information whatever its rule's setting. */
  grouped?: true;
}

/** One design rule with the project's setting and how often it is found. */
export interface RuleState {
  id: string;
  label: string;
  cite: string;
  sources: string[];
  /** The project's setting: off, error, warning, info, or "as found". */
  setting: CheckSetting | "as found";
  found: number;
}

export interface DesignChecksDone {
  rules: RuleState[];
  findings: DesignFinding[];
  counts: Record<FindingSeverity, number>;
  /** Findings of rules turned off, left out unless include_off. */
  turned_off: number;
  truncated?: boolean;
  /** How many findings there are in all, the position of the first one given, and where the next piece starts. */
  total: number;
  from: number;
  next_from?: number;
  /** What could not be checked, and why. */
  notes: string[];
}

/** One raw finding from a tool, before the project's settings. */
export interface RawFinding extends Omit<DesignFinding, "severity" | "found_as" | "off"> {
  severity: string;
}

/** What the check needs from outside: the railway and depot tools' findings, and the swept path engine. */
export interface DesignCheckFns {
  /** The saved railway, for the stop spacing of its service lines. */
  railwayDoc: Network | null;
  railway: () => Promise<{ findings: RawFinding[]; notes: string[] } | null>;
  depots: () => Promise<{ name: string; id: string; issues: { severity: string; message: string }[] }[]>;
  /** The Vehicle homes step for the street lines and depots (the Checks panel's Vehicle homes), or null. */
  fleetHomes?: () => Promise<{ input: FleetInput; homes: FleetHomes } | null>;
  swept: (tiles: string[], input: ReturnType<typeof sweptInput>) => Promise<SweptOutput>;
}

const SEVERITY: Record<string, FindingSeverity> = {
  error: "error",
  warn: "warning",
  warning: "warning",
  info: "info",
};

/** Purpose: a street line tool check as a finding. */
function fromLineCheck(line: SavedStreetLine, c: Check): RawFinding {
  return {
    part: "street_lines",
    about: line.name || tNow("street.untitled"),
    ...(line.id ? { id: line.id } : {}),
    severity: c.sev,
    text: c.text,
    ...(c.rule ? { rule: c.rule } : {}),
    ...(c.at ? { at: c.at } : {}),
    // The engine names a point by its id, which stops matching the point's place once points are added or
    // removed; the agent reads the line's points by position, so it is given the position (from 0).
    ...(c.point !== undefined
      ? { point: line.view?.points.find((p) => p.id === c.point)?.seq ?? c.point }
      : {}),
  };
}

/** Purpose: the service checks of the line panel (last after first, a headway of at least a minute) for each day. */
function serviceChecks(line: SavedStreetLine): Check[] {
  const weekday = streetWeekday(line.timing);
  const out: Check[] = [];
  for (const day of DAY_TYPES) {
    if (day !== "weekday" && !line.timing?.days?.[day]) continue;
    const s = shownDay(weekday, line.timing?.days, day);
    const on = day === "weekday" ? "" : ` (${day})`;
    if (s.lastMin <= s.firstMin) out.push({ sev: "error", text: tNow("rail.line.lastAfterFirst") + on });
    if (s.peakHeadwayMin < 1 || s.offPeakHeadwayMin < 1)
      out.push({ sev: "error", text: tNow("rail.line.headwayMin") + on });
  }
  return out;
}

/** Purpose: a street line by id or name. Throws naming the project's lines when there is none. */
function pickLine(lines: readonly SavedStreetLine[], key: string): SavedStreetLine {
  const k = key.trim().toLowerCase();
  const found =
    lines.find((l) => l.id === key) ?? lines.find((l) => (l.name ?? "").trim().toLowerCase() === k);
  if (!found)
    throw new Error(
      `no street line ${key}; the project's street lines: ${lines.map((l) => `${l.id} (${l.name})`).join(", ") || "none"}`,
    );
  return found;
}

/**
 * Purpose: the street line tool's checks of the saved lines (with their swept paths when asked). Output: the raw
 * findings and what could not be checked.
 */
async function streetFindings(
  lines: readonly SavedStreetLine[],
  prefs: PreferencesDoc | null,
  ask: DesignChecksAsk,
  fns: DesignCheckFns,
): Promise<{ findings: RawFinding[]; notes: string[] }> {
  const findings: RawFinding[] = [];
  const notes: string[] = [];
  let tiles = 0;
  for (const line of ask.line ? [pickLine(lines, ask.line)] : lines) {
    // A line with no points: an empty line left behind, as the Checks panel lists it.
    if (!line.view || line.view.points.length === 0) {
      findings.push({
        part: "street_lines",
        about: line.name || tNow("street.untitled"),
        ...(line.id ? { id: line.id } : {}),
        severity: "warning",
        text: tNow("checks.emptyLine", { name: line.name || tNow("street.untitled") }),
      });
      continue;
    }
    for (const c of [...serviceChecks(line), ...lineChecks(line.view)]) findings.push(fromLineCheck(line, c));
    if (!ask.swept || line.view.legs.length === 0) continue;
    const keys = sweptTiles(line.view);
    if (tiles + keys.length > MAX_SWEPT_TILES) {
      notes.push(
        `${line.name}: swept paths not checked, more than ${MAX_SWEPT_TILES} street tiles in one call; check it with line`,
      );
      continue;
    }
    tiles += keys.length;
    try {
      const out = await fns.swept(keys, sweptInput(line.view, lineVehicle(line), depotRules(prefs?.values)));
      for (const c of sweptChecks(out, line.view, tNow)) findings.push(fromLineCheck(line, c));
    } catch (e) {
      notes.push(`${line.name}: swept paths not checked: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { findings, notes };
}

/**
 * Purpose: the Checks panel for an agent. Inputs: the saved street lines and preferences, the ask, and the railway,
 * depot and swept path checks. Output: the rules that apply with the project's settings, and the findings shown as
 * the project wants them (errors first). Throws for a street line that does not exist.
 */
export async function designChecks(
  lines: readonly SavedStreetLine[],
  prefs: PreferencesDoc | null,
  ask: DesignChecksAsk,
  fns: DesignCheckFns,
): Promise<DesignChecksDone> {
  const parts = new Set<CheckPart>(
    ask.line ? ["street_lines", "stop_spacing", "custom_rules"] : (ask.parts ?? CHECK_PARTS),
  );
  const raw: RawFinding[] = [];
  const notes: string[] = [];
  if (parts.has("street_lines")) {
    const s = await streetFindings(lines, prefs, ask, fns);
    raw.push(...s.findings);
    notes.push(...s.notes);
  }
  if (parts.has("railway")) {
    const r = await fns.railway();
    if (r) {
      raw.push(...r.findings);
      notes.push(...r.notes);
    }
  }
  if (parts.has("stop_spacing")) {
    // Stop spacing (design rule stop_spacing), as the Checks panel lists it: a recommendation, or a warning below
    // half the shortest or above twice the longest spacing of the line's mode.
    const only = ask.line ? pickLine(lines, ask.line) : null;
    for (const f of spacingFindings(
      { lines: only ? [only] : [...lines] } as StreetLinesDoc,
      only ? null : fns.railwayDoc,
      prefs?.values,
    ))
      raw.push({
        part: "stop_spacing",
        about: f.line,
        severity: f.far ? "warning" : "info",
        text: tNow(f.flag === "short" ? "checks.spacingShort" : "checks.spacingLong", {
          line: f.line,
          from: f.from,
          to: f.to,
          distance: formatLength(f.distanceM),
          limit: formatLength(f.limitM),
        }),
        rule: "stop_spacing",
      });
  }
  if (parts.has("custom_rules")) {
    // The project's own design rules (Project preferences → Design rules), as the Checks panel lists them, each
    // with the severity its rule chose.
    const only = ask.line ? pickLine(lines, ask.line) : null;
    for (const f of customFindings(
      customRulesFrom(prefs),
      { lines: only ? [only] : [...lines] } as StreetLinesDoc,
      only ? null : fns.railwayDoc,
    ))
      raw.push({
        part: "custom_rules",
        about: f.what.line ?? f.what.station ?? "",
        severity: f.rule.severity,
        text: customFindingText(f, tNow),
      });
  }
  if (parts.has("depots")) {
    for (const d of await fns.depots())
      for (const i of d.issues)
        raw.push({ part: "depots", about: d.name, id: d.id, severity: i.severity, text: i.message });
    // Vehicle homes, as the Checks panel lists them: a line whose vehicles find no depot (every depot that fits
    // is full…), a chosen depot that fails a check, a line split over depots.
    const fleet = await fns.fleetHomes?.();
    if (fleet)
      for (const c of homeChecks(fleet.input, fleet.homes))
        raw.push({ part: "depots", about: c.name, severity: c.severity, text: homeCheckText(c, tNow) });
  }

  const settings = checkSettingsFrom(prefs);
  const found = new Map<string, number>();
  const findings: DesignFinding[] = [];
  let turnedOff = 0;
  for (const f of raw) {
    const sev = SEVERITY[f.severity];
    if (!sev) continue;
    if (f.rule) found.set(f.rule, (found.get(f.rule) ?? 0) + 1);
    // A curve counted in its track's grouped error stays information, as an accepted finding does.
    const shown = ruledSeverity(f.rule, sev, settings, !!f.grouped) as FindingSeverity | "off" | null;
    if (shown === null || shown === "off") {
      turnedOff++;
      if (ask.include_off) findings.push({ ...f, severity: sev, off: true });
      continue;
    }
    findings.push({ ...f, severity: shown, ...(shown !== sev ? { found_as: sev } : {}) });
  }
  const rank: Record<FindingSeverity, number> = { error: 0, warning: 1, info: 2 };
  findings.sort((a, b) => rank[a.severity] - rank[b.severity] || Number(!!a.off) - Number(!!b.off));
  const counts: Record<FindingSeverity, number> = { error: 0, warning: 0, info: 0 };
  for (const f of findings) if (!f.off) counts[f.severity]++;

  // The findings in pieces (Syria, 23 Dec 2026: 3,543 findings, of which only the first 300 could be read).
  const from = ask.from ?? 0;
  const end = Math.min(findings.length, from + (ask.count ?? MAX_DESIGN_FINDINGS));

  const applying = rulesForModes(ask.modes);
  // A rule found in a drawing of a mode the project does not list still shows, as in the panel.
  for (const id of found.keys())
    if (!applying.some((r) => r.id === id)) {
      const r = checkRule(id);
      if (r) applying.push(r);
    }
  return {
    rules: applying.map((r) => ({
      id: r.id,
      label: r.label,
      cite: r.cite,
      sources: r.sources,
      setting: settings[r.id] ?? "as found",
      found: found.get(r.id) ?? 0,
    })),
    findings: findings.slice(from, end),
    counts,
    turned_off: turnedOff,
    ...(end < findings.length ? { truncated: true, next_from: end } : {}),
    total: findings.length,
    from,
    notes,
  };
}
