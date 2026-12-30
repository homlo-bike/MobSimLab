"""Worker entry point: takes simulation run jobs from the pg-boss queue and runs them.

Each worker process runs one job at a time. With ``MOBSIMLAB_SIM_WORKERS`` above 1, the entry point starts
that many worker processes and supervises them (a process that dies is started again); the queue's
``SKIP LOCKED`` fetch gives every job to exactly one of them. Processes rather than threads, so that runs
use separate CPU cores.
"""

from __future__ import annotations

import multiprocessing
import os
import re
import signal
import sys
import threading
import time
from collections.abc import Callable
from multiprocessing.process import BaseProcess
from pathlib import Path

import psycopg
import structlog

from mobsim_worker import __version__
from mobsim_worker.config import ConfigError, WorkerConfig, load_config
from mobsim_worker.db import ConnectionLost, LiveConnection
from mobsim_worker.logsink import DatabaseSink, redact_event
from mobsim_worker.queue import Job, Queue
from mobsim_worker.runner import StopSignal, give_up, process, sweep_checkpoints

#: Seconds to wait when the queue is empty.
IDLE_WAIT_S = 2.0

#: Longest wait between attempts to reach the database.
MAX_BACKOFF_S = 30.0

#: Seconds to wait before starting again a worker process that died, doubled while it keeps dying.
RESTART_WAIT_S = 1.0

log = structlog.get_logger("mobsim_worker")


def connect(cfg: WorkerConfig) -> psycopg.Connection[tuple[object, ...]]:
    """Open an autocommit connection as the restricted ``mobsimlab_worker`` role."""
    return psycopg.connect(
        host=cfg.db_host,
        port=cfg.db_port,
        dbname=cfg.db_name,
        user="mobsimlab_worker",
        password=cfg.db_password,
        application_name="mobsimlab-worker",
        autocommit=True,
        connect_timeout=10,
        # A database that went away without a word (its host or network is gone) is noticed within a minute or
        # so; by default a statement would wait for an answer for a quarter of an hour, and the heartbeat too.
        keepalives_idle=30,
        keepalives_interval=10,
        keepalives_count=3,
        tcp_user_timeout=60_000,
    )


#: A migration's file name, as apps/api/src/db/migrate.ts reads them.
MIGRATION_FILE = re.compile(r"\d{4}_[a-z0-9_]+\.sql")


def migration_names(folder: Path | None) -> list[str]:
    """The file names of the migrations in ``folder``, as the app's migrate step records them.

    Args:
        folder: The image's migrations, or None.

    Returns:
        The ``.sql`` file names, sorted; empty when there is no such folder (development, tests).
    """
    if folder is None or not folder.is_dir():
        return []
    return sorted(p.name for p in folder.iterdir() if MIGRATION_FILE.fullmatch(p.name))


def run_job(
    conn: psycopg.Connection[tuple[object, ...]],
    connect_again: Callable[[], psycopg.Connection[tuple[object, ...]]],
    job: Job,
    stop: StopSignal,
    checkpoints: Path,
) -> bool:
    """Run one job, on a new connection when the database goes away meanwhile; an error ends only the job.

    Returns:
        False when ``conn`` was lost and the worker needs a new one.

    Raises:
        ConnectionLost: The database did not come back in time to settle the run.
    """
    live = LiveConnection(conn, connect_again)
    queue = Queue(live)
    try:
        process(live, queue, job, stop, checkpoints=checkpoints)
    except ConnectionLost:
        raise
    except Exception as e:  # noqa: BLE001 (the worker goes on with the next job)
        give_up(live, queue, job, stop, e)
    finally:
        live.close()
    return not live.renewed


def work(
    cfg: WorkerConfig,
    stop: StopSignal,
    connector: Callable[[WorkerConfig], psycopg.Connection[tuple[object, ...]]] = connect,
) -> None:
    """Take and run jobs until ``stop`` is set, reconnecting when the database goes away.

    Args:
        cfg: Worker configuration.
        stop: Set to stop; a running run stops between steps.
        connector: Opens a database connection.
    """
    backoff = 1.0
    # Until the run queue is known to exist, ask for it without touching it (see Queue.ready).
    waiting = True
    told = False
    swept = False
    checkpoints = cfg.data_dir / "checkpoints"
    expected = migration_names(cfg.migrations_dir)
    migrated = not expected
    told_migrations = False
    while not stop.is_set():
        try:
            with connector(cfg) as conn:
                queue = Queue(conn)
                backoff = 1.0
                if not swept:
                    swept = True
                    try:
                        gone = sweep_checkpoints(conn, checkpoints)
                        if gone:
                            log.info("old checkpoints removed", runs=gone)
                    except (psycopg.Error, OSError) as e:
                        log.warning(
                            "old checkpoints not removed", error=str(e).splitlines()[0] if str(e) else ""
                        )
                while not stop.is_set():
                    try:
                        if not migrated:
                            if not queue.migrated(expected):
                                if not told_migrations:
                                    log.info("waiting for the app to apply the database migrations")
                                    told_migrations = True
                                stop.wait(IDLE_WAIT_S * 5)
                                continue
                            migrated = True
                        if waiting and not queue.ready():
                            if not told:
                                log.info("waiting for the API to set up the run queue")
                                told = True
                            stop.wait(IDLE_WAIT_S * 5)
                            continue
                        job = queue.fetch()
                    except (psycopg.errors.UndefinedTable, psycopg.errors.InsufficientPrivilege):
                        # pg-boss is installed by the API when it queues the first run.
                        waiting = True
                        stop.wait(IDLE_WAIT_S * 5)
                        continue
                    waiting = False
                    if job is None:
                        stop.wait(IDLE_WAIT_S)
                        continue
                    if not run_job(conn, lambda: connector(cfg), job, stop, checkpoints):
                        break
        except psycopg.OperationalError as e:
            log.warning(
                "database not reachable", error=str(e).splitlines()[0] if str(e) else "", retry_s=backoff
            )
            stop.wait(backoff)
            backoff = min(backoff * 2, MAX_BACKOFF_S)


def log_connection(cfg: WorkerConfig) -> psycopg.Connection[tuple[object, ...]]:
    """Open the connection the log sink stores WARN+ entries on (separate from the job connection)."""
    return psycopg.connect(
        host=cfg.db_host,
        port=cfg.db_port,
        dbname=cfg.db_name,
        user="mobsimlab_worker",
        password=cfg.db_password,
        application_name="mobsimlab-worker-logs",
        autocommit=True,
        connect_timeout=3,
    )


def configure_logging(cfg: WorkerConfig | None = None) -> None:
    """Log redacted JSON lines with their level to stdout, and WARN+ to the database (ADR-0022).

    Args:
        cfg: Worker configuration; without it (before it is loaded) nothing goes to the database.
    """
    processors: list[structlog.typing.Processor] = [
        structlog.contextvars.merge_contextvars,
        structlog.processors.add_log_level,
        structlog.processors.TimeStamper(fmt="iso"),
        redact_event,
    ]
    if cfg is not None:
        processors.append(DatabaseSink(lambda: log_connection(cfg)))
    processors.append(structlog.processors.JSONRenderer())
    structlog.configure(processors=processors)


def child(cfg: WorkerConfig, stop: StopSignal, index: int) -> None:
    """Run one worker process until ``stop`` is set (the supervisor sets it on SIGTERM)."""
    configure_logging(cfg)
    # The supervisor decides when to stop; a signal sent to the whole process group must not stop a run early.
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    structlog.contextvars.bind_contextvars(worker=index)
    log.info("worker process started", worker=index)
    work(cfg, stop)


def supervise(
    cfg: WorkerConfig,
    stop: StopSignal,
    target: Callable[[WorkerConfig, StopSignal, int], None] = child,
    poll_s: float = 0.5,
) -> None:
    """Keep ``cfg.sim_workers`` worker processes running until ``stop`` is set, then stop them and wait.

    Args:
        cfg: Worker configuration.
        stop: Set by the signal handlers (a ``threading.Event``: a ``multiprocessing`` event cannot be set
            from a signal handler while the same thread waits on it).
        target: What each process runs (tests pass a stand-in).
        poll_s: Seconds between checks of the processes.
    """
    ctx = multiprocessing.get_context("spawn")
    children = ctx.Event()
    procs: dict[int, BaseProcess] = {}
    waits = dict.fromkeys(range(cfg.sim_workers), RESTART_WAIT_S)
    due = dict.fromkeys(range(cfg.sim_workers), 0.0)
    while True:
        if not stop.is_set():
            now = time.monotonic()
            for i in range(cfg.sim_workers):
                p = procs.get(i)
                if p is not None and p.is_alive():
                    continue
                if p is not None:
                    # It died without being asked to stop: start it again, waiting longer each time.
                    log.warning("worker process stopped", worker=i, exitcode=p.exitcode, restart_s=waits[i])
                    due[i] = now + waits[i]
                    waits[i] = min(waits[i] * 2, MAX_BACKOFF_S)
                    del procs[i]
                    continue
                if now >= due[i]:
                    procs[i] = ctx.Process(target=target, args=(cfg, children, i), name=f"mobsim-worker-{i}")
                    procs[i].start()
        if stop.wait(poll_s):
            break
    children.set()
    for p in procs.values():
        p.join()


def main() -> int:
    """Start the worker and run jobs until SIGTERM.

    Returns:
        Process exit code: 0 on clean shutdown, 78 (EX_CONFIG) on invalid configuration.
    """
    configure_logging()
    try:
        cfg = load_config()
    except ConfigError as e:
        print(e, file=sys.stderr)
        return 78
    configure_logging(cfg)
    # Runs use every core (the kernels' threads, SUMO); at a lower priority the API, the database and the
    # page still get the CPU the moment they need it. Processes and threads started later inherit it.
    if cfg.sim_nice and hasattr(os, "nice"):
        try:
            os.nice(cfg.sim_nice)
        except OSError as e:
            log.warning("could not lower the worker's priority", error=str(e))
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    log.info(
        "worker started",
        version=__version__,
        db_host=cfg.db_host,
        processes=cfg.sim_workers,
        nice=os.nice(0) if hasattr(os, "nice") else None,
    )
    if cfg.sim_workers == 1:
        work(cfg, stop)
    else:
        supervise(cfg, stop)
    log.info("worker stopped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
