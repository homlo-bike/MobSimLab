-- 0074: a worker writes a run only while the run is on the worker's own job (ADR-0023).
-- The worker's writes checked only that the run was running. A worker that had lost its job could therefore write
-- into a run that was resumed and running on another worker: pause it again with old results. Now the worker notes
-- its job on the run when it takes it, and every later write names that job.
GRANT SELECT (job_id), UPDATE (job_id) ON simulation.run TO mobsimlab_worker;
