-- 0073: which saves were made with an API token (whole-codebase review 2026-12-30, S4).
--
-- `api_token_id`: the API token (iam.api_token) a script saved this version with, or null for a person's or an agent's
-- save. The guard rules for agents' railway saves (apps/api/src/projects/rail-guard.ts) leave these versions out of
-- the cool-down after a person's save. No foreign key: the history outlives the token.

ALTER TABLE project.drawing_version
  ADD COLUMN api_token_id uuid;
