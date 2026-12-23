"""The ferry part of a simulation: each ferry line's timetable run over a period, again and again.

A ferry line (the water route kit, ``crates/mode-kits/src/water.rs``) sails its calls one way and back, a
departure from each end every headway. Its vessels are as many as the round trip with the layover needs at
that headway, and the slack this leaves is shared between the two ends, as the kit does. Each vessel runs the
round trip again and again:

* it leaves a pier no earlier than the timetable says: at a call on the way after its dwell, at an end after
  the shortest turnaround (``turn_s``), so the layover's slack soaks up delay;
* a trip that starts in the period starts late with the project's stability values, as the rail test does:
  ``delayed_share`` of the trips, by a delay drawn with mean ``primary_delay_mean_s`` and capped at
  ``primary_delay_max_s``;
* it needs a free berth at each pier (the pier's ``berths``); when every berth is taken it waits off the pier
  until one is free, and that wait is a hold.

The figures count the departures in the period over every run (``stability_runs``): how many leave on time
(``late_threshold_s``), the mean and 95th percentile delay, the berth holds, and whether delays die out: the
mean delay of the departures in the last half of the recovery after the period stays under
``residual_delay_s``. Each line runs on its own: two lines calling at the same pier each have its berths.
"""

from __future__ import annotations

import heapq
import math
import random
from collections.abc import Mapping
from typing import Any

#: The rail test's defaults (``CapacityParams`` of crates/rail-sim/src/capacity.rs), for settings not given.
DEFAULTS = {
    "warmup_s": 1800.0,
    "recovery_s": 1800.0,
    "late_threshold_s": 120.0,
    "stability_runs": 8,
    "delayed_share": 0.2,
    "primary_delay_mean_s": 45.0,
    "primary_delay_max_s": 180.0,
    "residual_delay_s": 30.0,
    "seed": 1,
}

#: Most runs of one line, whatever the settings ask.
MAX_RUNS = 50


def _setting(params: Mapping[str, Any], key: str) -> float:
    value = params.get(key)
    return float(value) if isinstance(value, (int, float)) else float(DEFAULTS[key])


class _Call:
    """One call of a vessel's round trip: its pier, when it leaves, the shortest stay and the sail after."""

    __slots__ = ("depart", "first", "pier", "sail_s", "stay_s", "stop")

    def __init__(
        self, stop: int, pier: int, depart: float, stay_s: float, sail_s: float, first: bool
    ) -> None:
        self.stop = stop
        self.pier = pier
        #: Timetabled departure, as an offset from the vessel's first departure of the round trip.
        self.depart = depart
        self.stay_s = stay_s
        #: Sailing time to the next call (with berthing, as the kit's leg time).
        self.sail_s = sail_s
        #: Whether a trip starts here (the first call of a direction): it may start late.
        self.first = first


def _round_trip(line: Mapping[str, Any]) -> tuple[list[_Call], float, int, float]:
    """The calls of one round trip, the headway, the vessels and the round trip's length (the cycle).

    The calls are the forward direction from its first pier, then the backward direction from its first pier
    (where the forward one ended), each departure timed from the round trip's first departure.
    """
    headway = max(60.0, float(line["headway_s"]))
    dirs = [list(d) for d in line["directions"]][:2]
    stops = line["stops"]
    trips = [sum(float(s["run_s"]) + float(s["dwell_s"]) for s in d) for d in dirs]
    turn = max(0.0, float(line.get("turn_s") or 0.0))
    layover = max(float(line.get("layover_s") or 0.0), 2.0 * turn)
    need = sum(trips) + layover
    vessels = max(1, math.ceil(need / headway - 1e-9))
    cycle = vessels * headway
    end = (layover + cycle - need) / 2.0  # each end's layover, with half the slack
    calls: list[_Call] = []
    t = 0.0
    for d in dirs:
        for k, s in enumerate(d):
            t += float(s["run_s"]) if k else 0.0
            last = k + 1 == len(d)
            if last:
                continue  # the end: the next direction's first call
            dwell = float(s["dwell_s"]) if k else 0.0
            arrive_stay = turn if k == 0 else dwell
            t += dwell
            sail = float(d[k + 1]["run_s"])
            calls.append(
                _Call(int(s["stop"]), int(stops[int(s["stop"])]["pier"]), t, arrive_stay, sail, k == 0)
            )
        t += end
    return calls, headway, vessels, cycle


class _Period:
    """The settings of a line's runs over a period, and what the runs found."""

    def __init__(
        self, line: Mapping[str, Any], params: Mapping[str, Any], from_s: float, to_s: float
    ) -> None:
        self.calls, self.headway, self.vessels, self.cycle = _round_trip(line)
        self.berths = [max(1, int(p["berths"])) for p in line["piers"]]
        self.from_s = from_s
        self.to_s = to_s
        recovery = _setting(params, "recovery_s")
        # Every vessel is in its round trip a whole cycle before the warm-up, so both directions run then.
        self.start = from_s - _setting(params, "warmup_s") - self.cycle
        self.stop_at = to_s + recovery
        self.tail_from = to_s + recovery / 2.0
        self.share = min(1.0, max(0.0, _setting(params, "delayed_share")))
        self.mean = max(0.0, _setting(params, "primary_delay_mean_s"))
        self.cap = max(0.0, _setting(params, "primary_delay_max_s"))
        self.delays: list[float] = []
        self.tail: list[float] = []
        self.holds = [0] * len(self.berths)
        self.held = [0.0] * len(self.berths)
        self.peak = [0] * len(self.berths)
        self.trips = 0

    def run(self, rng: random.Random, first_run: bool) -> None:
        """One run: every vessel's round trips from before the warm-up to after the recovery."""
        # Events: (time, kind, order, vessel). Kind 0 departs a berth, 1 arrives at a pier: at the same moment
        # a berth is freed before the next vessel asks for it.
        events: list[tuple[float, int, int, int]] = []
        # Each vessel's round trip number, call index and timetabled departure from its current call.
        state: list[tuple[int, int, float]] = []
        for v in range(self.vessels):
            first = self.start + v * self.headway
            state.append((0, 0, first))
            # It comes alongside its first pier as long before its first departure as its turnaround takes.
            heapq.heappush(events, (first - self.calls[0].stay_s, 1, len(state), v))
        order = len(state)
        used = [0] * len(self.berths)
        waiting: list[list[tuple[int, float]]] = [[] for _ in self.berths]

        def berth(v: int, t: float, pier: int) -> None:
            nonlocal order
            used[pier] += 1
            self.peak[pier] = max(self.peak[pier], used[pier])
            rnd, idx, _ = state[v]
            c = self.calls[idx]
            sched = self.start + v * self.headway + rnd * self.cycle + c.depart
            leave = max(t + c.stay_s, sched)
            if c.first and self.from_s <= sched < self.to_s and self.mean > 0 and rng.random() < self.share:
                leave += min(self.cap, -self.mean * math.log(1.0 - rng.random()))
            state[v] = (rnd, idx, sched)
            order += 1
            heapq.heappush(events, (leave, 0, order, v))

        while events:
            t, kind, _, v = heapq.heappop(events)
            # Late departures timetabled before the end still count: a cycle later every one of them has left.
            if t > self.stop_at + self.cycle:
                break
            rnd, idx, sched = state[v]
            c = self.calls[idx]
            if kind == 1:
                if used[c.pier] < self.berths[c.pier]:
                    berth(v, t, c.pier)
                else:
                    waiting[c.pier].append((v, t))
                continue
            used[c.pier] -= 1
            if self.from_s <= sched < self.to_s:
                self.delays.append(t - sched)
                if c.first and first_run:
                    self.trips += 1
            elif self.tail_from <= sched < self.stop_at:
                self.tail.append(t - sched)
            state[v] = (rnd + 1, 0, sched) if idx + 1 == len(self.calls) else (rnd, idx + 1, sched)
            order += 1
            heapq.heappush(events, (t + c.sail_s, 1, order, v))
            if waiting[c.pier]:
                w, since = waiting[c.pier].pop(0)
                if self.from_s <= since < self.to_s:
                    self.holds[c.pier] += 1
                    self.held[c.pier] += t - since
                berth(w, t, c.pier)


def run_line(
    line: Mapping[str, Any], params: Mapping[str, Any], from_s: float, to_s: float
) -> dict[str, Any]:
    """Run one ferry line over a period.

    Args:
        line: ``id``, ``name``, ``color``, ``headway_s``, ``layover_s`` (both ends' layover per round trip,
            as planned), ``turn_s`` (the shortest turnaround at an end), ``stops`` (``name``, ``pier``: index
            into ``piers``), ``piers`` (``name``, ``berths``) and ``directions`` (two lists of ``stop``,
            ``run_s``, ``dwell_s``, as the journey planner rides it).
        params: The rail test's settings (``DEFAULTS``); missing ones take the defaults.
        from_s: Start of the period, seconds after midnight.
        to_s: End of the period.

    Returns:
        The line's figures (see ``run_ferries``).
    """
    p = _Period(line, params, from_s, to_s)
    runs = max(1, min(MAX_RUNS, int(_setting(params, "stability_runs"))))
    seed = int(_setting(params, "seed"))
    for run in range(runs):
        # A simulation's random delays, not a secret: the same seed gives the same figures.
        p.run(random.Random(seed * 1_000_003 + run), run == 0)  # noqa: S311
    late = _setting(params, "late_threshold_s")
    delays = sorted(p.delays)
    n = len(delays)
    residual = sum(p.tail) / len(p.tail) if p.tail else 0.0
    return {
        "id": str(line.get("id", "")),
        "name": str(line.get("name", "")),
        "color": str(line.get("color", "")),
        "headway_s": p.headway,
        "vessels": p.vessels,
        "cycle_s": p.cycle,
        "trips": p.trips,
        "per_hour": 3600.0 / p.headway,
        "departures": n,
        "punctuality": (sum(1 for d in delays if d <= late) / n) if n else 1.0,
        "mean_delay_s": (sum(delays) / n) if n else 0.0,
        "p95_delay_s": delays[min(n - 1, math.ceil(0.95 * n) - 1)] if n else 0.0,
        "residual_delay_s": residual,
        "recovers": residual <= _setting(params, "residual_delay_s"),
        "holds": sum(p.holds) / runs,
        "held_s": sum(p.held) / runs,
        "berths": [
            {
                "pier": i,
                "name": str(x.get("name", "")),
                "berths": p.berths[i],
                "peak": p.peak[i],
                "holds": p.holds[i] / runs,
                "held_s": p.held[i] / runs,
            }
            for i, x in enumerate(line["piers"])
        ],
        "runs": runs,
    }


def run_ferries(
    lines: list[Mapping[str, Any]], params: Mapping[str, Any], from_s: float, to_s: float
) -> dict[str, Any]:
    """Run every ferry line over a period.

    Returns:
        ``lines``: per line its ``headway_s``, ``vessels``, ``cycle_s`` (round trip with layover), ``trips``
        (trips that start in the period, both ways, one run), ``per_hour`` (departures an hour each way),
        ``punctuality`` (share of the period's departures no later than ``late_threshold_s``, all runs),
        ``mean_delay_s``, ``p95_delay_s``, ``residual_delay_s`` and ``recovers`` (whether delays die out),
        ``holds`` and ``held_s`` (vessels kept waiting for a berth in the period, and for how long, per run)
        and ``berths`` (the same per pier, with the most berths in use at once); and the settings it ran with.
    """
    return {
        "lines": [run_line(line, params, from_s, to_s) for line in lines],
        "late_threshold_s": _setting(params, "late_threshold_s"),
        "residual_delay_s": _setting(params, "residual_delay_s"),
    }
