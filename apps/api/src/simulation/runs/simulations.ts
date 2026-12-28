import { BadRequestException, NotFoundException } from "@nestjs/common";
import { AuditService, projectChain } from "../../audit/audit.service";
import { sql } from "kysely";
import { BUILD_INFO } from "../../config/build-info";
import { type Database } from "../../db/database";
import { type ProjectActor, ProjectsService } from "../../projects/projects.service";
import {
  type AgentVia,
  DEFAULT_SCENARIO,
  MAX_DEMAND_TILES,
  type NewSimulationRun,
  type RunDetail,
  type RunRecordInput,
  type RunTag,
  type StoredInput,
  agentNote,
  demandTiles,
  simulationTiles,
} from "./types";
import { type RunsNetworks } from "./networks";
import { type RunsRead } from "./read";
import { type RunsQueue } from "./queue";

/**
 * Starting simulations (RunsService): a simulation of the project's lines, with its scenario tag, its street
 * peaks and Ridership step, held to the open-run limits and queued.
 */
export class RunsSimulations {
  constructor(
    private readonly db: Database,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
    private readonly runQueue: RunsQueue,
    private readonly reads: RunsRead,
    private readonly networks: RunsNetworks,
  ) {}

  /**
   * Purpose: save a simulation and queue it, or load the street tiles of its street lines first when it runs the
   * street peaks. The run stores the rail network in `network` (`{ rail }`), its street tiles as a shared set
   * (`tiles_id`, `street-tiles.ts`) and the
   * rail lines and street lines in `lines` (`{ rail, road }`), for worker `runner.py` `_simulation`.
   * Output: the queued run. Side effects as `start`.
   */
  async startSimulation(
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
    const streets = scenario ? this.networks.roadNetwork(scenario) : null;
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
    const rail = input.network ? await this.networks.resolveNetwork(projectId, input.network) : null;
    const tag = input.tag ? await this.projectTag(actor, projectId, input.tag) : null;
    const record = await this.recordOf(projectId);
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
      record,
    };
    const id = await this.db.transaction().execute(async (tx) => {
      if (via) await this.runQueue.holdToLimit(tx, via);
      else await this.runQueue.holdUserToLimit(tx, actor.userId);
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
      await this.networks.loadStreets({
        runId: id,
        projectId,
        kind: "simulation",
        tiles,
        ...(demand?.gbfsUrl ? { gbfsUrl: demand.gbfsUrl } : {}),
        simulation: { roadTiles: roadTiles.length, ...(demand ? { bikesFor: zoneTiles } : {}) },
      });
    else await this.runQueue.enqueue(id);
    return this.reads.get(actor, projectId, id);
  }

  /**
   * Purpose: what goes into a simulation besides its settings, for its run record: the app's version, the version
   * and save time of each of the project's saved parts, and its preference values (only those the project changed
   * are kept in its preferences). Inputs: the project (the caller was let in already).
   */
  private async recordOf(projectId: string): Promise<RunRecordInput> {
    const rows = await this.db
      .selectFrom("project.drawing")
      .select([
        "kind",
        "version",
        "updated_at",
        sql<Record<string, unknown> | null>`case when kind = 'preferences' then doc -> 'values' end`.as(
          "values",
        ),
      ])
      .where("project_id", "=", projectId)
      .orderBy("kind")
      .execute();
    const prefs = rows.find((r) => r.kind === "preferences")?.values;
    return {
      app_version: BUILD_INFO.version,
      drawings: rows.map((r) => ({
        kind: r.kind,
        version: r.version,
        saved_at: r.updated_at ? new Date(r.updated_at).toISOString() : null,
      })),
      preferences: prefs && typeof prefs === "object" && !Array.isArray(prefs) ? prefs : null,
    };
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
   * Purpose: check that a road run's car matrix comes from a finished demand run of the same project (#286);
   * 404 when there is none, 400 when it has not finished.
   */
  async finishedDemandRun(projectId: string, runId: string): Promise<void> {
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
}
