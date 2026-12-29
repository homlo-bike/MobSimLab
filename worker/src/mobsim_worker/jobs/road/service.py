"""The street lines' vehicles in SUMO: from their depot slot, through their trips, back to a depot slot.

Each line comes from the street line tool as its circuit (points and routed legs from its first end stop), its
planned departures from that stop in the run's window, its dwell and layover, and its depot runs. Here:

- **Blocks.** Departures are given to vehicles in order: a vehicle takes the next departure once it is planned
  back at the first stop (as the system test's street run does); a new vehicle pulls out when none is back.
- **Short turns.** A departure may make one of the line's short turns (``departure_turns``, ``short_turns``):
  it runs the circuit as far as the turn stop, waits there for its planned departure (the turn counts as an
  end), takes the turn's route to the stop it starts back from and runs the rest of the circuit from there.
- **Routes.** A vehicle's route is: its depot slot, out of the depot (gate) to the first stop, its circuits,
  and from the last stop back in through the depot gate to a slot. The depot runs are the shortest bus path
  here, and are found again in traffic during the run (``depot_routes``); the drawn pull-out and pull-in runs
  are only measured. A line without a depot starts and ends where its drawn runs do. Drawn routes are matched
  to the SUMO edges; gaps are closed with the shortest bus path.
- **Stops.** Every stop of every trip is a SUMO stop. It lasts the line's dwell or, when the app sends
  ``stop_dwells``, the dwell of that stop in the hour of its planned departure, worked out from the people
  boarding and alighting there (never less than the line's dwell; the timetable keeps the line's dwell, so
  busy stops make vehicles late). At the first stop the vehicle waits for its departure (``until``); at other
  end stops it waits for its planned departure (the layover takes up delay).
- **Depots.** A vehicle enters the network at its slot (``departPos``) at its pull-out time and leaves it at a
  slot of the same depot (``arrivalPos``), so it is never inserted or removed mid-route. Lines without a
  depot start and end on the street at their depot point, or at their first stop; the run notes this.
"""

from __future__ import annotations

import math
import xml.etree.ElementTree as ET
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

import structlog

from mobsim_worker.jobs.road.depot_parking import (
    MIN_GAP_M,
    arrange_slots,
    depot_stop,
    lane_edge,
    through_edges,
)
from mobsim_worker.jobs.road.messages import Msg, Note, msg, note
from mobsim_worker.jobs.road.network import NoBusLink, RoadNet
from mobsim_worker.jobs.road.osm import DepotWays
from mobsim_worker.jobs.road.vehicle_types import driving_attrs

log = structlog.get_logger("mobsim_worker")

LonLat = tuple[float, float]

#: Minutes before its first departure a vehicle is planned to reach the first stop, s.
READY_BEFORE_S = 180.0

#: Speed assumed inside a depot to plan the time from the slot to the gate, m/s.
DEPOT_SPEED_MPS = 3.0

#: Stop length on the street beyond the vehicle, m (room to pull in).
STOP_EXTRA_M = 5.0


@dataclass
class PlannedStop:
    """One stop a vehicle makes: which trip and point, its planned departure, and the SUMO stop."""

    trip: int
    point: int
    name: str
    kind: str  # stop | end_stop | last (back at the first stop after the last trip)
    planned_dep: float
    first: bool  # the first stop of a trip (the vehicle waits for its departure)
    lane: str
    pos: float
    #: Pulls into a bus bay off the lane (SUMO ``parking``), so traffic behind it can pass.
    bay: bool = False
    #: How long the vehicle stands there, s (``stop_dwell``).
    dwell: float = 0.0
    #: Where the point is, as the scenario gives it (for the replay's stop table).
    at: LonLat | None = None


@dataclass
class TransitVehicle:
    """A vehicle of a line in the run."""

    id: str
    line: int
    number: int
    depart: float
    trips: list[float]
    stops: list[PlannedStop]
    route: list[str]
    depart_lane: str
    depart_pos: float
    arrival_pos: float | None
    slot_out: LonLat | None
    slot_in: LonLat | None
    depot: str | None
    #: The short turn each trip makes (an index into the line's ``short_turns``); None: the whole circuit.
    turns: list[int | None] = field(default_factory=list)
    #: Starts and ends the run parked in a depot slot (``depot_parking``): in the run from its start, standing
    #: in its slot until it leaves, and back in a slot until the end.
    parks: bool = False
    #: The lane of the slot it parks in at the end (with ``arrival_pos``).
    arrival_lane: str | None = None
    #: With ``parks``: stands in its slot after its service until the end of the run; False when no slot can
    #: be reached then, and it leaves the run where its depot lane starts.
    parks_back: bool = True
    #: Route edges from its first stop's edge, and from its last stop's edge, to the end of its route (0: no
    #: depot runs): the depot runs before and after them are routed in traffic (``depot_routes``).
    first_from_end: int = 0
    last_from_end: int = 0
    #: Length of the line's drawn pull-out run to the first stop, and pull-in run from it, m (None: not drawn,
    #: or not on the run's streets).
    out_drawn_m: float | None = None
    in_drawn_m: float | None = None


@dataclass
class LinePlan:
    """What the run plans for one line, and why it could not run when it cannot."""

    index: int
    name: str
    mode: str
    color: str
    energy: str
    cycle_s: float
    circuit_m: float = 0.0
    vehicles: list[TransitVehicle] = field(default_factory=list)
    problem: str | None = None
    problem_msg: Msg | None = None
    notes: list[Note] = field(default_factory=list)

    def fail(self, why: Note) -> LinePlan:
        """Set why the line cannot run (its English text and its message) and return the plan."""
        self.problem = str(why["text"])
        self.problem_msg = why["msg"]
        return self


def _pt(p: Sequence[float]) -> LonLat:
    return (float(p[0]), float(p[1]))


def _metres(a: LonLat, b: LonLat) -> float:
    k = 111_320.0
    return math.hypot((b[0] - a[0]) * k * math.cos(math.radians(a[1])), (b[1] - a[1]) * k)


def planned_offsets(line: Mapping[str, Any]) -> tuple[list[float], float]:
    """Planned departure of each circuit point after the trip's start, and the planned circuit time.

    Points are in circuit order from the first stop (point 0); the circuit ends back at point 0.

    Returns:
        Offsets (point 0 is 0) and the time until the vehicle is ready again at point 0, s.
    """
    points = line["points"]
    legs = line["legs"]
    dwell = float(line["dwell_s"])
    layover = float(line["layover_s"])
    offs = [0.0]
    t = 0.0
    n = len(points)
    for k in range(n):
        t += float(legs[k]["time_s"])
        p = points[(k + 1) % n]
        if (k + 1) % n == 0:
            t += dwell
            break
        stop = p["kind"] != "via"
        t += (dwell if stop else 0.0) + (layover if p["kind"] == "end_stop" else 0.0)
        offs.append(t)
    return offs, t


def stop_dwell(line: Mapping[str, Any], point: int, planned_dep: float) -> float:
    """How long a vehicle of the line stands at a circuit point with this planned departure, s.

    The dwell the app worked out from the people boarding and alighting (``stop_dwells``) in the hour of the
    planned departure, or in the nearest hour it gave; the line's dwell where it gave none, and at least that.
    """
    usual = float(line["dwell_s"])
    hours = line.get("stop_dwells") or []
    if not hours:
        return usual

    def off(x: Mapping[str, Any]) -> float:
        # How far the departure is from the hour: 0 inside it, else from the hour's middle.
        d = planned_dep - float(x["hour_s"])
        return 0.0 if 0 <= d < 3600 else abs(d - 1800)

    h = min(hours, key=off)
    ds = h["dwell_s"]
    return max(usual, float(ds[point])) if 0 <= point < len(ds) else usual


def blocks(departures: Sequence[float], cycle_s: float) -> list[list[float]]:
    """Give each departure to a vehicle: the one planned back first, else a new one."""
    deps = sorted(departures)
    return [[deps[i] for i in b] for b in trip_blocks([(d, cycle_s) for d in deps])]


def trip_blocks(trips: Sequence[tuple[float, float]]) -> list[list[int]]:
    """Give each trip (departure, circuit time) to a vehicle: the one planned back first, else a new one.

    Returns:
        Each vehicle's trips, as indexes into ``trips``, in departure order.
    """
    free: list[float] = []
    out: list[list[int]] = []
    for i in sorted(range(len(trips)), key=lambda k: trips[k][0]):
        d, cycle = trips[i]
        best = min(range(len(free)), key=lambda k: free[k], default=-1)
        if best < 0 or free[best] > d:
            free.append(d + cycle)
            out.append([i])
        else:
            free[best] = d + cycle
            out[best].append(i)
    return out


@dataclass
class ShortTurn:
    """A short turn of a line: the turn stop, the stop it starts back from (circuit points) and its route."""

    turn_at: int
    back_from: int
    time_s: float
    coords: list[LonLat]


def short_turns(line: Mapping[str, Any]) -> list[ShortTurn | None]:
    """The line's short turns, in order; None for one that does not fit its circuit (its trips run it all).

    A turn fits when both stops are stops of the line after its first stop, the turn stop not after the other.
    """
    points = line["points"]
    n = len(points)
    out: list[ShortTurn | None] = []
    for s in line.get("short_turns") or []:
        t, b = int(s.get("turn_at", -1)), int(s.get("back_from", -1))
        ok = 0 < t <= b < n and points[t]["kind"] != "via" and points[b]["kind"] != "via"
        out.append(
            ShortTurn(t, b, max(0.0, float(s.get("time_s") or 0.0)), [_pt(c) for c in s.get("coords") or []])
            if ok
            else None
        )
    return out


def short_offsets(
    line: Mapping[str, Any], offs: Sequence[float], cycle: float, turn: ShortTurn
) -> tuple[dict[int, float], float]:
    """Planned departure of each point a short trip calls at after its start, and its circuit time.

    As far as the turn stop as on the whole circuit, with a layover at the turn stop (it counts as an end);
    the turn's running time to the stop it starts back from, the dwell there, and the rest of the circuit as
    on the whole one.
    """
    points = line["points"]
    dwell = float(line["dwell_s"])
    layover = float(line["layover_s"])
    t, b = turn.turn_at, turn.back_from
    out = {p: offs[p] for p in range(t + 1)}
    if points[t]["kind"] != "end_stop":
        out[t] += layover
    if b == t:
        shift = out[t] - offs[t]
        out.update({p: offs[p] + shift for p in range(t + 1, len(offs))})
        return out, cycle + shift
    at_b = out[t] + turn.time_s + dwell + (layover if points[b]["kind"] == "end_stop" else 0.0)
    out.update({p: at_b + offs[p] - offs[b] for p in range(b, len(offs))})
    return out, at_b + cycle - offs[b]


@dataclass
class DepotPlace:
    """Where a vehicle parks: the depot, its lane edge, position and the slot centre."""

    depot: str
    edge: str
    lane: str
    pos: float
    center: LonLat


#: A depot slot's length when the depot tool gives none, m (its default bus slot).
DEFAULT_SLOT_M = 12.0


class Depots:
    """The depots of the run in the SUMO network: lane edges, slots and gates."""

    def __init__(self, net: RoadNet, depots: Sequence[Mapping[str, Any]], ways: Mapping[str, DepotWays]):
        """Index the depots' slots and assignments."""
        self.net = net
        self.by_id = {str(d["id"]): d for d in depots}
        self.ways = ways
        self.slot_of: dict[tuple[str, int], tuple[str, str, Mapping[str, Any]]] = {}
        self.lane_edge: dict[tuple[str, str], str] = {}
        self.gate_edges: dict[str, list[str]] = {}
        #: Each depot's gate edges driven out of the depot (inside to the fence), first edge of a vehicle
        #: that has no slot.
        self.gate_out: dict[str, list[str]] = {}
        #: The SUMO edges of the depots' yards (gates, aisles and lanes), both ways.
        self.yard: frozenset[str] = frozenset(
            s
            for w in ways.values()
            for wid in w.edge_way.values()
            for s in (str(wid), f"{wid}#0", f"-{wid}", f"-{wid}#0")
            if net.has_edge(s)
        )
        for d in depots:
            did = str(d["id"])
            w = ways.get(did)
            lanes = {str(ln["id"]): ln for ln in d.get("lanes", [])}
            edges = d.get("network", {}).get("edges", [])
            for e in edges:
                wid = w.edge_way.get(str(e["id"])) if w else None
                if wid is None:
                    continue
                sumo_ids = [s for s in (str(wid), f"{wid}#0") if net.has_edge(s)]
                if e.get("kind") == "lane" and e.get("of") and sumo_ids:
                    self.lane_edge[(did, str(e["of"]))] = sumo_ids[0]
                if e.get("kind") == "gate":
                    self.gate_edges.setdefault(did, []).extend(sumo_ids)
                    # A gate edge runs from the fence inwards; SUMO names the way back out with a minus.
                    out = [s for s in (f"-{wid}", f"-{wid}#0") if net.has_edge(s)]
                    if e.get("from") != f"fence:{e.get('of')}" or e.get("one_way"):
                        out = []
                    self.gate_out.setdefault(did, []).extend(out)
            for a in d.get("assignments", []):
                lane = lanes.get(str(a["lane"]))
                if lane is None:
                    continue
                slot = next((s for s in lane.get("slots", []) if str(s["id"]) == str(a["slot"])), None)
                if slot is not None:
                    self.slot_of[(str(a["line"]), int(a["vehicle"]))] = (did, str(a["lane"]), slot)

    def place(self, line_key: str, number: int) -> DepotPlace | None:
        """Return the slot a line's vehicle (``number`` from 0) parks in, on the SUMO network, or None.

        The depot's assignments number a line's vehicles from 1 (depot-layout `Assignment::vehicle`): looking
        them up from 0 left the first vehicle without a slot, at the depot gate (retest A6, 10 Dec).

        The place's ``pos`` is the slot's front end on the lane, where a vehicle standing in it has its
        front (SUMO's ``departPos``, ``arrivalPos`` and a stop's ``endPos``): its centre plus half its length.
        Taking the centre put every parked bus half a bus behind its slot, and one bus fewer fitted on a lane.
        """
        hit = self.slot_of.get((line_key, number + 1))
        if hit is None:
            return None
        did, lane_id, slot = hit
        edge = self.lane_edge.get((did, lane_id))
        if edge is None:
            return None
        center = _pt(slot["center"])
        lp = self.net.lane_pos(edge, center)
        if lp is None:
            return None
        lane, pos = lp
        pos += float(slot.get("length_m") or DEFAULT_SLOT_M) / 2.0
        length = float(self.net.edge(edge).getLength())
        return DepotPlace(did, edge, lane, max(1.0, min(length - 0.5, pos)), center)

    def why_no_slot(self, depot_id: str, line_key: str, number: int) -> str:
        """Say why a line's vehicle has no slot it can start from, for the log (retest A6, 10 Dec)."""
        d = self.by_id.get(depot_id)
        if d is None:
            return "the line's depot is not in the run"
        hit = self.slot_of.get((line_key, number + 1))
        if hit is None:
            mine = sum(1 for a in d.get("assignments", []) if str(a.get("line")) == line_key)
            return f"the depot assigns no slot to this vehicle ({mine} of the line's vehicles have one)"
        _, lane_id, slot = hit
        edge = self.lane_edge.get((depot_id, lane_id))
        if edge is None:
            return f"the slot's lane {lane_id} is not on the street network of the run"
        if self.net.lane_pos(edge, _pt(slot["center"])) is None:
            return f"the slot's lane edge {edge} has no lane a bus may use"
        return "unknown"


@dataclass
class Matched:
    """A line's circuit on the SUMO network: edges, and where each stop point is on them."""

    edges: list[str]
    at: dict[int, tuple[int, str, float]]  # point -> (edge index, lane, pos); the start point is at index 0
    end_at: tuple[int, str, float]  # the start point again, at the end of the circuit


#: How far along the matched route a stop is looked for, beyond the route drawn to it from the stop before:
#: the matched route can be longer than the drawn one (a detour round a turn it may not take), m and times.
AHEAD_FACTOR = 1.5
AHEAD_M = 1000.0


def match_circuit(net: RoadNet, line: Mapping[str, Any]) -> Matched | Note:
    """Match a line's circuit to the network and place its stops; a message when it cannot."""
    points = line["points"]
    coords: list[LonLat] = []
    for leg in line["legs"]:
        cs = [_pt(c) for c in leg["coords"]]
        coords.extend(cs if not coords else cs[1:])
    try:
        edges = net.match(coords)
    except NoBusLink as e:
        return no_link(e, points)
    if len(edges) < 1:
        return note("its route could not be matched to the streets", "road.problem.notMatched")
    at: dict[int, tuple[int, str, float]] = {}
    start = 0
    after = -math.inf
    drawn = 0.0  # The route drawn since the stop before, m.
    for i, p in enumerate(points):
        if i > 0:
            drawn += net.drawn_m([_pt(c) for c in line["legs"][i - 1]["coords"]])
        if p["kind"] == "via":
            continue
        placed = net.place(edges, _pt(p["lonlat"]), start, after, ahead_m=AHEAD_FACTOR * drawn + AHEAD_M)
        if placed is None:
            stop = str(p.get("name") or i + 1)
            return note(f"stop {stop} is not on the matched route", "road.problem.stopOffRoute", stop=stop)
        at[i] = (placed.index, placed.lane, placed.pos)
        start = placed.index
        after = placed.pos
        drawn = 0.0
    # The start point again, at the end: search backwards from the last edge.
    p0 = _pt(points[0]["lonlat"])
    end = None
    for k in range(len(edges) - 1, max(start, len(edges) - 60) - 1, -1):
        lp = net.lane_pos(edges[k], p0)
        if lp is None:
            continue
        lane, pos = lp
        x, y = net.xy(p0)
        lane_obj = net.net.getLane(lane)
        _, dist = lane_obj.getClosestLanePosAndDist((x, y))
        if dist <= 30.0:
            end = (k, lane, pos)
            break
    if end is None:
        return note("the route does not come back to its first stop", "road.problem.notBack")
    return Matched(edges, at, end)


def no_link(e: NoBusLink, points: Sequence[Mapping[str, Any]]) -> Note:
    """Say where a route has no way for a bus, by the nearest stop of the line."""
    stops = [p for p in points if p.get("kind") != "via"] or list(points)
    near = min(stops, key=lambda p: _metres(e.at, _pt(p["lonlat"])))
    number = points.index(near) + 1
    name = near.get("name") or f"stop {number}"
    stop: str | Msg = str(near["name"]) if near.get("name") else msg("road.part.stop", n=number)
    m = round(_metres(e.at, _pt(near["lonlat"])))
    return note(
        f"{e}, near {name} ({m:.0f} m away): the traffic model's streets "
        "have no turn there that a bus may take, for example a U-turn or a banned turn. Move the route "
        "or a via point so that it takes another street there",
        "road.problem.noBusLink",
        **{"from": e.from_part, "to": e.to_part, "stop": stop, "m": m},
    )


def stop_range(pos: float, lane_len: float, veh_len: float) -> tuple[float, float]:
    """Return ``startPos``/``endPos`` of a stop of a vehicle at ``pos`` (front at the end) on the lane."""
    end = min(lane_len, max(veh_len + STOP_EXTRA_M, pos + veh_len / 2))
    return max(0.0, end - veh_len - STOP_EXTRA_M), end


class RouteBuilder:
    """A vehicle's route, built piece by piece; gaps between pieces are closed with the shortest bus path."""

    def __init__(self, net: RoadNet) -> None:
        """Start an empty route."""
        self.net = net
        self.edges: list[str] = []

    def add(self, piece: Sequence[str]) -> int | None:
        """Append a piece; return the route index of its first edge, or None when it cannot be reached."""
        if not piece:
            return len(self.edges) - 1
        n = len(self.edges)
        if n and self.edges[-1] == piece[0]:
            self.edges.extend(piece[1:])
            return n - 1
        if not self.net.join(self.edges, piece):
            return None
        return len(self.edges) - len(piece)


def _stop(
    points: Sequence[Mapping[str, Any]], p_i: int, trip: int, dep: float, lane: str, pos: float
) -> PlannedStop:
    p = points[p_i]
    return PlannedStop(
        trip=trip,
        point=p_i,
        name=str(p.get("name") or f"Stop {p_i + 1}"),
        kind=str(p["kind"]),
        planned_dep=dep,
        first=False,
        lane=lane,
        pos=pos,
        bay=p.get("design") == "bay",
        at=_pt(p["lonlat"]) if p.get("lonlat") else None,
    )


def _pull_run(
    net: RoadNet,
    run: Mapping[str, Any] | None,
    what: str,
    points: Sequence[Mapping[str, Any]],
    notes: list[Note],
) -> list[str]:
    """Match a pull-out or pull-in run; without a bus path its vehicles take the shortest one instead."""
    if not run:
        return []
    try:
        return net.match([_pt(c) for c in run["coords"]])
    except NoBusLink as e:
        why = no_link(e, points)
        notes.append(
            note(
                f"the {what} run is not followed ({why['text']}); its vehicles take the shortest way",
                "road.note.pullOutNotFollowed" if what == "pull-out" else "road.note.pullInNotFollowed",
                why=why["msg"],
            )
        )
        return []


def _turn_run(
    net: RoadNet, turn: ShortTurn, points: Sequence[Mapping[str, Any]], notes: list[Note]
) -> list[str]:
    """Match a short turn's route; without one (or without a bus path) its trips take the shortest way."""
    if len(turn.coords) < 2:
        return []
    try:
        return net.match(turn.coords)
    except NoBusLink as e:
        why = no_link(e, points)
        notes.append(
            note(
                f"a short turn's route is not followed ({why['text']}); its trips take the shortest way.",
                "road.note.turnNotFollowed",
                why=why["msg"],
            )
        )
        return []


def plan_line(net: RoadNet, line: Mapping[str, Any], depots: Depots) -> LinePlan:
    """Plan a line's vehicles: blocks, routes, stops and depot slots."""
    index = int(line["index"])
    veh = line["vehicle"]
    plan = LinePlan(
        index=index,
        name=str(line.get("name") or f"Street line {index + 1}"),
        mode=str(line.get("mode", "bus")),
        color=str(line.get("color", "#d2392c")),
        energy=str(veh.get("energy", "other")),
        cycle_s=0.0,
    )
    points = line["points"]
    if len(points) < 2 or len(line["legs"]) != len(points):
        return plan.fail(note("it has fewer than two points or is not routed", "road.problem.notRouted"))
    offs, cycle = planned_offsets(line)
    plan.cycle_s = cycle
    deps = [float(d) for d in line.get("departures", [])]
    turns = short_turns(line)
    dep_turns = _departure_turns(line, deps, turns)
    if not deps:
        return plan.fail(note("it has no departures in the period", "road.problem.noDepartures"))
    m = match_circuit(net, line)
    if not isinstance(m, Matched):
        return plan.fail(m)
    total = sum(float(net.edge(e).getLength()) for e in m.edges)
    last_len = float(net.edge(m.edges[-1]).getLength())
    plan.circuit_m = max(1.0, total - m.at[0][2] - (last_len - m.end_at[2]))
    pull_out = line.get("pull_out") or None
    pull_in = line.get("pull_in") or None
    out_at = int(pull_out["at"]) if pull_out else 0
    in_at = int(pull_in["at"]) if pull_in else 0
    depot_id = str(line["depot"]) if line.get("depot") else None
    # With a depot the depot runs are found in traffic (depot_routes): the drawn ones are only measured.
    drawn_notes: list[Note] = [] if depot_id else plan.notes
    out_edges = _pull_run(net, pull_out, "pull-out", points, drawn_notes)
    in_edges = _pull_run(net, pull_in, "pull-in", points, drawn_notes)
    if depot_id is None:
        plan.notes.append(note("no depot: its vehicles start and end on the street", "road.note.noDepot"))
    stops_order = [i for i in range(len(points)) if points[i]["kind"] != "via"]
    circuit = m.edges
    short = _short_runs(net, line, offs, cycle, turns, dep_turns, plan.notes)
    cycle_of = [cycle if k is None else short[k][1] for k in dep_turns]
    out_drawn_m = in_drawn_m = None
    drawn_start: list[str] = []
    if depot_id:
        out_drawn_m, in_drawn_m = drawn_lengths(
            net, circuit, m, (out_edges, out_at), (in_edges, in_at), depots.yard
        )
        drawn_start = out_edges[:1]
        out_edges, in_edges, out_at, in_at = [], [], 0, 0
    c = _LineRun(
        net=net,
        line=line,
        depots=depots,
        index=index,
        points=points,
        m=m,
        circuit=circuit,
        offs=offs,
        cycle=cycle,
        turns=turns,
        short=short,
        stops_order=stops_order,
        depot_id=depot_id,
        out_edges=out_edges,
        in_edges=in_edges,
        out_at=out_at,
        in_at=in_at,
        drawn_start=drawn_start,
        out_drawn_m=out_drawn_m,
        in_drawn_m=in_drawn_m,
        notes=plan.notes,
    )
    for number, block in enumerate(trip_blocks(list(zip(deps, cycle_of, strict=True)))):
        trips = [deps[i] for i in block]
        trip_turns = [dep_turns[i] for i in block]
        vehicle = _plan_vehicle(c, number, trips, trip_turns)
        if not isinstance(vehicle, TransitVehicle):
            return plan.fail(vehicle)
        plan.vehicles.append(vehicle)
    return plan


def _departure_turns(
    line: Mapping[str, Any], deps: list[float], turns: list[ShortTurn | None]
) -> list[int | None]:
    """The short turn of each departure, when it fits the circuit (None: the whole circuit)."""
    given = list(line.get("departure_turns") or [])
    dep_turns: list[int | None] = []
    for i in range(len(deps)):
        k = given[i] if i < len(given) else None
        dep_turns.append(int(k) if k is not None and 0 <= int(k) < len(turns) and turns[int(k)] else None)
    return dep_turns


def _short_runs(
    net: RoadNet,
    line: Mapping[str, Any],
    offs: list[float],
    cycle: float,
    turns: list[ShortTurn | None],
    dep_turns: list[int | None],
    notes: list[Note],
) -> dict[int, tuple[dict[int, float], float, list[str]]]:
    """Each short turn a departure makes: its planned offsets, circuit time and route between its stops."""
    points = line["points"]
    short: dict[int, tuple[dict[int, float], float, list[str]]] = {}
    for k, st_k in enumerate(turns):
        if st_k is None or k not in dep_turns:
            continue
        s_offs, s_cycle = short_offsets(line, offs, cycle, st_k)
        short[k] = (s_offs, s_cycle, _turn_run(net, st_k, points, notes))
    return short


@dataclass
class _LineRun:
    """What planning a line works out once and each of its vehicles uses (``plan_line``)."""

    net: RoadNet
    line: Mapping[str, Any]
    depots: Depots
    index: int
    points: Sequence[Mapping[str, Any]]
    m: Matched
    circuit: list[str]
    offs: list[float]
    cycle: float
    turns: list[ShortTurn | None]
    short: dict[int, tuple[dict[int, float], float, list[str]]]
    stops_order: list[int]
    depot_id: str | None
    #: The drawn pull-out and pull-in runs and the points they join the circuit at (empty and 0 with a depot).
    out_edges: list[str]
    in_edges: list[str]
    out_at: int
    in_at: int
    #: Where the drawn pull-out run starts (with a depot), for a vehicle with no gate to leave by.
    drawn_start: list[str]
    out_drawn_m: float | None
    in_drawn_m: float | None
    #: The line's notes, added to as its vehicles are planned.
    notes: list[Note]


def _plan_vehicle(
    c: _LineRun, number: int, trips: list[float], trip_turns: list[int | None]
) -> TransitVehicle | Note:
    """Plan a line's vehicle (``number`` from 0) for its trips; why the line cannot run when it cannot."""
    net, m, circuit, depot_id = c.net, c.m, c.circuit, c.depot_id
    index = c.index
    rb, place_out = _leave_depot(c, number)
    if c.out_edges and (not rb.edges or rb.edges[-1] != c.out_edges[-1]):
        rb.add(c.out_edges)
    # To the point it pulls out to, then out of service round to the first stop.
    if c.out_at and c.out_at in m.at and rb.add(circuit[m.at[c.out_at][0] :]) is None:
        return note("its vehicles cannot reach the route from the depot", "road.problem.depotToRoute")
    ready_index = max(0, len(rb.edges) - 1)
    run = _trip_stops(c, rb, trips, trip_turns)
    if not isinstance(run, tuple):
        return run
    stops, first_at = run
    # Back at the first stop for the last time: passengers get off.
    last_at = len(rb.edges) - len(circuit) + m.end_at[0]
    if depot_id:
        ready_index = first_at - 1  # The depot run: up to the first stop's street.
    _, lane, pos = m.end_at
    k_last = trip_turns[-1]
    last_cycle = c.short[k_last][1] if k_last is not None else c.cycle
    last = _stop(c.points, 0, len(trips) - 1, trips[-1] + last_cycle, lane, pos)
    last.kind = "last"
    last.dwell = stop_dwell(c.line, 0, last.planned_dep)
    stops.append(last)
    place_in = _back_to_depot(c, rb, number, place_out)
    # Leave the slot early enough to be at the first stop a few minutes before the first departure.
    dist = sum(float(net.edge(e).getLength()) for e in rb.edges[: ready_index + 1])
    drive = dist / 8.0 + (60.0 if place_out else 0.0)
    depart = max(0.0, trips[0] - READY_BEFORE_S - drive)
    if place_out is not None:
        depart_lane, depart_pos = place_out.lane, place_out.pos
    else:
        lane_obj = net.bus_lane(net.edge(rb.edges[0]))
        depart_lane = lane_obj.getID() if lane_obj is not None else f"{rb.edges[0]}_0"
        depart_pos = 0.0
    ends_in_slot = place_in is not None and rb.edges[-1] == place_in.edge
    return TransitVehicle(
        id=f"L{index}v{number}",
        line=index,
        number=number,
        depart=depart,
        trips=list(trips),
        stops=stops,
        route=rb.edges,
        depart_lane=depart_lane,
        depart_pos=depart_pos,
        arrival_pos=place_in.pos if ends_in_slot and place_in is not None else None,
        slot_out=place_out.center if place_out else None,
        slot_in=place_in.center if ends_in_slot and place_in is not None else None,
        depot=place_out.depot if place_out else depot_id,
        turns=trip_turns,
        parks=place_out is not None and ends_in_slot,
        arrival_lane=place_in.lane if ends_in_slot and place_in is not None else None,
        first_from_end=len(rb.edges) - first_at if depot_id else 0,
        last_from_end=len(rb.edges) - last_at if depot_id else 0,
        out_drawn_m=c.out_drawn_m,
        in_drawn_m=c.in_drawn_m,
    )


def _leave_depot(c: _LineRun, number: int) -> tuple[RouteBuilder, DepotPlace | None]:
    """A vehicle's route out of its depot slot, or from a gate when it has no slot it can leave."""
    net, circuit, depot_id, depots, out_edges = c.net, c.circuit, c.depot_id, c.depots, c.out_edges
    index = c.index
    place_out = depots.place(f"street:{index}", number) if depot_id else None
    if depot_id and place_out is None:
        log.warning(
            "road vehicle has no depot slot",
            line=c.line.get("name"),
            vehicle=number + 1,
            depot=depot_id,
            why=depots.why_no_slot(depot_id, f"street:{index}", number),
        )
        c.notes.append(
            note(
                f"vehicle {number + 1} has no slot in the depot: it starts at the depot gate",
                "road.note.noSlot",
                n=number + 1,
            )
        )
    rb = RouteBuilder(net)
    if place_out is not None:
        rb.add([place_out.edge])
        stuck = rb.add(out_edges) is None if out_edges else net.path(place_out.edge, circuit[0]) is None
        if stuck:
            c.notes.append(
                note(
                    f"vehicle {number + 1} cannot leave its depot: it starts on the street",
                    "road.note.cannotLeave",
                    n=number + 1,
                )
            )
            place_out = None
            rb = RouteBuilder(net)
    if place_out is None and depot_id:
        # Without a slot it starts just inside a gate, facing out: never on the way in, which would send
        # it round the yard to turn back.
        for gate in depots.gate_out.get(depot_id, []):
            rb = RouteBuilder(net)
            rb.add([gate])
            if out_edges and rb.add(out_edges) is not None:
                break
            if not out_edges and net.path(gate, circuit[0]) is not None:
                break
        else:
            # No gate to leave by: where the drawn pull-out run starts (inside the gate), else the street.
            rb = RouteBuilder(net)
            rb.add(c.drawn_start)
    return rb, place_out


def _trip_stops(
    c: _LineRun, rb: RouteBuilder, trips: list[float], trip_turns: list[int | None]
) -> tuple[list[PlannedStop], int] | Note:
    """Add a vehicle's trips to its route: their stops and the route index of the first stop's street.

    Why the line cannot run when a trip cannot be added.
    """
    m, circuit, turns, short = c.m, c.circuit, c.turns, c.short
    stops: list[PlannedStop] = []
    for t_i, dep in enumerate(trips):
        k = trip_turns[t_i]
        turn = turns[k] if k is not None else None
        if turn is None or turn.back_from == turn.turn_at:
            pieces = [circuit]
        else:
            # As far as the turn stop, the turn, and on from the stop it starts back from.
            pieces = [
                circuit[: m.at[turn.turn_at][0] + 1],
                short[k][2] if k is not None else [],
                circuit[m.at[turn.back_from][0] :],
            ]
        at = [rb.add(piece) for piece in pieces]
        if any(a is None for a in at):
            return (
                note("its circuit is not closed on the streets", "road.problem.notClosed")
                if t_i
                else note("it cannot be reached", "road.problem.unreachable")
            )
        if t_i == 0:
            first_at = (at[0] or 0) + m.at[0][0]
        t_offs = short[k][0] if k is not None and turn is not None else dict(enumerate(c.offs))
        for p_i in c.stops_order:
            if p_i not in t_offs:
                continue
            ei, lane, pos = m.at[p_i]
            st = _stop(c.points, p_i, t_i, dep + t_offs[p_i], lane, pos)
            st.first = p_i == 0
            if turn is not None and p_i == turn.turn_at:
                # The turn counts as an end: the vehicle waits there for its planned departure.
                st.kind = "end_stop"
            st.dwell = stop_dwell(c.line, p_i, st.planned_dep)
            stops.append(st)
    return stops, first_at


def _back_to_depot(
    c: _LineRun, rb: RouteBuilder, number: int, place_out: DepotPlace | None
) -> DepotPlace | None:
    """Add a vehicle's way back after its last trip to its route; the slot it ends in (None: none)."""
    net, m, circuit, depot_id, depots = c.net, c.m, c.circuit, c.depot_id, c.depots
    # On to the pull-in point (out of service), the pull-in run and the depot.
    if c.in_at and c.in_at in m.at:
        rb.add(circuit[: m.at[c.in_at][0] + 1])
    place_in = place_out
    if c.in_edges:
        rb.add(c.in_edges)
    if place_in is not None and rb.add([place_in.edge]) is None:
        c.notes.append(
            note(
                f"vehicle {number + 1} cannot get back into its depot: it ends on the street",
                "road.note.cannotReturn",
                n=number + 1,
            )
        )
        place_in = None
    if place_in is None and depot_id:
        # Without a slot to go back to: in through a gate, where it leaves the run.
        for gate in depots.gate_edges.get(depot_id, []):
            if net.path(rb.edges[-1], gate) is not None:
                rb.add([gate])
                break
    return place_in


def drawn_lengths(
    net: RoadNet,
    circuit: Sequence[str],
    m: Matched,
    pull_out: tuple[Sequence[str], int],
    pull_in: tuple[Sequence[str], int],
    yard: frozenset[str] = frozenset(),
) -> tuple[float | None, float | None]:
    """Lengths of the drawn pull-out and pull-in runs on the streets, m (None: not drawn or not matched).

    Measured as ``depot_routes`` measures the runs driven: the pull-out run from where it leaves the depot
    yard (``yard``) to the first stop's street, going on out of service along the circuit from the point
    where it joins it (``pull_out``: its edges and that point); the pull-in run from the last stop's street,
    along the circuit to the point where it leaves it (``pull_in``), to the yard.
    """
    out_edges, out_at = pull_out
    in_edges, in_at = pull_in

    def length(edges: Sequence[str]) -> float:
        return round(sum(float(net.edge(e).getLength()) for e in edges), 1)

    def joined(*pieces: Sequence[str]) -> list[str]:
        out: list[str] = []
        for e in (e for p in pieces for e in p):
            if not out or out[-1] != e:
                out.append(e)
        return out

    out_m = in_m = None
    if out_edges:
        # Out of service along the circuit to its end, short of the first stop's street.
        on = circuit[m.at[out_at][0] : m.end_at[0]] if out_at and out_at in m.at else []
        way = [e for e in joined(out_edges, on) if e not in yard]
        first = circuit[m.at[0][0]]
        if way and way[-1] == first:
            way.pop()
        out_m = length(way)
    if in_edges:
        on = circuit[: m.at[in_at][0] + 1] if in_at and in_at in m.at else []
        way = joined(on, in_edges)
        last = circuit[m.end_at[0]]
        if way and way[0] == last:
            way.pop(0)
        cut = next((i for i, e in enumerate(way) if e in yard), len(way))
        in_m = length(way[:cut])
    return out_m, in_m


#: Physical values of SUMO's ``Energy`` model for a battery or trolleybus: SUMO's documented example
#: values for a 12 m bus (sumo.dlr.de/docs/Models/Electric.html); mass, auxiliary power and battery size
#: come from the line's vehicle and the project's values.
BUS_ENERGY_PARAMS = {
    "frontSurfaceArea": 7.5,
    "airDragCoefficient": 0.7,
    "radialDragCoefficient": 0.1,
    "rollDragCoefficient": 0.01,
    "propulsionEfficiency": 0.9,
    "recuperationEfficiency": 0.6,
}

#: Lengths above which SUMO draws an articulated bus.
ARTICULATED_M = 15.0


def vtype(root: ET.Element, line: Mapping[str, Any]) -> str:
    """Add the line's vehicle type and return its id."""
    v = line["vehicle"]
    tid = f"line{int(line['index'])}"
    length = float(v.get("length_m", 12.0))
    energy = str(v.get("energy", "other"))
    max_speed = float(v.get("max_speed_kmh", 70.0)) / 3.6
    attrs = {
        "id": tid,
        "vClass": "bus",
        "length": f"{length:.2f}",
        "width": f"{float(v.get('width_m', 2.55)):.2f}",
        "maxSpeed": f"{max_speed:.2f}",
        **driving_attrs(v, max_speed),
        "minGap": f"{MIN_GAP_M}",
        "guiShape": "bus/trolley"
        if energy == "trolleybus"
        else ("bus/flexible" if length > ARTICULATED_M else "bus"),
        "color": str(line.get("color", "#d2392c")),
        "speedDev": "0",
    }
    if energy in ("battery", "trolleybus"):
        attrs["emissionClass"] = "Energy/unknown"
        # The running mass with the average passenger load (the panel's `mass_t`), else the vehicle's weight.
        attrs["mass"] = f"{float(v.get('mass_t') or v.get('weight_t', 18.0)) * 1000:.0f}"
    t = ET.SubElement(root, "vType", attrs)
    if energy in ("battery", "trolleybus"):
        cap_wh = max(1.0, float(v.get("battery_kwh") or 0.0) * 1000.0)
        params = {
            "has.battery.device": "true",
            "device.battery.capacity": f"{cap_wh:.0f}",
            "device.battery.chargeLevel": f"{cap_wh:.0f}",
            "constantPowerIntake": f"{float(v.get('hvac_kw', 0.0)) * 1000:.0f}",
            **{k: str(x) for k, x in BUS_ENERGY_PARAMS.items()},
        }
        for k, val in params.items():
            ET.SubElement(t, "param", key=k, value=val)
    return tid


def write_transit(
    plans: Sequence[LinePlan],
    lines: Sequence[Mapping[str, Any]],
    net: RoadNet,
    path: str,
    begin: float | None = None,
    end: float | None = None,
) -> None:
    """Write the vehicle types and vehicles of all lines, with their routes and stops, to a routes file.

    With ``begin`` and ``end``, vehicles that park in a depot slot stand there from ``begin`` until they
    leave, and again after their service until ``end`` (``depot_parking``); without, they come into the run
    when they leave and go when they are back.
    """
    root = ET.Element("routes")
    types = {int(ln["index"]): vtype(root, ln) for ln in lines}
    lengths = {int(ln["index"]): float(ln["vehicle"].get("length_m", 12.0)) for ln in lines}
    vehicles = [v for p in plans for v in p.vehicles]
    parking = begin is not None and end is not None
    for v in vehicles:
        # Parked from the start only when it leaves after the start; otherwise as without parking.
        v.parks = parking and v.parks and begin is not None and v.depart > float(f"{begin:.0f}")
    through = through_edges(vehicles)
    if parking:
        arrange_slots(vehicles, lengths, through)

    def written_depart(v: TransitVehicle) -> float:
        # The run starts at ``begin`` in whole seconds (``sim.run_sumo``); SUMO drops a vehicle that departs
        # before that, so the parked ones come in exactly then.
        return float(f"{begin:.0f}") if v.parks and begin is not None else float(v.depart)

    # SUMO reads the routes file in order and needs the vehicles sorted by when they come into the run.
    vehicles.sort(key=lambda v: (written_depart(v), v.id))
    for v in vehicles:
        parks = v.parks
        attrs = {
            "id": v.id,
            "type": types[v.line],
            "depart": f"{written_depart(v):.1f}",
            "departLane": v.depart_lane.rsplit("_", 1)[-1],
            "departPos": f"{v.depart_pos:.2f}",
            "departSpeed": "0",
        }
        if v.arrival_pos is not None:
            attrs["arrivalPos"] = f"{v.arrival_pos:.2f}"
        el = ET.SubElement(root, "vehicle", attrs)
        ET.SubElement(el, "route", edges=" ".join(v.route))
        if parks:
            off = lane_edge(v.depart_lane) in through
            ET.SubElement(el, "stop", depot_stop(v.depart_lane, v.depart_pos, v.depart, lengths[v.line], off))
        for s in v.stops:
            lane_len = float(net.net.getLane(s.lane).getLength())
            a, b = stop_range(s.pos, lane_len, lengths[v.line])
            st = {
                "lane": s.lane,
                "startPos": f"{a:.2f}",
                "endPos": f"{b:.2f}",
                "duration": f"{s.dwell:.1f}",
                "friendlyPos": "true",
                "tripId": f"{v.line}:{s.trip}:{'end' if s.kind == 'last' else s.point}",
            }
            if s.first or s.kind == "end_stop":
                st["until"] = f"{s.planned_dep:.1f}"
            if s.bay:
                # Off the lane while it stands, so the traffic behind passes the bay.
                st["parking"] = "true"
            ET.SubElement(el, "stop", st)
        if (
            parks
            and v.parks_back
            and v.arrival_lane is not None
            and v.arrival_pos is not None
            and end is not None
        ):
            off = lane_edge(v.arrival_lane) in through
            ET.SubElement(
                el, "stop", depot_stop(v.arrival_lane, v.arrival_pos, end + 60.0, lengths[v.line], off)
            )
    ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=True)


def write_wires(net: RoadNet, wired_ways: set[int], power_kw: float, path: str) -> int:
    """Write a charging station along every bus lane under a trolleybus wire (charging while driving).

    Returns:
        How many lanes are wired.
    """
    from mobsim_worker.jobs.road.osm import way_of_edge  # noqa: PLC0415

    root = ET.Element("additional")
    n = 0
    for e in net.net.getEdges():
        w = way_of_edge(e.getID())
        if w is None or w not in wired_ways:
            continue
        for lane in e.getLanes():
            if not lane.allows("bus"):
                continue
            ET.SubElement(
                root,
                "chargingStation",
                id=f"wire_{lane.getID()}",
                lane=lane.getID(),
                startPos="0",
                endPos=f"{lane.getLength():.2f}",
                power=f"{power_kw * 1000:.0f}",
                efficiency="0.95",
                chargeInTransit="1",
                chargeDelay="0",
            )
            n += 1
    ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=True)
    return n
