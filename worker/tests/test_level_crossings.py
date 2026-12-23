"""Level crossings in the road run (``road/crossings.py``): trains close the street, buses and cars wait."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from road_fixture import DLON, depot, line, lonlat, node_id, tiles

from mobsim_worker.jobs.road import osm
from mobsim_worker.jobs.road.crossings import (
    FROM_JUNCTION_M,
    LC_TLS_PREFIX,
    YELLOW_S,
    CrossingControl,
    _queue,
    merge,
    place,
)
from mobsim_worker.jobs.road.osm import merge_tiles

H = 3600.0
#: Main Street between columns 2 and 3 (``road_fixture``: rows of four ways each, from way 101).
MAIN_2_3 = 111


def _between(i: float) -> list[float]:
    a = lonlat(int(i), 2)
    return [a[0] + (i - int(i)) * DLON, a[1]]


def _crossing(cid: str, at: float, closures: list[list[float]], way: int = MAIN_2_3) -> dict[str, Any]:
    return {
        "id": cid,
        "way": way,
        "street": "Main Street",
        "lonlat": _between(at),
        "protection": "barriers",
        "closures": closures,
    }


def test_closures_are_sorted_and_overlaps_joined() -> None:
    assert merge([(50, 60), (10, 20), (15, 30), (30, 35), (70, 70)]) == [(10, 35), (50, 60)]


def test_a_crossing_gets_a_node_on_its_street_and_one_light_per_place() -> None:
    data = merge_tiles(tiles())
    before = list(data.ways[MAIN_2_3].nodes)
    placed, skipped = place(
        data,
        [
            _crossing("lc1", 2.5, [[100, 160]]),
            # A second railway line 10 m along: the same place, its closures joined.
            _crossing("lc2", 2.5 + 10 / 200, [[150, 200], [400, 450]]),
        ],
    )
    assert skipped == 0 and len(placed) == 1
    x = placed[0]
    assert x.tl == f"{LC_TLS_PREFIX}1" and x.ids == ["lc1", "lc2"]
    assert x.closures == [(100.0, 200.0), (400.0, 450.0)]
    nodes = data.ways[MAIN_2_3].nodes
    assert len(nodes) == len(before) + 1 and nodes[1] == x.node
    assert nodes[0] == before[0] and nodes[-1] == before[-1]


def test_crossings_off_the_run_s_streets_or_on_a_junction_are_left_out() -> None:
    data = merge_tiles(tiles())
    far = {**_crossing("far", 2.5, []), "lonlat": [lonlat(2, 2)[0] + 0.5 * DLON, lonlat(2, 2)[1] + 0.001]}
    on_junction = {**_crossing("j", 2.0, []), "lonlat": list(lonlat(2, 2))}
    unknown = _crossing("u", 2.5, [], way=999_999)
    placed, skipped = place(data, [far, on_junction, unknown])
    assert placed == [] and skipped == 3
    assert node_id(2, 2) in data.ways[MAIN_2_3].nodes


def test_a_crossing_close_to_a_junction_leaves_room_for_a_vehicle() -> None:
    data = merge_tiles(tiles())
    junction = data.nodes[node_id(2, 2)]
    (x,), skipped = place(data, [_crossing("near", 2 + 3 / 200, [])])
    assert skipped == 0
    at = data.nodes[x.node]
    assert osm._metres((at[0], at[1]), (junction[0], junction[1])) == pytest.approx(FROM_JUNCTION_M, abs=0.5)


def test_crossings_on_the_node_where_a_street_s_way_splits_are_one_place() -> None:
    data = merge_tiles(tiles())
    # Main Street split in two ways at a node halfway, as OSM splits a street where its tags change.
    w = data.ways[MAIN_2_3]
    mid = data.add_node((_between(2.5)[0], _between(2.5)[1]))
    second = data.new_id()
    data.ways[second] = osm.Way(second, [mid, w.nodes[-1]], dict(w.tags))
    w.nodes[:] = [w.nodes[0], mid]
    placed, skipped = place(
        data,
        [_crossing("lc1", 2.5, [[100, 160]]), _crossing("lc2", 2.5, [[300, 360]], way=second)],
    )
    assert skipped == 0 and len(placed) == 1
    assert placed[0].node == mid and placed[0].ids == ["lc1", "lc2"]
    assert placed[0].closures == [(100.0, 160.0), (300.0, 360.0)]


def test_the_queue_is_followed_back_past_the_crossing_s_own_street() -> None:
    class Lane:
        def getLastStepHaltingNumber(self, lane: str) -> int:  # noqa: N802 (libsumo's names)
            return 2 if lane == "in_0" else 0

        def getLastStepVehicleIDs(self, lane: str) -> list[str]:  # noqa: N802
            return ["a", "b"] if lane == "in_0" else []

    class Vehicle:
        # a and b wait on the crossing's lane; c and d stand behind them on the street before; e drives.
        lane = {"a": "in_0", "b": "in_0", "c": "up_0", "d": "up_0", "e": "up_0"}
        pos = {"a": 20.0, "b": 12.0}
        follower = {"b": ("c", 2.0), "c": ("d", 3.0), "d": ("e", 4.0)}
        speed = {"e": 9.0}

        def getSpeed(self, vid: str) -> float:  # noqa: N802
            return self.speed.get(vid, 0.0)

        def getLanePosition(self, vid: str) -> float:  # noqa: N802
            return self.pos[vid]

        def getFollower(self, vid: str, dist: float) -> tuple[str, float]:  # noqa: N802
            return self.follower.get(vid, ("", -1.0))

        def getLaneID(self, vid: str) -> str:  # noqa: N802
            return self.lane[vid]

    class Libsumo:
        lane = Lane()
        vehicle = Vehicle()

    assert _queue(Libsumo(), ["in_0", "in_1"]) == 4


def test_the_light_is_green_then_yellow_then_red_while_closed() -> None:
    data = merge_tiles(tiles())
    placed, _ = place(data, [_crossing("lc1", 2.5, [[100, 160], [300, 330], [5000, 5100]])])
    c = CrossingControl(placed, 0.0, 1000.0)
    x = c.crossings[0]
    # Closures outside the run are not counted.
    assert x.closed_in_run == 2 and x.closed_s == pytest.approx(90.0)
    seen = [c.signal(x, t) for t in (50, 100, 100 + YELLOW_S, 159, 160, 310, 400)]
    assert seen == ["G", "y", "r", "r", "G", "r", "G"]


def test_buses_and_cars_wait_at_the_closed_crossing(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from test_road import SCENARIO, Recorder  # noqa: PLC0415

    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    # Closed for two minutes every five minutes from 6:50, as a busy railway would.
    closures = [[t, t + 120.0] for t in range(int(6 * H + 3000), int(7.6 * H), 300)]
    scenario = {
        **SCENARIO,
        "lines": [line(0, "battery")],
        "depots": [depot()],
        "level_crossings": [_crossing("lc1", 2.5, closures)],
    }
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    outcome, result, _ = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path))
    assert outcome == "done"
    assert result["run"]["teleports"] == 0
    # The crossing's light is not one of the junctions' lights.
    plain_signals = 1
    assert result["network"]["signals"] == plain_signals
    assert any(n["msg"]["key"] == "road.note.levelCrossings" for n in result["notes"])
    (lc,) = result["level_crossings"]
    assert lc["ids"] == ["lc1"] and lc["street"] == "Main Street"
    # Only closures in the reported half hour (7:00 to 7:30) count, not the warmup's.
    assert lc["closures"] == 6 and lc["closed_s"] == pytest.approx(6 * 120)
    assert lc["max_queue"] >= 1
    # The line lost time there, and the place shows among the line's hotspots as a level crossing.
    assert lc["lines_lost_s"] > 0 and lc["lines"] == [0]
    assert any(h["kind"] == "level_crossing" for h in result["hotspots"])
    ln = result["lines"][0]
    assert ln["problem"] is None and ln["trips_run"] == ln["trips"] > 0


class _Lights:
    """A stand-in for libsumo with one crossing light (``lc_1``) and no queue."""

    def __init__(self) -> None:
        self.shown: list[str] = []
        outer = self

        class TrafficLight:
            def getIDList(self) -> list[str]:  # noqa: N802 (libsumo's names)
                return [f"{LC_TLS_PREFIX}1"]

            def getRedYellowGreenState(self, tl: str) -> str:  # noqa: N802
                return "GG"

            def getControlledLanes(self, tl: str) -> list[str]:  # noqa: N802
                return ["in_0"]

            def setRedYellowGreenState(self, tl: str, s: str) -> None:  # noqa: N802
                outer.shown.append(s)

        class Lane:
            def getLastStepHaltingNumber(self, lane: str) -> int:  # noqa: N802
                return 0

        self.trafficlight = TrafficLight()
        self.lane = Lane()


def test_with_the_railway_in_the_run_its_trains_close_the_crossing() -> None:
    data = merge_tiles(tiles())
    # The timetable would close it from 100 to 160 s; the kernel's trains close it from 200 to 260 s.
    placed, _ = place(data, [_crossing("lc1", 2.5, [[100, 160]])])
    kernel = {t: "open" for t in range(0, 400, 10)}
    kernel.update({200: "closing", 210: "closed", 220: "closed", 230: "closed", 240: "closed", 250: "closed"})
    now = {"t": 0}
    # The kernel names the crossing by its topology id; others it knows are not in the run.
    c = CrossingControl(placed, 0.0, 400.0, live=lambda: {"lc1": kernel[now["t"]], "lc9": "closed"})
    sumo = _Lights()
    for t in range(0, 400, 10):
        now["t"] = t
        c.step(sumo, float(t), 10.0)
    assert sumo.shown == ["GG", "yy", "rr", "GG"]
    (r,) = c.results({})
    assert r["from_trains"] is True
    assert r["closures"] == 1 and r["closed_s"] == pytest.approx(60.0)


def test_a_crossing_the_kernel_does_not_know_keeps_the_timetable() -> None:
    data = merge_tiles(tiles())
    placed, _ = place(data, [_crossing("lc1", 2.5, [[100, 160]])])
    c = CrossingControl(placed, 0.0, 400.0, live=lambda: {"lc9": "closed"})
    sumo = _Lights()
    for t in range(0, 400, 10):
        c.step(sumo, float(t), 10.0)
    assert sumo.shown == ["GG", "yy", "rr", "GG"]
    (r,) = c.results({})
    assert r["from_trains"] is False and r["closures"] == 1 and r["closed_s"] == pytest.approx(60.0)


def test_when_the_kernel_stops_the_timetable_closes_the_crossing_again() -> None:
    data = merge_tiles(tiles())
    placed, _ = place(data, [_crossing("lc1", 2.5, [[100, 160], [300, 330]])])
    states: dict[int, dict[str, str] | None] = {t: {"lc1": "open"} for t in range(0, 400, 10)}
    states.update({t: {"lc1": "closed"} for t in (50, 60)})
    # The kernel stops at 120 s, while closed: that closure ends there, then the timetable's count. The
    # timetable's closure under way then (100 to 160 s) is left out: it would turn red without warning.
    states.update({t: {"lc1": "closed"} for t in (110,)})
    states.update({t: None for t in range(120, 400, 10)})
    now = {"t": 0}
    c = CrossingControl(placed, 0.0, 400.0, live=lambda: states[now["t"]])
    sumo = _Lights()
    for t in range(0, 400, 10):
        now["t"] = t
        c.step(sumo, float(t), 10.0)
    assert sumo.shown == ["GG", "rr", "GG", "rr", "GG", "yy", "rr", "GG"]
    (r,) = c.results({})
    assert r["closures"] == 3 and r["closed_s"] == pytest.approx(20.0 + 10.0 + 30.0)


def test_a_closure_still_under_way_counts_up_to_the_run_s_last_step() -> None:
    data = merge_tiles(tiles())
    placed, _ = place(data, [_crossing("lc1", 2.5, [])])
    c = CrossingControl(placed, 0.0, 400.0, live=lambda: {"lc1": "closed"})
    sumo = _Lights()
    for t in (100, 110, 120):
        c.step(sumo, float(t), 10.0)
    (r,) = c.results({})
    assert r["closures"] == 1 and r["closed_s"] == pytest.approx(20.0)


def test_a_place_keeps_the_timetable_unless_the_kernel_knows_all_its_lines() -> None:
    data = merge_tiles(tiles())
    placed, _ = place(data, [_crossing("lc1", 2.5, [[100, 160]]), _crossing("lc2", 2.5, [[200, 230]])])
    (x,) = placed
    assert x.ids == ["lc1", "lc2"]
    c = CrossingControl(placed, 0.0, 400.0, live=lambda: {"lc1": "open"})
    sumo = _Lights()
    for t in range(0, 400, 10):
        c.step(sumo, float(t), 10.0)
    (r,) = c.results({})
    assert r["from_trains"] is False and r["closures"] == 2
