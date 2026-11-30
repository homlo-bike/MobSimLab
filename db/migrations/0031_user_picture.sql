-- 0031: the person's profile picture from their sign-in provider (the OIDC `picture` claim, such as Authentik's
-- avatar). The picture itself is kept, so the browser loads it from MobSimLab and never from the provider, and
-- `picture_url` says where it came from so it can be fetched again when the person changes it.

ALTER TABLE iam."user"
  ADD COLUMN picture_url text,
  ADD COLUMN picture bytea,
  ADD COLUMN picture_type text,
  ADD COLUMN picture_hash text,
  ADD COLUMN picture_checked_at timestamptz;
