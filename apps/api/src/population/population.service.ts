import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { DATABASE, type Database } from "../db/database";
import { borderCodesAt } from "../gateway/country-borders";
import { OverpassClient } from "../gateway/overpass.client";
import { GHSL_SOURCE, GhslClient, nearestEpoch } from "../gateway/ghsl.client";
import { HRSL_SOURCE, HrslClient } from "../gateway/hrsl.client";
import { CELL_DEG, emptyGrid, WorldPopClient, type WorldPopEntry } from "../gateway/worldpop.client";
import { sql } from "kysely";
import { layerLattice } from "./lattice";
import { cellsOutside, fillCells, layerCoverage } from "./outside-layer";

/** Where the people counts come from, shown next to them (C-09). */
export const POPULATION_SOURCE = {
  id: "worldpop_r2025a",
  name: "WorldPop",
  dataset:
    "Constrained estimates of the people per grid square, 2015–2030, 3 arc seconds (about 100 m), R2025A v1",
  url: "https://doi.org/10.5258/SOTON/WP00839",
  licence: "WorldPop, University of Southampton; CC BY 4.0",
} as const;

/** Longest side of the area a grid is read for, degrees (about 30 km); the noise map needs a few km. */
export const MAX_SIDE_DEG = 0.3;
/** How long a request waits for a country file still downloading before it answers `loading`. */
const WAIT_MS = 20_000;
/**
 * How long a project layer's answer waits for the live grid of the cells past the layer, ms. Short, so a
 * neighbouring country's file still downloading does not hold the request (the benefit tables ask for many
 * boxes); the download goes on, and the answer says so in `source.outsidePending`.
 */
const OUTSIDE_WAIT_MS = 2_000;

export type Bbox = [number, number, number, number];

/** Where an answer's people counts come from: WorldPop's live grid, or the project's primary layer. */
export interface PopulationSourceInfo {
  /** `worldpop_r2025a` for the live grid; `layer:<id>` for a project layer. */
  id: string;
  name: string;
  dataset: string;
  url: string;
  licence: string;
  year: number | null;
  countries: string[];
  citation: string;
  /**
   * A project layer's answer whose box reaches past what the layer covers: where the people of the cells outside
   * it come from (the live grid's source), and how many they are. Absent when the layer covers the whole box.
   */
  outside?: Omit<PopulationSourceInfo, "outside" | "outsidePending"> & { people: number };
  /**
   * A project layer's answer whose box reaches past the layer while the live grid for those cells is still
   * downloading: the cells stand empty for now, and asking again later fills them.
   */
  outsidePending?: true;
}

export type PopulationAnswer =
  | {
      status: "ready";
      /** People per cell: south-west corner `x0` longitude, `y0` latitude, cell size in degrees, rows from the south. */
      grid: { x0: number; y0: number; dx: number; dy: number; nx: number; ny: number; people: number[] };
      source: PopulationSourceInfo;
    }
  | {
      status: "loading";
      reason: string;
      countries: string[];
      /** How far the downloads are, summed over the countries; `totalBytes` null when a size is unknown. */
      progress: { receivedBytes: number; totalBytes: number | null };
    }
  | { status: "unavailable"; reason: string };

/**
 * Purpose: Overpass QL for the countries (ISO 3166-1 alpha-3) at the corners and the centre of a box.
 */
export function countryQuery(b: Bbox): string {
  const isIn = boxPoints(b)
    .map(([lon, lat]) => `is_in(${lat.toFixed(6)},${lon.toFixed(6)});`)
    .join("");
  return `[out:json][timeout:60];(${isIn});area._["ISO3166-1:alpha3"];out tags;`;
}

/** Purpose: the corners and the centre of a box `[west, south, east, north]`, as `[lon, lat]`. */
export function boxPoints(b: Bbox): [number, number][] {
  return [
    [b[0], b[1]],
    [b[2], b[1]],
    [b[0], b[3]],
    [b[2], b[3]],
    [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2],
  ];
}

/** Purpose: the alpha-3 codes in an Overpass answer to `countryQuery`, once each, sorted. */
export function countries(json: string): string[] {
  const els = (JSON.parse(json) as { elements?: { tags?: Record<string, string> }[] }).elements ?? [];
  const out = new Set<string>();
  for (const e of els) {
    const c = e.tags?.["ISO3166-1:alpha3"]?.trim().toUpperCase();
    if (c && /^[A-Z]{3}$/.test(c)) out.add(c);
  }
  return [...out].sort();
}

/**
 * People per 100 m cell for the noise map's population exposure (ADR-0038 step N2). From WorldPop first: the
 * countries of the area from the borders shipped with the app (OpenStreetMap where they have none), each
 * country's grid downloaded once to the server, the cells of the area summed over the countries. When WorldPop cannot give them (its server fails, it has no grid for the
 * country, or the countries cannot be read), from GHSL's 100 m grid of the nearest epoch, and when GHSL cannot
 * either, from Meta's high-resolution maps summed into the same cells. The answer names the source used.
 */
@Injectable()
export class PopulationService {
  private readonly log = new Logger("Population");
  private readonly countryCache = new Map<string, Promise<string[]>>();

  constructor(
    private readonly overpass: OverpassClient,
    private readonly worldpop: WorldPopClient,
    @Optional() @Inject(DATABASE) private readonly db?: Database,
    @Optional() private readonly ghsl?: GhslClient,
    @Optional() private readonly hrsl?: HrslClient,
  ) {}

  /**
   * Purpose: the people per cell over a box for a project: its primary population layer (06-gis §3) on
   * WorldPop's 3-arc-second lattice when it has one, else WorldPop's live grid (`grid`). Where the box reaches
   * past what the layer covers (the polygons it was imported for, else its box), the cells the layer leaves
   * empty take the live grid's people, so a demand zone or catchment past the layer's edge is not counted as
   * empty; the answer's `source.outside` names that source. The live grid is waited for at most
   * OUTSIDE_WAIT_MS; still downloading, the answer says `source.outsidePending`. When it cannot answer, the layer's
   * cells stand alone, as before.
   * The caller checks that the person may read the project.
   */
  async gridFor(bbox: Bbox, projectId: string | null, waitMs = WAIT_MS): Promise<PopulationAnswer> {
    if (!projectId || !this.db) return this.grid(bbox, waitMs);
    if (bbox[2] - bbox[0] > MAX_SIDE_DEG || bbox[3] - bbox[1] > MAX_SIDE_DEG)
      throw new RangeError(`The area is larger than ${MAX_SIDE_DEG}° on a side`);
    if (!(bbox[0] < bbox[2] && bbox[1] < bbox[3])) throw new RangeError("The area is empty");
    const layer = await this.db
      .selectFrom("geo.population_layer")
      .select(["id", "name", "source", "source_url", "licence", "reference_year", "citation", "options"])
      .select(
        sql<
          string | null
        >`CASE WHEN coverage IS NULL THEN NULL ELSE ST_AsGeoJSON(ST_Envelope(coverage)) END`.as(
          "coverage_box",
        ),
      )
      .where("project_id", "=", projectId)
      .where("is_primary", "=", true)
      .where("status", "=", "ready")
      .executeTakeFirst();
    if (!layer) return this.grid(bbox, waitMs);
    const l = await layerLattice(this.db, layer.id, bbox, CELL_DEG);
    const options = layer.options as { countries?: unknown; polygons?: unknown };
    const countries = options.countries;
    const people: number[] = Array.from(l.people);
    const grid = { x0: l.x0, y0: l.y0, dx: l.dx, dy: l.dy, nx: l.nx, ny: l.ny, people };
    let outside: PopulationSourceInfo["outside"];
    let pending = false;
    const holds = layerCoverage(options.polygons, boxOfEnvelope(layer.coverage_box));
    const empty = holds ? cellsOutside(grid, holds) : [];
    if (empty.length) {
      try {
        const live = await this.grid(bbox, Math.min(waitMs, OUTSIDE_WAIT_MS));
        if (live.status === "ready") {
          const added = fillCells(grid, empty, live.grid);
          if (added > 0) outside = { ...live.source, people: Math.round(added) };
        } else if (live.status === "loading") pending = true;
      } catch (e) {
        this.log.warn(`People outside the layer ${layer.id} not read: ${(e as Error).message}`);
      }
    }
    return {
      status: "ready",
      grid: { ...grid, people: people.map((v) => Math.round(v * 100) / 100) },
      source: {
        id: `layer:${layer.id}`,
        name: layer.name,
        dataset: layer.source === "upload" ? "Uploaded population data" : layer.name,
        url: layer.source_url,
        licence: layer.licence,
        year: layer.reference_year,
        countries: Array.isArray(countries)
          ? countries.filter((c): c is string => typeof c === "string")
          : [],
        citation: layer.citation,
        ...(outside ? { outside } : {}),
        ...(pending ? { outsidePending: true as const } : {}),
      },
    };
  }

  /**
   * Purpose: the people per cell over a box `[west, south, east, north]`, from the first source that gives
   * them: WorldPop, GHSL, Meta's maps.
   * Output: `ready` with the grid and its source, `loading` while a file is still downloading (the next request
   * finds it), or `unavailable` with each source's reason.
   * Side effects: an Overpass request per new area the shipped borders place in no country, catalogue requests and downloads of files not yet held.
   */
  async grid(bbox: Bbox, waitMs = WAIT_MS): Promise<PopulationAnswer> {
    if (bbox[2] - bbox[0] > MAX_SIDE_DEG || bbox[3] - bbox[1] > MAX_SIDE_DEG)
      throw new RangeError(`The area is larger than ${MAX_SIDE_DEG}° on a side`);
    if (!(bbox[0] < bbox[2] && bbox[1] < bbox[3])) throw new RangeError("The area is empty");
    const reasons: string[] = [];
    let codes: string[] | null = null;
    try {
      codes = await this.countriesOf(bbox);
    } catch (e) {
      reasons.push(
        `The countries of the area could not be read: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    if (codes && !codes.length) return { status: "unavailable", reason: "No country is found here" };
    if (codes) {
      const got = await this.worldPopGrid(bbox, codes, waitMs);
      if (got.status !== "unavailable") return got;
      reasons.push(got.reason);
    }
    if (this.ghsl) {
      const got = await this.ghslGrid(bbox, codes ?? [], waitMs);
      if (got.status !== "unavailable") return got;
      reasons.push(got.reason);
    }
    if (this.hrsl) {
      const got = await this.hrslGrid(bbox, codes ?? []);
      if (got.status !== "unavailable") return got;
      reasons.push(got.reason);
    }
    return { status: "unavailable", reason: reasons.join(" ") };
  }

  /** Purpose: the people per cell from WorldPop's country grids (`grid`'s first source). */
  private async worldPopGrid(bbox: Bbox, codes: string[], waitMs: number): Promise<PopulationAnswer> {
    let entries: WorldPopEntry[];
    try {
      entries = (await Promise.all(codes.map((c) => this.worldpop.entry(c)))).filter(
        (e): e is WorldPopEntry => !!e,
      );
    } catch (e) {
      return { status: "unavailable", reason: `WorldPop: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (!entries.length)
      return { status: "unavailable", reason: `WorldPop has no population grid for ${codes.join(", ")}` };
    const files = Promise.all(entries.map((e) => this.worldpop.file(e)));
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), waitMs)));
    let got: Awaited<typeof files> | "late";
    try {
      got = await Promise.race([files, late]);
    } catch (e) {
      return { status: "unavailable", reason: `WorldPop: ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      clearTimeout(timer);
    }
    if (got === "late") {
      files.catch(() => undefined);
      const each = entries.map((e) => this.worldpop.downloadProgress(e));
      return {
        status: "loading",
        reason: `The WorldPop grid of ${entries.map((e) => e.iso3).join(", ")} is being downloaded to the server`,
        countries: entries.map((e) => e.iso3),
        progress: {
          receivedBytes: each.reduce((a, p) => a + (p?.receivedBytes ?? 0), 0),
          // Only the downloads under way count; one of unknown size leaves the total unknown.
          totalBytes: each.some((p) => p && p.totalBytes === null)
            ? null
            : each.reduce((a, p) => a + (p ? p.totalBytes! : 0), 0) || null,
        },
      };
    }
    const grid = emptyGrid(bbox);
    for (const f of got) await this.worldpop.addTo(grid, f);
    return {
      status: "ready",
      grid: gridOut(grid),
      source: {
        ...POPULATION_SOURCE,
        year: entries[0]!.year,
        countries: entries.map((e) => e.iso3),
        citation: entries[0]!.citation,
      },
    };
  }

  /** Purpose: the people per cell from GHSL's 100 m grid of the epoch nearest this year (`grid`'s second source). */
  private async ghslGrid(bbox: Bbox, codes: string[], waitMs: number): Promise<PopulationAnswer> {
    const ghsl = this.ghsl!;
    const epoch = nearestEpoch(new Date().getUTCFullYear());
    const grid = emptyGrid(bbox);
    const read = ghsl.read(bbox, epoch, "3ss", (w, s, e, n, people) =>
      addCell(grid, (w + e) / 2, (s + n) / 2, people),
    );
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), waitMs)));
    try {
      const got = await Promise.race([read, late]);
      if (got === "late") {
        read.catch(() => undefined);
        const p = ghsl.progress(ghsl.urls(bbox, epoch, "3ss"));
        return {
          status: "loading",
          reason: "The GHSL population grid of the area is being downloaded to the server",
          countries: codes,
          progress: { receivedBytes: p?.receivedBytes ?? 0, totalBytes: p?.totalBytes ?? null },
        };
      }
    } catch (e) {
      return { status: "unavailable", reason: `GHSL: ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      clearTimeout(timer);
    }
    this.log.warn(`People counts for ${bbox.join(",")} came from GHSL: WorldPop could not give them`);
    return {
      status: "ready",
      grid: gridOut(grid),
      source: {
        id: "ghsl_r2023a",
        name: GHSL_SOURCE.name,
        dataset: GHSL_SOURCE.dataset,
        url: GHSL_SOURCE.url,
        licence: GHSL_SOURCE.licence,
        year: epoch,
        countries: codes,
        citation: GHSL_SOURCE.citation,
      },
    };
  }

  /** Purpose: the people per cell from Meta's 30 m maps, summed into the 100 m cells (`grid`'s third source). */
  private async hrslGrid(bbox: Bbox, codes: string[]): Promise<PopulationAnswer> {
    const grid = emptyGrid(bbox);
    let files: number;
    try {
      ({ files } = await this.hrsl!.read(bbox, (w, s, e, n, people) =>
        addCell(grid, (w + e) / 2, (s + n) / 2, people),
      ));
    } catch (e) {
      return {
        status: "unavailable",
        reason: `Meta's population maps: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
    if (!files) return { status: "unavailable", reason: "Meta's population maps do not cover the area." };
    this.log.warn(
      `People counts for ${bbox.join(",")} came from Meta's maps: WorldPop and GHSL could not give them`,
    );
    return {
      status: "ready",
      grid: gridOut(grid),
      source: { ...HRSL_SOURCE, year: null, countries: codes },
    };
  }

  /**
   * Purpose: the countries (ISO 3166-1 alpha-3) at the corners and the centre of a box, from the borders shipped
   * with the app, so a project works offline; from OpenStreetMap through Overpass too when those place a point
   * in no country, keeping the borders' codes when Overpass fails. `deadlineMs` takes the place of the Overpass client's deadline (an import in the
   * background waits longer).
   */
  countriesOf(b: Bbox, deadlineMs?: number): Promise<string[]> {
    const key = b.map((v) => v.toFixed(3)).join(",");
    let p = this.countryCache.get(key);
    if (!p) {
      p = borderCodesAt(boxPoints(b)).then(async ({ codes, missed }) => {
        if (!missed) return codes;
        // A point the borders place in no country is asked of Overpass; without it, the borders' codes stand.
        try {
          const live = countries(
            await this.overpass.run(countryQuery(b), undefined, undefined, { deadlineMs }),
          );
          return [...new Set([...codes, ...live])].sort();
        } catch (e) {
          if (codes.length) return codes;
          throw e;
        }
      });
      p.catch(() => this.countryCache.delete(key));
      if (this.countryCache.size > 512) this.countryCache.delete(this.countryCache.keys().next().value!);
      this.countryCache.set(key, p);
    }
    return p;
  }
}

/** Purpose: add people to the lattice cell holding a point; points outside the grid are left out. */
function addCell(grid: ReturnType<typeof emptyGrid>, lon: number, lat: number, people: number): void {
  const c = Math.floor((lon + 180) / CELL_DEG) - grid.c0;
  const r = Math.floor((lat + 90) / CELL_DEG) - grid.r0;
  if (c < 0 || r < 0 || c >= grid.nx || r >= grid.ny) return;
  grid.people[r * grid.nx + c]! += people;
}

/** Purpose: a grid as answers carry it, people to two decimals. */
function gridOut(grid: ReturnType<typeof emptyGrid>) {
  return {
    x0: grid.x0,
    y0: grid.y0,
    dx: grid.dx,
    dy: grid.dy,
    nx: grid.nx,
    ny: grid.ny,
    people: Array.from(grid.people, (v) => Math.round(v * 100) / 100),
  };
}

/** Purpose: the box of a GeoJSON envelope polygon (`ST_AsGeoJSON(ST_Envelope(…))`), or null. */
function boxOfEnvelope(json: string | null): Bbox | null {
  if (!json) return null;
  try {
    const ring = (JSON.parse(json) as { coordinates: [number, number][][] }).coordinates[0] ?? [];
    if (!ring.length) return null;
    const xs = ring.map((p) => p[0]);
    const ys = ring.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  } catch {
    return null;
  }
}
