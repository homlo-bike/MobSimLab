-- 0032: line design runs (ADR-0049): street lines and headways designed from a finished demand run of the same
-- project. The run names the demand run in its input; the worker reads that run's bundle, street tiles and values
-- (columns it may already read) and its origin–destination matrices (`od.omx`), so it may now read run files.

ALTER TABLE simulation.run DROP CONSTRAINT run_kind_check;
ALTER TABLE simulation.run ADD CONSTRAINT run_kind_check
  CHECK (kind IN ('capacity', 'sweep', 'road', 'demand', 'calendar', 'line_design'));

GRANT SELECT ON simulation.run_file TO mobsimlab_worker;
