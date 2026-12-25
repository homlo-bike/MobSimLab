-- 0061: a run's street tiles are kept once per distinct set, not copied into every run. Up to now each demand, road
-- and simulation run carried its own copy in `network` (`tiles_gz`: base64 of gzipped JSON of the OSM XML tiles),
-- 90 % of the column: 7.4 MB of a Damascus simulation's 8.3 MB, the same streets again in every run of the
-- project, and already gzipped, so Postgres could not compress the column either. Now the gzipped tiles are a row
-- of `simulation.street_tiles`, named by the SHA-256 of their bytes, and a run points to it (`tiles_id`). A run,
-- its resume and its run again still use exactly the streets it loaded; runs with the same streets share the row.
-- The jobs process moves the tiles of the runs kept so far over, one run at a time (`RunsService.moveStreetTiles`;
-- a migration that rewrote every run at once could run for a long time, as 0047 did), and removes a row once no
-- run points to it (`dropUnusedStreetTiles`). A .mslab file still carries each run's tiles in its network.

CREATE TABLE simulation.street_tiles (
  id         text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{64}$'),
  -- gzip of the JSON list of OSM XML tiles, as `tiles_gz` held it before base64.
  data       bytea NOT NULL CHECK (octet_length(data) <= 67108864),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE simulation.run ADD COLUMN tiles_id text REFERENCES simulation.street_tiles (id);
CREATE INDEX run_tiles_id ON simulation.run (tiles_id) WHERE tiles_id IS NOT NULL;

GRANT SELECT, INSERT, DELETE, UPDATE (created_at) ON simulation.street_tiles TO mobsimlab_app;
GRANT SELECT ON simulation.street_tiles TO mobsimlab_worker;
GRANT SELECT (tiles_id) ON simulation.run TO mobsimlab_worker;
