-- 0036: the agents chat of a project (ADR-0035, product owner 2026-12-09), shown in the message console's Agents
-- tab. `channel_id` null is the shared tab: each person's own chat with all their agent sessions in the project, or,
-- once the project's Owners open it (`project.project.agent_chat_shared`), one chat for every member and all their
-- agents. A connection id is the private chat between a person and that one session, which nobody else reads. An
-- agent's message names the session that wrote it; a message can @-mention people and sessions.

CREATE TABLE agent.chat_message (
  id             bigserial PRIMARY KEY,
  project_id     uuid NOT NULL REFERENCES project.project (id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES iam."user" (id) ON DELETE CASCADE,
  connection_id  uuid REFERENCES agent.connection (id) ON DELETE SET NULL,
  channel_id     uuid REFERENCES agent.connection (id) ON DELETE CASCADE,
  author         text NOT NULL CHECK (author IN ('person', 'agent')),
  agent_name     text CHECK (length(agent_name) BETWEEN 1 AND 200),
  body           text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  -- The people and agent sessions the message @-mentions (directed at them; everyone in the tab still reads it).
  mention_users  uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(mention_users) <= 50),
  mention_agents uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(mention_agents) <= 50),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((author = 'agent') = (agent_name IS NOT NULL))
);
CREATE INDEX chat_message_chat_idx ON agent.chat_message (project_id, user_id, id);
CREATE INDEX chat_message_shared_idx ON agent.chat_message (project_id, id) WHERE channel_id IS NULL;
CREATE INDEX chat_message_connection_idx ON agent.chat_message (connection_id) WHERE connection_id IS NOT NULL;

-- Owners open the shared tab to every member and all their agent sessions in the project.
ALTER TABLE project.project ADD COLUMN agent_chat_shared boolean NOT NULL DEFAULT false;

GRANT SELECT, INSERT ON agent.chat_message TO mobsimlab_app;
GRANT USAGE ON SEQUENCE agent.chat_message_id_seq TO mobsimlab_app;
