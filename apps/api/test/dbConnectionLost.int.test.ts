import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, type Database } from "../src/db/database";
import { testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";

/**
 * A database restart closes the connections a request holds. On 23 Dec 2026 one held in a transaction emitted
 * "Connection terminated unexpectedly" with nobody listening, and that ended the API.
 */
describe("a database connection closed while in use", () => {
  let pg: TestDatabase;
  let db: Database;
  const uncaught: unknown[] = [];
  const onUncaught = (e: unknown) => void uncaught.push(e);

  beforeAll(async () => {
    pg = await startDatabase();
    const config = testConfig();
    db = createDatabase({
      ...config,
      db: { host: pg.host, port: pg.port, name: "mobsimlab" },
      secrets: { ...config.secrets, db_app_password: pg.appPassword },
    });
    process.prependListener("uncaughtException", onUncaught);
  }, 180_000);

  afterAll(async () => {
    process.removeListener("uncaughtException", onUncaught);
    await db?.destroy();
    await pg?.container.stop();
  });

  it("fails that request without ending the process, and the next query works", async () => {
    const su = await pg.superuser();
    let release!: () => void;
    const held = new Promise<void>((ok) => (release = ok));
    let pid = 0;
    const tx = db.transaction().execute(async (t) => {
      pid = (await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(t)).rows[0]!.pid;
      await held;
      await sql`SELECT 1`.execute(t);
    });
    while (!pid) await new Promise((ok) => setTimeout(ok, 20));
    // The server closes the connection while the transaction holds it between queries.
    await su.query("SELECT pg_terminate_backend($1)", [pid]);
    await new Promise((ok) => setTimeout(ok, 300));
    release();
    await expect(tx).rejects.toThrow();
    await su.end();
    expect(uncaught).toEqual([]);
    expect((await sql<{ one: number }>`SELECT 1 AS one`.execute(db)).rows[0]!.one).toBe(1);
  });
});
