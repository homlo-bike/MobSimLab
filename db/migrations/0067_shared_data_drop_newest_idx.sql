-- 0067: geo.shared_data_newest_idx (kind, key, data_date DESC) repeats the unique index on (kind, key, data_date):
-- Postgres reads a b-tree backwards as well as forwards, so "the newest copy of a key" (ORDER BY data_date DESC
-- LIMIT 1) uses the unique index just as fast. On the Webtop each was 895 MB (29 Dec 2026), and every copy stored
-- wrote both.
DROP INDEX IF EXISTS geo.shared_data_newest_idx;
