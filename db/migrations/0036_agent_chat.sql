-- 0036: a chat between a person and their AI agents in a project (ADR-0035, product owner 2026-12-09), shown in the
-- message console's Agents tab. Each person has their own chat per project: their agent sessions of that project
-- read and write it, nobody else (not the project's other members, not their agents). An agent's message names
-- the session that wrote it.

CREATE TABLE agent.chat_message (
  id            bigserial PRIMARY KEY,
  project_id    uuid NOT NULL REFERENCES project.project (id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES iam."user" (id) ON DELETE CASCADE,
  connection_id uuid REFERENCES agent.connection (id) ON DELETE SET NULL,
  author        text NOT NULL CHECK (author IN ('person', 'agent')),
  agent_name    text CHECK (length(agent_name) BETWEEN 1 AND 200),
  body          text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((author = 'agent') = (agent_name IS NOT NULL))
);
CREATE INDEX chat_message_chat_idx ON agent.chat_message (project_id, user_id, id);
CREATE INDEX chat_message_connection_idx ON agent.chat_message (connection_id) WHERE connection_id IS NOT NULL;

GRANT SELECT, INSERT ON agent.chat_message TO mobsimlab_app;
GRANT USAGE ON SEQUENCE agent.chat_message_id_seq TO mobsimlab_app;
