/**
 * The Simulator tab's road run as the page builds it, for the API (MCP `start_road_run`), and the Tables tab's
 * cost estimate as the page works it out (MCP `get_cost_tables`). Built by `vite build -c vite.runs.config.ts`
 * into apps/api/wasm/project-runs, so an agent's run is the same run a planner starts with the same project (the
 * same lines, depots, street and junction setups, depot layouts and dwells from passengers), and its costs the
 * costs the planner reads.
 *
 * It runs in a worker thread of the API, one project at a time: the project's weekday service day, own vehicles
 * and plugins are set for the whole module, as the Workspace sets them for the open project. The data the page
 * asks the API for (country figures, population, buildings and places of a tile, terrain heights) the thread asks
 * the API for.
 */
import {
  initSync as initDepot,
  analyse_depot,
  assign_fleet,
  generate_layout,
  size_depot,
} from "../wasm/depot-layout/depot_layout_wasm.js";
import { designChecks as checkDesign, type DesignChecksAsk, type DesignChecksDone } from "./designChecks";
import { countsOf, takeSnapshot, type Snapshot } from "../features/other-projects/snapshot";
import type { Drawing, DrawingKind } from "../projects/drawings";
import { tableChange, type TableAsk, type TableDocs } from "./tableSettings";
import { schematicChange, type SchematicAsk, type SchematicDone } from "./schematicEdit";
import { fleetChange, type FleetAsk, type FleetDone } from "./fleetEdit";
import { preferencesChange, type PreferencesAsk, type PreferencesDone } from "./preferencesEdit";
import { corridorChange, type CorridorAsk, type CorridorDone } from "./corridorEdit";
import type { SignalCorridorsDoc } from "../features/signal-plan/types";
import { depotChange, type DepotEditAsk, type DepotEditDone } from "./depotEdit";
import { initSync as initRail } from "../wasm/rail-design/rail_design_wasm.js";
import { initSync as initPlanner } from "../wasm/journey-planner/journey_planner_wasm.js";
import { initSync as initEnergy } from "../wasm/energy/energy_wasm.js";
import { initSync as initGtfs } from "../wasm/gtfs/gtfs_wasm.js";
import {
  build_span_line,
  build_water_line,
  estimate_zone,
  initSync as initKits,
  simulate_zone,
} from "../wasm/mode-kits/mode_kits_wasm.js";
import {
  type PluginLineFns,
  pluginLineChange,
  type PluginLinesAsk,
  type PluginLinesDone,
} from "./pluginLines";
import type { PluginLinesDoc } from "../kits/saved";
import { NoiseEstimator, initSync as initNoise } from "../wasm/noise/noise_wasm.js";
import { computeNoise } from "../features/noise/compute";
import { engineRunner } from "../features/noise/engine";
import { pluginSources } from "../features/noise/sources";
import type { NoiseBuilding } from "../features/noise/types";
import { fetchPopulationOver, type PopulationAnswer as PeopleGrid } from "../features/noise/population";
import { resultToJson } from "../projects/results";
import type { ScenariosDoc } from "../features/tables/scenarioModel";
import { CURRENT, type NoiseMapAsk, noiseChoices, noiseInputs, noiseSummary } from "./noiseRun";
import { SPAN_TERRAIN_SPACING_M } from "../kits/lineSave";
import type { Surroundings, WaterBreakwater, WaterBridge, WaterLock } from "../kits/types";
import type { TerrainProfiles } from "../terrain/terrain";
import { demandTiles, MAX_DEMAND_TILES } from "../features/demand/api";
import { estimateZones, lineCapacities, makeBundle, withStepFree } from "../features/demand/bundle";
import { observedForRun } from "../features/demand/Calibration";
import { centreTile, loadZoneData } from "../features/demand/load";
import { demandValue, demandValues } from "../features/demand/params";
import { activeZones, type DemandDoc, hexZones, linePoints } from "../features/demand/zones";
import { partStepFree, schematicNetwork } from "../features/schematic/lines";
import { buildDrawnNetwork, type DrawnNetwork, drawnProblem } from "../features/capacity/drawn";
import { projectRunSettings } from "../features/capacity/projectSettings";
import {
  buildPlan,
  type CalendarPlan,
  dayFigures,
  FIGURES,
  MAX_DAYS,
  periodsFor,
  type RunMode,
  weatherPeriods,
} from "../features/calendar-run/model";
import {
  hvacFullKwhFromService,
  hvacFullKwhPerDay,
  libValue,
  switchKwhPerFrostDay,
  weatherPlan,
  weatherSettings,
} from "../features/calendar-run/weather";
import { weekdayServiceHours } from "../features/costs/model";
import {
  buildWithTerrain,
  type HeightsSource,
  type TileHeightsFetcher,
} from "../features/railways/terrainTiles";
import { dayShares } from "../features/timetables/feed";
import { dayEngineLines, type DayPublications, publishOptionsFrom } from "../features/timetables/railPublish";
import { DAY_TYPES, simulationYearsFrom } from "../workspace/calendar";
import { climateFrom } from "../workspace/climate";
import { networkPolylines, weightedClimates } from "../workspace/climateZones";
import {
  type AppraisalFacts,
  appraisalLines,
  countryFacts,
  mcaLines,
  uncostedLines,
  withEnergyAndBuild,
} from "../features/appraisal/inputs";
import {
  affordability,
  type Appraisal,
  type AppraisalDoc,
  type AppraisalInput,
  type AppraisalRow,
  appraise,
  type Affordability,
  MCA_CORE,
  mca,
  type McaResult,
  paramValue as appraisalParam,
  previousModes,
} from "../features/appraisal/model";
import { EQUITY_ELASTICITY, whoGains, type WhoGains, zoneIncomes } from "../features/appraisal/equity";
import { type Confidence, confidence, type ConfidenceOf } from "../features/appraisal/confidence";
import { type Relatable, relatable } from "../features/appraisal/units";
import { withBase } from "../features/appraisal/vsBase";
import { GRID, libraryRange, ownValue as energyOwn } from "../features/energy/params";
import { networkKey, type TestArchive } from "../features/capacity/testSummary";
import { resultFromJson } from "../projects/results";
import { type Figures, figures, type Scenario as SavedScenario } from "../features/tables/scenarioModel";
import { energyInputs } from "../features/energy/EnergySection";
import { loadWasmEnergy } from "../features/energy/engine";
import { energyInTables } from "../features/energy/params";
import type { EnergyEstimate } from "../features/energy/types";
import { type LineFact, lineFacts } from "../features/tables/lineFacts";
import { exportFile, type GisFormat } from "../features/gis-export/GisExport";
import { projectLayers } from "../features/gis-export/layers";
import { loadStreetInfos } from "../features/street-lines/engine";
import type { StreetInfo } from "../features/street-setup/types";
import { drawMapView, MAX_VIEW_TILES, type MapView, type MapViewAsk, viewTiles } from "./mapView";
import { localStamp } from "../features/railways/AlignmentExports";
import { loadAllTerrain } from "../features/railways/terrainTiles";
import type { LinePaths } from "../features/railways/linePaths";
import type { DepotsDoc } from "../features/depots/types";
import { fileName } from "../features/schematic/export";
import { allDays, type LineBlocks, linesOn } from "../features/timetables/TimetableTables";
import { timetableCsv, type LineDayTrips } from "../features/timetables/departures";
import { feedHolidays } from "../features/timetables/feed";
import { feedFileName, pluginRouteTypes } from "../features/gtfs/GtfsSection";
import { loadWasmGtfs } from "../features/gtfs/engine";
import { writeZip } from "../features/gtfs/zip";
import { paramValue as costParam } from "../features/costs/params";
import { TERMINAL_WAIT_PREF } from "../workspace/editedElsewhere";
import { activePlugins } from "../plugins/registry";
import { zonesToGeoJson } from "../features/demand/zones";
import { roadTables } from "../features/road-sim/export";
import { parquetFile } from "../features/road-sim/parquet";
import type { Replay, RoadResult } from "../features/road-sim/types";
import { zipFiles } from "../features/gis-export/formats";
import { clock } from "../features/journey-planner/format";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NetworkMap } from "../features/schematic/NetworkMap";
import { StripMap } from "../features/schematic/StripMap";
import { EMPTY_SCHEMATIC, LABEL_SIZE, labelSizeOf } from "../features/schematic/common";
import {
  type LineProfile,
  pluginVehicleFacts,
  profilePoints,
  withPluginVehicles,
  withRailDetails,
} from "../features/schematic/details";
import { MIN_NAME_PX, pngScale } from "../features/schematic/export";
import { waterBox, type WaterBox, type WaterShapes } from "../features/schematic/water";
import type { RailBuild } from "../features/tables/railBuild";
import { RAIL_MODES } from "../features/railways/modes";
import { MODES as STREET_MODES } from "../features/street-lines/modes";
import { findMode } from "../plugins/registry";
import {
  fareEstimate,
  type FareEstimate,
  type FareInput,
  type FaresDoc,
  type FareStructure,
  lineTrips,
  YEARS as FARE_YEARS,
} from "../features/fares/model";
import type { SchematicDoc } from "../features/schematic/common";
import { defaultOrigin, layout } from "../features/schematic/layout";
import type { PluginLineInput } from "../features/journey-planner/network";
import { type Quantities, quantities } from "../features/tables/quantities";
import {
  catchment,
  catchments,
  estimate as benefitEstimate,
  type Estimate as BenefitEstimate,
  prepare,
  prepareValues,
} from "../features/benefits/model";
import { catchmentTiles, loadTiles, MAX_TILES, type PopulationAnswer } from "../features/benefits/data";
import { networkOf } from "../features/benefits/network";
import { accessByScenario, spendingFrom } from "../features/benefits/run";
import { loadWasmReach } from "../features/journey-planner/engine";
import { withDemandRidership } from "../features/demand/ridership";
import { tNow } from "../i18n/i18n";
import { type FileImportAsk, type FileImportDone, importFile } from "./importFiles";
import {
  changeLayout,
  readLayout,
  type StreetLayoutAsk,
  type StreetLayoutChange,
  type StreetLayoutRead,
} from "./streetLayout";
import {
  type FindingsPage,
  MAX_FINDINGS,
  pageFindings,
  type RailArea,
  type RailEditAsk,
  type RailEditDone,
  type RailExisting,
  type RailPublishDone,
  railwayChange,
  railwayExisting as existingRailways,
  railwayCheck,
  railwayPinned,
  railwayPublishing,
} from "./railEdit";
import { railwayIn, type StageAsk, type StageDone, stageOf, stageResult } from "./railStages";
import { type StreetLineVersion, streetStageResult } from "./streetStages";
import { scenarioView } from "../features/scenarios/model";
import { type BenefitIndicators, countryFigures } from "../features/benefits/data";
import { countryOfCurrency } from "../features/costs/currencies";
import {
  chosenCurrency,
  convertTo,
  countryCurrency,
  type ProjectCurrency,
  RATE_PREF,
} from "../features/costs/currency";
import { type CountryEconomy, type PlaceCountry, type Prices, pricesFrom } from "../features/costs/economy";
import { landValueAt } from "../features/costs/land";
import { type Estimate as CostEstimate, estimate, isConstruction, sum } from "../features/costs/model";
import { libraryValue, type Triple } from "../features/costs/params";
import { loadRailEngine } from "../features/railways/engine";
import { railValues, setProjectRailRules } from "../features/railways/projectRules";
import type { AlignmentFormat, LineReport, LonLat, Network, RailView } from "../features/railways/types";
import { buildRailway } from "../features/tables/railBuild";
import { ferryLines } from "../features/tables/ferries";
import { ropewayLines } from "../features/tables/ropeways";
import type { SavedPluginLine } from "../kits/saved";
import { type BenefitsApi, inBatches } from "../features/benefits/data";
import type { BenefitsDoc } from "../features/benefits/formulas";
import { paramValue as benefitParam } from "../features/benefits/params";
import type { Region } from "../features/benefits/regions";
import { projectTimetable } from "../features/benefits/timetable";
import { loadZones, type RidershipZones } from "../features/capacity/ridership";
import { periodWindows, transitOf } from "../features/demand/bundle";
import {
  type DemandRidership,
  demandRidership,
  lineDepartures as demandDepartures,
  withFrequency,
} from "../features/demand/ridership";
import type { DepotEngine, SavedDepot } from "../features/depots/types";
import { type FleetDoc, fleetFrom } from "../features/fleet/model";
import { type FleetHomes, fleetInput } from "../features/depots/fleetHomes";
import { setOwnVehicles } from "../features/fleet/registry";
import { setProjectServiceDay } from "../features/journey-planner/network";
import type { Timetable } from "../features/journey-planner/types";
import { passengerDwells } from "../features/road-sim/dwells";
import { analysedDepots, buildScenario } from "../features/road-sim/scenario";
import {
  newLineId,
  nextLineColor,
  type SavedPoint,
  type SavedStreetLine,
  type StreetLinesDoc,
  type UnroutedParts,
  unroutedParts,
} from "../features/street-lines/saved";
import { loadWasmEngine } from "../features/street-lines/engine";
import { DEFAULT_TIMING, fullTiming, type Timing } from "../features/street-lines/modes";
import {
  type NightBand,
  type ShortTurn,
  timingBands,
  validNight,
  turnsOnNewPoints,
  validShortTurn,
} from "../features/street-lines/serviceBands";
import { lineChecks, lineStats } from "../features/street-lines/summary";
import { tileX, tileY } from "../features/street-lines/tiles";
import type { LineView, Mode, PointKind } from "../features/street-lines/types";
import { distanceM } from "../map/geo";
import { initSync as initStreets } from "../wasm/street-routing/street_routing_wasm.js";
import { initSync as initGeometry, StreetGeometry } from "../wasm/street-geometry/street_geometry_wasm.js";
import type { SweptOutput } from "../features/street-setup/lanes";
import type { JunctionSetup, StreetSetup } from "../features/street-setup/types";
import { lineToolId, pluginLineOf } from "../kits/saved";
import {
  PLUGINS,
  pluginsOfProject,
  pluginTools,
  type ProjectPlugin,
  projectValues,
  setActivePlugins,
} from "../plugins/registry";
import { calendarFrom, serviceDayFor, weekendOf } from "../workspace/calendar";
import {
  delaysFrom,
  designTextsFrom,
  designValuesFrom,
  type PreferencesDoc,
  sameNameStationM,
  streetRulesFrom,
  switchChoiceFrom,
} from "../workspace/preferences";

let depotReady = false;
let railReady = false;
let plannerReady = false;
let energyReady = false;
let gtfsReady = false;
let streetsReady = false;
let geometryReady = false;
let kitsReady = false;
let noiseReady = false;

/**
 * Purpose: instantiate the depot layout, rail design, journey planner, energy and GTFS engines' WebAssembly
 * modules (once per thread). The page's loaders then find them ready instead of fetching them.
 * Inputs: the bytes of depot_layout_wasm_bg.wasm, rail_design_wasm_bg.wasm, journey_planner_wasm_bg.wasm,
 * energy_wasm_bg.wasm and gtfs_wasm_bg.wasm, which the build copies next to this bundle.
 */
export function initEngines(
  depot: Uint8Array,
  rail?: Uint8Array,
  planner?: Uint8Array,
  energy?: Uint8Array,
  gtfs?: Uint8Array,
  streets?: Uint8Array,
  geometry?: Uint8Array,
  kits?: Uint8Array,
  noise?: Uint8Array,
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

/** What a road run asks for, as the Simulator tab's form has it. */
export interface RoadRunAsk {
  from_s: number;
  to_s: number;
  /** Both peaks in one run: the evening peak as the run's second period. */
  second?: { from_s: number; to_s: number };
  warmup_s: number;
  seed: number;
  /** Also count the conflicts between vehicles (slower run). */
  conflicts: boolean;
  /** Only these street lines (their ids, or `#<index>` for a line saved without one); absent: every line. */
  lines?: string[];
}

/** The riders of the latest full simulation's Ridership step, as the API has them. */
export interface DemandRunIn {
  id: string;
  finishedAt: string | null;
  status: string;
  result: unknown;
}

/** What the thread gives back: the run's settings and scenario, and the lines left out with why. */
export interface RoadRunBuilt {
  params: {
    from_s: number;
    to_s: number;
    warmup_s: number;
    seed: number;
    second?: { from_s: number; to_s: number };
  };
  scenario: unknown;
  skipped: { index: number; name: string; problem: string }[];
  noDepot: { index: number; name: string }[];
  /** Lines the agent named that the project does not have. */
  unknownLines: string[];
  /** Why the dwells from passengers are left out, when they are. */
  dwellNote: string | null;
  /** Why some or all level crossings are left out of the run, when they are. */
  crossingsNote?: string | null;
}

/**
 * Purpose: the railway's track topology with its level crossings, for a road run: built with the streets under
 * it, as the Simulator tab's run builds it, so the trains close the streets at the crossings in the road run.
 * Inputs: the project's railway and preference values; the API's heights and street tiles.
 * Output: the topology (JSON text, or null without a railway) and a note when some or all crossings are missing.
 */
async function roadRailTopology(
  railway: Network | null,
  prefs: PreferencesDoc | null,
  api: Pick<CostApi, "heights"> & StreetTileApi,
): Promise<{ topology: string | null; lines: string | null; note: string | null }> {
  if (drawnProblem(railway) !== null) return { topology: null, lines: null, note: null };
  const missing: string[] = [];
  setProjectRailRules({
    values: railValues(designValuesFrom(prefs), designTextsFrom(prefs), delaysFrom(prefs)),
    switchChoice: switchChoiceFrom(prefs),
  });
  try {
    const built = await buildDrawnNetwork(
      railway,
      loadRailEngine,
      (points) => api.heights(points),
      prefs?.values,
      undefined,
      { fetch: (x, y) => api.streetTile(x, y), failed: (why) => missing.push(why) },
    );
    if (typeof built === "string")
      return {
        topology: null,
        lines: null,
        note: built === "errors" ? "the railway drawing has errors: no level crossings" : null,
      };
    return {
      topology: built.topology,
      lines: built.lines,
      note: missing.length
        ? `the run has no level crossings where some streets did not load (${missing[0]})`
        : null,
    };
  } catch (e) {
    return {
      topology: null,
      lines: null,
      note: `the railway could not be built (${errorText(e)}): no level crossings`,
    };
  } finally {
    setProjectRailRules(null);
  }
}

/** Purpose: the open project's service day, own vehicles and plugins, set for one build and reset after. */
async function inProject<T>(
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

/** The depot engine in this thread: only `analyse` is needed for a run. */
const depotEngine: Pick<DepotEngine, "analyse"> = {
  analyse: async (input) => JSON.parse(analyse_depot(JSON.stringify(input))),
};

/**
 * Purpose: the project's network timetable as the Workspace has it (street lines, published rail trains and the
 * plugin lines of the tools the project has on).
 */
function networkTimetable(docs: ProjectDocs, lines: SavedStreetLine[]): Timetable | null {
  const on = pluginTools().map((t) => t.id);
  const saved = ((docs["plugin-lines"] as { tools?: Record<string, { line: unknown }> } | null)?.tools ??
    {}) as Record<string, { line: unknown }>;
  const plugin = Object.entries(saved)
    .filter(([key]) => lineToolId(key, on) !== null)
    .map(([, x]) => x.line)
    .filter((l) => l !== null && l !== undefined);
  return projectTimetable(lines, (docs["rail-timetable"] ?? null) as Timetable | null, plugin as never);
}

/** Purpose: the demand run's ridership moved with the frequency elasticity, as the Workspace uses it. */
function usedRidership(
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

/**
 * Purpose: build a road run of the project as the Simulator tab's Run button does: its street lines (the ones
 * asked for), their depots with their layouts checked by the depot engine, the GIS tab's street and junction
 * setups, the cars' emission class, and each line's dwells from passengers (the Tables tab's ridership estimate,
 * the latest full simulation's riders, and the planner's own boardings).
 * Inputs: the project's documents, its plugins, the latest full simulation's riders (or null), what to run,
 * and the page's data calls answered by the API. Output: the run's settings and scenario. Throws when the depot
 * engine was not loaded.
 */
export async function roadRun(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  demandRun: DemandRunIn | null,
  ask: RoadRunAsk,
  api: BenefitsApi & Pick<CostApi, "heights"> & StreetTileApi,
): Promise<RoadRunBuilt> {
  if (!depotReady) throw new Error("the depot engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const rail = await inProject(prefs, docs.fleet, plugins, () =>
    roadRailTopology((docs.railway ?? null) as Network | null, prefs, api),
  );
  return inProject(prefs, docs.fleet, plugins, async () => {
    const lines = ((docs["street-lines"] as { lines?: SavedStreetLine[] } | null)?.lines ??
      []) as SavedStreetLine[];
    const depots = ((docs.depots as { depots?: SavedDepot[] } | null)?.depots ?? []) as SavedDepot[];
    const setups = (docs["street-setups"] ?? []) as StreetSetup[];
    const junctions = (docs["junction-setups"] ?? []) as JunctionSetup[];
    const values = prefs?.values;
    const keyOf = (i: number) => lines[i]?.id ?? `#${i}`;
    const wanted = ask.lines ? new Set(ask.lines) : null;
    const unknownLines = ask.lines?.filter((k) => !lines.some((_, i) => keyOf(i) === k)) ?? [];
    const picked = (i: number) => !wanted || wanted.has(keyOf(i));

    // Dwells from passengers, as the Simulator tab's road run has them.
    const timetable = networkTimetable(docs, lines);
    const benefits = (docs.benefits ?? null) as BenefitsDoc | null;
    const regions = ((docs.regions as { regions?: Region[] } | null)?.regions ?? []) as Region[];
    const country = (docs.costs as { country?: string | null } | null)?.country ?? null;
    const demand = usedRidership(demandRun, timetable, prefs);
    let dwellNote: string | null = null;
    let zones: RidershipZones | null = null;
    try {
      // The page asks for population in batches the API's route takes; so does this.
      const batched: BenefitsApi = {
        ...api,
        population: (areas) => inBatches(areas, (b) => api.population(b)),
      };
      zones = await loadZones({ timetable, regions, prefs: values, doc: benefits, country }, batched);
    } catch (e) {
      dwellNote = `the ridership estimate did not load (${e instanceof Error ? e.message : String(e)}); its boardings are left out`;
    }
    const ticked = lines.flatMap((line, index) => (picked(index) ? [{ line, index }] : []));
    const stopDwells = passengerDwells(
      {
        zones: zones?.zones ?? [],
        demand,
        own: benefits?.boardings,
        doc: benefits,
        prefs: values,
      },
      ticked,
      {
        peakHour: benefitParam("benefit.ridership.peak_hour_share", "*", values)[1],
        peakDirection: benefitParam("benefit.ridership.peak_direction_share", "*", values)[1],
      },
    );

    const engine = await analysedDepots(depotEngine, depots, lines, values);
    const built = buildScenario({
      lines,
      depots,
      setups,
      junctions,
      prefs: values,
      choices: prefs?.choices,
      conflicts: ask.conflicts,
      from: ask.from_s,
      to: ask.to_s,
      second: ask.second ? { from: ask.second.from_s, to: ask.second.to_s } : undefined,
      warmup: ask.warmup_s,
      picked,
      engine,
      stopDwells,
      railTopology: rail.topology,
      railLines: rail.lines,
      railParams: projectRunSettings(values),
    });
    return {
      params: {
        from_s: ask.from_s,
        to_s: ask.to_s,
        warmup_s: ask.warmup_s,
        seed: ask.seed,
        ...(ask.second ? { second: ask.second } : {}),
      },
      scenario: built.scenario,
      skipped: built.skipped.map((s) => ({ index: s.index, name: s.name, problem: String(s.problem) })),
      noDepot: built.noDepot,
      unknownLines,
      dwellNote,
      crossingsNote: rail.note,
    };
  });
}

/** The price base year of the unit costs (as the cost tables have it). */
const BASE_YEAR = libraryValue("cost.price_base_year", "*")[1];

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

/** What the cost tables work out, as the Tables tab hands it to its other sections. */
export interface CostTablesBuilt {
  estimate: CostEstimate;
  /** Construction and operating totals a year (low, central, high), in the currency. */
  construction: Triple;
  operating: Triple;
  /** ISO 4217 code the amounts are in, or null for the country's unknown currency. */
  currency: string | null;
  /** The country the prices are of (ISO code), or null when no place is known. */
  country: string | null;
  /** The country's World Bank income group, or null. */
  income: string | null;
  /** The factor from the country's currency to the project's. */
  rate: number;
  prices: Prices;
  /** Units of the currency per 2023 international dollar and per 2023 US$. */
  perIntl: number;
  perUsd: number;
  /** What kept a part out: the railway's build, the country's figures, the currency's rate. */
  notes: string[];
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The railway as the engine builds it with its terrain heights, with its service lines as published. */
export interface RailBuilt {
  rail: { view: RailView; reports: Record<string, LineReport> } | null;
  /** The weekday timetable the build published, when it published one. */
  timetable?: Timetable | null;
  /** Why the railway could not be built, when it could not. */
  note: string | null;
}

/** Purpose: the project's street lines as saved. */
function streetLinesOf(docs: ProjectDocs): SavedStreetLine[] {
  return ((docs["street-lines"] as { lines?: SavedStreetLine[] } | null)?.lines ?? []) as SavedStreetLine[];
}

/** Purpose: the saved plugin lines of the tools the project has on (call within `inProject`). */
function pluginLinesOn(docs: ProjectDocs): Record<string, SavedPluginLine> {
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
async function builtRail(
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
 * Purpose: the project's currency and its rate per US$, as Project preferences has it: the project's own rate,
 * else the World Bank's exchange rate of the country that uses the currency (the US$ is 1). Null when the
 * project chose none, or the rate is missing (said in `notes`).
 */
async function projectCurrency(
  prefs: PreferencesDoc | null,
  api: CostApi,
  notes: string[],
): Promise<ProjectCurrency | null> {
  const chosen = chosenCurrency(prefs);
  if (!chosen) return null;
  if (chosen === "USD") return { code: "USD", perUsd: 1, year: null, own: false };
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

/**
 * Purpose: the Tables tab's cost estimate of the project as the cost tables work it out: the railway built with
 * its terrain heights and its service lines published, the street lines, the plugin tools' cable car and ferry
 * lines, the country's prices (the cost tables' country, else the project's, else the country at the drawing)
 * in the project's currency, and the value of land where tracks need it bought.
 * Inputs: the project's documents (as saved, not a calculated snapshot), its plugins, the project area's main
 * country (or null), and the data calls answered by the API. Output: the estimate with its prices and currency.
 * Throws when the rail engine was not loaded.
 */
export async function costTables(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  areaCountry: string | null,
  api: CostApi,
  built?: RailBuilt,
): Promise<CostTablesBuilt> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const { rail, note } = built ?? (await builtRail(docs, plugins, api));
  return inProject(prefs, docs.fleet, plugins, async () => {
    const notes: string[] = note ? [note] : [];
    const values = prefs?.values;
    const railway = (docs.railway ?? null) as Network | null;
    const streetLines = streetLinesOf(docs);
    const pluginLines = pluginLinesOn(docs);
    const costs = (docs.costs ?? null) as { country?: string | null } | null;
    const regions = ((docs.regions as { regions?: Region[] } | null)?.regions ?? []) as Region[];

    // The country: the cost tables' own, else the project's (calendar, area), else the one at the drawing.
    let code = costs?.country ?? calendarFrom(prefs).country ?? areaCountry ?? null;
    const place = railway?.origin ?? streetLines[0]?.points[0]?.lonlat ?? null;
    if (!code && place)
      try {
        const c = await api.countryAt(place);
        code = c.iso3 ?? c.iso2;
      } catch (e) {
        notes.push(`the country at the project's place was not found (${errorText(e)})`);
      }
    let econ: CountryEconomy | null = null;
    if (code)
      try {
        econ = await api.economy(code, BASE_YEAR);
      } catch (e) {
        notes.push(
          `the figures of country ${code} did not load (${errorText(e)}): prices are in base-year US$`,
        );
      }
    else notes.push("no country is known: prices are in base-year international dollars");

    // The country's prices, then the same in the project's currency.
    const local = pricesFrom(econ, values);
    const conv = convertTo(await projectCurrency(prefs, api, notes), local.currency, local.fx);
    const prices: Prices =
      conv.rate === 1 && conv.currency === local.currency
        ? local
        : { ...local, currency: conv.currency, ppp: local.ppp * conv.rate, fx: local.fx * conv.rate };

    // Land to buy: only when a track needs it, at the country's GDP per person where no region has a value.
    let landValue: ReturnType<typeof landValueAt> | null = null;
    if (railway?.tracks.some((x) => x.land)) {
      let ind: BenefitIndicators | null = null;
      if (code)
        try {
          ind = await api.indicators(code);
        } catch {
          ind = null;
        }
      landValue = landValueAt(regions, countryFigures(ind, conv.rate).gdpPerCapita, values);
    }

    const est = estimate({
      railway,
      view: rail?.view ?? null,
      reports: rail?.reports ?? {},
      streetLines,
      prefs: values,
      prices,
      ropeways: ropewayLines(pluginLines, undefined, undefined, values),
      ferries: ferryLines(pluginLines, undefined, undefined, values),
      landValueAt: landValue,
    });
    return {
      estimate: est,
      construction: sum(est.items.filter((x) => isConstruction(x.category)).map((x) => x.amount)),
      operating: sum(est.items.filter((x) => !isConstruction(x.category)).map((x) => x.amount)),
      currency: prices.currency,
      country: code ?? null,
      income: econ?.country.income ?? null,
      rate: conv.rate,
      prices,
      perIntl: prices.ppp * prices.escalation,
      perUsd: prices.fx * prices.escalation,
      notes,
    };
  });
}

/** What the Tables tab's scenario comparison works out, with riders and coverage (ADR-0035, agent extras). */
export interface ScenarioComparisonBuilt {
  /** The current design, then each saved scenario, newest last; money in `currency`. */
  designs: {
    id: string | null;
    name: string | null;
    savedAt: string | null;
    figures: Figures;
    /** Weekday riders of all lines (low, medium, high) by the benefit tables' formulas; null without service. */
    riders: Triple | null;
    /** People and jobs within walking reach of the stations and stops; null without service. */
    coverage: { people: number; jobs: number } | null;
  }[];
  /** The currency the money figures are in (the project's, else the country's), or "USD". */
  currency: string;
  /** Units of `currency` per US$ the library's prices were multiplied by. */
  rate: number;
  /** What kept a part out, such as a railway that could not be built. */
  notes: string[];
}

/**
 * Purpose: the Tables tab's Compare scenarios table, worked out as the page works it out, with each design's
 * weekday riders and walking coverage from the benefit tables: the figures of the current design and of each
 * saved scenario (each railway built by the engine with its terrain heights, and a scenario's trains run to the
 * timetable its build publishes), with the medium construction and operating cost at the library's prices in the
 * project's currency, else the country's currency as the cost tables pick it. Riders come from the benefit
 * tables' formulas for every design, not from a demand run, so the designs are counted alike.
 * Inputs: as `benefitTables` without the demand run, with the project's saved scenarios in `docs.scenarios`.
 * Output: the figures of each design. Throws when the engines were not loaded.
 */
export async function scenarioComparison(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  areaCountry: string | null,
  api: CostApi & BenefitsApi,
): Promise<ScenarioComparisonBuilt> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const saved = ((docs.scenarios as { scenarios?: SavedScenario[] } | null)?.scenarios ??
    []) as SavedScenario[];
  const notes: string[] = [];
  const measure = async (
    railway: Network | null,
    streetLines: StreetLinesDoc | null,
    name: string | null,
  ) => {
    const built = await builtRail({ ...docs, railway }, plugins, api);
    const tag = (n: string) => (name ? `${name}: ${n}` : n);
    if (built.note) notes.push(tag(built.note));
    const own: ProjectDocs = {
      ...docs,
      railway,
      "street-lines": streetLines,
      // The current design runs to its published timetable, as the page's tables; a scenario to its build's.
      ...(name === null ? {} : { "rail-timetable": built.timetable ?? null }),
    };
    const benefits = await benefitTables(own, plugins, areaCountry, null, api, built);
    notes.push(...benefits.notes.map(tag));
    const total = benefits.estimate?.rows.find((r) => r.scope === "total");
    return {
      benefits,
      figures: await inProject(prefs, docs.fleet, plugins, async () =>
        figures(railway, built.rail, streetLines, prefs?.values),
      ),
      riders: (total?.values.ridership_daily ?? null) as Triple | null,
      coverage: benefits.estimate ? (benefits.coverage ?? null) : null,
    };
  };
  const current = await measure(
    (docs.railway ?? null) as Network | null,
    (docs["street-lines"] ?? null) as StreetLinesDoc | null,
    null,
  );
  const designs: ScenarioComparisonBuilt["designs"] = [
    {
      id: null,
      name: null,
      savedAt: null,
      figures: current.figures,
      riders: current.riders,
      coverage: current.coverage,
    },
  ];
  for (const s of saved) {
    const m = await measure(s.railway ?? null, s.streetLines ?? null, s.name);
    designs.push({
      id: s.id,
      name: s.name,
      savedAt: s.savedAt,
      figures: m.figures,
      riders: m.riders,
      coverage: m.coverage,
    });
  }
  // The currency as the page shows it: the project's, else the country's that the cost tables pick.
  const costs = current.benefits.costs;
  const currency =
    (await projectCurrency(prefs, api, notes)) ??
    countryCurrency(costs.currency, (costs.prices as { fx?: number }).fx);
  const conv = convertTo(currency, "USD", 1);
  for (const d of designs) {
    d.figures.construction *= conv.rate;
    d.figures.operating *= conv.rate;
  }
  return { designs, currency: conv.currency ?? "USD", rate: conv.rate, notes: [...new Set(notes)] };
}

/** What the benefit tables work out, as the Tables tab hands it to its other sections. */
export interface BenefitTablesBuilt {
  /** The rows (each line, each mode, the total) with every metric as low, medium and high; null without service. */
  estimate: BenefitEstimate | null;
  /** Weekday riders of each line (low, medium, high), as the service table and the calendar runs read them. */
  riders: Record<string, Triple> | null;
  /** Whether the latest full simulation's riders give the ridership (else the formulas do). */
  demandRidership: boolean;
  /**
   * People and jobs within walking reach of the stations and stops: every 50 m cell within a station's
   * catchment circle (`mode.catchment_m`) counted once, from the zones the estimate is worked out with.
   */
  coverage?: { people: number; jobs: number } | null;
  /** The cost tables' figures the benefits are worked out with (currency, country, spending). */
  costs: CostTablesBuilt;
  /** What kept a part out, and the estimate's own notes, in English. */
  notes: string[];
}

/**
 * Purpose: the Tables tab's benefit estimate of the project as the benefit tables work it out: the network's
 * timetable (street lines, published trains, plugin lines), each station's zone from the buildings, places,
 * WorldPop population and the GIS tab's regions, the travel times with and without each line from the journey
 * planner, the cost tables' spending and country, and the riders of the latest full simulation.
 * Inputs: the project's documents, its plugins, the area's main country (or null), the latest full simulation's
 * riders (or null), and the data calls answered by the API. Output: the estimate and the riders of each line. Throws when
 * the engines were not loaded.
 */
export async function benefitTables(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  areaCountry: string | null,
  demandRun: DemandRunIn | null,
  api: CostApi & BenefitsApi,
  built?: RailBuilt,
): Promise<BenefitTablesBuilt> {
  if (!plannerReady) throw new Error("the journey planner engine was not loaded");
  const costs = await costTables(docs, plugins, areaCountry, api, built);
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return inProject(prefs, docs.fleet, plugins, async () => {
    const notes: string[] = [];
    const values = prefs?.values;
    const timetable = networkTimetable(docs, streetLinesOf(docs));
    const doc = (docs.benefits ?? null) as BenefitsDoc | null;
    const regions = ((docs.regions as { regions?: Region[] } | null)?.regions ?? []) as Region[];
    const none = { estimate: null, riders: null, demandRidership: false, costs, notes };
    if (!timetable) {
      notes.push("the project has no published service: nothing to estimate");
      return none;
    }
    const prepPrefs = prepareValues(values);
    const net = networkOf(timetable, sameNameStationM(values));
    if (!net.stations.length) {
      notes.push("the project's timetable has no stations: nothing to estimate");
      return none;
    }

    // The country's figures in the project's currency, the population of each station's catchment and the
    // buildings and places of the catchments' tiles, as the page asks for them.
    let ind: BenefitIndicators | null = null;
    if (costs.country)
      try {
        ind = await api.indicators(costs.country);
      } catch (e) {
        notes.push(`the figures of country ${costs.country} did not load (${errorText(e)})`);
      }
    const country = countryFigures(ind, costs.rate);
    let worldpop: PopulationAnswer["populations"] = {};
    try {
      const r = await inBatches(catchments(timetable, prepPrefs), (b) => api.population(b));
      worldpop = r.populations;
    } catch (e) {
      notes.push(`the population did not load (${errorText(e)}): zones count buildings only`);
    }
    const st = net.stations.map((x) => ({ at: x.at, radius: catchment(x.modes, values) }));
    const all = catchmentTiles(st);
    if (all.length > MAX_TILES)
      notes.push(
        `${all.length - MAX_TILES} of ${all.length} map tiles round the stations were left out, as on the page`,
      );
    const tiles = await loadTiles(api, all.slice(0, MAX_TILES)).catch(() => ({
      buildings: [],
      places: [],
      failed: all.length,
    }));
    if (tiles.failed) notes.push(`${tiles.failed} map tiles of buildings and places did not load`);
    const prepared = prepare({
      timetable,
      buildings: tiles.buildings,
      places: tiles.places,
      worldpop,
      country,
      regions,
      prefs: prepPrefs,
    });

    // The travel times with and without each line, from the journey planner.
    const access = await accessByScenario(prepared, timetable, loadWasmReach, prepPrefs);
    const formula = benefitEstimate({
      prepared,
      access,
      spending: spendingFrom(costs.estimate),
      country,
      prefs: values,
      doc,
    });
    const demand = usedRidership(demandRun, timetable, prefs);
    const est = demand ? withDemandRidership(formula, demand, values) : formula;
    const riders = Object.fromEntries(
      est.rows.filter((r) => r.scope === "line").map((r) => [r.id, r.values.ridership_daily]),
    ) as Record<string, Triple>;
    notes.push(...est.notes.map((n) => tNow(n.key, n.vars)));
    const coverage = prepared.zones.reduce((c, z) => ({ people: c.people + z.pop, jobs: c.jobs + z.jobs }), {
      people: 0,
      jobs: 0,
    });
    return { estimate: est, riders, demandRidership: !!demand, coverage, costs, notes };
  });
}

/** What the network tables work out: the Summary, Infrastructure, Service and fleet, and Energy sections. */
export interface NetworkTablesBuilt {
  /** Each line's facts: length, stops, trip time, speed, headways, hours, trips, fleet, places, capacity. */
  facts: LineFact[];
  /** Infrastructure quantities per rail mode and per street line. */
  quantities: Quantities;
  /** Weekday riders of each line (low, medium, high) from the benefit tables, as the service table shows them. */
  riders: Record<string, Triple> | null;
  /** Energy and emissions a year per line, per mode and in total; null when the energy plugin is off. */
  energy: EnergyEstimate | null;
  /** The grid's emission intensity used, kg CO2e per kWh, and where it comes from. */
  grid: { kgPerKwh: number; year: number } | null;
  /** The benefit and cost estimates the tables read (riders, currency, country). */
  benefits: BenefitTablesBuilt;
  notes: string[];
}

/**
 * Purpose: the Tables tab's network tables of the project as the page works them out: each line's facts from the
 * railway built with its terrain heights and the street, cable car and ferry lines, the infrastructure quantities,
 * the riders of the benefit tables, and the energy plugin's energy and emissions a year with the country's grid.
 * The railway is built once for these, the cost and the benefit tables.
 * Inputs: as `benefitTables`. Output: the tables, with the benefit and cost estimates they read. Throws when the
 * engines were not loaded.
 */
export async function networkTables(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  areaCountry: string | null,
  demandRun: DemandRunIn | null,
  api: CostApi & BenefitsApi,
): Promise<NetworkTablesBuilt> {
  if (!energyReady) throw new Error("the energy engine was not loaded");
  const built = await builtRail(docs, plugins, api);
  const benefits = await benefitTables(docs, plugins, areaCountry, demandRun, api, built);
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return inProject(prefs, docs.fleet, plugins, async () => {
    const notes: string[] = built.note ? [built.note] : [];
    const values = prefs?.values;
    const railway = (docs.railway ?? null) as Network | null;
    const streetLines = streetLinesOf(docs);
    const pluginLines = pluginLinesOn(docs);
    const facts = lineFacts({
      railway,
      view: built.rail?.view ?? null,
      reports: built.rail?.reports ?? {},
      streetLines,
      prefs: values,
      ropeways: ropewayLines(pluginLines, undefined, undefined, values),
      ferries: ferryLines(pluginLines, undefined, undefined, values),
    });
    const q = quantities(railway, built.rail?.view ?? null, streetLines);
    let energy: EnergyEstimate | null = null;
    let grid: AppraisalFacts["grid"] = null;
    if (energyInTables()) {
      const country = benefits.costs.country;
      if (country)
        try {
          grid = (await api.appraisal(country)).grid ?? null;
        } catch (e) {
          notes.push(
            `the grid's emission intensity of ${country} did not load (${errorText(e)}): the library's is used`,
          );
        }
      const engine = await loadWasmEnergy();
      energy = await engine.estimate(energyInputs(facts, values, grid?.kgPerKwh ?? null));
    } else notes.push("the energy plugin is off for the project: no energy section");
    return { facts, quantities: q, riders: benefits.riders, energy, grid, benefits, notes };
  });
}

/** What the fare revenue table works out. */
export interface FareTablesBuilt {
  /** The fare structure the project chose (flat, zonal or distance-based). */
  structure: FareStructure;
  /** ISO 4217 code the amounts are in, or null for the country's unknown currency. */
  currency: string | null;
  /** Units of the currency per 2023 international dollar (the library's fares are in those). */
  perIntl: number;
  /** Tariff zones drawn on the Schematic tab. */
  zones: number;
  /** Per line, per mode and in total, and all lines year by year; null without lines to price. */
  estimate: FareEstimate | null;
  notes: string[];
}

/** The fare revenue table's model input, with what it was worked out from (the appraisal reads it). */
interface FaresWorked extends FareTablesBuilt {
  input: FareInput | null;
}

/**
 * Purpose: the fare revenue table's input and estimate as the page works them out from the benefit tables'
 * boardings, the Schematic tab's tariff zones (stations placed by the network map's layout, only when there
 * are zones), the fares the project set and the cost tables' prices.
 */
function faresFrom(docs: ProjectDocs, benefits: BenefitTablesBuilt): FaresWorked {
  const notes: string[] = [];
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const doc = (docs.fares ?? null) as FaresDoc | null;
  const structure: FareStructure = doc?.structure ?? "flat";
  const sd = (docs.schematic ?? null) as SchematicDoc | null;
  const benefitsDoc = (docs.benefits ?? null) as BenefitsDoc | null;
  const plugin = Object.values(pluginLinesOn(docs))
    .map(pluginLineOf)
    .filter((l): l is PluginLineInput => l !== null);
  const net = schematicNetwork(
    (docs.railway ?? null) as Network | null,
    (docs["street-lines"] ?? null) as StreetLinesDoc | null,
    plugin,
    prefs?.values,
  );
  const areas = sd?.areas ?? [];
  const zones = areas.filter((a) => a.kind === "zone" && a.points.length >= 3);
  const [ox, oy] = sd?.origin ?? defaultOrigin(net);
  const pos = zones.length ? layout(net, [ox, oy], sd?.pins ?? {}, sd?.straighten !== false).pos : [];
  const trips = lineTrips(net, pos, areas, benefits.estimate?.stations ?? {}, benefitsDoc?.boardings);
  const { costs } = benefits;
  const base = {
    structure,
    currency: costs.currency,
    perIntl: costs.perIntl,
    zones: zones.length,
    notes,
  };
  if (!benefits.estimate) {
    notes.push("the benefit tables have no estimate: no boardings to price");
    return { ...base, estimate: null, input: null };
  }
  const lines = benefits.estimate.rows
    .filter((r) => r.scope === "line" && r.mode)
    .map((r) => ({
      id: r.id,
      name: r.name,
      mode: r.mode!,
      color: r.color,
      annual: r.values.ridership_annual,
    }));
  if (!lines.length) {
    notes.push("the benefit tables have no lines: nothing to price");
    return { ...base, estimate: null, input: null };
  }
  const input: FareInput = { structure, own: doc?.values, perIntl: costs.perIntl, lines, trips };
  return { ...base, estimate: fareEstimate(input, FARE_YEARS), input };
}

/**
 * Purpose: the Tables tab's fare revenue table of the project as the page works it out: boardings a year from the
 * benefit tables, the fare structure and values the project set, the Schematic tab's tariff zones, and the cost
 * tables' currency.
 * Inputs: as `benefitTables`. Output: the table, with the benefit and cost estimates' notes. Throws when the
 * engines were not loaded.
 */
export async function fareTables(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  areaCountry: string | null,
  demandRun: DemandRunIn | null,
  api: CostApi & BenefitsApi,
): Promise<FareTablesBuilt> {
  const benefits = await benefitTables(docs, plugins, areaCountry, demandRun, api);
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return inProject(prefs, docs.fleet, plugins, async () => {
    const w = faresFrom(docs, benefits);
    return {
      structure: w.structure,
      currency: w.currency,
      perIntl: w.perIntl,
      zones: w.zones,
      estimate: w.estimate,
      notes: [...benefits.costs.notes, ...benefits.notes, ...w.notes],
    };
  });
}

/** One row of the appraisal as agents read it: the draws and the year-by-year flows left out. */
export type AppraisalRowOut = Omit<AppraisalRow, "enpvDraws" | "timeline">;

/** What the appraisal works out, as the Tables tab shows it. */
export interface AppraisalTablesBuilt {
  /** ISO 4217 code the amounts are in, or null for the country's unknown currency. */
  currency: string | null;
  /** ENPV, ERR, BCR, FNPV and FIRR per line, per mode and in total, with the medium case's parts; null without lines. */
  rows: AppraisalRowOut[] | null;
  /** All lines' medium case year by year. */
  years: Appraisal["years"] | null;
  tornado: Appraisal["tornado"] | null;
  switching: Appraisal["switching"] | null;
  /** The standard tests (other rates, costs up, benefits down, delays). */
  tests: Appraisal["tests"] | null;
  draws: number | null;
  /** The multi-criteria analysis of the lines. */
  mca: McaResult | null;
  /** Who gains, by income band of the zones (needs the demand run's zones). */
  whoGains: WhoGains | null;
  affordability: Affordability | null;
  confidence: Record<ConfidenceOf, Confidence | null> | null;
  /** The total in units people relate to (per km, per trip, per resident, tonnes a year). */
  units: Relatable | null;
  /** The trips by the mode they were made with before. */
  previousModes: ReturnType<typeof previousModes> | null;
  /** Why crowding and reliability against the base scenario are not counted (null when they are). */
  base: AppraisalInput["base"];
  /** Lines with riders but no costs, left out of the totals' costs. */
  uncosted: string[];
  notes: string[];
}

/**
 * Purpose: the Tables tab's appraisal of the project as the page works it out: the cost tables' estimate and
 * prices, the benefit tables' estimate, the fare revenue table's input, the energy section's estimate, the
 * country's facts (income, grid, consumption), the latest full simulation's riders, the GIS tab's regions, the
 * appraisal settings, and crowding and reliability against the base scenario from the saved system tests.
 * The GIS tab's last access-to-opportunities result is not saved with the project, so access by income band is
 * left out (said in `notes`).
 * Inputs: as `networkTables`, with the saved archive of system tests as the results route keeps it (JSON text,
 * or null). Output: the appraisal. Throws when the engines were not loaded.
 */
export async function appraisalTables(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  areaCountry: string | null,
  demandRun: DemandRunIn | null,
  archiveText: string | null,
  api: CostApi & BenefitsApi,
): Promise<AppraisalTablesBuilt> {
  const network = await networkTables(docs, plugins, areaCountry, demandRun, api);
  const { benefits } = network;
  const { costs } = benefits;
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return inProject(prefs, docs.fleet, plugins, async () => {
    const notes = [...costs.notes, ...benefits.notes, ...network.notes];
    const values = prefs?.values;
    const fares = faresFrom(docs, benefits);
    notes.push(...fares.notes);
    const fareInput = fares.input && fares.input.lines.length ? fares.input : null;
    const timetable = networkTimetable(docs, streetLinesOf(docs));
    const demand = usedRidership(demandRun, timetable, prefs);
    const regions = ((docs.regions as { regions?: Region[] } | null)?.regions ?? []) as Region[];
    const doc = (docs.appraisal ?? null) as AppraisalDoc | null;
    let facts: AppraisalFacts | null = null;
    if (costs.country)
      try {
        facts = await api.appraisal(costs.country);
      } catch (e) {
        notes.push(`the appraisal figures of ${costs.country} did not load (${errorText(e)})`);
      }
    let archive: TestArchive | null = null;
    if (archiveText)
      try {
        archive = resultFromJson<TestArchive>(archiveText) ?? null;
      } catch {
        notes.push("the saved system tests could not be read: no comparison with the base scenario");
      }
    const streetDoc = (docs["street-lines"] ?? null) as StreetLinesDoc | null;
    const scenarios = ((docs.scenarios as { scenarios?: SavedScenario[] } | null)?.scenarios ??
      []) as SavedScenario[];
    const { lines, reason } = withBase(
      withEnergyAndBuild(
        appraisalLines(costs.estimate, benefits.estimate, demand, values, fareInput?.own),
        network.energy,
        costs.estimate,
      ),
      {
        base: doc?.base ?? null,
        scenarios,
        archive,
        now: networkKey(docs.railway ?? null, streetDoc?.lines),
        votHour: demand?.appraisal?.value_of_time_per_hour ?? null,
      },
    );
    const country = countryFacts(
      facts,
      energyOwn(GRID, "*", values),
      libraryRange(GRID, "bus")?.central ?? 0,
    );
    const input = {
      lines,
      fares: fareInput,
      prefs: values,
      perIntl: costs.perIntl,
      perUsd: costs.perUsd,
      income: costs.income,
      country,
    };
    const uncosted = uncostedLines(lines).map((l) => l.name);
    notes.push(
      "access by income band is left out: the GIS tab's access result is not saved with the project",
    );
    if (demand?.appraisal && costs.currency && demand.appraisal.currency !== costs.currency)
      notes.push(
        `the demand run's money is in ${demand.appraisal.currency}, the tables' in ${costs.currency}`,
      );
    const empty = {
      currency: costs.currency,
      rows: null,
      years: null,
      tornado: null,
      switching: null,
      tests: null,
      draws: null,
      mca: null,
      whoGains: null,
      affordability: null,
      confidence: null,
      units: null,
      previousModes: null,
      base: reason,
      uncosted,
      notes,
    };
    if (!lines.length) {
      notes.push("no line has riders and costs: nothing to appraise");
      return empty;
    }
    const result = appraise(input);
    notes.push(...result.notes.map((n) => tNow(n.key, n.vars)));
    const total = result.rows.find((r) => r.id === "total");
    const core = appraisalParam(MCA_CORE, "*", values)[1] >= 0.5;
    const enpv = new Map(
      result.rows
        .filter((r) => r.scope === "line")
        .map((r) => [r.id, core ? r.central.enpvCore : r.central.enpv]),
    );
    const gdp = benefits.estimate?.gdpPerCapita;
    const elasticity = appraisalParam(EQUITY_ELASTICITY, "*", values)[1];
    let units: Relatable | null = null;
    if (total) {
      const km = costs.estimate.lines.reduce((s, l) => s + Math.max(0, l.lengthKm), 0);
      const sum = (i: number) => lines.reduce((s, l) => s + l.spending.civil[i]! + l.spending.systems[i]!, 0);
      const trips = lines.reduce((s, l) => s + l.annual[1], 0);
      const residents = demand?.zones ? demand.zones.reduce((s, z) => s + Math.max(0, z.people), 0) : null;
      units = relatable(total.central, total.timeline, km, [sum(0), sum(1), sum(2)], trips, residents);
    }
    return {
      ...empty,
      rows: result.rows.map((r) => {
        const o: Partial<AppraisalRow> = { ...r };
        delete o.enpvDraws;
        delete o.timeline;
        return o as AppraisalRowOut;
      }),
      years: result.years,
      tornado: result.tornado,
      switching: result.switching,
      tests: result.tests,
      draws: result.draws,
      mca: mca(mcaLines(lines, enpv, benefits.estimate), doc, values),
      whoGains: demand?.zones
        ? whoGains(zoneIncomes(demand.zones, regions, gdp), country.quintiles, elasticity)
        : null,
      affordability: affordability(input),
      confidence: confidence(result, values, !!demand?.appraisal),
      units,
      previousModes: previousModes(input, lines),
    };
  });
}

/** A file the page would download, made on the server. */
export interface ExportedFile {
  /** The file name the page gives it. */
  name: string;
  /** Media type. */
  type: string;
  /** The content: text, or bytes. */
  data: string | Uint8Array;
  /** What was left out of it, and why; null when nothing was. */
  note: string | null;
}

/** Purpose: run `f` with the project's rail design rules set, as the Workspace sets them, and reset after. */
async function withRailRules<T>(docs: ProjectDocs, f: () => Promise<T>): Promise<T> {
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

/** Purpose: the project's network as the GIS export's layers, with the railway built by the rail engine. */
async function networkLayers(docs: ProjectDocs, railway: Network | null) {
  let railView: RailView | null = null;
  if (railway?.tracks?.length) {
    const e = await loadRailEngine();
    try {
      railView = e.build(railway, null);
    } finally {
      e.dispose();
    }
  }
  return projectLayers({
    streetLines: (docs["street-lines"] ?? null) as StreetLinesDoc | null,
    railway,
    railView,
    railPaths: (docs["rail-timetable"] as { line_paths?: LinePaths } | null)?.line_paths ?? null,
    depots: (docs.depots ?? null) as DepotsDoc | null,
  });
}

/**
 * Purpose: a picture of a part of the map for an agent (`mapView.ts`): the project's network, the streets from
 * OpenStreetMap, an agent scenario and marked points, as SVG in Web Mercator with a coordinate grid. Inputs: the
 * project's documents, its plugins, what to draw and the street tiles. Output: the SVG, notes and counts.
 * Throws when the engines were not loaded.
 */
export async function mapView(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: MapViewAsk,
  api: Pick<StreetTileApi, "streetTile">,
): Promise<MapView> {
  if (!railReady || !streetsReady) throw new Error("the engines were not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const railway = (docs.railway ?? null) as Network | null;
  const layers = await withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, () => networkLayers(docs, railway)),
  );
  const notes: string[] = [];
  const streets: StreetInfo[] = [];
  if (ask.streets) {
    const tiles = viewTiles(ask.bbox);
    if (!tiles)
      notes.push(
        `streets are drawn for areas of at most ${MAX_VIEW_TILES} street tiles (about 4 × 4 km); ask for a smaller area to see them`,
      );
    else {
      const parse = await loadStreetInfos();
      const seen = new Set<number>();
      for (const [x, y] of tiles)
        for (const i of parse(await api.streetTile(x, y)))
          if (!seen.has(i.way)) {
            seen.add(i.way);
            streets.push(i);
          }
    }
  }
  const view = drawMapView(ask, layers, streets);
  return { ...view, notes: [...notes, ...view.notes] };
}

/**
 * Purpose: the GIS tab's export of the project's network as the page makes it: the street lines and their stops,
 * the railway's lines (along the paths last published), stations and tracks where the rail engine places them,
 * and the road depots, with their attributes, as GeoPackage, Shapefile (zip), GeoJSON (zip) or KML.
 * Inputs: the project's documents, its plugins, its name and the format. Output: the file, or null when the
 * project has nothing to export. Throws when the rail engine was not loaded.
 */
export async function gisExport(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  projectName: string,
  format: GisFormat,
): Promise<ExportedFile | null> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const railway = (docs.railway ?? null) as Network | null;
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, async () => {
      const layers = await networkLayers(docs, railway);
      if (!layers.length) return null;
      const file = exportFile(layers, format, projectName);
      const suffix = format === "shp" ? "-shapefile" : format === "geojson" ? "-geojson" : "";
      return {
        name: fileName(`${projectName}-network${suffix}`, file.ext),
        type: file.type,
        data: file.data,
        note: null,
      };
    }),
  );
}

/**
 * Purpose: the railway's alignments for civil and BIM tools as Project preferences' Export section makes them:
 * every track and station track as LandXML 1.2 or IFC 4.3, with its vertical profile from the ground heights
 * (left out, and said in `note`, when they did not load).
 * Inputs: the project's documents, its plugins, its name, the format and the terrain heights call. Output: the
 * file, or null without tracks or stations. Throws when the rail engine was not loaded or cannot export.
 */
export async function alignmentExport(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  projectName: string,
  format: AlignmentFormat,
  api: Pick<CostApi, "heights">,
): Promise<ExportedFile | null> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const railway = (docs.railway ?? null) as Network | null;
  if (!railway || railway.tracks.length + railway.stations.length === 0) return null;
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, async () => {
      const e = await loadRailEngine();
      try {
        if (!e.exportAlignments) throw new Error("the rail engine cannot export alignments");
        e.build(railway, null);
        const { failed } = await loadAllTerrain(
          e,
          () => e.build(railway, null),
          (points) => api.heights(points),
        );
        const name = fileName(`${projectName || "railway"}-alignments`, format === "ifc" ? "ifc" : "xml");
        const text = await e.exportAlignments(
          format,
          projectName || "MobSimLab",
          name,
          localStamp(new Date()),
        );
        return {
          name,
          type: format === "ifc" ? "application/x-step" : "application/xml",
          data: text,
          note: failed
            ? `the ground heights did not load (${failed}): the vertical profiles are left out`
            : null,
        };
      } finally {
        e.dispose();
      }
    }),
  );
}

/**
 * Purpose: the railway's service on each day type as the timetables publish it: the railway built with its terrain
 * heights, then each day type's lines published (call within `inProject`, with the rail rules set).
 * Output: the publications (empty without track or lines) and why they failed, or null.
 */
async function dayPublications(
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

/** What the timetables' GTFS feed is published with. */
export interface FeedAsk {
  /** The agency's web address in the feed. */
  agencyUrl: string;
  /** IANA time zone of the feed's times. */
  timezone: string;
}

/**
 * Purpose: the Tables tab's timetable downloads as the page makes them: every stop time of every line on every day
 * type as CSV, or the project's GTFS feed of all day types for a year from today with the calendar's public
 * holidays and weekend. The rail lines are published per day type with the terrain heights; the street lines,
 * cable cars and ferries run their own timetables.
 * Inputs: the project's documents, its plugins, its name, the format, the feed's agency and time zone (GTFS), and
 * the terrain heights call. Output: the file, or null when no line runs; `note` says why the rail lines are
 * missing when they could not be planned. Throws when the engines were not loaded.
 */
export async function timetableExport(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  projectName: string,
  format: "csv" | "gtfs",
  feed: FeedAsk,
  api: Pick<CostApi, "heights">,
): Promise<ExportedFile | null> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  if (format === "gtfs" && !gtfsReady) throw new Error("the GTFS engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const values = prefs?.values;
  const railway = (docs.railway ?? null) as Network | null;
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, async () => {
      const cal = calendarFrom(prefs);
      const { publications, error } = await dayPublications(railway, cal, values, (p) => api.heights(p));
      const note = error ? `the rail lines could not be planned (${error}): they are left out` : null;
      const pluginLines = pluginLinesOn(docs);
      const on = activePlugins();
      const ropeways = ropewayLines(pluginLines, undefined, on, values);
      const ferries = ferryLines(pluginLines, undefined, on, values);
      const maxWaitMin = costParam(TERMINAL_WAIT_PREF, "*", values)[1];
      const streetDoc = (docs["street-lines"] ?? null) as StreetLinesDoc | null;
      const byDay = Object.fromEntries(
        DAY_TYPES.map((d) => [
          d,
          linesOn(d, railway, publications, streetDoc, cal, maxWaitMin, tNow, ropeways, ferries),
        ]),
      ) as Record<(typeof DAY_TYPES)[number], LineBlocks[]>;
      if (format === "csv") {
        const rows: LineDayTrips[] = DAY_TYPES.flatMap((d) =>
          byDay[d].map((l) => ({ line: l.name, mode: l.mode, day: d, trips: l.trips, blocks: l.blocks })),
        );
        if (!rows.length) return null;
        const base = (projectName.trim() || "timetables").replace(/[^\p{L}\p{N}._-]+/gu, "-");
        return {
          name: `${base}-timetables.csv`,
          type: "text/csv;charset=utf-8",
          data: timetableCsv(rows),
          note,
        };
      }
      const tt = allDays(byDay, publications);
      if (!tt) return null;
      const today = new Date();
      const day = (d: Date) => d.toISOString().slice(0, 10).replaceAll("-", "");
      const end = new Date(today.getTime() + 365 * 86_400_000);
      const holidays = feedHolidays(cal, today, end);
      const weekend = weekendOf(cal);
      const engine = await loadWasmGtfs();
      const files = await engine.export(tt, {
        agency_name: projectName || "MobSimLab",
        agency_url: feed.agencyUrl,
        agency_timezone: feed.timezone,
        lang: "en",
        start_date: day(today),
        end_date: day(end),
        route_types: pluginRouteTypes(),
        feed_version: today.toISOString(),
        ...(holidays.length ? { holidays } : {}),
        ...(weekend ? { weekend: { rest: weekend.rest, second: weekend.second } } : {}),
      });
      return { name: feedFileName(projectName), type: "application/zip", data: writeZip(files), note };
    }),
  );
}

/**
 * Purpose: the Demand section's zones as the page downloads them (GeoJSON): the planner's own zones, else the
 * automatic hexagons round the network's stops.
 * Inputs: the project's documents and its plugins. Output: the file, or null without zones.
 */
export async function demandZonesExport(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
): Promise<ExportedFile | null> {
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return inProject(prefs, docs.fleet, plugins, async () => {
    const timetable = networkTimetable(docs, streetLinesOf(docs));
    const auto = hexZones(
      linePoints(timetable),
      demandValue("demand.area_buffer_m", prefs),
      demandValue("demand.zone_max_count", prefs),
    );
    const zones = activeZones((docs.demand ?? null) as DemandDoc | null, auto.zones);
    if (!zones.length) return null;
    return { name: "zones.geojson", type: "application/geo+json", data: zonesToGeoJson(zones), note: null };
  });
}

/**
 * Purpose: a finished road run's results as the Simulator tab downloads them: a zip of Parquet tables
 * (`roadTables`), with the vehicles from the replay when there is one.
 * Inputs: the run's result, its replay as JSON text (or null), and the run's period (s from midnight).
 * Output: the file. No side effects.
 */
export function roadParquet(
  result: RoadResult,
  replayText: string | null,
  period: { from_s: number; to_s: number },
): ExportedFile {
  let replay: Replay | null = null;
  let note: string | null = null;
  if (replayText)
    try {
      replay = JSON.parse(replayText) as Replay;
    } catch {
      note = "the replay could not be read: the trajectories and stop_times tables are left out";
    }
  else note = "the run has no replay: the trajectories and stop_times tables are left out";
  const files: Record<string, Uint8Array> = {};
  for (const table of roadTables(result, replay)) files[`${table.name}.parquet`] = parquetFile(table.columns);
  return {
    name: fileName(`road-run-${clock(period.from_s)}-${clock(period.to_s)}-parquet`, "zip"),
    type: "application/zip",
    data: zipFiles(files),
    note,
  };
}

/** The page's data call for the water round the network (sea, lakes and rivers from OpenStreetMap). */
export interface WaterApi {
  water(box: WaterBox): Promise<WaterShapes>;
}

/**
 * Purpose: the SVG markup React renders for a map as the file the page saves (`svgText`): only the `<svg>`
 * element, with the namespace, without the app's classes and styles, the selection rings and click targets
 * (`data-ui`), and with the light colour of every dark-mode colour.
 */
export function standaloneSvg(markup: string): string {
  const start = markup.indexOf("<svg");
  const end = markup.lastIndexOf("</svg>");
  if (start < 0 || end < 0) throw new Error("the map was not drawn");
  const svg = markup.slice(start, end + 6);
  // Drop each element marked data-ui with everything inside it (React's markup is well formed).
  let out = "";
  let skip = 0;
  const tag = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
  let at = 0;
  for (let m = tag.exec(svg); m; m = tag.exec(svg)) {
    const [whole, close, , attrs, selfClose] = m;
    if (!skip) out += svg.slice(at, m.index);
    at = m.index + whole.length;
    if (skip) {
      if (close) skip--;
      else if (!selfClose) skip++;
      continue;
    }
    if (!close && /\sdata-ui=/.test(attrs!)) {
      if (!selfClose) skip = 1;
      continue;
    }
    out += whole;
  }
  out += svg.slice(at);
  const text = out
    .replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"')
    .replace(/\s(class|style)="[^"]*"/g, "")
    .replace(/var\(--[\w-]+,\s*([^)]+)\)/g, "$1");
  return `<?xml version="1.0" encoding="UTF-8"?>\n${text}`;
}

/** What a map export asks for: the network map (`line` null) or a line's strip map, as SVG or PNG. */
export interface MapAsk {
  line: string | null;
  format: "svg" | "png";
}

/** A map drawn on the server: the SVG, and for a PNG the scale the API draws it at. */
export interface MapDrawn extends ExportedFile {
  /** For a PNG: the drawing's size in CSS pixels and the scale to draw it at; the API makes the image. */
  png?: { width: number; height: number; scale: number; namePx: number };
}

/**
 * Purpose: the Schematic tab's network map or a line's strip map as Project preferences' Export section draws it:
 * the planner's layout, layers, tariff zones and landmarks, the railway's details from the engine with its terrain
 * heights, the line's height profile, and the water round the network, as SVG. For a PNG the SVG comes back with
 * the size and scale to draw it at (twice its size, or more so names are 10 px; less for a very large map), as
 * the page draws it; the API turns it into the image.
 * Inputs: the project's documents, its plugins, its name, what to draw, and the data calls (terrain heights,
 * water). Output: the map, or null when the project has no lines. Throws, naming the lines, when it has not the
 * line asked for.
 */
export async function schematicMap(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  projectName: string,
  ask: MapAsk,
  api: Pick<CostApi, "heights"> & WaterApi,
): Promise<MapDrawn | null> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const values = prefs?.values;
  const railway = (docs.railway ?? null) as Network | null;
  const doc = (docs.schematic as SchematicDoc | null | undefined) ?? EMPTY_SCHEMATIC;
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, async () => {
      const notes: string[] = [];
      const saved = pluginLinesOn(docs);
      const plugin = Object.values(saved)
        .map(pluginLineOf)
        .filter((l): l is PluginLineInput => l !== null);
      const base = withPluginVehicles(
        schematicNetwork(railway, (docs["street-lines"] ?? null) as StreetLinesDoc | null, plugin, values),
        pluginVehicleFacts(saved, values),
      );
      if (!base.lines.length) return null;
      // The railway's details, built with its terrain heights as the Schematic tab builds it.
      let build: RailBuild | null = null;
      if (railway?.tracks.length) {
        const built = await builtRail(docs, plugins, api);
        if (built.rail) build = { ...built.rail, terrain: "ready" };
        else {
          const e = await loadRailEngine();
          try {
            build = { view: e.build(railway, null), reports: {}, terrain: "failed" };
          } finally {
            e.dispose();
          }
          if (built.note) notes.push(built.note);
        }
      }
      const net = withRailDetails(base, railway, build);
      const line = ask.line === null ? null : (net.lines.find((l) => l.id === ask.line) ?? null);
      if (ask.line !== null && !line)
        throw new Error(
          `the project has no line ${ask.line}; its lines are ${net.lines.map((l) => `${l.id} (${l.name})`).join(", ")}`,
        );

      // The strip map's height profile, and the network map's water.
      let profile: LineProfile | null = null;
      if (line?.paths.length) {
        const { points, d, stationD } = profilePoints(line.paths);
        const h = await api.heights(points).catch(() => {
          notes.push("the ground heights did not load: the height profile is flat");
          return points.map(() => null);
        });
        profile = { d, h, stationD };
      }
      let water: WaterShapes | null = null;
      if (!line && doc.water !== false) {
        const box = waterBox(base.stations.map((st) => st.lonlat));
        if (box)
          water = await api.water(box).catch((e: unknown) => {
            notes.push(`the water did not load (${errorText(e)}): the map is drawn without it`);
            return null;
          });
      }

      const modeLabel = (mode: string) => {
        const rail = RAIL_MODES.find((m) => m.id === mode);
        if (rail) return tNow(rail.label);
        const street = STREET_MODES[mode as keyof typeof STREET_MODES];
        if (street) return tNow(street.label);
        return findMode(mode)?.mode.label ?? mode;
      };
      const svgRef = { current: null };
      const element = line
        ? createElement(StripMap, { svgRef, net, line, doc, profile, zoom: 1, modeLabel, title: projectName })
        : createElement(NetworkMap, {
            svgRef,
            net,
            doc,
            hidden: new Set(doc.hidden ?? []),
            zoom: 1,
            editable: false,
            onDoc: () => {},
            title: projectName,
            modeLabel,
            selected: null,
            onSelect: () => {},
            onLine: () => {},
            water,
            draft: null,
            onDraft: () => {},
            selectedArea: null,
          });
      const svg = standaloneSvg(renderToStaticMarkup(element));
      const title = line ? `${projectName} ${line.name}` : projectName;
      const note = notes.length ? notes.join("; ") : null;
      if (ask.format === "svg")
        return { name: fileName(title, "svg"), type: "image/svg+xml", data: svg, note };
      const width = Number(/<svg[^>]*\swidth="(\d+(?:\.\d+)?)"/.exec(svg)?.[1]) || 1200;
      const height = Number(/<svg[^>]*\sheight="(\d+(?:\.\d+)?)"/.exec(svg)?.[1]) || 800;
      const namePx = line ? LABEL_SIZE : labelSizeOf(doc);
      const scale = pngScale(width, height, Math.max(2, MIN_NAME_PX / namePx));
      return {
        name: fileName(title, "png"),
        type: "image/png",
        data: svg,
        note,
        png: { width, height, scale, namePx },
      };
    }),
  );
}

/** What a calendar run asks for, as the Simulator tab's calendar run form has it. */
export interface CalendarRunAsk {
  /** Many years (the simulation years of Project preferences), one date, or every date from `from` to `to`. */
  mode: RunMode;
  /** The date of a one-date run (YYYY-MM-DD). */
  date?: string;
  /** The first and last date of a row of dates. */
  from?: string;
  to?: string;
}

/** What the build gives back: the run as the Simulator tab starts it, and what it could not include. */
export interface CalendarRunBuilt {
  /** The drawn railway and its service lines, or null when the project has no rail service to run. */
  network: { kind: "files"; topology: string; topologyName: string; lines: string; linesName: string } | null;
  params: Record<string, unknown>;
  plan: CalendarPlan;
  /** Railway lines the timetable planner cannot run on a weekday, each with why. */
  cannotRun: string[];
  /** Day figures the Tables tab could not work out (they stay empty in the run). */
  missing: string[];
  /** Why the run cannot start, when it cannot (no periods, too many dates, a railway drawing with errors). */
  problem: string | null;
  /** What the Tables tab's figures left out. */
  notes: string[];
}

/**
 * Purpose: a calendar run of the project as the Simulator tab's calendar run starts it: the Tables tab's figures
 * (cost estimate, riders, energy) worked out from the saved data, each day type's rail service published, the
 * day counts of the project calendar with the climate's weather variants, and the drawn railway with its terrain
 * heights for the worker's rail runs.
 * Inputs: as `networkTables`, with what to run. Output: the run's network, settings and plan, ready for the API.
 * Throws when the engines were not loaded.
 */
export async function calendarRun(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  areaCountry: string | null,
  demandRun: DemandRunIn | null,
  ask: CalendarRunAsk,
  api: CostApi & BenefitsApi & StreetTileApi,
): Promise<CalendarRunBuilt> {
  const tables = await networkTables(docs, plugins, areaCountry, demandRun, api);
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const values = prefs?.values;
  const railway = (docs.railway ?? null) as Network | null;
  const streetLines = streetLinesOf(docs);
  const notes = [...tables.notes, ...tables.benefits.notes, ...tables.benefits.costs.notes];
  const today = new Date();
  setProjectRailRules({
    values: railValues(designValuesFrom(prefs), designTextsFrom(prefs), delaysFrom(prefs)),
    switchChoice: switchChoiceFrom(prefs),
  });
  try {
    return await inProject(prefs, docs.fleet, plugins, async () => {
      const cal = calendarFrom(prefs);
      const heights = (points: LonLat[]) => api.heights(points);

      // Each day type's rail service, as the panel publishes it for the day shares and the heating and cooling.
      const { publications, error } = await dayPublications(railway, cal, values, heights);
      if (error) notes.push(`the railway's day types could not be planned (${error})`);
      const shares = dayShares(railway, streetLines, cal, publications);
      const figures = dayFigures(
        { estimate: tables.benefits.costs.estimate, riders: tables.riders, energy: tables.energy },
        values,
        shares,
      );
      const missing = FIGURES.filter((f) => figures.days.weekday[f] === null);

      // The periods with the weather of the project's climate, as the panel works them out.
      const climates = weightedClimates(climateFrom(prefs), networkPolylines(railway, streetLines));
      const months = climates?.[0]?.months ?? null;
      const weather = weatherSettings(prefs);
      const hvacFull =
        hvacFullKwhPerDay(tables.benefits.costs.estimate, values) ??
        hvacFullKwhFromService(
          weekdayServiceHours(railway, publications.weekday?.lines ?? [], streetLines, values),
          values,
        );
      const span = {
        years: simulationYearsFrom(prefs, today),
        date: ask.date ?? today.toISOString().slice(0, 10),
        from: ask.from ?? today.toISOString().slice(0, 10),
        to: ask.to ?? new Date(today.getTime() + 6 * 86_400_000).toISOString().slice(0, 10),
      };
      const periodsWith = (switches: number) =>
        months
          ? weatherPeriods(ask.mode, cal, span, {
              months,
              climates: climates ?? undefined,
              settings: weather,
              hvacFullKwhPerDay: hvacFull,
              switchKwhPerFrostDay: switchKwhPerFrostDay(switches, weather),
            })
          : periodsFor(ask.mode, cal, span);
      const first = periodsWith(0);
      const base = {
        delayed_share: libValue("stability.delayed_share", "*", values),
        primary_delay_mean_s: libValue("stability.primary_delay_mean_s", "*", values),
        primary_delay_max_s: libValue("stability.primary_delay_max_s", "*", values),
      };
      const out = (problem: string | null, built?: Partial<CalendarRunBuilt>): CalendarRunBuilt => ({
        network: null,
        params: { ...projectRunSettings(values), ...base },
        plan: buildPlan(ask.mode, cal, first, figures, tables.benefits.costs.currency, undefined),
        cannotRun: [],
        missing,
        problem,
        notes,
        ...built,
      });
      if (!first.length)
        return out("no dates to run: check the dates, or the simulation years in Project preferences");
      if (ask.mode === "days" && first.length > MAX_DAYS)
        return out(`at most ${MAX_DAYS} dates in a row (${first.length} asked)`);

      // The drawn railway for the worker's rail runs, with each day type's own service lines.
      let network: CalendarRunBuilt["network"] = null;
      let dayLines: DrawnNetwork["dayLines"];
      let switches = 0;
      let cannotRun: string[] = [];
      if (drawnProblem(railway) === null) {
        // With the streets under it, so the trains close the streets at its level crossings (as the railway tool finds them).
        const built = await buildDrawnNetwork(railway, loadRailEngine, heights, values, cal, {
          fetch: (x, y) => api.streetTile(x, y),
          failed: (why) =>
            notes.push(`the run has no level crossings where some streets did not load (${why})`),
        });
        if (built === "errors")
          return out("the railway drawing has errors: fix them in the Create tab first");
        if (typeof built !== "string") {
          cannotRun = built.cannotRun;
          switches = switchesIn(built.topology);
          network = {
            kind: "files",
            topology: built.topology,
            topologyName: "railway.json",
            lines: built.lines,
            linesName: "service-lines.json",
          };
          dayLines = built.dayLines;
        }
      }
      const plan = buildPlan(
        ask.mode,
        cal,
        periodsWith(switches),
        figures,
        tables.benefits.costs.currency,
        months ? weatherPlan(weather, base) : undefined,
        dayLines,
      );
      return out(null, { network, plan, cannotRun });
    });
  } finally {
    setProjectRailRules(null);
  }
}

/** Purpose: the number of switches in the railway editor's topology export (0 when it cannot be read). */
function switchesIn(topology: string): number {
  try {
    const doc = JSON.parse(topology) as { switches?: unknown[] };
    return Array.isArray(doc.switches) ? doc.switches.length : 0;
  } catch {
    return 0;
  }
}

/** What the demand run's build gives back: the run as the Tables tab's Demand section starts it. */
export interface DemandRunBuilt {
  /** The model's input as the worker reads it (JSON text), its size, and the demand values. */
  bundle: string;
  values: Record<string, number>;
  summary: { zones: number; stops: number; lines: number };
  gbfsUrl?: string;
  observed?: unknown;
  /** Why the run cannot start, as the Demand section says it; null when it can. */
  problem: string | null;
  /** What the cost tables left out (the currency and country come from them). */
  notes: string[];
}

/**
 * Purpose: a demand run of the project as the Tables tab's Demand section starts it: the model area's zones (the
 * automatic hexagons round the lines, or the planner's own), their people, jobs and students from WorldPop and
 * OpenStreetMap buildings and places with the GIS tab's regions, the network's lines with their capacities and
 * step-free stops, the country's figures in the project's currency, the GIS tab's street setups, the shared-bike
 * feed and the observed figures to calibrate to.
 * Inputs: as `costTables`. Output: the run's bundle, values and summary, or why it cannot start. Throws when the
 * engines were not loaded.
 */
export async function demandRun(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  areaCountry: string | null,
  api: CostApi & BenefitsApi,
): Promise<DemandRunBuilt> {
  const costs = await costTables(docs, plugins, areaCountry, api);
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return inProject(prefs, docs.fleet, plugins, async () => {
    const values = prefs?.values;
    const notes = [...costs.notes];
    const railway = (docs.railway ?? null) as Network | null;
    const streetLines = streetLinesOf(docs);
    const doc = (docs.demand ?? null) as DemandDoc | null;
    const regions = ((docs.regions as { regions?: Region[] } | null)?.regions ?? []) as Region[];
    const setups = (docs["street-setups"] ?? []) as StreetSetup[];
    const timetable = networkTimetable(docs, streetLines);
    const stopAccess = schematicNetwork(
      railway,
      (docs["street-lines"] ?? null) as StreetLinesDoc | null,
    ).stations.flatMap((st) => st.parts.map((p) => ({ lonlat: p.lonlat, stepFree: partStepFree(p) })));
    const auto = hexZones(
      linePoints(timetable),
      demandValue("demand.area_buffer_m", prefs),
      demandValue("demand.zone_max_count", prefs),
    );
    const zones = activeZones(doc, auto.zones);
    const transit = withStepFree(
      transitOf(timetable, prefs, lineCapacities(railway, streetLines, values)),
      stopAccess,
    );
    const empty = (problem: string): DemandRunBuilt => ({
      bundle: "",
      values: {},
      summary: { zones: 0, stops: 0, lines: 0 },
      problem,
      notes,
    });
    if (!transit.lines.length) return empty(tNow("dem.block.noLines"));
    if (!zones.length) return empty(tNow("dem.block.noZones"));

    // The country's figures in the project's currency, as the Demand section reads them.
    let ind: BenefitIndicators | null = null;
    let indError: string | null = null;
    if (costs.country)
      try {
        ind = await api.indicators(costs.country);
      } catch (e) {
        indError = errorText(e);
      }
    const country = countryFigures(ind, costs.rate);
    const gdp = country.gdpPerCapita;
    if (!gdp || !costs.currency)
      return empty(indError ? tNow("dem.block.noWorldBank", { error: indError }) : tNow("dem.block.waiting"));
    const economy = {
      currency: costs.currency,
      gdp_per_capita: gdp,
      ppp_per_usd: (costs.prices.ppp ?? 1) * costs.rate,
    };

    // The zones' people, jobs and students; zones where nobody lives stop the run as on the page.
    const d = await loadZoneData(api, zones);
    const est = estimateZones({
      zones,
      worldpop: d.worldpop,
      buildings: d.buildings,
      places: d.places,
      covered: (z) => d.loaded.has(centreTile(z)),
      country,
      regions,
      prefs,
    });
    const nobody = est.zones.filter((z) => !(z.population > 0)).length;
    const incomplete = d.failed > 0 || d.popReasons.length > 0;
    if (est.zones.length && nobody && (nobody === est.zones.length || incomplete))
      return empty(
        [
          tNow("dem.note.noPeople", { count: nobody }),
          ...d.popReasons.map((r) => `WorldPop: ${r}`),
          d.failed ? tNow("dem.data.failed", { count: d.failed }) : null,
        ]
          .filter(Boolean)
          .join(" "),
      );
    const { bundle, summary } = makeBundle(est.zones, transit, economy, setups);
    const tiles = demandTiles(bundle.zones.map((z) => z.centroid));
    if (tiles.length > MAX_DEMAND_TILES)
      return empty(tNow("dem.tooLarge", { tiles: tiles.length, max: MAX_DEMAND_TILES }));
    const observed = observedForRun(doc?.observed);
    return {
      bundle: JSON.stringify(bundle),
      values: demandValues(prefs),
      summary,
      ...(doc?.gbfsUrl ? { gbfsUrl: doc.gbfsUrl } : {}),
      ...(observed ? { observed } : {}),
      problem: null,
      notes,
    };
  });
}

/** Reads the street tiles the street line tool loads, from the API (`GET /api/street-network/tiles`). */
export interface StreetTileApi {
  /** OSM XML of tile x/y at zoom 14; the main roads only where the project holds the tile at main roads. */
  streetTile(x: number, y: number): Promise<string>;
}

/** One point of a street line an agent places, in order. */
export interface StreetPointAsk {
  lonlat: LonLat;
  /** Absent: the first and last points are end stops, the others stops. */
  kind?: PointKind;
  name?: string | null;
}

/** A change to the project's street lines an agent asks for, as the street line tool makes it. */
export interface StreetLineAsk {
  action: "add" | "change" | "remove";
  /** The line to change or remove: its id, or its name when no other line has it. */
  line?: string;
  name?: string;
  mode?: Mode;
  /** #rrggbb; null: the mode's colour. */
  color?: string | null;
  /** Every point of the line in order; given, the line is routed again on the streets. */
  points?: StreetPointAsk[];
  headwayMin?: number;
  offPeakHeadwayMin?: number;
  firstMin?: number;
  lastMin?: number;
  /** The weekday service bands (evening, night, ...); [] removes them. */
  bands?: NightBand[];
  /** One weekday night band, as before lines had several: the bands become just this one; null removes them. */
  night?: NightBand | null;
  /** The short turns, by index into the line's points; [] removes them. */
  shortTurns?: ShortTurn[];
  /** The shared road depot: a depot's id or name, "auto" (the closest the vehicle fits) or "none". */
  depot?: string;
  /** The line's notes (reasoning, sources); "" removes them. */
  note?: string;
}

/** What a street line change gives: the whole new document to save, and the line as routed. */
export interface StreetLineDone {
  doc: StreetLinesDoc;
  /** The line added or changed; null for one removed. */
  line: {
    id: string;
    name: string;
    mode: Mode;
    points: number;
    stops: number;
    length_km: number;
    circuit_min: number;
    peak_headway_min: number;
    off_peak_headway_min: number;
    vehicles_in_peak: number;
    /** The project scenarios (stages) the line belongs to, when the agent worked in one or named them. */
    scenarios?: string[];
  } | null;
  /** The tool's checks of the route, worst first, as its Checks list shows them. */
  checks: { severity: string; text: string }[];
  /** What the route leaves out (no street found between two points); null when every part was found. */
  unrouted: UnroutedParts | null;
}

/** Most street tiles loaded to route one line an agent asks for. */
export const MAX_AGENT_LINE_TILES = 150;

/** Purpose: the street tiles round straight lines between a line's points, with the tiles next to them. */
function tilesRound(points: readonly LonLat[]): [number, number][] {
  const keys = new Set<string>();
  const add = ([lon, lat]: LonLat) => {
    const [x, y] = [tileX(lon), tileY(lat)];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) keys.add(`${x + dx}/${y + dy}`);
  };
  points.forEach((c, i) => {
    add(c);
    const next = points[i + 1];
    if (!next) return;
    const steps = Math.ceil(distanceM(c, next) / 800);
    for (let k = 1; k < steps; k++)
      add([c[0] + ((next[0] - c[0]) * k) / steps, c[1] + ((next[1] - c[1]) * k) / steps]);
  });
  return [...keys].map((k) => k.split("/").map(Number) as [number, number]);
}

/** Purpose: a line's route on the streets, from an engine of its own with the tiles round its points loaded. */
async function routeOnStreets(line: SavedStreetLine, api: StreetTileApi): Promise<LineView> {
  const tiles = tilesRound(line.points.map((p) => p.lonlat));
  if (tiles.length > MAX_AGENT_LINE_TILES)
    throw new Error(
      `the line spans ${tiles.length} street areas, more than the ${MAX_AGENT_LINE_TILES} one change may load; add it in shorter parts or draw it in the street line tool`,
    );
  const e = await loadWasmEngine();
  try {
    const xml: string[] = [];
    let next = 0;
    const worker = async () => {
      while (next < tiles.length) {
        const [x, y] = tiles[next++]!;
        xml.push(await api.streetTile(x, y));
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, tiles.length) }, worker));
    for (const t of xml) e.addOsm(t);
    e.rebuild();
    e.setSettings(line.profile, line.rules);
    let v = e.view();
    line.points.forEach((p, i) => {
      v = e.insertPoint(i, p.lonlat, p.kind);
      const id = v.points[i]?.id;
      if (id !== undefined && p.name) v = e.setName(id, p.name);
      if (id !== undefined && p.design && p.design !== "curbside") v = e.setDesign(id, p.design);
    });
    if (line.depot) v = e.setDepot(line.depot);
    return v;
  } finally {
    e.dispose();
  }
}

/**
 * Purpose: add, change or remove one of the project's street lines as the street line tool does, for an agent:
 * a new line takes its mode's vehicle profile and the project's street rules, its points are placed in order on
 * the streets round them and routed by the tool's own engine, and the result is the whole new document to save.
 * The line keeps no route fingerprint, so the street line tool works its route out again with the project's
 * street setups, junctions, delays, level crossings and depot when it is next opened (as for suggested lines).
 * Errors: a message for the agent when the line is not found, has fewer than two points or a value is wrong.
 */
export async function streetLineChange(
  docs: ProjectDocs,
  ask: StreetLineAsk & StageAsk,
  api: StreetTileApi,
): Promise<StreetLineDone & { versions?: StreetLineVersion[] }> {
  const { scenario, scenarios, ...change } = ask;
  if (!scenario && !scenarios) return streetLineChangeIn(docs, change, api);
  // In a stage, the tool works on the lines that scenario shows, and the change is merged into the whole drawing.
  const where = stageOf(docs.scenarios, { scenario, scenarios });
  const full = docs["street-lines"] ?? null;
  const start = where.stage && full ? scenarioView("street-lines", full, where.stage, where.base) : full;
  const done = await streetLineChangeIn({ ...docs, "street-lines": start }, change, api);
  const r = streetStageResult(
    full,
    start,
    { doc: done.doc, lineId: done.line?.id ?? null },
    where,
    change.action === "remove" ? undefined : scenarios,
  );
  return {
    ...done,
    doc: r.doc as unknown as StreetLinesDoc,
    line:
      done.line && r.lineId ? { ...done.line, id: r.lineId, scenarios: r.lineScenarios ?? [] } : done.line,
    ...(r.versions ? { versions: r.versions } : {}),
  };
}

/** Purpose: `streetLineChange` on the drawing given, without scenarios. */
async function streetLineChangeIn(
  docs: ProjectDocs,
  ask: StreetLineAsk,
  api: StreetTileApi,
): Promise<StreetLineDone> {
  const doc = structuredClone((docs["street-lines"] as StreetLinesDoc | undefined) ?? { lines: [] });
  doc.lines ??= [];
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const find = (): number => {
    const key = ask.line?.trim();
    if (!key) throw new Error("say which line: its id or its name");
    const byId = doc.lines.findIndex((l) => l.id === key);
    if (byId >= 0) return byId;
    const named = doc.lines.flatMap((l, i) => (l.name.trim().toLowerCase() === key.toLowerCase() ? [i] : []));
    if (named.length === 1) return named[0]!;
    const list = doc.lines.map((l) => `${l.name} (${l.id ?? "no id"})`).join(", ") || "none";
    throw new Error(
      named.length > 1
        ? `${named.length} street lines are called "${key}"; give the id. Lines: ${list}`
        : `the project has no street line "${key}"; its street lines are: ${list}`,
    );
  };
  if (ask.action === "remove") {
    doc.lines.splice(find(), 1);
    return { doc, line: null, checks: [], unrouted: null };
  }
  if (ask.color && !/^#[0-9a-fA-F]{6}$/.test(ask.color))
    throw new Error("color is #rrggbb, for example #1d4ed8");
  const points = ask.points?.map((p, i, all): SavedPoint => ({
    lonlat: p.lonlat,
    kind: p.kind ?? (i === 0 || i === all.length - 1 ? "end_stop" : "stop"),
    name: p.name?.trim() || null,
  }));
  if (points && points.length < 2) throw new Error("a street line needs at least two points");
  const e = await loadWasmEngine();
  const defaults = { profile: (m: Mode) => e.defaultProfile(m), rules: e.defaultRules() };
  e.dispose();
  const rules = { ...defaults.rules, ...streetRulesFrom(prefs) };
  let line: SavedStreetLine;
  // Only a line whose points or vehicle changed is routed again: a new name, colour or timetable keeps the
  // route the street line tool worked out with everything round it.
  let reroute = true;
  // Short turns dropped because their stops are no longer on the line, told to the agent with the checks.
  let droppedTurns = 0;
  if (ask.action === "add") {
    if (!points) throw new Error("a new street line needs its points");
    const mode = ask.mode ?? "bus";
    const headwayMin = ask.headwayMin ?? DEFAULT_TIMING.headwayMin;
    line = {
      id: newLineId(),
      name: ask.name?.trim() || `Line ${doc.lines.length + 1}`,
      ...(ask.note?.trim() ? { note: ask.note.trim() } : {}),
      ...(ask.color !== undefined
        ? { color: ask.color }
        : { color: nextLineColor(doc.lines.map((l) => l.color)) }),
      profile: defaults.profile(mode),
      vehicle: null,
      rules,
      timing: {
        ...DEFAULT_TIMING,
        headwayMin,
        offPeakHeadwayMin: ask.offPeakHeadwayMin ?? headwayMin * 2,
        ...(ask.firstMin !== undefined ? { firstMin: ask.firstMin } : {}),
        ...(ask.lastMin !== undefined ? { lastMin: ask.lastMin } : {}),
        ...bandsOf(ask, points),
      },
      points,
      depot: null,
      depotAuto: true,
      depotStops: {},
      view: NO_LINE_ROUTE,
    };
    doc.lines.push(line);
  } else {
    const at = find();
    const old = doc.lines[at]!;
    const timing = fullTiming(old.timing);
    reroute =
      !!points || (ask.mode !== undefined && ask.mode !== old.profile.mode) || !old.view.points.length;
    line = {
      ...old,
      ...(ask.name?.trim() ? { name: ask.name.trim() } : {}),
      ...(ask.color !== undefined ? { color: ask.color } : {}),
      ...(ask.mode !== undefined && ask.mode !== old.profile.mode
        ? { profile: defaults.profile(ask.mode), vehicle: null }
        : {}),
      timing: {
        ...timing,
        ...(ask.headwayMin !== undefined ? { headwayMin: ask.headwayMin } : {}),
        ...(ask.offPeakHeadwayMin !== undefined ? { offPeakHeadwayMin: ask.offPeakHeadwayMin } : {}),
        ...(ask.firstMin !== undefined ? { firstMin: ask.firstMin } : {}),
        ...(ask.lastMin !== undefined ? { lastMin: ask.lastMin } : {}),
      },
      ...(points ? { points, depotStops: {} } : {}),
    };
    // Short turns name their stops by position: with new points and no new short turns, each keeps its own two
    // stops, or is dropped when one of them is gone.
    if (points && ask.shortTurns === undefined && line.timing.shortTurns?.length) {
      const kept = turnsOnNewPoints(old.points, points, line.timing.shortTurns);
      droppedTurns = line.timing.shortTurns.length - kept.length;
      line.timing = { ...line.timing, shortTurns: kept };
      if (!kept.length) delete line.timing.shortTurns;
    }
    line.timing = withBands(line.timing, ask, line.points);
    if (ask.note !== undefined) {
      if (ask.note.trim()) line.note = ask.note.trim();
      else delete line.note;
    }
    if (reroute) delete line.routedWith;
    doc.lines[at] = line;
  }
  if (ask.depot !== undefined) {
    const depots = (docs.depots as { depots?: { id: string; name: string }[] } | null)?.depots ?? [];
    const key = ask.depot.trim();
    if (key === "auto") line.depotAuto = true;
    else if (key === "none") Object.assign(line, { depot: null, depotId: null, depotAuto: false });
    else {
      const named = depots.filter((d) => d.id === key || d.name.trim().toLowerCase() === key.toLowerCase());
      if (named.length !== 1)
        throw new Error(
          `${named.length ? "several" : "no"} depots match "${key}"; the project's depots: ${depots.map((d) => `${d.id} (${d.name})`).join(", ") || "none"}`,
        );
      Object.assign(line, { depot: null, depotId: named[0]!.id, depotAuto: false });
    }
    // The depot runs are worked out again when the line is next opened.
    delete line.routedWith;
  }
  if (reroute) {
    line.view = await routeOnStreets(line, api);
    delete line.routedWith;
    // Measured to the old route's end stops: the depot step estimates until the line is next opened.
    delete line.deadRuns;
  }
  const t = fullTiming(line.timing);
  const s = lineStats(line.view, t);
  return {
    doc,
    line: {
      id: line.id!,
      name: line.name,
      mode: line.profile.mode,
      points: line.points.length,
      stops: line.points.filter((p) => p.kind !== "via").length,
      length_km: Math.round(line.view.length_m / 10) / 100,
      circuit_min: Math.round(s.cycleMin * 10) / 10,
      peak_headway_min: t.headwayMin,
      off_peak_headway_min: t.offPeakHeadwayMin,
      ...(timingBands(t).length
        ? {
            bands: timingBands(t).map((b) => ({
              from_min: b.fromMin,
              to_min: b.toMin,
              headway_min: b.headwayMin,
            })),
          }
        : {}),
      ...(t.shortTurns?.length ? { short_turns: t.shortTurns.map(turnOut) } : {}),
      vehicles_in_peak: s.vehicles,
    },
    checks: [
      ...(droppedTurns
        ? [
            {
              severity: "warning",
              text: `${droppedTurns} short turn(s) removed: a stop they turned at is no longer on the line, or the two stops changed order; set short_turns again`,
            },
          ]
        : []),
      ...lineChecks(line.view).map((c) => ({ severity: c.sev, text: c.text })),
    ],
    unrouted: unroutedParts(line.view),
  };
}

/** Purpose: the bands a street line change asks for: its `bands`, else its one `night` band ([] for null). */
function askedBands(ask: StreetLineAsk): NightBand[] | undefined {
  if (ask.bands) return ask.bands;
  if (ask.night === undefined) return undefined;
  return ask.night ? [ask.night] : [];
}

/**
 * Purpose: a street line change's service bands and short turns, checked against the line's points.
 * Errors: a message for the agent when a band's times or headway, or a short turn's stops or trips, are wrong.
 */
function bandsOf(
  ask: StreetLineAsk,
  points: readonly { kind?: string }[],
): Partial<Pick<Timing, "bands" | "shortTurns">> {
  const out: Partial<Pick<Timing, "bands" | "shortTurns">> = {};
  const bands = askedBands(ask);
  if (bands?.length) {
    if (!bands.every((b) => validNight(b)))
      throw new Error(
        "bands: from_min and to_min are minutes after midnight (0 to 1439, not equal), headway_min at least 1",
      );
    out.bands = bands;
  }
  if (ask.shortTurns?.length) {
    const stops = points.map((p) => (p.kind ?? "stop") !== "via");
    for (const s of ask.shortTurns)
      if (!validShortTurn(s, stops))
        throw new Error(
          "short_turns: turn_at and back_from are indexes of stops in the line's points (not via points), with every 2, 3 or 4, a share above 0 and at most 1, or a window that ends after it starts",
        );
    out.shortTurns = ask.shortTurns;
  }
  return out;
}

/** Purpose: a line's timing with a change's service bands and short turns ([] removes them). */
function withBands(timing: Timing, ask: StreetLineAsk, points: readonly { kind?: string }[]): Timing {
  const next = { ...timing, ...bandsOf(ask, points) };
  const bands = askedBands(ask);
  // The old single night band gives way to the list once bands are set.
  if (bands) delete next.night;
  if (bands && !bands.length) delete next.bands;
  if (ask.shortTurns && !ask.shortTurns.length) delete next.shortTurns;
  return next;
}

/** Purpose: a short turn as the agents' tools give it. */
function turnOut(s: ShortTurn) {
  return {
    turn_at: s.turnAt,
    back_from: s.backFrom,
    ...("every" in s.trips
      ? { every: s.trips.every }
      : "share" in s.trips
        ? { share: s.trips.share }
        : { window_from_min: s.trips.fromMin, window_to_min: s.trips.toMin }),
  };
}

/** A street line not routed yet. */
const NO_LINE_ROUTE: LineView = {
  points: [],
  legs: [],
  directions: [],
  station_groups: [],
  depot: null,
  depot_trips: [],
  issues: [],
  length_m: 0,
  time_s: 0,
  level_crossings: [],
  crossing_wait_s: 0,
};

/**
 * Purpose: change the project's railway as the railway tool does, for an agent (`railEdit.ts`), with the project's
 * rail rules, vehicles and plugins in force. Output: the new railway to save, the id made and the tool's findings.
 * Throws when the rail engine was not loaded, or with a message for the agent.
 */
export async function railwayEdit(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: RailEditAsk & StageAsk,
  api: Pick<CostApi, "heights"> & Partial<RailAreaApi & TerrainTilesApi>,
): Promise<RailEditDone & Pick<StageDone, "versions">> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const { scenario, scenarios, ...change } = ask;
  // In a stage, the tool works on what that scenario shows, and the change is merged into the whole railway.
  const where = stageOf(docs.scenarios, { scenario, scenarios });
  const full = (docs.railway ?? null) as Network | null;
  const start = railwayIn(full, where.stage, where.base);
  const done = await withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, () =>
      railwayChange(
        start,
        prefs,
        change as RailEditAsk,
        railHeights(api),
        api.railArea ? () => api.railArea!() : undefined,
      ),
    ),
  );
  if (!where.stage && !scenarios) return done;
  const changesOne = change.action.startsWith("change_") || change.action === "set_yard";
  return { ...done, ...stageResult(full, start, done, where, scenarios, changesOne) };
}

/** The project's scenarios for an agent: list, create and rename them (`scenarioEdit.ts`). */
export { scenarioEdit } from "./scenarioEdit";

/** The data call for whole terrain tiles, which the API keeps between the agents' railway changes. */
export interface TerrainTilesApi {
  terrainTiles: TileHeightsFetcher;
}

/**
 * Purpose: the terrain heights a railway change or check is built with: whole tiles the API keeps between
 * calls when it answers them, so a change of a large railway does not read every height of it again.
 */
function railHeights(api: Pick<CostApi, "heights"> & Partial<TerrainTilesApi>): HeightsSource {
  return api.terrainTiles ? { tiles: (t) => api.terrainTiles!(t) } : (points) => api.heights(points);
}

/** The page's data call for the railways of the project's OSM import (the API answers it in the thread). */
export interface RailAreaApi {
  /** Every railway of the project's OSM import, the import's ID and the project area; null without an import. */
  railArea(): Promise<RailArea | null>;
}

/**
 * Purpose: the existing railways the railway tool's take-over offers, and what changed in OSM under tracks taken
 * over before, for an agent (`railEdit.ts`). Output: null without an OSM import. Throws when the rail engine was
 * not loaded.
 */
export async function railwayExisting(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: { statuses?: string[]; kinds?: string[]; limit?: number },
  api: RailAreaApi,
): Promise<RailExisting | null> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, () =>
      existingRailways((docs.railway ?? null) as Network | null, ask, () => api.railArea()),
    ),
  );
}

/** The depot layout engine's functions the depot tool uses. */
const DEPOT_FNS: Parameters<typeof depotChange>[3] = {
  generate: (input) => JSON.parse(generate_layout(JSON.stringify(input))),
  analyse: (input) => JSON.parse(analyse_depot(JSON.stringify(input))),
  size: (input) => JSON.parse(size_depot(JSON.stringify(input))),
};

/**
 * Purpose: the Create tab's depot tool for an agent (`depotEdit.ts`): read the depots with the tool's checks, or
 * make, change, lay out or remove one, with the project's street lines, vehicles and values. Output: the depots
 * document to save (null for a read) and the depots as they are now. Throws when the depot engine was not
 * loaded, or with a message for the agent.
 */
export async function depotEdit(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: DepotEditAsk,
): Promise<DepotEditDone> {
  if (!depotReady) throw new Error("the depot engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return inProject(prefs, docs.fleet, plugins, async () =>
    depotChange(
      (docs.depots ?? null) as DepotsDoc | null,
      ((docs["street-lines"] as { lines?: SavedStreetLine[] } | null)?.lines ?? []) as SavedStreetLine[],
      prefs,
      DEPOT_FNS,
      ask,
    ),
  );
}

/**
 * Purpose: the railway tool's checks of the project's saved railway, for an agent, built with the streets under
 * it as the railway tool builds it, so its level crossings are there. Output: null without a railway.
 * Throws when the rail engine was not loaded.
 */
export async function railwayChecks(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: Pick<StageAsk, "scenario"> & { findings?: FindingsPage },
  api: Pick<CostApi, "heights"> & Partial<TerrainTilesApi> & Partial<Pick<StreetTileApi, "streetTile">>,
): Promise<RailwayChecksDone> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const where = stageOf(docs.scenarios, { scenario: ask.scenario });
  const r = await withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, () =>
      railwayCheck(
        railwayIn((docs.railway ?? null) as Network | null, where.stage, where.base),
        prefs,
        railHeights(api),
        // Asked for in pieces or filtered: every finding, so the piece and the totals are of all of them.
        ask.findings ? Infinity : MAX_FINDINGS,
        api.streetTile ? (x, y) => api.streetTile!(x, y) : undefined,
      ),
    ),
  );
  if (!r || !ask.findings) return r;
  const page = pageFindings(r.findings, ask.findings);
  const rest = { ...r };
  delete rest.truncated;
  return {
    ...rest,
    findings: page.findings,
    findings_page: {
      total: page.total,
      from: page.from,
      ...(page.next_from !== undefined ? { next_from: page.next_from } : {}),
    },
  };
}

/** The railway's checks for an agent, with where its findings' piece is when they were asked for in pieces. */
/**
 * Purpose: the project's railway with its switches pinned where they are built (`railEdit.ts` `railwayPinned`), for
 * a railway an agent saves whole or patched (edit_project_data), with the project's rail rules, vehicles and
 * plugins in force. Output: the pinned railway, or null when nothing needed pinning. Throws when the rail engine
 * was not loaded.
 */
export async function railwayPins(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  _ask: Record<string, never>,
  api: Pick<CostApi, "heights"> & Partial<TerrainTilesApi> & Partial<Pick<StreetTileApi, "streetTile">>,
): Promise<Network | null> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, () =>
      railwayPinned(
        (docs.railway ?? null) as Network | null,
        railHeights(api),
        api.streetTile ? (x, y) => api.streetTile!(x, y) : undefined,
      ),
    ),
  );
}

export type RailwayChecksDone =
  | (NonNullable<Awaited<ReturnType<typeof railwayCheck>>> & {
      findings_page?: { total: number; from: number; next_from?: number };
    })
  | null;

/**
 * Purpose: publish the railway's timetable as the railway tool's Publish does, for an agent (`railEdit.ts`), with
 * the project's rail rules, calendar, vehicles and plugins in force. Output: the timetable to save as
 * `rail-timetable` (null when publishing failed, with why), the line reports and the network check's findings.
 * Throws when the rail engine was not loaded, or with a message for the agent.
 */
export async function railwayPublish(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: Pick<StageAsk, "scenario">,
  api: Pick<CostApi, "heights">,
): Promise<RailPublishDone> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  // As the railway tool publishes the scenario it shows.
  const where = stageOf(docs.scenarios, { scenario: ask.scenario });
  const railway = railwayIn((docs.railway ?? null) as Network | null, where.stage, where.base);
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, () =>
      railwayPublishing(railway, prefs, (points) => api.heights(points)),
    ),
  );
}

/**
 * Purpose: read a file an agent imports the way the page's panel does (`importFiles.ts`: GTFS feeds, railway
 * tracks, demand zones, destinations, observed counts, traffic counts, a car matrix, own vehicles), with the
 * project's plugins, rail rules and vehicles in force. Output: the project document to save and what was read.
 * Throws when an engine the file needs was not loaded, or with a message for the agent.
 */
export async function fileImport(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: FileImportAsk,
): Promise<FileImportDone> {
  if (ask.kind === "rail_tracks" && !railReady) throw new Error("the rail engine was not loaded");
  if (ask.kind === "gtfs" && !gtfsReady) throw new Error("the GTFS engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, () => importFile(docs, ask, loadRailEngine)),
  );
}

/**
 * Purpose: the Checks panel for an agent (`designChecks.ts`): the street line, railway and depot tools' findings of the
 * saved drawings, with their design rules and the project's rule settings. Output: the rules and findings. Throws
 * when an engine was not loaded or the street line asked for does not exist.
 */
export async function designChecks(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: DesignChecksAsk,
  api: Pick<CostApi, "heights"> & Pick<StreetTileApi, "streetTile">,
): Promise<DesignChecksDone> {
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const lines = ((docs["street-lines"] as { lines?: SavedStreetLine[] } | null)?.lines ??
    []) as SavedStreetLine[];
  const setups = (docs["street-setups"] ?? []) as StreetSetup[];
  const side = streetRulesFrom(prefs).traffic_side;
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, () =>
      checkDesign(lines, prefs, ask, {
        railwayDoc: (docs.railway ?? null) as Network | null,
        railway: async () => {
          if (!railReady) throw new Error("the rail engine was not loaded");
          // Every finding: the Checks list has its own limit, and the railway's counts must match it (O94).
          const r = await railwayCheck(
            (docs.railway ?? null) as Network | null,
            prefs,
            (p) => api.heights(p),
            Infinity,
            (x, y) => api.streetTile(x, y),
          );
          if (!r) return null;
          return {
            findings: r.findings.map(({ at, ...f }) => ({
              part: "railway" as const,
              about: "railway",
              ...f,
              ...(at ? { at } : {}),
            })),
            notes: [
              ...r.line_problems.map((p) => `railway service line ${p.line}: ${p.problem}`),
              ...(r.terrain ? [`railway checked without ground heights: ${r.terrain}`] : []),
              ...(r.streets
                ? [`railway checked without some streets, so level crossings may be missing: ${r.streets}`]
                : []),
            ],
          };
        },
        depots: async () => {
          if (!depotReady) throw new Error("the depot engine was not loaded");
          if (!(docs.depots as { depots?: unknown[] } | null)?.depots?.length) return [];
          const r = depotChange((docs.depots ?? null) as DepotsDoc | null, lines, prefs, DEPOT_FNS, {
            action: "read",
          });
          return r.depots.map((d) => ({ id: d.id, name: d.name, issues: d.checks?.issues ?? [] }));
        },
        fleetHomes: async () => {
          if (!depotReady) throw new Error("the depot engine was not loaded");
          const depots = ((docs.depots as { depots?: SavedDepot[] } | null)?.depots ?? []) as SavedDepot[];
          const input = fleetInput(depots, lines, (docs.fleet ?? null) as FleetDoc | null, prefs?.values);
          if (!input.groups.length) return null;
          return { input, homes: JSON.parse(assign_fleet(JSON.stringify(input))) as FleetHomes };
        },
        swept: async (tiles, input) => {
          if (!geometryReady) throw new Error("the street engines were not loaded");
          const g = new StreetGeometry();
          try {
            for (const k of tiles) {
              const [x, y] = k.split("/").map(Number);
              g.add_osm(await api.streetTile(x!, y!));
            }
            return JSON.parse(
              g.swept_paths(JSON.stringify(setups), side, JSON.stringify(input)),
            ) as SweptOutput;
          } finally {
            g.free();
          }
        },
      }),
    ),
  );
}

/**
 * Purpose: a snapshot of another project for the GIS tab's other projects layers, as the tab takes it
 * (`takeSnapshot`: its railway built with the railway engine, its lines, stops and depots). Inputs: the other
 * project's drawings as the API returns them. Output: the snapshot and what it holds.
 */
export async function otherProjectSnapshot(
  drawings: Partial<Record<DrawingKind, Drawing>>,
): Promise<{ snapshot: Snapshot; counts: ReturnType<typeof countsOf> }> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const snapshot = await takeSnapshot(drawings);
  return { snapshot, counts: countsOf(snapshot) };
}

/**
 * Purpose: the Tables tab's own settings for an agent (`tableSettings.ts`): the cost tables' country, fares,
 * benefit formulas and boardings, and the appraisal's own criteria. Output: the kind and document to save (null
 * for a read) and the settings now. Throws with a message for the agent.
 */
export async function tableSettings(
  docs: ProjectDocs,
  ask: TableAsk,
): Promise<ReturnType<typeof tableChange>> {
  return tableChange(
    {
      costs: (docs.costs ?? null) as TableDocs["costs"],
      fares: (docs.fares ?? null) as TableDocs["fares"],
      benefits: (docs.benefits ?? null) as TableDocs["benefits"],
      appraisal: (docs.appraisal ?? null) as TableDocs["appraisal"],
    },
    ask,
  );
}

/**
 * Purpose: the Schematic tab for an agent (`schematicEdit.ts`): the diagram's stations where the layout puts them,
 * and the planner's edits read or changed. Output: the schematic to save (null for a read) and the diagram now.
 * Throws with a message for the agent.
 */
export async function schematicEdit(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: SchematicAsk,
): Promise<SchematicDone> {
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return inProject(prefs, docs.fleet, plugins, async () => {
    const plugin = Object.values(pluginLinesOn(docs))
      .map((x) => x.line)
      .filter((l): l is PluginLineInput => l !== null && l !== undefined);
    const net = schematicNetwork(
      (docs.railway ?? null) as Network | null,
      (docs["street-lines"] ?? null) as StreetLinesDoc | null,
      plugin,
      prefs?.values,
    );
    return schematicChange(net, (docs.schematic ?? null) as SchematicDoc | null, ask);
  });
}

/**
 * Purpose: the fleet for an agent (`fleetEdit.ts`), with the project's vehicles and plugins in force: read it, or
 * add, change or remove fleet vehicles or an own vehicle type. Output: the fleet to save (null for a read) and
 * the fleet as it is now. Throws with a message for the agent.
 */
export async function fleetEdit(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: FleetAsk,
): Promise<FleetDone> {
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const depots = ((docs.depots as { depots?: { id: string }[] } | null)?.depots ?? []).map((d) => d.id);
  return inProject(prefs, docs.fleet, plugins, async () => fleetChange(docs.fleet ?? null, depots, ask));
}

/**
 * Purpose: Project preferences for an agent (`preferencesEdit.ts`): read the library's parameters with the
 * project's values, or change values and the other sections as the page does. Output: the preferences to save
 * (null for a read) and what was read or changed. Throws with a message for the agent.
 */
export async function projectPreferences(docs: ProjectDocs, ask: PreferencesAsk): Promise<PreferencesDone> {
  return preferencesChange((docs.preferences ?? null) as PreferencesDoc | null, ask);
}

/**
 * Purpose: the GIS tab's signal corridors for an agent (`corridorEdit.ts`): read them with their plans, or make,
 * change or remove one, its junctions picked on the street layout with the project's setups and driving side.
 * Output: the corridors document to save (null for a read) and the corridors with their plans. Throws when the
 * street engines were not loaded, or with a message for the agent.
 */
export async function signalCorridors(
  docs: ProjectDocs,
  ask: CorridorAsk,
  api: Pick<StreetTileApi, "streetTile">,
): Promise<CorridorDone> {
  if (!streetsReady || !geometryReady) throw new Error("the street engines were not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return corridorChange(
    (docs["signal-corridors"] ?? null) as SignalCorridorsDoc | null,
    ((docs["street-lines"] as { lines?: SavedStreetLine[] } | null)?.lines ?? []) as SavedStreetLine[],
    (docs["street-setups"] ?? []) as StreetSetup[],
    prefs,
    streetRulesFrom(prefs).traffic_side,
    api,
    ask,
  );
}

/**
 * Purpose: the GIS tab's street setup for an agent (`streetLayout.ts`): read the streets and junctions of a box as
 * the editor shows them, or change a street's or a junction's setup as the editor does, with the project's
 * driving side. Output: what was read, or the setups document to save with the street or junction as it is now.
 * Throws when the street engines were not loaded, or with a message for the agent.
 */
export async function streetLayout(
  docs: ProjectDocs,
  ask: StreetLayoutAsk,
  api: Pick<StreetTileApi, "streetTile">,
): Promise<StreetLayoutRead | StreetLayoutChange> {
  if (!streetsReady || !geometryReady) throw new Error("the street engines were not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const side = streetRulesFrom(prefs).traffic_side;
  const setups = (docs["street-setups"] ?? []) as StreetSetup[];
  const junctions = (docs["junction-setups"] ?? []) as JunctionSetup[];
  return ask.action === "read"
    ? readLayout(ask, setups, junctions, side, api)
    : changeLayout(ask, setups, junctions, side, api);
}

/** The page's data calls the plugin line tools make: terrain profiles, water and its crossings, depths. */
export interface PluginLineApi extends WaterApi {
  /** Terrain profiles of lines at a spacing, with the OpenStreetMap buildings each passes over. */
  profiles(lines: LonLat[][], spacingM: number, buildings: boolean): Promise<TerrainProfiles>;
  /** OpenStreetMap bridges, locks and breakwaters of a box (an older server sends no breakwaters). */
  waterCrossings(
    box: WaterBox,
  ): Promise<{ bridges: WaterBridge[]; locks: WaterLock[]; breakwaters?: WaterBreakwater[] }>;
  /** GEBCO depths at points, kept with the project. */
  depths(points: LonLat[]): Promise<(number | null)[]>;
}

/**
 * Purpose: the Create tab's cable car, ferry and service zone tools for an agent (`pluginLines.ts`), with the
 * project's plugins and parameter values in force: read the lines, draw or change one, remove one, or estimate a
 * zone. Output: the "plugin-lines" drawing to save (null when nothing is saved) and what was read or built.
 * Throws when the mode kits were not loaded, or with a message for the agent.
 */
export async function pluginLineEdit(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: PluginLinesAsk,
  api: PluginLineApi,
): Promise<PluginLinesDone> {
  if (!kitsReady) throw new Error("the mode kits were not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return inProject(prefs, docs.fleet, plugins, async () => {
    const fns: PluginLineFns = {
      kits: {
        buildSpanLine: (l) => JSON.parse(build_span_line(JSON.stringify(l))),
        buildWaterLine: (l) => JSON.parse(build_water_line(JSON.stringify(l))),
        estimateZone: (z) => JSON.parse(estimate_zone(JSON.stringify(z))),
        simulateZone: (d) => JSON.parse(simulate_zone(JSON.stringify(d))),
      },
      tools: pluginTools(),
      values: (mode, context) => projectValues(mode, context, prefs?.values),
      profiles: (lines) => api.profiles(lines, SPAN_TERRAIN_SPACING_M, true),
      surroundings: async (box): Promise<Omit<Surroundings, "depths">> => {
        const [water, crossings] = await Promise.all([api.water(box), api.waterCrossings(box)]);
        return {
          bbox: box,
          areas: water.areas,
          sea: water.sea,
          rivers: water.rivers.map((r) => r.line),
          bridges: crossings.bridges,
          locks: crossings.locks,
          breakwaters: crossings.breakwaters ?? [],
        };
      },
      depths: (points) => api.depths(points),
    };
    return pluginLineChange((docs["plugin-lines"] ?? null) as PluginLinesDoc | null, ask, fns);
  });
}

/** The page's data calls the noise map makes. */
export interface NoiseApi extends Pick<CostApi, "heights"> {
  /** OpenStreetMap buildings of a zoom-14 tile, from the project's import. */
  buildingTile(x: number, y: number): Promise<NoiseBuilding[]>;
  /** People per cell over a box: the project's population layer, else WorldPop. */
  populationGrid(bbox: [number, number, number, number]): Promise<PeopleGrid>;
}

/** The noise engine in this thread, one estimator per estimate. */
const noiseRunner = engineRunner(async () => {
  const n = new NoiseEstimator();
  return {
    estimate: (input) => JSON.parse(n.estimate(JSON.stringify(input))),
    image: (indicator, fromDb, alpha) => n.image(indicator, fromDb, alpha),
    levels: (indicator) => n.levels(indicator),
    dispose: () => n.free(),
  };
});

/** What the noise map for an agent gives back: the result to keep, its fingerprint, and the summary. */
export interface NoiseMapDone {
  /** The panel's saved result as its JSON text (projects/results.ts), or null when nothing was worked out. */
  saved: string | null;
  inputs: string | null;
  summary: unknown;
  error?: string;
}

/**
 * Purpose: the GIS tab's Noise map for an agent (`noiseRun.ts`), worked out by the panel's own calculation with
 * the project's rail rules, plugins and values in force: the current design or a Tables tab scenario at a level
 * of detail, compared to another when asked, with the buildings, terrain and people the panel loads.
 * Output: the result as the panel keeps it, its fingerprint, and a summary. Throws when the noise engine was
 * not loaded, or with a message for the agent.
 */
export async function noiseMap(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: NoiseMapAsk,
  api: NoiseApi,
): Promise<NoiseMapDone> {
  if (!noiseReady) throw new Error("the noise engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const scenarios = ((docs.scenarios ?? null) as ScenariosDoc | null)?.scenarios ?? [];
  const streetLines = (docs["street-lines"] ?? null) as StreetLinesDoc | null;
  const railway = (docs.railway ?? null) as Network | null;
  const pluginLines = pluginLinesOn(docs);
  const choices = noiseChoices(ask);
  const design = (id: string) => {
    if (id === CURRENT) return { name: tNow("noise.currentDesign"), design: { streetLines, railway } };
    const s = scenarios.find((x) => x.id === id);
    if (!s)
      throw new Error(
        `no scenario ${id}; give "current" or one of: ${scenarios.map((x) => `${x.id} (${x.name})`).join(", ") || "none saved"}`,
      );
    return { name: s.name, design: { streetLines: s.streetLines, railway: s.railway } };
  };
  const main = design(choices.mainId);
  const other = choices.otherId ? design(choices.otherId) : null;
  // Cable car and ferry lines are saved with the project, not with a scenario: they belong to the current design.
  const pointsOf = (id: string) => (id === CURRENT ? pluginSources(pluginLines) : []);
  const mainPoints = pointsOf(choices.mainId);
  const otherPoints = other ? pointsOf(choices.otherId) : [];
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, async () => {
      const done = await computeNoise(
        {
          main: { ...main, points: mainPoints },
          other: other ? { ...other, points: otherPoints } : null,
          level: choices.level,
          withBuildings: choices.withBuildings,
          withTerrain: choices.withTerrain,
          preferences: prefs?.values,
        },
        {
          loadRail: loadRailEngine,
          fetchTile: (x, y) => api.buildingTile(x, y),
          fetchTerrain: (points) => api.heights(points),
          railHeights: (points) => api.heights(points),
          runNoise: noiseRunner,
          roadRun: async (side) => ask.runs?.[side] ?? null,
          people: (box, near) => fetchPopulationOver(box, near, (b) => api.populationGrid(b)),
        },
      );
      if ("error" in done) return { saved: null, inputs: null, summary: null, error: done.error };
      const inputs = noiseInputs(
        choices,
        main.design,
        other?.design ?? null,
        pluginLines,
        mainPoints.length > 0 || otherPoints.length > 0,
        prefs?.values,
      );
      return { saved: resultToJson({ result: done, choices }), inputs, summary: noiseSummary(done) };
    }),
  );
}
