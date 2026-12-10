-- 0042: a running summary of the agents chat's shared tab (ADR-0035, product owner 2026-12-10), like a long chat
-- compacted on claude.ai: a short text that stands for the messages up to `through_id`, so an agent reads it and
-- only the messages after it. An agent writes it with set_chat_summary; people read and edit it as a pinned card.
-- `scope` is 'project' for the chat the project opened to everyone, else the person's own shared tab (their id).
-- Each agent session also has its own summary ('agent:' and its id): what was meant for it (its person's
-- messages, mentions of it by name, group or team, its private tab and its own), which it writes for itself and
-- which only it and its person see (product owner, 2026-12-10).
-- No message is deleted; the older ones stay readable.

CREATE TABLE agent.chat_summary (
  project_id    uuid NOT NULL REFERENCES project.project (id) ON DELETE CASCADE,
  scope         text NOT NULL CHECK (scope = 'project' OR scope ~ '^(agent:)?[0-9a-f-]{36}$'),
  body          text NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
  through_id    bigint NOT NULL,
  user_id       uuid REFERENCES iam."user" (id) ON DELETE SET NULL,
  connection_id uuid REFERENCES agent.connection (id) ON DELETE SET NULL,
  agent_name    text CHECK (length(agent_name) BETWEEN 1 AND 200),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, scope)
);

GRANT SELECT, INSERT, UPDATE ON agent.chat_summary TO mobsimlab_app;
