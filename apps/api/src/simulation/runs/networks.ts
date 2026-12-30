import { gunzipSync, gzipSync } from "node:zlib";
import {
  BadRequestException,
  type Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { sql } from "kysely";
import { type Database } from "../../db/database";
import { type ProjectActor, ProjectsService } from "../../projects/projects.service";
import { GbfsClient, GbfsError } from "../../gateway/gbfs.client";
import { factKey, ProjectDataCache } from "../../projects/data-cache";
import { OverpassError } from "../../gateway/overpass.client";
import {
  type BikeAccess,
  StreetNetworkService,
  TILE_ZOOM,
} from "../../street-network/street-network.service";
import { JobQueue } from "../../jobs/job-queue";
import { MAX_ROAD_TILES, type RoadScenario, roadTiles, withHeights } from "../road";
import { TerrainService } from "../../terrain/terrain.service";
import { dropUnusedStreetTiles, keepStreetTiles, moveStreetTiles, streetsNotLoaded } from "../street-tiles";
import { type LineDesignParams } from "../line-design";

import { type RunsQueue } from "./queue";
import {
  EXAMPLE_NETWORK,
  type KeptGbfs,
  LOST_STREETS_SWEEP_MS,
  MAX_DEMAND_TILES,
  MAX_ROAD_NETWORK_CHARS,
  type NewDemandRun,
  type RoadNetworkSummary,
  type RunNetwork,
  STOPPED_RUNS_SWEEP_MS,
  STREET_TILES_QUEUE,
  type StoredInput,
  type StreetsJob,
  demandTiles,
  gzipList,
  iso,
  keptGbfs,
} from "./types";

/**
 * Streets and networks of saved runs (RunsService): the street tiles of demand, road and simulation runs, loaded in
 * this process or by the jobs process (the street tiles worker), and the networks runs are started with.
 */
export class RunsNetworks {
  /**
   * The street tile loading of each run that loads its streets in this process: the newest one alone goes on.
   * Pausing and resuming (or stopping and running again) while the tiles loaded started a second loading next to
   * the first, and both queued the run (code review 21 Dec, D4).
   */
  private readonly loading = new Map<string, object>();
  private sweep: ReturnType<typeof setInterval> | undefined;
  private tilesSweep: ReturnType<typeof setInterval> | undefined;
  private stoppedSweep: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly db: Database,
    private readonly projects: ProjectsService,
    private readonly streets: StreetNetworkService,
    private readonly gbfs: GbfsClient,
    private readonly runQueue: RunsQueue,
    private readonly log: Logger,
    // Absent when the API is assembled without the project's kept data (some tests): feeds are then read live only.
    private readonly kept?: ProjectDataCache,
    // Absent in some tests: road runs are then flat (the worker says so).
    private readonly terrain?: TerrainService,
    // Absent in some tests: street tiles then load in this process.
    private readonly jobs?: JobQueue,
  ) {}

  /** Purpose: stop the sweeps `workQueue`, `tidyStreetTiles` and `sweepStopped` started (RunsService.onModuleDestroy). */
  stop(): void {
    clearInterval(this.sweep);
    clearInterval(this.tilesSweep);
    clearInterval(this.stoppedSweep);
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
   * Purpose: what to store for a new road run before its streets are loaded: the scenario, and the street tiles
   * (OSM XML, as the street line tool loads them) along its lines, depot runs and depots that `prepareStreets`
   * loads next. 400 when the lines have no routes or the area takes more than `MAX_ROAD_TILES` tiles.
   */
  roadNetwork(scenario: RoadScenario): {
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
  demandNetwork(input: NewDemandRun): {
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
  async loadStreets(job: StreetsJob): Promise<void> {
    if (!this.jobs?.queued) {
      void this.prepareStreets(job.runId, job.projectId, job.kind, job.tiles, job.gbfsUrl, job.simulation);
      return;
    }
    try {
      await this.jobs.send(STREET_TILES_QUEUE, job, { singletonKey: job.runId });
    } catch (e) {
      this.log.warn(`${job.kind} run ${job.runId}: its street tiles could not be queued: ${String(e)}`);
      await this.runQueue
        .settle(job.runId, "failed", "the run could not be queued; try again in a moment")
        .catch(() => undefined);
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
    await this.runQueue
      .failLost()
      .catch((e: unknown) => this.log.warn(`looking for lost street loadings: ${String(e)}`));
    this.tidyStreetTiles();
    this.sweepStopped();
    this.sweep = setInterval(() => {
      void this.runQueue
        .failLost()
        .catch((e: unknown) => this.log.warn(`looking for lost street loadings: ${String(e)}`));
    }, LOST_STREETS_SWEEP_MS);
    this.sweep.unref?.();
    await this.jobs.work<StreetsJob>(STREET_TILES_QUEUE, (job) => this.fromQueue(job));
  }

  /**
   * Purpose: in the one process that keeps the runs tidy (the jobs process, else the API), settle the runs whose
   * worker stopped, at the start and every minute (`RunsQueue.settleStopped`). Started once per process.
   */
  sweepStopped(): void {
    if (this.stoppedSweep) return;
    const sweep = () =>
      void this.runQueue
        .settleStopped()
        .catch((e: unknown) => this.log.warn(`looking for runs whose worker stopped: ${String(e)}`));
    sweep();
    this.stoppedSweep = setInterval(sweep, STOPPED_RUNS_SWEEP_MS);
    this.stoppedSweep.unref?.();
  }

  /**
   * Purpose: in the one process that loads street tiles (the jobs process, else the API), move the tiles of runs
   * kept before 0061 out of their networks once, in the background, and remove every few minutes the street tile
   * sets no run points to any more (`street-tiles.ts`). Started once per process.
   */
  tidyStreetTiles(): void {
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

  /**
   * Purpose: load a queued job's street tiles, unless the run no longer waits for them: stopped, paused, deleted,
   * or loaded already (by an earlier try of the job, or an earlier job of a run paused and resumed meanwhile).
   */
  async fromQueue(job: StreetsJob): Promise<void> {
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
  async prepareStreets(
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
      let bikes: Awaited<ReturnType<RunsNetworks["demandBikes"]>> | undefined;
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
        await this.runQueue.settle(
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
      await this.runQueue.enqueue(id);
    } catch (e) {
      const reason =
        e instanceof OverpassError
          ? "OpenStreetMap streets are unavailable right now; run it again in a moment"
          : e instanceof ServiceUnavailableException
            ? "the run could not be queued; try again in a moment"
            : `the streets of the model area could not be loaded: ${e instanceof Error ? e.message : String(e)}`;
      this.log.warn(`${kind} run ${id}: ${reason}${failedTile ? ` (${failedTile})` : ""}`);
      // A loading replaced by a newer one leaves the run to it.
      if (mine()) await this.runQueue.settle(id, "failed", reason).catch(() => undefined);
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
  async demandBikes(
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
  async resolveNetwork(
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
  async designNetwork(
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
}
