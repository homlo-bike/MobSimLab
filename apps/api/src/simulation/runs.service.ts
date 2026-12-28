import { createGzip, gunzipSync, gzipSync } from "node:zlib";
import { agentUsage } from "../agents/agent-call";
import { LiveHub } from "../collab/live.hub";
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Optional,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  ServiceUnavailableException,
} from "@nestjs/common";
import { JobQueue, type JobQueueSpec } from "../jobs/job-queue";
import { type Kysely, sql } from "kysely";
import { AuditService, projectChain } from "../audit/audit.service";
import { type DB, DATABASE, type Database, type RunKind, type RunStatus } from "../db/database";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";
import { GbfsClient, GbfsError } from "../gateway/gbfs.client";
import { factKey, ProjectDataCache } from "../projects/data-cache";
import { OverpassError } from "../gateway/overpass.client";
import { type BikeAccess, StreetNetworkService, TILE_ZOOM } from "../street-network/street-network.service";
import type { CapacitySettings, SweepDesign, SweepMetric } from "./params";
import { type JobState, RunQueue } from "./queue";
import { MAX_ROAD_TILES, type RoadScenario, type RoadSettings, roadTiles, tileOf, withHeights } from "./road";
import { TerrainService } from "../terrain/terrain.service";
import { dropUnusedStreetTiles, keepStreetTiles, moveStreetTiles, streetsNotLoaded } from "./street-tiles";
import type { CalendarPlan, CalendarSettings } from "./calendar";
import { type LineDesignParams, workerSettings } from "./line-design";
import { type ProjectPrefs, projectValues } from "../agents/values";
import type { DwellPlan, SimulationSettings } from "./sim-lab";

/** The network of a capacity run: the example metro, or the railway editor's topology with a lines file. */
export type RunNetwork =
  | { kind: "example" }
  | { kind: "files"; topology: string; topologyName: string; lines: string; linesName: string }
  /** The network and lines of a saved run of the same project (agents use this to avoid resending files). */
  | { kind: "run"; runId: string };

/** Purpose: a calendar plan as runs show it: without the day types' own service lines, which only the worker reads. */
function shownPlan(plan: CalendarPlan): CalendarPlan {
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
interface StoredInput {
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
const EXAMPLE_NETWORK = "example:metro";

/** Largest street tile text of a road run (db/migrations/0009_road_runs.sql). */
const MAX_ROAD_NETWORK_CHARS = 64 * 1024 * 1024;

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

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Purpose: a run's overall verdict from its result: a simulation's own, or its rail run's; null if none. */
function runVerdict(result: unknown): string | null {
  const r = result as { verdict?: unknown; run?: { verdict?: unknown } } | null | undefined;
  const v = r?.verdict ?? r?.run?.verdict;
  return typeof v === "string" ? v : null;
}

/** What the audit trail records about an agent that acted on a run. */
const agentNote = (v: AgentVia) => ({ connectionId: v.connectionId, client: v.clientName, tool: v.tool });

/** The stations a GBFS feed listed when it was last read, as kept with the project (`factKey.gbfs`). */
interface KeptGbfs {
  url: string;
  readAt: string;
  stations: [number, number][];
}

/** Purpose: the kept stations of a feed from their stored text; null when there are none or they are not valid. */
function keptGbfs(body: string | null | undefined): KeptGbfs | null {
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
const LOST_STREETS_SWEEP_MS = 5 * 60_000;

/**
 * Simulation runs saved with a project (ADR-0003, ADR-0023). Owners and Editors start, stop, run again and
 * delete runs; every
 * member who can read the project sees them. The run is stored first and then queued; a sim-worker process
 * does the work and writes progress and the result to the run.
 */
@Injectable()
export class RunsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("RunsService");
  /**
   * The street tile loading of each run that loads its streets in this process: the newest one alone goes on.
   * Pausing and resuming (or stopping and running again) while the tiles loaded started a second loading next to
   * the first, and both queued the run (code review 21 Dec, D4).
   */
  private readonly loading = new Map<string, object>();
  /** Runs found waiting for streets with no job at the last sweep (`failLost`), failed if still so at the next. */
  private lostOnce = new Set<string>();
  private sweep: ReturnType<typeof setInterval> | undefined;
  private tilesSweep: ReturnType<typeof setInterval> | undefined;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
    private readonly queue: RunQueue,
    private readonly streets: StreetNetworkService,
    private readonly gbfs: GbfsClient,
    // Absent when the API is assembled without the project's kept data (some tests): feeds are then read live only.
    @Optional() private readonly kept?: ProjectDataCache,
    // Absent in some tests: road runs are then flat (the worker says so).
    @Optional() private readonly terrain?: TerrainService,
    // Absent in some tests: open pages then see a deleted run's comments go at their next read.
    @Optional() private readonly live?: LiveHub,
    // Absent in some tests: street tiles then load in this process.
    @Optional() private readonly jobs?: JobQueue,
  ) {}

  /**
   * Purpose: settle the demand and road runs whose streets were still loading when the server stopped. Their
   * streets load in this process before they are queued, so after a restart nothing would ever take them: they
   * stayed "queued" in Saved runs for good (Webtop retest, a demand run whose Overpass request timed out).
   */
  async onApplicationBootstrap(): Promise<void> {
    // On the queue the jobs process loads them, and a restart of the API does not touch them (`failLost`).
    if (this.jobs?.queued) return;
    // Without the jobs process, this process keeps the street tile sets tidy.
    this.tidyStreetTiles();
    try {
      await this.db
        .updateTable("simulation.run")
        .set({ status: "failed", error: RESTARTED_WHILE_LOADING, finished_at: new Date(), progress: null })
        .where("status", "=", "queued")
        .where("job_id", "is", null)
        .where("kind", "in", ["demand", "road", "simulation"])
        .execute();
    } catch (e) {
      this.log.warn(
        `could not settle runs left loading their streets: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: a road run's street tile with the ground height of its nodes (the project's imported terrain, else
   * Copernicus GLO-30), so battery and trolleybus energy climb and regenerate on the slopes.
   * Output: the tile with `ele` tags; the tile as it was when the heights do not load (the run is then flat).
   */
  private async roadTileHeights(xml: string, projectId: string): Promise<string> {
    if (!this.terrain) return xml;
    try {
      return await withHeights(xml, (points) => this.terrain!.points(points, projectId));
    } catch (e) {
      this.log.warn(
        `road run: ground heights for a street tile did not load: ${e instanceof Error ? e.message : e}`,
      );
      return xml;
    }
  }

  /**
   * Purpose: save a run and queue it for the background worker.
   * Output: the queued run. Side effects: inserts `simulation.run`, sends a pg-boss job, audit
   * `simulation.run_started` (settings and file names, not the files). 503 when the queue cannot be reached:
   * the run is then saved as failed, so the list says what happened.
   */
  /** Purpose: refuse, before any work, someone who may not start a run of the project (Owners and Editors may). */
  async authorizeStart(actor: ProjectActor, projectId: string): Promise<void> {
    await this.projects.authorize(actor, projectId, "edit");
  }

  async start(actor: ProjectActor, projectId: string, input: NewRun, via?: AgentVia): Promise<RunDetail> {
    await this.projects.authorize(actor, projectId, "edit");
    if (input.kind === "simulation") return this.startSimulation(actor, projectId, input, via);
    const matrixRun = input.kind === "road" ? input.scenario.traffic.matrix : undefined;
    if (matrixRun && "demand_run_id" in matrixRun)
      await this.finishedDemandRun(projectId, matrixRun.demand_run_id);
    // Demand and road runs load their street tiles in the background once the run is saved.
    const streets =
      input.kind === "demand"
        ? this.demandNetwork(input)
        : input.kind === "road"
          ? this.roadNetwork(input.scenario)
          : null;
    const net =
      streets ??
      (input.kind === "line_design"
        ? await this.designNetwork(projectId, input.params)
        : input.kind === "demand" || input.kind === "road" || input.network === null
          ? { stored: { kind: "none" as const }, network: "", lines: "" }
          : await this.resolveNetwork(projectId, input.network));
    const stored: StoredInput =
      input.kind === "line_design"
        ? {
            network: net.stored,
            params: null,
            sweep: false,
            lineDesignParams: input.params,
            lineDesign: workerSettings(
              input.params,
              projectValues(
                (await this.projects.drawings(actor, projectId, "preferences")).preferences?.doc as
                  ProjectPrefs | undefined,
              ),
            ),
          }
        : input.kind === "demand"
          ? {
              network: net.stored,
              params: null,
              sweep: false,
              values: input.values,
              ...(input.gbfsUrl ? { gbfsUrl: input.gbfsUrl } : {}),
              ...(input.observed ? { observed: input.observed } : {}),
            }
          : {
              network: net.stored,
              params: input.params,
              sweep: input.kind === "capacity" ? input.sweep : false,
              ...(input.kind === "sweep" ? { design: input.design, objectives: input.objectives } : {}),
              ...(input.kind === "calendar" ? { plan: input.plan } : {}),
            };
    const id = await this.db.transaction().execute(async (tx) => {
      if (via) await this.holdToLimit(tx, via);
      else await this.holdUserToLimit(tx, actor.userId);
      const r = await tx
        .insertInto("simulation.run")
        .values({
          project_id: projectId,
          kind: input.kind,
          input: JSON.stringify(stored),
          network: net.network,
          lines: net.lines,
          progress: null,
          result: null,
          error: null,
          job_id: null,
          created_by: actor.userId,
          started_at: null,
          finished_at: null,
          agent_connection_id: via?.connectionId ?? null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await this.audit.append(
        {
          chain: projectChain(projectId),
          action: "simulation.run_started",
          objectType: "simulation_run",
          objectId: r.id,
          projectId,
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
          after: {
            kind: input.kind,
            network: stored.network,
            params: stored.params,
            sweep: stored.sweep,
            ...(stored.design ? { design: stored.design, objectives: stored.objectives } : {}),
            // A demand run's values are many; the audit trail notes how many the project changed.
            ...(stored.values ? { values: Object.keys(stored.values).length } : {}),
            ...(stored.observed ? { observed: true } : {}),
            ...(stored.lineDesignParams ? { lineDesign: stored.lineDesignParams } : {}),
            ...(via ? { agent: agentNote(via) } : {}),
          },
        },
        tx,
      );
      return r.id;
    });
    // A demand or road run is queued once its streets are loaded, in the background (they can take minutes).
    if (streets)
      await this.loadStreets({
        runId: id,
        projectId,
        kind: input.kind === "demand" ? "demand" : "road",
        tiles: streets.tiles,
        ...(input.kind === "demand" && input.gbfsUrl ? { gbfsUrl: input.gbfsUrl } : {}),
      });
    else await this.enqueue(id);
    return this.get(actor, projectId, id);
  }

  /**
   * Purpose: run a saved run again with the same network and settings, replacing its result ("Run again").
   * The run keeps its ID and its place in the list; who started it and when become the caller and now.
   * 409 while it is still queued or running. Side effects: clears progress, result and error, queues a new
   * job, audit `simulation.run_restarted` (with how the old run had ended).
   */
  async rerun(actor: ProjectActor, projectId: string, runId: string, via?: AgentVia): Promise<RunDetail> {
    await this.projects.authorize(actor, projectId, "edit");
    await this.db.transaction().execute(async (tx) => {
      if (via) await this.holdToLimit(tx, via);
      else await this.holdUserToLimit(tx, actor.userId);
      const r = await tx
        .selectFrom("simulation.run")
        .select(["status", "result"])
        .where("project_id", "=", projectId)
        .where("id", "=", runId)
        .forUpdate()
        .executeTakeFirst();
      if (!r) throw new NotFoundException("run not found");
      if (r.status === "queued" || r.status === "running")
        throw new ConflictException("the run is still going; stop it or wait for it to finish");
      await tx.deleteFrom("simulation.run_file").where("run_id", "=", runId).execute();
      await tx
        .updateTable("simulation.run")
        .set({
          status: "queued",
          progress: null,
          result: null,
          error: null,
          cancel_requested: false,
          pause_requested: false,
          job_id: null,
          created_by: actor.userId,
          created_at: new Date(),
          started_at: null,
          finished_at: null,
          agent_connection_id: via?.connectionId ?? null,
        })
        .where("id", "=", runId)
        .execute();
      await tx.deleteFrom("simulation.run_replay").where("run_id", "=", runId).execute();
      await tx.deleteFrom("simulation.run_replay_part").where("run_id", "=", runId).execute();
      const verdict = runVerdict(r.result);
      await this.audit.append(
        {
          chain: projectChain(projectId),
          action: "simulation.run_restarted",
          objectType: "simulation_run",
          objectId: runId,
          projectId,
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
          before: { status: r.status, verdict },
          ...(via ? { after: { agent: agentNote(via) } } : {}),
        },
        tx,
      );
    });
    await this.requeue(projectId, runId);
    return this.get(actor, projectId, runId);
  }

  /**
   * Purpose: queue a run that was saved, run again or resumed: a demand, road or simulation run whose street
   * tiles never loaded loads them first, in the background.
   */
  private async requeue(projectId: string, runId: string): Promise<void> {
    const sim = await this.db
      .selectFrom("simulation.run")
      .select(["lines", "input"])
      .where("id", "=", runId)
      .where("kind", "=", "simulation")
      .where(streetsNotLoaded)
      .executeTakeFirst();
    const own = sim ? (JSON.parse(sim.lines) as { road: RoadScenario | null; demand?: string }) : null;
    if (own && (own.road || own.demand)) {
      const road = own.road ? roadTiles(own.road) : [];
      const zones = own.demand ? demandTiles(own.demand) : [];
      const gbfsUrl = (sim?.input as StoredInput | undefined)?.demand?.gbfsUrl;
      await this.loadStreets({
        runId,
        projectId,
        kind: "simulation",
        tiles: simulationTiles(road, zones),
        ...(gbfsUrl ? { gbfsUrl } : {}),
        simulation: { roadTiles: road.length, ...(own.demand ? { bikesFor: zones } : {}) },
      });
      return;
    }
    const stored = await this.db
      .selectFrom("simulation.run")
      .select(["kind", "lines", "input"])
      .where("id", "=", runId)
      .where("network", "=", "{}")
      // A road run, or a demand run without bike points, keeps a network of "{}" once its streets are loaded too.
      .where(streetsNotLoaded)
      .executeTakeFirst();
    if (stored?.kind === "demand") {
      const gbfsUrl = (stored.input as StoredInput).gbfsUrl;
      await this.loadStreets({
        runId,
        projectId,
        kind: "demand",
        tiles: demandTiles(stored.lines),
        ...(gbfsUrl ? { gbfsUrl } : {}),
      });
    } else if (stored?.kind === "road")
      await this.loadStreets({
        runId,
        projectId,
        kind: "road",
        tiles: roadTiles(JSON.parse(stored.lines) as RoadScenario),
      });
    else await this.enqueue(runId);
  }

  /**
   * Purpose: delete a saved run and its result for everyone. A run that is still going is stopped: a queued
   * job is cancelled, and a running worker finds the run gone at its next step and stops.
   * Side effects: deletes `simulation.run` and the run's comment threads, audit `simulation.run_deleted` (settings and how it had ended).
   */
  async remove(actor: ProjectActor, projectId: string, runId: string): Promise<void> {
    await this.projects.authorize(actor, projectId, "edit");
    const gone = await this.db.transaction().execute(async (tx) => {
      const r = await tx
        .deleteFrom("simulation.run")
        .where("project_id", "=", projectId)
        .where("id", "=", runId)
        .returning(["id", "status", "input", "job_id", "result"])
        .executeTakeFirst();
      if (!r) throw new NotFoundException("run not found");
      // The run's comment threads go with it (their replies with their first comment).
      const threads = await tx
        .deleteFrom("collab.comment")
        .where("project_id", "=", projectId)
        .where("object_type", "=", "simulation-run")
        // The run's id as stored (lowercase), whatever case the request gave it in.
        .where("object_id", "=", r.id)
        .where("parent_id", "is", null)
        .returning("id")
        .execute();
      const verdict = runVerdict(r.result);
      await this.audit.append(
        {
          chain: projectChain(projectId),
          action: "simulation.run_deleted",
          objectType: "simulation_run",
          objectId: runId,
          projectId,
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
          before: {
            status: r.status,
            verdict,
            ...(r.input as StoredInput),
            ...(threads.length ? { commentThreads: threads.length } : {}),
          },
        },
        tx,
      );
      return { job: r.status === "queued" ? r.job_id : null, threads: threads.length };
    });
    // Open pages drop the run's threads from the console and the bell.
    if (gone.threads) this.live?.comments(projectId);
    const jobId = gone.job;
    if (jobId)
      await this.queue.cancel(jobId).catch((e: unknown) => {
        this.log.warn(`could not cancel job ${jobId}: ${e instanceof Error ? e.message : String(e)}`);
      });
  }

  /** Purpose: the project's runs, newest first (at most 100), for every member who can read the project. */
  async list(actor: ProjectActor, projectId: string): Promise<RunSummary[]> {
    await this.projects.authorize(actor, projectId, "read");
    const rows = await this.query()
      .select("r.result")
      .where("r.project_id", "=", projectId)
      .orderBy("r.created_at", "desc")
      .limit(100)
      .execute();
    await this.reconcile(rows);
    return rows.map((r) => this.summary(r));
  }

  /** Purpose: one run with its progress and result. 404 when it is not a run of this project. */
  async get(actor: ProjectActor, projectId: string, runId: string): Promise<RunDetail> {
    await this.projects.authorize(actor, projectId, "read");
    const r = await this.query()
      .select(["r.progress", "r.result"])
      .where("r.project_id", "=", projectId)
      .where("r.id", "=", runId)
      .executeTakeFirst();
    if (!r) throw new NotFoundException("run not found");
    await this.reconcile([r]);
    return { ...this.summary(r), progress: r.progress ?? null, result: r.result ?? null };
  }

  /**
   * Purpose: the riders of the latest finished full simulation of the project's base scenario asked for them: the
   * demand model's whole result, saved as the simulation's part `ridership-result`, as the project's ridership.
   * Of the three newest finished full simulations of that scenario with Ridership checked, the first whose step
   * saved riders that can be read (one whose step could not run has none); a test of one period (quick estimate)
   * never counts, nor does a simulation of another scenario or one from before runs had tags. The page takes the
   * same for the scenario it shows
   * (`riderSimulations`). Null when none has riders; a part that cannot be read is passed over and logged.
   * Inputs: the caller (must be able to read the project) and the project.
   */
  async latestRidership(
    actor: ProjectActor,
    projectId: string,
  ): Promise<{ id: string; finishedAt: string | null; status: string; result: unknown } | null> {
    await this.projects.authorize(actor, projectId, "read");
    const base = await this.baseScenario(actor, projectId);
    const tagId = sql<string | null>`r.input -> 'tag' ->> 'id'`;
    const rows = await this.db
      .selectFrom("simulation.run as r")
      .leftJoin("simulation.run_replay_part as p", (j) =>
        j.onRef("p.run_id", "=", "r.id").on("p.part", "=", "ridership-result"),
      )
      .where(tagId, "=", base)
      .select(["r.id", "r.finished_at", "p.data"])
      .where("r.project_id", "=", projectId)
      .where("r.kind", "=", "simulation")
      .where("r.status", "=", "done")
      .where(sql<string>`r.input -> 'simulation' -> 'scope' ->> 'kind'`, "=", "full")
      .where(
        sql<boolean>`coalesce((r.input -> 'simulation' -> 'checks' ->> 'ridership')::boolean, false)`,
        "=",
        true,
      )
      .orderBy("r.finished_at", "desc")
      .limit(3)
      .execute();
    for (const r of rows) {
      if (!r.data) continue;
      try {
        const result = JSON.parse(gunzipSync(r.data).toString()) as { transit?: unknown; zones?: unknown };
        if (!result?.transit || !Array.isArray(result.zones)) continue;
        return { id: r.id, finishedAt: iso(r.finished_at), status: "done", result };
      } catch (e) {
        this.log.warn(`simulation ${r.id}: its riders cannot be read: ${String(e)}`);
      }
    }
    return null;
  }

  /**
   * Purpose: where some runs of a project stand, without their results: for an agent waiting on them
   * (wait_for_run), which asks every few seconds. Output: the runs found, in the order asked; ids of other
   * projects' runs are left out.
   */
  async statuses(
    actor: ProjectActor,
    projectId: string,
    runIds: string[],
  ): Promise<(RunSummary & { progress: unknown })[]> {
    await this.projects.authorize(actor, projectId, "read");
    if (!runIds.length) return [];
    const rows = await this.query()
      .select("r.progress")
      .where("r.project_id", "=", projectId)
      .where("r.id", "in", runIds)
      .execute();
    await this.reconcile(rows);
    const byId = new Map(rows.map((r) => [r.id, r]));
    return runIds.flatMap((id) => {
      const r = byId.get(id);
      return r ? [{ ...this.summary(r), progress: r.progress ?? null }] : [];
    });
  }

  /**
   * Purpose: what a run saved besides its result: its files (name, media type, size), whether it has a replay
   * and its size, and, for a road run, the size of the scenario it ran. 404 when the run is not in the project.
   */
  async fileList(
    actor: ProjectActor,
    projectId: string,
    runId: string,
  ): Promise<{
    files: { name: string; mediaType: string; bytes: number }[];
    replayBytes: number | null;
    scenarioBytes: number | null;
  }> {
    await this.projects.authorize(actor, projectId, "read");
    const r = await this.db
      .selectFrom("simulation.run as r")
      .leftJoin("simulation.run_replay as p", "p.run_id", "r.id")
      .select(["r.kind"])
      .select((eb) => [
        eb.fn<number | null>("octet_length", ["p.data"]).as("replay_bytes"),
        eb.fn<number | null>("octet_length", ["r.lines"]).as("lines_bytes"),
      ])
      .where("r.project_id", "=", projectId)
      .where("r.id", "=", runId)
      .executeTakeFirst();
    if (!r) throw new NotFoundException("run not found");
    const files = await this.db
      .selectFrom("simulation.run_file")
      .select(["name", "media_type"])
      .select((eb) => eb.fn<number>("octet_length", ["content"]).as("bytes"))
      .where("run_id", "=", runId)
      .orderBy("name")
      .execute();
    return {
      files: files.map((f) => ({ name: f.name, mediaType: f.media_type, bytes: Number(f.bytes) })),
      replayBytes: r.replay_bytes === null ? null : Number(r.replay_bytes),
      scenarioBytes: r.kind === "road" && r.lines_bytes !== null ? Number(r.lines_bytes) : null,
    };
  }

  /**
   * Purpose: a file a run saved next to its result (a demand run's `od.omx`). 404 when the run or the file is
   * not there. Every member who can read the project may download it.
   */
  async file(actor: ProjectActor, projectId: string, runId: string, name: string): Promise<RunFile> {
    await this.projects.authorize(actor, projectId, "read");
    const f = await this.db
      .selectFrom("simulation.run_file as f")
      .innerJoin("simulation.run as r", "r.id", "f.run_id")
      .select(["f.name", "f.media_type", "f.content"])
      .where("r.project_id", "=", projectId)
      .where("r.id", "=", runId)
      .where("f.name", "=", name)
      .executeTakeFirst();
    if (!f) throw new NotFoundException("file not found");
    return { name: f.name, mediaType: f.media_type, content: f.content };
  }

  /**
   * Purpose: stop a run. A queued run is cancelled at once; a running one stops after the step it is on (the
   * worker checks between sweep points) and keeps what it found. Settled runs are left as they are.
   * Side effects: audit `simulation.run_cancelled`.
   */
  async cancel(actor: ProjectActor, projectId: string, runId: string, via?: AgentVia): Promise<RunDetail> {
    await this.projects.authorize(actor, projectId, "edit");
    // The run is read and settled under its row lock, as `pause` does: a worker taking the run meanwhile waits
    // for it, so the status here is the one the worker finds. Read without the lock, a run the worker had just
    // taken still read "queued", its job was cancelled under the running worker, and the next read of the run
    // marked it failed ("the worker stopped") instead of cancelled (CI, 24 Dec).
    const jobId = await this.db.transaction().execute(async (tx) => {
      const r = await tx
        .selectFrom("simulation.run")
        .select(["status", "job_id"])
        .where("project_id", "=", projectId)
        .where("id", "=", runId)
        .forUpdate()
        .executeTakeFirst();
      if (!r) throw new NotFoundException("run not found");
      if (r.status !== "queued" && r.status !== "running" && r.status !== "paused") return null;
      await tx
        .updateTable("simulation.run")
        .set({ cancel_requested: true })
        .where("id", "=", runId)
        .execute();
      // A queued or paused run is settled here; if a worker takes its job anyway, it finds the run settled and
      // skips it. A paused simulation keeps what it found. A running one is left to its worker, which sees
      // cancel_requested and settles it as cancelled.
      await tx
        .updateTable("simulation.run")
        .set({ status: "cancelled", finished_at: new Date() })
        .where("id", "=", runId)
        .where("status", "in", ["queued", "paused"])
        .execute();
      await this.audit.append(
        {
          chain: projectChain(projectId),
          action: "simulation.run_cancelled",
          objectType: "simulation_run",
          objectId: runId,
          projectId,
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
          before: { status: r.status },
          ...(via ? { after: { agent: agentNote(via) } } : {}),
        },
        tx,
      );
      // Only the job of a run that was still queued is taken back: a running worker's job stays its own.
      return r.status === "queued" ? r.job_id : null;
    });
    if (jobId)
      await this.queue.cancel(jobId).catch((e: unknown) => {
        this.log.warn(`could not cancel job ${jobId}: ${e instanceof Error ? e.message : String(e)}`);
      });
    return this.get(actor, projectId, runId);
  }

  /**
   * Purpose: pause a simulation. A queued one is paused at once; a running one stops after the step it is on
   * and keeps the steps it has done, so resuming goes on with the next one. 400 for another kind of run, 409
   * when it is not queued or running. Side effects: audit `simulation.run_paused`.
   */
  async pause(actor: ProjectActor, projectId: string, runId: string): Promise<RunDetail> {
    await this.projects.authorize(actor, projectId, "edit");
    const jobId = await this.db.transaction().execute(async (tx) => {
      const r = await tx
        .selectFrom("simulation.run")
        .select(["kind", "status", "job_id"])
        .where("project_id", "=", projectId)
        .where("id", "=", runId)
        .forUpdate()
        .executeTakeFirst();
      if (!r) throw new NotFoundException("run not found");
      if (r.kind !== "simulation") throw new BadRequestException("only a simulation can be paused");
      if (r.status !== "queued" && r.status !== "running")
        throw new ConflictException("the simulation is not running");
      await tx
        .updateTable("simulation.run")
        .set(
          r.status === "queued"
            ? { status: "paused", progress: null, finished_at: new Date() }
            : { pause_requested: true },
        )
        .where("id", "=", runId)
        .execute();
      await this.audit.append(
        {
          chain: projectChain(projectId),
          action: "simulation.run_paused",
          objectType: "simulation_run",
          objectId: runId,
          projectId,
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
          before: { status: r.status },
        },
        tx,
      );
      return r.status === "queued" ? r.job_id : null;
    });
    if (jobId)
      await this.queue.cancel(jobId).catch((e: unknown) => {
        this.log.warn(`could not cancel job ${jobId}: ${e instanceof Error ? e.message : String(e)}`);
      });
    return this.get(actor, projectId, runId);
  }

  /**
   * Purpose: resume a paused simulation, or one that failed in a step: it is queued again and goes on with the
   * step after the last one it finished (a failed simulation keeps its finished steps, so only the failed step
   * and those after it run again). 409 when it is neither. Side effects: queues a job, audit
   * `simulation.run_resumed`.
   */
  async resume(actor: ProjectActor, projectId: string, runId: string): Promise<RunDetail> {
    await this.projects.authorize(actor, projectId, "edit");
    await this.db.transaction().execute(async (tx) => {
      await this.holdUserToLimit(tx, actor.userId);
      const r = await tx
        .selectFrom("simulation.run")
        .select(["status", "kind"])
        .where("project_id", "=", projectId)
        .where("id", "=", runId)
        .forUpdate()
        .executeTakeFirst();
      if (!r) throw new NotFoundException("run not found");
      if (r.status !== "paused" && !(r.status === "failed" && r.kind === "simulation"))
        throw new ConflictException("the simulation is not paused");
      await tx
        .updateTable("simulation.run")
        .set({
          status: "queued",
          pause_requested: false,
          // A Stop pressed before the step failed or the worker stopped is over: left set, the worker would
          // settle the resumed run as cancelled the moment it takes it, without its kept steps.
          cancel_requested: false,
          progress: null,
          error: null,
          job_id: null,
          finished_at: null,
        })
        .where("id", "=", runId)
        .execute();
      await this.audit.append(
        {
          chain: projectChain(projectId),
          action: "simulation.run_resumed",
          objectType: "simulation_run",
          objectId: runId,
          projectId,
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
        },
        tx,
      );
    });
    await this.requeue(projectId, runId);
    return this.get(actor, projectId, runId);
  }

  /**
   * Purpose: a saved part of a simulation's replay (gzipped JSON): the movement of a day type
   * (`movement-<day type>`) or the replay of a street peak (`road-<peak>`). 404 when there is no such part.
   */
  async replayPart(actor: ProjectActor, projectId: string, runId: string, part: string): Promise<Buffer> {
    await this.projects.authorize(actor, projectId, "read");
    const r = await this.db
      .selectFrom("simulation.run_replay_part as p")
      .innerJoin("simulation.run as r", "r.id", "p.run_id")
      .select("p.data")
      .where("r.project_id", "=", projectId)
      .where("r.id", "=", runId)
      .where("p.part", "=", part)
      .executeTakeFirst();
    if (!r) throw new NotFoundException("this simulation has no such part");
    return r.data;
  }

  /**
   * Purpose: the track layout (rail topology) a simulation ran on, as saved with the run (`network.rail`), gzipped,
   * so its replay draws the trains on the very railway they moved on without building the drawing again.
   * 404 when the run is not a simulation of the project or ran without a drawn railway (none, or the example).
   */
  async simulationTopology(actor: ProjectActor, projectId: string, runId: string): Promise<Buffer> {
    await this.projects.authorize(actor, projectId, "read");
    const r = await this.db
      .selectFrom("simulation.run")
      // Only the rail text: the street tiles next to it in the same column can be large.
      .select(sql<string | null>`(network::json) ->> 'rail'`.as("rail"))
      .where("project_id", "=", projectId)
      .where("id", "=", runId)
      .where("kind", "=", "simulation")
      .executeTakeFirst();
    const topology = savedTopology(r?.rail ?? null);
    if (topology === null) throw new NotFoundException("this simulation has no such part");
    return gzipSync(topology);
  }

  /**
   * Purpose: the replay of a road run (gzipped JSON, worker `pack_replay`), for every member who can read the
   * project. 404 when the run is not in the project or has no replay (not a road run, or not finished).
   */
  async replay(actor: ProjectActor, projectId: string, runId: string): Promise<Buffer> {
    await this.projects.authorize(actor, projectId, "read");
    const r = await this.db
      .selectFrom("simulation.run_replay as p")
      .innerJoin("simulation.run as r", "r.id", "p.run_id")
      .select("p.data")
      .where("r.project_id", "=", projectId)
      .where("r.id", "=", runId)
      .executeTakeFirst();
    if (!r) throw new NotFoundException("this run has no replay");
    return r.data;
  }

  /**
   * Purpose: the scenario a road run ran (lines with their legs and departures, depots, streets), as the
   * simulator panel sent it; the noise map takes the run's lines from it. 404 for another kind of run.
   */
  async roadScenario(actor: ProjectActor, projectId: string, runId: string): Promise<string> {
    await this.projects.authorize(actor, projectId, "read");
    const r = await this.db
      .selectFrom("simulation.run")
      .select("lines")
      .where("project_id", "=", projectId)
      .where("id", "=", runId)
      .where("kind", "=", "road")
      .executeTakeFirst();
    if (!r) throw new NotFoundException("no such road run");
    return r.lines;
  }

  // ---------------------------------------------------------------------------------------------------------

  /**
   * Purpose: save a simulation and queue it, or load the street tiles of its street lines first when it runs the
   * street peaks. The run stores the rail network in `network` (`{ rail }`), its street tiles as a shared set
   * (`tiles_id`, `street-tiles.ts`) and the
   * rail lines and street lines in `lines` (`{ rail, road }`), for worker `runner.py` `_simulation`.
   * Output: the queued run. Side effects as `start`.
   */
  private async startSimulation(
    actor: ProjectActor,
    projectId: string,
    input: NewSimulationRun,
    via?: AgentVia,
  ): Promise<RunDetail> {
    const s = input.simulation;
    const peaks = s.checks.street_peaks && (s.scope.kind === "period" || s.street_peaks.length > 0);
    const scenario = peaks ? input.scenario : null;
    const matrixRun = scenario?.traffic.matrix;
    if (matrixRun && "demand_run_id" in matrixRun)
      await this.finishedDemandRun(projectId, matrixRun.demand_run_id);
    const streets = scenario ? this.roadNetwork(scenario) : null;
    // The Ridership step's zones need their own street tiles, after the street lines' (worker `runner.py`).
    let demand = input.demand;
    let ridershipNote = input.ridershipNote;
    const zoneTiles = demand ? demandTiles(demand.bundle) : [];
    if (demand && zoneTiles.length > MAX_DEMAND_TILES) {
      ridershipNote = `the demand model's zones cover too large an area for one run (${zoneTiles.length} street tiles, at most ${MAX_DEMAND_TILES})`;
      demand = undefined;
    }
    const roadTiles = streets?.tiles ?? [];
    const tiles = simulationTiles(roadTiles, demand ? zoneTiles : []);
    const rail = input.network ? await this.resolveNetwork(projectId, input.network) : null;
    const tag = input.tag ? await this.projectTag(actor, projectId, input.tag) : null;
    const stored: StoredInput = {
      network: rail?.stored ?? { kind: "none" },
      params: input.params,
      sweep: false,
      plan: input.plan,
      simulation: s,
      ...(demand
        ? {
            demand: {
              values: demand.values,
              quick: demand.quick,
              ...(demand.gbfsUrl ? { gbfsUrl: demand.gbfsUrl } : {}),
              // A full run is calibrated to the project's observed figures, as a run of the Demand section is.
              ...(demand.observed && !demand.quick ? { observed: demand.observed } : {}),
            },
          }
        : {}),
      ...(ridershipNote ? { ridershipNote } : {}),
      ...(tag ? { tag } : {}),
    };
    const id = await this.db.transaction().execute(async (tx) => {
      if (via) await this.holdToLimit(tx, via);
      else await this.holdUserToLimit(tx, actor.userId);
      const r = await tx
        .insertInto("simulation.run")
        .values({
          project_id: projectId,
          kind: "simulation",
          input: JSON.stringify(stored),
          network: JSON.stringify({ rail: rail?.network ?? null }),
          lines: JSON.stringify({
            rail: rail?.lines ?? null,
            road: scenario,
            ...(demand ? { demand: demand.bundle } : {}),
            // Kept with the lines, not the input: a network's plan can pass the input's size limit.
            ...(demand && input.dwellPlan ? { dwell_plan: input.dwellPlan } : {}),
          }),
          progress: null,
          result: null,
          error: null,
          job_id: null,
          created_by: actor.userId,
          started_at: null,
          finished_at: null,
          agent_connection_id: via?.connectionId ?? null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await this.audit.append(
        {
          chain: projectChain(projectId),
          action: "simulation.run_started",
          objectType: "simulation_run",
          objectId: r.id,
          projectId,
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
          after: {
            kind: "simulation",
            network: stored.network,
            params: stored.params,
            simulation: s,
            streetLines: scenario ? scenario.lines.length : 0,
            ...(stored.tag ? { tag: stored.tag } : {}),
            ...(demand ? { ridership: { quick: demand.quick } } : {}),
            ...(via ? { agent: agentNote(via) } : {}),
          },
        },
        tx,
      );
      return r.id;
    });
    if (tiles.length)
      await this.loadStreets({
        runId: id,
        projectId,
        kind: "simulation",
        tiles,
        ...(demand?.gbfsUrl ? { gbfsUrl: demand.gbfsUrl } : {}),
        simulation: { roadTiles: roadTiles.length, ...(demand ? { bikesFor: zoneTiles } : {}) },
      });
    else await this.enqueue(id);
    return this.get(actor, projectId, id);
  }

  /**
   * Purpose: the project's base scenario (web `features/scenarios/model.ts` `baseOf`): the one the project's own
   * drawings are, `DEFAULT_SCENARIO` when the project never made a scenario.
   */
  private async baseScenario(actor: ProjectActor, projectId: string): Promise<string> {
    const doc = (await this.projects.drawings(actor, projectId, "scenarios")).scenarios?.doc as
      { base?: unknown } | undefined;
    return typeof doc?.base === "string" && doc.base ? doc.base : DEFAULT_SCENARIO;
  }

  /**
   * Purpose: the tag of a new simulation: the project scenario (stage) chosen under Map layers, with its name as
   * the project's list of scenarios has it. A project that never made a scenario has only its first one
   * (`DEFAULT_SCENARIO`), named by the page in the planner's language.
   * Errors: 400 when the project has no such scenario.
   */
  private async projectTag(actor: ProjectActor, projectId: string, asked: RunTag): Promise<RunTag> {
    const doc = (await this.projects.drawings(actor, projectId, "scenarios")).scenarios?.doc as
      { list?: { id?: unknown; name?: unknown }[] } | undefined;
    const list = Array.isArray(doc?.list) ? doc.list : [];
    if (!list.length) {
      if (asked.id !== DEFAULT_SCENARIO) throw new BadRequestException("the project has no such scenario");
      return { id: asked.id, name: asked.name };
    }
    const found = list.find((s) => s?.id === asked.id);
    if (!found) throw new BadRequestException("the project has no such scenario");
    const name =
      typeof found.name === "string" && found.name.trim() ? found.name.trim().slice(0, 200) : asked.name;
    return { id: asked.id, name };
  }

  /**
   * Purpose: what to store for a new road run before its streets are loaded: the scenario, and the street tiles
   * (OSM XML, as the street line tool loads them) along its lines, depot runs and depots that `prepareStreets`
   * loads next. 400 when the lines have no routes or the area takes more than `MAX_ROAD_TILES` tiles.
   */
  private roadNetwork(scenario: RoadScenario): {
    stored: RoadNetworkSummary;
    network: string;
    lines: string;
    tiles: [number, number][];
  } {
    const tiles = roadTiles(scenario);
    if (!tiles.length) throw new BadRequestException("The street lines have no routes.");
    if (tiles.length > MAX_ROAD_TILES)
      throw new BadRequestException(
        `The street lines and depots cover too large an area for one road run (${tiles.length} street tiles, at most ${MAX_ROAD_TILES}).`,
      );
    return {
      stored: {
        kind: "road",
        lines: scenario.lines.map((l) => ({ index: l.index, name: l.name, mode: l.mode, color: l.color })),
        depots: scenario.depots.length,
        tiles: tiles.length,
      },
      network: "{}",
      lines: JSON.stringify(scenario),
      tiles,
    };
  }

  /**
   * Purpose: what to store for a new demand run before its streets are loaded: the bundle, and the street tiles
   * around every zone centre that `prepareStreets` loads next. 400 when the bundle has no zone centres or the
   * zones take more than `MAX_DEMAND_TILES` tiles.
   */
  private demandNetwork(input: NewDemandRun): {
    stored: StoredInput["network"];
    network: string;
    lines: string;
    tiles: [number, number][];
  } {
    const tiles = demandTiles(input.bundle);
    if (!tiles.length) throw new BadRequestException("the demand model input has no zones");
    if (tiles.length > MAX_DEMAND_TILES)
      throw new BadRequestException(
        `the zones cover too large an area for one demand run (${tiles.length} street tiles, at most ${MAX_DEMAND_TILES}); use a smaller buffer or fewer lines`,
      );
    return { stored: { kind: "demand", ...input.summary }, network: "{}", lines: input.bundle, tiles };
  }

  /**
   * Purpose: have a run's street tiles loaded in the background (`prepareStreets`): by the jobs process when jobs
   * go on the queue (ADR-0054), else in this process. A run whose job cannot be queued fails with the reason.
   */
  private async loadStreets(job: StreetsJob): Promise<void> {
    if (!this.jobs?.queued) {
      void this.prepareStreets(job.runId, job.projectId, job.kind, job.tiles, job.gbfsUrl, job.simulation);
      return;
    }
    try {
      await this.jobs.send(STREET_TILES_QUEUE, job, { singletonKey: job.runId });
    } catch (e) {
      this.log.warn(`${job.kind} run ${job.runId}: its street tiles could not be queued: ${String(e)}`);
      await this.settle(job.runId, "failed", "the run could not be queued; try again in a moment").catch(
        () => undefined,
      );
    }
  }

  /**
   * Purpose: in the jobs process (ADR-0054), load the street tiles of the runs the API queues, one at a time, and
   * look every few minutes for runs whose job ended without loading them (`failLost`) and for street tile sets no
   * run points to any more (`street-tiles.ts`). Once at the start, the tiles of runs kept before 0061 move out of
   * their networks, in the background.
   */
  async workQueue(): Promise<void> {
    if (!this.jobs) return;
    await this.failLost().catch((e: unknown) =>
      this.log.warn(`looking for lost street loadings: ${String(e)}`),
    );
    this.tidyStreetTiles();
    this.sweep = setInterval(() => {
      void this.failLost().catch((e: unknown) =>
        this.log.warn(`looking for lost street loadings: ${String(e)}`),
      );
    }, LOST_STREETS_SWEEP_MS);
    this.sweep.unref?.();
    await this.jobs.work<StreetsJob>(STREET_TILES_QUEUE, (job) => this.fromQueue(job));
  }

  /**
   * Purpose: in the one process that loads street tiles (the jobs process, else the API), move the tiles of runs
   * kept before 0061 out of their networks once, in the background, and remove every few minutes the street tile
   * sets no run points to any more (`street-tiles.ts`). Started once per process.
   */
  private tidyStreetTiles(): void {
    if (this.tilesSweep) return;
    void moveStreetTiles(this.db).then(
      (n) => n && this.log.log(`moved the street tiles of ${n} runs to their shared sets`),
      (e: unknown) => this.log.warn(`moving runs' street tiles to their shared sets: ${String(e)}`),
    );
    this.tilesSweep = setInterval(() => {
      void dropUnusedStreetTiles(this.db).catch((e: unknown) =>
        this.log.warn(`removing unused street tile sets: ${String(e)}`),
      );
    }, LOST_STREETS_SWEEP_MS);
    this.tilesSweep.unref?.();
  }

  onModuleDestroy(): void {
    clearInterval(this.sweep);
    clearInterval(this.tilesSweep);
  }

  /**
   * Purpose: load a queued job's street tiles, unless the run no longer waits for them: stopped, paused, deleted,
   * or loaded already (by an earlier try of the job, or an earlier job of a run paused and resumed meanwhile).
   */
  private async fromQueue(job: StreetsJob): Promise<void> {
    const waiting = await this.db
      .selectFrom("simulation.run")
      .select("id")
      .where("id", "=", job.runId)
      .where("status", "=", "queued")
      .where("job_id", "is", null)
      .where(streetsNotLoaded)
      .executeTakeFirst();
    if (!waiting) return;
    await this.prepareStreets(job.runId, job.projectId, job.kind, job.tiles, job.gbfsUrl, job.simulation);
  }

  /**
   * Purpose: fail the runs that wait for their streets with no job to load them (a job lost with its process, or
   * one that could not be queued). A run is failed when two sweeps in a row find it so, so a run whose job is
   * being sent as the sweep looks is left alone.
   */
  private async failLost(): Promise<void> {
    if (!this.jobs) return;
    const rows = await this.db
      .selectFrom("simulation.run")
      .select("id")
      .where("status", "=", "queued")
      .where("job_id", "is", null)
      .where("kind", "in", ["demand", "road", "simulation"])
      .where(streetsNotLoaded)
      .execute();
    const lost = new Set<string>();
    for (const { id } of rows) {
      if (await this.jobs.pending(STREET_TILES_QUEUE, id)) continue;
      if (!this.lostOnce.has(id)) {
        lost.add(id);
        continue;
      }
      this.log.warn(`run ${id}: its street tiles job ended without loading them; marking it failed`);
      await this.db
        .updateTable("simulation.run")
        .set({ status: "failed", error: RESTARTED_WHILE_LOADING, finished_at: new Date(), progress: null })
        .where("id", "=", id)
        .where("status", "=", "queued")
        .where("job_id", "is", null)
        .execute();
    }
    this.lostOnce = lost;
  }

  /**
   * Purpose: load the OpenStreetMap street tiles of a queued demand or road run in the background (from the
   * project's OSM import where it has one, as the street line tool does), keep them gzipped as a shared set
   * (`street-tiles.ts`, the run's `tiles_id`; worker `jobs/demand.py` `with_tiles`, `street_tiles`), with, for a
   * demand run, the bike parkings and shared-bike stations of the same tiles and of the GBFS feed (`bikes`) in
   * its network, and queue it. The run's progress counts the tiles (`streets`);
   * the log says when loading starts and how long it took. A run stopped meanwhile is left as it is; a run whose
   * streets cannot be loaded fails with the reason. Bike points that cannot be loaded are left out with a note
   * in the result. A simulation with a Ridership step has the street lines' tiles first (`roadTiles` of them,
   * with heights, for the road simulator) and then its zones' (`bikesFor`, also read for bike points).
   */
  private async prepareStreets(
    id: string,
    projectId: string,
    kind: "demand" | "road" | "simulation",
    tiles: [number, number][],
    gbfsUrl?: string,
    simulation?: { roadTiles: number; bikesFor?: [number, number][] },
  ): Promise<void> {
    const roadCount = kind === "demand" ? 0 : (simulation?.roadTiles ?? tiles.length);
    // This loading goes on while it is the run's newest and the run is still queued.
    const me = {};
    this.loading.set(id, me);
    const mine = () => this.loading.get(id) === me;
    const open = async () =>
      mine() &&
      (
        await this.db
          .selectFrom("simulation.run")
          .select(["status", "cancel_requested"])
          .where("id", "=", id)
          .executeTakeFirst()
      )?.status === "queued" &&
      mine();
    let failedTile: string | undefined;
    // A simulation's Ridership step needs the zones' tiles after the street lines' ones. When one of them cannot
    // load, or they make the streets too large, the simulation runs without the step and says why.
    let ridershipDropped: string | undefined;
    const started = Date.now();
    this.log.log(`${kind} run ${id}: loading ${tiles.length} street tiles`);
    try {
      await this.db
        .updateTable("simulation.run")
        .set({ progress: JSON.stringify({ step: "streets", done: 0, of: tiles.length }) })
        .where("id", "=", id)
        .execute();
      // The tiles go into one gzipped JSON list in order as they arrive, so the API holds them compressed, not
      // the whole area's OSM XML at once.
      const list = gzipList();
      const put = list.put;
      let next = 0;
      let done = 0;
      let stopped = false;
      const worker = async () => {
        for (let i = next++; i < tiles.length && !stopped; i = next++) {
          const zoneTile = kind === "simulation" && i >= roadCount;
          if (zoneTile && ridershipDropped) continue;
          const [x, y] = tiles[i]!;
          // The project's own OSM import where it has one, as the street line tool reads it; Overpass otherwise.
          let xml: string;
          try {
            xml = await this.streets.tile(x, y, projectId);
          } catch (e) {
            if (zoneTile) {
              // The list stops before the first missing tile, so the street lines' tiles, which come first, stay.
              this.log.warn(`simulation run ${id}: zone tile ${TILE_ZOOM}/${x}/${y} failed: ${String(e)}`);
              ridershipDropped ??= "the streets of the demand model's zones could not be loaded";
              continue;
            }
            // Name the tile that failed and why in the log; the run's reason stays the same.
            failedTile ??= `tile ${TILE_ZOOM}/${x}/${y} of ${tiles.length}: ${e instanceof Error ? e.message : String(e)}`;
            throw e;
          }
          put(i, i >= roadCount ? xml : await this.roadTileHeights(xml, projectId));
          done++;
          if (done % 8 === 0 || done === tiles.length) {
            if (!(await open())) stopped = true;
            else
              await this.db
                .updateTable("simulation.run")
                .set({ progress: JSON.stringify({ step: "streets", done, of: tiles.length }) })
                .where("id", "=", id)
                .execute();
          }
        }
      };
      let packed: Buffer;
      try {
        await Promise.all([worker(), worker(), worker(), worker()]);
      } finally {
        packed = await list.finish();
      }
      if (stopped || !(await open())) {
        this.log.log(`${kind} run ${id}: stopped while its street tiles loaded`);
        return;
      }
      this.log.log(
        `${kind} run ${id}: ${tiles.length} street tiles loaded in ${Math.round((Date.now() - started) / 1000)} s`,
      );
      let bikes: Awaited<ReturnType<RunsService["demandBikes"]>> | undefined;
      const bikeTiles = kind === "demand" ? tiles : ridershipDropped ? undefined : simulation?.bikesFor;
      if (bikeTiles) {
        await this.db
          .updateTable("simulation.run")
          .set({ progress: JSON.stringify({ step: "bikes" }) })
          .where("id", "=", id)
          .execute();
        bikes = await this.demandBikes(bikeTiles, gbfsUrl, projectId);
        if (!(await open())) return;
      }
      // A simulation keeps its rail network next to the street tiles.
      const rail =
        kind === "simulation"
          ? (
              JSON.parse(
                (
                  await this.db
                    .selectFrom("simulation.run")
                    .select("network")
                    .where("id", "=", id)
                    .executeTakeFirstOrThrow()
                ).network,
              ) as { rail?: string | null }
            ).rail
          : undefined;
      // The run's network without its street tiles, which are kept once per distinct set (`street-tiles.ts`).
      const networkOf = () =>
        JSON.stringify({
          ...(kind === "simulation" ? { rail: rail ?? null } : {}),
          ...(kind === "simulation" && simulation ? { road_tiles: simulation.roadTiles } : {}),
          ...(bikes && !ridershipDropped ? { bikes } : {}),
        });
      // The size the run's tiles and network had together when the tiles were base64 in the network: the limit
      // a dense area is held to, as before.
      const sizeOf = (gz: Buffer) => Math.ceil(gz.length / 3) * 4 + networkOf().length;
      if (sizeOf(packed) > MAX_ROAD_NETWORK_CHARS && kind === "simulation" && roadCount < tiles.length) {
        ridershipDropped ??= "the streets of the demand model's zones are too large for one run";
        const road = (JSON.parse(gunzipSync(packed).toString()) as string[]).slice(0, roadCount);
        packed = gzipSync(JSON.stringify(road));
      }
      if (sizeOf(packed) > MAX_ROAD_NETWORK_CHARS) {
        await this.settle(
          id,
          "failed",
          kind === "demand"
            ? "the streets of the model area are too large for one demand run; use a smaller buffer or fewer lines"
            : kind === "road"
              ? "The streets along the street lines are too large for one road run."
              : "The streets along the street lines are too large for one simulation.",
        );
        return;
      }
      // Loaded: the run waits for the worker ("Waiting") until it takes it. Only a queued run whose streets are not
      // in yet takes them, so of two loadings only the first to finish queues the run.
      if (!mine()) return;
      const without = ridershipDropped ? await this.withoutRidership(id, ridershipDropped) : {};
      const network = networkOf();
      const tilesKept = packed;
      const stored = await this.db.transaction().execute(async (tx) => {
        const tilesId = await keepStreetTiles(tx, tilesKept);
        return tx
          .updateTable("simulation.run")
          .set({ network, tiles_id: tilesId, ...without, ...(kind === "demand" ? {} : { progress: null }) })
          .where("id", "=", id)
          .where("status", "=", "queued")
          .where(streetsNotLoaded)
          .executeTakeFirst();
      });
      if (!Number(stored.numUpdatedRows)) {
        this.log.log(`${kind} run ${id}: stopped while its street tiles loaded`);
        return;
      }
      await this.enqueue(id);
    } catch (e) {
      const reason =
        e instanceof OverpassError
          ? "OpenStreetMap streets are unavailable right now; run it again in a moment"
          : e instanceof ServiceUnavailableException
            ? "the run could not be queued; try again in a moment"
            : `the streets of the model area could not be loaded: ${e instanceof Error ? e.message : String(e)}`;
      this.log.warn(`${kind} run ${id}: ${reason}${failedTile ? ` (${failedTile})` : ""}`);
      // A loading replaced by a newer one leaves the run to it.
      if (mine()) await this.settle(id, "failed", reason).catch(() => undefined);
    } finally {
      if (mine()) this.loading.delete(id);
    }
  }

  /**
   * Purpose: a simulation's input and lines without its demand model input, and with the note that says why,
   * for a simulation whose Ridership step cannot run (`prepareStreets`).
   */
  private async withoutRidership(id: string, note: string): Promise<{ input: string; lines: string }> {
    const row = await this.db
      .selectFrom("simulation.run")
      .select(["input", "lines"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    const input = { ...(row.input as StoredInput), ridershipNote: note };
    delete input.demand;
    const lines = JSON.parse(row.lines) as Record<string, unknown>;
    delete lines.demand;
    delete lines.dwell_plan;
    return { input: JSON.stringify(input), lines: JSON.stringify(lines) };
  }

  /**
   * Purpose: the bike parkings and shared-bike stations of a demand run's tiles (OpenStreetMap), and the
   * stations of its GBFS feed; each point once. Tiles or a feed that cannot be read give a note instead. The
   * stations a feed lists are kept with the project each time it is read, so a saved project file carries them;
   * when the feed cannot be read, the kept stations are used and the note says from when they are.
   */
  private async demandBikes(
    tiles: [number, number][],
    gbfsUrl?: string,
    projectId?: string,
  ): Promise<{ parking: [number, number][]; rental: [number, number][]; notes: string[] }> {
    const parking = new Map<string, [number, number]>();
    const rental = new Map<string, [number, number]>();
    const add = (m: Map<string, [number, number]>, p: [number, number]) => m.set(`${p[0]},${p[1]}`, p);
    let failed = 0;
    let next = 0;
    const worker = async () => {
      for (let i = next++; i < tiles.length; i = next++) {
        const [x, y] = tiles[i]!;
        try {
          const t = JSON.parse(await this.streets.bikeAccessTile(x, y)) as BikeAccess;
          for (const p of t.parking) add(parking, p);
          for (const p of t.rental) add(rental, p);
        } catch {
          failed++;
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    const notes: string[] = [];
    if (failed)
      notes.push(
        `bike parkings and shared-bike stations of ${failed} of ${tiles.length} OpenStreetMap tiles could not be loaded`,
      );
    if (gbfsUrl) {
      const key = factKey.gbfs(gbfsUrl);
      try {
        const stations = await this.gbfs.stations(gbfsUrl);
        for (const p of stations) add(rental, p);
        if (!stations.length) notes.push("the GBFS feed lists no shared-bike stations");
        else if (projectId)
          await this.kept?.put(
            projectId,
            "facts",
            key,
            JSON.stringify({ url: gbfsUrl, readAt: new Date().toISOString(), stations } satisfies KeptGbfs),
          );
      } catch (e) {
        const why = e instanceof GbfsError ? e.message : "the GBFS feed could not be read";
        const kept = projectId ? keptGbfs(await this.kept?.get(projectId, "facts", key)) : null;
        if (kept) {
          for (const p of kept.stations) add(rental, p);
          notes.push(
            `${why}; the ${kept.stations.length} shared-bike stations kept with the project on ${kept.readAt.slice(0, 10)} were used`,
          );
        } else notes.push(why);
      }
    }
    return { parking: [...parking.values()], rental: [...rental.values()], notes };
  }

  /**
   * Purpose: the network texts to store for a new run, and what the list shows about them. A `run` network is
   * copied from a saved run of the same project (404 when there is none).
   */
  private async resolveNetwork(
    projectId: string,
    n: RunNetwork,
  ): Promise<{ stored: StoredInput["network"]; network: string; lines: string }> {
    if (n.kind === "example") return { stored: n, network: EXAMPLE_NETWORK, lines: "" };
    if (n.kind === "files")
      return {
        stored: { kind: "files", topologyName: n.topologyName, linesName: n.linesName },
        network: n.topology,
        lines: n.lines,
      };
    const r = await this.db
      .selectFrom("simulation.run")
      .select(["input", "network", "lines"])
      .where("project_id", "=", projectId)
      .where("id", "=", n.runId)
      .executeTakeFirst();
    if (!r) throw new NotFoundException("the run to take the network from was not found in this project");
    const kind = (r.input as StoredInput).network.kind;
    if (kind === "demand" || kind === "line_design")
      throw new BadRequestException(`a ${kind.replace("_", " ")} run has no railway network to run again`);
    return { stored: (r.input as StoredInput).network, network: r.network, lines: r.lines };
  }

  /**
   * Purpose: the run a line design takes its trips from: the latest finished full simulation with Ridership checked
   * whose step kept the demand model's trips (`od.omx`), else the latest finished demand run of the project; null
   * when there is neither. The page's Design lines form starts from it.
   * Inputs: the caller (must be able to read the project) and the project.
   */
  async designBasis(
    actor: ProjectActor,
    projectId: string,
  ): Promise<{ id: string; kind: "simulation" | "demand"; finishedAt: string | null } | null> {
    await this.projects.authorize(actor, projectId, "read");
    const latest = (kind: "simulation" | "demand") => {
      let q = this.db
        .selectFrom("simulation.run as r")
        .innerJoin("simulation.run_file as f", (j) =>
          j.onRef("f.run_id", "=", "r.id").on("f.name", "=", "od.omx"),
        )
        .select(["r.id", "r.finished_at"])
        .where("r.project_id", "=", projectId)
        .where("r.kind", "=", kind)
        .where("r.status", "=", "done");
      if (kind === "simulation")
        q = q
          .where(sql<string>`r.input -> 'simulation' -> 'scope' ->> 'kind'`, "=", "full")
          .where(
            sql<boolean>`coalesce((r.input -> 'simulation' -> 'checks' ->> 'ridership')::boolean, false)`,
            "=",
            true,
          );
      return q.orderBy("r.finished_at", "desc").limit(1).executeTakeFirst();
    };
    for (const kind of ["simulation", "demand"] as const) {
      const r = await latest(kind);
      if (r) return { id: r.id, kind, finishedAt: iso(r.finished_at) };
    }
    return null;
  }

  /**
   * Purpose: what a line design stores about its network: the run whose trips it is based on, which must be a
   * finished demand run, or a finished full simulation whose Ridership step kept the model's trips, of the same
   * project (404 when there is none, 400 when it is not finished or kept no trips). The worker reads that run's
   * bundle, streets and trips when it starts (`jobs/line_design.py`).
   */
  private async designNetwork(
    projectId: string,
    p: LineDesignParams,
  ): Promise<{ stored: StoredInput["network"]; network: string; lines: string }> {
    const r = await this.db
      .selectFrom("simulation.run as r")
      .leftJoin("simulation.run_file as f", (j) =>
        j.onRef("f.run_id", "=", "r.id").on("f.name", "=", "od.omx"),
      )
      .select(["r.kind", "r.status", sql<boolean>`f.run_id IS NOT NULL`.as("trips")])
      .where("r.project_id", "=", projectId)
      .where("r.id", "=", p.demandRunId)
      .executeTakeFirst();
    if (!r || (r.kind !== "demand" && r.kind !== "simulation"))
      throw new NotFoundException("no such demand run or simulation in this project");
    if (r.status !== "done")
      throw new BadRequestException(
        r.kind === "simulation"
          ? "the simulation has not finished; lines are designed from its trips"
          : "the demand run has not finished; lines are designed from its trips",
      );
    if (r.kind === "simulation" && !r.trips)
      throw new BadRequestException(
        "the simulation kept no demand model trips: run a full simulation with Ridership on again",
      );
    return { stored: { kind: "line_design", demandRunId: p.demandRunId }, network: "", lines: "" };
  }

  /**
   * Purpose: check that a road run's car matrix comes from a finished demand run of the same project (#286);
   * 404 when there is none, 400 when it has not finished.
   */
  private async finishedDemandRun(projectId: string, runId: string): Promise<void> {
    const r = await this.db
      .selectFrom("simulation.run")
      .select(["kind", "status"])
      .where("project_id", "=", projectId)
      .where("id", "=", runId)
      .executeTakeFirst();
    if (!r || r.kind !== "demand") throw new NotFoundException("no such demand run in this project");
    if (r.status !== "done")
      throw new BadRequestException("the demand run has not finished; the car matrix comes from its trips");
  }

  /**
   * Purpose: hold an agent connection to its limit of runs at once (ADR-0035 §7). Serialised per connection
   * with a transaction lock, so two calls at the same moment cannot both pass. 429 when the limit is reached.
   */
  private async holdToLimit(tx: Kysely<DB>, via: AgentVia): Promise<void> {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${"agent-runs:" + via.connectionId}))`.execute(tx);
    const open = await tx
      .selectFrom("simulation.run")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("agent_connection_id", "=", via.connectionId)
      .where("status", "in", ["queued", "running"])
      .executeTakeFirstOrThrow();
    if (Number(open.n) >= via.maxOpen)
      throw new HttpException(
        `this agent connection already has ${open.n} runs queued or running (the limit is ${via.maxOpen}); wait for one to finish or cancel one`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    // The daily limits its person set (ADR-0035, agent extras): runs started, and worker minutes, in the last 24 hours.
    const c = await tx
      .selectFrom("agent.connection")
      .select(["runs_per_day", "compute_minutes_per_day"])
      .where("id", "=", via.connectionId)
      .executeTakeFirst();
    if (!c || (c.runs_per_day === null && c.compute_minutes_per_day === null)) return;
    const used = await agentUsage(tx, via.connectionId);
    if (c.runs_per_day !== null && used.runs >= c.runs_per_day)
      throw new HttpException(
        `this agent connection started ${used.runs} runs in the last 24 hours, and its daily limit is ${c.runs_per_day}; the person who connected it can change the limit under Connected agents`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    if (c.compute_minutes_per_day !== null && used.computeMinutes >= c.compute_minutes_per_day)
      throw new HttpException(
        `this agent connection's runs of the last 24 hours used ${used.computeMinutes} worker minutes, and its daily limit is ${c.compute_minutes_per_day}; the person who connected it can change the limit under Connected agents`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
  }

  /**
   * Purpose: hold a person to MAX_OPEN_RUNS_PER_USER runs queued or running at once, started from the web app
   * (security review: one member must not be able to fill the queue for everyone). Serialised per user like
   * holdToLimit. 429 when the limit is reached.
   */
  private async holdUserToLimit(tx: Kysely<DB>, userId: string): Promise<void> {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${"user-runs:" + userId}))`.execute(tx);
    const open = await tx
      .selectFrom("simulation.run")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("created_by", "=", userId)
      .where("agent_connection_id", "is", null)
      .where("status", "in", ["queued", "running"])
      .executeTakeFirstOrThrow();
    if (Number(open.n) >= MAX_OPEN_RUNS_PER_USER)
      throw new HttpException(
        `you already have ${open.n} runs queued or running (the limit is ${MAX_OPEN_RUNS_PER_USER}); wait for one to finish or stop one`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
  }

  /** Purpose: queue a stored run. 503 when the queue cannot be reached: the run is then settled as failed. */
  private async enqueue(id: string): Promise<void> {
    try {
      const jobId = await this.queue.send({ runId: id });
      await this.db.updateTable("simulation.run").set({ job_id: jobId }).where("id", "=", id).execute();
    } catch (e) {
      this.log.error(`could not queue run ${id}: ${e instanceof Error ? e.message : String(e)}`);
      await this.settle(id, "failed", "the run could not be queued; try again in a moment");
      throw new ServiceUnavailableException("the background worker queue cannot be reached; try again");
    }
  }

  private query() {
    return this.db
      .selectFrom("simulation.run as r")
      .leftJoin("iam.user as u", "u.id", "r.created_by")
      .leftJoin("agent.connection as c", "c.id", "r.agent_connection_id")
      .select([
        "c.name as agent_name",
        "r.id",
        "r.kind",
        "r.status",
        "r.input",
        "r.error",
        "r.cancel_requested",
        "r.pause_requested",
        "r.job_id",
        "r.created_by",
        "u.display_name as created_by_name",
        "r.created_at",
        "r.started_at",
        "r.finished_at",
      ]);
  }

  private summary(r: {
    id: string;
    kind: RunKind;
    agent_name: string | null;
    status: RunStatus;
    input: unknown;
    error: string | null;
    cancel_requested: boolean;
    pause_requested: boolean;
    created_by: string | null;
    created_by_name: string | null;
    created_at: Date;
    started_at: Date | null;
    finished_at: Date | null;
    result?: unknown;
  }): RunSummary {
    const input = r.input as StoredInput;
    return {
      id: r.id,
      kind: r.kind,
      status: r.status,
      network: input.network,
      params: input.params,
      sweep: input.sweep,
      ...(input.design ? { design: input.design, objectives: input.objectives ?? [] } : {}),
      ...(input.plan ? { plan: shownPlan(input.plan) } : {}),
      ...(input.lineDesignParams ? { lineDesignParams: input.lineDesignParams } : {}),
      ...(input.simulation ? { simulation: input.simulation } : {}),
      ...(r.kind === "simulation" ? { tag: input.tag ?? null } : {}),
      agent: r.agent_name,
      // A failed simulation keeps its finished steps, but their verdict is not the run's.
      verdict: r.status === "failed" ? null : runVerdict(r.result),
      error: r.error,
      cancelRequested: r.cancel_requested,
      pauseRequested: r.pause_requested,
      createdBy: r.created_by ? { id: r.created_by, displayName: r.created_by_name } : null,
      createdAt: r.created_at.toISOString(),
      startedAt: iso(r.started_at),
      finishedAt: iso(r.finished_at),
    };
  }

  /**
   * Purpose: settle runs whose job ended without the worker settling them: pg-boss failed the job after the
   * worker stopped beating (a crash, a restart), or deleted it. A simulation that was running is paused
   * instead, so Resume goes on from its last finished step. Runs whose job is still queued or running are
   * left alone. Mutates the rows it settles, so the caller's answer is current.
   */
  private async reconcile(
    rows: {
      id: string;
      kind: RunKind;
      status: RunStatus;
      job_id: string | null;
      error: string | null;
      finished_at: Date | null;
    }[],
  ): Promise<void> {
    const open = rows.filter((r) => (r.status === "queued" || r.status === "running") && r.job_id);
    if (!open.length) return;
    let states: Map<string, JobState>;
    try {
      states = await this.queue.states(open.map((r) => r.job_id!));
    } catch {
      return;
    }
    for (const r of open) {
      const s = states.get(r.job_id!);
      if (s === "created" || s === "retry" || s === "active") continue;
      // A completed job settled its run; read the run again rather than guess (the worker settles the run
      // before the job, so this only happens in the instant between the two writes).
      if (s === "completed") continue;
      if (r.kind === "simulation" && r.status === "running" && (await this.pauseStopped(r.id))) {
        r.status = "paused";
        r.error = SIMULATION_STOPPED;
        continue;
      }
      if (await this.settle(r.id, "failed", WORKER_STOPPED)) {
        r.status = "failed";
        r.error = WORKER_STOPPED;
        r.finished_at = new Date();
      }
    }
  }

  /** Purpose: pause a running simulation whose worker stopped. Output: whether it was still running. */
  private async pauseStopped(id: string): Promise<boolean> {
    const r = await this.db
      .updateTable("simulation.run")
      .set({ status: "paused", progress: null, pause_requested: false, error: SIMULATION_STOPPED })
      .where("id", "=", id)
      .where("status", "=", "running")
      .executeTakeFirst();
    return Number(r.numUpdatedRows) > 0;
  }

  /** Purpose: settle a run that is still open. Output: whether it was open. */
  private async settle(id: string, status: "failed" | "cancelled", error: string | null): Promise<boolean> {
    const r = await this.db
      .updateTable("simulation.run")
      .set({ status, error, finished_at: new Date() })
      .where("id", "=", id)
      .where("status", "in", ["queued", "running"])
      .executeTakeFirst();
    return Number(r.numUpdatedRows) > 0;
  }
}
