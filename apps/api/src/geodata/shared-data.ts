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
        for (const r of rows) out.set(r.key, r.body.toString("utf8"));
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
        for (const r of rows) out.set(r.key, r.body.toString("utf8"));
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
          SELECT ${kind}, e.key, convert_to(e.body, 'UTF8')
          FROM unnest(${part.map(([k]) => k)}::text[], ${part.map(([, b]) => b)}::text[]) AS e (key, body)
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
          ...new Map(update(new Map(before.map((r) => [r.key, r.body.toString("utf8")])))).entries(),
        ];
        for (let i = 0; i < entries.length; i += ARRAY_BATCH) {
          const part = entries.slice(i, i + ARRAY_BATCH);
          const rows = await sql<{ id: string; key: string }>`
            INSERT INTO geo.shared_data (kind, key, body)
            SELECT ${kind}, ${own} || e.key, convert_to(e.body, 'UTF8')
            FROM unnest(${part.map(([k]) => k)}::text[], ${part.map(([, b]) => b)}::text[]) AS e (key, body)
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
        ON CONFLICT (project_id, kind, key) DO UPDATE SET shared_id = excluded.shared_id`.execute(db);
    }
  }

  /**
   * Purpose: remove OpenStreetMap and height copies no project uses that are older than the OpenStreetMap reuse
   * time (they are no longer taken by a new project either). At most once an hour.
   */
  private async sweep(): Promise<void> {
    if (!this.db || Date.now() - this.lastSweep < SWEEP_MS) return;
    this.lastSweep = Date.now();
    try {
      await sql`
        DELETE FROM geo.shared_data s
        WHERE s.kind IN ('osm', 'height')
          AND s.data_date < now() - make_interval(days => ${this.osmDays})
          AND NOT EXISTS (SELECT 1 FROM project.data_use u WHERE u.shared_id = s.id)`.execute(this.db);
    } catch {
      // Tried again later.
    }
  }
}

/** Purpose: `= any($1)` for a list of keys sent as one text array, however many there are. */
function anyOf(keys: readonly string[]) {
  return sql<string>`any(${[...keys]}::text[])`;
}
