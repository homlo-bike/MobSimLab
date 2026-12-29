import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { DATABASE, type Database } from "../db/database";
import { BenefitsService } from "../benefits/benefits.service";
import { EconomyService, economyChecked, namesCountry, type PlaceCountry } from "../economy/economy.service";
import { NagerClient } from "../gateway/nager.client";
import { OpenMeteoClient } from "../gateway/openmeteo.client";
import { factKey, ProjectDataCache } from "./data-cache";
import { type Bbox, drawnPoints, projectArea } from "./project-area";
import { inBackground } from "../logging/activity";
import type { DrawingKind } from "./drawings";
import { ProjectsService } from "./projects.service";

/** A country of the project area with the share of the area's sample points in it. */
export interface AreaCountry {
  iso2: string;
  iso3: string | null;
  name: string;
  /** Share of the sample points, 0 to 1. */
  share: number;
}

/** The countries of the project area: the main one (largest share) is the project's country. */
export interface AreaCountries {
  /** The box they were looked up for; a different area looks them up again. */
  bbox: Bbox;
  main: AreaCountry | null;
  /** Largest first; more than one when the area crosses a border. */
  countries: AreaCountry[];
}

/**
 * Price base year the cost tables ask the economy figures for (the library's `cost.price_base_year`,
 * apps/web/src/features/costs/defaults.generated.json; a test keeps the two the same).
 */
export const PRICE_BASE_YEAR = 2023;

/** Shortest time between two look-ups of one project's facts that did not change its area, ms. */
const RETRY_MS = 10 * 60_000;

/**
 * The ProjectsService instances a listener for the first thing drawn is registered with: the service is provided
 * in two modules (app.module.ts and agents.module.ts), and one listener is enough.
 */
const listening = new WeakSet<ProjectsService>();

/** How long a drawn point found at sea is not asked again, ms. */
const SEA_MS = 6 * 3600_000;

/** Sample points across the box per side (n × n points). */
const GRID = 3;

/**
 * Purpose: points to ask the country of: the box centre, the middle of each polygon of the area, and a grid over
 * the box kept to the points inside the polygons when there are polygons (else the whole grid).
 */
export function samplePoints(
  bbox: Bbox,
  regions: readonly { ring: readonly [number, number][] }[],
): [number, number][] {
  const [w, s, e, n] = bbox;
  const grid: [number, number][] = [];
  for (let i = 0; i < GRID; i++)
    for (let j = 0; j < GRID; j++)
      grid.push([w + ((i + 0.5) / GRID) * (e - w), s + ((j + 0.5) / GRID) * (n - s)]);
  const inside = regions.length ? grid.filter((p) => regions.some((r) => inRing(p, r.ring))) : grid;
  const centre: [number, number] = [(w + e) / 2, (s + n) / 2];
  const middles = regions.map((r) => {
    const pts = r.ring.slice(0, -1);
    return [
      pts.reduce((a, p) => a + p[0], 0) / Math.max(1, pts.length),
      pts.reduce((a, p) => a + p[1], 0) / Math.max(1, pts.length),
    ] as [number, number];
  });
  return [centre, ...middles, ...inside.filter((p) => p[0] !== centre[0] || p[1] !== centre[1])];
}

/** Purpose: the countries of the sample points with their shares, largest first (sea points left out). */
export function countryShares(places: readonly PlaceCountry[]): AreaCountry[] {
  const by = new Map<string, { c: PlaceCountry; n: number }>();
  let total = 0;
  for (const c of places) {
    if (!c.iso2 || !c.name) continue;
    total++;
    const x = by.get(c.iso2);
    if (x) x.n++;
    else by.set(c.iso2, { c, n: 1 });
  }
  return [...by.values()]
    .sort((a, b) => b.n - a.n)
    .map(({ c, n }) => ({
      iso2: c.iso2!,
      iso3: c.iso3,
      name: c.name!,
      share: Math.round((n / total) * 100) / 100,
    }));
}

function inRing([x, y]: [number, number], ring: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * The location facts of a project, looked up once and kept on the project (#140 step 3): the countries of its area
 * (the main one by share of the area, and a note when the area crosses a border), the project's country's public
 * holidays for this year and the next, the climate at the area's centre, and the project's country's figures the
 * tables use (currency, exchange rate and price levels, GDP per capita, employment, population). Kept in the project's data cache
 * under the keys the calendar and economy endpoints read through, so the tools find them there.
 *
 * The project's country (migration 0060) is the one the planner chose, else the country of the first thing drawn,
 * else the main country of the area: whichever was found first is kept, so it does not change as the network or
 * the area grows.
 */
@Injectable()
export class AreaFactsService {
  private readonly log = new Logger("AreaFacts");
  private readonly running = new Set<string>();
  /** When each project's facts were last looked up, so a failing look-up is not repeated on every request. */
  private readonly tried = new Map<string, number>();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly kept: ProjectDataCache,
    @Optional() private readonly economy?: EconomyService,
    @Optional() private readonly nager?: NagerClient,
    @Optional() private readonly openMeteo?: OpenMeteoClient,
    @Optional() private readonly benefits?: BenefitsService,
    @Optional() private readonly projects?: ProjectsService,
  ) {
    if (projects && !listening.has(projects)) {
      listening.add(projects);
      projects.onDrawingSaved((id, kind, doc) => this.firstItem(id, kind, doc));
      projects.onCountryChanged((id, code) => this.countryChanged(id, code));
    }
  }

  /** Projects known to have a country, so later saves skip the database read. */
  private readonly withCountry = new Set<string>();
  /** Drawn points found at sea (rounded to about 100 m), with when, so saves do not ask Overpass again. */
  private readonly sea = new Map<string, number>();

  /**
   * Purpose: after the planner set or cleared the project's country: a cleared one is found again (from the
   * area, else from what is drawn), a chosen one gets its facts. In the background.
   */
  countryChanged(projectId: string, code: string | null): void {
    this.withCountry.delete(projectId);
    if (code) {
      this.withCountry.add(projectId);
      inBackground(`country facts ${projectId}`, () => this.countryFacts(projectId, code, null)).catch(
        (e: unknown) => this.log.warn(`Project ${projectId}: ${(e as Error).message}`),
      );
      return;
    }
    inBackground(`country again ${projectId}`, () => this.findAgain(projectId)).catch((e: unknown) =>
      this.log.warn(`Project ${projectId}: ${(e as Error).message}`),
    );
  }

  /**
   * Purpose: find a cleared country again: from the area when the project has one, else from the first point on
   * land of the railway, then of the other parts drawn. Output: the country kept, or null.
   */
  async findAgain(projectId: string): Promise<string | null> {
    if (await projectArea(this.db, projectId)) {
      this.lookUp(projectId, true);
      return null;
    }
    const rows = await this.db
      .selectFrom("project.drawing")
      .select(["kind", "doc"])
      .where("project_id", "=", projectId)
      .execute();
    rows.sort((a, b) => Number(b.kind === "railway") - Number(a.kind === "railway"));
    for (const r of rows) {
      const found = await this.firstItemNow(projectId, r.kind as DrawingKind, r.doc);
      if (found || this.withCountry.has(projectId)) return found;
    }
    return null;
  }

  /**
   * Purpose: the area's main country, already looked up, is kept as the project's country when it has none
   * (projects whose area was looked up before the project kept a country). In the background; the database is
   * read once per project a run.
   */
  areaCountryKnown(projectId: string, countries: AreaCountries): void {
    const main = countries.main;
    if (!main || !this.projects || this.withCountry.has(projectId)) return;
    const key = `area:${projectId}`;
    if (this.running.has(key)) return;
    this.running.add(key);
    inBackground(`area country ${projectId}`, async () => {
      if (await this.projects!.keepFoundCountry(projectId, main.iso2, "area"))
        await this.countryFacts(projectId, main.iso2, main.iso3);
      this.withCountry.add(projectId);
    })
      .catch((e: unknown) => this.log.warn(`Project ${projectId}: ${(e as Error).message}`))
      .finally(() => this.running.delete(key));
  }

  /**
   * Purpose: after a saved drawing, keep the country of the first thing drawn when the project has no country
   * yet, then look up its facts (holidays, economy figures). In the background; at most one at a time per project.
   * Inputs: the project, the kind of part saved and its document.
   */
  firstItem(projectId: string, kind: DrawingKind, doc: unknown): void {
    if (!this.economy || !this.projects || this.withCountry.has(projectId)) return;
    const key = `first:${projectId}`;
    if (this.running.has(key)) return;
    this.running.add(key);
    inBackground(`first item country ${projectId}`, () => this.firstItemNow(projectId, kind, doc))
      .catch((e: unknown) => this.log.warn(`Project ${projectId}: ${(e as Error).message}`))
      .finally(() => this.running.delete(key));
  }

  /** Purpose: firstItem's work. Output: the country kept, or null (one was known, nothing drawn, or at sea). */
  async firstItemNow(projectId: string, kind: DrawingKind, doc: unknown): Promise<string | null> {
    if (!this.economy || !this.projects) return null;
    if (await this.projects.countryOf(projectId)) {
      this.withCountry.add(projectId);
      return null;
    }
    // A project with an area takes the area's main country, not the first point of the part just saved, which
    // can lie across a border.
    const area = await projectArea(this.db, projectId);
    if (area) {
      const known = await this.countries(projectId, area.bbox);
      if (known?.main && (await this.projects.keepFoundCountry(projectId, known.main.iso2, "area"))) {
        this.withCountry.add(projectId);
        await this.countryFacts(projectId, known.main.iso2, known.main.iso3);
        return known.main.iso2.toUpperCase();
      }
      if (!known) this.lookUp(projectId);
      return null;
    }
    // The points of the part saved, in the order drawn: the first one on land names the country.
    const points = drawnPoints({ [kind]: doc }).slice(0, 5);
    for (const [lon, lat] of points) {
      const at = `${lon.toFixed(3)},${lat.toFixed(3)}`;
      const seaSince = this.sea.get(at);
      if (seaSince !== undefined && Date.now() - seaSince < SEA_MS) continue;
      let place: PlaceCountry;
      try {
        const r = await this.kept.through(
          projectId,
          "facts",
          factKey.countryAt(lon, lat),
          async () => JSON.stringify(await this.economy!.countryAt(lon, lat)),
          namesCountry,
        );
        place = JSON.parse(r.body) as PlaceCountry;
      } catch {
        continue;
      }
      if (!place.iso2) {
        if (this.sea.size > 10_000) this.sea.clear();
        this.sea.set(at, Date.now());
        continue;
      }
      if (await this.projects.keepFoundCountry(projectId, place.iso2, "first_item")) {
        this.withCountry.add(projectId);
        await this.countryFacts(projectId, place.iso2, place.iso3);
        return place.iso2.toUpperCase();
      }
      this.withCountry.add(projectId);
      return null;
    }
    return null;
  }

  /** Purpose: the countries kept for the project's current area, or null (not looked up yet, or the area changed). */
  async countries(projectId: string, bbox: Bbox | null): Promise<AreaCountries | null> {
    if (!bbox) return null;
    const body = await this.kept.get(projectId, "facts", factKey.areaCountries);
    if (!body) return null;
    const c = JSON.parse(body) as AreaCountries;
    // An area kept with no country (a lookup that failed before builds that skip those) is looked up again.
    if (!c.countries?.length) return null;
    return c.bbox.every((v, i) => Math.abs(v - bbox[i]!) < 1e-9) ? c : null;
  }

  /**
   * Purpose: look up the area's facts and keep them, in the background; at most one look-up per project at a
   * time. Each fact that cannot be looked up now is left for the tools to fetch (and keep) later.
   */
  lookUp(projectId: string, force = false): void {
    if (this.running.has(projectId)) return;
    const last = this.tried.get(projectId);
    if (!force && last !== undefined && Date.now() - last < RETRY_MS) return;
    if (this.tried.size > 10_000) this.tried.clear();
    this.tried.set(projectId, Date.now());
    this.running.add(projectId);
    inBackground(`area facts ${projectId}`, () => this.lookUpNow(projectId))
      .catch((e: unknown) => this.log.warn(`Project ${projectId}: ${(e as Error).message}`))
      .finally(() => this.running.delete(projectId));
  }

  /** Purpose: look up and keep the area's facts. Output: the countries, or null without an area. */
  async lookUpNow(projectId: string): Promise<AreaCountries | null> {
    const area = await projectArea(this.db, projectId);
    if (!area) {
      // No area: the project's country, when it has one, still gets its facts.
      const own = await this.projects?.countryOf(projectId);
      if (own) await this.countryFacts(projectId, own.code, null);
      return null;
    }
    const places: PlaceCountry[] = [];
    if (this.economy)
      for (const [lon, lat] of samplePoints(area.bbox, area.polygons)) {
        try {
          const r = await this.kept.through(
            projectId,
            "facts",
            factKey.countryAt(lon, lat),
            async () => JSON.stringify(await this.economy!.countryAt(lon, lat)),
            namesCountry,
          );
          places.push(JSON.parse(r.body) as PlaceCountry);
        } catch {
          // A point that cannot be asked now does not count.
        }
      }
    const countries = countryShares(places);
    const out: AreaCountries = { bbox: area.bbox, main: countries[0] ?? null, countries };
    // Kept once a country is known: an area where no point found one is looked up again later.
    if (countries.length) await this.kept.put(projectId, "facts", factKey.areaCountries, JSON.stringify(out));
    // The project's country: the one it has, else the area's main country, kept from now on.
    let own = (await this.projects?.countryOf(projectId)) ?? null;
    if (!own && out.main && (await this.projects?.keepFoundCountry(projectId, out.main.iso2, "area")))
      own = { code: out.main.iso2.toUpperCase(), source: "area" };
    const code = own?.code ?? out.main?.iso2 ?? null;
    // Its alpha-3 code when the area names it, as the tables ask with.
    const iso3 = code
      ? (countries.find((c) => c.iso2.toUpperCase() === code.toUpperCase())?.iso3 ?? null)
      : null;
    const tries: Promise<unknown>[] = [];
    if (code) tries.push(this.countryFacts(projectId, code, iso3));
    if (this.openMeteo) {
      const [w, s, e, n] = area.bbox;
      const lat = Math.round(((s + n) / 2) * 10) / 10;
      const lon = Math.round(((w + e) / 2) * 10) / 10;
      tries.push(
        this.kept.through(projectId, "facts", factKey.climate(lat, lon), async () =>
          JSON.stringify(await this.openMeteo!.climate(lat, lon)),
        ),
      );
    }
    await Promise.allSettled(tries);
    return out;
  }

  /**
   * Purpose: look up and keep a country's facts for a project: its public holidays this year and next, and the
   * figures the tables use, under the code they ask with (ISO alpha-3 when known, else alpha-2). Each fact that
   * cannot be looked up now is left for the tools to fetch (and keep) later.
   */
  async countryFacts(projectId: string, iso2: string, iso3: string | null): Promise<void> {
    const year = new Date().getUTCFullYear();
    const tries: Promise<unknown>[] = [];
    if (this.nager)
      for (const y of [year, year + 1])
        tries.push(
          this.kept.through(projectId, "facts", factKey.holidays(iso2, y), async () =>
            JSON.stringify(await this.nager!.holidays(iso2, y)),
          ),
        );
    // The tables ask with the alpha-3 code: taken from the World Bank's list when the caller does not know it.
    if (!iso3 && this.economy)
      try {
        const list = await this.kept.through(projectId, "facts", factKey.economyCountries, async () =>
          JSON.stringify(await this.economy!.countries()),
        );
        const all = JSON.parse(list.body) as { iso2: string; iso3: string }[];
        iso3 = all.find((c) => c.iso2?.toUpperCase() === iso2.toUpperCase())?.iso3 ?? null;
      } catch {
        // Kept under the alpha-2 code: the tables fetch it themselves if they ask otherwise.
      }
    const code = iso3 ?? iso2;
    if (this.economy)
      tries.push(
        this.kept.through(projectId, "facts", factKey.economyCountries, async () =>
          JSON.stringify(await this.economy!.countries()),
        ),
        this.kept.through(
          projectId,
          "facts",
          factKey.economy(code, PRICE_BASE_YEAR),
          async () => JSON.stringify(await this.economy!.economy(code, PRICE_BASE_YEAR)),
          economyChecked,
        ),
      );
    if (this.benefits)
      tries.push(
        this.kept.through(projectId, "facts", factKey.benefitIndicators(code), async () =>
          JSON.stringify(await this.benefits!.indicators(code)),
        ),
      );
    await Promise.allSettled(tries);
  }
}
