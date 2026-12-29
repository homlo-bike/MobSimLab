-- 0069: the road lines indexed by location and import together, as 0068 does for buildings.
CREATE INDEX osm_way_road_geom_import_idx ON geo.osm_way_road USING gist (geom, import_id);
DROP INDEX geo.osm_way_road_geom_idx;
