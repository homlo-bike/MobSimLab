-- 0039: comments placed on the map (product owner 2026-12-09): map pins, OpenStreetMap streets and junctions. A
-- thread's first comment on one of these keeps the point it is at (WGS84 longitude and latitude), so a pin has a
-- place and a street or junction comment still shows where it was after the map data is fetched again or the way
-- is gone from OpenStreetMap; and a label to list it by (the street names).
-- Comments on the drawn objects keep these empty. Types and ids are checked by the API (apps/api/src/comments).

ALTER TABLE collab.comment
  ADD COLUMN lng double precision CHECK (lng BETWEEN -180 AND 180),
  ADD COLUMN lat double precision CHECK (lat BETWEEN -90 AND 90),
  ADD COLUMN object_label text CHECK (length(object_label) BETWEEN 1 AND 200),
  ADD CONSTRAINT comment_point CHECK ((lng IS NULL) = (lat IS NULL)),
  ADD CONSTRAINT comment_reply_point CHECK (parent_id IS NULL OR (lng IS NULL AND object_label IS NULL));
