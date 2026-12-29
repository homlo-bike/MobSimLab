-- 0066: a population layer keeps the size of its features (`feature_bytes`, as pg_column_size counts them), measured
-- once when its features are stored. The project's contents measured every ready layer again after each restart:
-- a scan of all of geo.population_feature's rows for the layers, 6.8 s for three layers of the Webtop's 4.6 million
-- rows (29 Dec 2026). Null: not measured yet (layers from before this); the contents measure those once and keep it.
ALTER TABLE geo.population_layer ADD COLUMN feature_bytes bigint CHECK (feature_bytes >= 0);
-- The app runs ANALYZE on the features after an import: the table had never been analysed on the Webtop, and the
-- planner had no statistics for its millions of rows.
GRANT MAINTAIN ON geo.population_feature TO mobsimlab_app;
