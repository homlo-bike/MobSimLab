import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDatabase, type TestDatabase } from "./support/database";

/**
 * Integration: every table the API or the worker reads or writes can be used by the role that runs that code,
 * after all migrations. A migration that adds a table and forgets its GRANT passes every other test that
 * connects as the migrator or superuser, and only fails on a real instance with "permission denied" (Damascus
 * bug 17: `project.data_cache` had no GRANT for the app role, 92 errors within minutes of the upgrade).
 *
 * The tables and what is done with them are read from the code: Kysely calls (`selectFrom`, `insertInto`,
 * `updateTable`, `deleteFrom`, joins) and SQL text (`FROM`, `JOIN`, `INTO`, `UPDATE` followed by
 * `schema.table`).
 */

const REPO = join(__dirname, "..", "..", "..");

type Privilege = "SELECT" | "INSERT" | "UPDATE" | "DELETE";

/** Code that runs as the migrator or the database superuser, not as the app role. */
const NOT_APP_ROLE = new Set(["apps/api/src/db/migrate.ts", "apps/api/src/db/setup.ts"]);

/**
 * Tables made while the app runs, not by the migrations, so they can't be checked here. Each entry says who
 * makes them. Anything else that the code uses and that does not exist after the migrations fails the test.
 */
const MADE_AT_RUNTIME: Record<string, string> = {
  "pgboss.job": "pg-boss makes its tables on the first simulation run, as the app role (owner, so allowed).",
};

/** Purpose: every file under `dir` whose name ends with one of `ext`. */
function files(dir: string, ext: string[]): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "node_modules" && name !== "tests" && name !== "__pycache__") out.push(...files(p, ext));
    } else if (ext.some((e) => name.endsWith(e))) out.push(p);
  }
  return out;
}

/** One use of a table found in the code. */
interface Use {
  table: string;
  privilege: Privilege;
  where: string;
}

const KYSELY: [RegExp, Privilege][] = [
  [/\.(?:selectFrom|innerJoin|leftJoin|rightJoin|fullJoin)\(\s*"([a-z_]+\.[a-z_]+)/g, "SELECT"],
  [/\.insertInto\(\s*"([a-z_]+\.[a-z_]+)/g, "INSERT"],
  [/\.updateTable\(\s*"([a-z_]+\.[a-z_]+)/g, "UPDATE"],
  [/\.deleteFrom\(\s*"([a-z_]+\.[a-z_]+)/g, "DELETE"],
];
const SQL: [RegExp, Privilege][] = [
  [/\b(?:FROM|JOIN)\s+([a-z_]+\.[a-z_]+)\b/g, "SELECT"],
  [/\bINSERT\s+INTO\s+([a-z_]+\.[a-z_]+)\b/g, "INSERT"],
  [/\bUPDATE\s+([a-z_]+\.[a-z_]+)\s+SET\b/g, "UPDATE"],
  [/\bDELETE\s+FROM\s+([a-z_]+\.[a-z_]+)\b/g, "DELETE"],
];

/** Purpose: the table uses in one file's text. */
function usesIn(path: string, text: string, patterns: [RegExp, Privilege][]): Use[] {
  const out: Use[] = [];
  for (const [re, privilege] of patterns) {
    for (const m of text.matchAll(re)) {
      const line = text.slice(0, m.index).split("\n").length;
      out.push({ table: m[1]!, privilege, where: `${relative(REPO, path)}:${line}` });
    }
  }
  return out;
}

/** Purpose: what the API (as mobsimlab_app) and the worker (as mobsimlab_worker) do with each table. */
function usesByRole(): { role: string; uses: Use[] }[] {
  const api = files(join(REPO, "apps/api/src"), [".ts", ".mts"])
    .filter((p) => !NOT_APP_ROLE.has(relative(REPO, p)))
    .flatMap((p) => {
      const text = readFileSync(p, "utf8");
      return [...usesIn(p, text, KYSELY), ...usesIn(p, text, SQL)];
    });
  const worker = files(join(REPO, "worker/src"), [".py"]).flatMap((p) =>
    usesIn(p, readFileSync(p, "utf8"), SQL),
  );
  return [
    { role: "mobsimlab_app", uses: api },
    { role: "mobsimlab_worker", uses: worker },
  ];
}

describe("table grants", () => {
  let db: TestDatabase;
  let su: Client;

  beforeAll(async () => {
    db = await startDatabase();
    su = await db.superuser();
  }, 180_000);

  afterAll(async () => {
    await su?.end();
    await db?.container.stop();
  });

  it("finds the tables the code uses (the scan works)", () => {
    const [app, worker] = usesByRole();
    if (!app || !worker) throw new Error("no roles");
    const tables = new Set(app.uses.map((u) => u.table));
    // Tables that have been used for a long time; if the scan stops seeing them, the patterns are broken.
    for (const t of ["iam.user", "project.project", "project.drawing", "project.data_cache", "geo.import"]) {
      expect(tables, t).toContain(t);
    }
    expect(worker.uses.map((u) => u.table)).toContain("simulation.run");
  });

  it("every table the API and the worker use exists and allows what they do with it", async () => {
    const missing: string[] = [];
    const seen = new Set<string>();
    for (const { role, uses } of usesByRole()) {
      for (const u of uses) {
        const key = `${role} ${u.privilege} ${u.table}`;
        if (seen.has(key) || MADE_AT_RUNTIME[u.table]) continue;
        seen.add(key);
        const { rows } = await su.query<{
          exists: boolean;
          schema: boolean;
          allowed: boolean;
          sequences: string[];
        }>(
          `SELECT to_regclass($1) IS NOT NULL AS exists,
                  has_schema_privilege($2, split_part($1, '.', 1), 'USAGE') AS schema,
                  to_regclass($1) IS NOT NULL AND (has_table_privilege($2, $1, $3)
                    OR ($3 <> 'DELETE' AND has_any_column_privilege($2, $1, $3))) AS allowed,
                  CASE WHEN $3 = 'INSERT' AND to_regclass($1) IS NOT NULL THEN ARRAY(
                    SELECT s FROM (SELECT pg_get_serial_sequence($1, a.attname) AS s
                                   FROM pg_attribute a WHERE a.attrelid = to_regclass($1) AND a.attnum > 0
                                     AND NOT a.attisdropped AND a.attidentity = '') c
                    WHERE s IS NOT NULL AND NOT has_sequence_privilege($2, s, 'USAGE'))
                  ELSE ARRAY[]::text[] END AS sequences`,
          [u.table, role, u.privilege],
        );
        const r = rows[0]!;
        const at = `(used at ${u.where})`;
        if (!r.exists) missing.push(`${u.table} does not exist after the migrations ${at}`);
        else if (!r.schema) missing.push(`${role} has no USAGE on the schema of ${u.table} ${at}`);
        else if (!r.allowed) missing.push(`${role} may not ${u.privilege} ${u.table} ${at}`);
        for (const s of r.sequences)
          missing.push(`${role} may not use the sequence ${s} of ${u.table} ${at}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
