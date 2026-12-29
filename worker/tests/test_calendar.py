import json
import threading
import time
from collections.abc import Callable
from typing import Any

import pytest

from mobsim_worker.jobs.calendar import capped_network, expand, run_calendar


class FakeKernel:
    """A kernel that records the periods it runs; the Sunday service day does not fit."""

    def __init__(self) -> None:
        self.periods: list[tuple[float, float]] = []

    def notes(self) -> str:
        return json.dumps(["a note"])

    def run(self, params_json: str, should_stop: Callable[[], bool] | None = None) -> str | None:
        p = json.loads(params_json)
        self.periods.append((p["from_s"], p["to_s"]))
        verdict = "near_limit" if p["from_s"] == 7 * 3600 else "works"
        return json.dumps(
            {
                "verdict": verdict,
                "fleet": {"trips": 300, "vehicles": 12, "peak_out": 10},
                "lines": [
                    {"line": "1", "name": "U1", "planned": {"verdict": verdict, "punctuality": 0.98}},
                ],
            }
        )


class Reporter:
    def __init__(self) -> None:
        self.steps: list[dict[str, Any]] = []
        self.stop_after: int | None = None

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        self.steps.append(step)

    def should_stop(self) -> bool:
        return self.stop_after is not None and len(self.steps) >= self.stop_after


def day(from_h: float, km: float, riders: float | None) -> dict[str, Any]:
    return {
        "from_s": from_h * 3600,
        "to_s": 24 * 3600,
        "per_day": {
            "vehicle_km": km,
            "vehicle_hours": km / 20,
            "passengers": riders,
            "energy_kwh": km * 2,
            "operating_cost": km * 10,
        },
    }


def plan(periods: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "plan": {
            "mode": "years",
            "day_types": {
                "weekday": day(5, 1000, 50000),
                "saturday": day(5, 800, 30000),
                "sunday": day(7, 600, 20000),
                "holiday": day(7, 600, None),
            },
            "periods": periods,
            "fixed_per_year": {"operating_cost": 1_000_000},
        },
        "params": {"stability_runs": 2, "from_s": 1},
    }


def test_expands_day_figures_by_day_counts() -> None:
    s = plan(
        [
            {"label": "2027", "counts": {"weekday": 255, "saturday": 51, "sunday": 51, "holiday": 8}},
            {"label": "2028", "counts": {"weekday": 256, "saturday": 52, "sunday": 52, "holiday": 6}},
        ]
    )
    rows = expand(s["plan"], s["plan"]["day_types"])
    assert rows[0]["days"] == 365
    assert rows[0]["vehicle_km"] == 255 * 1000 + 51 * 800 + 51 * 600 + 8 * 600
    assert rows[0]["operating_cost"] == rows[0]["vehicle_km"] * 10 + 1_000_000
    # A figure unknown for a day type that occurs is unknown for the period.
    assert rows[0]["passengers"] is None
    only_weekdays = expand(
        {**s["plan"], "periods": [{"label": "x", "counts": {"weekday": 2}, "share_of_year": 2 / 365}]},
        s["plan"]["day_types"],
    )
    assert only_weekdays[0]["passengers"] == 100000
    assert abs(only_weekdays[0]["operating_cost"] - (20000 + 1_000_000 * 2 / 365)) < 1e-6


def test_runs_each_service_day_once_and_keeps_the_worst_verdict() -> None:
    kernel = FakeKernel()
    reporter = Reporter()
    s = plan([{"label": "2027", "counts": {"weekday": 255, "saturday": 51, "sunday": 51, "holiday": 8}}])
    outcome, result = run_calendar(kernel, s, reporter)
    assert outcome == "done"
    # Weekday and Saturday share 05:00–24:00, Sunday and holiday 07:00–24:00; the settings' period
    # is ignored.
    assert kernel.periods == [(5 * 3600, 24 * 3600), (7 * 3600, 24 * 3600)]
    assert result["run"]["verdict"] == "near_limit"
    assert result["day_types"]["sunday"]["rail"]["vehicles"] == 12
    assert result["day_types"]["weekday"]["days"] == 255
    assert result["notes"] == ["a note"]
    assert result["periods"][0]["label"] == "2027"


def test_skips_day_types_without_days_and_runs_without_rail() -> None:
    s = plan([{"label": "2027-05-01", "counts": {"saturday": 1}, "share_of_year": 1 / 365}])
    s["plan"]["mode"] = "date"
    outcome, result = run_calendar(None, s, Reporter())
    assert outcome == "done"
    assert list(result["day_types"]) == ["saturday"]
    assert result["run"]["verdict"] is None
    assert result["periods"][0]["vehicle_km"] == 800


def test_stops_between_days() -> None:
    reporter = Reporter()
    reporter.stop_after = 1
    s = plan([{"label": "2027", "counts": {"weekday": 1, "sunday": 1}}])
    outcome, result = run_calendar(FakeKernel(), s, reporter)
    assert outcome == "stopped"
    assert result["periods"] == []


def test_a_stopped_calendar_goes_on_with_the_days_it_had_not_finished() -> None:
    # The 28 Dec Damascus rerun: a calendar cut short ran every day again on resume.
    s = plan([{"label": "2027", "counts": {"weekday": 255, "sunday": 51}}])
    whole = run_calendar(FakeKernel(), s, Reporter(), side_by_side=1)

    reporter = Reporter()
    first = FakeKernel()

    def after_first_day() -> bool:
        return any(x.get("done") for x in reporter.steps)

    reporter.should_stop = after_first_day  # type: ignore[method-assign]
    outcome, paused = run_calendar(first, s, reporter, side_by_side=1)
    assert outcome == "stopped"
    assert first.periods == [(5 * 3600, 24 * 3600)]
    assert len(paused["days_done"]) == 1

    again = FakeKernel()
    resumed = run_calendar(again, s, Reporter(), side_by_side=1, days_done=paused["days_done"])
    # Only the Sunday service day runs again, and the result is the same as a run that was not cut.
    assert again.periods == [(7 * 3600, 24 * 3600)]
    assert resumed == whole
    assert "days_done" not in resumed[1]


def test_a_finished_day_of_other_settings_is_run_again() -> None:
    s = plan([{"label": "2027", "counts": {"weekday": 255, "sunday": 51}}])
    reporter = Reporter()
    reporter.stop_after = 2  # the first day's start and its end
    _, paused = run_calendar(FakeKernel(), s, reporter, side_by_side=1)
    assert len(paused["days_done"]) == 1
    s["params"]["stability_runs"] = 5
    again = FakeKernel()
    outcome, _ = run_calendar(again, s, Reporter(), side_by_side=1, days_done=paused["days_done"])
    assert outcome == "done" and again.periods == [(5 * 3600, 24 * 3600), (7 * 3600, 24 * 3600)]


NETWORK = json.dumps(
    {
        "sections": [
            {
                "id": "a",
                "use": "running",
                "power": {"kind": "overhead", "system": None},
                "speed_kmh": [{"from_m": 0, "to_m": 500, "value": 120}],
            },
            {
                "id": "b",
                "use": "running",
                "power": {"kind": "third_rail", "system": None},
                "speed_kmh": [
                    {"from_m": 0, "to_m": 500, "value": 100},
                    {"from_m": 500, "to_m": 900, "value": 50},
                ],
            },
            {
                "id": "c",
                "use": "storage",
                "power": {"kind": "overhead", "system": None},
                "speed_kmh": [{"from_m": 0, "to_m": 100, "value": 25}],
            },
        ]
    }
)


def speeds(network: str) -> dict[str, list[float]]:
    return {s["id"]: [r["value"] for r in s["speed_kmh"]] for s in json.loads(network)["sections"]}


def test_caps_running_sections_in_heat() -> None:
    hot = capped_network(NETWORK, 60, None)
    assert hot is not None
    assert speeds(hot) == {"a": [60], "b": [60, 50], "c": [25]}
    very_hot = capped_network(NETWORK, 90, 70)
    assert very_hot is not None
    # Only the section under overhead line sags.
    assert speeds(very_hot) == {"a": [70], "b": [90, 50], "c": [25]}
    assert capped_network("example:metro", 60, None) is None


class Factory:
    """Builds fake kernels and remembers the networks they got."""

    def __init__(self) -> None:
        self.networks: list[str] = []
        self.lines: list[str | None] = []
        self.kernels: list[FakeKernel] = []
        self.params: list[dict[str, Any]] = []

    def __call__(self, network: str, lines: str | None = None) -> FakeKernel:
        self.networks.append(network)
        self.lines.append(lines)
        k = FakeKernel()
        outer = self
        original = k.run

        def run(params_json: str, should_stop: Callable[[], bool] | None = None) -> str | None:
            outer.params.append(json.loads(params_json))
            return original(params_json, should_stop)

        k.run = run  # type: ignore[method-assign]
        self.kernels.append(k)
        return k


def test_runs_weather_variants_and_adds_their_energy() -> None:
    s = plan(
        [
            {
                "label": "2027",
                "counts": {"weekday": 240.5, "weekday.hot": 10, "weekday.very_hot": 2.5, "weekday.cold": 2},
                "share_of_year": 1,
                "extra": {"hvac_kwh": 5000, "switch_heating_kwh": 800},
            }
        ]
    )
    s["plan"]["weather"] = {
        "hot": {"from_s": 12 * 3600, "to_s": 20 * 3600, "speed_cap_kmh": 60, "overhead_cap_kmh": None},
        "very_hot": {"from_s": 12 * 3600, "to_s": 20 * 3600, "speed_cap_kmh": 60, "overhead_cap_kmh": 80},
        "cold": {"delayed_share": 0.4, "primary_delay_mean_s": 300, "primary_delay_max_s": 1800},
    }
    factory = Factory()
    outcome, result = run_calendar(factory, s, Reporter(), NETWORK)
    assert outcome == "done"
    # The project's network, then one capped network per heat variant.
    assert len(factory.networks) == 3
    assert factory.networks[0] == NETWORK
    assert speeds(factory.networks[1])["a"] == [60]
    weekday = result["day_types"]["weekday"]
    assert weekday["days"] == 255
    assert weekday["weather"]["hot"]["days"] == 10
    # Heat restrictions run over their hours only; the cold day runs the whole day with frozen switches.
    assert (weekday["weather"]["hot"]["rail"]["from_s"], weekday["weather"]["hot"]["rail"]["to_s"]) == (
        12 * 3600,
        20 * 3600,
    )
    cold = [p for p in factory.params if p.get("delayed_share") == 0.4]
    assert cold and cold[0]["from_s"] == 5 * 3600 and cold[0]["primary_delay_mean_s"] == 300
    row = result["periods"][0]
    assert row["counts"]["weekday"] == 255
    assert row["weather"] == {"hot": 10, "very_hot": 2.5, "cold": 2}
    assert row["energy_kwh"] == 255 * 2000 + 5800
    assert row["extra"] == {"hvac_kwh": 5000, "switch_heating_kwh": 800}


def test_cold_with_switch_heating_runs_as_an_ordinary_day() -> None:
    s = plan([{"label": "2027", "counts": {"weekday": 250, "weekday.cold": 5}}])
    s["plan"]["weather"] = {"cold": None}
    factory = Factory()
    run_calendar(factory, s, Reporter(), NETWORK)
    assert len(factory.params) == 1


def test_runs_a_day_type_with_its_own_lines_on_a_kernel_of_its_own() -> None:
    s = plan([{"label": "2027", "counts": {"weekday": 255, "saturday": 51, "sunday": 51, "holiday": 8}}])
    s["plan"]["day_types"]["sunday"]["lines"] = '{"service_lines": ["sunday"]}'
    s["plan"]["day_types"]["holiday"]["lines"] = '{"service_lines": ["sunday"]}'
    factory = Factory()
    outcome, result = run_calendar(factory, s, Reporter(), NETWORK)
    assert outcome == "done"
    # The run's lines, then the Sunday lines once for Sunday and the holiday.
    assert factory.lines == [None, '{"service_lines": ["sunday"]}']
    assert len(factory.kernels[0].periods) == 1
    assert len(factory.kernels[1].periods) == 1
    # The lines stay out of the result.
    assert "lines" not in result["day_types"]["sunday"]


class SlowKernel(FakeKernel):
    """A fake kernel whose runs take a moment, and that counts how many go at once."""

    def __init__(self) -> None:
        super().__init__()
        self.going = 0
        self.most = 0
        self.lock = threading.Lock()

    def run(self, params_json: str, should_stop: Callable[[], bool] | None = None) -> str | None:
        with self.lock:
            self.going += 1
            self.most = max(self.most, self.going)
        time.sleep(0.05)
        try:
            return super().run(params_json, should_stop)
        finally:
            with self.lock:
                self.going -= 1


def test_days_run_side_by_side_give_the_same_result() -> None:
    counts = {"weekday": 240.5, "weekday.cold": 2, "saturday": 51, "sunday": 51, "holiday": 8}
    s = plan([{"label": "2027", "counts": counts, "share_of_year": 1}])
    s["plan"]["weather"] = {"cold": {"delayed_share": 0.4, "primary_delay_mean_s": 300}}
    one, many = SlowKernel(), SlowKernel()
    a = run_calendar(one, s, Reporter(), side_by_side=1)
    reporter = Reporter()
    b = run_calendar(many, s, reporter, side_by_side=3)
    assert a == b
    assert one.most == 1 and many.most > 1
    # Each distinct day is reported as it starts, with its day type.
    days = [x for x in reporter.steps if x["step"] == "day" and not x.get("done")]
    assert sorted(x["n"] for x in days) == [1, 2, 3]
    assert {x["day_type"] for x in days} == {"weekday", "sunday"}


def test_a_stop_while_days_run_side_by_side_stops_the_calendar() -> None:
    reporter = Reporter()
    reporter.stop_after = 2
    s = plan([{"label": "2027", "counts": {"weekday": 1, "sunday": 1, "holiday": 1}}])
    s["plan"]["day_types"]["holiday"]["from_s"] = 9 * 3600
    outcome, result = run_calendar(SlowKernel(), s, reporter, side_by_side=3)
    assert outcome == "stopped"
    assert result["periods"] == []


def test_the_real_kernel_gives_the_same_calendar_on_more_cores() -> None:
    pytest.importorskip("mobsim_kernels")
    from mobsim_worker.jobs.capacity import load_kernel  # noqa: PLC0415

    s = plan([{"label": "2027", "counts": {"weekday": 250, "sunday": 60, "holiday": 8}, "share_of_year": 1}])
    for dt, (a, b) in {"weekday": (7, 9), "sunday": (8, 10), "holiday": (7, 8)}.items():
        s["plan"]["day_types"][dt].update(from_s=a * 3600, to_s=b * 3600)
    kernel = load_kernel("example:metro", "")
    one = run_calendar(kernel, s, Reporter(), side_by_side=1)
    many = run_calendar(kernel, s, Reporter(), side_by_side=3)
    assert one[0] == "done" and one == many
