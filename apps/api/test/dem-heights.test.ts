import { describe, expect, it } from "vitest";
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
import type { Database } from "../src/db/database";
import { cutTiles, encodeValues, sample, type DemTile } from "../src/geodata/dem-tiles";
import { demIndexOf, demTilesNear, GeodataReader } from "../src/geodata/geodata-reader";

/** A grid of 1″ pixels from `lon`,`lat` (the north-west pixel's centre), its heights worked out from the position. */
function grid(lon: number, lat: number, width: number, height: number, z: (x: number, y: number) => number) {
  const values = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) values[y * width + x] = z(x, y);
  const step = 1 / 3600;
  return { originLon: lon, originLat: lat, stepLon: step, stepLat: step, width, height, values };
}

interface Row {
  id: string;
  priority: number;
  importId: string;
  tile: DemTile;
}

/** A database that answers the reader's two DEM queries (the index and the tiles' data) from `rows`. */
function demDatabase(rows: Row[]): { db: Database; reads: () => number } {
  let reads = 0;
  const connection: DatabaseConnection = {
    executeQuery: async <R>(q: CompiledQuery): Promise<QueryResult<R>> => {
      if (q.sql.includes("JOIN geo.import"))
        return {
          rows: [...rows]
            .sort((a, b) => b.priority - a.priority || Number(a.id) - Number(b.id))
            .map((r) => ({
              id: r.id,
              priority: r.priority,
              import_id: r.importId,
              width: r.tile.width,
              height: r.tile.height,
              origin_lon: r.tile.originLon,
              origin_lat: r.tile.originLat,
              step_lon: r.tile.stepLon,
              step_lat: r.tile.stepLat,
              source: { id: `source-${r.importId}` },
            })) as R[],
        };
      if (q.sql.includes("data FROM geo.dem_tile")) {
        reads++;
        const ids = (q.parameters[0] as string[]).map(String);
        return {
          rows: rows
            .filter((r) => ids.includes(r.id))
            .map((r) => ({ id: r.id, data: encodeValues(r.tile.values) })) as R[],
        };
      }
      throw new Error(`unexpected query: ${q.sql}`);
    },
    // eslint-disable-next-line require-yield
    streamQuery: async function* () {
      throw new Error("not streamed");
    },
  };
  const driver: Driver = {
    init: async () => {},
    acquireConnection: async () => connection,
    beginTransaction: async () => {},
    commitTransaction: async () => {},
    rollbackTransaction: async () => {},
    releaseConnection: async () => {},
    destroy: async () => {},
  };
  const db = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
  return { db: db as unknown as Database, reads: () => reads };
}

function rowsOf(tiles: DemTile[], importId: string, priority: number, firstId: number): Row[] {
  return tiles.map((tile, k) => ({ id: String(firstId + k), priority, importId, tile }));
}

describe("heights from a project's imported grids", () => {
  // GLO-30-like: 1,200 × 900 pixels of 1″ cut into 256-pixel tiles, 20 of them, with heights that change everywhere.
  const glo = grid(36.0, 35.4, 1200, 900, (x, y) => 100 + x * 0.25 + y * 0.5 + ((x * y) % 7));
  const gloTiles = cutTiles(glo);
  // The planner's own grid over part of it, with no data in its west half: the GLO-30 heights show through there.
  const own = grid(36.05, 35.35, 300, 200, (x) => (x < 150 ? Number.NaN : 900 + x));
  const ownTiles = cutTiles(own);

  const points: [number, number][] = [];
  for (let i = 0; i < 2000; i++)
    points.push([36.0 + ((i * 7919) % 1200) / 3600, 35.4 - ((i * 104729) % 900) / 3600]);

  it("gives each point the first grid's height that has one, by priority", async () => {
    const { db } = demDatabase([...rowsOf(ownTiles, "own", 2, 1), ...rowsOf(gloTiles, "glo", 1, 100)]);
    const reader = new GeodataReader(db, { onChange: () => {} } as never);
    const r = await reader.heights("p1", points);
    const wholeOwn = { ...own };
    const wholeGlo = { ...glo };
    let fromOwn = 0;
    for (const [i, [lon, lat]] of points.entries()) {
      const mine = sample(wholeOwn, lon, lat);
      const expected = mine ?? sample(wholeGlo, lon, lat);
      if (mine !== null) fromOwn++;
      expect(r.values[i]).toBeCloseTo(expected!, 2);
    }
    expect(fromOwn).toBeGreaterThan(10);
    expect(r.sources.map((s) => s.id).sort()).toEqual(["source-glo", "source-own"]);
  });

  it("leaves points outside every grid undefined", async () => {
    const { db } = demDatabase(rowsOf(gloTiles, "glo", 1, 100));
    const reader = new GeodataReader(db, { onChange: () => {} } as never);
    const r = await reader.heights("p1", [
      [35.5, 35.2],
      [36.1, 35.3],
    ]);
    expect(r.values[0]).toBeUndefined();
    expect(typeof r.values[1]).toBe("number");
  });

  it("reads each tile once for many points", async () => {
    const { db, reads } = demDatabase(rowsOf(gloTiles, "glo", 1, 100));
    const reader = new GeodataReader(db, { onChange: () => {} } as never);
    await reader.heights("p1", points);
    const first = reads();
    expect(first).toBeLessThanOrEqual(Math.ceil(gloTiles.length / 16));
    await reader.heights("p1", points);
    expect(reads()).toBe(first);
  });
});

describe("the index of a project's grid tiles", () => {
  it("lists only the few tiles near a point, not every tile of its degree", () => {
    // A whole degree of GLO-30 cut as an import cuts it: about 200 tiles, which a one-degree cell all listed.
    const tiles = cutTiles(grid(36.0, 36.0, 3600, 3600, () => 1));
    expect(tiles.length).toBeGreaterThan(190);
    const idx = demIndexOf(tiles);
    let most = 0;
    for (let i = 0; i < 1000; i++) {
      const lon = 36 + ((i * 7919) % 3600) / 3600;
      const lat = 35.001 + ((i * 104729) % 3590) / 3600;
      const near = demTilesNear(idx, lon, lat);
      most = Math.max(most, near.length);
      // The tile that covers the point is among them.
      expect(near.some((k) => sample(tiles[k]!, lon, lat) !== null)).toBe(true);
    }
    expect(most).toBeLessThanOrEqual(4);
  });

  it("keeps the tiles of a cell in priority order", () => {
    const own = cutTiles(grid(36.0, 35.5, 100, 100, () => 2));
    const glo = cutTiles(grid(36.0, 35.5, 300, 300, () => 1));
    const idx = demIndexOf([...own, ...glo]);
    const near = demTilesNear(idx, 36.01, 35.49);
    expect(near[0]).toBe(0);
    expect([...near]).toEqual([...near].sort((a, b) => a - b));
  });
});

describe("heights for many points", () => {
  it("lets the API's other work run while it works", async () => {
    const g = grid(36.0, 35.4, 1200, 900, (x, y) => x + y);
    const { db } = demDatabase(rowsOf(cutTiles(g), "glo", 1, 1));
    const reader = new GeodataReader(db, { onChange: () => {} } as never);
    const points: [number, number][] = [];
    for (let i = 0; i < 100_000; i++) points.push([36.0 + (i % 1200) / 3600, 35.4 - ((i * 13) % 900) / 3600]);
    // Tiles read once first, so the timer cannot run while a tile is read: only the slices can let it.
    await reader.heights("p1", points);
    let ticks = 0;
    const timer = setInterval(() => ticks++, 0);
    try {
      await reader.heights("p1", points);
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThan(0);
  });
});
