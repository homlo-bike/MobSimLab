/**
 * The noise map's calculation (ADR-0038 steps N2 and N3), the same wherever it runs: in the GIS tab's Noise map
 * panel (NoiseMap.tsx) and on the server for agents (server/noiseRun.ts). The sources of one or two designs at a
 * level of detail, the OSM buildings round them, the terrain, the people in the buildings, the estimate of each
 * design on one grid and the difference between them.
 */
import { tNow } from "../../i18n/i18n";
import { engineErrorText } from "../../i18n/engine";
import type { RailEngineLoader } from "../railways/types";
import type { HeightsFetcher as RailHeights } from "../railways/terrainTiles";
import { paramNumber } from "../../workspace/preferences";
import { type BuildingTileFetcher, corridorTiles, loadBuildings, MAX_BUILDING_TILES } from "./buildings";
import { Corridor } from "./corridor";
import { differenceLevels, differencePixels } from "./difference";
import type { NoiseLevels, NoiseRunner } from "./engine";
import { coverPoints, type Design, designSources, type RoadRunInput } from "./inputs";
import { buildingsBbox, type PopulationAnswer, type PopulationSource } from "./population";
import { type Computed, type Difference, type Done, FROM_DB } from "./result";
import { type HeightsFetcher, loadTerrain, terrainPlan } from "./terrain";
import type {
  InputLevel,
  NoiseBuilding,
  NoiseInput,
  NoisePointSource,
  NoisePopulation,
  NoiseTerrain,
  NoiseView,
} from "./types";

/** A design to compute: its name, its street lines and railway, and its cable car and ferry sources. */
export interface NoiseDesign {
  name: string;
  design: Design;
  points: NoisePointSource[];
}

/** What to compute. */
export interface NoiseJob {
  main: NoiseDesign;
  /** The design compared to, or null. */
  other: NoiseDesign | null;
  level: InputLevel;
  withBuildings: boolean;
  withTerrain: boolean;
  /** Project preferences: `noise.*` values replace the plugin's assumptions. */
  preferences?: Record<string, number>;
}

/** How a step under way is shown: its text, its number and the number of steps, and more about it. */
export type NoiseStep = (text: string, index: number, steps: number) => void;

/** What the calculation uses. */
export interface NoiseDeps {
  loadRail: RailEngineLoader;
  fetchTile: BuildingTileFetcher;
  fetchTerrain: HeightsFetcher;
  runNoise: NoiseRunner;
  /** Ground heights under the railway (timetabled and simulated levels); absent: the terrain API. */
  railHeights?: RailHeights;
  /** The road run of a design for the simulated level (0 the main design, 1 the other), or null. */
  roadRun(side: 0 | 1): Promise<RoadRunInput | null>;
  /** The people in a box round the buildings (the panel waits for a first WorldPop download here). */
  people(box: [number, number, number, number], near: NoiseBuilding[]): Promise<PopulationAnswer>;
  signal?: AbortSignal;
  step?: NoiseStep;
  progress?: (done: number, total: number) => void;
}

/** Purpose: `p`, or a rejection with the signal's reason as soon as it aborts (the request itself runs on). */
export function abortable<T>(p: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Purpose: the difference map of two estimates on one grid, or null when either has no grid levels. */
export function differenceOf(
  view: NoiseView,
  a: NoiseLevels | null,
  b: NoiseLevels | null,
): Difference | null {
  const img = view.image;
  if (!img || !a || !b || a.lden.length !== b.lden.length || a.lden.length !== img.width * img.height)
    return null;
  const levels = {
    lden: differenceLevels(a.lden, b.lden, FROM_DB.lden),
    lnight: differenceLevels(a.lnight, b.lnight, FROM_DB.lnight),
  };
  return {
    levels,
    pixels: {
      lden: differencePixels(levels.lden, img.width, img.height),
      lnight: differencePixels(levels.lnight, img.width, img.height),
    },
  };
}

/**
 * Purpose: work out the noise map of a design, and of the design it is compared to.
 * Output: the finished map, or `{ error }` when there is nothing to compute. Throws when a step fails or the
 * signal aborts.
 */
export async function computeNoise(job: NoiseJob, deps: NoiseDeps): Promise<Done | { error: string }> {
  const { main, other, level, withBuildings, withTerrain, preferences } = job;
  const { signal } = deps;
  const steps = 2 + (withBuildings ? 2 : 0) + (withTerrain ? 1 : 0) + (other ? 1 : 0);
  let index = 0;
  const step = (text: string) => {
    signal?.throwIfAborted();
    deps.step?.(text, index, steps);
  };
  index++;
  step(tNow("noise.collecting"));
  const notes: string[] = [];
  const collect = async (d: NoiseDesign, side: 0 | 1) => {
    const roadRun = level === "simulated" ? await deps.roadRun(side) : null;
    const got = await designSources(d.design, level, deps.loadRail, roadRun, deps.railHeights);
    notes.push(...got.notes.map((n) => (other ? `${d.name}: ${n}` : n)));
    return got.lines;
  };
  const linesA = await abortable(collect(main, 0), signal);
  const linesB = other ? await abortable(collect(other, 1), signal) : null;
  signal?.throwIfAborted();
  const mainPoints = main.points;
  const otherPoints = other?.points ?? [];
  if (!linesA.length && !linesB?.length && !mainPoints.length && !otherPoints.length)
    return { error: tNow("noise.drawFirst") };
  let buildings: NoiseBuilding[] | null = null;
  // The lines one by one, so the buildings and terrain are loaded along them, not over the box round them.
  const paths = [
    ...[...linesA, ...(linesB ?? [])].map((l) => l.points),
    ...[...mainPoints, ...otherPoints].map((x) => (x.path && x.path.length >= 2 ? x.path : [x.p])),
  ];
  const reach = paramNumber("noise.map_reach_m", preferences);
  if (withBuildings) {
    index++;
    const near = new Corridor(paths, reach);
    const tiles = corridorTiles(near);
    if (tiles.length > MAX_BUILDING_TILES) {
      notes.push(tNow("noise.tooLarge", { tiles: tiles.length, max: MAX_BUILDING_TILES }));
    } else {
      step(tNow("noise.loadingBuildings"));
      deps.progress?.(0, 1);
      buildings = await abortable(
        loadBuildings(tiles, deps.fetchTile, deps.progress, signal, (b) => near.touches(b.ring)),
        signal,
      );
    }
  }
  let terrain: NoiseTerrain | null = null;
  if (withTerrain) {
    index++;
    const plan = terrainPlan(paths, reach);
    if (!plan) {
      notes.push(tNow("noise.terrainTooLarge"));
    } else {
      step(tNow("noise.loadingTerrain"));
      deps.progress?.(0, 1);
      try {
        terrain = await abortable(loadTerrain(plan, deps.fetchTerrain, deps.progress, signal), signal);
      } catch (err) {
        if (signal?.aborted) throw err;
        notes.push(tNow("noise.terrainDown", { error: engineErrorText(err) }));
      }
    }
  }
  let population: NoisePopulation | null = null;
  let people: PopulationSource | null = null;
  if (withBuildings) index++;
  const bbox = buildings?.length ? buildingsBbox(buildings) : null;
  if (bbox) {
    step(tNow("noise.loadingPopulation"));
    try {
      const a = await deps.people(bbox, buildings ?? []);
      if (a.status === "ready") [population, people] = [a.grid, a.source];
      else if (a.status === "loading")
        notes.push(tNow("noise.popDownloading", { countries: a.countries.join(", ") }));
      else notes.push(tNow("noise.popUnavailable", { reason: a.reason }));
    } catch (err) {
      if (signal?.aborted) throw err;
      notes.push(tNow("noise.popUnavailable", { reason: engineErrorText(err) }));
    }
  }
  const common: Omit<NoiseInput, "lines"> = {
    grid: true,
    grid_reach_m: reach,
    buildings: buildings ?? [],
    terrain,
    population,
    input_level: level,
    overrides: Object.fromEntries(
      Object.entries(preferences ?? {}).filter(([k, v]) => k.startsWith("noise.") && Number.isFinite(v)),
    ),
  };
  // Compared scenarios share one grid: the same cover points and projection origin.
  if (linesB) {
    // A ferry leg along its whole path: the engine computes only the cells within reach of these points.
    const cover = coverPoints([
      ...linesA,
      ...linesB,
      ...[...mainPoints, ...otherPoints].map((x) => ({
        points: x.path && x.path.length >= 2 ? x.path : [x.p],
      })),
    ]);
    Object.assign(common, { grid_cover: cover, origin: cover[0] });
  }
  index++;
  step(tNow(linesB ? "noise.computingOf" : "noise.computing", { name: main.name }));
  const a = await deps.runNoise({ ...common, lines: linesA, point_sources: mainPoints }, FROM_DB, signal);
  signal?.throwIfAborted();
  let b: Computed | null = null;
  let difference: Difference | null = null;
  if (linesB && other) {
    index++;
    step(tNow("noise.computingOf", { name: other.name }));
    const r = await deps.runNoise({ ...common, lines: linesB, point_sources: otherPoints }, FROM_DB, signal);
    signal?.throwIfAborted();
    b = { name: other.name, view: r.view, images: r.images, levels: r.levels ?? null };
    difference = differenceOf(a.view, a.levels ?? null, r.levels ?? null);
    if (!difference) notes.push(tNow("noise.noDifference"));
  }
  return {
    kind: "done",
    level,
    main: { name: main.name, view: a.view, images: a.images, levels: a.levels ?? null },
    other: b,
    difference,
    buildings,
    notes,
    people,
  };
}
