import { describe, expect, it, vi } from "vitest";
import type { PlaceCountry } from "../src/economy/economy.service";
import { AreaFactsService } from "../src/projects/area-facts";
import type { CountryChangedListener, DrawingSavedListener } from "../src/projects/projects.service";

type Country = { code: string; source: "first_item" | "area" | "planner" } | null;

/** A square ring, closed. */
const square = (x: number, y: number, d: number): [number, number][] => [
  [x, y],
  [x + d, y],
  [x + d, y + d],
  [x, y + d],
  [x, y],
];

/**
 * The area facts service over stubs: a project with `country` (or none), the countries at given points, an area
 * (`area`, none by default) with its countries already kept (`kept`), the project's drawings, and a cache that
 * keeps only the area's countries.
 */
function setup(
  country: Country,
  at: (lon: number, lat: number) => PlaceCountry,
  o: {
    area?: [number, number][];
    keptCountries?: unknown;
    drawings?: { kind: string; doc: unknown }[];
    wbCountries?: { iso2: string; iso3: string; name: string }[];
  } = {},
) {
  let own = country;
  const listeners: DrawingSavedListener[] = [];
  const changed: CountryChangedListener[] = [];
  const projects = {
    countryOf: vi.fn(async () => own),
    keepFoundCountry: vi.fn(async (_id: string, code: string, source: "first_item" | "area") => {
      if (own) return false;
      own = { code: code.toUpperCase(), source };
      return true;
    }),
    onDrawingSaved: (l: DrawingSavedListener) => listeners.push(l),
    onCountryChanged: (l: CountryChangedListener) => changed.push(l),
  };
  const kept = {
    get: async (_p: string, _k: string, key: string) =>
      key === "area-countries" && o.keptCountries ? JSON.stringify(o.keptCountries) : null,
    put: async () => {},
    through: async (_p: string, _k: string, _key: string, fetch: () => Promise<string>) => ({
      body: await fetch(),
      source: "live",
    }),
  };
  const economy = {
    countryAt: vi.fn(async (lon: number, lat: number) => at(lon, lat)),
    countries: vi.fn(async () => o.wbCountries ?? []),
    economy: vi.fn(async () => ({})),
  };
  const nager = { holidays: vi.fn(async () => []) };
  const polygons = o.area ? [{ id: "a1", name: "Area", detail: "full", ring: o.area }] : [];
  const db = {
    selectFrom: (table: string) => {
      const q = {
        select: () => q,
        where: () => q,
        executeTakeFirst: async () => ({ area_polygons: polygons }),
        execute: async () => (table === "project.drawing" ? (o.drawings ?? []) : []),
      };
      return q;
    },
  };
  const facts = new AreaFactsService(
    db as never,
    kept as never,
    economy as never,
    nager as never,
    undefined,
    undefined,
    projects as never,
  );
  const setOwn = (c: Country) => {
    own = c;
  };
  return { facts, projects, economy, nager, listeners, changed, own: () => own, setOwn };
}

/** Lets the background work started by the service finish. */
const settle = () => new Promise((r) => setTimeout(r, 0));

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

  it("remembers points at sea, so the next save does not ask again", async () => {
    const s = setup(null, () => SEA);
    await s.facts.firstItemNow("p1", "street-lines", street([35.4, 33.9]));
    await s.facts.firstItemNow("p1", "street-lines", street([35.4, 33.9]));
    expect(s.economy.countryAt).toHaveBeenCalledTimes(1);
  });

  it("is the area's main country, not the first point saved, when the project has an area", async () => {
    // Syria with a line into Lebanon: the part saved starts in Lebanon.
    const area = square(35.5, 32.5, 4);
    const keptCountries = {
      bbox: [35.5, 32.5, 39.5, 36.5],
      main: { iso2: "SY", iso3: "SYR", name: "Syria", share: 0.9 },
      countries: [{ iso2: "SY", iso3: "SYR", name: "Syria", share: 0.9 }],
    };
    const s = setup(null, () => ({ iso2: "LB", iso3: "LBN", name: "Lebanon" }), { area, keptCountries });
    expect(await s.facts.firstItemNow("p1", "street-lines", street([35.6, 33.9]))).toBe("SY");
    expect(s.own()).toEqual({ code: "SY", source: "area" });
    expect(s.economy.countryAt).not.toHaveBeenCalled();
  });

  it("keeps the area's main country once the area is read, when it was looked up before", async () => {
    const s = setup(null, () => SYRIA);
    s.facts.areaCountryKnown("p1", {
      bbox: [35.5, 32.5, 39.5, 36.5],
      main: { iso2: "SY", iso3: "SYR", name: "Syria", share: 1 },
      countries: [{ iso2: "SY", iso3: "SYR", name: "Syria", share: 1 }],
    });
    await settle();
    await settle();
    expect(s.own()).toEqual({ code: "SY", source: "area" });
    expect(s.economy.economy).toHaveBeenCalledWith("SYR", expect.any(Number));
  });

  it("is found again from what is drawn after the planner clears it", async () => {
    const s = setup({ code: "LB", source: "planner" }, () => SYRIA, {
      drawings: [
        { kind: "street-lines", doc: street([35.5, 33.9]) },
        { kind: "railway", doc: { tracks: [] } },
      ],
    });
    expect(s.changed).toHaveLength(1);
    s.setOwn(null);
    expect(await s.facts.findAgain("p1")).toBe("SY");
    expect(s.own()).toEqual({ code: "SY", source: "first_item" });
  });

  it("forgets it was known when the planner clears it, and fetches the facts of a chosen one", async () => {
    const s = setup({ code: "LB", source: "planner" }, () => SYRIA, {
      wbCountries: [{ iso2: "DE", iso3: "DEU", name: "Germany" }],
    });
    // Known: a save skips the project.
    await s.facts.firstItemNow("p1", "street-lines", street([36.29, 33.51]));
    s.setOwn({ code: "DE", source: "planner" });
    s.changed[0]!("p1", "DE");
    await settle();
    await settle();
    expect(s.nager.holidays).toHaveBeenCalledWith("DE", expect.any(Number));
    // Kept under the alpha-3 code the tables ask with, from the World Bank's list.
    expect(s.economy.economy).toHaveBeenCalledWith("DEU", expect.any(Number));
    s.setOwn(null);
    s.changed[0]!("p1", null);
    for (let i = 0; i < 5; i++) await settle();
    expect(s.own()).toBeNull(); // nothing drawn
    s.facts.firstItem("p1", "street-lines", street([36.29, 33.51]));
    for (let i = 0; i < 5; i++) await settle();
    expect(s.own()).toEqual({ code: "SY", source: "first_item" });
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
    // Without an alpha-3 code in the World Bank's list, the figures are asked for under the alpha-2 one.
    expect(s.economy.economy).toHaveBeenCalledWith("SY", expect.any(Number));
  });
});
