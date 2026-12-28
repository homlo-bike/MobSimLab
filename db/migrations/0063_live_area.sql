-- 0063: the database also announces each change to a project's area (payload k = area): the polygons drawn or
-- worked out, the area mode, and the mark of an automatic area waiting for its update (projects/area-keeper.ts).
-- Pages with the project open then draw the new area at once and say while it is being updated, whichever process
-- made the change (the API or the jobs process). Uses the payload of project.announce_change (0049).

CREATE FUNCTION project.announce_area_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('msl_live', json_build_object('p', NEW.id, 'k', 'area')::text);
  RETURN NULL;
END $$;

CREATE TRIGGER announce_area AFTER UPDATE OF area_mode, area_polygons, auto_area_polygons, area_changed_at
  ON project.project
  FOR EACH ROW
  WHEN (OLD.area_mode IS DISTINCT FROM NEW.area_mode
    OR OLD.area_polygons IS DISTINCT FROM NEW.area_polygons
    OR OLD.auto_area_polygons IS DISTINCT FROM NEW.auto_area_polygons
    OR (OLD.area_changed_at IS NULL) <> (NEW.area_changed_at IS NULL))
  EXECUTE FUNCTION project.announce_area_change();
