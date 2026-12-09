-- 0035: agent sessions work in the projects their person chose (ADR-0035, product owner 2026-12-09), as a chat in a
-- project does on claude.ai: an agent connection (OAuth consent or personal access token) is a `projects` session,
-- which reaches only the projects listed for it in agent.session_project (one or several, chosen when connecting it,
-- fixed afterwards), or an `account` session, which may only list, create, copy and open project files and reads no
-- project's data. Connections made before this migration are account sessions until the person connects them to
-- projects again. A projects session whose projects are all deleted reaches nothing.

ALTER TABLE agent.connection
  ADD COLUMN session text NOT NULL DEFAULT 'account' CHECK (session IN ('account', 'projects'));

CREATE TABLE agent.session_project (
  connection_id uuid NOT NULL REFERENCES agent.connection (id) ON DELETE CASCADE,
  project_id    uuid NOT NULL REFERENCES project.project (id) ON DELETE CASCADE,
  PRIMARY KEY (connection_id, project_id)
);
CREATE INDEX session_project_project_idx ON agent.session_project (project_id);

GRANT SELECT, INSERT, DELETE ON agent.session_project TO mobsimlab_app;
