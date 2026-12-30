"""Run a step in a process of its own, so the memory it used is given back when it ends.

A street peak leaves about 2 GB in the worker process (libsumo and the network it loaded are not given back to
the system when SUMO closes), and the next street peak builds its candidate routes on top of that: on the
Damascus run of 28 Dec 2026 the evening peak reached 7.9 GB of the app's 8 GB limit. In a process of its own,
each street peak starts from the worker's own memory and gives everything back when it ends.

The step reports and learns that it should stop as in the worker (``Reporter``): its progress goes to the
worker through a pipe, and the worker passes a stop on through an event it checks every
``STOP_CHECK_EVERY_S``.
"""

from __future__ import annotations

import multiprocessing
import os
import pickle
import signal
import time
import traceback
from collections.abc import Callable
from multiprocessing.connection import Connection
from typing import Any, Protocol

import structlog

log = structlog.get_logger("mobsim_worker")

#: Seconds between the worker's checks of ``should_stop`` while the step runs.
STOP_CHECK_EVERY_S = 0.5

#: How long a step told to stop may take to end by itself before its process is ended, s. The tools it runs
#: stop within a second; a step that takes longer is in one long piece of work (a large network) or hangs.
STOP_GRACE_S = 60.0


class Reporter(Protocol):
    """Where the step reports to and learns that it should stop."""

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None: ...  # noqa: D102

    def should_stop(self) -> bool: ...  # noqa: D102


class StepProcessDied(RuntimeError):
    """The step's process ended without an answer (killed, for example for want of memory)."""


def _worker_gone(parent: int) -> bool:
    """Whether the worker that started this process has ended.

    ``os.getppid`` alone is not enough: on Windows it keeps naming the first parent after it has ended
    (the desktop app's quit ends the worker without running its handlers), so the parent's handle is asked.
    """
    worker = multiprocessing.parent_process()
    return os.getppid() != parent or (worker is not None and not worker.is_alive())


class StepStopped(Exception):
    """The step was told to stop, did not in time, and its process was ended.

    Attributes:
        result: What the step had found at its last report.
    """

    def __init__(self, result: dict[str, Any]) -> None:
        """Keep what the step had found."""
        super().__init__("the step did not stop in time; its process was ended")
        self.result = result


class _PipeReporter:
    """The step's reporter in its own process: progress goes down the pipe; a stop comes as an event."""

    def __init__(self, pipe: Connection, stop: Any, parent: int) -> None:
        self._pipe = pipe
        self._stop = stop
        self._parent = parent

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        self._pipe.send(("report", step, result))

    def should_stop(self) -> bool:
        # A worker that is gone cannot take the result: stop as if it had asked.
        return self._stop.is_set() or _worker_gone(self._parent)


def _main(
    fn: Callable[..., Any],
    args: tuple[Any, ...],
    pipe: Connection,
    stop: Any,
    parent: int,
    context: dict[str, Any],
) -> None:
    """The step's process: log as the worker does, run ``fn(*args, reporter)`` and send back what it gave."""
    # The worker decides when to stop (``stop``); a signal sent to the whole process group must not stop the
    # step on its own (as ``main.child``).
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    from mobsim_worker.config import ConfigError, load_config  # noqa: PLC0415 (only in the step's process)
    from mobsim_worker.main import configure_logging  # noqa: PLC0415

    # With the worker's settings (the environment it was started with), warnings go to the database too.
    try:
        configure_logging(load_config())
    except ConfigError:
        configure_logging()
    structlog.contextvars.bind_contextvars(**context)
    try:
        out = fn(*args, _PipeReporter(pipe, stop, parent))
    except Exception as e:  # noqa: BLE001 (every failure goes back to the worker, which raises it)
        where = traceback.format_exc()
        try:
            pickle.loads(pickle.dumps(e))  # noqa: S301 (its own bytes, just made)
        except Exception:  # noqa: BLE001 (an exception that cannot be pickled goes back as its text)
            e = RuntimeError(str(e))
        pipe.send(("raised", e, where))
        return
    pipe.send(("done", out))


def run_apart(fn: Callable[..., Any], args: tuple[Any, ...], reporter: Reporter) -> Any:
    """Run ``fn(*args, reporter)`` in a process of its own and return what it returns.

    Args:
        fn: A function the process can import (a module's top-level function).
        args: Its arguments before the reporter; they are pickled into the process.
        reporter: Gets the step's progress, in order, and is asked whether to stop.

    Returns:
        What ``fn`` returned.

    Raises:
        Whatever ``fn`` raised, with the step's traceback as a note (a ``RuntimeError`` with its text when it
        cannot be pickled);
        ``StepProcessDied`` when the process ended without an answer;
        ``StepStopped`` when it was told to stop and had not ended after ``STOP_GRACE_S``.
    """
    ctx = multiprocessing.get_context("spawn")
    mine, theirs = ctx.Pipe(duplex=False)
    stop = ctx.Event()
    context = dict(structlog.contextvars.get_contextvars())
    proc = ctx.Process(
        target=_main,
        args=(fn, args, theirs, stop, os.getpid(), context),
        name="mobsim-step",
        daemon=True,
    )
    proc.start()
    theirs.close()
    next_check = 0.0
    kill_at: float | None = None
    found: dict[str, Any] = {}
    try:
        while True:
            now = time.monotonic()
            if kill_at is not None and now >= kill_at and not mine.poll():
                log.warning("the step did not stop in time; its process is ended", pid=proc.pid)
                proc.kill()
                proc.join()
                raise StepStopped(found)
            if now >= next_check:
                if kill_at is None and reporter.should_stop():
                    stop.set()
                    kill_at = now + STOP_GRACE_S
                next_check = now + STOP_CHECK_EVERY_S
            if not mine.poll(STOP_CHECK_EVERY_S):
                if not proc.is_alive() and not mine.poll():
                    raise StepProcessDied(
                        f"the step's process ended without an answer (exit code {proc.exitcode})"
                    )
                continue
            try:
                msg = mine.recv()
            except EOFError:
                proc.join()
                raise StepProcessDied(
                    f"the step's process ended without an answer (exit code {proc.exitcode})"
                ) from None
            if msg[0] == "report":
                found = msg[2]
                reporter.report(msg[1], msg[2])
            elif msg[0] == "done":
                return msg[1]
            elif msg[0] == "raised":
                e: BaseException = msg[1]
                # The worker's log of the failed run shows where in the step it failed.
                e.add_note(f"Raised in the step's process:\n{msg[2]}")
                raise e
    finally:
        # Also when the worker itself failed (a report that could not be saved): the step stops, and with it
        # the tools it started (netconvert, duarouter), rather than being killed and leaving them running.
        stop.set()
        mine.close()
        proc.join(timeout=30)
        if proc.is_alive():
            log.warning("the step's process did not end; it is stopped", pid=proc.pid)
            proc.kill()
            proc.join()
