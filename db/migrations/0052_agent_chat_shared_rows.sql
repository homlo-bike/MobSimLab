-- 0052: the shared agents chat shows only what was written while it was open to everyone (code review
-- 2026-12-21, H8). Before, opening the All tab to every member showed everything each person had written there
-- with their own agents while it was private.
--
-- `shared`: the message was written in the All tab while the project had it open to everyone. Everyone sees those
-- while it is open; a person always sees their own. False in private chats and in a person's own All tab.

ALTER TABLE agent.chat_message ADD COLUMN shared boolean NOT NULL DEFAULT false;

-- The All tabs open now keep what was written since an Owner last opened them (all of it, when the audit log
-- has no such change). Older messages, written while the tab was private, stay with their writers.
-- migration-check: bounded only the All tabs of projects open to everyone now; the chat started on 9 Dec and allows 20 messages a minute a writer
UPDATE agent.chat_message m SET shared = true
FROM project.project p
WHERE p.id = m.project_id
  AND p.agent_chat_shared
  AND m.channel_id IS NULL
  AND m.created_at >= coalesce(
    (SELECT max(r.at) FROM audit.record r
     WHERE r.project_id = p.id
       AND r.action = 'project.agent_chat_shared_changed'
       AND r.after ->> 'shared' = 'true'),
    '-infinity');

DROP INDEX agent.chat_message_shared_idx;
CREATE INDEX chat_message_shared_idx ON agent.chat_message (project_id, id) WHERE channel_id IS NULL AND shared;
