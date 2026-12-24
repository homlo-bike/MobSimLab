"""Independent pieces of a simulation run side by side, on the cores of the machine.

The rail kernel already runs the clean run and the stability runs of one check side by side, and caps the
kernel runs going at once in the whole process at the cores it may use (crates/rail-sim/src/parallel.rs).
The checks themselves (a calendar's days, the lines' frequency sweeps) are independent too, and each spends
part of its time planning on one core; running a few of them at once fills the cores while another plans.
The kernel releases Python's lock while it runs, so threads are enough.

Every piece keeps its own inputs and seed, and the results are put together in their own order, so a run
gives the same result on any number of cores.
"""

from __future__ import annotations

import os
import threading
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from typing import Any


def cores() -> int:
    """How many cores the worker may use.

    ``MOBSIMLAB_SIM_THREADS`` when it is a number of at least 1, else the cores this process may run on (a
    container's CPU set counts).
    """
    raw = os.environ.get("MOBSIMLAB_SIM_THREADS", "").strip()
    if raw.isdigit() and int(raw) >= 1:
        return int(raw)
    try:
        return max(1, len(os.sched_getaffinity(0)))
    except (AttributeError, OSError):
        return max(1, os.cpu_count() or 1)


def checks_at_once() -> int:
    """How many checks run at once.

    One for every three cores (each runs its kernel runs on several cores already), at least one.
    """
    return max(1, cores() // 3)


class Shared:
    """A reporter several threads may use: one report or stop check at a time.

    A report writes the whole result, so a thread changes the result only while it holds ``lock`` too.
    """

    def __init__(self, reporter: Any) -> None:
        """Wrap a reporter."""
        self.reporter = reporter
        self.lock = threading.RLock()

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        """Pass a report on."""
        with self.lock:
            self.reporter.report(step, result)

    def should_stop(self) -> bool:
        """Ask the reporter whether to stop."""
        with self.lock:
            return bool(self.reporter.should_stop())


def map_until[T, R](items: Sequence[T], run: Callable[[T], R | None], workers: int) -> list[R] | None:
    """``run`` of each item, up to ``workers`` at once, in the items' order.

    ``run`` gives None when it was stopped; then no item that has not started yet starts, and the whole is
    None. An error of one item is raised once the items running with it have ended; no item that has not
    started yet starts.
    """
    stopped = threading.Event()

    def one(item: T) -> R | None:
        if stopped.is_set():
            return None
        try:
            out = run(item)
        except BaseException:
            # One after another, an error ends the whole at once: no item that has not started yet starts.
            stopped.set()
            raise
        if out is None:
            stopped.set()
        return out

    if workers <= 1 or len(items) <= 1:
        results: list[R] = []
        for item in items:
            out = one(item)
            if out is None:
                return None
            results.append(out)
        return results
    with ThreadPoolExecutor(max_workers=min(workers, len(items)), thread_name_prefix="check") as pool:
        futures = [pool.submit(one, item) for item in items]
        found = [f.result() for f in futures]
    kept = [r for r in found if r is not None]
    if stopped.is_set() or len(kept) < len(found):
        return None
    return kept
