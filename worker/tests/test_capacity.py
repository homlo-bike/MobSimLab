import json
import threading
import time
from collections.abc import Callable
from typing import Any

import pytest

from mobsim_worker.jobs.capacity import run_capacity


def point(verdict: str, headway: float = 0) -> dict[str, Any]:
    return {"verdict": verdict, "headway_s": headway}


class FakeKernel:
    """Two lines: A works and fits up to 3 min, B does not work; every call is recorded."""

    def __init__(self, stop_in_points: bool = False) -> None:
        self.calls: list[tuple[Any, ...]] = []
        # Whether a sweep point asks ``should_stop`` (as the real kernel does between its runs).
        self.stop_in_points = stop_in_points

    def lines(self) -> str:
        return json.dumps(
            [{"id": "A", "name": "Line A", "bands": []}, {"id": "B", "name": "Line B", "bands": []}]
        )

    def notes(self) -> str:
        return json.dumps(["a note"])

    def run(self, params_json: str, should_stop: Callable[[], bool] | None = None) -> str | None:
        self.calls.append(("run", json.loads(params_json)))
        if should_stop is not None and should_stop():
            return None
        return json.dumps(
            {
                "verdict": "over_limit",
                "lines": [
                    {"line": "B", "name": "Line B", "planned": point("over_limit")},
                    {"line": "A", "name": "Line A", "planned": point("works")},
                ],
            }
        )

    def sweep_headways(self, params_json: str, line: int, works: bool) -> str:
        self.calls.append(("headways", line, works))
        return json.dumps([300, 240, 180, 120, 90, 60] if works else [600, 480])

    def sweep_point(
        self,
        params_json: str,
        line: int,
        headway_s: float,
        should_stop: Callable[[], bool] | None = None,
    ) -> str | None:
        self.calls.append(("point", line, headway_s))
        if self.stop_in_points and should_stop is not None and should_stop():
            return None
        fits = line == 1 or headway_s >= 180
        return json.dumps(point("works" if fits else "not_enough_capacity", headway_s))


class Recorder:
    def __init__(self, stop_after: int | None = None) -> None:
        self.steps: list[dict[str, Any]] = []
        self.stop_after = stop_after

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        self.steps.append(step)

    def should_stop(self) -> bool:
        return self.stop_after is not None and len(self.steps) >= self.stop_after


def test_runs_the_period_and_sweeps_like_the_panel() -> None:
    k, rec = FakeKernel(), Recorder()
    outcome, result = run_capacity(k, {"from_s": 25200, "to_s": 32400}, True, rec)
    assert outcome == "done"
    assert result["notes"] == ["a note"] and result["run"]["verdict"] == "over_limit"
    # Lines in the run's order, matched to the kernel's line index by ID.
    assert [x["info"]["id"] for x in result["lines"]] == ["B", "A"]
    assert ("headways", 1, False) in k.calls and ("headways", 0, True) in k.calls
    b, a = result["lines"]
    assert [p["headway_s"] for p in b["sweep"]] == [600, 480]
    # A works: its sweep stops after two shorter headways in a row that do not fit.
    assert [p["headway_s"] for p in a["sweep"]] == [300, 240, 180, 120, 90]
    assert not a["sweeping"] and not b["sweeping"]
    assert rec.steps[0] == {"step": "planning"}
    assert {"step": "sweeping", "line": "Line A", "headway_s": 90, "n": 5, "total": 6} in rec.steps


def test_a_cancel_stops_the_period_run_itself() -> None:
    # The kernel asks between its runs; once told to stop it gives nothing and the job ends there.
    k = FakeKernel()
    outcome, result = run_capacity(k, {"from_s": 0, "to_s": 3600}, True, Recorder(stop_after=1))
    assert outcome == "stopped"
    assert result["run"] is None and result["lines"] == []
    assert [c[0] for c in k.calls] == ["run"]


def test_without_sweep_only_the_period_runs() -> None:
    k = FakeKernel()
    outcome, result = run_capacity(k, {"from_s": 0, "to_s": 3600}, False, Recorder())
    assert outcome == "done" and [c[0] for c in k.calls] == ["run"]
    assert all(not x["sweep"] and not x["sweeping"] for x in result["lines"])


def test_stops_between_steps_and_keeps_what_it_found() -> None:
    k = FakeKernel()
    outcome, result = run_capacity(k, {"from_s": 0, "to_s": 3600}, True, Recorder(stop_after=4))
    assert outcome == "stopped"
    assert result["run"] is not None
    # Planning, line B and its two points were reported; line A's sweep never started.
    assert [len(x["sweep"]) for x in result["lines"]] == [2, 0]
    assert all(not x["sweeping"] for x in result["lines"])


def test_a_pause_stops_inside_a_sweep_point() -> None:
    # Damascus run, 24 Dec 2026: a sweep point took 8 to 15 minutes and Pause waited for it to end. The kernel
    # now asks inside the point, and a point it stopped is not kept.
    k = FakeKernel(stop_in_points=True)
    outcome, result = run_capacity(k, {"from_s": 0, "to_s": 3600}, True, Recorder(stop_after=4))
    assert outcome == "stopped"
    assert [len(x["sweep"]) for x in result["lines"]] == [1, 0]
    assert [c for c in k.calls if c[0] == "point"] == [("point", 1, 600), ("point", 1, 480)]


def test_a_resumed_period_goes_on_from_the_next_sweep_point() -> None:
    # Damascus run, 24 Dec 2026: Resume started the cut period over and lost 1 h 26 min of sweep points.
    k = FakeKernel()
    outcome, stopped = run_capacity(k, {"from_s": 0, "to_s": 3600}, True, Recorder(stop_after=6))
    assert outcome == "stopped"
    assert [len(x["sweep"]) for x in stopped["lines"]] == [2, 1]
    assert stopped["lines"][0]["swept"] is True
    again = FakeKernel()
    outcome, result = run_capacity(again, {"from_s": 0, "to_s": 3600}, True, Recorder(), before=stopped)
    assert outcome == "done"
    # No period run and no point of line B again; line A goes on from its second headway.
    assert [c for c in again.calls if c[0] in ("run", "point")] == [
        ("point", 0, 240),
        ("point", 0, 180),
        ("point", 0, 120),
        ("point", 0, 90),
    ]
    # The same result as a run that was never stopped.
    _, whole = run_capacity(FakeKernel(), {"from_s": 0, "to_s": 3600}, True, Recorder())
    assert result == whole


def test_the_real_kernel_gives_the_browser_result() -> None:
    kernels = pytest.importorskip("mobsim_kernels")
    from mobsim_worker.jobs.capacity import load_kernel

    k = load_kernel("example:metro", "")
    assert isinstance(k, kernels.CapacityRunner)
    outcome, result = run_capacity(k, {}, False, Recorder())
    # The same verdict as the WebAssembly module's test (crates/rail-sim-wasm/src/lib.rs).
    assert outcome == "done" and result["run"]["verdict"] == "near_limit"
    assert result["lines"][0]["info"]["id"] == "M1"
    with pytest.raises(ValueError, match="topology"):
        load_kernel("not a topology", "{}")


def test_the_kernel_lets_the_heartbeat_thread_beat_while_it_runs() -> None:
    """A long run must not hold the GIL: the heartbeat thread beats meanwhile, or the queue fails the job."""
    pytest.importorskip("mobsim_kernels")
    from mobsim_worker.jobs.capacity import load_kernel

    k = load_kernel("example:metro", "")
    ticks = 0
    done = threading.Event()

    def beat() -> None:
        nonlocal ticks
        while not done.is_set():
            ticks += 1
            time.sleep(0.001)

    t = threading.Thread(target=beat)
    t.start()
    try:
        before = ticks
        start = time.monotonic()
        k.run(json.dumps({"stability_runs": 40}), None)
        took = time.monotonic() - start
        during = ticks - before
    finally:
        done.set()
        t.join()
    assert took > 0.05
    # With the GIL held the thread would not tick at all while the kernel runs.
    assert during >= 10


def test_the_lines_sweep_side_by_side_with_the_same_result() -> None:
    class Slow(FakeKernel):
        def sweep_point(self, *args: Any, **kw: Any) -> str | None:
            time.sleep(0.01)
            return super().sweep_point(*args, **kw)

    _, one = run_capacity(Slow(), {"from_s": 0, "to_s": 3600}, True, Recorder(), side_by_side=1)
    k = Slow()
    outcome, both = run_capacity(k, {"from_s": 0, "to_s": 3600}, True, Recorder(), side_by_side=2)
    assert outcome == "done" and both == one
    # Both lines' points were asked for, interleaved.
    points = [c[1] for c in k.calls if c[0] == "point"]
    assert sorted(set(points)) == [0, 1]
    assert points != sorted(points)


def test_a_stop_while_lines_sweep_side_by_side_keeps_their_points() -> None:
    k = FakeKernel(stop_in_points=True)
    outcome, result = run_capacity(
        k, {"from_s": 0, "to_s": 3600}, True, Recorder(stop_after=5), side_by_side=2
    )
    assert outcome == "stopped"
    assert all(not x["sweeping"] for x in result["lines"])
    assert sum(len(x["sweep"]) for x in result["lines"]) < 7


def test_a_line_that_deadlocks_stops_its_sweep_after_one_longer_headway() -> None:
    # Damascus run, 24 Dec 2026: the trams locked each other up at Zahira at every frequency, and each line's
    # sweep tried every longer headway (8 to 15 minutes each) down to 2 trams an hour.
    dead = {"key": "rail.sim.deadlock", "args": {"t": "43600", "trains": "14, 42"}}

    class Deadlocked(FakeKernel):
        def run(self, params_json: str, should_stop: Callable[[], bool] | None = None) -> str | None:
            self.calls.append(("run", json.loads(params_json)))
            stuck = point("not_enough_capacity") | {"problem_msgs": [dead]}
            return json.dumps(
                {
                    "verdict": "not_enough_capacity",
                    "lines": [{"line": "A", "name": "Line A", "planned": stuck}],
                }
            )

        def sweep_headways(self, params_json: str, line: int, works: bool) -> str:
            return json.dumps([600, 900, 1200, 1800])

        def sweep_point(self, *args: Any, **kw: Any) -> str | None:
            self.calls.append(("point", args[1], args[2]))
            return json.dumps(point("not_enough_capacity", args[2]) | {"problem_msgs": [dead]})

    k = Deadlocked()
    outcome, result = run_capacity(k, {"from_s": 0, "to_s": 3600}, True, Recorder())
    assert outcome == "done"
    assert [p["headway_s"] for p in result["lines"][0]["sweep"]] == [600]

    # A line that does not deadlock at the longer headway goes on as before.
    class Freed(Deadlocked):
        def sweep_point(self, *args: Any, **kw: Any) -> str | None:
            self.calls.append(("point", args[1], args[2]))
            return json.dumps(point("works" if args[2] >= 900 else "not_enough_capacity", args[2]))

    _, result = run_capacity(Freed(), {"from_s": 0, "to_s": 3600}, True, Recorder())
    assert [p["headway_s"] for p in result["lines"][0]["sweep"]] == [600, 900, 1200, 1800]
