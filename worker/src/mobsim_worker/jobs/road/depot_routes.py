"""Depot runs in the road run: buses find their way from the depot to the first stop, and back, in traffic.

A line's pull-out and pull-in runs are drawn in the street line tool; they are the planner's estimate. In the
road run a vehicle with a depot does not follow them (``service.plan_line`` leaves them out of its route):

- **Planned.** Its route from its slot, out through the depot gate, to the first stop, and from the last stop
  back to its slot, is the shortest way buses may drive (bus lanes, turn bans, one-ways and vehicle limits are
  in the SUMO network).
- **Driven.** When it leaves its slot, and again when it leaves the last stop for the depot, SUMO finds the
  quickest way with the traffic as it is then (``findRoute`` on the travel times it has measured on each
  street), and the vehicle takes it. Standing in a jam on the way (``JAM_S``) it looks again, at most every
  ``REROUTE_EVERY_S``. Only the depot run changes: from the first stop on, the vehicle keeps its line's route.
- **Reported.** Each line's depot runs as driven against the drawn ones, and how often a vehicle took another
  way than it had planned.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

#: SUMO's routing mode that uses the travel times measured on each street (``ROUTING_MODE_AGGREGATED``).
ROUTING_AGGREGATED = 1

#: Standing this long on a depot run (outside a stop) is a jam: the vehicle looks for another way, s.
JAM_S = 60.0

#: Least time between two looks for another way by one vehicle, s.
REROUTE_EVERY_S = 60.0

#: Below this a vehicle stands, m/s.
STANDING_MPS = 0.5


@dataclass
class DepotRun:
    """One vehicle's depot runs: where its first and last stops are on its route, and what it drove."""

    vid: str
    line: int
    #: Route edges from the first stop's edge to the end of the route (the first stop's edge is
    #: ``route[len(route) - first_from_end]``); the part before it is the pull-out run, which may change.
    first_from_end: int
    #: The same for the last stop (back at the first stop after the last trip); the part after it is the
    #: pull-in run.
    last_from_end: int
    #: Length of the drawn pull-out and pull-in runs, m (None: not drawn, or not on the run's streets).
    out_drawn_m: float | None = None
    in_drawn_m: float | None = None
    #: Driven, m: from the slot to the first stop's street, and from the last stop's street to the end.
    out_m: float | None = None
    in_m: float | None = None
    #: Phase: ``slot`` (not yet left), ``out``, ``service``, ``in``, ``done`` (back) or ``gone`` (left the
    #: run another way, e.g. taken out stuck).
    phase: str = "slot"
    at_last: bool = False
    #: Whether the run it is on now has been routed with the traffic (on a junction it waits for a street).
    routed: bool = False
    in_from_m: float = 0.0
    stood_since: float | None = None
    looked_at: float = -1e9
    rerouted: int = 0


class DepotRouter:
    """Routes the depot runs of the line vehicles in traffic (a hook of ``sim.run_sumo``)."""

    def __init__(self, runs: Sequence[DepotRun]) -> None:
        """Watch these vehicles' depot runs."""
        self.runs = {r.vid: r for r in runs}
        self._running: set[str] = set()

    @property
    def on(self) -> bool:
        """Whether there is anything to route."""
        return bool(self.runs)

    def step(self, libsumo: Any, t: float, step_s: float) -> None:
        """Follow each running vehicle along its runs; route its depot runs when it starts one or is stuck."""
        for vid in libsumo.simulation.getDepartedIDList():
            if vid in self.runs:
                self._running.add(vid)
        for vid in libsumo.simulation.getArrivedIDList():
            if vid in self._running:
                self._running.discard(vid)
                r = self.runs[vid]
                # Left the run at the end of its route: its last measured distance stands.
                r.phase = "done" if r.phase == "in" else "gone"
        for vid in list(self._running):
            try:
                self._follow(libsumo, self.runs[vid], t)
            except libsumo.TraCIException:
                # Taken out of the run during this step (stuck, or held up at its slot).
                self._running.discard(vid)
                self.runs[vid].phase = "gone"

    def _follow(self, libsumo: Any, r: DepotRun, t: float) -> None:
        if r.phase in ("done", "gone"):
            return
        route = libsumo.vehicle.getRoute(vid := r.vid)
        idx = int(libsumo.vehicle.getRouteIndex(vid))
        first, last = len(route) - r.first_from_end, len(route) - r.last_from_end
        stopped = bool(libsumo.vehicle.getStopState(vid) & 1)
        if r.phase == "slot":
            if stopped or float(libsumo.vehicle.getSpeed(vid)) < STANDING_MPS:
                return
            r.phase = "out"
        if r.phase == "out":
            if idx >= first:
                r.out_m = float(libsumo.vehicle.getDistance(vid))
                r.phase = "service"
            elif not r.routed:
                # Leaving its slot: the quickest way to the first stop with the traffic as it is now.
                r.routed = self._route(libsumo, r, t, route, idx, first)
            else:
                self._unjam(libsumo, r, t, route, idx, first, stopped)
            return
        if r.phase == "service":
            # Past the last stop's street, or gone from the last stop on it.
            if idx == last and stopped:
                r.at_last = True
            if idx > last or (r.at_last and not stopped):
                r.phase = "in"
                r.routed = False
                r.in_from_m = float(libsumo.vehicle.getDistance(vid))
                r.in_m = 0.0
            else:
                return
        # Pull-in: keep the distance driven, and look for another way when stuck.
        r.in_m = float(libsumo.vehicle.getDistance(vid)) - r.in_from_m
        if stopped and idx == len(route) - 1:
            r.phase = "done"  # Parked in its slot.
        elif not r.routed:
            # Leaving the last stop: the quickest way back to the depot with the traffic as it is now.
            r.routed = self._route(libsumo, r, t, route, idx, len(route) - 1)
        else:
            self._unjam(libsumo, r, t, route, idx, len(route) - 1, stopped)

    def _unjam(
        self, libsumo: Any, r: DepotRun, t: float, route: Sequence[str], idx: int, target: int, stopped: bool
    ) -> None:
        if stopped or float(libsumo.vehicle.getSpeed(r.vid)) >= STANDING_MPS:
            r.stood_since = None
            return
        if r.stood_since is None:
            r.stood_since = t
        elif t - r.stood_since >= JAM_S and t - r.looked_at >= REROUTE_EVERY_S:
            self._route(libsumo, r, t, route, idx, target)

    @staticmethod
    def _route(libsumo: Any, r: DepotRun, t: float, route: Sequence[str], idx: int, target: int) -> bool:
        """Take the quickest way from where the vehicle is to ``route[target]``; keep the route after it.

        Returns:
            Whether it looked (False on a junction, where it cannot change its way: it looks again later).
        """
        if not 0 <= idx < target < len(route):
            return True  # Already on the target's street: nothing to choose.
        here = str(libsumo.vehicle.getRoadID(r.vid))
        if here.startswith(":") or here != route[idx]:
            return False
        r.looked_at = t
        found = libsumo.simulation.findRoute(
            here, route[target], vType=libsumo.vehicle.getTypeID(r.vid), routingMode=ROUTING_AGGREGATED
        )
        edges = [str(e) for e in found.edges]
        same = edges == list(route[idx : target + 1])
        if not edges or edges[0] != here or edges[-1] != route[target] or same:
            return True
        try:
            libsumo.vehicle.setRoute(r.vid, [*edges, *route[target + 1 :]])
        except libsumo.TraCIException:
            return True  # A way SUMO refuses (a stop it could no longer reach): it keeps its route.
        r.rerouted += 1
        return True

    def results(self) -> dict[int, dict[str, Any]]:
        """Each line's depot runs: drawn and driven lengths (mean of its vehicles, m) and the reroutes."""
        by_line: dict[int, list[DepotRun]] = {}
        for r in self.runs.values():
            by_line.setdefault(r.line, []).append(r)
        out: dict[int, dict[str, Any]] = {}
        for line, runs in by_line.items():
            out[line] = {
                "out_drawn_m": _mean([r.out_drawn_m for r in runs]),
                "out_m": _mean([r.out_m for r in runs]),
                "in_drawn_m": _mean([r.in_drawn_m for r in runs]),
                "in_m": _mean([r.in_m for r in runs if r.phase == "done"]),
                "rerouted": sum(r.rerouted for r in runs),
            }
        return out


def _mean(xs: Sequence[float | None]) -> float | None:
    vals = [x for x in xs if x is not None]
    return round(sum(vals) / len(vals), 1) if vals else None


def router_for(vehicles: Sequence[Any]) -> DepotRouter:
    """A router for the line vehicles with depot runs (``service.TransitVehicle`` with ``first_from_end``)."""
    return DepotRouter(
        [
            DepotRun(
                vid=v.id,
                line=v.line,
                first_from_end=v.first_from_end,
                last_from_end=v.last_from_end,
                out_drawn_m=v.out_drawn_m,
                in_drawn_m=v.in_drawn_m,
            )
            for v in vehicles
            if v.first_from_end > 0
        ]
    )
