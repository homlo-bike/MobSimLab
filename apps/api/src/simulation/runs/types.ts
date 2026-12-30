/** The types, limits and messages of saved runs, and the small helpers they come with (RunsService). */
import { createGzip } from "node:zlib";
import { BadRequestException } from "@nestjs/common";
import { type JobQueueSpec } from "../../jobs/job-queue";
import { type RunKind, type RunStatus } from "../../db/database";
import type { CapacitySettings, SweepDesign, SweepMetric } from "../params";
import { type RoadScenario, type RoadSettings, tileOf } from "../road";
import type { CalendarPlan, CalendarSettings } from "../calendar";
import { type LineDesignParams } from "../line-design";
import type { DwellPlan, SimulationSettings } from "../sim-lab";

/** The network of a capacity run: the example metro, or the railway editor's topology with a lines file. */
export type RunNetwork =
  | { kind: "example" }
  | { kind: "files"; topology: string; topologyName: string; lines: string; linesName: string }
  /** The network and lines of a saved run of the same project (agents use this to avoid resending files). */
  | { kind: "run"; runId: string };

/** Purpose: a calendar plan as runs show it: without the day types' own service lines, which only the worker reads. */
export function shownPlan(plan: CalendarPlan): CalendarPlan {
  const day_types = Object.fromEntries(
    Object.entries(plan.day_types).map(([k, d]) => {
      const rest = { ...d };
      delete rest.lines;
      return [k, rest];
    }),
  ) as CalendarPlan["day_types"];
  return { ...plan, day_types };
}

/** What a planner asks for: a capacity run of one period, with or without the frequency sweep. */
export interface NewCapacityRun {
  kind: "capacity";
  network: RunNetwork;
  /** `CapacityParams` of crates/rail-sim/src/capacity.rs; missing fields take the kernel's defaults. */
  params: CapacitySettings;
  sweep: boolean;
}

/**
 * A sweep of the capacity run's settings (ADR-0035 §7): one capacity run per variant of the design, in one
 * job, with the Pareto front over the objectives (worker/src/mobsim_worker/jobs/sweep.py).
 */
export interface NewSweepRun {
  kind: "sweep";
  network: RunNetwork;
  /** Settings every variant shares; the design overrides the ones it varies. */
  params: CapacitySettings;
  design: SweepDesign;
  objectives: { metric: SweepMetric; better: "lower" | "higher" }[];
}

/**
 * A demand model run (ADR-0019): the Demand section's bundle (contracts/demand-input.schema.json, JSON text) and
 * the project's demand values (Project preferences). The worker checks the bundle when it reads it.
 */
export interface NewDemandRun {
  kind: "demand";
  bundle: string;
  values: Record<string, number>;
  /** What the list shows about the bundle. */
  summary: DemandSummary;
  /** A GBFS feed of the project's shared-bike scheme, read with the OpenStreetMap stations. */
  gbfsUrl?: string;
  /** Observed mode shares, mean car trip and boardings to calibrate to (09 §2.3). */
  observed?: ObservedDemand;
}

/** What the planner observed, for a demand run's calibration (worker `demand/calibrate.py`). */
export interface ObservedDemand {
  mode_shares?: { car: number; transit: number; walk: number; cycle: number };
  mean_car_km?: number;
  counts?: { kind: "line" | "stop"; id: string; value: number }[];
}

/** Size of a demand run's bundle, for the list of runs. */
export interface DemandSummary {
  zones: number;
  stops: number;
  lines: number;
}

/**
 * A road simulation (Phase 5): the project's street lines with their depots and the background traffic of the
 * GIS tab's street setup, in SUMO, for one period. The API adds the street tiles the lines need.
 */
export interface NewRoadRun {
  kind: "road";
  params: RoadSettings;
  scenario: RoadScenario;
}

/**
 * A calendar run (ADR-0020): the rail service (if the project has rail service lines) run once per day type over
 * its service day, and the day figures expanded over many years, one date or a row of dates (./calendar.ts).
 */
export interface NewCalendarRun {
  kind: "calendar";
  /** The rail network, or null when the project has no rail service to run. */
  network: RunNetwork | null;
  params: CalendarSettings;
  plan: CalendarPlan;
}

/**
 * A line design (ADR-0049): street lines and headways designed from a finished demand run of the project, for
 * the trips of its whole day, within a fleet or operating cost limit, scored with the planner's weights.
 */
export interface NewLineDesignRun {
  kind: "line_design";
  params: LineDesignParams;
}

/**
 * A simulation of the Sim Lab (./sim-lab.ts): one period or the full simulation of the project, with the checks
 * the planner leaves on, and the movement of every vehicle saved for the replay. It can be paused and resumed.
 */
/** The scenario every project has from the start (web `features/scenarios/model.ts` `DEFAULT_ID`). */
export const DEFAULT_SCENARIO = "default";

/** The project scenario (stage) a simulation ran: its id and its name when the run started. */
export interface RunTag {
  id: string;
  name: string;
}

export interface NewSimulationRun {
  kind: "simulation";
  /** The rail network, or null when the project has no rail service to run. */
  network: RunNetwork | null;
  params: CalendarSettings;
  plan: CalendarPlan;
  simulation: SimulationSettings;
  /** The street lines for the street peaks, or null when the project has none. */
  scenario: RoadScenario | null;
  /** The project scenario (stage) chosen under Map layers when the simulation started: its tag, never changed. */
  tag?: RunTag | null;
  /**
   * The Ridership step's demand model input, built by the API (`ProjectRunsService.demandRun`) when the
   * simulation has Ridership on; never sent by the page. `quick` in a test of one period (worker
   * `demand/quick.py`).
   */
  demand?: {
    bundle: string;
    values: Record<string, number>;
    quick: boolean;
    gbfsUrl?: string;
    observed?: ObservedDemand;
  };
  /** Why the Ridership step has no input (the demand model's input could not be built); shown with the run. */
  ridershipNote?: string;
  /** With the Ridership step: what the worker works each station's dwell out from with its riders. */
  dwellPlan?: DwellPlan;
}

export type NewRun =
  | NewCapacityRun
  | NewSweepRun
  | NewRoadRun
  | NewDemandRun
  | NewCalendarRun
  | NewLineDesignRun
  | NewSimulationRun;

/** What the run list shows about a road run's network: its lines and depots, and how many street tiles. */
export interface RoadNetworkSummary {
  kind: "road";
  lines: { index: number; name: string; mode: string; color: string }[];
  depots: number;
  tiles: number;
}

/** Most runs one person may have queued or running at once from the web app (agents have their own limit). */
export const MAX_OPEN_RUNS_PER_USER = 20;

/** The agent connection a run is started through, for the run limit and the audit trail (ADR-0035 §7). */
export interface AgentVia {
  connectionId: string;
  clientName: string;
  tool: string;
  /** Most runs this connection may have queued or running at once. */
  maxOpen: number;
}

/** One run in the project's list of saved runs. */
export interface RunSummary {
  id: string;
  kind: RunKind;
  status: RunStatus;
  network:
    | { kind: "example" }
    | { kind: "files"; topologyName: string; linesName: string }
    | RoadNetworkSummary
    | ({ kind: "demand" } & DemandSummary)
    | { kind: "line_design"; demandRunId: string }
    | { kind: "none" };
  /** Capacity runs and sweeps: their settings; road and calendar runs: theirs; null for demand runs. */
  params: CapacitySettings | RoadSettings | CalendarSettings | null;
  sweep: boolean;
  /** Calendar runs only: what is run and expanded (./calendar.ts). */
  plan?: CalendarPlan;
  /** Sweeps only: the design and the objectives of the Pareto front. */
  design?: SweepDesign;
  objectives?: NewSweepRun["objectives"];
  /** Line designs only: what the planner or agent asked for. */
  lineDesignParams?: LineDesignParams;
  /** Simulations only: what is run and checked. */
  simulation?: SimulationSettings;
  /** Simulations only: the project scenario it ran, or null for a simulation started before runs had tags. */
  tag?: RunTag | null;
  /** Simulations only: a pause was asked for; the run stops after the step it is on. */
  pauseRequested: boolean;
  /** Name of the agent connection that started the run, or null when a person did. */
  agent: string | null;
  /** The overall verdict once the period has been planned and run. */
  verdict: string | null;
  error: string | null;
  cancelRequested: boolean;
  createdBy: { id: string; displayName: string | null } | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

/** One run with what the worker found: `progress` while it runs, `result` (partial while running). */
export interface RunDetail extends RunSummary {
  progress: unknown;
  result: unknown;
}

/** Stored settings of a run (`simulation.run.input`). The network texts have their own columns. */
export interface StoredInput {
  network: RunSummary["network"];
  params: CapacitySettings | RoadSettings | CalendarSettings | null;
  sweep: boolean;
  plan?: CalendarPlan;
  design?: SweepDesign;
  objectives?: NewSweepRun["objectives"];
  /** Demand runs: the project's demand values the worker uses, and the shared-bike GBFS feed. */
  values?: Record<string, number>;
  gbfsUrl?: string;
  /** Demand runs: the observed data the worker calibrates to. */
  observed?: ObservedDemand;
  /** Line designs: what was asked for, and the worker's settings made from it (`workerSettings`). */
  lineDesignParams?: LineDesignParams;
  lineDesign?: Record<string, unknown>;
  /** Simulations: what is run and checked. */
  simulation?: SimulationSettings;
  /**
   * Simulations with Ridership on: the demand values, whether the model runs quick (worker `runner.py`) and
   * the shared-bike feed.
   */
  demand?: { values: Record<string, number>; quick: boolean; gbfsUrl?: string; observed?: ObservedDemand };
  /** Simulations: why the Ridership step has no input. */
  ridershipNote?: string;
  /** Simulations: the project scenario (stage) it ran; kept as it was when the run started. */
  tag?: RunTag;
  /** Simulations: what else went in, kept when the run started (the run record). */
  record?: RunRecordInput;
}

/**
 * What went into a simulation besides its settings, kept when it started, so its results can be explained and
 * repeated (the run record, `RunsRead.runRecord`): the app's version, the version of each of the project's saved
 * parts, and the project's preference values (the assumptions it changed from the library).
 */
export interface RunRecordInput {
  app_version: string;
  /** The app versions a resumed simulation went on with, in order, when they differ from the one before. */
  resumed_on?: string[];
  drawings: { kind: string; version: number; saved_at: string | null }[];
  preferences: Record<string, unknown> | null;
}

/** A file a run saved next to its result. */
export interface RunFile {
  name: string;
  mediaType: string;
  content: Buffer;
}

/**
 * Purpose: the drawn railway's topology among a simulation's saved rail network, or null when it ran on none or on
 * the example network (a name, not a layout).
 */
export function savedTopology(rail: string | null): string | null {
  return rail !== null && rail.trimStart().startsWith("{") ? rail : null;
}

/** The one example network the kernels know by name (crates/rail-sim/src/capacity_input.rs). */
export const EXAMPLE_NETWORK = "example:metro";

/** Largest street tile text of a road run (db/migrations/0009_road_runs.sql). */
export const MAX_ROAD_NETWORK_CHARS = 64 * 1024 * 1024;

/**
 * Most street tiles one demand run may take: about 28 × 28 km at 50° N and 36 × 36 km at 33° N, a whole city
 * network with its airport line. The tiles are compressed as they arrive, and the network column's size limit
 * (`MAX_ROAD_NETWORK_CHARS`) still guards a very dense area.
 */
export const MAX_DEMAND_TILES = 320;

/**
 * Purpose: the street tiles of a simulation: the street lines' first (the road simulator takes those, worker
 * `runner.py` `road_tiles`), then those only the Ridership step's zones need, each once.
 */
export function simulationTiles(road: [number, number][], zones: [number, number][]): [number, number][] {
  const seen = new Set(road.map(([x, y]) => `${x}/${y}`));
  return [...road, ...zones.filter(([x, y]) => !seen.has(`${x}/${y}`))];
}

/**
 * Purpose: the street tiles a demand run needs: the tile of every zone centre in the bundle (JSON text,
 * contracts/demand-input.schema.json) and the tiles around it, so streets reach past each zone's edge.
 * Output: tiles `[x, y]`, north to south, west to east; empty when the bundle has no zone centres.
 */
export function demandTiles(bundle: string): [number, number][] {
  let zones: unknown;
  try {
    zones = (JSON.parse(bundle) as { zones?: unknown }).zones;
  } catch {
    throw new BadRequestException("the demand model input is not JSON");
  }
  const seen = new Map<string, [number, number]>();
  for (const z of Array.isArray(zones) ? zones : []) {
    const c = (z as { centroid?: unknown })?.centroid;
    if (!Array.isArray(c) || typeof c[0] !== "number" || typeof c[1] !== "number") continue;
    if (!Number.isFinite(c[0]) || !Number.isFinite(c[1]) || Math.abs(c[1]) > 85) continue;
    const [x0, y0] = tileOf(c[0], c[1]);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) seen.set(`${x0 + dx}/${y0 + dy}`, [x0 + dx, y0 + dy]);
    if (seen.size > 4 * MAX_DEMAND_TILES) break;
  }
  return [...seen.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/**
 * Purpose: build a gzipped JSON list of strings whose items arrive out of order (tiles fetched in parallel),
 * compressing each one as soon as the items before it are in, so only the compressed list and the few items
 * waiting for an earlier one are held in memory.
 * Output: `put(index, text)` for each item 0…n−1, and `finish()`, which closes the list (items not yet put are
 * left out) and gives the gzipped bytes.
 */
export function gzipList(): { put: (i: number, text: string) => void; finish: () => Promise<Buffer> } {
  const gz = createGzip();
  const chunks: Buffer[] = [];
  gz.on("data", (c: Buffer) => chunks.push(c));
  const ended = new Promise<void>((ok, fail) => {
    gz.on("end", ok);
    gz.on("error", fail);
  });
  gz.write("[");
  const waiting = new Map<number, string>();
  let written = 0;
  return {
    put: (i, text) => {
      waiting.set(i, text);
      while (waiting.has(written)) {
        gz.write((written ? "," : "") + JSON.stringify(waiting.get(written)));
        waiting.delete(written++);
      }
    },
    finish: async () => {
      waiting.clear();
      gz.end("]");
      await ended;
      return Buffer.concat(chunks);
    },
  };
}

/** Message for a run whose worker stopped without settling it (a crash, a restart). */
export const WORKER_STOPPED = "the background worker stopped before the run finished; start it again";

/** Why a simulation was paused when its worker stopped (as the worker says it, worker/.../runner.py). */
export const SIMULATION_STOPPED =
  "the server stopped this run before it finished (the worker restarted, or the run made no progress for " +
  "6 hours); Resume goes on from where it stopped";

export const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Purpose: a run's overall verdict from its result: a simulation's own, or its rail run's; null if none. */
export function runVerdict(result: unknown): string | null {
  const r = result as { verdict?: unknown; run?: { verdict?: unknown } } | null | undefined;
  const v = r?.verdict ?? r?.run?.verdict;
  return typeof v === "string" ? v : null;
}

/** What the audit trail records about an agent that acted on a run. */
export const agentNote = (v: AgentVia) => ({
  connectionId: v.connectionId,
  client: v.clientName,
  tool: v.tool,
});

/** The stations a GBFS feed listed when it was last read, as kept with the project (`factKey.gbfs`). */
export interface KeptGbfs {
  url: string;
  readAt: string;
  stations: [number, number][];
}

/** Purpose: the kept stations of a feed from their stored text; null when there are none or they are not valid. */
export function keptGbfs(body: string | null | undefined): KeptGbfs | null {
  if (!body) return null;
  try {
    const v = JSON.parse(body) as Partial<KeptGbfs>;
    if (typeof v.readAt !== "string" || !Array.isArray(v.stations)) return null;
    const stations = v.stations.filter(
      (p): p is [number, number] =>
        Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]),
    );
    return stations.length ? { url: String(v.url ?? ""), readAt: v.readAt, stations } : null;
  } catch {
    return null;
  }
}

/** Why a run whose streets were loading when the server stopped did not run. */
export const RESTARTED_WHILE_LOADING =
  "the server restarted while the run's streets were loading; run it again";

/**
 * The queue the jobs process loads runs' street tiles from (ADR-0054): one run at a time. A job whose jobs process
 * stopped is taken again once (loading again is safe: a run whose tiles are in is skipped).
 */
export const STREET_TILES_QUEUE: JobQueueSpec = {
  name: "street-tiles",
  atOnce: 1,
  expireInSeconds: 3 * 3600,
  retryLimit: 1,
};

/** A street tiles job: the run and what `prepareStreets` loads for it. */
export interface StreetsJob {
  runId: string;
  projectId: string;
  kind: "demand" | "road" | "simulation";
  tiles: [number, number][];
  gbfsUrl?: string;
  simulation?: { roadTiles: number; bikesFor?: [number, number][] };
}

/** How often the jobs process looks for runs whose street tiles job ended without loading them. */
export const LOST_STREETS_SWEEP_MS = 5 * 60_000;

/** How often runs whose worker stopped are looked for and settled (`RunsQueue.settleStopped`). */
export const STOPPED_RUNS_SWEEP_MS = 60_000;
