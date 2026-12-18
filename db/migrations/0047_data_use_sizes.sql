-- 0047: the size and date of each shared copy a project points at, kept on the pointer (project.data_use), so the
-- project's saved data list and an agent's read of the project add them up from the project's own rows instead of
-- joining every copy it used (Syria: about 270,000 terrain heights, 5.3 s on the Webtop, 17 Dec). A shared copy is
-- never changed once stored, so the size and date taken when the pointer is set stay right.
--
-- The columns start empty for the pointers set before: the API fills them a project at a time, in small batches
-- (apps/api/src/mslab/contents.ts). Filling every pointer here, in one statement, ran for hours on a large instance
-- and held up every start (18 Dec). Nothing here reads or rewrites a table's rows, so it takes a moment however
-- large the instance.

ALTER TABLE project.data_use
  ADD COLUMN bytes     bigint,
  ADD COLUMN data_date timestamptz;

-- Set by the database, so every tool that points at a copy (live tools, an opened .mslab file) keeps them.
CREATE FUNCTION project.data_use_size() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT octet_length(s.body), s.data_date INTO NEW.bytes, NEW.data_date
  FROM geo.shared_data s WHERE s.id = NEW.shared_id;
  RETURN NEW;
END $$;

CREATE TRIGGER data_use_size
  BEFORE INSERT OR UPDATE OF shared_id ON project.data_use
  FOR EACH ROW EXECUTE FUNCTION project.data_use_size();
