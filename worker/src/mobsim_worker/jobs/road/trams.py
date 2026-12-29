"""Trams in the road run: the railway's street-running stretches driven in SUMO (ADR-0007, amended).

The rail network kernel (``mobsim_kernels.StreetCoSim``, ``crates/rail-sim/src/cosim.rs``) runs the planned
day of the railway under its interlocking. Where the track runs along a street (the topology export's
``street_running``), the kernel hands the tram out and SUMO drives it among the cars and buses; at the far end
the kernel takes it back. Each step this module:

1. tells the kernel how far SUMO drove each tram it drives, its speed and whether it stands at a tram stop;
2. steps the kernel (the road run's step must be the kernel's, 0.5 s);
3. puts a tram the kernel hands out into SUMO at the portal, on the stretch's street, with its stops (the
   dwell and the planned departure), and takes it out of SUMO when the kernel takes it back;
4. says whether each portal a tram is coming to has room on the street (the first ``ENTRY_CLEAR_M`` of the
   tram's lane free), so the kernel holds the tram at the portal otherwise;
5. keeps each tram SUMO drives within its authority: it brakes to stop before the end of the route the kernel
   set for it (a tram goes back onto its own track only once its route there is set).

**The street in SUMO.** The road network comes from OpenStreetMap, which does not hold a planned tram. Each
stretch's centre line (the topology's sections, in its local metres round its origin) is matched to the
street's edges, both ways, and the network is changed with ``netconvert`` before the run: a ``mixed`` stretch
lets trams use the lane next to the middle of the street (in the traffic), a ``reserved`` one gets a lane of
its own there, and consecutive edges are joined lane to lane for trams. A pedestrian street is not in the road
network (it has no cars or buses): trams there, and on a stretch that cannot be matched, are driven by the
kernel alone, as without the road run, and the run says so.

**What it measured.** For each tram on the street, in the reported period: how late it left each tram stop
there against the plan, and the time it stood outside its stops, at a red light or in the traffic; per line in
``line_results``. Its positions go into the replay (``replay``), at the replay's frames.

Distances are measured along the kernel's track and along SUMO's lanes, which ``netconvert`` makes a little
shorter or longer: each stretch converts between the two by the ratio of its two lengths.
"""

from __future__ import annotations

import contextlib
import json
import math
import os
import shutil
import subprocess  # noqa: S404 (runs SUMO's own netconvert with fixed arguments)
from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any
from xml.sax.saxutils import quoteattr

from mobsim_worker.jobs.road import network, sim
from mobsim_worker.jobs.road.checkpoint import KernelLog

LonLat = tuple[float, float]

#: Prefix of the SUMO ids of trams (``tram:<vehicle>:<n>``), so the run tells them from cars.
PREFIX = "tram:"
#: Free length of the tram's lane a portal needs before a tram enters the street, beyond the tram's own, m.
ENTRY_CLEAR_M = 20.0
#: How hard a tram brakes to stop before the end of its authority on the street, m/s² (service brake).
BRAKE_MPS2 = 1.2
#: A tram SUMO has not let in after this long is let in again where its whole length is on the street, s.
#: SUMO can keep out for good a tram whose back would stick out behind the start of its way (Damascus: a
#: 30 m tram 8 m into an empty lane waited an hour, and the trams behind it on the railway with it).
REFIT_AFTER_S = 2.0
#: The kernel's step, s: the road run must step the same.
KERNEL_STEP_S = 0.5
#: A matched path this much shorter or longer than the stretch is taken as a wrong match, share.
MATCH_TOLERANCE = 0.35
#: Spacing of the centre line's points before matching, m.
SAMPLE_M = 10.0
#: A matched path's first or last edge with less of the stretch on it than this is left out, m: the
#: stretch ends at the junction before it (Damascus: a stretch ending at a junction took 0.2 m of a side
#: street, and its trams turned across the junction there to reach it).
STUB_M = 3.0

EARTH_RADIUS_M = 6_371_008.8

#: A tram that leaves a stop more than this after the plan is late, s (as the street lines, ``job.LATE_S``).
LATE_S = 120.0


def from_local(origin: LonLat, x: float, y: float) -> LonLat:
    """Degrees of a point given in metres on the transverse Mercator round ``origin`` (spherical inverse).

    The railway is stored on a transverse Mercator centred on its origin (``crates/rail-design/src/proj.rs``);
    within a city the spherical inverse is a few metres off at most, well inside the matching radius.
    """
    lat0 = math.radians(origin[1])
    d = y / EARTH_RADIUS_M + lat0
    k = x / EARTH_RADIUS_M
    lat = math.asin(math.sin(d) / math.cosh(k))
    lon = math.radians(origin[0]) + math.atan2(math.sinh(k), math.cos(d))
    return (math.degrees(lon), math.degrees(lat))


@dataclass
class Path:
    """A stretch on SUMO's street, one way: the edges and where the stretch starts and ends on them."""

    edges: list[str]
    from_pos: float
    to_pos: float
    #: Lengths of the edges, m.
    lengths: list[float]
    #: Index of the tram's lane on each edge (set when the network is changed).
    lanes: list[int] = field(default_factory=list)
    #: Edges added for trams only, against a one-way street: the added edge's id -> the edge it runs against.
    against: dict[str, str] = field(default_factory=dict)

    @property
    def length_m(self) -> float:
        """Length along SUMO's lanes from the start to the end of the stretch, m."""
        if len(self.edges) == 1:
            return max(0.0, self.to_pos - self.from_pos)
        return self.lengths[0] - self.from_pos + sum(self.lengths[1:-1]) + self.to_pos

    def at(self, d: float) -> tuple[int, float]:
        """Return the edge (index) and position on it ``d`` metres after the start of the stretch."""
        pos = self.from_pos + max(0.0, d)
        for k, length in enumerate(self.lengths):
            if pos <= length or k == len(self.lengths) - 1:
                return k, min(pos, length)
            pos -= length
        return len(self.lengths) - 1, self.lengths[-1]

    def fitted(self, d: float, length: float) -> float:
        """Return the first place from ``d`` metres on where a vehicle of ``length`` is wholly on one edge.

        Its head is then at least ``length`` into the edge. ``d`` itself when it already is, or when no
        edge before the end of the stretch is long enough.
        """
        k, pos = self.at(d)
        if pos >= length:
            return d
        start = d - pos  # Where edge k starts, metres after the start of the stretch.
        for j in range(k, len(self.lengths)):
            if self.lengths[j] >= length:
                there = start + length
                return there if there <= self.length_m - 0.5 else d
            start += self.lengths[j]
        return d


@dataclass
class Street:
    """A street-running stretch of one track, as the kernel numbers it."""

    index: int
    id: str
    line: int
    way: int
    running: str
    #: Centre line in the stretch's order (the kernel's end 0 first), degrees.
    line_lonlat: list[LonLat]
    #: The matched way along the street by the end a tram enters through (0 or 1).
    paths: dict[int, Path] = field(default_factory=dict)
    #: Trams handed out to SUMO on it.
    trams: int = 0
    #: Time trams waited at its portals for room on the street, s.
    portal_wait_s: float = 0.0
    #: Trams the kernel drove alone (no path in SUMO for their way).
    unmatched: int = 0


def streets_of(topology: str, kernel_stretches: Sequence[Mapping[str, Any]]) -> list[Street]:
    """Return the kernel's street stretches with their street and centre line from the topology export.

    Args:
        topology: The topology export (contracts/rail-topology.schema.json), JSON text.
        kernel_stretches: ``StreetCoSim.stretches()``: ``id`` and ``line`` of each stretch, kernel order.
    """
    t = json.loads(topology)
    origin = (float(t.get("origin", [0.0, 0.0])[0]), float(t.get("origin", [0.0, 0.0])[1]))
    sections = {s["id"]: s for s in t.get("sections", [])}
    runs = {r["id"]: r for r in t.get("street_running", [])}
    out: list[Street] = []
    for k, ks in enumerate(kernel_stretches):
        r = runs.get(str(ks["id"]))
        if r is None:
            continue
        line = int(ks.get("line", 0))
        lo, hi = sorted((float(r["from_m"]), float(r["to_m"])))
        pts: list[tuple[float, float, float]] = []  # (chainage, x, y)
        for sid in r.get("sections", []):
            s = sections.get(sid)
            src = (s or {}).get("source", {})
            ch = src.get("chainage_m")
            geom = (s or {}).get("geometry") or []
            if (
                s is None
                or int(src.get("ref", -1)) != int(r["track"])
                or int(src.get("index", 0)) != line
                or not ch
                or len(geom) < 2
            ):
                continue
            pts.extend(_cut(geom, float(ch[0]), float(ch[1]), lo, hi))
        pts.sort()
        pts = [q for k, q in enumerate(pts) if k == 0 or q[0] - pts[k - 1][0] > 1e-6]
        if len(pts) < 2:
            continue
        out.append(
            Street(
                index=k,
                id=str(r["id"]),
                line=line,
                way=int((r.get("street") or {}).get("way", 0)),
                running=str(r.get("running", "mixed")),
                line_lonlat=[from_local(origin, x, y) for _, x, y in pts],
            )
        )
    return out


def _cut(
    geom: Sequence[Sequence[float]], a: float, b: float, lo: float, hi: float
) -> list[tuple[float, float, float]]:
    """Points ``(chainage, x, y)`` of a section's line (chainage ``a`` to ``b``) between chainages lo and hi.

    The chainage runs evenly along the drawn line; the cut ends are put on the line.
    """
    seg = [math.dist(geom[i], geom[i + 1]) for i in range(len(geom) - 1)]
    total = sum(seg) or 1.0
    ch = [a]
    for d in seg:
        ch.append(ch[-1] + (b - a) * d / total)
    out: list[tuple[float, float, float]] = []
    for i in range(len(seg)):
        c0, c1 = ch[i], ch[i + 1]
        u0, u1 = max(lo, min(c0, c1)), min(hi, max(c0, c1))
        if u1 < u0 - 1e-9 or c1 == c0:
            continue
        for u in (u0, u1):
            f = (u - c0) / (c1 - c0)
            out.append(
                (
                    u,
                    geom[i][0] + f * (geom[i + 1][0] - geom[i][0]),
                    geom[i][1] + f * (geom[i + 1][1] - geom[i][1]),
                )
            )
    return out


def _densify(pts: Sequence[tuple[float, float]], step: float) -> list[tuple[float, float]]:
    out = [pts[0]]
    for a, b in zip(pts, pts[1:], strict=False):
        n = max(1, int(math.dist(a, b) // step))
        out.extend((a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(1, n + 1))
    return out


def match(net: Any, streets: Sequence[Street]) -> None:
    """Match each stretch's centre line to the street's edges, both ways (``Street.paths``).

    A way is matched when SUMO has the street's edges in that direction and the matched path is about as
    long as the stretch; a pedestrian street (not in the road network) has no path, and so has a way whose
    matched edges do not join end to start (the matcher bridges a gap it cannot fill, or takes a street
    against its direction; netconvert then refuses the tram lanes). A way that has no path while the other
    way has one goes back along it (:func:`against`): on a one-way street, on an edge added for trams only
    (Damascus: 51 of the 56 ways trams took with no path, the trams running against one-way streets).
    """
    import sumolib  # noqa: PLC0415 (only in the worker image and local builds with the ``sim`` extra)

    for st in streets:
        xy = [net.convertLonLat2XY(lon, lat) for lon, lat in st.line_lonlat]
        if st.running == "pedestrian_zone":
            continue
        for end, trace in ((0, xy), (1, list(reversed(xy)))):
            pts = _densify(trace, SAMPLE_M)
            try:
                edges = sumolib.route.mapTrace(
                    pts, net, network.MATCH_M, fillGaps=500, gapPenalty=5000, vClass="bus", direction=True
                )
            except Exception:  # noqa: BLE001, S112 (sumolib raises plain errors on odd geometry: no path)
                continue
            if not edges or not joined(edges):
                continue
            first, last = edges[0], edges[-1]
            p0 = sumolib.geomhelper.polygonOffsetWithMinimumDistanceToPoint(pts[0], first.getShape())
            p1 = sumolib.geomhelper.polygonOffsetWithMinimumDistanceToPoint(pts[-1], last.getShape())
            path = Path(
                edges=[e.getID() for e in edges],
                from_pos=max(0.0, min(float(p0), first.getLength())),
                to_pos=max(0.0, min(float(p1), last.getLength())),
                lengths=[float(e.getLength()) for e in edges],
            )
            path = _trimmed(path)
            centre = sum(math.dist(a, b) for a, b in zip(trace, trace[1:], strict=False))
            if path.length_m <= 0 or abs(path.length_m - centre) > MATCH_TOLERANCE * centre + 20.0:
                continue
            st.paths[end] = path
        for end in (0, 1):
            if end not in st.paths and 1 - end in st.paths:
                st.paths[end] = against(net, st.paths[1 - end])


def _trimmed(path: Path) -> Path:
    """Return the path without a first or last edge that has less than ``STUB_M`` of the stretch on it.

    The matcher takes the edge nearest the end of the centre line, and at a junction that can be a side
    street the stretch only touches: its trams would turn into it across the junction to end the stretch
    there, and wait in the junction behind the cars queued in it (Damascus: 30 minutes at a level crossing
    just past the junction).
    """
    edges, lengths = list(path.edges), list(path.lengths)
    from_pos, to_pos = path.from_pos, path.to_pos
    while len(edges) > 1 and to_pos < STUB_M:
        edges.pop()
        lengths.pop()
        to_pos = lengths[-1]
    while len(edges) > 1 and lengths[0] - from_pos < STUB_M:
        edges.pop(0)
        lengths.pop(0)
        from_pos = 0.0
    if len(edges) == len(path.edges):
        return path
    return Path(edges=edges, from_pos=from_pos, to_pos=to_pos, lengths=lengths)


#: Suffix of an edge added for trams only against a one-way street.
AGAINST = "~tram"


def against(net: Any, path: Path) -> Path:
    """Return the way back along a matched path: the street's edges the other way, where it has them.

    The way back along an edge is the shortest run of up to ``BACK_EDGES`` edges from its end to its start
    that buses or trams may use, about as long as it (a carriageway split at another node, a divided road).
    Where the street is one-way the other way (trams run both ways), the way back takes an edge added for
    trams only (``AGAINST`` after the id of the edge it runs against, ``Path.against``), which
    :func:`patch_network` adds to the network.
    """
    edges: list[str] = []
    lengths: list[float] = []
    added: dict[str, str] = {}
    for eid in reversed(path.edges):
        e = net.getEdge(eid)
        back = _way_back(e)
        if back:
            edges.extend(o.getID() for o in back)
            lengths.extend(float(o.getLength()) for o in back)
        else:
            edges.append(eid + AGAINST)
            lengths.append(float(e.getLength()))
            added[eid + AGAINST] = eid
    return Path(
        edges=edges,
        from_pos=max(0.0, min(lengths[0] - path.to_pos, lengths[0])),
        to_pos=max(0.0, min(lengths[-1] - path.from_pos, lengths[-1])),
        lengths=lengths,
        against=added,
    )


#: Most edges the way back along one edge may take (a carriageway split at other nodes).
BACK_EDGES = 4
#: Longest way back along an edge, as a share of the edge's length, plus ``BACK_SLACK_M``.
BACK_SHARE = 1.3
BACK_SLACK_M = 10.0
#: Farthest the way back along an edge may run from it: the other carriageway, not a parallel street.
BACK_NEAR_M = 20.0


def _way_back(e: Any) -> list[Any]:
    """The shortest run of edges from ``e``'s end to its start for buses or trams, about as long as ``e``.

    Each edge of it keeps within ``BACK_NEAR_M`` of ``e`` (Damascus: a run round the block by side streets
    was as short, and the trams sent into it stood at their minor junctions for over an hour).
    """
    import sumolib  # noqa: PLC0415

    shape = e.getShape()

    def near(o: Any) -> bool:
        return all(sumolib.geomhelper.distancePointToPolygon(p, shape) <= BACK_NEAR_M for p in o.getShape())

    limit = BACK_SHARE * float(e.getLength()) + BACK_SLACK_M
    start, goal = e.getToNode(), e.getFromNode()
    best: list[Any] = []
    best_m = math.inf
    todo: list[tuple[Any, list[Any], float]] = [(start, [], 0.0)]
    while todo:
        node, run, m = todo.pop()
        for o in node.getOutgoing():
            if o is e or not (o.allows("bus") or o.allows("tram")) or any(o is x for x in run) or not near(o):
                continue
            total = m + float(o.getLength())
            if total > limit or total >= best_m:
                continue
            if o.getToNode() == goal:
                best, best_m = [*run, o], total
            elif len(run) + 1 < BACK_EDGES and o.getToNode() != start:
                todo.append((o.getToNode(), [*run, o], total))
    return best


def joined(edges: Sequence[Any]) -> bool:
    """Whether each edge of a matched path starts at the node where the one before it ends.

    Args:
        edges: sumolib edges, in the order a tram takes them.

    Returns:
        True when the path runs on without a gap; False when an edge starts elsewhere.
    """
    return all(
        a.getToNode().getID() == b.getFromNode().getID() for a, b in zip(edges, edges[1:], strict=False)
    )


def _road_lane(lane: Any) -> bool:
    """Whether a lane is one road vehicles drive on (not a sidewalk or a cycle lane)."""
    return bool(lane.allows("passenger") or lane.allows("bus"))


def patch_network(
    net_file: str,
    workdir: str,
    streets: Sequence[Street],
    left_hand: bool = False,
    should_stop: Callable[[], bool] | None = None,
    planned: Collection[tuple[int, int]] | None = None,
) -> int:
    """Give trams their lanes on the matched streets: change the network file in place with ``netconvert``.

    A ``mixed`` stretch lets trams use the lane next to the middle of the street (its highest index, in
    both driving sides); a ``reserved`` one adds a lane there for trams only. Each track has its own lane
    (two tracks on one lane kept each other's trams out: Damascus, 10:32): a second track the same way along
    an edge (two tracks side by side in a street) takes the next lane in, or where the street has none left
    (a sidewalk or a cycle lane is not one), a lane added for trams only. The ways trams are planned to take
    (``planned``: stretch index and end; all when not given) get their lanes first; a way no tram is planned
    to take gets a lane the street has left or is dropped. An edge added against a one-way street
    (``Path.against``) has a lane for each track on it, for trams only. Consecutive edges of a path are joined
    on those lanes. Sets ``Path.lanes``, and the lengths of the edges as built where edges were added.

    Returns:
        How many edges were changed.
    """
    import sumolib  # noqa: PLC0415

    net = sumolib.net.readNet(net_file, withInternal=False)
    # edge -> track (street index) -> its lane; lanes added to each edge.
    lanes_of: dict[str, dict[int, int]] = {}
    added: dict[str, int] = {}
    new_edges: dict[str, str] = {}  # Added for trams only -> the edge it runs against.
    ways = [(st, end, path) for st in streets for end, path in st.paths.items()]
    first = None if planned is None else set(planned)
    if first is not None:
        ways.sort(key=lambda w: (w[0].index, w[1]) not in first)  # Stable: planned ways first.
    for st, end, path in ways:
        wanted = first is None or (st.index, end) in first
        lanes: list[int] = []
        taken: dict[str, int] = {}  # Lanes this path takes, kept only when it has one on every edge.
        extra: dict[str, int] = {}
        for eid in path.edges:
            mine = lanes_of.get(eid, {})
            if st.index in mine or eid in taken:
                lanes.append(mine.get(st.index, taken.get(eid, -1)))
                continue
            e = None if eid in path.against else net.getEdge(eid)  # None: an edge added for trams only.
            n = 0 if e is None else e.getLaneNumber()
            free = (
                []
                if e is None
                else [x for x in range(n - 1, -1, -1) if x not in mine.values() and _road_lane(e.getLane(x))]
            )
            lane = free[0] if free and st.running != "reserved" else -1
            # An edge added against a one-way street only for a way a tram is planned to take: adding one
            # rebuilds its junctions' right of way and signals, which changes the cars' traffic too.
            if lane < 0 and (wanted or (st.running == "reserved" and e is not None)):
                lane = n + added.get(eid, 0) + extra.get(eid, 0)
                extra[eid] = extra.get(eid, 0) + 1
            if lane < 0:
                break
            taken[eid] = lane
            lanes.append(lane)
        if len(lanes) < len(path.edges):
            del st.paths[end]  # A way no tram is planned to take, and no lane left for it.
            continue
        for eid, lane in taken.items():
            lanes_of.setdefault(eid, {})[st.index] = lane
        new_edges.update(path.against)
        for eid, k in extra.items():
            added[eid] = added.get(eid, 0) + k
        path.lanes = lanes
    changed: dict[str, str] = {}
    for eid, mine in lanes_of.items():
        if not mine:
            continue
        if eid in new_edges:
            e = net.getEdge(new_edges[eid])
            shape = " ".join(f"{x:.2f},{y:.2f}" for x, y in reversed(e.getShape()))
            # The street's right of way: with none (a minor road), a tram yields to every side street and
            # left turn, and stood inside a Damascus junction for over an hour in steady traffic.
            changed[eid] = (
                f"<edge id={quoteattr(eid)} from={quoteattr(e.getToNode().getID())} "
                f'to={quoteattr(e.getFromNode().getID())} numLanes="{added[eid]}" '
                f'speed="{e.getSpeed():.2f}" priority="{e.getPriority()}" allow="tram" shape="{shape}"/>'
            )
            continue
        e = net.getEdge(eid)
        n = e.getLaneNumber()
        more = added.get(eid, 0)
        parts = []
        for lane in sorted(set(mine.values())):
            if lane >= n:
                parts.append(f'<lane index="{lane}" allow="tram"/>')
            else:
                allowed = sorted(set(e.getLane(lane).getPermissions()) | {"tram"})
                parts.append(f'<lane index="{lane}" allow={quoteattr(" ".join(allowed))}/>')
        size = f' numLanes="{n + more}"' if more else ""
        changed[eid] = f"<edge id={quoteattr(eid)}{size}>{''.join(parts)}</edge>"
    # A one-way street's lanes lie either side of its centre line (OSM import): beside an edge added
    # against it, they move to its right, as a two-way street's do, so that the two do not overlap.
    # Overlapping, a turn across the street from its far lane already stood in the trams' way, and in a
    # Damascus junction a turning car and a tram each waited on the other for two hours.
    for eid in sorted({new_edges[x] for x in changed if x in new_edges}):
        if eid in changed:
            changed[eid] = changed[eid].replace(
                f"<edge id={quoteattr(eid)}", f'<edge id={quoteattr(eid)} spreadType="right"', 1
            )
        else:
            changed[eid] = f'<edge id={quoteattr(eid)} spreadType="right"/>'
    if not changed:
        return 0
    edges_file = os.path.join(workdir, "trams.edg.xml")
    cons_file = os.path.join(workdir, "trams.con.xml")
    with open(edges_file, "w", encoding="utf-8") as f:
        f.write("<edges>\n")
        f.writelines(f"  {edit}\n" for edit in changed.values())
        f.write("</edges>\n")
    with open(cons_file, "w", encoding="utf-8") as f:
        f.write("<connections>\n")
        seen: set[tuple[str, str, int, int]] = set()
        for st in streets:
            for path in st.paths.values():
                for k in range(len(path.edges) - 1):
                    a, b = path.edges[k], path.edges[k + 1]
                    if (a, b, path.lanes[k], path.lanes[k + 1]) in seen:
                        continue
                    seen.add((a, b, path.lanes[k], path.lanes[k + 1]))
                    f.write(
                        f"  <connection from={quoteattr(a)} to={quoteattr(b)} "
                        f'fromLane="{path.lanes[k]}" toLane="{path.lanes[k + 1]}"/>\n'
                    )
        f.write("</connections>\n")
    out = os.path.join(workdir, "net.trams.net.xml")
    args = [network.sumo_binary("netconvert"), "-s", net_file, "-e", edges_file, "-x", cons_file, "-o", out]
    args.extend(network.REBUILD_KEEPS)
    if left_hand:
        args.append("--lefthand")
    proc = subprocess.run(  # noqa: S603 (fixed arguments)
        args, env=network.tool_env(), capture_output=True, text=True, timeout=900, check=False
    )
    if proc.returncode != 0:
        errors = [ln for ln in proc.stderr.splitlines() if ln.startswith("Error")]
        raise RuntimeError(
            f"netconvert could not add the tram lanes: {'; '.join(errors[:5]) or proc.stderr.strip()[-500:]}"
        )
    if should_stop is not None and should_stop():
        return 0
    shutil.move(out, net_file)
    if new_edges:
        # The lengths as netconvert built them (an added edge, and the junctions it reshapes): the way's
        # positions scale with them.
        built = sumolib.net.readNet(net_file, withInternal=False)
        for st in streets:
            for path in st.paths.values():
                for k, eid in enumerate(path.edges):
                    if not built.hasEdge(eid):
                        continue
                    length = float(built.getEdge(eid).getLength())
                    scale = length / path.lengths[k] if path.lengths[k] > 0 else 1.0
                    if k == 0:
                        path.from_pos = min(length, path.from_pos * scale)
                    if k == len(path.edges) - 1:
                        path.to_pos = min(length, path.to_pos * scale)
                    path.lengths[k] = length
    return len(changed)


@dataclass
class _Out:
    """A tram SUMO drives: its SUMO id, the stretch and path, and the odometer at the last step."""

    vid: str
    street: Street
    path: Path
    ratio: float
    last_m: float
    #: Index of its line (the kernel's planned lines).
    line: int = 0
    at_stop: bool = False
    #: Whether it was on the street in the reported period.
    counted: bool = False
    lost_signals_s: float = 0.0
    lost_traffic_s: float = 0.0
    #: The kernel's view of it when it was handed out, and how long SUMO has not let it in, s.
    view: Mapping[str, Any] = field(default_factory=dict)
    pending_s: float = 0.0
    #: Whether it was let in again where its whole length is on the street (``REFIT_AFTER_S``).
    refitted: bool = False
    #: Replay: first frame and samples ``[lon·1e5, lat·1e5, heading °, speed km/h]`` per frame.
    f0: int = -1
    samples: list[int] = field(default_factory=list)


@dataclass
class _LineMeasures:
    """What a tram line's trams did on the street in the reported period."""

    trams: int = 0
    delays: list[float] = field(default_factory=list)
    lost_signals_s: float = 0.0
    lost_traffic_s: float = 0.0


@dataclass
class Trams:
    """The rail kernel stepped with SUMO (``mobsim_kernels.StreetCoSim``) and its trams in SUMO.

    ``kernel`` is the kernel set at the start of the day; ``start`` runs it alone up to the road run's start.
    """

    kernel: Any
    streets: list[Street]
    begin: float
    out: dict[int, _Out] = field(default_factory=dict)
    #: Kernel errors (a deadlock, a broken safety invariant): the run goes on without trams after one.
    error: str | None = None
    #: Makes a kernel planned for the run's period alone (its warm-up, the period, its recovery), for when the
    #: day's kernel locks up before the run starts; None: no second try.
    afresh: Callable[[], Any] | None = None
    #: Why the day's kernel could not reach the run's start, when the trams started afresh instead.
    restarted: str | None = None
    #: The reported period (from, to), s; None: the whole run.
    period: tuple[float, float] | None = None
    #: The replay's frame interval and first second (``sim.frame_interval``); 0: no replay samples.
    frame_s: float = 0.0
    frame_begin: float = 0.0
    #: The kernel's planned lines' names, by index.
    names: list[str] = field(default_factory=list)
    lines: dict[int, _LineMeasures] = field(default_factory=dict)
    #: Each tram's stay on a street, for the replay: line name, first frame, samples.
    tracks: list[dict[str, Any]] = field(default_factory=list)
    #: SUMO ids of the trams that were in the run, with their line's name (for the conflicts).
    line_of: dict[str, str] = field(default_factory=dict)
    #: Whether the run looks for conflicts: the trams then get SUMO's SSM device, as the line vehicles do.
    ssm: bool = False
    #: The level crossings, by topology id, on the stretches the trams drive in the streets.
    in_street: set[str] = field(default_factory=set)
    _types: set[str] = field(default_factory=set)
    _n: int = 0
    _next_frame: float | None = None

    #: Not saved in a checkpoint: the kernel is made again and its calls played back (``KernelLog``).
    NOT_SAVED = ("kernel", "afresh")

    def record(self, path: str) -> None:
        """Record the calls that change the kernel from here on to ``path``, for checkpoints."""
        if self.error is None and not isinstance(self.kernel, KernelLog):
            with contextlib.suppress(FileNotFoundError):
                os.remove(path)
            self.kernel = KernelLog(self.kernel, path)

    def checkpoint_save(self, folder: str) -> None:
        """Put the kernel's calls so far in the checkpoint's folder."""
        if isinstance(self.kernel, KernelLog):
            self.kernel.sync()
            if os.path.exists(self.kernel.path):
                shutil.copyfile(self.kernel.path, os.path.join(folder, "kernel.log.gz"))

    def checkpoint_load(self, folder: str) -> None:
        """Bring the kernel (made afresh and run to the start) to the checkpoint: play its calls again."""
        saved = os.path.join(folder, "kernel.log.gz")
        if isinstance(self.kernel, KernelLog) and os.path.exists(saved):
            self.kernel.replay(saved)

    def after_load(self, libsumo: Any, pending: set[str]) -> None:
        """Let in again the trams that were handed out but waiting at their portal at the checkpoint.

        SUMO's saved state leaves out vehicles added but not yet in the network; each is added again where
        the kernel handed it out.
        """
        for train, o in list(self.out.items()):
            if o.vid not in pending:
                continue
            del self.out[train]
            o.street.trams -= 1
            self._insert(libsumo, train, o.street, o.path, o.view, o.line)

    def start(self) -> None:
        """Run the kernel alone until the road run starts.

        When the day's railway locks up (or breaks a safety invariant) before then, the trams start afresh
        with a kernel planned for the run's period alone (``afresh``), as a capacity period is, so a deadlock
        in the morning does not take the trams out of the evening peak (``restarted`` says why). A kernel
        error after that stops the trams (``error``).
        """
        try:
            self._ready(self.kernel)
            return
        except RuntimeError as e:
            if self.afresh is None:
                self.error = str(e)
                return
            why = str(e)
        try:
            kernel = self.afresh()
            self._ready(kernel)
        except (RuntimeError, ValueError) as e:
            self.error = f"{why}; started afresh for the peak, it could not go on either ({e})"
            return
        self.kernel = kernel
        self.restarted = why

    def _ready(self, kernel: Any) -> None:
        """Read the kernel's lines and street crossings and run it alone until the road run starts."""
        self.names = [str(x) for x in json.loads(kernel.line_names())]
        driven = [st.index for st in self.streets if st.paths]
        if driven:
            self.in_street = {str(i).split("@", 1)[0] for i in json.loads(kernel.street_crossings(driven))}
        kernel.run_until(self.begin)

    def step(self, libsumo: Any, t: float, step_s: float) -> None:
        """One road run step: report SUMO's trams to the kernel, step it, act on what it hands out."""
        if self.error is not None:
            return
        by = {s.index: s for s in self.streets}
        counted = self.period is None or self.period[0] <= t < self.period[1]
        nxt = self.frame_begin if self._next_frame is None else self._next_frame
        frame = self.frame_s > 0 and t >= nxt
        if frame:
            self._next_frame = nxt + self.frame_s
        for train, o in list(self.out.items()):
            try:
                if not libsumo.vehicle.getRoadID(o.vid):
                    # Not in yet: SUMO holds it back until the way in is safe (a minor junction too close
                    # for its speed); its distance and place mean nothing until then. It waits at the
                    # portal, so the kernel does not drive it on alone.
                    self.kernel.drive_on_street(train, 0.0, 0.0, False)
                    if counted:
                        o.street.portal_wait_s += step_s
                    o.pending_s += step_s
                    if not o.refitted and o.pending_s >= REFIT_AFTER_S - 1e-9:
                        self._refit(libsumo, train, o)
                    continue
                d = float(libsumo.vehicle.getDistance(o.vid))
            except libsumo.TraCIException:
                continue  # Gone from SUMO (arrived at the end of its way): the kernel drives it on.
            v = float(libsumo.vehicle.getSpeed(o.vid))
            at_stop = bool(int(libsumo.vehicle.getStopState(o.vid)) & 1)
            self.kernel.drive_on_street(train, (d - o.last_m) / o.ratio, v / o.ratio, at_stop)
            o.last_m = d
            self._measure(libsumo, o, t, step_s, v, at_stop, counted, frame)
        try:
            # The hook runs after SUMO's step to ``t``: step the kernel to the same time, not past it.
            while self.kernel.time() < t - 1e-6:
                self.kernel.step()
        except RuntimeError as e:
            self.error = str(e)
            for o in self.out.values():
                _remove(libsumo, o.vid)
                self._done(o)
            self.out.clear()
            return
        views = {int(x["train"]): x for x in json.loads(self.kernel.street_trains())}
        for ev in json.loads(self.kernel.street_events()):
            kind, data = next(iter(ev.items()))
            train = int(data["train"])
            if kind == "TakenBack":
                gone = self.out.pop(train, None)
                if gone is not None:
                    _remove(libsumo, gone.vid)
                    self._done(gone)
            elif kind == "HandedOut":
                st = by.get(int(data["stretch"]))
                view = views.get(train)
                path = st.paths.get(int(data["end"])) if st is not None else None
                if st is None or view is None or path is None:
                    if st is not None:
                        st.unmatched += 1
                    continue
                self._insert(libsumo, train, st, path, view, int(view.get("line", 0)))
        # Room at the portals trams come to; braking before the end of each tram's authority.
        for train, x in views.items():
            st = by.get(int(x["stretch"]))
            if st is None:
                continue
            path = st.paths.get(int(x["end"]))
            if path is None:
                continue
            if not x["out"]:
                if float(x["head_m"]) > -float(x["length_train_m"]) - 200.0:
                    free = _entry_free(libsumo, path, float(x["length_train_m"]) + ENTRY_CLEAR_M)
                    self.kernel.set_entry_open(st.index, int(x["end"]), free)
                    if not free and float(x["speed_mps"]) == 0.0 and abs(float(x["head_m"])) < 2.0:
                        st.portal_wait_s += step_s
                continue
            mine = self.out.get(train)
            if mine is None:
                continue
            # SUMO acts on the speed one step later: keep a step's run in hand.
            v_now = float(x["speed_mps"]) * mine.ratio
            room = (float(x["authority_m"]) - float(x["head_m"])) * mine.ratio - 1.0 - v_now * step_s
            cap = math.sqrt(2.0 * BRAKE_MPS2 * max(0.0, room))
            top = float(x["max_speed_mps"]) * mine.ratio
            try:
                if not libsumo.vehicle.getRoadID(mine.vid):
                    continue  # Not in yet: a lower top speed now would put its departure speed above it.
                libsumo.vehicle.setMaxSpeed(mine.vid, max(0.1, top))
                libsumo.vehicle.setSpeed(mine.vid, cap if cap < top else -1.0)
            except libsumo.TraCIException:
                continue

    def _measure(
        self,
        libsumo: Any,
        o: _Out,
        t: float,
        step_s: float,
        v: float,
        at_stop: bool,
        counted: bool,
        frame: bool,
    ) -> None:
        """One step of a tram SUMO drives: its departures from stops, time lost, and the replay's sample."""
        if counted:
            o.counted = True
        if o.at_stop and not at_stop and counted:
            # It left a stop: how late against the planned departure SUMO held it to. The stop is the one SUMO
            # says it served last; the end of a run on the street (no dwell) is an arrival, not a departure.
            try:
                past = libsumo.vehicle.getStops(o.vid, -1)
            except libsumo.TraCIException:
                past = ()
            if past and float(past[-1].duration) > 0 and float(past[-1].until) >= 0:
                self.lines.setdefault(o.line, _LineMeasures()).delays.append(t - float(past[-1].until))
        o.at_stop = at_stop
        if counted and v < sim.STANDING_MPS and not at_stop:
            tls = libsumo.vehicle.getNextTLS(o.vid)
            if sim._held_by_light(libsumo, o.vid, tls):  # noqa: SLF001 (the road run's own rule)
                o.lost_signals_s += step_s
            else:
                o.lost_traffic_s += step_s
        if frame:
            x, y = libsumo.vehicle.getPosition(o.vid)
            lon, lat = libsumo.simulation.convertGeo(x, y)
            k = int(round((t - self.frame_begin) / self.frame_s))
            if o.f0 < 0:
                o.f0 = k
            while o.f0 + len(o.samples) // 4 < k and o.samples:
                o.samples.extend(o.samples[-4:])
            o.samples.extend(
                [
                    int(round(lon * 1e5)),
                    int(round(lat * 1e5)),
                    int(round(float(libsumo.vehicle.getAngle(o.vid)))) % 360,
                    int(round(v * 3.6)),
                ]
            )

    def _done(self, o: _Out) -> None:
        """A tram left the street (or the run stopped): add what it did in the reported period to its line."""
        if o.samples:
            self.tracks.append({"line": self._name(o.line), "f0": o.f0, "s": o.samples})
        if not o.counted:
            return
        m = self.lines.setdefault(o.line, _LineMeasures())
        m.trams += 1
        m.lost_signals_s += o.lost_signals_s
        m.lost_traffic_s += o.lost_traffic_s

    def _name(self, line: int) -> str:
        return self.names[line] if 0 <= line < len(self.names) else str(line + 1)

    def finish(self) -> None:
        """At the end of the run: count the trams still on the street."""
        for o in self.out.values():
            self._done(o)
        self.out.clear()

    def line_results(self) -> list[dict[str, Any]]:
        """Per tram line, on the streets in the reported period.

        ``trams`` that drove there, ``departures`` from its stops there, ``punctuality`` (share that left at
        most ``LATE_S`` after the plan), ``mean_delay_s``, and the time lost at red lights and in traffic per
        tram.
        """
        out = []
        for line, m in sorted(self.lines.items()):
            if m.trams == 0:
                continue  # Its trams were on the street only outside the reported period.
            n = m.trams
            out.append(
                {
                    "line": self._name(line),
                    "trams": m.trams,
                    "departures": len(m.delays),
                    "punctuality": (
                        sum(1 for d in m.delays if d <= LATE_S) / len(m.delays) if m.delays else None
                    ),
                    "mean_delay_s": round(max(0.0, sum(m.delays) / len(m.delays)), 1) if m.delays else None,
                    "lost_signals_s": round(m.lost_signals_s / n, 1),
                    "lost_traffic_s": round(m.lost_traffic_s / n, 1),
                }
            )
        return out

    def _refit(self, libsumo: Any, train: int, o: _Out) -> None:
        """Let in again a tram SUMO keeps out, where its whole length is on the street (``REFIT_AFTER_S``).

        Its head is put on the first edge of its way long enough to hold all of it, its length into it:
        ahead of where the kernel has it by its length or so, more past a run of short edges. It keeps that
        lead on the street, and the kernel drives the rest when SUMO has it arrive. Stops it is put past are
        left out: there the kernel follows SUMO and leaves at once. Kept out instead, it would never come.
        """
        o.refitted = True
        head = float(o.view["head_m"]) * o.ratio
        at = o.path.fitted(head, float(o.view["length_train_m"]))
        if at <= head + 1e-6:
            return  # It fits already: it waits for room in the traffic.
        _remove(libsumo, o.vid)
        self.out.pop(train, None)
        self.line_of.pop(o.vid, None)
        self._insert(libsumo, train, o.street, o.path, o.view, o.line, at_m=at)
        again = self.out.get(train)
        if again is None:
            self._done(o)
            return
        again.refitted, again.pending_s = True, o.pending_s
        o.street.trams -= 1  # The same tram.

    def _insert(
        self,
        libsumo: Any,
        train: int,
        st: Street,
        path: Path,
        view: Mapping[str, Any],
        line: int = 0,
        at_m: float | None = None,
    ) -> None:
        kernel_len = float(view["length_m"])
        ratio = path.length_m / kernel_len if kernel_len > 0 else 1.0
        length = float(view["length_train_m"])
        vtype = f"{PREFIX}{length:.0f}"
        if vtype not in self._types:
            libsumo.vehicletype.copy("DEFAULT_VEHTYPE", vtype)
            libsumo.vehicletype.setVehicleClass(vtype, "tram")
            libsumo.vehicletype.setLength(vtype, length)
            libsumo.vehicletype.setAccel(vtype, 1.0)
            libsumo.vehicletype.setDecel(vtype, BRAKE_MPS2)
            libsumo.vehicletype.setMinGap(vtype, 2.0)
            if self.ssm:
                libsumo.vehicletype.setParameter(vtype, "has.ssm.device", "true")
            self._types.add(vtype)
        # Where its head goes: where the kernel has it, or ``at_m`` metres into the stretch (``_refit``).
        start = float(view["head_m"]) * ratio if at_m is None else at_m
        k, pos = path.at(start)
        self._n += 1
        vid = f"{PREFIX}{train}:{self._n}"
        route = f"{vid}:route"
        try:
            # It enters at its speed in the kernel, as far as the street, its top speed here and the way in
            # allow: SUMO picks the highest safe speed up to the top speed set below ("max"). A speed given
            # as a number that is unsafe (a minor junction too close) keeps it out for good, and one above
            # its top speed stops the whole run. A short stretch can be several times longer on the street
            # than in the kernel, and its speed with it.
            lane_max = libsumo.lane.getMaxSpeed(f"{path.edges[k]}_{path.lanes[k]}")
            top = float(view.get("max_speed_mps", view["speed_mps"])) * ratio
            speed = max(0.1, min(float(view["speed_mps"]) * ratio, top, lane_max))
            libsumo.route.add(route, path.edges[k:])
            libsumo.vehicle.add(
                vid,
                route,
                typeID=vtype,
                depart="now",
                departLane=str(path.lanes[k]),
                departPos=f"{pos:.2f}",
                departSpeed="max",
                arrivalPos=f"{path.to_pos:.2f}",
            )
            libsumo.vehicle.setMaxSpeed(vid, speed)
            for d, dwell, until in view.get("stops", []):
                if float(d) * ratio <= start:
                    continue  # Behind the portal or where it was handed out (SUMO would refuse it).
                # A stop at the street's end (a run ending there) is just inside it in SUMO.
                ek, ep = path.at(min(float(d) * ratio, path.length_m - 0.5))
                if ek < k:
                    continue
                libsumo.vehicle.setStop(
                    vid,
                    path.edges[ek],
                    pos=ep,
                    laneIndex=path.lanes[ek],
                    duration=float(dwell),
                    until=float(until),
                )
        except libsumo.TraCIException:
            st.unmatched += 1
            _remove(libsumo, vid)
            return
        st.trams += 1
        self.out[train] = _Out(
            vid=vid, street=st, path=path, ratio=ratio, last_m=0.0, line=line, view=dict(view)
        )
        self.line_of[vid] = self._name(line)

    def crossing_states(self) -> dict[str, str] | None:
        """Each level crossing's state now, by its topology id: ``open``, ``closing`` or ``closed``.

        The kernel has one crossing per railway section a crossing lies on (``id@section``); a crossing is
        as closed as the most closed of them. None once the kernel has stopped (``error``).

        A crossing on a stretch the trams drive in the streets is open: there the tram crosses the street in
        a junction of the traffic, which gives way to it as to any vehicle. Closed, it held cars inside the
        very junction the tram had to cross, and both stood (Damascus: a tram in a junction for the rest of
        the run; another two hours before a red closed for itself, until the railway deadlocked).
        """
        if self.error is not None:
            return None
        rank = {"open": 0, "closing": 1, "closed": 2}
        out: dict[str, str] = {}
        for x in json.loads(self.kernel.crossing_states()):
            key = str(x["id"]).split("@", 1)[0]
            state = "open" if key in self.in_street else str(x["state"])
            if rank.get(state, 0) > rank.get(out.get(key, "open"), 0) or key not in out:
                out[key] = state
        return out

    def results(self) -> list[dict[str, Any]]:
        """Per street-running stretch: trams handed to SUMO, portal waits, trams the kernel drove."""
        return [
            {
                "id": s.id,
                "line": s.line,
                "way": s.way,
                "running": s.running,
                "matched": sorted(s.paths),
                "trams": s.trams,
                "portal_wait_s": round(s.portal_wait_s, 1),
                "kernel_only": s.unmatched,
            }
            for s in self.streets
        ]


def _remove(libsumo: Any, vid: str) -> None:
    try:
        libsumo.vehicle.remove(vid)
    except libsumo.TraCIException:
        pass


def _entry_free(libsumo: Any, path: Path, need_m: float) -> bool:
    """Whether the first ``need_m`` metres of the tram's lane from the portal hold no vehicle."""
    left = need_m
    pos = path.from_pos
    for k, eid in enumerate(path.edges):
        lane = f"{eid}_{path.lanes[k]}" if path.lanes else f"{eid}_0"
        try:
            ids = libsumo.lane.getLastStepVehicleIDs(lane)
        except libsumo.TraCIException:
            return True
        for vid in ids:
            p = float(libsumo.vehicle.getLanePosition(vid))
            back = p - float(libsumo.vehicle.getLength(vid))
            if p >= pos - 1.0 and back <= pos + left:
                return False
        left -= path.lengths[k] - pos
        if left <= 0:
            return True
        pos = 0.0
    return True
