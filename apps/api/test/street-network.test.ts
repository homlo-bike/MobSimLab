import { Test } from "@nestjs/testing";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { OverpassClient, OverpassError, overpassEndpoint } from "../src/gateway/overpass.client";
import type { GeodataReader } from "../src/geodata/geodata-reader";
import { parseBbox } from "../src/street-network/street-network.controller";
import {
  bikeAmenities,
  bikeAmenityKind,
  bikeAmenityQuery,
  buildingQuery,
  buildingUse,
  footprints,
  MAIN_ROAD_CLASSES,
  osmNumber,
  placeKind,
  placeQuery,
  places,
  LIVE_RAIL_AREA_MAX_KM2,
  railAreaQuery,
  middleOf,
  boxKm2,
  railQuery,
  StreetNetworkService,
  streetQuery,
  tileBbox,
} from "../src/street-network/street-network.service";
import { StreetNetworkModule } from "../src/street-network/street-network.module";

const XML = '<osm version="0.6"><node id="1" lat="50" lon="7"/></osm>';

function client(responses: Array<number | string>) {
  const fetchImpl = vi.fn(async () => {
    const r = responses.shift();
    return typeof r === "number" ? new Response("busy", { status: r }) : new Response(r ?? XML);
  });
  return {
    fetchImpl,
    c: new OverpassClient({
      endpoint: "https://overpass.test/api/interpreter",
      fetchImpl,
      sleep: async () => {},
      minIntervalMs: 0,
      backoffMs: [1, 1],
    }),
  };
}

describe("street tiles", () => {
  it("computes tile bounds", () => {
    const [s, w, n, e] = tileBbox(14, 8508, 5489); // Köln
    expect(w).toBeCloseTo(6.9434, 3);
    expect(e - w).toBeCloseTo(360 / 2 ** 14, 9);
    expect(n).toBeGreaterThan(s);
    expect(s).toBeGreaterThan(50.9);
  });

  it("asks only for roads and their turn restrictions", () => {
    const q = streetQuery(14, 8508, 5489);
    expect(q).toContain('way["highway"~"^(motorway|');
    expect(q).toContain('rel(bw.w)["type"="restriction"]');
    expect(q).not.toContain('"building"');
  });

  it("asks only for main roads in a main-roads-only tile", () => {
    const q = streetQuery(14, 8508, 5489, MAIN_ROAD_CLASSES);
    expect(q).toContain('way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link)$"]');
    expect(q).not.toContain("residential");
  });

  it("serves only main roads for a tile asked for light", async () => {
    const { fetchImpl, c } = client([XML, XML]);
    const mod = await Test.createTestingModule({ imports: [StreetNetworkModule] })
      .overrideProvider(OverpassClient)
      .useValue(c)
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    await request(app.getHttpServer()).get("/api/street-network/tiles/14/8508/5489?light=1").expect(200);
    await request(app.getHttpServer()).get("/api/street-network/tiles/14/8508/5489").expect(200);
    const asked = fetchImpl.mock.calls.map((call) =>
      decodeURIComponent(String((call as unknown[])[1] && ((call as unknown[])[1] as RequestInit).body)),
    );
    expect(asked[0]).toContain("motorway|motorway_link|trunk");
    expect(asked[0]).not.toContain("residential");
    expect(asked[1]).toContain("residential");
    await app.close();
  });

  it("asks for railway tracks of every kind, not roads", () => {
    const q = railQuery(14, 8508, 5489);
    expect(q).toContain('way["railway"~"^(rail|light_rail|tram|subway|');
    expect(q).toContain("node(w.w)");
    expect(q).not.toContain('"highway"');
  });

  it("serves railway tiles apart from street tiles", async () => {
    const RAIL = '<osm version="0.6"><way id="9"/></osm>';
    const { fetchImpl, c } = client([RAIL, XML]);
    const mod = await Test.createTestingModule({ imports: [StreetNetworkModule] })
      .overrideProvider(OverpassClient)
      .useValue(c)
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    const rail = await request(app.getHttpServer()).get("/api/street-network/rail-tiles/14/8508/5489");
    expect(rail.status).toBe(200);
    expect(rail.text).toBe(RAIL);
    const road = await request(app.getHttpServer()).get("/api/street-network/tiles/14/8508/5489");
    expect(road.text).toBe(XML);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await request(app.getHttpServer()).get("/api/street-network/rail-tiles/14/x/1").expect(400);
    await app.close();
  });

  it("serves walk tiles (with paths and cycle tracks) for the cargo bike plugin", async () => {
    const WALK = '<osm version="0.6"><way id="7"/></osm>';
    const { fetchImpl, c } = client([WALK]);
    const mod = await Test.createTestingModule({ imports: [StreetNetworkModule] })
      .overrideProvider(OverpassClient)
      .useValue(c)
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    const ok = await request(app.getHttpServer()).get("/api/street-network/walk-tiles/14/8508/5489");
    expect(ok.status).toBe(200);
    expect(ok.text).toBe(WALK);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await request(app.getHttpServer()).get("/api/street-network/walk-tiles/14/x/1").expect(400);
    await app.close();
  });

  it("finds bicycle charging points and secure or cargo bike parkings", () => {
    const q = bikeAmenityQuery(14, 8508, 5489);
    expect(q).toContain('["amenity"="charging_station"]["bicycle"~"^(yes|designated)$"]');
    expect(q).toContain('["bicycle_parking"~"^(lockers|shed|building)$"]');
    expect(bikeAmenityKind({ amenity: "charging_station" })).toBeNull();
    expect(bikeAmenityKind({ amenity: "bicycle_parking", bicycle_parking: "stands" })).toBeNull();
    expect(bikeAmenityKind({ amenity: "bicycle_parking", supervised: "yes" })).toBe("secure_parking");
    expect(
      bikeAmenityKind({ amenity: "bicycle_parking", bicycle_parking: "lockers", "capacity:cargo_bike": "4" }),
    ).toBe("cargo_parking");
    const json = JSON.stringify({
      elements: [
        {
          type: "node",
          id: 1,
          lat: 50.1,
          lon: 7.1,
          tags: { amenity: "charging_station", bicycle: "yes", fee: "no" },
        },
        {
          type: "way",
          id: 2,
          center: { lat: 50.2, lon: 7.2 },
          tags: { amenity: "bicycle_parking", bicycle_parking: "shed", name: "Radstation", capacity: "40" },
        },
        { type: "node", id: 3, lat: 50.3, lon: 7.3, tags: { amenity: "bicycle_parking" } },
      ],
    });
    expect(bikeAmenities(json)).toEqual([
      { id: "n1", kind: "charging", lonlat: [7.1, 50.1], fee: "no" },
      { id: "w2", kind: "secure_parking", lonlat: [7.2, 50.2], name: "Radstation", capacity: "40" },
    ]);
  });

  it("serves bike amenity tiles as JSON", async () => {
    const { c } = client([JSON.stringify({ elements: [] })]);
    const mod = await Test.createTestingModule({ imports: [StreetNetworkModule] })
      .overrideProvider(OverpassClient)
      .useValue(c)
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    const ok = await request(app.getHttpServer()).get("/api/street-network/bike-amenity-tiles/14/8508/5489");
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.text)).toEqual({ amenities: [] });
    await request(app.getHttpServer()).get("/api/street-network/bike-amenity-tiles/14/x/1").expect(400);
    await app.close();
  });

  it("serves a tile, caches it, and rejects invalid tiles", async () => {
    const { fetchImpl, c } = client([XML]);
    const mod = await Test.createTestingModule({ imports: [StreetNetworkModule] })
      .overrideProvider(OverpassClient)
      .useValue(c)
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    const ok = await request(app.getHttpServer()).get("/api/street-network/tiles/14/8508/5489");
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toContain("application/xml");
    expect(ok.text).toBe(XML);
    await request(app.getHttpServer()).get("/api/street-network/tiles/14/8508/5489").expect(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await request(app.getHttpServer()).get("/api/street-network/tiles/14/99999/1").expect(400);
    await request(app.getHttpServer()).get("/api/street-network/tiles/14/-1/1").expect(400);
    await app.close();
  });

  it("answers an OpenStreetMap failure as JSON the browser does not keep", async () => {
    const { c } = client([503, 503, 503]);
    const mod = await Test.createTestingModule({ imports: [StreetNetworkModule] })
      .overrideProvider(OverpassClient)
      .useValue(c)
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    const bad = await request(app.getHttpServer()).get("/api/street-network/tiles/14/8508/5489");
    expect(bad.status).toBe(502);
    expect(bad.headers["cache-control"]).toBe("no-store");
    expect(bad.headers["content-type"]).toContain("application/json");
    expect(bad.body.message).toMatch(/unavailable/);
    await app.close();
  });

  it("retries busy answers and gives up with 502", async () => {
    const ok = client([429, 504, XML]);
    await expect(ok.c.run("q")).resolves.toBe(XML);
    expect(ok.fetchImpl).toHaveBeenCalledTimes(3);
    const bad = client([503, 503, 503]);
    await expect(bad.c.run("q")).rejects.toMatchObject({ status: 502 });
    const notFound = client([400]);
    await expect(notFound.c.run("q")).rejects.toMatchObject({ status: 502 });
    expect(notFound.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("does not advise importing OSM for a place outside the project's import", async () => {
    const overpass = {
      run: async () => {
        throw new OverpassError("OpenStreetMap's Overpass service is busy ... import the area's data", 502);
      },
    } as unknown as OverpassClient;
    const imported = (has: boolean) =>
      ({
        onChange: () => {},
        buildings: async () => null,
        hasOsm: async () => has,
      }) as unknown as GeodataReader;
    const outside = new StreetNetworkService(overpass, imported(true));
    await expect(outside.buildingTile(1, 2, "p1")).rejects.toThrow(/outside the project's imported/);
    await expect(outside.buildingTile(1, 2, "p1")).rejects.toMatchObject({ status: 502 });
    const none = new StreetNetworkService(overpass, imported(false));
    await expect(none.buildingTile(1, 2, "p1")).rejects.toThrow(/import the area/);
  });

  it("draws the overview of existing railways from the project's import only, simplified to the box", async () => {
    const overpass = {
      run: async () => {
        throw new Error("the overview never asks Overpass");
      },
    } as unknown as OverpassClient;
    const line = {
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [36.3, 33.5],
          [36.7, 34.7],
        ],
      },
      properties: { kind: "rail", name: "Hejaz", service: null, usage: "main", way: 7 },
    };
    const asked: [string, number[], number][] = [];
    const imported = {
      onChange: () => {},
      railLines: async (p: string, b: number[], tol: number) => {
        asked.push([p, b, tol]);
        return p === "p1" ? [line] : null;
      },
    } as unknown as GeodataReader;
    const s = new StreetNetworkService(overpass, imported);
    const got = JSON.parse(await s.railOverview([35, 32, 39, 37], "p1")) as Record<string, unknown>;
    expect(got).toEqual({ type: "FeatureCollection", covered: true, features: [line] });
    // About a pixel of a map 4,000 pixels across: 5° / 4000.
    expect(asked[0]![2]).toBeCloseTo(5 / 4000, 6);
    // No import there, or no project: nothing, and it says so.
    expect(JSON.parse(await s.railOverview([35, 32, 39, 37], "p2"))).toMatchObject({
      covered: false,
      features: [],
    });
    expect(JSON.parse(await s.railOverview([35, 32, 39, 37]))).toMatchObject({
      covered: false,
      features: [],
    });
    // Taking railways over without an import and without a project area: none.
    expect(await new StreetNetworkService(overpass).railArea("p1")).toBeNull();
    // A country fits in one box; the water's 1° limit stays as it was.
    expect(parseBbox("35.5,32.25,42.5,37.5", 12)).toEqual([35.5, 32.25, 42.5, 37.5]);
    expect(() => parseBbox("35.5,32.3,48.4,37.4", 12)).toThrow(/12°/);
    expect(() => parseBbox("35.5,32.3,42.4,37.4")).toThrow(/1°/);
  });

  it("reads the railways of a project area without an import live, up to a size", async () => {
    /** A database holding one project with these area polygons. */
    const db = (polygons: unknown[]) =>
      ({
        selectFrom: () => ({
          select: () => ({ where: () => ({ executeTakeFirst: async () => ({ area_polygons: polygons }) }) }),
        }),
      }) as never;
    const square = (id: string, w: number, s: number, d: number) => ({
      id,
      name: id,
      detail: "full",
      ring: [
        [w, s],
        [w + d, s],
        [w + d, s + d],
        [w, s + d],
        [w, s],
      ],
    });
    const noImport = {
      railArea: async () => null,
      hasOsm: async () => false,
      onChange: () => {},
    } as unknown as GeodataReader;
    const { fetchImpl, c } = client([XML]);
    const s = new StreetNetworkService(
      c,
      noImport,
      undefined,
      db([square("a1", 36.2, 33.4, 0.2), square("a2", 36.7, 34.7, 0.1)]),
    );
    const got = await s.railAreaWithImport("p1");
    expect(got).toEqual({ xml: XML, importId: null });
    // One Overpass request with a box per polygon; asked again, it is not read twice.
    expect(await s.railArea("p1")).toBe(XML);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const asked = decodeURIComponent(String(((fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit).body));
    expect(asked).toContain("33.40000,36.20000,33.60000,36.40000");
    expect(asked).toContain("34.70000,36.70000,34.80000,36.80000");
    // A project area larger than the limit (about 3° square) is not read live.
    const big = new StreetNetworkService(c, noImport, undefined, db([square("a3", 36, 32, 3)]));
    expect(await big.railArea("p1")).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(LIVE_RAIL_AREA_MAX_KM2).toBeLessThan(9 * 111 * 90);
    // A thin diagonal corridor covers little ground, but its box is what Overpass would read: not read live.
    const corridor = {
      id: "a4",
      name: "a4",
      detail: "main",
      ring: [
        [36, 32],
        [36.05, 32],
        [38.05, 34],
        [38, 34],
        [36, 32],
      ],
    };
    const thin = new StreetNetworkService(c, noImport, undefined, db([corridor]));
    expect(await thin.railArea("p1")).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    // A box inside another is asked for once and adds no ground (a Full town in a Main roads polygon).
    const { fetchImpl: f2, c: c2 } = client([XML]);
    const nested = new StreetNetworkService(
      c2,
      noImport,
      undefined,
      db([square("a5", 36, 33, 0.9), square("a6", 36.2, 33.2, 0.3)]),
    );
    expect(await nested.railArea("p1")).toBe(XML);
    const nestedAsk = decodeURIComponent(String(((f2.mock.calls[0] as unknown[])[1] as RequestInit).body));
    expect(nestedAsk).toContain("33.00000,36.00000,33.90000,36.90000");
    expect(nestedAsk).not.toContain("33.20000,36.20000");
    // An Overpass answer that ran out of memory (200 with a remark) is an error, and is not kept.
    const oom = `<osm version="0.6"><remark> runtime error: Query run out of memory using about 64 MB of RAM. </remark></osm>`;
    const { c: c3 } = client([oom, XML]);
    const failing = new StreetNetworkService(c3, noImport, undefined, db([square("a7", 37, 35, 0.2)]));
    await expect(failing.railArea("p1")).rejects.toThrow(/run out of memory/);
    expect(await failing.railArea("p1")).toBe(XML);
    // An import is read first.
    const withImport = {
      railArea: async () => ({ xml: "<osm/>", importId: "i1" }),
      onChange: () => {},
    } as unknown as GeodataReader;
    const s2 = new StreetNetworkService(c, withImport, undefined, db([square("a1", 36.2, 33.4, 0.2)]));
    expect(await s2.railAreaWithImport("p1")).toEqual({ xml: "<osm/>", importId: "i1" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reads the railways of the map view for a project without an area yet, cut to its middle", async () => {
    const noArea = {
      selectFrom: () => ({
        select: () => ({ where: () => ({ executeTakeFirst: async () => ({ area_polygons: [] }) }) }),
      }),
    } as never;
    const noImport = {
      railArea: async () => null,
      hasOsm: async () => false,
      onChange: () => {},
    } as unknown as GeodataReader;
    const { fetchImpl, c } = client([XML, XML]);
    const s = new StreetNetworkService(c, noImport, undefined, noArea);
    // Without a view, none, as before.
    expect(await s.railAreaWithImport("p1")).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await s.railAreaWithImport("p1", [36.2, 33.4, 36.4, 33.6])).toEqual({ xml: XML, importId: null });
    const asked = decodeURIComponent(String(((fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit).body));
    expect(asked).toContain("33.40000,36.20000,33.60000,36.40000");
    // A whole country in view: its middle, within the limit.
    expect(await s.railAreaWithImport("p1", [35.5, 32.25, 42.5, 37.5])).toEqual({ xml: XML, importId: null });
    const middle = middleOf([35.5, 32.25, 42.5, 37.5], LIVE_RAIL_AREA_MAX_KM2);
    expect(boxKm2(middle)).toBeLessThanOrEqual(LIVE_RAIL_AREA_MAX_KM2);
    expect(boxKm2(middle)).toBeGreaterThan(LIVE_RAIL_AREA_MAX_KM2 * 0.9);
    expect((middle[0] + middle[2]) / 2).toBeCloseTo(39, 1);
    expect((middle[1] + middle[3]) / 2).toBeCloseTo(34.875, 1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("asks for every railway, station and platform of the area's boxes with the railways' nodes", () => {
    const q = railAreaQuery([[36.2, 33.4, 36.4, 33.6]]);
    expect(q).toContain('way["railway"~"^(rail|light_rail|');
    expect(q).toContain('node["railway"~"^(station|halt)$"](33.40000,36.20000,33.60000,36.40000)');
    expect(q).toContain('way["public_transport"="platform"]');
    expect(q).toContain("node(w.w)");
    expect(q).toContain("[out:xml]");
  });

  it("only accepts an https Overpass endpoint", () => {
    expect(overpassEndpoint({})).toContain("https://");
    expect(() => overpassEndpoint({ MOBSIMLAB_OVERPASS_URL: "http://example.org/api" })).toThrow();
  });

  it("asks for buildings, not building=no, as JSON with geometry", () => {
    const q = buildingQuery(14, 8508, 5489);
    expect(q).toContain("[out:json]");
    expect(q).toContain('way["building"]["building"!="no"]');
    expect(q).toContain('rel["building"]["building"!="no"]["type"="multipolygon"]');
    expect(q).toContain("out tags geom;");
  });

  it("reads OSM heights and storeys", () => {
    expect(osmNumber("12")).toBe(12);
    expect(osmNumber("12.5 m")).toBe(12.5);
    expect(osmNumber("7,5")).toBe(7.5);
    expect(osmNumber("3;4")).toBe(3);
    expect(osmNumber("tall")).toBeUndefined();
    expect(osmNumber("0")).toBeUndefined();
    expect(osmNumber(undefined)).toBeUndefined();
  });

  it("turns ways and multipolygons into footprints", () => {
    const sq = (x: number) => [
      { lat: 50, lon: x },
      { lat: 50, lon: x + 0.001 },
      { lat: 50.001, lon: x + 0.001 },
      { lat: 50, lon: x },
    ];
    const json = JSON.stringify({
      elements: [
        { type: "way", id: 1, tags: { building: "yes", height: "15 m" }, geometry: sq(7) },
        { type: "way", id: 2, tags: { building: "house", "building:levels": "2" }, geometry: sq(7.01) },
        { type: "way", id: 3, tags: { building: "yes", location: "underground" }, geometry: sq(7.02) },
        { type: "way", id: 4, tags: { building: "yes" }, geometry: sq(7.03).slice(0, 3) },
        {
          type: "relation",
          id: 5,
          tags: { building: "yes", type: "multipolygon" },
          members: [
            { type: "way", role: "outer", geometry: sq(7.04) },
            { type: "way", role: "inner", geometry: sq(7.05) },
          ],
        },
      ],
    });
    const f = footprints(json);
    expect(f.map((b) => b.id)).toEqual(["w1", "w2", "r5"]);
    expect(f[0]).toMatchObject({ height_m: 15 });
    expect(f[0]).not.toHaveProperty("levels");
    expect(f[1]).toMatchObject({ levels: 2, use: "house" });
    expect(f[0]).toMatchObject({ use: "yes" });
    expect(f[2]!.ring[0]).toEqual([7.04, 50]);
  });

  it("names what a building is used for", () => {
    expect(buildingUse({ building: "Apartments" })).toBe("apartments");
    expect(buildingUse({ building: "yes", shop: "bakery" })).toBe("shop");
    expect(buildingUse({ building: "yes", office: "company" })).toBe("office");
    expect(buildingUse({ building: "yes", amenity: "School" })).toBe("amenity:school");
    expect(buildingUse({})).toBe("yes");
  });

  it("reads schools, universities, hospitals and clinics", () => {
    expect(placeQuery(14, 8508, 5489)).toContain(
      'nwr["amenity"~"^(school|kindergarten|college|university|hospital|clinic|doctors)$"]',
    );
    const json = JSON.stringify({
      elements: [
        { type: "node", id: 1, lat: 50, lon: 7, tags: { amenity: "school", name: "A" } },
        { type: "way", id: 2, center: { lat: 50.1, lon: 7.1 }, tags: { amenity: "university" } },
        { type: "relation", id: 3, center: { lat: 50.2, lon: 7.2 }, tags: { healthcare: "hospital" } },
        { type: "node", id: 4, lat: 50.3, lon: 7.3, tags: { amenity: "doctors" } },
        { type: "node", id: 5, lat: 50.4, lon: 7.4, tags: { amenity: "bench" } },
        { type: "way", id: 6, tags: { amenity: "clinic" } },
      ],
    });
    expect(places(json)).toEqual([
      { id: "n1", kind: "school", lonlat: [7, 50], name: "A" },
      { id: "w2", kind: "university", lonlat: [7.1, 50.1] },
      { id: "r3", kind: "hospital", lonlat: [7.2, 50.2] },
      { id: "n4", kind: "clinic", lonlat: [7.3, 50.3] },
    ]);
    expect(placeKind({ amenity: "kindergarten" })).toBe("school");
    expect(placeKind({ healthcare: "centre" })).toBe("clinic");
  });

  it("serves building tiles as footprints", async () => {
    const OSM = JSON.stringify({
      elements: [
        {
          type: "way",
          id: 7,
          tags: { building: "yes" },
          geometry: [
            { lat: 50, lon: 7 },
            { lat: 50, lon: 7.001 },
            { lat: 50.001, lon: 7 },
            { lat: 50, lon: 7 },
          ],
        },
      ],
    });
    const { fetchImpl, c } = client([OSM]);
    const mod = await Test.createTestingModule({ imports: [StreetNetworkModule] })
      .overrideProvider(OverpassClient)
      .useValue(c)
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    const res = await request(app.getHttpServer()).get("/api/street-network/building-tiles/14/8508/5489");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(JSON.parse(res.text).buildings).toHaveLength(1);
    await request(app.getHttpServer()).get("/api/street-network/building-tiles/14/8508/5489").expect(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await app.close();
  });
});
