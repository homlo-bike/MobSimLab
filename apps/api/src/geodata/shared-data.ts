import { gunzipSync, gzipSync } from "node:zlib";
import { Inject, Injectable, Optional } from "@nestjs/common";
import { sql } from "kysely";
import { DATABASE, type Database } from "../db/database";
import { geodataSettings } from "./settings";

/** The kinds a project points at (`project.data_use`). */
export type ProjectSharedKind = "osm" | "height";

/**
 * Most keys read or written in one statement, sent as arrays: a tile of a national railway's terrain is up
 * to 20,000 heights, and 500 at a time took about 160 statements and 1.6 s in the database (Syria, 17 Dec).
 */
const ARRAY_BATCH = 20_000;

/** How often, at most, copies no project uses any more are removed. */
const SWEEP_MS = 60 * 60 * 1000;
/** How soon the clean-up runs again when it left copies to look at. */
const SWEEP_AGAIN_MS = 60 * 1000;
/** Longest one clean-up run keeps starting new batches, ms. */
const SWEEP_BUDGET_MS = 5_000;
/** Copies the clean-up looks at in one statement. */
const SWEEP_BATCH = 20_000;

/**
 * Purpose: the bytes a copy is stored as. OpenStreetMap tiles are gzipped: the tiles cut from an import are OSM XML,
 * about 10 kB a tile, and the Syria national rail project kept 38.9 MB of them where gzip keeps 4.5 MB (24 Dec 2026).
 * Heights stay as text (`decodeBody` reads both).
 */
export function encodeBody(kind: ProjectSharedKind, body: string): Buffer {
  return kind === "osm" ? gzipSync(body) : Buffer.from(body, "utf8");
}

/**
 * Largest text a gzipped copy may unpack to, bytes: the largest answer Overpass is asked for (`maxsize`), and the
 * largest body a .mslab file may carry. A copy that would unpack to more throws instead of filling the memory.
 */
export const BODY_MAX_BYTES = 67_108_864;

/**
 * Purpose: the text of a stored copy: gunzipped when it starts with gzip's magic bytes, else read as UTF-8 (tiles
 * kept before they were gzipped, and heights). A text body never starts with 0x1f 0x8b: XML and JSON start with `<`,
 * `{`, `[` or white space. Throws when a gzipped copy is corrupt or unpacks to more than BODY_MAX_BYTES.
 */
export function decodeBody(body: Uint8Array): string {
  const b = Buffer.isBuffer(body) ? body : Buffer.from(body);
  return b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b
    ? gunzipSync(b, { maxOutputLength: BODY_MAX_BYTES }).toString("utf8")
    : b.toString("utf8");
}

/** Purpose: bodies as `encodeBody` stores them, in base64 for `decode(…, 'base64')` in one text array. */
const base64Of = (kind: ProjectSharedKind, bodies: readonly string[]) =>
  bodies.map((b) => encodeBody(kind, b).toString("base64"));

/** A store of byte ranges, as the GLO-30 client reads them; `null` marks a cell file that does not exist. */
export interface RangeStore {
  get(key: string): Promise<Uint8Array | null | undefined>;
  put(key: string, body: Uint8Array | null): Promise<void>;
}

/**
 * Map data held once for the instance (large-area projects, step 4; db/migrations/0028_shared_data.sql):
 * OpenStreetMap tiles and terrain heights fetched live, and the byte ranges of the GLO-30 cell files. Each copy is
 * kept with its data date (when it was fetched); a project points at the copies its tools used, so its data stays
 * the same until it is fetched again, and another project in the same area takes the copies already held instead
 * of downloading them. OpenStreetMap copies are taken while they are younger than `MOBSIMLAB_OSM_CACHE_DAYS`;
 * heights and GLO-30 ranges do not change and are always taken. A failing store never fails a tool: reads then
 * miss and writes are skipped.
 */
@Injectable()
export class SharedDataStore {
  private lastSweep = 0;
  private sweepEvery = SWEEP_MS;
  private sweeping = false;
  private readonly osmDays: number;

  constructor(@Optional() @Inject(DATABASE) private readonly db?: Database) {
    let days = 7;
    try {
      days = geodataSettings().overpass.cacheDays;
    } catch {
      // Settings out of range are reported by the geodata service; the default serves here.
    }
    this.osmDays = days;
  }

  /** Purpose: the copies a project points at among `keys`, by key. */
  async used(
    projectId: string,
    kind: ProjectSharedKind,
    keys: readonly string[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!this.db || keys.length === 0) return out;
    try {
      for (let i = 0; i < keys.length; i += ARRAY_BATCH) {
        const rows = await this.db
          .selectFrom("project.data_use as u")
          .innerJoin("geo.shared_data as s", "s.id", "u.shared_id")
          .select(["u.key", "s.body"])
          .where("u.project_id", "=", projectId)
          .where("u.kind", "=", kind)
          .where("u.key", "=", anyOf(keys.slice(i, i + ARRAY_BATCH)))
          .execute();
        for (const r of rows) out.set(r.key, decodeBody(r.body));
      }
    } catch {
      // A store that cannot be read is a miss.
    }
    return out;
  }

  /**
   * Purpose: the newest copies the instance holds among `keys` that may still be taken, and point the project at
   * them. Output: by key; a key with no usable copy is absent.
   */
  async adopt(
    projectId: string,
    kind: ProjectSharedKind,
    keys: readonly string[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!this.db || keys.length === 0) return out;
    try {
      for (let i = 0; i < keys.length; i += ARRAY_BATCH) {
        let q = this.db
          .selectFrom("geo.shared_data")
          .select(["id", "key", "body"])
          .distinctOn("key")
          .where("kind", "=", kind)
          .where("key", "=", anyOf(keys.slice(i, i + ARRAY_BATCH)))
          .orderBy("key")
          .orderBy("data_date", "desc");
        if (kind === "osm") q = q.where("data_date", ">=", new Date(Date.now() - this.osmDays * 86_400_000));
        const rows = await q.execute();
        if (!rows.length) continue;
        await this.point(
          projectId,
          kind,
          rows.map((r) => [r.key, r.id]),
        );
        for (const r of rows) out.set(r.key, decodeBody(r.body));
      }
    } catch {
      // A store that cannot be read is a miss.
    }
    return out;
  }

  /** Purpose: keep fetched answers once for the instance and point the project at them. */
  async keep(
    projectId: string,
    kind: ProjectSharedKind,
    entries: readonly [string, string][],
  ): Promise<void> {
    if (!this.db || entries.length === 0) return;
    const unique = [...new Map(entries).entries()];
    try {
      for (let i = 0; i < unique.length; i += ARRAY_BATCH) {
        const part = unique.slice(i, i + ARRAY_BATCH);
        const rows = await sql<{ id: string; key: string }>`
          INSERT INTO geo.shared_data (kind, key, body)
          SELECT ${kind}, e.key, decode(e.body, 'base64')
          FROM unnest(${part.map(([k]) => k)}::text[], ${base64Of(
            kind,
            part.map(([, b]) => b),
          )}::text[]) AS e (key, body)
          RETURNING id, key`.execute(this.db);
        await this.point(
          projectId,
          kind,
          rows.rows.map((r) => [r.key, r.id]),
        );
      }
    } catch {
      // Not kept this time; the tool fetches it again next time.
    }
    void this.sweep();
  }

  /**
   * Purpose: change answers kept for this project alone: `update` gets the project's copies for `keys` (absent where
   * it has none) and returns what to keep. Each is stored under a key no tool asks for (`project/<id>/<key>`, as an
   * imported file's are `file/<id>/<key>`), so `adopt` never hands it to another project, and the copy it replaces
   * is removed once nothing points at it, so an answer kept again and again leaves one copy, not one a time. The
   * read and the write are one transaction under a lock on the project and kind, so two changes at once (in this
   * process or another) both keep theirs. Output: whether they were kept; a failing store changes nothing.
   */
  async keepOwn(
    projectId: string,
    kind: ProjectSharedKind,
    keys: readonly string[],
    update: (now: Map<string, string>) => [string, string][],
  ): Promise<boolean> {
    if (!this.db || keys.length === 0) return false;
    const own = `project/${projectId}/`;
    const file = `file/${projectId}/`;
    const all = [...new Set(keys)];
    try {
      await this.db.transaction().execute(async (tx) => {
        await sql`SELECT pg_advisory_xact_lock(hashtext(${`keep-own:${kind}:${projectId}`}))`.execute(tx);
        const before: { id: string; key: string; body: Buffer }[] = [];
        for (let i = 0; i < all.length; i += ARRAY_BATCH) {
          const part = all.slice(i, i + ARRAY_BATCH);
          const rows = await sql<{ id: string; key: string; body: Buffer }>`
            SELECT u.shared_id AS id, u.key, s.body
            FROM project.data_use u JOIN geo.shared_data s ON s.id = u.shared_id
            WHERE u.project_id = ${projectId}::uuid AND u.kind = ${kind} AND u.key = any(${part}::text[])`.execute(
            tx,
          );
          before.push(...rows.rows);
        }
        // Once, with every copy read: what it returns is all that is written.
        const entries = [
          ...new Map(update(new Map(before.map((r) => [r.key, decodeBody(r.body)])))).entries(),
        ];
        for (let i = 0; i < entries.length; i += ARRAY_BATCH) {
          const part = entries.slice(i, i + ARRAY_BATCH);
          const rows = await sql<{ id: string; key: string }>`
            INSERT INTO geo.shared_data (kind, key, body)
            SELECT ${kind}, ${own} || e.key, decode(e.body, 'base64')
            FROM unnest(${part.map(([k]) => k)}::text[], ${base64Of(
              kind,
              part.map(([, b]) => b),
            )}::text[]) AS e (key, body)
            RETURNING id, key`.execute(tx);
          await this.point(
            projectId,
            kind,
            rows.rows.map((r) => [r.key.slice(own.length), r.id]),
            tx,
          );
        }
        // The copies replaced: only this project's own, and only once nothing points at them any more.
        const written = new Set(entries.map(([k]) => k));
        const replaced = before.filter((r) => written.has(r.key)).map((r) => r.id);
        for (let i = 0; i < replaced.length; i += ARRAY_BATCH)
          await sql`
            DELETE FROM geo.shared_data s
            WHERE s.id = any(${replaced.slice(i, i + ARRAY_BATCH)}::bigint[])
              AND (left(s.key, ${own.length}) = ${own} OR left(s.key, ${file.length}) = ${file})
              AND NOT EXISTS (SELECT 1 FROM project.data_use u WHERE u.shared_id = s.id)`.execute(tx);
      });
    } catch {
      // Not kept this time; the tool fetches it again next time.
      return false;
    }
    void this.sweep();
    return true;
  }

  /**
   * Purpose: stop the project pointing at its copies for `keys` (answers it now keeps another way). Copies nothing
   * points at any more are removed by the hourly sweep. Side effects: deletes `project.data_use` rows.
   */
  async forget(projectId: string, kind: ProjectSharedKind, keys: readonly string[]): Promise<void> {
    if (!this.db || keys.length === 0) return;
    try {
      for (let i = 0; i < keys.length; i += ARRAY_BATCH)
        await sql`
          DELETE FROM project.data_use
          WHERE project_id = ${projectId}::uuid AND kind = ${kind}
            AND key = any(${keys.slice(i, i + ARRAY_BATCH)}::text[])`.execute(this.db);
    } catch {
      // Left as they are: still read, and forgotten next time.
    }
  }

  /**
   * Purpose: the keys the project points at whose key matches the regular expression `pattern` (such as its height
   * tiles). Output: the keys, in key order; none when the store cannot be read.
   */
  async keysMatching(projectId: string, kind: ProjectSharedKind, pattern: string): Promise<string[]> {
    if (!this.db) return [];
    try {
      const { rows } = await sql<{ key: string }>`
        SELECT key FROM project.data_use
        WHERE project_id = ${projectId}::uuid AND kind = ${kind} AND key ~ ${pattern}
        ORDER BY key`.execute(this.db);
      return rows.map((r) => r.key);
    } catch {
      return [];
    }
  }

  /**
   * Purpose: up to `limit` heights that a project still keeps a point at a time (key `lon,lat`, from before heights
   * were kept a tile at a time, #829), for them to be moved into its tiles. With `at.key` null: the first project
   * after `at.project` (by ID; from the first when null), from its first point. With `at.key`: the same project, its
   * points after that key. The projects are walked one at a time through project.project and each one's rows
   * through the primary key of project.data_use in key order, so no statement reads the whole table. Without the
   * order Postgres scanned the table for the first rows of a project instead (it expects them spread through it,
   * but they lie together): 12 to 18 s on the Webtop's 22 million rows, beyond the 20 s limit on a cold cache
   * (23 Dec 2026), against 0.2 s through the key. Going on after the last key read also steps over the rows moved
   * before, gone but still in the index until the table is vacuumed, and over points that could not be moved.
   * `key < 'a'` ends the walk through the key at the project's tiles (`g:`, `t:`), which sort after the points
   * (a digit or `-` first) in every collation: the pattern alone is only a filter, so a project with fewer points
   * left than the batch read all its tiles as well (6,328 rows, 16.7 s on a cold cache, Webtop, 29 Dec 2026).
   * Output: that project and its points with their bodies, in key order (none when it has no more), or null when
   * no project comes after `at.project`. Throws when the store cannot be read, so the caller tries again later
   * instead of taking it as done.
   */
  async heightPoints(
    at: HeightCursor,
    limit: number,
  ): Promise<{ projectId: string; points: [string, string][] } | null> {
    if (!this.db) return null;
    return this.db.transaction().execute(async (tx) => {
      await guard(tx);
      let projectId: string | undefined;
      if (at.key !== null && at.project !== null) projectId = at.project;
      else {
        const next = await sql<{ id: string }>`
          SELECT id FROM project.project
          WHERE ${at.project}::uuid IS NULL OR id > ${at.project}::uuid
          ORDER BY id LIMIT 1`.execute(tx);
        projectId = next.rows[0]?.id;
      }
      if (!projectId) return null;
      const rows = await sql<{ key: string; body: Buffer }>`
        SELECT u.key, s.body FROM project.data_use u JOIN geo.shared_data s ON s.id = u.shared_id
        WHERE u.project_id = ${projectId}::uuid AND u.kind = 'height' AND u.key < 'a' AND u.key ~ ${HEIGHT_POINT_KEY}
          ${at.key === null ? sql`` : sql`AND u.key > ${at.key}`}
        ORDER BY u.key
        LIMIT ${limit}`.execute(tx);
      return {
        projectId,
        points: rows.rows.map((r) => [r.key, decodeBody(r.body)] as [string, string]),
      };
    });
  }

  /** Purpose: the GLO-30 byte ranges as a store for the Copernicus client; held for every project. */
  glo30(): RangeStore {
    return {
      get: async (key) => {
        if (!this.db) return undefined;
        try {
          const row = await this.db
            .selectFrom("geo.shared_data")
            .select("body")
            .where("kind", "=", "glo30")
            .where("key", "=", key)
            .orderBy("data_date", "desc")
            .limit(1)
            .executeTakeFirst();
          if (!row) return undefined;
          return row.body.byteLength ? new Uint8Array(row.body) : null;
        } catch {
          return undefined;
        }
      },
      put: async (key, body) => {
        if (!this.db) return;
        try {
          await this.db
            .insertInto("geo.shared_data")
            .values({ kind: "glo30", key, body: body ? Buffer.from(body) : Buffer.alloc(0) })
            .onConflict((oc) => oc.doNothing())
            .execute();
        } catch {
          // Read from the bucket again next time.
        }
      },
    };
  }

  private async point(
    projectId: string,
    kind: ProjectSharedKind,
    ids: [string, string][],
    db: Database | undefined = this.db,
  ): Promise<void> {
    if (!db || ids.length === 0) return;
    for (let i = 0; i < ids.length; i += ARRAY_BATCH) {
      const part = ids.slice(i, i + ARRAY_BATCH);
      await sql`
        INSERT INTO project.data_use (project_id, kind, key, shared_id)
        SELECT ${projectId}::uuid, ${kind}, e.key, e.shared_id
        FROM unnest(${part.map(([k]) => k)}::text[], ${part.map(([, id]) => id)}::bigint[]) AS e (key, shared_id)
        ON CONFLICT (project_id, kind, key) DO UPDATE SET shared_id = excluded.shared_id
        -- A pointer that already points there is left alone: rewriting it cost a row version and its triggers.
        WHERE project.data_use.shared_id <> excluded.shared_id`.execute(db);
    }
  }

  /**
   * Purpose: remove OpenStreetMap and height copies no project uses that are older than the OpenStreetMap reuse
   * time (they are no longer taken by a new project either). At most once an hour, or a minute after a run that
   * left work for later. Only the copies listed in `geo.shared_data_check` (new ones, and ones a project stopped
   * pointing at; db/migrations/0054) are looked at, a batch at a time: reading every copy and pointer each hour took
   * 42 to 46 s on an instance holding 18 million heights (Syria, 22 Dec).
   */
  private async sweep(): Promise<void> {
    if (!this.db || this.sweeping || Date.now() - this.lastSweep < this.sweepEvery) return;
    this.lastSweep = Date.now();
    this.sweeping = true;
    let more = false;
    try {
      const until = Date.now() + SWEEP_BUDGET_MS;
      more = await this.listHeld(until);
      more = (await this.removeUnused(until)) || more;
    } catch {
      // Tried again later.
    } finally {
      this.sweeping = false;
    }
    this.sweepEvery = more ? SWEEP_AGAIN_MS : SWEEP_MS;
  }

  /**
   * Purpose: list the unused copies held before 0054, a range of IDs at a time, until all are listed or `until`.
   * Output: whether some are left. Side effects: inserts into `geo.shared_data_check`; moves `listed_to` on.
   */
  private async listHeld(until: number): Promise<boolean> {
    const db = this.db!;
    for (;;) {
      const left = await db.transaction().execute(async (tx) => {
        await guard(tx);
        // Another API process listing the same range waits for nothing: it leaves the range to this one.
        const at = await sql<{ listed_to: string; list_end: string }>`
          SELECT listed_to, list_end FROM geo.shared_data_sweep FOR UPDATE SKIP LOCKED`.execute(tx);
        const row = at.rows[0];
        if (!row || BigInt(row.listed_to) >= BigInt(row.list_end)) return false;
        const from = BigInt(row.listed_to);
        const end = BigInt(row.list_end);
        const to = from + BigInt(SWEEP_BATCH) < end ? from + BigInt(SWEEP_BATCH) : end;
        await sql`
          INSERT INTO geo.shared_data_check (shared_id, data_date)
          SELECT s.id, s.data_date FROM geo.shared_data s
          WHERE s.id > ${from.toString()}::bigint AND s.id <= ${to.toString()}::bigint
            AND s.kind IN ('osm', 'height')
            AND NOT EXISTS (SELECT 1 FROM project.data_use u WHERE u.shared_id = s.id)`.execute(tx);
        await sql`UPDATE geo.shared_data_sweep SET listed_to = ${to.toString()}::bigint`.execute(tx);
        return to < end;
      });
      if (!left) return false;
      if (Date.now() >= until) return true;
    }
  }

  /**
   * Purpose: look at the listed copies older than the reuse time, a batch at a time until none are left or `until`:
   * remove those no project points at, and take all of them off the list (a copy still in use is listed again when
   * its last pointer goes). Output: whether some are left.
   */
  private async removeUnused(until: number): Promise<boolean> {
    const db = this.db!;
    for (;;) {
      const r = await db.transaction().execute(async (tx) => {
        await guard(tx);
        return sql<{ n: number }>`
        WITH due AS (
          SELECT c.id, c.shared_id FROM geo.shared_data_check c
          WHERE c.data_date < now() - make_interval(days => ${this.osmDays})
          ORDER BY c.data_date
          LIMIT ${SWEEP_BATCH}
          FOR UPDATE SKIP LOCKED
        ), gone AS (
          DELETE FROM geo.shared_data s USING due
          WHERE s.id = due.shared_id AND s.kind IN ('osm', 'height')
            AND NOT EXISTS (SELECT 1 FROM project.data_use u WHERE u.shared_id = s.id)
          RETURNING s.id
        ), done AS (
          DELETE FROM geo.shared_data_check c USING due WHERE c.id = due.id RETURNING 1
        )
        SELECT (SELECT count(*) FROM done)::int AS n`.execute(tx);
      });
      if ((r.rows[0]?.n ?? 0) < SWEEP_BATCH) return false;
      if (Date.now() >= until) return true;
    }
  }
}

/** Longest one clean-up statement may run, s: a batch takes well under a second. */
const SWEEP_STATEMENT_S = 20;

/** The key of a height kept a point at a time: lon,lat to 5 decimals (terrain.service.ts `heightKey`). */
const HEIGHT_POINT_KEY = "^-?[0-9]+\\.[0-9]{5},-?[0-9]+\\.[0-9]{5}$";

/**
 * Where a walk through the heights kept a point at a time is (`heightPoints`): the project, and the last key read in
 * it, or null to start at the next project's first point.
 */
export interface HeightCursor {
  project: string | null;
  key: string | null;
}

/**
 * Purpose: hold a clean-up transaction to a time limit and to lookups through the indexes, a row at a time: a
 * batch reads only the pages of its own copies and pointers, never the whole of geo.shared_data or
 * project.data_use (a hash join reads all of them, as the old sweep did). As in apps/api/src/mslab/contents.ts.
 */
async function guard(tx: Database): Promise<void> {
  await sql`SELECT set_config('statement_timeout', ${`${SWEEP_STATEMENT_S}s`}, true),
                   set_config('enable_hashjoin', 'off', true), set_config('enable_mergejoin', 'off', true)`.execute(
    tx,
  );
}

/** Purpose: `= any($1)` for a list of keys sent as one text array, however many there are. */
function anyOf(keys: readonly string[]) {
  return sql<string>`any(${[...keys]}::text[])`;
}
