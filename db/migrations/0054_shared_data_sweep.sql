-- 0054: the hourly clean-up of geo.shared_data looks only at copies that may have lost their last user. It used to
-- read every OpenStreetMap and height copy older than the reuse time and every pointer to it, each hour: 42 to 46 s
-- of database load on the Webtop (18 million heights, Syria, 22 Dec), though nearly all of them were still in use.
--
-- geo.shared_data_check lists the copies to look at once they are older than the reuse time: each new copy, and
-- each copy a project stopped pointing at. The clean-up removes those nothing points at and takes the rest off the
-- list (apps/api/src/geodata/shared-data.ts). The copies held before this migration are listed by the API, a batch
-- at a time (geo.shared_data_sweep.listed_to), so the migration itself reads no rows.

CREATE TABLE geo.shared_data_check (
  id        bigserial   PRIMARY KEY,
  shared_id bigint      NOT NULL,
  data_date timestamptz NOT NULL
);
CREATE INDEX shared_data_check_date_idx ON geo.shared_data_check (data_date);

-- One row: the copies up to listed_to are listed or were looked at; the API lists those up to list_end.
CREATE TABLE geo.shared_data_sweep (
  one       boolean PRIMARY KEY DEFAULT true CHECK (one),
  listed_to bigint  NOT NULL DEFAULT 0,
  list_end  bigint  NOT NULL
);

-- UPDATE: the clean-up locks the rows it looks at (FOR UPDATE SKIP LOCKED), so two API processes share them out.
GRANT SELECT, INSERT, UPDATE, DELETE ON geo.shared_data_check TO mobsimlab_app;
GRANT USAGE ON SEQUENCE geo.shared_data_check_id_seq TO mobsimlab_app;
GRANT SELECT, UPDATE ON geo.shared_data_sweep TO mobsimlab_app;

-- New OpenStreetMap and height copies are listed (a GLO-30 range is never removed).
CREATE FUNCTION geo.shared_data_list_new() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO geo.shared_data_check (shared_id, data_date)
  SELECT n.id, n.data_date FROM new_rows n WHERE n.kind IN ('osm', 'height');
  RETURN NULL;
END $$;

CREATE TRIGGER shared_data_list_new AFTER INSERT ON geo.shared_data
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION geo.shared_data_list_new();

-- A copy a pointer left (removed, or moved to another copy) is listed again, with the date the pointer carries
-- (0047); only a pointer set before 0047 without one reads its copy. Joins run as index lookups: a project's delete
-- removes up to millions of pointers at once, and a transition table has no row count for the planner, which could
-- otherwise read all of geo.shared_data inside that delete.
CREATE FUNCTION project.data_use_list_left() RETURNS trigger LANGUAGE plpgsql
SET enable_hashjoin = off SET enable_mergejoin = off AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO geo.shared_data_check (shared_id, data_date)
    SELECT o.shared_id, o.data_date FROM old_rows o WHERE o.data_date IS NOT NULL;
    INSERT INTO geo.shared_data_check (shared_id, data_date)
    SELECT s.id, s.data_date
    FROM (SELECT DISTINCT o.shared_id FROM old_rows o WHERE o.data_date IS NULL) l
    JOIN geo.shared_data s ON s.id = l.shared_id;
  ELSE
    INSERT INTO geo.shared_data_check (shared_id, data_date)
    SELECT l.shared_id, l.data_date
    FROM (SELECT o.shared_id, o.data_date FROM old_rows o WHERE o.data_date IS NOT NULL
          EXCEPT SELECT n.shared_id, n.data_date FROM new_rows n) l;
    INSERT INTO geo.shared_data_check (shared_id, data_date)
    SELECT s.id, s.data_date
    FROM (SELECT o.shared_id FROM old_rows o WHERE o.data_date IS NULL
          EXCEPT SELECT n.shared_id FROM new_rows n) l
    JOIN geo.shared_data s ON s.id = l.shared_id;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER data_use_list_left_delete AFTER DELETE ON project.data_use
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION project.data_use_list_left();
CREATE TRIGGER data_use_list_left_update AFTER UPDATE ON project.data_use
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT
  EXECUTE FUNCTION project.data_use_list_left();

-- Read after the trigger is made: creating it waited for every insert under way, and holds off new ones until this
-- commits, so each copy is either up to list_end or listed by the trigger.
-- migration-check: bounded one row; max(id) reads the end of the primary key's index.
INSERT INTO geo.shared_data_sweep (list_end) SELECT coalesce(max(id), 0) FROM geo.shared_data;
