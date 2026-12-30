"""A step run in a process of its own (``jobs/own_process.py``): what it reports, returns, raises and how it
stops, as when it runs in the worker."""

from __future__ import annotations

import gzip
import os
import signal
import time
from pathlib import Path
from typing import Any

import pytest
from test_road import SCENARIO, H, _run, depot, line, tiles
from test_road import Recorder as RoadRecorder

from mobsim_worker.jobs import own_process
from mobsim_worker.jobs.own_process import StepProcessDied, StepStopped, run_apart


class Recorder:
    def __init__(self, stop_after: int | None = None) -> None:
        self.reports: list[tuple[dict[str, Any], dict[str, Any]]] = []
        self.stop_after = stop_after

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        self.reports.append((step, result))

    def should_stop(self) -> bool:
        return self.stop_after is not None and len(self.reports) >= self.stop_after


class Failed(Exception):
    def __init__(self, why: str, step: str) -> None:  # two arguments: not rebuilt from its args alone
        super().__init__(why)
        self.step = step


def counts(n: int, reporter: Any) -> tuple[str, int, int]:
    for i in range(n):
        reporter.report({"step": "count", "i": i}, {"done": i})
    return "done", n, os.getpid()


def waits_for_stop(reporter: Any) -> str:
    reporter.report({"step": "waiting"}, {})
    for _ in range(200):
        if reporter.should_stop():
            return "stopped"
        time.sleep(0.05)
    return "not stopped"


def raises_plain(reporter: Any) -> None:
    raise ValueError("no route for line 3")


def raises_unpicklable(reporter: Any) -> None:
    raise Failed("the network has no streets", "network")


def dies(reporter: Any) -> None:
    os._exit(9)


def test_returns_what_the_step_returns_from_another_process_with_its_reports_in_order() -> None:
    rec = Recorder()
    outcome, n, pid = run_apart(counts, (3,), rec)
    assert (outcome, n) == ("done", 3)
    assert pid != os.getpid()
    assert [s["i"] for s, _ in rec.reports] == [0, 1, 2]
    assert rec.reports[-1][1] == {"done": 2}


def test_a_stop_reaches_the_step() -> None:
    rec = Recorder(stop_after=1)
    assert run_apart(waits_for_stop, (), rec) == "stopped"


def ignores_the_stop(reporter: Any) -> str:
    reporter.report({"step": "reading"}, {"lines": [7]})
    time.sleep(120)
    return "not stopped"


def test_a_step_that_ignores_the_stop_is_ended_after_a_while(monkeypatch: pytest.MonkeyPatch) -> None:
    # Code review 30 Dec 2026: a cancelled run held the only worker for as long as its step went on.
    monkeypatch.setattr(own_process, "STOP_GRACE_S", 1.0)
    started = time.monotonic()
    with pytest.raises(StepStopped) as info:
        run_apart(ignores_the_stop, (), Recorder(stop_after=1))
    assert time.monotonic() - started < 20
    assert info.value.result == {"lines": [7]}


def test_the_steps_exception_is_raised_in_the_worker() -> None:
    with pytest.raises(ValueError, match="no route for line 3"):
        run_apart(raises_plain, (), Recorder())


def test_an_exception_that_cannot_be_rebuilt_comes_back_as_its_text() -> None:
    with pytest.raises(RuntimeError) as info:
        run_apart(raises_unpicklable, (), Recorder())
    assert str(info.value) == "the network has no streets"


def test_a_process_that_dies_is_reported() -> None:
    with pytest.raises(StepProcessDied, match="exit code 9"):
        run_apart(dies, (), Recorder())


def test_a_street_peak_runs_in_a_process_of_its_own_and_gives_the_same_run(tmp_path: Path) -> None:
    # The worker runs each street peak in a process of its own so its memory is given back (runner
    # ``_run_road``); the result and the replay are the ones the same run gives in the worker itself.
    pytest.importorskip("libsumo")
    from mobsim_worker.runner import _run_road  # noqa: PLC0415 (needs SUMO)

    outcome, result, replay, _ = _run(tmp_path / "here")
    scenario = {**SCENARIO, "lines": [line(0, "battery")], "depots": [depot()]}
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    rec = RoadRecorder()
    apart = _run_road(settings, scenario, tiles(), rec)
    assert apart[0] == outcome == "done"
    assert apart[1]["lines"] == result["lines"]
    assert apart[2] is not None and replay is not None
    assert gzip.decompress(apart[2]) == gzip.decompress(replay)
    assert rec.steps[0] == "network" and "simulating" in rec.steps


def test_the_steps_exception_says_where_in_the_step_it_was_raised() -> None:
    with pytest.raises(ValueError) as info:
        run_apart(raises_plain, (), Recorder())
    notes = "".join(getattr(info.value, "__notes__", []))
    assert "Raised in the step's process" in notes and "raises_plain" in notes


class FailingReporter(Recorder):
    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        raise OSError("the database connection was lost")


def reports_then_waits(marker: str, reporter: Any) -> str:
    reporter.report({"step": "network"}, {})
    for _ in range(400):
        if reporter.should_stop():
            Path(marker).write_text("stopped")
            return "stopped"
        time.sleep(0.05)
    return "not stopped"


def test_a_worker_that_fails_stops_the_step_rather_than_killing_it(tmp_path: Path) -> None:
    marker = tmp_path / "stopped"
    started = time.monotonic()
    with pytest.raises(OSError, match="connection was lost"):
        run_apart(reports_then_waits, (str(marker),), FailingReporter())
    # The step saw the stop and ended by itself, well before the 30 s after which it would be killed.
    assert time.monotonic() - started < 15
    assert marker.read_text() == "stopped"


def ignores_interrupts(reporter: Any) -> str:
    os.kill(os.getpid(), signal.SIGINT)
    os.kill(os.getpid(), signal.SIGTERM)
    time.sleep(0.2)
    return "done"


def test_a_signal_to_the_process_group_does_not_stop_the_step() -> None:
    assert run_apart(ignores_interrupts, (), Recorder()) == "done"


def test_an_ended_worker_is_noticed_by_its_handle(monkeypatch: pytest.MonkeyPatch) -> None:
    """Windows keeps naming the first parent after it ended: the parent's handle says it is gone."""

    class Parent:
        alive = True

        def is_alive(self) -> bool:
            return self.alive

    parent = Parent()
    monkeypatch.setattr(own_process.multiprocessing, "parent_process", lambda: parent)
    assert not own_process._worker_gone(os.getppid())
    parent.alive = False
    assert own_process._worker_gone(os.getppid())
