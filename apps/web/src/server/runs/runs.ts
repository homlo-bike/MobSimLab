/**
 * The project's runs as the page starts them, for the project runs bundle (apps/web/src/server/projectRuns.ts is its
 * entry): the Simulator tab's road run with its railway topology and ridership, the calendar run and the demand run.
 */
import { analyse_depot } from "../../wasm/depot-layout/depot_layout_wasm.js";
import { demandTiles, MAX_DEMAND_TILES } from "../../features/demand/api";
import { estimateZones, lineCapacities, makeBundle, withStepFree } from "../../features/demand/bundle";
import { MAX_COUNTS, observedForRun, typedStopCounts } from "../../features/demand/Calibration";
import { centreTile, loadZoneData } from "../../features/demand/load";
import { demandValue, demandValues } from "../../features/demand/params";
import { activeZones, type DemandDoc, hexZones, linePoints } from "../../features/demand/zones";
import { partStepFree, schematicNetwork } from "../../features/schematic/lines";
import { buildDrawnNetwork, type DrawnNetwork, drawnProblem } from "../../features/capacity/drawn";
import { projectRunSettings } from "../../features/capacity/projectSettings";
import {
  buildPlan,
  type CalendarPlan,
  dayFigures,
  FIGURES,
  MAX_DAYS,
  periodsFor,
  type RunMode,
  weatherPeriods,
} from "../../features/calendar-run/model";
import {
  hvacFullKwhFromService,
  hvacFullKwhPerDay,
  libValue,
  switchKwhPerFrostDay,
  weatherPlan,
  weatherSettings,
} from "../../features/calendar-run/weather";
import { weekdayServiceHours } from "../../features/costs/model";
import { dayShares } from "../../features/timetables/feed";
import { simulationYearsFrom } from "../../workspace/calendar";
import { climateFrom } from "../../workspace/climate";
import { networkPolylines, weightedClimates } from "../../workspace/climateZones";
import { tNow } from "../../i18n/i18n";
import { type BenefitIndicators, countryFigures } from "../../features/benefits/data";
import { loadRailEngine } from "../../features/railways/engine";
import { railValues, setProjectRailRules } from "../../features/railways/projectRules";
import type { LonLat, Network } from "../../features/railways/types";
import { type BenefitsApi, inBatches } from "../../features/benefits/data";
import type { BenefitsDoc } from "../../features/benefits/formulas";
import { paramValue as benefitParam } from "../../features/benefits/params";
import type { Region } from "../../features/benefits/regions";
import { loadZones, type RidershipZones } from "../../features/capacity/ridership";
import { transitOf } from "../../features/demand/bundle";
import type { DepotEngine, SavedDepot } from "../../features/depots/types";
import { passengerDwells } from "../../features/road-sim/dwells";
import { analysedDepots, buildScenario } from "../../features/road-sim/scenario";
import { type SavedStreetLine, type StreetLinesDoc } from "../../features/street-lines/saved";
import type { JunctionSetup, StreetSetup } from "../../features/street-setup/types";
import { type ProjectPlugin } from "../../plugins/registry";
import { calendarFrom } from "../../workspace/calendar";
import {
  delaysFrom,
  designTextsFrom,
  designValuesFrom,
  type PreferencesDoc,
  switchChoiceFrom,
} from "../../workspace/preferences";
import {
  depotReady,
  type ProjectDocs,
  type DemandRunIn,
  inProject,
  networkTimetable,
  usedRidership,
  type CostApi,
  errorText,
  streetLinesOf,
  dayPublications,
  type StreetTileApi,
} from "./engines";
import { costTables, networkTables } from "./tables";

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
export async function roadRailTopology(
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
export const depotEngine: Pick<DepotEngine, "analyse"> = {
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
export function switchesIn(topology: string): number {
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
 * feed and the observed figures to calibrate to (with the boardings typed per stop).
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
    const typed = ((docs.benefits ?? null) as BenefitsDoc | null)?.boardings;
    const stopNames = Object.fromEntries(transit.stops.map((st) => [st.id, st.name]));
    const observed = observedForRun(doc?.observed, typed, stopNames);
    const saved = Math.min(doc?.observed?.counts?.length ?? 0, MAX_COUNTS);
    const leftOut = typedStopCounts(doc?.observed, typed, stopNames).length - (MAX_COUNTS - saved);
    if (leftOut > 0) notes.push(tNow("dem.typedCapped", { max: MAX_COUNTS, count: leftOut }));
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
