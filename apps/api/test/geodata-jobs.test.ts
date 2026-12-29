import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type QueryResult,
} from "kysely";
import { DemError, type DemWindow } from "../src/gateway/copernicus-dem.client";
import { GeofabrikError, type GeofabrikRegion } from "../src/gateway/geofabrik.client";
import type { AreaPolygon } from "../src/projects/area-polygons";
import type { ProjectArea } from "../src/projects/project-area";
import { GeodataService, type DemUploadOptions, type ImportRun } from "../src/geodata/geodata.service";
import { geodataDirs, geodataSettings } from "../src/geodata/settings";

/**
 * Safety tests for the map data import jobs before `geodata.service.ts` is split up (refactor wave 2, lane L): every
 * branch of the OpenStreetMap job, the GLO-30 and own GeoTIFF terrain jobs, the panel's status and the data check,
 * with fake tools, clients and database. Each case pins, in a snapshot, the tools run with their arguments, the
 * statements sent with their values, what was logged and announced, and what the job ended with. A move that
 * changes any of these, or their order, fails here. The integration tests (`geodata.int.test.ts`) run the same jobs
 * with the real osmium, osm2pgsql and PostGIS.
 */

const mocks = vi.hoisted(() => ({
  fetchArea: vi.fn(),
  mainRoadsOnlyTiles: vi.fn(),
  projectArea: vi.fn(),
  resampleDem: vi.fn(),
}));
vi.mock("../src/geodata/overpass-import", async (orig) => ({
  ...(await orig<typeof import("../src/geodata/overpass-import")>()),
  fetchArea: mocks.fetchArea,
}));
vi.mock("../src/geodata/main-roads", async (orig) => ({
  ...(await orig<typeof import("../src/geodata/main-roads")>()),
  mainRoadsOnlyTiles: mocks.mainRoadsOnlyTiles,
}));
vi.mock("../src/projects/project-area", async (orig) => ({
  ...(await orig<typeof import("../src/projects/project-area")>()),
  projectArea: mocks.projectArea,
}));
vi.mock("../src/geodata/dem-upload", async (orig) => ({
  ...(await orig<typeof import("../src/geodata/dem-upload")>()),
  resampleDem: mocks.resampleDem,
}));

const ROOT = mkdtempSync(join(tmpdir(), "msl-geodata-jobs-"));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const PROJECT = "11111111-1111-4111-8111-111111111111";
const RUN_ID = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-12-28T12:00:00.000Z");

/** Square polygon of `size` degrees with its south-west corner at lon, lat. */
const square = (
  id: string,
  lon: number,
  lat: number,
  size = 0.02,
  detail: "full" | "main" = "full",
): AreaPolygon => ({
  id,
  name: `Polygon ${id}`,
  detail,
  ring: [
    [lon, lat],
    [lon + size, lat],
    [lon + size, lat + size],
    [lon, lat + size],
    [lon, lat],
  ],
});

/** Purpose: a stand-in for values the snapshot should not hold as they are: the data folder, bytes, dates. */
function plain(v: unknown): unknown {
  if (typeof v === "string")
    return v
      .split(ROOT)
      .join("<data>")
      .replace(/\/case-\d+\//g, "/case/");
  if (v instanceof Date) return v.toISOString();
  if (Buffer.isBuffer(v) || v instanceof Uint8Array)
    return `<${v.length} bytes ${createHash("sha1").update(v).digest("hex").slice(0, 10)}>`;
  if (typeof v === "bigint") return Number(v);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

type Answer = (
  sql: string,
  params: readonly unknown[],
) => { rows?: unknown[]; affected?: number } | undefined;

/** A database that records each statement and answers with `answer`. */
function fakeDb(log: unknown[], answer: Answer) {
  const connection: DatabaseConnection = {
    executeQuery: async <R>(q: CompiledQuery): Promise<QueryResult<R>> => {
      const text = q.sql.replace(/\s+/g, " ").trim();
      log.push({ sql: text, params: plain(q.parameters) });
      const a = answer(text, q.parameters) ?? {};
      return {
        rows: (a.rows ?? []) as R[],
        ...(a.affected !== undefined ? { numAffectedRows: BigInt(a.affected) } : {}),
      };
    },
    // eslint-disable-next-line require-yield
    streamQuery: async function* () {
      throw new Error("not streamed");
    },
  };
  const tx = (what: string) => async () => {
    log.push({ tx: what });
  };
  const driver: Driver = {
    init: async () => {},
    acquireConnection: async () => connection,
    beginTransaction: tx("begin"),
    commitTransaction: tx("commit"),
    rollbackTransaction: tx("rollback"),
    releaseConnection: async () => {},
    destroy: async () => {},
  };
  return new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
}

interface Setup {
  /** Rows a statement answers with, by a part of its text. */
  answer?: Answer;
  /** Called by every tool and client before it acts: may cancel the run or throw. */
  before?: (call: string, args: unknown[]) => void | Promise<void>;
  /** Geofabrik's answer per region id: a file, or an error. */
  regions?: Record<string, { url: string } | Error>;
  /** GLO-30's answer per cell: a window, none, or an error. */
  cells?: Record<string, DemWindow | null | Error>;
  /** Terrain Tiles' answer: a window or an error; absent when off. */
  terrainTiles?: DemWindow | Error;
  role?: string;
  /** The region files a tidy-up removes. */
  pruned?: string[];
}

type Internals = {
  osmJob: (
    run: ImportRun,
    projectId: string,
    o: { planned: boolean; regions?: GeofabrikRegion[]; upload?: string; restored?: Record<string, unknown> },
  ) => Promise<void>;
  demJob: (run: ImportRun, projectId: string) => Promise<void>;
  demUploadJob: (run: ImportRun, projectId: string, file: string, o: DemUploadOptions) => Promise<void>;
  runQueued: (id: string, job: () => Promise<void>) => Promise<void>;
  cancelled: Set<string>;
  aborts: Map<string, AbortController>;
  dirs: ReturnType<typeof geodataDirs>;
};

let caseNo = 0;

/** Purpose: the service with fake tools, clients and database, and the log every one of them writes to. */
function service(o: Setup = {}) {
  const root = join(ROOT, `case-${++caseNo}`);
  const settings = geodataSettings({ MOBSIMLAB_DATA_DIR: root });
  const dirs = geodataDirs(settings);
  mkdirSync(dirs.uploads, { recursive: true });
  const log: unknown[] = [];
  const s = Object.create(GeodataService.prototype) as GeodataService;
  const call = async (name: string, args: unknown[]) => {
    log.push({ call: name, args: plain(args) });
    await o.before?.(name, args);
  };
  const write = (file: string, text: string) => writeFileSync(file, text);
  const tools = {
    sort: async (input: string, output: string) => {
      await call("osmium.sort", [input, output]);
      write(output, `sorted ${input}`);
    },
    merge: async (inputs: string[], output: string) => {
      await call("osmium.merge", [inputs, output]);
      write(output, `merged ${inputs.length}`);
    },
    mergeNewest: async (inputs: string[], output: string) => {
      await call("osmium.mergeNewest", [inputs, output]);
      write(output, `merged ${inputs.length}`);
    },
    tagsFilter: async (input: string, filters: string[], output: string) => {
      await call("osmium.tagsFilter", [input, filters, output]);
      write(output, `filtered ${input}`);
    },
    extractPolygons: async (input: string, polygonFile: string, output: string) => {
      await call("osmium.extractPolygons", [input, readFileSync(polygonFile, "utf8"), output]);
      write(output, `cut ${input}`);
    },
    extractPolygonsTogether: async (
      input: string,
      cuts: { polygonFile: string; output: string }[],
      config: string,
    ) => {
      await call("osmium.extractPolygonsTogether", [
        input,
        cuts.map((c) => ({ polygons: readFileSync(c.polygonFile, "utf8"), output: c.output })),
        config,
      ]);
      for (const c of cuts) write(c.output, `cut ${input}`);
    },
    dataTimestamp: async (file: string) => {
      await call("osmium.dataTimestamp", [file]);
      if (file.endsWith("old.osm.pbf")) return null;
      return file.includes("lebanon") ? "2026-12-20T21:00:00Z" : "2026-12-21T21:00:00Z";
    },
    osm2pgsql: async (file: string, opts: { db: { password: string } }) => {
      await call("osm2pgsql", [file, { ...opts, db: { ...opts.db, password: "<password>" } }]);
    },
  };
  const geofabrik = {
    download: async (
      region: GeofabrikRegion,
      progress: (b: number, t?: number) => void,
      signal?: AbortSignal,
    ) => {
      await call("geofabrik.download", [region, !!signal]);
      progress(10);
      progress(20, 100);
      const got = o.regions?.[region.id] ?? { url: `${settings.geofabrikUrl}/${region.id}-latest.osm.pbf` };
      if (got instanceof Error) throw got;
      mkdirSync(dirs.geofabrik, { recursive: true });
      const path = join(dirs.geofabrik, `${region.id}.osm.pbf`);
      write(path, `region ${region.id}`);
      return { path, url: got.url };
    },
    release: (f: string) => void log.push({ call: "geofabrik.release", args: plain([f]) }),
    prune: async () => {
      await call("geofabrik.prune", []);
      return { removed: o.pruned ?? ["old-region"], keptBytes: 5 * 1_048_576 };
    },
  };
  const dem = {
    window: async (name: string, bbox: number[]) => {
      await call("glo30.window", [name, bbox]);
      const got = o.cells?.[name];
      if (got instanceof Error) throw got;
      return got === undefined ? grid(3, 3) : got;
    },
  };
  const terrainTiles =
    o.terrainTiles === undefined
      ? undefined
      : {
          window: async (box: number[]) => {
            await call("terrainTiles.window", [box]);
            if (o.terrainTiles instanceof Error) throw o.terrainTiles;
            return o.terrainTiles;
          },
        };
  Object.assign(s, {
    log: {
      log: (m: string) => log.push({ log: plain(m) }),
      warn: (m: string) => log.push({ warn: plain(m) }),
    },
    settings,
    dirs,
    tools,
    geofabrik,
    overpass: { fake: "overpass" },
    dem,
    terrainTiles,
    db: fakeDb(log, o.answer ?? (() => undefined)),
    config: { db: { host: "db", port: 5432, name: "mobsimlab" }, secrets: { db_app_password: "secret" } },
    projects: {
      access: async (_actor: unknown, projectId: string, need: string) => {
        log.push({ access: [projectId, need] });
        return o.role ?? "editor";
      },
    },
    cancelled: new Set<string>(),
    aborts: new Map<string, AbortController>(),
    listeners: [(p: string) => log.push({ changed: p })],
  });
  return { s, x: s as unknown as Internals, log, dirs };
}

/** A GLO-30 window of `w` × `h` pixels in polygon a1 of the terrain tests, heights 100 + index. */
function grid(w: number, h: number, originLon = 7.3001, originLat = 50.0499): DemWindow {
  return {
    width: w,
    height: h,
    originLon,
    originLat,
    stepLon: 0.0002,
    stepLat: 0.0002,
    values: Float32Array.from({ length: w * h }, (_, i) => 100 + i),
  };
}

function run(o: Partial<ImportRun> & { polygons?: AreaPolygon[] } = {}): ImportRun {
  const polygons = o.polygons ?? [square("a1", 7.0, 50.0)];
  return {
    id: RUN_ID,
    kind: "osm",
    method: "overpass",
    status: "running",
    bbox: [7.0, 50.0, 7.02, 50.02],
    bufferKm: 0,
    options: { planned: false, area: polygons, ...(o.options ?? {}) },
    progress: {},
    stats: {},
    source: {},
    error: null,
    createdAt: NOW.toISOString(),
    startedAt: NOW.toISOString(),
    finishedAt: null,
    ...Object.fromEntries(Object.entries(o).filter(([k]) => k !== "polygons" && k !== "options")),
  } as ImportRun;
}

/** Statements answered with affected rows (the copy from the staging tables). */
const copies: Answer = (sql) => (sql.startsWith('INSERT INTO "geo".') ? { affected: 3 } : undefined);

/** Purpose: what a fetchArea of `tiles` tiles gave, with files written in the work folder. */
function fetched(
  work: string,
  o: { tiles?: number; cached?: number; missing?: string[]; servers?: string[] } = {},
) {
  const tilesDir = join(work, "tiles");
  mkdirSync(tilesDir, { recursive: true });
  const files = Array.from({ length: o.tiles ?? 2 }, (_, i) => {
    const f = join(tilesDir, `tile-${i}.osm`);
    writeFileSync(f, `tile ${i}`);
    return f;
  });
  return {
    files,
    tiles: files.length,
    cachedTiles: o.cached ?? 1,
    bytes: 2048,
    missing: o.missing ?? [],
    servers: o.servers ?? ["https://overpass.example/api/interpreter"],
    dataTimestamp: "2026-12-27T10:00:00Z",
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  mocks.fetchArea.mockReset();
  mocks.mainRoadsOnlyTiles.mockReset().mockResolvedValue([]);
  mocks.projectArea.mockReset();
  mocks.resampleDem.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Purpose: fetchArea's arguments for the snapshot (its callbacks named, not run). */
function fetchAreaCalls() {
  return mocks.fetchArea.mock.calls.map(([client, bbox, dir, opts]) =>
    plain({
      client,
      bbox,
      dir,
      opts: Object.fromEntries(
        Object.entries(opts as Record<string, unknown>).map(([k, v]) => [
          k,
          typeof v === "function" ? "<function>" : v instanceof AbortSignal ? "<signal>" : v,
        ]),
      ),
    }),
  );
}

describe("OpenStreetMap import job (osmJob)", () => {
  it("reads the area from Overpass, sorts and merges the tiles, cuts them to the polygons and loads them", async () => {
    const { x, log, dirs } = service({ answer: copies });
    type Opts = {
      keep: (b: number[]) => boolean;
      progress: (d: number, t: number) => Promise<void>;
      checkCancelled: () => void;
    };
    mocks.fetchArea.mockImplementation(async (_c, _b, dir: string, opts: Opts) => {
      log.push({ keep: [opts.keep([7.0, 50.0, 7.01, 50.01]), opts.keep([8, 51, 8.1, 51.1])] });
      await opts.progress(1, 3);
      opts.checkCancelled();
      return fetched(join(dir, ".."), { tiles: 3, missing: ["7.01,50.01,7.02,50.02"] });
    });
    mocks.mainRoadsOnlyTiles.mockResolvedValue(["7.0,50.0"]);
    x.aborts.set(RUN_ID, new AbortController());
    await x.osmJob(run(), PROJECT, { planned: true });
    expect(fetchAreaCalls()).toMatchSnapshot("fetchArea");
    expect(mocks.mainRoadsOnlyTiles.mock.calls.map((c) => plain(c.slice(1)))).toMatchSnapshot("main roads");
    expect(log).toMatchSnapshot("log");
    expect(existsSync(join(dirs.project(PROJECT), `area-${RUN_ID}.osm.pbf`))).toBe(true);
    expect(existsSync(join(dirs.work, RUN_ID))).toBe(false);
  });

  it("fails when no Overpass server gives any tile", async () => {
    const { x, log } = service();
    mocks.fetchArea.mockImplementation(async (_c, _b, dir: string) => fetched(join(dir, ".."), { tiles: 0 }));
    const e = await x.osmJob(run(), PROJECT, { planned: false }).catch((err: unknown) => err);
    expect(
      plain({
        name: (e as Error).name,
        message: (e as Error).message,
        status: (e as { status?: number }).status,
      }),
    ).toMatchSnapshot("error");
    expect(log).toMatchSnapshot("log");
  });

  it("downloads one Geofabrik region, cuts it to main-roads and full polygons one after the other, and loads it", async () => {
    const { x, log } = service({ answer: copies });
    const polygons = [square("a1", 7.0, 50.0), square("a2", 7.1, 50.1, 0.02, "main")];
    await x.osmJob(run({ method: "geofabrik", polygons }), PROJECT, {
      planned: false,
      regions: [{ id: "rheinland-pfalz", name: "Rheinland-Pfalz" } as GeofabrikRegion],
    });
    expect(log).toMatchSnapshot("log");
  });

  it("merges two regions, names each server, and keeps main-roads-only polygons with the filters alone", async () => {
    const { x, log } = service({
      answer: copies,
      pruned: [],
      regions: { lebanon: { url: "https://download.openstreetmap.fr/extracts/asia/lebanon-latest.osm.pbf" } },
    });
    const polygons = [square("a1", 35.5, 33.8, 0.02, "main"), square("a2", 36.2, 33.5, 0.02, "main")];
    await x.osmJob(run({ method: "geofabrik", bbox: [35.5, 33.5, 36.22, 33.82], polygons }), PROJECT, {
      planned: true,
      regions: [
        { id: "syria", name: "Syria" } as GeofabrikRegion,
        { id: "lebanon", name: "Lebanon" } as GeofabrikRegion,
      ],
    });
    expect(log).toMatchSnapshot("log");
  });

  it("imports the regions it got and lists a region no server gives, when the area is too large for Overpass", async () => {
    const { s, x, log } = service({
      answer: copies,
      regions: { cyprus: new GeofabrikError("No server gave cyprus", 404) },
    });
    s.settings.overpass.maxAreaKm2 = 1;
    await x.osmJob(run({ method: "geofabrik" }), PROJECT, {
      planned: false,
      regions: [
        { id: "cyprus", name: "Cyprus" } as GeofabrikRegion,
        { id: "syria", name: "Syria" } as GeofabrikRegion,
      ],
    });
    expect(log).toMatchSnapshot("log");
  });

  it("fails when no server gives any region of an area too large for Overpass", async () => {
    const { s, x, log } = service({ regions: { cyprus: new GeofabrikError("No server gave cyprus", 503) } });
    s.settings.overpass.maxAreaKm2 = 1;
    const e = await x
      .osmJob(run({ method: "geofabrik" }), PROJECT, {
        planned: false,
        regions: [{ id: "cyprus", name: "Cyprus" } as GeofabrikRegion],
      })
      .catch((err: unknown) => err);
    expect(
      plain({ message: (e as Error).message, status: (e as { status?: number }).status }),
    ).toMatchSnapshot("error");
    expect(log).toMatchSnapshot("log");
  });

  it("does not list a region whose download failed otherwise, it fails the import", async () => {
    const { s, x, log } = service({ regions: { cyprus: new GeofabrikError("Too large", 413) } });
    s.settings.overpass.maxAreaKm2 = 1;
    const e = await x
      .osmJob(run({ method: "geofabrik" }), PROJECT, {
        planned: false,
        regions: [{ id: "cyprus", name: "Cyprus" } as GeofabrikRegion],
      })
      .catch((err: unknown) => err);
    expect((e as Error).message).toBe("Too large");
    expect(log).toMatchSnapshot("log");
  });

  it("reads the area from Overpass instead when a region's file cannot be had and the area is small enough", async () => {
    const { x, log } = service({
      answer: copies,
      regions: { lebanon: new GeofabrikError("Geofabrik is down", 502) },
    });
    mocks.fetchArea.mockImplementation(async (_c, _b, dir: string) =>
      fetched(join(dir, ".."), { servers: [] }),
    );
    await x.osmJob(run({ method: "geofabrik" }), PROJECT, {
      planned: false,
      regions: [
        { id: "syria", name: "Syria" } as GeofabrikRegion,
        { id: "lebanon", name: "Lebanon" } as GeofabrikRegion,
      ],
    });
    expect(log).toMatchSnapshot("log");
  });

  it("imports an uploaded file, naming it as the source", async () => {
    const { x, log, dirs } = service({ answer: copies });
    const upload = join(dirs.uploads, "up.osm.pbf");
    writeFileSync(upload, "uploaded");
    mkdirSync(dirs.project(PROJECT), { recursive: true });
    writeFileSync(join(dirs.project(PROJECT), "area-old.osm.pbf"), "old extract");
    writeFileSync(join(dirs.project(PROJECT), "street-tiles.cache"), "kept");
    await x.osmJob(
      run({ method: "upload", options: { upload: { name: "town.osm.pbf", bytes: 8 } } }),
      PROJECT,
      {
        planned: false,
        upload,
      },
    );
    expect(log).toMatchSnapshot("log");
    expect(existsSync(join(dirs.project(PROJECT), "area-old.osm.pbf"))).toBe(false);
    expect(existsSync(join(dirs.project(PROJECT), "street-tiles.cache"))).toBe(true);
  });

  it("removes an uploaded file before it ends the import as done", async () => {
    const seen: boolean[] = [];
    let upload = "";
    const { x, dirs } = service({
      answer: (sql, params) => {
        if (sql.includes("status = 'done'")) seen.push(existsSync(upload));
        return copies(sql, params);
      },
    });
    upload = join(dirs.uploads, "up.osm.pbf");
    writeFileSync(upload, "uploaded");
    await x.osmJob(run({ method: "upload" }), PROJECT, { planned: false, upload });
    expect(seen).toEqual([false]);
  });

  it("imports a project file's extract and keeps the Source the saved import had", async () => {
    const { x, log, dirs } = service({ answer: copies });
    const upload = join(dirs.uploads, "restored.osm.pbf");
    writeFileSync(upload, "restored");
    await x.osmJob(run({ method: "geofabrik", options: { fromFile: true } }), PROJECT, {
      planned: true,
      upload,
      restored: {
        retrievedAt: "2026-11-01T08:00:00Z",
        via: "Geofabrik: Syria",
        dataTimestamp: "2026-10-31T21:00:00Z",
      },
    });
    expect(log).toMatchSnapshot("log");
  });

  it("imports the whole file of an import from before polygons", async () => {
    const { x, log, dirs } = service();
    const upload = join(dirs.uploads, "old.osm.pbf");
    writeFileSync(upload, "old");
    await x.osmJob(run({ method: "upload", polygons: [] }), PROJECT, { planned: false, upload });
    expect(log).toMatchSnapshot("log");
  });

  it("fails when a tile cannot be sorted, once every sort under way has ended", async () => {
    const { x, log, dirs } = service({
      before: (name, args) => {
        if (name === "osmium.sort" && String(args[0]).endsWith("tile-1.osm"))
          throw new Error("osmium: bad tile");
      },
    });
    mocks.fetchArea.mockImplementation(async (_c, _b, dir: string) => fetched(join(dir, ".."), { tiles: 4 }));
    const e = await x.osmJob(run(), PROJECT, { planned: false }).catch((err: unknown) => err);
    expect((e as Error).message).toBe("osmium: bad tile");
    // The sorts after the failed one are not started; the order of the others depends on how many run at once.
    const sorts = log.filter((l) => (l as { call?: string }).call === "osmium.sort");
    expect(sorts.length).toBeLessThanOrEqual(4);
    expect(log.filter((l) => (l as { call?: string }).call !== "osmium.sort")).toMatchSnapshot("log");
    expect(existsSync(join(dirs.work, RUN_ID))).toBe(false);
  });

  it("stops at the next step when cancelled, marks the import cancelled and drops the rows written", async () => {
    const { x, log, dirs } = service({
      answer: (sql) =>
        sql.startsWith("SELECT status FROM geo.import") ? { rows: [{ status: "queued" }] } : copies(sql, []),
      before: (name) => {
        if (name === "osmium.sort") x.cancelled.add(RUN_ID);
      },
    });
    mocks.fetchArea.mockImplementation(async (_c, _b, dir: string) => fetched(join(dir, ".."), { tiles: 1 }));
    await x.runQueued(RUN_ID, () => x.osmJob(run(), PROJECT, { planned: false }));
    expect(log).toMatchSnapshot("log");
    expect(existsSync(join(dirs.work, RUN_ID))).toBe(false);
  });

  it("stops after osm2pgsql when cancelled during it: nothing copied, staging dropped, lock released", async () => {
    const { x, log } = service({
      answer: (sql) =>
        sql.startsWith("SELECT status FROM geo.import") ? { rows: [{ status: "queued" }] } : copies(sql, []),
      before: (name) => {
        if (name === "osm2pgsql") x.cancelled.add(RUN_ID);
      },
    });
    mocks.fetchArea.mockImplementation(async (_c, _b, dir: string) => fetched(join(dir, ".."), { tiles: 1 }));
    await x.runQueued(RUN_ID, () => x.osmJob(run(), PROJECT, { planned: false }));
    const sqls = log.map((l) => (l as { sql?: string }).sql ?? "");
    expect(sqls.some((q) => q.startsWith('INSERT INTO "geo".'))).toBe(false);
    expect(sqls.filter((q) => q.startsWith('DROP TABLE IF EXISTS "geo_stage".'))).toHaveLength(11);
    expect(sqls.some((q) => q.startsWith("SELECT pg_advisory_unlock"))).toBe(true);
    expect(log).toMatchSnapshot("log");
  });

  it("marks the import failed with its error when loading fails, and gives back the region files", async () => {
    const { x, log } = service({
      answer: (sql) =>
        sql.startsWith("SELECT status FROM geo.import") ? { rows: [{ status: "queued" }] } : undefined,
      before: (name) => {
        if (name === "osm2pgsql") throw new Error("osm2pgsql ran out of memory");
      },
    });
    await x.runQueued(RUN_ID, () =>
      x.osmJob(run({ method: "geofabrik" }), PROJECT, {
        planned: false,
        regions: [{ id: "syria", name: "Syria" } as GeofabrikRegion],
      }),
    );
    expect(log).toMatchSnapshot("log");
  });
});

describe("GLO-30 terrain job (demJob)", () => {
  const dem = (o: Partial<ImportRun> & { polygons?: AreaPolygon[] } = {}) =>
    run({ kind: "dem", method: "copernicus", bbox: [6.9, 49.9, 8.1, 50.1], ...o });

  it("reads the cells the polygons touch and stores their tiles", async () => {
    const { x, log } = service({ cells: { Copernicus_DSM_COG_10_N50_00_E008_00_DEM: null } });
    await x.demJob(dem({ polygons: [square("a1", 7.3, 50.03), square("a2", 8.3, 50.03)] }), PROJECT);
    expect(log).toMatchSnapshot("log");
  });

  it("reads every cell of the box for an import from before polygons", async () => {
    const { x, log } = service();
    await x.demJob(dem({ polygons: [] }), PROJECT);
    expect(log).toMatchSnapshot("log");
  });

  it("reads a cell GLO-30 cannot give from Terrain Tiles, and names that source", async () => {
    const { x, log } = service({
      cells: { Copernicus_DSM_COG_10_N50_00_E007_00_DEM: new DemError("bucket unavailable", 503) },
      terrainTiles: grid(2, 2),
    });
    await x.demJob(dem({ polygons: [square("a1", 7.3, 50.03)] }), PROJECT);
    expect(log).toMatchSnapshot("log");
  });

  it("lists a cell no source gives and imports the others", async () => {
    const { x, log } = service({
      cells: { Copernicus_DSM_COG_10_N50_00_E007_00_DEM: new DemError("bucket unavailable", 503) },
      terrainTiles: new DemError("terrain tiles unavailable", 502),
    });
    await x.demJob(dem({ polygons: [square("a1", 7.3, 50.03), square("a2", 8.3, 50.03)] }), PROJECT);
    expect(log).toMatchSnapshot("log");
  });

  it("fails when no source gives any cell, and on a refusal", async () => {
    const down = service({
      cells: { Copernicus_DSM_COG_10_N50_00_E007_00_DEM: new DemError("bucket unavailable", 503) },
    });
    const e = await down.x
      .demJob(dem({ polygons: [square("a1", 7.3, 50.03)] }), PROJECT)
      .catch((err: unknown) => err);
    const refused = service({
      cells: { Copernicus_DSM_COG_10_N50_00_E007_00_DEM: new DemError("forbidden", 403) },
    });
    const r = await refused.x
      .demJob(dem({ polygons: [square("a1", 7.3, 50.03)] }), PROJECT)
      .catch((err: unknown) => err);
    expect(
      plain(
        [e, r].map((x) => ({ message: (x as Error).message, status: (x as { status?: number }).status })),
      ),
    ).toMatchSnapshot("errors");
    expect([down.log, refused.log]).toMatchSnapshot("log");
  });

  it("fails on a refusal from GLO-30 without asking Terrain Tiles", async () => {
    const { x, log } = service({
      cells: { Copernicus_DSM_COG_10_N50_00_E007_00_DEM: new DemError("forbidden", 403) },
      terrainTiles: grid(2, 2),
    });
    const e = await x
      .demJob(dem({ polygons: [square("a1", 7.3, 50.03)] }), PROJECT)
      .catch((err: unknown) => err);
    expect([(e as Error).message, (e as { status?: number }).status]).toEqual(["forbidden", 403]);
    expect(log.some((l) => (l as { call?: string }).call === "terrainTiles.window")).toBe(false);
    expect(log).toMatchSnapshot("log");
  });

  it("stores the tiles 32 to a statement", async () => {
    const { x, log } = service({
      cells: { Copernicus_DSM_COG_10_N50_00_E007_00_DEM: grid(1600, 1600, 7.1001, 50.4999) },
    });
    await x.demJob(dem({ bbox: [7.1, 50.1, 7.5, 50.5], polygons: [] }), PROJECT);
    const inserts = log
      .filter((l) => (l as { sql?: string }).sql?.startsWith("INSERT INTO geo.dem_tile"))
      .map((l) => (l as { params: unknown[] }).params.length / 14);
    const finish = log.find((l) => (l as { sql?: string }).sql?.includes("status = 'done'")) as {
      params: string[];
    };
    const tiles = (JSON.parse(finish.params[0]!) as { tiles: number }).tiles;
    expect(tiles).toBeGreaterThan(32);
    expect(inserts).toEqual([32, tiles - 32]);
  });

  it("stops when cancelled, also while a cell fails", async () => {
    const between = service({
      before: (name) => {
        if (name === "glo30.window") between.x.cancelled.add(RUN_ID);
      },
    });
    const e1 = await between.x
      .demJob(dem({ polygons: [square("a1", 7.3, 50.03), square("a2", 8.3, 50.03)] }), PROJECT)
      .catch((err: unknown) => err);
    const failing = service({
      cells: { Copernicus_DSM_COG_10_N50_00_E007_00_DEM: new DemError("bucket unavailable", 503) },
      before: (name) => {
        if (name === "glo30.window") failing.x.cancelled.add(RUN_ID);
      },
    });
    const e2 = await failing.x
      .demJob(dem({ polygons: [square("a1", 7.3, 50.03)] }), PROJECT)
      .catch((err: unknown) => err);
    expect([(e1 as Error).constructor.name, (e2 as Error).message]).toMatchSnapshot("errors");
    expect([between.log, failing.log]).toMatchSnapshot("log");
  });
});

describe("own elevation GeoTIFF job (demUploadJob)", () => {
  const options = (
    accuracyM: number | null,
    sourceName: string | null = "City survey",
  ): DemUploadOptions => ({
    upload: { name: "heights.tif", bytes: 16 },
    crs: "EPSG:32637",
    sourceName,
    licence: "CC BY 4.0",
    accuracyM,
  });
  const resampled = {
    window: grid(4, 3),
    resolutionM: 12.345,
    fileResolutionM: 1.04,
    cellsWithData: 11,
    crs: "EPSG:32637",
    notes: ["Single no-data pixels were filled from their neighbours."],
  };

  it("reads the file, stores the tiles in the polygons at a higher priority and records its source", async () => {
    for (const [accuracy, name] of [
      [0.5, "City survey"],
      [null, null],
    ] as const) {
      const { x, log, dirs } = service();
      const file = join(dirs.uploads, "heights.tif");
      writeFileSync(file, "0123456789abcdef");
      mocks.resampleDem.mockImplementation(
        async (read: (o: number, l: number) => Promise<Buffer>, area, o) => {
          log.push({ resampleDem: plain([(await read(4, 6)).toString(), area, o]) });
          return resampled;
        },
      );
      await x.demUploadJob(
        run({ kind: "dem_upload", method: "geotiff", polygons: [square("a1", 7.3, 50.03)] }),
        PROJECT,
        file,
        options(accuracy, name),
      );
      expect(log).toMatchSnapshot(`log accuracy ${accuracy}`);
    }
  });

  it("refuses a file that ends early", async () => {
    const { x, log, dirs } = service();
    const file = join(dirs.uploads, "short.tif");
    writeFileSync(file, "0123");
    mocks.resampleDem.mockImplementation(async (read: (o: number, l: number) => Promise<Buffer>) =>
      read(0, 16),
    );
    const e = await x
      .demUploadJob(
        run({ kind: "dem_upload", method: "geotiff", polygons: [square("a1", 7.3, 50.03)] }),
        PROJECT,
        file,
        options(null),
      )
      .catch((err: unknown) => err);
    expect([(e as Error).constructor.name, (e as Error).message]).toMatchSnapshot("error");
    expect(log).toMatchSnapshot("log");
  });

  it("removes the uploaded file before it ends the import as done", async () => {
    const seen: boolean[] = [];
    let file = "";
    const { x, dirs } = service({
      answer: (sql) => {
        if (sql.includes("status = 'done'")) seen.push(existsSync(file));
        return undefined;
      },
    });
    file = join(dirs.uploads, "heights.tif");
    writeFileSync(file, "0123456789abcdef");
    mocks.resampleDem.mockImplementation(async () => resampled);
    await x.demUploadJob(
      run({ kind: "dem_upload", method: "geotiff", polygons: [square("a1", 7.3, 50.03)] }),
      PROJECT,
      file,
      options(null),
    );
    // Read as done by the panel, the import has no upload left on the data volume (jobs.int.test.ts).
    expect(seen).toEqual([false]);
  });

  it("stops when cancelled after reading the file", async () => {
    const { x, log, dirs } = service();
    const file = join(dirs.uploads, "heights.tif");
    writeFileSync(file, "0123456789abcdef");
    mocks.resampleDem.mockImplementation(async () => {
      x.cancelled.add(RUN_ID);
      return resampled;
    });
    const e = await x
      .demUploadJob(
        run({ kind: "dem_upload", method: "geotiff", polygons: [square("a1", 7.3, 50.03)] }),
        PROJECT,
        file,
        options(null),
      )
      .catch((err: unknown) => err);
    expect((e as Error).constructor.name).toBe("Cancelled");
    expect(log).toMatchSnapshot("log");
  });
});

/** A row of geo.import as the database gives it. */
function row(o: {
  id: string;
  kind: string;
  status: string;
  method?: string;
  polygons?: AreaPolygon[];
  stats?: Record<string, unknown>;
  at: string;
}) {
  return {
    id: o.id,
    kind: o.kind,
    method: o.method ?? (o.kind === "osm" ? "overpass" : o.kind === "dem" ? "copernicus" : "geotiff"),
    status: o.status,
    bbox: ["7", "50", "7.02", "50.02"],
    buffer_km: "0",
    options: { area: o.polygons ?? [square("a1", 7.0, 50.0)] },
    progress: {},
    stats: o.stats ?? {},
    source: { id: "x" },
    error: o.status === "failed" ? "Something broke" : null,
    created_at: new Date(o.at),
    started_at: new Date(o.at),
    finished_at: o.status === "done" || o.status === "failed" ? new Date(o.at) : null,
  };
}

describe("import panel status (status)", () => {
  const area = (polygons: AreaPolygon[]): ProjectArea => ({ bbox: [7.0, 50.0, 7.2, 50.2], polygons });

  it("gives the current and latest import of each kind, whether they cover and match the area, and the limits", async () => {
    const rows = [
      row({ id: "osm-running", kind: "osm", status: "running", at: "2026-12-28T11:00:00Z" }),
      row({
        id: "osm-done",
        kind: "osm",
        status: "done",
        at: "2026-12-27T11:00:00Z",
        polygons: [square("a1", 7.0, 50.0), square("a2", 7.1, 50.1)],
      }),
      row({ id: "dem-done", kind: "dem", status: "done", at: "2026-12-26T11:00:00Z" }),
      row({ id: "dem-up-failed", kind: "dem_upload", status: "failed", at: "2026-12-25T11:00:00Z" }),
    ];
    const { s, log } = service({
      answer: (sql) => (sql.includes("FROM geo.import") ? { rows } : undefined),
      role: "editor",
    });
    mocks.projectArea.mockResolvedValue(area([square("a1", 7.0, 50.0)]));
    const st = await s.status({ userId: "u1" } as never, PROJECT);
    expect(plain(st)).toMatchSnapshot("status");
    expect(log).toMatchSnapshot("log");
  });

  it("suggests Geofabrik when the largest polygon is beyond Overpass, and says who may import", async () => {
    const out: unknown[] = [];
    for (const [role, size, overpassMax] of [
      ["viewer", 0.5, 400],
      ["owner", 0.5, 4000],
      ["editor", 0.02, 400],
    ] as const) {
      const { s } = service({ answer: () => ({ rows: [] }), role });
      s.settings.overpass.maxAreaKm2 = overpassMax;
      mocks.projectArea.mockResolvedValue(
        area([square("a1", 7.0, 50.0, size), square("a2", 7.1, 50.1, 0.01)]),
      );
      const st = await s.status({ userId: "u1" } as never, PROJECT);
      out.push({ canImport: st.canImport, suggestedMethod: st.suggestedMethod, area: st.area, osm: st.osm });
    }
    expect(plain(out)).toMatchSnapshot("status");
  });

  it("answers a project with no area", async () => {
    const rows = [row({ id: "osm-done", kind: "osm", status: "done", at: "2026-12-27T11:00:00Z" })];
    const { s } = service({ answer: () => ({ rows }) });
    mocks.projectArea.mockResolvedValue(null);
    expect(plain(await s.status({ userId: "u1" } as never, PROJECT))).toMatchSnapshot("status");
  });
});

describe("data check (checkData)", () => {
  /** Purpose: the service answering the current import of each kind from `current`, and counts from `counts`. */
  function checked(
    current: Record<string, ReturnType<typeof row> | undefined>,
    counts: Record<string, number>,
  ) {
    return service({
      answer: (sql, params) => {
        if (sql.includes("FROM geo.import WHERE project_id")) {
          const r = current[String(params[1])];
          return { rows: r ? [r] : [] };
        }
        const m = /FROM "geo"\."([a-z_]+)"/.exec(sql) ?? /FROM geo\.([a-z_]+)/.exec(sql);
        if (m) return { rows: [{ n: String(counts[m[1]!] ?? 0) }] };
        return undefined;
      },
    });
  }

  it("finds an import whole", async () => {
    const osm = row({
      id: "osm-1",
      kind: "osm",
      status: "done",
      at: "2026-12-27T11:00:00Z",
      stats: { pieces: 4, extractBytes: 7, rows: { osm_way_road: 2, osm_building: 1, osm_pt: "x" } },
    });
    const dem = row({
      id: "dem-1",
      kind: "dem",
      status: "done",
      at: "2026-12-27T11:00:00Z",
      stats: { tiles: 5 },
    });
    const { s, log, dirs } = checked({ osm, dem }, { osm_way_road: 2, osm_building: 1, dem_tile: 5 });
    mkdirSync(dirs.project(PROJECT), { recursive: true });
    writeFileSync(s.extractPath(PROJECT, "osm-1"), "extract");
    expect(await s.checkData({ userId: "u1" } as never, PROJECT)).toMatchSnapshot("check");
    expect(log).toMatchSnapshot("log");
  });

  it("lists missing pieces, a missing or damaged file, and missing rows and tiles", async () => {
    const osm = row({
      id: "osm-2",
      kind: "osm",
      status: "done",
      at: "2026-12-27T11:00:00Z",
      stats: {
        pieces: 9,
        extractBytes: 100,
        rows: { osm_way_road: 5, osm_building: 1 },
        missing: [{ piece: "overpass_tile", name: "7,50,7.01,50.01" }],
      },
    });
    const dem = row({
      id: "dem-2",
      kind: "dem",
      status: "done",
      at: "2026-12-27T11:00:00Z",
      stats: { tiles: 5 },
    });
    const up = row({
      id: "up-2",
      kind: "dem_upload",
      status: "done",
      at: "2026-12-27T11:00:00Z",
      stats: { tiles: 2 },
    });
    const damaged = checked({ osm, dem, dem_upload: up }, { osm_way_road: 3, osm_building: 1, dem_tile: 4 });
    mkdirSync(damaged.dirs.project(PROJECT), { recursive: true });
    writeFileSync(damaged.s.extractPath(PROJECT, "osm-2"), "short");
    const gone = checked(
      { osm: { ...osm, stats: { extractBytes: 100 } }, dem: { ...dem, stats: { cells: 1 } } },
      {},
    );
    expect([
      await damaged.s.checkData({ userId: "u1" } as never, PROJECT),
      await gone.s.checkData({ userId: "u1" } as never, PROJECT),
    ]).toMatchSnapshot("checks");
    expect(damaged.log).toMatchSnapshot("log");
  });

  it("answers a project with no imports", async () => {
    const { s } = checked({}, {});
    expect(await s.checkData({ userId: "u1" } as never, PROJECT)).toEqual({ complete: true, imports: [] });
  });
});
