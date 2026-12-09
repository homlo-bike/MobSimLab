-- 0038: comment threads with a status, @-mentions, the agent that wrote a comment, and Viewers who may comment
-- (product owner 2026-12-09). A thread's first comment carries its status: open, resolved (dealt with), dismissed
-- (closed without action) or archived (hidden from its object; still listed in the Comments tab). `resolved_at` and
-- `resolved_by` now say when and by whom the status last left open. A comment can @-mention people and agent
-- sessions of the project, like the agents chat (0036), and names the agent session that wrote it for its person.
-- A project's Owners can let its Viewers comment.

ALTER TABLE collab.comment
  ADD COLUMN status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'resolved', 'dismissed', 'archived')),
  ADD COLUMN connection_id uuid REFERENCES agent.connection (id) ON DELETE SET NULL,
  ADD COLUMN agent_name text CHECK (length(agent_name) BETWEEN 1 AND 200),
  ADD COLUMN mention_users uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(mention_users) <= 50),
  ADD COLUMN mention_agents uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(mention_agents) <= 50);

UPDATE collab.comment SET status = 'resolved' WHERE resolved_at IS NOT NULL;

-- Only a thread's first comment has a status other than open.
ALTER TABLE collab.comment ADD CONSTRAINT comment_reply_status CHECK (parent_id IS NULL OR status = 'open');
CREATE INDEX comment_connection_idx ON collab.comment (connection_id) WHERE connection_id IS NOT NULL;

ALTER TABLE project.project ADD COLUMN viewers_comment boolean NOT NULL DEFAULT false;
