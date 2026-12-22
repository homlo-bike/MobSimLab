"""The stops' dwells the worker works out from a simulation's riders (jobs/dwells.py)."""

import json
from typing import Any

from mobsim_worker.jobs.dwells import line_dwells, norm, plan_dwells, with_stop_dwells

LINE: dict[str, Any] = {
    "id": "M1",
    "sequences": [["A", "B", "C", "D"], ["D", "C", "B", "A"]],
    "loop": False,
    "boardings": {"A": 30000, "B": 8000, "C": 12000, "D": 25000},
    "own": [],
    "lines_at": {"A": 1, "B": 1, "C": 2, "D": 1},
    "train_length_m": 60,
    "usual_s": 20,
    "model": {"door_s": 5, "board_s": 1.5, "alight_s": 1.2, "channels_per_100m": 8, "peaking": 1.3},
    "first_s": 5 * 3600,
    "last_s": 24 * 3600,
    "peak_headway_s": 300,
    "offpeak_headway_s": 600,
}
SHARES = {"peak_hour": 0.1, "peak_direction": 0.6}
DAY = {"first_s": 5 * 3600, "last_s": 24 * 3600, "peaks": [[7 * 3600, 9 * 3600], [16 * 3600, 19 * 3600]]}
PLAN = {"window": {"from_s": 6.5 * 3600, "to_s": 9 * 3600}, "shares": SHARES, "day": DAY, "lines": [LINE]}


def test_the_dwells_are_the_pages() -> None:
    # The same line through apps/web/src/features/capacity/dwells.ts `stopDwells` gives [122, 39, 53, 81].
    window = (6.5 * 3600, 9 * 3600)
    assert line_dwells(LINE, LINE["boardings"], window, SHARES, DAY) == [122, 39, 53, 81]


def test_the_demand_models_boardings_replace_the_estimate_but_not_the_planners_own() -> None:
    result = {
        "transit": {
            "stops": {
                "s1": {"name": "A", "boardings": 3000},
                "s2": {"name": "Bé  ", "boardings": 800},
                "s3": {"name": "C", "boardings": 2400},
            }
        }
    }
    quiet = plan_dwells({**PLAN, "lines": [{**LINE, "own": ["D"]}]}, result)
    # Far fewer riders than the estimate: shorter dwells; D keeps the planner's own 25,000.
    riders = {"A": 3000, "B": 8000, "C": 1200, "D": 25000}  # "Bé" is not B; C is shared by two lines
    by_hand = line_dwells(LINE, riders, (6.5 * 3600, 9 * 3600), SHARES, DAY)
    assert norm("Bé  ") == "be"
    assert quiet["M1"] == by_hand
    assert quiet["M1"] != [122, 39, 53, 81]


def test_the_dwells_go_into_the_service_lines() -> None:
    lines = json.dumps({"service_lines": [{"id": "M1", "stop_dwells_s": [30, None]}, {"id": "M2"}]})
    out = json.loads(with_stop_dwells(lines, {"M1": [None, 40.0], "M2": [None, None]}))
    assert out["service_lines"][0]["stop_dwells_s"] == [None, 40.0]
    assert "stop_dwells_s" not in out["service_lines"][1]
    assert with_stop_dwells(lines, {}) == lines
    # Fewer riders than the page's estimate: the page's longer dwells go.
    quiet = json.loads(with_stop_dwells(lines, {"M1": [None, None]}))
    assert "stop_dwells_s" not in quiet["service_lines"][0]
    few = {"transit": {"stops": {f"s{n}": {"name": n, "boardings": 1} for n in "ABCD"}}}
    assert plan_dwells(PLAN, few) == {"M1": [None, None, None, None]}
