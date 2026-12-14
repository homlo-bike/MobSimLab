-- 0041: group and team mentions in the agents chat (ADR-0035, product owner 2026-12-10). A message can @-mention
-- everyone in the tab (`all`), every person (`users`), every agent session (`agents`), or the agent sessions of a
-- team (`team:<name>`). Groups are kept as such, not as ids, so a session that joins later is mentioned too. A
-- person gives each of their agent sessions team names in Connected agents.

ALTER TABLE agent.chat_message
  ADD COLUMN mention_groups text[] NOT NULL DEFAULT '{}' CHECK (cardinality(mention_groups) <= 20);

ALTER TABLE agent.connection
  ADD COLUMN teams text[] NOT NULL DEFAULT '{}' CHECK (cardinality(teams) <= 10);
