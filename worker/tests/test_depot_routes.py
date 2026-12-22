"""Depot runs found in traffic (``road/depot_routes.py``): from the slot to the first stop and back."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest
from road_fixture import depot, line, lonlat, tiles

from mobsim_worker.jobs.road.depot_routes import JAM_S, DepotRouter, DepotRun

H = 3600.0


def _detour_line() -> dict[str, Any]:
    """Line 0 with its pull-out drawn the long way round: east to column 3, north, and back west."""
    ln = line(0, "battery")
    out = ln["pull_out"]["coords"]
    fence, first = out[0], out[-1]
    ln["pull_out"]["coords"] = [
        fence,
        list(lonlat(1, 0)),
        list(lonlat(3, 0)),
        list(lonlat(3, 1)),
        list(lonlat(1, 1)),
        list(lonlat(0, 1)),
        list(lonlat(0, 2)),
        first,
    ]
    return ln


def test_the_drawn_depot_runs_are_measured_but_not_driven(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road import osm, service  # noqa: PLC0415
    from mobsim_worker.jobs.road.network import RoadNet, netconvert  # noqa: PLC0415

    data = osm.merge_tiles(tiles())
    d = depot()
    ways = {"d1": osm.add_depot(data, d["network"])}
    keep = [str(i) for i in data.ways if i >= osm.ADDED_ID_BASE]
    osm.write(data, str(tmp_path / "streets.osm"))
    netconvert(str(tmp_path / "streets.osm"), str(tmp_path / "net.net.xml"), str(tmp_path), False, keep)
    net = RoadNet(str(tmp_path / "net.net.xml"))
    plan = service.plan_line(net, _detour_line(), service.Depots(net, [d], ways))
    assert plan.problem is None and plan.vehicles
    v = plan.vehicles[0]
    first = v.route[len(v.route) - v.first_from_end]
    last = v.route[len(v.route) - v.last_from_end]
    # The first stop's street at the start of the service, and back at it (the other way) at the end.
    assert first == v.stops[0].lane.rsplit("_", 1)[0]
    assert v.stops[-1].kind == "last" and last == v.stops[-1].lane.rsplit("_", 1)[0]
    out_m = sum(float(net.edge(e).getLength()) for e in v.route[: len(v.route) - v.first_from_end])
    # The planned way out is the short one: much shorter than the drawn detour, which is measured.
    assert v.out_drawn_m is not None and v.out_drawn_m > 1200
    assert out_m < 0.6 * v.out_drawn_m
    assert v.in_drawn_m is not None and v.in_drawn_m > 400
    # The drawn run's notes do not apply: it is not followed.
    assert not any(n["msg"]["key"].startswith("road.note.pull") for n in plan.notes)
    # It leaves its slot in time to drive the whole way out to the first stop.
    assert v.depart <= v.trips[0] - service.READY_BEFORE_S - out_m / 8.0


def test_a_vehicle_without_a_slot_goes_back_in_through_a_gate(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road import osm, service  # noqa: PLC0415
    from mobsim_worker.jobs.road.network import RoadNet, netconvert  # noqa: PLC0415

    data = osm.merge_tiles(tiles())
    d = depot()
    d["assignments"] = []
    ways = {"d1": osm.add_depot(data, d["network"])}
    keep = [str(i) for i in data.ways if i >= osm.ADDED_ID_BASE]
    osm.write(data, str(tmp_path / "streets.osm"))
    netconvert(str(tmp_path / "streets.osm"), str(tmp_path / "net.net.xml"), str(tmp_path), False, keep)
    net = RoadNet(str(tmp_path / "net.net.xml"))
    depots = service.Depots(net, [d], ways)
    plan = service.plan_line(net, line(0, "battery"), depots)
    assert plan.problem is None and plan.vehicles
    for v in plan.vehicles:
        assert v.route[-1] in depots.gate_edges["d1"] and not v.parks


def test_buses_drive_the_quickest_way_to_the_first_stop_and_back(tmp_path: Path) -> None:
    pytest.importorskip("libsumo")
    from test_road import SCENARIO, Recorder  # noqa: PLC0415

    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415

    scenario = {**SCENARIO, "lines": [_detour_line()], "depots": [depot()]}
    settings = {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1}}
    outcome, result, _ = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path))
    assert outcome == "done"
    ln = result["lines"][0]
    assert ln["problem"] is None and ln["trips_run"] == ln["trips"] > 0
    runs = ln["depot_runs"]
    assert runs["out_drawn_m"] > 1200
    # Driven out: well short of the drawn detour; and back to the depot.
    assert 0 < runs["out_m"] < 0.6 * runs["out_drawn_m"]
    assert runs["in_m"] > 0


@dataclass
class _Found:
    edges: tuple[str, ...]


@dataclass
class _Sumo:
    """libsumo as the router sees it: one bus on a route a → b → c → d (first stop on c), then e, f."""

    route: list[str] = field(default_factory=lambda: ["a", "b", "c", "d", "e", "f"])
    index: int = 0
    road: str = "a"
    speed: float = 0.0
    stopped: bool = True
    quickest: tuple[str, ...] = ("a", "x", "c")
    asked: list[tuple[str, str]] = field(default_factory=list)
    departed: list[str] = field(default_factory=lambda: ["v"])
    #: The quickest way back to the yard, and the odometer (None: 100 m a street).
    back: tuple[str, ...] | None = None
    odo: float | None = None

    class TraCIException(Exception):  # noqa: N818 (libsumo's name)
        pass

    @property
    def simulation(self) -> Any:
        sumo = self

        class Simulation:
            def getDepartedIDList(self) -> list[str]:  # noqa: N802
                out, sumo.departed = sumo.departed, []
                return out

            def getArrivedIDList(self) -> list[str]:  # noqa: N802
                return []

            def findRoute(self, a: str, b: str, vType: str, routingMode: int) -> _Found:  # noqa: N802, N803
                sumo.asked.append((a, b))
                if b == "c":
                    return _Found(sumo.quickest)
                if sumo.back is not None:
                    return _Found(sumo.back)
                return _Found(tuple(sumo.route[sumo.index :]))

        return Simulation()

    @property
    def vehicle(self) -> Any:
        sumo = self

        class Vehicle:
            def getRoute(self, vid: str) -> list[str]:  # noqa: N802
                return list(sumo.route)

            def getRouteIndex(self, vid: str) -> int:  # noqa: N802
                return sumo.index

            def getRoadID(self, vid: str) -> str:  # noqa: N802
                return sumo.road

            def getStopState(self, vid: str) -> int:  # noqa: N802
                return 1 if sumo.stopped else 0

            def getSpeed(self, vid: str) -> float:  # noqa: N802
                return sumo.speed

            def getTypeID(self, vid: str) -> str:  # noqa: N802
                return "bus"

            def getDistance(self, vid: str) -> float:  # noqa: N802
                return 100.0 * sumo.index if sumo.odo is None else sumo.odo

            def setRoute(self, vid: str, edges: list[str]) -> None:  # noqa: N802
                # As SUMO does: the new route starts on the vehicle's edge.
                sumo.route, sumo.index = list(edges), 0

        return Vehicle()


def test_a_bus_takes_the_quickest_way_when_it_leaves_and_again_when_stuck_and_keeps_its_line() -> None:
    sumo = _Sumo()
    r = DepotRun(vid="v", line=0, first_from_end=4, last_from_end=4, out_drawn_m=900.0)
    router = DepotRouter([r])
    router.step(sumo, 0.0, 1.0)
    assert sumo.asked == []  # Parked in its slot: nothing to route.
    sumo.stopped, sumo.speed = False, 5.0
    router.step(sumo, 10.0, 1.0)
    # Leaving: the quickest way to the first stop's street; the line's route after it is kept.
    assert sumo.route == ["a", "x", "c", "d", "e", "f"] and r.rerouted == 1
    # Stuck on x: after JAM_S it looks again, and takes the new way.
    sumo.index, sumo.road, sumo.speed = 1, "x", 0.0
    sumo.quickest = ("x", "y", "c")
    router.step(sumo, 20.0, 1.0)
    router.step(sumo, 20.0 + JAM_S - 1, 1.0)
    assert sumo.route == ["a", "x", "c", "d", "e", "f"]
    router.step(sumo, 20.0 + JAM_S, 1.0)
    assert sumo.route == ["x", "y", "c", "d", "e", "f"] and r.rerouted == 2
    # At the first stop's street: in service, the depot run measured.
    sumo.index, sumo.road, sumo.speed = 2, "c", 5.0
    router.step(sumo, 100.0, 1.0)
    assert r.phase == "service" and r.out_m == 200.0
    assert router.results()[0]["out_m"] == 200.0 and router.results()[0]["out_drawn_m"] == 900.0


def test_only_the_street_part_of_a_depot_run_is_found_in_traffic() -> None:
    sumo = _Sumo(quickest=("b", "y", "c"))
    r = DepotRun(vid="v", line=0, first_from_end=4, last_from_end=4)
    router = DepotRouter([r], yard={"y", "a"})
    sumo.stopped, sumo.speed = False, 5.0
    router.step(sumo, 10.0, 1.0)
    # In the yard (a) it keeps its planned way.
    assert sumo.asked == [] and not r.routed
    # On the street (b): quicker through the yard lane y, where buses may stand parked, so not taken.
    sumo.index, sumo.road = 1, "b"
    router.step(sumo, 20.0, 1.0)
    assert sumo.asked == [("b", "c")] and r.routed and r.rerouted == 0
    assert sumo.route == ["a", "b", "c", "d", "e", "f"]
    # Measured from where it left the yard (b) to the first stop's street.
    sumo.index, sumo.road = 2, "c"
    router.step(sumo, 30.0, 1.0)
    assert r.phase == "service" and r.out_m == 100.0


def test_the_run_back_is_measured_from_the_last_stop_s_street_also_when_its_way_changed() -> None:
    sumo = _Sumo(back=("d", "y", "z", "f"), index=3, road="d", odo=900.0)
    r = DepotRun(vid="v", line=0, first_from_end=4, last_from_end=3, phase="service")
    router = DepotRouter([r], yard={"f"})
    router.step(sumo, 10.0, 1.0)  # At the last stop (d).
    sumo.stopped, sumo.speed = False, 5.0
    router.step(sumo, 20.0, 1.0)  # Leaving it: a quicker way back, which starts on d.
    assert r.phase == "in" and sumo.route == ["d", "y", "z", "f"] and r.from_m is None
    sumo.index, sumo.road, sumo.odo = 1, "y", 1000.0
    router.step(sumo, 30.0, 1.0)
    sumo.index, sumo.road, sumo.odo = 2, "z", 1200.0
    router.step(sumo, 40.0, 1.0)
    sumo.index, sumo.road, sumo.odo = 3, "f", 1500.0
    router.step(sumo, 50.0, 1.0)
    assert r.in_m == 500.0
