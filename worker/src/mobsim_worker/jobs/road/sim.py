"""The SUMO run itself (libsumo): step, watch the street line vehicles, record the replay, then measure.

While SUMO steps, the street line vehicles are watched:

- **Replay.** Their position, heading, speed and battery charge every ``frame_s`` seconds.
- **Lost time.** Each step a vehicle stands (below 0.5 m/s) away from a stop counts as lost: at signals when
  the next traffic light is within 40 m and not green, else in traffic.
- **Gridlock.** A vehicle that has stood over 5 minutes away from a stop and a red light is a run event.
  Nothing is teleported (``--time-to-teleport -1``): the vehicle stays where it is.
- **Jams.** A background car that has stood for ``CAR_STUCK_S`` is taken out of the run, as SUMO's own
  teleport would after 5 minutes, so that junctions where cars block each other clear again instead of
  locking up whole districts round the buses (Damascus bug 30). Street line vehicles are never taken out.
- **Energy.** A battery or trolleybus that runs out of charge stops where it is (a run event; no recharge).

After the run, SUMO's stop output gives each stop's departure; with the plan it gives punctuality, delays,
bunching and circuit times per line.
"""

from __future__ import annotations

import contextlib
import gzip
import json
import math
import time
import xml.etree.ElementTree as ET  # noqa: S405 (SUMO's own output files)
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from mobsim_worker.jobs.road.checkpoint import SAVE_OPTIONS, CheckpointUnusable, Saved, Stage
from mobsim_worker.jobs.road.crossings import is_crossing_light
from mobsim_worker.jobs.road.network import sumo_binary
from mobsim_worker.jobs.road.service import LinePlan, PlannedStop, TransitVehicle

#: Speed below which a vehicle counts as standing, m/s.
STANDING_MPS = 0.5

#: A traffic light this close ahead, not green, means the vehicle waits at the signal, m.
SIGNAL_NEAR_M = 40.0

#: Standing this long away from a stop is a gridlock event, s.
GRIDLOCK_S = 300.0

#: A background car standing this long (``getWaitingTime``) is taken out of the run, s.
CAR_STUCK_S = 180.0
#: Prefix of the trams the rail kernel hands to SUMO (``trams.PREFIX``).
TRAM_PREFIX = "tram:"

#: Simulated seconds between looks for stuck background cars.
CAR_CHECK_EVERY_S = 30.0

#: Most places kept in a run's list of where the street line vehicles lose time.
HOTSPOTS_KEPT = 12

#: Most position samples kept for the replay (vehicles × frames); the frame interval grows to stay below it.
MAX_SAMPLES = 1_500_000

#: Simulated seconds between progress reports.
PROGRESS_EVERY_S = 120.0

#: Least wall-clock time between progress reports, s (fast runs would otherwise write the run row too often).
PROGRESS_MIN_WALL_S = 1.0


@dataclass
class Watch:
    """What the loop learns about one street line vehicle."""

    vehicle: TransitVehicle
    frame0: int = -1
    samples: list[int] = field(default_factory=list)
    lost_traffic_s: float = 0.0
    lost_signals_s: float = 0.0
    stood_since: float | None = None
    gridlocked: bool = False
    energy_out: bool = False
    consumed_wh: float = 0.0
    regenerated_wh: float = 0.0
    charged_wh: float = 0.0
    capacity_wh: float = 0.0
    min_charge_wh: float | None = None
    distance_m: float = 0.0
    arrived: bool = False
    last_lonlat: tuple[float, float] | None = None
    #: For a vehicle parked in its depot slot from the start (``depot_parking``): when it left the slot, and
    #: when it stood in its slot again (or was taken out of the run on its depot lane), s.
    left_slot_s: float | None = None
    back_s: float | None = None
    #: Battery energy used and given back before it left its slot, Wh (not counted).
    consumed_before_wh: float = 0.0
    regenerated_before_wh: float = 0.0


@dataclass
class Hotspot:
    """One place where street line vehicles stood outside their stops: a red light, a street or a junction."""

    kind: str
    """``signal`` (waiting at a red light), ``street`` (standing in traffic on a street) or ``junction``."""
    ref: str
    """SUMO's traffic light or edge id."""
    name: str
    """The street's name (empty when OSM gives none)."""
    lonlat: tuple[float, float]
    """Where the first vehicle stood there."""
    lost_s: float = 0.0
    """Seconds lost there by all street line vehicles together."""
    lines: set[int] = field(default_factory=set)
    """The lines whose vehicles lost time there."""
    period_lost_s: float = 0.0
    """The part of ``lost_s`` in the reported period (``run_sumo``'s ``period``)."""
    period_lines: set[int] = field(default_factory=set)
    """The lines whose vehicles lost time there in the reported period."""


@dataclass
class SimOutcome:
    """What the run produced: per-vehicle watches, events, totals and the replay."""

    watches: dict[str, Watch]
    events: list[dict[str, Any]]
    teleports: int
    collisions: int
    background_inserted: int
    background_removed: int
    sim_end: float
    wall_s: float
    stopped: bool
    frame_s: float
    begin: float
    frames: int
    hotspots: dict[str, Hotspot] = field(default_factory=dict)


@dataclass(frozen=True)
class ConflictLimits:
    """When an encounter of two vehicles counts as a conflict (surrogate safety measures)."""

    ttc_s: float = 1.5
    """Time to collision below this, s."""
    drac_mps2: float = 3.4
    """Deceleration needed to avoid a crash above this, m/s²."""
    pet_s: float = 2.0
    """Post-encroachment time below this, s."""


def frame_interval(vehicles: int, span_s: float, base_s: float = 2.0) -> float:
    """Seconds between replay frames, at least ``base_s``, so that samples stay below ``MAX_SAMPLES``."""
    if vehicles <= 0 or span_s <= 0:
        return base_s
    need = vehicles * span_s / MAX_SAMPLES
    return float(max(base_s, math.ceil(need)))


def run_sumo(
    *,
    files: Mapping[str, str],
    plans: Sequence[LinePlan],
    begin: float,
    end: float,
    step_s: float,
    seed: int,
    report: Callable[[float, float], None],
    should_stop: Callable[[], bool],
    conflicts: ConflictLimits | None = None,
    each_step: Callable[[Any, float, float], None] | None = None,
    period: tuple[float, float] | None = None,
    checkpoint: Stage | None = None,
) -> SimOutcome:
    """Run SUMO from ``begin`` until every street line vehicle has arrived, or ``end``.

    Args:
        files: ``net``, ``routes`` (comma-separated), ``additional`` (or empty), ``stops``, ``tripinfo``.
        plans: The planned lines.
        begin: First second of the run.
        end: Last second (the run stops then even if vehicles are still out).
        step_s: SUMO step length, s.
        seed: SUMO's random seed.
        report: Gets the simulated time and ``end`` now and then.
        should_stop: True when the run must stop (cancelled, or the worker is stopping).
        conflicts: The limits below which an encounter of two vehicles is a conflict; with ``files["ssm"]``
            SUMO's SSM device writes them there. None: conflicts are not looked for.
        each_step: Called after each step with libsumo, the time and the step length (the junction report).
        period: The period the results report (from, to), s; the hotspots also add up the time lost in it.
            None: the whole run.
        checkpoint: Where and what the run saves every ``checkpoint.store.every_s`` simulated seconds, and
            goes on from when the stage has a checkpoint (``checkpoint.py``); None: no checkpoints.

    Returns:
        What happened.
    """
    import libsumo  # noqa: PLC0415 (only in the worker image and local builds with the ``sim`` extra)

    args = _sumo_args(files, plans, begin, end, step_s, seed, conflicts)
    watches = {v.id: Watch(v) for p in plans for v in p.vehicles}
    energy_ids = {v.id for p in plans if p.energy in ("battery", "trolleybus") for v in p.vehicles}
    span = end - begin
    frame_s = frame_interval(len(watches), span)
    events: list[dict[str, Any]] = []
    hotspots: dict[str, Hotspot] = {}
    teleports = 0
    collisions = 0
    inserted_bg = 0
    removed_bg = 0
    wall_before = 0.0
    t = begin
    next_frame = begin
    next_report = begin
    next_check = begin + CAR_CHECK_EVERY_S
    # Dicts, not sets: the vehicles are followed in the order they entered, the same in every process.
    active: dict[str, None] = {}
    parked: dict[str, None] = {}
    left = set(watches)
    saved: Saved | None = None
    next_save = math.inf
    if checkpoint is not None:
        args += list(SAVE_OPTIONS)
        saved = checkpoint.load()
        if saved is not None:
            loop = saved.payload["loop"]
            watches = loop["watches"]
            events, hotspots = loop["events"], loop["hotspots"]
            teleports, collisions = loop["teleports"], loop["collisions"]
            inserted_bg, removed_bg = loop["inserted_bg"], loop["removed_bg"]
            wall_before = loop["wall_s"]
            next_frame, next_report, next_check = loop["next_frame"], loop["next_report"], loop["next_check"]
            active, parked, left = loop["active"], loop["parked"], loop["left"]
            t = saved.t
            args[args.index("--begin") + 1] = repr(saved.t)
            args += ["--load-state", saved.state_file]
        next_save = checkpoint.next_after(t)
    wall0 = time.monotonic()
    if saved is not None and checkpoint is not None:
        try:
            libsumo.start(args)
            checkpoint.after_load(libsumo, saved)
            for vid in active:
                if watches[vid].energy_out:
                    libsumo.vehicle.setSpeed(vid, 0.0)  # out of charge: stands where it is (``_energy``)
        except Exception as e:  # a damaged state, another SUMO: the road run starts the peak over
            with contextlib.suppress(Exception):
                libsumo.close()
            raise CheckpointUnusable(f"SUMO's state could not be loaded: {e}") from e
    else:
        libsumo.start(args)
    stopped = False
    try:
        last_wall = -PROGRESS_MIN_WALL_S
        while t < end:
            libsumo.simulationStep()
            t = float(libsumo.simulation.getTime())
            inserted_bg += _vehicles_in_and_out(libsumo, watches, energy_ids, active, parked, left, t)
            teleports += int(libsumo.simulation.getStartingTeleportNumber())
            collisions += int(libsumo.simulation.getCollidingVehiclesNumber())
            frame = t >= next_frame
            for vid in active:
                _watch_step(
                    libsumo,
                    vid,
                    watches[vid],
                    t,
                    step_s,
                    frame,
                    energy_ids,
                    events,
                    hotspots,
                    begin,
                    frame_s,
                    period,
                )
            if frame:
                next_frame += frame_s
            if each_step is not None:
                each_step(libsumo, t, step_s)
            if t >= next_check:
                next_check = t + CAR_CHECK_EVERY_S
                removed_bg += _clear_stuck_cars(libsumo, watches)
            if t >= next_report and time.monotonic() - last_wall >= PROGRESS_MIN_WALL_S:
                next_report = t + PROGRESS_EVERY_S
                last_wall = time.monotonic()
                report(t, end)
                if should_stop():
                    stopped = True
                    break
            if not left and t >= max((v.vehicle.depart for v in watches.values()), default=begin):
                break
            if checkpoint is not None and t >= next_save - 1e-6:
                next_save = checkpoint.next_after(t)
                loop = {
                    "watches": watches,
                    "events": events,
                    "hotspots": hotspots,
                    "teleports": teleports,
                    "collisions": collisions,
                    "inserted_bg": inserted_bg,
                    "removed_bg": removed_bg,
                    "wall_s": wall_before + time.monotonic() - wall0,
                    "next_frame": next_frame,
                    "next_report": next_report,
                    "next_check": next_check,
                    "active": active,
                    "parked": parked,
                    "left": left,
                }
                checkpoint.save(libsumo, t, loop)
    finally:
        libsumo.close()
    if saved is not None and checkpoint is not None:
        checkpoint.join(saved)
    events.extend(_not_back(watches, t))
    return SimOutcome(
        watches=watches,
        events=events,
        teleports=teleports,
        collisions=collisions,
        background_inserted=inserted_bg,
        background_removed=removed_bg,
        sim_end=t,
        wall_s=wall_before + time.monotonic() - wall0,
        stopped=stopped,
        frame_s=frame_s,
        begin=begin,
        frames=int((t - begin) / frame_s) + 1,
        hotspots=hotspots,
    )


def _sumo_args(
    files: Mapping[str, str],
    plans: Sequence[LinePlan],
    begin: float,
    end: float,
    step_s: float,
    seed: int,
    conflicts: ConflictLimits | None,
) -> list[str]:
    """SUMO's command line for ``run_sumo``."""
    args = [
        sumo_binary("sumo"),
        "-n",
        files["net"],
        "-r",
        files["routes"],
        "--begin",
        f"{begin:.0f}",
        "--end",
        f"{end:.0f}",
        "--step-length",
        f"{step_s}",
        "--seed",
        str(seed),
        "--time-to-teleport",
        "-1",
        "--collision.action",
        "warn",
        "--stop-output",
        files["stops"],
        "--tripinfo-output",
        files["tripinfo"],
        "--no-step-log",
        "--duration-log.disable",
        "--xml-validation",
        "never",
        "--default.action-step-length",
        "1",
    ]
    if files.get("additional"):
        args += ["-a", files["additional"]]
    if files.get("ssm") and conflicts is not None:
        # The street line vehicles (and the trams, by their type: ``trams.Trams.ssm``) watch the vehicles
        # round them; an encounter that passes a threshold is written with its place on the map, whichever of
        # the two is ahead (two buses both write it: ``read_conflicts`` counts it once). Not every
        # car: SUMO keeps each step of an encounter until it ends, and cars queued side by side for an hour
        # took a city's morning peak past 14 GB (Damascus); conflicts with a bus or tram are the ones the
        # results report by line.
        ids = [v.id for p in plans for v in p.vehicles]
        args += [
            "--device.ssm.probability",
            "0",
            *(["--device.ssm.explicit", ",".join(ids)] if ids else []),
            "--device.ssm.measures",
            "TTC DRAC PET",
            "--device.ssm.thresholds",
            f"{conflicts.ttc_s} {conflicts.drac_mps2} {conflicts.pet_s}",
            "--device.ssm.file",
            files["ssm"],
            "--device.ssm.geo",
            "true",
            "--device.ssm.write-na",
            "false",
        ]
    return args


def _vehicles_in_and_out(
    libsumo: Any,
    watches: dict[str, Watch],
    energy_ids: set[str],
    active: dict[str, None],
    parked: dict[str, None],
    left: set[str],
    t: float,
) -> int:
    """Follow the vehicles that entered, left their slot, arrived or parked back in this step (``run_sumo``).

    Returns the number of background cars that entered.
    """
    inserted_bg = 0
    for vid in libsumo.simulation.getDepartedIDList():
        if vid in watches:
            # A vehicle parked in its depot slot is watched once it leaves it (depot_parking).
            (parked if watches[vid].vehicle.parks else active)[vid] = None
        elif not vid.startswith(TRAM_PREFIX):
            inserted_bg += 1
    for vid in list(parked):
        if t >= watches[vid].vehicle.depart and not libsumo.vehicle.getStopState(vid) & 1:
            parked.pop(vid, None)
            active[vid] = None
            watches[vid].left_slot_s = t
            if vid in energy_ids:
                _leave_slot_charged(libsumo, vid, watches[vid])
    for vid in libsumo.simulation.getArrivedIDList():
        if vid in watches:
            active.pop(vid, None)
            left.discard(vid)
            watches[vid].arrived = True
    for vid in [v for v in active if watches[v].vehicle.parks and watches[v].vehicle.parks_back]:
        w = watches[vid]
        back = _parked_back(libsumo, vid, w.vehicle)
        if not back and _held_up_at_slot(libsumo, vid, w, t):
            # Held up on its depot lane by a vehicle standing short of its slot (the vehicles came
            # back in another order than planned): it is back, and leaves the run so it does not
            # block the lane for the ones behind it.
            libsumo.vehicle.remove(vid)
            back = True
        if back:
            active.pop(vid, None)
            left.discard(vid)
            w.arrived = True
            w.back_s = t
    return inserted_bg


def _watch_step(
    libsumo: Any,
    vid: str,
    w: Watch,
    t: float,
    step_s: float,
    frame: bool,
    energy_ids: set[str],
    events: list[dict[str, Any]],
    hotspots: dict[str, Hotspot],
    begin: float,
    frame_s: float,
    period: tuple[float, float] | None,
) -> None:
    """Measure a street line vehicle in this step: time lost, distance, energy and its replay frame."""
    speed = float(libsumo.vehicle.getSpeed(vid))
    at_stop = bool(libsumo.vehicle.getStopState(vid) & 1)
    if speed < STANDING_MPS and not at_stop:
        tls = libsumo.vehicle.getNextTLS(vid)
        red = _held_by_light(libsumo, vid, tls)
        if red:
            w.lost_signals_s += step_s
        else:
            w.lost_traffic_s += step_s
        in_period = period is None or period[0] <= t < period[1]
        _lose(libsumo, hotspots, vid, w, step_s, str(tls[0][0]) if red else None, in_period)
        if w.stood_since is None:
            w.stood_since = t
        elif not w.gridlocked and not red and t - w.stood_since >= GRIDLOCK_S:
            w.gridlocked = True
            x, y = libsumo.vehicle.getPosition(vid)
            lon, lat = libsumo.simulation.convertGeo(x, y)
            events.append(
                {
                    "kind": "gridlock",
                    "t": t,
                    "vehicle": vid,
                    "line": w.vehicle.line,
                    "lonlat": [round(lon, 6), round(lat, 6)],
                    "edge": libsumo.vehicle.getRoadID(vid),
                }
            )
    else:
        w.stood_since = None
    if frame or vid in energy_ids and int(t) % 10 == 0:
        w.distance_m = float(libsumo.vehicle.getDistance(vid))
        if vid in energy_ids:
            _energy(libsumo, vid, w, t, events)
    if frame:
        x, y = libsumo.vehicle.getPosition(vid)
        lon, lat = libsumo.simulation.convertGeo(x, y)
        w.last_lonlat = (lon, lat)
        k = int(round((t - begin) / frame_s))
        if w.frame0 < 0:
            w.frame0 = k
        # Fill frames the vehicle was in the network but not sampled (should not happen).
        while w.frame0 + len(w.samples) // 5 < k:
            w.samples.extend(w.samples[-5:] if w.samples else [0, 0, 0, 0, -1])
        soc = -1
        if w.capacity_wh > 0 and w.min_charge_wh is not None:
            soc = int(round(100 * _charge(libsumo, vid) / w.capacity_wh))
        w.samples.extend(
            [
                int(round(lon * 1e5)),
                int(round(lat * 1e5)),
                int(round(float(libsumo.vehicle.getAngle(vid)))) % 360,
                int(round(speed * 3.6)),
                soc,
            ]
        )


def _not_back(watches: Mapping[str, Watch], t: float) -> list[dict[str, Any]]:
    """An event for each vehicle that left and was not back when the run ended at ``t``."""
    events: list[dict[str, Any]] = []
    for vid, w in watches.items():
        if not w.arrived and w.vehicle.depart < t:
            events.append(
                {
                    "kind": "not_back",
                    "t": t,
                    "vehicle": vid,
                    "line": w.vehicle.line,
                    "lonlat": [round(w.last_lonlat[0], 6), round(w.last_lonlat[1], 6)]
                    if w.last_lonlat
                    else None,
                }
            )
    return events


def _lose(
    libsumo: Any,
    hotspots: dict[str, Hotspot],
    vid: str,
    w: Watch,
    step_s: float,
    signal: str | None,
    in_period: bool = True,
) -> None:
    """Add a step that a street line vehicle stood outside its stops to the place where it stood.

    ``signal`` is the red traffic light it waits at, None when it stands in traffic; ``in_period`` whether the
    step is in the reported period.
    """
    if signal is not None:
        kind = "level_crossing" if is_crossing_light(signal) else "signal"
        key, ref = f"signal:{signal}", signal
    else:
        ref = str(libsumo.vehicle.getRoadID(vid))
        kind = "junction" if ref.startswith(":") else "street"
        key = f"{kind}:{ref}"
    h = hotspots.get(key)
    if h is None:
        x, y = libsumo.vehicle.getPosition(vid)
        lon, lat = libsumo.simulation.convertGeo(x, y)
        road = str(libsumo.vehicle.getRoadID(vid))
        name = "" if road.startswith(":") else str(libsumo.edge.getStreetName(road))
        h = hotspots[key] = Hotspot(kind=kind, ref=ref, name=name, lonlat=(round(lon, 6), round(lat, 6)))
    h.lost_s += step_s
    h.lines.add(w.vehicle.line)
    if in_period:
        h.period_lost_s += step_s
        h.period_lines.add(w.vehicle.line)


def hotspot_list(hotspots: Mapping[str, Hotspot]) -> list[dict[str, Any]]:
    """The places where the street line vehicles lost most time, most first (``HOTSPOTS_KEPT`` at most)."""
    top = sorted(hotspots.values(), key=lambda h: (-h.lost_s, h.kind, h.ref))[:HOTSPOTS_KEPT]
    return [
        {
            "kind": h.kind,
            "name": h.name,
            "lonlat": list(h.lonlat),
            "lost_s": round(h.lost_s, 1),
            "lines": sorted(h.lines),
        }
        for h in top
        if h.lost_s > 0
    ]


#: How far back from a closed level crossing a queue still waits for the train, m (beyond ``SIGNAL_NEAR_M``).
CROSSING_QUEUE_M = 1000.0

#: Largest gap to the vehicle ahead for two standing vehicles to be in one queue, m.
QUEUE_GAP_M = 10.0

#: A background car queued at a closed level crossing is taken out after standing this long, s: it waits for
#: the train, but closures run together (trains close behind one another) must not pile cars up without end.
CROSSING_STUCK_S = 900.0


def _held_by_light(libsumo: Any, vid: str, tls: Sequence[Any]) -> bool:
    """Whether a standing vehicle waits for the light ahead (``tls`` is its ``getNextTLS``).

    That is a red light close by, or a closed level crossing whose queue reaches back to the vehicle: each
    vehicle ahead of it up to the crossing stands, bumper to bumper, and waits for the same light.
    """
    if not tls:
        return False
    tl, dist, state = str(tls[0][0]), float(tls[0][2]), str(tls[0][3])
    if state in ("G", "g"):
        return False
    if dist <= SIGNAL_NEAR_M:
        return True
    if not is_crossing_light(tl) or dist > CROSSING_QUEUE_M:
        return False
    cur = vid
    for _ in range(int(CROSSING_QUEUE_M / 5)):
        lead = libsumo.vehicle.getLeader(cur, dist)
        if not lead or not lead[0] or float(lead[1]) > QUEUE_GAP_M:
            return False
        cur = str(lead[0])
        if float(libsumo.vehicle.getSpeed(cur)) >= STANDING_MPS:
            return False
        ahead = libsumo.vehicle.getNextTLS(cur)
        if not ahead or str(ahead[0][0]) != tl:
            return False
        dist = float(ahead[0][2])
        if dist <= SIGNAL_NEAR_M:
            return True
    return False


def _clear_stuck_cars(libsumo: Any, watches: Mapping[str, Watch]) -> int:
    """Take out the background cars that have stood for ``CAR_STUCK_S``; return how many.

    Cars queued at a closed level crossing are waiting for the train, not stuck: they stay up to
    ``CROSSING_STUCK_S``.
    """
    n = 0
    for vid in libsumo.vehicle.getIDList():
        if vid in watches or vid.startswith(TRAM_PREFIX):
            continue  # The rail kernel follows its trams (``trams``).
        waited = float(libsumo.vehicle.getWaitingTime(vid))
        if waited < CAR_STUCK_S:
            continue
        if waited < CROSSING_STUCK_S:
            nxt = libsumo.vehicle.getNextTLS(vid)
            if nxt and is_crossing_light(str(nxt[0][0])) and _held_by_light(libsumo, vid, nxt):
                continue
        libsumo.vehicle.remove(vid)
        n += 1
    return n


def _charge(libsumo: Any, vid: str) -> float:
    return float(libsumo.vehicle.getParameter(vid, "device.battery.chargeLevel") or 0.0)


def _energy(libsumo: Any, vid: str, w: Watch, t: float, events: list[dict[str, Any]]) -> None:
    """Read a vehicle's battery; stop it for good when it has run out of charge."""
    get = libsumo.vehicle.getParameter
    if w.capacity_wh <= 0:
        w.capacity_wh = float(get(vid, "device.battery.capacity") or 0.0)
    charge = _charge(libsumo, vid)
    w.consumed_wh = float(get(vid, "device.battery.totalEnergyConsumed") or 0.0) - w.consumed_before_wh
    w.regenerated_wh = (
        float(get(vid, "device.battery.totalEnergyRegenerated") or 0.0) - w.regenerated_before_wh
    )
    w.min_charge_wh = charge if w.min_charge_wh is None else min(w.min_charge_wh, charge)
    if charge <= 0.0 and not w.energy_out:
        w.energy_out = True
        libsumo.vehicle.setSpeed(vid, 0.0)
        x, y = libsumo.vehicle.getPosition(vid)
        lon, lat = libsumo.simulation.convertGeo(x, y)
        events.append(
            {
                "kind": "energy_out",
                "t": t,
                "vehicle": vid,
                "line": w.vehicle.line,
                "lonlat": [round(lon, 6), round(lat, 6)],
            }
        )


#: SUMO's emission class of the background cars when the scenario names none (HBEFA 4.2 petrol car, Euro 6).
CAR_EMISSION_CLASS = "HBEFA4/PC_petrol_Euro-4"

#: Most streets kept in a run's list of where the cars emit most.
EMISSION_STREETS_KEPT = 20


def write_measures(
    path: str, emissions_file: str, vtype: str = "car", every_s: float = 0.0, anchor: float = 0.0
) -> None:
    """Write the additional file that makes SUMO add up the cars' exhaust per street over the run.

    One ``edgeData`` of type ``emissions`` for vehicles of type ``vtype`` (the background cars; the street
    lines' own energy is measured per vehicle), written once at the end of the run to ``emissions_file``.
    With ``every_s`` (a run that saves checkpoints), it is written every ``every_s`` seconds from ``anchor``
    (and whole intervals before it, from 0 on) instead, so each checkpoint finds the intervals before it
    written; ``read_emissions`` adds the intervals up.
    """
    root = ET.Element("additional")
    timing: dict[str, str] = {}
    if every_s > 0:
        timing = {
            # The first interval boundary at or after 0 that is ``anchor`` less a whole number of intervals
            # (SUMO refuses a negative begin).
            "begin": f"{anchor % every_s:.0f}",
            "period": f"{every_s:.0f}",
        }
    attrs = {
        "id": "cars",
        "type": "emissions",
        "file": emissions_file,
        "vTypes": vtype,
        "excludeEmpty": "true",
    }
    ET.SubElement(root, "edgeData", {**attrs, **timing})
    ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=True)


def read_emissions(path: str, streets: Mapping[str, tuple[str, float]]) -> dict[str, Any] | None:
    """Add up SUMO's emission output of the cars: for the network, and per street by name.

    Args:
        path: SUMO's ``edgeData`` emission output (absolute values per edge in mg; fuel in mg).
        streets: Per edge id its street name (empty when OSM gives none) and its length in metres.

    Returns:
        ``total`` and ``streets`` (most CO2 first, ``EMISSION_STREETS_KEPT`` at most), each with
        ``car_km``, ``fuel_kg``, ``co2_kg``, ``nox_g`` and ``pm_g``; None when the file cannot be read.
        Car-km are the time cars spent on the edge times their mean speed there.
    """
    try:
        root = ET.parse(path).getroot()  # noqa: S314
    except (OSError, ET.ParseError):
        return None

    def num(el: ET.Element, key: str) -> float:
        try:
            v = float(el.get(key, "0"))
        except ValueError:
            return 0.0
        return v if math.isfinite(v) else 0.0

    keys = ("car_km", "fuel_kg", "co2_kg", "nox_g", "pm_g")
    total = dict.fromkeys(keys, 0.0)
    by_name: dict[str, dict[str, float]] = {}
    for el in root.iter("edge"):
        edge = el.get("id", "")
        name, length_m = streets.get(edge, ("", 0.0))
        # ``traveltime`` is the time to cross the edge at the mean speed of the cars sampled there.
        tt = num(el, "traveltime")
        km = num(el, "sampledSeconds") * (length_m / tt) / 1000.0 if tt > 0 else 0.0
        row = {
            "car_km": km,
            "fuel_kg": num(el, "fuel_abs") / 1e6,
            "co2_kg": num(el, "CO2_abs") / 1e6,
            "nox_g": num(el, "NOx_abs") / 1e3,
            "pm_g": num(el, "PMx_abs") / 1e3,
        }
        for k in keys:
            total[k] += row[k]
        if name:
            mine = by_name.setdefault(name, dict.fromkeys(keys, 0.0))
            for k in keys:
                mine[k] += row[k]

    def rounded(d: Mapping[str, float]) -> dict[str, float]:
        return {k: round(v, 3) for k, v in d.items()}

    top = sorted(by_name.items(), key=lambda kv: (-kv[1]["co2_kg"], kv[0]))[:EMISSION_STREETS_KEPT]
    return {
        "total": rounded(total),
        "streets": [{"name": n, **rounded(v)} for n, v in top if v["co2_kg"] > 0],
    }


#: Most places kept in a run's list of where vehicles came into conflict.
CONFLICT_PLACES_KEPT = 20

#: SUMO's encounter types by the kind of conflict they are (SSM device documentation, "Encounter types").
_CONFLICT_KINDS: dict[int, str] = {
    **dict.fromkeys((1, 2, 3, 18), "rear_end"),
    **dict.fromkeys((4, 5, 6, 7, 8, 19), "merging"),
    **dict.fromkeys((9, 10, 11, 12, 13, 14, 15, 16, 17), "crossing"),
    20: "oncoming",
    111: "collision",
}

#: The kinds a conflict can have, as they are counted.
CONFLICT_KINDS = ("rear_end", "merging", "crossing", "other")


@dataclass(frozen=True)
class ConflictPlace:
    """Where on the network a conflict was: a junction, or a street between junctions."""

    kind: str
    """``junction`` or ``street``."""
    key: str
    """What makes the place one place (the junction's id, or the street's name or edge)."""
    name: str
    """The street's name, or the names of the streets that meet at the junction (may be empty)."""
    lonlat: tuple[float, float]
    """Where it is shown: the junction, or the first conflict on the street."""


def read_conflicts(
    path: str,
    limits: ConflictLimits,
    locate: Callable[[float, float], ConflictPlace | None],
    line_of: Mapping[str, int],
    parked: Callable[[str, float], bool] | None = None,
    tram_of: Mapping[str, str] | None = None,
) -> dict[str, Any] | None:
    """Count the conflicts SUMO's SSM device wrote: for the run, by kind and by place.

    A conflict is an encounter of two vehicles in which the time to collision fell below, the deceleration
    needed to avoid a crash rose above, or the post-encroachment time fell below its limit. It is counted
    once, as the kind of the first measure that passed its limit, as rear-end (one vehicle behind the
    other), merging (lane change or merge), crossing, or other (oncoming, collision, unknown). It is placed
    at the first measure that passed its limit and has a position.

    Args:
        path: The SSM output file.
        limits: The limits the run was made with.
        locate: The place of a longitude and latitude, or None when it is off the network.
        line_of: Street line vehicles by id, with their line's index.
        parked: Whether a vehicle stood in its depot slot at a time (``in_slot``); encounters with a vehicle
            standing there are not conflicts.
        tram_of: The railway's trams in the run by SUMO id, with their line's name.

    Returns:
        ``limits``, ``total``, ``by_kind``, ``with_lines`` (conflicts a street line vehicle was in),
        ``by_tram_line`` (conflicts a tram was in, by its line's name; with ``tram_of``) and
        ``places`` (most conflicts first, ``CONFLICT_PLACES_KEPT`` at most); None when the file cannot be
        read.
    """
    try:
        root = ET.parse(path).getroot()  # noqa: S314
    except (OSError, ET.ParseError):
        return None

    def passed(el: ET.Element | None, low: bool, limit: float) -> tuple[float, float, int] | None:
        """The measure's place and encounter type when its value passed the limit."""
        if el is None:
            return None
        try:
            value = float(el.get("value", "nan"))
            lon, lat = (float(c) for c in el.get("position", "").split(",")[:2])
            kind = int(el.get("type", "0"))
        except ValueError:
            return None
        if not math.isfinite(value) or (value >= limit if low else value <= limit):
            return None
        return lon, lat, kind

    by_kind = dict.fromkeys(CONFLICT_KINDS, 0)
    places: dict[str, dict[str, Any]] = {}
    seen: set[tuple[str, str, str]] = set()
    total = 0
    with_lines = 0
    by_tram_line: dict[str, int] = {}
    for c in root.iter("conflict"):
        ego, foe = c.get("ego", ""), c.get("foe", "")
        pair = (min(ego, foe), max(ego, foe), c.get("begin", ""))
        if pair in seen:
            continue
        if parked is not None:
            try:
                at_s = float(c.get("begin", "nan"))
            except ValueError:
                at_s = math.nan
            if math.isfinite(at_s) and (parked(ego, at_s) or parked(foe, at_s)):
                continue
        hits = [
            h
            for h in (
                passed(c.find("minTTC"), True, limits.ttc_s),
                passed(c.find("maxDRAC"), False, limits.drac_mps2),
                passed(c.find("PET"), True, limits.pet_s),
            )
            if h is not None
        ]
        if not hits:
            continue
        seen.add(pair)
        code = hits[0][2]
        # Placed at the first measure that passed with a position: SUMO can leave the first one without
        # one (nan) while a later one has it (review of PR 1128).
        lon, lat = next(
            ((h[0], h[1]) for h in hits if math.isfinite(h[0]) and math.isfinite(h[1])), (math.nan, math.nan)
        )
        kind = _CONFLICT_KINDS.get(code, "other")
        kind = kind if kind in CONFLICT_KINDS else "other"
        total += 1
        by_kind[kind] += 1
        lines = {line_of[v] for v in (ego, foe) if v in line_of}
        if lines:
            with_lines += 1
        # Ego's line first: a set of names would give the keys in hash order, another in each process.
        for name in dict.fromkeys(tram_of[v] for v in (ego, foe) if tram_of and v in tram_of):
            by_tram_line[name] = by_tram_line.get(name, 0) + 1
        # SUMO writes a measure's position as nan or inf when it has none (with --device.ssm.geo): the
        # conflict counts, but there is no place to show it at.
        place = locate(lon, lat) if math.isfinite(lon) and math.isfinite(lat) else None
        if place is None:
            continue
        key = f"{place.kind}:{place.key}"
        at = places.get(key)
        if at is None:
            at = places[key] = {
                "kind": place.kind,
                "name": place.name,
                "lonlat": [round(place.lonlat[0], 6), round(place.lonlat[1], 6)],
                "n": 0,
                **dict.fromkeys(CONFLICT_KINDS, 0),
                "lines": set(),
            }
        at["n"] += 1
        at[kind] += 1
        at["lines"] |= lines
    top = sorted(places.items(), key=lambda kv: (-kv[1]["n"], kv[0]))[:CONFLICT_PLACES_KEPT]
    return {
        "limits": {"ttc_s": limits.ttc_s, "drac_mps2": limits.drac_mps2, "pet_s": limits.pet_s},
        "total": total,
        "by_kind": by_kind,
        "with_lines": with_lines,
        # Only conflicts a bus or tram was in (see ``run_sumo``); results before this counted every vehicle.
        "scope": "lines",
        **({"by_tram_line": by_tram_line} if tram_of else {}),
        "places": [{**p, "lines": sorted(p["lines"])} for _, p in top],
    }


def _leave_slot_charged(libsumo: Any, vid: str, w: Watch) -> None:
    """Start a battery vehicle's service full, as planned, when it leaves its depot slot.

    Standing in its slot from the start of the run it drew its auxiliary power the whole time; in the depot
    it would have been on the charger. What it used there is not counted.
    """
    get = libsumo.vehicle.getParameter
    capacity = float(get(vid, "device.battery.capacity") or 0.0)
    if capacity > 0:
        libsumo.vehicle.setParameter(vid, "device.battery.chargeLevel", f"{capacity:.0f}")
    w.consumed_before_wh = float(get(vid, "device.battery.totalEnergyConsumed") or 0.0)
    w.regenerated_before_wh = float(get(vid, "device.battery.totalEnergyRegenerated") or 0.0)


#: How long a vehicle coming back may stand on its depot lane short of its slot before it counts as back, s.
HELD_UP_AT_SLOT_S = 120.0


def _held_up_at_slot(libsumo: Any, vid: str, w: Watch, t: float) -> bool:
    """Whether a vehicle coming back has stood on its depot lane, off a stop, for ``HELD_UP_AT_SLOT_S``."""
    v = w.vehicle
    if not v.route or libsumo.vehicle.getRoadID(vid) != v.route[-1]:
        return False
    if libsumo.vehicle.getStopState(vid) & 1 or float(libsumo.vehicle.getSpeed(vid)) >= STANDING_MPS:
        return False
    # Only after its service, with the depot stop all it has left (it leaves on the same lane).
    if len(libsumo.vehicle.getStops(vid)) > 1:
        return False
    return w.stood_since is not None and t - w.stood_since >= HELD_UP_AT_SLOT_S


def in_slot(w: Watch, t: float) -> bool:
    """Whether a vehicle parked in its depot slot from the start of the run stands there at ``t``."""
    if not w.vehicle.parks:
        return False
    if w.left_slot_s is None or t < w.left_slot_s:
        return True
    return w.back_s is not None and t >= w.back_s


def _parked_back(libsumo: Any, vid: str, v: TransitVehicle) -> bool:
    """Whether a vehicle that parks back in its depot slot (``depot_parking``) stands there now."""
    if not libsumo.vehicle.getStopState(vid) & 1 or not v.route:
        return False
    if libsumo.vehicle.getRoadID(vid) != v.route[-1]:
        return False
    return len(libsumo.vehicle.getStops(vid)) <= 1


def read_stops(path: str) -> list[dict[str, str]]:
    """Read SUMO's stop output (one entry per stop a vehicle made)."""
    try:
        root = ET.parse(path).getroot()  # noqa: S314
    except (OSError, ET.ParseError):
        return []
    return [dict(el.attrib) for el in root.iter("stopinfo")]


#: Kind of a stop in the replay's stop list: a stop along a trip, the first stop of a trip, back at the first
#: stop after the last trip (the end of the vehicle's service).
STOP_ALONG, STOP_FIRST, STOP_LAST = 0, 1, 2


class ReplayStops:
    """The replay's stop table: one entry per stop of a line the vehicles call at, in order of first call.

    A stop is named by its line and its place on the circuit (``road:<line index>:<point>``, points counted
    from the line's first end stop as the scenario lists them), since the scenario does not carry the line's
    point ids; the web turns these into the project's network ids (``replayStops.ts`` ``withNetworkStops``).
    """

    def __init__(self) -> None:
        """Start with an empty table."""
        self._index: dict[tuple[int, int], int] = {}
        self.table: list[dict[str, Any]] = []

    def index(self, line: int, s: PlannedStop) -> int:
        """The index of a planned stop's point in the table, added on first use."""
        key = (line, s.point)
        k = self._index.get(key)
        if k is None:
            k = len(self.table)
            self._index[key] = k
            self.table.append(
                {
                    "id": f"road:{line}:{s.point}",
                    "name": s.name,
                    "at": [round(c, 6) for c in s.at] if s.at else None,
                }
            )
        return k


def replay_stops(
    v: TransitVehicle, stops: Sequence[Mapping[str, str]], table: ReplayStops | None = None
) -> list[int]:
    """A vehicle's planned stops with when it reached and left each, for the replay's punctuality colours.

    Per planned stop, in plan order: planned departure, arrival, departure (s after midnight; -1 when the
    vehicle did not get there), the kind (``STOP_ALONG``, ``STOP_FIRST`` or ``STOP_LAST``) and, with
    ``table``, the index of the stop in the replay's stop table (five numbers per stop; four without one).
    """
    seen: dict[str, tuple[float, float]] = {}
    for st in stops:
        if st.get("id") != v.id:
            continue
        try:
            seen[st.get("tripId", "")] = (float(st.get("started", "nan")), float(st.get("ended", "nan")))
        except ValueError:
            continue

    def sec(x: float) -> int:
        return int(round(x)) if math.isfinite(x) else -1

    out: list[int] = []
    for s in v.stops:
        key = f"{v.line}:{s.trip}:{'end' if s.kind == 'last' else s.point}"
        started, ended = seen.get(key, (math.nan, math.nan))
        kind = STOP_LAST if s.kind == "last" else STOP_FIRST if s.first else STOP_ALONG
        out.extend([int(round(s.planned_dep)), sec(started), sec(ended), kind])
        if table is not None:
            out.append(table.index(v.line, s))
    return out


def vehicle_sizes(lines: Sequence[Mapping[str, Any]]) -> dict[int, tuple[float, float]]:
    """Each line's vehicle length and width, m, by line index (12 m by 2.55 m where the line gives none)."""
    out: dict[int, tuple[float, float]] = {}
    for ln in lines:
        v = ln.get("vehicle") or {}
        out[int(ln["index"])] = (float(v.get("length_m", 12.0)), float(v.get("width_m", 2.55)))
    return out


def vehicle_sections(lines: Sequence[Mapping[str, Any]]) -> dict[int, list[Any]]:
    """Each line's vehicle sections as the scenario gives them (web ``fleet/vehicleLayout.ts``), by index.

    The worker does not read them: they go into the replay as given, so the map draws the vehicle bending at
    its joints. Lines without them are left out.
    """
    out: dict[int, list[Any]] = {}
    for ln in lines:
        s = (ln.get("vehicle") or {}).get("sections")
        if isinstance(s, list) and s:
            out[int(ln["index"])] = list(s)
    return out


def pack_replay(
    plans: Sequence[LinePlan],
    outcome: SimOutcome,
    stops: Sequence[Mapping[str, str]] = (),
    sizes: Mapping[int, tuple[float, float]] | None = None,
    sections: Mapping[int, list[Any]] | None = None,
    trams: Sequence[Mapping[str, Any]] = (),
) -> bytes:
    """The replay as gzipped JSON: lines, vehicles with their slots, and a track of samples per vehicle.

    Each sample is ``[lon·1e5, lat·1e5, heading °, speed km/h, charge % or -1]``; a vehicle's track starts at
    frame ``f0`` and has one sample per frame while it is in the network. ``st`` lists the vehicle's stops
    (``replay_stops``, from SUMO's stop output), so the replay can show whether it is in service and on time,
    each with its index in ``stops`` (``ReplayStops``), the table of the stops the vehicles call at.
    ``trams`` are the railway's trams on the streets (``trams.Trams.tracks``): each stay on a street with its
    line's name, first frame ``f0`` and samples ``[lon·1e5, lat·1e5, heading °, speed km/h]``.
    """
    lines = [
        {
            "index": p.index,
            "name": p.name,
            "color": p.color,
            "mode": p.mode,
            # The vehicle's size, so the map draws it to scale when zoomed in.
            **(
                {"length_m": round(sizes[p.index][0], 2), "width_m": round(sizes[p.index][1], 2)}
                if sizes and p.index in sizes
                else {}
            ),
            # Its sections, so the map draws it bending at its joints.
            **({"sections": sections[p.index]} if sections and p.index in sections else {}),
        }
        for p in plans
    ]
    vehicles = []
    table = ReplayStops()
    for p in plans:
        for v in p.vehicles:
            w = outcome.watches[v.id]
            vehicles.append(
                {
                    "id": v.id,
                    "line": v.line,
                    "number": v.number + 1,
                    "slot_out": [round(c, 6) for c in v.slot_out] if v.slot_out else None,
                    "slot_in": [round(c, 6) for c in v.slot_in] if v.slot_in else None,
                    "f0": w.frame0,
                    "s": w.samples,
                    "st": replay_stops(v, stops, table),
                }
            )
    doc = {
        "version": 1,
        "begin": outcome.begin,
        "frame_s": outcome.frame_s,
        "frames": outcome.frames,
        "lines": lines,
        "vehicles": vehicles,
        # The stops the vehicles call at; each call in ``st`` names one by its index (its fifth number).
        "stops": table.table,
        "events": outcome.events,
        **({"trams": list(trams)} if trams else {}),
    }
    return gzip.compress(json.dumps(doc, separators=(",", ":")).encode("utf-8"), mtime=0)
