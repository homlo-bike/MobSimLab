-- 0050: running totals of the shared copies each project points at (project.data_use), so the project's saved data
-- list and an agent's read of the project read a row per kind instead of adding up a million pointers, and nothing
-- has to fill the sizes of the pointers set before 0047. Filling those a batch at a time (0047, PR 719) read most of
-- geo.shared_data for each batch: 17 million pointers on the Webtop, hours of disk load (18 Dec).
--
-- A project's totals are counted once, from the API, in the background (apps/api/src/mslab/contents.ts); from then
-- on the triggers below keep them, a statement at a time. Nothing here reads or rewrites a table's rows.

CREATE TABLE project.data_use_total (
  project_id uuid        NOT NULL REFERENCES project.project (id) ON DELETE CASCADE,
  kind       text        NOT NULL,
  bytes      bigint      NOT NULL DEFAULT 0,
  n          bigint      NOT NULL DEFAULT 0,
  data_date  timestamptz,
  PRIMARY KEY (project_id, kind)
);

-- The projects whose totals have been counted; until then the triggers leave them alone.
CREATE TABLE project.data_use_counted (
  project_id uuid PRIMARY KEY REFERENCES project.project (id) ON DELETE CASCADE
);

GRANT SELECT, INSERT, UPDATE, DELETE ON project.data_use_total, project.data_use_counted TO mobsimlab_app;

-- Keeps the totals of counted projects: the rows a statement added are added, the rows it removed taken away
-- (a pointer set before 0047 has no size of its own: its copy's is used). Each project's lock is held shared, so
-- the count of a project (an exclusive lock on the same key) never misses or doubles a change.
CREATE FUNCTION project.data_use_count() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM pg_advisory_xact_lock_shared(hashtext('data_use:' || p::text))
    FROM (SELECT DISTINCT project_id AS p FROM new_rows ORDER BY 1) x;
    INSERT INTO project.data_use_total AS t (project_id, kind, bytes, n, data_date)
    SELECT r.project_id, r.kind, sum(coalesce(r.bytes, 0)), count(*), max(r.data_date)
    FROM new_rows r JOIN project.data_use_counted c ON c.project_id = r.project_id
    GROUP BY r.project_id, r.kind
    ON CONFLICT (project_id, kind) DO UPDATE
      SET bytes = t.bytes + EXCLUDED.bytes, n = t.n + EXCLUDED.n,
          data_date = greatest(t.data_date, EXCLUDED.data_date);
  END IF;
  IF TG_OP IN ('DELETE', 'UPDATE') THEN
    PERFORM pg_advisory_xact_lock_shared(hashtext('data_use:' || p::text))
    FROM (SELECT DISTINCT project_id AS p FROM old_rows ORDER BY 1) x;
    UPDATE project.data_use_total t
    SET bytes = greatest(t.bytes - d.bytes, 0), n = greatest(t.n - d.n, 0)
    FROM (SELECT r.project_id, r.kind, sum(coalesce(r.bytes, octet_length(s.body), 0)) AS bytes, count(*) AS n
          FROM old_rows r LEFT JOIN geo.shared_data s ON r.bytes IS NULL AND s.id = r.shared_id
          GROUP BY r.project_id, r.kind) d
    WHERE t.project_id = d.project_id AND t.kind = d.kind;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER data_use_count_insert AFTER INSERT ON project.data_use
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION project.data_use_count();
CREATE TRIGGER data_use_count_update AFTER UPDATE ON project.data_use
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION project.data_use_count();
CREATE TRIGGER data_use_count_delete AFTER DELETE ON project.data_use
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION project.data_use_count();
