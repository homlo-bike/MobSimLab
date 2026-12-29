-- 0068: every read of the OpenStreetMap rows asks for one import in a box, but the location index held the rows of
-- every import together. Where many projects hold the same area (copies, test projects in the bin), a read found
-- every copy's rows in the box and threw the rest away: 97% of them for a Damascus map tile on 29 Dec, 5.2 s cold.
-- The index now holds the import and the location together (btree_gist gives GiST the uuid), so a read visits only
-- its own import's rows. Nothing reads these tables by location without the import, so the old index goes.
-- btree_gist ships with PostgreSQL and is a trusted extension: the database owner (the migrator) may create it.
CREATE EXTENSION IF NOT EXISTS btree_gist;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['osm_way_road', 'osm_way_rail', 'osm_building', 'osm_landuse', 'osm_water', 'osm_pt',
                           'osm_poi', 'osm_barrier', 'osm_place', 'osm_structure'] LOOP
    EXECUTE format('CREATE INDEX %I ON geo.%I USING gist (import_id, geom)', t || '_import_geom_idx', t);
    EXECUTE format('DROP INDEX geo.%I', t || '_geom_idx');
  END LOOP;
END $$;
