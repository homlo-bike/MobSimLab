import { afterEach, describe, expect, it } from "vitest";
import {
  checkEnvDataLimits,
  currentDataLimitOverrides,
  dataLimitOverrides,
  dataLimits,
  envDataLimits,
  setDataLimitOverrides,
} from "../src/config/data-limits";
import { areaLimitMb } from "../src/projects/area-polygons";
import { populationSettings } from "../src/population/layers.service";
import { mslabMaxBytes } from "../src/mslab/upload";

describe("data limits", () => {
  afterEach(() => setDataLimitOverrides({}));

  it("has defaults that let a whole country be imported at main detail", () => {
    const d = envDataLimits({});
    // Syria is about 185,000 km²; its corridors and cities at full detail hold about 800 MB.
    expect(d.osmMaxAreaKm2).toBe(250_000);
    expect(d.demMaxAreaKm2).toBe(250_000);
    expect(d.populationMaxAreaKm2).toBe(250_000);
    expect(d.areaMaxMb).toBe(5_000);
    expect(d.osmPbfMaxMb).toBe(4_000);
    expect(d.mslabMaxMb).toBe(1024);
  });

  it("takes the environment's values in range and the default otherwise", () => {
    const d = envDataLimits({
      MOBSIMLAB_OSM_MAX_AREA_KM2: "50000",
      MOBSIMLAB_AREA_MAX_MB: "abc",
      MOBSIMLAB_POPULATION_UPLOAD_MB: "5000",
    });
    expect(d.osmMaxAreaKm2).toBe(50_000);
    expect(d.areaMaxMb).toBe(5_000);
    expect(d.populationUploadMb).toBe(200);
    expect(envDataLimits({ MOBSIMLAB_AREA_MAX_MB: "1.5" }).areaMaxMb).toBe(5_000);
  });

  it("refuses to start with a variable that is not a whole number in range, naming it", () => {
    expect(() =>
      checkEnvDataLimits({ MOBSIMLAB_OSM_MAX_AREA_KM2: "50000", MOBSIMLAB_AREA_MAX_MB: "" }),
    ).not.toThrow();
    expect(() => checkEnvDataLimits({ MOBSIMLAB_POPULATION_UPLOAD_MB: "5000" })).toThrow(
      "MOBSIMLAB_POPULATION_UPLOAD_MB must be a whole number from 1 to 2000",
    );
    expect(() => checkEnvDataLimits({ MOBSIMLAB_AREA_MAX_MB: "1.5" })).toThrow(/MOBSIMLAB_AREA_MAX_MB/);
  });

  it("puts an Admin's values over the environment's, and every reader sees them at once", () => {
    const env = { MOBSIMLAB_AREA_MAX_MB: "1000" };
    expect(areaLimitMb(env)).toBe(1000);
    setDataLimitOverrides({
      areaMaxMb: 20_000,
      populationUploadMb: 500,
      mslabMaxMb: 300,
      populationMaxAreaKm2: 9,
    });
    expect(areaLimitMb(env)).toBe(20_000);
    expect(dataLimits(env).osmMaxAreaKm2).toBe(250_000);
    expect(populationSettings({}).maxUploadBytes).toBe(500 * 1024 * 1024);
    expect(populationSettings({}).maxAreaKm2).toBe(9);
    expect(mslabMaxBytes({})).toBe(300 * 1024 * 1024);
    setDataLimitOverrides({});
    expect(areaLimitMb(env)).toBe(1000);
  });

  it("refuses values out of range, and drops only the bad one of stored values", () => {
    expect(dataLimitOverrides.safeParse({ mslabMaxMb: 2048 }).success).toBe(false);
    expect(dataLimitOverrides.safeParse({ areaMaxMb: 1.5 }).success).toBe(false);
    expect(dataLimitOverrides.safeParse({ unknown: 1 }).success).toBe(false);
    setDataLimitOverrides({ mslabMaxMb: 2048, areaMaxMb: 7_000, other: 3 });
    expect(currentDataLimitOverrides()).toEqual({ areaMaxMb: 7_000 });
    setDataLimitOverrides("not an object");
    expect(currentDataLimitOverrides()).toEqual({});
  });
});
