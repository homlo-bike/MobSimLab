import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Client } from "pg";

/** One migration file on disk. */
export interface Migration {
  name: string;
  sql: string;
  checksum: string;
}

/**
 * Earlier contents of a migration that was changed after release, by name: an instance that applied them is up to
 * date. 0047 first filled the new columns for every pointer in one statement, which ran for hours on a large
 * instance (18 Dec); the API fills them in batches now.
 */
const SUPERSEDED: Readonly<Record<string, readonly string[]>> = {
  "0047_data_use_sizes.sql": ["ee26e42d4a149b0385b4728d5b5d1e6959a8d243b9c3d4d433da849f8866d5a4"],
};

/** Arbitrary constant for pg_advisory_lock, so two containers never migrate at once. */
const LOCK_KEY = 7_316_525_101;

/**
 * Purpose: read migration files (`NNNN_name.sql`) in name order.
 * Inputs: directory. Output: migrations with SHA-256 checksums.
 */
export function readMigrations(dir: string): Migration[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((name) => {
      const sql = readFileSync(join(dir, name), "utf8");
      return { name, sql, checksum: createHash("sha256").update(sql).digest("hex") };
    });
}

/** Bounds for one run of {@link migrate}. */
export interface MigrateOptions {
  /**
   * Time (as Date.now()) by which the run must be over: the wait for another run's lock and every migration share
   * it. A migration still running then is stopped by the database and rolled back. Without it, nothing is bounded
   * (tests).
   */
  deadline?: number;
  /** How often the lock is asked for again while another session holds it. */
  lockPollMs?: number;
}

/** Time kept between the end of the budget and s6 stopping the container, for the rollback and the error. */
const S6_MARGIN_MS = 15_000;
/** Budget without s6 (the desktop app runs migrate itself) and without MOBSIMLAB_MIGRATE_TIMEOUT_S. */
const DEFAULT_BUDGET_MS = 10 * 60_000;

/**
 * Purpose: how long this run may take, from its start, waiting for the database and the lock included.
 * Inputs: the environment: MOBSIMLAB_MIGRATE_TIMEOUT_S (seconds), and S6_CMD_WAIT_FOR_SERVICES_MAXTIME
 * (milliseconds; in the container image s6 stops the container when migrate runs longer).
 * Output: milliseconds. In the container it always ends before s6's limit, so the run fails with its own error and
 * a rolled-back migration, not with s6's exit 111 and a statement left running.
 */
export function migrateBudgetMs(env: NodeJS.ProcessEnv): number {
  const own = Number(env.MOBSIMLAB_MIGRATE_TIMEOUT_S);
  const s6 = Number(env.S6_CMD_WAIT_FOR_SERVICES_MAXTIME);
  const s6Budget = s6 > 0 ? Math.max(s6 - S6_MARGIN_MS, s6 / 2) : Infinity;
  const ownMs = own > 0 ? own * 1000 : Infinity;
  const budget = Math.min(ownMs, s6Budget);
  if (ownMs > s6Budget) {
    const msg = `MOBSIMLAB_MIGRATE_TIMEOUT_S is longer than S6_CMD_WAIT_FOR_SERVICES_MAXTIME allows; using ${Math.round(budget / 1000)} s`;
    process.stderr.write(`${JSON.stringify({ level: "warn", msg })}\n`);
  }
  return Number.isFinite(budget) ? budget : DEFAULT_BUDGET_MS;
}

/** SQLSTATE of a statement stopped by statement_timeout (or a cancel). */
const QUERY_CANCELED = "57014";
/** Code of the error untilDeadline throws. */
const PAST_DEADLINE = "MIGRATE_PAST_DEADLINE";
/**
 * statement_timeout counts each statement of a migration on its own, so a file of several slow statements could run
 * several times the time left: past the deadline and this grace the connection is closed, which ends the
 * transaction on the server (client_connection_check_interval) and with it the lock.
 */
const DEADLINE_GRACE_MS = 2000;

/**
 * Purpose: wait for a query, but close the connection if it is still running after `ms`.
 * Inputs: client, its running query, milliseconds. Output: the query's result.
 * Side effects: on time-out, closes the connection and throws an error with code PAST_DEADLINE.
 */
async function untilDeadline<T>(db: Client, query: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const past = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      query.catch(() => undefined); // it fails once the connection is gone
      void db.end().catch(() => undefined);
      reject(Object.assign(new Error("past the deadline"), { code: PAST_DEADLINE }));
    }, ms);
  });
  try {
    return await Promise.race([query, past]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Purpose: apply pending migrations, forward only (04 §3.7).
 * Inputs: a connected client with the migrator role, the migrations, and an optional deadline.
 * Output: names of the migrations applied in this call.
 * Side effects: creates `meta.migration` if missing; each migration runs in its own transaction with a lock
 * timeout and, with a deadline, a statement timeout for the time left, so a slow migration is rolled back and
 * reported instead of holding the lock (and every later start, backup and update) for hours (18 Dec: a backfill in
 * 0047 ran 3.5 h). The session asks the server to stop its statement if this process goes away. Throws if an applied
 * migration was edited afterwards (checksum mismatch), or with who holds the lock if it is not free in time.
 */
export async function migrate(
  db: Client,
  migrations: Migration[],
  opts: MigrateOptions = {},
): Promise<string[]> {
  const { deadline } = opts;
  // A killed container leaves its statement running on the server, holding the lock, unless the server checks
  // that the client is still there. Not every platform has the check (Windows), so it is best effort.
  await db.query("SET client_connection_check_interval = '5s'").catch(() => undefined);
  await takeLock(db, deadline, opts.lockPollMs ?? 1000);
  let failed = false;
  try {
    await db.query(`CREATE SCHEMA IF NOT EXISTS meta;
      CREATE TABLE IF NOT EXISTS meta.migration (
        name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await db.query<{ name: string; checksum: string }>(
      "SELECT name, checksum FROM meta.migration",
    );
    const applied = new Map(rows.map((r) => [r.name, r.checksum]));
    const done: string[] = [];
    for (const m of migrations) {
      const sum = applied.get(m.name);
      if (sum !== undefined) {
        if (sum !== m.checksum && !SUPERSEDED[m.name]?.includes(sum))
          throw new Error(`migration ${m.name} was changed after it was applied`);
        continue;
      }
      const left = deadline === undefined ? undefined : Math.floor(deadline - Date.now());
      if (left !== undefined && left < 1000)
        throw new Error(
          `migration ${m.name} was not started: the time for this run is used up; ${appliedText(done)}. ` +
            LONGER,
        );
      await db.query("BEGIN");
      try {
        await db.query("SET LOCAL lock_timeout = '10s'");
        if (left !== undefined) await db.query(`SET LOCAL statement_timeout = ${left}`);
        await (left === undefined
          ? db.query(m.sql)
          : untilDeadline(db, db.query(m.sql), left + DEADLINE_GRACE_MS));
        await db.query("INSERT INTO meta.migration (name, checksum) VALUES ($1, $2)", [m.name, m.checksum]);
        await db.query("COMMIT");
      } catch (e) {
        await db.query("ROLLBACK").catch(() => undefined);
        const code = (e as { code?: string }).code;
        if (left !== undefined && (code === QUERY_CANCELED || code === PAST_DEADLINE))
          throw new Error(timeoutText(m.name, done, Math.round(left / 1000)), { cause: e });
        throw new Error(`migration ${m.name} failed: ${(e as Error).message}`, { cause: e });
      }
      done.push(m.name);
    }
    return done;
  } catch (e) {
    failed = true;
    throw e;
  } finally {
    // After a failure the connection may be gone; the lock goes with the session then, and the first error is
    // the one to report.
    const unlock = db.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
    if (failed) await unlock.catch(() => undefined);
    else await unlock;
  }
}

/**
 * Purpose: take the migration lock, waiting while another session holds it, but only until the deadline.
 * Inputs: client, deadline (none: wait as long as it takes), poll interval.
 * Side effects: holds the session-level advisory lock on success. Throws naming the session that holds it.
 */
async function takeLock(db: Client, deadline: number | undefined, pollMs: number): Promise<void> {
  for (;;) {
    const { rows } = await db.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_KEY]);
    if (rows[0]?.ok) return;
    if (deadline !== undefined && Date.now() + pollMs > deadline) throw new Error(await lockHeldText(db));
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

/** Purpose: say which session holds the migration lock and what it is doing, for the error an operator reads. */
async function lockHeldText(db: Client): Promise<string> {
  type Holder = {
    pid: number;
    app: string | null;
    state: string | null;
    secs: number | null;
    query: string | null;
  };
  const { rows } = await db.query<Holder>(
    `SELECT a.pid, a.application_name AS app, a.state,
            extract(epoch FROM now() - coalesce(a.xact_start, a.backend_start))::int AS secs,
            left(regexp_replace(a.query, '\\s+', ' ', 'g'), 200) AS query
     FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
     WHERE l.locktype = 'advisory' AND l.granted AND l.objsubid = 1
       AND ((l.classid::bigint << 32) | l.objid::bigint) = $1`,
    [LOCK_KEY],
  );
  const h = rows[0];
  const who = h
    ? `database session ${h.pid}${h.app ? ` (${h.app})` : ""}, ${h.state ?? "unknown state"} for ${h.secs ?? "?"} s` +
      (h.query ? `, last statement: ${h.query}` : "")
    : "another database session";
  return (
    `another migration run holds the migration lock: ${who}. Gave up waiting so that this start fails now ` +
    "instead of queueing behind it. If that session belongs to a container that is gone, stop it with " +
    `SELECT pg_terminate_backend(${h?.pid ?? "<pid>"}); as the database superuser, then start again`
  );
}

/** What an operator can do when a migration needs longer. */
const LONGER =
  "A migration must be quick (no backfills: fill data from the API in batches). To give a one-off migration " +
  "longer, raise MOBSIMLAB_MIGRATE_TIMEOUT_S and S6_CMD_WAIT_FOR_SERVICES_MAXTIME (milliseconds) together";

/** Purpose: which migrations this run applied, for an error. */
function appliedText(done: string[]): string {
  return done.length ? `applied before it: ${done.join(", ")}` : "nothing was applied in this run";
}

/** Purpose: the error for a migration stopped at the deadline, with what was applied and how to allow longer. */
function timeoutText(name: string, done: string[], seconds: number): string {
  return (
    `migration ${name} did not finish within ${seconds} s, so it was stopped and rolled back; ` +
    `${appliedText(done)}. ${LONGER}`
  );
}
