"""Trams in the road run (``road/trams.py``): the rail kernel hands trams to SUMO on its street stretches."""

from __future__ import annotations

import gzip
import json
import math
import sys
import time
import types
from pathlib import Path
from typing import Any

import pytest
from road_fixture import DLAT, DLON, depot, line, lonlat, tiles

from mobsim_worker.jobs.road import trams
from mobsim_worker.jobs.road.trams import Path as StreetPath

H = 3600.0
TOPOLOGY = Path(__file__).parents[2] / "crates/rail-model/tests/data/tram_signals.json"


def test_local_metres_go_back_to_degrees() -> None:
    origin = lonlat(0, 2)
    assert trams.from_local(origin, 0.0, 0.0) == pytest.approx(origin)
    lon, lat = trams.from_local(origin, 200.0, 200.0)
    # The test town's grid is 200 m (within a metre) east and north.
    assert (lon - origin[0]) / DLON == pytest.approx(1.0, abs=0.005)
    assert (lat - origin[1]) / DLAT == pytest.approx(1.0, abs=0.005)


def test_each_track_of_a_street_stretch_gets_its_centre_line() -> None:
    topo = TOPOLOGY.read_text()
    kernel = [{"id": "sr3-1002-0", "line": 0}, {"id": "sr3-1002-0", "line": 1}, {"id": "gone", "line": 0}]
    streets = trams.streets_of(topo, kernel)
    assert [(s.index, s.line, s.way, s.running) for s in streets] == [
        (0, 0, 1002, "reserved"),
        (1, 1, 1002, "reserved"),
    ]
    origin = json.loads(topo)["origin"]
    for st in streets:
        # Cut at the stretch's ends (chainage 225 to 410 m): about 185 m of street.
        xy = [_metres(origin, p) for p in st.line_lonlat]
        length = sum(math.dist(a, b) for a, b in zip(xy, xy[1:], strict=False))
        assert 160.0 < length < 215.0, length


def _metres(origin: list[float], p: tuple[float, float]) -> tuple[float, float]:
    k = math.cos(math.radians(origin[1]))
    return ((p[0] - origin[0]) * 111_320.0 * k, (p[1] - origin[1]) * 111_320.0)


def test_a_matched_way_with_a_gap_between_its_edges_is_not_a_path() -> None:
    def edge(a: str, b: str) -> Any:
        node = lambda i: types.SimpleNamespace(getID=lambda: i)  # noqa: E731
        return types.SimpleNamespace(getFromNode=lambda: node(a), getToNode=lambda: node(b))

    assert trams.joined([edge("a", "b"), edge("b", "c"), edge("c", "d")])
    assert trams.joined([edge("a", "b")])
    # Damascus: the matcher took a one-way street against its direction (it ends where the edge before ends),
    # and bridged two streets that do not meet; netconvert refused the tram lanes and the run lost its trams.
    assert not trams.joined([edge("a", "b"), edge("c", "b"), edge("c", "d")])
    assert not trams.joined([edge("a", "b"), edge("x", "y")])


def test_a_tram_enters_the_street_no_faster_than_the_lane_and_its_top_speed_allow() -> None:
    added: dict[str, Any] = {}

    class Libsumo:
        TraCIException = RuntimeError

        def __init__(self) -> None:
            self.vehicletype = self.route = self.vehicle = self.lane = self

        def copy(self, *a: Any) -> None: ...
        def setVehicleClass(self, *a: Any) -> None: ...  # noqa: N802 (libsumo's names)
        def setLength(self, *a: Any) -> None: ...  # noqa: N802
        def setAccel(self, *a: Any) -> None: ...  # noqa: N802
        def setDecel(self, *a: Any) -> None: ...  # noqa: N802
        def setMinGap(self, *a: Any) -> None: ...  # noqa: N802
        def add(self, vid: str, *a: Any, **kw: Any) -> None:
            added.update(kw)

        def setMaxSpeed(self, vid: str, v: float) -> None:  # noqa: N802
            added["max"] = v

        def getMaxSpeed(self, lane: str) -> float:  # noqa: N802
            return 13.896

    # Damascus: a 7 m stretch in the kernel is 27 m on the street, so the kernel's 14 m/s became 53 m/s;
    # SUMO refused the departure and stopped the whole run.
    path = StreetPath(edges=["e"], from_pos=0.0, to_pos=27.0, lengths=[100.0], lanes=[0])
    st = trams.Street(index=0, id="s", line=0, way=0, running="mixed", line_lonlat=[], paths={0: path})
    t = trams.Trams(kernel=None, streets=[st], begin=0.0)
    view = {"length_m": 7.0, "length_train_m": 30.0, "head_m": 0.0, "speed_mps": 14.0, "max_speed_mps": 20.0}
    t._insert(Libsumo(), 1, st, path, view)
    assert added["departSpeed"] == "max"  # SUMO picks the highest safe speed up to its top speed
    assert added["max"] == 13.896
    view = {**view, "speed_mps": 3.0, "max_speed_mps": 2.5}
    t._insert(Libsumo(), 2, st, path, view)
    assert added["max"] == pytest.approx(2.5 * 27 / 7)


def test_a_tram_sumo_has_not_let_in_yet_is_left_alone() -> None:
    driven: list[Any] = []

    class Kernel:
        def drive_on_street(self, *a: Any) -> None:
            driven.append(a)

        def time(self) -> float:
            return 10.0

        def street_trains(self) -> str:
            view = {"train": 1, "stretch": 0, "end": 0, "out": True, "speed_mps": 0.0, "head_m": 0.0}
            return json.dumps([{**view, "authority_m": 50.0, "max_speed_mps": 3.0, "length_train_m": 30.0}])

        def street_events(self) -> str:
            return "[]"

    class Libsumo:
        TraCIException = RuntimeError

        def __init__(self) -> None:
            self.vehicle = self

        def getRoadID(self, vid: str) -> str:  # noqa: N802 (libsumo's names)
            return ""  # Damascus: held back, "unpriorised junction too close"

        def getDistance(self, vid: str) -> float:  # noqa: N802
            return -1073741824.0  # SUMO's "no value"

        def getSpeed(self, vid: str) -> float:  # noqa: N802
            return -1073741824.0

        def getStopState(self, vid: str) -> int:  # noqa: N802
            return 0

    path = StreetPath(edges=["e"], from_pos=0.0, to_pos=27.0, lengths=[100.0], lanes=[0])
    st = trams.Street(index=0, id="s", line=0, way=0, running="mixed", line_lonlat=[], paths={0: path})
    t = trams.Trams(kernel=Kernel(), streets=[st], begin=0.0, frame_s=1.0)
    t.out[1] = trams._Out(vid="tram:1:1", street=st, path=path, ratio=1.0, last_m=0.0)  # noqa: SLF001
    t.step(Libsumo(), 10.0, 0.5)
    assert driven == [(1, 0.0, 0.0, False)]  # It waits at the portal: the kernel does not drive it on.
    assert t.out[1].samples == []
    assert st.portal_wait_s == 0.5  # Its wait is counted as a wait at the portal.


def test_a_tram_sumo_keeps_out_is_let_in_where_its_whole_length_is_on_the_street() -> None:
    added: list[tuple[str, dict[str, Any]]] = []
    removed: list[str] = []

    class Kernel:
        def drive_on_street(self, *a: Any) -> None: ...

        def time(self) -> float:
            return 1e9

        def street_trains(self) -> str:
            return "[]"

        def street_events(self) -> str:
            return "[]"

    class Routes:
        def add(self, *a: Any) -> None: ...

    class Libsumo:
        TraCIException = RuntimeError

        def __init__(self) -> None:
            self.vehicletype = self.vehicle = self.lane = self
            self.route = Routes()

        def copy(self, *a: Any) -> None: ...
        def setVehicleClass(self, *a: Any) -> None: ...  # noqa: N802 (libsumo's names)
        def setLength(self, *a: Any) -> None: ...  # noqa: N802
        def setAccel(self, *a: Any) -> None: ...  # noqa: N802
        def setDecel(self, *a: Any) -> None: ...  # noqa: N802
        def setMinGap(self, *a: Any) -> None: ...  # noqa: N802
        def setMaxSpeed(self, *a: Any) -> None: ...  # noqa: N802
        def setStop(self, *a: Any, **kw: Any) -> None: ...  # noqa: N802
        def add(self, vid: str, route: str, **kw: Any) -> None:
            added.append((vid, kw))

        def remove(self, vid: str) -> None:
            removed.append(vid)

        def getMaxSpeed(self, lane: str) -> float:  # noqa: N802
            return 13.9

        def getRoadID(self, vid: str) -> str:  # noqa: N802
            return ""  # Damascus: a 30 m tram 8 m into an empty lane, kept out for an hour

    # A 10 m edge at the portal, too short for the tram, then a long one.
    path = StreetPath(edges=["a", "b"], from_pos=2.0, to_pos=200.0, lengths=[10.0, 300.0], lanes=[0, 0])
    st = trams.Street(index=0, id="s", line=0, way=0, running="mixed", line_lonlat=[], paths={0: path})
    t = trams.Trams(kernel=Kernel(), streets=[st], begin=0.0)
    view = {"length_m": 208.0, "length_train_m": 30.0, "head_m": 3.0, "speed_mps": 5.0, "max_speed_mps": 10.0}
    stops = [[5.0, 20.0, 0.0], [100.0, 20.0, 0.0]]
    t._insert(Libsumo(), 1, st, path, {**view, "stops": stops})  # noqa: SLF001
    assert [kw["departPos"] for _, kw in added] == ["5.00"]
    for k in range(4):
        t.step(Libsumo(), 10.0 + k * 0.5, 0.5)
    # After REFIT_AFTER_S it goes in again with all of it on the long edge: its head 30 m into it.
    assert len(added) == 2
    assert removed == [added[0][0]]
    assert added[1][1]["departPos"] == "30.00"
    assert t.out[1].vid == added[1][0]
    assert st.trams == 1  # The same tram.
    for k in range(10):
        t.step(Libsumo(), 12.0 + k * 0.5, 0.5)
    assert len(added) == 2  # Once: then it waits for room in the traffic.


def test_a_place_where_a_vehicle_is_wholly_on_one_edge_of_the_way() -> None:
    path = StreetPath(
        edges=["a", "b", "c"], from_pos=2.0, to_pos=50.0, lengths=[10.0, 20.0, 60.0], lanes=[0, 0, 0]
    )
    assert path.fitted(3.0, 5.0) == 3.0  # 5 m into "a": it fits
    assert path.fitted(1.0, 5.0) == 3.0  # 3 m into "a": moved on to 5 m into it
    assert path.fitted(1.0, 15.0) == 8.0 + 15.0  # "a" is too short: 15 m into "b"
    assert path.fitted(1.0, 30.0) == 28.0 + 30.0  # only "c" is long enough
    assert path.fitted(1.0, 55.0) == 1.0  # past the end of the way on "c": where it was


def test_a_portal_is_free_only_with_room_on_the_tram_s_lane() -> None:
    class Libsumo:
        TraCIException = RuntimeError

        def __init__(self, at: dict[str, list[tuple[float, float]]]) -> None:
            self.at = at
            self.lane = self
            self.vehicle = self
            self.cars: dict[str, tuple[float, float]] = {}

        def getLastStepVehicleIDs(self, lane: str) -> list[str]:  # noqa: N802 (libsumo's names)
            out = []
            for k, car in enumerate(self.at.get(lane, [])):
                vid = f"{lane}:{k}"
                self.cars[vid] = car
                out.append(vid)
            return out

        def getLanePosition(self, vid: str) -> float:  # noqa: N802
            return self.cars[vid][0]

        def getLength(self, vid: str) -> float:  # noqa: N802
            return self.cars[vid][1]

    path = StreetPath(edges=["a", "b"], from_pos=80.0, to_pos=50.0, lengths=[100.0, 200.0], lanes=[1, 1])
    assert trams._entry_free(Libsumo({}), path, 50.0)
    # A car behind the portal is no matter; one just past it, or on the next edge within reach, is.
    assert trams._entry_free(Libsumo({"a_1": [(70.0, 5.0)]}), path, 50.0)
    assert not trams._entry_free(Libsumo({"a_1": [(90.0, 5.0)]}), path, 50.0)
    assert not trams._entry_free(Libsumo({"b_1": [(25.0, 5.0)]}), path, 50.0)
    assert trams._entry_free(Libsumo({"b_1": [(45.0, 5.0)]}), path, 50.0)
    # Another lane does not hold the tram.
    assert trams._entry_free(Libsumo({"a_0": [(90.0, 5.0)]}), path, 50.0)


# --- The road run with trams: a stand-in for the rail kernel, the real SUMO. ---

#: The stretch along Main Street, in the kernel's metres: from 100 m to 700 m east of its west end.
STRETCH_M = 600.0
#: The tram's stop on it, from its west end.
STOP_M = 300.0
#: The tram's authority stops short of the street's end until then.
HOLD_UNTIL = 7 * H + 240.0
HOLD_AT_M = 450.0


def _topology() -> str:
    """A track along Main Street (row 2 of the test town), street-running from 100 m to 700 m."""
    section = {
        "id": "t3.0.0",
        "source": {"kind": "track", "ref": 3, "index": 0, "chainage_m": [0.0, 800.0]},
        "from": "a",
        "to": "b",
        "length_m": 800.0,
        "geometry": [[0.0, 0.0], [400.0, 0.0], [800.0, 0.0]],
    }
    run = {
        "id": "sr3",
        "track": 3,
        "from_m": 100.0,
        "to_m": 700.0,
        "sections": ["t3.0.0"],
        "running": "mixed",
        "street": {"way": 111, "name": "Main Street"},
        "stops": [],
    }
    return json.dumps({"origin": list(lonlat(0, 2)), "sections": [section], "street_running": [run]})


#: Planned departure from the tram stop on the street, s.
PLANNED_DEP = 7 * H + 90.0


class FakeKernel:
    """One tram, eastbound along the stretch from 7:01; the kernel's side of ``StreetCoSim``."""

    made: list[FakeKernel] = []

    def __init__(self, topology: str, lines: str, params: str) -> None:
        self.t = 0.0
        self.head = -150.0
        self.v = 10.0
        self.out = False
        self.done = False
        self.events: list[dict[str, Any]] = []
        self.open: dict[tuple[int, int], bool] = {}
        self.reports: list[tuple[float, float, float, bool]] = []
        self.max_head_held = 0.0
        FakeKernel.made.append(self)

    def stretches(self) -> str:
        return json.dumps([{"id": "sr3", "line": 0, "parts": []}])

    def planned_entries(self) -> str:
        return json.dumps([[0, 0]])

    def line_names(self) -> str:
        return json.dumps(["T1"])

    def street_crossings(self, stretches: list[int]) -> str:
        return json.dumps([])

    def run_until(self, t: float) -> None:
        self.t = t

    def time(self) -> float:
        return self.t

    def authority(self) -> float:
        return HOLD_AT_M if self.t < HOLD_UNTIL else STRETCH_M + 100.0

    def step(self) -> None:
        self.t += 0.5
        if self.done or self.t < 7 * H + 60.0:
            return
        if not self.out:
            nxt = self.head + self.v * 0.5
            if nxt > 0.0 and not self.open.get((0, 0), False):
                return  # Held at the portal.
            self.head = nxt
            if self.head > 0.0:
                self.out = True
                self.events.append(
                    {"HandedOut": {"t": self.t, "train": 7, "stretch": 0, "end": 0, "speed_mps": 10}}
                )
        elif self.head >= STRETCH_M - 1.0:
            self.out = False
            self.done = True
            self.events.append({"TakenBack": {"t": self.t, "train": 7, "stretch": 0, "speed_mps": 5}})

    def set_entry_open(self, stretch: int, end: int, is_open: bool) -> None:
        self.open[(stretch, end)] = is_open

    def drive_on_street(self, train: int, ds: float, v: float, at_stop: bool) -> bool:
        assert train == 7 and self.out
        self.head += ds
        self.v = v
        self.reports.append((self.t, ds, v, at_stop))
        if self.t < HOLD_UNTIL:
            self.max_head_held = max(self.max_head_held, self.head)
        return True

    def street_trains(self) -> str:
        if self.done or self.t < 7 * H + 60.0:
            return "[]"
        view = {
            "train": 7,
            "line": 0,
            "stretch": 0,
            "end": 0,
            "out": self.out,
            "head_m": self.head,
            "length_m": STRETCH_M,
            "authority_m": self.authority(),
            "speed_mps": self.v,
            "max_speed_mps": 14.0,
            "length_train_m": 30.0,
            # A stop right at the portal, already behind the tram when it is handed out.
            # The stop on the street is planned to be left at 7:01:30.
            "stops": [[0.0, 20.0, 0.0], [STOP_M, 20.0, PLANNED_DEP], [STRETCH_M, 0.0, 0.0]],
        }
        return json.dumps([view])

    def street_events(self) -> str:
        out, self.events = self.events, []
        return json.dumps(out)


def test_the_kernel_s_tram_runs_along_the_street_in_the_traffic(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pytest.importorskip("libsumo")
    from test_road import SCENARIO, Recorder  # noqa: PLC0415

    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    FakeKernel.made = []
    monkeypatch.setitem(sys.modules, "mobsim_kernels", types.SimpleNamespace(StreetCoSim=FakeKernel))
    scenario = {
        **SCENARIO,
        "lines": [line(0, "battery")],
        "depots": [depot()],
        "trams": {"topology": _topology(), "lines": "{}", "params": {}},
        "conflicts": {},
    }
    settings = {"params": {"from_s": 7 * H, "to_s": 7.25 * H, "warmup_s": 0, "seed": 1}}
    outcome, result, replay = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path))
    assert outcome == "done"
    assert result["run"]["teleports"] == 0
    (n,) = [n for n in result["notes"] if n["msg"]["key"] == "road.note.trams"]
    assert n["msg"]["args"]["matched"] == 1 and n["msg"]["args"]["edges"] >= 3
    (st,) = result["trams"]
    # Main Street is two-way: matched both ways; the tram ran in SUMO, none was left to the kernel.
    assert st["id"] == "sr3" and st["matched"] == [0, 1] and st["running"] == "mixed"
    assert st["trams"] == 1 and st["kernel_only"] == 0
    k = FakeKernel.made[0]
    assert k.done, "the tram reached the far end and was taken back"
    driven = sum(r[1] for r in k.reports)
    assert driven == pytest.approx(STRETCH_M, abs=15.0)
    # It stood at its stop, and kept within its authority while that was short.
    assert any(r[3] for r in k.reports)
    assert k.max_head_held <= HOLD_AT_M + 2.0
    # The tram is not counted among the cars.
    assert all(not str(v).startswith(trams.PREFIX) for v in result.get("vehicles", []))
    # Its line's measures on the street: one tram, one departure from its stop (not before the plan), the
    # time it stood held short of its authority, and the conflicts it was in.
    (tl,) = result["tram_lines"]
    assert tl["line"] == "T1" and tl["trams"] == 1 and tl["departures"] == 1
    assert tl["mean_delay_s"] >= 0.0 and tl["punctuality"] in (0.0, 1.0)
    assert tl["lost_signals_s"] + tl["lost_traffic_s"] > 0.0
    assert "conflicts" in tl and tl["conflicts"] >= 0
    # Conflicts are looked for around the trams too: SUMO gave the tram its SSM device.
    assert f"ssm_{trams.PREFIX}" in (tmp_path / "tripinfo.xml").read_text()
    # And its track in the replay, at the replay's frames.
    doc = json.loads(gzip.decompress(replay))
    (track,) = doc["trams"]
    assert track["line"] == "T1" and track["f0"] >= 0 and len(track["s"]) % 4 == 0 and track["s"]


def test_without_a_rail_kernel_the_run_goes_on_without_trams(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pytest.importorskip("libsumo")
    from test_road import SCENARIO, Recorder  # noqa: PLC0415

    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    monkeypatch.setitem(sys.modules, "mobsim_kernels", None)
    scenario = {
        **SCENARIO,
        "lines": [line(0, "battery")],
        "depots": [depot()],
        "trams": {"topology": _topology(), "lines": "{}", "params": {}},
    }
    settings = {"params": {"from_s": 7 * H, "to_s": 7.1 * H, "warmup_s": 0, "seed": 1}}
    outcome, result, _ = run_road(settings, scenario, tiles(), Recorder(), str(tmp_path))
    assert outcome == "done"
    (n,) = [n for n in result["notes"] if n["msg"]["key"] == "road.note.tramsLeftOut"]
    assert "rail kernel" in n["msg"]["args"]["why"]
    assert "trams" not in result


def test_the_kernel_keeps_the_road_run_s_time() -> None:
    """The hook runs after SUMO's step to ``t``: the kernel steps to ``t`` too, not a step ahead."""

    class Libsumo:
        TraCIException = RuntimeError

    k = FakeKernel("", "", "")
    t = trams.Trams(kernel=k, streets=[], begin=7 * H)
    t.start()
    assert k.time() == 7 * H
    for n in range(1, 5):
        t.step(Libsumo(), 7 * H + 0.5 * n, 0.5)
        assert k.time() == 7 * H + 0.5 * n


def test_a_crossing_is_as_closed_as_the_most_closed_of_its_kernel_crossings() -> None:
    class Kernel:
        def crossing_states(self) -> str:
            return json.dumps(
                [
                    {"id": "lc1-5-0@s1", "state": "open"},
                    {"id": "lc1-5-0@s2", "state": "closing"},
                    {"id": "lc2-7-0@s4", "state": "closed"},
                    {"id": "lc2-7-0@s5", "state": "open"},
                    {"id": "lc3-9-0@s6", "state": "open"},
                ]
            )

    t = trams.Trams(kernel=Kernel(), streets=[], begin=7 * H)
    assert t.crossing_states() == {"lc1-5-0": "closing", "lc2-7-0": "closed", "lc3-9-0": "open"}
    t.error = "deadlock"
    assert t.crossing_states() is None


def test_a_crossing_on_a_street_the_trams_drive_stays_open() -> None:
    """The tram crosses that street in a junction of the traffic: a barrier there held cars in its way."""

    class Kernel:
        asked: list[int] | None = None

        def line_names(self) -> str:
            return json.dumps(["T1"])

        def street_crossings(self, stretches: list[int]) -> str:
            Kernel.asked = stretches
            return json.dumps(["lc14-191591566-0@s3"])

        def run_until(self, t: float) -> None:
            pass

        def crossing_states(self) -> str:
            return json.dumps(
                [{"id": "lc14-191591566-0@s3", "state": "closed"}, {"id": "lc2-7-0@s4", "state": "closed"}]
            )

    driven = trams.Street(
        index=4, id="sr14-24918430-0", line=0, way=24918430, running="shared", line_lonlat=[]
    )
    driven.paths[0] = trams.Path(edges=["e"], from_pos=0.0, to_pos=10.0, lengths=[10.0])
    left = trams.Street(index=5, id="sr14-1-0", line=0, way=1, running="shared", line_lonlat=[])
    t = trams.Trams(kernel=Kernel(), streets=[driven, left], begin=7 * H)
    t.start()
    assert Kernel.asked == [4]
    assert t.crossing_states() == {"lc14-191591566-0": "open", "lc2-7-0": "closed"}


def test_a_line_counts_only_its_trams_in_the_reported_period_and_their_departures_from_stops() -> None:
    from types import SimpleNamespace  # noqa: PLC0415

    class Vehicle:
        past: list[Any] = []

        def getStops(self, vid: str, n: int) -> list[Any]:  # noqa: N802 (libsumo's names)
            return self.past

        def getNextTLS(self, vid: str) -> list[Any]:  # noqa: N802
            return []

    class Libsumo:
        TraCIException = RuntimeError
        vehicle = Vehicle()

    t = trams.Trams(kernel=None, streets=[], begin=7 * H, period=(7 * H, 8 * H), names=["T1", "T2"])
    st = trams.Street.__new__(trams.Street)
    early = trams._Out(vid="tram:1:1", street=st, path=None, ratio=1.0, last_m=0.0, line=1)  # type: ignore[arg-type]
    # A tram of T2 that stood in the warm-up only: not counted, and T2 is left out.
    t._measure(Libsumo(), early, 6.9 * H, 0.5, 0.0, False, False, False)
    t._done(early)
    o = trams._Out(vid="tram:2:2", street=st, path=None, ratio=1.0, last_m=0.0, line=0)  # type: ignore[arg-type]
    t._measure(Libsumo(), o, 7 * H + 10, 0.5, 0.0, True, True, False)
    # It leaves the stop SUMO served last, 30 s after its planned departure.
    Libsumo.vehicle.past = [SimpleNamespace(duration=20.0, until=7 * H - 20.0)]
    t._measure(Libsumo(), o, 7 * H + 10, 0.5, 5.0, False, True, False)
    # It arrives at the end of its run on the street (no dwell) and is released: an arrival, not a departure.
    t._measure(Libsumo(), o, 7 * H + 60, 0.5, 0.0, True, True, False)
    Libsumo.vehicle.past = [SimpleNamespace(duration=0.0, until=7 * H)]
    t._measure(Libsumo(), o, 7 * H + 61, 0.5, 3.0, False, True, False)
    t._done(o)
    (r,) = t.line_results()
    assert r["line"] == "T1" and r["trams"] == 1 and r["departures"] == 1
    assert r["mean_delay_s"] == pytest.approx(30.0) and r["punctuality"] == 1.0


def _net(
    tmp_path: Path,
    lanes: int,
    sidewalk: bool = False,
    back: bool = False,
    split: bool = False,
    aside: float = 4.0,
) -> str:
    from mobsim_worker.jobs.road import network  # noqa: PLC0415

    nod = tmp_path / "n.nod.xml"
    walk = ' sidewalkWidth="2"' if sidewalk else ""
    edg = tmp_path / "n.edg.xml"
    nod.write_text(
        '<nodes><node id="a" x="0" y="0"/><node id="b" x="100" y="0"/><node id="c" x="200" y="0"/>'
        + (f'<node id="m" x="150" y="{aside}"/>' if split else "")
        + "</nodes>"
    )
    edg.write_text(
        f'<edges><edge id="ab" from="a" to="b" numLanes="{lanes}" speed="13.9" priority="7" '
        f'spreadType="center"{walk}/>'
        f'<edge id="bc" from="b" to="c" numLanes="{lanes}" speed="13.9"{walk}/>'
        + ('<edge id="-bc" from="c" to="b" numLanes="1" speed="13.9"/>' if back else "")
        + (
            '<edge id="cm" from="c" to="m" numLanes="1" speed="13.9"/>'
            '<edge id="mb" from="m" to="b" numLanes="1" speed="13.9"/>'
            if split
            else ""
        )
        + "</edges>"
    )
    out = str(tmp_path / "n.net.xml")
    import subprocess  # noqa: PLC0415

    subprocess.run(  # noqa: S603 (fixed arguments)
        [network.sumo_binary("netconvert"), "-n", str(nod), "-e", str(edg), "-o", out],
        env=network.tool_env(),
        check=True,
        capture_output=True,
    )
    return out


def _two_tracks(running: str) -> list[trams.Street]:
    def street(index: int) -> trams.Street:
        path = StreetPath(edges=["ab", "bc"], from_pos=10.0, to_pos=90.0, lengths=[100.0, 100.0])
        return trams.Street(
            index=index, id="s", line=index, way=0, running=running, line_lonlat=[], paths={0: path}
        )

    return [street(0), street(1)]


def test_two_tracks_side_by_side_in_a_street_get_a_lane_each(tmp_path: Path) -> None:
    # Damascus, 10:32: two tracks the same way along one street shared its tram lane, so a tram standing
    # on one kept the tram on the other out, which held the route the first one needed: a deadlock.
    sumolib = pytest.importorskip("sumolib")
    net = _net(tmp_path, 2)
    streets = _two_tracks("mixed")
    assert trams.patch_network(net, str(tmp_path), streets) == 2
    assert [s.paths[0].lanes for s in streets] == [[1, 1], [0, 0]]
    lanes = sumolib.net.readNet(net).getEdge("ab").getLanes()
    assert all("tram" in ln.getPermissions() for ln in lanes)

    net = _net(tmp_path, 1)  # No second lane: one is added for the second track's trams.
    streets = _two_tracks("mixed")
    trams.patch_network(net, str(tmp_path), streets)
    assert [s.paths[0].lanes for s in streets] == [[0, 0], [1, 1]]
    lanes = sumolib.net.readNet(net).getEdge("ab").getLanes()
    assert [sorted(ln.getPermissions()) == ["tram"] for ln in lanes] == [False, True]

    net = _net(tmp_path, 1, sidewalk=True)  # A sidewalk is not a lane for the second track.
    streets = _two_tracks("mixed")
    trams.patch_network(net, str(tmp_path), streets)
    assert [s.paths[0].lanes for s in streets] == [[1, 1], [2, 2]]
    lanes = sumolib.net.readNet(net).getEdge("ab").getLanes()
    assert [sorted(ln.getPermissions()) == ["tram"] for ln in lanes] == [False, False, True]
    assert "tram" not in lanes[0].getPermissions()

    net = _net(tmp_path, 1)  # Reserved: a lane added for each.
    streets = _two_tracks("reserved")
    trams.patch_network(net, str(tmp_path), streets)
    assert [s.paths[0].lanes for s in streets] == [[1, 1], [2, 2]]
    assert sumolib.net.readNet(net).getEdge("ab").getLaneNumber() == 3


def test_a_stop_ends_the_rebuild_with_the_tram_lanes(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Code review 30 Dec 2026: Pause and Stop were not seen until netconvert had ended, up to 15 minutes.
    pytest.importorskip("sumolib")
    from mobsim_worker.jobs.road import network  # noqa: PLC0415

    net = _net(tmp_path, 2)
    before = Path(net).read_text()
    slow = tmp_path / "netconvert"
    slow.write_text("#!/bin/sh\nexec sleep 60\n")
    slow.chmod(0o755)
    monkeypatch.setattr(network, "sumo_binary", lambda name: str(slow))
    started = time.monotonic()
    with pytest.raises(network.Stopped):
        trams.patch_network(net, str(tmp_path), _two_tracks("mixed"), should_stop=lambda: True)
    assert time.monotonic() - started < 15
    assert Path(net).read_text() == before


def test_the_way_trams_are_planned_to_take_gets_the_lane_first(tmp_path: Path) -> None:
    # A double track is planned one way along each of its tracks: the way no tram takes along the first
    # track neither takes the street's one lane nor gets a lane added.
    sumolib = pytest.importorskip("sumolib")
    net = _net(tmp_path, 1)
    streets = _two_tracks("mixed")
    trams.patch_network(net, str(tmp_path), streets, planned=[(1, 0)])
    assert streets[0].paths == {}
    assert streets[1].paths[0].lanes == [0, 0]
    assert sumolib.net.readNet(net).getEdge("ab").getLaneNumber() == 1


def test_a_path_with_no_lane_on_one_edge_leaves_its_other_edges_free(tmp_path: Path) -> None:
    pytest.importorskip("sumolib")
    net = _net(tmp_path, 1)
    streets = _two_tracks("mixed")
    streets[1].paths[0] = StreetPath(edges=["bc"], from_pos=0.0, to_pos=90.0, lengths=[100.0])
    third = trams.Street(
        index=2,
        id="t",
        line=0,
        way=0,
        running="mixed",
        line_lonlat=[],
        paths={0: StreetPath(edges=["ab"], from_pos=10.0, to_pos=100.0, lengths=[100.0])},
    )
    trams.patch_network(net, str(tmp_path), [streets[1], streets[0], third], planned=[(1, 0), (2, 0)])
    assert streets[0].paths == {}  # Not planned, and track 1 has the lane along bc.
    assert streets[1].paths[0].lanes == [0]
    assert third.paths[0].lanes == [0]  # Along ab, which track 0 did not keep.


def test_the_way_back_against_a_one_way_street_is_on_edges_added_for_trams(tmp_path: Path) -> None:
    # Damascus: 51 of the 56 ways trams took with no path were trams against one-way streets.
    sumolib = pytest.importorskip("sumolib")
    net = _net(tmp_path, 1, back=True)  # bc has a way back; ab is one-way.
    there = StreetPath(edges=["ab", "bc"], from_pos=10.0, to_pos=90.0, lengths=[100.0, 100.0])
    road = sumolib.net.readNet(net)
    lengths = {e.getID(): e.getLength() for e in road.getEdges()}
    back = trams.against(road, there)
    assert back.edges == ["-bc", "ab~tram"]
    assert back.against == {"ab~tram": "ab"}
    assert back.from_pos == pytest.approx(lengths["-bc"] - 90.0)
    assert back.to_pos == pytest.approx(lengths["ab"] - 10.0)

    street = trams.Street(
        index=0, id="s", line=0, way=0, running="mixed", line_lonlat=[], paths={0: there, 1: back}
    )
    trams.patch_network(net, str(tmp_path), [street])
    built = sumolib.net.readNet(net)
    added = built.getEdge("ab~tram")
    assert (added.getFromNode().getID(), added.getToNode().getID()) == ("b", "a")
    assert [sorted(ln.getPermissions()) for ln in added.getLanes()] == [["tram"]]
    # As much right of way as the street it runs against: not a minor road that yields to every side street.
    assert added.getPriority() == built.getEdge("ab").getPriority() == 7
    # The one-way street's lanes move to its right beside it: the two do not overlap.
    ys = [y for _, y in built.getEdge("ab").getLane(0).getShape()]
    assert max(ys) < -1.0  # Its centre half a lane to the right, not on the centre line.
    assert min(y for _, y in added.getLane(0).getShape()) > 1.0
    assert street.paths[1].lanes == [0, 0]
    assert street.paths[1].lengths[1] == pytest.approx(added.getLength())
    # Adding an edge reshapes the junction: the street's own edges take their built lengths too.
    assert street.paths[1].lengths[0] == pytest.approx(built.getEdge("-bc").getLength())
    lane = built.getEdge("-bc").getLane(0)
    assert any(c.getToLane() == added.getLane(0) for c in lane.getOutgoing())


def test_a_way_the_matcher_cannot_find_goes_back_along_the_other(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    sumolib = pytest.importorskip("sumolib")
    road = sumolib.net.readNet(_net(tmp_path, 1))
    monkeypatch.setattr(road, "convertLonLat2XY", lambda lon, lat: (lon, lat), raising=False)

    def trace(pts: Any, net: Any, *args: Any, **kwargs: Any) -> list[Any]:
        return [net.getEdge("ab"), net.getEdge("bc")] if pts[0][0] < pts[-1][0] else []

    monkeypatch.setattr(sumolib.route, "mapTrace", trace)
    street = trams.Street(
        index=0, id="s", line=0, way=0, running="mixed", line_lonlat=[(10.0, 0.0), (190.0, 0.0)]
    )
    trams.match(road, [street])
    assert street.paths[0].edges == ["ab", "bc"]
    assert street.paths[1].edges == ["bc~tram", "ab~tram"]


def test_a_stretch_ending_at_a_junction_does_not_take_the_street_beyond_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Damascus: a stretch ending at a junction took 0.2 m of a side street; its trams turned across the
    # junction to reach it and stood 30 minutes behind cars queued at a level crossing just past it.
    sumolib = pytest.importorskip("sumolib")
    road = sumolib.net.readNet(_net(tmp_path, 1, back=True))
    monkeypatch.setattr(road, "convertLonLat2XY", lambda lon, lat: (lon, lat), raising=False)

    def trace(pts: Any, net: Any, *args: Any, **kwargs: Any) -> list[Any]:
        ids = ["ab", "bc"] if pts[0][0] < pts[-1][0] else ["-bc"]
        return [net.getEdge(i) for i in ids]

    monkeypatch.setattr(sumolib.route, "mapTrace", trace)
    street = trams.Street(
        index=0, id="s", line=0, way=0, running="mixed", line_lonlat=[(10.0, 0.0), (101.0, 0.0)]
    )
    trams.match(road, [street])
    ab = road.getEdge("ab").getLength()
    assert street.paths[0].edges == ["ab"]
    assert street.paths[0].to_pos == pytest.approx(ab)


def test_the_ends_of_a_path_with_less_than_a_few_metres_on_an_edge_are_left_out() -> None:
    path = StreetPath(
        edges=["x", "a", "b", "y"], from_pos=98.5, to_pos=0.4, lengths=[100.0, 50.0, 60.0, 80.0]
    )
    assert trams._trimmed(path) == StreetPath(
        edges=["a", "b"], from_pos=0.0, to_pos=60.0, lengths=[50.0, 60.0]
    )
    whole = StreetPath(edges=["a", "b"], from_pos=10.0, to_pos=5.0, lengths=[50.0, 60.0])
    assert trams._trimmed(whole) is whole
    one = StreetPath(edges=["a"], from_pos=10.0, to_pos=11.0, lengths=[50.0])
    assert trams._trimmed(one) is one


def test_the_way_back_takes_a_carriageway_split_at_another_node(tmp_path: Path) -> None:
    # A way back over two edges (split at a node of its own) is the street's, not an edge added beside it.
    sumolib = pytest.importorskip("sumolib")
    road = sumolib.net.readNet(_net(tmp_path, 1, split=True))
    there = StreetPath(edges=["ab", "bc"], from_pos=10.0, to_pos=90.0, lengths=[100.0, 100.0])
    back = trams.against(road, there)
    assert back.edges == ["cm", "mb", "ab~tram"]
    assert back.against == {"ab~tram": "ab"}
    assert len(back.lengths) == 3


def test_no_edge_is_added_against_a_one_way_street_for_a_way_no_tram_takes(tmp_path: Path) -> None:
    # A reserved stretch gets its lanes either way, but a whole new edge rebuilds junctions for no tram.
    sumolib = pytest.importorskip("sumolib")
    net = _net(tmp_path, 1)
    road = sumolib.net.readNet(net)
    there = StreetPath(edges=["ab", "bc"], from_pos=10.0, to_pos=90.0, lengths=[100.0, 100.0])
    back = trams.against(road, there)
    street = trams.Street(
        index=0, id="s", line=0, way=0, running="reserved", line_lonlat=[], paths={0: there, 1: back}
    )
    trams.patch_network(net, str(tmp_path), [street], planned=[(0, 0)])
    built = sumolib.net.readNet(net)
    assert list(street.paths) == [0]
    assert not built.hasEdge("ab~tram")
    assert not built.hasEdge("bc~tram")


def test_the_way_back_does_not_go_round_the_block(tmp_path: Path) -> None:
    # Damascus: a way back by side streets was about as short; the trams sent into it stood for an hour.
    sumolib = pytest.importorskip("sumolib")
    road = sumolib.net.readNet(_net(tmp_path, 1, split=True, aside=40.0))
    there = StreetPath(edges=["ab", "bc"], from_pos=10.0, to_pos=90.0, lengths=[100.0, 100.0])
    assert trams.against(road, there).edges == ["bc~tram", "ab~tram"]
