import { Inject, Injectable, SetMetadata } from "@nestjs/common";
import { sql } from "kysely";
import { DATABASE, type Database } from "../db/database";

export const RATE_LIMIT_KEY = "mobsimlab:rate-limit";

/**
 * Purpose: put a route in the per-IP sign-in bucket (05 §3.5: auth endpoints 10/min by default).
 * The global guard enforces it before the route runs, also on `@Public` routes.
 */
export const AuthRateLimit = (): MethodDecorator => SetMetadata(RATE_LIMIT_KEY, "auth");

/**
 * Purpose: put a POST that only reads (terrain heights, profiles, depths: their inputs are too long for a query
 * string) in its own per-user bucket, of the same size as the write bucket. A national railway asks hundreds of
 * them, and in the write bucket they used it up: edits and browser logs were refused with them (phone crash,
 * 23 Dec 2026: 29 height requests refused in one second after a reload).
 */
export const ReadRateLimit = (): MethodDecorator => SetMetadata(RATE_LIMIT_KEY, "read");

/**
 * Purpose: put a map-data GET (street, walk, rail, building and place tiles, water, basemap and map-layer tiles,
 * place search) in a per-user bucket of its own (security review L2). Reads skip the write limit, so before this
 * one person, or a script with their token, could ask for map data without end. The bucket is large
 * (`MOBSIMLAB_RATE_LIMIT_MAP`, 3,000 a minute by default) so panning and zooming never reach it, and it is kept in
 * the API's memory: a database round trip on every tile would slow the map down.
 */
export const MapRateLimit = (): MethodDecorator & ClassDecorator => SetMetadata(RATE_LIMIT_KEY, "map");

/**
 * Purpose: token buckets held in memory, for limits checked on many requests a second (map tiles). One API process
 * serves the instance, so they hold across its requests; a restart fills them again, which is harmless for reads.
 */
export class MemoryBuckets {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  /**
   * Purpose: take one token from the bucket `key`, which holds `perMinute` tokens and refills continuously.
   * Inputs: the key, its size, and (tests) the time in ms. Output: true if the request may proceed.
   */
  take(key: string, perMinute: number, now = Date.now()): boolean {
    const b = this.buckets.get(key);
    const tokens = b ? Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute) : perMinute;
    if (this.buckets.size > 10_000) this.prune(now, perMinute);
    if (tokens < 1) {
      this.buckets.set(key, { tokens, at: now });
      return false;
    }
    this.buckets.set(key, { tokens: tokens - 1, at: now });
    return true;
  }

  /** Purpose: drop buckets full again (untouched for a minute), so the map does not grow with every user. */
  private prune(now: number, perMinute: number): void {
    for (const [k, b] of this.buckets)
      if (b.tokens + ((now - b.at) / 60_000) * perMinute >= perMinute) this.buckets.delete(k);
  }

  /** Number of buckets held (tests). */
  get size(): number {
    return this.buckets.size;
  }
}

/** Rows untouched for this long are full buckets again and can be dropped. */
const STALE = "10 minutes";

/** Token buckets stored in PostgreSQL, so limits hold across API processes and restarts. */
@Injectable()
export class RateLimitService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Purpose: take one token from the bucket `key`, which holds `perMinute` tokens and refills continuously.
   * Output: true if the request may proceed.
   * Side effects: updates the bucket row; now and then deletes stale rows.
   */
  async take(key: string, perMinute: number): Promise<boolean> {
    const { rows } = await sql<{ ok: boolean }>`
      SELECT iam.take_token(${key}, ${perMinute}::float8, ${perMinute / 60}::float8) AS ok`.execute(this.db);
    if (Math.random() < 0.01) {
      await sql`DELETE FROM iam.rate_limit WHERE updated_at < now() - ${STALE}::interval`.execute(this.db);
    }
    return rows[0]?.ok === true;
  }
}
