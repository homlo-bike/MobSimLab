import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readMigrations } from "../src/db/migrate";

/**
 * Migrations run before the API starts, in one transaction each, holding the migration lock: a statement that reads
 * or rewrites every row of a table there keeps the app down for as long as it runs, and blocks backups and updates
 * behind it (18 Dec: a backfill of 16 million rows in 0047 ran 3.5 h). So a migration only changes the schema; data
 * is filled from the API, in batches. This test fails on a statement that moves rows: UPDATE, DELETE, INSERT ...
 * SELECT, MERGE, CREATE TABLE ... AS, a materialized view filled at once, or a DO block that does any of these.
 *
 * When such a statement is bounded (a table that stays small, such as settings), say so on a comment line inside
 * the statement or right before it: `-- migration-check: bounded <why>`.
 */

/** Migrations before this one were released before the check; they cannot change (their checksums are kept). */
const FIRST_CHECKED = "0049";

const ALLOW = /--\s*migration-check:\s*bounded\s+\S/i;

/** One top-level statement: its text with comments and with function bodies kept, and its comments. */
interface Statement {
  /** Code without comments; dollar-quoted bodies kept. */
  code: string;
  /** Code without comments and without the contents of dollar-quoted bodies or string literals. */
  outer: string;
  /** The text of the comments in and right before the statement. */
  comments: string;
  line: number;
}

/**
 * Purpose: split SQL into top-level statements, knowing about comments, string literals and dollar quoting, so a
 * `;` inside a function body does not end a statement. Inputs: SQL text. Output: statements in order.
 */
function splitStatements(sql: string): Statement[] {
  const out: Statement[] = [];
  let code = "";
  let outer = "";
  let comments = "";
  let line = 1;
  let startLine = 1;
  let i = 0;
  const flush = () => {
    if (code.trim()) out.push({ code: code.trim(), outer: outer.trim(), comments, line: startLine });
    code = outer = comments = "";
  };
  while (i < sql.length) {
    const c = sql[i]!;
    if (!code.trim() && c !== "\n" && !/\s/.test(c) && !sql.startsWith("--", i) && !sql.startsWith("/*", i))
      startLine = line;
    if (sql.startsWith("--", i)) {
      const end = sql.indexOf("\n", i);
      const stop = end < 0 ? sql.length : end;
      comments += `${sql.slice(i, stop)}\n`;
      i = stop;
    } else if (sql.startsWith("/*", i)) {
      const end = sql.indexOf("*/", i + 2);
      const stop = end < 0 ? sql.length : end + 2;
      const text = sql.slice(i, stop);
      comments += `${text}\n`;
      line += text.split("\n").length - 1;
      i = stop;
    } else if (c === "'") {
      let j = i + 1;
      while (j < sql.length && !(sql[j] === "'" && sql[j + 1] !== "'")) j += sql[j] === "'" ? 2 : 1;
      const text = sql.slice(i, j + 1);
      code += text;
      outer += "''";
      line += text.split("\n").length - 1;
      i = j + 1;
    } else if (c === "$" && /^\$[A-Za-z_]*\$/.test(sql.slice(i))) {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i))![0];
      const end = sql.indexOf(tag, i + tag.length);
      const stop = end < 0 ? sql.length : end + tag.length;
      const text = sql.slice(i, stop);
      code += text;
      outer += `${tag}${tag}`;
      line += text.split("\n").length - 1;
      i = stop;
    } else if (c === ";") {
      flush();
      i++;
    } else {
      if (c === "\n") line++;
      code += c;
      outer += c;
      i++;
    }
  }
  flush();
  return out;
}

/** Statements that move rows, matched on the statement without strings and bodies. */
const MOVES_ROWS: { what: string; test: (outer: string, code: string) => boolean }[] = [
  { what: "UPDATE", test: (o) => /^\s*UPDATE\b/i.test(o) },
  { what: "DELETE", test: (o) => /^\s*DELETE\b/i.test(o) },
  { what: "INSERT ... SELECT", test: (o) => /^\s*INSERT\b/i.test(o) && /\bSELECT\b/i.test(o) },
  { what: "MERGE", test: (o) => /^\s*MERGE\b/i.test(o) },
  {
    what: "WITH ... (UPDATE, DELETE or INSERT)",
    test: (o) => /^\s*WITH\b/i.test(o) && /\b(UPDATE|DELETE|INSERT)\b/i.test(o),
  },
  { what: "CREATE TABLE ... AS", test: (o) => /^\s*CREATE\s+(UNLOGGED\s+)?TABLE\b[^(]*\bAS\b/i.test(o) },
  {
    what: "CREATE MATERIALIZED VIEW (filled at once)",
    test: (o) => /^\s*CREATE\s+MATERIALIZED\s+VIEW\b/i.test(o) && !/\bWITH\s+NO\s+DATA\s*$/i.test(o),
  },
  { what: "REFRESH MATERIALIZED VIEW", test: (o) => /^\s*REFRESH\s+MATERIALIZED\s+VIEW\b/i.test(o) },
  {
    what: "DO block that changes rows",
    test: (o, code) => /^\s*DO\b/i.test(o) && doChangesRows(code),
  },
];

/**
 * Purpose: whether a DO block's body runs UPDATE, DELETE, INSERT or MERGE, as a statement of its own or as the text
 * of an EXECUTE, not as a word in a GRANT, a foreign key or a trigger. Inputs: the DO statement. Output: true if so.
 */
function doChangesRows(code: string): boolean {
  const body = code.replace(/--[^\n]*/g, "");
  const verb = "(UPDATE|DELETE|INSERT|MERGE)\\b";
  if (new RegExp(`'\\s*${verb}`, "i").test(body)) return true;
  const noStrings = body.replace(/'(?:[^']|'')*'/g, "''");
  return new RegExp(`(^|;|\\$\\$|\\bBEGIN|\\bLOOP|\\bTHEN|\\bELSE)\\s*${verb}`, "i").test(noStrings);
}

/** Purpose: the row-moving statements of a migration that do not say they are bounded. */
function backfills(sql: string): { line: number; what: string }[] {
  const found: { line: number; what: string }[] = [];
  for (const s of splitStatements(sql)) {
    if (ALLOW.test(s.comments) || ALLOW.test(s.code)) continue;
    const hit = MOVES_ROWS.find((r) => r.test(s.outer, s.code));
    if (hit) found.push({ line: s.line, what: hit.what });
  }
  return found;
}

describe("migrations do not backfill", () => {
  it("finds row-moving statements and ignores the same words in function bodies, grants and triggers", () => {
    const sql = `
CREATE TABLE a (id int REFERENCES b ON DELETE CASCADE ON UPDATE CASCADE);
GRANT SELECT, INSERT, UPDATE, DELETE ON a TO app;
CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE a SET id = 1; DELETE FROM a; INSERT INTO a SELECT 1;
  RETURN NEW;
END $$;
CREATE TRIGGER t BEFORE INSERT OR UPDATE ON a FOR EACH ROW EXECUTE FUNCTION f();
INSERT INTO a (id) VALUES (1);
COMMENT ON TABLE a IS 'UPDATE; DELETE';
UPDATE a SET id = 2;
INSERT INTO a
  SELECT id FROM b;
-- migration-check: bounded one row per plugin, a few dozen at most
UPDATE plugin SET on = true;
DELETE FROM a WHERE id = 3;
WITH x AS (DELETE FROM a RETURNING id) SELECT 1;
CREATE TABLE c AS SELECT * FROM a;
CREATE TABLE d (LIKE a);
CREATE MATERIALIZED VIEW v AS SELECT 1 WITH NO DATA;
CREATE MATERIALIZED VIEW w AS SELECT 1;
DO $$ BEGIN UPDATE a SET id = 4; END $$;
DO $$ BEGIN CREATE ROLE r; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN EXECUTE format('GRANT SELECT, INSERT, DELETE ON %I TO app', 'a'); END $$;
DO $$ BEGIN EXECUTE format('DELETE FROM %I', 'a'); END $$;
`;
    expect(backfills(sql)).toEqual([
      { line: 12, what: "UPDATE" },
      { line: 13, what: "INSERT ... SELECT" },
      { line: 17, what: "DELETE" },
      { line: 18, what: "WITH ... (UPDATE, DELETE or INSERT)" },
      { line: 19, what: "CREATE TABLE ... AS" },
      { line: 22, what: "CREATE MATERIALIZED VIEW (filled at once)" },
      { line: 23, what: "DO block that changes rows" },
      { line: 26, what: "DO block that changes rows" },
    ]);
  });

  it("no migration from " + FIRST_CHECKED + " on moves rows, unless it says why that is bounded", () => {
    const problems = readMigrations(join(__dirname, "..", "..", "..", "db", "migrations"))
      .filter((m) => m.name >= FIRST_CHECKED)
      .flatMap((m) =>
        backfills(m.sql).map(
          (b) =>
            `${m.name}:${b.line}: ${b.what}. Fill data from the API in batches instead, or, if the table stays ` +
            "small, add a comment line `-- migration-check: bounded <why>` before the statement",
        ),
      );
    expect(problems).toEqual([]);
  });

  it("the released migrations still split into statements (the check understands their SQL)", () => {
    const all = readMigrations(join(__dirname, "..", "..", "..", "db", "migrations"));
    // The backfills released before the check: 0027 (areas), 0028 (old caches), 0038 (comment status).
    const old = all.filter((m) => m.name < FIRST_CHECKED).flatMap((m) => backfills(m.sql).map(() => m.name));
    expect(new Set(old)).toEqual(
      new Set(["0027_project_area_polygons.sql", "0028_shared_data.sql", "0038_comment_status_mentions.sql"]),
    );
  });
});
