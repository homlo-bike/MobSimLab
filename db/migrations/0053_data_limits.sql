-- 0053: limits on map data and uploads that an Owner or Admin changes under Administration → Data limits, without a
-- restart (apps/api/src/config/data-limits.ts). Each key overrides the limit from the environment; a key left out
-- uses the environment's value or the built-in default. The API checks each value against its allowed range.

ALTER TABLE iam.instance
  ADD COLUMN data_limits jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(data_limits) = 'object');
