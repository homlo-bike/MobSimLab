import { join } from "node:path";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate, readMigrations } from "../src/db/migrate";
import { startDatabase, type TestDatabase } from "./support/database";

/** The key migrate locks (src/db/migrate.ts). */
const LOCK_KEY = 7_316_525_101;

/**
 * Integration: a migration run is bounded. A stuck run neither waits for ever on another run's lock nor keeps a
 * slow migration going (18 Dec: a 3.5 h backfill held the lock and every restart queued behind it).
 */
describe("migrate with a deadline", () => {
  let db: TestDatabase;
  let su: Client;
  const released = () => readMigrations(join(__dirname, "..", "..", "..", "db", "migrations"));

  beforeAll(async () => {
    db = await startDatabase();
    su = await db.superuser();
  }, 180_000);

  afterAll(async () => {
    await su?.end();
    await db?.container.stop();
  });

  it("gives up waiting for a lock another session holds, and names that session", async () => {
    const holder = await db.superuser();
    try {
      await holder.query("SET application_name = 'stuck-migrate'");
      await holder.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
      const t0 = Date.now();
      const run = migrate(su, released(), { deadline: Date.now() + 1500, lockPollMs: 200 });
      await expect(run).rejects.toThrow(/holds the migration lock: database session \d+ \(stuck-migrate\)/);
      expect(Date.now() - t0).toBeLessThan(5000);
    } finally {
      await holder.end();
    }
    // Free again once the holder is gone: the next run applies nothing and returns.
    await expect(migrate(su, released(), { deadline: Date.now() + 10_000 })).resolves.toEqual([]);
  });

  it("stops a migration still running at the deadline, rolls it back and frees the lock", async () => {
    const slow = {
      name: "9999_slow.sql",
      sql: "CREATE TABLE meta.slow_probe (id int); SELECT pg_sleep(30);",
      checksum: "slow",
    };
    const t0 = Date.now();
    await expect(migrate(su, [...released(), slow], { deadline: Date.now() + 2000 })).rejects.toThrow(
      /migration 9999_slow\.sql did not finish within \d s, so it was stopped and rolled back; nothing was applied/,
    );
    expect(Date.now() - t0).toBeLessThan(10_000);
    const { rows } = await su.query<{ t: string | null; m: number }>(
      "SELECT to_regclass('meta.slow_probe')::text AS t, (SELECT count(*)::int FROM meta.migration WHERE name = $1) AS m",
      [slow.name],
    );
    expect(rows[0]).toEqual({ t: null, m: 0 });
    const other = await db.superuser();
    try {
      const lock = await other.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_KEY]);
      expect(lock.rows[0]?.ok).toBe(true);
    } finally {
      await other.end();
    }
  });
  it("closes the connection when a migration of several statements runs past the deadline", async () => {
    // statement_timeout counts each statement on its own: three 1.5 s statements each stay under a 2 s limit.
    const multi = {
      name: "9999_multi.sql",
      sql: "CREATE TABLE meta.multi_probe (id int); SELECT pg_sleep(1.5); SELECT pg_sleep(1.5); SELECT pg_sleep(1.5);",
      checksum: "multi",
    };
    const own = await db.superuser();
    const t0 = Date.now();
    await expect(migrate(own, [...released(), multi], { deadline: Date.now() + 2000 })).rejects.toThrow(
      /migration 9999_multi\.sql did not finish within \d s, so it was stopped and rolled back/,
    );
    expect(Date.now() - t0).toBeLessThan(4400);
    await own.end();
    // The server ends the transaction of the closed connection within seconds; then nothing is left and the lock
    // is free.
    const other = await db.superuser();
    try {
      let ok = false;
      for (let i = 0; i < 40 && !ok; i++) {
        ok = (await other.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_KEY]))
          .rows[0]!.ok;
        if (!ok) await new Promise((r) => setTimeout(r, 250));
      }
      expect(ok).toBe(true);
      const { rows } = await other.query<{ t: string | null }>(
        "SELECT to_regclass('meta.multi_probe')::text AS t",
      );
      expect(rows[0]?.t).toBeNull();
    } finally {
      await other.end();
    }
  }, 30_000);
});
