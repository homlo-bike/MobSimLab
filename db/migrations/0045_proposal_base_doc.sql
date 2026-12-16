-- 0045: the part an agent's proposal started from, so accepting a proposal built on an older version of a part
-- than the saved one merges only the agent's changes onto the saved part (Syria bug log, 15 Dec: accepting a stale
-- proposal replaced newer saves). Null when the part was never saved, and for proposals from before this
-- migration (those can only be accepted while nobody saved the part since).

ALTER TABLE agent.proposal_part
  ADD COLUMN base_doc jsonb CHECK (pg_column_size(base_doc) < 16777216);
