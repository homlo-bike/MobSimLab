-- 0040: how far each agent session has read the agents chat of a project (ADR-0035, product owner 2026-12-10), so
-- read_chat_messages can give only what is new (`unread`) even after the agent's client lost its own place.
-- The position only moves forward; it is the id of the newest chat message the session was given.

CREATE TABLE agent.chat_read (
  connection_id uuid NOT NULL REFERENCES agent.connection (id) ON DELETE CASCADE,
  project_id    uuid NOT NULL REFERENCES project.project (id) ON DELETE CASCADE,
  last_read_id  bigint NOT NULL,
  read_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (connection_id, project_id)
);
CREATE INDEX chat_read_project_idx ON agent.chat_read (project_id);

GRANT SELECT, INSERT, UPDATE ON agent.chat_read TO mobsimlab_app;
