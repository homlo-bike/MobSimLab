import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { noteProposed, refuseWhenProposing } from "../agents/agent-call";
import { proposeDraft } from "../agents/edits";
import { type Selectable, sql } from "kysely";
import { z } from "zod";
import {
  DATABASE,
  type Database,
  type DB,
  type PopulationConfidence,
  type PopulationLayerKind,
  type PopulationLayerSource,
} from "../db/database";
import {
  GHSL_EPOCHS,
  GHSL_RESOLUTION_M,
  GHSL_SOURCE,
  GhslClient,
  GhslError,
  type GhslResolution,
  nearestEpoch,
} from "../gateway/ghsl.client";
import { BACKGROUND_DEADLINE_MS, OverpassError } from "../gateway/overpass.client";
import {
  CELL_DEG,
  emptyGrid,
  WorldPopClient,
  type WorldPopEntry,
  WorldPopError,
} from "../gateway/worldpop.client";
import { AreaIndex, type AreaPolygon, polygonsKm2 } from "../projects/area-polygons";
import { CellCollector } from "./coarsen";
import { GeodataService } from "../geodata/geodata.service";
import { followPopulation, type HeldPolygon } from "./population-follow";
import { giveWay } from "../give-way";
import { type Bbox, type ProjectArea, projectArea } from "../projects/project-area";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";
import { dataLimits } from "../config/data-limits";
import type { AreaCountries } from "../projects/area-facts";
import { factKey, ProjectDataCache } from "../projects/data-cache";
import { JobQueue, type JobQueueSpec } from "../jobs/job-queue";
import { type Lattice, layerLattice } from "./lattice";
import { POPULATION_SOURCE, PopulationService } from "./population.service";
import { readGridInThread } from "./grid-thread";
import {
  type FeatureList,
  type ParsedUpload,
  parseCsvPoints,
  parseCsvZones,
  parseGeoJson,
  ringAreaM2,
  UploadError,
  type UploadMeta,
} from "./uploads";

/**
 * Population layers of a project (06-gis §3, FR-GIS-04): WorldPop and GHSL grids imported into PostGIS for the
 * project area, and the planners' own population files. Each layer records source, licence, confidence,
 * reference year, resolution and coverage. One layer can be primary; the noise map, the walk analysis and the
 * benefit tables then read it (PopulationService.gridFor). Any two layers can be compared as a difference
 * layer on a lattice. Imports run in the API process (a few seconds to minutes, mostly the download); a
 * restart marks unfinished imports as failed.
 */

/** Limits of imports and uploads, from the environment (`MOBSIMLAB_POPULATION_*`). */

/** The part of an agent's proposal that holds a population import it proposes (accepting it starts the import). */
export const POPULATION_IMPORT_PART = "population_import";
/** The proposal part of a population file an agent proposes to upload. */
export const POPULATION_UPLOAD_PART = "population_upload";
/** Largest population file an agent may propose, bytes: it waits in the database until the person decides. */
export const MAX_PROPOSED_UPLOAD_BYTES = 50 * 1024 * 1024;

export interface PopulationSettings {
  /** Largest uploaded file, bytes (default 200 MB; Administration → Data limits). */
  maxUploadBytes: number;
  /** Most features (cells with people, zones, points) one layer may hold (default 2,000,000). */
  maxFeatures: number;
  /** Largest project area a grid is imported for, km² (default 250,000, as for map data and elevation; Administration → Data limits). */
  maxAreaKm2: number;
}

/** Purpose: the limits in force: the environment's, with an Admin's upload size and area (config/data-limits.ts). */
export function populationSettings(env: NodeJS.ProcessEnv = process.env): PopulationSettings {
  const int = (v: string | undefined, dflt: number, max: number) =>
    z.coerce
      .number()
      .int()
      .min(1)
      .max(max)
      .parse(v || dflt);
  return {
    maxUploadBytes: dataLimits(env).populationUploadMb * 1024 * 1024,
    maxFeatures: int(env.MOBSIMLAB_POPULATION_MAX_FEATURES, 2_000_000, 20_000_000),
    maxAreaKm2: dataLimits(env).populationMaxAreaKm2,
  };
}

/** WorldPop R2025A years. */
export const WORLDPOP_YEARS = { first: 2015, last: 2030 } as const;

/** One population layer as the GIS tab shows it. */
export interface PopulationLayer {
  id: string;
  name: string;
  source: PopulationLayerSource;
  kind: PopulationLayerKind;
  status: "importing" | "ready" | "failed";
  error: string | null;
  progress: { step: string; receivedBytes?: number; totalBytes?: number | null } | null;
  licence: string;
  sourceUrl: string;
  citation: string;
  confidence: PopulationConfidence;
  referenceYear: number | null;
  resolutionM: number | null;
  coverage: Bbox | null;
  peopleTotal: number;
  featureCount: number;
  isPrimary: boolean;
  options: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/** What the GIS tab needs: the area, the layers and the choices an import offers. */
export interface PopulationOverview {
  area: ProjectArea | null;
  areaKm2: number | null;
  layers: PopulationLayer[];
  choices: {
    worldpopYears: { first: number; last: number };
    ghslEpochs: readonly number[];
    ghslResolutions: readonly GhslResolution[];
    maxUploadMb: number;
    maxAreaKm2: number;
    maxFeatures: number;
  };
}

/** What an import started for the project area (not by the planner in the GIS tab) says of itself. */
export interface AreaImportOrigin {
  /** The layer this import takes the place of once it is ready (it then becomes primary if that one was). */
  replaces?: string;
}

/**
 * Purpose: whether a layer is the WorldPop grid downloaded for the project area when the area was saved (or GHSL's
 * in its place, when WorldPop could not give it), and
 * not one the planner imported or uploaded. Layers from before imports recorded it count when they still have
 * the name and confidence such a download gives.
 */
export function isAreaWorldPop(
  l: Pick<PopulationLayer, "source" | "name" | "confidence" | "options">,
): boolean {
  // A WorldPop download that GHSL filled in its place keeps the year it was asked for.
  const filled = l.source === "ghsl" && typeof l.options.year === "number";
  if (l.source !== "worldpop" && !filled) return false;
  if (typeof l.options.auto === "boolean") return l.options.auto;
  return l.confidence === "medium" && l.name === `WorldPop ${String(l.options.year)}`;
}

/** Common details the planner gives an upload. */
export const layerDetails = z.strictObject({
  name: z.string().trim().min(1).max(200),
  licence: z.string().trim().max(500).default(""),
  sourceUrl: z.string().trim().max(2000).default(""),
  citation: z.string().trim().max(2000).default(""),
  confidence: z.enum(["high", "medium", "low"]),
  referenceYear: z.number().int().min(1800).max(2200).nullable(),
});
export type LayerDetails = z.infer<typeof layerDetails>;

/**
 * The map view `[west, south, east, north]` an import covers in a project without an area yet (one that follows its
 * drawing, with nothing drawn); ignored once the project has an area.
 */
const viewBox = z
  .tuple([
    z.number().min(-180).max(180),
    z.number().min(-85).max(85),
    z.number().min(-180).max(180),
    z.number().min(-85).max(85),
  ])
  .refine(([w, s, e, n]) => w < e && s < n, "view must be west,south,east,north")
  .optional();

/** The polygon id of a map view an import covers (`viewArea`). */
const VIEW_ID = "view";

/** Purpose: a map view as the area an import covers: one polygon, the box, at full detail; null without one. */
function viewArea(view: Bbox | undefined): ProjectArea | null {
  if (!view) return null;
  const [w, s, e, n] = view;
  const ring: [number, number][] = [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s],
  ];
  return { bbox: view, polygons: [{ id: VIEW_ID, name: "Map view", detail: "full", ring }] };
}

/** What an import asks for. */
export const importRequest = z.discriminatedUnion("source", [
  z.strictObject({
    source: z.literal("worldpop"),
    year: z.number().int().min(WORLDPOP_YEARS.first).max(WORLDPOP_YEARS.last).optional(),
    name: z.string().trim().min(1).max(200).optional(),
    confidence: z.enum(["high", "medium", "low"]).default("medium"),
  }),
  z.strictObject({
    source: z.literal("ghsl"),
    epoch: z
      .number()
      .int()
      .refine(
        (y) => (GHSL_EPOCHS as readonly number[]).includes(y),
        "GHSL epochs are 1975 to 2030 in steps of 5",
      )
      .optional(),
    resolution: z.enum(["3ss", "30ss"]).default("3ss"),
    name: z.string().trim().min(1).max(200).optional(),
    confidence: z.enum(["high", "medium", "low"]).default("medium"),
  }),
]);
/**
 * What the app's import asks for: `importRequest` and the map view for a project without an area yet. The agents'
 * tool keeps `importRequest` (phase 3.5 of the optional project area decides what agents give).
 */
export const viewImportRequest = z.discriminatedUnion("source", [
  importRequest.options[0].extend({ view: viewBox }),
  importRequest.options[1].extend({ view: viewBox }),
]);
export type ImportRequest = z.infer<typeof viewImportRequest>;

/** What the difference or layer view asks for. */
export const viewRequest = z.strictObject({
  layerId: z.uuid(),
  /** Shown as `layerId` minus this layer; null or absent shows the layer itself. */
  minusId: z.uuid().nullable().optional(),
  /** Cell size, metres (rounded to whole multiples of 3 arc seconds). */
  cellM: z.number().min(90).max(20_000).default(500),
});
export type ViewRequest = z.infer<typeof viewRequest>;

/**
 * How long after an import failed on an outage that passes (Overpass busy or slow) it is started again, ms: one
 * wait per try, so an import is tried at most four times. The first wait is past Overpass's usual pause for a slow
 * server (a few minutes).
 */
export const RETRY_AFTER_MS = [5 * 60_000, 15 * 60_000, 45 * 60_000];

/**
 * How many WorldPop or GHSL imports run at once on the instance. An import reads and sums millions of cells on the
 * API's own thread, so several at once left every page and agent waiting (Webtop, 23 Dec: an import over 65.8M
 * cells held the API for minutes). The others wait their turn, oldest first, with the step `waiting`.
 */
export const POPULATION_IMPORTS_AT_ONCE = 1;

/**
 * Purpose: whether an import failed on an outage that passes, so the same import may work later: no Overpass
 * server answered in time or one was busy (429, 502, 503, 504), or a download timed out. A query a server
 * rejected, a file that cannot be read and an area without a country are not.
 */
export function isTemporary(e: unknown): boolean {
  if (e instanceof OverpassError) return !e.rejected && [429, 502, 503, 504].includes(e.status);
  // WorldPop failed and GHSL in its place too, one of them on an outage that passes.
  if (e instanceof Error && (e as { temporary?: unknown }).temporary === true) return true;
  return (e instanceof WorldPopError || e instanceof GhslError) && e.status === 504;
}

/** One arc second of latitude, metres. */
const ARC_SECOND_M = 30.87;
/** Rows inserted per statement. */
const BATCH = 5_000;

type LayerRow = Omit<Selectable<DB["geo.population_layer"]>, "coverage"> & { coverage_box: string | null };

/** Purpose: the area of a box, km². */
export function boxAreaKm2(b: Bbox): number {
  return (
    ringAreaM2([
      [b[0], b[1]],
      [b[2], b[1]],
      [b[2], b[3]],
      [b[0], b[3]],
      [b[0], b[1]],
    ]) / 1e6
  );
}

/** Most lattice cells `latticePoints` reads at once (about 1,000 × 1,000). */
const MAX_FINE_CELLS = 1_000_000;

/**
 * Purpose: the people of a lattice over a box as weighted points. The lattice is read once at 3 arc seconds (a
 * whole multiple larger when the box would hold more than a million cells); when that gives more than `max`
 * cells with people, square blocks of cells are merged, each block's point at the people-weighted centre of its
 * cells, so a point stays where people live rather than at a block centre in a park or a river. Points are kept
 * inside the box (an edge cell's centre may lie just past it).
 * Inputs: the box, the most points, and the lattice at a cell size in degrees. Output: the size in metres of a
 * cell or block, and the points. Side effects: those of `latticeAt`.
 */
export async function latticePoints(
  bbox: Bbox,
  max: number,
  latticeAt: (d: number) => Promise<Lattice>,
): Promise<{ cellM: number; points: { lon: number; lat: number; weight: number }[] }> {
  const base = 3 / 3600;
  const cells = (Math.max(0, bbox[2] - bbox[0]) / base) * (Math.max(0, bbox[3] - bbox[1]) / base);
  const l = await latticeAt(base * Math.max(1, Math.ceil(Math.sqrt(cells / MAX_FINE_CELLS))));
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  for (let block = 1; ; block *= 2) {
    const bx = Math.ceil(l.nx / block);
    const sums = new Map<number, [number, number, number]>();
    for (let r = 0; r < l.ny; r++)
      for (let c = 0; c < l.nx; c++) {
        const people = l.people[r * l.nx + c]!;
        if (!(people > 0)) continue;
        const k = Math.floor(r / block) * bx + Math.floor(c / block);
        const s = sums.get(k) ?? [0, 0, 0];
        s[0] += people;
        s[1] += people * (l.x0 + (c + 0.5) * l.dx);
        s[2] += people * (l.y0 + (r + 0.5) * l.dy);
        sums.set(k, s);
      }
    if (sums.size <= max)
      return {
        cellM: Math.round(l.dx * block * 3600 * ARC_SECOND_M),
        points: [...sums.values()].map(([w, x, y]) => ({
          lon: clamp(x / w, bbox[0], bbox[2]),
          lat: clamp(y / w, bbox[1], bbox[3]),
          weight: w,
        })),
      };
  }
}

/**
 * The population imports' queue (ADR-0054): one import at a time in a jobs process. A job whose jobs process stopped
 * is taken again twice at most; an import may run for hours on a large area.
 */
export const POPULATION_QUEUE: JobQueueSpec = {
  name: "population-import",
  atOnce: POPULATION_IMPORTS_AT_ONCE,
  expireInSeconds: 6 * 3600,
  retryLimit: 2,
};

/** How often the jobs process looks for imports whose job ended without ending the import. */
const LOST_IMPORT_SWEEP_MS = 5 * 60_000;

/**
 * A population import on the queue. It names only its layer: the layer's options hold the area and choices, and
 * the layer stays the source of truth for status and progress. `tries` counts the tries after an outage that passes;
 * a later try (`tries` > 0) starts only if the layer is still failed.
 */
export interface PopulationJob {
  layerId: string;
  projectId: string;
  /** Who started it, for the audit record of the layer it takes the place of. */
  actor: ProjectActor;
  replaces?: string;
  tries: number;
}

/** Most points `primaryPoints` gives: the agent tools' own limit on demand points. */
export const MAX_DEMAND_POINTS = 20_000;

/** Purpose: the part of who started an import that its job keeps (plain values, stored as JSON). */
function jobActor(a: ProjectActor): ProjectActor {
  return {
    userId: a.userId,
    role: a.role,
    ipHash: a.ipHash,
    requestId: a.requestId,
    ...(a.agent ? { agent: { ...a.agent } } : {}),
  };
}

/** Purpose: a cell size in metres as degrees: whole multiples of 3 arc seconds, at least 3. */
export function cellDegrees(cellM: number): number {
  return (Math.max(1, Math.round(cellM / ARC_SECOND_M / 3)) * 3) / 3600;
}

@Injectable()
export class PopulationLayersService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("PopulationLayers");
  private readonly settings = populationSettings();
  /** Imports under way, so tests and shutdown can wait for them. */
  readonly running = new Set<Promise<void>>();
  /** Imports that failed on an outage that passes, waiting to be started again, by layer. */
  private readonly retries = new Map<string, NodeJS.Timeout>();
  /** The jobs process's look for lost imports (`workQueue`). */
  private readonly sweeps: NodeJS.Timeout[] = [];
  /** The waits before each new try (`RETRY_AFTER_MS`; shorter in tests). */
  private readonly retryAfterMs: readonly number[] = RETRY_AFTER_MS;
  /** Imports running now, and those waiting for a turn (`POPULATION_IMPORTS_AT_ONCE`), oldest first. */
  private importing = 0;
  private readonly waitingTurn: Array<() => void> = [];
  /** How many imports may run at once (`POPULATION_IMPORTS_AT_ONCE`; tests may change it). */
  importsAtOnce = POPULATION_IMPORTS_AT_ONCE;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
    private readonly population: PopulationService,
    private readonly worldpop: WorldPopClient,
    private readonly ghsl: GhslClient,
    @Optional() private readonly kept?: ProjectDataCache,
    @Optional() private readonly jobs?: JobQueue,
    @Optional() geodata?: GeodataService,
  ) {
    // The area WorldPop layers follow the project area with the map data (geodata/area-follow.ts).
    geodata?.followers.set("population", (projectId) => this.followArea(projectId));
  }

  /**
   * Imports run in this process do not survive a restart: mark those left unfinished as failed. Imports on the
   * queue do survive it (`workQueue`).
   */
  async onModuleInit(): Promise<void> {
    if (this.jobs?.queued) return;
    await this.db
      .updateTable("geo.population_layer")
      .set({
        status: "failed",
        error: "The server restarted during the import; import it again",
        progress: null,
      })
      .where("status", "=", "importing")
      .execute()
      .catch((e: unknown) => this.log.warn(`could not mark unfinished imports: ${String(e)}`));
  }

  /** Imports waiting to be tried again stay failed when the server stops. */
  onModuleDestroy(): void {
    for (const t of this.sweeps) clearInterval(t);
    for (const t of this.retries.values()) clearTimeout(t);
    this.retries.clear();
  }

  /** Purpose: the limits in use. */
  get limits(): PopulationSettings {
    return this.settings;
  }

  // -------------------------------------------------------------------------------------------------------
  // Reading

  /** Purpose: the project area, the layers and the import choices. Every member. */
  async overview(actor: ProjectActor, projectId: string): Promise<PopulationOverview> {
    await this.projects.access(actor, projectId, "read");
    const area = await projectArea(this.db, projectId);
    return {
      area,
      areaKm2: area ? Math.round(polygonsKm2(area.polygons) * 10) / 10 : null,
      layers: await this.list(projectId),
      choices: {
        worldpopYears: WORLDPOP_YEARS,
        ghslEpochs: GHSL_EPOCHS,
        ghslResolutions: ["3ss", "30ss"],
        maxUploadMb: Math.round(populationSettings().maxUploadBytes / 1024 / 1024),
        maxAreaKm2: populationSettings().maxAreaKm2,
        maxFeatures: this.settings.maxFeatures,
      },
    };
  }

  /** Purpose: check that the caller may read the project (404 otherwise). */
  async checkRead(actor: ProjectActor, projectId: string): Promise<void> {
    await this.projects.access(actor, projectId, "read");
  }

  /** Purpose: one layer of a project the caller may read. */
  async get(actor: ProjectActor, projectId: string, layerId: string): Promise<PopulationLayer> {
    await this.projects.access(actor, projectId, "read");
    return this.layer(projectId, layerId);
  }

  /** Purpose: the project's primary layer when it is ready, for the readers of PopulationService. */
  async primary(projectId: string): Promise<PopulationLayer | null> {
    const row = await this.rows(projectId)
      .where("is_primary", "=", true)
      .where("status", "=", "ready")
      .executeTakeFirst();
    return row ? this.view(row as LayerRow) : null;
  }

  /**
   * Purpose: the project's primary population layer as weighted points over a box, for the agents' walk analyses
   * (coverage, PTAL, the 15-minute city, stop suggestions), weighted by residents (`latticePoints`). The caller
   * checks that the person may read the project.
   * Output: the layer's name, the cell size in metres, the points, and whether the box reaches past the area the
   * layer covers (nobody is counted there); null when the project has no ready primary layer.
   * Side effects: reads the layer's features in the box.
   */
  async primaryPoints(
    projectId: string,
    bbox: Bbox,
    max = MAX_DEMAND_POINTS,
  ): Promise<{
    name: string;
    cellM: number;
    points: { lon: number; lat: number; weight: number }[];
    partial: boolean;
  } | null> {
    const layer = await this.primary(projectId);
    if (!layer) return null;
    const r = await latticePoints(bbox, max, (d) => layerLattice(this.db, layer.id, bbox, d));
    const c = layer.coverage;
    const partial = !!c && (bbox[0] < c[0] || bbox[1] < c[1] || bbox[2] > c[2] || bbox[3] > c[3]);
    return { name: layer.name, ...r, partial };
  }

  /**
   * Purpose: a layer, or a layer minus another (the difference layer), on a lattice over the project area.
   * Output: the lattice (people per cell, rounded to hundredths) and both layers' totals in the area.
   */
  async lattice(
    actor: ProjectActor,
    projectId: string,
    req: ViewRequest,
  ): Promise<{ grid: Omit<Lattice, "people"> & { values: number[] }; cellM: number; bbox: Bbox }> {
    await this.projects.access(actor, projectId, "read");
    const layer = await this.layer(projectId, req.layerId);
    const minus = req.minusId ? await this.layer(projectId, req.minusId) : null;
    for (const l of [layer, minus])
      if (l && l.status !== "ready") throw new BadRequestException(`The layer "${l.name}" is not ready`);
    const area = await projectArea(this.db, projectId);
    const bbox = area?.bbox ?? layer.coverage;
    if (!bbox)
      throw new BadRequestException("Draw the project area first (Project preferences, Project area)");
    const d = cellDegrees(req.cellM);
    let a: Lattice;
    let b: Lattice | null = null;
    try {
      a = await layerLattice(this.db, layer.id, bbox, d);
      if (minus) b = await layerLattice(this.db, minus.id, bbox, d);
    } catch (e) {
      if (e instanceof RangeError) throw new BadRequestException(e.message);
      throw e;
    }
    const values = Array.from(a.people, (v, i) => Math.round((v - (b ? b.people[i]! : 0)) * 100) / 100);
    const grid = { x0: a.x0, y0: a.y0, dx: a.dx, dy: a.dy, nx: a.nx, ny: a.ny };
    return { grid: { ...grid, values }, cellM: Math.round(d * 3600 * ARC_SECOND_M), bbox };
  }

  // -------------------------------------------------------------------------------------------------------
  // Changes (Owners and Editors)

  /**
   * Purpose: put an agent's population import into its open proposal for the project, for the person who
   * connected it to start by accepting the proposal (agents that propose their changes, O89). The request is kept
   * as the proposal's "population_import" part; a later one from the same agent takes its place.
   * Output: the proposal and the part's version. Side effects: audit `project.population_import_proposed`.
   */
  async proposeImport(
    actor: ProjectActor,
    projectId: string,
    req: ImportRequest,
  ): Promise<{ proposalId: string; version: number }> {
    const agent = actor.agent;
    if (!agent) throw new BadRequestException("Only an agent proposes an import");
    await this.projects.access(actor, projectId, "edit");
    if (!(await projectArea(this.db, projectId)))
      throw new BadRequestException(
        "Draw the project area first (Project preferences, Project area): the import covers it",
      );
    const r = await this.db.transaction().execute(async (tx) => {
      const part = await tx
        .selectFrom("agent.proposal_part as pp")
        .innerJoin("agent.proposal as p", "p.id", "pp.proposal_id")
        .select("pp.version")
        .where("p.connection_id", "=", agent.connectionId)
        .where("p.project_id", "=", projectId)
        .where("p.status", "=", "open")
        .where("pp.kind", "=", POPULATION_IMPORT_PART)
        .executeTakeFirst();
      const got = await proposeDraft(tx, {
        connectionId: agent.connectionId,
        userId: actor.userId,
        clientName: agent.client,
        projectId,
        kind: POPULATION_IMPORT_PART,
        tool: agent.tool,
        doc: { request: req },
        baseVersion: part?.version ?? null,
        saved: null,
      });
      if (got === "conflict")
        throw new ConflictException("The proposal changed meanwhile; propose the import again");
      await this.projects.logProject(
        actor,
        projectId,
        "project.population_import_proposed",
        null,
        { proposal: got.proposalId, ...req },
        tx,
      );
      return got;
    });
    noteProposed({
      projectId,
      kind: POPULATION_IMPORT_PART,
      proposalId: r.proposalId,
      version: r.version,
      liveVersion: null,
    });
    return r;
  }

  /**
   * Purpose: import WorldPop or GHSL for the project area into a new layer. Output: the layer, `importing`;
   * the import goes on in the background and the layer turns `ready` or `failed`. `origin` is given when the
   * import follows the project area (saving the area): the layer is marked as such, and may take the place of
   * an earlier one once it is ready (a failed import leaves the earlier layer as it is).
   */
  async startImport(
    actor: ProjectActor,
    projectId: string,
    req: ImportRequest,
    origin?: AreaImportOrigin,
  ): Promise<PopulationLayer> {
    await this.projects.access(actor, projectId, "edit");
    refuseWhenProposing(projectId);
    // Without an area yet (it follows the drawing, and nothing is drawn), the map view the planner looks at.
    const area = (await projectArea(this.db, projectId)) ?? viewArea(req.view);
    if (!area)
      throw new BadRequestException(
        "Draw the project area first (Project preferences, Project area): the import covers it",
      );
    const inView = area.polygons[0]?.id === VIEW_ID;
    const km2 = polygonsKm2(area.polygons);
    if (km2 > populationSettings().maxAreaKm2)
      throw new BadRequestException(
        `The ${inView ? "map view" : "project area"} is ${Math.round(km2).toLocaleString("en")} km², above the ${populationSettings().maxAreaKm2.toLocaleString("en")} km² an import may cover; ${inView ? "zoom in" : "make the project area smaller"} or ask the administrator to raise MOBSIMLAB_POPULATION_MAX_AREA_KM2`,
      );
    const year = new Date().getUTCFullYear();
    const isWp = req.source === "worldpop";
    const refYear = isWp ? (req.year ?? year) : (req.epoch ?? nearestEpoch(year));
    const res = isWp ? null : req.resolution;
    const name =
      req.name ?? (isWp ? `WorldPop ${refYear}` : `GHSL ${refYear}, ${res === "3ss" ? "100 m" : "1 km"}`);
    // The polygons the import holds, for whether it still fits the area later and for trying it again; whether it
    // followed the area, and the layer it takes the place of.
    const held = {
      bbox: area.bbox,
      polygons: area.polygons.map((p) => ({ ring: p.ring, detail: p.detail })),
      auto: !!origin,
      ...(origin?.replaces ? { replaces: origin.replaces } : {}),
    };
    const options = isWp ? { year: refYear, ...held } : { epoch: refYear, resolution: res, ...held };
    const id = await this.db.transaction().execute(async (tx) => {
      const row = await tx
        .insertInto("geo.population_layer")
        .values({
          project_id: projectId,
          name,
          source: req.source,
          kind: "grid",
          status: "importing",
          progress: JSON.stringify({ step: "starting" }),
          licence: isWp ? POPULATION_SOURCE.licence : GHSL_SOURCE.licence,
          source_url: isWp ? POPULATION_SOURCE.url : GHSL_SOURCE.url,
          citation: isWp ? "" : GHSL_SOURCE.citation,
          confidence: req.confidence,
          reference_year: refYear,
          resolution_m: isWp ? 100 : GHSL_RESOLUTION_M[res!],
          options: JSON.stringify(options),
          created_by: actor.userId,
          updated_at: new Date(),
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await sql`UPDATE geo.population_layer SET coverage = ST_MakeEnvelope(${area.bbox[0]}, ${area.bbox[1]}, ${area.bbox[2]}, ${area.bbox[3]}, 4326) WHERE id = ${row.id}`.execute(
        tx,
      );
      await this.projects.logProject(
        actor,
        projectId,
        "project.population_imported",
        null,
        // The polygons' count, not their corners: the audit record says what was imported, the layer keeps where.
        { layer: row.id, ...options, polygons: options.polygons.length, source: req.source },
        tx,
      );
      return row.id;
    });
    // Read the layer before the import starts: with a fast source it may be ready before a later read.
    const started = await this.layer(projectId, id);
    this.launch(
      actor,
      projectId,
      id,
      () =>
        isWp
          ? this.importWorldPop(id, projectId, area.bbox, area.polygons, refYear)
          : this.importGhsl(id, area.bbox, area.polygons, refYear, res!),
      origin,
    );
    return started;
  }

  /**
   * Purpose: start a failed WorldPop or GHSL import again, for the area and choices it was started with. Output:
   * the layer, `importing`. 400 when the layer did not fail or is not an import.
   */
  async retry(actor: ProjectActor, projectId: string, layerId: string): Promise<PopulationLayer> {
    await this.projects.access(actor, projectId, "edit");
    refuseWhenProposing(projectId);
    const l = await this.layer(projectId, layerId);
    const run = this.rerun(projectId, l);
    if (l.status !== "failed" || !run)
      throw new BadRequestException("Only a failed WorldPop or GHSL import can be started again");
    if (!(await this.reopen(layerId)))
      throw new ConflictException("The layer changed meanwhile; look at it again");
    await this.projects.logProject(
      actor,
      projectId,
      "project.population_imported",
      null,
      { layer: layerId, source: l.source, again: true },
      this.db,
    );
    const started = await this.layer(projectId, layerId);
    const replaces = l.options.replaces;
    this.launch(actor, projectId, layerId, run, typeof replaces === "string" ? { replaces } : undefined);
    return started;
  }

  /**
   * Purpose: run a layer's import in the background. The layer turns `ready`, or `failed` with the reason; when
   * it failed on an outage that passes (Overpass busy), it is started again after a wait, a few times at most.
   * `origin` names the layer it takes the place of once it is ready (an import that followed the project area).
   */
  private launch(
    actor: ProjectActor,
    projectId: string,
    id: string,
    run: () => Promise<void>,
    origin?: AreaImportOrigin,
    tries = 0,
  ): void {
    const pending = this.retries.get(id);
    if (pending) clearTimeout(pending);
    this.retries.delete(id);
    const job = (
      this.jobs?.queued
        ? this.toQueue({ layerId: id, projectId, actor: jobActor(actor), replaces: origin?.replaces, tries })
        : this.runImport(actor, projectId, id, run, origin, tries, (wait) => {
            // Failed meanwhile so the page says so; started again once Overpass's pause for a slow server is over.
            const timer = setTimeout(() => {
              this.retries.delete(id);
              this.reopen(id)
                .then((again) => again && this.launch(actor, projectId, id, run, origin, tries + 1))
                .catch((err: unknown) =>
                  this.log.warn(`population import ${id} was not started again: ${String(err)}`),
                );
            }, wait);
            timer.unref();
            this.retries.set(id, timer);
          })
    )
      .catch((e: unknown) =>
        this.log.warn(`population import ${id} could not be marked failed: ${String(e)}`),
      )
      .finally(() => this.running.delete(job));
    this.running.add(job);
  }

  /**
   * Purpose: run one try of a layer's import once it has a turn, then let it take the place of the layer it
   * replaces. On a failure the layer turns `failed` with the reason; on an outage that passes, `later` is given the
   * wait before the next try (a few tries at most).
   */
  private async runImport(
    actor: ProjectActor,
    projectId: string,
    id: string,
    run: () => Promise<void>,
    origin: AreaImportOrigin | undefined,
    tries: number,
    later: (waitMs: number) => unknown,
  ): Promise<void> {
    try {
      const ran = await this.inTurn(id, run);
      if (!ran || !origin?.replaces) return;
      // The new layer is ready whether or not the earlier one could be taken away.
      await this.replace(actor, projectId, origin.replaces, id).catch((e: unknown) =>
        this.log.warn(`population layer ${origin.replaces} was not replaced by ${id}: ${String(e)}`),
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const wait = isTemporary(e) ? this.retryAfterMs[tries] : undefined;
      this.log.warn(
        `population import ${id} failed: ${msg}` +
          (wait === undefined ? "" : `; trying again in ${Math.round(wait / 1000)} s (try ${tries + 2})`),
      );
      await this.failed(id, msg);
      if (wait !== undefined) await later(wait);
    }
  }

  /** Purpose: mark a layer's import failed with the reason, without the cells it had stored. */
  private async failed(id: string, msg: string): Promise<void> {
    await this.db.deleteFrom("geo.population_feature").where("layer_id", "=", id).execute();
    await this.db
      .updateTable("geo.population_layer")
      .set({ status: "failed", error: msg.slice(0, 2000), progress: null, updated_at: new Date() })
      .where("id", "=", id)
      .execute();
  }

  /**
   * Purpose: put a layer's import on the queue for the jobs process (ADR-0054), first taking back a later try that
   * waits for it (the person started it again now). The layer turns `failed` when the queue cannot be reached.
   */
  private async toQueue(job: PopulationJob, startAfterMs = 0): Promise<void> {
    const queue = this.jobs!;
    try {
      if (!startAfterMs) await queue.dropWaiting(POPULATION_QUEUE, job.layerId);
      await queue.send(POPULATION_QUEUE, job, {
        singletonKey: job.layerId,
        ...(startAfterMs ? { startAfterSeconds: Math.ceil(startAfterMs / 1000) } : {}),
      });
    } catch (e) {
      this.log.warn(`population import ${job.layerId} could not be queued: ${String(e)}`);
      if (!startAfterMs) await this.failed(job.layerId, "The import could not be started; start it again");
    }
  }

  /**
   * Purpose: in the jobs process (`src/jobs.ts`), take the population imports from their queue and run them, one
   * at a time. Imports left `importing` with no job on the queue are marked failed (`failLost`) first and every
   * few minutes after.
   */
  async workQueue(): Promise<void> {
    const queue = this.jobs;
    if (!queue?.queued) throw new Error("population imports are not on the queue (MOBSIMLAB_JOBS=queue)");
    await this.failLost(queue);
    // A job that ran out of tries (its jobs process stopped each time) leaves its layer importing: look again often.
    const sweep = setInterval(
      () =>
        void this.failLost(queue).catch((e: unknown) =>
          this.log.warn(`could not look for lost population imports: ${String(e)}`),
        ),
      LOST_IMPORT_SWEEP_MS,
    );
    sweep.unref();
    this.sweeps.push(sweep);
    await queue.work<PopulationJob>(POPULATION_QUEUE, (job, { again }) => this.fromQueue(job, again));
  }

  /**
   * Purpose: mark failed the imports left `importing` with no job waiting, waiting for another try or running on the
   * queue: started by an API that ran them itself and stopped, or whose job ran out of tries. Layers changed in the
   * last minute are left alone: the API may not have queued their job yet.
   */
  private async failLost(queue: JobQueue): Promise<void> {
    const stale = await this.db
      .selectFrom("geo.population_layer")
      .select("id")
      .where("status", "=", "importing")
      .where("updated_at", "<", new Date(Date.now() - 60_000))
      .execute();
    for (const { id } of stale)
      if (!(await queue.pending(POPULATION_QUEUE, id)))
        await this.db
          .updateTable("geo.population_layer")
          .set({
            status: "failed",
            error: "The import stopped before it ended; import it again",
            progress: null,
          })
          .where("id", "=", id)
          .where("status", "=", "importing")
          .execute();
  }

  /**
   * Purpose: run one population import from the queue. A later try starts only if the layer is still failed (the
   * person may have started it again or deleted it meanwhile); a job taken again after its process stopped goes on
   * while the layer is still importing.
   */
  private async fromQueue(job: PopulationJob, again: number): Promise<void> {
    const { layerId: id, projectId, actor, tries } = job;
    if (tries > 0 && again === 0 && !(await this.reopen(id))) return;
    const l = await this.layer(projectId, id).catch(() => null);
    const run = l && this.rerun(projectId, l);
    if (!run) return;
    const origin = job.replaces ? { replaces: job.replaces } : undefined;
    await this.runImport(actor, projectId, id, run, origin, tries, (wait) =>
      this.toQueue({ ...job, tries: tries + 1 }, wait),
    );
  }

  /**
   * Purpose: run a layer's import once it has a turn (`POPULATION_IMPORTS_AT_ONCE`). While it waits the layer shows
   * the step `waiting`; a layer deleted meanwhile is left alone. Output: whether the import ran.
   */
  private async inTurn(id: string, run: () => Promise<void>): Promise<boolean> {
    // The place in line is taken before anything is awaited: an import that ends while this one notes that it waits
    // must find it in line, or its turn would never come.
    if (this.importing < this.importsAtOnce) this.importing++;
    else {
      const turn = new Promise<void>((go) => this.waitingTurn.push(go));
      await this.progress(id, { step: "waiting" }).catch(() => undefined);
      await turn;
    }
    try {
      const still = await this.db
        .selectFrom("geo.population_layer")
        .select("status")
        .where("id", "=", id)
        .executeTakeFirst();
      if (still?.status !== "importing") return false;
      // Cells an earlier try stored before it stopped (a jobs process that ended mid-import) would clash.
      await this.db.deleteFrom("geo.population_feature").where("layer_id", "=", id).execute();
      await run();
      return true;
    } finally {
      const next = this.waitingTurn.shift();
      if (next) next();
      else this.importing--;
    }
  }

  /**
   * Purpose: turn a failed layer back to importing, unless someone deleted it or started it again meanwhile.
   * Output: whether it did.
   */
  private async reopen(id: string): Promise<boolean> {
    const r = await this.db
      .updateTable("geo.population_layer")
      .set({
        status: "importing",
        error: null,
        progress: JSON.stringify({ step: "starting" }),
        updated_at: new Date(),
      })
      .where("id", "=", id)
      .where("status", "=", "failed")
      .executeTakeFirst();
    return Number(r.numUpdatedRows) > 0;
  }

  /**
   * Purpose: the import that fills a layer again, from the area and choices its options hold; null for a layer
   * that is not a WorldPop or GHSL import (an upload), or one from before imports kept their area.
   */
  private rerun(projectId: string, l: PopulationLayer): (() => Promise<void>) | null {
    const o = l.options as {
      bbox?: Bbox;
      polygons?: { ring: AreaPolygon["ring"]; detail?: AreaPolygon["detail"] }[];
      year?: number;
      epoch?: number;
      resolution?: GhslResolution;
    };
    if (!o.bbox || !o.polygons?.length) return null;
    const bbox = o.bbox;
    // Layers from before imports kept each polygon's detail are imported again in full detail.
    const polygons: AreaPolygon[] = o.polygons.map((p, i) => ({
      id: `a${i}`,
      name: "",
      detail: p.detail ?? "full",
      ring: p.ring,
    }));
    if (l.source === "worldpop" && typeof o.year === "number") {
      const year = o.year;
      return () => this.importWorldPop(l.id, projectId, bbox, polygons, year);
    }
    if (l.source === "ghsl" && typeof o.epoch === "number" && o.resolution) {
      const { epoch, resolution } = o;
      return () => this.importGhsl(l.id, bbox, polygons, epoch, resolution);
    }
    return null;
  }

  /**
   * Purpose: store a planner's population file as a new layer.
   * Inputs: the details, the file's format options and its bytes. Output: the ready layer. 400 with a message
   * the planner can act on when the file cannot be used.
   */
  async upload(
    actor: ProjectActor,
    projectId: string,
    details: LayerDetails,
    meta: UploadMeta,
    bytes: Buffer,
  ): Promise<PopulationLayer> {
    await this.projects.access(actor, projectId, "edit");
    refuseWhenProposing(projectId);
    const { parsed, join } = await this.parseUpload(actor, projectId, meta, bytes);
    const options: Record<string, unknown> = { ...meta, fileBytes: bytes.length };
    delete options.crs;
    if (meta.format !== "csv" || meta.mode === "points") if (meta.crs) options.crs = meta.crs.slice(0, 2000);
    const made = await this.db.transaction().execute(async (tx) => {
      const row = await tx
        .insertInto("geo.population_layer")
        .values({
          project_id: projectId,
          name: details.name,
          source: "upload",
          kind: join ? "zones" : parsed!.kind,
          status: "ready",
          licence: details.licence,
          source_url: details.sourceUrl,
          citation: details.citation,
          confidence: details.confidence,
          reference_year: details.referenceYear,
          resolution_m: parsed?.resolutionM ?? null,
          options: JSON.stringify(options),
          created_by: actor.userId,
          updated_at: new Date(),
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      let notes = parsed?.notes ?? [];
      if (parsed) await this.insertFeatures(tx, row.id, parsed.features);
      else if (join) {
        const ids = [...join.values.keys()];
        const people = ids.map((k) => join.values.get(k)!);
        const { rows } = await sql<{ matched: number }>`
          WITH v AS (SELECT * FROM unnest(${ids}::text[], ${people}::float8[]) AS t(zone_id, people)),
          ins AS (
            INSERT INTO geo.population_feature (layer_id, n, zone_id, people, geom)
            SELECT ${row.id}, row_number() OVER (ORDER BY f.n), f.zone_id, v.people, f.geom
            FROM geo.population_feature f JOIN v ON v.zone_id = f.zone_id
            WHERE f.layer_id = ${join.zones.id}
            RETURNING 1)
          SELECT count(*)::int AS matched FROM ins`.execute(tx);
        const matched = rows[0]?.matched ?? 0;
        if (!matched)
          throw new BadRequestException(`No zone id of the CSV matches a zone of "${join.zones.name}"`);
        notes = [];
        const unmatched = ids.length - matched;
        if (unmatched > 0) notes.push(`${unmatched} zone ids of the CSV match no zone and were left out.`);
        if (join.skipped) notes.push(`${join.skipped} rows without a zone id or people were left out.`);
      }
      await this.finish(tx, row.id, null, notes);
      await this.projects.logProject(
        actor,
        projectId,
        "project.population_uploaded",
        null,
        { layer: row.id, format: meta.format, bytes: bytes.length },
        tx,
      );
      return this.layer(projectId, row.id, tx);
    });
    this.analyseFeatures();
    return made;
  }

  /**
   * Purpose: read an upload's file as the upload stores it. Output: the parsed features, or the zone values to
   * join. 400 with a message the planner can act on when the file cannot be used.
   */
  private async parseUpload(
    actor: ProjectActor,
    projectId: string,
    meta: UploadMeta,
    bytes: Buffer,
  ): Promise<{
    parsed: ParsedUpload | null;
    join: { values: Map<string, number>; skipped: number; zones: PopulationLayer } | null;
  }> {
    if (bytes.length > populationSettings().maxUploadBytes)
      throw new BadRequestException(
        `The file is larger than ${Math.round(populationSettings().maxUploadBytes / 1024 / 1024)} MB`,
      );
    if (!bytes.length) throw new BadRequestException("The file is empty");
    const limits = { maxFeatures: this.settings.maxFeatures };
    const area = await projectArea(this.db, projectId);
    try {
      if (meta.format === "geotiff")
        return {
          parsed: await readGridInThread(actor.userId, bytes, meta, area?.bbox ?? null, limits),
          join: null,
        };
      if (meta.format === "geojson") return { parsed: parseGeoJson(bytes, meta, limits), join: null };
      if (meta.mode === "points") return { parsed: parseCsvPoints(bytes, meta, limits), join: null };
      const zones = await this.layer(projectId, meta.zonesLayerId);
      if (zones.kind !== "zones" || zones.status !== "ready")
        throw new UploadError("Values per zone are joined to a ready zone layer (GeoJSON) of this project");
      return { parsed: null, join: { ...parseCsvZones(bytes, meta, limits), zones } };
    } catch (e) {
      if (e instanceof UploadError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /**
   * Purpose: an agent that proposes its changes proposes a population file (plan for bug O89): the file is read
   * now, so a file that cannot be used is refused at once, and kept with the proposal; accepting it uploads it as
   * the person's own. Output: the proposal and its version.
   */
  async proposeUpload(
    actor: ProjectActor,
    projectId: string,
    details: LayerDetails,
    meta: UploadMeta,
    bytes: Buffer,
    fileName: string,
  ): Promise<{ proposalId: string; version: number }> {
    const agent = actor.agent;
    if (!agent) throw new BadRequestException("Only an agent proposes an upload");
    await this.projects.access(actor, projectId, "edit");
    if (bytes.length > MAX_PROPOSED_UPLOAD_BYTES)
      throw new BadRequestException(
        `A proposed file may be at most ${MAX_PROPOSED_UPLOAD_BYTES / 1024 / 1024} MB; ask the person to upload it`,
      );
    await this.parseUpload(actor, projectId, meta, bytes);
    const r = await this.db.transaction().execute(async (tx) => {
      const part = await tx
        .selectFrom("agent.proposal_part as pp")
        .innerJoin("agent.proposal as p", "p.id", "pp.proposal_id")
        .select("pp.version")
        .where("p.connection_id", "=", agent.connectionId)
        .where("p.project_id", "=", projectId)
        .where("p.status", "=", "open")
        .where("pp.kind", "=", POPULATION_UPLOAD_PART)
        .executeTakeFirst();
      const got = await proposeDraft(tx, {
        connectionId: agent.connectionId,
        userId: actor.userId,
        clientName: agent.client,
        projectId,
        kind: POPULATION_UPLOAD_PART,
        tool: agent.tool,
        doc: { file: fileName, bytes: bytes.length, details, format: meta },
        baseVersion: part?.version ?? null,
        saved: null,
      });
      if (got === "conflict")
        throw new ConflictException("The proposal changed meanwhile; propose the upload again");
      await tx
        .updateTable("agent.proposal_part")
        .set({ file: bytes })
        .where("proposal_id", "=", got.proposalId)
        .where("kind", "=", POPULATION_UPLOAD_PART)
        .execute();
      await this.projects.logProject(
        actor,
        projectId,
        "project.population_upload_proposed",
        null,
        { proposal: got.proposalId, file: fileName, format: meta.format, bytes: bytes.length },
        tx,
      );
      return got;
    });
    noteProposed({
      projectId,
      kind: POPULATION_UPLOAD_PART,
      proposalId: r.proposalId,
      version: r.version,
      liveVersion: null,
    });
    return r;
  }

  /** Purpose: change a layer's details (name, licence, citation, confidence, reference year). */
  async update(
    actor: ProjectActor,
    projectId: string,
    layerId: string,
    patch: Partial<LayerDetails>,
  ): Promise<PopulationLayer> {
    return this.db.transaction().execute(async (tx) => {
      await this.projects.access(actor, projectId, "edit", tx, true);
      const before = await this.layer(projectId, layerId, tx);
      await tx
        .updateTable("geo.population_layer")
        .set({
          ...(patch.name !== undefined && { name: patch.name }),
          ...(patch.licence !== undefined && { licence: patch.licence }),
          ...(patch.sourceUrl !== undefined && { source_url: patch.sourceUrl }),
          ...(patch.citation !== undefined && { citation: patch.citation }),
          ...(patch.confidence !== undefined && { confidence: patch.confidence }),
          ...(patch.referenceYear !== undefined && { reference_year: patch.referenceYear }),
          updated_at: new Date(),
        })
        .where("id", "=", layerId)
        .execute();
      await this.projects.logProject(
        actor,
        projectId,
        "project.population_layer_changed",
        {
          layer: layerId,
          name: before.name,
          confidence: before.confidence,
          referenceYear: before.referenceYear,
        },
        { layer: layerId, ...patch },
        tx,
      );
      return this.layer(projectId, layerId, tx);
    });
  }

  /** Purpose: choose the primary layer, or none (WorldPop's live grid). Output: the layers. */
  async setPrimary(
    actor: ProjectActor,
    projectId: string,
    layerId: string | null,
  ): Promise<PopulationLayer[]> {
    return this.db.transaction().execute(async (tx) => {
      await this.projects.access(actor, projectId, "edit", tx, true);
      const before = await this.rows(projectId, tx)
        .where("is_primary", "=", true)
        .select("id")
        .executeTakeFirst();
      if (layerId) {
        const l = await this.layer(projectId, layerId, tx);
        if (l.status !== "ready") throw new BadRequestException("Only a ready layer can be primary");
      }
      await tx
        .updateTable("geo.population_layer")
        .set({ is_primary: false })
        .where("project_id", "=", projectId)
        .where("is_primary", "=", true)
        .execute();
      if (layerId)
        await tx
          .updateTable("geo.population_layer")
          .set({ is_primary: true, updated_at: new Date() })
          .where("id", "=", layerId)
          .execute();
      await this.projects.logProject(
        actor,
        projectId,
        "project.population_primary_changed",
        { layer: before?.id ?? null },
        { layer: layerId },
        tx,
      );
      return this.list(projectId, tx);
    });
  }

  /** Purpose: delete a layer and its features. */
  async remove(actor: ProjectActor, projectId: string, layerId: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await this.projects.access(actor, projectId, "edit", tx, true);
      const l = await this.layer(projectId, layerId, tx);
      await tx.deleteFrom("geo.population_layer").where("id", "=", layerId).execute();
      await this.projects.logProject(
        actor,
        projectId,
        "project.population_layer_deleted",
        { layer: layerId, name: l.name, source: l.source },
        null,
        tx,
      );
    });
  }

  /**
   * Purpose: a ready layer takes the place of an earlier one of the project: it becomes the primary layer if
   * the earlier one was, and the earlier one is deleted with its features. Nothing happens when either is gone
   * or the new one is not ready.
   */
  private async replace(
    actor: ProjectActor,
    projectId: string,
    earlierId: string,
    byId: string,
  ): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const rows = await tx
        .selectFrom("geo.population_layer")
        .select(["id", "name", "source", "status", "is_primary"])
        .where("project_id", "=", projectId)
        .where("id", "in", [earlierId, byId])
        .forUpdate()
        .execute();
      const earlier = rows.find((r) => r.id === earlierId);
      const by = rows.find((r) => r.id === byId);
      if (!earlier || by?.status !== "ready") return;
      await tx.deleteFrom("geo.population_layer").where("id", "=", earlierId).execute();
      if (earlier.is_primary)
        await tx
          .updateTable("geo.population_layer")
          .set({ is_primary: true, updated_at: new Date() })
          .where("id", "=", byId)
          .execute();
      await this.projects.logProject(
        actor,
        projectId,
        "project.population_layer_deleted",
        { layer: earlierId, name: earlier.name, source: earlier.source },
        { replacedBy: byId },
        tx,
      );
    });
  }

  // -------------------------------------------------------------------------------------------------------
  // Imports

  private async progress(id: string, p: Record<string, unknown>): Promise<void> {
    await this.db
      .updateTable("geo.population_layer")
      .set({ progress: JSON.stringify(p), updated_at: new Date() })
      .where("id", "=", id)
      .where("status", "=", "importing")
      .execute();
  }

  /** Purpose: run `wait` while copying a download's progress to the layer every two seconds. */
  private async withProgress<T>(
    id: string,
    step: string,
    read: () => { receivedBytes: number; totalBytes: number | null } | null,
    wait: Promise<T>,
  ): Promise<T> {
    // `wait` is under way already: one that fails while the step is written is still handled (awaited below),
    // not left as an unhandled rejection (a GHSL download that could not make its folder).
    wait.catch(() => undefined);
    await this.progress(id, { step });
    const timer = setInterval(() => {
      const p = read();
      if (p) this.progress(id, { step, ...p }).catch(() => undefined);
    }, 2_000);
    try {
      return await wait;
    } finally {
      clearInterval(timer);
    }
  }

  /** Purpose: WorldPop cells whose centre lies in the polygons, from the grid over their box. */
  private async importWorldPop(
    id: string,
    projectId: string,
    bbox: Bbox,
    polygons: readonly AreaPolygon[],
    year: number,
  ): Promise<void> {
    const inside = new AreaIndex(polygons);
    let entries: WorldPopEntry[];
    let files: Awaited<ReturnType<WorldPopClient["file"]>>[];
    try {
      await this.progress(id, { step: "countries" });
      const codes = await this.countriesFor(projectId, bbox);
      if (!codes.length) throw new Error("OpenStreetMap places no country in the project area");
      entries = (await Promise.all(codes.map((c) => this.worldpop.entry(c, year)))).filter(
        (e): e is WorldPopEntry => !!e,
      );
      if (!entries.length) throw new Error(`WorldPop has no population grid for ${codes.join(", ")}`);
      const wanted = entries;
      files = await this.withProgress(
        id,
        "download",
        () => {
          const each = wanted.map((e) => this.worldpop.downloadProgress(e)).filter((p) => !!p);
          return each.length
            ? {
                receivedBytes: each.reduce((a, p) => a + p.receivedBytes, 0),
                totalBytes: each.some((p) => p.totalBytes === null)
                  ? null
                  : each.reduce((a, p) => a + p.totalBytes!, 0),
              }
            : null;
        },
        Promise.all(wanted.map((e) => this.worldpop.file(e))),
      );
    } catch (e) {
      // WorldPop could not give the grid (timed out, failed, no grid or no country for the area): GHSL's 100 m
      // grid of the nearest epoch covers the same area and needs no country, as the point lookups do.
      return this.ghslInstead(id, bbox, polygons, year, e);
    }
    await this.progress(id, { step: "store" });
    const grid = emptyGrid(bbox);
    for (const f of files) await this.worldpop.addTo(grid, f);
    // Cells in "Main roads and railways only" polygons are summed to about 1 km as they are read, and the limit
    // counts the cells kept, not the 100 m cells read.
    const cells = new CellCollector(polygons, this.settings.maxFeatures, () => this.tooManyCells());
    // A row at a time, letting requests through in between: the grid of a large area has millions of cells.
    const pause = giveWay();
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const v = grid.people[j * grid.nx + i]!;
        if (!(v > 0)) continue;
        if (!inside.contains(grid.x0 + (i + 0.5) * CELL_DEG, grid.y0 + (j + 0.5) * CELL_DEG)) continue;
        const x = grid.x0 + i * CELL_DEG;
        const y = grid.y0 + j * CELL_DEG;
        cells.add(x, y, x + CELL_DEG, y + CELL_DEG, v);
      }
      await pause();
    }
    const kept = cells.cells();
    await this.insertCells(id, kept.w, kept.s, kept.e, kept.n, kept.p);
    const citation = entries.map((e) => e.citation).filter(Boolean)[0] ?? "";
    await this.db.transaction().execute(async (tx) => {
      await tx
        .updateTable("geo.population_layer")
        .set({ citation, reference_year: entries[0]!.year })
        .where("id", "=", id)
        .execute();
      const notes =
        entries[0]!.year !== year ? [`WorldPop has no ${year}; ${entries[0]!.year} was used.`] : [];
      await this.finish(tx, id, { countries: entries.map((e) => e.iso3) }, notes);
    });
    this.analyseFeatures();
  }

  /**
   * Purpose: bring the project's area WorldPop layers to the project area cell by cell (`population-follow.ts`):
   * read WorldPop only for the part a layer does not hold, and remove the cells of a part the area freed once its
   * 24 hours are over. Layers the planner imported or uploaded, those GHSL filled, and area downloads from before
   * layers recorded their polygons are not followed. Inputs:
   * the project, the time (tests). Output: when the next freed part's 24 hours end, or null; null too when there is
   * nothing to follow (no area, an area over the import limit, or an import running). Throws when WorldPop cannot
   * give a grid; the next follow tries again.
   */
  async followArea(projectId: string, now?: Date): Promise<{ nextDropAt: Date | null } | null> {
    const area = await projectArea(this.db, projectId);
    if (!area || polygonsKm2(area.polygons) > populationSettings().maxAreaKm2) return null;
    const layers = await this.list(projectId);
    if (layers.some((l) => l.status === "importing")) return null;
    let next: Date | null = null;
    for (const l of layers) {
      // Only a layer downloaded for the area that recorded the polygons it holds (imports from before then kept a box
      // alone, and a planner's own import of the same name is not one).
      if (l.status !== "ready" || l.kind !== "grid" || l.source !== "worldpop") continue;
      if (l.options.auto !== true || !Array.isArray(l.options.polygons)) continue;
      // The year asked of WorldPop, not the reference year the planner may have edited.
      const year = typeof l.options.year === "number" ? l.options.year : l.referenceYear;
      if (year === null) continue;
      const out = await followPopulation(
        {
          db: this.db,
          grid: (pid, bbox, y) => this.worldPopGrid(pid, area.bbox, bbox, y),
          maxFeatures: this.settings.maxFeatures,
          tooMany: () => this.tooManyCells(),
        },
        {
          id: l.id,
          projectId,
          year,
          held: l.options.polygons as HeldPolygon[],
        },
        area.polygons,
        now,
      );
      if (out.nextDropAt && (!next || out.nextDropAt < next)) next = out.nextDropAt;
    }
    return { nextDropAt: next };
  }

  /**
   * Purpose: the WorldPop grid of a box within the area for a year, from the area's countries (those the project
   * keeps for its area, so Overpass is rarely asked); null when WorldPop has none.
   */
  private async worldPopGrid(projectId: string, areaBox: Bbox, bbox: Bbox, year: number) {
    const codes = await this.countriesFor(projectId, areaBox);
    const entries = (await Promise.all(codes.map((c) => this.worldpop.entry(c, year)))).filter(
      (e): e is WorldPopEntry => !!e,
    );
    if (!entries.length) return null;
    const files = await Promise.all(entries.map((e) => this.worldpop.file(e)));
    const grid = emptyGrid(bbox);
    for (const f of files) await this.worldpop.addTo(grid, f);
    return grid;
  }

  /** Purpose: the error of an import whose area has more cells to store than the limit. */
  private tooManyCells(): Error {
    return new Error(
      `The area has more than ${this.settings.maxFeatures.toLocaleString("en")} cells with people to store; ` +
        'set long corridors to "Main roads and railways only" (their people are kept per km²), make the area smaller, ' +
        "or ask the administrator to raise MOBSIMLAB_POPULATION_MAX_FEATURES",
    );
  }

  /**
   * Purpose: the countries (ISO 3166-1 alpha-3) of the project area: those the project keeps for its area (its
   * location facts), else asked of OpenStreetMap. An import no longer fails because Overpass is busy when the
   * project already knows its countries (O89: Damascus's WorldPop import failed on an Overpass timeout).
   */
  private async countriesFor(projectId: string, bbox: Bbox): Promise<string[]> {
    const body = await this.kept?.get(projectId, "facts", factKey.areaCountries).catch(() => null);
    if (body) {
      const c = JSON.parse(body) as AreaCountries;
      const codes = (c.countries ?? []).map((x) => x.iso3).filter((x): x is string => !!x);
      if (codes.length && c.bbox.every((v, i) => Math.abs(v - bbox[i]!) < 1e-9))
        return [...new Set(codes)].sort();
    }
    // Nobody waits on the import: a busy Overpass server is given longer than a person would wait (Syria test).
    return this.population.countriesOf(bbox, BACKGROUND_DEADLINE_MS);
  }

  /**
   * Purpose: fill a WorldPop layer from GHSL's 100 m grid of the epoch nearest its year, when WorldPop could not
   * give the grid. Once it is ready the layer names GHSL as its source (licence, address, citation, and the
   * name when it was WorldPop's own), with a note why. When GHSL fails too, both reasons are given and the layer
   * stays WorldPop's, so trying it again asks WorldPop first.
   */
  private async ghslInstead(
    id: string,
    bbox: Bbox,
    polygons: readonly AreaPolygon[],
    year: number,
    cause: unknown,
  ): Promise<void> {
    const why = cause instanceof Error ? cause.message : String(cause);
    const epoch = nearestEpoch(year);
    this.log.warn(`population import ${id}: WorldPop could not give the grid (${why}); trying GHSL ${epoch}`);
    try {
      await this.importGhsl(id, bbox, polygons, epoch, "3ss", {
        note: `WorldPop could not give the grid (${why}); GHSL ${epoch} was used.`,
        before: async (tx) => {
          const l = await tx
            .selectFrom("geo.population_layer")
            .select(["name", "options"])
            .where("id", "=", id)
            .executeTakeFirstOrThrow();
          const o = l.options as { year?: unknown };
          await tx
            .updateTable("geo.population_layer")
            .set({
              source: "ghsl",
              ...(l.name === `WorldPop ${String(o.year)}` ? { name: `GHSL ${epoch}, 100 m` } : {}),
              licence: GHSL_SOURCE.licence,
              source_url: GHSL_SOURCE.url,
              citation: GHSL_SOURCE.citation,
              reference_year: epoch,
              resolution_m: GHSL_RESOLUTION_M["3ss"],
            })
            .where("id", "=", id)
            .execute();
          await sql`UPDATE geo.population_layer SET options = options || ${JSON.stringify({ epoch, resolution: "3ss" })}::jsonb WHERE id = ${id}`.execute(
            tx,
          );
        },
      });
    } catch (e) {
      const err = new Error(
        `${why}; GHSL could not give it either: ${e instanceof Error ? e.message : String(e)}`,
      );
      // Tried again later when either source failed on an outage that passes.
      throw isTemporary(cause) || isTemporary(e) ? Object.assign(err, { temporary: true }) : err;
    }
  }

  /**
   * Purpose: GHSL cells whose centre lies in the polygons. `instead` is given when GHSL fills a WorldPop layer:
   * its note, and the change of the layer's details made as it turns ready.
   */
  private async importGhsl(
    id: string,
    bbox: Bbox,
    polygons: readonly AreaPolygon[],
    epoch: number,
    res: GhslResolution,
    instead?: { note: string; before: (tx: Database) => Promise<void> },
  ): Promise<void> {
    const inside = new AreaIndex(polygons);
    const urls = this.ghsl.urls(bbox, epoch, res);
    // As in the WorldPop import: "Main" cells summed as they are read, the limit on the cells kept.
    const cells = new CellCollector(polygons, this.settings.maxFeatures, () => this.tooManyCells());
    const got = await this.withProgress(
      id,
      "download",
      () => this.ghsl.progress(urls),
      this.ghsl.read(bbox, epoch, res, (cw, cs, ce, cn, people) => {
        // Cells whose centre lies in the area's polygons, like the WorldPop import.
        const cx = (cw + ce) / 2;
        const cy = (cs + cn) / 2;
        if (!inside.contains(cx, cy)) return;
        cells.add(cw, cs, ce, cn, people);
      }),
    );
    // An area GHSL has no tile for at all would be a layer with nobody in it, not a stand-in for WorldPop.
    if (instead && !got.tiles.length) throw new Error("GHSL has no tile for the project area");
    await this.progress(id, { step: "store" });
    const kept = cells.cells();
    await this.insertCells(id, kept.w, kept.s, kept.e, kept.n, kept.p);
    const notes = got.missing.length
      ? [`GHSL has no tile ${got.missing.join(", ")} (open sea); it counts as nobody.`]
      : [];
    if (instead) notes.unshift(instead.note);
    await this.db.transaction().execute(async (tx) => {
      await instead?.before(tx);
      await this.finish(tx, id, { tiles: got.tiles }, notes);
    });
    this.analyseFeatures();
  }

  // -------------------------------------------------------------------------------------------------------
  // Storage

  /** Purpose: store grid cells (boxes in degrees) of a layer, in batches. */
  private async insertCells(id: string, w: number[], s: number[], e: number[], n: number[], p: number[]) {
    for (let k = 0; k < p.length; k += BATCH) {
      const sl = <T>(a: T[]) => a.slice(k, k + BATCH);
      await sql`
        INSERT INTO geo.population_feature (layer_id, n, people, geom)
        SELECT ${id}, ${k} + t.i, t.p, ST_MakeEnvelope(t.w, t.s, t.e, t.n, 4326)
        FROM unnest(${sl(w)}::float8[], ${sl(s)}::float8[], ${sl(e)}::float8[], ${sl(n)}::float8[], ${sl(p)}::float8[])
          WITH ORDINALITY AS t(w, s, e, n, p, i)`.execute(this.db);
    }
  }

  /** Purpose: store a parsed upload's features, in batches. */
  private async insertFeatures(db: Database, id: string, features: FeatureList) {
    for (let k = 0; k < features.length; k += BATCH) {
      const part = features.slice(k, k + BATCH);
      await sql`
        INSERT INTO geo.population_feature (layer_id, n, zone_id, people, geom, spread_m)
        SELECT ${id}, ${k} + t.i, t.z, t.p, ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(t.g), 4326)), t.r
        FROM unnest(${part.map((f) => JSON.stringify(f.geom))}::text[], ${part.map((f) => f.people)}::float8[],
                    ${part.map((f) => f.zoneId)}::text[], ${part.map((f) => f.spreadM ?? null)}::float4[])
          WITH ORDINALITY AS t(g, p, z, r, i)`.execute(db);
    }
  }

  /**
   * Purpose: mark a layer ready with its totals, coverage (uploads: the box round its features; none when the
   * features lie on a line or a point) and notes.
   */
  private async finish(db: Database, id: string, extra: Record<string, unknown> | null, notes: string[]) {
    await sql`
      UPDATE geo.population_layer l SET
        status = 'ready', error = NULL, progress = NULL, updated_at = now(),
        people_total = coalesce(t.total, 0), feature_count = coalesce(t.count, 0),
        feature_bytes = coalesce(t.bytes, 0),
        coverage = coalesce(l.coverage, CASE WHEN GeometryType(t.box) = 'POLYGON' THEN t.box END),
        options = l.options || ${JSON.stringify({ ...(extra ?? {}), notes })}::jsonb
      FROM (SELECT sum(people) AS total, count(*)::int AS count, sum(pg_column_size(geom) + 16) AS bytes,
                   ST_SetSRID(ST_Envelope(ST_Extent(geom)::geometry), 4326) AS box
            FROM geo.population_feature WHERE layer_id = ${id}) t
      WHERE l.id = ${id}`.execute(db);
  }

  /**
   * Purpose: bring the planner's statistics of the features up to date after an import stored many rows. The
   * Webtop's table of 4.6 million rows had never been analysed, so its plans were guessed (29 Dec 2026). One
   * ANALYZE at a time, in the background; one asked for while one runs follows it.
   */
  private analyseFeatures(): void {
    if (this.analysing) {
      this.analyseAgain = true;
      return;
    }
    this.analysing = true;
    void sql`ANALYZE geo.population_feature`
      .execute(this.db)
      .catch((e: unknown) =>
        this.log.warn(`analysing the population features failed: ${(e as Error).message}`),
      )
      .finally(() => {
        this.analysing = false;
        if (this.analyseAgain) {
          this.analyseAgain = false;
          this.analyseFeatures();
        }
      });
  }
  private analysing = false;
  private analyseAgain = false;

  private rows(projectId: string, db: Database = this.db) {
    return db
      .selectFrom("geo.population_layer")
      .selectAll()
      .select(
        sql<
          string | null
        >`CASE WHEN coverage IS NULL THEN NULL ELSE ST_AsGeoJSON(ST_Envelope(coverage)) END`.as(
          "coverage_box",
        ),
      )
      .where("project_id", "=", projectId);
  }

  private async list(projectId: string, db: Database = this.db): Promise<PopulationLayer[]> {
    const rows = await this.rows(projectId, db).orderBy("created_at", "asc").execute();
    return rows.map((r) => this.view(r as LayerRow));
  }

  private async layer(projectId: string, layerId: string, db: Database = this.db): Promise<PopulationLayer> {
    const row = await this.rows(projectId, db).where("id", "=", layerId).executeTakeFirst();
    if (!row) throw new NotFoundException("population layer not found");
    return this.view(row as LayerRow);
  }

  private view(r: LayerRow): PopulationLayer {
    let coverage: Bbox | null = null;
    if (r.coverage_box) {
      const ring = (JSON.parse(r.coverage_box) as { coordinates: [number, number][][] }).coordinates[0] ?? [];
      const xs = ring.map((p) => p[0]);
      const ys = ring.map((p) => p[1]);
      if (xs.length) coverage = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }
    return {
      id: r.id,
      name: r.name,
      source: r.source,
      kind: r.kind,
      status: r.status,
      error: r.error,
      progress: (r.progress as PopulationLayer["progress"]) ?? null,
      licence: r.licence,
      sourceUrl: r.source_url,
      citation: r.citation,
      confidence: r.confidence,
      referenceYear: r.reference_year,
      resolutionM: r.resolution_m === null ? null : Number(r.resolution_m),
      coverage,
      peopleTotal: Math.round(Number(r.people_total) * 100) / 100,
      featureCount: Number(r.feature_count),
      isPrimary: r.is_primary,
      options: r.options,
      createdAt: r.created_at.toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }
}
