-- 0041: simulations of the Sim Lab (the Test tab): one server run of a period or of the full simulation, every
-- simulation year, day type and the whole service day, with the checks asked for (worker/src/mobsim_worker/jobs/
-- simulation.py). The run stores the rail topology and the street tiles in `network` (JSON: {"rail", "tiles"})
-- and the rail lines and the road scenario in `lines` (JSON: {"rail", "road"}).
-- A simulation can be paused: the worker stops after the step it is on and settles the run as `paused`, with the
-- steps it has done in `result`; resuming queues it again and the worker goes on with the next step.
-- The movement of every day type and the replay of every street peak are saved as parts, gzipped JSON each, so
-- the replay of any time of any day only loads the part it shows.

ALTER TABLE simulation.run DROP CONSTRAINT run_kind_check;
ALTER TABLE simulation.run ADD CONSTRAINT run_kind_check
  CHECK (kind IN ('capacity', 'sweep', 'road', 'demand', 'calendar', 'line_design', 'simulation'));

ALTER TABLE simulation.run DROP CONSTRAINT run_status_check;
ALTER TABLE simulation.run ADD CONSTRAINT run_status_check
  CHECK (status IN ('queued', 'running', 'paused', 'done', 'failed', 'cancelled'));

ALTER TABLE simulation.run ADD COLUMN pause_requested boolean NOT NULL DEFAULT false;

CREATE TABLE simulation.run_replay_part (
  run_id     uuid NOT NULL REFERENCES simulation.run (id) ON DELETE CASCADE,
  -- `movement-<day type>`, `movement-test`, `road-<street peak>` or `road-test`.
  part       text NOT NULL CHECK (part ~ '^[a-z]+-[a-z0-9_]{1,40}$'),
  data       bytea NOT NULL CHECK (octet_length(data) <= 67108864),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, part)
);

GRANT SELECT, INSERT, DELETE ON simulation.run_replay_part TO mobsimlab_app;
-- The worker saves each part when its step is done; a step run again after a pause replaces its part (an upsert
-- reads the columns it sets).
GRANT SELECT (run_id, part, data), INSERT, UPDATE (data, created_at) ON simulation.run_replay_part
  TO mobsimlab_worker;
-- A resumed simulation reads the steps it has done and keeps when it first started, and the worker checks whether
-- a pause was asked for.
GRANT SELECT (result, pause_requested, started_at) ON simulation.run TO mobsimlab_worker;
