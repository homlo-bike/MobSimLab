/**
 * Project preferences for an agent: read the assumption library's parameters with the project's own values (as
 * All parameters lists them: low, central and high by mode, the unit, the project's value and whether it is
 * outside the library's range), and change them as the page does (`withPref`, `withChoice`), with a reason;
 * and the other sections: currency, the price conversion, vehicles and switches used, the calendar's country, holidays and weekend,
 * the simulation years, the Visuals and which data a saved `.mslab` file holds.
 */
import {
  LIBRARY_PARAMS,
  PARAM_GROUPS,
  type LibraryParam,
  paramLibrary,
  paramPrefId,
  type PreferencesDoc,
  VEHICLE_STATES,
  withChoice,
  withPref,
} from "../workspace/preferences";
import {
  calendarFrom,
  englishParamLabel,
  MAX_YEARS,
  type Holiday,
  type ServiceCalendar,
  weekendOf,
} from "../workspace/calendar";
import { SAVED_DATA_IDS, type SavedDataId } from "../workspace/savedFiles";
import { RATE_PREF } from "../features/costs/currency";
import { PRICE_PREFS } from "../features/costs/economy";
import {
  CHECK_SETTINGS,
  checkRule,
  checkSettingsFrom,
  withCheckSetting,
  type CheckSetting,
} from "../workspace/checkRules";

/** Most parameters one read lists. */
export const MAX_READ_PARAMS = 400;

/** One value an agent sets: a number, an enum or text value, or null for the library's. */
export interface ValueAsk {
  key: string;
  /** A mode ("*" or absent: every mode). */
  mode?: string;
  traction?: string;
  value: number | string | null;
  reason?: string;
}

export type PreferencesAsk =
  | { action: "read"; keys?: string[]; group?: string; search?: string; changed_only?: boolean }
  | {
      action: "set";
      values?: ValueAsk[];
      currency?: string | null;
      prices?: PricesAsk;
      vehicles_off?: string[];
      vehicles_on?: string[];
      switches_off?: string[];
      switches_on?: string[];
      default_turnout?: Record<string, string | null>;
      calendar?: {
        country?: string | null;
        region?: string | null;
        add_holidays?: Holiday[];
        remove_dates?: string[];
        restore_dates?: string[];
        weekend?: { rest: number; second?: number | null } | null;
      };
      simulation_years?: { first: number; last: number } | null;
      visuals?: {
        on_time_min?: number | null;
        late_min?: number | null;
        colors?: Record<string, string | null>;
      };
      saved_files?: Record<string, boolean | null>;
      /** Design rules: off, or always an error, a warning or a recommendation (info); null: as the tool finds. */
      checks?: Record<string, CheckSetting | null>;
    };

/**
 * The project's own price conversion (Project preferences → Country and prices); null goes back to the
 * World Bank's value. `currency_rate` is the rate of a project currency other than the country's own.
 */
export interface PricesAsk {
  ppp?: number | null;
  exchange_rate?: number | null;
  price_rise?: number | null;
  currency_rate?: number | null;
  reason?: string;
}

/** The preference id of each value of `PricesAsk`. */
const PRICE_IDS = {
  ppp: PRICE_PREFS.ppp,
  exchange_rate: PRICE_PREFS.fx,
  price_rise: PRICE_PREFS.escalation,
  currency_rate: RATE_PREF,
} as const;

/** Why a currency_rate may do nothing: the country's own currency takes the exchange rate. */
const CURRENCY_RATE_NOTE =
  "currency_rate is used only while the project's currency is not the currency of the country the costs are " +
  "priced in; for that currency every amount uses exchange_rate (or the World Bank's), and currency_rate is ignored";

/** One parameter as the agent reads it. */
export interface ParamRead {
  key: string;
  label: string;
  group: string;
  unit: string;
  kind: LibraryParam["kind"];
  options?: string[];
  plugin?: string;
  /** By mode ("*": every mode not listed): the library's [low, central, high], or its enum or text value. */
  library: Record<string, [number, number, number] | string>;
  /** The project's own values by preference id (key, key.mode or key.traction). */
  project: Record<string, number | string>;
  reasons?: Record<string, string>;
  /** Project values outside the library's low–high range (allowed; the page flags them). */
  outside?: string[];
}

export interface PreferencesDone {
  doc: PreferencesDoc | null;
  /** What the agent should know about the change. */
  notes?: string[];
  params?: ParamRead[];
  groups?: string[];
  /** The other sections as they are now. */
  settings?: Record<string, unknown>;
  changed?: string[];
  truncated?: boolean;
}

const BY_KEY = new Map(LIBRARY_PARAMS.map((p) => [p.id, p]));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Purpose: a parameter with the project's values. */
function readParam(p: LibraryParam, doc: PreferencesDoc | null): ParamRead {
  const project: Record<string, number | string> = {};
  const reasons: Record<string, string> = {};
  const outside: string[] = [];
  const ids = [
    ...Object.keys(p.values).map((m) => [paramPrefId(p.id, m), m, undefined] as const),
    ...Object.keys(p.traction ?? {}).map((t) => [paramPrefId(p.id, "*", t), "*", t] as const),
  ];
  for (const [id, mode, traction] of ids) {
    const v = p.kind === "number" ? doc?.values?.[id] : doc?.choices?.[id];
    if (v === undefined) continue;
    project[id] = v;
    if (doc?.reasons?.[id]) reasons[id] = doc.reasons[id];
    const lib = paramLibrary(p, mode, traction);
    if (
      typeof v === "number" &&
      Array.isArray(lib) &&
      lib[0] !== lib[2] &&
      (v < lib[0] - 1e-9 || v > lib[2] + 1e-9)
    )
      outside.push(id);
  }
  return {
    key: p.id,
    // Named after the project's weekend days where they move a weekend day type (the ridership shares).
    label: englishParamLabel(p.id, p.label, weekendOf(calendarFrom(doc))),
    group: p.group,
    unit: p.unit,
    kind: p.kind,
    ...(p.options ? { options: p.options } : {}),
    ...(p.plugin ? { plugin: p.plugin } : {}),
    library: {
      ...p.values,
      ...Object.fromEntries(Object.entries(p.traction ?? {}).map(([t, v]) => [`traction:${t}`, v])),
    },
    project,
    ...(Object.keys(reasons).length ? { reasons } : {}),
    ...(outside.length ? { outside } : {}),
  };
}

/** Purpose: the sections besides the parameters, as they are now. */
function settingsOf(doc: PreferencesDoc | null): Record<string, unknown> {
  const cal = doc?.calendar;
  const v = doc?.values ?? {};
  const prices: Record<string, number | null> = {};
  const priceReasons: Record<string, string> = {};
  for (const [k, id] of Object.entries(PRICE_IDS)) {
    prices[k] = typeof v[id] === "number" ? v[id] : null;
    if (doc?.reasons?.[id]) priceReasons[k] = doc.reasons[id];
  }
  return {
    currency: doc?.currency ?? null,
    prices: {
      ...prices,
      ...(Object.keys(priceReasons).length ? { reasons: priceReasons } : {}),
      ...(prices.currency_rate !== null ? { currency_rate_note: CURRENCY_RATE_NOTE } : {}),
    },
    vehicles_off: doc?.vehiclesOff ?? [],
    switches: doc?.switches ?? {},
    calendar: cal
      ? {
          country: cal.country ?? null,
          region: cal.region ?? null,
          added: cal.added ?? [],
          removed: cal.removed ?? [],
          weekend: cal.weekend ?? null,
        }
      : null,
    simulation_years: doc?.simulationYears ?? null,
    visuals: doc?.visuals ?? {},
    saved_files: doc?.savedFiles ?? {},
    checks: checkSettingsFrom(doc),
  };
}

/**
 * Purpose: carry out an agent's preferences step. Output: the preferences to save (null for a read) and what
 * was read or changed. Throws with a message for the agent.
 */
export function preferencesChange(saved: PreferencesDoc | null, ask: PreferencesAsk): PreferencesDone {
  if (ask.action === "read") {
    if (ask.group && !PARAM_GROUPS.includes(ask.group))
      throw new Error(`no group ${ask.group}; the groups: ${PARAM_GROUPS.join(", ")}`);
    const unknown = (ask.keys ?? []).filter((k) => !BY_KEY.has(k));
    if (unknown.length)
      throw new Error(`no parameter ${unknown.join(", ")}; read by group or search to find keys`);
    const q = ask.search?.trim().toLowerCase();
    let list = ask.keys?.length ? ask.keys.map((k) => BY_KEY.get(k)!) : LIBRARY_PARAMS;
    if (ask.group) list = list.filter((p) => p.group === ask.group);
    const weekend = weekendOf(calendarFrom(saved));
    if (q)
      list = list.filter(
        (p) =>
          p.id.toLowerCase().includes(q) ||
          englishParamLabel(p.id, p.label, weekend).toLowerCase().includes(q),
      );
    let params = list.map((p) => readParam(p, saved));
    if (ask.changed_only) params = params.filter((p) => Object.keys(p.project).length);
    return {
      doc: null,
      params: params.slice(0, MAX_READ_PARAMS),
      groups: PARAM_GROUPS,
      settings: settingsOf(saved),
      ...(params.length > MAX_READ_PARAMS ? { truncated: true } : {}),
    };
  }

  let doc: PreferencesDoc = structuredClone(saved ?? { values: {} });
  doc.values ??= {};
  const changed: string[] = [];
  for (const v of ask.values ?? []) {
    const p = BY_KEY.get(v.key);
    if (!p) throw new Error(`no parameter ${v.key}; read_project_values lists the keys`);
    const mode = v.mode ?? "*";
    if (v.traction && !p.traction?.[v.traction])
      throw new Error(
        `${v.key} has no traction ${v.traction}; it has: ${Object.keys(p.traction ?? {}).join(", ") || "none"}`,
      );
    if (!v.traction && mode !== "*" && !(mode in p.values) && !("*" in p.values))
      throw new Error(`${v.key} has no mode ${mode}; it has: ${Object.keys(p.values).join(", ")}`);
    const id = paramPrefId(v.key, mode, v.traction);
    if (p.kind === "number") {
      if (v.value !== null && (typeof v.value !== "number" || !Number.isFinite(v.value)))
        throw new Error(`${v.key} takes a number (${p.unit})`);
      const lows = [
        ...Object.values(p.values).flatMap((x) => (Array.isArray(x) ? [x[0]] : [])),
        ...Object.values(p.traction ?? {}).flatMap((x) => (Array.isArray(x) ? [x[0]] : [])),
      ];
      if (typeof v.value === "number" && v.value < Math.min(0, ...lows))
        throw new Error(`${v.key} cannot be below ${Math.min(0, ...lows)}`);
      doc = withPref(doc, id, v.value as number | null);
    } else {
      if (v.value !== null && typeof v.value !== "string") throw new Error(`${v.key} takes text`);
      if (typeof v.value === "string" && p.kind === "enum" && p.options && !p.options.includes(v.value))
        throw new Error(`${v.key} is one of ${p.options.join(", ")}`);
      doc = withChoice(doc, id, v.value as string | null);
    }
    if (v.value !== null && v.reason?.trim())
      doc = { ...doc, reasons: { ...(doc.reasons ?? {}), [id]: v.reason.trim() } };
    changed.push(id);
  }

  if (ask.currency !== undefined) {
    if (ask.currency !== null && !/^[A-Z]{3}$/.test(ask.currency))
      throw new Error("currency is an ISO 4217 code such as EUR");
    if (ask.currency === null) delete doc.currency;
    else doc.currency = ask.currency;
    changed.push("currency");
  }
  if (ask.prices) {
    const { reason, ...values } = ask.prices;
    for (const [k, value] of Object.entries(values)) {
      const id = PRICE_IDS[k as keyof typeof PRICE_IDS];
      if (!id) throw new Error(`prices has ${Object.keys(PRICE_IDS).join(", ")} and reason`);
      if (value === undefined) continue;
      if (value !== null && (typeof value !== "number" || !Number.isFinite(value) || value <= 0))
        throw new Error(`prices.${k} is a number above 0, or null for the World Bank's value`);
      doc = withPref(doc, id, value);
      if (value !== null && reason?.trim())
        doc = { ...doc, reasons: { ...(doc.reasons ?? {}), [id]: reason.trim() } };
      changed.push(id);
    }
  }
  if (ask.vehicles_off || ask.vehicles_on) {
    const off = new Set(doc.vehiclesOff ?? []);
    for (const id of ask.vehicles_off ?? []) off.add(id);
    for (const id of ask.vehicles_on ?? []) off.delete(id);
    if (off.size) doc.vehiclesOff = [...off];
    else delete doc.vehiclesOff;
    changed.push("vehicles");
  }
  if (ask.switches_off || ask.switches_on || ask.default_turnout) {
    const sw = { ...(doc.switches ?? {}) };
    const off = new Set(sw.off ?? []);
    for (const id of ask.switches_off ?? []) off.add(id);
    for (const id of ask.switches_on ?? []) off.delete(id);
    if (off.size) sw.off = [...off];
    else delete sw.off;
    const dt = { ...(sw.default_turnout ?? {}) };
    for (const [mode, id] of Object.entries(ask.default_turnout ?? {})) {
      if (id === null) delete dt[mode];
      else dt[mode] = id;
    }
    if (Object.keys(dt).length) sw.default_turnout = dt;
    else delete sw.default_turnout;
    if (Object.keys(sw).length) doc.switches = sw;
    else delete doc.switches;
    changed.push("switches");
  }
  if (ask.calendar) {
    const c = ask.calendar;
    const cal: ServiceCalendar = { ...(doc.calendar ?? {}) };
    if (c.country !== undefined) {
      if (c.country !== null && !/^[A-Z]{2}$/.test(c.country))
        throw new Error("country is an ISO 3166-1 code such as DE");
      if (c.country === null) delete cal.country;
      else if (c.country !== cal.country) {
        cal.country = c.country;
        // Another country's holidays are fetched again by the page.
        delete cal.fetched;
        delete cal.region;
      }
    }
    if (c.region !== undefined) {
      if (c.region !== null && !/^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(c.region))
        throw new Error("region is an ISO 3166-2 code such as DE-BY");
      if (c.region === null) delete cal.region;
      else cal.region = c.region;
    }
    if (c.add_holidays?.length) {
      for (const h of c.add_holidays)
        if (!DATE.test(h.date) || !h.name?.trim())
          throw new Error("a holiday has a date YYYY-MM-DD and a name");
      const added = (cal.added ?? []).filter((h) => !c.add_holidays!.some((x) => x.date === h.date));
      cal.added = [...added, ...c.add_holidays.map((h) => ({ date: h.date, name: h.name.trim() }))].sort(
        (a, b) => a.date.localeCompare(b.date),
      );
    }
    if (c.remove_dates?.length || c.restore_dates?.length) {
      for (const d of [...(c.remove_dates ?? []), ...(c.restore_dates ?? [])])
        if (!DATE.test(d)) throw new Error("dates are YYYY-MM-DD");
      const removed = new Set(cal.removed ?? []);
      // A day the project added goes; a fetched one is marked as not counting.
      for (const d of c.remove_dates ?? []) {
        if (cal.added?.some((h) => h.date === d)) cal.added = cal.added.filter((h) => h.date !== d);
        else removed.add(d);
      }
      for (const d of c.restore_dates ?? []) removed.delete(d);
      if (removed.size) cal.removed = [...removed].sort();
      else delete cal.removed;
    }
    if (c.weekend !== undefined) {
      if (c.weekend === null) delete cal.weekend;
      else {
        const ok = (d: unknown) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6;
        if (
          !ok(c.weekend.rest) ||
          (c.weekend.second != null && (!ok(c.weekend.second) || c.weekend.second === c.weekend.rest))
        )
          throw new Error("weekend days are 0 (Sunday) to 6 (Saturday), two different days");
        cal.weekend = {
          rest: c.weekend.rest,
          ...(c.weekend.second != null ? { second: c.weekend.second } : {}),
        };
      }
    }
    doc.calendar = cal;
    changed.push("calendar");
  }
  if (ask.simulation_years !== undefined) {
    const y = ask.simulation_years;
    if (y === null) delete doc.simulationYears;
    else {
      if (!(
        Number.isInteger(y.first) &&
        Number.isInteger(y.last) &&
        y.first >= 1900 &&
        y.last <= 2200 &&
        y.first <= y.last
      ))
        throw new Error("simulation years are whole years from 1900 to 2200, first before last");
      if (y.last - y.first + 1 > MAX_YEARS) throw new Error(`at most ${MAX_YEARS} simulation years`);
      doc.simulationYears = { first: y.first, last: y.last };
    }
    changed.push("simulation_years");
  }
  if (ask.visuals) {
    const vis = { ...(doc.visuals ?? {}) };
    for (const k of ["on_time_min", "late_min"] as const) {
      const v = ask.visuals[k];
      if (v === undefined) continue;
      if (v !== null && !(v >= 0 && v <= 240)) throw new Error(`${k} is 0 to 240 minutes`);
      if (v === null) delete vis[k];
      else vis[k] = v;
    }
    if (ask.visuals.colors) {
      const colors = { ...(vis.colors ?? {}) } as Record<string, string>;
      for (const [k, v] of Object.entries(ask.visuals.colors)) {
        if (!(VEHICLE_STATES as readonly string[]).includes(k))
          throw new Error(`colours are for ${VEHICLE_STATES.join(", ")}`);
        if (v !== null && !/^#[0-9a-fA-F]{6}$/.test(v)) throw new Error("a colour is #rrggbb");
        if (v === null) delete colors[k];
        else colors[k] = v;
      }
      vis.colors = colors;
    }
    if ((vis.on_time_min ?? 0) > (vis.late_min ?? Infinity))
      throw new Error("on_time_min is at most late_min");
    doc.visuals = vis;
    changed.push("visuals");
  }
  if (ask.saved_files) {
    const sf = { ...(doc.savedFiles ?? {}) };
    for (const [k, v] of Object.entries(ask.saved_files)) {
      if (!(SAVED_DATA_IDS as readonly string[]).includes(k))
        throw new Error(`saved files are some of ${SAVED_DATA_IDS.join(", ")}`);
      if (v === null) delete sf[k as SavedDataId];
      else sf[k as SavedDataId] = v;
    }
    doc.savedFiles = sf;
    changed.push("saved_files");
  }
  if (ask.checks) {
    let next = doc;
    for (const [id, v] of Object.entries(ask.checks)) {
      if (!checkRule(id))
        throw new Error(`no design rule ${id}; read_project_values or check_design_rules lists them`);
      if (v !== null && !CHECK_SETTINGS.includes(v))
        throw new Error(`a design rule is ${CHECK_SETTINGS.join(", ")} or null (as found)`);
      next = withCheckSetting(next, id, v);
    }
    if (next.checks) doc.checks = next.checks;
    else delete doc.checks;
    changed.push("checks");
  }
  if (!changed.length) throw new Error("nothing to change");
  const keys = [...new Set((ask.values ?? []).map((v) => v.key))];
  return {
    doc,
    changed,
    ...(typeof ask.prices?.currency_rate === "number" ? { notes: [CURRENCY_RATE_NOTE] } : {}),
    params: keys.map((k) => readParam(BY_KEY.get(k)!, doc)),
    settings: settingsOf(doc),
  };
}
