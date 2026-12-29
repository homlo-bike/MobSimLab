import { describe, expect, it, vi } from "vitest";
import { OverpassClient } from "../src/gateway/overpass.client";
import type { HeightCursor } from "../src/geodata/shared-data";
import { countryShares, samplePoints } from "../src/projects/area-facts";
import { type CacheKind, factKey, keptCountryFact, ProjectDataCache } from "../src/projects/data-cache";
import { StreetNetworkService } from "../src/street-network/street-network.service";
import {
  MAX_TILE_HEIGHTS,
  TERRAIN_SOURCE,
  TerrainService,
  decodeGrid,
  encodeGrid,
  heightGridKey,
} from "../src/terrain/terrain.service";
import { CopernicusDemClient, DemError, cellName } from "../src/gateway/copernicus-dem.client";
import { buildCog } from "./support/cog";

const COG = buildCog();

/** A GLO-30 bucket holding the synthetic cell N50 E007 (test/support/cog.ts); `status` answers a cell with an error. */
function cogHost(status: Record<string, number> = {}) {
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const name = String(url).split("/").at(-2)!;
    if (status[name]) return new Response("", { status: status[name] });
    if (name !== cellName(7.5, 50.5)) return new Response("<Error/>", { status: 404 });
    const m = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get("Range") ?? "")!;
    return new Response(COG.slice(Number(m[1]), Number(m[2]) + 1), { status: 206 });
  });
  const client = new CopernicusDemClient({
    fetchImpl: fetchImpl as typeof fetch,
    sleep: async () => {},
    backoffMs: [1],
  });
  return { client, fetchImpl };
}

/** An elevation import that covers nothing. */
const noImport = () => ({
  heights: vi.fn(async (_p: string, pts: unknown[]) => ({ values: pts.map(() => undefined), sources: [] })),
});

/** A project data cache kept in memory instead of the database. */
function memoryCache() {
  const rows = new Map<string, string>();
  const k = (p: string, kind: CacheKind, key: string) => `${p}|${kind}|${key}`;
  const c = new ProjectDataCache();
  c.getMany = async (p, kind, keys) => {
    const out = new Map<string, string>();
    for (const key of keys) {
      const v = rows.get(k(p, kind, key));
      if (v !== undefined) out.set(key, v);
    }
    return out;
  };
  c.putMany = async (p, kind, entries) => {
    for (const [key, body] of entries) rows.set(k(p, kind, key), body);
  };
  c.getOwn = (p, kind, keys) => c.getMany(p, kind, keys);
  c.changeOwn = async (p, kind, keys, update) => {
    await c.putMany(p, kind, update(await c.getMany(p, kind, keys)));
    return true;
  };
  c.forget = async (p, kind, keys) => {
    for (const key of keys) rows.delete(k(p, kind, key));
  };
  return { c, rows };
}

/** The store's view of the points kept one by one: by project in ID order, each in key order, from `at`. */
const pointsOf =
  (rows: Map<string, string>, projects: string[], asked: HeightCursor[] = []) =>
  async (at: HeightCursor, limit: number) => {
    asked.push(at);
    const projectId =
      at.key !== null ? at.project : projects.find((p) => at.project === null || p > at.project);
    if (!projectId) return null;
    const points = [...rows]
      .filter(([key]) => key.startsWith(`${projectId}|height|`))
      .map(([key, body]) => [key.split("|")[2]!, body] as [string, string])
      .filter(([key]) => /^-?\d+\.\d{5},-?\d+\.\d{5}$/.test(key))
      .filter(([key]) => at.key === null || key > at.key)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .slice(0, limit);
    return { projectId, points };
  };

const P = "11111111-1111-4111-8111-111111111111";
const XML = '<osm version="0.6"><node id="1" lat="50" lon="7"/></osm>';

describe("project data cache (#140 step 4)", () => {
  it("keeps a street tile fetched live for the project and serves it from there next time", async () => {
    const fetchImpl = vi.fn(async () => new Response(XML));
    const overpass = new OverpassClient({
      fetchImpl,
      sleep: async () => {},
      minIntervalMs: 0,
      backoffMs: [1],
    });
    const imported = { onChange: () => {}, tileXml: vi.fn(async (): Promise<string | null> => null) };
    const { c, rows } = memoryCache();
    const streets = new StreetNetworkService(overpass, imported as never, c);
    const seen: string[] = [];
    expect(await streets.tile(8508, 5489, P, (s) => seen.push(s))).toBe(XML);
    expect(rows.get(`${P}|osm|road/8508/5489`)).toBe(XML);
    // A fresh process (nothing in memory) reads the project's copy, not Overpass.
    const again = new StreetNetworkService(overpass, imported as never, c);
    expect(await again.tile(8508, 5489, P, (s) => seen.push(s))).toBe(XML);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(["live", "cache"]);
    // The import still comes first.
    imported.tileXml.mockResolvedValueOnce("<osm/>");
    const third = new StreetNetworkService(overpass, imported as never, c);
    expect(await third.tile(8508, 5489, P, (s) => seen.push(s))).toBe("<osm/>");
    expect(seen.at(-1)).toBe("import");
  });

  it("keeps terrain heights read live for the project, as a grid every tool reads", async () => {
    const { client, fetchImpl } = cogHost();
    const elevation = vi.spyOn(client, "elevation");
    const { c, rows } = memoryCache();
    const terrain = new TerrainService(client, {} as never, noImport() as never, undefined, c);
    // 50 points about 30 m apart along a railway: two 0.01° tiles.
    const pts: [number, number][] = Array.from({ length: 50 }, (_, i) => [7.395 + i * 0.0003, 50.3]);
    const first = await terrain.heights(pts, P);
    expect(first.live).toBe(50);
    expect(first.sources).toEqual([TERRAIN_SOURCE]);
    expect([...rows.keys()].sort()).toEqual([`${P}|height|g:739,5030`, `${P}|height|g:740,5030`]);
    expect(elevation).not.toHaveBeenCalled();
    const reads = fetchImpl.mock.calls.length;
    // Another tool's points in the same tiles (a walk cell, a street node): read from the grids, nothing live.
    const other: [number, number][] = [
      [7.3912, 50.3001],
      [7.4087, 50.3093],
    ];
    const again = await terrain.heights([...pts, ...other], P);
    expect(again.live).toBe(0);
    expect(again.values.slice(0, 50)).toEqual(first.values);
    expect(fetchImpl.mock.calls.length).toBe(reads);
    // A fresh process (nothing in memory) reads the kept grids too.
    const fresh = new TerrainService(client, {} as never, noImport() as never, undefined, c);
    expect((await fresh.heights(other, P)).live).toBe(0);
  });

  it("gives every point the height GLO-30 gives it live, cell edges included", async () => {
    const { client } = cogHost();
    const { c } = memoryCache();
    const terrain = new TerrainService(client, {} as never, noImport() as never, undefined, c);
    const pts: [number, number][] = [];
    for (let i = 0; i < 60; i++) pts.push([7 + ((i * 0.1373) % 1), 50 + ((i * 0.0719) % 1)]);
    pts.push([7, 50], [7.99999, 50.99999], [7.00001, 50.99999], [7.5, 50.5], [7.0625, 50.9375]);
    const live = await Promise.all(pts.map(([lon, lat]) => client.elevation(lon, lat)));
    expect((await terrain.heights(pts, P)).values).toEqual(live);
    expect((await terrain.heights(pts, P)).values).toEqual(live);
  });

  it("keeps a grid where GLO-30 has no data (open sea) as no data", async () => {
    const { client } = cogHost();
    const { c, rows } = memoryCache();
    const terrain = new TerrainService(client, {} as never, noImport() as never, undefined, c);
    expect((await terrain.heights([[-30.005, 40.005]], P)).values).toEqual([null]);
    expect(rows.get(`${P}|height|g:-3001,4000`)).toBe("{}");
    expect((await terrain.heights([[-30.001, 40.009]], P)).live).toBe(0);
  });

  it("goes to the fallback when GLO-30 cannot be read, and keeps nothing from it", async () => {
    const { client } = cogHost({ [cellName(7.5, 50.5)]: 500 });
    const { c, rows } = memoryCache();
    const fallback = { elevations: vi.fn(async (p: unknown[]) => p.map(() => 42)) };
    const terrain = new TerrainService(client, {} as never, noImport() as never, fallback as never, c);
    const h = await terrain.heights([[7.5, 50.5]], P);
    expect(h.values).toEqual([42]);
    expect(h.live).toBe(1);
    expect(fallback.elevations).toHaveBeenCalledTimes(1);
    expect(rows.size).toBe(0);
    // Without a fallback, the DEM's error is passed on.
    const bare = new TerrainService(client, {} as never, noImport() as never, undefined, c);
    await expect(bare.heights([[7.5, 50.5]], P)).rejects.toBeInstanceOf(DemError);
  });

  it("still reads heights kept a point at a time, and lets the tile's grid replace them", async () => {
    const { client, fetchImpl } = cogHost();
    const { c, rows } = memoryCache();
    rows.set(`${P}|height|t:710,5010`, JSON.stringify({ "7.10000,50.10000": 71 }));
    rows.set(`${P}|height|7.20000,50.20000`, "");
    const terrain = new TerrainService(client, {} as never, noImport() as never, undefined, c);
    const h = await terrain.heights(
      [
        [7.1, 50.1],
        [7.2, 50.2],
      ],
      P,
    );
    expect(h.values).toEqual([71, null]);
    expect(h.live).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(rows.size).toBe(2);
    // Another point of the same tile: its grid is read and kept, and the point tile it replaces is forgotten.
    const next = await terrain.heights([[7.105, 50.105]], P);
    expect(next.live).toBe(1);
    expect(rows.has(`${P}|height|g:710,5010`)).toBe(true);
    expect(rows.has(`${P}|height|t:710,5010`)).toBe(false);
  });

  it("forgets the kept height tiles an elevation import now covers", async () => {
    const { c, rows } = memoryCache();
    rows.set(`${P}|height|g:710,5010`, "{}");
    rows.set(`${P}|height|t:711,5010`, "{}");
    rows.set(`${P}|height|g:900,5010`, "{}");
    rows.set(`${P}|height|7.20000,50.20000`, "1");
    c.keysMatching = async (p, kind, pattern) =>
      [...rows.keys()]
        .filter((k) => k.startsWith(`${p}|${kind}|`))
        .map((k) => k.split("|")[2]!)
        .filter((k) => new RegExp(pattern).test(k));
    let listener: (p: string) => void = () => {};
    // The import covers 7° to 8° east.
    const imported = {
      onChange: (fn: (p: string) => void) => (listener = fn),
      heights: vi.fn(async (_p: string, pts: [number, number][]) => ({
        values: pts.map(([lon]) => (lon >= 7 && lon <= 8 ? 5 : undefined)),
        sources: [],
      })),
    };
    const terrain = new TerrainService({} as never, {} as never, imported as never, undefined, c);
    listener(P);
    await terrain.dropCovered(P);
    expect([...rows.keys()].sort()).toEqual([`${P}|height|7.20000,50.20000`, `${P}|height|g:900,5010`]);
  });

  it("keeps a grid as a few KB that reads back the same", () => {
    const g = {
      width: 3,
      height: 2,
      originLon: 7.1,
      originLat: 50.2,
      stepLon: 1 / 3600,
      stepLat: 1 / 3600,
      values: Float32Array.from([1, 2, 3, 4, NaN, 6]),
    };
    expect(decodeGrid(encodeGrid(g))).toEqual(g);
    expect(decodeGrid(encodeGrid(null))).toBeNull();
    expect(decodeGrid("not json")).toBeUndefined();
    expect(decodeGrid('{"w":3,"h":2,"z":"AAAA"}')).toBeUndefined();
    expect(decodeGrid(encodeGrid({ ...g, stepLon: 0 }))).toBeUndefined();
    expect(heightGridKey([-0.001, 50.999])).toBe("g:-1,5099");
  });

  it("forgets old single points instead of moving them where the tile's grid is kept", async () => {
    const { c, rows } = memoryCache();
    rows.set(`${P}|height|g:710,5010`, "{}");
    rows.set(`${P}|height|7.10000,50.10000`, "71");
    rows.set(`${P}|height|7.20000,50.20000`, "72");
    c.heightPoints = pointsOf(rows, [P]);
    const terrain = new TerrainService({} as never, {} as never, undefined, undefined, c);
    expect(await terrain.movePoints(60_000)).toBe("done");
    expect([...rows.keys()].sort()).toEqual([`${P}|height|g:710,5010`, `${P}|height|t:720,5020`]);
  });

  it("reads a kept grid that does not lie over its tile live again", async () => {
    const { client, fetchImpl } = cogHost();
    const { c, rows } = memoryCache();
    const elsewhere = { width: 2, height: 2, originLon: 9, originLat: 52, stepLon: 0.1, stepLat: 0.1 };
    rows.set(`${P}|height|g:750,5050`, encodeGrid({ ...elsewhere, values: Float32Array.from([1, 1, 1, 1]) }));
    const terrain = new TerrainService(client, {} as never, noImport() as never, undefined, c);
    const h = await terrain.heights([[7.505, 50.505]], P);
    expect(h.live).toBe(1);
    expect(h.values).toEqual([await client.elevation(7.505, 50.505)]);
    expect(fetchImpl).toHaveBeenCalled();
  });

  it("adds no more heights to a point tile that holds MAX_TILE_HEIGHTS when moving points into it", async () => {
    const { c, rows } = memoryCache();
    const full: Record<string, number> = {};
    for (let i = 0; i < MAX_TILE_HEIGHTS; i++) full[`37.00${String(i).padStart(3, "0")},35.30000`] = 1;
    rows.set(`${P}|height|t:3700,3530`, JSON.stringify(full));
    rows.set(`${P}|height|37.00550,35.30500`, "5");
    c.heightPoints = pointsOf(rows, [P]);
    const terrain = new TerrainService({} as never, {} as never, undefined, undefined, c);
    expect(await terrain.movePoints(60_000)).toBe("done");
    expect(Object.keys(JSON.parse(rows.get(`${P}|height|t:3700,3530`)!))).toHaveLength(MAX_TILE_HEIGHTS);
    expect(rows.has(`${P}|height|37.00550,35.30500`)).toBe(false);
  });

  it("moves heights kept a point at a time into their tiles in the background, without reading them live", async () => {
    const dem = { elevation: vi.fn(async () => 1) };
    const { c, rows } = memoryCache();
    rows.set(`${P}|height|7.10000,50.10000`, "71");
    rows.set(`${P}|height|7.10500,50.10500`, "72");
    rows.set(`${P}|height|7.20000,50.20000`, "");
    rows.set(`${P}|height|7.30000,50.30000`, "not a height");
    const asked: HeightCursor[] = [];
    c.heightPoints = pointsOf(rows, ["00000000-0000-4000-8000-000000000000", P], asked);
    const terrain = new TerrainService(dem as never, {} as never, undefined, undefined, c);
    expect(await terrain.movePoints(60_000)).toBe("done");
    // Each project from its first point, then on after the last key read, past the rows just moved.
    expect(asked).toEqual([
      { project: null, key: null },
      { project: "00000000-0000-4000-8000-000000000000", key: null },
      { project: P, key: "7.30000,50.30000" },
      { project: P, key: null },
    ]);
    expect(dem.elevation).not.toHaveBeenCalled();
    expect(JSON.parse(rows.get(`${P}|height|t:710,5010`)!)).toEqual({
      "7.10000,50.10000": 71,
      "7.10500,50.10500": 72,
    });
    expect(JSON.parse(rows.get(`${P}|height|t:720,5020`)!)).toEqual({ "7.20000,50.20000": null });
    // Every point kept one by one is gone, the unreadable one too (read live when asked for again).
    expect([...rows.keys()].filter((k) => !k.includes("|t:"))).toEqual([]);
  });

  it("passes over a project whose tiles cannot be written, moves the others, and tries it again later", async () => {
    const Q = "22222222-2222-4222-8222-222222222222";
    const { c, rows } = memoryCache();
    rows.set(`${P}|height|7.10000,50.10000`, "71");
    rows.set(`${Q}|height|8.10000,51.10000`, "81");
    c.heightPoints = pointsOf(rows, [P, Q]);
    const changeOwn = c.changeOwn.bind(c);
    c.changeOwn = async (p, kind, keys, update) => (p === P ? false : changeOwn(p, kind, keys, update));
    const terrain = new TerrainService({} as never, {} as never, undefined, undefined, c);
    expect(await terrain.movePoints(60_000)).toBe("stuck");
    expect(rows.get(`${P}|height|7.10000,50.10000`)).toBe("71");
    expect(rows.has(`${Q}|height|8.10000,51.10000`)).toBe(false);
    expect(JSON.parse(rows.get(`${Q}|height|t:810,5110`)!)).toEqual({ "8.10000,51.10000": 81 });
    // The next pass starts from the first project again: once its tiles can be written, it is moved too.
    c.changeOwn = changeOwn;
    expect(await terrain.movePoints(60_000)).toBe("done");
    expect(rows.has(`${P}|height|7.10000,50.10000`)).toBe(false);
  });

  it("throws when the store cannot be read, so the move is tried again instead of taken as done", async () => {
    const { c } = memoryCache();
    c.heightPoints = async () => {
      throw new Error("canceling statement due to statement timeout");
    };
    const terrain = new TerrainService({} as never, {} as never, undefined, undefined, c);
    await expect(terrain.movePoints(60_000)).rejects.toThrow("statement timeout");
  });

  it("fetches without a project, and keeps nothing", async () => {
    const { c, rows } = memoryCache();
    const fetch = vi.fn(async () => "x");
    expect(await c.through(undefined, "facts", "k", fetch)).toEqual({ body: "x", source: "live" });
    expect(await c.through(P, "facts", "k", fetch)).toEqual({ body: "x", source: "live" });
    expect(await c.through(P, "facts", "k", fetch)).toEqual({ body: "x", source: "cache" });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(rows.size).toBe(1);
  });
});

describe("area facts (#140 step 3)", () => {
  it("samples the area inside its polygons, their middles and always its centre", () => {
    const all = samplePoints([0, 0, 3, 3], []);
    expect(all[0]).toEqual([1.5, 1.5]);
    expect(all).toHaveLength(9);
    const west = {
      ring: [
        [0, 0],
        [1.2, 0],
        [1.2, 3],
        [0, 3],
        [0, 0],
      ] as [number, number][],
    };
    const pts = samplePoints([0, 0, 3, 3], [west]);
    expect(pts[1]).toEqual([0.6, 1.5]);
    expect(pts.slice(1).every(([x]) => x < 1.2)).toBe(true);
  });

  it("names the main country and says when the area crosses a border", () => {
    const sy = { iso2: "SY", iso3: "SYR", name: "Syria" };
    const tr = { iso2: "TR", iso3: "TUR", name: "Türkiye" };
    const sea = { iso2: null, iso3: null, name: null };
    expect(countryShares([sy, sy, tr, sea, sy])).toEqual([
      { ...sy, share: 0.75 },
      { ...tr, share: 0.25 },
    ]);
    expect(countryShares([sea])).toEqual([]);
  });
});

describe("a country's figures kept under either of its codes (MSL-1)", () => {
  const SYRIA = JSON.stringify({ country: { iso3: "SYR", iso2: "SY" }, fx: { year: 2022, value: 2505.7 } });

  it("reads figures kept under the alpha-3 code when asked with the alpha-2 one, without asking live", async () => {
    const { c, rows } = memoryCache();
    rows.set(
      `${P}|facts|${factKey.economyCountries}`,
      JSON.stringify([{ iso3: "SYR", iso2: "SY", name: "Syria" }]),
    );
    rows.set(`${P}|facts|${factKey.economy("SYR", 2023)}`, SYRIA);
    const live = vi.fn(async () => {
      throw new Error("World Bank data is unavailable right now");
    });
    const got = await keptCountryFact(c, P, "SY", (x) => factKey.economy(x, 2023), live);
    expect(got).toEqual(JSON.parse(SYRIA));
    expect(live).not.toHaveBeenCalled();
    // And the other way round.
    rows.set(`${P}|facts|${factKey.benefitIndicators("SY")}`, '{"gdp":1}');
    expect(await keptCountryFact(c, P, "syr", factKey.benefitIndicators, live)).toEqual({ gdp: 1 });
  });

  it("finds the other code in the area's countries when the World Bank list is not kept", async () => {
    const { c, rows } = memoryCache();
    rows.set(
      `${P}|facts|${factKey.areaCountries}`,
      JSON.stringify({
        bbox: [36, 33, 37, 34],
        main: { iso3: "SYR", iso2: "SY", name: "Syria", share: 1 },
        countries: [],
      }),
    );
    rows.set(`${P}|facts|${factKey.economy("SYR", 2023)}`, SYRIA);
    const live = vi.fn(async () => ({}));
    expect(await keptCountryFact(c, P, "SY", (x) => factKey.economy(x, 2023), live)).toEqual(
      JSON.parse(SYRIA),
    );
    expect(live).not.toHaveBeenCalled();
  });

  it("asks live and keeps the answer under the code asked with when neither is kept", async () => {
    const { c, rows } = memoryCache();
    const live = vi.fn(async () => ({ ok: true }));
    expect(await keptCountryFact(c, P, "SY", factKey.appraisalFacts, live)).toEqual({ ok: true });
    expect(rows.get(`${P}|facts|${factKey.appraisalFacts("SY")}`)).toBe('{"ok":true}');
    expect(await keptCountryFact(c, P, "SY", factKey.appraisalFacts, live)).toEqual({ ok: true });
    expect(live).toHaveBeenCalledTimes(1);
    // Without a project, always live.
    await keptCountryFact(c, null, "SY", factKey.appraisalFacts, live);
    expect(live).toHaveBeenCalledTimes(2);
  });

  it("reads figures kept before they were checked again, and keeps those only while offline (SYR-B7)", async () => {
    const { c, rows } = memoryCache();
    rows.set(
      `${P}|facts|${factKey.economyCountries}`,
      JSON.stringify([{ iso3: "SYR", iso2: "SY", name: "Syria" }]),
    );
    rows.set(`${P}|facts|${factKey.economy("SYR", 2023)}`, SYRIA);
    const checked = { ...JSON.parse(SYRIA), fx: { year: 2022, value: 37.5 }, consistent: true };
    const usable = (b: string) => (JSON.parse(b) as { consistent?: boolean }).consistent === true;
    const key = (x: string) => factKey.economy(x, 2023);
    const offline = vi.fn(async () => {
      throw new Error("World Bank data is unavailable right now");
    });
    expect(await keptCountryFact(c, P, "SYR", key, offline, usable)).toEqual(JSON.parse(SYRIA));
    expect(offline).toHaveBeenCalledTimes(1);
    const live = vi.fn(async () => checked);
    expect(await keptCountryFact(c, P, "SYR", key, live, usable)).toEqual(checked);
    expect(JSON.parse(rows.get(`${P}|facts|${key("SYR")}`)!)).toEqual(checked);
    expect(await keptCountryFact(c, P, "SY", key, live, usable)).toEqual(checked);
    expect(live).toHaveBeenCalledTimes(1);
  });
});
