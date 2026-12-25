import { Inject, Injectable, Logger } from "@nestjs/common";
import { sql } from "kysely";
import { projectChain } from "../audit/audit.service";
import { DATABASE, type Database } from "../db/database";
import { VALUE_CHANGED, VALUE_OBJECT, VALUE_REASON } from "../projects/value-history";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";
import { factGroup } from "./fetched";
import { inBackground } from "../logging/activity";

/** How long a project's measured contents serve later reads, ms. */
const CONTENTS_KEEP_MS = 30_000;
/** Projects whose measured contents are kept at most. */
const CONTENTS_KEPT = 200;
/** The kinds of shared copies a project points at (project.data_use). */
const SHARED_KINDS = ["osm", "height"] as const;
/** How long a request waits for a project's first count of its shared data, ms. */
const COUNT_WAIT_MS = 2_000;
/** Time limit of one count, s: a project's million pointers take a few seconds. */
const COUNT_LIMIT_S = 120;
/** How long a project whose count failed waits before it is tried again, ms. */
const COUNT_RETRY_MS = 60 * 60_000;
/** Population layer sizes kept in memory before the list is started again. */
const LAYER_SIZES_KEPT = 5_000;

/**
 * The kinds of data a project holds, as Project preferences → Saved project files lists them. `design` (what the
 * planner drew and set) is always saved; the others have a switch. `uploads` are the planner's own OpenStreetMap,
 * elevation and population files.
 */
export const SAVED_DATA_IDS = [
  "design",
  "vehicles",
  "processed",
  "runs",
  "comments",
  "history",
  "osm",
  "liveTiles",
  "elevation",
  "population",
  "uploads",
  "facts",
  "economy",
  "otherFetched",
  "viewerMap",
] as const;
export type SavedDataId = (typeof SAVED_DATA_IDS)[number];

/** One kind of data the project holds: how large it is, where it came from and when it was fetched or made. */
export interface SavedDataRow {
  id: SavedDataId;
  /** Bytes the project holds of it (before the file's compression); 0 when it holds none. */
  bytes: number;
  /** How many items: drawings, results, runs, comments, changes, tiles, layers, facts. */
  items: number;
  /** When it was last fetched or worked out, ISO time; null when the project holds none. */
  at: string | null;
  /** Where it came from: the services' names, or empty for what the planner made. */
  sources: string[];
}

const FACT_SOURCES: Record<string, string> = {
  "country-at/": "country-coder borders; OpenStreetMap",
  "holidays/": "Nager.Date",
  "climate/": "Open-Meteo",
  "area-countries": "country-coder borders; OpenStreetMap",
  economy: "World Bank",
  "benefit-indicators/": "World Bank",
  "osm-areas/": "OpenStreetMap",
  "gbfs/": "GBFS feed",
  "depth/": "GEBCO",
};

const POPULATION_SOURCES: Record<string, string> = { worldpop: "WorldPop", ghsl: "GHSL" };
const OSM_SOURCES: Record<string, string> = {
  overpass: "OpenStreetMap (Overpass)",
  geofabrik: "OpenStreetMap (Geofabrik)",
};
const DEM_SOURCES: Record<string, string> = { copernicus: "Copernicus GLO-30" };

const iso = (d: Date | string | null | undefined): string | null =>
  d ? (d instanceof Date ? d : new Date(d)).toISOString() : null;
const later = (a: string | null, b: string | null): string | null => (!a ? b : !b ? a : a > b ? a : b);
const num = (x: unknown): number => (typeof x === "number" ? x : Number(x ?? 0)) || 0;

/**
 * What a project holds of each kind of data a `.mslab` file can carry: size, count, date and source, for
 * Project preferences → Saved project files.
 */
@Injectable()
export class MslabContentsService {
  /** Counts of shared copies under way, by project (countShared), and the last one queued. */
  private readonly counting = new Map<string, Promise<void>>();
  private countQueue: Promise<void> = Promise.resolve();
  /** The contents measured last, by project (contents). */
  private readonly measured = new Map<string, { at: number; rows: Promise<SavedDataRow[]> }>();
  /** When a project's count last failed, ms since 1970. */
  private readonly countFailed = new Map<string, number>();
  private readonly log = new Logger("MslabContents");
  /** Bytes of each population layer measured, by layer id and update time (populationSizes). */
  private readonly layerBytes = new Map<string, number>();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
  ) {}

  /**
   * Purpose: the size, count, date and source of each kind of data the project holds.
   * Inputs: the caller (must be able to read the project), the project id, and `fresh` (measure again). Output: one row per `SAVED_DATA_IDS`
   * entry, in that order. Side effects: counts the shared copies the first time (countShared).
   */
  async contents(actor: ProjectActor, id: string, fresh = false): Promise<SavedDataRow[]> {
    await this.projects.get(actor, id);
    // Agents read a project every few seconds and every read lists its contents: one measure serves them all for
    // CONTENTS_KEEP_MS, and reads at the same time share it. A person opening the list (`fresh`) measures again.
    const now = Date.now();
    let hit = this.measured.get(id);
    if (fresh || !hit || now - hit.at > CONTENTS_KEEP_MS) {
      const p = this.measure(id);
      hit = { at: now, rows: p };
      this.measured.set(id, hit);
      p.catch(() => this.measured.delete(id));
      if (this.measured.size > CONTENTS_KEPT) this.measured.delete(this.measured.keys().next().value!);
    }
    return structuredClone(await hit.rows);
  }

  /** Purpose: `contents` measured now, without the access check. */
  private async measure(id: string): Promise<SavedDataRow[]> {
    const rows = new Map<SavedDataId, SavedDataRow>(
      SAVED_DATA_IDS.map((k) => [k, { id: k, bytes: 0, items: 0, at: null, sources: [] }]),
    );
    const add = (k: SavedDataId, bytes: number, items: number, at: string | null, source?: string) => {
      const r = rows.get(k)!;
      r.bytes += bytes;
      r.items += items;
      r.at = later(r.at, at);
      if (source && !r.sources.includes(source)) r.sources.push(source);
    };

    const drawings = await sql<{ kind: string; bytes: string; at: Date }>`
      SELECT kind, octet_length(doc::text) AS bytes, updated_at AS at
      FROM project.drawing WHERE project_id = ${id}`.execute(this.db);
    for (const d of drawings.rows)
      add(d.kind === "fleet" ? "vehicles" : "design", num(d.bytes), 1, iso(d.at));

    const results = await sql<{ bytes: string; n: string; at: Date | null }>`
      SELECT coalesce(sum(octet_length(body)), 0) AS bytes, count(*) AS n, max(computed_at) AS at
      FROM project.result WHERE project_id = ${id}`.execute(this.db);
    for (const r of results.rows) add("processed", num(r.bytes), num(r.n), iso(r.at));

    const runs = await sql<{ bytes: string; n: string; at: Date | null }>`
      SELECT coalesce(sum(octet_length(r.network) + octet_length(r.lines)
               + coalesce(octet_length(r.result::text), 0)
               + coalesce((SELECT octet_length(p.data) FROM simulation.run_replay p WHERE p.run_id = r.id), 0)
               + coalesce((SELECT sum(octet_length(f.content)) FROM simulation.run_file f WHERE f.run_id = r.id), 0)
               -- A file carries each run's street tiles in its network, base64 (street-tiles.ts).
               + coalesce((SELECT octet_length(t.data) * 4 / 3 FROM simulation.street_tiles t WHERE t.id = r.tiles_id), 0)
             ), 0) AS bytes,
             count(*) AS n, max(r.finished_at) AS at
      FROM simulation.run r
      WHERE r.project_id = ${id} AND r.finished_at IS NOT NULL`.execute(this.db);
    for (const r of runs.rows) add("runs", num(r.bytes), num(r.n), iso(r.at));

    const comments = await sql<{ bytes: string; n: string; at: Date | null }>`
      SELECT coalesce(sum(octet_length(body)), 0) AS bytes, count(*) AS n,
             max(greatest(created_at, edited_at, resolved_at)) AS at
      FROM collab.comment WHERE project_id = ${id}`.execute(this.db);
    for (const r of comments.rows) add("comments", num(r.bytes), num(r.n), iso(r.at));

    const history = await sql<{ bytes: string; n: string; at: Date | null }>`
      SELECT coalesce(sum(coalesce(octet_length(before::text), 0) + coalesce(octet_length(after::text), 0)
               + coalesce(octet_length(reason), 0)), 0) AS bytes,
             count(*) AS n, max(at) AS at
      FROM audit.record
      WHERE chain = ${projectChain(id)} AND object_type = ${VALUE_OBJECT}
        AND action IN (${VALUE_CHANGED}, ${VALUE_REASON})`.execute(this.db);
    for (const r of history.rows) add("history", num(r.bytes), num(r.n), iso(r.at));
    // The history the project was opened with from a file.
    const opened = await sql<{ bytes: string; n: string; at: Date | null }>`
      SELECT coalesce(sum(coalesce(octet_length(before::text), 0) + coalesce(octet_length(after::text), 0)
               + coalesce(octet_length(reason), 0)), 0) AS bytes,
             count(*) AS n, max(at) AS at
      FROM project.file_value_history WHERE project_id = ${id}`.execute(this.db);
    for (const r of opened.rows) add("history", num(r.bytes), num(r.n), iso(r.at));

    // The latest finished import of each kind: the OpenStreetMap extract on disk, the elevation tiles.
    const imports = await sql<{ id: string; kind: string; method: string; stats: unknown; at: Date | null }>`
      SELECT DISTINCT ON (kind) id, kind, method, stats, finished_at AS at
      FROM geo.import WHERE project_id = ${id} AND status = 'done'
      ORDER BY kind, finished_at DESC`.execute(this.db);
    for (const i of imports.rows) {
      if (i.kind === "osm") {
        const s = (i.stats ?? {}) as { extractBytes?: unknown };
        if (i.method === "upload") add("uploads", num(s.extractBytes), 1, iso(i.at));
        else add("osm", num(s.extractBytes), 1, iso(i.at), OSM_SOURCES[i.method] ?? "OpenStreetMap");
      }
    }
    const dem = await sql<{ method: string; bytes: string; n: string; at: Date | null }>`
      SELECT i.method, sum(octet_length(t.data)) AS bytes, count(*) AS n, max(i.finished_at) AS at
      FROM geo.dem_tile t JOIN geo.import i ON i.id = t.import_id
      WHERE t.project_id = ${id}
      GROUP BY i.method`.execute(this.db);
    for (const r of dem.rows)
      if (r.method === "geotiff") add("uploads", num(r.bytes), num(r.n), iso(r.at));
      else add("elevation", num(r.bytes), num(r.n), iso(r.at), DEM_SOURCES[r.method] ?? "Copernicus GLO-30");

    // Street tiles and heights the tools fetched live, held once for the instance: the project's running totals
    // (0050), counted once and then kept by the database, instead of adding up every pointer.
    const shared = await this.sharedTotals(id);
    for (const r of shared)
      add(
        r.kind === "osm" ? "liveTiles" : "elevation",
        num(r.bytes),
        num(r.n),
        iso(r.at),
        r.kind === "osm" ? "OpenStreetMap" : "Copernicus GLO-30",
      );

    const population = await this.populationSizes(id);
    for (const r of population)
      if (r.source === "upload") add("uploads", num(r.bytes), num(r.n), iso(r.at));
      else add("population", num(r.bytes), num(r.n), iso(r.at), POPULATION_SOURCES[r.source] ?? r.source);

    const facts = await sql<{ key: string; bytes: string; at: Date }>`
      SELECT key, octet_length(body) AS bytes, fetched_at AS at
      FROM project.data_cache WHERE project_id = ${id} AND kind = 'facts'`.execute(this.db);
    for (const f of facts.rows) {
      const prefix = Object.keys(FACT_SOURCES).find((p) => f.key.startsWith(p));
      add(factGroup(f.key), num(f.bytes), 1, iso(f.at), prefix ? FACT_SOURCES[prefix] : undefined);
    }

    return SAVED_DATA_IDS.map((k) => rows.get(k)!);
  }

  /**
   * Purpose: the project's totals of shared copies, by kind (osm: street tiles, height: terrain heights). Output:
   * none while the totals are not counted yet: the first ask starts the count in the background and waits for it
   * COUNT_WAIT_MS at most, so a request never waits long for it.
   */
  private async sharedTotals(
    id: string,
  ): Promise<{ kind: string; bytes: string; n: string; at: Date | null }[]> {
    const counted = await sql`
      SELECT 1 FROM project.data_use_total WHERE project_id = ${id} AND base_n IS NOT NULL LIMIT 1`.execute(
      this.db,
    );
    if (!counted.rows.length) {
      const count = this.countShared(id);
      if (!count) return [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waited = await Promise.race([
        count.then(() => true),
        new Promise<false>((ok) => (timer = setTimeout(() => ok(false), COUNT_WAIT_MS))),
      ]);
      clearTimeout(timer);
      if (!waited) return [];
    }
    const totals = await sql<{ kind: string; bytes: string; n: string; at: Date | null }>`
      SELECT kind, bytes + coalesce(base_bytes, 0) AS bytes, n + coalesce(base_n, 0) AS n,
             greatest(data_date, base_date) AS at
      FROM project.data_use_total WHERE project_id = ${id} AND n + coalesce(base_n, 0) > 0`.execute(this.db);
    return totals.rows;
  }

  /**
   * Purpose: count a project's shared copies once (0050); the database keeps the totals from then on. Off the
   * request path; one count per project, and one at a time for the instance, so many projects opened at once do
   * not load the disk together. A count that failed (or ran past COUNT_LIMIT_S) is not tried again for that
   * project for COUNT_RETRY_MS, so it never runs in a loop. Output: the count under way, or null while it may not
   * be tried. Side effects: writes the counted part of project.data_use_total (0051); nothing waits for it.
   */
  private countShared(id: string): Promise<void> | null {
    let p = this.counting.get(id);
    if (p) return p;
    const failed = this.countFailed.get(id);
    if (failed !== undefined && Date.now() - failed < COUNT_RETRY_MS) return null;
    p = this.countQueue
      .then(() => inBackground(`shared data count ${id}`, () => this.countNow(id)))
      .then(
        () => void this.countFailed.delete(id),
        (e: unknown) => {
          this.countFailed.set(id, Date.now());
          this.log.warn(`counting the shared data of project ${id} failed: ${(e as Error).message}`);
        },
      )
      .finally(() => this.counting.delete(id));
    this.countQueue = p;
    this.counting.set(id, p);
    return p;
  }

  private async countNow(id: string): Promise<void> {
    const started = Date.now();
    type Sums = { kind: string; bytes: string; n: string; at: Date | null };
    // The pointers and the changes the triggers kept, read in one snapshot: what the pointers hold beyond those
    // changes is what was there before the triggers (0051). Nothing waits for the count.
    const { held, kept } = await this.db
      .transaction()
      .setIsolationLevel("repeatable read")
      .execute(async (tx) => {
        // A time limit, and one pointer at a time through the copies' key: only the pages of this project's copies
        // are read, never the whole of geo.shared_data (a hash join reads all of it, 2.7 GB on the Webtop).
        await sql`SELECT set_config('statement_timeout', ${`${COUNT_LIMIT_S}s`}, true),
                         set_config('enable_hashjoin', 'off', true), set_config('enable_mergejoin', 'off', true)`.execute(
          tx,
        );
        const held = await sql<Sums>`
          SELECT u.kind, sum(coalesce(u.bytes, octet_length(s.body), 0)) AS bytes, count(*) AS n,
                 max(coalesce(u.data_date, s.data_date)) AS at
          FROM project.data_use u LEFT JOIN geo.shared_data s ON u.bytes IS NULL AND s.id = u.shared_id
          WHERE u.project_id = ${id}
          GROUP BY u.kind`.execute(tx);
        const kept = await sql<Sums>`
          SELECT kind, bytes, n, data_date AS at FROM project.data_use_total WHERE project_id = ${id}`.execute(
          tx,
        );
        return { held: held.rows, kept: kept.rows };
      });
    for (const kind of SHARED_KINDS) {
      const h = held.find((r) => r.kind === kind);
      const k = kept.find((r) => r.kind === kind);
      await sql`
        INSERT INTO project.data_use_total (project_id, kind, base_bytes, base_n, base_date)
        VALUES (${id}, ${kind}, ${num(h?.bytes) - num(k?.bytes)}, ${num(h?.n) - num(k?.n)}, ${h?.at ?? null})
        ON CONFLICT (project_id, kind) DO UPDATE
          SET base_bytes = EXCLUDED.base_bytes, base_n = EXCLUDED.base_n, base_date = EXCLUDED.base_date`.execute(
        this.db,
      );
    }
    this.log.log(`counted the shared data of project ${id} in ${Date.now() - started} ms`);
  }

  /**
   * Purpose: the size of the project's ready population layers, by source. A layer's features do not change once
   * it is ready (a new import makes it again, with a new updated_at), so each layer is measured once per process.
   */
  private async populationSizes(
    id: string,
  ): Promise<{ source: string; bytes: number; n: number; at: Date | null }[]> {
    const layers = await sql<{ id: string; source: string; at: Date }>`
      SELECT id, source, updated_at AS at FROM geo.population_layer
      WHERE project_id = ${id} AND status = 'ready'`.execute(this.db);
    const keyOf = (l: { id: string; at: Date }) => `${l.id}@${new Date(l.at).getTime()}`;
    const missing = layers.rows.filter((l) => !this.layerBytes.has(keyOf(l)));
    if (missing.length) {
      const sizes = await sql<{ layer_id: string; bytes: string }>`
        SELECT layer_id, sum(pg_column_size(geom) + 16) AS bytes FROM geo.population_feature
        WHERE layer_id = any(${missing.map((l) => l.id)}::uuid[])
        GROUP BY layer_id`.execute(this.db);
      if (this.layerBytes.size > LAYER_SIZES_KEPT) this.layerBytes.clear();
      for (const l of missing)
        this.layerBytes.set(keyOf(l), num(sizes.rows.find((r) => r.layer_id === l.id)?.bytes ?? 0));
    }
    const out = new Map<string, { source: string; bytes: number; n: number; at: Date | null }>();
    for (const l of layers.rows) {
      const o = out.get(l.source) ?? { source: l.source, bytes: 0, n: 0, at: null };
      o.bytes += this.layerBytes.get(keyOf(l)) ?? 0;
      o.n += 1;
      if (!o.at || l.at > o.at) o.at = l.at;
      out.set(l.source, o);
    }
    return [...out.values()];
  }
}
