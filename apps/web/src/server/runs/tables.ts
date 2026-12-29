/**
 * The Tables tab's tables as the page works them out, for the project runs bundle (apps/web/src/server/projectRuns.ts
 * is its entry): costs, the scenario comparison, benefits, the network, fares and the appraisal.
 */
import { schematicNetwork } from "../../features/schematic/lines";
import {
  type AppraisalFacts,
  appraisalLines,
  countryFacts,
  mcaLines,
  uncostedLines,
  withEnergyAndBuild,
} from "../../features/appraisal/inputs";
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
} from "../../features/appraisal/model";
import { EQUITY_ELASTICITY, whoGains, type WhoGains, zoneIncomes } from "../../features/appraisal/equity";
import { type Confidence, confidence, type ConfidenceOf } from "../../features/appraisal/confidence";
import { type Relatable, relatable } from "../../features/appraisal/units";
import { withBase } from "../../features/appraisal/vsBase";
import { GRID, libraryRange, ownValue as energyOwn } from "../../features/energy/params";
import { networkKey, type TestArchive } from "../../features/capacity/testSummary";
import { resultFromJson } from "../../projects/results";
import {
  type Figures,
  figures,
  type Scenario as SavedScenario,
  type ScenariosDoc,
} from "../../features/tables/scenarioModel";
import { baseOf, SCENARIO_KINDS, scenarioView } from "../../features/scenarios/model";
import { projectScenarios } from "../railStages";
import { energyInputs } from "../../features/energy/EnergySection";
import { loadWasmEnergy } from "../../features/energy/engine";
import { energyInTables } from "../../features/energy/params";
import type { EnergyEstimate } from "../../features/energy/types";
import { type LineFact, lineFacts } from "../../features/tables/lineFacts";
import {
  fareEstimate,
  type FareEstimate,
  type FareInput,
  type FaresDoc,
  type FareStructure,
  lineTrips,
  YEARS as FARE_YEARS,
} from "../../features/fares/model";
import type { SchematicDoc } from "../../features/schematic/common";
import { defaultOrigin, layout } from "../../features/schematic/layout";
import type { PluginLineInput } from "../../features/journey-planner/network";
import { type Quantities, quantities } from "../../features/tables/quantities";
import {
  catchment,
  catchments,
  estimate as benefitEstimate,
  type Estimate as BenefitEstimate,
  prepare,
  prepareValues,
} from "../../features/benefits/model";
import { catchmentTiles, loadTiles, MAX_TILES, type PopulationAnswer } from "../../features/benefits/data";
import { networkOf } from "../../features/benefits/network";
import { accessByScenario, spendingFrom } from "../../features/benefits/run";
import { loadWasmReach } from "../../features/journey-planner/engine";
import { withDemandRidership } from "../../features/demand/ridership";
import { tNow } from "../../i18n/i18n";
import { type BenefitIndicators, countryFigures } from "../../features/benefits/data";
import { convertTo, countryCurrency } from "../../features/costs/currency";
import { type CountryEconomy, type Prices, pricesFrom } from "../../features/costs/economy";
import { landValueAt } from "../../features/costs/land";
import { type Estimate as CostEstimate, estimate, isConstruction, sum } from "../../features/costs/model";
import { type Triple } from "../../features/costs/params";
import type { Network } from "../../features/railways/types";
import { ferryLines } from "../../features/tables/ferries";
import { ropewayLines } from "../../features/tables/ropeways";
import { type BenefitsApi, inBatches } from "../../features/benefits/data";
import type { BenefitsDoc } from "../../features/benefits/formulas";
import type { Region } from "../../features/benefits/regions";
import { type StreetLinesDoc } from "../../features/street-lines/saved";
import { pluginLineOf } from "../../kits/saved";
import { type ProjectPlugin } from "../../plugins/registry";
import { calendarFrom } from "../../workspace/calendar";
import { type PreferencesDoc, sameNameStationM } from "../../workspace/preferences";
import {
  railReady,
  plannerReady,
  energyReady,
  type ProjectDocs,
  type DemandRunIn,
  inProject,
  networkTimetable,
  usedRidership,
  BASE_YEAR,
  type CostApi,
  errorText,
  type RailBuilt,
  streetLinesOf,
  pluginLinesOn,
  builtRail,
  projectCurrency,
} from "./engines";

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
        if (econ.adjusted) notes.push(econ.adjusted);
      } catch (e) {
        notes.push(
          `the figures of country ${code} did not load (${errorText(e)}): prices are in base-year US$`,
        );
      }
    else notes.push("no country is known: prices are in base-year international dollars");

    // The country's prices, then the same in the project's currency.
    const local = pricesFrom(econ, values);
    const conv = convertTo(await projectCurrency(prefs, api, notes, local), local.currency, local.fx);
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
  /**
   * Each of the project's scenarios in the order the planner sorted them (the page's columns), then each copy of
   * the design saved before scenarios, newest last; money in `currency`.
   */
  designs: {
    /** The scenario's id, or the copy's. */
    id: string | null;
    name: string | null;
    /** When a copy was saved; null for a scenario. */
    savedAt: string | null;
    /** "scenario": one of the project's scenarios; "copy": a copy of the design saved before scenarios. */
    kind: "scenario" | "copy";
    /** Whether it is the project's base scenario, which the others are compared with. */
    base: boolean;
    figures: Figures;
    /** Weekday riders of all lines (low, medium, high); null without service. */
    riders: Triple | null;
    /** Whether the riders are the scenario's run's (`runs`), else the benefit tables' formulas gave them. */
    demandRidership: boolean;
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
 * weekday riders and walking coverage from the benefit tables: the figures of each of the project's scenarios
 * (the objects that belong to it, as the page's columns) and of each copy of the design saved before scenarios
 * (each railway built by the engine with its terrain heights), with the medium construction and operating cost
 * at the library's prices in the project's currency, else the country's currency as the cost tables pick it.
 * A scenario's riders are those of the full simulation it reads (`runs`), as the Tables read them when it is
 * shown, so scenarios are compared run against run; a scenario without such a run, and a copy, which has no
 * runs, take the benefit tables' formulas (`demandRidership` says which). With one scenario, its trains run to
 * the published timetable, as the page's tables; with several, and for a copy, to the timetable its own build
 * publishes, since the published timetable is the project's one.
 * Inputs: as `benefitTables`, with the project's scenarios and saved copies in `docs.scenarios`, and in place of
 * the demand run the riders of the full simulation each scenario reads, by scenario id (a scenario left out, or
 * null, has none).
 * Output: the figures of each design. Throws when the engines were not loaded.
 */
export async function scenarioComparison(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  areaCountry: string | null,
  runs: Readonly<Record<string, DemandRunIn | null>>,
  api: CostApi & BenefitsApi,
): Promise<ScenarioComparisonBuilt> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const scenariosDoc = (docs.scenarios ?? null) as ScenariosDoc | null;
  const copies = (scenariosDoc?.scenarios ?? []) as SavedScenario[];
  const list = projectScenarios(scenariosDoc);
  const base = baseOf(scenariosDoc);
  const notes: string[] = [];
  const measure = async (
    own: ProjectDocs,
    tag: string | null,
    published: boolean,
    run: DemandRunIn | null,
  ) => {
    const railway = (own.railway ?? null) as Network | null;
    const streetLines = (own["street-lines"] ?? null) as StreetLinesDoc | null;
    const built = await builtRail(own, plugins, api);
    const named = (n: string) => (tag ? `${tag}: ${n}` : n);
    if (built.note) notes.push(named(built.note));
    const inputs: ProjectDocs = {
      ...own,
      ...(published ? {} : { "rail-timetable": built.timetable ?? null }),
    };
    const benefits = await benefitTables(inputs, plugins, areaCountry, run, api, built);
    notes.push(...benefits.notes.map(named));
    const total = benefits.estimate?.rows.find((r) => r.scope === "total");
    return {
      benefits,
      figures: await inProject(prefs, docs.fleet, plugins, async () =>
        figures(railway, built.rail, streetLines, prefs?.values),
      ),
      riders: (total?.values.ridership_daily ?? null) as Triple | null,
      demandRidership: benefits.demandRidership,
      coverage: benefits.estimate ? (benefits.coverage ?? null) : null,
    };
  };
  const designs: ScenarioComparisonBuilt["designs"] = [];
  let baseCosts: CostTablesBuilt | null = null;
  for (const s of list) {
    // The scenario's own objects of every drawing whose objects belong to scenarios, as the page shows them.
    const own: ProjectDocs = { ...docs };
    for (const kind of SCENARIO_KINDS)
      if (kind in docs)
        (own as Record<string, unknown>)[kind] = scenarioView(
          kind,
          docs[kind as keyof ProjectDocs],
          s.id,
          base,
        );
    const m = await measure(own, list.length > 1 ? s.name : null, list.length === 1, runs[s.id] ?? null);
    // The base scenario's cost tables pick the currency (any scenario's would: they share the country).
    if (s.id === base || !baseCosts) baseCosts = m.benefits.costs;
    designs.push({
      id: s.id,
      name: s.name,
      savedAt: null,
      kind: "scenario",
      base: s.id === base,
      figures: m.figures,
      riders: m.riders,
      demandRidership: m.demandRidership,
      coverage: m.coverage,
    });
  }
  for (const c of copies) {
    const own: ProjectDocs = { ...docs, railway: c.railway ?? null, "street-lines": c.streetLines ?? null };
    const m = await measure(own, c.name, false, null);
    designs.push({
      id: c.id,
      name: c.name,
      savedAt: c.savedAt,
      kind: "copy",
      base: false,
      figures: m.figures,
      riders: m.riders,
      demandRidership: false,
      coverage: m.coverage,
    });
  }
  // The currency as the page shows it: the project's, else the country's that the cost tables pick.
  const costs = baseCosts!;
  const currency =
    (await projectCurrency(prefs, api, notes, costs.prices)) ??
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
  /** Whether the boardings come from a full simulation's riders (else from the benefit formulas). */
  demandRidership: boolean;
  notes: string[];
}

/** The fare revenue table's model input, with what it was worked out from (the appraisal reads it). */
export interface FaresWorked extends Omit<FareTablesBuilt, "demandRidership"> {
  input: FareInput | null;
}

/**
 * Purpose: the fare revenue table's input and estimate as the page works them out from the benefit tables'
 * boardings, the Schematic tab's tariff zones (stations placed by the network map's layout, only when there
 * are zones), the fares the project set and the cost tables' prices.
 */
export function faresFrom(docs: ProjectDocs, benefits: BenefitTablesBuilt): FaresWorked {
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
      demandRidership: benefits.demandRidership,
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
  /** Whether the riders come from a full simulation (else from the benefit formulas). */
  demandRidership: boolean;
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
      demandRidership: benefits.demandRidership,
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
