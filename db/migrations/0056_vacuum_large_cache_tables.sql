-- 0056: let autovacuum clean project.data_use and geo.shared_data while they are still large. With the default
-- scale factor (20 % of the table) autovacuum waits for 3.8 million dead rows in an 18.9 million row project.data_use,
-- so on the Webtop it had never run and 1.86 million dead rows were left (23 Dec). Moving the heights kept a point at
-- a time into their tiles (apps/api/src/terrain/terrain.service.ts, movePoints) deletes millions of rows there:
-- vacuumed a few hundred thousand at a time, the space is used again instead of the tables growing. Settings only:
-- no rows are read.
ALTER TABLE project.data_use SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE geo.shared_data SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE geo.shared_data_check SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
