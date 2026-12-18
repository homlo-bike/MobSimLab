-- 0049: the database announces each change to a project's simulation runs, imports and population layers
-- (pg_notify on channel msl_live, payload {"p": project id, "k": runs | imports | population}). The API listens and
-- tells the pages that have the project open over their live connection, so they read the change at once instead of
-- asking every 2 to 3 s (apps/api/src/collab/live-changes.ts). The worker writes these rows too, so the database is
-- the one place that sees every change. Nothing here reads or rewrites a table's rows.

CREATE FUNCTION project.announce_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pid uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END;
BEGIN
  PERFORM pg_notify('msl_live', json_build_object('p', pid, 'k', TG_ARGV[0])::text);
  RETURN NULL;
END $$;

CREATE TRIGGER announce_runs AFTER INSERT OR UPDATE OR DELETE ON simulation.run
  FOR EACH ROW EXECUTE FUNCTION project.announce_change('runs');
CREATE TRIGGER announce_imports AFTER INSERT OR UPDATE OR DELETE ON geo.import
  FOR EACH ROW EXECUTE FUNCTION project.announce_change('imports');
CREATE TRIGGER announce_population AFTER INSERT OR UPDATE OR DELETE ON geo.population_layer
  FOR EACH ROW EXECUTE FUNCTION project.announce_change('population');
