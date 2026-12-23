-- 0057: a new comment can carry the key of the draft it was sent from, so sending that draft again gives back the
-- comment already saved. On 23 Dec 2026 a phone on a slow link gave up on a map pin after 21 s although the server
-- had saved it; the pin sent again from the same card was saved a second time. The key is one draft's, so the same
-- words sent on purpose from another draft are a new comment. Only new rows get a key; none are read here.
ALTER TABLE collab.comment ADD COLUMN request_key uuid;
CREATE UNIQUE INDEX comment_request_key_idx ON collab.comment (project_id, author_id, request_key)
  WHERE request_key IS NOT NULL;
