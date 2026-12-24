-- 0059: the database announces each change that can end a session or change who it signs in as (pg_notify on
-- channel msl_auth, payload: the user's id). The API keeps sessions it has checked in memory for a short while, so
-- not every request reads iam.session, and forgets a user's at once on this announcement, whoever made the change
-- (the API, the admin command line or SQL). While the API is not listening it keeps none
-- (apps/api/src/auth/session.service.ts). Nothing here reads or rewrites a table's rows.

CREATE FUNCTION iam.announce_auth_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
BEGIN
  PERFORM pg_notify('msl_auth', r ->> TG_ARGV[0]);
  RETURN NULL;
END $$;

-- A session ended or removed; the touch that moves its idle expiry forward sets neither column.
CREATE TRIGGER announce_session_end AFTER UPDATE OF revoked_at, absolute_expires_at OR DELETE ON iam.session
  FOR EACH ROW EXECUTE FUNCTION iam.announce_auth_change('user_id');
-- A user deleted, made inactive, or given another role, address or name.
CREATE TRIGGER announce_user_change
  AFTER UPDATE OF status, instance_role, email, display_name OR DELETE ON iam."user"
  FOR EACH ROW EXECUTE FUNCTION iam.announce_auth_change('id');
-- Emptied at once (TRUNCATE fires no row trigger): every kept session is forgotten (payload *).
CREATE FUNCTION iam.announce_auth_reset() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('msl_auth', '*');
  RETURN NULL;
END $$;
CREATE TRIGGER announce_session_reset AFTER TRUNCATE ON iam.session
  FOR EACH STATEMENT EXECUTE FUNCTION iam.announce_auth_reset();
CREATE TRIGGER announce_user_reset AFTER TRUNCATE ON iam."user"
  FOR EACH STATEMENT EXECUTE FUNCTION iam.announce_auth_reset();
