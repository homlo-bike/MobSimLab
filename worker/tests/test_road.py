"""Road simulation (SUMO): OSM preparation, traffic rates, vehicle planning and a whole run on a town."""

from __future__ import annotations

import gzip
import json
import math
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
import structlog.testing
from movement import collisions, jumps_and_speeds, off_path
from road_fixture import DLON, N, depot, depot_network, line, lonlat, tiles

from mobsim_worker.jobs.road import sim
from mobsim_worker.jobs.road.osm import (
    OsmData,
    Way,
    apply_junction_setup,
    apply_street_setup,
    mapped_signals,
    merge_tiles,
)
from mobsim_worker.jobs.road.service import (
    blocks,
    planned_offsets,
    short_offsets,
    short_turns,
    stop_dwell,
    trip_blocks,
)
from mobsim_worker.jobs.road.traffic import gap_capacity, intervals, way_rate

H = 3600.0
DEFAULTS = {"trunk": 1500, "primary": 900, "secondary": 600, "tertiary": 300, "local": 50}


def test_tiles_merge_into_one_network_without_duplicates() -> None:
    data = merge_tiles(tiles())
    assert len(data.ways) == 40
    assert len(data.nodes) == 25
    assert data.ways[109].tags["name"] == "Main Street"


def _cross(signals_at: dict[int, dict[str, str]]) -> OsmData:
    """A crossroads at node 1 (lon 0, lat 0), arms about 11 m per node, and a second junction at node 13."""
    d = OsmData()
    pts = {1: (0.0, 0.0), 2: (0.0001, 0.0), 3: (0.0002, 0.0), 4: (0.0004, 0.0), 5: (-0.0001, 0.0)}
    pts |= {11: (0.0, 0.0001), 12: (0.0, -0.0001), 13: (0.0002, 0.0001), 14: (0.0002, -0.0001)}
    for n, (lon, lat) in pts.items():
        d.nodes[n] = (lon, lat, dict(signals_at.get(n, {})))
    d.ways[100] = Way(100, [5, 1, 2, 3, 4], {"highway": "primary"})
    d.ways[200] = Way(200, [11, 1, 12], {"highway": "secondary"})
    d.ways[300] = Way(300, [13, 3, 14], {"highway": "residential"})
    return d


def test_junction_setup_adds_lights_or_removes_them_with_the_approach_signals() -> None:
    sig = {"highway": "traffic_signals"}
    d = _cross({})
    assert apply_junction_setup(d, [{"nodes": [1], "signals": True}]) == (1, 0)
    assert d.nodes[1][2]["highway"] == "traffic_signals"

    d = _cross({2: sig, 3: sig, 4: sig, 5: {**sig, "crossing": "traffic_signals"}})
    assert apply_junction_setup(d, [{"nodes": [1], "signals": False}]) == (0, 1)
    assert "highway" not in d.nodes[2][2]  # approach signal 11 m out: the junction's own lights
    assert d.nodes[5][2] == {"crossing": "uncontrolled"}
    assert d.nodes[3][2] == sig  # the next junction keeps its lights
    assert d.nodes[4][2] == sig  # beyond it, and too far

    d = _cross({1: sig})
    assert apply_junction_setup(d, [{"nodes": [999], "signals": False}, {"nodes": [1]}]) == (0, 0)
    assert d.nodes[1][2] == sig


def test_the_lights_mapped_on_the_streets_are_counted() -> None:
    sig = {"highway": "traffic_signals"}
    assert mapped_signals(_cross({})) == 0
    d = _cross({1: sig, 2: {"crossing": "traffic_signals"}})
    d.nodes[99] = (1.0, 1.0, dict(sig))  # on no street: not counted
    assert mapped_signals(d) == 2


def test_street_setup_adds_a_kerb_bus_lane_each_way() -> None:
    data = merge_tiles(tiles())
    assert apply_street_setup(data, [{"way": 110, "traffic_lanes": 2, "bus_lane": True}, {"way": 9}]) == 1
    t = data.ways[110].tags
    assert t["lanes"] == "4"
    assert t["lanes:forward"] == "2" and t["lanes:backward"] == "2"
    assert t["bus:lanes:forward"] == "yes|designated"


def test_street_setup_makes_a_street_one_way_or_two_way() -> None:
    data = merge_tiles(tiles())
    data.ways[110].tags["oneway:bus"] = "no"
    assert apply_street_setup(data, [{"way": 110, "oneway": False}]) == 1
    t = data.ways[110].tags
    assert t["oneway"] == "no" and "oneway:bus" not in t
    # One-way with a bus lane: one traffic lane and the bus lane, all in the way's direction.
    assert apply_street_setup(data, [{"way": 110, "oneway": True, "traffic_lanes": 1, "bus_lane": True}]) == 1
    t = data.ways[110].tags
    assert t["oneway"] == "yes"
    assert t["lanes"] == "2" and t["bus:lanes"] == "yes|designated"
    assert "lanes:backward" not in t


def test_a_custom_layout_sets_the_lanes_of_each_direction() -> None:
    def lane(users: list[str], d: str | None = None) -> dict[str, object]:
        return {"kind": "lane", "users": users, "dir": d, "width": 3.1}

    data = merge_tiles(tiles())
    centre_bus = [
        lane(["walk"]),
        lane(["car", "taxi"], "backward"),
        {"kind": "protection", "width": 0.5},
        lane(["bus"], "backward"),
        lane(["bus"], "forward"),
        lane(["car", "taxi"], "forward"),
        lane(["car", "taxi"], "forward"),
        lane(["walk"]),
    ]
    assert apply_street_setup(data, [{"way": 110, "sections": centre_bus}]) == 1
    t = data.ways[110].tags
    assert t["oneway"] == "no" and t["lanes"] == "5"
    assert t["lanes:forward"] == "3" and t["lanes:backward"] == "2"
    # Left to right in each direction: the bus lane is on the inside, next to the centre.
    assert t["bus:lanes:forward"] == "designated|yes|yes"
    assert t["bus:lanes:backward"] == "designated|yes"
    assert "motor_vehicle" not in t

    tram_only = [lane(["walk"]), lane(["tram"], "backward"), lane(["tram"], "forward"), lane(["walk"])]
    apply_street_setup(data, [{"way": 110, "sections": tram_only}])
    t = data.ways[110].tags
    assert t["motor_vehicle"] == "no" and t["bus"] == "no"
    assert "lanes" not in t


def test_on_the_left_the_bus_lane_is_the_leftmost() -> None:
    data = merge_tiles(tiles())
    apply_street_setup(data, [{"way": 110, "bus_lane": True}], left_hand=True)
    assert data.ways[110].tags["bus:lanes:forward"] == "designated|yes"


def test_the_run_is_cut_at_the_peaks_and_the_first_peak_is_the_morning() -> None:
    parts = intervals(6 * H, 10 * H, [(7 * H, 9 * H), (16 * H, 19 * H)])
    assert [(p.begin / H, p.end / H, p.peak) for p in parts] == [
        (6, 7, None),
        (7, 9, "morning"),
        (9, 10, None),
    ]
    assert intervals(17 * H, 18 * H, [(7 * H, 9 * H), (16 * H, 19 * H)])[0].peak == "evening"


def test_traffic_takes_the_street_peak_and_a_share_of_it_off_peak() -> None:
    main = Way(1, [1, 2], {"highway": "primary"})
    own = {"cars_morning_peak": 700, "cars_evening_peak": 1000}
    assert way_rate(main, own, DEFAULTS, "morning", 0.6) == 700
    assert way_rate(main, own, DEFAULTS, "evening", 0.6) == 1000
    assert way_rate(main, own, DEFAULTS, None, 0.6) == pytest.approx(600)
    assert way_rate(main, None, DEFAULTS, "morning", 0.6) == 900
    assert way_rate(main, None, DEFAULTS, None, 0.5) == 450
    assert way_rate(Way(2, [1, 2], {"highway": "busway"}), None, DEFAULTS, "morning", 0.6) == 0
    assert way_rate(None, None, DEFAULTS, "morning", 0.6) == 0


def test_a_street_that_gives_way_gets_fewer_cars_through_the_busier_the_main_road() -> None:
    assert gap_capacity(0) == pytest.approx(3600 / 3.5)
    assert gap_capacity(900) == pytest.approx(304, abs=2)
    assert gap_capacity(1800) < 100
    assert gap_capacity(300) > gap_capacity(600) > gap_capacity(1200)


def _town_with_setup(tmp: Path, junctions: list[dict[str, Any]] | None = None) -> Any:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road import osm  # noqa: PLC0415
    from mobsim_worker.jobs.road.network import RoadNet, netconvert  # noqa: PLC0415

    tmp.mkdir(parents=True, exist_ok=True)
    data = merge_tiles(tiles())
    apply_junction_setup(data, junctions or [])
    osm.write(data, str(tmp / "town.osm"))
    netconvert(str(tmp / "town.osm"), str(tmp / "town.net.xml"), str(tmp), False)
    return data, RoadNet(str(tmp / "town.net.xml"))


def test_default_traffic_is_cut_to_what_the_junctions_let_through(tmp_path: Path) -> None:
    from mobsim_worker.jobs.road.osm import way_of_edge  # noqa: PLC0415
    from mobsim_worker.jobs.road.traffic import (  # noqa: PLC0415
        Interval,
        approach_capacity,
        counts,
        limit,
    )

    data, net = _town_with_setup(tmp_path)
    edges = [e for e in net.net.getEdges() if e.getFunction() == "" and e.allows("passenger")]
    main = {e.getID() for e in edges if data.ways[way_of_edge(e.getID()) or 0].tags["highway"] == "primary"}
    # Side streets into Main Street give way to it, except at the lights in the middle.
    into_main = [
        e
        for e in edges
        if e.getID() not in main
        and e.getToNode().getType() == "priority"
        and any(o.getID() in main for o in e.getToNode().getIncoming())
    ]
    assert into_main
    rates = {e.getID(): 900.0 if e.getID() in main else 300.0 for e in edges}
    cap = approach_capacity(net, rates)
    assert all(cap[e.getID()] < 400 for e in into_main)
    # Main Street's own left turns wait for gaps in the oncoming traffic.
    cut_rates = limit(net, rates, set())
    assert all(200 < cut_rates[m] <= 900 for m in main)
    assert all(cut_rates[e.getID()] < 300 for e in into_main)
    lit = [e.getID() for e in edges if e.getToNode().getType() == "traffic_light"]
    assert lit and all(0 < cap[e] < 1800 * net.edge(e).getLaneNumber() for e in lit)

    parts = [Interval(0.0, H, "morning")]
    loud = {"trunk": 1500, "primary": 900, "secondary": 600, "tertiary": 300, "local": 900}
    side = into_main[0].getID()
    way = way_of_edge(side) or 0
    cut = counts(net, data.ways, {}, loud, parts, 0.6)[0]
    assert cut[side] < 400
    # A street's own counts from the GIS tab stay as the planner set them.
    own = counts(net, data.ways, {way: {"way": way, "cars_morning_peak": 900}}, loud, parts, 0.6)[0]
    assert own[side] == pytest.approx(900)


def test_lights_closer_than_20_m_count_as_junctions_not_controllers(tmp_path: Path) -> None:
    # Two neighbouring junctions on Main Street (200 m apart) and the mapped one in the middle.
    from road_fixture import node_id  # noqa: PLC0415

    sets = [{"nodes": [node_id(1, 2)], "signals": True}, {"nodes": [node_id(3, 2)], "signals": True}]
    _, net = _town_with_setup(tmp_path, sets)
    lit = [n for n in net.net.getNodes() if n.getType().startswith("traffic_light")]
    assert len(lit) == 3


def test_junctions_given_lights_are_matched_to_the_junctions_of_the_network(tmp_path: Path) -> None:
    # Damascus: 20 junctions given lights, 19 in the network (two a few metres apart were joined into one).
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road import osm  # noqa: PLC0415
    from mobsim_worker.jobs.road.network import RoadNet, netconvert  # noqa: PLC0415
    from mobsim_worker.jobs.road.osm import lit_junctions  # noqa: PLC0415

    # A main road with side streets at nodes 2 and 3 (about 6 m apart) and at node 5 (about 110 m further on).
    d = OsmData()
    pts = {
        1: (0.0, 0.0),
        2: (0.0005, 0.0),
        3: (0.00055, 0.0),
        4: (0.001, 0.0),
        5: (0.0015, 0.0),
        6: (0.002, 0.0),
    }
    pts |= {21: (0.0005, 0.0005), 31: (0.00055, -0.0005), 51: (0.0015, 0.0005), 52: (0.0015, -0.0005)}
    for n, (lon, lat) in pts.items():
        d.nodes[n] = (lon, lat, {})
    d.ways[100] = Way(100, [1, 2, 3, 4, 5, 6], {"highway": "primary"})
    d.ways[200] = Way(200, [21, 2], {"highway": "residential"})
    d.ways[300] = Way(300, [3, 31], {"highway": "residential"})
    d.ways[500] = Way(500, [51, 5, 52], {"highway": "residential"})
    sets = [
        {"nodes": [2], "signals": True},
        {"nodes": [3], "control": "signals"},
        {"nodes": [5], "signals": True},
        # Set up twice: the last setup stands.
        {"nodes": [4], "signals": True},
        {"nodes": [4], "signals": False},
        {"nodes": [999_999], "signals": True},
    ]
    assert lit_junctions(d, sets) == [[2], [3], [5]]
    apply_junction_setup(d, sets)
    osm.write(d, str(tmp_path / "x.osm"))
    netconvert(str(tmp_path / "x.osm"), str(tmp_path / "x.net.xml"), str(tmp_path), False)
    net = RoadNet(str(tmp_path / "x.net.xml"))
    a, b, c = net.light_junctions_of([[2], [3], [5]])
    assert a is not None and a == b
    assert c is not None and c != a
    # A junction whose nodes are not in a junction with lights is not matched.
    assert net.light_junctions_of([[1], [12345]]) == [None, None]


def test_planned_times_add_the_line_dwell_at_each_stop() -> None:
    offs, cycle = planned_offsets(line(0, "other"))
    legs = [leg["time_s"] for leg in line(0, "other")["legs"]]
    dwell = line(0, "other")["dwell_s"]
    assert offs[0] == 0
    assert offs[1] == pytest.approx(legs[0] + dwell)
    assert cycle > sum(legs)


def test_a_stop_takes_its_passenger_dwell_of_the_hour_and_never_less_than_the_line_dwell() -> None:
    ln = line(0, "other")
    assert stop_dwell(ln, 1, 7.2 * H) == 20.0
    ln["stop_dwells"] = [
        {"hour_s": 7 * H, "dwell_s": [25.0, 48.0, 10.0]},
        {"hour_s": 8 * H, "dwell_s": [20.0, 33.0, 20.0]},
    ]
    assert stop_dwell(ln, 1, 7.5 * H) == 48.0
    assert stop_dwell(ln, 1, 8.5 * H) == 33.0
    # Below the line's dwell: the line's dwell.
    assert stop_dwell(ln, 2, 7.5 * H) == 20.0
    # Outside the hours given: the nearest hour.
    assert stop_dwell(ln, 1, 6.9 * H) == 48.0
    assert stop_dwell(ln, 1, 9.4 * H) == 33.0


def test_each_departure_goes_to_the_vehicle_back_first() -> None:
    assert blocks([0, 600, 1200, 1800], 1000) == [[0, 1200], [600, 1800]]
    assert blocks([0, 600], 300) == [[0, 600]]


SCENARIO: dict[str, Any] = {
    "driving_side": "right",
    "streets": [{"way": 110, "bus_lane": True, "cars_morning_peak": 900}],
    "traffic": {
        "defaults": DEFAULTS,
        "off_peak_share": 0.6,
        "peaks": [[7 * H, 9 * H], [16 * H, 19 * H]],
    },
    "trolley_charge_kw": 120,
}


class Recorder:
    def __init__(self) -> None:
        self.steps: list[str] = []

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        self.steps.append(str(step.get("step")))

    def should_stop(self) -> bool:
        return False


def _run(tmp: Path, energy: str = "battery") -> tuple[str, dict[str, Any], bytes | None, Recorder]:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    scenario = {**SCENARIO, "lines": [line(0, energy)], "depots": [depot()]}
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    rec = Recorder()
    tmp.mkdir(parents=True, exist_ok=True)
    outcome, result, replay = run_road(settings, scenario, tiles(), rec, str(tmp))
    return outcome, result, replay, rec


def test_a_line_runs_out_of_its_depot_and_back_in_traffic(tmp_path: Path) -> None:
    outcome, result, replay, rec = _run(tmp_path / "a")
    assert outcome == "done"
    assert rec.steps[:3] == ["network", "planning", "traffic"]
    run = result["run"]
    assert run["teleports"] == 0
    # The test town maps one traffic light: it is counted and built, and no "no lights" note is given.
    assert result["network"]["osm_signals"] >= 1 and result["network"]["signals"] >= 1
    assert not any("no traffic lights" in n["text"] for n in result["notes"])
    # Every note carries its message for the app's languages.
    assert all(n["msg"]["key"].startswith("road.") for n in result["notes"])
    assert run["background_inserted"] > 0
    assert run["vehicles"] >= 1 and run["back_in_depot"] == run["vehicles"]
    ln = result["lines"][0]
    assert ln["problem"] is None
    assert ln["trips_run"] == ln["trips"] > 0
    assert 0 <= ln["punctuality"] <= 1
    assert ln["energy_use"]["kwh"] > 0 and ln["energy_use"]["ran_out"] == 0
    # Where the line lost time: places with a position, most lost first, each naming the line.
    spots = result["hotspots"]
    assert all(h["kind"] in ("signal", "street", "junction") and h["lines"] == [0] for h in spots)
    assert [h["lost_s"] for h in spots] == sorted((h["lost_s"] for h in spots), reverse=True)
    assert all(len(h["lonlat"]) == 2 for h in spots)
    assert replay is not None
    doc = json.loads(gzip.decompress(replay))
    assert doc["version"] == 1 and doc["vehicles"] and doc["frames"] > 1
    # Each line gives its vehicle's size, so the map can draw the vehicles to scale.
    assert all(ln["length_m"] > 0 and ln["width_m"] > 0 for ln in doc["lines"])
    assert all(v["slot_out"] is not None for v in doc["vehicles"])
    # Each vehicle's stops (planned departure, arrival, departure, kind, stop): it served all and came back.
    stops = doc["stops"]
    assert stops and all(s["id"].startswith("road:0:") and s["name"] and len(s["at"]) == 2 for s in stops)
    for v in doc["vehicles"]:
        st = v["st"]
        assert st and len(st) % 5 == 0
        assert st[3] == 1 and st[-2] == 2
        assert all(st[i + 1] >= 0 and st[i + 2] >= st[i + 1] for i in range(0, len(st) - 5, 5))
        # Every call names its stop in the table; the first and the last are the first end stop.
        assert all(0 <= st[i + 4] < len(stops) for i in range(0, len(st), 5))
        assert st[4] == st[-1] and stops[st[4]]["id"] == "road:0:0"


def _packed_depot(slots: int, apart_m: float) -> dict[str, Any]:
    """The test depot with one lane of ``slots`` 12 m slots ``apart_m`` apart, one per vehicle.

    The lane is just as long as its slots, as the depot tool draws them; in SUMO the junctions at its ends
    take a few metres of it.
    """
    d = depot()
    net = d["network"]
    a = net["nodes"][2]["lonlat"]
    per_m = DLON / 200.0
    lane_m = (slots - 1) * apart_m + 12.0
    b = [a[0] + lane_m * per_m, a[1]]
    net["nodes"][3]["lonlat"] = b
    for e in net["edges"]:
        if e["id"] == "e2":
            e["coords"], e["length_m"] = [a, b], lane_m
        if e["id"] == "e3":
            e["coords"] = [b, e["coords"][1]]
    d["lanes"] = [
        {
            "id": "L1",
            "slots": [
                {
                    "id": f"s{k}",
                    "center": [a[0] + (lane_m - 6.0 - k * apart_m) * per_m, a[1]],
                    "heading_deg": 90.0,
                    "length_m": 12.0,
                    "width_m": 3.2,
                    "charger": False,
                }
                for k in range(slots)
            ],
        }
    ]
    d["assignments"] = [
        {"line": "street:0", "vehicle": k + 1, "lane": "L1", "slot": f"s{k}", "charger": False}
        for k in range(slots)
    ]
    return d


def test_every_bus_gets_back_into_a_depot_lane_whose_slots_are_closer_than_a_bus_and_its_gap(
    tmp_path: Path,
) -> None:
    # Damascus: 12 m buses in slots 11.7 m apart. SUMO keeps 2.5 m between standing vehicles, so the buses
    # back first filled the lane, the next stuck out of its start and closed the junction, and the ones after
    # it queued at the depot until the end of the run (2 of these 7 before the fix).
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    ln = line(0, "battery")
    ln["departures"] = [7 * H + k * 60.0 for k in range(8)]
    scenario = {**SCENARIO, "lines": [ln], "depots": [_packed_depot(7, 11.7)]}
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    outcome, result, _ = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path))
    assert outcome == "done"
    assert result["run"]["vehicles"] == 7 and result["run"]["back_in_depot"] == 7
    assert not [e for e in result["events"] if e["kind"] in ("not_back", "gridlock")]


def test_a_parked_bus_stands_in_its_slot_not_half_a_bus_behind_it(tmp_path: Path) -> None:
    # The slot's centre on the lane was taken as where the bus's front stands, so every parked bus stood half
    # a bus behind its slot (and one bus fewer fitted on a lane).
    pytest.importorskip("libsumo")
    import xml.etree.ElementTree as ET  # noqa: PLC0415

    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)
    from mobsim_worker.jobs.road.network import RoadNet  # noqa: PLC0415

    d = _packed_depot(3, 20.0)
    a = d["network"]["nodes"][2]["lonlat"]
    for k, slot in enumerate(d["lanes"][0]["slots"]):
        slot["center"] = [a[0] + (40.0 - 15.0 * k) * DLON / 200.0, a[1]]  # In the middle of the 52 m lane.
    ln = line(0, "battery")
    ln["departures"] = [7 * H + k * 60.0 for k in range(3)]
    scenario = {**SCENARIO, "lines": [ln], "depots": [d]}
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    outcome, result, _ = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path))
    assert outcome == "done" and result["run"]["vehicles"] == 3
    net = RoadNet(str(tmp_path / "net.net.xml"))
    routes = ET.parse(tmp_path / "transit.rou.xml").getroot()  # noqa: S314 (our own file)
    buses = [v for v in routes.iter("vehicle") if v.get("id", "").startswith("L0")]
    fronts = sorted(float(v.get("departPos", "nan")) for v in buses)
    lane = buses[0].find("route").get("edges", "").split()[0]  # type: ignore[union-attr]
    slots = []
    for slot in d["lanes"][0]["slots"]:
        lp = net.lane_pos(lane, tuple(slot["center"]))
        assert lp is not None
        slots.append(lp[1] + 6.0)  # The slot's front end: its centre and half its 12 m.
    assert fronts == pytest.approx(sorted(slots), abs=0.1)


def test_buses_stay_on_the_streets_at_their_speed_without_jumps_or_collisions(tmp_path: Path) -> None:
    """What the map shows of a road run: every bus on a street or in its depot, between frames too."""
    _, _, replay, _ = _run(tmp_path / "a")
    assert replay is not None
    doc = json.loads(gzip.decompress(replay))
    streets = [[lonlat(i, j) for i in range(N)] for j in range(N)] + [
        [lonlat(i, j) for j in range(N)] for i in range(N)
    ]
    yard = [[tuple(c) for c in e["coords"]] for e in depot_network()["edges"]]
    # Lanes lie up to a few metres beside the street's centre line.
    assert off_path(doc, streets + yard, within_m=10) == []
    # The town's streets allow 50 km/h.
    assert jumps_and_speeds(doc, max_kmh=50) == []
    assert collisions(doc) == []


def test_the_same_seed_gives_the_same_run(tmp_path: Path) -> None:
    _, a, ra, _ = _run(tmp_path / "a", "other")
    _, b, rb, _ = _run(tmp_path / "b", "other")
    strip = lambda r: {k: v for k, v in r["run"].items() if k not in ("wall_s", "speedup")}  # noqa: E731
    assert strip(a) == strip(b)
    assert a["lines"] == b["lines"]
    assert ra == rb


def test_the_replay_lists_each_stop_with_its_plan_and_when_it_was_served() -> None:
    from mobsim_worker.jobs.road.service import PlannedStop, TransitVehicle  # noqa: PLC0415
    from mobsim_worker.jobs.road.sim import ReplayStops, replay_stops  # noqa: PLC0415

    def stop(trip: int, point: int, kind: str, dep: float, first: bool) -> PlannedStop:
        return PlannedStop(trip, point, "S", kind, dep, first, "e_0", 10.0)

    v = TransitVehicle(
        id="v0",
        line=3,
        number=0,
        depart=25000.0,
        trips=[25200.0],
        stops=[
            stop(0, 0, "end_stop", 25200.0, True),
            stop(0, 2, "stop", 25500.0, False),
            stop(0, 0, "last", 26000.0, False),
        ],
        route=[],
        depart_lane="",
        depart_pos=0.0,
        arrival_pos=None,
        slot_out=None,
        slot_in=None,
        depot=None,
    )
    out = [
        {"id": "v0", "tripId": "3:0:0", "started": "25100.00", "ended": "25200.00"},
        {"id": "v0", "tripId": "3:0:2", "started": "25580.40", "ended": "25600.60"},
        {"id": "v1", "tripId": "3:0:end", "started": "1", "ended": "2"},
    ]
    assert replay_stops(v, out) == [25200, 25100, 25200, 1, 25500, 25580, 25601, 0, 26000, -1, -1, 2]
    # With a stop table, each stop also names its point in the table, the first end stop once for both calls.
    table = ReplayStops()
    assert replay_stops(v, out, table) == [
        *[25200, 25100, 25200, 1, 0],
        *[25500, 25580, 25601, 0, 1],
        *[26000, -1, -1, 2, 0],
    ]
    assert [s["id"] for s in table.table] == ["road:3:0", "road:3:2"]
    assert replay_stops(v, out, table)[4::5] == [0, 1, 0]
    assert len(table.table) == 2


def _town_net(tmp: Path) -> Any:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road import osm  # noqa: PLC0415
    from mobsim_worker.jobs.road.network import RoadNet, netconvert  # noqa: PLC0415

    tmp.mkdir(parents=True, exist_ok=True)
    data = osm.merge_tiles(tiles())
    osm.write(data, str(tmp / "streets.osm"))
    netconvert(str(tmp / "streets.osm"), str(tmp / "net.net.xml"), str(tmp), False)
    return RoadNet(str(tmp / "net.net.xml"))


def test_a_stop_far_along_the_route_after_via_points_only_is_found(tmp_path: Path) -> None:
    # Damascus, B2: after its first stop the drawn route ran 25 km with via points only, to the airport. The
    # stop there was looked for only 60 edges past the one before, and the line could not run.
    from road_fixture import lonlat  # noqa: PLC0415

    from mobsim_worker.jobs.road.service import Matched, match_circuit  # noqa: PLC0415

    net = _town_net(tmp_path)

    def mid(a: tuple[int, int], b: tuple[int, int]) -> list[float]:
        pa, pb = lonlat(*a), lonlat(*b)
        return [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2]

    first, far = mid((0, 0), (1, 0)), mid((2, 1), (2, 2))
    corners = [(4, 0), (4, 4), (0, 4), (0, 0)]
    points = [{"name": "First", "kind": "stop", "lonlat": first}]
    legs = []
    here = first
    # Five times round the town's edge (16 edges a lap), each corner a via point.
    for _ in range(5):
        for c in corners:
            legs.append({"coords": [here, list(lonlat(*c))], "time_s": 60.0})
            here = list(lonlat(*c))
            points.append({"name": "via", "kind": "via", "lonlat": here})
    legs.append(
        {"coords": [here, list(lonlat(1, 0)), list(lonlat(2, 0)), list(lonlat(2, 1)), far], "time_s": 60.0}
    )
    points.append({"name": "Far", "kind": "stop", "lonlat": far})
    legs.append(
        {
            "coords": [
                far,
                list(lonlat(2, 2)),
                list(lonlat(1, 2)),
                list(lonlat(1, 1)),
                list(lonlat(1, 0)),
                first,
            ]
        }
    )
    m = match_circuit(net, {"points": points, "legs": legs})
    assert isinstance(m, Matched), m
    i_far = len(points) - 1
    assert m.at[i_far][0] - m.at[0][0] > 60


def test_a_break_in_a_matched_route_is_closed_with_a_bus_path(tmp_path: Path) -> None:
    from road_fixture import lonlat  # noqa: PLC0415

    net = _town_net(tmp_path)
    east = net.match([lonlat(0, 2), lonlat(1, 2), lonlat(2, 2)])
    west = net.match([lonlat(2, 2), lonlat(1, 2), lonlat(0, 2)])
    # No U-turn at the crossing: as SUMO would read it, this route has no connection there (bug 29).
    assert not net.follows(east[-1], west[0])
    route = net.connect(east + west)
    assert route[: len(east)] == east and route[-len(west) :] == west
    assert all(net.follows(a, b) for a, b in zip(route, route[1:], strict=False))


# Damascus, Hujeira roundabout, from OpenStreetMap (lon, lat): the two one-way carriageways of the road a few
# metres apart, the two short links between them, and the side road that comes in where the first link starts.
_SOUTHBOUND = [
    (36.3369798, 33.4504),
    (36.3370058, 33.4495213),
    (36.3370517, 33.4491199),
    (36.3371134, 33.4483968),
    (36.3371179, 33.4483129),
    (36.3371272, 33.4482495),
    (36.3371411, 33.448181),
    (36.33715, 33.4481225),
    (36.3371334, 33.4480626),
    (36.3371319, 33.4480167),
    (36.337143, 33.4480046),
    (36.3371605, 33.4479804),
    (36.337262, 33.4478187),
    (36.3373589, 33.4476708),
    (36.3376048, 33.4473079),
    (36.3383658, 33.4465162),
    (36.3385684, 33.4462473),
]
_NORTHBOUND = [
    (36.3384695, 33.4465367),
    (36.3384623, 33.4465431),
    (36.3376976, 33.4473739),
    (36.3374535, 33.4477198),
    (36.3373694, 33.4478635),
    (36.3372723, 33.4480321),
    (36.3372559, 33.4480873),
    (36.3372332, 33.4481547),
    (36.3371156, 33.4497249),
]
_TO_SOUTHBOUND = [
    (36.3372332, 33.4481547),
    (36.3372108, 33.4481509),
    (36.3371852, 33.4481394),
    (36.3371708, 33.4481349),
    (36.33715, 33.4481225),
]
_TO_NORTHBOUND = [
    (36.3371605, 33.4479804),
    (36.3371956, 33.447986),
    (36.3372287, 33.4479973),
    (36.3372584, 33.4480139),
    (36.3372723, 33.4480321),
]
_SIDE_ROAD = [
    (36.3393611, 33.4486961),
    (36.3390122, 33.4486153),
    (36.3386447, 33.4485302),
    (36.3381039, 33.448405),
    (36.3378552, 33.4483305),
    (36.3375983, 33.4482536),
    (36.3372332, 33.4481547),
]
_B1_NORTH = [
    (36.337598, 33.447515),
    (36.337454, 33.44772),
    (36.337369, 33.447863),
    (36.337272, 33.448032),
    (36.337256, 33.448087),
    (36.337233, 33.448155),
    (36.337116, 33.449725),
    (36.337018, 33.451436),
    (36.337011, 33.451508),
]


def test_a_matched_route_does_not_go_round_the_links_between_two_carriageways(tmp_path: Path) -> None:
    # Damascus, 29 Dec: B1's drawn route north stays on the northbound carriageway, but mapTrace hopped to the
    # southbound one 9 m away and back by the two links, a loop of 14 m. Two buses going round it from both
    # sides locked there for the rest of the run.
    pytest.importorskip("sumolib")
    from mobsim_worker.jobs.road.network import RoadNet, netconvert  # noqa: PLC0415

    ways: dict[int, tuple[list[tuple[float, float]], dict[str, str]]] = {
        172039458: (_SOUTHBOUND, {"highway": "primary", "oneway": "yes"}),
        168146278: (_NORTHBOUND, {"highway": "primary", "oneway": "yes"}),
        782573474: (_TO_SOUTHBOUND, {"highway": "primary_link", "oneway": "yes"}),
        1349767982: (_TO_NORTHBOUND, {"highway": "primary_link", "oneway": "yes"}),
        77840484: (_SIDE_ROAD, {"highway": "tertiary"}),
        1: ([_NORTHBOUND[-1], _SOUTHBOUND[0]], {"highway": "primary", "oneway": "yes"}),
        2: ([_SOUTHBOUND[-1], _NORTHBOUND[0]], {"highway": "primary", "oneway": "yes"}),
    }
    ids: dict[tuple[float, float], int] = {}
    for pts, _ in ways.values():
        for p in pts:
            ids.setdefault(p, len(ids) + 1)
    lines = ['<?xml version="1.0"?>', '<osm version="0.6">']
    lines += [f'<node id="{i}" lat="{p[1]}" lon="{p[0]}" version="1"/>' for p, i in ids.items()]
    for way, (pts, tags) in ways.items():
        nds = "".join(f'<nd ref="{ids[p]}"/>' for p in pts)
        kv = "".join(f'<tag k="{k}" v="{v}"/>' for k, v in tags.items())
        lines.append(f'<way id="{way}" version="1">{nds}{kv}</way>')
    lines.append("</osm>")
    (tmp_path / "streets.osm").write_text("\n".join(lines))
    netconvert(str(tmp_path / "streets.osm"), str(tmp_path / "net.net.xml"), str(tmp_path), False)
    net = RoadNet(str(tmp_path / "net.net.xml"))
    route = net.match(_B1_NORTH)
    assert len(route) == len(set(route)), route
    assert not {"782573474", "1349767982"} & set(route)
    assert all(net.follows(a, b) for a, b in zip(route, route[1:], strict=False))


def test_only_short_loops_are_left_out_of_a_route() -> None:
    from mobsim_worker.jobs.road.network import without_short_loops  # noqa: PLC0415

    lengths = {"a": 50.0, "x": 10.0, "y": 20.0, "b": 50.0, "c": 300.0}
    # a, round x and y back to a (80 m), then b: the loop goes.
    assert without_short_loops(["a", "x", "y", "a", "b"], lengths.__getitem__) == ["a", "b"]
    # Round a block of 350 m back to a: a way the drawn route takes on purpose, kept.
    assert without_short_loops(["a", "c", "a", "b"], lengths.__getitem__) == ["a", "c", "a", "b"]


def test_a_street_edge_of_no_length_does_not_stop_matching(tmp_path: Path) -> None:
    # Damascus run, 24 Dec 2026: netconvert left an edge whose shape is one point, sumolib's search index
    # refused it with a bare AssertionError, and no bus line of the street peak could be matched.
    from road_fixture import lonlat  # noqa: PLC0415

    from mobsim_worker.jobs.road.network import index_point_edges  # noqa: PLC0415

    def collapse(net: Any) -> Any:
        edge = next(e for e in net.net.getEdges() if e.getFunction() == "")
        x, y = edge.getShape()[0][:2]
        edge.getShape = lambda includeJunctions=False: [(x, y), (x, y)]  # noqa: N803
        return edge

    route = [lonlat(0, 2), lonlat(1, 2), lonlat(2, 2)]
    plain = _town_net(tmp_path / "plain")
    expected = plain.match(route)

    # As sumolib reads it, such an edge stops the search index from being built.
    bare = _town_net(tmp_path / "bare")
    collapse(bare)
    with pytest.raises(AssertionError):
        bare.match(route)

    net = _town_net(tmp_path / "boxed")
    collapse(net)
    assert index_point_edges(net.net) == 1
    assert net.match(route) == expected


def test_index_point_edges_leaves_edges_with_a_length_alone() -> None:
    from mobsim_worker.jobs.road.network import index_point_edges  # noqa: PLC0415

    class Edge:
        def __init__(self, shape: list[tuple[float, float]]) -> None:
            self.shape = shape

        def getShape(self, includeJunctions: bool = False) -> list[tuple[float, float]]:  # noqa: N802, N803
            return self.shape

    class Net:
        def __init__(self) -> None:
            self.edges = [Edge([(0, 0), (3, 4)]), Edge([(5, 5), (5, 5)])]

        def getEdges(self) -> list[Edge]:  # noqa: N802
            return self.edges

    net = Net()
    assert index_point_edges(net) == 1
    assert not hasattr(net.edges[0], "getBoundingBox")
    assert net.edges[1].getBoundingBox() == pytest.approx((4.99, 4.99, 5.01, 5.01))  # type: ignore[attr-defined]


def test_stops_on_the_way_back_after_a_turn_lie_after_those_on_the_way_out(tmp_path: Path) -> None:
    from road_fixture import lonlat  # noqa: PLC0415

    from mobsim_worker.jobs.road.service import match_circuit  # noqa: PLC0415

    net = _town_net(tmp_path)
    # Out east along Main Street, turning back near its east end, and back west past two stops at the same
    # places as the way out's (Damascus line O2 does this): those two are on the way back, after the turn,
    # never behind the way out's last stop on its own street (SUMO refused the run, bug of 2026-12-23).
    at = [(0.1, 2), (1.3, 2), (1.8, 2), (1.75, 2), (1.3, 2), (0.6, 2)]
    kinds = ["end_stop", "stop", "stop", "stop", "stop", "stop"]
    points = [
        {"name": f"S{i}", "kind": k, "lonlat": list(lonlat(*p))}
        for i, (p, k) in enumerate(zip(at, kinds, strict=True))
    ]
    legs = [
        {"coords": [list(lonlat(*a)), list(lonlat(*b))]} for a, b in zip(at, at[1:] + at[:1], strict=True)
    ]
    m = match_circuit(net, {"points": points, "legs": legs})
    assert not isinstance(m, dict), m
    placed = [m.at[i] for i in range(len(points))]
    # Each stop at or past the one before along the route: a later edge, or further along the same one.
    assert all((a[0], a[2]) <= (b[0], b[2]) for a, b in zip(placed, placed[1:], strict=False)), placed
    # The way back's stops are on another edge than the way out's at the same places.
    assert placed[4][1] != placed[1][1]
    assert placed[3][0] > placed[2][0]


def test_a_stop_listed_twice_at_the_same_place_is_not_put_behind_itself(tmp_path: Path) -> None:
    from road_fixture import lonlat  # noqa: PLC0415

    net = _town_net(tmp_path)
    route = net.match([list(lonlat(0.1, 2)), list(lonlat(1.8, 2))])
    first = net.place(route, lonlat(1.3, 2), 0)
    assert first is not None
    # Found up to 1 m behind the stop before on its edge (SUMO refuses a stop behind it): moved up to it.
    again = net.place(route, lonlat(1.3, 2), first.index, first.pos + 0.5)
    assert again is not None and again.index == first.index and again.pos == first.pos + 0.5
    # Further behind is not this edge's place.
    later = net.place(route, lonlat(1.3, 2), first.index, first.pos + 5.0)
    assert later is None or later.index > first.index


def test_a_route_with_no_bus_path_names_the_streets_and_the_nearest_stop() -> None:
    from mobsim_worker.jobs.road.network import NoBusLink  # noqa: PLC0415
    from mobsim_worker.jobs.road.service import match_circuit  # noqa: PLC0415

    ln = line()

    class Net:
        def match(self, coords: Any) -> list[str]:
            at = tuple(ln["points"][1]["lonlat"])
            raise NoBusLink("-29270329#0", "1242688065", "Main Street", "Col 2", at)

    problem = match_circuit(Net(), ln)  # type: ignore[arg-type]
    assert isinstance(problem, dict)
    text = problem["text"]
    assert text.startswith("no way for a bus from Main Street onto Col 2, near Middle (0 m away)")
    assert "29270329" not in text
    # The same as a message for the app's languages.
    assert problem["msg"] == {
        "key": "road.problem.noBusLink",
        "args": {"from": "Main Street", "to": "Col 2", "stop": "Middle", "m": 0},
    }


def test_background_cars_stuck_for_minutes_are_taken_out_but_buses_never() -> None:
    from mobsim_worker.jobs.road import sim  # noqa: PLC0415

    class Vehicle:
        waiting = {"bg1": 200.0, "bg2": 20.0, "L0v0": 900.0, "bg3": 600.0, "bg4": 600.0, "bg5": 600.0}
        waiting |= {"bg6": 1000.0, "q1": 20.0, "go": 0.0}
        # bg3 queues 400 m back from a closed level crossing behind q1, who waits at it: bg3 stays.
        # bg4 stands 400 m back from a red junction light: too far for the light to hold it up.
        # bg5 stands 400 m back from the closed crossing, but behind a moving car: something else holds it.
        # bg6 has waited at the crossing longer than any closure should last.
        ahead = {
            "bg3": [("lc_1", 0, 400.0, "r")],
            "bg4": [("j1", 0, 400.0, "r")],
            "bg5": [("lc_1", 0, 400.0, "r")],
            "bg6": [("lc_1", 0, 5.0, "r")],
            "q1": [("lc_1", 0, 5.0, "r")],
        }
        leaders = {"bg3": ("q1", 2.0), "bg5": ("go", 2.0)}
        speeds = {"q1": 0.0, "go": 8.0}
        removed: list[str] = []

        def getNextTLS(self, vid: str) -> list[tuple[str, int, float, str]]:  # noqa: N802
            return self.ahead.get(vid, [])

        def getLeader(self, vid: str, dist: float) -> tuple[str, float] | None:  # noqa: N802
            return self.leaders.get(vid)

        def getSpeed(self, vid: str) -> float:  # noqa: N802
            return self.speeds.get(vid, 0.0)

        def getIDList(self) -> list[str]:  # noqa: N802 (libsumo's names)
            return list(self.waiting)

        def getWaitingTime(self, vid: str) -> float:  # noqa: N802
            return self.waiting[vid]

        def remove(self, vid: str) -> None:
            self.removed.append(vid)

    class Libsumo:
        vehicle = Vehicle()

    watches = {"L0v0": object()}
    assert sim._clear_stuck_cars(Libsumo(), watches) == 4  # type: ignore[arg-type]
    assert Libsumo.vehicle.removed == ["bg1", "bg4", "bg5", "bg6"]


def test_time_lost_is_added_up_by_red_light_street_and_junction_and_listed_most_first() -> None:
    from mobsim_worker.jobs.road import sim  # noqa: PLC0415

    class Vehicle:
        road = "e1"

        def getRoadID(self, vid: str) -> str:  # noqa: N802 (libsumo's names)
            return self.road

        def getPosition(self, vid: str) -> tuple[float, float]:  # noqa: N802
            return (1.0, 2.0)

    class Simulation:
        def convertGeo(self, x: float, y: float) -> tuple[float, float]:  # noqa: N802
            return (36.3, 33.5)

    class Edge:
        def getStreetName(self, e: str) -> str:  # noqa: N802
            return {"e1": "Baghdad Street"}.get(e, "")

    class Libsumo:
        vehicle = Vehicle()
        simulation = Simulation()
        edge = Edge()

    def watch(line: int) -> Any:
        from mobsim_worker.jobs.road.service import TransitVehicle  # noqa: PLC0415

        v = TransitVehicle("v", line, 0, 0.0, [], [], [], "", 0.0, None, None, None, None)
        return sim.Watch(v)

    spots: dict[str, sim.Hotspot] = {}
    lib = Libsumo()
    for _ in range(4):
        sim._lose(lib, spots, "v", watch(0), 0.5, "tl7")
    sim._lose(lib, spots, "v", watch(1), 0.5, "tl7")
    sim._lose(lib, spots, "v", watch(0), 0.5, None)
    Libsumo.vehicle.road = ":j3_0"
    for _ in range(2):
        sim._lose(lib, spots, "v", watch(1), 0.5, None)
    out = sim.hotspot_list(spots)
    assert [(h["kind"], h["lost_s"], h["lines"]) for h in out] == [
        ("signal", 2.5, [0, 1]),
        ("junction", 1.0, [1]),
        ("street", 0.5, [0]),
    ]
    assert out[0]["name"] == "Baghdad Street" and out[1]["name"] == ""
    assert out[0]["lonlat"] == [36.3, 33.5]


def test_trips_run_counts_only_the_trips_planned_in_the_period() -> None:
    from mobsim_worker.jobs.road.job import line_results  # noqa: PLC0415
    from mobsim_worker.jobs.road.service import LinePlan, PlannedStop, TransitVehicle  # noqa: PLC0415
    from mobsim_worker.jobs.road.sim import SimOutcome, Watch  # noqa: PLC0415

    trips = [6.5 * H, 7 * H, 7.5 * H, 8 * H]  # the first one runs in the warm-up
    stops = [PlannedStop(t, 0, "A", "stop", d, True, "l", 0.0) for t, d in enumerate(trips)]
    stops.append(PlannedStop(3, 0, "A", "last", trips[-1] + 1800, False, "l", 0.0))
    v = TransitVehicle("v0", 0, 0, trips[0], trips, stops, [], "l", 0.0, None, None, None, None)
    plan = LinePlan(0, "B7", "bus", "#000", "diesel", 1800.0, 9000.0, [v])
    out = [
        {"id": "v0", "tripId": f"0:{t}:0", "started": f"{d - 30:.1f}", "ended": f"{d + 60:.1f}"}
        for t, d in enumerate(trips)
    ]
    out.append({"id": "v0", "tripId": "0:3:end", "started": f"{trips[-1] + 1900:.1f}", "ended": "0"})
    outcome = SimOutcome({"v0": Watch(v)}, [], 0, 0, 0, 0, 0.0, 1.0, False, 2.0, 0.0, 0)
    r = line_results(plan, {"dwell_s": 20}, out, outcome, 7 * H, 9 * H)
    assert r["trips"] == 3
    assert r["trips_run"] == 3  # four trips came back, one of them before 07:00


def _gone(pid: int) -> bool:
    import os  # noqa: PLC0415
    import time  # noqa: PLC0415

    for _ in range(50):
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        time.sleep(0.1)
    return False


def test_stopping_a_sumo_tool_ends_it_and_the_programs_it_started(tmp_path: Path) -> None:
    from mobsim_worker.jobs.road.network import Stopped, run_tool  # noqa: PLC0415

    # A tool that starts a program of its own (as randomTrips.py starts duarouter) and waits for it.
    script = "sleep 60 & echo $! > child.pid; wait"
    calls = iter([False, False, True])
    with pytest.raises(Stopped):
        run_tool(["/bin/sh", "-c", script], str(tmp_path), should_stop=lambda: next(calls))
    child = int((tmp_path / "child.pid").read_text())
    assert _gone(child)


def test_a_sumo_tool_that_runs_too_long_is_ended_with_a_plain_message(tmp_path: Path) -> None:
    from mobsim_worker.jobs.road.network import ToolTimeout, run_tool  # noqa: PLC0415

    script = "sleep 60 & echo $! > child.pid; wait"
    with pytest.raises(ToolTimeout) as e:
        run_tool(["/bin/sh", "-c", script], str(tmp_path), timeout_s=1.5)
    assert "sleep" not in str(e.value) and "minutes" in str(e.value)
    assert _gone(int((tmp_path / "child.pid").read_text()))


def test_sampled_cars_fill_the_streets_up_to_their_targets_and_no_further() -> None:
    import random  # noqa: PLC0415

    from mobsim_worker.jobs.road.traffic import sample  # noqa: PLC0415

    routes = [["a", "b"], ["b", "c"], ["c"], ["a", "x"]]
    target = {"a": 3.0, "b": 4.0, "c": 2.5}
    rng = random.Random(1)  # noqa: S311 (simulation sampling, not security)
    chosen = sample(routes, target, rng, max_cars=1000)
    used: dict[str, int] = {}
    for i in chosen:
        for e in routes[i]:
            used[e] = used.get(e, 0) + 1
    assert all(used[e] <= target[e] for e in used)
    assert 3 not in chosen  # "x" has no target: no room
    # Full: no route has room for one more car.
    assert not any(all(target[e] - used.get(e, 0) >= 1 for e in r) for r in routes[:3])
    assert len(sample(routes, target, random.Random(1), max_cars=2)) == 2  # noqa: S311


def test_the_car_sampler_stops_when_the_run_is_stopped() -> None:
    import random  # noqa: PLC0415

    from mobsim_worker.jobs.road.network import Stopped  # noqa: PLC0415
    from mobsim_worker.jobs.road.traffic import sample  # noqa: PLC0415

    with pytest.raises(Stopped):
        sample([["a"]], {"a": 5.0}, random.Random(1), 100, should_stop=lambda: True)  # noqa: S311


def test_the_cars_exhaust_is_added_up_for_the_network_and_by_street(tmp_path: Path) -> None:
    # Two edges of one street and an unnamed one; values in mg as SUMO writes them.
    out = tmp_path / "emissions.xml"
    out.write_text(
        '<meandata><interval begin="0" end="3600" id="cars">'
        '<edge id="a" sampledSeconds="1000" traveltime="10" CO2_abs="2000000" NOx_abs="3000" '
        'PMx_abs="500" fuel_abs="640000"/>'
        '<edge id="-a" sampledSeconds="500" traveltime="20" CO2_abs="1000000" NOx_abs="1000" '
        'PMx_abs="250" fuel_abs="320000"/>'
        '<edge id="b" sampledSeconds="100" traveltime="5" CO2_abs="500000" NOx_abs="nan" '
        'PMx_abs="100" fuel_abs="160000"/>'
        "</interval></meandata>"
    )
    streets = {"a": ("High Street", 100.0), "-a": ("High Street", 100.0), "b": ("", 50.0)}
    got = sim.read_emissions(str(out), streets)
    assert got is not None
    # Car-km: the seconds cars spent on the edge at their mean speed there (length over travel time).
    assert got["total"] == {"car_km": 13.5, "fuel_kg": 1.12, "co2_kg": 3.5, "nox_g": 4.0, "pm_g": 0.85}
    # Streets by name, both directions together; the unnamed edge counts for the network only.
    assert got["streets"] == [
        {"name": "High Street", "car_km": 12.5, "fuel_kg": 0.96, "co2_kg": 3.0, "nox_g": 4.0, "pm_g": 0.75}
    ]
    assert sim.read_emissions(str(tmp_path / "missing.xml"), streets) is None


def test_conflicts_are_counted_once_by_kind_and_place(tmp_path: Path) -> None:
    out = tmp_path / "ssm.xml"
    out.write_text(
        "<SSMLog>"
        # Rear-end, by time to collision, with a street line vehicle.
        '<conflict begin="10.00" end="20.00" ego="car1" foe="0v0">'
        '<minTTC time="12" position="8.5,47.1" type="2" value="1.2" speed="5"/>'
        '<maxDRAC time="12" position="8.5,47.1" type="2" value="1.0" speed="5"/>'
        '<PET time="NA" position="NA" type="NA" value="NA" speed="NA"/></conflict>'
        # The same encounter seen from the other vehicle: not counted again.
        '<conflict begin="10.00" end="20.00" ego="0v0" foe="car1">'
        '<minTTC time="12" position="8.5,47.1" type="3" value="1.2" speed="5"/></conflict>'
        # Crossing, by post-encroachment time only, at the same junction.
        '<conflict begin="30.00" end="35.00" ego="car2" foe="car3">'
        '<minTTC time="NA" position="NA" type="NA" value="NA" speed="NA"/>'
        '<PET time="31" position="8.5,47.1" type="10" value="0.8" speed="7"/></conflict>'
        # Merging, by braking, on a street.
        '<conflict begin="40.00" end="45.00" ego="car4" foe="car5">'
        '<minTTC time="41" position="8.6,47.2" type="6" value="2.9" speed="9"/>'
        '<maxDRAC time="41" position="8.6,47.2" type="6" value="4.0" speed="9"/></conflict>'
        # Nothing passed its limit, and one off the network.
        '<conflict begin="50.00" end="55.00" ego="car6" foe="car7">'
        '<minTTC time="51" position="8.5,47.1" type="2" value="2.5" speed="9"/></conflict>'
        '<conflict begin="60.00" end="65.00" ego="car8" foe="car9">'
        '<minTTC time="61" position="9.9,49.9" type="20" value="0.5" speed="9"/></conflict>'
        "</SSMLog>"
    )

    def locate(lon: float, lat: float) -> sim.ConflictPlace | None:
        if lon == 8.5:
            return sim.ConflictPlace("junction", "n1", "High Street / Mill Lane", (8.5001, 47.1001))
        if lon == 8.6:
            return sim.ConflictPlace("street", "High Street", "High Street", (lon, lat))
        return None

    got = sim.read_conflicts(str(out), sim.ConflictLimits(1.5, 3.4, 2.0), locate, {"0v0": 0})
    assert got is not None
    assert got["limits"] == {"ttc_s": 1.5, "drac_mps2": 3.4, "pet_s": 2.0}
    assert got["total"] == 4 and got["with_lines"] == 1
    assert got["by_kind"] == {"rear_end": 1, "merging": 1, "crossing": 1, "other": 1}
    junction, street = got["places"]
    assert junction == {
        "kind": "junction",
        "name": "High Street / Mill Lane",
        "lonlat": [8.5001, 47.1001],
        "n": 2,
        "rear_end": 1,
        "merging": 0,
        "crossing": 1,
        "other": 0,
        "lines": [0],
    }
    assert street["kind"] == "street" and street["n"] == 1 and street["merging"] == 1
    assert street["lines"] == []
    assert sim.read_conflicts(str(tmp_path / "missing.xml"), sim.ConflictLimits(), locate, {}) is None
    assert "by_tram_line" not in got
    # The railway's trams: counted by their line, once per encounter (car4 and car2 are trams here).
    trams = {"car4": "T1", "car2": "T2", "car3": "T2"}
    got = sim.read_conflicts(str(out), sim.ConflictLimits(1.5, 3.4, 2.0), locate, {"0v0": 0}, None, trams)
    assert got is not None and got["by_tram_line"] == {"T1": 1, "T2": 1}


def test_a_conflict_sumo_could_not_place_is_counted_but_shown_nowhere(tmp_path: Path) -> None:
    # SUMO writes a measure's position as nan or inf when it has none. Such a conflict still counts, and is
    # not passed on to be placed (where finding the junction near it failed on the NaN).
    out = tmp_path / "ssm.xml"
    out.write_text(
        "<SSMLog>"
        '<conflict begin="10.00" end="15.00" ego="car1" foe="0v0">'
        '<minTTC time="11" position="nan,nan" type="2" value="1.0" speed="5"/></conflict>'
        '<conflict begin="20.00" end="25.00" ego="car2" foe="car3">'
        '<PET time="21" position="-inf,inf" type="10" value="0.5" speed="7"/></conflict>'
        '<conflict begin="30.00" end="35.00" ego="car4" foe="car5">'
        '<minTTC time="31" position="8.6,nan" type="6" value="1.0" speed="9"/></conflict>'
        "</SSMLog>"
    )

    def locate(lon: float, lat: float) -> sim.ConflictPlace | None:
        assert math.isfinite(lon) and math.isfinite(lat), (lon, lat)
        return None

    got = sim.read_conflicts(str(out), sim.ConflictLimits(1.5, 3.4, 2.0), locate, {"0v0": 0})
    assert got is not None
    assert got["total"] == 3 and got["with_lines"] == 1
    assert got["by_kind"] == {"rear_end": 1, "merging": 1, "crossing": 1, "other": 0}
    assert got["places"] == []


def test_a_conflict_is_placed_at_a_later_measure_when_the_first_has_no_position(tmp_path: Path) -> None:
    # The first measure that passed (minTTC) has no position, a later one (maxDRAC) has: the conflict keeps
    # the first measure's kind and is shown at the later measure's place (review of PR 1128).
    out = tmp_path / "ssm.xml"
    out.write_text(
        "<SSMLog>"
        '<conflict begin="10.00" end="15.00" ego="car1" foe="car2">'
        '<minTTC time="11" position="nan,nan" type="2" value="1.0" speed="5"/>'
        '<maxDRAC time="11" position="8.6,47.2" type="6" value="4.0" speed="5"/></conflict>'
        "</SSMLog>"
    )
    asked: list[tuple[float, float]] = []

    def locate(lon: float, lat: float) -> sim.ConflictPlace | None:
        asked.append((lon, lat))
        return sim.ConflictPlace("street", "High Street", "High Street", (lon, lat))

    got = sim.read_conflicts(str(out), sim.ConflictLimits(1.5, 3.4, 2.0), locate, {})
    assert got is not None
    assert got["total"] == 1
    assert got["by_kind"] == {"rear_end": 1, "merging": 0, "crossing": 0, "other": 0}
    assert asked == [(8.6, 47.2)]
    (place,) = got["places"]
    assert place["kind"] == "street" and place["lonlat"] == [8.6, 47.2] and place["rear_end"] == 1


def test_there_is_no_junction_near_a_point_with_no_place(tmp_path: Path) -> None:
    pytest.importorskip("sumolib")
    from mobsim_worker.jobs.road import osm  # noqa: PLC0415 (needs SUMO)
    from mobsim_worker.jobs.road.network import RoadNet, netconvert  # noqa: PLC0415 (needs SUMO)

    data = osm.merge_tiles(tiles())
    osm.write(data, str(tmp_path / "streets.osm"))
    netconvert(str(tmp_path / "streets.osm"), str(tmp_path / "net.net.xml"), str(tmp_path), False, [])
    net = RoadNet(str(tmp_path / "net.net.xml"))
    assert net.junction_near(lonlat(1, 1)) is not None
    for p in [(math.nan, math.nan), (math.inf, 47.0), (8.5, -math.inf)]:
        assert net.junction_near(p) is None


def test_trams_of_two_lines_in_one_conflict_are_counted_in_the_same_order_in_every_process(
    tmp_path: Path,
) -> None:
    # The keys of by_tram_line follow the conflicts, ego's line first, whatever the process's hash seed.
    out = tmp_path / "ssm.xml"
    out.write_text(
        "<SSMLog>"
        + "".join(
            f'<conflict begin="{10 * k}.00" end="{10 * k + 5}.00" ego="{e}" foe="{f}">'
            f'<minTTC time="{10 * k + 1}" position="8.5,47.1" type="2" value="1.0" speed="5"/></conflict>'
            for k, (e, f) in enumerate([("tB", "tA"), ("tC", "tD")], start=1)
        )
        + "</SSMLog>"
    )
    trams = {"tA": "Alder", "tB": "Birch", "tC": "Cedar", "tD": "Dogwood"}
    code = (
        "import json, sys; from mobsim_worker.jobs.road import sim; "
        "got = sim.read_conflicts(sys.argv[1], sim.ConflictLimits(1.5, 3.4, 2.0), "
        "lambda lon, lat: sim.ConflictPlace('street', 'High Street', 'High Street', (lon, lat)), "
        "{}, None, json.loads(sys.argv[2])); print(json.dumps(list(got['by_tram_line'])))"
    )
    for seed in ("0", "1", "2", "3", "4", "5", "6", "7"):
        ran = subprocess.run(  # noqa: S603 (this interpreter, fixed arguments)
            [sys.executable, "-c", code, str(out), json.dumps(trams)],
            capture_output=True,
            text=True,
            env={**os.environ, "PYTHONHASHSEED": seed},
            check=False,
            timeout=120,
        )
        assert ran.returncode == 0, ran.stderr[-2000:]
        assert json.loads(ran.stdout) == ["Birch", "Alder", "Cedar", "Dogwood"], f"hash seed {seed}"


def test_a_run_gives_the_cars_exhaust_and_counts_conflicts_only_when_asked(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    base = {**SCENARIO, "lines": [line(0, "battery")], "depots": [depot()]}
    (tmp_path / "a").mkdir()
    _, plain, _ = run_road(settings, base, tiles(), Recorder(), str(tmp_path / "a"))
    em = plain["emissions"]
    assert em["model"] == sim.CAR_EMISSION_CLASS
    total = em["total"]
    assert total["car_km"] > 0 and total["fuel_kg"] > 0 and total["nox_g"] > 0 and total["pm_g"] > 0
    # A petrol car gives off about 3.1 kg of CO2 per kg of fuel, and 100 to 400 g of CO2 per km in a town.
    assert 2.9 < total["co2_kg"] / total["fuel_kg"] < 3.3
    assert 100 < 1000 * total["co2_kg"] / total["car_km"] < 400
    assert em["streets"] and em["streets"][0]["co2_kg"] >= em["streets"][-1]["co2_kg"]
    assert sum(s["co2_kg"] for s in em["streets"]) <= total["co2_kg"] + 0.01
    assert "conflicts" not in plain
    # An older diesel fleet, and conflicts counted.
    asked = {
        **base,
        "car_emission_class": "HBEFA4/PC_diesel_Euro-3",
        "conflicts": {"ttc_s": 1.5, "drac_mps2": 3.4, "pet_s": 2.0},
    }
    (tmp_path / "b").mkdir()
    _, counted, _ = run_road(settings, asked, tiles(), Recorder(), str(tmp_path / "b"))
    assert counted["emissions"]["model"] == "HBEFA4/PC_diesel_Euro-3"
    assert counted["emissions"]["total"]["nox_g"] > total["nox_g"]
    c = counted["conflicts"]
    assert c["total"] == sum(c["by_kind"].values()) > 0
    # Only conflicts the bus was in: not every car watches the cars round it (memory, Damascus); with the
    # bus ahead or behind (a car close behind it has no device of its own).
    assert c["scope"] == "lines" and c["with_lines"] == c["total"]
    assert c["places"] and c["places"][0]["n"] >= c["places"][-1]["n"]
    assert all(p["kind"] in ("junction", "street") and len(p["lonlat"]) == 2 for p in c["places"])
    assert sum(p["n"] for p in c["places"]) <= c["total"]


def test_a_stop_built_as_a_bay_pulls_the_bus_off_the_lane(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    ln = line(0, "battery")
    for p in ln["points"]:
        if p["kind"] == "stop":
            p["design"] = "bay"
    scenario = {**SCENARIO, "lines": [ln], "depots": [depot()]}
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    tmp_path.mkdir(parents=True, exist_ok=True)
    outcome, result, _ = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path))
    assert outcome == "done"
    # The bus's stops at the bay are off the lane (SUMO parking).
    assert 'parking="true"' in (tmp_path / "transit.rou.xml").read_text()
    ln_out = result["lines"][0]
    assert ln_out["problem"] is None and ln_out["trips_run"] == ln_out["trips"] > 0


def test_busy_stops_take_their_passenger_dwell_and_the_line_reports_the_longest(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    ln = line(0, "battery")
    ln["stop_dwells"] = [{"hour_s": h * H, "dwell_s": [30.0, 75.0, 40.0]} for h in (6, 7)]
    scenario = {**SCENARIO, "lines": [ln], "depots": [depot()]}
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    tmp_path.mkdir(parents=True, exist_ok=True)
    outcome, result, _ = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path))
    assert outcome == "done"
    routes = (tmp_path / "transit.rou.xml").read_text()
    assert 'duration="75.0"' in routes and 'duration="20.0"' not in routes
    out = result["lines"][0]
    assert out["problem"] is None
    assert out["dwell"]["usual_s"] == 20.0
    assert out["dwell"]["longest_s"] == 75.0 and out["dwell"]["stop"] == "Middle"
    assert 40.0 <= out["dwell"]["mean_s"] <= 75.0


def test_every_node_gets_a_ground_height_from_its_nearest_neighbour() -> None:
    from mobsim_worker.jobs.road import osm  # noqa: PLC0415

    data = merge_tiles(tiles())
    assert osm.fill_heights(data) == 0, "no heights loaded: the data stays flat"
    assert all("ele" not in t for _, _, t in data.nodes.values())
    ids = sorted(data.nodes)
    for k, nid in enumerate(ids):
        if k % 2 == 0:
            data.nodes[nid][2]["ele"] = str(100 + k)
    added = data.add_node((data.nodes[ids[0]][0] + 1e-5, data.nodes[ids[0]][1]))
    assert osm.fill_heights(data) == len(ids[::2])
    assert all(osm._height(t) is not None for _, _, t in data.nodes.values())
    # The added node sits next to the first node and takes its height.
    assert data.nodes[added][2]["ele"] == "100.0"


def test_streets_climb_where_the_ground_does(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road import osm  # noqa: PLC0415
    from mobsim_worker.jobs.road.network import RoadNet, netconvert  # noqa: PLC0415

    data = merge_tiles(tiles())
    west = min(v[0] for v in data.nodes.values())
    for lon, _, t in data.nodes.values():
        t["ele"] = f"{(lon - west) * 111_320 * 0.05:.1f}"  # a 5 % climb to the east
    osm.fill_heights(data)
    osm.write(data, str(tmp_path / "hill.osm"))
    netconvert(
        str(tmp_path / "hill.osm"), str(tmp_path / "hill.net.xml"), str(tmp_path), False, elevation=True
    )
    net = RoadNet(str(tmp_path / "hill.net.xml"))
    zs = [n.getCoord3D()[2] for n in net.net.getNodes()]
    assert max(zs) - min(zs) > 10


def _col_ways(i: int, *segments: int) -> list[int]:
    """OSM ways of column ``i`` (road_fixture numbers rows first, 4 segments each)."""
    return [100 + 4 * 5 + 4 * i + j + 1 for j in segments]


def test_junction_controls_take_the_planners_stops_then_the_osm_ones() -> None:
    from road_fixture import node_id  # noqa: PLC0415

    from mobsim_worker.jobs.road.osm import junction_controls  # noqa: PLC0415

    data = merge_tiles(tiles())
    data.nodes[node_id(3, 3)][2].update({"highway": "stop", "stop": "all"})
    data.nodes[node_id(1, 3)][2]["highway"] = "stop"
    # The planner's control wins over OSM's stop sign; lights alone keep it.
    data.nodes[node_id(3, 1)][2]["highway"] = "stop"
    main = _col_ways(1, 0, 1)
    c = junction_controls(
        data,
        [
            {"nodes": [node_id(1, 1)], "signals": False, "control": "two_way_stop", "main": main},
            {"nodes": [node_id(2, 1)], "signals": False, "control": "all_way_stop"},
            {"nodes": [node_id(3, 1)], "signals": False, "control": "none"},
            {"nodes": [node_id(1, 3)], "signals": False},
        ],
    )
    assert c.types[node_id(1, 1)] == "priority_stop"
    assert c.types[node_id(2, 1)] == "allway_stop"
    assert node_id(3, 1) not in c.types
    assert c.types[node_id(3, 3)] == "allway_stop"
    # A stop sign on the junction node without stop=all: the minor streets stop, netconvert ranks them.
    assert c.types[node_id(1, 3)] == "priority_stop"
    assert c.main == [([node_id(1, 1)], main)]
    assert (c.planner_stops, c.osm_stops) == (2, 2)


def test_a_stop_sign_before_a_junction_stops_its_street_and_the_others_are_the_main_road() -> None:
    from road_fixture import lonlat, node_id  # noqa: PLC0415

    from mobsim_worker.jobs.road.osm import junction_controls  # noqa: PLC0415

    data = merge_tiles(tiles())
    # A stop sign 10 m south of junction (1, 3) on Col 1.
    lon, lat = lonlat(1, 3)
    data.nodes[1] = (lon, lat - 10 / 111_320.0, {"highway": "stop"})
    way = data.ways[_col_ways(1, 2)[0]]
    way.nodes.insert(1, 1)
    c = junction_controls(data, [])
    assert c.types == {node_id(1, 3): "priority_stop"}
    # Row 3 both ways and Col 1 north of the junction have no stop sign: they are the main road.
    assert c.main == [([node_id(1, 3)], [113, 114, _col_ways(1, 3)[0]])]


def test_a_stop_sign_before_a_footway_crossing_stops_the_street_junction_beyond_it() -> None:
    from road_fixture import lonlat, node_id  # noqa: PLC0415

    from mobsim_worker.jobs.road.osm import junction_controls  # noqa: PLC0415

    data = merge_tiles(tiles())
    # A stop sign 10 m south of junction (1, 3) on Col 1, and a footway crossing Col 1 5 m south of it.
    lon, lat = lonlat(1, 3)
    data.nodes[1] = (lon, lat - 10 / 111_320.0, {"highway": "stop"})
    data.nodes[2] = (lon, lat - 5 / 111_320.0, {"highway": "crossing"})
    data.nodes[3] = (lon + 0.0001, lat - 5 / 111_320.0, {})
    way = data.ways[_col_ways(1, 2)[0]]
    way.nodes[1:1] = [1, 2]
    data.ways[9001] = Way(9001, [3, 2], {"highway": "footway"})
    c = junction_controls(data, [])
    assert c.types == {node_id(1, 3): "priority_stop"}
    assert c.main == [([node_id(1, 3)], [113, 114, _col_ways(1, 3)[0]])]


def test_stop_controls_reach_the_network_and_the_planners_main_road_has_priority(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from road_fixture import node_id  # noqa: PLC0415

    from mobsim_worker.jobs.road import osm  # noqa: PLC0415
    from mobsim_worker.jobs.road.network import RoadNet, netconvert, set_main_roads  # noqa: PLC0415
    from mobsim_worker.jobs.road.osm import junction_controls, way_of_edge  # noqa: PLC0415

    data = merge_tiles(tiles())
    main = _col_ways(1, 0, 1)
    setups = [
        {"nodes": [node_id(1, 1)], "signals": False, "control": "two_way_stop", "main": main},
        {"nodes": [node_id(3, 1)], "signals": False, "control": "all_way_stop"},
    ]
    c = junction_controls(data, setups)
    osm.apply_junction_setup(data, setups)
    osm.write(data, str(tmp_path / "town.osm"))
    net_file = str(tmp_path / "town.net.xml")
    netconvert(str(tmp_path / "town.osm"), net_file, str(tmp_path), False, node_types=c.types)
    assert set_main_roads(net_file, str(tmp_path), False, c.main) == 1
    net = RoadNet(net_file)
    two = net.net.getNode(str(node_id(1, 1)))
    assert two.getType() == "priority_stop"
    assert net.net.getNode(str(node_id(3, 1))).getType() == "allway_stop"
    states: dict[bool, set[str]] = {True: set(), False: set()}
    for e in two.getIncoming():
        for conns in e.getOutgoing().values():
            for x in conns:
                states[way_of_edge(e.getID()) in main].add(str(x.getState()))
    # Col 1 (the planner's main road) goes first; Row 1, of the same class, stops.
    assert "M" in states[True] and "s" not in states[True]
    assert states[False] == {"s"}


def test_priority_crossings_come_from_the_planner_then_from_osm_zebras() -> None:
    from road_fixture import lonlat, node_id  # noqa: PLC0415

    from mobsim_worker.jobs.road.osm import priority_crossings  # noqa: PLC0415

    data = merge_tiles(tiles())
    # A zebra 10 m south of junction (1, 3) on Col 1, and one on junction (3, 3) itself.
    lon, lat = lonlat(1, 3)
    data.nodes[1] = (lon, lat - 10 / 111_320.0, {"highway": "crossing", "crossing": "zebra"})
    data.ways[_col_ways(1, 2)[0]].nodes.insert(1, 1)
    data.nodes[node_id(3, 3)][2]["crossing_ref"] = "zebra"
    # A footway crossing the street there does not make the zebra a junction of its own.
    data.nodes[2] = (lon + 0.0001, lat - 10 / 111_320.0, {})
    data.ways[9001] = Way(9001, [1, 2], {"highway": "footway"})
    p = priority_crossings(
        data,
        [
            {"nodes": [node_id(1, 1)], "priority_crossings": True, "pedestrians_per_hour": 200},
            {"nodes": [node_id(3, 3)], "priority_crossings": False},
            {"nodes": [node_id(1, 3)], "pedestrians_per_hour": 40},
            {"nodes": [node_id(2, 1)], "priority_crossings": True},
        ],
        90.0,
    )
    assert p.junctions == [
        ([node_id(1, 1)], 200.0),
        ([node_id(2, 1)], 90.0),
        ([node_id(1, 3)], 40.0),
    ]
    assert (p.planner, p.osm) == (2, 1)


def test_cars_give_way_to_people_at_priority_crossings_but_not_at_lights(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from road_fixture import node_id  # noqa: PLC0415

    from mobsim_worker.jobs.road import osm  # noqa: PLC0415
    from mobsim_worker.jobs.road.network import (  # noqa: PLC0415
        RoadNet,
        add_priority_crossings,
        netconvert,
        write_crossing_walks,
    )

    data = merge_tiles(tiles())
    osm.write(data, str(tmp_path / "town.osm"))
    net_file = str(tmp_path / "town.net.xml")
    netconvert(str(tmp_path / "town.osm"), net_file, str(tmp_path), False)
    before = RoadNet(net_file)
    bus_lanes = {e.getID(): before.bus_lane(e).getID() for e in before.net.getEdges() if before.bus_lane(e)}
    # (2, 2) has traffic lights: people cross there on their green, so it gets no priority crossing.
    built_crossings = add_priority_crossings(
        net_file, str(tmp_path), False, [([node_id(1, 1)], 120.0), ([node_id(2, 2)], 120.0)]
    )
    assert built_crossings.junctions == 1
    walks = built_crossings.walks
    net = RoadNet(net_file)
    node = net.net.getNode(str(node_id(1, 1)))
    states = {
        str(x.getState())
        for e in node.getIncoming()
        if e.getFunction() == ""
        for conns in e.getOutgoing().values()
        for x in conns
    }
    assert states  # every street at it still connects
    # Every link there now gives way to people on the crossing; among cars the main road still goes first.
    assert states == {"m"}
    net.vehicle_states = built_crossings.vehicle_states
    among_cars = {
        net.vehicle_state(x)
        for e in node.getIncoming()
        if e.getFunction() == ""
        for conns in e.getOutgoing().values()
        for x in conns
    }
    assert "M" in among_cars
    import sumolib  # noqa: PLC0415

    full = sumolib.net.readNet(net_file, withInternal=True, withPedestrianConnections=True)
    built = [e for e in full.getEdges(withInternal=True) if e.getFunction() == "crossing"]
    assert built and all(e.getID().startswith(f":{node_id(1, 1)}_c") for e in built)
    # Two walks per two-way street, the 120 people an hour shared out among them.
    assert walks and len(walks) % 2 == 0
    assert sum(w.per_hour for w in walks) == pytest.approx(120.0)
    # Buses keep their lanes: a sidewalk is added beside them, not in their place.
    for eid, lane in bus_lanes.items():
        moved = net.bus_lane(net.edge(eid))
        assert moved is not None and moved.allows("bus")
        assert lane.rsplit("_", 1)[0] == moved.getID().rsplit("_", 1)[0]
    # The walks load and run in SUMO.
    import libsumo  # noqa: PLC0415

    rou = str(tmp_path / "walks.rou.xml")
    write_crossing_walks(walks, 0.0, 600.0, rou)
    libsumo.start(["sumo", "-n", net_file, "-r", rou, "--no-step-log", "--seed", "1", "--end", "600"])
    try:
        seen: set[str] = set()
        crossed = False
        while libsumo.simulation.getTime() < 600:
            libsumo.simulationStep()
            for pid in libsumo.person.getIDList():
                seen.add(pid)
                crossed |= libsumo.person.getRoadID(pid) in {e.getID() for e in built}
        assert len(seen) > 5
        assert crossed
    finally:
        libsumo.close()


def test_a_line_runs_with_people_crossing_at_priority_crossings(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from road_fixture import node_id  # noqa: PLC0415

    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    junctions = [{"nodes": [node_id(i, 2)], "priority_crossings": True} for i in range(5)]
    scenario = {
        **SCENARIO,
        "lines": [line(0, "battery")],
        "depots": [depot()],
        "junctions": junctions,
        "crossing_pedestrians_per_hour": 300,
    }
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    tmp_path.mkdir(parents=True, exist_ok=True)
    outcome, result, _ = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path))
    assert outcome == "done"
    notes = [n for n in result["notes"] if n["msg"]["key"] == "road.note.priorityCrossings"]
    # The middle junction has traffic lights, so it gets none.
    assert len(notes) == 1 and 1 <= notes[0]["msg"]["args"]["junctions"] <= 4
    assert "<personFlow" in (tmp_path / "crossings.rou.xml").read_text()
    ln = result["lines"][0]
    assert ln["problem"] is None and ln["trips_run"] == ln["trips"] > 0


def test_a_vehicle_without_a_slot_leaves_by_the_gate_without_a_lap_of_the_yard(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road import osm, service  # noqa: PLC0415
    from mobsim_worker.jobs.road.network import RoadNet, netconvert  # noqa: PLC0415

    tmp_path.mkdir(parents=True, exist_ok=True)
    data = osm.merge_tiles(tiles())
    d = depot()
    d["assignments"] = []
    ways = {"d1": osm.add_depot(data, d["network"])}
    keep = [str(i) for i in data.ways if i >= osm.ADDED_ID_BASE]
    osm.write(data, str(tmp_path / "streets.osm"))
    netconvert(str(tmp_path / "streets.osm"), str(tmp_path / "net.net.xml"), str(tmp_path), False, keep)
    net = RoadNet(str(tmp_path / "net.net.xml"))
    with structlog.testing.capture_logs() as logs:
        plan = service.plan_line(net, {**line(0), "depot": "d1"}, service.Depots(net, [d], ways))
    assert any(n["msg"]["key"] == "road.note.noSlot" for n in plan.notes)
    # The log says why, so a run that starts at the gate can be traced (retest A6, 10 Dec).
    why = [e["why"] for e in logs if e["event"] == "road vehicle has no depot slot"]
    assert why and why[0] == "the depot assigns no slot to this vehicle (0 of the line's vehicles have one)"
    yard = {str(w) for w in ways["d1"].edge_way.values()}
    gate = str(ways["d1"].edge_way["e0"])
    for v in plan.vehicles:
        # It starts just inside the gate facing out, and does not drive into the yard before its first trip.
        assert v.route[0] == f"-{gate}"
        first_street = next(i for i, e in enumerate(v.route) if e.lstrip("-") not in yard)
        assert all(e.lstrip("-") not in yard for e in v.route[first_street : first_street + 5])
        assert v.route[:first_street] == [f"-{gate}"]


def test_junction_level_of_service_follows_the_hcm_limits_and_is_f_over_capacity() -> None:
    from mobsim_worker.jobs.road.junctions import level  # noqa: PLC0415

    assert level(10.0, 0.5, signal=True) == "A"
    assert level(30.0, 0.5, signal=True) == "C"
    assert level(30.0, 0.5, signal=False) == "D"
    assert level(81.0, 0.5, signal=True) == "F"
    assert level(51.0, 0.5, signal=False) == "F"
    assert level(5.0, 1.05, signal=True) == "F"


def test_gap_and_roundabout_capacity_fall_as_the_conflicting_flow_grows() -> None:
    from mobsim_worker.jobs.road.junctions import gap_capacity, roundabout_capacity  # noqa: PLC0415

    # HCM equation 20-36: a side street left turn (7.1 s, 3.5 s) against 500 veh/h, about 484 veh/h.
    assert gap_capacity(500.0, 7.1, 3.5) == pytest.approx(484.5, abs=0.5)
    assert gap_capacity(0.0, 6.2, 3.3) == pytest.approx(3600 / 3.3)
    assert gap_capacity(1000.0, 6.5, 4.0) < gap_capacity(500.0, 6.5, 4.0)
    assert roundabout_capacity(0.0, 1) == pytest.approx(1380.0)
    assert roundabout_capacity(600.0, 1) == pytest.approx(1380.0 * math.exp(-1.02e-3 * 600))
    assert roundabout_capacity(600.0, 2) == pytest.approx(1420.0 * math.exp(-0.85e-3 * 600))


def test_junction_values_take_the_scenarios_and_keep_defaults_for_missing_or_bad_ones() -> None:
    from mobsim_worker.jobs.road.junctions import JunctionValues  # noqa: PLC0415

    v = JunctionValues.of({"saturation_pcphpl": 1800, "bus_pce": -1, "lost_s": "x"})
    assert v.saturation_pcphpl == 1800.0
    assert v.bus_pce == 2.0 and v.lost_s == 4.0
    assert JunctionValues.of(None) == JunctionValues()


def test_the_junction_report_covers_both_peaks_of_one_run(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    scenario = {
        **SCENARIO,
        "lines": [line(0, "battery")],
        "depots": [depot()],
        "second": {"lines": [line(0, "battery")]},
        "junction_report": {"saturation_pcphpl": 1900, "bus_pce": 2},
    }
    settings = {
        "params": {
            "from_s": 7 * H,
            "to_s": 7.5 * H,
            "warmup_s": 600,
            "seed": 1,
            "second": {"from_s": 7 * H, "to_s": 7.5 * H},
        }
    }
    rec = Recorder()
    tmp_path.mkdir(parents=True, exist_ok=True)
    outcome, result, replay = run_road(settings, scenario, tiles(), rec, str(tmp_path))
    assert outcome == "done" and replay
    assert rec.steps.count("planning") == 2
    for res in (result, result["second"]):
        js = res["junctions"]
        assert js, "the line drives through junctions"
        kinds = {j["kind"] for j in js}
        assert kinds <= {"signal", "give_way", "stop", "allway_stop", "roundabout"}
        assert "signal" in kinds
        order = ["ABCDEF".index(j["los"]) for j in js]
        assert order == sorted(order, reverse=True)
        for j in js:
            groups = [g for a in j["approaches"] for g in a["groups"]]
            assert j["los"] == max(g["los"] for g in groups)
            for g in groups:
                assert g["capacity_pcph"] > 0 and g["volume_pcph"] >= 0 and g["delay_s"] >= 0
                assert g["vc"] == pytest.approx(g["volume_pcph"] / g["capacity_pcph"], abs=1e-3)
                assert set(g["turns"]) <= set("LTR") and g["turns"]
        assert any(g["volume_pcph"] > 0 for j in js for a in j["approaches"] for g in a["groups"])
    assert result["second"]["run"]["from_s"] == 7 * H


def test_a_line_with_signal_priority_is_also_run_without_it_and_the_lights_count_what_they_gave(
    tmp_path: Path,
) -> None:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    ln = line(0, "battery")
    ln["signal_priority"] = {"actions": ["extend", "early", "insert"], "when": "always"}
    scenario = {**SCENARIO, "lines": [ln], "depots": [depot()], "signal_priority": {"detect_m": 120}}
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    tmp_path.mkdir(parents=True, exist_ok=True)
    outcome, result, replay = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path))
    assert outcome == "done" and replay
    assert (tmp_path / "without" / "stops.xml").exists()
    pr = result["priority"]
    row = pr["lines"][0]
    assert row["index"] == 0 and row["when"] == "always"
    assert row["run_cycle_s"] > 0 and row["without_run_cycle_s"] > 0
    assert pr["junctions"], "the line passes a traffic light"
    j = pr["junctions"][0]
    assert j["calls"] > 0 and j["extended"] + j["early"] + j["inserted"] > 0
    assert all(a["without_delay_s"] is not None for a in j["approaches"])
    # Without a line asking for priority there is no second run.
    (tmp_path / "b").mkdir()
    _, plain, _ = run_road(
        settings,
        {**SCENARIO, "lines": [line(0, "battery")], "depots": [depot()]},
        tiles(),
        Recorder(),
        str(tmp_path / "b"),
    )
    assert "priority" not in plain


def test_a_corridor_plan_runs_its_lights_on_one_cycle_and_is_also_run_without_it(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from road_fixture import node_id  # noqa: PLC0415

    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    # Lights at the middle crossing of Main Street (OSM) and at the next one east (set up in the GIS tab).
    junctions = [{"nodes": [node_id(3, 2)], "signals": True, "control": "signals"}]
    plan = {
        "corridors": [
            {
                "name": "Main Street",
                "cycle_s": 70,
                "weight_a": 0.5,
                "junctions": [
                    {
                        "nodes": [node_id(2, 2)],
                        "main": [110, 111],
                        "main_green_s": 40,
                        "cross_green_s": 20,
                        "offset_s": 0,
                    },
                    {
                        "nodes": [node_id(3, 2)],
                        "main": [111, 112],
                        "main_green_s": 40,
                        "cross_green_s": 20,
                        "offset_s": 16,
                    },
                ],
            }
        ]
    }
    scenario = {
        **SCENARIO,
        "lines": [line(0, "battery")],
        "depots": [depot()],
        "junctions": junctions,
        "signal_plan": plan,
    }
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    outcome, result, _ = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path))
    assert outcome == "done"
    assert (tmp_path / "corridors.add.xml").exists()
    assert (tmp_path / "without_plan" / "stops.xml").exists()
    (c,) = result["corridors"]
    assert c["name"] == "Main Street" and c["cycle_s"] == 70
    assert [j["offset_s"] for j in c["junctions"]] == [0, 16]
    assert all(j["planned"] for j in c["junctions"])
    for j in c["junctions"]:
        green = sum(b - a for a, b in j["windows"])
        # The yellows keep their time; the greens share what the cycle has over the plan's.
        assert green == pytest.approx(j["main_green_s"], abs=4)
        assert j["main_delay_s"] is not None and j["without_main_delay_s"] is not None
    assert c["paths"], "the line drives along the corridor"
    assert {p["dir"] for p in c["paths"]} == {"a", "b"}
    assert c["lines"] and c["lines"][0]["time_s"] > 0 and c["lines"][0]["without_time_s"] is not None


def test_a_corridor_light_starts_its_streets_green_at_its_offset_in_every_cycle(tmp_path: Path) -> None:
    from road_fixture import node_id  # noqa: PLC0415

    from mobsim_worker.jobs.road import corridor  # noqa: PLC0415
    from mobsim_worker.jobs.road.network import _nodes_by_osm, sumo_binary  # noqa: PLC0415

    _, net = _town_with_setup(tmp_path)
    by_osm = _nodes_by_osm(net.net)
    light = {
        "nodes": [node_id(2, 2)],
        "main": [110, 111],
        "main_green_s": 30,
        "cross_green_s": 20,
        "offset_s": 17,
    }
    # A corridor needs two lights: a junction without lights, or the same light twice, leaves one.
    for second in ({"nodes": [node_id(1, 1)]}, light):
        plan = {"corridors": [{"name": "C", "cycle_s": 60, "junctions": [light, second]}]}
        assert corridor.corridors_of(net, plan, by_osm) == []
    import libsumo  # noqa: PLC0415

    t0 = corridor.Timing("", "", "", (0, 0), (0, 0), frozenset({110, 111}), 30, 20, 17)
    node = by_osm[str(node_id(2, 2))]
    t0.tls = next(x.getTLSID() for x in node.getConnections() if x.getTLSID())
    corr = corridor.Corridor("C", 60, 0.5, [t0])
    assert corridor.build(net, [corr]) == []
    assert t0.phases[0][1] != t0.phases[1][1] and sum(d for d, _ in t0.phases) == pytest.approx(60)
    add = tmp_path / "c.add.xml"
    assert corridor.write_programs([corr], str(add)) == 1
    libsumo.start(
        [
            sumo_binary("sumo"),
            "-n",
            str(tmp_path / "town.net.xml"),
            "-a",
            str(add),
            "--begin",
            "1000",
            "--no-step-log",
        ]
    )
    try:
        assert libsumo.trafficlight.getProgram(t0.tls) == corridor.PROGRAM
        starts = []
        last = None
        for _ in range(150):
            libsumo.simulationStep()
            ph = libsumo.trafficlight.getPhase(t0.tls)
            if ph == 0 and last not in (None, 0):
                starts.append(libsumo.simulation.getTime() - 1)
            last = ph
        assert starts and all(s % 60 == 17 for s in starts)
    finally:
        libsumo.close()


def short_line() -> dict[str, Any]:
    """The fixture line with a stop each way at Middle, and every 2nd departure turning short there."""
    ln = line(0, "battery")
    a, b, c = (p["lonlat"] for p in ln["points"])
    b2 = [b[0], b[1]]
    back = ln["legs"][2]["coords"]
    ln["points"].append({"name": "Middle", "kind": "stop", "lonlat": b2})
    ln["legs"][2] = {"coords": [*back[:3], b2], "time_s": 50.0}
    ln["legs"].append({"coords": [b2, *back[3:]], "time_s": 50.0})
    ln["short_turns"] = [{"turn_at": 1, "back_from": 3, "coords": [], "time_s": 90.0}]
    ln["departure_turns"] = [None if k % 2 == 0 else 0 for k in range(len(ln["departures"]))]
    return ln


def test_a_short_trip_waits_at_the_turn_stop_and_comes_back_without_the_far_end() -> None:
    ln = short_line()
    offs, cycle = planned_offsets(ln)
    turn = short_turns(ln)[0]
    assert turn is not None
    s_offs, s_cycle = short_offsets(ln, offs, cycle, turn)
    # As far as the turn stop as planned, with the layover there; not the far end; the turn's time back.
    assert s_offs[1] == offs[1] + ln["layover_s"]
    assert 2 not in s_offs
    assert s_offs[3] == pytest.approx(s_offs[1] + 90.0 + ln["dwell_s"])
    assert s_cycle < cycle
    # A turn that does not fit the circuit (the turn stop after the other) is left out: its trips run it all.
    assert short_turns({**ln, "short_turns": [{"turn_at": 3, "back_from": 1}]}) == [None]
    # Trips go to the vehicle planned back first, each with its own circuit time.
    assert trip_blocks([(0, 1000), (600, 300), (900, 1000)]) == [[0], [1, 2]]


def test_a_line_with_short_trips_runs_them_in_traffic(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road import osm, service  # noqa: PLC0415
    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)
    from mobsim_worker.jobs.road.network import RoadNet, netconvert  # noqa: PLC0415

    tmp_path.mkdir(parents=True, exist_ok=True)
    data = osm.merge_tiles(tiles())
    d = depot()
    ways = {"d1": osm.add_depot(data, d["network"])}
    keep = [str(i) for i in data.ways if i >= osm.ADDED_ID_BASE]
    osm.write(data, str(tmp_path / "streets.osm"))
    netconvert(str(tmp_path / "streets.osm"), str(tmp_path / "net.net.xml"), str(tmp_path), False, keep)
    net = RoadNet(str(tmp_path / "net.net.xml"))
    ln = short_line()
    plan = service.plan_line(net, ln, service.Depots(net, [d], ways))
    assert plan.problem is None
    short = [(v, t) for v in plan.vehicles for t, k in enumerate(v.turns) if k == 0]
    assert len(short) == 3
    for v, t in short:
        calls = [s for s in v.stops if s.trip == t and s.kind != "last"]
        # It calls at West End, Middle (where it turns and waits) and Middle the other way, not at East End.
        assert [s.point for s in calls] == [0, 1, 3]
        assert calls[1].kind == "end_stop"
        assert calls[1].planned_dep == pytest.approx(v.trips[t] + 60 + 20 + 120)

    scenario = {**SCENARIO, "lines": [ln], "depots": [depot()]}
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    (tmp_path / "run").mkdir()
    outcome, result, _ = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path / "run"))
    assert outcome == "done"
    r = result["lines"][0]
    assert r["problem"] is None and r["trips_run"] == r["trips"] == 6
    assert result["run"]["teleports"] == 0


def test_rebuilding_the_network_keeps_its_street_names(tmp_path: Path) -> None:
    """set_main_roads and add_priority_crossings rebuild the network; the streets keep their names."""
    pytest.importorskip("libsumo")
    from road_fixture import node_id  # noqa: PLC0415

    from mobsim_worker.jobs.road import osm  # noqa: PLC0415
    from mobsim_worker.jobs.road.network import (  # noqa: PLC0415
        RoadNet,
        add_priority_crossings,
        netconvert,
        set_main_roads,
    )

    data = merge_tiles(tiles())
    setups = [
        {"nodes": [node_id(1, 1)], "signals": False, "control": "two_way_stop", "main": _col_ways(1, 0, 1)}
    ]
    c = osm.junction_controls(data, setups)
    osm.apply_junction_setup(data, setups)
    osm.write(data, str(tmp_path / "town.osm"))
    net_file = str(tmp_path / "town.net.xml")
    netconvert(str(tmp_path / "town.osm"), net_file, str(tmp_path), False, node_types=c.types)
    names = {e.getID(): e.getName() for e in RoadNet(net_file).net.getEdges()}
    assert any(names.values())
    assert set_main_roads(net_file, str(tmp_path), False, c.main) == 1
    assert add_priority_crossings(net_file, str(tmp_path), False, [([node_id(3, 3)], 60.0)]).junctions == 1
    after = {e.getID(): e.getName() for e in RoadNet(net_file).net.getEdges()}
    assert {k: after[k] for k in names if k in after} == names


def test_the_replay_carries_each_line_vehicles_sections_as_given() -> None:
    from mobsim_worker.jobs.road.sim import vehicle_sections  # noqa: PLC0415

    sec = {"lengthM": 9.7, "widthM": 2.55, "pivotsM": [1.9, 8.5], "hung": False}
    lines = [
        {"index": 0, "vehicle": {"length_m": 12.0, "sections": [sec]}},
        {"index": 1, "vehicle": {"length_m": 12.0}},
        {"index": 2, "vehicle": {"sections": []}},
    ]
    assert vehicle_sections(lines) == {0: [sec]}
