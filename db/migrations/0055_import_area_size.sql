-- 0055: an import's options keep the polygons of the project area it covers (`options.area` on geo.import,
-- `options.polygons` on geo.population_layer), so later reads can tell whether it still covers the area. The
-- 64 KB limit on options was smaller than a valid project area: 48 polygons round Syria (59,737 km², 22 Dec 2026)
-- took about 61 KB of JSON and more as jsonb, so the OpenStreetMap, elevation and population imports for it were
-- refused. A project area holds at most 50 polygons of 2,000 corners (apps/api/src/projects/area-polygons.ts),
-- about 4 MB as jsonb; the limit is now 8 MB, which holds the largest area with room to spare.

ALTER TABLE geo.import DROP CONSTRAINT import_options_check;
ALTER TABLE geo.import ADD CONSTRAINT import_options_check CHECK (pg_column_size(options) < 8388608);

ALTER TABLE geo.population_layer DROP CONSTRAINT population_layer_options_check;
ALTER TABLE geo.population_layer
  ADD CONSTRAINT population_layer_options_check CHECK (pg_column_size(options) < 8388608);
