"""Street line networks and headways designed from a demand run (ADR-0049).

The method follows the transit route network design literature (Guihaire & Hao 2008, *Transportation Research
A* 42(10); Mandl 1980; Fan & Machemehl 2006) and PTV Visum's line construction procedure:

1. **Candidate lines.** The strongest zone pairs of the demand run's day (car and public transport trips
   of every period, both directions) are joined by the fastest way on the streets open to buses. A
   candidate that winds more than the routing rules allow, or is shorter than four stop spacings, is
   dropped, and so is one that runs mostly on the streets of a stronger candidate. Stops are placed along
   it at the mode's stop spacing, and at the stop of every zone it passes.
2. **Search.** A genetic algorithm with a seeded random generator chooses a set of candidates and a
   headway for each from the headways offered. A set over the fleet limit (vehicles in service at the
   busiest time) or the operating cost limit is repaired: a random line runs less often, or goes.
3. **Scoring.** Every set is scored on the trips of the whole day, period by period: in the morning and
   evening peaks the new lines run at their peak headway, in the other periods at the off-peak headway, and
   the kept lines at their own headway of the period. The figures are the day's trips weighted together:
   the mean door-to-door journey time (walk,
   wait and ride, the fastest of walking and the lines by the demand model's perceived cost), the changes
   per trip that takes a line, the share of trip ends within the mode's walk to a stop, and the operating
   cost a year of the new lines. Each is turned into a number from 0 (best) to 1 before the planner's
   weights apply:

   - journey time over that of the starting network (the kept lines, or no street lines at all);
   - changes per trip over 2;
   - one minus the coverage;
   - the operating cost over the cost limit, or over the cost of the fleet limit running all day.

The paths are the shortest by perceived cost (walk and wait weighted, a penalty per change, half the
headway as the wait), not the Spiess–Florian optimal strategies of the demand model: thousands of sets are
scored, and the shortest path is what a search can afford. Running times use the streets' legal speed times
``demand.road.free_flow_share``, capped at the mode's top speed, with the mode's dwell at every stop. The
street line tool lays the exact route of a saved option on the streets (turn rules, one-way streets).
"""

from __future__ import annotations

import math
import random
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

import numpy as np
from numpy.typing import NDArray
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra

from mobsim_worker.demand.inputs import Bundle, Floats, InputError
from mobsim_worker.demand.network import UNREACHABLE, Projection, active_network, graph, nearest, skim

#: Street modes the design draws lines of.
STREET_MODES = ("bus", "brt", "trolleybus", "intercity_bus")
#: Most zone pairs candidate lines are drawn between (the strongest).
MAX_PAIRS = 400
#: Most candidate lines kept.
MAX_CANDIDATES = 150
#: Two candidates sharing more than this share of their streets are one: the weaker goes.
OVERLAP_MAX = 0.7
#: A candidate is at least this many stop spacings long.
MIN_SPACINGS = 4
#: Changes per trip that score 1 (the worst).
TRANSFERS_SCALE = 2.0
#: Zone origins routed at once (memory: origins × graph vertices).
CHUNK = 128
#: A cost that stands for an edge of no cost (scipy reads a stored zero as no edge).
TINY = 1e-6

Ints = NDArray[np.int64]


@dataclass(frozen=True)
class Settings:
    """What the planner set, and the mode's and project's values the API sent with them."""

    mode: str
    keep_existing: bool
    fleet_limit: int | None
    cost_limit: float | None
    headways_min: list[float]
    weights: dict[str, float]
    options: int
    max_lines: int
    seed: int
    population: int
    generations: int
    dwell_s: float
    layover_min: float
    max_speed_kmh: float
    catchment_m: float
    stop_spacing_m: float
    spare_share: float
    opex_vehicle_hour_usd: float
    overhead_share: float
    days_per_year: float
    service_hours: float
    peak_hours: float
    off_peak_factor: float
    directness_max: float

    @classmethod
    def of(cls, raw: dict[str, Any]) -> Settings:
        """Read and check the run's settings.

        Raises:
            InputError: A setting is missing or out of range; the message says which.
        """

        def num(key: str, src: dict[str, Any], lo: float, hi: float, default: float | None = None) -> float:
            v = src.get(key, default)
            if not isinstance(v, (int, float)) or isinstance(v, bool) or not math.isfinite(v):
                raise InputError(f"the line design setting {key!r} must be a number")
            if v < lo or v > hi:
                raise InputError(f"the line design setting {key!r} must be from {lo} to {hi}")
            return float(v)

        def maybe(key: str, lo: float, hi: float) -> float | None:
            return None if raw.get(key) is None else num(key, raw, lo, hi)

        mode = str(raw.get("mode") or "bus")
        if mode not in STREET_MODES:
            raise InputError(f"lines can be designed for {', '.join(STREET_MODES)}, not {mode!r}")
        fleet = maybe("fleet_limit", 1, 5000)
        cost = maybe("cost_limit", 1, 1e13)
        if fleet is None and cost is None:
            raise InputError("give a fleet limit, an operating cost limit or both")
        hw = raw.get("headways_min")
        if not isinstance(hw, list) or not hw or len(hw) > 12:
            raise InputError("give from one to twelve headways to choose from")
        for h in hw:
            if not isinstance(h, (int, float)) or isinstance(h, bool) or not 1 <= h <= 240:
                raise InputError("every headway must be a number of minutes from 1 to 240")
        headways = sorted({float(h) for h in hw})
        w_raw = raw.get("weights")
        w: dict[str, Any] = w_raw if isinstance(w_raw, dict) else {}
        weights = {k: num(k, w, 0, 100, 1.0) for k in ("time", "transfers", "coverage", "cost")}
        if sum(weights.values()) <= 0:
            raise InputError("at least one of the weights must be above 0")
        v_raw = raw.get("values")
        v: dict[str, Any] = v_raw if isinstance(v_raw, dict) else {}
        return cls(
            mode=mode,
            keep_existing=bool(raw.get("keep_existing", True)),
            fleet_limit=None if fleet is None else int(fleet),
            cost_limit=cost,
            headways_min=headways,
            weights=weights,
            options=int(num("options", raw, 1, 10, 5)),
            max_lines=int(num("max_lines", raw, 1, 40, 12)),
            seed=int(num("seed", raw, 0, 2**31 - 1, 1)),
            population=int(num("population", raw, 4, 200, 24)),
            generations=int(num("generations", raw, 1, 500, 30)),
            dwell_s=num("dwell_s", v, 0, 600, 30),
            layover_min=num("layover_min", v, 0, 120, 5),
            max_speed_kmh=num("max_speed_kmh", v, 5, 200, 60),
            catchment_m=num("catchment_m", v, 50, 5000, 400),
            stop_spacing_m=num("stop_spacing_m", v, 50, 20000, 400),
            spare_share=num("spare_share", v, 0, 1, 0.15),
            opex_vehicle_hour_usd=num("opex_vehicle_hour_usd", v, 0, 10000, 90),
            overhead_share=num("overhead_share", v, 0, 5, 0.1),
            days_per_year=num("days_per_year", v, 1, 366, 300),
            service_hours=num("service_hours", v, 1, 24, 19.5),
            peak_hours=num("peak_hours", v, 0, 24, 5),
            off_peak_factor=num("off_peak_factor", v, 1, 10, 2),
            directness_max=num("directness_max", v, 1, 10, 1.6),
        )


@dataclass
class BusGraph:
    """The streets a bus may use, both ways, with running seconds per link."""

    nodes: Floats  # (N, 2) lon, lat
    xy: Floats  # (N, 2) m
    a: Ints
    b: Ints
    length_m: Floats
    time_s: Floats
    matrix: csr_matrix  # time, symmetric


@dataclass
class Candidate:
    """A possible line: its street nodes end to end, its stops (street nodes) and its running time one way."""

    path: list[int]
    stops: list[int]
    length_m: float
    #: Seconds between consecutive stops, with the dwell at the stop arrived at (the last stop has none).
    run_s: list[float]
    #: Trips of the zone pair it was drawn for, both directions.
    flow: float


@dataclass
class FixedLine:
    """One direction of a line of the bundle that every design keeps: stops index the evaluation's stops."""

    stops: list[int]
    run_s: list[float]
    headway_s: float


#: A line as the evaluation graph takes it: stops, running seconds between them, headway (s), and whether it
#: also runs back the same way (a candidate) or is one direction only (a pattern of the bundle).
GraphLine = tuple[list[int], list[float], float, bool]


@dataclass
class Metrics:
    """What a design achieves on the day's trips, and what its new lines cost."""

    journey_min: float
    transfers: float
    transit_share: float
    coverage: float
    operating_cost: float
    fleet: int
    fleet_with_spares: int
    vehicle_hours_day: float
    route_km: float

    def shown(self) -> dict[str, float]:
        """The figures as the result shows them."""
        return {
            "journey_min": round(self.journey_min, 2),
            "transfers_per_transit_trip": round(self.transfers, 3),
            "transit_share_pct": round(100 * self.transit_share, 1),
            "coverage_pct": round(100 * self.coverage, 1),
            "operating_cost_year": round(self.operating_cost),
            "fleet": self.fleet,
            "fleet_with_spares": self.fleet_with_spares,
            "vehicle_hours_day": round(self.vehicle_hours_day, 1),
            "route_km": round(self.route_km, 2),
        }


@dataclass
class Scored:
    """A design (candidate index → headway index), its figures and its score (lower is better)."""

    genes: dict[int, int]
    metrics: Metrics
    parts: dict[str, float]
    score: float


#: The demand model's periods in which the new lines run at their peak headway.
PEAK_PERIODS = frozenset({"am", "pm"})


@dataclass
class Period:
    """A period of the demand run's day: its name, its car and public transport trips, and if it is a peak."""

    name: str
    trips: Floats
    peak: bool


@dataclass
class Problem:
    """Everything the search scores designs against."""

    settings: Settings
    bundle: Bundle
    demand: Floats  # (Z, Z) trips of the whole day
    #: The trips of each period of the day, (Z, Z), the peaks marked.
    periods: list[Period]
    candidates: list[Candidate]
    #: The kept lines of each period, at their headway in it.
    fixed: dict[str, list[FixedLine]]
    #: Evaluation stops as street nodes (-1 for a kept stop not on a street node) and positions.
    stop_lonlat: Floats
    #: Index of each candidate stop node in the evaluation stops.
    stop_of_node: dict[int, int]
    #: Walk from each zone to each stop and between stops, m (UNREACHABLE: none), and zone to zone, s.
    zone_stop_m: Floats
    stop_stop_m: Floats
    zone_walk_s: Floats
    graph: BusGraph
    reference: Metrics | None = None
    cost_scale: float = 1.0
    rate_per_hour: float = 0.0
    notes: list[str] = field(default_factory=list)


def bus_graph(bundle: Bundle, proj: Projection, s: Settings) -> BusGraph:
    """The streets open to cars (buses go where cars go), both ways, timed at the capped free-flow speed.

    Raises:
        InputError: No street is open to cars.
    """
    st = bundle.streets
    ok = st.car_fwd | st.car_bwd
    if not ok.any():
        raise InputError("no street in the model area is open to buses")
    a, b = st.a[ok], st.b[ok]
    speed = np.minimum(st.speed_kmh[ok] * bundle.values["demand.road.free_flow_share"], s.max_speed_kmh)
    t = st.length_m[ok] / (np.maximum(speed, 5.0) / 3.6)
    n = len(st.nodes)
    # Parallel links: the fastest one.
    keep: dict[tuple[int, int], int] = {}
    for i, (u, v) in enumerate(zip(a.tolist(), b.tolist(), strict=True)):
        if u == v:
            continue
        k = (min(u, v), max(u, v))
        if k not in keep or t[i] < t[keep[k]]:
            keep[k] = i
    idx = np.fromiter(keep.values(), dtype=np.int64)
    aa, bb, tt = a[idx], b[idx], t[idx]
    m = csr_matrix(
        (np.concatenate([tt, tt]), (np.concatenate([aa, bb]), np.concatenate([bb, aa]))), shape=(n, n)
    )
    return BusGraph(
        nodes=st.nodes,
        xy=proj.xy(st.nodes),
        a=aa,
        b=bb,
        length_m=st.length_m[ok][idx],
        time_s=tt,
        matrix=m,
    )


def _path(pred: NDArray[np.int32], target: int) -> list[int]:
    """Nodes from the Dijkstra source to ``target`` along the predecessors; empty if unreachable."""
    out = [target]
    while pred[out[-1]] >= 0:
        out.append(int(pred[out[-1]]))
        if len(out) > len(pred):
            return []
    return out[::-1]


def _link_lookup(g: BusGraph) -> dict[tuple[int, int], tuple[float, float]]:
    """Length and running seconds of each street link, both ways."""
    out: dict[tuple[int, int], tuple[float, float]] = {}
    for u, v, ln, t in zip(g.a.tolist(), g.b.tolist(), g.length_m.tolist(), g.time_s.tolist(), strict=True):
        out[(u, v)] = (ln, t)
        out[(v, u)] = (ln, t)
    return out


def place_stops(path: list[int], g: BusGraph, spacing_m: float, must: set[int]) -> list[int]:
    """Stops along a path: both ends, every node in ``must``, and a node about every ``spacing_m`` between."""
    if len(path) < 2:
        return list(path)
    seg = np.hypot(*(g.xy[path[1:]] - g.xy[path[:-1]]).T)
    at = np.concatenate([[0.0], np.cumsum(seg)])
    stops = [0]
    last = 0.0
    for i in range(1, len(path) - 1):
        if path[i] in must and at[i] - last >= 0.4 * spacing_m:
            stops.append(i)
            last = float(at[i])
        elif at[i] - last >= spacing_m:
            # The node nearest the spacing mark: this one or the one before.
            j = i if abs(at[i] - last - spacing_m) <= abs(at[i - 1] - last - spacing_m) else i - 1
            if j > stops[-1]:
                stops.append(j)
                last = float(at[j])
    if at[-1] - last < 0.4 * spacing_m and len(stops) > 1:
        stops.pop()
    stops.append(len(path) - 1)
    return [path[i] for i in stops]


def candidates(
    demand: Floats,
    zone_node: Ints,
    zone_ok: NDArray[np.bool_],
    g: BusGraph,
    s: Settings,
    should_stop: Callable[[], bool],
) -> list[Candidate]:
    """Candidate lines between the strongest zone pairs (see the module's docstring)."""
    flow = demand + demand.T
    iu, ju = np.triu_indices(len(flow), k=1)
    w = flow[iu, ju]
    ok = (w > 0) & zone_ok[iu] & zone_ok[ju] & (zone_node[iu] != zone_node[ju])
    iu, ju, w = iu[ok], ju[ok], w[ok]
    straight = np.hypot(*(g.xy[zone_node[iu]] - g.xy[zone_node[ju]]).T)
    min_len = MIN_SPACINGS * s.stop_spacing_m
    long_enough = straight >= min_len
    iu, ju, w, straight = iu[long_enough], ju[long_enough], w[long_enough], straight[long_enough]
    order = np.argsort(-w, kind="stable")[:MAX_PAIRS]
    if not len(order):
        return []
    links = _link_lookup(g)
    paths = _paths(g, [(int(zone_node[iu[k]]), int(zone_node[ju[k]])) for k in order], should_stop)
    zone_nodes = {int(zone_node[z]) for z in np.flatnonzero(zone_ok)}
    out: list[Candidate] = []
    kept_sets: list[set[int]] = []
    for k in order:
        if should_stop():
            break
        p = paths.get((int(zone_node[iu[k]]), int(zone_node[ju[k]])), [])
        if len(p) < 2:
            continue
        length = float(sum(links[(u, v)][0] for u, v in zip(p[:-1], p[1:], strict=True)))
        if length < min_len or length > s.directness_max * float(straight[k]):
            continue
        nodes = set(p)
        if any(len(nodes & o) > OVERLAP_MAX * min(len(nodes), len(o)) for o in kept_sets):
            continue
        stops = place_stops(p, g, s.stop_spacing_m, zone_nodes)
        if len(stops) < 2:
            continue
        run = _run_s(p, stops, links, s.dwell_s)
        out.append(Candidate(path=p, stops=stops, length_m=length, run_s=run, flow=float(w[k])))
        kept_sets.append(nodes)
        if len(out) >= MAX_CANDIDATES:
            break
    return out


#: Street nodes routed from at once when drawing candidates (memory: sources × street nodes).
SOURCE_CHUNK = 32


def _paths(
    g: BusGraph, pairs: list[tuple[int, int]], should_stop: Callable[[], bool]
) -> dict[tuple[int, int], list[int]]:
    """The fastest path between each pair of street nodes (absent where there is none)."""
    by_source: dict[int, list[int]] = {}
    for a, b in pairs:
        by_source.setdefault(a, []).append(b)
    sources = sorted(by_source)
    out: dict[tuple[int, int], list[int]] = {}
    for c0 in range(0, len(sources), SOURCE_CHUNK):
        if should_stop():
            break
        chunk = sources[c0 : c0 + SOURCE_CHUNK]
        _, pred = dijkstra(g.matrix, directed=False, indices=chunk, return_predecessors=True)
        for row, a in enumerate(chunk):
            for b in by_source[a]:
                path = _path(pred[row], b)
                if len(path) >= 2 and path[0] == a:
                    out[(a, b)] = path
    return out


def _run_s(
    path: list[int], stops: list[int], links: dict[tuple[int, int], tuple[float, float]], dwell_s: float
) -> list[float]:
    """Running seconds between consecutive stops of a path, with the dwell at every stop but the last."""
    at_stop = set(stops)
    out: list[float] = []
    acc = 0.0
    for u, v in zip(path[:-1], path[1:], strict=True):
        acc += links[(u, v)][1]
        if v in at_stop:
            out.append(acc + (dwell_s if v != stops[-1] else 0.0))
            acc = 0.0
    return out


def cycle_min(c: Candidate, s: Settings) -> float:
    """Minutes round the line: there and back with the dwell at the first stop, and a layover at both ends."""
    return 2.0 * (sum(c.run_s) + s.dwell_s) / 60.0 + 2.0 * s.layover_min


def line_cost(c: Candidate, headway_min: float, p: Problem) -> tuple[int, float, float]:
    """Vehicles in peak service, vehicle-hours a weekday and operating cost a year of one line."""
    s = p.settings
    cyc = cycle_min(c, s)
    peak = math.ceil(cyc / headway_min - 1e-9)
    off = math.ceil(cyc / (headway_min * s.off_peak_factor) - 1e-9)
    hours = peak * s.peak_hours + off * max(0.0, s.service_hours - s.peak_hours)
    return peak, hours, hours * s.days_per_year * p.rate_per_hour


@dataclass
class _Graph:
    """The evaluation graph of one design, and what each edge is."""

    matrix: csr_matrix
    keys: Ints  # sorted a * N + b
    real_s: Floats  # aligned with keys
    board: Floats  # aligned with keys
    n: int


def _eval_graph(p: Problem, lines: list[GraphLine]) -> _Graph:
    """The graph: origins, destinations, stops, and a vertex per stop of each line and direction."""
    st = p.bundle.values
    nz = len(p.demand)
    ns = len(p.stop_lonlat)
    speed = st["demand.walk_speed_kmh"] / 3.6
    w_walk, w_wait = st["demand.mode.walk_weight"], st["demand.mode.wait_weight"]
    penalty = st["demand.mode.transfer_penalty_min"] * 60.0
    reach = p.settings.catchment_m * st["demand.transit.access_factor"]
    a_l: list[NDArray[Any]] = []
    b_l: list[NDArray[Any]] = []
    c_l: list[NDArray[Any]] = []
    r_l: list[NDArray[Any]] = []
    f_l: list[NDArray[Any]] = []

    def add(a: NDArray[Any], b: NDArray[Any], cost: NDArray[Any], real: NDArray[Any], board: float) -> None:
        a_l.append(np.asarray(a, dtype=np.int64))
        b_l.append(np.asarray(b, dtype=np.int64))
        c_l.append(np.maximum(np.asarray(cost, dtype=np.float64), TINY))
        r_l.append(np.asarray(real, dtype=np.float64))
        f_l.append(np.full(len(np.atleast_1d(a)), board))

    zi, si = np.nonzero(p.zone_stop_m <= reach)
    sec = p.zone_stop_m[zi, si] / speed
    add(zi, 2 * nz + si, w_walk * sec, sec, 0.0)
    add(2 * nz + si, nz + zi, w_walk * sec, sec, 0.0)
    ta, tb = np.nonzero(p.stop_stop_m <= st["demand.transit.transfer_max_m"])
    keep = ta != tb
    ta, tb = ta[keep], tb[keep]
    sec = p.stop_stop_m[ta, tb] / speed
    add(2 * nz + ta, 2 * nz + tb, w_walk * sec, sec, 0.0)
    nxt = 2 * nz + ns
    for stops, run, hw_s, both in lines:
        ways = ((stops, run), (stops[::-1], run[::-1])) if both else ((stops, run),)
        for seq, rs in ways:
            k = len(seq)
            route = np.arange(nxt, nxt + k)
            nxt += k
            stop_v = 2 * nz + np.asarray(seq, dtype=np.int64)
            # Board anywhere but the last stop, alight anywhere but the first, ride between.
            wait = 0.5 * hw_s
            add(stop_v[:-1], route[:-1], np.full(k - 1, w_wait * wait + penalty), np.full(k - 1, wait), 1.0)
            add(route[1:], stop_v[1:], np.zeros(k - 1), np.zeros(k - 1), 0.0)
            add(route[:-1], route[1:], np.asarray(rs), np.asarray(rs), 0.0)
    a = np.concatenate(a_l)
    b = np.concatenate(b_l)
    cost = np.concatenate(c_l)
    real = np.concatenate(r_l)
    board = np.concatenate(f_l)
    key = a * nxt + b
    # One edge per pair of vertices (a stop met twice by a line in a loop): the cheapest.
    order = np.lexsort((cost, key))
    key, a, b, cost, real, board = key[order], a[order], b[order], cost[order], real[order], board[order]
    first = np.ones(len(key), dtype=bool)
    first[1:] = key[1:] != key[:-1]
    key, a, b, cost, real, board = key[first], a[first], b[first], cost[first], real[first], board[first]
    m = csr_matrix((cost, (a, b)), shape=(nxt, nxt))
    return _Graph(matrix=m, keys=key, real_s=real, board=board, n=nxt)


def _along(pred: NDArray[np.int32], g: _Graph) -> tuple[Floats, Floats]:
    """Real seconds and boardings from each row's source to every vertex, summed along the predecessors.

    Pointer doubling: after round k every vertex holds the sum over its last 2^k edges and points 2^k back.
    """
    rows, n = pred.shape
    idx = np.arange(n)[None, :]
    has = pred >= 0
    key = np.where(has, pred.astype(np.int64) * g.n + idx, -1)
    at = np.clip(np.searchsorted(g.keys, key), 0, len(g.keys) - 1)
    real = np.where(has, g.real_s[at], 0.0)
    board = np.where(has, g.board[at], 0.0)
    # Vertex n is a sink that points to itself and adds nothing.
    anc = np.where(has, pred, n).astype(np.int64)
    real = np.concatenate([real, np.zeros((rows, 1))], axis=1)
    board = np.concatenate([board, np.zeros((rows, 1))], axis=1)
    anc = np.concatenate([anc, np.full((rows, 1), n)], axis=1)
    for _ in range(max(1, math.ceil(math.log2(n + 1)))):
        real = real + np.take_along_axis(real, anc, axis=1)
        board = board + np.take_along_axis(board, anc, axis=1)
        anc = np.take_along_axis(anc, anc, axis=1)
        if (anc == n).all():
            break
    return real[:, :n], board[:, :n]


def _paths_of(p: Problem, lines: list[GraphLine]) -> tuple[Floats, Floats, NDArray[np.bool_]]:
    """Door-to-door seconds, boardings and whether a line is used, zone to zone, with these lines."""
    nz = len(p.demand)
    w_walk = p.bundle.values["demand.mode.walk_weight"]
    walk_perceived = w_walk * p.zone_walk_s
    time_s = p.zone_walk_s.copy()
    boards = np.zeros_like(time_s)
    uses = np.zeros(time_s.shape, dtype=bool)
    if lines:
        g = _eval_graph(p, lines)
        for c0 in range(0, nz, CHUNK):
            src = np.arange(c0, min(nz, c0 + CHUNK))
            dist, pred = dijkstra(g.matrix, directed=True, indices=src, return_predecessors=True)
            real, board = _along(pred, g)
            pt = dist[:, nz : 2 * nz]
            better = np.isfinite(pt) & (pt < walk_perceived[src]) & (board[:, nz : 2 * nz] > 0)
            uses[src] = better
            time_s[src] = np.where(better, real[:, nz : 2 * nz], time_s[src])
            boards[src] = np.where(better, board[:, nz : 2 * nz], 0.0)
    return time_s, boards, uses


def evaluate(p: Problem, genes: dict[int, int]) -> Metrics:
    """The figures of a design over the day: the kept lines and the chosen candidates at their headways.

    Each period is scored with the lines as they run in it; periods whose lines run alike share one search.
    """
    s = p.settings
    new: list[tuple[list[int], list[float], float]] = []
    fleet = 0
    spares = 0
    hours = 0.0
    cost = 0.0
    km = 0.0
    for ci, hi in sorted(genes.items()):
        c = p.candidates[ci]
        hw = s.headways_min[hi]
        new.append(([p.stop_of_node[n] for n in c.stops], c.run_s, hw * 60.0))
        veh, h, money = line_cost(c, hw, p)
        fleet += veh
        spares += math.ceil(veh * (1 + s.spare_share) - 1e-9)
        hours += h
        cost += money
        km += c.length_m / 1000.0
    served_stop = np.zeros(len(p.stop_lonlat), dtype=bool)
    for stops, _, _ in new:
        served_stop[stops] = True
    for fixed in p.fixed.values():
        for f in fixed:
            served_stop[f.stops] = True
    total = 0.0
    time_sum = 0.0
    by_line = 0.0
    changes = 0.0
    ends: Floats = np.zeros(len(p.demand))
    done: dict[tuple[Any, ...], tuple[Floats, Floats, NDArray[np.bool_]]] = {}
    for per in p.periods:
        d = per.trips.copy()
        np.fill_diagonal(d, 0.0)
        if float(d.sum()) <= 0:
            continue
        factor = 1.0 if per.peak else s.off_peak_factor
        lines: list[GraphLine] = [(f.stops, f.run_s, f.headway_s, False) for f in p.fixed.get(per.name, [])]
        lines += [(st, rs, hw * factor, True) for st, rs, hw in new]
        sig = tuple((tuple(st), hw, both) for st, _, hw, both in lines)
        if sig not in done:
            done[sig] = _paths_of(p, lines)
        time_s, boards, uses = done[sig]
        total += float(d.sum())
        time_sum += float((d * time_s).sum())
        by_line += float((d * uses).sum())
        changes += float((d * np.maximum(boards - 1.0, 0.0)).sum())
        ends = ends + d.sum(axis=0) + d.sum(axis=1)
    near = (p.zone_stop_m <= s.catchment_m) & served_stop[None, :]
    covered = float(ends[near.any(axis=1)].sum() / ends.sum()) if ends.sum() > 0 else 0.0
    return Metrics(
        journey_min=time_sum / total / 60.0 if total > 0 else 0.0,
        transfers=changes / by_line if by_line > 0 else 0.0,
        transit_share=by_line / total if total > 0 else 0.0,
        coverage=covered,
        operating_cost=cost,
        fleet=fleet,
        fleet_with_spares=spares,
        vehicle_hours_day=hours,
        route_km=km,
    )


def score(p: Problem, m: Metrics) -> tuple[float, dict[str, float]]:
    """The weighted score (lower is better) and its four parts, each from 0 (best) to 1."""
    ref = p.reference
    ref_time = ref.journey_min if ref is not None and ref.journey_min > 0 else max(m.journey_min, 1e-9)
    parts = {
        "time": min(1.0, m.journey_min / ref_time) if ref_time > 0 else 0.0,
        "transfers": min(1.0, m.transfers / TRANSFERS_SCALE),
        "coverage": 1.0 - m.coverage,
        "cost": min(1.0, m.operating_cost / p.cost_scale) if p.cost_scale > 0 else 0.0,
    }
    w = p.settings.weights
    total = sum(w.values())
    return sum(w[k] * parts[k] for k in parts) / total, parts


def feasible(p: Problem, genes: dict[int, int]) -> bool:
    """Whether a design keeps to the fleet limit and the cost limit."""
    s = p.settings
    fleet = 0
    cost = 0.0
    for ci, hi in genes.items():
        veh, _, money = line_cost(p.candidates[ci], s.headways_min[hi], p)
        fleet += veh
        cost += money
    if s.fleet_limit is not None and fleet > s.fleet_limit:
        return False
    return not (s.cost_limit is not None and cost > s.cost_limit)


def repair(p: Problem, genes: dict[int, int], rng: random.Random) -> dict[int, int]:
    """A design within the limits: random lines run less often, or go, until it fits."""
    out = dict(genes)
    while len(out) > p.settings.max_lines:
        del out[rng.choice(sorted(out))]
    longest = len(p.settings.headways_min) - 1
    while out and not feasible(p, out):
        ci = rng.choice(sorted(out))
        if out[ci] < longest and rng.random() < 0.6:
            out[ci] += 1
        else:
            del out[ci]
    return out


def _key(genes: dict[int, int]) -> tuple[tuple[int, int], ...]:
    return tuple(sorted(genes.items()))


def search(p: Problem, report: Callable[[int, Scored | None], bool]) -> tuple[list[Scored], int, bool]:
    """The genetic search (see the module's docstring).

    Args:
        p: The problem.
        report: Called after every generation with its number and the best design so far; True stops.

    Returns:
        Every distinct design scored, best first; how many were scored; whether the search was stopped.
    """
    s = p.settings
    rng = random.Random(s.seed)  # noqa: S311 (a seeded search, not a secret)
    nc = len(p.candidates)
    nh = len(s.headways_min)
    weights = [c.flow for c in p.candidates]
    seen: dict[tuple[tuple[int, int], ...], Scored] = {}

    def scored(genes: dict[int, int]) -> Scored:
        k = _key(genes)
        if k not in seen:
            m = evaluate(p, genes)
            sc, parts = score(p, m)
            seen[k] = Scored(genes=dict(genes), metrics=m, parts=parts, score=sc)
        return seen[k]

    def random_design() -> dict[int, int]:
        k = rng.randint(1, min(s.max_lines, nc))
        picked: dict[int, int] = {}
        for ci in rng.choices(range(nc), weights=weights, k=k):
            picked[ci] = rng.randrange(nh)
        return repair(p, picked, rng)

    def mutate(genes: dict[int, int]) -> dict[int, int]:
        out = dict(genes)
        r = rng.random()
        if (r < 0.3 or not out) and len(out) < s.max_lines:
            out[rng.choices(range(nc), weights=weights, k=1)[0]] = rng.randrange(nh)
        elif r < 0.5 and out:
            del out[rng.choice(sorted(out))]
        elif r < 0.7 and out:
            del out[rng.choice(sorted(out))]
            out[rng.choices(range(nc), weights=weights, k=1)[0]] = rng.randrange(nh)
        elif out:
            ci = rng.choice(sorted(out))
            out[ci] = min(nh - 1, max(0, out[ci] + rng.choice((-1, 1))))
        return repair(p, out, rng)

    def cross(x: dict[int, int], y: dict[int, int]) -> dict[int, int]:
        child: dict[int, int] = {}
        for ci in sorted(set(x) | set(y)):
            if rng.random() < 0.5:
                child[ci] = x[ci] if ci in x and (ci not in y or rng.random() < 0.5) else y[ci]
        return repair(p, child or dict(x), rng)

    def pick(pop: list[Scored]) -> Scored:
        return min(rng.sample(pop, min(3, len(pop))), key=lambda d: d.score)

    pop = [scored(random_design()) for _ in range(s.population)]
    stopped = False
    for gen in range(1, s.generations + 1):
        pop.sort(key=lambda d: d.score)
        if report(gen, pop[0] if pop else None):
            stopped = True
            break
        nxt = pop[:2]
        while len(nxt) < s.population:
            child = cross(pick(pop).genes, pick(pop).genes)
            if rng.random() < 0.6:
                child = mutate(child)
            nxt.append(scored(child))
        pop = nxt
    ranked = sorted(seen.values(), key=lambda d: (d.score, _key(d.genes)))
    return ranked, len(seen), stopped


def best_options(ranked: list[Scored], n: int) -> list[Scored]:
    """The ``n`` best designs with different sets of lines (one that only changes headways is the same)."""
    out: list[Scored] = []
    sets: set[frozenset[int]] = set()
    for d in ranked:
        k = frozenset(d.genes)
        if not k or k in sets:
            continue
        sets.add(k)
        out.append(d)
        if len(out) >= n:
            break
    return out


def walk_skims(bundle: Bundle, proj: Projection, stop_lonlat: Floats) -> tuple[Floats, Floats, Floats]:
    """Walks on the street network: zone to stop and stop to stop (m), and zone to zone (s).

    Raises:
        InputError: No street is open to walking.
    """
    from dataclasses import replace  # noqa: PLC0415

    nz = len(bundle.zones)
    t = bundle.transit
    stops = replace(
        t,
        stop_ids=[f"s{i}" for i in range(len(stop_lonlat))],
        stop_names=[""] * len(stop_lonlat),
        stop_lonlat=stop_lonlat,
        stop_mode=["bus"] * len(stop_lonlat),
        stop_step_free=[None] * len(stop_lonlat),
        lines=[],
    )
    b2 = replace(bundle, transit=stops)
    try:
        net = active_network(b2, proj, "walk")
    except ValueError as e:
        raise InputError(str(e)) from e
    cents = np.concatenate([net.zone_ids, net.stop_ids])
    sk = skim(graph(net.table, cents, "perceived", ["distance", "perceived"], "w"), ["distance", "perceived"])
    dist = sk["distance"]
    felt = sk["perceived"][:nz, :nz]
    speed = bundle.values["demand.walk_speed_kmh"] / 3.6
    walk_s = np.where(felt >= UNREACHABLE, UNREACHABLE, felt / speed)
    return dist[:nz, nz:], dist[nz:, nz:], walk_s


def fixed_lines(bundle: Bundle, s: Settings, period: str, first_stop: int) -> list[FixedLine]:
    """The bundle's lines every design keeps, both directions of each pattern on its own.

    Rail and other lines always stay; the street lines of the design's kinds stay only when the planner keeps
    the existing lines. ``first_stop`` is where the bundle's stops begin among the evaluation's stops.
    """
    out: list[FixedLine] = []
    for ln in bundle.transit.lines:
        if ln.mode in STREET_MODES and not s.keep_existing:
            continue
        for pat in ln.patterns:
            hw = pat.headway_s.get(period)
            if hw is None:
                continue
            stops = [first_stop + i for i in pat.stops]
            out.append(FixedLine(stops=stops, run_s=list(pat.run_s), headway_s=hw))
    return out


class Reporter(Protocol):
    """Where the run reports to and learns that it should stop (``runner.RunReporter``)."""

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None: ...  # noqa: D102

    def should_stop(self) -> bool: ...  # noqa: D102


def prepare(bundle: Bundle, trips: dict[str, Floats], s: Settings, reporter: Reporter) -> Problem | None:
    """Candidates, walks and the reference figures; None when stopped.

    Raises:
        InputError: The model area has no streets for buses or for walking, or no trips to design for.
    """

    def step(name: str) -> bool:
        reporter.report({"step": name}, {})
        return reporter.should_stop()

    nz = len(bundle.zones)
    periods = [Period(name=k, trips=v, peak=k in PEAK_PERIODS) for k, v in trips.items()]
    demand: Floats = sum((per.trips for per in periods), np.zeros((nz, nz)))
    proj = Projection(bundle.zones.lonlat)
    if step("streets"):
        return None
    g = bus_graph(bundle, proj, s)
    used = np.zeros(len(g.nodes), dtype=bool)
    used[g.a] = True
    used[g.b] = True
    cand_nodes = np.flatnonzero(used)
    d, j = nearest(proj.xy(bundle.zones.lonlat), g.xy[cand_nodes], 1)
    zone_node = cand_nodes[j[:, 0]].astype(np.int64)
    zone_ok = d[:, 0] <= 2.0 * s.catchment_m
    if float(demand.sum()) <= 0:
        raise InputError("the demand run has no car or public transport trips")
    if step("candidates"):
        return None
    cands = candidates(demand, zone_node, zone_ok, g, s, reporter.should_stop)
    if reporter.should_stop():
        return None
    notes: list[str] = []
    if not cands:
        notes.append(
            "no candidate line: no pair of zones with trips is far enough apart on the streets open to buses"
        )
    # Evaluation stops: the bundle's stops, then every candidate stop.
    nodes = sorted({n for c in cands for n in c.stops})
    stop_lonlat = np.concatenate([bundle.transit.stop_lonlat.reshape(-1, 2), g.nodes[nodes].reshape(-1, 2)])
    first_new = len(bundle.transit.stop_ids)
    stop_of_node = {n: first_new + i for i, n in enumerate(nodes)}
    if step("walks"):
        return None
    zs, ss, zz = walk_skims(bundle, proj, stop_lonlat)
    p = Problem(
        settings=s,
        bundle=bundle,
        demand=demand,
        periods=periods,
        candidates=cands,
        fixed={per.name: fixed_lines(bundle, s, per.name, 0) for per in periods},
        stop_lonlat=stop_lonlat,
        stop_of_node=stop_of_node,
        zone_stop_m=zs,
        stop_stop_m=ss,
        zone_walk_s=zz,
        graph=g,
        notes=notes,
    )
    p.rate_per_hour = s.opex_vehicle_hour_usd * bundle.economy.ppp_per_usd * (1.0 + s.overhead_share)
    if s.cost_limit is not None:
        p.cost_scale = s.cost_limit
    else:
        fleet = s.fleet_limit or 1
        p.cost_scale = fleet * s.service_hours * s.days_per_year * p.rate_per_hour
    if step("reference"):
        return None
    p.reference = evaluate(p, {})
    return p


def line_out(p: Problem, ci: int, hi: int, n: int) -> dict[str, Any]:
    """One line of an option as the result shows it."""
    c = p.candidates[ci]
    hw = p.settings.headways_min[hi]
    veh, hours, cost = line_cost(c, hw, p)
    return {
        "id": f"L{n}",
        "candidate": ci,
        "stops": [[round(float(lon), 6), round(float(lat), 6)] for lon, lat in p.graph.nodes[c.stops]],
        "headway_min": hw,
        "off_peak_headway_min": hw * p.settings.off_peak_factor,
        "length_km": round(c.length_m / 1000.0, 2),
        "run_min": round(sum(c.run_s) / 60.0, 1),
        "cycle_min": round(cycle_min(c, p.settings), 1),
        "vehicles": veh,
        "vehicle_hours_day": round(hours, 1),
        "operating_cost_year": round(cost),
        "trips_between_ends": round(c.flow),
    }


def option_out(p: Problem, d: Scored, rank: int) -> dict[str, Any]:
    """One option as the result shows it, its lines in the order of their candidates' trips."""
    genes = sorted(d.genes.items(), key=lambda kv: (-p.candidates[kv[0]].flow, kv[0]))
    return {
        "rank": rank,
        "score": round(d.score, 4),
        "parts": {k: round(v, 4) for k, v in d.parts.items()},
        "metrics": d.metrics.shown(),
        "lines": [line_out(p, ci, hi, i + 1) for i, (ci, hi) in enumerate(genes)],
    }


def run_design(
    bundle: Bundle, trips: dict[str, Floats], raw: dict[str, Any], reporter: Reporter
) -> tuple[Literal["done", "stopped"], dict[str, Any]]:
    """Design lines and headways for a demand run's bundle and the trips of its day.

    Args:
        bundle: The demand run's bundle.
        trips: Car and public transport trips of each period (``am``, ``md``, ``pm``, ``ev``, ``nt``), zone to
            zone, in the bundle's zone order.
        raw: The run's settings (``Settings.of``).
        reporter: Where progress goes; a stopped search keeps what it found.

    Returns:
        The outcome and the result: the reference figures, the options best first, and notes.

    Raises:
        InputError: A setting or the input cannot be used.
    """
    s = Settings.of(raw)
    p = prepare(bundle, trips, s, reporter)
    if p is None:
        return "stopped", {}
    base: dict[str, Any] = {
        "version": 1,
        "currency": bundle.economy.currency,
        "period": "day",
        "mode": s.mode,
        "keep_existing": s.keep_existing,
        "trips": round(float(p.demand.sum())),
        "trips_by_period": {per.name: round(float(per.trips.sum())) for per in p.periods},
        "zones": len(bundle.zones),
        "candidates": len(p.candidates),
        "reference": p.reference.shown() if p.reference else None,
        "cost_scale": round(p.cost_scale),
        "notes": list(p.notes),
    }

    def out(ranked: list[Scored], evaluated: int) -> dict[str, Any]:
        opts = best_options(ranked, s.options)
        return {
            **base,
            "evaluated": evaluated,
            "options": [option_out(p, d, i + 1) for i, d in enumerate(opts)],
        }

    if not p.candidates:
        return "done", out([], 0)

    def report(gen: int, best: Scored | None) -> bool:
        reporter.report(
            {
                "step": "search",
                "done": gen,
                "of": s.generations,
                "best_score": None if best is None else round(best.score, 4),
            },
            {},
        )
        return reporter.should_stop()

    ranked, evaluated, stopped = search(p, report)
    result = out(ranked, evaluated)
    if not result["options"]:
        result["notes"].append(
            "no set of lines fits the limits: raise the fleet or cost limit, or offer longer headways"
        )
    return ("stopped" if stopped else "done"), result
