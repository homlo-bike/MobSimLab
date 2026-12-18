-- 0048: how long a project keeps its agents chat, and deleting a chat's history (product owner, 2026-12-17).
--
-- `agent_chat_keep_days`: the project's Owners choose how long its chat messages are kept (30, 90, 180 or 365 days),
-- or null to keep them for good (as before). Older messages are deleted for good, in every tab of the project, by
-- the API's hourly upkeep (apps/api/src/agents/chat-retention.ts). The running summaries stay.
-- `agent_chat_cleared_at`: when a chat history of the project was last deleted, so open windows read the chat
-- again from the start.
-- A person deletes their own chat history (their private tabs, and their own All tab while it is not open to
-- everyone); an Owner deletes the All tab of a project that opened it to everyone. Both delete the rows and the
-- summaries of what was deleted.

ALTER TABLE project.project
  ADD COLUMN agent_chat_keep_days integer CHECK (agent_chat_keep_days IN (30, 90, 180, 365)),
  ADD COLUMN agent_chat_cleared_at timestamptz;

CREATE INDEX chat_message_created_idx ON agent.chat_message (project_id, created_at);

GRANT DELETE ON agent.chat_message TO mobsimlab_app;
GRANT DELETE ON agent.chat_summary TO mobsimlab_app;
