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
import {
  build_span_line,
  build_water_line,
  estimate_zone,
  simulate_zone,
} from "../wasm/mode-kits/mode_kits_wasm.js";
import {
  type PluginLineFns,
  pluginLineChange,
  type PluginLinesAsk,
  type PluginLinesDone,
} from "./pluginLines";
import type { PluginLinesDoc } from "../kits/saved";
import { NoiseEstimator } from "../wasm/noise/noise_wasm.js";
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
import { type HeightsSource, type TileHeightsFetcher } from "../features/railways/terrainTiles";
import { dayShares } from "../features/timetables/feed";
import { simulationYearsFrom } from "../workspace/calendar";
import { climateFrom } from "../workspace/climate";
import { networkPolylines, weightedClimates } from "../workspace/climateZones";
import type { DepotsDoc } from "../features/depots/types";
import { type WaterBox } from "../features/schematic/water";
import type { SchematicDoc } from "../features/schematic/common";
import type { PluginLineInput } from "../features/journey-planner/network";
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
import { loadRailEngine } from "../features/railways/engine";
import { railValues, setProjectRailRules } from "../features/railways/projectRules";
import type { LonLat, Network } from "../features/railways/types";
import { type BenefitsApi, inBatches } from "../features/benefits/data";
import type { BenefitsDoc } from "../features/benefits/formulas";
import { paramValue as benefitParam } from "../features/benefits/params";
import type { Region } from "../features/benefits/regions";
import { loadZones, type RidershipZones } from "../features/capacity/ridership";
import { transitOf } from "../features/demand/bundle";
import type { DepotEngine, SavedDepot } from "../features/depots/types";
import { type FleetDoc } from "../features/fleet/model";
import { type FleetHomes, fleetInput } from "../features/depots/fleetHomes";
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
import { StreetGeometry } from "../wasm/street-geometry/street_geometry_wasm.js";
import type { SweptOutput } from "../features/street-setup/lanes";
import type { JunctionSetup, StreetSetup } from "../features/street-setup/types";
import { pluginTools, type ProjectPlugin, projectValues } from "../plugins/registry";
import { calendarFrom } from "../workspace/calendar";
import {
  delaysFrom,
  designTextsFrom,
  designValuesFrom,
  type PreferencesDoc,
  streetRulesFrom,
  switchChoiceFrom,
} from "../workspace/preferences";
import {
  depotReady,
  railReady,
  gtfsReady,
  streetsReady,
  geometryReady,
  kitsReady,
  noiseReady,
  type ProjectDocs,
  type DemandRunIn,
  inProject,
  networkTimetable,
  usedRidership,
  type CostApi,
  errorText,
  streetLinesOf,
  pluginLinesOn,
  withRailRules,
  dayPublications,
  type StreetTileApi,
} from "./runs/engines";
import { costTables, networkTables } from "./runs/tables";
import { type WaterApi } from "./runs/exports";
export {
  type ExportedFile,
  mapView,
  gisExport,
  alignmentExport,
  type FeedAsk,
  timetableExport,
  demandZonesExport,
  roadParquet,
  type WaterApi,
  standaloneSvg,
  type MapAsk,
  type MapDrawn,
  schematicMap,
} from "./runs/exports";
export {
  type CostTablesBuilt,
  costTables,
  type ScenarioComparisonBuilt,
  scenarioComparison,
  type BenefitTablesBuilt,
  benefitTables,
  type NetworkTablesBuilt,
  networkTables,
  type FareTablesBuilt,
  fareTables,
  type AppraisalRowOut,
  type AppraisalTablesBuilt,
  appraisalTables,
} from "./runs/tables";
export {
  initEngines,
  type ProjectDocs,
  type DemandRunIn,
  type CostApi,
  type RailBuilt,
  type StreetTileApi,
} from "./runs/engines";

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

/** The depot engine in this thread: only `analyse` is needed for a run. */
const depotEngine: Pick<DepotEngine, "analyse"> = {
  analyse: async (input) => JSON.parse(analyse_depot(JSON.stringify(input))),
};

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

/** The railway's checks for an agent, with where its findings' piece is when they were asked for in pieces. */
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
