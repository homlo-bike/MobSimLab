"""Parked buses in the depot (``road/depot_parking.py``)."""

from __future__ import annotations

from dataclasses import dataclass, field

from mobsim_worker.jobs.road.depot_parking import (
    DEPOT_TRIP,
    LANE_START_POS,
    arrange_slots,
    depot_stop,
    through_edges,
)
from mobsim_worker.jobs.road.sim import Watch, in_slot


@dataclass
class _Stop:
    planned_dep: float


@dataclass
class _V:
    id: str
    depart: float
    back: float
    depart_pos: float
    route: list[str] = field(default_factory=lambda: ["lane1", "street", "lane1"])
    depart_lane: str = "lane1_0"
    parks: bool = True
    parks_back: bool = True
    line: int = 0

    def __post_init__(self) -> None:
        self.arrival_pos: float | None = self.depart_pos
        self.slot_out: tuple[float, float] | None = (self.depart_pos, 0.0)
        self.slot_in: tuple[float, float] | None = self.slot_out
        self.stops = [_Stop(self.back)]


def test_the_first_to_leave_stands_nearest_the_way_out() -> None:
    # Slots at 10, 25 and 40 m along the lane; the depot tool gave the first leaver the slot at the back.
    a = _V("a", depart=6 * 3600, back=20 * 3600, depart_pos=10.0)
    b = _V("b", depart=7 * 3600, back=19 * 3600, depart_pos=25.0)
    c = _V("c", depart=8 * 3600, back=9 * 3600, depart_pos=40.0)
    arrange_slots([a, b, c], {0: 12.0})
    assert [a.depart_pos, b.depart_pos, c.depart_pos] == [40.0, 25.0, 10.0]
    assert a.slot_out == (40.0, 0.0)


def test_a_vehicle_back_early_parks_where_it_does_not_block_or_get_blocked() -> None:
    # c leaves at 8:00 and is back at 9:00 while d still stands at 25 m until 16:00: c parks behind d.
    a = _V("a", depart=6 * 3600, back=20 * 3600, depart_pos=10.0)
    c = _V("c", depart=8 * 3600, back=9 * 3600, depart_pos=40.0)
    d = _V("d", depart=16 * 3600, back=21 * 3600, depart_pos=25.0)
    arrange_slots([a, c, d], {0: 12.0})
    assert [a.depart_pos, c.depart_pos, d.depart_pos] == [40.0, 25.0, 10.0]
    # At 9:00 d stands at 10 m, near the lane's start: c cannot reach a slot and leaves the run there.
    assert c.parks_back is False and c.arrival_pos == 0.1
    # a and d come back in the evening to an empty lane, the first back farthest along.
    assert a.arrival_pos == 40.0 and d.arrival_pos == 25.0
    assert a.parks_back and d.parks_back


def test_a_vehicle_back_after_another_parks_short_of_it() -> None:
    # All leave in the morning; c is back first and goes farthest along, a behind it, b behind a.
    a = _V("a", depart=6 * 3600, back=19 * 3600, depart_pos=12.0)
    b = _V("b", depart=7 * 3600, back=20 * 3600, depart_pos=27.0)
    c = _V("c", depart=8 * 3600, back=9 * 3600, depart_pos=42.0)
    arrange_slots([a, b, c], {0: 12.0})
    assert (c.arrival_pos, a.arrival_pos, b.arrival_pos) == (42.0, 27.0, 12.0)
    assert a.parks_back and b.parks_back and c.parks_back


def test_vehicles_back_in_slots_closer_than_a_vehicle_and_its_gap_stand_that_far_apart() -> None:
    # Damascus: 12 m buses in slots 11.7 m apart. SUMO keeps 2.5 m to the one ahead, so each stands 14.5 m
    # behind the one before it, short of its slot; the last would stick out of the lane's start, where it
    # closes the junction: it leaves the run there instead, shown in its slot on the map.
    a = _V("a", depart=6 * 3600, back=19 * 3600, depart_pos=11.7)
    b = _V("b", depart=7 * 3600, back=20 * 3600, depart_pos=23.4)
    c = _V("c", depart=8 * 3600, back=21 * 3600, depart_pos=35.1)
    arrange_slots([a, b, c], {0: 12.0})
    assert (a.arrival_pos, b.arrival_pos) == (35.1, 35.1 - 14.5)
    assert a.parks_back and b.parks_back
    assert c.parks_back is False and c.arrival_pos == LANE_START_POS and c.slot_in == (11.7, 0.0)


def test_a_vehicle_leaves_room_at_the_lane_s_start_for_one_back_after_it() -> None:
    # Slots 14.5 m apart from 41 m, and a fourth off the lane's start. c would stand at 12 m with its back at
    # 0, so d, back after it, could not get onto the lane: c leaves the run at the lane's start, and d, the
    # last back, takes the place at 12 m.
    a, b, c, d = (
        _V(n, depart=(6 + k) * 3600, back=(19 + k) * 3600, depart_pos=41.0 - k * 14.5)
        for k, n in enumerate("abcd")
    )
    d.depart_pos = 12.0 - 14.5  # A fourth vehicle with no room in the lane (its slot off the lane's start).
    arrange_slots([a, b, c, d], {0: 12.0})
    assert (a.arrival_pos, b.arrival_pos) == (41.0, 26.5)
    assert c.parks_back is False and c.arrival_pos == LANE_START_POS
    assert d.parks_back and d.arrival_pos == 12.0


def test_on_a_lane_others_drive_through_vehicles_back_take_their_own_slots() -> None:
    # Off the lane (SUMO parking), the ones standing there are not in the way and SUMO keeps no gap: each
    # vehicle back stands in its slot, even 11.7 m apart and behind a vehicle still parked farther along.
    a = _V("a", depart=6 * 3600, back=19 * 3600, depart_pos=11.7)
    b = _V("b", depart=7 * 3600, back=20 * 3600, depart_pos=23.4)
    c = _V("c", depart=8 * 3600, back=21 * 3600, depart_pos=35.1)
    d = _V("d", depart=22 * 3600, back=23 * 3600, depart_pos=46.8)  # Still parked when the others are back.
    arrange_slots([a, b, c, d], {0: 12.0}, through={"lane1"})
    assert d.depart_pos == 11.7
    assert (a.arrival_pos, b.arrival_pos, c.arrival_pos) == (46.8, 35.1, 23.4)
    assert a.parks_back and b.parks_back and c.parks_back


def test_vehicles_on_other_lanes_or_not_parking_are_left_alone() -> None:
    a = _V("a", depart=7 * 3600, back=20 * 3600, depart_pos=10.0)
    b = _V("b", depart=6 * 3600, back=19 * 3600, depart_pos=25.0, depart_lane="lane2_0")
    c = _V("c", depart=5 * 3600, back=19 * 3600, depart_pos=40.0, parks=False)
    arrange_slots([a, b, c], {0: 12.0})
    assert (a.depart_pos, b.depart_pos, c.depart_pos) == (10.0, 25.0, 40.0)


def test_the_depot_stop_holds_the_lane() -> None:
    st = depot_stop("lane1_0", 30.0, 25200.0, 12.0)
    assert st["parking"] == "false" and st["until"] == "25200.0" and st["tripId"] == DEPOT_TRIP
    assert st["startPos"] == "18.00" and st["endPos"] == "30.00"


def test_vehicles_of_another_length_keep_their_slots_and_do_not_park_from_the_start() -> None:
    a = _V("a", depart=6 * 3600, back=20 * 3600, depart_pos=10.0)
    b = _V("b", depart=7 * 3600, back=19 * 3600, depart_pos=25.0, line=1)
    arrange_slots([a, b], {0: 12.0, 1: 18.0})
    assert [a.depart_pos, b.depart_pos] == [10.0, 25.0]
    assert not a.parks and not b.parks


def test_a_lane_others_drive_through_gets_off_lane_slots() -> None:
    a = _V("a", depart=6 * 3600, back=20 * 3600, depart_pos=10.0)
    b = _V("b", depart=7 * 3600, back=19 * 3600, depart_pos=25.0, route=["lane2", "lane1", "street", "lane2"])
    assert through_edges([a, b]) == {"street", "lane1"}
    assert depot_stop("lane1_0", 25.0, 100.0, 12.0, off_lane=True)["parking"] == "true"
    assert depot_stop("lane1_0", 25.0, 100.0, 12.0)["parking"] == "false"


def test_in_slot_before_leaving_and_after_coming_back() -> None:
    w = Watch(vehicle=_V("a", depart=100.0, back=500.0, depart_pos=10.0))  # type: ignore[arg-type]
    assert in_slot(w, 50.0)
    w.left_slot_s = 100.0
    assert not in_slot(w, 200.0)
    w.back_s = 600.0
    assert in_slot(w, 650.0) and not in_slot(w, 599.0)
    w.vehicle.parks = False
    assert not in_slot(w, 50.0)
