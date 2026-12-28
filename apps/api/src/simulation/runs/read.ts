import { gunzipSync, gzipSync } from "node:zlib";
import { type Logger, NotFoundException } from "@nestjs/common";
import { sql } from "kysely";
import { type Database, type RunKind, type RunStatus } from "../../db/database";
import { assumptionsReport } from "../../agents/report";
import { type ProjectActor, ProjectsService } from "../../projects/projects.service";
import { type RunsQueue } from "./queue";
import {
  DEFAULT_SCENARIO,
  type RunDetail,
  type RunFile,
  type RunSummary,
  type StoredInput,
  iso,
  runVerdict,
  savedTopology,
  shownPlan,
} from "./types";

/** A run id (uuid), as a scenario's chosen source names one. */
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The riders of the full simulation the Tables read (`RunsRead.latestRidership`), with where they come from: the
 * run, when it finished, its scenario's name as it was when it ran, and whether it is the run chosen in Sim Lab
 * as the scenario's source (else the newest with riders).
 */
export interface RidershipOfRun {
  id: string;
  finishedAt: string | null;
  status: string;
  result: unknown;
  scenario: string | null;
  chosen: boolean;
  /**
   * The version of each of the project's saved parts when the run started (its run record), or null for a run
   * from before runs kept their record.
   */
  drawings: { kind: string; version: number }[] | null;
}

/**
 * Purpose: the kind and version of each saved part a run record kept (`RunRecordInput.drawings`), or null when
 * the run kept none (a run from before runs kept their record) or it cannot be read.
 */
function recordedVersions(v: unknown): { kind: string; version: number }[] | null {
  if (!Array.isArray(v)) return null;
  const out: { kind: string; version: number }[] = [];
  for (const d of v as { kind?: unknown; version?: unknown }[])
    if (typeof d?.kind === "string" && typeof d.version === "number")
      out.push({ kind: d.kind, version: d.version });
  return out;
}

/**
 * Reading saved runs (RunsService): the project's runs and their statuses, one run with its result, its files,
 * replays and saved inputs, and the latest ridership. Every read is held to the project's members.
 */
export class RunsRead {
  constructor(
    private readonly db: Database,
    private readonly projects: ProjectsService,
    private readonly runQueue: RunsQueue,
    private readonly log: Logger,
  ) {}

  /** Purpose: the project's runs, newest first (at most 100), for every member who can read the project. */
  async list(actor: ProjectActor, projectId: string): Promise<RunSummary[]> {
    await this.projects.authorize(actor, projectId, "read");
    const rows = await this.query()
      .select("r.result")
      .where("r.project_id", "=", projectId)
      .orderBy("r.created_at", "desc")
      .limit(100)
      .execute();
    await this.runQueue.reconcile(rows);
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
    await this.runQueue.reconcile([r]);
    return { ...this.summary(r), progress: r.progress ?? null, result: r.result ?? null };
  }

  /**
   * Purpose: the riders of the base scenario's full simulation that the Tables read: the demand model's whole
   * result, saved as the simulation's part `ridership-result`, as the project's ridership. That is the run chosen
   * in Sim Lab as the scenario's source (its `source` in the `scenarios` drawing) while it has riders; else, of the
   * three newest finished full simulations of that scenario with Ridership checked, the first whose step saved
   * riders that can be read (one whose step could not run has none). A test of one period (quick estimate) never
   * counts, nor does a simulation of another scenario or one from before runs had tags. The page takes the same
   * for the scenario it shows (`useScenarioRiders`). Null when none has riders; a part that cannot be read is
   * passed over and logged.
   * Inputs: the caller (must be able to read the project), the project, and the scenario (absent: the base
   * scenario; the scenario comparison asks for each of the project's scenarios).
   */
  async latestRidership(
    actor: ProjectActor,
    projectId: string,
    scenario?: string,
  ): Promise<RidershipOfRun | null> {
    await this.projects.authorize(actor, projectId, "read");
    const { base, source } = await this.scenarioSource(actor, projectId, scenario);
    const tagId = sql<string | null>`r.input -> 'tag' ->> 'id'`;
    const riders = () =>
      this.db
        .selectFrom("simulation.run as r")
        .leftJoin("simulation.run_replay_part as p", (j) =>
          j.onRef("p.run_id", "=", "r.id").on("p.part", "=", "ridership-result"),
        )
        .where(tagId, "=", base)
        .select([
          "r.id",
          "r.finished_at",
          "p.data",
          sql<string | null>`r.input -> 'tag' ->> 'name'`.as("tag_name"),
          sql<unknown>`r.input -> 'record' -> 'drawings'`.as("drawings"),
        ])
        .where("r.project_id", "=", projectId)
        .where("r.kind", "=", "simulation")
        .where("r.status", "=", "done")
        .where(sql<string>`r.input -> 'simulation' -> 'scope' ->> 'kind'`, "=", "full")
        .where(
          sql<boolean>`coalesce((r.input -> 'simulation' -> 'checks' ->> 'ridership')::boolean, false)`,
          "=",
          true,
        );
    // The run chosen as the source first, while it is a full simulation of this scenario with riders.
    const chosen = source ? await riders().where("r.id", "=", source).execute() : [];
    const others = source ? riders().where("r.id", "!=", source) : riders();
    const newest = await others.orderBy("r.finished_at", "desc").limit(3).execute();
    for (const r of [...chosen, ...newest]) {
      if (!r.data) continue;
      try {
        const result = JSON.parse(gunzipSync(r.data).toString()) as { transit?: unknown; zones?: unknown };
        if (!result?.transit || !Array.isArray(result.zones)) continue;
        return {
          id: r.id,
          finishedAt: iso(r.finished_at),
          status: "done",
          result,
          scenario: r.tag_name,
          chosen: r.id === source,
          drawings: recordedVersions(r.drawings),
        };
      } catch (e) {
        this.log.warn(`simulation ${r.id}: its riders cannot be read: ${String(e)}`);
      }
    }
    return null;
  }

  /**
   * Purpose: the run record of a simulation: what went in and what it did, as one JSON document to keep with a
   * report, so its results can be explained and repeated. It holds the run (who started it, when, how it ended),
   * the scenario it ran, the app's version, the version of each saved part of the project, the settings and the
   * steps asked for and done, and the assumptions the project changed from the library (with the library's value
   * and sources; a plugin's own values are only in `preferences`). A simulation started before runs kept their
   * record has the run, the scenario and the steps only, and says so.
   * Inputs: the caller (must be able to read the project), the project and the simulation. 404 when it is not a
   * simulation of the project.
   */
  async runRecord(actor: ProjectActor, projectId: string, runId: string): Promise<Record<string, unknown>> {
    const run = await this.get(actor, projectId, runId);
    if (run.kind !== "simulation") throw new NotFoundException("the project has no such simulation run");
    const row = await this.db
      .selectFrom("simulation.run")
      .select(["input"])
      .where("id", "=", runId)
      .where("project_id", "=", projectId)
      .executeTakeFirstOrThrow();
    const input = row.input as StoredInput;
    const project = await this.projects.get(actor, projectId);
    const record = input.record ?? null;
    const result = (run.result ?? {}) as { steps_done?: unknown; failed_step?: unknown };
    const changed = record ? await this.changedAssumptions(record.preferences, project.modes) : null;
    return {
      format: "mobsimlab-run-record",
      format_version: 1,
      ...(record
        ? {}
        : {
            note: "This simulation started before runs kept their record: only the run, its scenario and its steps are known.",
          }),
      project: { id: project.id, name: project.name, modes: project.modes },
      scenario: run.tag ?? null,
      run: {
        id: run.id,
        status: run.status,
        verdict: run.verdict,
        error: run.error,
        started_by: run.createdBy?.displayName ?? null,
        agent: run.agent,
        created_at: run.createdAt,
        started_at: run.startedAt,
        finished_at: run.finishedAt,
      },
      app_version: record?.app_version ?? null,
      ...(record?.resumed_on?.length ? { resumed_on_app_versions: record.resumed_on } : {}),
      drawings: record?.drawings ?? null,
      settings: { simulation: input.simulation ?? null, params: input.params, network: input.network.kind },
      steps: {
        asked: input.simulation?.checks ?? null,
        done: Array.isArray(result.steps_done) ? result.steps_done : null,
        failed: typeof result.failed_step === "string" ? result.failed_step : null,
        ...(input.ridershipNote ? { ridership_note: input.ridershipNote } : {}),
      },
      assumptions_changed: changed,
      preferences: record?.preferences ?? null,
    };
  }

  /**
   * Purpose: the assumptions a run's preference values change from the library, as the assumptions report gives
   * them (label, unit, value, the library's value and its sources). Null when the report module was not built
   * (the record still has the values themselves).
   */
  private async changedAssumptions(preferences: Record<string, unknown> | null, modes: readonly string[]) {
    try {
      const report = await assumptionsReport({ values: preferences ?? {} }, modes, []);
      return report.lines
        .filter((l) => l.changed)
        .map((l) => ({
          preference_id: l.preference_id,
          label: l.label,
          mode: l.mode,
          unit: l.unit,
          value: l.value,
          library: l.library,
          sources: l.sources,
        }));
    } catch (e) {
      this.log.warn(`run record: the assumptions report could not be made: ${String(e)}`);
      return null;
    }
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
    await this.runQueue.reconcile(rows);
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

  /**
   * Purpose: a scenario of the project (absent: its base scenario, web `features/scenarios/model.ts` `baseOf`: the
   * one the project's own drawings are, `DEFAULT_SCENARIO` when the project never made a scenario) and the run
   * chosen in Sim Lab as its source (web `ScenarioDef.source`), if any. A source that is not a run id is left out,
   * so the query never gets one.
   */
  private async scenarioSource(
    actor: ProjectActor,
    projectId: string,
    scenario?: string,
  ): Promise<{ base: string; source: string | null }> {
    const doc = (await this.projects.drawings(actor, projectId, "scenarios")).scenarios?.doc as
      { base?: unknown; list?: unknown } | undefined;
    const base = scenario ?? (typeof doc?.base === "string" && doc.base ? doc.base : DEFAULT_SCENARIO);
    const def = Array.isArray(doc?.list)
      ? (doc.list as ({ id?: unknown; source?: unknown } | null)[]).find((s) => s?.id === base)
      : undefined;
    const source = typeof def?.source === "string" && RUN_ID.test(def.source) ? def.source : null;
    return { base, source };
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
}
