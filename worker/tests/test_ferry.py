from typing import Any

from mobsim_worker.jobs.ferry import run_ferries, run_line

HOUR = 3600.0


def line(**over: Any) -> dict[str, Any]:
    """Three piers, 20 and 25 min apart, every 30 min, 5 min turnaround: 4 vessels with 13 min slack."""
    return {
        "id": "ferry",
        "name": "F1",
        "color": "#0e7490",
        "headway_s": 1800,
        "layover_s": 600,
        "turn_s": 300,
        "stops": [{"name": "A", "pier": 0}, {"name": "B", "pier": 1}, {"name": "C", "pier": 2}],
        "piers": [{"name": "A", "berths": 1}, {"name": "B", "berths": 1}, {"name": "C", "berths": 1}],
        "directions": [
            [
                {"stop": 0, "run_s": 0, "dwell_s": 0},
                {"stop": 1, "run_s": 1200, "dwell_s": 120},
                {"stop": 2, "run_s": 1500, "dwell_s": 0},
            ],
            [
                {"stop": 2, "run_s": 0, "dwell_s": 0},
                {"stop": 1, "run_s": 1500, "dwell_s": 120},
                {"stop": 0, "run_s": 1200, "dwell_s": 0},
            ],
        ],
    } | over


ON_TIME = {"delayed_share": 0.0}


def test_on_time_vessels_and_trips_follow_the_timetable() -> None:
    r = run_line(line(), ON_TIME, 7 * HOUR, 9 * HOUR)
    assert r["vessels"] == 4  # (2 x 47 min + 10 min) / 30 min, rounded up
    assert r["cycle_s"] == 4 * 1800
    assert r["trips"] == 8  # 2 an hour each way over 2 hours
    assert r["departures"] == 8 * 2 * r["runs"]  # each trip leaves its first pier and B
    assert r["punctuality"] == 1.0
    assert r["mean_delay_s"] == 0.0
    assert r["holds"] == 0
    assert r["recovers"]


def test_late_starts_are_soaked_up_by_the_layover() -> None:
    r = run_line(line(), {"delayed_share": 0.5, "primary_delay_mean_s": 120}, 7 * HOUR, 9 * HOUR)
    assert 0 < r["mean_delay_s"] < 120
    assert r["punctuality"] < 1.0
    assert r["recovers"]
    assert r["residual_delay_s"] == 0.0


def test_a_pier_with_too_few_berths_holds_vessels() -> None:
    # Every 5 min with a 5 min turnaround and one berth at the ends: a late vessel finds its berth taken.
    tight = line(headway_s=300)
    one = run_line(tight, {"delayed_share": 0.5}, 7 * HOUR, 9 * HOUR)
    assert one["holds"] > 0 and one["held_s"] > 0
    assert any(b["holds"] > 0 for b in one["berths"])
    roomy = tight | {"piers": [{"name": p, "berths": 3} for p in "ABC"]}
    two = run_line(roomy, {"delayed_share": 0.5}, 7 * HOUR, 9 * HOUR)
    assert two["holds"] < one["holds"]


def test_the_same_seed_gives_the_same_figures() -> None:
    p = {"delayed_share": 0.4, "seed": 7}
    assert run_ferries([line()], p, 7 * HOUR, 9 * HOUR) == run_ferries([line()], p, 7 * HOUR, 9 * HOUR)


def test_delays_longer_than_the_slack_die_out_given_time_after_the_period() -> None:
    p = {"delayed_share": 1.0, "primary_delay_mean_s": 900, "primary_delay_max_s": 1800}
    assert not run_line(line(), p, 7 * HOUR, 9 * HOUR)["recovers"]
    r = run_line(
        line(),
        p | {"recovery_s": 8 * HOUR},
        7 * HOUR,
        9 * HOUR,
    )
    assert r["punctuality"] < 0.5
    assert r["recovers"]


def test_without_slack_delays_do_not_die_out() -> None:
    # 4 vessels and no slack: a turnaround as long as the whole layover leaves nothing to catch up with.
    r = run_line(
        line(layover_s=1560, turn_s=780),
        {
            "delayed_share": 1.0,
            "primary_delay_mean_s": 600,
            "primary_delay_max_s": 900,
            "recovery_s": 2 * HOUR,
        },
        7 * HOUR,
        9 * HOUR,
    )
    assert r["vessels"] == 4 and r["cycle_s"] == 7200
    assert not r["recovers"]
