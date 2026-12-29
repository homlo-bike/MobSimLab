-- 0070: the other OpenStreetMap tables indexed by location and import together, as 0068 does for buildings.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['osm_way_rail', 'osm_landuse', 'osm_water', 'osm_pt', 'osm_poi', 'osm_barrier',
                           'osm_place', 'osm_structure'] LOOP
    EXECUTE format('CREATE INDEX %I ON geo.%I USING gist (geom, import_id)', t || '_geom_import_idx', t);
    EXECUTE format('DROP INDEX geo.%I', t || '_geom_idx');
  END LOOP;
END $$;
