-- 0035: each agent session works in one project (ADR-0035, product owner 2026-12-09), as a chat in a project does
-- on claude.ai: an agent connection (OAuth consent or personal access token) is bound to the project the person
-- chose when connecting it, and reaches no other project. A connection without a project is an account session: it
-- may only list, create, copy and open project files, and reads no project's data. Connections made before this
-- migration have no project, so they become account sessions until the person connects them to a project again.

ALTER TABLE agent.connection
  ADD COLUMN project_id uuid REFERENCES project.project (id) ON DELETE CASCADE;
CREATE INDEX connection_bound_project_idx ON agent.connection (project_id) WHERE project_id IS NOT NULL;
