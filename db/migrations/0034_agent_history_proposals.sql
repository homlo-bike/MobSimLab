-- 0034: what agents changed, with one-click undo, and proposals (ADR-0035, agent extras).
--
-- Every save an agent makes to a saved part of a project (project.drawing) is kept with the document it
-- replaced, so the person who connected the agent can undo it. Saves of one connection in one project with no
-- more than 30 minutes between them form one session, which is undone at once. Kept 30 days.
--
-- A connection, or one project of it, can be set to `propose`: the agent's saves then go to a proposal, one per
-- connection and project while it is open, that the person accepts (saved as their own change) or rejects. The
-- agent reads its own proposal's parts in place of the saved ones, so it can keep working on it.

ALTER TABLE agent.connection DROP CONSTRAINT connection_default_access_check;
ALTER TABLE agent.connection ADD CONSTRAINT connection_default_access_check
  CHECK (default_access IN ('write', 'propose', 'read', 'none'));
ALTER TABLE agent.connection_project DROP CONSTRAINT connection_project_access_check;
ALTER TABLE agent.connection_project ADD CONSTRAINT connection_project_access_check
  CHECK (access IN ('write', 'propose', 'read', 'none'));

CREATE TABLE agent.edit (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  connection_id  uuid NOT NULL REFERENCES agent.connection (id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES iam."user" (id),
  project_id     uuid NOT NULL REFERENCES project.project (id) ON DELETE CASCADE,
  session_id     uuid NOT NULL,
  kind           text NOT NULL,
  tool           text NOT NULL,
  -- The part as it was before the save; both null when the project had never saved it.
  before_version integer,
  before_doc     jsonb,
  after_version  integer NOT NULL,
  at             timestamptz NOT NULL DEFAULT now(),
  undone_at      timestamptz
);
CREATE INDEX edit_connection_idx ON agent.edit (connection_id, at DESC);
CREATE INDEX edit_session_idx ON agent.edit (session_id);
CREATE INDEX edit_project_idx ON agent.edit (project_id);
CREATE INDEX edit_at_idx ON agent.edit (at);

CREATE TABLE agent.proposal (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES agent.connection (id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES iam."user" (id),
  project_id    uuid NOT NULL REFERENCES project.project (id) ON DELETE CASCADE,
  client_name   text NOT NULL,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'rejected')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  decided_at    timestamptz,
  decided_by    uuid REFERENCES iam."user" (id)
);
CREATE UNIQUE INDEX proposal_open_idx ON agent.proposal (connection_id, project_id) WHERE status = 'open';
CREATE INDEX proposal_user_idx ON agent.proposal (user_id, status);
CREATE INDEX proposal_project_idx ON agent.proposal (project_id);

CREATE TABLE agent.proposal_part (
  proposal_id  uuid NOT NULL REFERENCES agent.proposal (id) ON DELETE CASCADE,
  kind         text NOT NULL,
  -- The saved part's version when the agent first changed it in the proposal (null: never saved).
  base_version integer,
  -- The proposal's own version of the part, which the agent passes on as its base version.
  version      integer NOT NULL,
  doc          jsonb NOT NULL CHECK (pg_column_size(doc) < 16777216),
  tools        text[] NOT NULL DEFAULT '{}',
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (proposal_id, kind)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON agent.edit, agent.proposal, agent.proposal_part TO mobsimlab_app;
