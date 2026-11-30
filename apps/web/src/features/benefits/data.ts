/**
 * Location data for the benefit tables (ADR-0040), through the MobSimLab API: World Bank country figures,
 * WorldPop population of station catchments, OpenStreetMap buildings and places (schools, universities,
 * hospitals, clinics) by zoom-14 tile, and the OpenStreetMap areas a region can be imported from.
 */
import { limitMapData } from "../../geodata/mapRequests";
import { BUILDING_TILE_ZOOM, buildingTiles } from "../noise/buildings";
import type { BuildingIn, CountryFigures, PlaceIn } from "./model";
import type { LonLat } from "./regions";
import { withProject, withProjectFacts } from "../../geodata/projectData";
import { csrfHeader } from "../../session/csrf";
import { withApiMsg } from "../../i18n/engine";

/** World Bank figures as the API answers them (benefits.service.ts). */
export interface BenefitIndicators {
  iso3: string;
  gdpPerCapita: { year: number; value: number } | null;
  employmentRatio: { year: number; value: number } | null;
  under15Share: { year: number; value: number } | null;
  population: { year: number; value: number } | null;
  source: { name: string; licence: string; url: string };
}

export interface PopulationAnswer {
  /** The WorldPop year of the counts; null when no station area was answered. */
  year: number | null;
  populations: Record<string, number | null>;
  failed: number;
  /** Why station areas were not answered, e.g. a country grid still downloading to the server. */
  reasons: string[];
  source: { name: string; licence: string; url: string };
}

export interface OsmArea {
  id: string;
  name: string;
  kind: string;
  adminLevel: number | null;
  ring: LonLat[];
  areaKm2: number;
}

/** The calls the benefit tables and the region tool make; tests pass their own. */
export interface BenefitsApi {
  indicators(code: string): Promise<BenefitIndicators>;
  population(areas: { id: string; ring: LonLat[] }[]): Promise<PopulationAnswer>;
  buildingTile(x: number, y: number): Promise<BuildingIn[]>;
  placeTile(x: number, y: number): Promise<PlaceIn[]>;
  osmAreas(at: LonLat): Promise<OsmArea[]>;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const j = (await res.json().catch(() => undefined)) as { message?: string } | undefined;
    throw withApiMsg(new Error(j?.message ?? `Request failed (${res.status})`), j);
  }
  return (await res.json()) as T;
}

/** The most station areas the API takes in one population request (its schema's limit). */
export const MAX_AREAS = 400;

/**
 * Purpose: the population of any number of station areas, asked `MAX_AREAS` at a time, one request after
 * another, and merged into one answer (a network with 758 stops and bus stops got 400 Bad Request).
 * Inputs: the areas and one request. Output: the merged answer; failures and reasons add up, the year and
 * source are the first answered batch's.
 */
export async function inBatches<A>(
  areas: A[],
  ask: (batch: A[]) => Promise<PopulationAnswer>,
): Promise<PopulationAnswer> {
  if (areas.length <= MAX_AREAS) return ask(areas);
  const answers: PopulationAnswer[] = [];
  for (let i = 0; i < areas.length; i += MAX_AREAS) answers.push(await ask(areas.slice(i, i + MAX_AREAS)));
  const first = answers.find((a) => a.year !== null) ?? answers[0]!;
  return {
    year: first.year,
    populations: Object.assign({}, ...answers.map((a) => a.populations)) as PopulationAnswer["populations"],
    failed: answers.reduce((n, a) => n + a.failed, 0),
    reasons: [...new Set(answers.flatMap((a) => a.reasons))],
    source: first.source,
  };
}

/**
 * Purpose: the benefit API over HTTP, with answers kept for the session. `population`, when given, answers
 * the station catchments instead of the live WorldPop route (the project's own population layer).
 */
export function benefitsApi(
  fetchImpl: typeof fetch = (...a) => fetch(...a),
  population?: BenefitsApi["population"],
): BenefitsApi {
  const cache = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, f: () => Promise<T>): Promise<T> => {
    const hit = cache.get(key);
    if (hit) return hit as Promise<T>;
    const p = f();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
    return p;
  };
  const get = <T>(path: string) =>
    once(path, () => fetchImpl(path, { credentials: "same-origin" }).then((r) => json<T>(r)));
  // Map data that may come live from OpenStreetMap leaves connections free for the rest of the page.
  const getMap = <T>(path: string) =>
    once(path, () =>
      limitMapData(() => fetchImpl(path, { credentials: "same-origin" }).then((r) => json<T>(r))),
    );
  return {
    indicators: (code) =>
      get<BenefitIndicators>(withProjectFacts(`/api/benefits/indicators?code=${encodeURIComponent(code)}`)),
    population: (areas) =>
      once(`pop:${JSON.stringify(areas)}`, () =>
        inBatches(areas, (batch) =>
          population
            ? population(batch)
            : fetchImpl("/api/benefits/population", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json", ...csrfHeader() },
                body: JSON.stringify({ areas: batch }),
              }).then((r) => json<PopulationAnswer>(r)),
        ),
      ),
    buildingTile: (x, y) =>
      getMap<{ buildings?: BuildingIn[] }>(
        withProject(`/api/street-network/building-tiles/${BUILDING_TILE_ZOOM}/${x}/${y}`),
      ).then((r) => r.buildings ?? []),
    placeTile: (x, y) =>
      getMap<{ places?: PlaceIn[] }>(
        withProject(`/api/street-network/place-tiles/${BUILDING_TILE_ZOOM}/${x}/${y}`),
      ).then((r) => r.places ?? []),
    osmAreas: ([lon, lat]) =>
      getMap<{ areas: OsmArea[] }>(
        withProjectFacts(`/api/benefits/osm-areas?lon=${lon.toFixed(6)}&lat=${lat.toFixed(6)}`),
      ).then((r) => r.areas),
  };
}

/** At most this many zoom-14 tiles of buildings and places for one estimate. */
export const MAX_TILES = 60;

/** Purpose: the zoom-14 tiles covering every station's catchment circle, nearest the network's centre first. */
export function catchmentTiles(stations: { at: LonLat; radius: number }[]): [number, number][] {
  const seen = new Map<string, [number, number]>();
  for (const s of stations) for (const t of buildingTiles([s.at], s.radius)) seen.set(`${t[0]}/${t[1]}`, t);
  const tiles = [...seen.values()];
  if (!tiles.length) return tiles;
  const cx = tiles.reduce((a, t) => a + t[0], 0) / tiles.length;
  const cy = tiles.reduce((a, t) => a + t[1], 0) / tiles.length;
  return tiles.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
}

/** Purpose: buildings and places of the tiles, each once, four tiles at a time. Tiles that fail are counted. */
export async function loadTiles(
  api: BenefitsApi,
  tiles: [number, number][],
): Promise<{ buildings: BuildingIn[]; places: PlaceIn[]; failed: number }> {
  const b = new Map<string, BuildingIn>();
  const p = new Map<string, PlaceIn>();
  let failed = 0;
  const queue = [...tiles];
  const worker = async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      const [x, y] = t;
      const [bs, ps] = await Promise.allSettled([api.buildingTile(x, y), api.placeTile(x, y)]);
      if (bs.status === "fulfilled") for (const v of bs.value) b.set(v.id, v);
      else failed++;
      if (ps.status === "fulfilled") for (const v of ps.value) p.set(v.id, v);
      else failed++;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return { buildings: [...b.values()], places: [...p.values()], failed };
}

/**
 * Purpose: the country figures the model uses, from the API's answer (percentages become shares; money in the
 * country's currency times `rate`, into the currency the tables show).
 */
export function countryFigures(ind: BenefitIndicators | null, rate = 1): CountryFigures {
  const share = (v: { value: number } | null | undefined) =>
    v && Number.isFinite(v.value) ? v.value / 100 : null;
  return {
    gdpPerCapita: ind?.gdpPerCapita ? ind.gdpPerCapita.value * rate : null,
    employmentRatio15: share(ind?.employmentRatio),
    under15: share(ind?.under15Share),
  };
}
