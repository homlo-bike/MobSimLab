import { BadRequestException, Inject, Injectable, Optional } from "@nestjs/common";
import { refuseWhenProposing } from "../agents/agent-call";
import { sql } from "kysely";
import { z } from "zod";
import { DATABASE, type Database } from "../db/database";
import { GeodataService } from "../geodata/geodata.service";
import { geodataSettings } from "../geodata/settings";
import { isAreaWorldPop, type PopulationLayer, PopulationLayersService } from "../population/layers.service";
import { type AreaCountries, AreaFactsService } from "./area-facts";
import {
  type AreaEstimate,
  type AreaPolygon,
  areaLimitMb,
  checkAreaTiles,
  areaPolygons,
  estimateArea,
  largestPolygon,
  polygonsBox,
  polygonsCover,
  polygonsKm2,
} from "./area-polygons";
import { dataLimits } from "../config/data-limits";
import { areaPolygonsOf, type Bbox, projectArea } from "./project-area";
import { AreaDetailService } from "../geodata/area-detail";
import { AreaKeeper } from "./area-keeper";
import { type ProjectActor, ProjectsService } from "./projects.service";

/** What a planner sends to set the project area: the polygons drawn in the area window. */
export const areaBody = z.strictObject({
  polygons: areaPolygons,
  /**
   * Queue the OpenStreetMap, elevation and population imports for the new area. Off unless asked for: the tools read
   * map data live until the planner opts in (Homlo, 24 Dec 2026).
   */
  import: z.boolean().default(false),
});
export type AreaBody = z.infer<typeof areaBody>;

/**
 * What a planner sends to choose where the project area comes from: the polygons drawn in the area window
 * (`drawn`, the area as last drawn), or worked out from what is drawn (`auto`, optional project area): circles of
 * `stationM` round the stations, stops and depots and bands of `lineM` either side of the lines. A distance left out
 * stays as it is.
 */
export const areaModeBody = z.strictObject({
  mode: z.enum(["drawn", "auto"]),
  stationM: z.int().min(100).max(10_000).optional(),
  lineM: z.int().min(100).max(5000).optional(),
});
export type AreaModeBody = z.infer<typeof areaModeBody>;

/** What a planner sends to estimate an area while drawing it. */
export const estimateBody = z.strictObject({
  polygons: areaPolygons,
  /** The saved area while editing it: the estimate then says what the new area adds. */
  previous: areaPolygons.optional(),
});

/** One import queued (or not) when the area was saved. */
export interface AreaImport {
  kind: "osm" | "dem" | "population";
  /** queued: started now; current: an import already covers the area or is running; failed: could not start. */
  status: "queued" | "current" | "failed";
  /** Why it could not start (English, from the service that refused). */
  reason?: string;
}

/** What `GET /api/projects/:id/area` answers. */
export interface AreaView {
  /** Where the area comes from: drawn by the planner, or worked out from what is drawn (`auto`). */
  mode: "drawn" | "auto";
  /** The automatic area's distances, m: round stations, stops and depots, and either side of the lines. */
  distances: { stationM: number; lineM: number };
  /** In automatic mode, whether the area waits for an update after a change to the drawing. */
  updating: boolean;
  /** Whether the planner has drawn an area (kept while the area follows the drawing, and used again in drawn mode). */
  drawn: boolean;
  /** The polygons of the area; empty until the planner draws one (in automatic mode, until something is drawn). */
  polygons: AreaPolygon[];
  /** What the polygons hold and the instance's limit. */
  estimate: AreaEstimate;
  /** The box round the polygons (what box-based imports cover), or null without polygons. */
  bbox: Bbox | null;
  /** When the area's map data was last downloaded (the latest finished OpenStreetMap import), or null. */
  dataDate: string | null;
  /**
   * Whether the planner opted in to downloading the area's map data: an OpenStreetMap import was started for the
   * project, also one still queued or running, or one that failed. Editing the area then downloads its new parts.
   */
  downloads: boolean;
  /** The area's countries, looked up once (#140 step 3); null until they are. More than one: it crosses a border. */
  countries?: AreaCountries | null;
}

/** Purpose: the sentence saying an area holds more map data than a project may. */
const tooLarge = (est: AreaEstimate) =>
  `The area holds about ${Math.round(est.bytes / 1024 / 1024)} MB of map data, more than the ` +
  `${Math.round(est.limitBytes / 1024 / 1024)} MB a project may hold.`;

const covers = (outer: readonly number[] | null | undefined, inner: Bbox) =>
  !!outer && outer[0]! <= inner[0] && outer[1]! <= inner[1] && outer[2]! >= inner[2] && outer[3]! >= inner[3];

type Ring = Pick<AreaPolygon, "ring">;
/** The polygons an import recorded that it holds (imports before 2026-11-30 recorded a box only). */
const layerPolygons = (l: Pick<PopulationLayer, "options">): Ring[] | null =>
  Array.isArray(l.options.polygons) && l.options.polygons.length ? (l.options.polygons as Ring[]) : null;
/** Whether a layer holds the whole area. */
function layerHolds(l: PopulationLayer, polygons: readonly AreaPolygon[], bbox: Bbox): boolean {
  const had = layerPolygons(l);
  return had ? polygonsCover(had, polygons) : covers(l.coverage, bbox);
}
/** Whether a layer holds the area and nothing more. */
function layerFits(l: PopulationLayer, polygons: readonly AreaPolygon[], bbox: Bbox): boolean {
  const had = layerPolygons(l);
  if (had) return polygonsCover(had, polygons) && polygonsCover(polygons, had);
  const box = (Array.isArray(l.options.bbox) ? (l.options.bbox as number[]) : l.coverage) ?? null;
  return !!box && covers(box, bbox) && covers(bbox, box as Bbox);
}

/**
 * The project area as polygons the planner draws (large-area projects): Owners and Editors draw them in the area
 * window, each with a detail setting; saving queues the OpenStreetMap, elevation and population imports once, so
 * the tools read the project's own data (06-gis §2 to §4).
 */
@Injectable()
export class ProjectAreaService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
    private readonly geodata: GeodataService,
    private readonly population: PopulationLayersService,
    @Optional() private readonly facts?: AreaFactsService,
    @Optional() private readonly details?: AreaDetailService,
    @Optional() private readonly keeper?: AreaKeeper,
  ) {
    // Saves through this module's projects service mark its projects' automatic areas.
    keeper?.listen(projects);
  }

  /** Purpose: the project's polygons, what they hold and the box imports cover. Every member. */
  async get(actor: ProjectActor, projectId: string): Promise<AreaView> {
    await this.projects.access(actor, projectId, "read");
    // The area and whether it waits for its update in one read, so an update saved in between cannot show the
    // area from before it as up to date.
    const own = await this.db
      .selectFrom("project.project")
      .select([
        "area_mode",
        "area_polygons",
        "auto_area_polygons",
        "area_station_m",
        "area_line_m",
        "area_changed_at",
        sql<number>`jsonb_array_length(area_polygons)`.as("drawn_count"),
      ])
      .where("id", "=", projectId)
      .executeTakeFirst();
    const polygons = own ? areaPolygonsOf(own) : [];
    const box = polygonsBox(polygons);
    const area = box ? { bbox: box, polygons } : null;
    const countries = this.facts ? await this.facts.countries(projectId, area?.bbox ?? null) : null;
    // Not looked up yet for this area: look up once, in the background.
    if (this.facts && area && !countries) this.facts.lookUp(projectId);
    // Looked up before the project kept a country: the area's main country becomes it.
    else if (this.facts && countries) this.facts.areaCountryKnown(projectId, countries);
    const last = await sql<{ finished_at: Date | null; started: boolean }>`
      SELECT
        (SELECT finished_at FROM geo.import
         WHERE project_id = ${projectId} AND kind = 'osm' AND status = 'done'
         ORDER BY finished_at DESC LIMIT 1) AS finished_at,
        EXISTS (SELECT 1 FROM geo.import WHERE project_id = ${projectId} AND kind = 'osm') AS started`
      .execute(this.db)
      .then((r) => r.rows[0])
      .catch(() => undefined);
    return {
      mode: own?.area_mode ?? "drawn",
      distances: { stationM: own?.area_station_m ?? 1000, lineM: own?.area_line_m ?? 500 },
      updating: own?.area_mode === "auto" && !!own.area_changed_at,
      drawn: Number(own?.drawn_count ?? 0) > 0,
      polygons,
      estimate: estimateArea(polygons, areaLimitMb()),
      bbox: area?.bbox ?? null,
      dataDate: last?.finished_at ? new Date(last.finished_at).toISOString() : null,
      downloads: !!last?.started,
      countries,
    };
  }

  /**
   * Purpose: set the project's polygons and, when asked, queue the imports for the new area. Output: the area and
   * what happened to each import. 400 when the polygons hold more map data than the limit.
   */
  async set(
    actor: ProjectActor,
    projectId: string,
    body: AreaBody,
  ): Promise<AreaView & { imports: AreaImport[] }> {
    const est = estimateArea(body.polygons, areaLimitMb());
    if (est.overLimit)
      throw new BadRequestException(
        `${tooLarge(est)} Make it smaller, or set polygons along routes to main roads and railways only.`,
      );
    // An Admin may raise the limit past what the server can list tile by tile.
    checkAreaTiles(body.polygons);
    await this.db.transaction().execute(async (tx) => {
      await this.projects.access(actor, projectId, "edit", tx, true);
      const cur = await tx
        .selectFrom("project.project")
        .select("area_polygons")
        .where("id", "=", projectId)
        .executeTakeFirstOrThrow();
      await tx
        .updateTable("project.project")
        // The polygons name the area (Preferences has no separate area name to type).
        .set({
          // Drawing the area takes it over from the automatic one.
          area_mode: "drawn",
          area_changed_at: null,
          area_polygons: JSON.stringify(body.polygons),
          area_name: body.polygons.length
            ? body.polygons
                .map((p) => p.name)
                .join(", ")
                .slice(0, 200)
            : null,
          updated_at: new Date(),
        })
        .where("id", "=", projectId)
        .execute();
      const summary = (v: unknown) =>
        (Array.isArray(v) ? v : []).map((r) => {
          const x = r as { id?: unknown; name?: unknown; detail?: unknown };
          return { id: x.id, name: x.name, detail: x.detail };
        });
      await this.projects.logProject(
        actor,
        projectId,
        "project.area_changed",
        { polygons: summary(cur.area_polygons) },
        { polygons: summary(body.polygons) },
        tx,
      );
    });
    this.details?.forget(projectId);
    const imports = body.import && body.polygons.length ? await this.queueImports(actor, projectId) : [];
    // A new area: look up its country, holidays and climate once, in the background.
    this.facts?.lookUp(projectId, true);
    return { ...(await this.get(actor, projectId)), imports };
  }

  /**
   * Purpose: choose where the project area comes from (`areaModeBody`), and the automatic area's distances. The
   * automatic area is worked out at once, in the background (projects/area-keeper.ts); back in drawn mode the
   * area is the one last drawn. Owners and Editors. Output: the area.
   */
  async setMode(actor: ProjectActor, projectId: string, body: AreaModeBody): Promise<AreaView> {
    const changed = await this.db.transaction().execute(async (tx) => {
      await this.projects.access(actor, projectId, "edit", tx, true);
      refuseWhenProposing(projectId);
      const cur = await tx
        .selectFrom("project.project")
        .select(["area_mode", "area_station_m", "area_line_m"])
        .where("id", "=", projectId)
        .executeTakeFirstOrThrow();
      const next = {
        area_mode: body.mode,
        area_station_m: body.stationM ?? cur.area_station_m,
        area_line_m: body.lineM ?? cur.area_line_m,
      };
      if (
        next.area_mode === cur.area_mode &&
        next.area_station_m === cur.area_station_m &&
        next.area_line_m === cur.area_line_m
      )
        return false;
      await tx
        .updateTable("project.project")
        .set({ ...next, ...(body.mode === "drawn" ? { area_changed_at: null } : {}), updated_at: new Date() })
        .where("id", "=", projectId)
        .execute();
      const view = (r: typeof cur) => ({
        mode: r.area_mode,
        stationM: r.area_station_m,
        lineM: r.area_line_m,
      });
      await this.projects.logProject(
        actor,
        projectId,
        "project.area_mode_changed",
        view(cur),
        view(next),
        tx,
      );
      return true;
    });
    // The same choice again changes nothing, and does not work the area out again.
    if (!changed) return this.get(actor, projectId);
    this.details?.forget(projectId);
    // Worked out now from what is drawn (and again after each change); the facts follow the area once it is kept.
    if (body.mode === "auto") await this.keeper?.mark(projectId, { now: true });
    else this.facts?.lookUp(projectId, true);
    return this.get(actor, projectId);
  }

  /**
   * Purpose: what some polygons would hold, for the area window while the planner draws, and where their
   * OpenStreetMap data would come from: Overpass up to its limit for the largest polygon, else Geofabrik (a
   * download of each country, cut to the polygons). With the saved area, also where its data came from, so the
   * window can warn before saving switches the import to Geofabrik (O69).
   */
  estimate(
    polygons: AreaPolygon[],
    previous?: AreaPolygon[],
  ): AreaEstimate & {
    osm: {
      method: "overpass" | "geofabrik";
      previousMethod?: "overpass" | "geofabrik";
      overpassMaxKm2: number;
    };
  } {
    const max = geodataSettings().overpass.maxAreaKm2;
    const method = (ps: readonly AreaPolygon[]) =>
      (largestPolygon(ps)?.km2 ?? 0) > max ? ("geofabrik" as const) : ("overpass" as const);
    return {
      ...estimateArea(polygons, areaLimitMb(), previous, { preview: true }),
      osm: {
        method: method(polygons),
        ...(previous?.length ? { previousMethod: method(previous) } : {}),
        overpassMaxKm2: max,
      },
    };
  }

  /**
   * Purpose: download the area's map data again (Refresh map data): queue the imports even when the current ones
   * cover the area, except those still running. Owners and Editors.
   */
  async refresh(actor: ProjectActor, projectId: string): Promise<AreaImport[]> {
    await this.projects.access(actor, projectId, "edit");
    refuseWhenProposing(projectId);
    return this.queueImports(actor, projectId, true);
  }

  /**
   * Purpose: queue the OpenStreetMap (Overpass up to its limit, else the smallest Geofabrik region holding the
   * area), elevation (Copernicus GLO-30) and population (WorldPop) imports for the project area, skipping those
   * that already hold exactly the area (population: cover it) or are running. Each import that cannot start says why; the others still start.
   */
  async queueImports(actor: ProjectActor, projectId: string, again = false): Promise<AreaImport[]> {
    const area = await projectArea(this.db, projectId);
    if (!area) return [];
    // An automatic area is not checked when it is saved (it follows the drawing): too large, nothing is downloaded.
    const est = estimateArea(area.polygons, areaLimitMb());
    if (est.overLimit) {
      const reason = `${tooLarge(est)} Make the automatic area's distances smaller, or draw the area.`;
      return (["osm", "dem", "population"] as const).map((kind) => ({ kind, status: "failed", reason }));
    }
    const status = await this.geodata.status(actor, projectId);
    const running = (s: string | undefined) => s === "queued" || s === "running";
    const attempt = async (kind: AreaImport["kind"], f: () => Promise<unknown>): Promise<AreaImport> => {
      try {
        await f();
        return { kind, status: "queued" };
      } catch (e) {
        return { kind, status: "failed", reason: e instanceof Error ? e.message : String(e) };
      }
    };
    const out: AreaImport[] = [];
    // The data follows the area both ways: a larger area is downloaded, and a smaller one replaces the data of
    // the larger one, so the project keeps only what its polygons hold.
    if (running(status.osm.latest?.status) || (!again && status.osm.matchesDrawing))
      out.push({ kind: "osm", status: "current" });
    else
      out.push(
        await attempt("osm", async () => {
          if (status.suggestedMethod === "overpass")
            return this.geodata.startOsm(actor, projectId, { method: "overpass", planned: false });
          const region = (await this.geodata.regions(actor, projectId))[0];
          if (!region) throw new BadRequestException("No Geofabrik region holds the project area");
          return this.geodata.startOsm(actor, projectId, {
            method: "geofabrik",
            region: region.id,
            planned: false,
          });
        }),
      );
    if (running(status.dem.latest?.status) || (!again && status.dem.matchesDrawing))
      out.push({ kind: "dem", status: "current" });
    else out.push(await attempt("dem", () => this.geodata.startDem(actor, projectId)));
    const layers = (await this.population.overview(actor, projectId)).layers;
    const holds = (l: PopulationLayer) => layerHolds(l, area.polygons, area.bbox);
    const ready = layers.filter((l) => l.status === "ready" && l.kind === "grid");
    // The WorldPop layer downloaded for an earlier, larger area: it holds the area and more.
    const larger = ready.find(
      (l) => isAreaWorldPop(l) && holds(l) && !layerFits(l, area.polygons, area.bbox),
    );
    // The WorldPop layer downloaded for the area follows it cell by cell (population/population-follow.ts): a new
    // import would download the whole area again, beside it.
    // Past the population import's limit it does not follow, and a new import says why.
    const follows =
      polygonsKm2(area.polygons) <= dataLimits().populationMaxAreaKm2 &&
      ready.some(
        (l) => l.source === "worldpop" && l.options.auto === true && Array.isArray(l.options.polygons),
      );
    if (
      layers.some((l) => l.status === "importing") ||
      (!again && (follows || (!larger && ready.some(holds))))
    )
      out.push({ kind: "population", status: "current" });
    else if (!again && larger)
      // A smaller area: a layer for it takes the place of the larger one, for the same year (layers the
      // planner uploaded or imported stay as they are).
      out.push(
        await attempt("population", () =>
          this.population.startImport(
            actor,
            projectId,
            {
              source: "worldpop",
              confidence: larger.confidence,
              ...(larger.referenceYear === null ? {} : { year: larger.referenceYear }),
            },
            { replaces: larger.id },
          ),
        ),
      );
    else
      out.push(
        await attempt("population", () =>
          this.population.startImport(actor, projectId, { source: "worldpop", confidence: "medium" }, {}),
        ),
      );
    return out;
  }
}
