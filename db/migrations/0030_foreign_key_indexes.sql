-- 0030: indexes on foreign keys that had none (code review P6). Without them, deleting a person or an agent
-- connection makes Postgres read each of these tables in full to find the rows that point at it.

CREATE INDEX scenario_connection_idx ON agent.scenario (connection_id) WHERE connection_id IS NOT NULL;
CREATE INDEX scenario_parent_idx ON agent.scenario (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX comment_author_idx ON collab.comment (author_id) WHERE author_id IS NOT NULL;
CREATE INDEX comment_resolved_by_idx ON collab.comment (resolved_by) WHERE resolved_by IS NOT NULL;
CREATE INDEX drawing_updated_by_idx ON project.drawing (updated_by) WHERE updated_by IS NOT NULL;
CREATE INDEX run_created_by_idx ON simulation.run (created_by) WHERE created_by IS NOT NULL;
