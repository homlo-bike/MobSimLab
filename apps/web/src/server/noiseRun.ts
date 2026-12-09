/**
 * The GIS tab's Noise map for an agent: the choices the panel offers (level of detail, scenario, the one it is
 * compared to, the road runs, buildings and terrain), worked out with the panel's own calculation
 * (features/noise/compute.ts), kept as the panel keeps it, and summed up for the agent.
 */
import { exposureRows } from "../features/noise/difference";
import type { Done } from "../features/noise/result";
import type { NoiseChoices, SavedNoise } from "../features/noise/saved";
import { noisePreferences } from "../features/noise/saved";
import type { InputLevel, NoiseBand, NoiseView } from "../features/noise/types";
import type { RoadRunInput } from "../features/noise/inputs";
import { inputKey } from "../projects/inputKey";

/** The current drawing in the panel's scenario pickers. */
export const CURRENT = "current";

export interface NoiseMapAsk {
  level: InputLevel;
  /** "current" or a Tables tab scenario id. */
  scenario?: string;
  /** A scenario id or "current" to compare to, or absent. */
  compare?: string | null;
  buildings?: boolean;
  terrain?: boolean;
  /** Road run ids for the simulated level: the scenario's and the compared one's. */
  run_ids?: [string, string];
  /** The road runs themselves, read by the API. */
  runs?: [RoadRunInput | null, RoadRunInput | null];
}

/** Purpose: the panel's choices for an ask. */
export function noiseChoices(ask: NoiseMapAsk): NoiseChoices {
  return {
    level: ask.level,
    mainId: ask.scenario ?? CURRENT,
    otherId: ask.compare ?? "",
    runIds: ask.run_ids ?? ["", ""],
    withBuildings: ask.buildings ?? false,
    withTerrain: ask.terrain ?? true,
  };
}

/** Purpose: the fingerprint the panel keeps a noise map under (NoiseMap.tsx `inputs`). */
export function noiseInputs(
  choices: NoiseChoices,
  main: unknown,
  other: unknown,
  pluginLines: unknown,
  hasPoints: boolean,
  prefs: Record<string, number> | undefined,
): string {
  return inputKey({
    choices,
    main,
    other,
    plugins: hasPoints ? pluginLines : null,
    prefs: JSON.stringify(noisePreferences(prefs)),
  });
}

const band = (b: NoiseBand) => ({
  from_db: b.threshold_db,
  typical_distance_m: { low: b.typical_m[0], central: b.typical_m[1], high: b.typical_m[2] },
  max_distance_m: b.max_m,
  max_at: b.max_at,
});

const design = (name: string, v: NoiseView) => ({
  name,
  lden: band(v.lden),
  lnight: band(v.lnight),
  terrain_used: v.terrain ?? false,
  exposure: v.buildings
    ? {
        buildings: v.buildings.count,
        reached: v.buildings.reached,
        people: v.buildings.people,
        lden: v.buildings.lden,
        lnight: v.buildings.lnight,
      }
    : null,
  checks: v.checks.map((c) => ({ severity: c.severity, text: c.text, at: c.at, line: c.line })),
});

/** Purpose: what changed between the two designs on the shared grid, per indicator. */
function change(levels: Float32Array, cellM: number, fromDb: number) {
  let louder = 0;
  let quieter = 0;
  let most = -Infinity;
  let least = Infinity;
  for (const d of levels) {
    if (Number.isNaN(d)) continue;
    if (d >= 1) louder++;
    if (d <= -1) quieter++;
    if (Number.isFinite(d)) {
      most = Math.max(most, d);
      least = Math.min(least, d);
    }
  }
  const km2 = (n: number) => Math.round(((n * cellM * cellM) / 1e6) * 1000) / 1000;
  return {
    shown_from_db: fromDb,
    louder_by_1db_km2: km2(louder),
    quieter_by_1db_km2: km2(quieter),
    largest_rise_db: Number.isFinite(most) ? Math.round(most * 10) / 10 : null,
    largest_fall_db: Number.isFinite(least) ? Math.round(least * 10) / 10 : null,
  };
}

/** Purpose: the noise map summed up for an agent. */
export function noiseSummary(done: Done) {
  const img = done.main.view.image;
  const a = done.main.view.buildings;
  const b = done.other?.view.buildings;
  return {
    level: done.level,
    grid: img ? { cell_m: img.cell_m, width: img.width, height: img.height, corners: img.coordinates } : null,
    design: design(done.main.name, done.main.view),
    compared_to: done.other ? design(done.other.name, done.other.view) : null,
    difference:
      done.difference && img
        ? {
            about: `${done.main.name} minus ${done.other?.name ?? ""}, dB`,
            lden: change(done.difference.levels.lden, img.cell_m, 55),
            lnight: change(done.difference.levels.lnight, img.cell_m, 50),
            exposure:
              a && b ? { lden: exposureRows(a, b, "lden"), lnight: exposureRows(a, b, "lnight") } : null,
          }
        : null,
    population_source: done.people,
    notes: done.notes,
  };
}

export type { SavedNoise };
