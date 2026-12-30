import { HttpException, HttpStatus, type Logger, ServiceUnavailableException } from "@nestjs/common";
import { type Kysely, sql } from "kysely";
import { agentUsage } from "../../agents/agent-call";
import { type DB, type Database, type RunKind, type RunStatus } from "../../db/database";
import { JobQueue } from "../../jobs/job-queue";
import { type JobState, RunQueue } from "../queue";
import { streetsNotLoaded } from "../street-tiles";
import {
  type AgentVia,
  MAX_OPEN_RUNS_PER_USER,
  RESTARTED_WHILE_LOADING,
  SIMULATION_STOPPED,
  STREET_TILES_QUEUE,
  WORKER_STOPPED,
} from "./types";

/**
 * The queue side of saved runs (RunsService): queueing a stored run, settling runs that are still open, the
 * limits of runs open at once, and the runs whose job ended without the worker settling them.
 */
export class RunsQueue {
  constructor(
    private readonly db: Database,
    private readonly queue: RunQueue,
    private readonly log: Logger,
    // Absent in some tests, and in an API without the jobs process: no sweep for lost street loadings then.
    private readonly jobs?: JobQueue,
  ) {}

  /** Runs found waiting for streets with no job at the last sweep (`failLost`), failed if still so at the next. */
  private lostOnce = new Set<string>();

  /**
   * Purpose: hold an agent connection to its limit of runs at once (ADR-0035 §7). Serialised per connection
   * with a transaction lock, so two calls at the same moment cannot both pass. 429 when the limit is reached.
   */
  async holdToLimit(tx: Kysely<DB>, via: AgentVia): Promise<void> {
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
  async holdUserToLimit(tx: Kysely<DB>, userId: string): Promise<void> {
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
  async enqueue(id: string): Promise<void> {
    try {
      const jobId = await this.queue.send({ runId: id });
      // A worker that has taken the run already noted the job on it (worker/src/mobsim_worker/runner.py `TAKE`).
      await this.db
        .updateTable("simulation.run")
        .set({ job_id: jobId })
        .where("id", "=", id)
        .where("job_id", "is", null)
        .execute();
    } catch (e) {
      this.log.error(`could not queue run ${id}: ${e instanceof Error ? e.message : String(e)}`);
      await this.settle(id, "failed", "the run could not be queued; try again in a moment");
      throw new ServiceUnavailableException("the background worker queue cannot be reached; try again");
    }
  }

  /**
   * Purpose: settle runs whose job ended without the worker settling them: pg-boss failed the job after the
   * worker stopped beating (a crash, a restart), or deleted it. A simulation that was running is paused
   * instead, so Resume goes on from its last finished step. Runs whose job is still queued or running are
   * left alone. Mutates the rows it settles, so the caller's answer is current.
   */
  async reconcile(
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
      if (r.kind === "simulation" && r.status === "running" && (await this.pauseStopped(r.id, r.job_id!))) {
        r.status = "paused";
        r.error = SIMULATION_STOPPED;
        continue;
      }
      if (await this.settle(r.id, "failed", WORKER_STOPPED, r.job_id!)) {
        r.status = "failed";
        r.error = WORKER_STOPPED;
        r.finished_at = new Date();
      }
    }
  }

  /**
   * Purpose: settle every open run whose worker stopped, whether or not anyone reads it: a run left "running" by a
   * crashed worker otherwise waited until someone opened the list of runs, and held automatic updates until then.
   * Called every minute by the one process that keeps the runs tidy (`RunsNetworks.sweepStopped`).
   * Side effects: settles runs (`reconcile`), and logs each.
   */
  async settleStopped(): Promise<void> {
    const rows = await this.db
      .selectFrom("simulation.run")
      .select(["id", "kind", "status", "job_id", "error", "finished_at"])
      .where("status", "in", ["queued", "running"])
      .where("job_id", "is not", null)
      .execute();
    const before = new Map(rows.map((r) => [r.id, r.status]));
    await this.reconcile(rows);
    for (const r of rows)
      if (r.status !== before.get(r.id))
        this.log.warn(`run ${r.id}: its worker stopped without settling it; it is now ${r.status}`);
  }

  /**
   * Purpose: pause a running simulation whose worker stopped, unless it was queued again on another job since.
   * Output: whether it was still running.
   */
  private async pauseStopped(id: string, jobId: string): Promise<boolean> {
    const r = await this.db
      .updateTable("simulation.run")
      .set({ status: "paused", progress: null, pause_requested: false, error: SIMULATION_STOPPED })
      .where("id", "=", id)
      .where("status", "=", "running")
      .where("job_id", "=", jobId)
      .executeTakeFirst();
    return Number(r.numUpdatedRows) > 0;
  }

  /** Purpose: settle a run that is still open, with `jobId` only while it is on that job. Output: whether it was. */
  async settle(
    id: string,
    status: "failed" | "cancelled",
    error: string | null,
    jobId?: string,
  ): Promise<boolean> {
    let open = this.db
      .updateTable("simulation.run")
      .set({ status, error, finished_at: new Date() })
      .where("id", "=", id)
      .where("status", "in", ["queued", "running"]);
    if (jobId) open = open.where("job_id", "=", jobId);
    const r = await open.executeTakeFirst();
    return Number(r.numUpdatedRows) > 0;
  }

  /**
   * Purpose: fail the runs that wait for their streets with no job to load them (a job lost with its process, or
   * one that could not be queued). A run is failed when two sweeps in a row find it so, so a run whose job is
   * being sent as the sweep looks is left alone.
   */
  async failLost(): Promise<void> {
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
}
