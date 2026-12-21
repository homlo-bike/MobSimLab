import { z } from "zod";

/**
 * Limits on map data and uploads that an Owner or Admin may change under Administration → Data limits, while the
 * server runs (migration 0053). Each one starts from its environment variable, or the built-in default when the
 * variable is not set, and an Admin's value takes its place until it is reset. Values outside a limit's range are
 * refused: the range is what the server's own memory and file handling allow.
 *
 * The limits that protect the server itself (engine memory, rate limits, tool timeouts, caches) stay in the
 * environment only.
 */

/** One limit: its environment variable, range and built-in default. */
export interface DataLimitDef {
  env: string;
  min: number;
  max: number;
  default: number;
  unit: "km2" | "MB";
}

export const DATA_LIMITS = {
  /** Largest project area an OpenStreetMap import accepts, km². */
  osmMaxAreaKm2: { env: "MOBSIMLAB_OSM_MAX_AREA_KM2", min: 1, max: 1_000_000, default: 250_000, unit: "km2" },
  /** Largest `.osm.pbf` file, uploaded or downloaded from Geofabrik, MB. */
  osmPbfMaxMb: { env: "MOBSIMLAB_OSM_PBF_MAX_MB", min: 1, max: 200_000, default: 4_000, unit: "MB" },
  /** Largest map data a project area may hold (the area window's estimate), MB. */
  areaMaxMb: { env: "MOBSIMLAB_AREA_MAX_MB", min: 1, max: 1_000_000, default: 5_000, unit: "MB" },
  /** Largest project area an elevation import accepts, km². */
  demMaxAreaKm2: { env: "MOBSIMLAB_DEM_MAX_AREA_KM2", min: 1, max: 1_000_000, default: 250_000, unit: "km2" },
  /** Largest uploaded elevation GeoTIFF, MB. */
  demUploadMaxMb: { env: "MOBSIMLAB_DEM_UPLOAD_MAX_MB", min: 1, max: 50_000, default: 500, unit: "MB" },
  /** Largest project area a population import accepts, km². */
  populationMaxAreaKm2: {
    env: "MOBSIMLAB_POPULATION_MAX_AREA_KM2",
    min: 1,
    max: 1_000_000,
    default: 250_000,
    unit: "km2",
  },
  /** Largest uploaded population file (GeoTIFF, GeoJSON, CSV), MB. */
  populationUploadMb: { env: "MOBSIMLAB_POPULATION_UPLOAD_MB", min: 1, max: 2_000, default: 200, unit: "MB" },
  /** Largest `.mslab` project file this instance opens, MB (the file format allows 1 GB). */
  mslabMaxMb: { env: "MOBSIMLAB_MSLAB_MAX_MB", min: 1, max: 1024, default: 1024, unit: "MB" },
} as const satisfies Record<string, DataLimitDef>;

export type DataLimitKey = keyof typeof DATA_LIMITS;
export type DataLimitValues = Record<DataLimitKey, number>;
export const DATA_LIMIT_KEYS = Object.keys(DATA_LIMITS) as DataLimitKey[];

/** An Admin's values: each key a whole number within its range; a key left out keeps the server default. */
export const dataLimitOverrides = z.strictObject(
  Object.fromEntries(
    DATA_LIMIT_KEYS.map((k) => [
      k,
      z.number().int().min(DATA_LIMITS[k].min).max(DATA_LIMITS[k].max).optional(),
    ]),
  ) as Record<DataLimitKey, z.ZodOptional<z.ZodNumber>>,
);
export type DataLimitOverrides = Partial<DataLimitValues>;

/** Purpose: an environment variable's value when it is a whole number in the limit's range, else null. */
function envValue(raw: string | undefined, d: DataLimitDef): number | null {
  const v = raw?.trim() ? Number(raw.trim()) : NaN;
  return Number.isInteger(v) && v >= d.min && v <= d.max ? v : null;
}

/** Purpose: the server defaults: each limit's environment variable when it is valid, else the built-in default. */
export function envDataLimits(env: NodeJS.ProcessEnv = process.env): DataLimitValues {
  const out = {} as DataLimitValues;
  for (const k of DATA_LIMIT_KEYS)
    out[k] = envValue(env[DATA_LIMITS[k].env], DATA_LIMITS[k]) ?? DATA_LIMITS[k].default;
  return out;
}

/**
 * Purpose: refuse to start with a data limit's environment variable set to something that is not a whole number in
 * its range, as the server did before the limits could be changed in Administration. Throws naming each one.
 */
export function checkEnvDataLimits(env: NodeJS.ProcessEnv = process.env): void {
  const bad = DATA_LIMIT_KEYS.filter(
    (k) => env[DATA_LIMITS[k].env]?.trim() && envValue(env[DATA_LIMITS[k].env], DATA_LIMITS[k]) === null,
  ).map(
    (k) => `${DATA_LIMITS[k].env} must be a whole number from ${DATA_LIMITS[k].min} to ${DATA_LIMITS[k].max}`,
  );
  if (bad.length) throw new Error(bad.join("; "));
}

/** Purpose: an Admin's stored values, each kept only when valid (a range narrowed since drops that one alone). */
export function parseDataLimitOverrides(v: unknown): DataLimitOverrides {
  const r = dataLimitOverrides.safeParse(v);
  if (r.success) return Object.fromEntries(Object.entries(r.data).filter(([, x]) => x !== undefined));
  const kept: DataLimitOverrides = {};
  if (v && typeof v === "object")
    for (const k of DATA_LIMIT_KEYS) {
      const one = dataLimitOverrides.shape[k].safeParse((v as Record<string, unknown>)[k]);
      if (one.success && one.data !== undefined) kept[k] = one.data;
    }
  return kept;
}

/** The Admin's values the server holds now (DataLimitsService loads them from the database and keeps them fresh). */
let overrides: DataLimitOverrides = {};

/** Purpose: put the Admin's values in force; anything that is not a valid value is dropped. */
export function setDataLimitOverrides(v: unknown): void {
  overrides = parseDataLimitOverrides(v);
}

/** Purpose: the Admin's values in force. */
export function currentDataLimitOverrides(): DataLimitOverrides {
  return { ...overrides };
}

/** Purpose: the limits in force: the Admin's values over the server defaults. */
export function dataLimits(env: NodeJS.ProcessEnv = process.env): DataLimitValues {
  return { ...envDataLimits(env), ...overrides };
}
