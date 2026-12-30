import gzip
import json
from collections.abc import Callable
from typing import Any

import pytest

from mobsim_worker.jobs.simulation import StepFailed, _peak_cars, run_simulation, steps_of


class FakeKernel:
    """One line that always works; every run, sweep and replay is recorded."""

    def __init__(self, own: str | None = None) -> None:
        self.own = own
        self.calls: list[tuple[Any, ...]] = []

    def lines(self) -> str:
        return json.dumps([{"id": "1", "name": "U1", "bands": []}])

    def notes(self) -> str:
        return json.dumps([])

    def run(self, params_json: str, should_stop: Callable[[], bool] | None = None) -> str | None:
        p = json.loads(params_json)
        self.calls.append(("run", p["from_s"], p["to_s"]))
        if should_stop is not None and should_stop():
            return None
        return json.dumps(
            {
                "verdict": "near_limit" if p["from_s"] == 7 * 3600 else "works",
                "fleet": {"trips": 10, "vehicles": 2, "peak_out": 2},
                "lines": [{"line": "1", "name": "U1", "planned": {"verdict": "works", "headway_s": 300}}],
            }
        )

    def sweep_headways(self, params_json: str, line: int, works: bool) -> str:
        return json.dumps([240])

    def sweep_point(
        self,
        params_json: str,
        line: int,
        headway_s: float,
        should_stop: Callable[[], bool] | None = None,
    ) -> str | None:
        self.calls.append(("point", line, headway_s))
        return json.dumps({"verdict": "works", "headway_s": headway_s})

    def replay(self, params_json: str, frame_s: float) -> str:
        p = json.loads(params_json)
        self.calls.append(("replay", p["from_s"], p["to_s"], frame_s))
        return json.dumps({"frames": [], "own": self.own})


class Factory:
    def __init__(self) -> None:
        self.kernels: list[FakeKernel] = []

    def __call__(self, network: str, own: str | None = None) -> FakeKernel:
        k = FakeKernel(own)
        self.kernels.append(k)
        return k


class Reporter:
    def __init__(self, stop_when: Callable[["Reporter"], bool] | None = None) -> None:
        self.steps: list[dict[str, Any]] = []
        self.stop_when = stop_when

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        self.steps.append(step)

    def should_stop(self) -> bool:
        return self.stop_when is not None and self.stop_when(self)


def settings(**checks: bool) -> dict[str, Any]:
    day = {"from_s": 5 * 3600, "to_s": 24 * 3600, "per_day": {"vehicle_km": 100, "passengers": None}}
    return {
        "scope": {"kind": "full"},
        "checks": {"max_capacity": True, "ridership": True, "street_peaks": True, "conflicts": True} | checks,
        "plan": {
            "mode": "years",
            "day_types": {
                "weekday": day,
                "saturday": day | {"lines": '{"own": "saturday"}'},
                "sunday": day,
                "holiday": day,
            },
            "periods": [{"label": "2027", "counts": {"weekday": 255, "saturday": 51, "sunday": 0}}],
        },
        "periods": [
            {"id": "am", "from_s": 7 * 3600, "to_s": 9 * 3600},
            {"id": "pm", "from_s": 16 * 3600, "to_s": 18 * 3600},
        ],
        "street_peaks": [{"id": "am", "from_s": 7 * 3600, "to_s": 9 * 3600}],
        "params": {"stability_runs": 1, "from_s": 1},
        "road": {"seed": 3},
        "frame_s": 20,
    }


class Road:
    def __init__(self) -> None:
        self.calls: list[tuple[Any, Any]] = []

    def __call__(
        self, road_settings: Any, scenario: Any, tiles: list[str], reporter: Any
    ) -> tuple[str, dict[str, Any], bytes | None]:
        self.calls.append((road_settings, scenario))
        return "done", {"vehicles": 5}, gzip.compress(b"{}")


def test_full_simulation_steps_cover_counted_day_types_periods_and_peaks() -> None:
    keys = [s["key"] for s in steps_of(settings(), has_rail=True, has_road=True)]
    assert keys == [
        "calendar",
        "movement:weekday",
        "movement:saturday",
        "capacity:am",
        "capacity:pm",
        "road:am",
    ]


def test_checks_turned_off_leave_out_their_steps() -> None:
    s = settings(max_capacity=False, street_peaks=False)
    keys = [x["key"] for x in steps_of(s, has_rail=True, has_road=True)]
    assert keys == ["calendar", "movement:weekday", "movement:saturday"]


def test_a_period_test_runs_that_period_only() -> None:
    s = settings() | {"scope": {"kind": "period", "from_s": 3600, "to_s": 7200}}
    steps = steps_of(s, has_rail=True, has_road=True)
    assert [x["key"] for x in steps] == ["capacity:test", "movement:test", "road:test"]
    assert all(x["from_s"] == 3600 and x["to_s"] == 7200 for x in steps)


def test_runs_every_step_and_saves_the_movement_and_road_replay() -> None:
    factory, road, parts = Factory(), Road(), {}
    outcome, result = run_simulation(
        factory,
        "{}",
        settings(),
        Reporter(),
        lambda name, data: parts.__setitem__(name, data),
        road,
        {"lines": [], "conflicts": {"min_gap_m": 2}},
        ["tile"],
    )
    assert outcome == "done"
    assert result["steps_done"] == [s["key"] for s in result["steps"]]
    assert sorted(parts) == ["movement-saturday", "movement-weekday", "road-am"]
    assert json.loads(gzip.decompress(parts["movement-saturday"]))["own"] == '{"own": "saturday"}'
    assert set(result["capacity"]) == {"am", "pm"}
    assert result["road"] == {"am": {"vehicles": 5}}
    assert result["verdict"] == "near_limit"
    # The road simulator gets the street peak's window and keeps the conflicts asked for.
    road_settings, scenario = road.calls[0]
    assert road_settings["params"] == {"seed": 3, "from_s": 7 * 3600, "to_s": 9 * 3600}
    assert scenario["conflicts"] == {"min_gap_m": 2}
    replays = [c for k in factory.kernels for c in k.calls if c[0] == "replay"]
    assert {c[3] for c in replays} == {20.0}


def test_conflicts_off_drops_them_from_the_road_scenario() -> None:
    road = Road()
    run_simulation(
        Factory(),
        "{}",
        settings(conflicts=False, max_capacity=False),
        Reporter(),
        lambda name, data: None,
        road,
        {"lines": [], "conflicts": {"min_gap_m": 2}},
        ["tile"],
    )
    assert "conflicts" not in road.calls[0][1]


def test_each_street_peak_runs_its_own_lines() -> None:
    road = Road()
    peaks = [
        {"id": "am", "from_s": 7 * 3600, "to_s": 9 * 3600},
        {"id": "pm", "from_s": 16 * 3600, "to_s": 18 * 3600},
    ]
    run_simulation(
        Factory(),
        "{}",
        settings(max_capacity=False) | {"street_peaks": peaks},
        Reporter(),
        lambda name, data: None,
        road,
        {"lines": [{"id": "morning"}], "second": {"lines": [{"id": "evening"}]}},
        ["tile"],
    )
    assert [c[1]["lines"] for c in road.calls] == [[{"id": "morning"}], [{"id": "evening"}]]
    assert all("second" not in c[1] for c in road.calls)
    assert [c[0]["params"]["from_s"] for c in road.calls] == [7 * 3600, 16 * 3600]


def test_without_road_simulator_the_street_peaks_are_left_out() -> None:
    outcome, result = run_simulation(Factory(), "{}", settings(), Reporter(), lambda name, data: None)
    assert outcome == "done"
    assert not any(s["kind"] == "road" for s in result["steps"])


def test_a_paused_run_goes_on_with_the_next_step() -> None:
    parts: dict[str, bytes] = {}

    def save(name: str, data: bytes) -> None:
        parts[name] = data

    # Stop once the first movement step is done.
    def after_movement(r: Reporter) -> bool:
        return any(s.get("done") and s.get("key") == "movement:weekday" for s in r.steps)

    outcome, paused = run_simulation(Factory(), "{}", settings(), Reporter(after_movement), save)
    assert outcome == "stopped"
    assert paused["steps_done"] == ["calendar", "movement:weekday"]

    factory = Factory()
    outcome, result = run_simulation(factory, "{}", settings(), Reporter(), save, before=paused)
    assert outcome == "done"
    assert result["steps_done"] == [
        "calendar",
        "movement:weekday",
        "movement:saturday",
        "capacity:am",
        "capacity:pm",
    ]
    assert result["parts"] == ["movement-weekday", "movement-saturday"]
    # The calendar was not run again.
    runs = [c for k in factory.kernels for c in k.calls if c[0] == "run"]
    assert [(c[1], c[2]) for c in runs if c[1] == 5 * 3600] == []


def test_a_step_cut_short_is_not_marked_done() -> None:
    # Stop inside the first capacity step (the kernel asks between its runs).
    def inside_capacity(r: Reporter) -> bool:
        return any(s.get("key") == "capacity:am" for s in r.steps)

    outcome, result = run_simulation(
        Factory(), "{}", settings(), Reporter(inside_capacity), lambda n, d: None
    )
    assert outcome == "stopped"
    assert "capacity:am" not in result["steps_done"]
    assert result["steps_done"][-1] == "movement:saturday"


def test_a_failed_step_keeps_the_steps_done_before_it() -> None:
    # Damascus run, 24 Dec 2026: the first street peak failed with a bare AssertionError from sumolib, and the
    # run lost the calendar and every capacity result, about 9.5 hours of work.
    def broken(road_settings: Any, scenario: Any, tiles: list[str], reporter: Any) -> Any:
        raise AssertionError

    with pytest.raises(StepFailed) as failed:
        run_simulation(
            Factory(), "{}", settings(), Reporter(), lambda n, d: None, broken, {"lines": []}, ["t"]
        )
    assert str(failed.value) == "Street peak am failed: an internal check failed (AssertionError)"
    kept = failed.value.result
    assert kept["failed_step"] == "road:am"
    assert kept["steps_done"] == [
        "calendar",
        "movement:weekday",
        "movement:saturday",
        "capacity:am",
        "capacity:pm",
    ]
    assert set(kept["capacity"]) == {"am", "pm"} and kept["calendar"] is not None

    # Resumed after the fix, only the failed step runs, and the failure is gone from the result.
    factory, road = Factory(), Road()
    outcome, result = run_simulation(
        factory, "{}", settings(), Reporter(), lambda n, d: None, road, {"lines": []}, ["t"], before=kept
    )
    assert outcome == "done" and len(road.calls) == 1
    assert [c for k in factory.kernels for c in k.calls] == []
    assert "failed_step" not in result


def test_each_finished_step_keeps_how_long_it_took() -> None:
    outcome, result = run_simulation(Factory(), "{}", settings(), Reporter(), lambda n, d: None)
    assert outcome == "done"
    assert set(result["timings"]) == set(result["steps_done"])
    assert all(isinstance(t, float) and t >= 0 for t in result["timings"].values())


def test_a_capacity_step_cut_short_goes_on_from_its_next_sweep_point() -> None:
    # Stop inside capacity:am once its period run is done (the sweep has started).
    def in_the_sweep(r: Reporter) -> bool:
        return any(
            s.get("key") == "capacity:am" and s.get("detail", {}).get("step") == "sweeping" for s in r.steps
        )

    outcome, paused = run_simulation(Factory(), "{}", settings(), Reporter(in_the_sweep), lambda n, d: None)
    assert outcome == "stopped"
    assert paused["partial"]["key"] == "capacity:am" and paused["partial"]["found"]["run"]

    factory = Factory()
    outcome, result = run_simulation(factory, "{}", settings(), Reporter(), lambda n, d: None, before=paused)
    assert outcome == "done"
    # The period run of the morning peak is not run again; the evening's is.
    runs = [(c[1], c[2]) for k in factory.kernels for c in k.calls if c[0] == "run"]
    assert (7 * 3600, 9 * 3600) not in runs and (16 * 3600, 18 * 3600) in runs
    assert "partial" not in result
    assert [p["headway_s"] for p in result["capacity"]["am"]["lines"][0]["sweep"]] == [240]


def test_a_calendar_step_cut_short_goes_on_with_its_next_day() -> None:
    # Stop inside the calendar once its first distinct day is done.
    def after_a_day(r: Reporter) -> bool:
        return any(s.get("key") == "calendar" and s.get("detail", {}).get("done") for s in r.steps)

    outcome, paused = run_simulation(Factory(), "{}", settings(), Reporter(after_a_day), lambda n, d: None)
    assert outcome == "stopped"
    assert paused["steps_done"] == []
    assert paused["partial"]["key"] == "calendar"
    assert len(paused["partial"]["found"]["days_done"]) == 1

    factory = Factory()
    outcome, result = run_simulation(factory, "{}", settings(), Reporter(), lambda n, d: None, before=paused)
    assert outcome == "done"
    # The weekday and Saturday days run on kernels of their own lines: only one of the two runs again.
    day_runs = [c for k in factory.kernels for c in k.calls if c[0] == "run" and c[1] == 5 * 3600]
    assert len(day_runs) == 1
    assert "partial" not in result and "days_done" not in result["calendar"]
    whole = run_simulation(Factory(), "{}", settings(), Reporter(), lambda n, d: None)[1]
    assert result["calendar"] == whole["calendar"]


def test_a_resumed_run_reads_the_movement_a_day_type_with_the_same_lines_saved() -> None:
    s = settings()
    s["plan"]["periods"][0]["counts"]["sunday"] = 52
    parts: dict[str, bytes] = {}

    def save(name: str, data: bytes) -> None:
        parts[name] = data

    def after_movement(r: Reporter) -> bool:
        return any(x.get("done") and x.get("key") == "movement:weekday" for x in r.steps)

    outcome, paused = run_simulation(Factory(), "{}", s, Reporter(after_movement), save)
    assert outcome == "stopped" and paused["steps_done"] == ["calendar", "movement:weekday"]

    factory = Factory()
    outcome, result = run_simulation(factory, "{}", s, Reporter(), save, before=paused, load_part=parts.get)
    assert outcome == "done"
    # Sunday has the weekday's lines and day: its movement is the weekday's, not run again; Saturday's own
    # lines run.
    replays = [k.own for k in factory.kernels for c in k.calls if c[0] == "replay"]
    assert replays == ['{"own": "saturday"}']
    assert parts["movement-sunday"] == parts["movement-weekday"]
    assert result["parts"] == ["movement-weekday", "movement-saturday", "movement-sunday"]


def test_without_rail_only_the_road_runs() -> None:
    s = settings()
    s["plan"]["periods"] = []
    outcome, result = run_simulation(
        None, None, s, Reporter(), lambda n, d: None, Road(), {"lines": []}, ["t"]
    )
    assert outcome == "done"
    assert result["steps_done"] == ["road:am"]
    assert result["verdict"] is None


def test_full_simulation_runs_heat_days_on_the_capped_network() -> None:
    """The calendar's heat variants must get a kernel of the capped network, not the project's one."""
    network = json.dumps(
        {
            "sections": [
                {
                    "id": "a",
                    "use": "running",
                    "power": {"kind": "overhead", "system": None},
                    "speed_kmh": [{"from_m": 0, "to_m": 500, "value": 120}],
                }
            ]
        }
    )
    built: list[str] = []

    class Recording(Factory):
        def __call__(self, net: str, own: str | None = None) -> FakeKernel:
            built.append(net)
            return super().__call__(net, own)

    s = settings(max_capacity=False, street_peaks=False)
    s["plan"]["periods"] = [{"label": "2027", "counts": {"weekday": 250, "weekday.hot": 10}}]
    s["plan"]["weather"] = {
        "hot": {"from_s": 12 * 3600, "to_s": 20 * 3600, "speed_cap_kmh": 60, "overhead_cap_kmh": 50}
    }
    outcome, _ = run_simulation(Recording(), network, s, Reporter(), lambda name, data: None, None, None, [])
    assert outcome == "done"
    capped = [json.loads(n) for n in built if n != network]
    assert len(capped) == 1
    assert capped[0]["sections"][0]["speed_kmh"][0]["value"] == 50


def test_the_ridership_step_runs_first_and_keeps_the_riders() -> None:
    calls: list[Any] = []

    def ridership(rep: Any) -> tuple[str, dict[str, Any], None]:
        calls.append(rep)
        rep.report({"step": "skims"}, {})
        return "done", {"totals": {"by_mode": {"transit": 1234.0}}, "lines": [{"id": "M1"}] * 50}, None

    reporter = Reporter()
    parts: dict[str, bytes] = {}
    outcome, result = run_simulation(
        Factory(), "{}", settings(), reporter, lambda n, d: parts.__setitem__(n, d), ridership=ridership
    )
    assert outcome == "done"
    assert result["steps"][0]["key"] == "ridership"
    assert result["steps_done"][0] == "ridership"
    # The result keeps the summary; the whole demand model result is a part of its own.
    assert result["ridership"] == {"totals": {"by_mode": {"transit": 1234.0}}}
    assert "ridership-result" in result["parts"]
    assert len(json.loads(gzip.decompress(parts["ridership-result"]))["lines"]) == 50
    assert len(calls) == 1
    # The demand model's own progress shows inside the simulation's first step.
    assert any(s.get("key") == "ridership" and s.get("detail") == {"step": "skims"} for s in reporter.steps)
    # A test of one period has it first too.
    period = settings() | {"scope": {"kind": "period", "from_s": 3600, "to_s": 7200}}
    keys = [x["key"] for x in steps_of(period, has_rail=True, has_road=False, has_ridership=True)]
    assert keys == ["ridership", "capacity:test", "movement:test"]


def test_a_stopped_ridership_step_is_run_again_on_resume() -> None:
    def stopped(rep: Any) -> tuple[str, dict[str, Any], None]:
        return "stopped", {}, None

    outcome, paused = run_simulation(
        Factory(), "{}", settings(), Reporter(), lambda n, d: None, ridership=stopped
    )
    assert outcome == "stopped"
    assert paused["steps_done"] == []
    assert paused["ridership"] is None

    def done(rep: Any) -> tuple[str, dict[str, Any], None]:
        return "done", {"zones_count": 9}, None

    outcome, result = run_simulation(
        Factory(), "{}", settings(), Reporter(), lambda n, d: None, before=paused, ridership=done
    )
    assert outcome == "done"
    assert result["ridership"] == {"zones_count": 9}
    # Without a demand model input there is no Ridership step, and a note from the API is kept.
    outcome, plain = run_simulation(
        Factory(), "{}", settings() | {"ridership_note": "no zones"}, Reporter(), lambda n, d: None
    )
    assert not any(s["kind"] == "ridership" for s in plain["steps"])
    assert plain["ridership"] is None
    assert plain["ridership_note"] == "no zones"


def test_a_refused_demand_model_input_leaves_the_rest_of_the_simulation_to_run() -> None:
    def refused(rep: Any) -> tuple[str, dict[str, Any], None]:
        raise ValueError("zones: more than 5000")

    outcome, result = run_simulation(
        Factory(), "{}", settings(), Reporter(), lambda n, d: None, ridership=refused
    )
    assert outcome == "done"
    assert result["ridership"] is None
    assert result["ridership_note"] == "zones: more than 5000"
    assert len(result["steps_done"]) == len(result["steps"])


CARS = {
    "zones": [{"id": "a", "lonlat": [8.5, 47.3]}, {"id": "b", "lonlat": [8.6, 47.4]}],
    "periods": [
        {"from_s": 0, "to_s": 7 * 3600, "trips": [[0, 1, 10.0]]},
        {"from_s": 7 * 3600, "to_s": 9 * 3600, "trips": [[0, 1, 120.0]]},
        {"from_s": 9 * 3600, "to_s": 15 * 3600, "trips": [[1, 0, 40.0]]},
        {"from_s": 22 * 3600, "to_s": 24 * 3600, "trips": [[1, 0, 5.0]]},
    ],
}


def test_the_street_peaks_drive_the_ridership_steps_car_trips() -> None:
    def ridership(rep: Any) -> tuple[str, dict[str, Any], dict[str, Any]]:
        return "done", {"zones_count": 2}, CARS

    road, parts = Road(), {}
    outcome, result = run_simulation(
        Factory(),
        "{}",
        settings(),
        Reporter(),
        lambda name, data: parts.__setitem__(name, data),
        road,
        {"lines": [], "traffic": {"seed": 1}},
        ["tile"],
        ridership=ridership,
    )
    assert outcome == "done"
    # Only the periods that overlap a street peak or its warm-up half an hour before are kept, and saved for a
    # resumed run.
    wanted = {"zones": CARS["zones"], "periods": CARS["periods"][:2]}
    assert road.calls[0][1]["traffic"] == {"seed": 1, "matrix": wanted}
    assert json.loads(gzip.decompress(parts["ridership-cars"])) == wanted
    assert "ridership-cars" in result["parts"]

    # A run paused after the Ridership step reads them back for its street peaks.
    paused = result | {"steps_done": ["ridership"], "road": {}}
    again = Road()
    run_simulation(
        Factory(),
        "{}",
        settings(),
        Reporter(),
        lambda name, data: None,
        again,
        {"lines": []},
        ["tile"],
        before=paused,
        ridership=ridership,
        load_part=lambda name: parts.get(name),
    )
    assert again.calls[0][1]["traffic"] == {"matrix": wanted}

    # A matrix of the scenario's own stays.
    own = Road()
    run_simulation(
        Factory(),
        "{}",
        settings(),
        Reporter(),
        lambda name, data: None,
        own,
        {"lines": [], "traffic": {"matrix": {"demand_run_id": "x"}}},
        ["tile"],
        ridership=ridership,
    )
    assert own.calls[0][1]["traffic"] == {"matrix": {"demand_run_id": "x"}}


def test_every_part_name_is_one_the_database_takes() -> None:
    """The database refuses a part whose name does not match its check (#819 saved ``ridership``)."""
    from mobsim_worker.jobs.simulation import PART_NAME, RIDERSHIP_PART

    road, parts = Road(), {}

    def ridership(rep: Any) -> tuple[str, dict[str, Any], dict[str, Any]]:
        return "done", {"zones_count": 1}, CARS

    run_simulation(
        Factory(),
        "{}",
        settings(),
        Reporter(),
        lambda name, data: parts.__setitem__(name, data),
        road,
        {"lines": []},
        ["tile"],
        ridership=ridership,
    )
    assert RIDERSHIP_PART in parts
    assert "ridership-cars" in parts
    assert all(PART_NAME.match(name) for name in parts), sorted(parts)


def test_the_street_peaks_trams_run_the_rail_steps_railway() -> None:
    """A scenario's ``trams`` asks for this run's railway: its topology, its lines now and its settings."""
    road = Road()
    lines = {"now": '{"lines": [{"id": "T1", "dwell": "page"}]}'}
    run_simulation(
        Factory(),
        '{"street_running": []}',
        settings(max_capacity=False),
        Reporter(),
        lambda name, data: None,
        road,
        {"lines": [], "trams": {"from_rail": True}},
        ["tile"],
        rail_lines=lambda: lines["now"],
    )
    trams = road.calls[0][1]["trams"]
    assert trams == {
        "topology": '{"street_running": []}',
        "lines": lines["now"],
        "params": {"stability_runs": 1},
    }


def test_without_rail_the_street_peaks_have_no_trams() -> None:
    road = Road()
    run_simulation(
        None,
        None,
        settings(max_capacity=False),
        Reporter(),
        lambda name, data: None,
        road,
        {"lines": [], "trams": {"from_rail": True}},
        ["tile"],
    )
    assert "trams" not in road.calls[0][1]


def line() -> dict[str, Any]:
    """A ferry line between two piers 20 min apart, every 30 min."""
    leg = [{"stop": 0, "run_s": 0, "dwell_s": 0}, {"stop": 1, "run_s": 1200, "dwell_s": 0}]
    back = [{"stop": 1, "run_s": 0, "dwell_s": 0}, {"stop": 0, "run_s": 1200, "dwell_s": 0}]
    return {
        "name": "F1",
        "headway_s": 1800,
        "layover_s": 600,
        "turn_s": 300,
        "stops": [{"name": "A", "pier": 0}, {"name": "B", "pier": 1}],
        "piers": [{"name": "A", "berths": 1}, {"name": "B", "berths": 1}],
        "directions": [leg, back],
    }


def test_ferry_lines_run_in_every_period_of_a_full_simulation() -> None:
    s = settings() | {"ferries": [line()]}
    keys = [x["key"] for x in steps_of(s, has_rail=True, has_road=True)]
    assert keys[-2:] == ["ferry:am", "ferry:pm"]
    s["plan"]["periods"] = []
    outcome, result = run_simulation(None, None, s, Reporter(), lambda n, d: None)
    assert outcome == "done"
    assert result["steps_done"] == ["ferry:am", "ferry:pm"]
    assert result["ferry"]["am"]["lines"][0]["name"] == "F1"
    assert result["ferry"]["am"]["lines"][0]["trips"] == 8
    assert result["verdict"] is None


def test_a_period_test_runs_its_ferry_lines_in_that_period() -> None:
    s = settings() | {"scope": {"kind": "period", "from_s": 7 * 3600, "to_s": 8 * 3600}, "ferries": [line()]}
    steps = steps_of(s, has_rail=False, has_road=False)
    assert [x["key"] for x in steps] == ["ferry:test"]
    outcome, result = run_simulation(None, None, s, Reporter(), lambda n, d: None)
    assert outcome == "done"
    assert result["ferry"]["test"]["lines"][0]["trips"] == 4


def test_without_ferry_lines_there_is_no_ferry_step() -> None:
    assert not [x for x in steps_of(settings() | {"ferries": []}, True, True) if x["kind"] == "ferry"]


def test_day_types_with_the_same_service_share_one_movement_run() -> None:
    s = settings()
    s["plan"]["periods"][0]["counts"] |= {"sunday": 52, "holiday": 10}
    s["plan"]["day_types"]["holiday"] = s["plan"]["day_types"]["holiday"] | {"to_s": 22 * 3600}
    factory, parts = Factory(), {}
    outcome, result = run_simulation(
        factory, "{}", s, Reporter(), lambda name, data: parts.__setitem__(name, data)
    )
    assert outcome == "done"
    assert sorted(parts) == ["movement-holiday", "movement-saturday", "movement-sunday", "movement-weekday"]
    # Sunday runs the weekday's lines over the same service day: its replay is the weekday's, run once.
    assert parts["movement-sunday"] == parts["movement-weekday"]
    replays = [c for k in factory.kernels for c in k.calls if c[0] == "replay"]
    assert sorted((c[1], c[2]) for c in replays) == [
        (5 * 3600, 22 * 3600),
        (5 * 3600, 24 * 3600),
        (5 * 3600, 24 * 3600),
    ]
    assert json.loads(gzip.decompress(parts["movement-saturday"]))["own"] == '{"own": "saturday"}'
    assert all(f"movement:{d}" in result["steps_done"] for d in ("weekday", "saturday", "sunday", "holiday"))


def test_a_street_peak_after_midnight_takes_the_nights_cars_of_the_next_day() -> None:
    # Code review 30 Dec 2026: a period from 24:30 matched no car period, so the peak ran without them.
    h = 3600.0
    periods = [
        {"from_s": a * h, "to_s": b * h, "trips": [[0, 1, n]]}
        for n, (a, b) in enumerate([(7, 9), (9, 16), (16, 19), (19, 23), (23, 24), (0, 7)], start=1)
    ]
    matrix = {"zones": ["z"], "periods": periods}

    def cars(from_h: float, to_h: float) -> list[int]:
        found = _peak_cars(matrix, [(from_h * h, to_h * h)])
        return [p["trips"][0][2] for p in found["periods"]] if found else []

    assert cars(24.5, 26) == [6]
    assert cars(23, 25.5) == [5, 6]
    assert cars(30, 32) == [1, 6]
    assert cars(6.5, 8) == [1, 6]
    # The warm-up of a peak from midnight starts on the evening before.
    assert cars(-0.5, 1) == [5, 6]
