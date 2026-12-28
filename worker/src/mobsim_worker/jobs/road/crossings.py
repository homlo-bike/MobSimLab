"""Level crossings in the road run: the railway closes the street for its trains, and buses and cars wait.

The railway owns a level crossing (ADR-0007). The scenario gives each place where a planned railway crosses a
street (``contracts/rail-topology.schema.json``'s level crossings, grouped as the street line tool groups
them) with the times its trains close the street. Here:

- **The place.** The crossing becomes a node of its street in the OSM data (a new node on the way, or the
  way's node already there), with a short piece of railway through it as OSM maps a crossing, so netconvert
  builds a junction there.
- **The barrier.** netconvert gives that junction its own traffic light (``LC_TLS_PREFIX`` and a number),
  kept apart from the lights of junctions nearby. During the run it is green while the street is open,
  yellow for ``YELLOW_S`` when it closes (the warning lights) and red until it opens again. Vehicles queue
  at it as at a red light.
- **Trains of the railway run.** When the railway runs with the road run (its trams in the streets), the
  rail kernel's own trains close the crossings it knows, as they come (``live``): yellow while its barriers
  are lowering, red while closed. Crossings it does not know keep the timetable's closures, and so do all
  of them if the kernel stops. A crossing on a street where its trams drive in the traffic stays open: the
  tram crosses that street in a junction, as street traffic (``trams.Trams.crossing_states``).
- **What it cost.** Each crossing reports its closures in the run, how long it was closed and its longest
  queue; the street line vehicles' time lost there shows among the places they lost time.

Nothing else drives these lights: signal priority, the corridor plans and the junction report leave them
alone.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from mobsim_worker.jobs.road import osm

#: Id prefix of the traffic lights that stand for level crossings.
LC_TLS_PREFIX = "lc_"

#: Yellow at the start of each closure (the warning lights before the barriers come down), s.
YELLOW_S = 3.0

#: Furthest a crossing may be from its street, m (else it is left out).
ON_STREET_M = 15.0

#: Crossings of one street closer than this are one place: two railway lines side by side, m.
SAME_PLACE_M = 25.0

#: Within this of a node of the street, the crossing uses that node, m.
AT_NODE_M = 1.0

#: Least room between a crossing and a junction of streets, m: a crossing closer is moved this far from it,
#: so that a vehicle fits between the barrier and the junction.
FROM_JUNCTION_M = 10.0

#: Halting speed of a vehicle in a queue, as SUMO counts halting vehicles, m/s.
HALTING_MPS = 0.1

#: Largest gap to the vehicle ahead for two halting vehicles to be in one queue, m.
QUEUE_GAP_M = 10.0

#: Most vehicles followed back along one queue.
QUEUE_MAX = 500

#: Length of the piece of railway drawn through a crossing's node, degrees of latitude (about 5 m).
STUB_DEG = 5.0 / 111_320.0

#: How often the queues are counted, s.
QUEUE_EVERY_S = 5.0


def is_crossing_light(tl: str) -> bool:
    """Whether a traffic light id is a level crossing's."""
    return tl.startswith(LC_TLS_PREFIX)


@dataclass
class Crossing:
    """One place where trains close a street in the run."""

    tl: str
    """Its traffic light (and junction) in the SUMO network."""
    node: int
    """Its OSM node."""
    ids: list[str]
    """The topology ids of the level crossings there (one per railway alignment)."""
    way: int
    street: str
    lonlat: tuple[float, float]
    protection: str
    closures: list[tuple[float, float]]
    """When the street is closed, s after midnight: in time order, without overlaps."""
    closed_in_run: int = 0
    closed_s: float = 0.0
    max_queue: int = 0
    lanes: list[str] = field(default_factory=list)
    links: int = 0
    from_trains: bool = False
    """Closed by the rail kernel's trains in this run, not by the timetable."""
    closed_since: float | None = None
    """When the current closure by the kernel's trains began, s."""


def merge(closures: Sequence[tuple[float, float]]) -> list[tuple[float, float]]:
    """Closures in time order, with overlapping or touching ones joined."""
    out: list[tuple[float, float]] = []
    for a, b in sorted((float(a), float(b)) for a, b in closures if float(b) > float(a)):
        if out and a <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], b))
        else:
            out.append((a, b))
    return out


def _closures_of(c: Mapping[str, Any]) -> list[tuple[float, float]]:
    out = []
    for pair in c.get("closures", []):
        try:
            a, b = float(pair[0]), float(pair[1])
        except (TypeError, ValueError, IndexError):
            continue
        out.append((a, b))
    return out


def place(data: osm.OsmData, crossings: Sequence[Mapping[str, Any]]) -> tuple[list[Crossing], int]:
    """Put the scenario's level crossings on their streets in the OSM data.

    Args:
        data: The merged OSM data; a node is inserted into a street where a crossing needs one.
        crossings: The scenario's ``level_crossings``: ``id``, ``way``, ``street``, ``lonlat``, ``protection``
            and ``closures`` (``[start_s, end_s]`` pairs).

    Returns:
        The places, each with its traffic light id, and how many crossings were left out (their street is not
        in the run, buses may not use it, the crossing is too far from it, or it falls on a junction of
        streets, whose lights it would take over).
    """
    out: list[Crossing] = []
    skipped = 0
    for c in crossings:
        try:
            way = int(c["way"])
            lonlat = (float(c["lonlat"][0]), float(c["lonlat"][1]))
        except (KeyError, TypeError, ValueError, IndexError):
            skipped += 1
            continue
        closures = _closures_of(c)
        w = data.ways.get(way)
        if w is None or not osm.bus_way(w) or len(w.nodes) < 2:
            skipped += 1
            continue
        same = next(
            (x for x in out if x.way == way and osm._metres(x.lonlat, lonlat) <= SAME_PLACE_M),  # noqa: SLF001
            None,
        )
        if same is not None:
            same.ids.append(str(c.get("id", "")))
            same.closures = merge([*same.closures, *closures])
            if c.get("protection") == "barriers":
                same.protection = "barriers"
            continue
        best: tuple[float, int, tuple[float, float]] | None = None
        for i in range(len(w.nodes) - 1):
            a, b = data.nodes[w.nodes[i]], data.nodes[w.nodes[i + 1]]
            _, q = osm._project(lonlat, (a[0], a[1]), (b[0], b[1]))  # noqa: SLF001
            d = osm._metres(lonlat, q)  # noqa: SLF001
            if best is None or d < best[0]:
                best = (d, i, q)
        if best is None or best[0] > ON_STREET_M:
            skipped += 1
            continue
        _, seg, q = best
        node = None
        for n in (w.nodes[seg], w.nodes[seg + 1]):
            p = data.nodes[n]
            if osm._metres(q, (p[0], p[1])) <= AT_NODE_M:  # noqa: SLF001
                node = n
        if node is not None and not _plain_node(data, node):
            skipped += 1  # On a junction or at a dead end: the junction keeps its own control.
            continue
        if node is None:
            moved = _off_junctions(data, w.nodes[seg], w.nodes[seg + 1], q)
            if moved is None:
                skipped += 1  # Between two junctions too close together for a vehicle to wait in between.
                continue
            q = moved
        on_node = next((x for x in out if x.node == node), None) if node is not None else None
        if on_node is not None:
            # Two railway lines crossing where the street's way splits, each recorded on one of the ways.
            on_node.ids.append(str(c.get("id", "")))
            on_node.closures = merge([*on_node.closures, *closures])
            if c.get("protection") == "barriers":
                on_node.protection = "barriers"
            continue
        if node is None:
            node = data.add_node(q)
            w.nodes.insert(seg + 1, node)
        # A short piece of the railway through the node, as OSM maps a crossing: netconvert then builds a
        # junction there instead of taking the node for a bend of the street (rail is not built, only cars
        # and buses are kept).
        stub = data.add_node((q[0], q[1] + STUB_DEG))
        sid = data.new_id()
        data.ways[sid] = osm.Way(sid, [node, stub], {"railway": "rail"})
        out.append(
            Crossing(
                tl=f"{LC_TLS_PREFIX}{len(out) + 1}",
                node=node,
                ids=[str(c.get("id", ""))],
                way=way,
                street=str(c.get("street") or w.tags.get("name", "")),
                lonlat=(round(q[0], 6), round(q[1], 6)),
                protection=str(c.get("protection") or "barriers"),
                closures=merge(closures),
            )
        )
    return out, skipped


def _off_junctions(data: osm.OsmData, a: int, b: int, q: tuple[float, float]) -> tuple[float, float] | None:
    """Where on the street piece from node ``a`` to ``b`` a new crossing at ``q`` goes.

    ``q`` itself, or moved to ``FROM_JUNCTION_M`` from an end of the piece that is a junction of streets or a
    dead end; None when the piece has no such room.
    """
    pa, pb = data.nodes[a], data.nodes[b]
    length = osm._metres((pa[0], pa[1]), (pb[0], pb[1]))  # noqa: SLF001
    if length <= 0:
        return None
    at = osm._metres((pa[0], pa[1]), q)  # noqa: SLF001
    lo = FROM_JUNCTION_M if not _plain_node(data, a) else 0.0
    hi = length - FROM_JUNCTION_M if not _plain_node(data, b) else length
    if lo > hi:
        return None
    at = min(max(at, lo), hi)
    f = at / length
    return (pa[0] + (pb[0] - pa[0]) * f, pa[1] + (pb[1] - pa[1]) * f)


def _plain_node(data: osm.OsmData, node: int) -> bool:
    """Whether a node only carries one street on.

    That is a node inside a way, or where one way of it ends and the next begins (OSM splits a street where
    its tags change). A junction of streets or a dead end is not.
    """
    ends = 0
    inner = 0
    for v in data.ways.values():
        if node not in v.nodes or not osm.bus_way(v):
            continue
        if node in (v.nodes[0], v.nodes[-1]):
            ends += 1
        else:
            inner += 1
    return (inner == 1 and ends == 0) or (inner == 0 and ends == 2)


class CrossingControl:
    """Closes and opens the crossings' lights as the trains come (a hook of ``sim.run_sumo``)."""

    def __init__(
        self,
        crossings: Sequence[Crossing],
        begin: float,
        end: float,
        report: tuple[float, float] | None = None,
        live: Callable[[], Mapping[str, str] | None] | None = None,
    ) -> None:
        """Drive copies of the crossings for one run from ``begin`` to ``end`` (s).

        ``report`` is the period the results count (closures, time closed, queues), as the lines' results
        do; absent: the whole run. ``live`` gives the rail kernel's crossings now, by topology id (``open``,
        ``closing`` or ``closed``; None once it has stopped): a crossing it knows follows its trains.
        """
        self.live = live
        self.begin, self.end = begin, end
        self.report_from, self.report_to = report if report is not None else (begin, end)
        self.crossings = [
            Crossing(**{**x.__dict__, "lanes": [], "closed_in_run": 0, "closed_s": 0.0, "max_queue": 0})
            for x in crossings
        ]
        lo, hi = self.report_from, self.report_to
        for x in self.crossings:
            x.closures = [(a, b) for a, b in x.closures if b > begin and a < end]
            counted = [(a, b) for a, b in x.closures if b > lo and a < hi]
            x.closed_in_run = len(counted)
            x.closed_s = sum(min(b, hi) - max(a, lo) for a, b in counted)
        self._state: dict[str, str] = {}
        self._next: dict[str, int] = {}
        self._ready = False
        self._fell_back: set[str] = set()
        self._last_t: float | None = None
        self._next_count = begin
        self.missing: list[str] = []

    @property
    def on(self) -> bool:
        """Whether there is anything to drive."""
        return bool(self.crossings)

    def _start(self, libsumo: Any) -> None:
        ids = set(libsumo.trafficlight.getIDList())
        kept = []
        for x in self.crossings:
            if x.tl not in ids:
                self.missing.append(x.tl)
                continue
            x.links = len(str(libsumo.trafficlight.getRedYellowGreenState(x.tl)))
            x.lanes = sorted(set(libsumo.trafficlight.getControlledLanes(x.tl)))
            kept.append(x)
            self._next[x.tl] = 0
        self.crossings = kept
        self._ready = True

    def signal(self, x: Crossing, t: float) -> str:
        """``G`` (open), ``y`` (closing) or ``r`` (closed) at ``t``."""
        i = self._next.get(x.tl, 0)
        while i < len(x.closures) and x.closures[i][1] <= t:
            i += 1
        self._next[x.tl] = i
        if i < len(x.closures) and x.closures[i][0] <= t:
            return "y" if t - x.closures[i][0] < YELLOW_S else "r"
        return "G"

    def _from_trains(self, x: Crossing, states: Mapping[str, str], t: float) -> str | None:
        """``G``, ``y`` or ``r`` from the kernel's trains; None unless it knows all the crossing's ids.

        A place where the kernel knows only some of its railway lines keeps the timetable for all of them.
        """
        if not x.ids or any(i not in states for i in x.ids):
            return None
        known = [states[i] for i in x.ids]
        if not x.from_trains:
            # From now on the kernel's trains close it: the timetable's closures no longer count.
            x.from_trains = True
            x.closed_in_run, x.closed_s = 0, 0.0
        s = "r" if "closed" in known else "y" if "closing" in known else "G"
        if s != "G" and x.closed_since is None:
            x.closed_since = t
        elif s == "G" and x.closed_since is not None:
            self._count(x, x.closed_since, t)
            x.closed_since = None
        return s

    def _count(self, x: Crossing, a: float, b: float) -> None:
        lo, hi = self.report_from, self.report_to
        if b > lo and a < hi:
            x.closed_in_run += 1
            x.closed_s += min(b, hi) - max(a, lo)

    def step(self, libsumo: Any, t: float, step_s: float) -> None:
        """Set each crossing's light for ``t``; now and then count the vehicles waiting at it."""
        if not self._ready:
            self._start(libsumo)
        count = t >= self._next_count
        if count:
            self._next_count += QUEUE_EVERY_S
            count = self.report_from <= t < self.report_to
        self._last_t = t
        states = self.live() if self.live is not None else None
        for x in self.crossings:
            s = self._from_trains(x, states, t) if states is not None else None
            if s is None:
                if x.from_trains and states is None and x.tl not in self._fell_back:
                    # The kernel stopped: count its closure up to now, then the timetable's from now on.
                    self._fell_back.add(x.tl)
                    if x.closed_since is not None:
                        self._count(x, x.closed_since, t)
                        x.closed_since = None
                    # A timetable closure already under way is left out: the light would turn red at once,
                    # without the warning.
                    x.closures = [(c0, c1) for c0, c1 in x.closures if c0 >= t]
                    self._next[x.tl] = 0
                    for c0, c1 in x.closures:
                        self._count(x, c0, c1)
                s = self.signal(x, t)
            if self._state.get(x.tl) != s:
                self._state[x.tl] = s
                libsumo.trafficlight.setRedYellowGreenState(x.tl, s * x.links)
            if count and s != "G":
                x.max_queue = max(x.max_queue, _queue(libsumo, x.lanes))

    def results(self, lost_by_tl: Mapping[str, tuple[float, list[int]]]) -> list[dict[str, Any]]:
        """Each crossing in the run: closures, minutes closed, longest queue and the lines' time lost."""
        out = []
        for x in self.crossings:
            if x.closed_since is not None:
                # Still closed when the run ended: up to its last step.
                self._count(x, x.closed_since, self._last_t if self._last_t is not None else self.end)
                x.closed_since = None
            lost, lines = lost_by_tl.get(x.tl, (0.0, []))
            out.append(
                {
                    "ids": x.ids,
                    "street": x.street,
                    "lonlat": list(x.lonlat),
                    "protection": x.protection,
                    "from_trains": x.from_trains,
                    "closures": x.closed_in_run,
                    "closed_s": round(x.closed_s, 1),
                    "max_queue": x.max_queue,
                    "lines_lost_s": round(lost, 1),
                    "lines": lines,
                }
            )
        return out


def _queue(libsumo: Any, lanes: Sequence[str]) -> int:
    """Vehicles halting at a light.

    Those on the lanes it controls and, behind the last of them, the queue followed back over the streets
    before.
    """
    n = 0
    for ln in lanes:
        halting = int(libsumo.lane.getLastStepHaltingNumber(ln))
        if halting == 0:
            continue
        n += halting
        standing = [
            v
            for v in libsumo.lane.getLastStepVehicleIDs(ln)
            if float(libsumo.vehicle.getSpeed(v)) < HALTING_MPS
        ]
        if not standing:
            continue
        cur = min(standing, key=lambda v: float(libsumo.vehicle.getLanePosition(v)))
        for _ in range(QUEUE_MAX):
            f = libsumo.vehicle.getFollower(cur, QUEUE_GAP_M)
            if not f or not f[0] or float(f[1]) > QUEUE_GAP_M:
                break
            cur = str(f[0])
            if libsumo.vehicle.getLaneID(cur) in lanes or float(libsumo.vehicle.getSpeed(cur)) >= HALTING_MPS:
                break
            n += 1
    return n
