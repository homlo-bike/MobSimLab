/**
 * The project runs bundle's set-up and what its parts share (apps/web/src/server/projectRuns.ts is the bundle's
 * entry): the engines' WebAssembly modules instantiated once per thread, the project's documents as the API hands
 * them over, the open project's settings set for one build, and the railway built once for the Tables tab.
 */
import { initSync as initDepot } from "../../wasm/depot-layout/depot_layout_wasm.js";
import { initSync as initRail } from "../../wasm/rail-design/rail_design_wasm.js";
import { initSync as initPlanner } from "../../wasm/journey-planner/journey_planner_wasm.js";
import { initSync as initEnergy } from "../../wasm/energy/energy_wasm.js";
import { initSync as initGtfs } from "../../wasm/gtfs/gtfs_wasm.js";
import { initSync as initKits } from "../../wasm/mode-kits/mode_kits_wasm.js";
import { initSync as initNoise } from "../../wasm/noise/noise_wasm.js";
import { buildWithTerrain } from "../../features/railways/terrainTiles";
import {
  dayEngineLines,
  type DayPublications,
  publishOptionsFrom,
} from "../../features/timetables/railPublish";
import { DAY_TYPES } from "../../workspace/calendar";
import { type AppraisalFacts } from "../../features/appraisal/inputs";
import { type BenefitIndicators } from "../../features/benefits/data";
import { countryOfCurrency } from "../../features/costs/currencies";
import { chosenCurrency, countryRate, type ProjectCurrency, RATE_PREF } from "../../features/costs/currency";
import { type CountryEconomy, type PlaceCountry, type Prices } from "../../features/costs/economy";
import { libraryValue } from "../../features/costs/params";
import { loadRailEngine } from "../../features/railways/engine";
import { railValues, setProjectRailRules } from "../../features/railways/projectRules";
import type { LineReport, LonLat, Network, RailView } from "../../features/railways/types";
import { buildRailway } from "../../features/tables/railBuild";
import type { SavedPluginLine } from "../../kits/saved";
import { paramValue as benefitParam } from "../../features/benefits/params";
import { projectTimetable } from "../../features/benefits/timetable";
import { baseTimetable } from "../../features/timetables/scenarioTimetables";
import { periodWindows, transitOf } from "../../features/demand/bundle";
import {
  type DemandRidership,
  demandRidership,
  lineDepartures as demandDepartures,
  withFrequency,
} from "../../features/demand/ridership";
import { fleetFrom } from "../../features/fleet/model";
import { setOwnVehicles } from "../../features/fleet/registry";
import { setProjectServiceDay } from "../../features/journey-planner/network";
import type { Timetable } from "../../features/journey-planner/types";
import { baseOf, onePerPlace, type ScenarioListDoc } from "../../features/scenarios/model";
import { type SavedStreetLine } from "../../features/street-lines/saved";
import type { JunctionSetup, StreetSetup } from "../../features/street-setup/types";
import { initSync as initStreets } from "../../wasm/street-routing/street_routing_wasm.js";
import { initSync as initGeometry } from "../../wasm/street-geometry/street_geometry_wasm.js";
import { lineToolId } from "../../kits/saved";
import {
  PLUGINS,
  pluginsOfProject,
  pluginTools,
  type ProjectPlugin,
  setActivePlugins,
} from "../../plugins/registry";
import { calendarFrom, serviceDayFor } from "../../workspace/calendar";
import {
  delaysFrom,
  designTextsFrom,
  designValuesFrom,
  type PreferencesDoc,
  switchChoiceFrom,
} from "../../workspace/preferences";

export let depotReady = false;
export let railReady = false;
export let plannerReady = false;
export let energyReady = false;
export let gtfsReady = false;
export let streetsReady = false;
export let geometryReady = false;
export let kitsReady = false;
export let noiseReady = false;

/** An engine's WebAssembly file: its bytes, or the module compiled from them. */
type Engine = Uint8Array | WebAssembly.Module;

/**
 * Purpose: instantiate the depot layout, rail design, journey planner, energy and GTFS engines' WebAssembly
 * modules (once per thread). The page's loaders then find them ready instead of fetching them.
 * Inputs: the bytes of depot_layout_wasm_bg.wasm, rail_design_wasm_bg.wasm, journey_planner_wasm_bg.wasm,
 * energy_wasm_bg.wasm and gtfs_wasm_bg.wasm, which the build copies next to this bundle, or each one compiled
 * (the API compiles them once and gives every build thread the same modules).
 */
export function initEngines(
  depot: Engine,
  rail?: Engine,
  planner?: Engine,
  energy?: Engine,
  gtfs?: Engine,
  streets?: Engine,
  geometry?: Engine,
  kits?: Engine,
  noise?: Engine,
): void {
  if (!depotReady) initDepot({ module: depot });
  depotReady = true;
  if (rail && !railReady) initRail({ module: rail });
  railReady ||= !!rail;
  if (planner && !plannerReady) initPlanner({ module: planner });
  plannerReady ||= !!planner;
  if (energy && !energyReady) initEnergy({ module: energy });
  energyReady ||= !!energy;
  if (gtfs && !gtfsReady) initGtfs({ module: gtfs });
  gtfsReady ||= !!gtfs;
  if (streets && !streetsReady) initStreets({ module: streets });
  streetsReady ||= !!streets;
  if (geometry && !geometryReady) initGeometry({ module: geometry });
  geometryReady ||= !!geometry;
  if (kits && !kitsReady) initKits({ module: kits });
  kitsReady ||= !!kits;
  if (noise && !noiseReady) initNoise({ module: noise });
  noiseReady ||= !!noise;
}

/** The project's saved documents a road run reads, by drawing kind (as the API keeps them). */
export interface ProjectDocs {
  railway?: unknown;
  "street-lines"?: unknown;
  depots?: unknown;
  "street-setups"?: unknown;
  "junction-setups"?: unknown;
  preferences?: unknown;
  fleet?: unknown;
  "rail-timetable"?: unknown;
  "plugin-lines"?: unknown;
  regions?: unknown;
  benefits?: unknown;
  costs?: unknown;
  demand?: unknown;
  schematic?: unknown;
  fares?: unknown;
  appraisal?: unknown;
  scenarios?: unknown;
  "gtfs-network"?: unknown;
  "traffic-counts"?: unknown;
  "signal-corridors"?: unknown;
}

/**
 * Purpose: the project's street setups for what works on the whole project: one per street, the base scenario's own
 * where scenarios set a street up apart. Inputs: the project's documents, or one scenario's own.
 */
export function streetSetupsOf(docs: ProjectDocs): StreetSetup[] {
  const all = (docs["street-setups"] ?? []) as StreetSetup[];
  return [...onePerPlace("street-setups", all, baseOf(docs.scenarios as ScenarioListDoc | null))];
}

/** Purpose: the project's junction setups, one per junction, as `streetSetupsOf`. */
export function junctionSetupsOf(docs: ProjectDocs): JunctionSetup[] {
  const all = (docs["junction-setups"] ?? []) as JunctionSetup[];
  return [...onePerPlace("junction-setups", all, baseOf(docs.scenarios as ScenarioListDoc | null))];
}

/** The riders of the latest full simulation's Ridership step, as the API has them. */
export interface DemandRunIn {
  id: string;
  finishedAt: string | null;
  status: string;
  result: unknown;
}

/** Purpose: the open project's service day, own vehicles and plugins, set for one build and reset after. */
export async function inProject<T>(
  prefs: PreferencesDoc | null,
  fleet: unknown,
  plugins: readonly ProjectPlugin[],
  f: () => Promise<T>,
): Promise<T> {
  setProjectServiceDay(serviceDayFor(calendarFrom(prefs), "weekday"));
  setOwnVehicles(fleet ? fleetFrom(fleet as never).vehicles : []);
  setActivePlugins(pluginsOfProject(plugins));
  try {
    return await f();
  } finally {
    setProjectServiceDay(null);
    setOwnVehicles([]);
    setActivePlugins(PLUGINS);
  }
}

/**
 * Purpose: the project's network timetable as the Workspace has it (street lines, the base scenario's latest Run's
 * rail trains, as the runs' riders are the base's, and the plugin lines of the tools the project has on).
 */
export function networkTimetable(docs: ProjectDocs, lines: SavedStreetLine[]): Timetable | null {
  const on = pluginTools().map((t) => t.id);
  const saved = ((docs["plugin-lines"] as { tools?: Record<string, { line: unknown }> } | null)?.tools ??
    {}) as Record<string, { line: unknown }>;
  const plugin = Object.entries(saved)
    .filter(([key]) => lineToolId(key, on) !== null)
    .map(([, x]) => x.line)
    .filter((l) => l !== null && l !== undefined);
  return projectTimetable(lines, baseTimetable(docs["rail-timetable"], docs.scenarios), plugin as never);
}

/** Purpose: the demand run's ridership moved with the frequency elasticity, as the Workspace uses it. */
export function usedRidership(
  run: DemandRunIn | null,
  timetable: Timetable | null,
  prefs: PreferencesDoc | null,
): DemandRidership | null {
  if (!run || run.status !== "done" || !run.result) return null;
  const r = demandRidership(run.id, run.finishedAt, run.result as never);
  if (!r.departures) return r;
  const w = periodWindows(prefs);
  const hours = Object.fromEntries(Object.entries(w).map(([k, [a, b]]) => [k, (b - a) / 3600]));
  const now = demandDepartures(transitOf(timetable, prefs).lines, hours);
  const e = benefitParam("benefit.ridership.frequency_elasticity", "*", prefs?.values)[1];
  return withFrequency(r, now, e);
}

/** The price base year of the unit costs (as the cost tables have it). */
export const BASE_YEAR = libraryValue("cost.price_base_year", "*")[1];

/** The data the cost tables ask the API for, answered by the API with the project's kept figures. */
export interface CostApi {
  /** The country a point lies in. */
  countryAt(at: LonLat): Promise<PlaceCountry>;
  /** A country's PPP factor, exchange rate and the US GDP deflator for a price base year. */
  economy(code: string, baseYear: number): Promise<CountryEconomy>;
  /** A country's figures for the benefit tables (GDP per person for the value of land). */
  indicators(code: string): Promise<BenefitIndicators>;
  /** Ground heights at points, m (null without data), from the project's terrain source. */
  heights(points: LonLat[]): Promise<(number | null)[]>;
  /** What the appraisal and the energy section fit to a country (the grid's emission intensity among them). */
  appraisal(code: string): Promise<AppraisalFacts>;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The railway as the engine builds it with its terrain heights, with its service lines as published. */
export interface RailBuilt {
  rail: { view: RailView; reports: Record<string, LineReport> } | null;
  /** The weekday timetable the build published, when it published one. */
  timetable?: Timetable | null;
  /** Why the railway could not be built, when it could not. */
  note: string | null;
}

/** Purpose: the project's street lines as saved. */
export function streetLinesOf(docs: ProjectDocs): SavedStreetLine[] {
  return ((docs["street-lines"] as { lines?: SavedStreetLine[] } | null)?.lines ?? []) as SavedStreetLine[];
}

/** Purpose: the saved plugin lines of the tools the project has on (call within `inProject`). */
export function pluginLinesOn(docs: ProjectDocs): Record<string, SavedPluginLine> {
  const on = pluginTools().map((t) => t.id);
  const saved = ((docs["plugin-lines"] as { tools?: Record<string, SavedPluginLine> } | null)?.tools ??
    {}) as Record<string, SavedPluginLine>;
  return Object.fromEntries(Object.entries(saved).filter(([key]) => lineToolId(key, on) !== null));
}

/**
 * Purpose: build the project's railway once for the Tables tab, with its design rules, vehicles and plugins set
 * as the Workspace sets them, its terrain heights from the API and its service lines published on a weekday.
 * Output: the build, or null without track or when it failed (with why).
 */
export async function builtRail(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  api: Pick<CostApi, "heights">,
): Promise<RailBuilt> {
  const railway = (docs.railway ?? null) as Network | null;
  if (!railway?.tracks.length) return { rail: null, note: null };
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  setProjectRailRules({
    values: railValues(designValuesFrom(prefs), designTextsFrom(prefs), delaysFrom(prefs)),
    switchChoice: switchChoiceFrom(prefs),
  });
  try {
    return await inProject(prefs, docs.fleet, plugins, async () => {
      try {
        const b = await buildRailway(railway, loadRailEngine, (points) => api.heights(points));
        return { rail: { view: b.view, reports: b.reports }, timetable: b.timetable ?? null, note: null };
      } catch (e) {
        return {
          rail: null,
          note: `the railway could not be built (${errorText(e)}): its tracks are measured and costed without the engine's design and service`,
        };
      }
    });
  } finally {
    setProjectRailRules(null);
  }
}

/**
 * Purpose: the project's currency and its rate per US$, as Project preferences has it: for the currency of the
 * country the costs are priced in, that country's exchange rate (`local`); for another, the project's own rate,
 * else the World Bank's exchange rate of the country that uses the currency (the US$ is 1). Null when the
 * project chose none, or the rate is missing (said in `notes`).
 */
export async function projectCurrency(
  prefs: PreferencesDoc | null,
  api: CostApi,
  notes: string[],
  local: Prices | null = null,
): Promise<ProjectCurrency | null> {
  const chosen = chosenCurrency(prefs);
  if (!chosen) return null;
  if (chosen === "USD") return { code: "USD", perUsd: 1, year: null, own: false };
  const ofCountry = countryRate(chosen, local);
  if (ofCountry) {
    const old = prefs?.values?.[RATE_PREF];
    if (typeof old === "number" && old > 0)
      notes.push(
        `the project's own rate of ${old} ${chosen} per US$ (currency.per_usd) is not used: ${chosen} is the currency of the country the costs are priced in, so its exchange rate of Country and prices (${ofCountry.perUsd} per US$) converts every amount`,
      );
    return ofCountry;
  }
  const ownRaw = prefs?.values?.[RATE_PREF];
  if (typeof ownRaw === "number" && Number.isFinite(ownRaw) && ownRaw > 0)
    return { code: chosen, perUsd: ownRaw, year: null, own: true };
  const country = countryOfCurrency(chosen);
  try {
    const fx = country ? (await api.economy(country, BASE_YEAR)).fx : null;
    if (fx && fx.value > 0) return { code: chosen, perUsd: fx.value, year: fx.year, own: false };
  } catch {
    // Missing below.
  }
  notes.push(`no exchange rate for the project's currency ${chosen}: amounts stay in the country's currency`);
  return null;
}

/** Purpose: run `f` with the project's rail design rules set, as the Workspace sets them, and reset after. */
export async function withRailRules<T>(docs: ProjectDocs, f: () => Promise<T>): Promise<T> {
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  setProjectRailRules({
    values: railValues(designValuesFrom(prefs), designTextsFrom(prefs), delaysFrom(prefs)),
    switchChoice: switchChoiceFrom(prefs),
  });
  try {
    return await f();
  } finally {
    setProjectRailRules(null);
  }
}

/**
 * Purpose: the railway's service on each day type as the timetables publish it: the railway built with its terrain
 * heights, then each day type's lines published (call within `inProject`, with the rail rules set).
 * Output: the publications (empty without track or lines) and why they failed, or null.
 */
export async function dayPublications(
  railway: Network | null,
  cal: ReturnType<typeof calendarFrom>,
  values: Record<string, number> | undefined,
  heights: (points: LonLat[]) => Promise<(number | null)[]>,
): Promise<{ publications: DayPublications; error: string | null }> {
  const publications: DayPublications = {};
  const lines = railway ? DAY_TYPES.map((d) => [d, dayEngineLines(railway, d, cal, values)] as const) : [];
  if (!railway?.tracks.length || !lines.some(([, l]) => l.length)) return { publications, error: null };
  const engine = await loadRailEngine();
  try {
    await buildWithTerrain(engine, railway, heights);
    const options = publishOptionsFrom(values);
    for (const [day, dayLines] of lines)
      if (dayLines.length) publications[day] = engine.publishLines(dayLines, day, options);
    return { publications, error: null };
  } catch (e) {
    return { publications: {}, error: errorText(e) };
  } finally {
    engine.dispose();
  }
}

/** Reads the street tiles the street line tool loads, from the API (`GET /api/street-network/tiles`). */
export interface StreetTileApi {
  /** OSM XML of tile x/y at zoom 14; the main roads only where the project holds the tile at main roads. */
  streetTile(x: number, y: number): Promise<string>;
}
