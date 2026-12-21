import type { DelayShares, JunctionTiming } from "../features/street-lines/types";
import { MIXED_DELAY, PAINTED_DELAY } from "../features/street-setup/model";
import rulesData from "./design-rules.generated.json";
import type { ServiceCalendar, SimulationYears } from "./calendar";
import type { ProjectClimate } from "./climate";
import paramsData from "./parameters.generated.json";
import libraryData from "../features/walk/defaults.generated.json";
import type { SavedDataId } from "./savedFiles";
import type { CheckSetting } from "./checkRules";
import type { CustomRule } from "./customRules";
import type { Level } from "../features/railways/types";

/**
 * The project's preferences document (drawing kind `preferences`): assumption library values the project
 * changes, by assumption id. Values the project leaves alone keep the library's central value.
 */
export interface PreferencesDoc {
  values: Record<string, number>;
  /**
   * Why the project changed a value, by assumption id (optional). The server records it with the change in the
   * project's audit log (who, when, old and new value). Changing the value again clears it.
   */
  reasons?: Record<string, string>;
  /** ISO 4217 code of the currency all money is shown in; absent: each tool shows the country's own. */
  currency?: string;
  /** Catalogue vehicles the project does not use (ids); the line tools leave them out. Absent: all are used. */
  vehiclesOff?: string[];
  /** Switches and crossings the project does not use, and its default turnout per rail mode; absent: all, library's. */
  switches?: { off?: string[]; default_turnout?: Record<string, string> };
  /** Day types, public holidays and service days (calendar.ts); absent: the defaults. */
  calendar?: ServiceCalendar;
  /** Years the multi-year run simulates (calendar.ts `simulationYearsFrom`); absent: the defaults. */
  simulationYears?: SimulationYears;
  /** Monthly air temperatures at the project's location (climate.ts); absent: not fetched yet. */
  climate?: ProjectClimate;
  /** Values of enum and text assumptions the project changes, by assumption id (as `values` for numbers). */
  choices?: Record<string, string>;
  /** How the project's vehicles look in the simulation (Project preferences → Visuals); absent: the defaults. */
  visuals?: VisualsDoc;
  /** Which kinds of data a saved `.mslab` file holds (Project preferences → Saved project files); absent: the defaults. */
  savedFiles?: Partial<Record<SavedDataId, boolean>>;
  /**
   * How the project shows each design rule's findings in Checks, by rule id (checkRules.ts `CheckSetting`); absent:
   * as the tool finds them.
   */
  checks?: Record<string, CheckSetting>;
  /** Design rules the project made itself (Project preferences → Design rules per mode → Checks). */
  customRules?: CustomRule[];
}

/** What a vehicle is doing in the road simulation's replay, which gives its colour. */
export const VEHICLE_STATES = ["on_time", "late", "very_late", "out_of_service", "parked"] as const;
export type VehicleState = (typeof VEHICLE_STATES)[number];

/** Project preferences → Visuals: the colours of the vehicles in the simulation and the delays between them. */
export interface VisualsDoc {
  /** A vehicle in service up to this late (minutes) is on time; early counts as on time. */
  on_time_min?: number;
  /** A vehicle in service up to this late (minutes) is late; later is very late. */
  late_min?: number;
  /** Colour of each vehicle state (`#rrggbb`). */
  colors?: Partial<Record<VehicleState, string>>;
  /**
   * Railway editor: name the station tracks under the pointer where connection points overlap. Only `false` is
   * stored; absent: on.
   */
  track_hint?: boolean;
  /** Colours of the map's helper layers (Map layers), `#rrggbb`; absent: the defaults. */
  map_colors?: Partial<Record<HelperColor, string>>;
  /** Railway editor: the colour of the tracks and stations on each level (`#rrggbb`); absent: the defaults. */
  level_colors?: Partial<Record<Level, string>>;
}

/** The levels a track or station can be on, lowest first (crates/rail-design `Level`). */
export const RAIL_LEVELS: readonly Level[] = [
  "underground2",
  "underground",
  "cutting",
  "street",
  "elevated",
  "elevated2",
];

/**
 * The default level colours (Homlo's pick, 17 Dec): tunnels dark grey, cuttings brown, street level the rails'
 * own colour, +1 blue, +2 dark blue.
 */
export const DEFAULT_LEVEL_COLORS: Record<Level, string> = {
  underground2: "#1f2937",
  underground: "#4b5563",
  cutting: "#8a5a2b",
  street: "#2c3034",
  elevated: "#2563eb",
  elevated2: "#1e3a8a",
};

/** Purpose: the railway editor's level colours: the project's own where it set them, else the defaults. */
export function levelColorsFrom(doc: PreferencesDoc | null | undefined): Record<Level, string> {
  const out = { ...DEFAULT_LEVEL_COLORS };
  for (const k of RAIL_LEVELS) {
    const c = doc?.visuals?.level_colors?.[k];
    if (typeof c === "string" && HEX_COLOR.test(c)) out[k] = c.toLowerCase();
  }
  return out;
}

/** Purpose: the document with one level colour changed; `null` (or the default) puts the default back. */
export function withLevelColor(
  doc: PreferencesDoc | null | undefined,
  level: Level,
  color: string | null,
): PreferencesDoc {
  const visuals: VisualsDoc = { ...(doc?.visuals ?? {}) };
  const colors = { ...(visuals.level_colors ?? {}) };
  if (color && HEX_COLOR.test(color) && color.toLowerCase() !== DEFAULT_LEVEL_COLORS[level])
    colors[level] = color.toLowerCase();
  else delete colors[level];
  if (Object.keys(colors).length) visuals.level_colors = colors;
  else delete visuals.level_colors;
  const next: PreferencesDoc = { ...(doc ?? {}), values: { ...(doc?.values ?? {}) } };
  if (Object.keys(visuals).length) next.visuals = visuals;
  else delete next.visuals;
  return next;
}

/**
 * What the map's helper layers colour: buildings a track or line runs through, touches, tunnels under or comes
 * near (server: street-network/building-clashes.ts), and the streets service lines use at, below and above street
 * level.
 */
export const HELPER_COLORS = [
  "building_through",
  "building_touching",
  "building_under",
  "building_near",
  "street_at_grade",
  "street_below",
  "street_above",
] as const;
export type HelperColor = (typeof HELPER_COLORS)[number];

/** The default helper layer colours: red through, orange touching, purple under, amber near; blue, teal, pink streets. */
export const DEFAULT_HELPER_COLORS: Record<HelperColor, string> = {
  building_through: "#dc2626",
  building_touching: "#ea580c",
  building_under: "#7c3aed",
  building_near: "#f59e0b",
  street_at_grade: "#2563eb",
  street_below: "#0d9488",
  street_above: "#db2777",
};

/** Purpose: the helper layer colours of the project: its own where it set them, else the defaults. */
export function helperColorsFrom(doc: PreferencesDoc | null | undefined): Record<HelperColor, string> {
  const out = { ...DEFAULT_HELPER_COLORS };
  for (const k of HELPER_COLORS) {
    const c = doc?.visuals?.map_colors?.[k];
    if (typeof c === "string" && HEX_COLOR.test(c)) out[k] = c.toLowerCase();
  }
  return out;
}

/** Purpose: the document with one helper layer colour changed; `null` (or the default) puts the default back. */
export function withHelperColor(
  doc: PreferencesDoc | null | undefined,
  key: HelperColor,
  color: string | null,
): PreferencesDoc {
  const visuals: VisualsDoc = { ...(doc?.visuals ?? {}) };
  const colors = { ...(visuals.map_colors ?? {}) };
  if (color && HEX_COLOR.test(color) && color.toLowerCase() !== DEFAULT_HELPER_COLORS[key])
    colors[key] = color.toLowerCase();
  else delete colors[key];
  if (Object.keys(colors).length) visuals.map_colors = colors;
  else delete visuals.map_colors;
  const next: PreferencesDoc = { ...(doc ?? {}), values: { ...(doc?.values ?? {}) } };
  if (Object.keys(visuals).length) next.visuals = visuals;
  else delete next.visuals;
  return next;
}

/** The vehicle colours and delays the simulation uses, every value set. */
export interface VehicleVisuals {
  on_time_min: number;
  late_min: number;
  colors: Record<VehicleState, string>;
}

/** The default vehicle colours and delays: green on time, yellow up to 3 minutes late, red later, greys out of service. */
export const DEFAULT_VEHICLE_VISUALS: VehicleVisuals = {
  on_time_min: 1,
  late_min: 3,
  colors: {
    on_time: "#16a34a",
    late: "#eab308",
    very_late: "#dc2626",
    out_of_service: "#475569",
    parked: "#cbd5e1",
  },
};

/** Longest delay accepted for the vehicle colours, minutes. */
export const MAX_VISUAL_DELAY_MIN = 120;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Purpose: the vehicle colours and delays of the project: its own where it set them, else the defaults. */
export function vehicleVisualsFrom(doc: PreferencesDoc | null | undefined): VehicleVisuals {
  const v = doc?.visuals;
  const min = (x: unknown, fallback: number) =>
    typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.min(MAX_VISUAL_DELAY_MIN, x) : fallback;
  const onTime = min(v?.on_time_min, DEFAULT_VEHICLE_VISUALS.on_time_min);
  const colors = { ...DEFAULT_VEHICLE_VISUALS.colors };
  for (const k of VEHICLE_STATES) {
    const c = v?.colors?.[k];
    if (typeof c === "string" && HEX_COLOR.test(c)) colors[k] = c.toLowerCase();
  }
  return {
    on_time_min: onTime,
    late_min: Math.max(onTime, min(v?.late_min, DEFAULT_VEHICLE_VISUALS.late_min)),
    colors,
  };
}

/**
 * Purpose: the document with the vehicle visuals changed: `null` for a delay or colour puts the default back.
 * Values equal to the default are not stored; an empty `visuals` is removed.
 */
export function withVehicleVisuals(
  doc: PreferencesDoc | null | undefined,
  change: {
    on_time_min?: number | null;
    late_min?: number | null;
    colors?: Partial<Record<VehicleState, string | null>>;
  },
): PreferencesDoc {
  const cur = doc?.visuals ?? {};
  // Every other visual setting (track hint, map and level colours, and any added later) stays as it is.
  const out: VisualsDoc = { ...cur };
  delete out.on_time_min;
  delete out.late_min;
  delete out.colors;
  const delay = (key: "on_time_min" | "late_min") => {
    const v = key in change ? change[key] : cur[key];
    if (typeof v === "number" && Number.isFinite(v) && v !== DEFAULT_VEHICLE_VISUALS[key])
      out[key] = Math.min(MAX_VISUAL_DELAY_MIN, Math.max(0, v));
  };
  delay("on_time_min");
  delay("late_min");
  const colors: Partial<Record<VehicleState, string>> = {};
  for (const k of VEHICLE_STATES) {
    const c = change.colors && k in change.colors ? change.colors[k] : cur.colors?.[k];
    if (typeof c === "string" && HEX_COLOR.test(c) && c.toLowerCase() !== DEFAULT_VEHICLE_VISUALS.colors[k])
      colors[k] = c.toLowerCase();
  }
  if (Object.keys(colors).length) out.colors = colors;
  const next: PreferencesDoc = { ...(doc ?? {}), values: { ...(doc?.values ?? {}) } };
  if (Object.keys(out).length) next.visuals = out;
  else delete next.visuals;
  return next;
}

/** Purpose: whether the railway editor names the station tracks under the pointer: on unless the project switched it off. */
export function trackHintFrom(doc: PreferencesDoc | null | undefined): boolean {
  return doc?.visuals?.track_hint !== false;
}

/** Purpose: the document with the railway editor's track hint switched on or off; on is the default and not stored. */
export function withTrackHint(doc: PreferencesDoc | null | undefined, on: boolean): PreferencesDoc {
  const visuals: VisualsDoc = { ...(doc?.visuals ?? {}) };
  if (on) delete visuals.track_hint;
  else visuals.track_hint = false;
  const next: PreferencesDoc = { ...(doc ?? {}), values: { ...(doc?.values ?? {}) } };
  if (Object.keys(visuals).length) next.visuals = visuals;
  else delete next.visuals;
  return next;
}

/** The delays in traffic a project can change, with the library's values. */
export const DELAY_PREFS = [
  {
    id: "street.mixed_traffic_delay_share",
    key: "mixed_traffic",
    library: MIXED_DELAY,
    label: "prefs.delayMixed",
  },
  { id: "street.bus_lane_delay_share", key: "bus_lane", library: PAINTED_DELAY, label: "prefs.delayLane" },
] as const;

/** Largest delay share accepted (three times the free-flow running time). */
export const MAX_DELAY_SHARE = 3;

/** Purpose: the value of an assumption for this project, or `undefined` when the library's applies. */
export function prefValue(doc: PreferencesDoc | null | undefined, id: string): number | undefined {
  const v = doc?.values?.[id];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** Purpose: the delays in traffic the tools use: the project's where it set them, else the library's. */
export function delaysFrom(doc: PreferencesDoc | null | undefined): DelayShares {
  const out = { mixed_traffic: MIXED_DELAY, bus_lane: PAINTED_DELAY };
  for (const p of DELAY_PREFS) {
    const v = prefValue(doc, p.id);
    if (v !== undefined) out[p.key] = Math.min(MAX_DELAY_SHARE, Math.max(0, v));
  }
  return out;
}

/** Preference id of the distance within which stops with the same name are one station. */
export const SAME_NAME_PREF = "journey.same_name_station_m";

/** The assumption library's same-name station distance in metres (`journey.same_name_station_m`). */
export const LIBRARY_SAME_NAME_M = (libraryData as { same_name_station_m: number }).same_name_station_m;

/**
 * Purpose: the distance in metres within which stops with the same name are one station, for the schematic
 * map, the journey planner and the benefits and ridership networks: the project's value, else the library's.
 */
export function sameNameStationM(values: PreferencesDoc["values"] | undefined): number {
  const v = values?.[SAME_NAME_PREF];
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : LIBRARY_SAME_NAME_M;
}

/**
 * Purpose: the document with one value set, or removed (`null`) so the library's applies again. The reason given
 * for the project's value stays while the project has a value of its own: the field saves at each keystroke, so a
 * corrected digit would otherwise wipe it (Syria test run, B040). It goes with the value when that is removed.
 */
export function withPref(
  doc: PreferencesDoc | null | undefined,
  id: string,
  value: number | null,
): PreferencesDoc {
  const values = { ...(doc?.values ?? {}) };
  if (value === null) delete values[id];
  else values[id] = value;
  const next: PreferencesDoc = { ...(doc ?? {}), values };
  if (value === null && doc?.reasons?.[id] !== undefined) {
    const reasons = { ...doc.reasons };
    delete reasons[id];
    if (Object.keys(reasons).length) next.reasons = reasons;
    else delete next.reasons;
  }
  return next;
}

/** Longest reason accepted for a change of value (the API refuses longer ones). */
export const MAX_REASON = 500;

/** Purpose: the reason the project gave for its value of an assumption, or `""`. */
export function reasonOf(doc: PreferencesDoc | null | undefined, id: string): string {
  const r = doc?.reasons?.[id];
  return typeof r === "string" ? r : "";
}

/** Purpose: the document with the reason for one value set, or removed when blank. */
export function withReason(
  doc: PreferencesDoc | null | undefined,
  id: string,
  reason: string,
): PreferencesDoc {
  const reasons = { ...(doc?.reasons ?? {}) };
  const text = reason.trim().slice(0, MAX_REASON);
  if (text) reasons[id] = text;
  else delete reasons[id];
  const next: PreferencesDoc = { ...(doc ?? {}), values: { ...(doc?.values ?? {}) } };
  if (Object.keys(reasons).length) next.reasons = reasons;
  else delete next.reasons;
  return next;
}

/** One design rule of the railway design tool, with the library's values per rail mode. */
export interface DesignRule {
  /** Design value name in the rail engine (crates/rail-design ModeParams). */
  field: string;
  label: string;
  unit: string;
  /** A rail engine value (ModeParams); false for the platform accessibility rules the web app checks (the engine ignores those). */
  engine: boolean;
  /** Library key and [low, central, high] per rail mode. */
  modes: Record<string, { key: string; values: [number, number, number] }>;
}

/** Design rules the project can change per rail mode (tools/design-rules/export_defaults.py). */
export const DESIGN_RULES = (rulesData as unknown as { rules: DesignRule[] }).rules;

/** Every numeric design value of the rail engine and its library key, per rail mode. */
const ENGINE_KEYS = (rulesData as unknown as { engine_keys: Record<string, Record<string, string>> })
  .engine_keys;
/** The rail engine's text design values (electrification, colour, level crossings, signalling) and their keys. */
const ENGINE_TEXT_KEYS = (rulesData as unknown as { engine_text_keys: Record<string, string> })
  .engine_text_keys;

/** Purpose: the preference id of a design rule's value for a mode, for example `mode.min_curve_radius_m.tram`. */
export function rulePrefId(rule: DesignRule, mode: string): string | null {
  const m = rule.modes[mode];
  return m ? `${m.key}.${mode}` : null;
}

/**
 * Purpose: the design values the project changes, as the rail engine takes them (`<mode>.<field>`, for
 * example `tram.min_radius_m`). Values the project leaves alone are absent, so the library's apply.
 */
export function designValuesFrom(doc: PreferencesDoc | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  // A value for the mode wins over one for every mode (Project preferences → All parameters).
  const pick = (key: string, mode: string) => prefValue(doc, `${key}.${mode}`) ?? prefValue(doc, key);
  for (const rule of DESIGN_RULES) {
    for (const [mode, m] of Object.entries(rule.modes)) {
      const v = pick(m.key, mode);
      if (v !== undefined && v > 0) out[`${mode}.${rule.field}`] = v;
    }
  }
  for (const [mode, fields] of Object.entries(ENGINE_KEYS)) {
    for (const [field, key] of Object.entries(fields)) {
      const id = `${mode}.${field}`;
      if (id in out) continue;
      const v = pick(key, mode);
      if (v !== undefined && v >= 0) out[id] = v;
    }
  }
  return out;
}

/**
 * Purpose: the rail engine's text design values the project sets (Project preferences → All parameters), by
 * `<field>` for every mode and `<mode>.<field>` for one mode, for example `tram.electrification`.
 */
export function designTextsFrom(doc: PreferencesDoc | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, key] of Object.entries(ENGINE_TEXT_KEYS)) {
    for (const [id, v] of Object.entries(doc?.choices ?? {})) {
      if (typeof v !== "string" || !v.trim()) continue;
      if (id === key) out[field] = v;
      else if (id.startsWith(`${key}.`) && id.slice(key.length + 1) in ENGINE_KEYS)
        out[`${id.slice(key.length + 1)}.${field}`] = v;
    }
  }
  return out;
}

/**
 * Purpose: the assumption library's [low, high] of a design rule for a mode, to flag a drawn value far
 * outside it (a platform 2,020 m long). `undefined` when the rule or mode is unknown or has one value only.
 */
export function ruleRange(field: string, mode: string): readonly [number, number] | undefined {
  const lib = DESIGN_RULES.find((r) => r.field === field)?.modes[mode]?.values;
  return lib && lib[0] !== lib[2] ? [lib[0], lib[2]] : undefined;
}

/**
 * Purpose: a design rule's value for a mode, from the values `designValuesFrom` gives (`<mode>.<field>`): the
 * project's where it set one, else the library's central value. `undefined` when the rule or mode is unknown.
 */
export function ruleValue(
  values: Readonly<Record<string, number>> | null | undefined,
  field: string,
  mode: string,
): number | undefined {
  const lib = DESIGN_RULES.find((r) => r.field === field)?.modes[mode];
  if (!lib) return undefined;
  const own = values?.[`${mode}.${field}`];
  return typeof own === "number" && Number.isFinite(own) && own > 0 ? own : lib.values[1];
}

/** Purpose: the catalogue vehicles the project does not use. */
export function vehiclesOffFrom(doc: PreferencesDoc | null | undefined): ReadonlySet<string> {
  return new Set(Array.isArray(doc?.vehiclesOff) ? doc.vehiclesOff.filter((x) => typeof x === "string") : []);
}

/** Purpose: the document with catalogue vehicles used (`on`) or not; an empty list is removed. */
export function withVehicles(
  doc: PreferencesDoc | null | undefined,
  ids: readonly string[],
  on: boolean,
): PreferencesDoc {
  const off = new Set(vehiclesOffFrom(doc));
  for (const id of ids) {
    if (on) off.delete(id);
    else off.add(id);
  }
  const next: PreferencesDoc = { ...(doc ?? {}), values: { ...(doc?.values ?? {}) } };
  if (off.size) next.vehiclesOff = [...off].sort();
  else delete next.vehiclesOff;
  return next;
}

/**
 * Purpose: the vehicles a line tool offers: those the project uses, plus `keep` (the vehicle a line already
 * has) so an existing line keeps showing it. When the project uses none of the list, all of it.
 */
export function usedVehicles<T extends { id: string }>(
  list: readonly T[],
  off: ReadonlySet<string>,
  keep?: string | null,
): T[] {
  const used = list.filter((v) => !off.has(v.id) || v.id === keep);
  return used.some((v) => !off.has(v.id)) ? used : [...list];
}

/** A switch or crossing of the catalogue the railway editor places (turnouts and slips). */
export interface CatalogueSwitch {
  id: string;
  label: string;
  element: "turnout" | "single_slip" | "double_slip";
  typical_modes: string[];
  crossing_ratio_n: number | null;
  radius_m: number | null;
  diverging_speed_kmh: number | null;
}

/** Turnouts and slips of the switches and crossings catalogue (tools/design-rules/export_defaults.py). */
export const CATALOGUE_SWITCHES = (rulesData as unknown as { switches: CatalogueSwitch[] }).switches;
/** The library's default turnout per rail mode. */
export const LIBRARY_DEFAULT_TURNOUT = (rulesData as unknown as { default_turnout: Record<string, string> })
  .default_turnout;

/** Purpose: the project's choice from the switches and crossings catalogue, as the rail engine takes it. */
export function switchChoiceFrom(doc: PreferencesDoc | null | undefined): {
  off: string[];
  default_turnout: Record<string, string>;
} {
  const s = doc?.switches;
  const off = Array.isArray(s?.off) ? s.off.filter((x) => typeof x === "string") : [];
  const dt: Record<string, string> = {};
  for (const [m, id] of Object.entries(s?.default_turnout ?? {})) if (typeof id === "string") dt[m] = id;
  return { off: [...new Set(off)].sort(), default_turnout: dt };
}

/** Purpose: the document with the switch choice replaced; an empty choice is removed. */
function withSwitchChoice(
  doc: PreferencesDoc | null | undefined,
  c: { off: string[]; default_turnout: Record<string, string> },
): PreferencesDoc {
  const next: PreferencesDoc = { ...(doc ?? {}), values: { ...(doc?.values ?? {}) } };
  const sw: NonNullable<PreferencesDoc["switches"]> = {};
  if (c.off.length) sw.off = [...c.off].sort();
  if (Object.keys(c.default_turnout).length) sw.default_turnout = c.default_turnout;
  if (sw.off || sw.default_turnout) next.switches = sw;
  else delete next.switches;
  return next;
}

/** Purpose: the document with catalogue switches used (`on`) or not. */
export function withSwitches(
  doc: PreferencesDoc | null | undefined,
  ids: readonly string[],
  on: boolean,
): PreferencesDoc {
  const c = switchChoiceFrom(doc);
  const off = new Set(c.off);
  for (const id of ids) {
    if (on) off.delete(id);
    else off.add(id);
  }
  return withSwitchChoice(doc, { ...c, off: [...off] });
}

/** Purpose: the document with a mode's default turnout set, or back to the library's (`null`). */
export function withDefaultTurnout(
  doc: PreferencesDoc | null | undefined,
  mode: string,
  id: string | null,
): PreferencesDoc {
  const c = switchChoiceFrom(doc);
  const dt = { ...c.default_turnout };
  if (id === null || id === LIBRARY_DEFAULT_TURNOUT[mode]) delete dt[mode];
  else dt[mode] = id;
  return withSwitchChoice(doc, { ...c, default_turnout: dt });
}

/** One parameter of the assumption library, as Project Preferences → Parameters lists it. */
export interface LibraryParam {
  /** Library key, also the preference id for every mode. */
  id: string;
  label: string;
  /** Library group (assumptions/parameters/*.yaml), in English. */
  group: string;
  unit: string;
  kind: "number" | "enum" | "string";
  options?: string[];
  /** [low, central, high] for numbers, the value for enum and text; by mode, "*" for every mode not listed. */
  values: Record<string, [number, number, number] | string>;
  /** Values for a traction (battery, diesel…) that has its own entry. */
  traction?: Record<string, [number, number, number] | string>;
  /** The plugin whose parameter it is (cable cars, ferries…); absent for the library's own. */
  plugin?: string;
}

const PARAMS_DATA = paramsData as unknown as { groups: string[]; params: LibraryParam[] };
/** Every parameter of the assumption library (tools/parameters/export_defaults.py), in group order. */
export const LIBRARY_PARAMS = PARAMS_DATA.params;
/** The library's groups in their order. */
export const PARAM_GROUPS = PARAMS_DATA.groups;

/** Purpose: the library's value of a parameter for a mode ("*": every mode) or, given, a traction. */
export function paramLibrary(
  p: LibraryParam,
  mode: string,
  traction?: string,
): [number, number, number] | string {
  return (traction ? p.traction?.[traction] : undefined) ?? p.values[mode] ?? (p.values["*"] as never);
}

/**
 * Purpose: the preference id of a parameter's project value for a mode or a traction, `key` for every mode.
 * The same ids the tools read, for example `mode.dwell_s.tram`.
 */
export function paramPrefId(key: string, mode: string, traction?: string): string {
  if (traction) return `${key}.${traction}`;
  return mode === "*" ? key : `${key}.${mode}`;
}

/** Purpose: the project's value of an enum or text assumption, or `undefined` when the library's applies. */
export function choiceValue(doc: PreferencesDoc | null | undefined, id: string): string | undefined {
  const v = doc?.choices?.[id];
  return typeof v === "string" ? v : undefined;
}

/** Purpose: the document with one enum or text value set, or removed (`null`) so the library's applies. */
export function withChoice(
  doc: PreferencesDoc | null | undefined,
  id: string,
  value: string | null,
): PreferencesDoc {
  const choices = { ...(doc?.choices ?? {}) };
  if (value === null) delete choices[id];
  else choices[id] = value;
  const next: PreferencesDoc = { ...(doc ?? {}), values: { ...(doc?.values ?? {}) } };
  if (Object.keys(choices).length) next.choices = choices;
  else delete next.choices;
  return next;
}

/**
 * Purpose: the central value a project uses for a number parameter of the library: its own value for the
 * mode, else its own for every mode, else the library's. Example: `paramNumber("analysis.gap_cell_m", prefs)`.
 */
export function paramNumber(key: string, values: PreferencesDoc["values"] | undefined, mode = "*"): number {
  for (const id of mode === "*" ? [key] : [`${key}.${mode}`, key]) {
    const v = values?.[id];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
  }
  const p = LIBRARY_PARAMS.find((x) => x.id === key);
  const lib = p ? paramLibrary(p, mode) : undefined;
  if (!Array.isArray(lib)) throw new Error(`no number parameter ${key} in the assumption library`);
  return lib[1];
}

/** The preference id of the driving side of buses, BRT and trolleybuses (assumption library). */
export const DRIVING_SIDE_PREF = "street.driving_side";

/**
 * Countries and territories (ISO 3166-1 alpha-2) where traffic keeps to the left. Every other country keeps to
 * the right.
 */
// prettier-ignore
const LEFT_HAND_COUNTRIES = new Set([
  // Europe
  "GB", "IE", "MT", "CY", "IM", "JE", "GG",
  // Africa
  "BW", "KE", "LS", "MW", "MU", "MZ", "NA", "SC", "ZA", "SZ", "TZ", "UG", "ZM", "ZW", "SH",
  // Asia
  "BD", "BT", "BN", "HK", "IN", "ID", "JP", "MO", "MY", "MV", "NP", "PK", "SG", "LK", "TH", "TL",
  // Americas
  "AG", "BS", "BB", "DM", "GD", "GY", "JM", "KN", "LC", "VC", "SR", "TT", "AI", "BM", "VG", "KY", "MS", "TC",
  "VI", "FK",
  // Oceania and the Indian Ocean
  "AU", "NZ", "FJ", "KI", "NR", "PG", "WS", "SB", "TO", "TV", "CK", "NU", "NF", "PN", "TK", "CX", "CC", "IO",
]);

/** Purpose: the side traffic keeps to in a country (ISO alpha-2), or null when the code is not a country code. */
export function countryDrivingSide(country: string | null | undefined): "left" | "right" | null {
  if (!country || !/^[A-Za-z]{2}$/.test(country)) return null;
  return LEFT_HAND_COUNTRIES.has(country.toUpperCase()) ? "left" : "right";
}

/**
 * Purpose: the document with the driving side of the project's country (`countryDrivingSide`) when the project
 * has not set one; unchanged when it has, or when the country is not known.
 */
export function withCountryDrivingSide(
  doc: PreferencesDoc | null | undefined,
  country: string | null | undefined,
): PreferencesDoc | null {
  if (choiceValue(doc, DRIVING_SIDE_PREF) !== undefined) return doc ?? null;
  const side = countryDrivingSide(country);
  return side ? withChoice(doc, DRIVING_SIDE_PREF, side) : (doc ?? null);
}

/**
 * Purpose: the street rules of the project (Project preferences) for the street line tool: driving side
 * (`street.driving_side`), station grouping (`analysis.station_grouping_m`) and the detour warning
 * (`street.detour_warn_m`), the directness check (`street.directness_warn_ratio`, `street.directness_min_m`) and
 * the stop near a junction check (`street.stop_junction_clearance_m`).
 * Values the project leaves alone are the library's.
 */
export function streetRulesFrom(doc: PreferencesDoc | null | undefined): {
  traffic_side: "right" | "left";
  grouping_distance_m: number;
  detour_warn_m: number;
  directness_warn_ratio: number;
  directness_min_m: number;
  stop_junction_clearance_m: number;
} {
  const side = choiceValue(doc, "street.driving_side");
  const p = LIBRARY_PARAMS.find((x) => x.id === "street.driving_side");
  const lib = p ? paramLibrary(p, "*") : "right";
  return {
    traffic_side: (side ?? lib) === "left" ? "left" : "right",
    grouping_distance_m: paramNumber("analysis.station_grouping_m", doc?.values),
    detour_warn_m: paramNumber("street.detour_warn_m", doc?.values),
    directness_warn_ratio: paramNumber("street.directness_warn_ratio", doc?.values),
    directness_min_m: paramNumber("street.directness_min_m", doc?.values),
    stop_junction_clearance_m: paramNumber("street.stop_junction_clearance_m", doc?.values),
  };
}

/** Purpose: the central value of a library parameter for every mode, 0 when it is not a number. */
function libraryCentral(id: string): number {
  const p = LIBRARY_PARAMS.find((x) => x.id === id);
  const v = p ? paramLibrary(p, "*") : undefined;
  return Array.isArray(v) ? v[1] : 0;
}

/**
 * Purpose: the expected waits of a bus at junctions the street line tool adds to running times, and the share
 * of the main roads' traffic delay that is waiting at lights: the project's values where it set them, else
 * the library's.
 */
export function junctionTimingFrom(doc: PreferencesDoc | null | undefined): JunctionTiming {
  const v = (id: string) => Math.max(0, prefValue(doc, id) ?? libraryCentral(id));
  return {
    waits: {
      signals_s: v("street.junction_wait_signals_s"),
      stop_s: v("street.junction_wait_stop_s"),
      all_way_stop_s: v("street.junction_wait_all_way_stop_s"),
      zebra_s: v("street.junction_wait_zebra_s"),
      zebra_person_s: v("street.zebra_person_hold_s"),
      people_per_hour: v("road.crossing_pedestrians_per_hour"),
    },
    signal_share: Math.min(1, v("street.mixed_traffic_signal_share")),
  };
}
