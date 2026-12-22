"""Parked buses in the depot: there from the start of the run, in the way of the others, in a useful order.

Before, a street line vehicle came into the run at its slot only when it left, and left the run as soon as it
was back, so buses driving in the depot went through the places of parked ones. Now:

- **Parked from the start.** Each vehicle with a depot slot is in the run from its first second, standing in
  its slot (a SUMO stop on the lane, so it blocks the lane) until it is due to leave; after its last trip it
  stands in its slot again until the end of the run.
- **Leaving order.** On each depot lane the vehicles drive in at the lane's start and out at its end. The
  vehicles parked there at the start get the slots from the end of the lane in the order they leave, the
  first to leave nearest the way out, so none waits behind one that leaves later.
- **Coming back.** A vehicle coming back takes the slot farthest along the lane that it can still reach:
  short of every vehicle still parked there or back already, and stands there until the end. When no slot can
  be reached (a vehicle that leaves late stands near the lane's start), it counts as back once it reaches the
  lane and leaves the run there, as all vehicles did before, instead of waiting hours behind the parked one.
  The order is the planned one; when the vehicles come back in another order and one is held up on its lane
  short of its slot, the run counts it as back and takes it out (``sim``).
- **Lanes others drive through.** A slot on a lane that other vehicles drive through to reach theirs (or the
  street) is off the lane (SUMO's ``parking``), so the vehicles standing there do not close the way.

The slots of a lane are the ones the depot tool gave its vehicles; only who stands in which changes, and only
among vehicles of the same length, so each still fits its slot.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from typing import Any

#: Trip id of the depot stops in SUMO's stop output; the run's measures look stops up by their own trip ids,
#: so these are left out of punctuality and dwell.
DEPOT_TRIP = "depot"


def arrange_slots(vehicles: Sequence[Any], lengths: Mapping[int, float]) -> None:
    """Swap the slots of the vehicles that park on the same depot lane, for leaving and coming back in order.

    Args:
        vehicles: The run's ``TransitVehicle`` s. Those with ``parks`` set and their slot on the first and
            last edge of their route are rearranged: ``depart_pos``, ``slot_out``, ``arrival_pos`` and
            ``slot_in`` change; the rest is left as it is. On a lane whose vehicles differ in length or
            share a slot, ``parks`` is cleared instead: they come and go as without parking.
        lengths: Vehicle length by line index, m.

    Side effects:
        Changes the vehicles in place.
    """
    by_lane: dict[str, list[Any]] = defaultdict(list)
    for v in vehicles:
        if v.parks and v.route and v.arrival_pos is not None and v.route[0] == v.route[-1]:
            by_lane[v.depart_lane].append(v)
    for group in by_lane.values():
        if len(group) < 2:
            continue
        # The lane's slots, farthest along first, with the place each stands for on the map.
        slots = sorted({(v.depart_pos, v.slot_out) for v in group}, key=lambda s: -s[0])
        if len(slots) < len(group) or len({lengths.get(v.line) for v in group}) > 1:
            # Two vehicles share a slot, or their lengths differ so they cannot swap: standing there from
            # the start, one could block another for hours. They come and go as before instead.
            for v in group:
                v.parks = False
            continue
        leaving = sorted(group, key=lambda v: (v.depart, v.id))
        for v, (pos, centre) in zip(leaving, slots, strict=False):
            v.depart_pos, v.slot_out = pos, centre
        # Back in the order they come back: in front of everything parked behind them.
        gone_at = {v.id: v.depart for v in group}
        back = sorted(group, key=lambda v: (back_at(v), v.id))
        taken: dict[float, float] = {}  # slot position -> since when a returned vehicle stands there
        for v in back:
            t = back_at(v)
            parked = [w.depart_pos for w in group if gone_at[w.id] > t] + list(taken)
            free = [s for s in slots if s[0] not in taken and all(s[0] != p for p in parked)]
            if not free:
                continue
            ahead = min(parked) if parked else float("inf")
            reach = [s for s in free if s[0] < ahead]
            if not reach:
                # Shown in a free slot on the map; in the run it leaves at the lane's start.
                v.parks_back = False
                v.slot_in = free[-1][1]
                v.arrival_pos = 0.1
                continue
            pos, centre = reach[0]
            v.arrival_pos, v.slot_in = pos, centre
            taken[pos] = t


def back_at(v: Any) -> float:
    """When a vehicle is planned back at the end of its service (its last stop's planned departure), s."""
    return float(v.stops[-1].planned_dep) if v.stops else float(v.depart)


def through_edges(vehicles: Sequence[Any]) -> set[str]:
    """The edges vehicles drive through on their way: every edge of each route but its first and last."""
    return {e for v in vehicles for e in v.route[1:-1]}


def lane_edge(lane: str) -> str:
    """The SUMO edge of a lane id (``edge_index``)."""
    return lane.rsplit("_", 1)[0]


def depot_stop(lane: str, pos: float, until: float, length: float, off_lane: bool = False) -> dict[str, str]:
    """A SUMO stop that keeps a vehicle standing in its slot until ``until``.

    Args:
        lane: The slot's SUMO lane.
        pos: The slot's position on the lane, m (the vehicle's front).
        until: Until when it stands there, s.
        length: The vehicle's length, m.
        off_lane: Stand off the lane (others drive through it) instead of on it, in the way.

    Returns:
        The ``stop`` element's attributes.
    """
    return {
        "lane": lane,
        "startPos": f"{max(0.0, pos - length):.2f}",
        "endPos": f"{pos:.2f}",
        "until": f"{until:.1f}",
        "friendlyPos": "true",
        "parking": "true" if off_lane else "false",
        "tripId": DEPOT_TRIP,
    }
