-- 0062: the automatic project area. A project's area is either drawn by the planner (area_polygons, as before)
-- or worked out from what is drawn: circles round the stations, stops and depots, bands along the lines
-- (projects/auto-area.ts). The automatic polygons are kept in auto_area_polygons with the distances they were
-- made with; area_changed_at marks a project whose drawing changed since (the area keeper, projects/area-keeper.ts,
-- updates the area a minute after the last change); auto_area_at is when the automatic area was last worked out.
-- Existing projects keep their drawn area.

ALTER TABLE project.project
  ADD COLUMN area_mode text NOT NULL DEFAULT 'drawn' CHECK (area_mode IN ('drawn', 'auto')),
  ADD COLUMN auto_area_polygons jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN area_station_m integer NOT NULL DEFAULT 1000 CHECK (area_station_m BETWEEN 100 AND 10000),
  ADD COLUMN area_line_m integer NOT NULL DEFAULT 500 CHECK (area_line_m BETWEEN 100 AND 5000),
  ADD COLUMN area_changed_at timestamptz,
  ADD COLUMN auto_area_at timestamptz;

-- The keeper looks for marked projects when it starts.
CREATE INDEX project_area_changed ON project.project (area_changed_at) WHERE area_changed_at IS NOT NULL;
