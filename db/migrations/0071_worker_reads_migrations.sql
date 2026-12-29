-- 0071: the simulation worker may read which migrations are applied. It runs in a container of its own (ADR-0003,
-- amended 2026-12-29), which can start before the app has applied an update's migrations: it takes no run until
-- every migration its image comes with is in meta.migration (worker/src/mobsim_worker/queue.py, Queue.migrated).
GRANT USAGE ON SCHEMA meta TO mobsimlab_worker;
GRANT SELECT ON meta.migration TO mobsimlab_worker;
