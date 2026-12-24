import { describe, expect, it, vi } from "vitest";
import type { PlaceCountry } from "../src/economy/economy.service";
import { AreaFactsService } from "../src/projects/area-facts";
import type { DrawingSavedListener } from "../src/projects/projects.service";

type Country = { code: string; source: "first_item" | "area" | "planner" } | null;

/**
 * The area facts service over stubs: a project with `country` (or none), the countries at given points, no area,
 * and a cache that keeps nothing.
 */
function setup(country: Country, at: (lon: number, lat: number) => PlaceCountry) {
  let own = country;
  const listeners: DrawingSavedListener[] = [];
  const projects = {
    countryOf: vi.fn(async () => own),
    keepFoundCountry: vi.fn(async (_id: string, code: string, source: "first_item" | "area") => {
      if (own) return false;
      own = { code: code.toUpperCase(), source };
      return true;
    }),
    onDrawingSaved: (l: DrawingSavedListener) => listeners.push(l),
  };
  const kept = {
    get: async () => null,
    put: async () => {},
    through: async (_p: string, _k: string, _key: string, fetch: () => Promise<string>) => ({
      body: await fetch(),
      source: "live",
    }),
  };
  const economy = {
    countryAt: vi.fn(async (lon: number, lat: number) => at(lon, lat)),
    countries: vi.fn(async () => []),
    economy: vi.fn(async () => ({})),
  };
  const nager = { holidays: vi.fn(async () => []) };
  // No project area: the database answers no polygons.
  const q = { select: () => q, where: () => q, executeTakeFirst: async () => ({ area_polygons: [] }) };
  const db = { selectFrom: () => q };
  const facts = new AreaFactsService(
    db as never,
    kept as never,
    economy as never,
    nager as never,
    undefined,
    undefined,
    projects as never,
  );
  return { facts, projects, economy, nager, listeners, own: () => own };
}

const SYRIA: PlaceCountry = { iso2: "SY", iso3: "SYR", name: "Syria" };
const SEA: PlaceCountry = { iso2: null, iso3: null, name: null };
const street = (...pts: [number, number][]) => ({ lines: [{ points: pts.map((lonlat) => ({ lonlat })) }] });

describe("the project's country", () => {
  it("is the country of the first thing drawn, with its holidays and economy figures", async () => {
    const s = setup(null, () => SYRIA);
    const got = await s.facts.firstItemNow("p1", "street-lines", street([36.29, 33.51], [36.3, 33.52]));
    expect(got).toBe("SY");
    expect(s.own()).toEqual({ code: "SY", source: "first_item" });
    // Asked once, at the first point.
    expect(s.economy.countryAt).toHaveBeenCalledTimes(1);
    expect(s.economy.countryAt).toHaveBeenCalledWith(36.29, 33.51);
    // The holidays of this year and the next, and the figures under the alpha-3 code the tables ask with.
    expect(s.nager.holidays).toHaveBeenCalledTimes(2);
    expect(s.nager.holidays).toHaveBeenCalledWith("SY", new Date().getUTCFullYear());
    expect(s.economy.economy).toHaveBeenCalledWith("SYR", expect.any(Number));
  });

  it("stays as it is once known: the planner's choice or a country found before", async () => {
    const s = setup({ code: "LB", source: "planner" }, () => SYRIA);
    expect(await s.facts.firstItemNow("p1", "street-lines", street([36.29, 33.51]))).toBeNull();
    expect(s.economy.countryAt).not.toHaveBeenCalled();
    expect(s.projects.keepFoundCountry).not.toHaveBeenCalled();
    expect(s.own()).toEqual({ code: "LB", source: "planner" });
    // Later saves of the same project skip even the database read.
    s.facts.firstItem("p1", "street-lines", street([36.29, 33.51]));
    await new Promise((r) => setTimeout(r, 0));
    expect(s.projects.countryOf).toHaveBeenCalledTimes(1);
  });

  it("skips points at sea, such as a ferry's first stop, and takes the next on land", async () => {
    const s = setup(null, (lon) => (lon < 35.5 ? SEA : { iso2: "LB", iso3: "LBN", name: "Lebanon" }));
    const got = await s.facts.firstItemNow("p1", "street-lines", street([35.4, 33.9], [35.51, 33.89]));
    expect(got).toBe("LB");
    expect(s.economy.countryAt).toHaveBeenCalledTimes(2);
  });

  it("finds nothing when nothing is drawn", async () => {
    const s = setup(null, () => SYRIA);
    expect(await s.facts.firstItemNow("p1", "street-lines", { lines: [] })).toBeNull();
    expect(s.own()).toBeNull();
  });

  it("listens to saved drawings once, however many times the service is made", () => {
    const s = setup(null, () => SYRIA);
    // A second service over the same projects service (agents.module.ts provides it again).
    new AreaFactsService(
      {} as never,
      {} as never,
      undefined,
      undefined,
      undefined,
      undefined,
      s.projects as never,
    );
    expect(s.listeners).toHaveLength(1);
  });

  it("gets its facts without an area", async () => {
    const s = setup({ code: "SY", source: "planner" }, () => SYRIA);
    expect(await s.facts.lookUpNow("p1")).toBeNull();
    expect(s.nager.holidays).toHaveBeenCalledWith("SY", expect.any(Number));
    // Without the alpha-3 code, the figures are asked for under the alpha-2 one.
    expect(s.economy.economy).toHaveBeenCalledWith("SY", expect.any(Number));
  });
});
