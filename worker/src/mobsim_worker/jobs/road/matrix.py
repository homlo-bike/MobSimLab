"""Background car traffic of a road run from an origin–destination matrix, fitted to traffic counts (#286).

The matrix is the demand model's car trips of a finished demand run (by period, persons turned into cars with
the run's car occupancy), or a matrix the planner uploaded (cars an hour between the project's zones). Each
zone is tied to the car streets within ``connector_m`` of its centre; a zone the run's network does not reach
is tied to the streets nearest to it, at the network's edge, so its trips come in and leave there. Each car of
the matrix leaves at a random time in its interval and is routed once with ``duarouter`` on the run's own
network: its bus lanes, closed streets and corridor plans.

With counts, SUMO's ``routeSampler.py`` starts from those cars (``--init-input``) and adds cars on the routed
paths or takes cars away (``--init-input.remove-overflow``) until each counted street carries its count in its
time window. A count at a junction is the cars coming in on all its streets: it is shared among them as the
matrix's cars share them. The cars reroute while they drive (SUMO's rerouting device, every
``reroute_period_s``), so they move to parallel streets when a lane is taken for buses or a light holds them.

After the run, ``geh`` compares each count with the cars SUMO counted there, as the GEH statistic of the
hourly flows (UK DMRB TAG Unit M3.1: a GEH under 5 is a good match).
"""

from __future__ import annotations

import math
import os
import random
import sys
import xml.etree.ElementTree as ET  # noqa: S405 (files SUMO itself wrote for this run)
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

import structlog

from mobsim_worker.jobs.road.network import RoadNet, Stopped, _nodes_by_osm, run_tool, sumo_binary, sumo_tool
from mobsim_worker.jobs.road.osm import way_of_edge
from mobsim_worker.jobs.road.traffic import ROUTING_THREADS, Traffic, landmarks, release_memory

log = structlog.get_logger("mobsim_worker")

#: Streets a zone is tied to when none is within its connector distance (the nearest, at the network's edge).
NEAREST_EDGES = 3

#: Most cars of the matrix in one run (a larger matrix is cut evenly, and the run says so).
MAX_CARS = 200_000

#: Largest angle between a counted direction and a street for the count to be on that street, degrees.
DIRECTION_DEG = 60.0

#: Farthest a counted street may be from the count's place, m.
COUNT_REACH_M = 60.0

#: Seconds in a day: the matrix's periods repeat every day of a run.
DAY_S = 86_400.0

#: The background car type (``traffic.write_background`` uses the same id).
CAR_TYPE = "car"


@dataclass(frozen=True)
class Period:
    """Cars an hour between zones in ``[from_s, to_s)``: (origin index, destination index, cars an hour)."""

    from_s: float
    to_s: float
    trips: list[tuple[int, int, float]]


@dataclass(frozen=True)
class Matrix:
    """The zones (id, lon, lat) and the trips of each period of the day."""

    zones: list[tuple[str, float, float]]
    periods: list[Period]

    @classmethod
    def of(cls, m: Mapping[str, Any]) -> Matrix:
        """From the scenario's matrix.

        ``zones`` [{id, lonlat}] and ``periods`` [{from_s, to_s, trips}], or ``trips`` alone for the whole day
        (an uploaded matrix).
        """
        zones = [(str(z["id"]), float(z["lonlat"][0]), float(z["lonlat"][1])) for z in m.get("zones", [])]
        raw = m.get("periods")
        if raw is None:
            raw = [{"from_s": 0.0, "to_s": 86_400.0, "trips": m.get("trips", [])}]
        n = len(zones)
        periods = []
        for p in raw:
            trips = [
                (int(t[0]), int(t[1]), float(t[2]))
                for t in p.get("trips", [])
                if 0 <= int(t[0]) < n and 0 <= int(t[1]) < n and float(t[2]) > 0
            ]
            periods.append(Period(float(p["from_s"]), float(p["to_s"]), trips))
        return cls(zones, periods)


@dataclass(frozen=True)
class Count:
    """A traffic count: cars in ``[from_s, to_s)`` on a street (one way or both) or into a junction."""

    id: str
    name: str
    kind: str  # "street" or "junction"
    lonlat: tuple[float, float]
    from_s: float
    to_s: float
    cars: float
    way: int | None = None
    nodes: tuple[int, ...] = ()
    #: Direction the counted cars drive, degrees from north; None: both directions.
    towards_deg: float | None = None

    @classmethod
    def of(cls, c: Mapping[str, Any]) -> Count:
        """From the scenario's ``traffic.counts``."""
        t = c.get("towards_deg")
        return cls(
            id=str(c["id"]),
            name=str(c.get("name") or ""),
            kind=str(c.get("kind", "street")),
            lonlat=(float(c["lonlat"][0]), float(c["lonlat"][1])),
            from_s=float(c["from_s"]),
            to_s=float(c["to_s"]),
            cars=float(c["cars"]),
            way=int(c["way"]) if c.get("way") is not None else None,
            nodes=tuple(int(n) for n in c.get("nodes", [])),
            towards_deg=None if t is None else float(t),
        )


@dataclass
class Placed:
    """The counts placed on the network: the edges each one covers, and the counts not found."""

    edges: dict[str, list[str]] = field(default_factory=dict)
    missing: list[str] = field(default_factory=list)


def _car_edges(net: RoadNet) -> list[Any]:
    return [e for e in net.net.getEdges() if e.getFunction() == "" and e.allows("passenger")]


def _mid(e: Any) -> tuple[float, float]:
    shape = e.getShape()
    a, b = shape[0], shape[-1]
    return ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)


def _heading(e: Any) -> float:
    shape = e.getShape()
    (x0, y0), (x1, y1) = shape[0], shape[-1]
    return math.degrees(math.atan2(x1 - x0, y1 - y0)) % 360.0


def _apart(a: float, b: float) -> float:
    d = abs(a - b) % 360.0
    return min(d, 360.0 - d)


def connectors(net: RoadNet, zones: Sequence[tuple[str, float, float]], reach_m: float) -> list[list[str]]:
    """Each zone's car streets: those within ``reach_m`` of its centre, else the ``NEAREST_EDGES`` nearest."""
    edges = _car_edges(net)
    mids = [(_mid(e), e.getID()) for e in edges]
    out: list[list[str]] = []
    for _, lon, lat in zones:
        x, y = net.net.convertLonLat2XY(lon, lat)
        near = sorted((math.hypot(m[0] - x, m[1] - y), eid) for m, eid in mids)
        within = [eid for d, eid in near if d <= reach_m]
        out.append(within or [eid for _, eid in near[:NEAREST_EDGES]])
    return out


def place_counts(net: RoadNet, counts: Sequence[Count]) -> Placed:
    """The edges of each count; the counts not found are listed.

    A street's count covers the edges of its OSM way near the count's place, in the counted direction (both
    when it has none); a junction's count its car edges coming in.
    """
    placed = Placed()
    edges = _car_edges(net)
    by_osm = _nodes_by_osm(net.net)
    for c in counts:
        found: list[str] = []
        if c.kind == "junction":
            nodes = {by_osm[str(n)].getID(): by_osm[str(n)] for n in c.nodes if str(n) in by_osm}
            if not c.nodes:
                # A count from a file: the junction nearest to its place.
                x, y = net.net.convertLonLat2XY(*c.lonlat)
                closest = min(
                    net.net.getNodes(),
                    key=lambda n: math.hypot(n.getCoord()[0] - x, n.getCoord()[1] - y),
                    default=None,
                )
                if (
                    closest is not None
                    and math.hypot(closest.getCoord()[0] - x, closest.getCoord()[1] - y) <= COUNT_REACH_M
                ):
                    nodes = {closest.getID(): closest}
            for node in nodes.values():
                found += [
                    e.getID()
                    for e in node.getIncoming()
                    if e.getFunction() == ""
                    and e.allows("passenger")
                    and e.getFromNode().getID() not in nodes
                ]
        else:
            x, y = net.net.convertLonLat2XY(*c.lonlat)
            near: list[tuple[float, float, str]] = []
            for e in edges:
                if c.way is not None and way_of_edge(e.getID()) != c.way:
                    continue
                d = _dist_to_shape(e.getShape(), x, y)
                if d <= COUNT_REACH_M:
                    near.append((d, _heading(e), e.getID()))
            near.sort()
            if c.towards_deg is not None:
                found = [eid for _, h, eid in near if _apart(h, c.towards_deg) <= DIRECTION_DEG][:1]
            elif near:
                # Both directions: the nearest edge and the nearest one the other way.
                _, h0, e0 = near[0]
                back = [eid for _, h, eid in near if _apart(h, h0) >= 180.0 - DIRECTION_DEG]
                found = [e0, *back[:1]]
        if found:
            placed.edges[c.id] = sorted(set(found))
        else:
            placed.missing.append(c.id)
    return placed


def _dist_to_shape(shape: Sequence[tuple[float, float]], x: float, y: float) -> float:
    best = math.inf
    for (x0, y0), (x1, y1) in zip(shape, shape[1:], strict=False):
        dx, dy = x1 - x0, y1 - y0
        L2 = dx * dx + dy * dy
        t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((x - x0) * dx + (y - y0) * dy) / L2))
        best = min(best, math.hypot(x0 + t * dx - x, y0 + t * dy - y))
    return best


def _cars(rate_h: float, hours: float, rng: random.Random) -> int:
    """Whole cars for a rate over a time: the whole part, and one more with the chance of the rest."""
    x = rate_h * hours
    n = int(x)
    return n + (1 if rng.random() < x - n else 0)


def matrix_trips(
    matrix: Matrix, conn: Sequence[Sequence[str]], begin: float, end: float, rng: random.Random
) -> tuple[list[tuple[float, str, str]], float]:
    """The matrix's cars in ``[begin, end)``.

    The matrix's periods are one day's; a run past midnight (24:00 and later) takes the next day's.

    Returns:
        (departure, from edge, to edge), sorted; and the share kept (1 unless the matrix gave more than
        ``MAX_CARS``).
    """
    wanted: list[tuple[float, float, int, int, float]] = []
    total = 0.0
    first_day = math.floor(begin / DAY_S)
    last_day = math.ceil(end / DAY_S)
    windows = [
        (p, max(begin, p.from_s + k * DAY_S), min(end, p.to_s + k * DAY_S))
        for k in range(first_day, last_day)
        for p in matrix.periods
    ]
    for p, a, b in windows:
        if b <= a:
            continue
        for i, j, rate in p.trips:
            if not conn[i] or not conn[j] or set(conn[i]) == set(conn[j]):
                continue
            wanted.append((a, b, i, j, rate))
            total += rate * (b - a) / 3600.0
    keep = min(1.0, MAX_CARS / total) if total > 0 else 1.0
    out: list[tuple[float, str, str]] = []
    for a, b, i, j, rate in wanted:
        for _ in range(_cars(rate * keep, (b - a) / 3600.0, rng)):
            o = rng.choice(conn[i])
            d = rng.choice([e for e in conn[j] if e != o] or conn[j])
            if o != d:
                out.append((a + rng.random() * (b - a), o, d))
    out.sort()
    return out, keep


def _car_type(root: ET.Element, emission_class: str | None, reroute_period_s: float) -> None:
    car = {
        "id": CAR_TYPE,
        "vClass": "passenger",
        "color": "0.6,0.6,0.6",
        "speedDev": "0.1",
        "jmIgnoreFoeProb": "0",
    }
    if emission_class:
        car["emissionClass"] = emission_class
    t = ET.SubElement(root, "vType", car)
    if reroute_period_s > 0:
        ET.SubElement(t, "param", key="has.rerouting.device", value="true")
        ET.SubElement(t, "param", key="device.rerouting.period", value=f"{reroute_period_s:.0f}")


def route(
    net_file: str,
    cwd: str,
    trips: Sequence[tuple[float, str, str]],
    should_stop: Callable[[], bool] | None,
    landmark_file: str | None,
) -> list[tuple[float, list[str]]]:
    """Route the cars once with ``duarouter`` (A*); cars with no route are left out."""
    root = ET.Element("routes")
    ET.SubElement(root, "vType", id=CAR_TYPE, vClass="passenger")
    for k, (t, o, d) in enumerate(trips):
        trip = {"id": f"m{k}", "type": CAR_TYPE, "depart": f"{t:.1f}", "from": o, "to": d}
        ET.SubElement(root, "trip", trip)
    trips_file = os.path.join(cwd, "matrix.trips.xml")
    ET.ElementTree(root).write(trips_file, encoding="utf-8", xml_declaration=True)
    args = [
        sumo_binary("duarouter"),
        "-n",
        net_file,
        "--route-files",
        trips_file,
        "-o",
        "matrix.rou.xml",
        "--ignore-errors",
        "--no-step-log",
        "--no-warnings",
        "--routing-algorithm",
        "astar",
        "--routing-threads",
        str(ROUTING_THREADS),
    ]
    if landmark_file:
        args += ["--astar.landmark-distances", landmark_file]
    release_memory()  # duarouter needs gigabytes for a city (MEM-1).
    run_tool(args, cwd, should_stop=should_stop)
    out: list[tuple[float, list[str]]] = []
    for v in ET.parse(os.path.join(cwd, "matrix.rou.xml")).getroot().iter("vehicle"):  # noqa: S314
        r = v.find("route")
        if r is not None and r.get("edges"):
            out.append((float(v.get("depart", "0")), r.get("edges", "").split()))
    return out


def count_targets(
    counts: Sequence[Count], placed: Placed, cars: Sequence[tuple[float, list[str]]]
) -> list[tuple[float, float, dict[str, float]]]:
    """Each count window with its cars per edge.

    A count over several edges (a junction, or both directions of a street) is shared among them as the
    matrix's cars in that window share them (evenly when none pass).
    """
    windows: dict[tuple[float, float], dict[str, list[float]]] = {}
    for c in counts:
        edges = placed.edges.get(c.id)
        if not edges:
            continue
        seen = dict.fromkeys(edges, 0)
        for t, r in cars:
            if c.from_s <= t < c.to_s:
                for e in r:
                    if e in seen:
                        seen[e] += 1
        total = sum(seen.values())
        w = windows.setdefault((c.from_s, c.to_s), {})
        for e in edges:
            share = seen[e] / total if total else 1.0 / len(edges)
            w.setdefault(e, []).append(c.cars * share)
    # Two counts of the same street in the same window measure the same cars: their mean is the target.
    return [(a, b, {e: sum(v) / len(v) for e, v in w.items()}) for (a, b), w in sorted(windows.items())]


def fit(
    cwd: str,
    cars: Sequence[tuple[float, list[str]]],
    targets: Sequence[tuple[float, float, Mapping[str, float]]],
    begin: float,
    end: float,
    seed: int,
    should_stop: Callable[[], bool] | None,
) -> list[tuple[float, list[str]]]:
    """Fit the cars to the counts with ``routeSampler.py``.

    It starts from the matrix's cars, adds cars on their routes where a count is short and takes cars away
    where one is over.
    """
    root = ET.Element("routes")
    ET.SubElement(root, "vType", id=CAR_TYPE, vClass="passenger")
    for k, (t, r) in enumerate(cars):
        v = ET.SubElement(root, "vehicle", id=f"m{k}", type=CAR_TYPE, depart=f"{t:.1f}")
        ET.SubElement(v, "route", edges=" ".join(r))
    init_file = os.path.join(cwd, "matrix.init.rou.xml")
    ET.ElementTree(root).write(init_file, encoding="utf-8", xml_declaration=True)
    data = ET.Element("data")
    for a, b, w in targets:
        iv = ET.SubElement(data, "interval", id=f"{a:.0f}-{b:.0f}", begin=f"{a:.0f}", end=f"{b:.0f}")
        for e, n in sorted(w.items()):
            ET.SubElement(iv, "edge", id=e, count=f"{n:.2f}")
    counts_file = os.path.join(cwd, "counts.edgedata.xml")
    ET.ElementTree(data).write(counts_file, encoding="utf-8", xml_declaration=True)
    run_tool(
        [
            sys.executable,
            sumo_tool("routeSampler.py"),
            "-r",
            init_file,
            "-d",
            counts_file,
            "--edgedata-attribute",
            "count",
            "--init-input",
            "--init-input.remove-overflow",
            "-b",
            f"{begin:.0f}",
            "-e",
            f"{end:.0f}",
            "--seed",
            str(seed),
            "--prefix",
            "f",
            "-o",
            "fitted.rou.xml",
        ],
        cwd,
        should_stop=should_stop,
    )
    out: list[tuple[float, list[str]]] = []
    fitted = ET.parse(os.path.join(cwd, "fitted.rou.xml")).getroot()  # noqa: S314
    named = {r.get("id"): r.get("edges", "") for r in fitted.iter("route") if r.get("id")}
    for v in fitted.iter("vehicle"):
        own = v.find("route")
        edges = own.get("edges", "") if own is not None else named.get(v.get("route"), "")
        if edges:
            out.append((float(v.get("depart", "0")), edges.split()))
    out.sort(key=lambda c: c[0])
    return out


@dataclass
class MatrixTraffic(Traffic):
    """Background cars from a matrix: also the share of the matrix kept, and where the counts were placed."""

    kept_share: float = 1.0
    matrix_cars: int = 0
    placed: Placed = field(default_factory=Placed)


def write_matrix_background(
    net: RoadNet,
    net_file: str,
    cwd: str,
    matrix: Matrix,
    counts: Sequence[Count],
    begin: float,
    end: float,
    seed: int,
    path: str,
    *,
    connector_m: float,
    reroute_period_s: float,
    should_stop: Callable[[], bool] | None = None,
    emission_class: str | None = None,
) -> MatrixTraffic:
    """Write the background cars of ``[begin, end)`` from the matrix, fitted to the counts, to ``path``.

    Raises:
        Stopped: ``should_stop`` said yes.
    """
    rng = random.Random(seed)  # noqa: S311 (simulation sampling, not security)
    conn = connectors(net, matrix.zones, connector_m)
    trips, keep = matrix_trips(matrix, conn, begin, end, rng)
    log.info("background traffic: matrix trips", cars=len(trips), kept_share=round(keep, 3))
    if should_stop is not None and should_stop():
        raise Stopped("background traffic")
    marks = landmarks(net, os.path.join(cwd, "landmarks.txt"))
    cars = route(net_file, cwd, trips, should_stop, marks) if trips else []
    matrix_cars = len(cars)
    placed = place_counts(net, counts)
    targets = count_targets(counts, placed, cars)
    if targets and cars:
        cars = fit(cwd, cars, targets, begin, end, seed, should_stop)
    lengths = {e.getID(): e.getLength() for e in net.net.getEdges()}
    km = sum(sum(lengths.get(e, 0.0) for e in r) for _, r in cars) / 1000.0
    root = ET.Element("routes")
    _car_type(root, emission_class, reroute_period_s)
    for k, (t, r) in enumerate(cars):
        v = ET.SubElement(root, "vehicle", id=f"bg{k}", type=CAR_TYPE, depart=f"{t:.1f}", departLane="best")
        ET.SubElement(v, "route", edges=" ".join(r))
    ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=True)
    log.info("background traffic: cars written", cars=len(cars), counts=len(targets))
    return MatrixTraffic(
        cars=len(cars),
        target_car_km=km,
        sampled_car_km=km,
        kept_share=keep,
        matrix_cars=matrix_cars,
        placed=placed,
    )


def write_count_measures(
    path: str,
    out_file: str,
    counts: Sequence[Count],
    placed: Placed,
    every_s: float = 0.0,
    anchor: float = 0.0,
) -> bool:
    """Ask SUMO to count the background cars on the counted edges in each count window; False when none.

    With ``every_s`` (a run that saves checkpoints), a window is counted in parts cut at ``anchor`` and every
    ``every_s`` from it, so each checkpoint finds the parts before it written; ``read_counted`` adds them up.
    """
    windows: dict[tuple[float, float], set[str]] = {}
    for c in counts:
        if c.id in placed.edges:
            windows.setdefault((c.from_s, c.to_s), set()).update(placed.edges[c.id])
    if not windows:
        return False
    root = ET.Element("additional")
    for k, ((a, b), edges) in enumerate(sorted(windows.items())):
        cuts = [a, b]
        if every_s > 0:
            n = math.floor((a - anchor) / every_s) + 1
            while anchor + n * every_s < b:
                cuts.append(anchor + n * every_s)
                n += 1
        cuts = sorted(set(cuts))
        for j, (x, y) in enumerate(zip(cuts, cuts[1:], strict=False)):
            ET.SubElement(
                root,
                "edgeData",
                id=f"count{k}" if len(cuts) == 2 else f"count{k}_{j}",
                file=out_file,
                begin=f"{x:.0f}",
                end=f"{y:.0f}",
                period=f"{y - x:.0f}",
                edges=" ".join(sorted(edges)),
                vTypes=CAR_TYPE,
                excludeEmpty="false",
            )
    ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=True)
    return True


def read_counted(
    path: str, windows: Sequence[tuple[float, float]] = ()
) -> dict[tuple[float, float], dict[str, float]]:
    """Cars SUMO counted on each edge in each window: those that drove onto it or set off on it.

    A part of one of ``windows`` (``write_count_measures`` with checkpoints) is added to its window.
    """
    out: dict[tuple[float, float], dict[str, float]] = {}
    if not os.path.exists(path):
        return out
    for iv in ET.parse(path).getroot().iter("interval"):  # noqa: S314
        key = (float(iv.get("begin", "0")), float(iv.get("end", "0")))
        key = next((w for w in windows if w[0] <= key[0] and key[1] <= w[1]), key)
        w = out.setdefault(key, {})
        for e in iv.iter("edge"):
            n = float(e.get("entered", "0")) + float(e.get("departed", "0"))
            w[str(e.get("id"))] = w.get(str(e.get("id")), 0.0) + n
    return out


def geh(modelled_h: float, counted_h: float) -> float:
    """GEH of two hourly flows: sqrt(2 (M − C)² / (M + C)); 0 when both are 0."""
    s = modelled_h + counted_h
    return 0.0 if s <= 0 else math.sqrt(2.0 * (modelled_h - counted_h) ** 2 / s)


def count_report(
    counts: Sequence[Count],
    placed: Placed,
    counted: Mapping[tuple[float, float], Mapping[str, float]],
    geh_ok: float,
) -> dict[str, Any]:
    """Each count against the run: counted and modelled cars an hour and their GEH; the share under 5."""
    rows: list[dict[str, Any]] = []
    for c in counts:
        hours = max((c.to_s - c.from_s) / 3600.0, 1e-9)
        edges = placed.edges.get(c.id)
        row: dict[str, Any] = {
            "id": c.id,
            "name": c.name,
            "kind": c.kind,
            "lonlat": [c.lonlat[0], c.lonlat[1]],
            "towards_deg": c.towards_deg,
            "from_s": c.from_s,
            "to_s": c.to_s,
            "counted_h": round(c.cars / hours, 1),
        }
        if edges is None:
            row.update(modelled_h=None, geh=None)
        else:
            w = counted.get((c.from_s, c.to_s), {})
            m = sum(w.get(e, 0.0) for e in edges) / hours
            row.update(modelled_h=round(m, 1), geh=round(geh(m, c.cars / hours), 2))
        rows.append(row)
    found = [r for r in rows if r["geh"] is not None]
    ok = sum(1 for r in found if r["geh"] < geh_ok)
    return {
        "geh_ok": geh_ok,
        "share_ok": round(ok / len(found), 3) if found else None,
        "counts": rows,
    }
