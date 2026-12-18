-- 0051: the running totals of 0050 without a lock. A project's first count (18 s for Syria on the Webtop, 18 Dec)
-- held a lock that every new pointer of that project waited on, each holding one of the API's few database
-- connections. Now the triggers keep the changes of every project from the start, and the count keeps what was
-- there before apart (base_bytes, base_n, base_date): it reads the pointers and the changes kept so far in one
-- snapshot and keeps their difference, so a change made while it counts is neither missed nor counted twice.
-- A project is counted once base_n is set. project.data_use_total stays small: a row per project and kind.

ALTER TABLE project.data_use_total
  ADD COLUMN base_bytes bigint,
  ADD COLUMN base_n     bigint,
  ADD COLUMN base_date  timestamptz;

-- The projects counted under 0050: their totals already hold everything, so nothing is kept apart.
-- migration-check: bounded project.data_use_total holds a row per project and kind (a few hundred rows).
UPDATE project.data_use_total t SET base_bytes = 0, base_n = 0
FROM project.data_use_counted c WHERE c.project_id = t.project_id;

DROP TABLE project.data_use_counted;

CREATE OR REPLACE FUNCTION project.data_use_count() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    INSERT INTO project.data_use_total AS t (project_id, kind, bytes, n, data_date)
    SELECT r.project_id, r.kind, sum(coalesce(r.bytes, 0)), count(*), max(r.data_date)
    FROM new_rows r
    GROUP BY r.project_id, r.kind
    ORDER BY r.project_id, r.kind
    ON CONFLICT (project_id, kind) DO UPDATE
      SET bytes = t.bytes + EXCLUDED.bytes, n = t.n + EXCLUDED.n,
          data_date = greatest(t.data_date, EXCLUDED.data_date);
  END IF;
  IF TG_OP IN ('DELETE', 'UPDATE') THEN
    INSERT INTO project.data_use_total AS t (project_id, kind, bytes, n)
    SELECT r.project_id, r.kind, -sum(coalesce(r.bytes, octet_length(s.body), 0)), -count(*)
    FROM old_rows r LEFT JOIN geo.shared_data s ON r.bytes IS NULL AND s.id = r.shared_id
    WHERE EXISTS (SELECT 1 FROM project.project p WHERE p.id = r.project_id)
    GROUP BY r.project_id, r.kind
    ORDER BY r.project_id, r.kind
    ON CONFLICT (project_id, kind) DO UPDATE SET bytes = t.bytes + EXCLUDED.bytes, n = t.n + EXCLUDED.n;
  END IF;
  RETURN NULL;
END $$;
