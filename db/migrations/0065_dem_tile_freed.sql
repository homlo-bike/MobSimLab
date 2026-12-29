-- 0065: elevation tiles follow the project area too (apps/api/src/geodata/dem-follow.ts): a tile the area no longer
-- touches keeps its heights for 24 hours (`freed_at`), so an undo fetches nothing again; then it goes.
ALTER TABLE geo.dem_tile ADD COLUMN freed_at timestamptz;
GRANT UPDATE ON geo.dem_tile TO mobsimlab_app;
