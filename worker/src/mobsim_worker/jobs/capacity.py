"""The rail capacity run of the simulator tab, run on the server (crates/rail-sim/src/capacity.rs).

It does what the panel does in the browser (``apps/web/src/features/capacity/CapacityRun.tsx``): run the
period, then, if asked, the frequency sweep of every line one point at a time, stopping a line's sweep after
two points in a row that do not fit. The kernel is the same Rust code, here through ``mobsim_kernels``.
After every step it reports what it has found so far, and it stops between steps when the run is cancelled.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any, Literal, Protocol

from mobsim_worker.jobs import parallel

#: Verdicts that count as working (crates/rail-sim/src/capacity.rs `Verdict`, best first).
WORKING = ("works", "near_limit")

#: The example network the kernels know by name.
EXAMPLE_NETWORK = "example:metro"


class CapacityKernel(Protocol):
    """A network and its lines, ready for runs (``mobsim_kernels.CapacityRunner``). JSON in, JSON out."""

    def lines(self) -> str: ...  # noqa: D102

    def notes(self) -> str: ...  # noqa: D102

    def run(self, params_json: str, should_stop: Callable[[], bool] | None = None) -> str | None: ...  # noqa: D102

    def sweep_headways(self, params_json: str, line: int, works: bool) -> str: ...  # noqa: D102

    def sweep_point(  # noqa: D102
        self,
        params_json: str,
        line: int,
        headway_s: float,
        should_stop: Callable[[], bool] | None = None,
    ) -> str | None: ...

    def replay(self, params_json: str, frame_s: float) -> str: ...  # noqa: D102


class Reporter(Protocol):
    """Where the run reports to (the run's row) and learns that it should stop."""

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        """Save what the run is doing now and what it has found so far."""
        ...

    def should_stop(self) -> bool:
        """Whether to stop before the next step (cancelled by a planner, or the worker is stopping)."""
        ...


Outcome = Literal["done", "stopped"]


def load_kernel(network: str, lines: str) -> CapacityKernel:
    """Compile a network and read its lines with the Rust kernel.

    Args:
        network: ``"example:metro"`` or the railway editor's topology export (JSON text).
        lines: The lines file (JSON text); ignored for the example, which has its own.

    Returns:
        The kernel.

    Raises:
        ValueError: The network or the lines cannot be read; the message says why.
    """
    import mobsim_kernels  # noqa: PLC0415 (the Rust module is only in the image and in local builds)

    if network == EXAMPLE_NETWORK:
        lines = mobsim_kernels.CapacityRunner.example_lines()
    kernel: CapacityKernel = mobsim_kernels.CapacityRunner(network, lines)
    return kernel


def deadlocks(point: dict[str, Any]) -> bool:
    """Whether a point's run without delays ended in a deadlock (``rail.sim.deadlock``)."""
    return any(
        isinstance(m, dict) and m.get("key") == "rail.sim.deadlock" for m in point.get("problem_msgs") or []
    )


def run_capacity(
    kernel: CapacityKernel,
    params: dict[str, Any],
    sweep: bool,
    reporter: Reporter,
    before: dict[str, Any] | None = None,
    side_by_side: int = 0,
) -> tuple[Outcome, dict[str, Any]]:
    """Run the period and, if asked, the frequency sweep.

    Args:
        kernel: The loaded network and lines.
        params: ``CapacityParams``; missing fields take the kernel's defaults.
        sweep: Whether to try other frequencies for every line.
        reporter: Gets the progress after every step and says when to stop.
        before: What a stopped run of the same period had found (its result): the period's run and the sweep
            points it finished are kept, and the run goes on from the next point instead of starting over.
        side_by_side: How many lines' sweeps run at once (0: ``parallel.checks_at_once``).

    Returns:
        ``"done"`` or ``"stopped"`` (stopped between steps), with the result:
        ``{"notes", "run", "lines": [{"info", "planned", "sweep", "sweeping"}]}``. While the sweep runs, a
        line whose sweep is finished has ``"swept": true`` (so a resumed run skips it); the done result has
        none.
    """
    p = json.dumps(params)
    notes: list[Any] = json.loads(kernel.notes())
    infos: list[dict[str, Any]] = json.loads(kernel.lines())
    result: dict[str, Any] = {"notes": notes, "run": None, "lines": []}
    index = {str(i["id"]): k for k, i in enumerate(infos)}
    kept = before if before and before.get("run") else None
    if kept is not None:
        result["run"] = kept["run"]
        lines: list[dict[str, Any]] = [
            {**line, "sweep": list(line.get("sweep") or []), "sweeping": sweep} for line in kept["lines"]
        ]
    else:
        reporter.report({"step": "planning"}, result)
        # The kernel asks between its runs (the clean run and each stability run), so a cancel takes effect
        # within one of them, not after the whole period has been run 1 + stability_runs times.
        text = kernel.run(p, reporter.should_stop)
        if text is None:
            return "stopped", result
        run = json.loads(text)
        result["run"] = run
        lines = []
        for lr in run["lines"]:
            k = index.get(str(lr["line"]))
            info = infos[k] if k is not None else {"id": lr["line"], "name": lr["name"], "bands": []}
            lines.append({"info": info, "planned": lr["planned"], "sweep": [], "sweeping": sweep})
    result["lines"] = lines
    if not sweep:
        return "done", result

    def stop_sweeping() -> tuple[Outcome, dict[str, Any]]:
        for line in lines:
            line["sweeping"] = False
        return "stopped", result

    shared = parallel.Shared(reporter)

    def sweep_line(line: dict[str, Any]) -> bool | None:
        """Sweep one line's frequencies; True when done, None when stopped."""
        li = index.get(str(line["info"]["id"]))
        if li is None or line.get("swept"):
            with shared.lock:
                line["sweeping"] = False
            return True
        works = line["planned"]["verdict"] in WORKING
        shared.report({"step": "sweeping", "line": line["info"]["name"]}, result)
        if shared.should_stop():
            return None
        headways: list[float] = json.loads(kernel.sweep_headways(p, li, works))
        for n, h in enumerate(headways, start=1):
            if n <= len(line["sweep"]):
                continue  # done before the run was stopped
            if shared.should_stop():
                return None
            shared.report(
                {
                    "step": "sweeping",
                    "line": line["info"]["name"],
                    "headway_s": h,
                    "n": n,
                    "total": len(headways),
                },
                result,
            )
            # The kernel asks between its runs here too, so Pause and Stop take effect within one run.
            point = kernel.sweep_point(p, li, h, shared.should_stop)
            if point is None:
                return None
            with shared.lock:
                line["sweep"].append(json.loads(point))
            # Shorter headways only get harder: stop after two in a row that do not fit.
            last = line["sweep"][-2:]
            if works and len(last) == 2 and all(x["verdict"] == "not_enough_capacity" for x in last):
                break
            # A line that does not work because its trains lock each other up (a deadlock in the run
            # without delays) at the planned frequency and again at the first longer headway will not run at
            # the next ones either: the deadlock is in the layout or the timetable, not in the frequency.
            if not works and deadlocks(line["planned"]) and deadlocks(line["sweep"][-1]):
                break
        with shared.lock:
            line["sweeping"] = False
            line["swept"] = True
        return True

    # The lines' sweeps are independent: several run at once (each point keeps its own settings and seed, so
    # the points are the same as one line after another).
    if parallel.map_until(lines, sweep_line, side_by_side or parallel.checks_at_once()) is None:
        return stop_sweeping()
    for line in lines:
        line.pop("swept", None)
    return "done", result


KernelLoader = Callable[[str, str], CapacityKernel]
