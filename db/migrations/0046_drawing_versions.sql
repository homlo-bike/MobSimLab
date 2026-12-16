-- 0046: version history of what planners draw (project.drawing), so a project's part can be looked at and restored
-- as it was at an earlier save.
--
-- Every save of a drawing (in the browser, by an import or by an agent) keeps the saved document here with its
-- version, who saved it (and the agent, when one did) and a few counts to compare versions by (for the railway:
-- stations, tracks, switches and km of track). A restore saves an old document again as a new version, so it can
-- be undone the same way. Kept: every version of the last 24 hours, then the last one of each hour for a week, then
-- the last one of each day; the part's current version is always kept (apps/api/src/projects/drawing-versions.ts).

CREATE TABLE project.drawing_version (
  project_id     uuid NOT NULL REFERENCES project.project (id) ON DELETE CASCADE,
  kind           text NOT NULL,
  version        integer NOT NULL CHECK (version >= 1),
  schema_version integer NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  doc            jsonb NOT NULL CHECK (pg_column_size(doc) < 16777216),
  saved_by       uuid REFERENCES iam."user" (id) ON DELETE SET NULL,
  saved_at       timestamptz NOT NULL DEFAULT now(),
  -- The agent that saved it for its person (its client's name and the tool), null when the person saved it.
  agent_client   text,
  agent_tool     text,
  -- The version this one restored, null for an ordinary save.
  restored_from  integer,
  -- Counts to compare versions by, worked out when saved (railway: stations, tracks, switches, km).
  stats          jsonb,
  PRIMARY KEY (project_id, kind, version)
);
CREATE INDEX drawing_version_saved_idx ON project.drawing_version (project_id, kind, saved_at);
CREATE INDEX drawing_version_saved_by_idx ON project.drawing_version (saved_by);

GRANT SELECT, INSERT, UPDATE, DELETE ON project.drawing_version TO mobsimlab_app;
