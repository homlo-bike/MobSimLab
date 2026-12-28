import { LiveHub } from "../collab/live.hub";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  Optional,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { JobQueue } from "../jobs/job-queue";
import { type Kysely } from "kysely";
import { AuditService, projectChain } from "../audit/audit.service";
import { type DB, DATABASE, type Database } from "../db/database";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";
import { GbfsClient } from "../gateway/gbfs.client";
import { ProjectDataCache } from "../projects/data-cache";
import { StreetNetworkService } from "../street-network/street-network.service";
import { RunQueue } from "./queue";
import { type RoadScenario, roadTiles } from "./road";
import { TerrainService } from "../terrain/terrain.service";
import { streetsNotLoaded } from "./street-tiles";
import { type LineDesignParams, workerSettings } from "./line-design";
import { type ProjectPrefs, projectValues } from "../agents/values";
import {
  type AgentVia,
  DEFAULT_SCENARIO,
  MAX_DEMAND_TILES,
  type NewDemandRun,
  type NewRun,
  type NewSimulationRun,
  RESTARTED_WHILE_LOADING,
  type RoadNetworkSummary,
  type RunDetail,
  type RunFile,
  type RunNetwork,
  type RunSummary,
  type RunTag,
  type StoredInput,
  type StreetsJob,
  agentNote,
  demandTiles,
  runVerdict,
  simulationTiles,
} from "./runs/types";
import { RunsQueue } from "./runs/queue";
import { RunsRead } from "./runs/read";
import { RunsNetworks } from "./runs/networks";

export {
  type AgentVia,
  DEFAULT_SCENARIO,
  type DemandSummary,
  MAX_DEMAND_TILES,
  MAX_OPEN_RUNS_PER_USER,
  type NewCalendarRun,
  type NewCapacityRun,
  type NewDemandRun,
  type NewLineDesignRun,
  type NewRoadRun,
  type NewRun,
  type NewSimulationRun,
  type NewSweepRun,
  type ObservedDemand,
  RESTARTED_WHILE_LOADING,
  type RoadNetworkSummary,
  type RunDetail,
  type RunFile,
  type RunNetwork,
  type RunSummary,
  type RunTag,
  SIMULATION_STOPPED,
  STREET_TILES_QUEUE,
  type StreetsJob,
  WORKER_STOPPED,
  demandTiles,
  gzipList,
  savedTopology,
  simulationTiles,
} from "./runs/types";

/**
 * Simulation runs saved with a project (ADR-0003, ADR-0023). Owners and Editors start, stop, run again and
 * delete runs; every
 * member who can read the project sees them. The run is stored first and then queued; a sim-worker process
 * does the work and writes progress and the result to the run.
 */
@Injectable()
export class RunsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("RunsService");
  /** Queueing and settling runs, the limits of open runs, and the sweep for lost street loadings (runs/queue.ts). */
  private readonly runQueue: RunsQueue;
  /** The project's runs, one run, its files and replays, and the latest ridership (runs/read.ts). */
  private readonly reads: RunsRead;
  /** Street tiles, run networks and the street tiles worker (runs/networks.ts). */
  private readonly networks: RunsNetworks;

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
  ) {
    this.runQueue = new RunsQueue(db, queue, this.log, jobs);
    this.reads = new RunsRead(db, projects, this.runQueue, this.log);
    this.networks = new RunsNetworks(
      db,
      projects,
      streets,
      gbfs,
      this.runQueue,
      this.log,
      kept,
      terrain,
      jobs,
    );
  }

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
  list(actor: ProjectActor, projectId: string): Promise<RunSummary[]> {
    return this.reads.list(actor, projectId);
  }

  /** Purpose: one run with its progress and result. 404 when it is not a run of this project. */
  get(actor: ProjectActor, projectId: string, runId: string): Promise<RunDetail> {
    return this.reads.get(actor, projectId, runId);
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
  latestRidership(
    actor: ProjectActor,
    projectId: string,
  ): Promise<{ id: string; finishedAt: string | null; status: string; result: unknown } | null> {
    return this.reads.latestRidership(actor, projectId);
  }

  /**
   * Purpose: where some runs of a project stand, without their results: for an agent waiting on them
   * (wait_for_run), which asks every few seconds. Output: the runs found, in the order asked; ids of other
   * projects' runs are left out.
   */
  statuses(
    actor: ProjectActor,
    projectId: string,
    runIds: string[],
  ): Promise<(RunSummary & { progress: unknown })[]> {
    return this.reads.statuses(actor, projectId, runIds);
  }

  /**
   * Purpose: what a run saved besides its result: its files (name, media type, size), whether it has a replay
   * and its size, and, for a road run, the size of the scenario it ran. 404 when the run is not in the project.
   */
  fileList(
    actor: ProjectActor,
    projectId: string,
    runId: string,
  ): Promise<{
    files: { name: string; mediaType: string; bytes: number }[];
    replayBytes: number | null;
    scenarioBytes: number | null;
  }> {
    return this.reads.fileList(actor, projectId, runId);
  }

  /**
   * Purpose: a file a run saved next to its result (a demand run's `od.omx`). 404 when the run or the file is
   * not there. Every member who can read the project may download it.
   */
  file(actor: ProjectActor, projectId: string, runId: string, name: string): Promise<RunFile> {
    return this.reads.file(actor, projectId, runId, name);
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
  replayPart(actor: ProjectActor, projectId: string, runId: string, part: string): Promise<Buffer> {
    return this.reads.replayPart(actor, projectId, runId, part);
  }

  /**
   * Purpose: the track layout (rail topology) a simulation ran on, as saved with the run (`network.rail`), gzipped,
   * so its replay draws the trains on the very railway they moved on without building the drawing again.
   * 404 when the run is not a simulation of the project or ran without a drawn railway (none, or the example).
   */
  simulationTopology(actor: ProjectActor, projectId: string, runId: string): Promise<Buffer> {
    return this.reads.simulationTopology(actor, projectId, runId);
  }

  /**
   * Purpose: the replay of a road run (gzipped JSON, worker `pack_replay`), for every member who can read the
   * project. 404 when the run is not in the project or has no replay (not a road run, or not finished).
   */
  replay(actor: ProjectActor, projectId: string, runId: string): Promise<Buffer> {
    return this.reads.replay(actor, projectId, runId);
  }

  /**
   * Purpose: the scenario a road run ran (lines with their legs and departures, depots, streets), as the
   * simulator panel sent it; the noise map takes the run's lines from it. 404 for another kind of run.
   */
  roadScenario(actor: ProjectActor, projectId: string, runId: string): Promise<string> {
    return this.reads.roadScenario(actor, projectId, runId);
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
    return this.networks.roadNetwork(scenario);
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
    return this.networks.demandNetwork(input);
  }

  /**
   * Purpose: have a run's street tiles loaded in the background (`prepareStreets`): by the jobs process when jobs
   * go on the queue (ADR-0054), else in this process. A run whose job cannot be queued fails with the reason.
   */
  private loadStreets(job: StreetsJob): Promise<void> {
    return this.networks.loadStreets(job);
  }

  /**
   * Purpose: in the jobs process (ADR-0054), load the street tiles of the runs the API queues, one at a time, and
   * look every few minutes for runs whose job ended without loading them (`failLost`) and for street tile sets no
   * run points to any more (`street-tiles.ts`). Once at the start, the tiles of runs kept before 0061 move out of
   * their networks, in the background.
   */
  workQueue(): Promise<void> {
    return this.networks.workQueue();
  }

  /**
   * Purpose: in the one process that loads street tiles (the jobs process, else the API), move the tiles of runs
   * kept before 0061 out of their networks once, in the background, and remove every few minutes the street tile
   * sets no run points to any more (`street-tiles.ts`). Started once per process.
   */
  private tidyStreetTiles(): void {
    return this.networks.tidyStreetTiles();
  }

  onModuleDestroy(): void {
    this.networks.stop();
  }

  /**
   * Purpose: load a queued job's street tiles, unless the run no longer waits for them: stopped, paused, deleted,
   * or loaded already (by an earlier try of the job, or an earlier job of a run paused and resumed meanwhile).
   */
  private fromQueue(job: StreetsJob): Promise<void> {
    return this.networks.fromQueue(job);
  }

  /** See RunsQueue.failLost (runs/queue.ts). */
  private failLost(): Promise<void> {
    return this.runQueue.failLost();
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
  private prepareStreets(
    id: string,
    projectId: string,
    kind: "demand" | "road" | "simulation",
    tiles: [number, number][],
    gbfsUrl?: string,
    simulation?: { roadTiles: number; bikesFor?: [number, number][] },
  ): Promise<void> {
    return this.networks.prepareStreets(id, projectId, kind, tiles, gbfsUrl, simulation);
  }

  /**
   * Purpose: the bike parkings and shared-bike stations of a demand run's tiles (OpenStreetMap), and the
   * stations of its GBFS feed; each point once. Tiles or a feed that cannot be read give a note instead. The
   * stations a feed lists are kept with the project each time it is read, so a saved project file carries them;
   * when the feed cannot be read, the kept stations are used and the note says from when they are.
   */
  private demandBikes(
    tiles: [number, number][],
    gbfsUrl?: string,
    projectId?: string,
  ): Promise<{ parking: [number, number][]; rental: [number, number][]; notes: string[] }> {
    return this.networks.demandBikes(tiles, gbfsUrl, projectId);
  }

  /**
   * Purpose: the network texts to store for a new run, and what the list shows about them. A `run` network is
   * copied from a saved run of the same project (404 when there is none).
   */
  private resolveNetwork(
    projectId: string,
    n: RunNetwork,
  ): Promise<{ stored: StoredInput["network"]; network: string; lines: string }> {
    return this.networks.resolveNetwork(projectId, n);
  }

  /**
   * Purpose: the run a line design takes its trips from: the latest finished full simulation with Ridership checked
   * whose step kept the demand model's trips (`od.omx`), else the latest finished demand run of the project; null
   * when there is neither. The page's Design lines form starts from it.
   * Inputs: the caller (must be able to read the project) and the project.
   */
  designBasis(
    actor: ProjectActor,
    projectId: string,
  ): Promise<{ id: string; kind: "simulation" | "demand"; finishedAt: string | null } | null> {
    return this.networks.designBasis(actor, projectId);
  }

  /**
   * Purpose: what a line design stores about its network: the run whose trips it is based on, which must be a
   * finished demand run, or a finished full simulation whose Ridership step kept the model's trips, of the same
   * project (404 when there is none, 400 when it is not finished or kept no trips). The worker reads that run's
   * bundle, streets and trips when it starts (`jobs/line_design.py`).
   */
  private designNetwork(
    projectId: string,
    p: LineDesignParams,
  ): Promise<{ stored: StoredInput["network"]; network: string; lines: string }> {
    return this.networks.designNetwork(projectId, p);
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

  /** See RunsQueue.holdToLimit (runs/queue.ts). */
  private holdToLimit(tx: Kysely<DB>, via: AgentVia): Promise<void> {
    return this.runQueue.holdToLimit(tx, via);
  }

  /** See RunsQueue.holdUserToLimit (runs/queue.ts). */
  private holdUserToLimit(tx: Kysely<DB>, userId: string): Promise<void> {
    return this.runQueue.holdUserToLimit(tx, userId);
  }

  /** See RunsQueue.enqueue (runs/queue.ts). */
  private enqueue(id: string): Promise<void> {
    return this.runQueue.enqueue(id);
  }

  /** See RunsQueue.reconcile (runs/queue.ts). */
  private reconcile(rows: Parameters<RunsQueue["reconcile"]>[0]): Promise<void> {
    return this.runQueue.reconcile(rows);
  }

  /** See RunsQueue.settle (runs/queue.ts). */
  private settle(id: string, status: "failed" | "cancelled", error: string | null): Promise<boolean> {
    return this.runQueue.settle(id, status, error);
  }
}
