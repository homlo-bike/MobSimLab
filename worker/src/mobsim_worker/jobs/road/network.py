"""The SUMO network of a road run: netconvert, and matching drawn routes and points to its edges.

``netconvert`` reads the merged OSM file (``osm.py``) with SUMO's OSM type map: lanes, speeds, turn
restrictions, bus lanes (``--osm.lane-access``) and traffic signals from OSM (``highway=traffic_signals``,
grouped at junctions). Junctions close together are joined, as on real city maps.

The street line tool routes over the same OSM ways, so its routes are matched to the SUMO edges with
``sumolib.route.mapTrace`` (dense points, buses only), and gaps are closed with the shortest bus path. The
street line tool's router does not know every turn netconvert builds (turn lanes, joined junctions, no
U-turns), so ``mapTrace`` can return two edges in a row with no link for a bus between them; ``match`` closes
such a break with the shortest bus path, or names it (``NoBusLink``) when there is none.
"""

from __future__ import annotations

import math
import os
import signal
import subprocess  # noqa: S404 (runs SUMO's own netconvert with fixed arguments)
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any
from xml.sax.saxutils import quoteattr

from mobsim_worker.jobs.road.messages import Msg, msg

#: Spacing of the points a drawn route is cut into before matching, m.
DENSIFY_M = 12.0

#: Search radius when matching a route or a point to edges, m.
MATCH_M = 30.0

LonLat = tuple[float, float]


def sumo_home() -> str:
    """Return SUMO's installation folder (the ``eclipse-sumo`` wheel)."""
    import sumo  # noqa: PLC0415 (only in the worker image and local builds with the ``sim`` extra)

    home: str = sumo.SUMO_HOME
    return home


def sumo_binary(name: str) -> str:
    """Return the path of a SUMO program (``netconvert``, ``duarouter``, ``sumo``)."""
    return os.path.join(sumo_home(), "bin", name)


def sumo_tool(name: str) -> str:
    """Return the path of a SUMO Python tool (``randomTrips.py``, ``routeSampler.py``)."""
    return os.path.join(sumo_home(), "tools", name)


def tool_env() -> dict[str, str]:
    """Environment for SUMO programs and tools: ``SUMO_HOME`` and PROJ's data from the wheel."""
    home = sumo_home()
    return {**os.environ, "SUMO_HOME": home, "PROJ_DATA": os.path.join(home, "data", "proj")}


class Stopped(Exception):
    """The run was told to stop while a SUMO program ran; the program and its children were ended."""


class ToolTimeout(RuntimeError):
    """A SUMO program ran longer than it may; it and its children were ended."""

    def __init__(self, tool: str, timeout_s: float) -> None:
        """Keep the program's name and its time limit."""
        super().__init__(
            f"{tool} took longer than {timeout_s / 60:.0f} minutes and was stopped; "
            "try a shorter period or fewer lines"
        )
        self.tool = tool
        self.timeout_s = timeout_s


#: Seconds between checks whether a running SUMO program should be stopped.
POLL_S = 1.0


def _end(p: subprocess.Popen[str]) -> None:
    """End a program and every program it started (its own process group), then reap it."""
    try:
        os.killpg(p.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass
    try:
        p.communicate(timeout=10)
    except (subprocess.TimeoutExpired, ValueError):
        pass


def run_tool(
    args: Sequence[str],
    cwd: str,
    timeout_s: float = 1800.0,
    should_stop: Callable[[], bool] | None = None,
) -> str:
    """Run a SUMO program and return its output.

    The program runs in a process group of its own, so that the programs it starts (``randomTrips.py`` starts
    ``duarouter``) are ended with it when the run stops or the time is up.

    Args:
        args: The program and its arguments.
        cwd: Working folder.
        timeout_s: Longest time the program may run, s.
        should_stop: Asked every ``POLL_S`` seconds; when it says yes, the program is ended.

    Raises:
        Stopped: ``should_stop`` said yes.
        ToolTimeout: The program ran longer than ``timeout_s``.
        RuntimeError: The program failed; the message has the end of its output.
    """
    tool = os.path.basename(args[0] if len(args) < 2 or not args[1].endswith(".py") else args[1])
    p = subprocess.Popen(  # noqa: S603 (fixed program paths, no shell)
        list(args),
        cwd=cwd,
        env=tool_env(),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        start_new_session=True,
    )
    started = time.monotonic()
    try:
        while True:
            try:
                out, err = p.communicate(timeout=POLL_S)
                break
            except subprocess.TimeoutExpired:
                if should_stop is not None and should_stop():
                    _end(p)
                    raise Stopped(tool) from None
                if time.monotonic() - started > timeout_s:
                    _end(p)
                    raise ToolTimeout(tool, timeout_s) from None
    except BaseException:
        if p.poll() is None:
            _end(p)
        raise
    # Programs the tool started and left behind (it ended, they did not) go with it.
    try:
        os.killpg(p.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass
    if p.returncode != 0:
        tail = (err or out).strip().splitlines()[-6:]
        raise RuntimeError(f"{tool} failed: " + " ".join(tail))
    return out + err


def netconvert(
    osm_file: str,
    net_file: str,
    cwd: str,
    left_hand: bool,
    keep: Sequence[str] = (),
    should_stop: Callable[[], bool] | None = None,
    elevation: bool = False,
    node_types: Mapping[int, str] | None = None,
) -> list[str]:
    """Build the SUMO network from the OSM file.

    Args:
        osm_file: The merged OSM file.
        net_file: Where to write the network.
        cwd: Working folder.
        left_hand: Traffic drives on the left.
        keep: Edges that must not be merged with their neighbours (the depots' lanes and drives).
        should_stop: Ends netconvert when it says yes (``Stopped``).
        elevation: Read the nodes' ``ele`` tags as ground heights, so streets have their slopes (battery
            and trolleybus energy climb and regenerate on them); every node must then have one.
        node_types: SUMO junction type by OSM node (``priority_stop``, ``allway_stop``;
            ``osm.junction_controls``). Joined junctions take the type their nodes share.

    Returns:
        netconvert's warnings (the first few, for the run's notes).
    """
    args = [
        sumo_binary("netconvert"),
        "--osm-files",
        osm_file,
        "-o",
        net_file,
        "--osm.lane-access",
        "--osm.turn-lanes",
        "--geometry.remove",
        "--geometry.remove.keep-ptstops",
        "--roundabouts.guess",
        "--ramps.guess",
        "--junctions.join",
        "--tls.guess-signals",
        "--tls.join",
        "--tls.default-type",
        "actuated",
        "--keep-edges.by-vclass",
        "bus,passenger",
        "--remove-edges.isolated",
        "--output.street-names",
        "--output.original-names",
        "--no-turnarounds.except-deadend",
        "--seed",
        "1",
    ]
    if left_hand:
        args.append("--lefthand")
    if elevation:
        args.append("--osm.elevation")
    if keep:
        keep_file = os.path.join(cwd, "keep.txt")
        with open(keep_file, "w", encoding="utf-8") as f:
            f.write("\n".join(keep))
        args += ["--geometry.remove.keep-edges.input-file", keep_file]
    if node_types:
        nod_file = os.path.join(cwd, "controls.nod.xml")
        with open(nod_file, "w", encoding="utf-8") as f:
            f.write("<nodes>\n")
            for n, t in sorted(node_types.items()):
                f.write(f"    <node id={quoteattr(str(int(n)))} type={quoteattr(t)}/>\n")
            f.write("</nodes>\n")
        args += ["--node-files", nod_file]
    out = run_tool(args, cwd, should_stop=should_stop)
    return [ln for ln in out.splitlines() if ln.startswith("Warning")][:20]


def set_main_roads(
    net_file: str,
    cwd: str,
    left_hand: bool,
    mains: Sequence[tuple[Sequence[int], Sequence[int]]],
    should_stop: Callable[[], bool] | None = None,
) -> int:
    """Give the main road of each two-way stop priority over its minor streets, where netconvert did not.

    netconvert ranks the streets at a junction by their class. The planner may make a smaller street the
    main road (``JunctionSetup.main``), and OSM may map stop signs on the bigger one. Here the main road's
    edges at the junction are raised one priority above every other edge there, and the network is built
    again from itself (``netconvert -s``). Junctions already right are left alone.

    Args:
        net_file: The network, rewritten in place when anything changes.
        cwd: Working folder.
        left_hand: Traffic drives on the left.
        mains: Per junction, its OSM nodes and the OSM ways of its main road.
        should_stop: Ends netconvert when it says yes (``Stopped``).

    Returns:
        How many junctions got their main road changed.
    """
    if not mains:
        return 0
    import sumolib  # noqa: PLC0415

    from mobsim_worker.jobs.road.osm import way_of_edge  # noqa: PLC0415

    net = sumolib.net.readNet(net_file, withInternal=False)
    by_osm: dict[str, Any] = {}
    for node in net.getNodes():
        nid = node.getID()
        parts = nid[len("cluster_") :].split("_") if nid.startswith("cluster_") else [nid]
        for p in parts:
            by_osm[p] = node
    priority: dict[str, int] = {}
    changed = 0
    for nodes, ways in mains:
        node = next((by_osm[str(n)] for n in nodes if str(n) in by_osm), None)
        if node is None:
            continue
        edges = list(node.getIncoming()) + list(node.getOutgoing())
        main = [e for e in edges if way_of_edge(e.getID()) in set(ways)]
        rest = [e for e in edges if e not in main]
        if not main or not rest:
            continue
        prio = {e.getID(): priority.get(e.getID(), int(e.getPriority())) for e in edges}
        if min(prio[e.getID()] for e in main) > max(prio[e.getID()] for e in rest):
            continue
        top = max(prio.values()) + 1
        for e in main:
            priority[e.getID()] = top
        changed += 1
    if not priority:
        return 0
    edg_file = os.path.join(cwd, "main-roads.edg.xml")
    with open(edg_file, "w", encoding="utf-8") as f:
        f.write("<edges>\n")
        for eid, pr in sorted(priority.items()):
            f.write(f"    <edge id={quoteattr(eid)} priority={quoteattr(str(pr))}/>\n")
        f.write("</edges>\n")
    out_file = os.path.join(cwd, "main-roads.net.xml")
    args = [sumo_binary("netconvert"), "-s", net_file, "-e", edg_file, "-o", out_file]
    if left_hand:
        args.append("--lefthand")
    run_tool(args, cwd, should_stop=should_stop)
    os.replace(out_file, net_file)
    return changed


def densify(coords: Sequence[LonLat], step_m: float = DENSIFY_M) -> list[LonLat]:
    """Return the polyline with extra points so that none are more than ``step_m`` apart."""
    out: list[LonLat] = []
    for a, b in zip(coords, coords[1:], strict=False):
        k = 111_320.0
        d = math.hypot((b[0] - a[0]) * k * math.cos(math.radians(a[1])), (b[1] - a[1]) * k)
        n = max(1, int(d // step_m))
        out.extend((a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n))
    if coords:
        out.append(coords[-1])
    return out


class NoBusLink(Exception):
    """A matched route has no way for a bus from one edge onto the next, not even round a detour."""

    def __init__(
        self,
        from_edge: str,
        to_edge: str,
        from_street: str,
        to_street: str,
        at: LonLat,
        from_part: str | Msg | None = None,
        to_part: str | Msg | None = None,
    ) -> None:
        """Keep both edges, their street names (as text and as message parts) and where the first one ends."""
        super().__init__(f"no way for a bus from {from_street} onto {to_street}")
        self.from_edge = from_edge
        self.to_edge = to_edge
        self.from_street = from_street
        self.to_street = to_street
        self.from_part: str | Msg = from_street if from_part is None else from_part
        self.to_part: str | Msg = to_street if to_part is None else to_part
        self.at = at


@dataclass
class Placed:
    """A point placed on a route: the index of the edge in the route, the lane and the position on it."""

    index: int
    lane: str
    pos: float
    dist: float


def _keep_allowed_outgoing(net: Any) -> None:
    """Make each edge keep its links per vehicle class instead of working them out on every call.

    ``mapTrace`` searches the network hundreds of thousands of times for a city's lines, and each step of
    each search asks an edge for the links a bus may take (``getAllowedOutgoing``), which sumolib builds
    afresh every time from all lanes and connections: half of the planning time of an 8-line run. The links
    do not change once the network is read, so each edge keeps them.
    """
    for edge in net.getEdges():
        compute = edge.getAllowedOutgoing
        kept: dict[Any, Any] = {}

        def allowed(v_class: Any, _compute: Any = compute, _kept: dict[Any, Any] = kept) -> Any:
            if v_class not in _kept:
                _kept[v_class] = _compute(v_class)
            return _kept[v_class]

        edge.getAllowedOutgoing = allowed


class RoadNet:
    """The SUMO network, read with sumolib, and the helpers that place routes and points on it."""

    def __init__(self, net_file: str) -> None:
        """Read the network (with internal lanes off; shapes in metres) and its signal programs."""
        import sumolib  # noqa: PLC0415

        self.net: Any = sumolib.net.readNet(net_file, withInternal=False, withPrograms=True)
        self._sumolib = sumolib
        self._paths: dict[tuple[str, str], tuple[str, ...] | None] = {}
        self._junctions: dict[tuple[int, int], list[Any]] | None = None
        _keep_allowed_outgoing(self.net)

    def xy(self, p: LonLat) -> tuple[float, float]:
        """Return network coordinates of a point."""
        x, y = self.net.convertLonLat2XY(p[0], p[1])
        return float(x), float(y)

    def lonlat(self, x: float, y: float) -> LonLat:
        """Return ``[lon, lat]`` of network coordinates."""
        lon, lat = self.net.convertXY2LonLat(x, y)
        return float(lon), float(lat)

    def edge(self, edge_id: str) -> Any:
        """Return an edge by id."""
        return self.net.getEdge(edge_id)

    def has_edge(self, edge_id: str) -> bool:
        """Whether the network has an edge."""
        return bool(self.net.hasEdge(edge_id))

    def bus_lane(self, edge: Any) -> Any | None:
        """Return the kerb-most lane of an edge a bus may use, or None."""
        for lane in edge.getLanes():
            if lane.allows("bus"):
                return lane
        return None

    def match(self, coords: Sequence[LonLat]) -> list[str]:
        """Match a drawn route to bus edges, in order; empty when it cannot be matched.

        Raises:
            NoBusLink: Two edges of the match follow each other with no bus path between them.
        """
        trace = [self.xy(p) for p in densify(coords)]
        if len(trace) < 2:
            return []
        edges = self._sumolib.route.mapTrace(
            trace, self.net, MATCH_M, fillGaps=2000, gapPenalty=5000, vClass="bus", direction=True
        )
        return self.connect([e.getID() for e in edges])

    def connect(self, edges: Sequence[str]) -> list[str]:
        """Return the edges with every break between two of them closed by the shortest bus path.

        ``mapTrace`` jumps from one edge to the next when no bus path between them is shorter than its gap
        limit (a turn netconvert does not allow, such as a U-turn or a banned turn), and SUMO refuses such a
        route ("no connection between edge … and edge …").

        Raises:
            NoBusLink: There is no bus path at all between two edges that follow each other.
        """
        out: list[str] = []
        for e in edges:
            if not out or out[-1] == e or self.follows(out[-1], e):
                if not out or out[-1] != e:
                    out.append(e)
                continue
            gap = self.path(out[-1], e)
            if gap is None:
                a, b = self.edge(out[-1]), self.edge(e)
                x, y = a.getToNode().getCoord()
                raise NoBusLink(
                    out[-1],
                    e,
                    self.street(a),
                    self.street(b),
                    self.lonlat(x, y),
                    self.street_part(a),
                    self.street_part(b),
                )
            out.extend(gap[1:])
        return out

    def junction_near(self, p: LonLat, within_m: float = 25.0) -> tuple[str, str, LonLat] | None:
        """Return the junction nearest a point: its id, the streets that meet there, and where it is.

        Only nodes where three or more streets' edges meet count (not a bend or a lane change point), within
        ``within_m`` of the point. None when there is none.
        """
        cell = 50.0
        if self._junctions is None:
            grid: dict[tuple[int, int], list[Any]] = {}
            for n in self.net.getNodes():
                ends = {e.getFromNode().getID() for e in n.getIncoming()}
                ends |= {e.getToNode().getID() for e in n.getOutgoing()}
                if len(ends - {n.getID()}) < 3:
                    continue
                x, y = n.getCoord()[:2]
                grid.setdefault((int(x // cell), int(y // cell)), []).append(n)
            self._junctions = grid
        x, y = self.xy(p)
        best: tuple[float, Any] | None = None
        cx, cy = int(x // cell), int(y // cell)
        for i in (cx - 1, cx, cx + 1):
            for j in (cy - 1, cy, cy + 1):
                for n in self._junctions.get((i, j), ()):
                    nx, ny = n.getCoord()[:2]
                    d = math.hypot(nx - x, ny - y)
                    if d <= within_m and (best is None or d < best[0]):
                        best = (d, n)
        if best is None:
            return None
        node = best[1]
        names = sorted(
            {str(e.getName() or "").strip() for e in (*node.getIncoming(), *node.getOutgoing())} - {""}
        )
        nx, ny = node.getCoord()[:2]
        return str(node.getID()), " / ".join(names), self.lonlat(nx, ny)

    def street_near(self, p: LonLat, within_m: float = 30.0) -> tuple[str, str] | None:
        """Return the street nearest a point: what tells it apart (its name, else its edge) and its name."""
        x, y = self.xy(p)
        near = self.net.getNeighboringEdges(x, y, within_m)
        if not near:
            return None
        edge = min(near, key=lambda ed: (ed[1], ed[0].getID()))[0]
        name = str(edge.getName() or "").strip()
        return name or str(edge.getID()).lstrip("-").split("#")[0], name

    def street(self, edge: Any) -> str:
        """Name an edge for a planner: its street name, or the OSM way it comes from."""
        name = str(edge.getName() or "").strip()
        if name:
            return name
        way = edge.getID().lstrip("-").split("#")[0]
        return f"an unnamed street (OSM way {way})"

    def street_part(self, edge: Any) -> str | Msg:
        """Name an edge as a part of a message: its street name, or a message naming the OSM way."""
        name = str(edge.getName() or "").strip()
        if name:
            return name
        return msg("road.part.unnamedStreet", way=edge.getID().lstrip("-").split("#")[0])

    def path(self, a: str, b: str) -> list[str] | None:
        """Return the shortest bus path from edge ``a`` to edge ``b`` (both included), or None.

        Paths are kept: every vehicle of a line asks for the same few (the end of its circuit back to the
        start, for each trip), and each search walks a city's whole network.
        """
        if a == b:
            return [a]
        key = (a, b)
        if key not in self._paths:
            route, _ = self.net.getShortestPath(self.edge(a), self.edge(b), vClass="bus")
            self._paths[key] = tuple(e.getID() for e in route) if route else None
        found = self._paths[key]
        return list(found) if found is not None else None

    def follows(self, a: str, b: str) -> bool:
        """Whether a bus may drive from the end of edge ``a`` straight onto edge ``b``."""
        ea = self.edge(a)
        return any(e.getID() == b for e in ea.getAllowedOutgoing("bus"))

    def join(self, route: list[str], piece: Sequence[str]) -> bool:
        """Append ``piece`` to ``route``, closing a gap with the shortest bus path; False if impossible."""
        if not piece:
            return True
        if not route:
            route.extend(piece)
            return True
        first = piece[0]
        if route[-1] == first:
            route.extend(piece[1:])
            return True
        if self.follows(route[-1], first):
            route.extend(piece)
            return True
        gap = self.path(route[-1], first)
        if gap is None:
            return False
        route.extend(gap[1:])
        route.extend(piece[1:])
        return True

    def place(self, route: Sequence[str], p: LonLat, start: int, look_ahead: int = 60) -> Placed | None:
        """Place a point on the route at or after edge index ``start``: the first edge that passes close by.

        Returns:
            Where it is, or None when no edge of the route passes within ``MATCH_M``.
        """
        x, y = self.xy(p)
        best: Placed | None = None
        for i in range(start, min(len(route), start + look_ahead)):
            lane = self.bus_lane(self.edge(route[i]))
            if lane is None:
                continue
            pos, dist = lane.getClosestLanePosAndDist((x, y))
            if dist <= MATCH_M and (best is None or dist < best.dist - 5.0):
                best = Placed(i, lane.getID(), float(pos), float(dist))
                if dist < 8.0:
                    break
            elif best is not None and dist > MATCH_M:
                break
        return best

    def lane_pos(self, edge_id: str, p: LonLat) -> tuple[str, float] | None:
        """Return the bus lane of an edge and the position on it nearest to a point."""
        lane = self.bus_lane(self.edge(edge_id))
        if lane is None:
            return None
        pos, _ = lane.getClosestLanePosAndDist(self.xy(p))
        return lane.getID(), float(pos)
