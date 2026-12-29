-- 0064: the zoom-14 map tiles each OpenStreetMap import holds, at their detail, so map data can follow the project
-- area tile by tile (apps/api/src/geodata/area-tiles.ts): an area change fetches only the tiles it adds, and a
-- tile it frees keeps its data for 24 hours (`freed_at`), so an undo costs nothing. A road or railway across tile
-- edges is kept once per import; it goes when no tile the import holds touches it any more. `envelope` is the
-- tile's square in degrees, so finding the rows no held tile touches uses the index.
CREATE TABLE geo.osm_tile (
  import_id uuid NOT NULL REFERENCES geo.import (id) ON DELETE CASCADE,
  x         integer NOT NULL CHECK (x BETWEEN 0 AND 16383),
  y         integer NOT NULL CHECK (y BETWEEN 0 AND 16383),
  detail    text NOT NULL CHECK (detail IN ('full', 'main')),
  freed_at  timestamptz,
  envelope  geometry(Polygon, 4326) NOT NULL,
  PRIMARY KEY (import_id, x, y)
);
CREATE INDEX osm_tile_envelope_idx ON geo.osm_tile USING gist (envelope);
GRANT SELECT, INSERT, UPDATE, DELETE ON geo.osm_tile TO mobsimlab_app;

-- Each object is kept once per import: rows added for new tiles skip the objects the import already holds.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['osm_way_road', 'osm_way_rail', 'osm_building', 'osm_landuse', 'osm_water', 'osm_pt',
                           'osm_poi', 'osm_barrier', 'osm_place', 'osm_structure'] LOOP
    EXECUTE format('CREATE INDEX %I ON geo.%I (import_id, osm_type, osm_id)', t || '_object_idx', t);
    EXECUTE format('DROP INDEX geo.%I', t || '_import_idx');
  END LOOP;
END $$;
