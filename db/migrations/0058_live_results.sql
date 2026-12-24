-- 0058: the database also announces each change to a project's saved results (payload k = results), so a page that
-- shows one (noise, walk coverage, benefits, the system test archive) reads a result someone else worked out at once
-- instead of only when it is opened again (apps/web/src/projects/results.ts). Uses project.announce_change from 0049.
-- Nothing here reads or rewrites a table's rows.

CREATE TRIGGER announce_results AFTER INSERT OR UPDATE OR DELETE ON project.result
  FOR EACH ROW EXECUTE FUNCTION project.announce_change('results');
