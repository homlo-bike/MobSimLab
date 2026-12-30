import { Controller, Get } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { sql } from "kysely";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  allowLongStatements,
  createDatabase,
  type Database,
  DB_TIMEOUTS,
  LONG_STATEMENT_MS,
  POOL_WAIT_MS,
} from "../src/db/database";
import { busyAnswer, DATABASE_BUSY } from "../src/db/busy";
import { jobError } from "../src/http/job-error";
import { ApiMessageFilter } from "../src/i18n/api-message.filter";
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

  it("are answered 503 with when to try again, not as a fault of the server", async () => {
    const db = connect({ jobs: "queue", dbPoolMax: 1 }, { ...DB_TIMEOUTS, statement_timeout: 200 });
    @Controller("t")
    class Slow {
      @Get("slow")
      async slow() {
        await sql`SELECT pg_sleep(5)`.execute(db);
      }
      @Get("wrong")
      async wrong() {
        await sql`SELECT 1 / 0`.execute(db);
      }
    }
    const module = await Test.createTestingModule({ controllers: [Slow] }).compile();
    const app = module.createNestApplication({ logger: false });
    app.useGlobalFilters(new ApiMessageFilter(app.getHttpAdapter()));
    await app.init();
    try {
      const busy = await request(app.getHttpServer()).get("/t/slow?x=1");
      expect(busy.status).toBe(503);
      expect(Number(busy.headers["retry-after"])).toBeGreaterThan(0);
      expect(busy.body).toMatchObject({ message: DATABASE_BUSY, msg: { key: "api.http.busy" } });
      // Any other error of the database is still a fault.
      expect((await request(app.getHttpServer()).get("/t/wrong")).status).toBe(500);
    } finally {
      await app.close();
    }
    const e: unknown = await sql`SELECT pg_sleep(5)`.execute(db).catch((x: unknown) => x);
    expect(jobError(e, "failed")).toMatchObject({ statusCode: 503, msg: { key: "api.http.busy" } });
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
    const idle: unknown = await stuck.then(
      () => null,
      (e: unknown) => e,
    );
    expect(busyAnswer(idle), String(idle)).toMatchObject({ message: DATABASE_BUSY });
    expect((await sql<{ one: number }>`SELECT 1 AS one`.execute(db)).rows).toEqual([{ one: 1 }]);
  });
});
