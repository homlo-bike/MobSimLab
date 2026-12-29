/**
 * The project runs service's runs and Tables tab calculations (apps/api/src/simulation/project-runs.ts is the
 * service): the road, calendar and demand runs and the six tables, with the documents each reads.
 */
import { gunzipSync } from "node:zlib";
import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { AreaFactsService } from "../../projects/area-facts";
import { projectArea } from "../../projects/project-area";
import { type Database } from "../../db/database";
import { type ProjectActor, ProjectsService } from "../../projects/projects.service";
import { PluginsService } from "../../plugins/plugins.service";
import { CallerGoneError } from "../../agents/agent-call";
import { RunsService } from "../runs.service";
import { type RidershipOfRun } from "../runs/read";
import { DEFAULT_SCENARIO } from "../runs/types";
import { ProjectResultsService } from "../../projects/results";
import { type DataCall, buildInThread } from "./thread";

/** What a road run asks for (apps/web/src/server/projectRuns.ts `RoadRunAsk`). */
export interface RoadRunAsk {
  from_s: number;
  to_s: number;
  second?: { from_s: number; to_s: number };
  warmup_s: number;
  seed: number;
  conflicts: boolean;
  lines?: string[];
}

/** What the build gives back (apps/web/src/server/projectRuns.ts `RoadRunBuilt`). */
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
  unknownLines: string[];
  dwellNote: string | null;
  /** Why some or all level crossings are left out of the run, when they are. */
  crossingsNote?: string | null;
}

/** Drawing kinds a road run reads. */
const ROAD_DOCS = [
  "railway",
  "street-lines",
  "depots",
  "street-setups",
  "junction-setups",
  "preferences",
  "fleet",
  "rail-timetable",
  // The timetable is the base scenario's latest Run (features/timetables/scenarioTimetables.ts).
  "scenarios",
  "plugin-lines",
  "regions",
  "benefits",
  "costs",
  "demand",
] as const;

/** Drawing kinds the cost tables read. */
const COST_DOCS = [
  "railway",
  "street-lines",
  "plugin-lines",
  "preferences",
  "fleet",
  "regions",
  "costs",
] as const;

/** What the cost tables work out (apps/web/src/server/projectRuns.ts `CostTablesBuilt`). */
export interface CostTablesBuilt {
  estimate: {
    items: { category: string; mode: string; line: string | null; amount: [number, number, number] }[];
    lines: unknown[];
    modes: string[];
    notes: string[];
  };
  construction: [number, number, number];
  operating: [number, number, number];
  currency: string | null;
  country: string | null;
  income: string | null;
  rate: number;
  prices: Record<string, unknown>;
  perIntl: number;
  perUsd: number;
  notes: string[];
}

/** What the scenario comparison works out (apps/web/src/server/projectRuns.ts `ScenarioComparisonBuilt`). */
export interface ScenarioComparisonBuilt {
  designs: {
    id: string | null;
    name: string | null;
    savedAt: string | null;
    kind: "scenario" | "copy";
    base: boolean;
    figures: Record<string, number>;
    riders: [number, number, number] | null;
    demandRidership: boolean;
    coverage: { people: number; jobs: number } | null;
    /** Added by the API for a scenario: the full simulation it reads; absent for a copy, which has no runs. */
    source?: ScenarioRunSource;
  }[];
  currency: string;
  rate: number;
  notes: string[];
}

/** The full simulation a scenario of the comparison reads, and whether it is still up to date. */
export interface ScenarioRunSource {
  /**
   * "up_to_date": no part the comparison reads was saved since the run started; "out_of_date": some were
   * (`changed_since`); "unknown": the run is from before runs kept their record, so it cannot be told;
   * "missing": the scenario has no full simulation with riders, so the formulas give its riders.
   */
  state: "up_to_date" | "out_of_date" | "unknown" | "missing";
  /** The run, or null when missing. */
  run: (RidershipRun & { changed_since: string[] }) | null;
  /** Whether the design's riders are the run's (false when missing, or when the design has no service). */
  riders_from_run: boolean;
}

/**
 * Saved parts whose change makes a scenario's run out of date for the comparison: what it reads, without the
 * list of scenarios (choosing a run as the source saves it) and the published timetable (made from the railway,
 * which is checked itself).
 */
const RUN_INPUT_DOCS = [...COST_DOCS, "benefits", "demand"] as const;

/**
 * Purpose: the parts the comparison reads that were saved since a run started: their version now differs from
 * the one its run record kept (a part saved first since, or deleted since, counts too). Null when the run kept
 * no record. Pure.
 */
export function changedSinceRun(
  recorded: { kind: string; version: number }[] | null,
  now: Partial<Record<string, { version: number } | undefined>>,
): string[] | null {
  if (!recorded) return null;
  const was = new Map(recorded.map((d) => [d.kind, d.version]));
  return RUN_INPUT_DOCS.filter((k) => (now[k]?.version ?? null) !== (was.get(k) ?? null));
}

/** Purpose: the source of a scenario of the comparison: its run, or that it has none, and whether it is current. */
function sourceOf(
  run: RidershipOfRun | null,
  used: boolean,
  now: Partial<Record<string, { version: number } | undefined>>,
): ScenarioRunSource {
  if (!run) return { state: "missing", run: null, riders_from_run: false };
  const changed = changedSinceRun(run.drawings, now);
  return {
    state: changed === null ? "unknown" : changed.length ? "out_of_date" : "up_to_date",
    run: { ...ridershipRunOf(true, run)!, changed_since: changed ?? [] },
    riders_from_run: used,
  };
}

/** Purpose: the ids of the project's scenarios, as the page lists them (one default scenario when none was made). */
function scenarioIds(doc: unknown): string[] {
  const list = (doc as { list?: unknown } | null)?.list;
  const ids = Array.isArray(list)
    ? (list as ({ id?: unknown } | null)[]).flatMap((s) => (typeof s?.id === "string" ? [s.id] : []))
    : [];
  return ids.length ? ids : [DEFAULT_SCENARIO];
}

/** Drawing kinds the benefit tables read (with the cost tables' own). */
// `scenarios`: the timetable is the base scenario's latest Run (features/timetables/scenarioTimetables.ts).
const BENEFIT_DOCS = [...COST_DOCS, "rail-timetable", "scenarios", "benefits", "demand"] as const;

/** Drawing kinds the scenario comparison reads: the benefit tables' own and the saved scenarios. */
const SCENARIO_DOCS = BENEFIT_DOCS;

/** The full simulation whose riders a table read: where its ridership comes from (batch 5, provenance). */
export interface RidershipRun {
  run_id: string;
  finished_at: string | null;
  /** The scenario's name as it was when the run ran (the base scenario). */
  scenario: string | null;
  /** Whether it is the run chosen in Sim Lab as the scenario's source (else the newest with riders). */
  chosen_in_sim_lab: boolean;
}

/** Purpose: the run a table's riders came from, when they came from one (`demandRidership`), else null. */
function ridershipRunOf(used: boolean, run: RidershipOfRun | null): RidershipRun | null {
  return used && run
    ? { run_id: run.id, finished_at: run.finishedAt, scenario: run.scenario, chosen_in_sim_lab: run.chosen }
    : null;
}

/** What the benefit tables work out (apps/web/src/server/projectRuns.ts `BenefitTablesBuilt`). */
export interface BenefitTablesBuilt {
  estimate: {
    rows: {
      id: string;
      scope: string;
      name: string;
      mode: string | null;
      values: Record<string, number[]>;
    }[];
    draws: number;
    stations: Record<string, Record<string, number>>;
    gdpPerCapita?: number | null;
  } | null;
  riders: Record<string, [number, number, number]> | null;
  demandRidership: boolean;
  /** Added by the API: the full simulation whose riders the tables read; null when the formulas gave them. */
  ridershipRun?: RidershipRun | null;
  costs: CostTablesBuilt;
  notes: string[];
}

/** What the network tables work out (apps/web/src/server/projectRuns.ts `NetworkTablesBuilt`). */
export interface NetworkTablesBuilt {
  facts: Record<string, unknown>[];
  quantities: { rail: unknown[]; street: unknown[] };
  riders: Record<string, [number, number, number]> | null;
  energy: { lines: unknown[]; by_mode: Record<string, unknown>; total: unknown } | null;
  grid: { kgPerKwh: number; year: number } | null;
  benefits: BenefitTablesBuilt;
  /** Added by the API: the full simulation whose riders the tables read; null when the formulas gave them. */
  ridershipRun?: RidershipRun | null;
  notes: string[];
}

/** Drawing kinds the fare revenue table reads (with the benefit tables' own). */
const FARE_DOCS = [...BENEFIT_DOCS, "schematic", "fares"] as const;

/** What the fare revenue table works out (apps/web/src/server/projectRuns.ts `FareTablesBuilt`). */
export interface FareTablesBuilt {
  structure: string;
  currency: string | null;
  perIntl: number;
  zones: number;
  estimate: { rows: Record<string, unknown>[]; years: Record<string, unknown>[]; draws: number } | null;
  demandRidership: boolean;
  /** Added by the API: the full simulation whose riders the table read; null when the formulas gave them. */
  ridershipRun?: RidershipRun | null;
  notes: string[];
}

/** Drawing kinds the appraisal reads (with the fare revenue table's own). */
const APPRAISAL_DOCS = [...FARE_DOCS, "appraisal"] as const;

/** Largest saved archive of system tests read for the appraisal, bytes of JSON. */
export const MAX_ARCHIVE_TEXT = 64 * 1024 * 1024;

/** What the appraisal works out (apps/web/src/server/projectRuns.ts `AppraisalTablesBuilt`). */
export interface AppraisalTablesBuilt {
  currency: string | null;
  rows: Record<string, unknown>[] | null;
  years: Record<string, unknown>[] | null;
  tornado: Record<string, unknown>[] | null;
  switching: Record<string, unknown>[] | null;
  tests: Record<string, unknown>[] | null;
  draws: number | null;
  mca: Record<string, unknown> | null;
  whoGains: Record<string, unknown> | null;
  affordability: Record<string, unknown> | null;
  confidence: Record<string, unknown> | null;
  units: Record<string, unknown> | null;
  previousModes: Record<string, unknown>[] | null;
  base: string | null;
  uncosted: string[];
  demandRidership: boolean;
  /** Added by the API: the full simulation whose riders the appraisal read; null when the formulas gave them. */
  ridershipRun?: RidershipRun | null;
  notes: string[];
}

/** Drawing kinds the fit report reads (apps/web/src/server/runs/fit.ts `FIT_DOCS`). */
const FIT_DOCS = ["demand", "benefits", "preferences"] as const;

/** One set of observed counts against the run (apps/web/src/features/fit/report.ts `FitStats`). */
export interface FitStats {
  rows: {
    kind: "line" | "stop";
    id: string;
    observed: number;
    modelled: number | null;
    geh: number | null;
  }[];
  matched: number;
  geh_under_5_share: number | null;
  rmse_pct: number | null;
  r2: number | null;
}

/** The fit report (apps/web/src/features/fit/report.ts `FitReport`). */
export interface FitReportBuilt {
  has_run: boolean;
  geh_hours: number;
  counts: FitStats;
  stations: FitStats;
  mode_shares: Record<string, { observed: number | null; modelled: number | null }>;
  mean_car_km: { observed: number | null; modelled: number | null };
  notes: string[];
  /** Added by the API: the full simulation compared; null before one with riders has run. */
  ridershipRun?: RidershipRun | null;
}

/** What a calendar run asks for (apps/web/src/server/projectRuns.ts `CalendarRunAsk`). */
export interface CalendarRunAsk {
  mode: "years" | "date" | "days";
  date?: string;
  from?: string;
  to?: string;
}

/** What the calendar run's build gives back (apps/web/src/server/projectRuns.ts `CalendarRunBuilt`). */
export interface CalendarRunBuilt {
  network: { kind: "files"; topology: string; topologyName: string; lines: string; linesName: string } | null;
  params: unknown;
  plan: unknown;
  cannotRun: string[];
  missing: string[];
  problem: string | null;
  notes: string[];
}

/** Drawing kinds a demand run reads. */
const DEMAND_DOCS = [...BENEFIT_DOCS, "street-setups"] as const;

/** What the demand run's build gives back (apps/web/src/server/projectRuns.ts `DemandRunBuilt`). */
export interface DemandRunBuilt {
  bundle: string;
  values: Record<string, number>;
  summary: { zones: number; stops: number; lines: number };
  gbfsUrl?: string;
  observed?: unknown;
  problem: string | null;
  notes: string[];
}

/** The runs and Tables tab calculations of ProjectRunsService, which delegates to it. */
export class ProjectRunsTables {
  constructor(
    private readonly projects: ProjectsService,
    private readonly runs: RunsService,
    private readonly plugins: PluginsService,
    private readonly data: (projectId: string) => DataCall,
    private readonly facts?: AreaFactsService,
    private readonly db?: Database,
    private readonly results?: ProjectResultsService,
  ) {}

  /**
   * Purpose: a road run of the project, built as the Simulator tab's Run button builds it (its street lines,
   * depots, street and junction setups, and dwells from passengers), ready for `RunsService.start`.
   * Inputs: the caller (must be able to read the project), the project and what to run.
   * Throws: the projects service's refusal; 400 when the build failed; 503 when the bundle is missing.
   */
  async roadRun(actor: ProjectActor, projectId: string, ask: RoadRunAsk): Promise<RoadRunBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(ROAD_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const demand = await this.simulatedRidership(actor, projectId);
    try {
      return await buildInThread<RoadRunBuilt>("roadRun", [docs, plugins, demand, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the road run could not be built: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the Tables tab's cost estimate of the project, worked out as the cost tables work it out from the
   * project's saved drawing (as after a Run in Sim Lab): the railway built with its terrain heights, the street and
   * plugin lines, and the country's prices in the project's currency.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the estimate failed; 503 when the bundle is missing.
   */
  async costTables(actor: ProjectActor, projectId: string): Promise<CostTablesBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(COST_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const areaCountry = await this.areaCountry(projectId);
    try {
      return await buildInThread<CostTablesBuilt>(
        "costTables",
        [docs, plugins, areaCountry],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the cost estimate could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the Tables tab's Compare scenarios table, worked out as the page works it out from the project's
   * saved data, with each design's weekday riders and walking coverage from the benefit tables: each of the
   * project's scenarios and each copy of the design saved before scenarios, each railway built with its terrain
   * heights, with the medium costs in the project's currency (ADR-0035, agent extras). Each scenario reads its own
   * full simulation's riders (the one chosen in Sim Lab as its source, else the newest with riders), as the Tables
   * read them when it is shown, and says which run that is, when it finished, and whether the project changed
   * since it ran (`ScenarioRunSource`); without one its riders come from the formulas. Takes minutes: the benefit
   * tables run once per design.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the comparison failed; 503 when the bundle is missing.
   */
  async scenarioComparison(actor: ProjectActor, projectId: string): Promise<ScenarioComparisonBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(SCENARIO_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const areaCountry = await this.areaCountry(projectId);
    // Each scenario's run is read in turn, and all of them are held for the build: a run's riders are a whole
    // demand result, so a project with many scenarios that ran holds many at once.
    const runs = new Map<string, RidershipOfRun | null>();
    for (const id of scenarioIds(docs.scenarios))
      if (!runs.has(id)) runs.set(id, await this.runs.latestRidership(actor, projectId, id));
    const runsIn = Object.fromEntries(
      [...runs].map(([id, r]) => [
        id,
        r ? { id: r.id, finishedAt: r.finishedAt, status: r.status, result: r.result } : null,
      ]),
    );
    let built: ScenarioComparisonBuilt;
    try {
      built = await buildInThread<ScenarioComparisonBuilt>(
        "scenarioComparison",
        [docs, plugins, areaCountry, runsIn],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the scenario comparison could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    for (const d of built.designs)
      if (d.kind === "scenario" && d.id !== null)
        d.source = sourceOf(runs.get(d.id) ?? null, d.demandRidership, all);
    return built;
  }

  /** Purpose: the main country of the project area (ISO alpha-2) as kept for it, or null. */
  private async areaCountry(projectId: string): Promise<string | null> {
    if (!this.facts || !this.db) return null;
    try {
      const area = await projectArea(this.db, projectId);
      const c = await this.facts.countries(projectId, area?.bbox ?? null);
      return c?.main?.iso2 ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Purpose: the project's ridership from the demand model: the riders of the base scenario's full simulation the
   * Tables read (the one chosen in Sim Lab as its source, else the latest with its Ridership step), or null before
   * one has run. The page takes the scenario shown instead (`useScenarioRiders`).
   */
  private simulatedRidership(actor: ProjectActor, projectId: string): Promise<RidershipOfRun | null> {
    return this.runs.latestRidership(actor, projectId);
  }

  /**
   * Purpose: the Tables tab's benefit estimate of the project, worked out as the benefit tables work it out from
   * the project's saved data (as after a Run in Sim Lab), with the cost estimate it builds on: each station's zone from
   * the buildings, places, population and regions, the travel times with and without each line from the journey
   * planner, and the riders of the base scenario's latest full simulation.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the estimate failed; 503 when the bundle is missing.
   */
  async benefitTables(actor: ProjectActor, projectId: string): Promise<BenefitTablesBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(BENEFIT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const [areaCountry, demand] = await Promise.all([
      this.areaCountry(projectId),
      this.simulatedRidership(actor, projectId),
    ]);
    try {
      const b = await buildInThread<BenefitTablesBuilt>(
        "benefitTables",
        [docs, plugins, areaCountry, demand],
        this.data(projectId),
      );
      return { ...b, ridershipRun: ridershipRunOf(b.demandRidership, demand) };
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the benefit estimate could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the Tables tab's network tables of the project (Summary, Infrastructure, Service and fleet with each
   * line's riders, Energy), worked out as the page works them out from the project's saved data, with the benefit
   * and cost estimates they read; the railway is built once for all of them.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the tables failed; 503 when the bundle is missing.
   */
  async networkTables(actor: ProjectActor, projectId: string): Promise<NetworkTablesBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(BENEFIT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const [areaCountry, demand] = await Promise.all([
      this.areaCountry(projectId),
      this.simulatedRidership(actor, projectId),
    ]);
    try {
      const b = await buildInThread<NetworkTablesBuilt>(
        "networkTables",
        [docs, plugins, areaCountry, demand],
        this.data(projectId),
      );
      return { ...b, ridershipRun: ridershipRunOf(b.benefits?.demandRidership ?? false, demand) };
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the network tables could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the Tables tab's fare revenue table of the project, worked out as the page works it out from the
   * project's saved data (as after a Run in Sim Lab): the benefit tables' boardings, the fare structure and values the
   * project set, the Schematic tab's tariff zones and the cost tables' currency.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the table failed; 503 when the bundle is missing.
   */
  async fareTables(actor: ProjectActor, projectId: string): Promise<FareTablesBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(FARE_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const [areaCountry, demand] = await Promise.all([
      this.areaCountry(projectId),
      this.simulatedRidership(actor, projectId),
    ]);
    try {
      const b = await buildInThread<FareTablesBuilt>(
        "fareTables",
        [docs, plugins, areaCountry, demand],
        this.data(projectId),
      );
      return { ...b, ridershipRun: ridershipRunOf(b.demandRidership, demand) };
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the fare revenue table could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** Purpose: the project's saved archive of system tests as JSON text, or null (none, or it cannot be read). */
  private async testArchive(actor: ProjectActor, projectId: string): Promise<string | null> {
    if (!this.results) return null;
    try {
      const got = await this.results.get(actor, projectId, "test-archive");
      if (!got) return null;
      return gunzipSync(got.body, { maxOutputLength: MAX_ARCHIVE_TEXT }).toString("utf8");
    } catch {
      return null;
    }
  }

  /**
   * Purpose: the Tables tab's appraisal of the project, worked out as the page works it out from the project's
   * saved data (as after a Run in Sim Lab): the cost, benefit, fare and energy tables, the country's facts, the latest
   * full simulation's riders, the appraisal settings, and the saved system tests for the base scenario.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the appraisal failed; 503 when the bundle is missing.
   */
  async appraisalTables(actor: ProjectActor, projectId: string): Promise<AppraisalTablesBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(APPRAISAL_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const [areaCountry, demand, archive] = await Promise.all([
      this.areaCountry(projectId),
      this.simulatedRidership(actor, projectId),
      this.testArchive(actor, projectId),
    ]);
    try {
      const b = await buildInThread<AppraisalTablesBuilt>(
        "appraisalTables",
        [docs, plugins, areaCountry, demand, archive],
        this.data(projectId),
      );
      return { ...b, ridershipRun: ridershipRunOf(b.demandRidership, demand) };
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the appraisal could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the fit report of the project: how the riders of its base scenario's full simulation (the one the
   * Tables read) match the boardings counted per line or stop, the boardings typed per station, and the observed
   * mode shares and mean car trip, with GEH, the share under GEH 5, %RMSE and R², and the run it compares.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the report failed; 503 when the bundle is missing.
   */
  async fitReport(actor: ProjectActor, projectId: string): Promise<FitReportBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(FIT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const demand = await this.simulatedRidership(actor, projectId);
    try {
      const b = await buildInThread<FitReportBuilt>("fitReportBuilt", [docs, demand], this.data(projectId));
      return { ...b, ridershipRun: ridershipRunOf(b.has_run, demand) };
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the fit report could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: a calendar run of the project, built as the Simulator tab's calendar run builds it: the Tables tab's
   * figures from the saved data, each day type's rail service, the day counts of the project calendar with its
   * climate, and the drawn railway for the worker's rail runs; ready for `RunsService.start`.
   * Inputs: the caller (must be able to read the project), the project and what to run.
   * Throws: the projects service's refusal; 400 when the build failed; 503 when the bundle is missing.
   */
  async calendarRun(actor: ProjectActor, projectId: string, ask: CalendarRunAsk): Promise<CalendarRunBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(BENEFIT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const [areaCountry, demand] = await Promise.all([
      this.areaCountry(projectId),
      this.simulatedRidership(actor, projectId),
    ]);
    try {
      return await buildInThread<CalendarRunBuilt>(
        "calendarRun",
        [docs, plugins, areaCountry, demand, ask],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the calendar run could not be built: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: a demand run of the project, built as the Tables tab's Demand section builds it (zones with their
   * people, jobs and students, the network's lines, the country's figures, street setups, the shared-bike feed
   * and the observed figures), ready for `RunsService.start`.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the build failed; 503 when the bundle is missing.
   */
  async demandRun(actor: ProjectActor, projectId: string): Promise<DemandRunBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(DEMAND_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const areaCountry = await this.areaCountry(projectId);
    try {
      return await buildInThread<DemandRunBuilt>(
        "demandRun",
        [docs, plugins, areaCountry],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the demand run could not be built: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}
