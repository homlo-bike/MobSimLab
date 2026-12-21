"""Background traffic from a car matrix fitted to traffic counts (#286)."""

from __future__ import annotations

import random
import xml.etree.ElementTree as ET  # noqa: S405 (files the test wrote)
from collections import Counter
from pathlib import Path
from typing import Any

import pytest
from road_fixture import depot, line, lonlat, node_id, tiles
from test_road import SCENARIO, Recorder, _town_net

from mobsim_worker.jobs.road import demand_matrix
from mobsim_worker.jobs.road.matrix import Count, Matrix, Placed, _cars, count_report, geh, matrix_trips

H = 3600.0

ZONES = [
    {"id": "W", "lonlat": list(lonlat(0, 2))},
    {"id": "E", "lonlat": list(lonlat(4, 2))},
    {"id": "N", "lonlat": list(lonlat(2, 4))},
    {"id": "S", "lonlat": list(lonlat(2, 0))},
]


def test_geh_is_zero_for_a_match_and_about_five_for_a_fifth_off_at_a_few_hundred_cars() -> None:
    assert geh(400, 400) == 0
    assert geh(0, 0) == 0
    assert geh(500, 400) == pytest.approx(4.71, abs=0.01)


def test_a_rate_gives_whole_cars_with_the_right_mean() -> None:
    rng = random.Random(1)  # noqa: S311
    n = [_cars(1.5, 1.0, rng) for _ in range(4000)]
    assert set(n) == {1, 2}
    assert sum(n) / len(n) == pytest.approx(1.5, abs=0.05)


def test_an_uploaded_matrix_holds_all_day_and_drops_trips_of_unknown_zones() -> None:
    m = Matrix.of({"zones": ZONES, "trips": [[0, 1, 300], [1, 9, 50], [2, 3, 0]]})
    (p,) = m.periods
    assert (p.from_s, p.to_s) == (0, 86_400)
    assert p.trips == [(0, 1, 300.0)]


def test_the_matrix_gives_its_cars_in_the_run_window_only() -> None:
    m = Matrix.of(
        {
            "zones": ZONES,
            "periods": [
                {"from_s": 7 * H, "to_s": 9 * H, "trips": [[0, 1, 360]]},
                {"from_s": 9 * H, "to_s": 16 * H, "trips": [[0, 1, 36]]},
            ],
        }
    )
    conn = [["a"], ["b"], ["c"], ["d"]]
    cars, keep = matrix_trips(m, conn, 8 * H, 10 * H, random.Random(2))  # noqa: S311
    assert keep == 1
    # 360 an hour for one hour, then 36 an hour for one hour.
    assert len(cars) == 396
    assert all(8 * H <= t < 10 * H for t, _, _ in cars)
    assert {(o, d) for _, o, d in cars} == {("a", "b")}


def test_a_run_past_midnight_takes_the_next_days_cars() -> None:
    m = Matrix.of(
        {
            "zones": ZONES,
            "periods": [
                {"from_s": 22 * H, "to_s": 24 * H, "trips": [[0, 1, 36]]},
                {"from_s": 0, "to_s": 6 * H, "trips": [[0, 1, 72]]},
            ],
        }
    )
    conn = [["a"], ["b"], ["c"], ["d"]]
    cars, _ = matrix_trips(m, conn, 23 * H, 25 * H, random.Random(2))  # noqa: S311
    # 36 an hour from 23:00 to 24:00, then the night's 72 an hour from 24:00 to 25:00.
    assert len(cars) == 108
    assert len([t for t, _, _ in cars if t >= 24 * H]) == 72
    assert all(23 * H <= t < 25 * H for t, _, _ in cars)


def test_a_count_report_gives_hourly_flows_their_geh_and_the_share_under_five() -> None:
    counts = [
        Count.of({"id": "a", "kind": "street", "lonlat": [0, 0], "from_s": 0, "to_s": 1800, "cars": 200}),
        Count.of({"id": "b", "kind": "street", "lonlat": [0, 0], "from_s": 0, "to_s": 3600, "cars": 100}),
        Count.of({"id": "c", "kind": "junction", "lonlat": [0, 0], "from_s": 0, "to_s": 3600, "cars": 50}),
    ]
    placed = Placed(edges={"a": ["e1"], "b": ["e2", "e3"]}, missing=["c"])
    counted = {(0.0, 1800.0): {"e1": 210.0}, (0.0, 3600.0): {"e2": 150.0, "e3": 50.0}}
    r = count_report(counts, placed, counted, 5.0)
    a, b, c = r["counts"]
    assert (a["counted_h"], a["modelled_h"]) == (400, 420)
    assert a["geh"] == pytest.approx(0.99, abs=0.01)
    assert (b["counted_h"], b["modelled_h"]) == (100, 200)
    assert b["geh"] > 5
    assert c["modelled_h"] is None and c["geh"] is None
    assert r["share_ok"] == 0.5


def _omx(tmp: Path, ids: list[str], car_am: list[list[float]]) -> bytes:
    omx = pytest.importorskip("openmatrix")
    import numpy as np  # noqa: PLC0415

    path = tmp / "od.omx"
    f = omx.open_file(str(path), "w")
    try:
        f.create_matrix("car_am", obj=np.array(car_am, dtype=np.float64))
        f.create_matrix("transit_am", obj=np.zeros((len(ids), len(ids))))
        f.create_mapping("zone", np.array(ids, dtype="S"))
    finally:
        f.close()
    return path.read_bytes()


def test_a_demand_runs_car_trips_become_cars_an_hour_in_its_period(tmp_path: Path) -> None:
    od = _omx(tmp_path, ["E", "W"], [[0, 130], [260, 5]])
    run = demand_matrix.DemandRun(
        status="done",
        values={"demand.car_occupancy": 1.3},
        zones=[{"id": "W", "lonlat": [8.5, 47.3]}, {"id": "E", "lonlat": [8.6, 47.3]}],
        od=od,
    )
    m = demand_matrix.car_matrix(run)
    assert [z["id"] for z in m["zones"]] == ["W", "E"]
    (p,) = m["periods"]
    # The library's morning peak, 07:00–09:00: 260 persons W → E are 200 cars, 100 an hour.
    assert (p["from_s"], p["to_s"]) == (7 * H, 9 * H)
    assert sorted(p["trips"]) == [[0, 1, 100.0], [1, 0, 50.0]]


def test_a_road_run_names_a_demand_run_and_gets_its_matrix() -> None:
    def load(run_id: str) -> demand_matrix.DemandRun | None:
        return None

    s = {"traffic": {"matrix": {"demand_run_id": "x"}, "counts": []}}
    with pytest.raises(ValueError, match="no longer exists"):
        demand_matrix.resolve(s, load)
    plain = {"traffic": {"defaults": {}}}
    assert demand_matrix.resolve(plain, load) is plain
    unfinished = demand_matrix.DemandRun(status="running", values={}, zones=ZONES, od=None)
    with pytest.raises(ValueError, match="has not finished"):
        demand_matrix.resolve(s, lambda _: unfinished)


def _matrix() -> Matrix:
    return Matrix.of({"zones": ZONES, "trips": [[0, 1, 300], [1, 0, 300], [2, 3, 100], [3, 2, 100]]})


def test_the_matrix_is_routed_and_fitted_to_a_junction_count(tmp_path: Path) -> None:
    from mobsim_worker.jobs.road.matrix import write_matrix_background  # noqa: PLC0415

    net = _town_net(tmp_path)
    counts = [
        Count.of(
            {
                "id": "j",
                "kind": "junction",
                "nodes": [node_id(2, 2)],
                "lonlat": list(lonlat(2, 2)),
                "from_s": 0,
                "to_s": H,
                "cars": 900,
            }
        ),
        Count.of(
            {
                "id": "s",
                "kind": "street",
                "way": 111,
                "lonlat": list(lonlat(2.5, 2)),
                "towards_deg": 90,
                "from_s": 0,
                "to_s": H,
                "cars": 300,
            }
        ),
        Count.of(
            {
                "id": "file",
                "kind": "junction",
                "lonlat": list(lonlat(2, 2)),
                "from_s": 0,
                "to_s": H,
                "cars": 900,
            }
        ),
        Count.of({"id": "far", "kind": "street", "lonlat": [9.0, 48.0], "from_s": 0, "to_s": H, "cars": 10}),
    ]
    out = tmp_path / "bg.rou.xml"
    tr = write_matrix_background(
        net,
        str(tmp_path / "net.net.xml"),
        str(tmp_path),
        _matrix(),
        counts,
        0,
        H,
        1,
        str(out),
        connector_m=150,
        reroute_period_s=60,
    )
    assert tr.matrix_cars == pytest.approx(800, abs=60)
    assert tr.placed.missing == ["far"]
    assert tr.placed.edges["s"] == ["111"]
    assert len(tr.placed.edges["j"]) == 4
    # A junction count from a file, with only its place, is on the same junction.
    assert tr.placed.edges["file"] == tr.placed.edges["j"]
    root = ET.parse(out).getroot()  # noqa: S314
    params = {p.get("key"): p.get("value") for p in root.iter("param")}
    assert params == {"has.rerouting.device": "true", "device.rerouting.period": "60"}
    used = Counter(e for v in root.iter("vehicle") for e in v.find("route").get("edges", "").split())  # type: ignore[union-attr]
    into = sum(used[e] for e in tr.placed.edges["j"])
    assert into == pytest.approx(900, rel=0.05)
    assert tr.cars > tr.matrix_cars


def test_a_road_run_with_a_matrix_reports_each_count_with_its_geh(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    traffic: dict[str, Any] = {
        **SCENARIO["traffic"],
        "matrix": {"zones": ZONES, "trips": [[0, 1, 200], [1, 0, 200], [2, 3, 80], [3, 2, 80]]},
        "counts": [
            {
                "id": "s",
                "name": "Main Street",
                "kind": "street",
                "way": 111,
                "lonlat": list(lonlat(2.5, 2)),
                "towards_deg": 90,
                "from_s": 7 * H,
                "to_s": 7.5 * H,
                "cars": 120,
            }
        ],
        "connector_m": 150,
        "reroute_period_s": 60,
        "geh_ok": 5,
    }
    scenario = {**SCENARIO, "lines": [line(0, "battery")], "depots": [depot()], "traffic": traffic}
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    outcome, result, _ = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path))
    assert outcome == "done"
    assert result["traffic"]["source"] == "matrix"
    assert result["traffic"]["cars"] > 0
    (row,) = result["counts"]["counts"]
    assert row["id"] == "s" and row["counted_h"] == 240
    assert row["modelled_h"] > 0
    assert row["geh"] is not None
    assert result["counts"]["geh_ok"] == 5
