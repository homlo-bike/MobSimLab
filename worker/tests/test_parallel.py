"""Tests for running checks side by side (jobs/parallel.py)."""

import threading
import time

import pytest

from mobsim_worker.jobs.parallel import map_until


def test_results_come_in_the_items_order() -> None:
    assert map_until(list(range(6)), lambda i: i * 10, 3) == [0, 10, 20, 30, 40, 50]


def test_a_stopped_item_ends_the_whole_and_later_items_do_not_start() -> None:
    started: list[int] = []
    lock = threading.Lock()

    def run(i: int) -> int | None:
        with lock:
            started.append(i)
        if i == 0:
            return None
        time.sleep(0.05)
        return i

    assert map_until(list(range(10)), run, 2) is None
    assert len(started) < 10


def test_an_error_stops_items_that_have_not_started() -> None:
    # Review of the side-by-side PR: one failing day let every other queued day run to its end first.
    started: list[int] = []
    lock = threading.Lock()

    def run(i: int) -> int:
        with lock:
            started.append(i)
        if i == 0:
            raise ValueError("the kernel refused this day")
        time.sleep(0.05)
        return i

    with pytest.raises(ValueError, match="refused"):
        map_until(list(range(10)), run, 2)
    # Item 0 and the one running beside it, and at most one more that the free worker took meanwhile.
    assert len(started) <= 3

    # One after another the same.
    started.clear()
    with pytest.raises(ValueError):
        map_until(list(range(10)), run, 1)
    assert started == [0]
