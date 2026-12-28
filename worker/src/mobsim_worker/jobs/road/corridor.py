"""Corridor signal plans in the road run (#282): coordinated fixed-time lights along a corridor.

The GIS tab works out each corridor's plan (one common cycle from Webster's formula, the green splits of its
two stages, the corridor street and the cross streets, and the offsets of a green wave) and the scenario
carries it here. Each junction's own SUMO program keeps its phases, so the movements that must not run
together never do: its green phases are sorted into the corridor street's stage and the cross streets' stage
by which movements they give green, their durations are scaled to the plan's greens, the yellow and red phases
between them are kept, and the program is turned so the corridor street's green comes first. SUMO starts that
phase at the times that are the plan's offset modulo the cycle, so every light of the corridor keeps the same
clock.

While the run goes, ``Paths`` records the street line vehicles along each corridor, as distance from its first
junction over time, for the time-space diagram; ``summary`` compares the run with the plan with the same run
without it.
"""

from __future__ import annotations

import math
import xml.etree.ElementTree as ET
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from mobsim_worker.jobs.road.osm import way_of_edge

#: Program id of the corridor plans, beside SUMO's own ``0``.
PROGRAM = "corridor"
#: How far off the corridor's line a vehicle may be to count as on it, m.
ON_CORRIDOR_M = 25.0
#: Seconds between two points of a path.
PATH_EVERY_S = 2.0
#: Gap after which a vehicle's next point starts a new pass, s.
NEW_PASS_S = 30.0
#: Most passes kept per corridor for the diagram.
MAX_PASSES = 400


@dataclass
class Timing:
    """One junction of a corridor: its traffic light and its part of the plan."""

    tls: str
    node: str
    name: str
    lonlat: tuple[float, float]
    xy: tuple[float, float]
    main_ways: frozenset[int]
    main_green_s: float
    cross_green_s: float
    offset_s: float
    #: The program built for it, (duration, state) per phase, the corridor street's green first.
    phases: list[tuple[float, str]] = field(default_factory=list)
    #: When in the cycle the corridor street has green, from its offset, s: (start, end) pairs.
    windows: list[tuple[float, float]] = field(default_factory=list)


@dataclass
class Corridor:
    """A corridor of the scenario with the lights found for its junctions, in order."""

    name: str
    cycle_s: float
    weight_a: float
    junctions: list[Timing]

    def at_m(self) -> list[float]:
        """Distance of each junction from the first along the corridor's line, m."""
        out = [0.0]
        for a, b in zip(self.junctions, self.junctions[1:], strict=False):
            out.append(out[-1] + math.dist(a.xy, b.xy))
        return out


def _tls_of(node: Any) -> str | None:
    for c in node.getConnections():
        tl = c.getTLSID()
        if tl:
            return str(tl)
    return None


def corridors_of(net: Any, plan: Mapping[str, Any] | None, by_osm: Mapping[str, Any]) -> list[Corridor]:
    """The scenario's corridor plans (``signal_plan.corridors``) with the traffic light of each junction.

    ``net``: the ``RoadNet``. ``by_osm``: its junctions by OSM node id. Junctions without traffic lights in
    the network are left out; a corridor left with fewer than two is too.
    A light already in an earlier corridor keeps that corridor's plan.
    """
    out: list[Corridor] = []
    taken: set[str] = set()
    for c in (plan or {}).get("corridors", []) if isinstance(plan, Mapping) else []:
        cycle = float(c.get("cycle_s", 0))
        if not 10 <= cycle <= 300:
            continue
        timings: list[Timing] = []
        for j in c.get("junctions", []):
            node = next((by_osm[str(n)] for n in j.get("nodes", []) if str(n) in by_osm), None)
            tl = _tls_of(node) if node is not None else None
            if node is None or tl is None or tl in taken:
                continue
            taken.add(tl)
            x, y = node.getCoord()[:2]
            names = sorted(
                {str(e.getName() or "").strip() for e in (*node.getIncoming(), *node.getOutgoing())} - {""}
            )
            timings.append(
                Timing(
                    tls=tl,
                    node=str(node.getID()),
                    name=str(j.get("name") or " / ".join(names)),
                    lonlat=net.lonlat(x, y),
                    xy=(float(x), float(y)),
                    main_ways=frozenset(int(w) for w in j.get("main", [])),
                    main_green_s=float(j.get("main_green_s", 0)),
                    cross_green_s=float(j.get("cross_green_s", 0)),
                    offset_s=float(j.get("offset_s", 0)) % cycle,
                )
            )
        if len(timings) >= 2:
            out.append(Corridor(str(c.get("name", "")), cycle, float(c.get("weight_a", 0.5)), timings))
    return out


def stages(phases: Sequence[str], main_links: Sequence[bool]) -> list[str]:
    """Sort a program's phases: ``main`` and ``cross`` greens, ``between`` for the yellow and red ones.

    A phase giving green to more of the corridor street's movements than of the others is the corridor
    street's (a protected left turn off the corridor street included).
    """
    out: list[str] = []
    for st in phases:
        main = sum(1 for k, s in enumerate(st) if s in "Gg" and k < len(main_links) and main_links[k])
        cross = sum(1 for k, s in enumerate(st) if s in "Gg" and k < len(main_links) and not main_links[k])
        out.append("between" if main + cross == 0 else "main" if main >= cross else "cross")
    return out


def program(
    phases: Sequence[tuple[float, str]],
    main_links: Sequence[bool],
    main_green_s: float,
    cross_green_s: float,
    cycle_s: float,
) -> list[tuple[float, str]] | None:
    """A junction's program for the plan, or None when its phases have no stage of each street.

    The corridor street's green phases share ``main_green_s`` and the cross streets' ``cross_green_s`` in the
    proportions of the junction's own program; the yellow and red phases keep their time; the greens then take
    up what the cycle has over or short, so the program lasts exactly ``cycle_s``. The program starts with the
    corridor street's first green phase.
    """
    kinds = stages([s for _, s in phases], main_links)
    if "main" not in kinds or "cross" not in kinds:
        return None
    n = len(phases)
    # Start where the corridor street's green begins after something else.
    start = next(i for i in range(n) if kinds[i] == "main" and kinds[i - 1] != "main")
    order = [(start + k) % n for k in range(n)]
    between = sum(phases[i][0] for i in range(n) if kinds[i] == "between")
    own = {s: sum(phases[i][0] for i in range(n) if kinds[i] == s) for s in ("main", "cross")}
    want = {"main": max(1.0, main_green_s), "cross": max(1.0, cross_green_s)}
    spare = cycle_s - between - want["main"] - want["cross"]
    total = want["main"] + want["cross"]
    for s in ("main", "cross"):
        want[s] = max(1.0, want[s] + spare * want[s] / total)
    out: list[tuple[float, str]] = []
    for i in order:
        d, st = phases[i]
        k = kinds[i]
        out.append((d if k == "between" else want[k] * (d / own[k] if own[k] > 0 else 1.0), st))
    # Rounding: the last green takes what is left, so the cycle is exact.
    durs = [round(d, 1) for d, _ in out]
    last = max(i for i, (_, st) in enumerate(out) if kinds[order[i]] != "between")
    durs[last] = round(durs[last] + cycle_s - sum(durs), 1)
    return [(max(0.1, d), st) for d, (_, st) in zip(durs, out, strict=True)]


def main_windows(
    phases: Sequence[tuple[float, str]], main_links: Sequence[bool]
) -> list[tuple[float, float]]:
    """When the corridor street has green in a program, from its start, s: (start, end) pairs."""
    kinds = stages([s for _, s in phases], main_links)
    out: list[tuple[float, float]] = []
    t = 0.0
    for (d, _), k in zip(phases, kinds, strict=True):
        if k == "main":
            if out and abs(out[-1][1] - t) < 1e-6:
                out[-1] = (out[-1][0], t + d)
            else:
                out.append((t, t + d))
        t += d
    return [(round(a, 1), round(b, 1)) for a, b in out]


def build(net: Any, corridors: Sequence[Corridor]) -> list[str]:
    """Work out each junction's program for its corridor's plan (``Timing.phases``, ``Timing.windows``).

    Returns the lights left as they were (no stage of each street, or no program to start from).
    """
    skipped: list[str] = []
    for c in corridors:
        for t in c.junctions:
            tls = net.net.getTLS(t.tls)
            programs = tls.getPrograms()
            base = programs.get("0") or next(iter(programs.values()), None)
            if base is None:
                skipped.append(t.tls)
                continue
            links: dict[int, bool] = {}
            for in_lane, _out, idx in tls.getConnections():
                way = way_of_edge(str(in_lane.getEdge().getID()))
                links[int(idx)] = links.get(int(idx), False) or (way is not None and way in t.main_ways)
            main_links = [links.get(k, False) for k in range(max(links, default=-1) + 1)]
            phases = [(float(p.duration), str(p.state)) for p in base.getPhases()]
            built = program(phases, main_links, t.main_green_s, t.cross_green_s, c.cycle_s)
            if built is None:
                skipped.append(t.tls)
                continue
            t.phases = built
            t.windows = main_windows(built, main_links)
    return skipped


def write_programs(corridors: Sequence[Corridor], path: str) -> int:
    """Write the corridors' programs as a SUMO additional file; returns how many lights it sets."""
    root = ET.Element("additional")
    n = 0
    for c in corridors:
        for t in c.junctions:
            if not t.phases:
                continue
            tl = ET.SubElement(
                root, "tlLogic", id=t.tls, type="static", programID=PROGRAM, offset=f"{t.offset_s:.1f}"
            )
            for d, st in t.phases:
                ET.SubElement(tl, "phase", duration=f"{d:.1f}", state=st)
            n += 1
    ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=True)
    return n


@dataclass
class _Pass:
    line: int
    points: list[tuple[float, float]] = field(default_factory=list)


class Paths:
    """Records the street line vehicles along each corridor while the run goes: distance over time."""

    def __init__(self, corridors: Sequence[Corridor], lines_of: Mapping[str, int], from_s: float) -> None:
        """``lines_of``: the line index of each street line vehicle. Points before ``from_s`` are not kept."""
        self.corridors = corridors
        self.lines_of = lines_of
        self.from_s = from_s
        self._shape = [([t.xy for t in c.junctions], c.at_m()) for c in corridors]
        self.passes: list[list[_Pass]] = [[] for _ in corridors]
        self._open: list[dict[str, tuple[_Pass, float]]] = [{} for _ in corridors]
        self._active: dict[str, None] = {}  # In the order they entered (a set would follow the hash seed).
        self._next = from_s

    def step(self, libsumo: Any, t: float, step_s: float) -> None:
        """Every ``PATH_EVERY_S``, place each street line vehicle on the corridors it is on."""
        for vid in libsumo.simulation.getDepartedIDList():
            if vid in self.lines_of:
                self._active[vid] = None
        for vid in libsumo.simulation.getArrivedIDList():
            self._active.pop(vid, None)
        if t < self._next:
            return
        self._next = t + PATH_EVERY_S
        for vid in list(self._active):
            try:
                x, y = libsumo.vehicle.getPosition(vid)
            except Exception:  # noqa: BLE001, S112 (a vehicle teleporting or parked away)
                continue
            for k, (pts, at) in enumerate(self._shape):
                m = _along(pts, at, (float(x), float(y)))
                if m is None:
                    continue
                open_ = self._open[k]
                cur = open_.get(vid)
                if cur is None or t - cur[1] > NEW_PASS_S:
                    if len(self.passes[k]) >= MAX_PASSES:
                        continue
                    p = _Pass(self.lines_of[vid])
                    self.passes[k].append(p)
                    cur = (p, t)
                cur[0].points.append((round(t, 1), round(m, 1)))
                open_[vid] = (cur[0], t)

    def of(self, k: int) -> list[dict[str, Any]]:
        """The passes along corridor ``k`` with at least two points.

        Each has its line, its direction (``a``: first to last junction, ``b``: back) and ``[t, m]`` points.
        """
        out: list[dict[str, Any]] = []
        for p in self.passes[k]:
            if len(p.points) < 2:
                continue
            d = "a" if p.points[-1][1] >= p.points[0][1] else "b"
            out.append({"line": p.line, "dir": d, "points": [list(q) for q in p.points]})
        return out


def _along(pts: Sequence[tuple[float, float]], at: Sequence[float], p: tuple[float, float]) -> float | None:
    """Distance along the polyline of a point within ``ON_CORRIDOR_M`` of it, else None."""
    best: tuple[float, float] | None = None
    for i in range(len(pts) - 1):
        (ax, ay), (bx, by) = pts[i], pts[i + 1]
        dx, dy = bx - ax, by - ay
        ll = dx * dx + dy * dy
        u = 0.0 if ll <= 0 else max(0.0, min(1.0, ((p[0] - ax) * dx + (p[1] - ay) * dy) / ll))
        qx, qy = ax + u * dx, ay + u * dy
        d = math.hypot(p[0] - qx, p[1] - qy)
        if d <= ON_CORRIDOR_M and (best is None or d < best[0]):
            best = (d, at[i] + u * math.sqrt(ll))
    return None if best is None else best[1]


def _through(passes: Iterable[Mapping[str, Any]], length: float) -> dict[tuple[int, str], list[float]]:
    """Time each pass took through the whole corridor, by line and direction (passes over 90 % of it)."""
    out: dict[tuple[int, str], list[float]] = {}
    for p in passes:
        pts = p["points"]
        ms = [q[1] for q in pts]
        if max(ms) - min(ms) < 0.9 * length:
            continue
        out.setdefault((int(p["line"]), str(p["dir"])), []).append(pts[-1][0] - pts[0][0])
    return out


def _stage_delay(
    report: Sequence[Mapping[str, Any]] | None, node: str, edges: Sequence[str], main: frozenset[int]
) -> tuple[float | None, float | None]:
    """Delay per car on the corridor street and on the cross streets at a junction of the report, s.

    Volume-weighted over the car lane groups; None where the junction has none.
    """
    j = next((x for x in report or [] if str(x.get("id")) == node), None)
    if j is None:
        return None, None
    acc = {True: [0.0, 0.0], False: [0.0, 0.0]}
    for a, e in zip(j["approaches"], edges, strict=False):
        way = way_of_edge(e)
        is_main = way is not None and way in main
        for g in a["groups"]:
            if g.get("bus"):
                continue
            v = float(g["volume_pcph"])
            acc[is_main][0] += float(g["delay_s"]) * v
            acc[is_main][1] += v

    def mean(k: bool) -> float | None:
        return round(acc[k][0] / acc[k][1], 1) if acc[k][1] > 0 else None

    return mean(True), mean(False)


def summary(
    corridors: Sequence[Corridor],
    paths: Paths,
    paths_without: Paths | None,
    names: Mapping[int, str],
    report: Sequence[Mapping[str, Any]] | None,
    report_without: Sequence[Mapping[str, Any]] | None,
    approach_edges: Mapping[str, Sequence[str]],
) -> list[dict[str, Any]]:
    """The corridor results, with and without the plans.

    Each corridor's plan as run, its lines' times through it with and without the plan, the delay of the
    corridor street and of the cross streets at each junction with and without it, and the line vehicles'
    paths for the diagram.

    ``approach_edges``: the incoming edge of each approach of each report junction, in the report's order.
    """
    out: list[dict[str, Any]] = []
    for k, c in enumerate(corridors):
        at = c.at_m()
        length = at[-1]
        mine = paths.of(k)
        theirs = paths_without.of(k) if paths_without is not None else []
        t_with = _through(mine, length)
        t_without = _through(theirs, length)
        lines = []
        for (line, d), ts in sorted(t_with.items()):
            base = t_without.get((line, d), [])
            lines.append(
                {
                    "index": line,
                    "name": names.get(line, ""),
                    "dir": d,
                    "passes": len(ts),
                    "time_s": round(sum(ts) / len(ts), 1),
                    "without_passes": len(base),
                    "without_time_s": round(sum(base) / len(base), 1) if base else None,
                }
            )
        junctions = []
        for t, m in zip(c.junctions, at, strict=True):
            edges = approach_edges.get(t.node, [])
            main, cross = _stage_delay(report, t.node, edges, t.main_ways)
            main0, cross0 = _stage_delay(report_without, t.node, edges, t.main_ways)
            junctions.append(
                {
                    "name": t.name,
                    "lonlat": list(t.lonlat),
                    "at_m": round(m, 1),
                    "offset_s": round(t.offset_s, 1),
                    "main_green_s": t.main_green_s,
                    "cross_green_s": t.cross_green_s,
                    "windows": [list(w) for w in t.windows],
                    "planned": bool(t.phases),
                    "main_delay_s": main,
                    "without_main_delay_s": main0,
                    "cross_delay_s": cross,
                    "without_cross_delay_s": cross0,
                }
            )
        out.append(
            {
                "name": c.name,
                "cycle_s": c.cycle_s,
                "length_m": round(length, 1),
                "junctions": junctions,
                "lines": lines,
                "paths": mine,
            }
        )
    return out
