"""Transit signal priority in the road run (#283): traffic lights that favour the street line vehicles.

Each street line can ask for priority at the traffic lights on its route, for every vehicle or only for those
running late; a junction can turn it off or set its own actions and detection distance (``Override``).
A vehicle calls when it comes within the detection distance of its next light; the light answers with one of
the actions its line or junction allows (TCRP Report 118, chapter 7):

- **Green extension.** The vehicle's movement is green but would turn before it gets there: the green is
  stretched, by at most ``max_extension_s`` each time it is green.
- **Early green.** The movement is red: the green of the other movements is cut short, but each keeps at least
  ``min_green_s``, so the vehicle's green comes sooner. Used when its green is the next one in the cycle (or
  when phase insertion is not allowed).
- **Phase insertion.** The movement is red and its green is further away: the other movements turn yellow
  (``yellow_s``), the vehicle's green phase is inserted for ``insert_green_s``, then the yellow again and the
  interrupted phase resumes with the time it had left. At most once per cycle at each light, so the cross
  traffic is not starved.

The railway's trams in the streets (``trams``) call at every light on their way, with every action, unless
the junction is off or sets its own.

A vehicle late by ``late_s`` or more counts as late (its last stop's departure against the plan). The
controller counts per light the calls and what it gave, for the results.
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from mobsim_worker.jobs.road.crossings import is_crossing_light
from mobsim_worker.jobs.road.service import LinePlan
from mobsim_worker.jobs.road.sim import TRAM_PREFIX

ACTIONS = ("extend", "early", "insert")


@dataclass(frozen=True)
class PriorityValues:
    """The project's values (``tsp.*`` in the assumption library)."""

    detect_m: float = 100.0
    max_extension_s: float = 15.0
    min_green_s: float = 7.0
    insert_green_s: float = 8.0
    yellow_s: float = 3.0
    late_s: float = 120.0

    @classmethod
    def of(cls, v: Mapping[str, Any] | None) -> PriorityValues:
        """The values the scenario gives, else the defaults."""
        d = cls()
        if not isinstance(v, Mapping):
            return d

        def num(k: str, default: float) -> float:
            x = v.get(k)
            return float(x) if isinstance(x, int | float) and math.isfinite(x) and x > 0 else default

        return cls(**{k: num(k, getattr(d, k)) for k in d.__dataclass_fields__})


@dataclass(frozen=True)
class Rule:
    """What a light does for a vehicle: the actions it may take, from how far it hears the vehicle."""

    actions: frozenset[str]
    detect_m: float


@dataclass(frozen=True)
class LineRule:
    """A line's priority: its actions, and whether only late vehicles call."""

    actions: frozenset[str]
    late_only: bool


#: The trams' priority: every tram, every action (the junction's own setting still applies).
TRAM_RULE = LineRule(frozenset(ACTIONS), late_only=False)


def line_rule(line: Mapping[str, Any]) -> LineRule | None:
    """The priority a scenario line asks for (``signal_priority``), or None without it."""
    p = line.get("signal_priority")
    if not isinstance(p, Mapping):
        return None
    actions = frozenset(a for a in p.get("actions", ACTIONS) if a in ACTIONS)
    if not actions:
        return None
    return LineRule(actions, p.get("when") == "late")


@dataclass
class Override:
    """A junction's own priority: off, or its own actions and detection distance (None: as the line)."""

    off: bool = False
    actions: frozenset[str] | None = None
    detect_m: float | None = None


@dataclass
class LightStats:
    """What a light did for the street line vehicles."""

    calls: int = 0
    extended: int = 0
    extended_s: float = 0.0
    early: int = 0
    inserted: int = 0


@dataclass
class _Light:
    program: str
    states: list[str]
    cycle_s: float
    phase: int = -1
    #: Seconds of extension given in this green, and whether this phase was cut short already.
    extended_s: float = 0.0
    cut: bool = False
    #: Phase insertion under way: the states left to show, each until a time, then the phase to resume.
    segments: list[tuple[str, float]] = field(default_factory=list)
    resume: tuple[int, float] | None = None
    last_insert: float = -math.inf
    stats: LightStats = field(default_factory=LightStats)
    #: What it did for the railway's trams, kept apart: the lines' results compare only the lines' priority.
    tram_stats: LightStats = field(default_factory=LightStats)


def _green(c: str) -> bool:
    return c in "Gg"


class Priority:
    """The priority controller: called after each SUMO step (``sim.run_sumo``'s ``each_step``)."""

    def __init__(
        self,
        plans: Sequence[LinePlan],
        rules: Mapping[int, LineRule],
        overrides: Mapping[str, Override],
        values: PriorityValues,
        trams: bool = False,
    ) -> None:
        """Watch the vehicles of lines with a rule (by line index); ``overrides`` by traffic light id.

        ``trams``: the railway's trams in the streets call too.
        """
        self.values = values
        self.trams = trams
        self.overrides = overrides
        self.rules: dict[str, LineRule] = {}
        #: Planned departure of each stop by the SUMO stop's trip id, per vehicle (for lateness).
        self.planned: dict[str, dict[str, float]] = {}
        for pl in plans:
            rule = rules.get(pl.index)
            if rule is None:
                continue
            for v in pl.vehicles:
                self.rules[v.id] = rule
                self.planned[v.id] = {
                    f"{v.line}:{s.trip}:{'end' if s.kind == 'last' else s.point}": s.planned_dep
                    for s in v.stops
                }
        #: Whether any street line asks for priority (the trams aside).
        self.for_lines = bool(self.rules)
        self.lights: dict[str, _Light] = {}
        self.active: dict[str, None] = {}  # In the order they entered (a set would follow the hash seed).
        #: The light each vehicle is calling now, so it counts once each time it comes to a light.
        self._calling: dict[str, str] = {}

    @property
    def on(self) -> bool:
        """True when any line asks for priority, or the trams do."""
        return bool(self.rules) or self.trams

    def stats(self) -> dict[str, LightStats]:
        """What each light did, by traffic light id (only lights that were called)."""
        return {tl: lt.stats for tl, lt in self.lights.items() if lt.stats.calls}

    def tram_stats(self) -> dict[str, LightStats]:
        """What each light did for the railway's trams, by traffic light id (only lights they called)."""
        return {tl: lt.tram_stats for tl, lt in self.lights.items() if lt.tram_stats.calls}

    def _light(self, libsumo: Any, tl: str) -> _Light:
        lt = self.lights.get(tl)
        if lt is None:
            program = str(libsumo.trafficlight.getProgram(tl))
            logic = next(
                (lg for lg in libsumo.trafficlight.getAllProgramLogics(tl) if lg.programID == program),
                libsumo.trafficlight.getAllProgramLogics(tl)[0],
            )
            states = [str(p.state) for p in logic.phases]
            lt = _Light(program, states, sum(float(p.duration) for p in logic.phases))
            self.lights[tl] = lt
        return lt

    def _late(self, libsumo: Any, vid: str) -> float:
        """How late the vehicle left its last stop, s (0 before its first)."""
        try:
            past = libsumo.vehicle.getStops(vid, -1)
        except Exception:  # noqa: BLE001 (SUMO versions without past stops)
            return 0.0
        if not past:
            return 0.0
        sd = past[-1]
        planned = self.planned.get(vid, {}).get(str(sd.tripId))
        dep = float(sd.depart)
        return dep - planned if planned is not None and dep >= 0 else 0.0

    def _rule(self, tl: str, line: LineRule) -> Rule | None:
        if is_crossing_light(tl):
            return None  # A level crossing: the trains drive it (``crossings``).
        o = self.overrides.get(tl)
        if o is not None and o.off:
            return None
        actions = o.actions if o is not None and o.actions is not None else line.actions
        detect = o.detect_m if o is not None and o.detect_m is not None else self.values.detect_m
        return Rule(actions, detect) if actions else None

    def step(self, libsumo: Any, t: float, step_s: float) -> None:
        """Advance insertions, then hear the vehicles near their next light and answer them."""
        for vid in libsumo.simulation.getDepartedIDList():
            if self.trams and str(vid).startswith(TRAM_PREFIX):
                self.rules[vid] = TRAM_RULE
            if vid in self.rules:
                self.active[vid] = None
        for vid in libsumo.simulation.getArrivedIDList():
            self.active.pop(vid, None)
            self._calling.pop(vid, None)
            if str(vid).startswith(TRAM_PREFIX):
                self.rules.pop(vid, None)
        for tl, lt in self.lights.items():
            if lt.segments or lt.resume is not None:
                self._advance(libsumo, tl, lt, t)
        for vid in list(self.active):
            try:
                nxt = libsumo.vehicle.getNextTLS(vid)
            except libsumo.TraCIException:
                # Taken out of the run (a tram the railway took back): removed vehicles never arrive.
                self.active.pop(vid, None)
                self._calling.pop(vid, None)
                self.rules.pop(vid, None)
                continue
            if not nxt:
                continue
            tl, link, dist, _ = nxt[0]
            tl = str(tl)
            line = self.rules[vid]
            rule = self._rule(tl, line)
            if rule is None or dist > rule.detect_m:
                if self._calling.get(vid) == tl:
                    del self._calling[vid]
                continue
            if line.late_only and self._late(libsumo, vid) < self.values.late_s:
                continue
            lt = self._light(libsumo, tl)
            stats = lt.tram_stats if str(vid).startswith(TRAM_PREFIX) else lt.stats
            if self._calling.get(vid) != tl:
                self._calling[vid] = tl
                stats.calls += 1
            speed = max(2.0, float(libsumo.vehicle.getSpeed(vid)))
            self._answer(libsumo, tl, lt, int(link), float(dist) / speed, rule.actions, t, stats)

    def _answer(
        self,
        libsumo: Any,
        tl: str,
        lt: _Light,
        link: int,
        eta: float,
        actions: Iterable[str],
        t: float,
        stats: LightStats,
    ) -> None:
        if lt.segments or lt.resume is not None:
            return
        actions = frozenset(actions)
        phase = int(libsumo.trafficlight.getPhase(tl))
        if phase != lt.phase:
            lt.phase, lt.extended_s, lt.cut = phase, 0.0, False
        state = str(libsumo.trafficlight.getRedYellowGreenState(tl))
        if link >= len(state):
            return
        left = float(libsumo.trafficlight.getNextSwitch(tl)) - t
        if _green(state[link]):
            need = eta + 2.0 - left
            room = self.values.max_extension_s - lt.extended_s
            if "extend" in actions and need > 0.1 and room > 0.1:
                add = min(need, room)
                libsumo.trafficlight.setPhaseDuration(tl, left + add)
                if lt.extended_s == 0.0:
                    stats.extended += 1
                lt.extended_s += add
                stats.extended_s += add
            return
        if state[link] in "yY" or not any(_green(c) for c in state):
            return
        if phase >= len(lt.states):
            return
        n = len(lt.states)
        k = next(
            (
                i % n
                for i in range(phase + 1, phase + n + 1)
                if link < len(lt.states[i % n]) and _green(lt.states[i % n][link])
            ),
            None,
        )
        if k is None:
            return
        between = [lt.states[i % n] for i in range(phase + 1, phase + 1 + (k - phase - 1) % n)]
        next_green = all(not any(_green(c) for c in s) or "y" in s for s in between)
        if "early" in actions and (next_green or "insert" not in actions):
            if not lt.cut and "y" not in state:
                spent = float(libsumo.trafficlight.getSpentDuration(tl))
                keep = max(0.0, self.values.min_green_s - spent)
                if keep < left - 0.5:
                    libsumo.trafficlight.setPhaseDuration(tl, keep)
                    lt.cut = True
                    stats.early += 1
            return
        if "insert" in actions and t - lt.last_insert >= lt.cycle_s and "y" not in state:
            spent = float(libsumo.trafficlight.getSpentDuration(tl))
            if spent < self.values.min_green_s:
                return
            target = lt.states[k]
            yellow = "".join("y" if _green(c) and not _green(target[i]) else c for i, c in enumerate(state))
            back = "".join(
                "y" if _green(c) and not _green(state[i]) else (c if _green(c) else "r")
                for i, c in enumerate(target)
            )
            y = self.values.yellow_s
            lt.segments = [(yellow, t + y), (target, t + y + self.values.insert_green_s)]
            lt.segments.append((back, t + 2 * y + self.values.insert_green_s))
            lt.resume = (phase, max(1.0, left))
            lt.last_insert = t
            stats.inserted += 1
            libsumo.trafficlight.setRedYellowGreenState(tl, yellow)

    def _advance(self, libsumo: Any, tl: str, lt: _Light, t: float) -> None:
        while lt.segments and t >= lt.segments[0][1]:
            lt.segments.pop(0)
            if lt.segments:
                libsumo.trafficlight.setRedYellowGreenState(tl, lt.segments[0][0])
        if not lt.segments and lt.resume is not None:
            phase, left = lt.resume
            lt.resume = None
            libsumo.trafficlight.setProgram(tl, lt.program)
            libsumo.trafficlight.setPhase(tl, phase)
            libsumo.trafficlight.setPhaseDuration(tl, left)
            lt.phase, lt.extended_s, lt.cut = phase, 0.0, True


def overrides_of(
    net: Any, setups: Iterable[Mapping[str, Any]], by_osm: Mapping[str, Any]
) -> dict[str, Override]:
    """The junction setups' priority (``signal_priority``) by the traffic light of their junction.

    ``by_osm``: the network's junctions by OSM node id.
    """
    out: dict[str, Override] = {}
    for js in setups:
        p = js.get("signal_priority")
        if not isinstance(p, Mapping):
            continue
        o = Override(
            off=p.get("mode") == "off",
            actions=frozenset(a for a in p.get("actions", []) if a in ACTIONS)
            if p.get("mode") == "own"
            else None,
            detect_m=float(p["detect_m"]) if isinstance(p.get("detect_m"), int | float) else None,
        )
        for osm_id in js.get("nodes", []):
            node = by_osm.get(str(osm_id))
            if node is None:
                continue
            for c in node.getConnections():
                tl = c.getTLSID()
                if tl:
                    out[str(tl)] = o
    return out


def _approach_delay(groups: Sequence[Mapping[str, Any]]) -> float:
    """An approach's delay per vehicle over its lane groups other than bus lanes, weighted by volume."""
    gs = [g for g in groups if not g.get("bus")]
    vol = sum(float(g["volume_pcph"]) for g in gs)
    if vol <= 0:
        return sum(float(g["delay_s"]) for g in gs) / len(gs) if gs else 0.0
    return sum(float(g["delay_s"]) * float(g["volume_pcph"]) for g in gs) / vol


def summary(
    rules: Mapping[int, LineRule],
    lines: Sequence[Mapping[str, Any]],
    without: Sequence[Mapping[str, Any]],
    report: Sequence[Mapping[str, Any]] | None,
    report_without: Sequence[Mapping[str, Any]] | None,
    stats: Mapping[str, LightStats],
    net: Any,
) -> dict[str, Any]:
    """The priority results: each line with and without priority, and each light that gave it.

    Inputs: the line rules by index; the line results of the run and of the same run without priority; the
    junction reports of both; what each light did; the network (to find a junction's lights).
    """
    base = {int(r["index"]): r for r in without}
    keys = ("run_cycle_s", "lost_signals_s", "punctuality", "mean_delay_s", "trips_run")
    out_lines = []
    for r in lines:
        i = int(r["index"])
        if i not in rules or r.get("problem") or i not in base:
            continue
        b = base[i]
        row: dict[str, Any] = {
            "index": i,
            "name": r["name"],
            "when": "late" if rules[i].late_only else "always",
        }
        for k in keys:
            row[k] = r.get(k)
            row[f"without_{k}"] = b.get(k)
        out_lines.append(row)
    before = {str(j["id"]): j for j in report_without or []}
    out_junctions = []
    for j in report or []:
        if j.get("kind") != "signal":
            continue
        try:
            node = net.net.getNode(str(j["id"]))
        except KeyError:
            continue
        tls = {str(c.getTLSID()) for c in node.getConnections() if c.getTLSID()}
        st = [stats[tl] for tl in tls if tl in stats]
        if not st:
            continue
        was = before.get(str(j["id"]))
        approaches = []
        for n, a in enumerate(j["approaches"]):
            ba = was["approaches"][n] if was and n < len(was["approaches"]) else None
            approaches.append(
                {
                    "street": a["street"],
                    "from_deg": a["from_deg"],
                    "delay_s": round(_approach_delay(a["groups"]), 1),
                    "without_delay_s": round(_approach_delay(ba["groups"]), 1) if ba else None,
                }
            )
        out_junctions.append(
            {
                "id": j["id"],
                "name": j["name"],
                "lonlat": j["lonlat"],
                "calls": sum(s.calls for s in st),
                "extended": sum(s.extended for s in st),
                "extended_s": round(sum(s.extended_s for s in st), 1),
                "early": sum(s.early for s in st),
                "inserted": sum(s.inserted for s in st),
                "delay_s": j["delay_s"],
                "without_delay_s": was["delay_s"] if was else None,
                "approaches": approaches,
            }
        )
    out_junctions.sort(key=lambda x: -x["calls"])
    return {"lines": out_lines, "junctions": out_junctions}
