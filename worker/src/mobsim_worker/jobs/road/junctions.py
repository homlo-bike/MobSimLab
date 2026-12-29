"""Junction capacity report of the road run (#281): delay, queue, volume to capacity and level of service.

For each junction a street line drives through that has traffic lights, gives way, has stop signs or is a
roundabout, per approach (a street coming in) and lane group (its lanes with the same turns: left, through,
right, or a bus lane):

- **Measured in the run.** Volume (vehicles leaving the approach through the junction, buses counted as
  ``bus_pce`` cars), delay (the time they lost on the approach lanes and in the junction, per vehicle; SUMO's
  ``timeLoss``) and queue (the 95th percentile of the longest queue of standing vehicles on the group's lanes,
  sampled every ``SAMPLE_S``; standing vehicles one behind the other from the stop line), over the report's
  period only.
- **Capacity from the HCM 7th edition.** Traffic lights (chapter 19): saturation flow × the share of the time
  each movement actually had green in the run (green and yellow less ``lost_s`` each time it turns green),
  with the left and right turn factors. Give way and stop signs (chapter 20): the gap
  acceptance capacity of each movement that waits, from the measured flow of the movements it gives way to.
  All-way stops (chapter 21, simplified): one vehicle per ``allway_headway_s`` per lane. Roundabouts (chapter
  22): the entry capacity against the measured circulating flow in front of the entry. A lane shared by
  several movements gets the shared-lane capacity (HCM equation 20-43).
- **Level of service** from the delay with the HCM's limits (signalised: exhibit 19-8; stop, give way and
  roundabout: exhibits 20-2 and 22-8); F whenever the volume is over capacity.

A junction whose lights netconvert runs together with a neighbour's (``--tls.join``) is still reported on its
own. Permitted turns at lights (that give way in their green) get the green share only, without the loss of
waiting for gaps.
"""

from __future__ import annotations

import math
import xml.etree.ElementTree as ET  # noqa: S405 (SUMO's own output files)
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from mobsim_worker.jobs.road.network import RoadNet

#: How often the queues are sampled, s.
SAMPLE_S = 5.0

#: A vehicle slower than this stands in a queue, m/s.
STANDING_MPS = 0.5

#: Most room between a standing vehicle and the one in front (or the stop line) in the same queue, m.
QUEUE_GAP_M = 10.0

#: Junction types netconvert gives, by the kind the report shows (uncontrolled junctions are left out).
KINDS = {
    "traffic_light": "signal",
    "traffic_light_right_on_red": "signal",
    "priority": "give_way",
    "priority_stop": "stop",
    "allway_stop": "allway_stop",
}

#: Level of service limits on the delay per vehicle, s (A up to the first, B up to the second, …, F beyond).
LOS_SIGNAL = (10.0, 20.0, 35.0, 55.0, 80.0)  # HCM 7th edition, exhibit 19-8
LOS_UNSIGNALISED = (10.0, 15.0, 25.0, 35.0, 50.0)  # exhibits 20-2 (stop, give way), 21-8 and 22-8
LETTERS = "ABCDEF"

#: Critical headway and follow-up headway of a movement that waits for gaps, s (HCM exhibit 20-11, base
#: values for passenger cars): a left turn from the main road, then from the side street right, through, left.
GAPS = {"major_left": (4.1, 2.2), "right": (6.2, 3.3), "through": (6.5, 4.0), "left": (7.1, 3.5)}

#: Roundabout entry capacity, pc/h: a × exp(−b × circulating pc/h) (HCM equations 22-1 and 22-2): one
#: circulating lane, and the right-hand entry lane against two circulating lanes.
ROUNDABOUT_ONE = (1380.0, 1.02e-3)
ROUNDABOUT_TWO = (1420.0, 0.85e-3)


@dataclass(frozen=True)
class JunctionValues:
    """The project's values for the report (``road.junction_*`` in the assumption library)."""

    saturation_pcphpl: float = 1900.0
    left_factor: float = 0.95
    right_factor: float = 0.85
    lost_s: float = 4.0
    bus_pce: float = 2.0
    allway_headway_s: float = 4.0

    @classmethod
    def of(cls, v: Mapping[str, Any] | None) -> JunctionValues:
        """The values the scenario gives, else the defaults."""
        d = cls()
        if not isinstance(v, Mapping):
            return d

        def num(k: str, default: float) -> float:
            x = v.get(k)
            return float(x) if isinstance(x, int | float) and math.isfinite(x) and x > 0 else default

        return cls(
            saturation_pcphpl=num("saturation_pcphpl", d.saturation_pcphpl),
            left_factor=num("left_factor", d.left_factor),
            right_factor=num("right_factor", d.right_factor),
            lost_s=num("lost_s", d.lost_s),
            bus_pce=num("bus_pce", d.bus_pce),
            allway_headway_s=num("allway_headway_s", d.allway_headway_s),
        )


@dataclass
class Link:
    """One movement from a lane of an approach through the junction."""

    turn: str  # L, T or R
    via: str  # the internal lane it crosses the junction on
    tls: str | None  # its traffic light and link index
    index: int
    #: The internal lanes of the movements it gives way to.
    yields_to: list[str] = field(default_factory=list)


@dataclass
class Lane:
    """An approach lane and its movements."""

    id: str
    length_m: float
    links: list[Link]


@dataclass
class Group:
    """A lane group of an approach: lanes with the same movements (or the bus lanes)."""

    turns: str  # "L", "LT", "T", "TR", "R", "LTR"…
    bus: bool
    lanes: list[Lane]
    queue_samples: list[float] = field(default_factory=list)


@dataclass
class Approach:
    """A street coming into the junction."""

    edge: str
    street: str
    #: Where it comes from, degrees clockwise from north (0: from the north).
    from_deg: int
    major: bool
    groups: list[Group]


@dataclass
class Junction:
    """A junction of the report."""

    id: str
    kind: str  # signal | give_way | stop | allway_stop | roundabout
    name: str
    lonlat: tuple[float, float]
    approaches: list[Approach]
    #: Circulating lanes of a roundabout (1 or 2+), else 0.
    circulating: int = 0


def _turn(direction: str) -> str | None:
    if direction in ("s",):
        return "T"
    if direction in ("l", "L", "t"):
        return "L"
    if direction in ("r", "R"):
        return "R"
    return None


def _bearing(shape: Sequence[Sequence[float]]) -> int:
    """Where an approach comes from: the bearing from its end back along its last segment, degrees."""
    (x0, y0), (x1, y1) = shape[-2][:2], shape[-1][:2]
    deg = math.degrees(math.atan2(x0 - x1, y0 - y1)) % 360.0
    return int(round(deg)) % 360


def _drives(lane: Any) -> bool:
    return bool(lane.allows("passenger") or lane.allows("bus"))


def _approach(net: RoadNet, node: Any, edge: Any, inside: set[str]) -> Approach | None:
    """The approach of an incoming edge: its lanes grouped by their movements through ``node``."""
    groups: dict[tuple[bool, str], Group] = {}
    for lane in edge.getLanes():
        if not _drives(lane):
            continue
        links: list[Link] = []
        for c in lane.getOutgoing():
            to_edge = c.getToLane().getEdge()
            if to_edge.getFunction() != "" or not _drives(c.getToLane()):
                continue
            # At a roundabout, moving on along the ring from an entry is not a movement of the approach.
            turn = "T" if to_edge.getID() in inside else _turn(str(c.getDirection()))
            if turn is None:
                continue
            tls = c.getTLSID() or None
            links.append(Link(turn, str(c.getViaLaneID()), tls, int(c.getTLLinkIndex()) if tls else -1))
            links[-1].yields_to = [
                str(o.getViaLaneID())
                for o in node.getConnections()
                if o is not c and o.getViaLaneID() and node.forbids(o, c)
            ]
        if not links:
            continue
        bus = lane.allows("bus") and not lane.allows("passenger")
        turns = "".join(t for t in "LTR" if any(lk.turn == t for lk in links))
        groups.setdefault((bus, turns), Group(turns, bus, [])).lanes.append(
            Lane(str(lane.getID()), float(lane.getLength()), links)
        )
    if not groups:
        return None
    # The main road: no movement of the approach waits for another except its left turns.
    major = all(
        not lk.yields_to or lk.turn == "L" for g in groups.values() for ln in g.lanes for lk in ln.links
    )
    return Approach(
        edge=str(edge.getID()),
        street=net.street(edge),
        from_deg=_bearing(edge.getShape()),
        major=major,
        groups=sorted(groups.values(), key=lambda g: ("LTR".find(g.turns[0]), g.bus)),
    )


def select(net: RoadNet, routes: Iterable[Sequence[str]], also: Iterable[str] = ()) -> list[Junction]:
    """The junctions the street line vehicles drive through that the report covers, with their approaches.

    Inputs: the network and the edges of each line vehicle's route; ``also``: other junctions (node ids) to
    cover, such as a corridor's. A junction counts when it has traffic lights, gives way, has stop signs or is
    a roundabout, and three or more streets meet there.
    """
    on_routes: set[str] = {str(n) for n in also}
    for route in routes:
        for e0, e1 in zip(route, route[1:], strict=False):
            if net.has_edge(e0) and net.has_edge(e1):
                on_routes.add(str(net.edge(e0).getToNode().getID()))
    out: list[Junction] = []
    done: set[str] = set()
    for rb in net.net.getRoundabouts():
        nodes = [net.net.getNode(n) if isinstance(n, str) else n for n in rb.getNodes()]
        ids = {str(n.getID()) for n in nodes}
        if not ids & on_routes:
            continue
        done |= ids
        ring = {str(e) if isinstance(e, str) else str(e.getID()) for e in (rb.getEdges() or [])}
        approaches: list[Approach] = []
        circ = 1
        for n in nodes:
            for e in n.getIncoming():
                if e.getFunction() != "":
                    continue
                if str(e.getID()) in ring:
                    circ = max(circ, sum(1 for ln in e.getLanes() if _drives(ln)))
                    continue
                a = _approach(net, n, e, ring)
                if a is not None:
                    approaches.append(a)
        if not approaches:
            continue
        xs = [n.getCoord()[0] for n in nodes]
        ys = [n.getCoord()[1] for n in nodes]
        names = sorted({a.street for a in approaches if not a.street.startswith("an unnamed")})
        out.append(
            Junction(
                id=sorted(ids)[0],
                kind="roundabout",
                name=" / ".join(names),
                lonlat=net.lonlat(sum(xs) / len(xs), sum(ys) / len(ys)),
                approaches=approaches,
                circulating=circ,
            )
        )
    for nid in sorted(on_routes - done):
        node = net.net.getNode(nid)
        kind = KINDS.get(str(node.getType()))
        if kind is None:
            continue
        ends = {e.getFromNode().getID() for e in node.getIncoming()}
        ends |= {e.getToNode().getID() for e in node.getOutgoing()}
        if len(ends - {nid}) < 3:
            continue
        approaches = [
            a
            for e in node.getIncoming()
            if e.getFunction() == "" and (a := _approach(net, node, e, set())) is not None
        ]
        if len(approaches) < 2:
            continue
        # A junction that only gives way where nothing waits is not one.
        if kind == "give_way" and not any(
            lk.yields_to for a in approaches for g in a.groups for ln in g.lanes for lk in ln.links
        ):
            continue
        x, y = node.getCoord()[:2]
        names = sorted(
            {str(e.getName() or "").strip() for e in (*node.getIncoming(), *node.getOutgoing())} - {""}
        )
        out.append(Junction(nid, kind, " / ".join(names), net.lonlat(x, y), approaches))
    return out


class Sampler:
    """Watches the junctions while SUMO runs: green time per signal link, and the queues."""

    def __init__(self, junctions: Sequence[Junction], from_s: float, to_s: float) -> None:
        """Watch ``junctions`` over ``[from_s, to_s)``."""
        self.from_s = from_s
        self.to_s = to_s
        self.groups = [g for j in junctions for a in j.approaches for g in a.groups]
        self.tls = sorted({lk.tls for g in self.groups for ln in g.lanes for lk in ln.links if lk.tls})
        #: Per (traffic light, link index): seconds green or yellow, and how often it turned green.
        self.green: dict[tuple[str, int], float] = {}
        self.starts: dict[tuple[str, int], int] = {}
        self._was: dict[str, str] = {}
        self._next_sample = from_s

    def step(self, libsumo: Any, t: float, step_s: float) -> None:
        """Take what the junctions show after the step ending at ``t``."""
        if t <= self.from_s or t > self.to_s:
            return
        for tl in self.tls:
            state = str(libsumo.trafficlight.getRedYellowGreenState(tl))
            was = self._was.get(tl, "")
            for i, ch in enumerate(state):
                if ch in "GgyY":
                    self.green[(tl, i)] = self.green.get((tl, i), 0.0) + step_s
                    if ch in "Gg" and (i >= len(was) or was[i] not in "Gg"):
                        self.starts[(tl, i)] = self.starts.get((tl, i), 0) + 1
            self._was[tl] = state
        if t < self._next_sample:
            return
        self._next_sample = t + SAMPLE_S
        for g in self.groups:
            longest = 0.0
            for ln in g.lanes:
                longest = max(longest, _queue(libsumo, ln))
            g.queue_samples.append(longest)


def _queue(libsumo: Any, lane: Lane) -> float:
    """The queue at the end of a lane: standing vehicles one behind the other from the stop line, m."""
    standing = sorted(
        (
            (float(libsumo.vehicle.getLanePosition(v)), float(libsumo.vehicle.getLength(v)))
            for v in libsumo.lane.getLastStepVehicleIDs(lane.id)
            if float(libsumo.vehicle.getSpeed(v)) < STANDING_MPS
        ),
        reverse=True,
    )
    back = lane.length_m
    for front, length in standing:
        if back - front > QUEUE_GAP_M:
            break
        back = front - length
    return max(0.0, lane.length_m - back)


def write_lane_data(
    path: str,
    all_file: str,
    bus_file: str,
    from_s: float,
    to_s: float,
    bus_types: Sequence[str],
    every_s: float = 0.0,
) -> None:
    """Write the additional file that makes SUMO add up each lane's traffic over the report's period.

    Two outputs: every vehicle, and the street line vehicles alone (``bus_types``), with the junctions'
    internal lanes. With ``every_s`` (a run that saves checkpoints) in intervals of ``every_s`` from
    ``from_s``, which ``read_lane_data`` adds up.
    """
    root = ET.Element("additional")
    common = {"begin": f"{from_s:.0f}", "end": f"{to_s:.0f}", "withInternal": "true", "excludeEmpty": "true"}
    if every_s > 0:
        common["period"] = f"{every_s:.0f}"
    ET.SubElement(root, "laneData", {"id": "junctions_all", "file": all_file, **common})
    if bus_types:
        ET.SubElement(
            root,
            "laneData",
            {"id": "junctions_bus", "file": bus_file, "vTypes": " ".join(bus_types), **common},
        )
    ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=True)


@dataclass
class LaneCounts:
    """A lane's traffic over the report's period: vehicles in, vehicles out, and the time they lost (s)."""

    entered: float = 0.0
    left: float = 0.0
    time_loss: float = 0.0


def read_lane_data(path: str) -> dict[str, LaneCounts]:
    """Read SUMO's laneData output, summed over its intervals; empty when the file is missing."""
    out: dict[str, LaneCounts] = {}
    try:
        tree = ET.parse(path)  # noqa: S314 (written by SUMO in the run's folder)
    except (OSError, ET.ParseError):
        return out
    for lane in tree.iter("lane"):
        c = out.setdefault(str(lane.get("id")), LaneCounts())
        c.entered += float(lane.get("entered", 0) or 0)
        c.left += float(lane.get("left", 0) or 0)
        c.time_loss += float(lane.get("timeLoss", 0) or 0)
    return out


def level(delay_s: float, vc: float, signal: bool) -> str:
    """The level of service A–F for a delay per vehicle, F when the volume is over capacity."""
    if vc > 1.0:
        return "F"
    limits = LOS_SIGNAL if signal else LOS_UNSIGNALISED
    for i, lim in enumerate(limits):
        if delay_s <= lim:
            return LETTERS[i]
    return "F"


def gap_capacity(conflicting_pcph: float, tc: float, tf: float) -> float:
    """Potential capacity of a movement that waits for gaps in ``conflicting_pcph``, pc/h (HCM eq. 20-36)."""
    v = max(0.0, conflicting_pcph) / 3600.0
    if v <= 0:
        return 3600.0 / tf
    return conflicting_pcph * math.exp(-v * tc) / (1.0 - math.exp(-v * tf))


def roundabout_capacity(circulating_pcph: float, lanes: int) -> float:
    """Entry lane capacity of a roundabout against the circulating flow, pc/h (HCM eq. 22-1, 22-2)."""
    a, b = ROUNDABOUT_ONE if lanes <= 1 else ROUNDABOUT_TWO
    return a * math.exp(-b * max(0.0, circulating_pcph))


def _pct(xs: Sequence[float], q: float) -> float:
    if not xs:
        return 0.0
    s = sorted(xs)
    return s[min(len(s) - 1, int(len(s) * q))]


def report(
    junctions: Sequence[Junction],
    counts: Mapping[str, LaneCounts],
    bus_counts: Mapping[str, LaneCounts],
    sampler: Sampler,
    values: JunctionValues,
) -> list[dict[str, Any]]:
    """The report: per junction its approaches and lane groups with volume, capacity, v/c, delay, queue, LOS.

    Junctions come worst first (by their worst level of service, then their delay).
    """
    hours = max(1e-9, (sampler.to_s - sampler.from_s) / 3600.0)
    period = sampler.to_s - sampler.from_s

    def pcph(via: str) -> float:
        all_ = counts.get(via)
        bus = bus_counts.get(via)
        veh = all_.entered if all_ else 0.0
        buses = bus.entered if bus else 0.0
        return (veh + (values.bus_pce - 1.0) * buses) / hours

    out: list[dict[str, Any]] = []
    for j in junctions:
        signal = j.kind == "signal"
        approaches: list[dict[str, Any]] = []
        worst = "A"
        sum_delay = sum_veh = 0.0
        for a in j.approaches:
            groups: list[dict[str, Any]] = []
            for g in a.groups:
                vol = cap = loss = veh = 0.0
                for ln in g.lanes:
                    flows = [(lk, pcph(lk.via)) for lk in ln.links]
                    lane_vol = sum(f for _, f in flows)
                    caps: list[tuple[float, float]] = []
                    for lk, f in flows:
                        caps.append((f, _link_capacity(j, a, lk, flows, pcph, sampler, values, period)))
                    if lane_vol > 0:
                        lane_cap = lane_vol / sum(f / max(1e-9, c) for f, c in caps)
                    else:
                        lane_cap = sum(c for _, c in caps) / max(1, len(caps))
                    vol += lane_vol
                    cap += lane_cap
                    lc = counts.get(ln.id)
                    loss += lc.time_loss if lc else 0.0
                    for lk in ln.links:
                        vc_ = counts.get(lk.via)
                        if vc_:
                            loss += vc_.time_loss
                            veh += vc_.entered
                delay = loss / veh if veh > 0 else 0.0
                vc = vol / cap if cap > 0 else 0.0
                los = level(delay, vc, signal)
                worst = max(worst, los)
                sum_delay += delay * veh
                sum_veh += veh
                groups.append(
                    {
                        "turns": g.turns,
                        "bus": g.bus,
                        "lanes": len(g.lanes),
                        "volume_pcph": round(vol, 1),
                        "capacity_pcph": round(cap, 1),
                        "vc": round(vc, 3),
                        "delay_s": round(delay, 1),
                        "queue_m": round(_pct(g.queue_samples, 0.95), 1),
                        "los": los,
                    }
                )
            approaches.append({"street": a.street, "from_deg": a.from_deg, "groups": groups})
        delay = sum_delay / sum_veh if sum_veh > 0 else 0.0
        out.append(
            {
                "id": j.id,
                "kind": j.kind,
                "name": j.name,
                "lonlat": [round(j.lonlat[0], 6), round(j.lonlat[1], 6)],
                "delay_s": round(delay, 1),
                "los": worst,
                "approaches": approaches,
            }
        )
    out.sort(key=lambda r: (-LETTERS.index(r["los"]), -r["delay_s"], r["id"]))
    return out


def _link_capacity(
    j: Junction,
    a: Approach,
    lk: Link,
    flows: Sequence[tuple[Link, float]],
    pcph: Any,
    sampler: Sampler,
    v: JunctionValues,
    period: float,
) -> float:
    """Capacity of one movement of a lane, pc/h, as if the lane served it alone."""
    turn_factor = v.left_factor if lk.turn == "L" else v.right_factor if lk.turn == "R" else 1.0
    if j.kind == "signal" and lk.tls is not None:
        key = (lk.tls, lk.index)
        effective = sampler.green.get(key, 0.0) - sampler.starts.get(key, 0) * v.lost_s
        share = max(0.0, effective) / max(1e-9, period)
        return v.saturation_pcphpl * turn_factor * share
    if j.kind == "allway_stop":
        return 3600.0 / v.allway_headway_s
    conflicting = sum(pcph(via) for via in lk.yields_to)
    if j.kind == "roundabout":
        return roundabout_capacity(conflicting, j.circulating) if lk.yields_to else v.saturation_pcphpl
    if not lk.yields_to:
        return v.saturation_pcphpl * turn_factor
    if lk.turn == "L":
        tc, tf = GAPS["major_left" if a.major else "left"]
    elif lk.turn == "R":
        tc, tf = GAPS["right"]
    else:
        tc, tf = GAPS["through"]
    return gap_capacity(conflicting, tc, tf)
