/**
 * The Simulator tab's road run as the page builds it, for the API (MCP `start_road_run`). Built by
 * `vite build -c vite.runs.config.ts` into apps/api/wasm/project-runs, so an agent's run is the same run a
 * planner starts with the same project: the same lines, depots, street and junction setups, depot layouts and
 * dwells from passengers.
 *
 * It runs in a worker thread of the API, one project at a time: the project's weekday service day, own vehicles
 * and plugins are set for the whole module, as the Workspace sets them for the open project. The data the page
 * asks the API for (country figures, population, buildings and places of a tile) the thread asks the API for.
 */
import { initSync as initDepot, analyse_depot } from "../wasm/depot-layout/depot_layout_wasm.js";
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
import { fleetFrom } from "../features/fleet/model";
import { setOwnVehicles } from "../features/fleet/registry";
import { setProjectServiceDay } from "../features/journey-planner/network";
import type { Timetable } from "../features/journey-planner/types";
import { passengerDwells } from "../features/road-sim/dwells";
import { analysedDepots, buildScenario } from "../features/road-sim/scenario";
import type { SavedStreetLine } from "../features/street-lines/saved";
import type { JunctionSetup, StreetSetup } from "../features/street-setup/types";
import { lineToolId } from "../kits/saved";
import {
  PLUGINS,
  pluginsOfProject,
  pluginTools,
  type ProjectPlugin,
  setActivePlugins,
} from "../plugins/registry";
import { calendarFrom, serviceDayFor } from "../workspace/calendar";
import type { PreferencesDoc } from "../workspace/preferences";

let depotReady = false;

/**
 * Purpose: instantiate the depot layout engine's WebAssembly module (once per thread).
 * Inputs: the bytes of depot_layout_wasm_bg.wasm, which the build copies next to this bundle.
 */
export function initEngines(depot: Uint8Array): void {
  if (!depotReady) initDepot({ module: depot });
  depotReady = true;
}

/** The project's saved documents a road run reads, by drawing kind (as the API keeps them). */
export interface ProjectDocs {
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

/** A finished demand run the project picked for ridership (Demand section), as the API has it. */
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
 * the demand run the project picked, and the planner's own boardings).
 * Inputs: the project's documents, its plugins, the demand run it picked for ridership (or null), what to run,
 * and the page's data calls answered by the API. Output: the run's settings and scenario. Throws when the depot
 * engine was not loaded.
 */
export async function roadRun(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  demandRun: DemandRunIn | null,
  ask: RoadRunAsk,
  api: BenefitsApi,
): Promise<RoadRunBuilt> {
  if (!depotReady) throw new Error("the depot engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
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
    };
  });
}
