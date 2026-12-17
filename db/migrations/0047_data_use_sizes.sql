-- 0047: the size and date of each shared copy a project points at, kept on the pointer (project.data_use), so the
-- project's saved data list and an agent's read of the project add them up from the project's own rows instead of
-- joining every copy it used (Syria: about 270,000 terrain heights, 5.3 s on the Webtop, 17 Dec). A shared copy is
-- never changed once stored, so the size and date taken when the pointer is set stay right.
--
-- Also an index of population features by layer, for the size of each population layer (1 s on the Webtop: the
-- only index by layer was for features with a zone).

ALTER TABLE project.data_use
  ADD COLUMN bytes     bigint,
  ADD COLUMN data_date timestamptz;

UPDATE project.data_use u
SET bytes = octet_length(s.body), data_date = s.data_date
FROM geo.shared_data s
WHERE s.id = u.shared_id;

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

CREATE INDEX population_feature_layer_idx ON geo.population_feature (layer_id);
