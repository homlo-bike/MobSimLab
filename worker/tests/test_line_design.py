"""Line design (ADR-0049) on the demand model's synthetic town: candidates, search, limits and the job."""

from __future__ import annotations

import json
from typing import Any

import numpy as np
import pytest

aeq = pytest.importorskip("aequilibrae")

from test_demand import Recorder, town  # noqa: E402

from mobsim_worker.demand.inputs import InputError, parse_bundle  # noqa: E402
from mobsim_worker.demand.model import run_demand  # noqa: E402
from mobsim_worker.jobs.line_design import DemandRun, day_trips, run_line_design_job  # noqa: E402
from mobsim_worker.linedesign.design import Settings, best_options, place_stops  # noqa: E402

RUN_ID = "00000000-0000-4000-8000-000000000001"


def settings(**over: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "demand_run_id": RUN_ID,
        "mode": "bus",
        "keep_existing": True,
        "fleet_limit": 12,
        "cost_limit": None,
        "headways_min": [5, 10, 15, 20],
        "weights": {"time": 1, "transfers": 1, "coverage": 1, "cost": 1},
        "options": 3,
        "max_lines": 6,
        "seed": 7,
        "population": 10,
        "generations": 6,
        "values": {"stop_spacing_m": 400, "catchment_m": 400, "directness_max": 1.8},
    }
    base.update(over)
    return base


@pytest.fixture(scope="module")
def demand_run() -> DemandRun:
    bundle = town()
    outcome, _, files = run_demand(json.dumps(bundle), {"values": {}}, Recorder())
    assert outcome == "done"
    od = next(f.content for f in files if f.name == "od.omx")
    return DemandRun(status="done", network=json.dumps(bundle), lines="", values={}, od=od)


def loader(dr: DemandRun):  # type: ignore[no-untyped-def]
    return lambda run_id: dr if run_id == RUN_ID else None


@pytest.fixture(scope="module")
def designed(demand_run: DemandRun) -> tuple[str, dict[str, Any]]:
    return run_line_design_job(settings(), Recorder(), loader(demand_run))


def test_designs_options_within_the_fleet_limit(designed: tuple[str, dict[str, Any]]) -> None:
    outcome, result = designed
    assert outcome == "done"
    assert result["demand_run_id"] == RUN_ID
    assert result["candidates"] > 0
    # Scored on the whole day: every period's trips count.
    assert result["period"] == "day"
    assert set(result["trips_by_period"]) == {"am", "md", "pm", "ev", "nt"}
    assert result["trips"] == pytest.approx(sum(result["trips_by_period"].values()), abs=5)
    opts = result["options"]
    assert 1 <= len(opts) <= 3
    assert [o["rank"] for o in opts] == list(range(1, len(opts) + 1))
    assert [o["score"] for o in opts] == sorted(o["score"] for o in opts)
    for o in opts:
        assert o["metrics"]["fleet"] <= 12
        assert sum(ln["vehicles"] for ln in o["lines"]) == o["metrics"]["fleet"]
        assert all(ln["headway_min"] in (5, 10, 15, 20) for ln in o["lines"])
        assert all(len(ln["stops"]) >= 2 for ln in o["lines"])
        assert all(0 <= v <= 1 for v in o["parts"].values())


def test_options_have_different_lines(designed: tuple[str, dict[str, Any]]) -> None:
    sets = [frozenset(ln["candidate"] for ln in o["lines"]) for o in designed[1]["options"]]
    assert len(set(sets)) == len(sets)


def test_new_lines_shorten_journeys_and_widen_coverage(designed: tuple[str, dict[str, Any]]) -> None:
    ref = designed[1]["reference"]
    best = designed[1]["options"][0]["metrics"]
    assert best["journey_min"] <= ref["journey_min"]
    assert best["coverage_pct"] >= ref["coverage_pct"]
    assert best["operating_cost_year"] > 0


def test_same_seed_same_options(demand_run: DemandRun, designed: tuple[str, dict[str, Any]]) -> None:
    _, again = run_line_design_job(settings(), Recorder(), loader(demand_run))
    assert again["options"] == designed[1]["options"]


def test_a_cost_limit_keeps_the_cost_down(demand_run: DemandRun) -> None:
    _, free = run_line_design_job(settings(fleet_limit=40), Recorder(), loader(demand_run))
    limit = 0.5 * free["options"][0]["metrics"]["operating_cost_year"]
    _, tight = run_line_design_job(
        settings(fleet_limit=None, cost_limit=limit), Recorder(), loader(demand_run)
    )
    assert tight["options"]
    assert all(o["metrics"]["operating_cost_year"] <= limit for o in tight["options"])


def test_cost_weight_alone_prefers_cheap_options(demand_run: DemandRun) -> None:
    w = {"time": 0, "transfers": 0, "coverage": 0, "cost": 1}
    _, cheap = run_line_design_job(settings(weights=w), Recorder(), loader(demand_run))
    w2 = {"time": 1, "transfers": 0, "coverage": 0, "cost": 0}
    _, fast = run_line_design_job(settings(weights=w2), Recorder(), loader(demand_run))
    assert (
        cheap["options"][0]["metrics"]["operating_cost_year"]
        <= fast["options"][0]["metrics"]["operating_cost_year"]
    )
    assert fast["options"][0]["metrics"]["journey_min"] <= cheap["options"][0]["metrics"]["journey_min"]


def test_stops_and_keeps_what_it_found(demand_run: DemandRun) -> None:
    rec = Recorder(stop_after=8)
    outcome, result = run_line_design_job(settings(), rec, loader(demand_run))
    assert outcome == "stopped"
    assert any(s.get("step") == "search" for s in rec.steps) or result == {}


def test_reports_its_steps(demand_run: DemandRun) -> None:
    rec = Recorder()
    run_line_design_job(settings(generations=2), rec, loader(demand_run))
    steps = [s["step"] for s in rec.steps]
    for s in ("demand run", "streets", "candidates", "walks", "reference", "search"):
        assert s in steps


def test_refuses_a_missing_or_unfinished_demand_run(demand_run: DemandRun) -> None:
    with pytest.raises(ValueError, match="no longer exists"):
        run_line_design_job(settings(demand_run_id="other"), Recorder(), loader(demand_run))
    unfinished = DemandRun(status="running", network="", lines="", values={}, od=None)
    with pytest.raises(ValueError, match="has not finished"):
        run_line_design_job(settings(), Recorder(), loader(unfinished))


def test_refuses_bad_settings() -> None:
    with pytest.raises(InputError, match="fleet limit"):
        Settings.of(settings(fleet_limit=None, cost_limit=None))
    with pytest.raises(InputError, match="not 'tram'"):
        Settings.of(settings(mode="tram"))
    with pytest.raises(InputError, match="headway"):
        Settings.of(settings(headways_min=[]))
    with pytest.raises(InputError, match="weights"):
        Settings.of(settings(weights={"time": 0, "transfers": 0, "coverage": 0, "cost": 0}))


def test_reads_every_period_of_the_day_in_the_bundle_order(demand_run: DemandRun) -> None:
    assert demand_run.od is not None
    ids = parse_bundle(demand_run.network, {}).zones.ids
    day = day_trips(demand_run.od, ids)
    back = day_trips(demand_run.od, ids[::-1])
    assert list(day) == ["am", "md", "pm", "ev", "nt"]
    for per, m in day.items():
        assert m.shape == (9, 9)
        assert np.allclose(back[per], m[::-1, ::-1])
    assert day["am"].sum() > 0 and day["md"].sum() > 0
    with pytest.raises(ValueError, match="zones"):
        day_trips(demand_run.od, ids[:-1])


def test_places_stops_at_the_spacing_and_at_zones() -> None:
    from types import SimpleNamespace

    xy = np.array([[i * 100.0, 0.0] for i in range(21)])
    g: Any = SimpleNamespace(xy=xy)
    path = list(range(21))
    assert place_stops(path, g, 500.0, set()) == [0, 5, 10, 15, 20]
    with_zone = place_stops(path, g, 500.0, {7})
    assert 7 in with_zone and with_zone[0] == 0 and with_zone[-1] == 20


def test_best_options_skip_headway_only_variants() -> None:
    from types import SimpleNamespace

    def d(genes: dict[int, int], score: float) -> Any:
        return SimpleNamespace(genes=genes, score=score)

    ranked = [d({1: 0}, 0.1), d({1: 1}, 0.2), d({2: 0}, 0.3), d({}, 0.4)]
    assert [o.genes for o in best_options(ranked, 5)] == [{1: 0}, {2: 0}]


def test_off_peak_periods_use_the_off_peak_headway(demand_run: DemandRun) -> None:
    """A design scored on the middle of the day only takes longer journeys than on the morning peak only."""
    from mobsim_worker.jobs.demand import street_tiles
    from mobsim_worker.linedesign.design import Settings, evaluate, prepare

    assert demand_run.od is not None
    bundle = (
        parse_bundle(demand_run.lines, demand_run.values, street_tiles(demand_run.network))
        if demand_run.lines
        else parse_bundle(demand_run.network, demand_run.values)
    )
    day = day_trips(demand_run.od, bundle.zones.ids)
    s = Settings.of(settings())
    am = prepare(bundle, {"am": day["am"]}, s, Recorder())
    md = prepare(bundle, {"md": day["am"]}, s, Recorder())
    assert am is not None and md is not None
    genes = {0: 0}
    t_am = evaluate(am, genes)
    t_md = evaluate(md, genes)
    assert t_md.journey_min >= t_am.journey_min
    assert t_md.operating_cost == t_am.operating_cost
