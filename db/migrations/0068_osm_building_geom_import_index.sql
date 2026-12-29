-- 0068: every read of the OpenStreetMap rows asks for one import in a box, but the location index held the rows of
-- every import together. Where many projects hold the same area (copies, test projects in the bin), a read found
-- every copy's rows in the box and read each from the table only to throw it away: 97% of them for a Damascus map
-- tile on 29 Dec, 5.2 s cold. The index now holds the location and the import together (btree_gist gives GiST the
-- uuid), so the other imports' rows are left out inside the index and never read from the table. Nothing reads these
-- tables by location without the import, so the old index goes.
-- Location first: the index then builds about twice as fast as with the import first (16 s against 31 s for 4.3M
-- buildings in 50 copies of one area), which matters because a migration has 105 s in the container. One migration
-- per large table (0068 buildings, 0069 roads, 0070 the rest), so one that finishes is kept if a later one runs out
-- of time.
-- btree_gist ships with PostgreSQL and is a trusted extension: the database owner (the migrator) may create it.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE INDEX osm_building_geom_import_idx ON geo.osm_building USING gist (geom, import_id);
DROP INDEX geo.osm_building_geom_idx;
