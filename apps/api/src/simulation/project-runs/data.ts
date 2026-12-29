/**
 * The data calls of the project runs bundle (apps/api/src/simulation/project-runs.ts is the service): what the
 * thread asks for as the page asks the API, answered by the same services with the same project-kept figures.
 */
import { BenefitsService } from "../../benefits/benefits.service";
import { EconomyService, economyChecked, namesCountry } from "../../economy/economy.service";
import { projectArea } from "../../projects/project-area";
import { GebcoClient } from "../../gateway/gebco.client";
import { PopulationService } from "../../population/population.service";
import { TerrainService } from "../../terrain/terrain.service";
import { type Database } from "../../db/database";
import { AreaDetailService } from "../../geodata/area-detail";
import { factKey, keptCountryFact, ProjectDataCache } from "../../projects/data-cache";
import { StreetNetworkService } from "../../street-network/street-network.service";
import { type DataCall } from "./thread";

/** Heights read in one call of the terrain service (as the terrain endpoint takes at most). */
const HEIGHTS_PER_CALL = 20_000;

/** The page's data calls for one project, as ProjectRunsService's builds ask them (ProjectRunsService.data). */
export class ProjectRunsData {
  constructor(
    private readonly benefits: BenefitsService,
    private readonly streets: StreetNetworkService,
    private readonly kept?: ProjectDataCache,
    private readonly details?: AreaDetailService,
    private readonly economy?: EconomyService,
    private readonly terrain?: TerrainService,
    private readonly db?: Database,
    private readonly gebco?: GebcoClient | null,
    private readonly people?: PopulationService,
  ) {}

  /** Purpose: a figure kept with the project as the page's route keeps it (live without the cache). */
  private async keptFact<T>(
    projectId: string,
    key: string,
    live: () => Promise<T>,
    keep?: (body: string) => boolean,
  ): Promise<T> {
    if (!this.kept) return live();
    const r = await this.kept.through(
      projectId,
      "facts",
      key,
      async () => JSON.stringify(await live()),
      keep,
    );
    return JSON.parse(r.body) as T;
  }

  /**
   * Purpose: the page's data calls for one project, answered as the API's routes answer the page: country
   * figures kept with the project, WorldPop population, and the buildings and places of a tile from the project's
   * import (none for a tile held at main roads only).
   */
  data(projectId: string): DataCall {
    return async (name, args) => {
      switch (name) {
        case "indicators": {
          const code = String(args[0]);
          return keptCountryFact(this.kept, projectId, code, factKey.benefitIndicators, () =>
            this.benefits.indicators(code),
          );
        }
        case "countryAt": {
          const economy = this.economy;
          if (!economy) throw new Error("country look-up is not available");
          const [lon, lat] = args[0] as [number, number];
          return this.keptFact(
            projectId,
            factKey.countryAt(lon, lat),
            () => economy.countryAt(lon, lat),
            namesCountry,
          );
        }
        case "economy": {
          const economy = this.economy;
          if (!economy) throw new Error("country figures are not available");
          const [code, base] = [String(args[0]), Number(args[1])];
          return keptCountryFact(
            this.kept,
            projectId,
            code,
            (c) => factKey.economy(c, base),
            () => economy.economy(code, base),
            economyChecked,
          );
        }
        case "appraisal": {
          const economy = this.economy;
          if (!economy) throw new Error("country figures are not available");
          const code = String(args[0]);
          return keptCountryFact(this.kept, projectId, code, factKey.appraisalFacts, () =>
            economy.appraisalFacts(code),
          );
        }
        case "heights": {
          const terrain = this.terrain;
          if (!terrain) throw new Error("terrain heights are not available");
          const points = args[0] as [number, number][];
          const out: (number | null)[] = [];
          for (let i = 0; i < points.length; i += HEIGHTS_PER_CALL)
            out.push(...(await terrain.points(points.slice(i, i + HEIGHTS_PER_CALL), projectId)));
          return out;
        }
        case "terrainTiles": {
          // Whole tiles of the rail engine, kept between the agents' railway changes (TerrainService).
          const terrain = this.terrain;
          if (!terrain) throw new Error("terrain heights are not available");
          return terrain.tileHeights(projectId, args[0] as { key: string; points?: [number, number][] }[]);
        }
        case "terrainTilesKept": {
          // The keys of the tiles kept above, so the build gets them before it first builds.
          const terrain = this.terrain;
          return terrain ? terrain.keptTileKeys(projectId) : [];
        }
        case "water": {
          const [w, so, e, n] = (args[0] as number[]).map(Number);
          return JSON.parse(await this.streets.water([w!, so!, e!, n!], projectId)) as unknown;
        }
        case "waterCrossings": {
          const [w, so, e, n] = (args[0] as number[]).map(Number);
          return JSON.parse(await this.streets.waterCrossings([w!, so!, e!, n!])) as unknown;
        }
        case "profiles": {
          // As the terrain profile route answers the page's cable car tool.
          const terrain = this.terrain;
          if (!terrain) throw new Error("terrain heights are not available");
          const lines = args[0] as [number, number][][];
          const spacingM = Number(args[1]);
          const [{ profiles }, crossings] = await Promise.all([
            terrain.profilesWithSources(lines, spacingM, projectId),
            args[2] ? terrain.buildings(lines, projectId) : null,
          ]);
          return {
            spacingM,
            lines: profiles.map((samples, i) => ({
              lengthM: samples[samples.length - 1]?.distM ?? 0,
              samples,
              ...(crossings ? { buildings: crossings[i] } : {}),
            })),
          };
        }
        case "depths": {
          // As the depth route answers the page's ferry tool: depths the project asked for before are kept with it.
          const points = args[0] as [number, number][];
          const keys = points.map(([lon, lat]) => factKey.depth(lon, lat));
          const have = this.kept
            ? await this.kept.getMany(projectId, "facts", [...new Set(keys)])
            : new Map<string, string>();
          const missing = points.filter((_, i) => !have.has(keys[i]!));
          if (missing.length) {
            if (!this.gebco) throw new Error("water depths are turned off on this instance");
            const got = await this.gebco.depths(missing);
            const fresh = new Map<string, string>();
            missing.forEach(([lon, lat], i) =>
              fresh.set(factKey.depth(lon, lat), JSON.stringify(got[i] ?? null)),
            );
            if (this.kept) await this.kept.putMany(projectId, "facts", [...fresh]);
            for (const [k, v] of fresh) have.set(k, v);
          }
          return keys.map((k) => JSON.parse(have.get(k) ?? "null") as number | null);
        }
        case "populationGrid": {
          // As the project's population grid route answers the page's noise map.
          if (!this.people) throw new Error("population data is not available");
          const b = (args[0] as number[]).map(Number) as [number, number, number, number];
          return await this.people.gridFor(b, projectId);
        }
        case "railArea": {
          // As the rail area route answers the page's take-over tool, with the import and the project area.
          const got = await this.streets.railAreaWithImport(projectId);
          const area = this.db ? await projectArea(this.db, projectId) : null;
          return got ? { ...got, area: (area?.polygons ?? []).map((p) => p.ring) } : null;
        }
        case "streetTile": {
          const [x, y] = [Number(args[0]), Number(args[1])];
          const main = (await this.details?.isMain(projectId, x, y)) ?? false;
          return await this.streets.tile(x, y, projectId, undefined, main);
        }
        case "population":
          return this.benefits.population(args[0] as { id: string; ring: [number, number][] }[]);
        case "buildingTile":
        case "placeTile": {
          const [x, y] = [Number(args[0]), Number(args[1])];
          const building = name === "buildingTile";
          if (await this.details?.isMain(projectId, x, y)) return [];
          const text = building
            ? await this.streets.buildingTile(x, y, projectId, () => undefined)
            : await this.streets.placeTile(x, y, projectId, () => undefined);
          const body = JSON.parse(text) as { buildings?: unknown[]; places?: unknown[] };
          return (building ? body.buildings : body.places) ?? [];
        }
        case "osmAreas": {
          const [lon, lat] = args[0] as [number, number];
          return this.keptFact(projectId, factKey.osmAreas(lon, lat, false), () =>
            this.benefits.areasAt(lon, lat, false),
          );
        }
        default:
          throw new Error(`no data call ${name}`);
      }
    };
  }
}
