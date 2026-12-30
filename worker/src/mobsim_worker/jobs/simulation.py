"""Simulations of the Sim Lab: the whole system run on the server, saved with the project.

A simulation runs either one period of a day (a test) or the **full simulation**: every simulation year, every
day type and the whole service day. It chains the engines the Sim Lab already has, one step at a time:

* ``ridership`` first, when the run has a demand model input (the API adds it when *Ridership* is on): the
  four-step demand model (``demand/model.py``) on the project's zones and published lines, its quick mode
  (``demand/quick.py``) in a test of one period. Its whole result is saved as the part ``ridership-result``
  and its summary (``RIDERSHIP_SUMMARY``) kept as the simulation's ``ridership``; when the model refuses its
  input, the rest runs without it and ``ridership_note`` says why.
* ``calendar``: the rail service of each day type over its service day, with the weather variants, expanded
  over the simulation years (``jobs/calendar.py``). The day figures (vehicle-km, passengers, energy, cost)
  come from the web app; without the ridership estimate the passengers come as null.
* ``movement`` per day type: where every train is, frame by frame, over the service day, as planned and run
  without random delays (the kernel's replay). Saved as a part of the run, for the replay of any day of the
  simulation years: a day shows the movement of its day type.
* ``capacity`` per period of the day, when *Find maximum capacity* is on: the period run with the frequency
  sweep of every line (``jobs/capacity.py``). In a test of one period, that period is run with or without it.
* ``road`` per street peak, when *Simulate street peaks* is on: the street lines and the background traffic in
  SUMO (``jobs/road/job.py``), at most two (the second's street lines come in the scenario's ``second``),
  with conflicts between vehicles when *Count conflicts* is on. Its replay is saved as a part of the run.
* ``ferry`` per period of the day (the test's period in a test of one period), when the run has ferry lines
  (``ferries``): each line's timetable run with late starts and the piers' berths (``jobs/ferry.py``).

Each finished step is listed in the result (``steps_done``) with what it found, so a paused run that is
started again goes on with the next step instead of starting over. Pausing and stopping take effect between
steps, or inside a step where the engine asks (the rail kernel between its runs, SUMO as it simulates). A
capacity step cut short keeps what it found so far (``partial``) and goes on from its next sweep point on
resume, and a calendar step goes on with the days it had not finished (``days_done``). A movement step is
one kernel replay that cannot stop part way; on resume, a day type with the same lines and service day as one
done before the pause reads that one's saved movement instead of running it again. A street peak goes on from
its last checkpoint (``checkpoints``, ``road/checkpoint.py``). Any other step cut short (Ridership, ferries)
is run again. How long each finished step took is kept in ``timings``.

A step that fails raises ``StepFailed``, which carries the result with every step finished before it and
the failed step's key (``failed_step``), so the run keeps them, and a message that names the step.
"""

from __future__ import annotations

import gzip
import json
import math
import os
import re
import time
from collections.abc import Callable, Mapping
from typing import Any

import structlog

from mobsim_worker.jobs.calendar import DAY_TYPES, run_calendar
from mobsim_worker.jobs.capacity import CapacityKernel, Outcome, Reporter, run_capacity
from mobsim_worker.jobs.ferry import run_ferries
from mobsim_worker.jobs.sweep import VERDICTS

#: One day, s.
DAY_S = 86_400.0

log = structlog.get_logger("mobsim_worker")

#: Seconds between two frames of the rail movement.
DEFAULT_FRAME_S = 10.0

#: Builds the kernel for a network (JSON text, or the example's name) and, when given, its own service lines.
KernelFactory = Callable[..., CapacityKernel]

#: Runs a road simulation: settings, scenario, street tiles, reporter → outcome, result, gzipped replay.
RoadRunner = Callable[[Any, Any, list[str], Any], tuple[str, dict[str, Any], bytes | None]]

#: What the simulation's result keeps of the Ridership step's demand model result; the whole is the part
#: ``ridership-result``.
RIDERSHIP_SUMMARY = ("version", "uncalibrated", "zones_count", "totals", "notes", "quick", "calibration")

#: Name a saved part must have (db/migrations/0041_simulation_runs.sql, ``run_replay_part.part``): a word, a
#: hyphen and a name; the database refuses any other, and the step that saves it fails.
PART_NAME = re.compile(r"^[a-z]+-[a-z0-9_]{1,40}$")

#: The part that keeps the Ridership step's whole demand model result.
RIDERSHIP_PART = "ridership-result"

#: Saves a part of the run (its name and gzipped JSON) as soon as its step is done.
SavePart = Callable[[str, bytes], None]

#: Runs the demand model for the Ridership step: reporter → outcome, result, and its car trips as the road
#: simulator's matrix (``demand_matrix.car_matrix``), or None when it gave none.
RidershipRunner = Callable[[Any], tuple[str, dict[str, Any], dict[str, Any] | None]]

#: Reads a part the run saved (gzipped JSON), or None when it has none of that name.
LoadPart = Callable[[str], bytes | None]

#: The part that keeps the Ridership step's car trips for the street peaks, so a resumed run still has them.
CARS_PART = "ridership-cars"


class StepFailed(Exception):  # noqa: N818 (it names what happened)
    """A step of the simulation failed.

    The message names the step; ``result`` keeps the steps done before it.
    """

    def __init__(self, message: str, result: dict[str, Any]) -> None:
        """Keep the message and the result the run had when the step failed."""
        super().__init__(message)
        self.result = result


def readable(e: BaseException) -> str:
    """An error's message, or what kind of error it was when it has none (a bare ``AssertionError``)."""
    text = str(e).strip()
    if text:
        return text
    if isinstance(e, AssertionError):
        return "an internal check failed (AssertionError)"
    return f"an unexpected error ({type(e).__name__})"


#: How a step is named in a failed run's message.
STEP_NAMES = {
    "ridership": "Ridership",
    "calendar": "Calendar",
    "movement": "Movement",
    "capacity": "Capacity",
    "road": "Street peak",
    "ferry": "Ferries",
}


def step_name(step: Mapping[str, Any]) -> str:
    """The step's name with its day type, period or peak, such as ``Street peak am``."""
    which = step.get("day_type") or step.get("period") or step.get("peak")
    name = STEP_NAMES.get(str(step["kind"]), str(step["kind"]))
    return f"{name} {which}" if which else name


class _StepReporter:
    """Passes a step's own progress on with the simulation's step number, so the console shows both.

    With ``keep`` (the step's key), what the step has found so far is kept in the simulation's result as
    ``partial``, so a resumed run can go on inside the step.
    """

    def __init__(
        self, outer: Reporter, step: dict[str, Any], result: dict[str, Any], keep: str | None = None
    ) -> None:
        self.outer = outer
        self.step = step
        self.result = result
        self.keep = keep

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        if self.keep is not None and result.get("run"):
            self.result["partial"] = {"key": self.keep, "found": result}
        self.outer.report({**self.step, "detail": step}, self.result)

    def should_stop(self) -> bool:
        return self.outer.should_stop()


def steps_of(
    settings: Mapping[str, Any], has_rail: bool, has_road: bool, has_ridership: bool = False
) -> list[dict[str, Any]]:
    """The steps of a simulation, in the order they run.

    Args:
        settings: The stored input: ``scope`` (``full``, or ``period`` with ``from_s`` and ``to_s``),
            ``checks`` (``max_capacity``, ``ridership``, ``street_peaks``, ``conflicts``), ``plan`` (the
            calendar plan), ``periods`` (the periods of the day: ``id``, ``from_s``, ``to_s``) and
            ``street_peaks`` (same); ``ferries`` the ferry lines (``jobs/ferry.py``).
        has_rail: Whether the project has rail service to run.
        has_road: Whether the run has street lines and street tiles for the road simulator.
        has_ridership: Whether the run has a demand model input for the Ridership step.

    Returns:
        Each step's ``key`` (unique, for resuming), ``kind`` and what it runs.
    """
    checks = settings.get("checks") or {}
    scope = settings.get("scope") or {"kind": "full"}
    has_ferry = bool(settings.get("ferries"))
    steps: list[dict[str, Any]] = []
    # The riders come first: the steps after them can use them.
    if has_ridership:
        steps.append({"key": "ridership", "kind": "ridership"})
    if scope.get("kind") == "period":
        window = {"from_s": float(scope["from_s"]), "to_s": float(scope["to_s"])}
        if has_rail:
            steps.append({"key": "capacity:test", "kind": "capacity", "period": "test", **window})
            steps.append({"key": "movement:test", "kind": "movement", "day_type": "weekday", **window})
        if has_road and checks.get("street_peaks"):
            steps.append({"key": "road:test", "kind": "road", "peak": "test", **window})
        if has_ferry:
            steps.append({"key": "ferry:test", "kind": "ferry", "period": "test", **window})
        return steps
    plan = settings.get("plan") or {}
    if plan and (has_rail or plan.get("periods")):
        steps.append({"key": "calendar", "kind": "calendar"})
    if has_rail:
        counted = {
            k.split(".", 1)[0]
            for p in plan.get("periods") or []
            for k, n in p["counts"].items()
            if float(n) > 0
        }
        for dt in DAY_TYPES:
            if dt in counted and dt in (plan.get("day_types") or {}):
                d = plan["day_types"][dt]
                steps.append(
                    {
                        "key": f"movement:{dt}",
                        "kind": "movement",
                        "day_type": dt,
                        "from_s": float(d["from_s"]),
                        "to_s": float(d["to_s"]),
                    }
                )
        if checks.get("max_capacity"):
            for p in settings.get("periods") or []:
                steps.append(
                    {
                        "key": f"capacity:{p['id']}",
                        "kind": "capacity",
                        "period": str(p["id"]),
                        "from_s": float(p["from_s"]),
                        "to_s": float(p["to_s"]),
                    }
                )
    if has_road and checks.get("street_peaks"):
        for p in settings.get("street_peaks") or []:
            steps.append(
                {
                    "key": f"road:{p['id']}",
                    "kind": "road",
                    "peak": str(p["id"]),
                    "from_s": float(p["from_s"]),
                    "to_s": float(p["to_s"]),
                }
            )
    if has_ferry:
        for p in settings.get("periods") or []:
            steps.append(
                {
                    "key": f"ferry:{p['id']}",
                    "kind": "ferry",
                    "period": str(p["id"]),
                    "from_s": float(p["from_s"]),
                    "to_s": float(p["to_s"]),
                }
            )
    return steps


def run_simulation(
    factory: KernelFactory | None,
    network: str | None,
    settings: Mapping[str, Any],
    reporter: Reporter,
    save_part: SavePart,
    road: RoadRunner | None = None,
    scenario: Mapping[str, Any] | None = None,
    tiles: list[str] | None = None,
    before: Mapping[str, Any] | None = None,
    ridership: RidershipRunner | None = None,
    load_part: LoadPart | None = None,
    rail_lines: Callable[[], str] | None = None,
    checkpoints: str | None = None,
) -> tuple[Outcome, dict[str, Any]]:
    """Run a simulation, or go on with a paused one.

    Args:
        factory: Builds the rail kernel for the network and, for a day type with its own times, its own lines;
            None when the project has no rail service.
        network: The rail network (JSON text), or None.
        settings: The stored input (see ``steps_of``); ``params`` are the rail settings (``CapacityParams``)
            and ``road`` the road simulator's (``warmup_s``, ``seed``, ``step_s``); ``frame_s`` the seconds
            between frames of the rail movement.
        reporter: Gets the progress after every step and says when to stop (cancelled, paused, or the worker
            is stopping).
        save_part: Saves the movement of a day type or the replay of a street peak as soon as it is done.
        road: Runs the road simulator; None when the worker has none.
        scenario: The road simulator's scenario (street lines, depots, street setup, traffic), or None.
        tiles: The street tiles the scenario needs.
        before: The result saved when the run was paused: its finished steps are not run again.
        ridership: Runs the demand model for the Ridership step; None without a demand model input. Its car
            trips are the street peaks' background traffic when the scenario has no car matrix of its own.
        load_part: Reads a saved part, for the car trips of a Ridership step done before the run was paused.
        rail_lines: The rail lines the kernels run now (with the Ridership step's dwells once it has run), for
            the trams of a street peak: a scenario's ``trams`` of ``{"from_rail": true}`` becomes this run's
            railway (``network``, these lines and ``params``), so the street peaks' trams run the same
            timetable as the rail steps. Without rail, the trams are left out.
        checkpoints: The run's folder for the street peaks' checkpoints (a folder per peak), so a peak cut
            short goes on from its last one when the run is resumed (``road/checkpoint.py``); None: none kept.

    Returns:
        ``"done"`` or ``"stopped"``, with the result: ``steps`` (every step, in order), ``steps_done`` (their
        keys), ``ridership`` (the summary of the demand model's result, or null), ``calendar`` (the calendar
        run's result), ``capacity`` (per period), ``road`` (per street peak, without its replay), ``ferry``
        (per period, when the run has ferry lines), ``parts``
        (the saved parts' names), ``ridership_note`` (why the Ridership step did not run, when it did not) and
        ``verdict`` (the worst of the rail verdicts, or null).
    """
    checks = settings.get("checks") or {}
    has_rail = factory is not None and network is not None
    has_road = road is not None and scenario is not None and bool(tiles)
    steps = steps_of(settings, has_rail, has_road, ridership is not None)
    prior = dict(before or {})
    prior_done = set(prior.get("steps_done") or [])
    result: dict[str, Any] = {
        "steps": [{k: v for k, v in s.items() if k != "key"} | {"key": s["key"]} for s in steps],
        "steps_done": list(prior.get("steps_done") or []),
        "ridership": prior.get("ridership"),
        "calendar": prior.get("calendar"),
        "capacity": dict(prior.get("capacity") or {}),
        "road": dict(prior.get("road") or {}),
        "ferry": dict(prior.get("ferry") or {}),
        "parts": list(prior.get("parts") or []),
        "checks": {
            k: bool(checks.get(k)) for k in ("max_capacity", "ridership", "street_peaks", "conflicts")
        },
        "verdict": prior.get("verdict"),
        "timings": dict(prior.get("timings") or {}),
    }
    if prior.get("partial"):
        result["partial"] = prior["partial"]
    # Why the API could not give the Ridership step its input (the page says so; the riders then come from the
    # ridership estimate).
    if settings.get("ridership_note"):
        result["ridership_note"] = str(settings["ridership_note"])
    params = {k: v for k, v in dict(settings.get("params") or {}).items() if k not in ("from_s", "to_s")}
    frame_s = float(settings.get("frame_s") or DEFAULT_FRAME_S)
    kernels: dict[str | None, CapacityKernel] = {}
    # The gzipped replay of each day's movement run so far, by its own lines and service day.
    movements: dict[tuple[str | None, float, float], bytes] = {}

    def kernel(own: str | None = None) -> CapacityKernel:
        if own not in kernels:
            kernels[own] = factory(network, own) if own is not None else factory(network)  # type: ignore[misc]
        return kernels[own]

    def calendar_kernel(net: str, own: str | None = None) -> CapacityKernel:
        """The calendar's kernel of a network.

        The shared one for the project's network; a new one for a heat variant's capped network (the calendar
        keeps those itself), so its speed and overhead line caps apply.
        """
        if net == network:
            return kernel(own)
        return factory(net, own) if own is not None else factory(net)  # type: ignore[misc]

    # Each street peak's run starts its warm-up before the peak (the road job's ``warmup_s``, 30 min by
    # default), and its background cars drive from then on.
    warmup = float(dict(settings.get("road") or {}).get("warmup_s", 1800.0))
    road_windows = [(float(s["from_s"]) - warmup, float(s["to_s"])) for s in steps if s["kind"] == "road"]
    cars: dict[str, Any] | None = None
    if CARS_PART in result["parts"] and load_part is not None:
        saved = load_part(CARS_PART)
        cars = json.loads(gzip.decompress(saved)) if saved else None

    def movement_of(step: Mapping[str, Any]) -> tuple[str | None, float, float]:
        """What a movement step runs: its day type's own lines (or None) and its service day."""
        own = None
        if step["key"] != "movement:test":
            own = settings["plan"]["day_types"].get(step["day_type"], {}).get("lines")
        return own, step["from_s"], step["to_s"]

    def movement_part(step: Mapping[str, Any]) -> str:
        return f"movement-{step['day_type']}" if step["key"] != "movement:test" else "movement-test"

    def saved_movement(same: tuple[str | None, float, float]) -> bytes | None:
        """The movement a step done before the pause saved for the same lines and service day, if any."""
        if load_part is None:
            return None
        for s in steps:
            if s["kind"] != "movement" or s["key"] not in prior_done or movement_of(s) != same:
                continue
            name = movement_part(s)
            if name not in result["parts"]:
                continue
            data = load_part(name)
            if data:
                movements[same] = data
                return data
        return None

    def run_step(step: dict[str, Any], inner: _StepReporter) -> bool:
        """Run one step; True when it was stopped before it finished."""
        nonlocal cars
        kind = step["kind"]
        if kind == "ridership":
            if ridership is None:  # steps_of leaves the step out without a demand model input
                return False
            try:
                outcome, found, matrix = ridership(inner)
            except (ValueError, RuntimeError) as e:
                # The demand model refused its input, or this worker has none: the rest of the simulation runs
                # without it, and the note says why.
                result["ridership_note"] = str(e)
            else:
                if outcome != "done":
                    return True
                # The whole result is a part of its own; the simulation's result keeps the summary, so each
                # progress report of the later steps stays small.
                save_part(RIDERSHIP_PART, gzip.compress(json.dumps(found).encode()))
                if RIDERSHIP_PART not in result["parts"]:
                    result["parts"].append(RIDERSHIP_PART)
                result["ridership"] = {k: found[k] for k in RIDERSHIP_SUMMARY if k in found}
                cars = _peak_cars(matrix, road_windows)
                if cars is not None:
                    save_part(CARS_PART, gzip.compress(json.dumps(cars).encode()))
                    if CARS_PART not in result["parts"]:
                        result["parts"].append(CARS_PART)
        elif kind == "calendar":
            partial = result.get("partial") or {}
            kept = partial.get("found") if partial.get("key") == step["key"] else None
            outcome, cal = run_calendar(
                calendar_kernel if has_rail else None,
                {"params": params, "plan": settings["plan"]},
                inner,
                network if has_rail else None,
                days_done=(kept or {}).get("days_done"),
            )
            if outcome != "done":
                return True
            result["calendar"] = cal
            result.pop("partial", None)
        elif kind == "movement":
            own = movement_of(step)[0]
            # Day types with the same service lines over the same service day move the same way: the replay
            # of the first is saved for the others too, instead of running the day again (each took 25 s on
            # the Damascus example, tools/sim-benchmark).
            same = (own, step["from_s"], step["to_s"])
            data = movements.get(same)
            if data is None:
                # A resumed run: a day type done before the pause with the same lines and day saved it.
                data = saved_movement(same)
            if data is None:
                text = kernel(own).replay(
                    json.dumps({**params, "from_s": step["from_s"], "to_s": step["to_s"]}), frame_s
                )
                data = gzip.compress(text.encode())
                movements[same] = data
            name = movement_part(step)
            save_part(name, data)
            if name not in result["parts"]:
                result["parts"].append(name)
        elif kind == "capacity":
            sweep = bool(checks.get("max_capacity"))
            partial = result.get("partial") or {}
            outcome, cap = run_capacity(
                kernel(),
                {**params, "from_s": step["from_s"], "to_s": step["to_s"]},
                sweep,
                inner,
                partial.get("found") if partial.get("key") == step["key"] else None,
            )
            if outcome != "done":
                return True
            result["capacity"][step["period"]] = cap
            result.pop("partial", None)
        elif kind == "road":
            wanted = _peak_scenario(scenario or {}, settings, step["peak"])
            traffic = dict(wanted.get("traffic") or {})
            if cars is not None and not traffic.get("matrix"):
                # The street peaks drive the Ridership step's car trips (cars an hour between its zones).
                wanted["traffic"] = {**traffic, "matrix": cars}
            asked = wanted.get("trams")
            if isinstance(asked, Mapping) and asked.get("from_rail"):
                if has_rail and rail_lines is not None and rail_lines():
                    wanted["trams"] = {"topology": network, "lines": rail_lines(), "params": params}
                else:
                    wanted.pop("trams", None)
            if checks.get("conflicts"):
                wanted["conflicts"] = wanted.get("conflicts") or {}
            else:
                wanted.pop("conflicts", None)
            road_settings = {
                "params": {**dict(settings.get("road") or {}), "from_s": step["from_s"], "to_s": step["to_s"]}
            }
            if checkpoints:
                road_settings["params"]["checkpoints"] = os.path.join(
                    checkpoints, step["key"].replace(":", "-")
                )
            if road is None:  # steps_of leaves road steps out without a road simulator
                return False
            ended, found, replay = road(road_settings, wanted, list(tiles or []), inner)
            if ended != "done":
                return True
            result["road"][step["peak"]] = found
            if replay is not None:
                name = f"road-{step['peak']}"
                save_part(name, replay)
                result["parts"].append(name)
        elif kind == "ferry":
            result["ferry"][step["period"]] = run_ferries(
                list(settings.get("ferries") or []), params, step["from_s"], step["to_s"]
            )
        return False

    total = len(steps)
    for n, step in enumerate(steps, start=1):
        if step["key"] in result["steps_done"]:
            continue
        if reporter.should_stop():
            return "stopped", result
        shown = {"step": step["kind"], "key": step["key"], "n": n, "total": total}
        reporter.report(shown, result)
        keep = step["key"] if step["kind"] in ("capacity", "calendar") else None
        inner = _StepReporter(reporter, shown, result, keep)
        started = time.monotonic()
        try:
            stopped = run_step(step, inner)
        except Exception as e:
            result["failed_step"] = step["key"]
            log.warning(
                "simulation step failed",
                step=step["key"],
                seconds=round(time.monotonic() - started, 1),
                error=readable(e),
                error_type=type(e).__name__,
            )
            raise StepFailed(f"{step_name(step)} failed: {readable(e)}", result) from e
        if stopped:
            return "stopped", result
        seconds = round(time.monotonic() - started, 1)
        result["timings"][step["key"]] = seconds
        log.info("simulation step done", step=step["key"], seconds=seconds)
        result["steps_done"].append(step["key"])
        result["verdict"] = _verdict(result)
        reporter.report({**shown, "done": True}, result)
    return "done", result


def _peak_cars(matrix: Mapping[str, Any] | None, windows: list[tuple[float, float]]) -> dict[str, Any] | None:
    """The car matrix's periods that overlap a street peak; None without a matrix, peak or car trip in it.

    The periods are one day's; a peak after midnight (24:00 and later) takes the next day's, as the road run
    does (``road/matrix.py`` ``matrix_trips``).
    """
    if not matrix or not windows:
        return None
    periods = [
        p
        for p in matrix.get("periods") or []
        if p.get("trips")
        and any(
            float(p["from_s"]) + k * DAY_S < b and a < float(p["to_s"]) + k * DAY_S
            for a, b in windows
            for k in range(math.floor(a / DAY_S), math.ceil(b / DAY_S))
        )
    ]
    if not periods:
        return None
    return {"zones": list(matrix.get("zones") or []), "periods": periods}


def _peak_scenario(scenario: Mapping[str, Any], settings: Mapping[str, Any], peak: str) -> dict[str, Any]:
    """The scenario of one street peak: the first peak's lines, or the second peak's (``second``).

    The web app builds the street lines' departures for the first street peak and, as a road run of both peaks
    does, those of the second peak in ``second``; each peak runs on its own here.
    """
    wanted = {k: v for k, v in scenario.items() if k != "second"}
    peaks = [str(p["id"]) for p in settings.get("street_peaks") or []]
    second = scenario.get("second")
    if len(peaks) > 1 and peak == peaks[1] and isinstance(second, Mapping):
        wanted["lines"] = list(second.get("lines") or [])
    return wanted


def _verdict(result: Mapping[str, Any]) -> str | None:
    """The worst rail verdict found so far: the calendar's and each period's."""
    found: list[str] = []
    cal = result.get("calendar") or {}
    if (cal.get("run") or {}).get("verdict"):
        found.append(cal["run"]["verdict"])
    for cap in (result.get("capacity") or {}).values():
        v = ((cap or {}).get("run") or {}).get("verdict")
        if v:
            found.append(v)
    known = [v for v in found if v in VERDICTS]
    return max(known, key=VERDICTS.index) if known else (found[0] if found else None)
