"""Level crossings in the road run (``road/crossings.py``): trains close the street, buses and cars wait."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from road_fixture import DLON, depot, line, lonlat, node_id, tiles

from mobsim_worker.jobs.road.crossings import (
    LC_TLS_PREFIX,
    YELLOW_S,
    CrossingControl,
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
