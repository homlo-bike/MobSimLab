-- 0037: agents an Admin sets up for a person or a group (ADR-0035, product owner 2026-12-09). An Admin creates an
-- assignment: a name, scopes and a lifetime, for one person or for everyone in a sign-in provider group. Nothing can
-- act yet: each person it reaches accepts it in Connected agents, ticks the projects its session works in (or an
-- account session) and only then gets its personal access token, shown to that person once. The Admin never holds a
-- token, so an agent never reaches more than its person may, and never a project the Admin could not open. A group
-- assignment reaches whoever is in the group when they look, and each person who accepts gets their own connection.

CREATE TABLE agent.assignment (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  scopes          text[] NOT NULL CHECK (cardinality(scopes) >= 1),
  expires_in_days integer NOT NULL CHECK (expires_in_days BETWEEN 1 AND 365),
  user_id         uuid REFERENCES iam."user" (id),
  group_value     text CHECK (length(group_value) BETWEEN 1 AND 200),
  created_by      uuid NOT NULL REFERENCES iam."user" (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((user_id IS NULL) <> (group_value IS NULL))
);
CREATE INDEX assignment_user_idx ON agent.assignment (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX assignment_created_by_idx ON agent.assignment (created_by);

-- Each person's answer to an assignment; an accepted one names the connection it made.
CREATE TABLE agent.assignment_answer (
  assignment_id uuid NOT NULL REFERENCES agent.assignment (id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES iam."user" (id),
  answer        text NOT NULL CHECK (answer IN ('accepted', 'declined')),
  connection_id uuid REFERENCES agent.connection (id) ON DELETE SET NULL,
  answered_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (assignment_id, user_id)
);
CREATE INDEX assignment_answer_user_idx ON agent.assignment_answer (user_id);
CREATE INDEX assignment_answer_connection_idx ON agent.assignment_answer (connection_id);

GRANT SELECT, INSERT ON agent.assignment, agent.assignment_answer TO mobsimlab_app;
