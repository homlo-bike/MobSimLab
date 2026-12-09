-- 0037: API tokens for scripts (docs/api/README.md). Owners and Admins make them under Administration → API
-- tokens. A token acts with the rights of the person who made it, capped by the permissions ticked on it and, unless
-- it reaches all projects, by its own list of projects. It stops working when it expires, is revoked, or its maker
-- is no longer an active Owner or Admin. Only the SHA-256 of the token is stored.

CREATE TABLE iam.api_token (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash    bytea NOT NULL UNIQUE,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  created_by    uuid NOT NULL REFERENCES iam."user" (id),
  permissions   text[] NOT NULL CHECK (cardinality(permissions) BETWEEN 1 AND 20),
  all_projects  boolean NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  revoked_by    uuid REFERENCES iam."user" (id),
  CHECK (expires_at > created_at)
);
CREATE INDEX api_token_live_idx ON iam.api_token (created_at DESC) WHERE revoked_at IS NULL;

-- The projects a token reaches when it does not reach all of them.
CREATE TABLE iam.api_token_project (
  token_id   uuid NOT NULL REFERENCES iam.api_token (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES project.project (id) ON DELETE CASCADE,
  PRIMARY KEY (token_id, project_id)
);
CREATE INDEX api_token_project_project_idx ON iam.api_token_project (project_id);

GRANT SELECT, INSERT, UPDATE ON iam.api_token TO mobsimlab_app;
GRANT SELECT, INSERT, DELETE ON iam.api_token_project TO mobsimlab_app;
