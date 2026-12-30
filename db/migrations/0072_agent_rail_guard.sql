-- 0072: guard rules for agents' railway saves (plan B5, product owner, 2026-12-30).
--
-- `agent_rail_guard`: the rules a project's Owners set in Project preferences, checked when an agent saves the
-- railway directly (apps/api/src/projects/rail-guard.ts): tracks agents may not change, how far one save may move a
-- switch, and for how many minutes after a person's railway save agents may not save it. Null: no rule.
-- `{ "protectedTracks": number[], "maxSwitchMoveM": number | null, "cooldownMin": number | null }`

ALTER TABLE project.project
  ADD COLUMN agent_rail_guard jsonb;
