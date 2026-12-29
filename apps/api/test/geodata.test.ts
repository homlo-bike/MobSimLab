import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HttpException } from "@nestjs/common";
import {
  CONNECT_BACKOFF_MS,
  GeofabrikClient,
  GeofabrikError,
  mirrorFolders,
  parseListing,
  regionsCovering,
  regionsHolding,
} from "../src/gateway/geofabrik.client";
import { extractVia, GeodataService } from "../src/geodata/geodata.service";
import { OverpassClient, OverpassError } from "../src/gateway/overpass.client";
import {
  cutTiles,
  decodeValues,
  decodeValuesAsync,
  encodeValues,
  sample,
  tileBounds,
} from "../src/geodata/dem-tiles";
import { DemUploadError, resampleDem } from "../src/geodata/dem-upload";
import { ToolError } from "../src/geodata/osm-tools";
import { clipTo, GeodataReader, holds, railKind, tileKey, toElement } from "../src/geodata/geodata-reader";
import type { ProjectDataCache } from "../src/projects/data-cache";
import type { Database } from "../src/db/database";
import { bufferReader } from "../src/population/geotiff";
import { buildTiff } from "./support/tiff";
import {
  areaQuery,
  fetchArea,
  MAX_FAILED_IN_A_ROW,
  osmBase,
  quarters,
  runtimeError,
  splitBox,
} from "../src/geodata/overpass-import";
import { bboxAreaKm2, geodataSettings } from "../src/geodata/settings";

describe("geodata settings", () => {
  it("has defaults and refuses values out of range", () => {
    const s = geodataSettings({});
    expect(s.overpass).toMatchObject({ maxAreaKm2: 400, tileKm: 3, intervalS: 5, cacheDays: 7 });
    expect(s.geofabrikUrl).toBe("https://download.geofabrik.de");
    expect(geodataSettings({ MOBSIMLAB_OSM_OVERPASS_MAX_KM2: "50" }).overpass.maxAreaKm2).toBe(50);
    expect(() => geodataSettings({ MOBSIMLAB_OSM_OVERPASS_TILE_KM: "0" })).toThrow();
    expect(() => geodataSettings({ MOBSIMLAB_GEOFABRIK_URL: "http://example.org" })).toThrow();
  });

  it("measures a box in km²", () => {
    expect(bboxAreaKm2([0, 0, 1, 1])).toBeCloseTo(111.32 * 111.32, -1);
    expect(bboxAreaKm2([7, 60, 8, 61])).toBeCloseTo(111.32 * 111.32 * Math.cos((60.5 * Math.PI) / 180), -1);
  });
});

describe("Overpass area fetch", () => {
  it("asks for nodes, ways and multipolygon or restriction relations only", () => {
    const q = areaQuery([7, 50, 7.1, 50.1], 180, 1000);
    expect(q).toContain("[timeout:180][maxsize:1000]");
    expect(q).toContain("node(50.0000000,7.0000000,50.1000000,7.1000000)");
    expect(q).toContain(
      'rel(50.0000000,7.0000000,50.1000000,7.1000000)["type"~"^(multipolygon|restriction)$"]',
    );
  });

  it("splits an area into tiles and a failed tile into quarters", () => {
    const tiles = splitBox([7, 50, 7.2, 50.1], 3);
    // 0.2° of longitude at 50° N is about 14.3 km: 5 columns; 0.1° of latitude is 11.1 km: 4 rows.
    expect(tiles).toHaveLength(20);
    expect(tiles[0]![0]).toBe(7);
    expect(tiles.at(-1)![2]).toBeCloseTo(7.2);
    expect(splitBox([7, 50, 7.001, 50.001], 3)).toEqual([[7, 50, 7.001, 50.001]]);
    expect(quarters([0, 0, 2, 2])).toEqual([
      [0, 0, 1, 1],
      [1, 0, 2, 1],
      [0, 1, 1, 2],
      [1, 1, 2, 2],
    ]);
  });

  it("reads the data date and runtime errors of an answer", () => {
    expect(osmBase('<osm><meta osm_base="2026-11-15T08:00:00Z"/></osm>')).toBe("2026-11-15T08:00:00Z");
    expect(osmBase("<osm/>")).toBeNull();
    expect(runtimeError('<osm><remark> runtime error: Query timed out in "query" </remark></osm>')).toMatch(
      /^runtime error: Query timed out/,
    );
    expect(runtimeError("<osm/>")).toBeNull();
  });

  /** A client whose `run` fails for the tile numbers in `failing` (counted from 0, in asking order). */
  function fakeClient(failing: (n: number) => boolean) {
    let n = 0;
    const run = vi.fn(async (_q: string, _s?: AbortSignal, onAnswer?: (e: string) => void) => {
      if (failing(n++)) throw new OverpassError("Overpass answered 503", 503);
      onAnswer?.("https://a.test/api/interpreter");
      return '<osm><meta osm_base="2026-12-01T00:00:00Z"/></osm>';
    });
    return { run } as unknown as OverpassClient & { run: typeof run };
  }

  async function fetchOpts(dir: string, keepGoing: boolean) {
    return {
      tileKm: 3,
      minTileKm: 0.5,
      queryTimeoutS: 60,
      maxBytes: 1_000_000,
      cacheDir: join(dir, "cache"),
      cacheDays: 7,
      endpoint: "https://a.test/api/interpreter",
      keepGoing,
    };
  }

  it("lists the tiles no server gave and keeps the others when asked to keep going", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ovp-"));
    try {
      const box: [number, number, number, number] = [7, 50, 7.08, 50.05]; // 2 × 2 tiles
      const client = fakeClient((n) => n === 1);
      const r = await fetchArea(client, box, join(dir, "work"), await fetchOpts(dir, true));
      expect(r.files).toHaveLength(3);
      expect(r.missing).toEqual([
        splitBox(box, 3)[1]!
          .map((v) => v.toFixed(5))
          .join(","),
      ]);
      expect(r.servers).toEqual(["https://a.test/api/interpreter"]);
      // Without keepGoing the first failed tile fails the whole fetch.
      await expect(
        fetchArea(
          fakeClient((n) => n === 0),
          box,
          join(dir, "work2"),
          {
            ...(await fetchOpts(dir, false)),
            cacheDir: join(dir, "cache2"),
          },
        ),
      ).rejects.toThrow(/503/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("gives up when tiles fail one after the other", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ovp-"));
    try {
      const client = fakeClient(() => true);
      await expect(
        fetchArea(client, [7, 50, 7.2, 50.1], join(dir, "work"), await fetchOpts(dir, true)),
      ).rejects.toThrow(/503/);
      expect(client.run).toHaveBeenCalledTimes(MAX_FAILED_IN_A_ROW);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("Geofabrik regions", () => {
  const square = (w: number, s: number, e: number, n: number) => [
    [
      [w, s],
      [e, s],
      [e, n],
      [w, n],
      [w, s],
    ],
  ];
  const index = {
    features: [
      {
        properties: { id: "europe", name: "Europe", urls: { pbf: "https://x/europe.osm.pbf" } },
        geometry: { type: "Polygon" as const, coordinates: square(-30, 30, 50, 75) as [number, number][][] },
      },
      {
        properties: { id: "koeln", name: "Köln", parent: "nrw", urls: { pbf: "https://x/koeln.osm.pbf" } },
        geometry: {
          type: "MultiPolygon" as const,
          coordinates: [square(6, 50, 8, 51)] as [number, number][][][],
        },
      },
      {
        properties: { id: "duesseldorf", name: "Düsseldorf", urls: { pbf: "https://x/d.osm.pbf" } },
        geometry: { type: "Polygon" as const, coordinates: square(6, 51, 8, 52) as [number, number][][] },
      },
    ],
  };

  it("lists the regions holding the whole box, smallest first", () => {
    expect(regionsHolding(index, [6.9, 50.8, 7.1, 50.9]).map((r) => r.id)).toEqual(["koeln", "europe"]);
    // A box across two regions is only held by the larger one.
    expect(regionsHolding(index, [6.9, 50.9, 7.1, 51.1]).map((r) => r.id)).toEqual(["europe"]);
  });

  it("covers a polygon across a border with the regions it crosses, never the continent", async () => {
    const corridor: [number, number][] = [
      [6.9, 50.5],
      [7.1, 50.5],
      [7.1, 51.5],
      [6.9, 51.5],
      [6.9, 50.5],
    ];
    expect((await regionsCovering(index, corridor)).map((r) => r.id).sort()).toEqual([
      "duesseldorf",
      "koeln",
    ]);
    // Points only a continent holds (here: outside both regions) are left out.
    const wide: [number, number][] = [
      [7, 50.5],
      [9, 50.5],
      [9, 50.6],
      [7, 50.5],
    ];
    expect((await regionsCovering(index, wide)).map((r) => r.id)).toEqual(["koeln"]);
  });

  /** A wavy ring of `n` corners round a centre, like a country's outline in Geofabrik's index. */
  const outline = (cx: number, cy: number, r: number, n: number, seed: number): [number, number][] => {
    const out: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const t = (2 * Math.PI * i) / n;
      const rr = r * (1 + 0.03 * Math.sin(t * 37 + seed) + 0.02 * Math.sin(t * 101 + seed * 3));
      out.push([cx + rr * Math.cos(t), cy + rr * Math.sin(t)]);
    }
    out.push(out[0]!);
    return out;
  };
  /** A world of 100 detailed countries in a grid, inside one continent (Syria, 22 Dec 2026: the index is large). */
  const world = () => {
    const features = [
      {
        properties: { id: "asia", name: "Asia", urls: { pbf: "https://x/asia.osm.pbf" } },
        geometry: { type: "Polygon" as const, coordinates: [outline(35, 35, 30, 20_000, 1)] },
      },
    ];
    for (let gx = 0; gx < 10; gx++)
      for (let gy = 0; gy < 10; gy++)
        features.push({
          properties: {
            id: `c${gx}-${gy}`,
            name: `C${gx}-${gy}`,
            urls: { pbf: `https://x/c${gx}-${gy}.osm.pbf` },
          },
          geometry: {
            type: "Polygon" as const,
            coordinates: [outline(25 + gx * 2.5, 25 + gy * 2.5, 1.9, 4000, gx * 10 + gy)],
          },
        });
    return { features };
  };

  it("finds the same regions as testing every edge, with holes", () => {
    // A country with a hole (an enclave), the hole itself a region.
    const ring = outline(10, 10, 2, 3000, 7);
    const hole = outline(10, 10, 0.5, 500, 3);
    const idx = {
      features: [
        {
          properties: { id: "land", name: "Land", urls: { pbf: "https://x/land.osm.pbf" } },
          geometry: { type: "Polygon" as const, coordinates: [ring, hole] },
        },
        {
          properties: { id: "enclave", name: "Enclave", urls: { pbf: "https://x/enclave.osm.pbf" } },
          geometry: { type: "Polygon" as const, coordinates: [hole] },
        },
      ],
    };
    const plain = (r: [number, number][], x: number, y: number) => {
      let inside = false;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, yi] = r[i]!;
        const [xj, yj] = r[j]!;
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    };
    for (let x = 7.5; x <= 12.5; x += 0.037)
      for (let y = 7.5; y <= 12.5; y += 0.041) {
        const want: string[] = [];
        if (plain(hole, x, y)) want.push("enclave");
        else if (plain(ring, x, y)) want.push("land");
        expect(regionsHolding(idx, [x, y, x, y]).map((r) => r.id)).toEqual(want);
      }
  });

  it("covers a long corridor across many detailed countries without holding up the server", async () => {
    // 1,400 corners across four countries: testing every edge took 93 s and froze the server (Syria, 22 Dec 2026).
    const corridor: [number, number][] = [];
    for (let i = 0; i <= 700; i++) corridor.push([30 + (i / 700) * 10, 30.1 + 0.05 * Math.sin(i / 20)]);
    for (let i = 700; i >= 0; i--) corridor.push([30 + (i / 700) * 10, 30.6 + 0.05 * Math.sin(i / 20)]);
    corridor.push(corridor[0]!);
    const idx = world();
    let ticks = 0;
    let running = true;
    const tick = () => {
      ticks++;
      if (running) setImmediate(tick);
    };
    setImmediate(tick);
    const t0 = performance.now();
    const found = await regionsCovering(idx, corridor);
    const ms = performance.now() - t0;
    running = false;
    expect(found.map((r) => r.id).sort()).toEqual(["c2-2", "c3-2", "c4-2", "c5-2", "c6-2"]);
    expect(ms).toBeLessThan(5000);
    // Other work ran while it looked: it pauses every 10 ms (a faster machine may finish before the first pause).
    if (ms > 30) expect(ticks).toBeGreaterThan(0);
    // A box inside one country: found by the box test without reading the other countries.
    expect(regionsHolding(idx, [30, 30, 30.5, 30.5]).map((r) => r.id)).toEqual(["c2-2", "asia"]);
  });

  it("says why Geofabrik could not be reached, with the network's own code", async () => {
    const refused = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("connect ECONNREFUSED 95.217.63.98:443"), { code: "ECONNREFUSED" }),
    });
    const client = new GeofabrikClient({
      baseUrl: "https://download.geofabrik.de",
      dir: "/nonexistent/geofabrik",
      cacheDays: 7,
      maxBytes: 1e6,
      timeoutMs: 1000,
      fetchImpl: vi.fn(async () => {
        throw refused;
      }) as unknown as typeof fetch,
      sleep: async () => {},
    });
    // The server's own network, not Geofabrik: the message says so (Syria test, a container without a route).
    await expect(client.regions([6.9, 50.8, 7.1, 50.9])).rejects.toThrow(
      /download\.geofabrik\.de\) cannot be reached from this server \(ECONNREFUSED\)\. Check the server's network/,
    );
  });

  it("asks again with growing waits when a connection fails, and goes on when it answers", async () => {
    // Damascus test: the automatic import failed in 1.2 s with "fetch failed"; Geofabrik answered minutes later.
    const failed = new TypeError("fetch failed");
    let calls = 0;
    const waits: number[] = [];
    const dir = await mkdtemp(join(tmpdir(), "gf-"));
    const client = new GeofabrikClient({
      baseUrl: "https://download.geofabrik.de",
      dir,
      cacheDays: 7,
      maxBytes: 1e6,
      timeoutMs: 1000,
      fetchImpl: (async () => {
        calls += 1;
        if (calls < 3) throw failed;
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      }) as unknown as typeof fetch,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    try {
      expect(await client.regions([6.9, 50.8, 7.1, 50.9])).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    expect(calls).toBe(3);
    expect(waits).toHaveLength(2);
    expect(waits[0]).toBeGreaterThanOrEqual(CONNECT_BACKOFF_MS[0]);
    expect(waits[1]).toBeGreaterThanOrEqual(CONNECT_BACKOFF_MS[1]);
  });

  it("gives up after a few failed connections with the reason, and does not ask again after an answer", async () => {
    let calls = 0;
    const client = (fetchImpl: typeof fetch) =>
      new GeofabrikClient({
        baseUrl: "https://download.geofabrik.de",
        dir: "/nonexistent/geofabrik",
        cacheDays: 7,
        maxBytes: 1e6,
        timeoutMs: 1000,
        fetchImpl,
        sleep: async () => {},
      });
    const failing = (async () => {
      calls += 1;
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(client(failing).regions([6.9, 50.8, 7.1, 50.9])).rejects.toMatchObject({
      status: 502,
      message: "Geofabrik is unreachable: fetch failed",
    });
    expect(calls).toBe(1 + CONNECT_BACKOFF_MS.length);
    calls = 0;
    const busy = (async () => {
      calls += 1;
      return new Response("busy", { status: 503 });
    }) as unknown as typeof fetch;
    await expect(client(busy).regions([6.9, 50.8, 7.1, 50.9])).rejects.toMatchObject({ status: 502 });
    expect(calls).toBe(1);
  });

  it("answers an import with Geofabrik's reason and status when it cannot be reached, not a 500", async () => {
    const unreachable = new GeofabrikError(
      "Geofabrik (download.geofabrik.de) cannot be reached from this server (ECONNREFUSED).",
      503,
    );
    const service = Object.assign(Object.create(GeodataService.prototype) as GeodataService, {
      geofabrik: {
        regions: vi.fn(async () => {
          throw unreachable;
        }),
      },
    }) as unknown as { regionsFor: (p: { name: string; ring: [number, number][] }[]) => Promise<unknown> };
    const ring: [number, number][] = [
      [6.9, 50.8],
      [7.1, 50.8],
      [7.1, 50.9],
      [6.9, 50.8],
    ];
    const e = (await service.regionsFor([{ name: "Area", ring }]).catch((x: unknown) => x)) as HttpException;
    expect(e).toBeInstanceOf(HttpException);
    expect(e.getStatus()).toBe(503);
    expect(e.message).toBe(unreachable.message);
  });
});

describe("OpenStreetMap files from another server when Geofabrik cannot give them", () => {
  const GF = "https://download.geofabrik.de";
  const FR = "https://download.openstreetmap.fr/extracts";
  const listing = (...hrefs: string[]) =>
    `<html><body>${hrefs.map((h) => `<a href="${h}">${h}</a>`).join("\n")}</body></html>`;
  const cyprus = {
    id: "cyprus",
    name: "Cyprus",
    parent: "europe",
    pbfUrl: `${GF}/europe/cyprus-latest.osm.pbf`,
    bboxKm2: 1,
  };
  const client = (dir: string, fetchImpl: typeof fetch, mirrors = [FR]) =>
    new GeofabrikClient({
      baseUrl: GF,
      mirrors,
      dir,
      cacheDays: 7,
      maxBytes: 1e6,
      timeoutMs: 1000,
      fetchImpl,
    });

  it("reads a mirror's folder listing", () => {
    const l = parseListing(
      listing(
        "../",
        "germany/",
        "israel_and_palestine-latest.osm.pbf",
        "israel_and_palestine.osm.pbf.md5",
        "x?C=N",
      ),
    );
    expect([...l.files]).toEqual([["israelandpalestine", "israel_and_palestine-latest.osm.pbf"]]);
    expect(l.folders).toEqual(["germany"]);
  });

  it("looks in the same folders as on Geofabrik first, then the ones above", () => {
    expect(mirrorFolders("europe/germany/berlin-latest.osm.pbf")).toEqual(["europe/germany", "europe", ""]);
    expect(mirrorFolders("australia-oceania/fiji-latest.osm.pbf")).toEqual(["oceania", ""]);
  });

  it("downloads the region from the mirror when Geofabrik is down, and says where it came from", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gf-"));
    try {
      const asked: string[] = [];
      const fetchImpl = (async (url: string) => {
        asked.push(url);
        if (url.startsWith(GF)) return new Response("down", { status: 503 });
        if (url === `${FR}/europe/`) return new Response(listing("cyprus-latest.osm.pbf"), { status: 200 });
        if (url === `${FR}/europe/cyprus-latest.osm.pbf`) return new Response("PBF", { status: 200 });
        return new Response("no", { status: 404 });
      }) as unknown as typeof fetch;
      const got = await client(dir, fetchImpl).download(cyprus);
      expect(got.url).toBe(`${FR}/europe/cyprus-latest.osm.pbf`);
      expect(await readFile(got.path, "utf8")).toBe("PBF");
      // Read again from the data volume, still naming the mirror.
      const again = await client(dir, fetchImpl).download(cyprus);
      expect(again.url).toBe(got.url);
      expect(asked.filter((u) => u.endsWith(".pbf"))).toHaveLength(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("finds a region a mirror keeps in another folder, and names every server when none has it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gf-"));
    try {
      const ca = {
        ...cyprus,
        id: "us/california",
        name: "California",
        pbfUrl: `${GF}/north-america/us/california-latest.osm.pbf`,
      };
      const fetchImpl = (async (url: string) => {
        if (url.startsWith(GF)) return new Response("down", { status: 502 });
        if (url === `${FR}/north-america/`)
          return new Response(listing("us-west/", "canada/"), { status: 200 });
        if (url === `${FR}/north-america/us-west/`)
          return new Response(listing("california-latest.osm.pbf"), { status: 200 });
        if (url.endsWith("california-latest.osm.pbf")) return new Response("CA", { status: 200 });
        return new Response("no", { status: 404 });
      }) as unknown as typeof fetch;
      expect((await client(dir, fetchImpl).download(ca)).url).toBe(
        `${FR}/north-america/us-west/california-latest.osm.pbf`,
      );
      await expect(client(dir, fetchImpl).download(cyprus)).rejects.toThrow(
        /No server gave the OpenStreetMap file of Cyprus\. download\.geofabrik\.de: Geofabrik answered 502\. download\.openstreetmap\.fr has no file for Cyprus/,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("does not ask another server for a file that is too large", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gf-"));
    try {
      const asked: string[] = [];
      const fetchImpl = (async (url: string) => {
        asked.push(url);
        return new Response("x", { status: 200, headers: { "content-length": "999999999" } });
      }) as unknown as typeof fetch;
      await expect(client(dir, fetchImpl).download(cyprus)).rejects.toMatchObject({ status: 413 });
      expect(asked.filter((u) => u.endsWith(".pbf"))).toEqual([cyprus.pbfUrl]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("continues a download that broke off, and keeps it when the checksum matches", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gf-"));
    try {
      const whole = "ABCDEFGHIJ";
      const md5 = createHash("md5").update(whole).digest("hex");
      const asked: string[] = [];
      const fetchImpl = (async (url: string, init?: RequestInit) => {
        const h = new Headers(init?.headers);
        asked.push(`${url} ${h.get("Range") ?? ""} ${h.get("If-Range") ?? ""}`.trim());
        if (url.endsWith(".md5")) return new Response(`${md5}  cyprus-latest.osm.pbf\n`, { status: 200 });
        if (h.get("Range") === "bytes=4-" && h.get("If-Range") === '"v1"')
          return new Response(whole.slice(4), {
            status: 206,
            headers: { "content-range": "bytes 4-9/10", etag: '"v1"' },
          });
        // The first answer announces 10 bytes but ends after 4.
        return new Response(whole.slice(0, 4), {
          status: 200,
          headers: { "content-length": "10", etag: '"v1"' },
        });
      }) as unknown as typeof fetch;
      const got = await client(dir, fetchImpl).download(cyprus);
      expect(await readFile(got.path, "utf8")).toBe(whole);
      expect(await readFile(`${got.path}.md5`, "utf8")).toContain(md5);
      expect(asked.filter((a) => a.includes(".pbf ") || a.endsWith(".pbf"))).toEqual([
        cyprus.pbfUrl,
        `${cyprus.pbfUrl} bytes=4- "v1"`,
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("continues a download whose connection stays open but sends nothing, instead of waiting hours", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gf-"));
    try {
      const whole = "ABCDEFGHIJ";
      const md5 = createHash("md5").update(whole).digest("hex");
      const asked: string[] = [];
      const fetchImpl = (async (url: string, init?: RequestInit) => {
        const h = new Headers(init?.headers);
        asked.push(`${url} ${h.get("Range") ?? ""}`.trim());
        if (url.endsWith(".md5")) return new Response(`${md5}  cyprus-latest.osm.pbf\n`, { status: 200 });
        if (h.get("Range") === "bytes=4-")
          return new Response(whole.slice(4), {
            status: 206,
            headers: { "content-range": "bytes 4-9/10", etag: '"v1"' },
          });
        // Four bytes, then the connection stays open without sending anything more.
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(new TextEncoder().encode(whole.slice(0, 4)));
          },
        });
        return new Response(body, { status: 200, headers: { "content-length": "10", etag: '"v1"' } });
      }) as unknown as typeof fetch;
      const gf = new GeofabrikClient({
        baseUrl: GF,
        mirrors: [],
        dir,
        cacheDays: 7,
        maxBytes: 1e6,
        timeoutMs: 1000,
        fetchImpl,
        stallMs: 50,
      });
      const got = await gf.download(cyprus);
      expect(await readFile(got.path, "utf8")).toBe(whole);
      expect(asked.filter((a) => a.includes(".pbf ") || a.endsWith(".pbf"))).toEqual([
        cyprus.pbfUrl,
        `${cyprus.pbfUrl} bytes=4-`,
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keeps no file whose checksum does not match, and asks the next server", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gf-"));
    try {
      const asked: string[] = [];
      const fetchImpl = (async (url: string) => {
        asked.push(url);
        if (url.startsWith(GF) && url.endsWith(".md5"))
          return new Response(`${"0".repeat(32)}  x\n`, { status: 200 });
        if (url.startsWith(GF)) return new Response("DAMAGED", { status: 200 });
        if (url === `${FR}/europe/`) return new Response(listing("cyprus-latest.osm.pbf"), { status: 200 });
        if (url.endsWith(".md5")) return new Response("no", { status: 404 });
        if (url === `${FR}/europe/cyprus-latest.osm.pbf`) return new Response("GOOD", { status: 200 });
        return new Response("no", { status: 404 });
      }) as unknown as typeof fetch;
      const got = await client(dir, fetchImpl).download(cyprus);
      expect(got.url).toBe(`${FR}/europe/cyprus-latest.osm.pbf`);
      expect(await readFile(got.path, "utf8")).toBe("GOOD");
      // Geofabrik's file was fetched twice (it may have changed meanwhile), then the mirror's.
      expect(asked.filter((u) => u === cyprus.pbfUrl)).toHaveLength(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("follows Geofabrik's redirect to the dated file, but not to another server", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gf-"));
    try {
      const dated = `${GF}/europe/cyprus-251214.osm.pbf`;
      const fetchImpl = (async (url: string, init?: RequestInit) => {
        expect(init?.redirect).toBe("manual");
        if (url === cyprus.pbfUrl) return new Response(null, { status: 302, headers: { location: dated } });
        if (url === `${cyprus.pbfUrl}.md5`)
          return new Response(null, { status: 302, headers: { location: "cyprus-251214.osm.pbf.md5" } });
        if (url === `${dated}.md5`)
          return new Response(`${createHash("md5").update("PBF").digest("hex")}  x\n`, { status: 200 });
        if (url === dated) return new Response("PBF", { status: 200 });
        return new Response("no", { status: 404 });
      }) as unknown as typeof fetch;
      const got = await client(dir, fetchImpl, []).download(cyprus);
      expect(await readFile(got.path, "utf8")).toBe("PBF");

      const away = (async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://elsewhere.example/cyprus.osm.pbf" },
        })) as unknown as typeof fetch;
      const other = await mkdtemp(join(tmpdir(), "gf-"));
      try {
        await expect(client(other, away, []).download(cyprus)).rejects.toThrow(/another server/);
      } finally {
        await rm(other, { recursive: true, force: true });
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("uses an older copy of Geofabrik's region list when Geofabrik cannot give it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gf-"));
    try {
      const index = {
        features: [
          {
            properties: { id: "cyprus", name: "Cyprus", urls: { pbf: cyprus.pbfUrl } },
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [32, 34],
                  [35, 34],
                  [35, 36],
                  [32, 36],
                  [32, 34],
                ],
              ],
            },
          },
        ],
      };
      const file = join(dir, "index-v1.json");
      await writeFile(file, JSON.stringify(index));
      const old = new Date(Date.now() - 30 * 86_400_000);
      await utimes(file, old, old);
      const fetchImpl = (async () => new Response("down", { status: 503 })) as unknown as typeof fetch;
      expect((await client(dir, fetchImpl).regions([33, 35, 33.5, 35.2])).map((r) => r.id)).toEqual([
        "cyprus",
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("records which server gave each region", () => {
    const regions = [{ name: "Lebanon" }, { name: "Cyprus" }];
    expect(
      extractVia(regions, [`${GF}/asia/lebanon-latest.osm.pbf`, `${GF}/europe/cyprus-latest.osm.pbf`], GF),
    ).toBe("Geofabrik: Lebanon, Cyprus");
    expect(
      extractVia(regions, [`${GF}/asia/lebanon-latest.osm.pbf`, `${FR}/europe/cyprus-latest.osm.pbf`], GF),
    ).toBe("Geofabrik: Lebanon; download.openstreetmap.fr: Cyprus");
  });

  it("asks OpenStreetMap France by default, or the servers set, or none", () => {
    expect(geodataSettings({}).extractMirrors).toEqual([FR]);
    expect(
      geodataSettings({ MOBSIMLAB_OSM_EXTRACT_MIRRORS: "https://a.test/x/, https://b.test" }).extractMirrors,
    ).toEqual(["https://a.test/x", "https://b.test"]);
    expect(geodataSettings({ MOBSIMLAB_OSM_EXTRACT_MIRRORS: "none" }).extractMirrors).toEqual([]);
    expect(() => geodataSettings({ MOBSIMLAB_OSM_EXTRACT_MIRRORS: "http://a.test" })).toThrow();
  });
});

describe("elevation tiles", () => {
  const grid = (w: number, h: number) => ({
    width: w,
    height: h,
    originLon: 7,
    originLat: 51,
    stepLon: 0.1,
    stepLat: 0.1,
    values: Float32Array.from({ length: w * h }, (_, i) => (i % w) + 10 * Math.floor(i / w)),
  });

  it("cuts a grid into tiles sharing their edge pixels", () => {
    const tiles = cutTiles(grid(5, 4), 3);
    expect(tiles.map((t) => [t.width, t.height])).toEqual([
      [3, 3],
      [3, 3],
      [3, 2],
      [3, 2],
    ]);
    // The second tile starts at the last column of the first.
    expect(tiles[1]!.originLon).toBeCloseTo(7.2);
    expect(tiles[1]!.values[0]).toBe(2);
    expect(tileBounds(tiles[0]!)).toEqual([6.95, expect.closeTo(50.75), expect.closeTo(7.25), 51.05]);
  });

  it("leaves out tiles with no data and keeps values through storage", () => {
    const g = grid(3, 3);
    g.values.fill(Number.NaN);
    expect(cutTiles(g)).toEqual([]);
    const v = Float32Array.from([1.5, Number.NaN, -3]);
    expect([...decodeValues(encodeValues(v), 3, 1)]).toEqual([1.5, Number.NaN, -3]);
    expect(() => decodeValues(encodeValues(v), 2, 1)).toThrow();
  });

  it("unpacks stored tiles off the API's thread with the same values", async () => {
    const v = Float32Array.from({ length: 256 * 256 }, (_, i) => (i % 7 === 0 ? Number.NaN : i / 3 - 500));
    const stored = encodeValues(v);
    expect(await decodeValuesAsync(stored, 256, 256)).toEqual(decodeValues(stored, 256, 256));
    // A Buffer that starts inside a larger one reads from its own first byte.
    const inside = Buffer.concat([Buffer.alloc(13), stored]).subarray(13);
    expect(await decodeValuesAsync(inside, 256, 256)).toEqual(decodeValues(stored, 256, 256));
    await expect(decodeValuesAsync(stored, 255, 256)).rejects.toThrow();
    await expect(decodeValuesAsync(stored, 256, 257)).rejects.toThrow("wrong size");
  });

  it("interpolates bilinearly, skipping no-data pixels", () => {
    const [t] = cutTiles(grid(3, 3));
    expect(sample(t!, 7.05, 50.95)).toBeCloseTo((0 + 1 + 10 + 11) / 4);
    expect(sample(t!, 7, 51)).toBe(0);
    expect(sample(t!, 8, 51)).toBeNull();
    t!.values[0] = Number.NaN;
    expect(sample(t!, 7.05, 50.95)).toBeCloseTo((1 + 10 + 11) / 3);
  });
});

describe("imported rows as Overpass elements", () => {
  it("turns ways, multipolygons, lines and points into elements", () => {
    const ring: [number, number][] = [
      [7, 50],
      [7.1, 50],
      [7.1, 50.1],
      [7, 50],
    ];
    expect(toElement("W", "5", { building: "yes" }, { type: "MultiPolygon", coordinates: [[ring]] })).toEqual(
      {
        type: "way",
        id: 5,
        tags: { building: "yes" },
        geometry: ring.map(([lon, lat]) => ({ lat, lon })),
      },
    );
    const rel = toElement("R", 9, null, { type: "MultiPolygon", coordinates: [[ring, ring]] })!;
    expect(rel.type).toBe("relation");
    expect(rel.members!.map((m) => m.role)).toEqual(["outer", "inner"]);
    expect(toElement("N", 1, {}, { type: "Point", coordinates: [7, 50] })).toMatchObject({
      type: "node",
      lon: 7,
      lat: 50,
    });
    expect(toElement("W", 2, {}, { type: "LineString", coordinates: ring })!.geometry).toHaveLength(4);
  });

  it("checks that an import holds a box", () => {
    expect(holds([0, 0, 2, 2], [0.5, 0.5, 1, 1])).toBe(true);
    expect(holds([0, 0, 2, 2], [1, 1, 3, 1.5])).toBe(false);
  });

  it("answers a box that pokes out of the import from the part the import covers", () => {
    // Damascus: the schematic asked for water up to 36.576° E, the import ends at 36.543° E.
    expect(clipTo([36.2, 33.4, 36.543, 33.6], [36.25, 33.45, 36.576, 33.58])).toEqual([
      36.25, 33.45, 36.543, 33.58,
    ]);
    expect(clipTo([0, 0, 2, 2], [0.5, 0.5, 1, 1])).toEqual([0.5, 0.5, 1, 1]);
    // Wholly outside, or only touching an edge: not from the import.
    expect(clipTo([0, 0, 2, 2], [3, 3, 4, 4])).toBeNull();
    expect(clipTo([0, 0, 2, 2], [2, 0, 3, 1])).toBeNull();
  });
});

describe("overview of existing railways", () => {
  it("reads kind and status as the railway tiles do", () => {
    expect(railKind("tram", null)).toEqual({ kind: "tram", status: "active" });
    expect(railKind("disused", "light_rail")).toEqual({ kind: "light_rail", status: "disused" });
    // A former line whose kind is not said was a railway.
    expect(railKind("abandoned", null)).toEqual({ kind: "rail", status: "abandoned" });
    expect(railKind("construction", "platform")).toEqual({ kind: "rail", status: "construction" });
  });
});

describe("own elevation grid", () => {
  const tif = (w: number, h: number, value: (c: number, r: number) => number, noData?: number) =>
    bufferReader(
      buildTiff({ width: w, height: h, value, origin: [7, 50.01], pixel: [0.001, 0.001], noData }),
    );

  it("resamples a WGS 84 grid over the area, filling single no-data pixels from their neighbours", async () => {
    const r = await resampleDem(
      tif(10, 10, (c, r) => (c === 0 && r === 0 ? -9999 : 100 + c), -9999),
      [7, 50, 7.01, 50.01],
      { maxCells: 1e6 },
    );
    expect(r.crs).toBe("EPSG:4326");
    expect(r.fileResolutionM).toBeCloseTo(71.5, 0);
    expect(r.window.values.some((v) => Number.isNaN(v))).toBe(false);
    const t = { ...r.window };
    // The middle of column 4 (between pixel centres 4 and 5 of the file) is 104.5.
    const mid = sample({ ...t, values: t.values }, 7 + 0.005, 50.005);
    expect(mid).toBeCloseTo(104.5, 2);
  });

  it("stores a coarser grid when the area holds too many cells, and refuses too large a file window", async () => {
    // Pixels 0.005° wide but 0.0001° tall: at the file's finest resolution the area would need ~6,500 cells.
    const narrow = bufferReader(
      buildTiff({ width: 2, height: 100, value: () => 50, origin: [7, 50.01], pixel: [0.005, 0.0001] }),
    );
    const r = await resampleDem(narrow, [7, 50, 7.01, 50.01], { maxCells: 500 });
    expect(r.window.width * r.window.height).toBeLessThanOrEqual(500);
    expect(r.notes[0]).toMatch(/stored at/);
    await expect(
      resampleDem(
        tif(100, 100, () => 50),
        [7, 50, 7.1, 50.01],
        { maxCells: 20 },
      ),
    ).rejects.toThrow(DemUploadError);
  });

  it("asks for the coordinate system when a projected file does not name it", async () => {
    const read = bufferReader(
      buildTiff({
        width: 4,
        height: 4,
        value: () => 1,
        origin: [0, 0],
        pixel: [10, 10],
        epsg: null,
        geographic: false,
      }),
    );
    await expect(resampleDem(read, [7, 50, 7.01, 50.01], { maxCells: 1e6 })).rejects.toThrow(
      /does not name its coordinate system/,
    );
  });
});

describe("cancelling an import's download", () => {
  // A request that only ends when its signal is aborted, as a long Overpass or Geofabrik download does.
  const hanging = (calls: { n: number }) => (_url: unknown, init?: RequestInit) =>
    new Promise<Response>((_res, rej) => {
      calls.n++;
      init?.signal?.addEventListener("abort", () => rej(new Error("aborted")));
    });

  it("stops the Overpass request under way and does not retry it", async () => {
    const calls = { n: 0 };
    const client = new OverpassClient({
      fetchImpl: hanging(calls) as typeof fetch,
      sleep: async () => undefined,
      minIntervalMs: 0,
      backoffMs: [1, 1],
      timeoutMs: 60_000,
    });
    const ctrl = new AbortController();
    const done = client.run("[out:xml];node(1);out;", ctrl.signal);
    await new Promise((r) => setTimeout(r, 5));
    ctrl.abort();
    await expect(done).rejects.toMatchObject({ status: 499 });
    expect(calls.n).toBe(1);
  });
});

describe("street tiles cut from a project's import", () => {
  /** A project data cache in memory, counting its reads and writes. */
  const memoryKept = () => {
    const store = new Map<string, string>();
    const calls = { reads: 0, writes: 0 };
    const kept = {
      getMany: async (_p: string, _k: string, keys: readonly string[]) => {
        calls.reads++;
        return new Map(keys.flatMap((k) => (store.has(k) ? [[k, store.get(k)!] as const] : [])));
      },
      putMany: async (_p: string, _k: string, entries: readonly [string, string][]) => {
        calls.writes++;
        for (const [k, v] of entries) store.set(k, v);
      },
    } as unknown as ProjectDataCache;
    return { store, calls, kept };
  };
  const cutter = () =>
    vi.fn(async (_in: string, boxes: number[][]) => boxes.map((b) => `<osm box="${b.join(",")}"/>`));

  it("cuts a tile once and reads it from the project's data cache afterwards, also after a restart", async () => {
    const filteredXmlMany = cutter();
    const imports = {
      onChange: () => undefined,
      current: async () => ({ id: "run-1", bbox: [36, 33, 37, 34] }),
      osmTools: { filteredXmlMany },
      extractPath: () => "/data/extract.osm.pbf",
    } as unknown as GeodataService;
    const { kept } = memoryKept();
    const box: [number, number, number, number] = [36.2, 33.5, 36.22, 33.52];
    const xml = `<osm box="${box.join(",")}"/>`;
    const one = new GeodataReader({} as Database, imports, kept);
    expect(await one.tileXml("p1", "road", box)).toBe(xml);
    expect(await one.tileXml("p1", "road", box)).toBe(xml);
    // The API started again: the tile is still kept with the project.
    const two = new GeodataReader({} as Database, imports, kept);
    expect(await two.tileXml("p1", "road", box)).toBe(xml);
    expect(filteredXmlMany).toHaveBeenCalledTimes(1);
    // Another kind of way in the same box is cut on its own.
    await two.tileXml("p1", "walk", box);
    expect(filteredXmlMany).toHaveBeenCalledTimes(2);
  });

  it("reads and cuts tiles asked for together in one go each (SYR-B8)", async () => {
    const filteredXmlMany = cutter();
    const imports = {
      onChange: () => undefined,
      current: async () => ({ id: "run-1", bbox: [36, 33, 37, 34] }),
      osmTools: { filteredXmlMany },
      extractPath: () => "/data/extract.osm.pbf",
    } as unknown as GeodataService;
    const { kept, calls } = memoryKept();
    const reader = new GeodataReader({} as Database, imports, kept);
    const boxes = Array.from({ length: 250 }, (_, i): [number, number, number, number] => [
      36 + i * 0.002,
      33.5,
      36.002 + i * 0.002,
      33.502,
    ]);
    // 250 tiles, one of them twice: one read, three osmium runs of at most 100 tiles, one write each.
    const got = await Promise.all([...boxes, boxes[0]!].map((b) => reader.tileXml("p1", "road", b)));
    expect(got[0]).toBe(`<osm box="${boxes[0]!.join(",")}"/>`);
    expect(got[250]).toBe(got[0]);
    expect(got[249]).toBe(`<osm box="${boxes[249]!.join(",")}"/>`);
    expect(filteredXmlMany.mock.calls.map((c) => c[1].length)).toEqual([100, 100, 50]);
    expect(calls).toEqual({ reads: 1, writes: 3 });
    // Asked for again: one read, nothing cut.
    await Promise.all(boxes.map((b) => reader.tileXml("p1", "road", b)));
    expect(calls).toEqual({ reads: 2, writes: 3 });
    expect(filteredXmlMany).toHaveBeenCalledTimes(3);
  });

  it("fails only the tiles of an osmium run that failed", async () => {
    const filteredXmlMany = vi.fn(async () => {
      throw new Error("osmium failed");
    });
    const imports = {
      onChange: () => undefined,
      current: async () => ({ id: "run-1", bbox: [36, 33, 37, 34] }),
      osmTools: { filteredXmlMany },
      extractPath: () => "/data/extract.osm.pbf",
    } as unknown as GeodataService;
    const reader = new GeodataReader({} as Database, imports, memoryKept().kept);
    await expect(reader.tileXml("p1", "road", [36.2, 33.5, 36.22, 33.52])).rejects.toThrow("osmium failed");
  });

  it("cuts the other tiles of a failed run one by one, and runs at most two cuts over an extract at once", async () => {
    let running = 0;
    let most = 0;
    const filteredXmlMany = vi.fn(async (_in: string, boxes: number[][]) => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 30));
      running--;
      if (boxes.some((b) => b[0] === 36.5)) throw new ToolError("osmium wrote more than 268435456 bytes");
      if (boxes.some((b) => b[0] === 36.9)) throw new ToolError("osmium took longer than 10 min");
      return boxes.map((b) => `<osm box="${b.join(",")}"/>`);
    });
    const imports = {
      onChange: () => undefined,
      current: async () => ({ id: "run-1", bbox: [36, 33, 37, 34] }),
      osmTools: { filteredXmlMany },
      extractPath: () => "/data/extract.osm.pbf",
    } as unknown as GeodataService;
    const reader = new GeodataReader({} as Database, imports, memoryKept().kept);
    const big: [number, number, number, number] = [36.5, 33.5, 36.52, 33.52];
    const small: [number, number, number, number] = [36.2, 33.5, 36.22, 33.52];
    const [a, b] = await Promise.allSettled([
      reader.tileXml("p1", "road", big),
      reader.tileXml("p1", "road", small),
    ]);
    expect(a.status).toBe("rejected");
    expect(b).toEqual({ status: "fulfilled", value: `<osm box="${small.join(",")}"/>` });
    // A failure the tiles share fails them all, without cutting each again.
    const calls = filteredXmlMany.mock.calls.length;
    const slow: [number, number, number, number] = [36.9, 33.5, 36.92, 33.52];
    const other: [number, number, number, number] = [36.3, 33.5, 36.32, 33.52];
    const both = await Promise.allSettled([
      reader.tileXml("p1", "road", slow),
      reader.tileXml("p1", "road", other),
    ]);
    expect(both.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(filteredXmlMany.mock.calls.length).toBe(calls + 1);
    // Tiles asked for over several gathering windows: never more than two runs at once.
    const boxes = Array.from({ length: 8 }, (_, i): [number, number, number, number] => [
      36.6 + i * 0.01,
      33.5,
      36.61 + i * 0.01,
      33.51,
    ]);
    most = 0;
    await Promise.all(
      boxes.map(async (bx, i) => {
        await new Promise((r) => setTimeout(r, i * 25));
        return reader.tileXml("p1", "road", bx);
      }),
    );
    expect(most).toBeLessThanOrEqual(2);
  });

  it("keeps a tile under its extract's version, so a tile of an extract that changed is cut again (SYR-B8)", () => {
    const box = [36.2, 33.5, 36.22, 33.52];
    expect(tileKey({ id: "run-1", stats: {} }, "road", box)).toBe("import:run-1:road:36.2,33.5,36.22,33.52");
    // An import that followed its area before extractAt was kept: its follow time.
    expect(tileKey({ id: "run-1", stats: { followedAt: "2026-12-29T15:00:00.000Z" } }, "road", box)).toBe(
      "import:run-1@2026-12-29T15:00:00.000Z:road:36.2,33.5,36.22,33.52",
    );
    // A follow that left the extract as it was keeps the tiles: extractAt stays.
    expect(
      tileKey(
        {
          id: "run-1",
          stats: { followedAt: "2026-12-29T16:00:00.000Z", extractAt: "2026-12-29T14:46:11.000Z" },
        },
        "road",
        box,
      ),
    ).toBe("import:run-1@2026-12-29T14:46:11.000Z:road:36.2,33.5,36.22,33.52");
    expect(tileKey({ id: "run-1", stats: { extractAt: "2026-12-29T14:46:11.000Z" } }, "road", box)).toBe(
      "import:run-1@2026-12-29T14:46:11.000Z:road:36.2,33.5,36.22,33.52",
    );
  });

  it("leaves railways outside the import's polygons to the live source, and streets as imported", async () => {
    const filteredXmlMany = vi.fn(async (_in: string, boxes: number[][]) => boxes.map(() => "<osm/>"));
    // Two city polygons far apart: the import's bounds span the country between them.
    const square = (w: number, s: number) => ({
      id: `a${w}`,
      name: "City",
      detail: "full",
      ring: [
        [w, s],
        [w + 0.2, s],
        [w + 0.2, s + 0.2],
        [w, s + 0.2],
        [w, s],
      ],
    });
    const imports = {
      onChange: () => undefined,
      current: async () => ({
        id: "run-1",
        bbox: [36, 33, 38.2, 36.2],
        options: { area: [square(36, 33), square(38, 36)] },
      }),
      osmTools: { filteredXmlMany },
      extractPath: () => "/data/extract.osm.pbf",
    } as unknown as GeodataService;
    const reader = new GeodataReader({} as Database, imports);
    const between: [number, number, number, number] = [37, 34.5, 37.02, 34.52];
    const inside: [number, number, number, number] = [36.05, 33.05, 36.07, 33.07];
    const onTheEdge: [number, number, number, number] = [36.19, 33.05, 36.21, 33.07];
    expect(await reader.tileXml("p1", "rail", between)).toBeNull();
    expect(await reader.tileXml("p1", "rail", inside)).toBe("<osm/>");
    // A tile the edge runs through is still the import's: ways there were kept whole.
    expect(await reader.tileXml("p1", "rail", onTheEdge)).toBe("<osm/>");
    expect(await reader.tileXml("p1", "road", between)).toBe("<osm/>");
  });
});

describe("Downloaded Geofabrik regions kept within their limits", () => {
  const GF = "https://download.geofabrik.de";
  const DAY = 86_400_000;
  const client = (dir: string, maxCacheBytes: number, fetchImpl?: typeof fetch) =>
    new GeofabrikClient({
      baseUrl: GF,
      dir,
      cacheDays: 7,
      maxCacheBytes,
      maxBytes: 1e6,
      timeoutMs: 1000,
      fetchImpl: fetchImpl ?? ((async () => new Response("no", { status: 500 })) as unknown as typeof fetch),
      sleep: async () => {},
    });
  /** Purpose: a region file of `bytes` with its notes, last written `daysAgo` before `now`. */
  const region = async (dir: string, name: string, bytes: number, now: number, daysAgo: number) => {
    const path = join(dir, `${name}.osm.pbf`);
    await writeFile(path, "x".repeat(bytes));
    await writeFile(`${path}.source`, `${GF}/${name}-latest.osm.pbf`);
    await writeFile(`${path}.md5`, "0  x\n");
    const at = new Date(now - daysAgo * DAY);
    await utimes(path, at, at);
    return path;
  };
  const exists = (p: string) =>
    readFile(p).then(
      () => true,
      () => false,
    );

  it("removes stale regions and the oldest beyond the size limit, with their notes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gf-"));
    try {
      const now = Date.now();
      const stale = await region(dir, "syria", 10, now, 8);
      const old = await region(dir, "lebanon", 60, now, 3);
      const mid = await region(dir, "jordan", 30, now, 2);
      const fresh = await region(dir, "cyprus", 50, now, 1);
      const r = await client(dir, 100).prune(now);
      // Syria is past its 7 days; Cyprus and Jordan fit 100 bytes; Lebanon, the oldest left, does not.
      expect(r.removed.sort()).toEqual(["lebanon.osm.pbf", "syria.osm.pbf"]);
      expect(r.keptBytes).toBe(80);
      for (const p of [stale, old]) {
        expect(await exists(p)).toBe(false);
        expect(await exists(`${p}.source`)).toBe(false);
        expect(await exists(`${p}.md5`)).toBe(false);
      }
      expect(await exists(mid)).toBe(true);
      expect(await exists(fresh)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("removes every region once cut when the limit is 0, but never one an import still reads", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gf-"));
    try {
      const fetchImpl = (async (url: string) =>
        url.endsWith(".pbf")
          ? new Response("ABCDEFGHIJ", { status: 200, headers: { "content-length": "10" } })
          : new Response("none", { status: 404 })) as unknown as typeof fetch;
      const c = client(dir, 0, fetchImpl);
      const got = await c.download({
        id: "cyprus",
        name: "Cyprus",
        parent: "europe",
        pbfUrl: `${GF}/europe/cyprus-latest.osm.pbf`,
        bboxKm2: 1,
      });
      // Still held by the import that downloaded it: kept, though over the limit.
      expect((await c.prune()).removed).toEqual([]);
      expect(await exists(got.path)).toBe(true);
      c.release(got.path);
      expect((await c.prune()).removed).toEqual(["cyprus.osm.pbf"]);
      expect(await exists(got.path)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("removes a partial download too old to continue and keeps a recent one", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gf-"));
    try {
      const now = Date.now();
      const oldPart = join(dir, "germany.osm.pbf.part");
      const newPart = join(dir, "france.osm.pbf.part");
      for (const p of [oldPart, newPart]) {
        await writeFile(p, "part");
        await writeFile(`${p}.json`, "{}");
      }
      const at = new Date(now - 9 * DAY);
      await utimes(oldPart, at, at);
      await client(dir, 1e9).prune(now);
      expect(await exists(oldPart)).toBe(false);
      expect(await exists(`${oldPart}.json`)).toBe(false);
      expect(await exists(newPart)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("finds nothing to do when no region was downloaded yet", async () => {
    expect(await client("/nonexistent/geofabrik", 0).prune()).toEqual({ removed: [], keptBytes: 0 });
  });
});
