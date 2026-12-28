"""Whole road runs and line plans pinned to snapshots, so moving code in the road job cannot change them.

Each case runs the fixture town through ``run_road`` (or plans its lines with ``service.plan_line``) and
compares everything it gives with ``tests/snapshots/road/<case>.json``: the outcome, every report, the
whole result, a hash of each file given to SUMO and a hash of the replay. Run with ``UPDATE_SNAPSHOTS=1`` to
write the snapshots again after a change that is meant to change them.
"""

from __future__ import annotations

import dataclasses
import gzip
import hashlib
import json
import os
import re
import subprocess
import sys
import types
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from road_fixture import depot, line, node_id, tiles
from test_road import SCENARIO, H, Recorder, short_line

SNAPSHOTS = Path(__file__).parent / "snapshots" / "road"
UPDATE = os.environ.get("UPDATE_SNAPSHOTS") == "1"
#: Result members that measure the machine, not the run.
CLOCK = ("wall_s", "speedup")
#: The files the road job writes for SUMO (routes, additionals, network and set-up).
GIVEN = (".rou.xml", ".add.xml", ".net.xml", ".sumocfg", ".osm")


def _check(name: str, got: Any) -> None:
    path = SNAPSHOTS / f"{name}.json"
    text = json.dumps(got, indent=1, sort_keys=True) + "\n"
    if UPDATE or not path.exists():
        if not UPDATE:
            pytest.fail(f"no snapshot {path.name}: run with UPDATE_SNAPSHOTS=1 to write it")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return
    want = json.loads(path.read_text())
    got = json.loads(text)
    if got != want:
        pytest.fail(f"{path.name} differs at: " + "; ".join(_differences(want, got)[:20]))


def _differences(want: Any, got: Any, at: str = "") -> list[str]:
    """Where two snapshots differ, as paths with both values."""
    if isinstance(want, dict) and isinstance(got, dict):
        out = []
        for k in sorted(set(want) | set(got)):
            if k not in got or k not in want:
                out.append(f"{at}/{k} only in {'snapshot' if k in want else 'run'}")
            else:
                out += _differences(want[k], got[k], f"{at}/{k}")
        return out
    if isinstance(want, list) and isinstance(got, list) and len(want) == len(got):
        return [
            d for i, (a, b) in enumerate(zip(want, got, strict=True)) for d in _differences(a, b, f"{at}/{i}")
        ]
    return [] if want == got else [f"{at}: {json.dumps(want)[:80]} != {json.dumps(got)[:80]}"]


def _no_clock(x: Any) -> Any:
    if isinstance(x, dict):
        return {k: _no_clock(v) for k, v in x.items() if k not in CLOCK}
    if isinstance(x, list):
        return [_no_clock(v) for v in x]
    return x


def _given(workdir: Path) -> dict[str, str]:
    """A hash of each file written for SUMO, without the comments SUMO's tools head them with (the time) and
    with the run's folder taken out."""
    out = {}
    for f in sorted(workdir.rglob("*")):
        if f.is_file() and f.name.endswith(GIVEN):
            text = re.sub(r"<!--.*?-->", "", f.read_text(errors="replace"), flags=re.S)
            text = text.replace(str(workdir), "<workdir>")
            out[str(f.relative_to(workdir))] = hashlib.sha256(text.encode()).hexdigest()
    return out


class _Reports(Recorder):
    """Keeps each report the run gives (without the result it reports with)."""

    def __init__(self) -> None:
        super().__init__()
        self.reports: list[dict[str, Any]] = []

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        super().report(step, result)
        self.reports.append(dict(step))


class _StopAt(_Reports):
    """Stops the run at a step."""

    def __init__(self, at: str) -> None:
        super().__init__()
        self.at = at

    def should_stop(self) -> bool:
        return self.at in self.steps


class _StopInSecond(_Reports):
    """Stops the run once the second period is planned."""

    def should_stop(self) -> bool:
        return self.steps.count("planning") > 1


class _StopAfterCalls(_Reports):
    """Stops the run at the ``n``-th question whether to stop after a step was reported."""

    def __init__(self, at: str, n: int) -> None:
        super().__init__()
        self.at = at
        self.n = n
        self.asked = 0

    def should_stop(self) -> bool:
        if self.at not in self.steps:
            return False
        self.asked += 1
        return self.asked >= self.n


class _StopAtTime(_Reports):
    """Stops the run at the first progress report at or after ``t``, s."""

    def __init__(self, t: float) -> None:
        super().__init__()
        self.t = t

    def should_stop(self) -> bool:
        return any(float(r.get("t", 0.0)) >= self.t for r in self.reports)


def _settings(**extra: Any) -> dict[str, Any]:
    return {"params": {"from_s": 7 * H, "to_s": 7.5 * H, "warmup_s": 600, "seed": 1, **extra}}


def _base(**extra: Any) -> dict[str, Any]:
    return {**SCENARIO, "lines": [line(0, "battery")], "depots": [depot()], **extra}


def _trolleybus() -> dict[str, Any]:
    return {**SCENARIO, "lines": [line(0, "trolleybus")], "depots": [depot()]}


def _two_lines() -> dict[str, Any]:
    second = line(1, "other", headway_s=600)
    second.pop("depot")
    second.pop("pull_out")
    second.pop("pull_in")
    return {**SCENARIO, "lines": [line(0, "battery"), second], "depots": [depot()]}


def _not_routed() -> dict[str, Any]:
    bad = line(1, "battery")
    bad["points"] = bad["points"][:1]
    return {**SCENARIO, "lines": [line(0, "battery"), bad], "depots": [depot()]}


def _nothing_to_run() -> dict[str, Any]:
    ln = line(0, "battery")
    ln["departures"] = []
    return {**SCENARIO, "lines": [ln], "depots": [depot()]}


def _bays_and_dwells() -> dict[str, Any]:
    ln = line(0, "battery")
    for p in ln["points"]:
        if p["kind"] == "stop":
            p["design"] = "bay"
    ln["stop_dwells"] = [{"hour_s": h * H, "dwell_s": [30.0, 75.0, 40.0]} for h in (6, 7)]
    return {**SCENARIO, "lines": [ln], "depots": [depot()]}


def _conflicts() -> dict[str, Any]:
    return _base(
        car_emission_class="HBEFA4/PC_diesel_Euro-3",
        conflicts={"ttc_s": 1.5, "drac_mps2": 3.4, "pet_s": 2.0},
    )


def _two_peaks() -> dict[str, Any]:
    return _base(
        second={"lines": [line(0, "battery", headway_s=600)]},
        junction_report={"saturation_pcphpl": 1900, "bus_pce": 2},
    )


def _priority() -> dict[str, Any]:
    ln = line(0, "battery")
    ln["signal_priority"] = {"actions": ["extend", "early", "insert"], "when": "always"}
    return {**SCENARIO, "lines": [ln], "depots": [depot()], "signal_priority": {"detect_m": 120}}


def _corridor() -> dict[str, Any]:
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
    junctions = [{"nodes": [node_id(3, 2)], "signals": True, "control": "signals"}]
    return _base(junctions=junctions, signal_plan=plan)


def _priority_crossings() -> dict[str, Any]:
    junctions = [{"nodes": [node_id(i, 2)], "priority_crossings": True} for i in range(5)]
    return _base(junctions=junctions, crossing_pedestrians_per_hour=300)


def _level_crossing() -> dict[str, Any]:
    from test_level_crossings import _crossing  # noqa: PLC0415

    closures = [[t, t + 120.0] for t in range(int(6 * H + 3000), int(7.6 * H), 300)]
    return _base(level_crossings=[_crossing("lc1", 2.5, closures)])


def _matrix() -> dict[str, Any]:
    from road_fixture import lonlat  # noqa: PLC0415
    from test_matrix import ZONES  # noqa: PLC0415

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
            },
            # Far from every street of the run.
            {
                "id": "far",
                "name": "Elsewhere",
                "kind": "street",
                "way": 999,
                "lonlat": [9.0, 48.0],
                "towards_deg": 90,
                "from_s": 7 * H,
                "to_s": 7.5 * H,
                "cars": 50,
            },
        ],
        "connector_m": 150,
        "reroute_period_s": 60,
        "geh_ok": 5,
    }
    return _base(traffic=traffic)


def _few_slots() -> dict[str, Any]:
    d = depot()
    d["assignments"] = d["assignments"][:1]
    return {**SCENARIO, "lines": [line(0, "battery")], "depots": [d]}


def _undrawn_depot_runs() -> dict[str, Any]:
    ln = line(0, "battery")
    ln.pop("pull_out")
    ln.pop("pull_in")
    return {**SCENARIO, "lines": [ln], "depots": [depot()]}


def _no_depot_drawn() -> dict[str, Any]:
    """A line without a depot that starts and ends where its drawn pull-out and pull-in runs do."""
    ln = line(0, "battery")
    ln.pop("depot")
    return {**SCENARIO, "lines": [ln], "depots": []}


def _no_depot_drawn_off_streets() -> dict[str, Any]:
    """A line without a depot whose drawn pull-out run has no bus path (``_NoBusPathOff``)."""
    ln = line(0, "battery")
    ln.pop("depot")
    ln["pull_out"] = {**ln["pull_out"], "coords": [[9.0, 48.0], [9.001, 48.0]]}
    return {**SCENARIO, "lines": [ln], "depots": []}


def _no_depot_pulled_to_middle() -> dict[str, Any]:
    """A line without a depot whose drawn runs join it at Middle, not at its first stop."""
    from road_fixture import DLON, lonlat  # noqa: PLC0415

    ln = line(0, "battery")
    ln.pop("depot")
    fence = ln["pull_out"]["coords"][0]
    mid = (lonlat(2, 2)[0] + 0.5 * DLON, lonlat(2, 2)[1])
    way = [list(lonlat(0, 0)), list(lonlat(0, 1)), list(lonlat(0, 2)), list(lonlat(1, 2)), list(lonlat(2, 2))]
    ln["pull_out"] = {"coords": [fence, *way, list(mid)], "time_s": 180.0, "at": 1}
    ln["pull_in"] = {"coords": [list(mid), *reversed(way), fence], "time_s": 180.0, "at": 1}
    return {**SCENARIO, "lines": [ln], "depots": []}


def _depot_drawn_off_streets() -> dict[str, Any]:
    """A depot line whose drawn pull-out run has no bus path (``_NoBusPathOff``): only measured, no note."""
    ln = line(0, "battery")
    ln["pull_out"] = {**ln["pull_out"], "coords": [[9.0, 48.0], [9.001, 48.0]]}
    return {**SCENARIO, "lines": [ln], "depots": [depot()]}


def _priority_and_corridor() -> dict[str, Any]:
    """Signal priority for the line and the corridor plan with a junction off its route, in one run."""
    return {**_corridor_off_route(), "lines": _priority()["lines"], "signal_priority": {"detect_m": 120}}


def _corridor_off_route() -> dict[str, Any]:
    """The corridor plan with one more junction, on a cross street the line does not drive."""
    sc = _corridor()
    sc["junctions"] = [*sc["junctions"], {"nodes": [node_id(2, 1)], "signals": True, "control": "signals"}]
    sc["signal_plan"]["corridors"][0]["junctions"].append(
        {
            "nodes": [node_id(2, 1)],
            "main": [129, 130],
            "main_green_s": 40,
            "cross_green_s": 20,
            "offset_s": 30,
        }
    )
    return sc


def _flat_battery() -> dict[str, Any]:
    """A battery bus with too small a battery for its service: it runs out."""
    ln = line(0, "battery")
    ln["vehicle"] = {**ln["vehicle"], "battery_kwh": 2.0}
    return {**SCENARIO, "lines": [ln], "depots": [depot()]}


def _short_trips() -> dict[str, Any]:
    return {**SCENARIO, "lines": [short_line()], "depots": [depot()]}


def _detour() -> dict[str, Any]:
    from test_depot_routes import _detour_line  # noqa: PLC0415

    return {**SCENARIO, "lines": [_detour_line()], "depots": [depot()]}


#: name: (scenario, settings, reporter)
RUNS: dict[str, tuple[Callable[[], dict[str, Any]], dict[str, Any], Callable[[], _Reports]]] = {
    "depot_line": (_base, _settings(), _Reports),
    "trolleybus": (_trolleybus, _settings(), _Reports),
    "two_lines": (_two_lines, _settings(), _Reports),
    "not_routed": (_not_routed, _settings(), _Reports),
    "bays_and_dwells": (_bays_and_dwells, _settings(), _Reports),
    "conflicts": (_conflicts, _settings(), _Reports),
    "two_peaks": (_two_peaks, _settings(second={"from_s": 7 * H, "to_s": 7.5 * H}), _Reports),
    "priority": (_priority, _settings(), _Reports),
    "corridor": (_corridor, _settings(), _Reports),
    "priority_crossings": (_priority_crossings, _settings(), _Reports),
    "level_crossing": (_level_crossing, _settings(), _Reports),
    "matrix": (_matrix, _settings(), _Reports),
    "short_trips": (_short_trips, _settings(), _Reports),
    "depot_detour": (_detour, _settings(), _Reports),
    "few_slots": (_few_slots, _settings(), _Reports),
    "undrawn_depot_runs": (_undrawn_depot_runs, _settings(), _Reports),
    "stopped_at_planning": (_base, _settings(), lambda: _StopAt("planning")),
    "stopped_at_traffic": (_base, _settings(), lambda: _StopAt("traffic")),
    "stopped_while_simulating": (_base, _settings(), lambda: _StopAt("simulating")),
    "stopped_in_second_peak": (
        _two_peaks,
        _settings(second={"from_s": 7 * H, "to_s": 7.5 * H}),
        _StopInSecond,
    ),
    "no_depot_drawn": (_no_depot_drawn, _settings(), _Reports),
    "no_depot_pulled_to_middle": (_no_depot_pulled_to_middle, _settings(), _Reports),
    "priority_and_corridor": (_priority_and_corridor, _settings(), _Reports),
    "corridor_off_route": (_corridor_off_route, _settings(), _Reports),
    "flat_battery": (_flat_battery, _settings(), _Reports),
    "stopped_after_the_first_line": (_two_lines, _settings(), lambda: _StopAfterCalls("planning", 2)),
    "stopped_with_vehicles_out": (_base, _settings(), lambda: _StopAtTime(7 * H)),
}


def _snapshot(outcome: str, result: dict[str, Any], replay: bytes | None, rec: _Reports, w: Path) -> Any:
    text = json.dumps(_no_clock(result), sort_keys=True).replace(str(w), "<workdir>")
    return {
        "outcome": outcome,
        "reports": rec.reports,
        "result": json.loads(text),
        "given": _given(w),
        "replay": hashlib.sha256(gzip.decompress(replay)).hexdigest() if replay else None,
    }


def _street_trams() -> dict[str, Any]:
    from test_trams import _topology  # noqa: PLC0415

    return _base(trams={"topology": _topology(), "lines": "{}", "params": {}}, conflicts={})


def run_case(name: str, workdir: str) -> Any:
    """Run one case and give its snapshot (called in a process of its own by the tests below)."""
    from mobsim_worker.jobs.road import sim  # noqa: PLC0415 (needs SUMO)
    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    # Progress every PROGRESS_EVERY_S of the run, however fast the machine: the reports and where a run
    # stopped by them stops are then the same on every machine.
    sim.PROGRESS_MIN_WALL_S = 0.0
    w = Path(workdir)
    if name == "street_trams":
        from test_trams import FakeKernel  # noqa: PLC0415

        sys.modules["mobsim_kernels"] = types.SimpleNamespace(StreetCoSim=FakeKernel)  # type: ignore[assignment]
        settings = {"params": {"from_s": 7 * H, "to_s": 7.25 * H, "warmup_s": 0, "seed": 1}}
        rec = _Reports()
        return _snapshot(*run_road(settings, _street_trams(), tiles(), rec, workdir), rec, w)
    if name == "nothing_to_run":
        rec = _Reports()
        try:
            run_road(_settings(), _nothing_to_run(), tiles(), rec, workdir)
        except ValueError as e:
            return {"error": str(e), "reports": rec.reports, "given": _given(w)}
        return {"error": None}
    scenario, settings, reporter = RUNS[name]
    rec = reporter()
    return _snapshot(*run_road(settings, scenario(), tiles(), rec, workdir), rec, w)


def _run_in_process(name: str, tmp_path: Path, hash_seed: str) -> Any:
    """Run a case in a process of its own with this hash seed, and give its snapshot."""
    pytest.importorskip("libsumo")
    here = Path(__file__).parent
    code = (
        "import json, sys; sys.path.insert(0, sys.argv[1]); from test_road_snapshot import run_case; "
        "print(json.dumps(run_case(sys.argv[2], sys.argv[3])))"
    )
    env = {**os.environ, "PYTHONHASHSEED": hash_seed}
    out = subprocess.run(  # noqa: S603 (this interpreter, fixed arguments)
        [sys.executable, "-c", code, str(here), name, str(tmp_path)],
        capture_output=True,
        text=True,
        env=env,
        check=False,
        timeout=600,
    )
    assert out.returncode == 0, out.stderr[-3000:]
    return json.loads(out.stdout.strip().splitlines()[-1])


@pytest.mark.parametrize("name", [*sorted(RUNS), "nothing_to_run", "street_trams"])
def test_road_run_matches_its_snapshot(name: str, tmp_path: Path) -> None:
    _check(f"run_{name}", _run_in_process(name, tmp_path, "0"))


@pytest.mark.parametrize("hash_seed", ["5", "7"])
def test_road_run_is_the_same_whatever_the_hash_seed(hash_seed: str, tmp_path: Path) -> None:
    # Two line vehicles first stand on one edge in the same step in this case. When the run followed the
    # vehicles in a set, the one seen first (where a hotspot is placed) changed with these seeds.
    _check("run_two_lines", _run_in_process("two_lines", tmp_path, hash_seed))


def _plain(x: Any) -> Any:
    if dataclasses.is_dataclass(x) and not isinstance(x, type):
        return {f.name: _plain(getattr(x, f.name)) for f in dataclasses.fields(x)}
    if isinstance(x, dict):
        return {str(k): _plain(v) for k, v in x.items()}
    if isinstance(x, list | tuple):
        return [_plain(v) for v in x]
    return x


def _bay_line() -> dict[str, Any]:
    return _bays_and_dwells()["lines"][0]


def _no_depot_line() -> dict[str, Any]:
    return _two_lines()["lines"][1]


def _detour_line() -> dict[str, Any]:
    return _detour()["lines"][0]


def _unmatched_line() -> dict[str, Any]:
    ln = line(0, "battery")
    # The middle stop far away from every street.
    ln["points"][1]["lonlat"] = [9.0, 48.0]
    ln["legs"][0]["coords"][-1] = [9.0, 48.0]
    ln["legs"][1]["coords"][0] = [9.0, 48.0]
    return ln


PLANS: dict[str, Callable[[], dict[str, Any]]] = {
    "depot_line": lambda: line(0, "battery"),
    "trolleybus": lambda: line(0, "trolleybus"),
    "no_depot": _no_depot_line,
    "no_depot_drawn": lambda: _no_depot_drawn()["lines"][0],
    "no_depot_drawn_off_streets": lambda: _no_depot_drawn_off_streets()["lines"][0],
    "no_depot_pulled_to_middle": lambda: _no_depot_pulled_to_middle()["lines"][0],
    "depot_drawn_off_streets": lambda: _depot_drawn_off_streets()["lines"][0],
    "short_trips": short_line,
    "bays_and_dwells": _bay_line,
    "depot_detour": _detour_line,
    "not_routed": lambda: _not_routed()["lines"][1],
    "no_departures": lambda: _nothing_to_run()["lines"][0],
    "unmatched": _unmatched_line,
    "undrawn_depot_runs": lambda: _undrawn_depot_runs()["lines"][0],
    "few_slots": lambda: line(0, "battery"),
    "few_slots_undrawn": lambda: _undrawn_depot_runs()["lines"][0],
}


class _NoBusPathOff:
    """The town's network, where a route drawn from far off the streets has no bus path."""

    def __init__(self, road: Any) -> None:
        self.road = road

    def __getattr__(self, name: str) -> Any:
        return getattr(self.road, name)

    def match(self, coords: Any) -> list[str]:
        from mobsim_worker.jobs.road.network import NoBusLink  # noqa: PLC0415

        if tuple(coords[0]) == (9.0, 48.0):
            raise NoBusLink("-109#0", "1020", "Row 2", "Col 0", tuple(coords[0]))
        return list(self.road.match(coords))


@pytest.fixture(scope="module")
def town(tmp_path_factory: pytest.TempPathFactory) -> Any:
    """The fixture town's SUMO network with its depot, and the depot's ways in it."""
    pytest.importorskip("sumolib")
    from mobsim_worker.jobs.road import osm  # noqa: PLC0415
    from mobsim_worker.jobs.road.network import RoadNet, netconvert  # noqa: PLC0415

    tmp = tmp_path_factory.mktemp("town")
    data = osm.merge_tiles(tiles())
    d = depot()
    ways = {"d1": osm.add_depot(data, d["network"])}
    keep = [str(i) for i in data.ways if i >= osm.ADDED_ID_BASE]
    osm.write(data, str(tmp / "streets.osm"))
    netconvert(str(tmp / "streets.osm"), str(tmp / "net.net.xml"), str(tmp), False, keep)
    net = RoadNet(str(tmp / "net.net.xml"))
    return net, ways


@pytest.mark.parametrize("name", sorted(PLANS))
def test_line_plan_matches_its_snapshot(name: str, town: Any) -> None:
    from mobsim_worker.jobs.road import service  # noqa: PLC0415

    net, ways = town
    d = _few_slots()["depots"][0] if name.startswith("few_slots") else depot()
    depots = service.Depots(net, [d], ways)
    plan_net = _NoBusPathOff(net) if name.endswith("off_streets") else net
    _check(f"plan_{name}", _plain(service.plan_line(plan_net, PLANS[name](), depots)))
