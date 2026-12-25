import { createHash } from "node:crypto";
import { type Kysely, sql } from "kysely";
import type { DB } from "../db/database";

/**
 * A run's street tiles are kept once per distinct set (db/migrations/0061_run_street_tiles.sql): a row of
 * `simulation.street_tiles`, the gzipped JSON list of OSM XML tiles, named by the SHA-256 of those bytes. The run
 * points to it (`tiles_id`); its `network` keeps the rest (`rail`, `road_tiles`, `bikes`). Runs kept before 0061
 * still carry their tiles in `network` (`tiles_gz`, base64) until the jobs process moves them (`moveStreetTiles`).
 */

/** How long a set no run points to is kept, so a run being saved with it can still point to it. */
export const UNUSED_TILES_GRACE_S = 3600;

/** Where a run's street tiles have not been loaded yet: no set to point to and none in its network. */
export const streetsNotLoaded = sql<boolean>`tiles_id IS NULL AND strpos(network, '"tiles_gz"') = 0`;

/**
 * Purpose: keep a gzipped tile set once and give its id. A set kept already is touched (`created_at`), so a
 * cleanup that finds it unused at that moment leaves it for the run about to point to it.
 * Inputs: the database or a transaction; the gzipped JSON list of tiles. Output: the set's id.
 */
export async function keepStreetTiles(db: Kysely<DB>, packed: Buffer): Promise<string> {
  const id = createHash("sha256").update(packed).digest("hex");
  await db
    .insertInto("simulation.street_tiles")
    .values({ id, data: packed })
    .onConflict((oc) => oc.column("id").doUpdateSet({ created_at: sql<Date>`now()` }))
    .execute();
  return id;
}

/**
 * Purpose: a run's network as it carried its tiles before 0061 (`tiles_gz`), for a .mslab file, which keeps each
 * run whole. Inputs: the stored network and the run's tile set (null: none). Output: the network text.
 */
export function withTiles(network: string, tiles: Buffer | null): string {
  if (!tiles) return network;
  const net = JSON.parse(network) as Record<string, unknown>;
  return JSON.stringify({ ...net, tiles_gz: tiles.toString("base64") });
}

/**
 * Purpose: the network of a run read from a .mslab file, with its tiles taken out and kept as a set.
 * Inputs: a transaction; the network text. Output: the network to store and the set's id (null: it had none).
 */
export async function takeTiles(
  db: Kysely<DB>,
  network: string,
): Promise<{ network: string; tilesId: string | null }> {
  if (!network.startsWith("{") || !network.includes('"tiles_gz"')) return { network, tilesId: null };
  let net: Record<string, unknown>;
  try {
    net = JSON.parse(network) as Record<string, unknown>;
  } catch {
    return { network, tilesId: null };
  }
  if (typeof net.tiles_gz !== "string") return { network, tilesId: null };
  const { tiles_gz: packed, ...rest } = net;
  return { network: JSON.stringify(rest), tilesId: await keepStreetTiles(db, Buffer.from(packed, "base64")) };
}

/**
 * Purpose: move the tiles of the runs kept before 0061 out of their networks, one run per transaction, so no long
 * statement holds the table. Once they are moved, a start only reads the networks of runs with no street tiles.
 * Output: how many runs were moved. Side effects: writes `simulation.street_tiles` and the runs' `network`.
 */
export async function moveStreetTiles(db: Kysely<DB>): Promise<number> {
  const candidates = await sql<{ id: string }>`
    SELECT id FROM simulation.run
    WHERE tiles_id IS NULL AND kind IN ('demand', 'road', 'simulation') AND strpos(network, '"tiles_gz"') > 0
    ORDER BY created_at`.execute(db);
  let moved = 0;
  for (const { id } of candidates.rows) {
    const done = await db.transaction().execute(async (tx) => {
      const row = await sql<{ network: string }>`
        SELECT network FROM simulation.run WHERE id = ${id} AND tiles_id IS NULL FOR UPDATE SKIP LOCKED`.execute(
        tx,
      );
      const network = row.rows[0]?.network;
      if (network === undefined) return false;
      const out = await takeTiles(tx, network);
      if (!out.tilesId) return false;
      await tx
        .updateTable("simulation.run")
        .set({ network: out.network, tiles_id: out.tilesId })
        .where("id", "=", id)
        .execute();
      return true;
    });
    if (done) moved += 1;
  }
  return moved;
}

/**
 * Purpose: remove the tile sets no run points to any more (runs deleted, projects deleted), once they are older
 * than {@link UNUSED_TILES_GRACE_S}. Output: how many sets were removed.
 */
export async function dropUnusedStreetTiles(db: Kysely<DB>): Promise<number> {
  const r = await sql`
    DELETE FROM simulation.street_tiles t
    WHERE t.created_at < now() - make_interval(secs => ${UNUSED_TILES_GRACE_S})
      AND NOT EXISTS (SELECT 1 FROM simulation.run r WHERE r.tiles_id = t.id)`.execute(db);
  return Number(r.numAffectedRows ?? 0);
}
