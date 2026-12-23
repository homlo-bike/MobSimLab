"""Transit signal priority (#283): the controller against a stand-in for libsumo's traffic lights."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

from mobsim_worker.jobs.road.priority import (
    LineRule,
    Override,
    Priority,
    PriorityValues,
    line_rule,
    summary,
)
from mobsim_worker.jobs.road.service import LinePlan, PlannedStop, TransitVehicle

# Four phases: the bus's street green (link 0), its yellow, the cross street green (link 1), its yellow.
PHASES = [("Gr", 30.0), ("yr", 3.0), ("rG", 30.0), ("ry", 3.0)]


class Light:
    def __init__(self) -> None:
        self.phase = 0
        self.start = 0.0
        self.dur = PHASES[0][1]
        self.override: str | None = None
        self.program = "0"
        self.calls: list[tuple[str, Any]] = []


class FakeSumo:
    """Just what the controller asks of libsumo: one light ``J`` and the vehicles' next light."""

    def __init__(self) -> None:
        self.t = 0.0
        self.light = Light()
        self.next: dict[str, tuple[str, int, float, str]] = {}
        self.departed: list[str] = []
        self.past: dict[str, list[Any]] = {}
        lt = self.light
        fake = self

        class TL:
            @staticmethod
            def getProgram(tl: str) -> str:
                return lt.program

            @staticmethod
            def getAllProgramLogics(tl: str) -> list[Any]:
                return [
                    SimpleNamespace(
                        programID="0", phases=[SimpleNamespace(state=s, duration=d) for s, d in PHASES]
                    )
                ]

            @staticmethod
            def getPhase(tl: str) -> int:
                return lt.phase

            @staticmethod
            def getRedYellowGreenState(tl: str) -> str:
                return lt.override or PHASES[lt.phase][0]

            @staticmethod
            def getNextSwitch(tl: str) -> float:
                return lt.start + lt.dur

            @staticmethod
            def getSpentDuration(tl: str) -> float:
                return fake.t - lt.start

            @staticmethod
            def setPhaseDuration(tl: str, d: float) -> None:
                lt.calls.append(("duration", d))
                lt.dur = fake.t - lt.start + d

            @staticmethod
            def setRedYellowGreenState(tl: str, s: str) -> None:
                lt.calls.append(("state", s))
                lt.override = s

            @staticmethod
            def setProgram(tl: str, p: str) -> None:
                lt.calls.append(("program", p))
                lt.override = None

            @staticmethod
            def setPhase(tl: str, i: int) -> None:
                lt.calls.append(("phase", i))
                lt.phase, lt.start, lt.dur = i, fake.t, PHASES[i][1]

        class Veh:
            @staticmethod
            def getNextTLS(vid: str) -> list[tuple[str, int, float, str]]:
                return [fake.next[vid]] if vid in fake.next else []

            @staticmethod
            def getSpeed(vid: str) -> float:
                return 10.0

            @staticmethod
            def getStops(vid: str, n: int) -> list[Any]:
                return fake.past.get(vid, [])

        class Sim:
            @staticmethod
            def getDepartedIDList() -> list[str]:
                d, fake.departed = fake.departed, []
                return d

            @staticmethod
            def getArrivedIDList() -> list[str]:
                return []

        self.trafficlight, self.vehicle, self.simulation = TL, Veh, Sim

    def at(self, t: float) -> None:
        self.t = t


def plan(index: int = 0) -> LinePlan:
    stop = PlannedStop(
        trip=0, point=1, name="B", kind="stop", planned_dep=100.0, first=False, lane="e_0", pos=5
    )
    v = TransitVehicle(
        id=f"L{index}v0",
        line=index,
        number=0,
        depart=0.0,
        trips=[0.0],
        stops=[stop],
        route=["e"],
        depart_lane="e_0",
        depart_pos=0.0,
        arrival_pos=None,
        slot_out=None,
        slot_in=None,
        depot=None,
    )
    return LinePlan(
        index=index, name="7", mode="bus", color="#000", energy="diesel", cycle_s=900.0, vehicles=[v]
    )


def controller(
    actions: set[str], late_only: bool = False, overrides: dict[str, Override] | None = None
) -> tuple[Priority, FakeSumo]:
    p = Priority([plan()], {0: LineRule(frozenset(actions), late_only)}, overrides or {}, PriorityValues())
    s = FakeSumo()
    s.departed = ["L0v0"]
    return p, s


def test_a_line_asks_for_the_actions_it_lists_for_every_vehicle_or_only_late_ones() -> None:
    assert line_rule({"signal_priority": {"actions": ["extend", "x"], "when": "late"}}) == LineRule(
        frozenset({"extend"}), True
    )
    assert line_rule({"signal_priority": {"actions": []}}) is None
    assert line_rule({}) is None


def test_a_green_is_stretched_for_a_vehicle_that_would_miss_it_but_never_beyond_the_limit() -> None:
    p, s = controller({"extend"})
    s.at(25.0)
    s.next["L0v0"] = ("J", 0, 90.0, "G")  # 9 s away, the green turns in 5 s
    p.step(s, 25.0, 0.5)
    assert s.light.dur == 30.0 + 6.0  # 9 + 2 − 5
    assert p.lights["J"].stats.extended == 1 and p.lights["J"].stats.extended_s == 6.0
    s.next["L0v0"] = ("J", 0, 95.0, "G")  # not yet past: asks again, still within 15 s in all
    s.at(30.0)
    p.step(s, 30.0, 0.5)
    assert p.lights["J"].stats.extended_s <= 15.0
    assert p.lights["J"].stats.calls == 1


def test_a_red_is_cut_short_after_the_cross_streets_minimum_green_when_the_vehicles_green_comes_next() -> (
    None
):
    p, s = controller({"early"})
    s.light.phase, s.light.start, s.light.dur = 2, 40.0, 30.0
    s.at(50.0)  # 10 s of cross green, 20 s left
    s.next["L0v0"] = ("J", 0, 80.0, "r")
    p.step(s, 50.0, 0.5)
    assert ("duration", 0.0) in s.light.calls
    assert p.lights["J"].stats.early == 1


def test_a_phase_is_inserted_with_yellow_on_both_sides_and_the_cycle_resumes_where_it_was() -> None:
    p, s = controller({"insert"})
    s.light.phase, s.light.start, s.light.dur = 2, 40.0, 30.0
    s.at(50.0)
    s.next["L0v0"] = ("J", 0, 80.0, "r")
    p.step(s, 50.0, 0.5)
    assert s.light.override == "ry"  # the cross street turns yellow first
    s.next.clear()
    for t in (53.0, 61.0, 64.0):
        s.at(t)
        p.step(s, t, 0.5)
    states = [c[1] for c in s.light.calls if c[0] == "state"]
    assert states == ["ry", "Gr", "yr"]
    assert ("program", "0") in s.light.calls and ("phase", 2) in s.light.calls
    assert ("duration", 20.0) in s.light.calls  # the 20 s the cross street had left
    assert p.lights["J"].stats.inserted == 1


def test_only_late_vehicles_call_when_the_line_says_so() -> None:
    p, s = controller({"extend"}, late_only=True)
    s.at(25.0)
    s.next["L0v0"] = ("J", 0, 90.0, "G")
    s.past["L0v0"] = [SimpleNamespace(tripId="0:0:1", depart=130.0)]  # 30 s late
    p.step(s, 25.0, 0.5)
    assert "J" not in p.lights or p.lights["J"].stats.calls == 0
    s.past["L0v0"] = [SimpleNamespace(tripId="0:0:1", depart=300.0)]  # 200 s late
    p.step(s, 25.5, 0.5)
    assert p.lights["J"].stats.calls == 1


def test_a_junction_turns_priority_off_or_hears_vehicles_from_its_own_distance() -> None:
    p, s = controller({"extend"}, overrides={"J": Override(off=True)})
    s.at(25.0)
    s.next["L0v0"] = ("J", 0, 50.0, "G")
    p.step(s, 25.0, 0.5)
    assert not p.lights
    p, s = controller({"extend"}, overrides={"J": Override(detect_m=40.0)})
    s.at(25.0)
    s.next["L0v0"] = ("J", 0, 50.0, "G")
    p.step(s, 25.0, 0.5)
    assert not p.lights
    s.next["L0v0"] = ("J", 0, 35.0, "G")
    p.step(s, 25.5, 0.5)
    assert p.lights["J"].stats.calls == 1


def test_the_results_put_each_line_and_light_with_and_without_priority() -> None:
    lines = [{"index": 0, "name": "7", "run_cycle_s": 900.0, "lost_signals_s": 20.0, "punctuality": 0.9}]
    without = [{"index": 0, "name": "7", "run_cycle_s": 960.0, "lost_signals_s": 70.0, "punctuality": 0.8}]
    out = summary({0: LineRule(frozenset({"extend"}), False)}, lines, without, None, None, {}, None)
    row = out["lines"][0]
    assert row["run_cycle_s"] == 900.0 and row["without_run_cycle_s"] == 960.0
    assert row["when"] == "always"
    assert out["junctions"] == []


def test_every_tram_in_the_streets_calls_unless_the_junction_is_off() -> None:
    # No street line asks for priority; the trams do.
    p = Priority([plan()], {}, {}, PriorityValues(), trams=True)
    assert p.on and not p.for_lines
    s = FakeSumo()
    s.departed = ["tram:4:0", "L0v0"]
    s.at(25.0)
    s.next["tram:4:0"] = ("J", 0, 90.0, "G")
    s.next["L0v0"] = ("J", 0, 90.0, "G")  # A bus of a line without priority does not call.
    p.step(s, 25.0, 0.5)
    # Kept apart from the lines' counts, which the lines' results compare with and without priority.
    assert p.lights["J"].tram_stats.calls == 1 and p.lights["J"].tram_stats.extended == 1
    assert p.stats() == {} and set(p.tram_stats()) == {"J"}
    # A tram taken out of the run (the railway took it back) is forgotten.

    class Gone(Exception):
        pass

    def gone(vid: str) -> list[Any]:
        raise Gone(vid)

    s.TraCIException = Gone  # type: ignore[attr-defined]
    s.vehicle = SimpleNamespace(getNextTLS=gone)
    p.step(s, 25.5, 0.5)
    assert not p.active and "tram:4:0" not in p.rules
    # A junction set to off refuses the trams too.
    p = Priority([plan()], {}, {"J": Override(off=True)}, PriorityValues(), trams=True)
    s = FakeSumo()
    s.departed = ["tram:4:0"]
    s.at(25.0)
    s.next["tram:4:0"] = ("J", 0, 50.0, "G")
    p.step(s, 25.0, 0.5)
    assert not p.lights
    # Without the trams, a run whose lines ask for nothing has no priority.
    assert not Priority([plan()], {}, {}, PriorityValues()).on
