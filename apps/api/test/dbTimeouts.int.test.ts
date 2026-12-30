import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  allowLongStatements,
  createDatabase,
  type Database,
  DB_TIMEOUTS,
  LONG_STATEMENT_MS,
  POOL_WAIT_MS,
} from "../src/db/database";
import { testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";

/** A request behind a stuck lock waited for good, and ten of them took every connection (code review 2026-12-30, S5). */
describe("the API's database timeouts", () => {
  let pg: TestDatabase;
  const open: Database[] = [];

  beforeAll(async () => {
    pg = await startDatabase();
  }, 180_000);

  afterAll(async () => {
    for (const d of open) await d.destroy();
    await pg?.container.stop();
  });

  function connect(over: Parameters<typeof testConfig>[0], timeouts?: typeof DB_TIMEOUTS): Database {
    const config = testConfig();
    const db = createDatabase(
      {
        ...config,
        db: { host: pg.host, port: pg.port, name: "mobsimlab" },
        secrets: { ...config.secrets, db_app_password: pg.appPassword },
        ...over,
      },
      undefined,
      timeouts,
    );
    open.push(db);
    return db;
  }
  const setting = async (db: Database, name: string) =>
    Number(
      (await sql<{ v: string }>`SELECT setting AS v FROM pg_settings WHERE name = ${name}`.execute(db))
        .rows[0]!.v,
    );

  it("are set on the API's connections, and not where background jobs run", async () => {
    const api = connect({ jobs: "queue" });
    for (const [name, ms] of Object.entries(DB_TIMEOUTS)) expect(await setting(api, name), name).toBe(ms);
    expect(DB_TIMEOUTS.lock_timeout).toBeLessThan(POOL_WAIT_MS);
    for (const db of [connect({ jobs: "queue", jobsProcess: true }), connect({ jobs: "here" })])
      expect(await setting(db, "statement_timeout")).toBe(0);
  });

  it("let a copy's statements run longer, for its transaction only", async () => {
    const api = connect({ jobs: "queue", dbPoolMax: 1 });
    await api.transaction().execute(async (tx) => {
      await allowLongStatements(tx);
      expect(await setting(tx, "statement_timeout")).toBe(LONG_STATEMENT_MS);
    });
    expect(await setting(api, "statement_timeout")).toBe(DB_TIMEOUTS.statement_timeout);
  });

  it("end a wait for a lock, a statement and a transaction left open, and the connection serves the next", async () => {
    const db = connect(
      { jobs: "queue", dbPoolMax: 1 },
      { lock_timeout: 200, statement_timeout: 1_000, idle_in_transaction_session_timeout: 400 },
    );
    const other = await pg.superuser();
    try {
      await other.query("BEGIN");
      await other.query("LOCK TABLE project.project IN ACCESS EXCLUSIVE MODE");
      await expect(sql`SELECT id FROM project.project`.execute(db)).rejects.toMatchObject({ code: "55P03" });
      await other.query("ROLLBACK");
    } finally {
      await other.end();
    }
    expect((await sql`SELECT id FROM project.project`.execute(db)).rows).toEqual([]);
    await expect(sql`SELECT pg_sleep(5)`.execute(db)).rejects.toMatchObject({ code: "57014" });
    const stuck = db.transaction().execute(async (tx) => {
      await sql`SELECT 1`.execute(tx);
      await new Promise((r) => setTimeout(r, 900));
      await sql`SELECT 1`.execute(tx);
    });
    await expect(stuck).rejects.toThrow();
    expect((await sql<{ one: number }>`SELECT 1 AS one`.execute(db)).rows).toEqual([{ one: 1 }]);
  });
});
