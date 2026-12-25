import { gzipSync } from "node:zlib";
import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DB } from "../src/db/database";
import {
  dropUnusedStreetTiles,
  keepStreetTiles,
  moveStreetTiles,
  takeTiles,
  withTiles,
} from "../src/simulation/street-tiles";
import { startDatabase, type TestDatabase } from "./support/database";

/** Integration: a run's street tiles are kept once per distinct set (db/migrations/0061_run_street_tiles.sql). */
describe("street tile sets", () => {
  let db: TestDatabase;
  let app: Kysely<DB>;
  let project: string;

  beforeAll(async () => {
    db = await startDatabase();
    app = new Kysely<DB>({
      dialect: new PostgresDialect({
        pool: new Pool({
          host: db.host,
          port: db.port,
          database: "mobsimlab",
          user: "mobsimlab_app",
          password: db.appPassword,
        }),
      }),
    });
    const su = await db.superuser();
    project = (
      await su.query(
        `INSERT INTO project.project (name, description, modes, updated_at) VALUES ('Tiles', '', '{}', now())
         RETURNING id`,
      )
    ).rows[0].id as string;
    await su.end();
  }, 180_000);

  afterAll(async () => {
    await app?.destroy();
    await db?.container.stop();
  });

  const packed = (tiles: string[]) => gzipSync(JSON.stringify(tiles));
  const run = async (network: string, tilesId: string | null = null) =>
    (
      await app
        .insertInto("simulation.run")
        .values({ project_id: project, kind: "road", input: "{}", network, lines: "{}", tiles_id: tilesId })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;

  it("keeps the same tiles once, and the worker role can read them", async () => {
    const a = await keepStreetTiles(app, packed(["<osm>a</osm>"]));
    const b = await keepStreetTiles(app, packed(["<osm>a</osm>"]));
    const c = await keepStreetTiles(app, packed(["<osm>c</osm>"]));
    expect(a).toBe(b);
    expect(c).not.toBe(a);
    const su = await db.superuser();
    const n = await su.query(`SELECT count(*)::int AS n FROM simulation.street_tiles WHERE id = ANY($1)`, [
      [a, c],
    ]);
    expect(n.rows[0].n).toBe(2);
    await su.end();
    const worker = new Pool({
      host: db.host,
      port: db.port,
      database: "mobsimlab",
      user: "mobsimlab_worker",
      password: db.workerPassword,
    });
    const id = await run("{}", a);
    const r = await worker.query(
      `SELECT r.tiles_id, t.data FROM simulation.run r JOIN simulation.street_tiles t ON t.id = r.tiles_id
       WHERE r.id = $1`,
      [id],
    );
    expect(r.rows[0].tiles_id).toBe(a);
    expect(Buffer.compare(r.rows[0].data as Buffer, packed(["<osm>a</osm>"]))).toBe(0);
    await worker.end();
  });

  it("moves the tiles of a run kept before, and its network keeps the rest as it was", async () => {
    const gz = packed(["<osm>old</osm>"]);
    const rail = JSON.stringify({ schema: "mobsimlab.rail-topology/1", nodes: [] });
    const old = JSON.stringify({ rail, tiles_gz: gz.toString("base64"), road_tiles: 1 });
    const id = await run(old);
    const without = await run(JSON.stringify({ rail }));
    expect(await moveStreetTiles(app)).toBe(1);
    const rows = await app
      .selectFrom("simulation.run")
      .select(["id", "network", "tiles_id"])
      .where("id", "in", [id, without])
      .execute();
    const of = (x: string) => rows.find((r) => r.id === x)!;
    expect(of(id).tiles_id).toBe(await keepStreetTiles(app, gz));
    expect(JSON.parse(of(id).network)).toEqual({ rail, road_tiles: 1 });
    expect(of(without)).toMatchObject({ network: JSON.stringify({ rail }), tiles_id: null });
    // Moved again: nothing left to move.
    expect(await moveStreetTiles(app)).toBe(0);
  });

  it("removes a set no run points to once it is old enough, and never one a run points to", async () => {
    const used = await keepStreetTiles(app, packed(["<osm>used</osm>"]));
    const unused = await keepStreetTiles(app, packed(["<osm>unused</osm>"]));
    const fresh = await keepStreetTiles(app, packed(["<osm>fresh</osm>"]));
    await run("{}", used);
    const su = await db.superuser();
    await su.query(
      `UPDATE simulation.street_tiles SET created_at = now() - interval '2 hours' WHERE id = ANY($1)`,
      [[used, unused]],
    );
    await su.end();
    await dropUnusedStreetTiles(app);
    const left = await app.selectFrom("simulation.street_tiles").select("id").execute();
    const ids = left.map((r) => r.id);
    expect(ids).toContain(used);
    expect(ids).toContain(fresh);
    expect(ids).not.toContain(unused);
  });

  it("writes a run's tiles back into its network for a file, and takes them out again", async () => {
    const gz = packed(["<osm>file</osm>"]);
    const id = await keepStreetTiles(app, gz);
    const network = JSON.stringify({ rail: null, road_tiles: 1 });
    const whole = withTiles(network, gz);
    expect(JSON.parse(whole)).toEqual({ rail: null, road_tiles: 1, tiles_gz: gz.toString("base64") });
    expect(withTiles(network, null)).toBe(network);
    const taken = await app.transaction().execute((tx) => takeTiles(tx, whole));
    expect(taken).toEqual({ network, tilesId: id });
    expect(await app.transaction().execute((tx) => takeTiles(tx, "example:metro"))).toEqual({
      network: "example:metro",
      tilesId: null,
    });
    // Only the API keeps tiles: the worker role may not.
    const worker = new Pool({
      host: db.host,
      port: db.port,
      database: "mobsimlab",
      user: "mobsimlab_worker",
      password: db.workerPassword,
    });
    await expect(
      worker.query(`INSERT INTO simulation.street_tiles (id, data) VALUES ($1, '\\x00')`, ["0".repeat(64)]),
    ).rejects.toThrow(/permission denied/);
    await worker.end();
  });
});
