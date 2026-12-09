-- 0033: what each agent connection may do (ADR-0035, agent extras): which projects it may use and how, and how much it may
-- run on the background worker a day. The person who connected the agent sets both in Connected agents.
--
-- Access: `default_access` applies to every project without a row in `agent.connection_project`; a row sets one
-- project's access. write: as the person's role allows; read: read only, nothing changed and no runs started;
-- none: the project is hidden from the agent. The person's own role on the project still applies on top.
-- Daily limits: runs started in the last 24 hours, and worker minutes of the runs started in the last 24 hours.
-- Null means no limit of that kind; the limit of runs at once (AGENT_MAX_OPEN_RUNS) applies either way.

ALTER TABLE agent.connection
  ADD COLUMN default_access text NOT NULL DEFAULT 'write' CHECK (default_access IN ('write', 'read', 'none')),
  ADD COLUMN runs_per_day integer CHECK (runs_per_day BETWEEN 0 AND 10000),
  ADD COLUMN compute_minutes_per_day integer CHECK (compute_minutes_per_day BETWEEN 0 AND 100000);

CREATE TABLE agent.connection_project (
  connection_id uuid NOT NULL REFERENCES agent.connection (id) ON DELETE CASCADE,
  project_id    uuid NOT NULL REFERENCES project.project (id) ON DELETE CASCADE,
  access        text NOT NULL CHECK (access IN ('write', 'read', 'none')),
  PRIMARY KEY (connection_id, project_id)
);
CREATE INDEX connection_project_project_idx ON agent.connection_project (project_id);

-- The daily limits count an agent connection's runs of the last 24 hours.
CREATE INDEX run_agent_created ON simulation.run (agent_connection_id, created_at)
  WHERE agent_connection_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON agent.connection_project TO mobsimlab_app;
