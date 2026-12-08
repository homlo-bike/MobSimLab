"""Corridor signal plans in the road run (#282): the programs built for a plan, and the paths along it."""

from __future__ import annotations

from typing import Any

import pytest

from mobsim_worker.jobs.road.corridor import Paths, _along, main_windows, program, stages

# A light of four links: 0 and 1 on the corridor street, 2 and 3 on the cross street.
MAIN = [True, True, False, False]
PHASES = [(42.0, "GGrr"), (3.0, "yyrr"), (42.0, "rrGG"), (3.0, "rryy")]


def test_phases_are_sorted_into_the_corridor_street_the_cross_streets_and_between() -> None:
    assert stages(["GGrr", "yyrr", "rrGG", "rryy", "rrrr", "GgGr"], MAIN) == [
        "main",
        "between",
        "cross",
        "between",
        "between",
        "main",
    ]


def test_the_program_takes_the_plans_greens_keeps_the_yellows_and_lasts_the_cycle() -> None:
    built = program(PHASES, MAIN, 40.0, 24.0, 70.0)
    assert built is not None
    assert [s for _, s in built] == ["GGrr", "yyrr", "rrGG", "rryy"]
    assert built[1][0] == 3.0 and built[3][0] == 3.0
    assert sum(d for d, _ in built) == pytest.approx(70.0)
    # 64 s of green for 40 + 24 asked: exact, in that proportion.
    assert built[0][0] == pytest.approx(40.0) and built[2][0] == pytest.approx(24.0)
    assert main_windows(built, MAIN) == [(0.0, 40.0)]


def test_the_program_starts_with_the_corridor_streets_green_and_fits_a_longer_cycle() -> None:
    turned = PHASES[2:] + PHASES[:2]
    built = program(turned, MAIN, 30.0, 30.0, 90.0)
    assert built is not None
    assert built[0][1] == "GGrr"
    assert sum(d for d, _ in built) == pytest.approx(90.0)
    assert built[0][0] == pytest.approx(42.0) and built[2][0] == pytest.approx(42.0)


def test_a_light_without_a_stage_for_each_street_keeps_its_program() -> None:
    assert program([(30.0, "GGGG"), (3.0, "yyyy")], MAIN, 30, 30, 70) is None


def test_a_vehicle_is_placed_along_the_corridor_only_near_it() -> None:
    pts = [(0.0, 0.0), (100.0, 0.0), (100.0, 200.0)]
    at = [0.0, 100.0, 300.0]
    assert _along(pts, at, (50.0, 10.0)) == pytest.approx(50.0)
    assert _along(pts, at, (110.0, 150.0)) == pytest.approx(250.0)
    assert _along(pts, at, (50.0, 60.0)) is None


class _Sumo:
    """Just enough of libsumo for the paths: one vehicle driving east along the corridor, then back."""

    def __init__(self) -> None:
        self.t = 0.0
        self.simulation = self
        self.vehicle = self

    def getDepartedIDList(self) -> list[str]:  # noqa: N802
        return ["v"] if self.t == 0 else []

    def getArrivedIDList(self) -> list[str]:  # noqa: N802
        return []

    def getPosition(self, vid: str) -> tuple[float, float]:  # noqa: N802
        x = 10 * self.t if self.t <= 20 else (200 - 10 * (self.t - 100) if self.t >= 100 else 1000)
        return (x, 0.0)


def test_paths_split_into_passes_with_their_direction() -> None:
    from mobsim_worker.jobs.road.corridor import Corridor, Timing  # noqa: PLC0415

    def timing(x: float) -> Timing:
        return Timing("t", "n", "J", (0, 0), (x, 0), frozenset(), 30, 30, 0)

    c = Corridor("C", 70, 0.5, [timing(0), timing(200)])
    paths = Paths([c], {"v": 3}, 0)
    sumo: Any = _Sumo()
    for k in range(0, 121):
        sumo.t = float(k)
        paths.step(sumo, sumo.t, 1.0)
    got = paths.of(0)
    assert [(p["line"], p["dir"]) for p in got] == [(3, "a"), (3, "b")]
    assert got[0]["points"][0] == [0.0, 0.0] and got[0]["points"][-1][1] == 200.0
