"""The road simulation run on the background worker (07-simulation §3, Phase 5).

Steps, each reported as progress and each a point where a cancelled run stops:

1. **Network.** Merge the street tiles, apply the planner's street setup, add the depots, ``netconvert``.
2. **Background traffic.** Cars from the traffic peaks per street (``traffic.py``).
3. **Service.** Each street line's vehicles from depot slot to depot slot (``service.py``), with battery and
   trolleybus energy (trolleybus wires charge while driving).
4. **Run.** SUMO through libsumo (``sim.py``), with a replay of the street line vehicles.
5. **Results.** Per line: punctuality, delays, bunching, circuit times and speed, time lost in traffic and at
   signals, energy, dwells from passengers; for the run: events (gridlock, out of charge, not back in the
   depot), teleports (0) and the places where the street line vehicles lost the most time (red lights,
   streets, junctions).

Same inputs, seed and SUMO version give the same result (NFR-ACC-02): every random choice is seeded.
"""

from __future__ import annotations

import dataclasses
import json
import math
import os
import subprocess  # noqa: S404 (only for netconvert's timeout error)
import tempfile
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

import structlog

from mobsim_worker.jobs.road import (
    corridor,
    depot_routes,
    junctions,
    matrix,
    osm,
    priority,
    service,
    sim,
    traffic,
    trams,
)
from mobsim_worker.jobs.road import (
    crossings as level_crossings,
)
from mobsim_worker.jobs.road.messages import note
from mobsim_worker.jobs.road.network import (
    RoadNet,
    Stopped,
    ToolTimeout,
    _nodes_by_osm,
    add_priority_crossings,
    index_point_edges,
    netconvert,
    set_main_roads,
    write_crossing_walks,
)

log = structlog.get_logger("mobsim_worker")

Outcome = Literal["done", "stopped"]

#: Room around the lines and depots kept in the network (background traffic needs streets to come from), m.
MARGIN_M = 600.0

#: A stop departure later than this is late, s (the system test's ``recording.late_threshold_s``).
LATE_S = 120.0

#: Simulated time allowed after the last planned arrival for vehicles to get back to their depot, s.
RETURN_S = 3600.0

#: People per hour across a priority crossing junction when the scenario gives no number
#: (``road.crossing_pedestrians_per_hour``).
DEFAULT_CROSSING_PEOPLE = 90.0


class Reporter(Protocol):
    """Where the run reports to (the run's row) and learns that it should stop."""

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        """Save what the run is doing now and what it has found so far."""
        ...

    def should_stop(self) -> bool:
        """Whether to stop before the next step."""
        ...


def _bbox(scenario: Mapping[str, Any]) -> tuple[float, float, float, float]:
    pts: list[tuple[float, float]] = []
    for ln in scenario.get("lines", []):
        for leg in ln.get("legs", []):
            pts.extend((float(c[0]), float(c[1])) for c in leg.get("coords", []))
        for k in ("pull_out", "pull_in"):
            if ln.get(k):
                pts.extend((float(c[0]), float(c[1])) for c in ln[k].get("coords", []))
    for d in scenario.get("depots", []):
        for n in d.get("network", {}).get("nodes", []):
            pts.append((float(n["lonlat"][0]), float(n["lonlat"][1])))
    if not pts:
        raise ValueError("the scenario has no street lines with a route")
    lat = sum(p[1] for p in pts) / len(pts)
    dlat = MARGIN_M / 111_320.0
    dlon = MARGIN_M / (111_320.0 * max(0.1, math.cos(math.radians(lat))))
    return (
        min(p[0] for p in pts) - dlon,
        min(p[1] for p in pts) - dlat,
        max(p[0] for p in pts) + dlon,
        max(p[1] for p in pts) + dlat,
    )


def _pct(xs: list[float], q: float) -> float:
    if not xs:
        return 0.0
    s = sorted(xs)
    return s[min(len(s) - 1, int(len(s) * q))]


def dwell_summary(plan: service.LinePlan, usual: float, from_s: float, to_s: float) -> dict[str, Any]:
    """The line's dwells from passengers: its own dwell, the average at its stops and its longest stop.

    Over the stops planned to be left in the period (not the first stop of a trip, where the vehicle waits for
    its departure anyway).
    """
    calls = [
        s
        for v in plan.vehicles
        for s in v.stops
        if not s.first and s.kind != "last" and from_s <= s.planned_dep < to_s
    ]
    if not calls:
        return {"usual_s": usual, "mean_s": usual, "longest_s": usual, "stop": ""}
    top = max(calls, key=lambda s: s.dwell)
    return {
        "usual_s": usual,
        "mean_s": sum(s.dwell for s in calls) / len(calls),
        "longest_s": top.dwell,
        "stop": top.name,
    }


def line_results(
    plan: service.LinePlan,
    line: Mapping[str, Any],
    stops: list[dict[str, str]],
    outcome: sim.SimOutcome,
    from_s: float,
    to_s: float,
) -> dict[str, Any]:
    """Measure one line: from the plan, SUMO's stop output and what the loop watched."""
    r: dict[str, Any] = {
        "index": plan.index,
        "name": plan.name,
        "mode": plan.mode,
        "color": plan.color,
        "energy": plan.energy,
        "problem": plan.problem,
        "problem_msg": plan.problem_msg,
        "notes": plan.notes,
        "vehicles": len(plan.vehicles),
        "cycle_s": plan.cycle_s,
        "circuit_m": plan.circuit_m,
    }
    if plan.problem:
        return r
    planned: dict[tuple[str, str], service.PlannedStop] = {}
    for v in plan.vehicles:
        for s in v.stops:
            key = f"{v.line}:{s.trip}:{'end' if s.kind == 'last' else s.point}"
            planned[(v.id, key)] = s
    deps: dict[int, list[tuple[float, float]]] = {}
    delays: list[float] = []
    starts: dict[tuple[str, int], float] = {}
    backs: dict[tuple[str, int], float] = {}
    for st in stops:
        vid = st.get("id", "")
        p = planned.get((vid, st.get("tripId", "")))
        if p is None:
            continue
        started = float(st.get("started", "nan"))
        ended = float(st.get("ended", "nan"))
        if p.kind == "last":
            backs[(vid, p.trip)] = started
            continue
        if p.first:
            starts[(vid, p.trip)] = ended
            if p.trip > 0:
                backs[(vid, p.trip - 1)] = started
        if from_s <= p.planned_dep < to_s and math.isfinite(ended):
            delays.append(ended - p.planned_dep)
            deps.setdefault(p.point, []).append((ended, p.planned_dep))
    gaps = bunched = 0
    for xs in deps.values():
        xs.sort()
        for (a, pa), (b, pb) in zip(xs, xs[1:], strict=False):
            gaps += 1
            if b - a < 0.5 * abs(pb - pa):
                bunched += 1
    done = [k for k in starts if k in backs and backs[k] > starts[k]]
    # The circuit as run: trips of the whole circuit only (a short trip runs less of it).
    turns_of = {v.id: v.turns for v in plan.vehicles}

    def whole(vid: str, t: int) -> bool:
        ts = turns_of.get(vid) or []
        return t >= len(ts) or ts[t] is None

    cycles = [backs[k] - starts[k] for k in done if whole(*k)]
    dwell = float(line["dwell_s"])
    run_cycle = sum(cycles) / len(cycles) if cycles else 0.0
    trips = sum(1 for v in plan.vehicles for d in v.trips if from_s <= d < to_s)
    # Trips run in the period, as ``trips`` counts the planned ones (not those of the warm-up or after it).
    deps_of = {v.id: v.trips for v in plan.vehicles}
    trips_run = sum(1 for vid, t in done if t < len(deps_of[vid]) and from_s <= deps_of[vid][t] < to_s)
    ws = [outcome.watches[v.id] for v in plan.vehicles]
    lost_traffic = sum(w.lost_traffic_s for w in ws)
    lost_signals = sum(w.lost_signals_s for w in ws)
    all_trips = sum(len(v.trips) for v in plan.vehicles)
    r.update(
        {
            "trips": trips,
            "trips_run": trips_run,
            "planned_run_s": plan.cycle_s - dwell,
            "run_cycle_s": run_cycle,
            "speed_kmh": (plan.circuit_m / run_cycle * 3.6) if run_cycle > 0 else 0.0,
            "punctuality": (sum(1 for d in delays if d <= LATE_S) / len(delays)) if delays else 1.0,
            "mean_delay_s": max(0.0, sum(delays) / len(delays)) if delays else 0.0,
            "p95_delay_s": max(0.0, _pct(delays, 0.95)),
            "bunched_share": bunched / gaps if gaps else 0.0,
            "lost_traffic_s": lost_traffic / all_trips if all_trips else 0.0,
            "lost_signals_s": lost_signals / all_trips if all_trips else 0.0,
            "back_in_depot": sum(
                1 for v, w in zip(plan.vehicles, ws, strict=True) if w.arrived and v.slot_in
            ),
        }
    )
    if line.get("stop_dwells"):
        r["dwell"] = dwell_summary(plan, dwell, from_s, to_s)
    if plan.energy in ("battery", "trolleybus"):
        used = sum(w.consumed_wh - w.regenerated_wh for w in ws) / 1000.0
        km = sum(w.distance_m for w in ws) / 1000.0
        caps = [w.capacity_wh for w in ws if w.capacity_wh > 0]
        socs = [
            (w.min_charge_wh or 0.0) / w.capacity_wh
            for w in ws
            if w.capacity_wh > 0 and w.min_charge_wh is not None
        ]
        r["energy_use"] = {
            "kwh": used,
            "km": km,
            "kwh_per_km": used / km if km > 0 else 0.0,
            "battery_kwh": (caps[0] / 1000.0) if caps else 0.0,
            "min_charge_share": min(socs) if socs else None,
            "ran_out": sum(1 for w in ws if w.energy_out),
        }
    return r


def run_road(
    settings: Mapping[str, Any],
    scenario: Mapping[str, Any],
    tiles: list[str],
    reporter: Reporter,
    workdir: str | None = None,
) -> tuple[Outcome, dict[str, Any], bytes | None]:
    """Run the road simulation.

    Args:
        settings: ``params``: ``from_s``, ``to_s``, ``warmup_s``, ``seed``, ``step_s``.
        scenario: The street lines, depots, street setup and traffic values (built by the simulator panel).
        tiles: The street tiles (OSM XML) covering the lines and depots.
        reporter: Gets progress and says when to stop.
        workdir: Folder for SUMO's files (a temporary folder when None).

    Returns:
        ``"done"`` or ``"stopped"``, the result, and the gzipped replay (None if it stopped before SUMO).
    """
    if workdir is None:
        with tempfile.TemporaryDirectory(prefix="mobsim-road-") as tmp:
            return run_road(settings, scenario, tiles, reporter, tmp)
    p = dict(settings.get("params", {}))
    from_s = float(p["from_s"])
    to_s = float(p["to_s"])
    result: dict[str, Any] = {
        "notes": [],
        "lines": [],
        "events": [],
        "run": None,
        "network": None,
        "traffic": None,
    }

    started = time.monotonic()

    def step(name: str, **extra: Any) -> bool:
        # The worker's log says how long each step took (a long step shows as a long gap between two lines).
        log.info("road run step", step=name, after_s=round(time.monotonic() - started, 1))
        reporter.report({"step": name, **extra}, result)
        return reporter.should_stop()

    if step("network"):
        return "stopped", result, None
    left = scenario.get("driving_side") == "left"
    data = osm.merge_tiles(tiles)
    osm.clip(data, *_bbox(scenario))
    osm.apply_street_setup(data, scenario.get("streets", []), left_hand=left)
    osm_signals = osm.mapped_signals(data)  # before the planner's junction setup adds or removes lights
    controls = osm.junction_controls(data, scenario.get("junctions", []))  # before lights change the tags
    zebras = osm.priority_crossings(
        data,
        scenario.get("junctions", []),
        float(scenario.get("crossing_pedestrians_per_hour", DEFAULT_CROSSING_PEOPLE)),
    )
    lit_here = osm.lit_junctions(data, scenario.get("junctions", []))
    lights_on, lights_off = osm.apply_junction_setup(data, scenario.get("junctions", []))
    if lights_on or lights_off:
        result["notes"].append(
            note(
                f"Junction setup: {lights_on:,} junctions given traffic lights, {lights_off:,} without",
                "road.note.junctionSetup",
                on=lights_on,
                off=lights_off,
            )
        )
    # Level crossings of the planned railway: their trains close the street (``crossings``).
    level, level_skipped = level_crossings.place(data, scenario.get("level_crossings", []))
    if level or level_skipped:
        result["notes"].append(
            note(
                f"Level crossings: {len(level):,} places where trains close the street"
                + (f"; {level_skipped:,} left out (not on a street of the run)" if level_skipped else ""),
                "road.note.levelCrossings",
                n=len(level),
                skipped=level_skipped,
            )
        )
    if controls.planner_stops or controls.osm_stops:
        result["notes"].append(
            note(
                f"Stop signs: {controls.planner_stops:,} junctions set up as two-way or all-way stops, "
                f"{controls.osm_stops:,} as OpenStreetMap maps them",
                "road.note.stopSigns",
                planner=controls.planner_stops,
                osm=controls.osm_stops,
            )
        )
    depot_ways: dict[str, osm.DepotWays] = {}
    for d in scenario.get("depots", []):
        dw = osm.add_depot(data, d.get("network", {}))
        depot_ways[str(d["id"])] = dw
        if dw.unjoined:
            depot = str(d.get("name") or d["id"])
            result["notes"].append(
                note(
                    f"depot {depot}: a gate is not near a street a bus may use",
                    "road.note.gateOffStreet",
                    depot=depot,
                )
            )
    wired = {w.id for w in data.ways.values() if w.tags.get("trolley_wire") in ("yes", "both")}
    wired |= {
        w.id
        for w in data.ways.values()
        if "yes" in (w.tags.get("trolley_wire:forward"), w.tags.get("trolley_wire:backward"))
    }
    # Ground heights (the API's `ele` tags), so battery and trolleybus energy climb and regenerate on slopes.
    heights = osm.fill_heights(data)
    energy_lines = scenario.get("lines", [])
    if heights == 0 and any(ln["vehicle"].get("energy") in ("battery", "trolleybus") for ln in energy_lines):
        result["notes"].append(
            note(
                "The ground heights did not load, so the streets are flat in this run: battery use leaves "
                "out climbs and descents.",
                "road.note.flatGround",
            )
        )
    osm_file = os.path.join(workdir, "streets.osm")
    net_file = os.path.join(workdir, "net.net.xml")
    osm.write(data, osm_file)
    keep = [str(i) for i in data.ways if i >= osm.ADDED_ID_BASE]
    try:
        warnings = netconvert(
            osm_file,
            net_file,
            workdir,
            left,
            keep,
            reporter.should_stop,
            elevation=heights > 0,
            node_types=controls.types,
            lights={x.node: x.tl for x in level},
        )
        set_main_roads(net_file, workdir, left, controls.main, reporter.should_stop)
        crossings = add_priority_crossings(net_file, workdir, left, zebras.junctions, reporter.should_stop)
    except Stopped:
        return "stopped", result, None
    if crossings.junctions:
        people = round(sum(w.per_hour for w in crossings.walks))
        result["notes"].append(
            note(
                f"Priority crossings: {crossings.junctions:,} junctions where cars and buses give way to "
                f"{people:,} people an hour walking across",
                "road.note.priorityCrossings",
                junctions=crossings.junctions,
                people=people,
            )
        )
    try:
        make_trams = _tram_streets(
            scenario.get("trams"), net_file, workdir, p, left, result, reporter.should_stop
        )
    except Stopped:
        return "stopped", result, None
    net = RoadNet(net_file)
    net.vehicle_states = crossings.vehicle_states
    edges = [e for e in net.net.getEdges() if e.getFunction() == ""]
    result["network"] = {
        "edges": len(edges),
        "km": sum(e.getLength() for e in edges) / 1000.0,
        # Junctions with lights; netconvert runs lights closer than 20 m as one controller (``--tls.join``).
        "signals": sum(
            1
            for n in net.net.getNodes()
            if n.getType().startswith("traffic_light") and n.getID() not in {str(x.node) for x in level}
        ),
        "osm_signals": osm_signals,
        "warnings": len(warnings),
    }
    # Junctions only a few metres apart become one junction in the network (``--junctions.join``), so the
    # network can hold fewer junctions with lights than were given lights (Damascus: 20 set, 19 in it).
    # Junctions not found among the network's lights are left out of the count, not taken as joined.
    served = [j for j in (net.light_junctions_of(lit_here) if lit_here else []) if j is not None]
    joined = len(served) - len(set(served))
    lit_in_net = len(lit_here) - joined
    if joined > 0:
        result["notes"].append(
            note(
                f"Traffic lights: the {len(lit_here):,} junctions you gave lights are {lit_in_net:,} "
                "junctions in the traffic model, because junctions only a few metres apart are joined "
                "into one.",
                "road.note.lightsJoined",
                set=len(lit_here),
                net=lit_in_net,
            )
        )
    if osm_signals == 0 and lights_on == 0:
        result["notes"].append(
            note(
                "OpenStreetMap maps no traffic lights on these streets, so every junction runs without "
                "lights and side streets wait for gaps in the main roads' traffic. Give the main junctions "
                "traffic lights in GIS › Streets.",
                "road.note.noOsmSignals",
            )
        )

    built = _Built(net, net_file, data, depot_ways, wired, crossings, started, level, make_trams)
    outcome, replay = _run_period(
        built, scenario, lines_of(scenario), p, from_s, to_s, workdir, reporter, result
    )
    second = p.get("second")
    if outcome == "done" and isinstance(second, Mapping) and isinstance(scenario.get("second"), Mapping):
        # The second peak (the evening when the first is the morning): the same network, its own departures,
        # traffic and run; its results go in ``second``, without a replay.
        sub = os.path.join(workdir, "second")
        os.makedirs(sub, exist_ok=True)
        res2: dict[str, Any] = {"notes": [], "lines": [], "events": [], "run": None, "traffic": None}
        result["second"] = res2
        outcome, _ = _run_period(
            built,
            scenario,
            lines_of(scenario["second"]),
            p,
            float(second["from_s"]),
            float(second["to_s"]),
            sub,
            reporter,
            res2,
            top=result,
            period=2,
        )
    return outcome, result, replay


def lines_of(s: Mapping[str, Any]) -> list[dict[str, Any]]:
    """The street lines of a scenario (or of its second peak)."""
    return list(s.get("lines", []))


@dataclass
class _Built:
    """The network a run builds once for both peaks."""

    net: RoadNet
    net_file: str
    data: Any
    depot_ways: dict[str, Any]
    wired: set[int]
    crossings: Any
    started: float
    level_crossings: list[level_crossings.Crossing] = field(default_factory=list)
    #: A fresh rail kernel with its trams for each run (None: no trams in the run).
    make_trams: Callable[[float, tuple[float, float]], trams.Trams] | None = None


@dataclass
class _Comparison:
    """The results of the same run once more without priority or without the corridor plans."""

    lines: list[dict[str, Any]]
    report: list[dict[str, Any]] | None
    paths: corridor.Paths


def _kept_by_corridor(corridors: list[corridor.Corridor], kept: list[str]) -> list[tuple[str, int]]:
    """How many lights of each corridor keep their own program, by corridor name (corridors with any)."""
    out: list[tuple[str, int]] = []
    for c in corridors:
        n = sum(1 for t in c.junctions if t.tls in kept)
        if n:
            out.append((c.name, n))
    return out


def _no_step(libsumo: Any, t: float, s: float) -> None:
    """A hook that does nothing (a hook that is off)."""


def _tram_streets(
    asked: Any,
    net_file: str,
    workdir: str,
    p: Mapping[str, Any],
    left_hand: bool,
    result: dict[str, Any],
    should_stop: Callable[[], bool],
) -> Callable[[float, tuple[float, float]], trams.Trams] | None:
    """Put the railway's street-running trams on the road network (``trams``); return how to start them.

    ``asked`` is the scenario's ``trams``: the railway's ``topology`` (JSON text), its service ``lines`` (JSON
    text) and the rail run's ``params`` (JSON). Trams are left out, with a note, when the worker has no rail
    kernel, the run's step is not the kernel's, or the railway cannot be planned.

    Raises:
        Stopped: The run was stopped while the network was changed.
    """
    if not isinstance(asked, Mapping) or not asked.get("topology") or not asked.get("lines"):
        return None
    topology, lines_json = str(asked["topology"]), str(asked["lines"])
    params = json.dumps(asked.get("params") or {})
    why = ""
    kernels: Any = None
    if abs(float(p.get("step_s", 0.5)) - trams.KERNEL_STEP_S) > 1e-9:
        why = f"the run's step must be {trams.KERNEL_STEP_S} s"
    else:
        try:
            import mobsim_kernels  # noqa: PLC0415 (the Rust module is only in the image and in local builds)

            kernels = mobsim_kernels
        except ImportError:
            why = "this worker has no rail kernel"
    first: Any = None
    if not why:
        try:
            first = kernels.StreetCoSim(topology, lines_json, params)
        except ValueError as e:
            why = str(e)
    if why:
        result["notes"].append(note(f"Trams are not in this run: {why}.", "road.note.tramsLeftOut", why=why))
        return None
    try:
        streets = trams.streets_of(topology, json.loads(first.stretches()))
    except (KeyError, TypeError, ValueError, IndexError) as e:
        why = f"the railway's street stretches cannot be read ({e!r})"
        result["notes"].append(note(f"Trams are not in this run: {why}.", "road.note.tramsLeftOut", why=why))
        return None
    if not streets:
        return None
    import sumolib  # noqa: PLC0415

    net = sumolib.net.readNet(net_file, withInternal=False)
    index_point_edges(net)
    trams.match(net, streets)
    try:
        planned = [(int(k), int(e)) for k, e in json.loads(first.planned_entries())]
        changed = trams.patch_network(net_file, workdir, streets, left_hand, should_stop, planned)
    except (RuntimeError, OSError, subprocess.TimeoutExpired) as e:
        why = str(e)
        result["notes"].append(note(f"Trams are not in this run: {why}.", "road.note.tramsLeftOut", why=why))
        return None
    if should_stop():
        raise Stopped
    matched = sum(1 for s in streets if s.paths)
    result["notes"].append(
        note(
            f"Trams: {matched:,} of {len(streets):,} street-running stretches driven in the traffic "
            f"({changed:,} street edges given tram lanes); trams elsewhere follow the railway alone",
            "road.note.trams",
            matched=matched,
            stretches=len(streets),
            edges=changed,
        )
    )
    return tram_maker(kernels, topology, lines_json, params, streets, first)


def tram_maker(
    kernels: Any,
    topology: str,
    lines_json: str,
    params: str,
    streets: list[trams.Street],
    first: Any,
) -> Callable[[float, tuple[float, float]], trams.Trams]:
    """How each run of the road run gets its rail kernel and trams: ``make(begin, (from_s, to_s))``.

    The day's kernel (``first`` for the first run, a new one after) runs from the start of the day; should it
    lock up before ``begin``, the trams start afresh with a kernel planned for that run's own period
    (``from_s``, ``to_s``) alone, as a capacity period is (``trams.Trams.start``): the evening peak's, for the
    evening.
    """
    spare = [first]

    def make(begin: float, period: tuple[float, float]) -> trams.Trams:
        kernel = spare.pop() if spare else kernels.StreetCoSim(topology, lines_json, params)
        fresh = [dataclasses.replace(s, trams=0, portal_wait_s=0.0, unmatched=0) for s in streets]
        t = trams.Trams(
            kernel=kernel,
            streets=fresh,
            begin=begin,
            afresh=lambda: kernels.StreetCoSim(topology, lines_json, params, period),
        )
        t.start()
        return t

    return make


def _run_period(
    built: _Built,
    scenario: Mapping[str, Any],
    lines: list[dict[str, Any]],
    p: Mapping[str, Any],
    from_s: float,
    to_s: float,
    workdir: str,
    reporter: Reporter,
    result: dict[str, Any],
    top: dict[str, Any] | None = None,
    period: int = 1,
) -> tuple[Outcome, bytes | None]:
    """Plan, run and report one period on the built network; fill ``result`` (``top`` gets the progress)."""
    net, net_file, data, depot_ways, wired, crossings, started = (
        built.net,
        built.net_file,
        built.data,
        built.depot_ways,
        built.wired,
        built.crossings,
        built.started,
    )
    shown = top if top is not None else result
    warmup = float(p.get("warmup_s", 1800.0))
    seed = int(p.get("seed", 1))
    step_s = float(p.get("step_s", 0.5))
    begin = max(0.0, from_s - warmup)

    def step(name: str, **extra: Any) -> bool:
        log.info("road run step", step=name, period=period, after_s=round(time.monotonic() - started, 1))
        reporter.report({"step": name, **({"period": period} if period > 1 else {}), **extra}, shown)
        return reporter.should_stop()

    if step("planning"):
        return "stopped", None
    depots = service.Depots(net, scenario.get("depots", []), depot_ways)
    depot_yard = depots.yard
    plans: list[service.LinePlan] = []
    for ln in lines:
        t0 = time.monotonic()
        plans.append(service.plan_line(net, ln, depots))
        log.info(
            "road run line planned",
            line=plans[-1].name,
            vehicles=len(plans[-1].vehicles),
            seconds=round(time.monotonic() - t0, 1),
        )
        if reporter.should_stop():
            return "stopped", None
    for pl in plans:
        if pl.problem:
            result["notes"].append(
                note(
                    f"{pl.name} cannot run: {pl.problem}",
                    "road.note.lineCannotRun",
                    line=pl.name,
                    why=pl.problem_msg,
                )
            )
    runnable = [pl for pl in plans if not pl.problem and pl.vehicles]
    if not runnable:
        raise ValueError(
            "no street line can run: " + "; ".join(n["text"] for n in result["notes"])
            if result["notes"]
            else "no street lines"
        )
    last_planned = max(v.trips[-1] + pl.cycle_s for pl in runnable for v in pl.vehicles)
    first_depart = min(v.depart for pl in runnable for v in pl.vehicles)
    begin = min(begin, max(0.0, first_depart - 1.0))
    end = max(to_s, last_planned) + RETURN_S
    transit_file = os.path.join(workdir, "transit.rou.xml")
    service.write_transit(runnable, lines, net, transit_file, begin, end)
    additional = ""
    if any(pl.energy == "trolleybus" for pl in runnable) and wired:
        additional = os.path.join(workdir, "wires.add.xml")
        service.write_wires(net, wired, float(scenario.get("trolley_charge_kw", 120.0)), additional)

    if step("traffic"):
        return "stopped", None
    bg_file = os.path.join(workdir, "background.rou.xml")
    car_class = str(scenario.get("car_emission_class") or sim.CAR_EMISSION_CLASS)
    tv = scenario.get("traffic", {})
    fitted = tv.get("matrix") if isinstance(tv.get("matrix"), Mapping) else None
    counts = [matrix.Count.of(c) for c in tv.get("counts", [])] if fitted is not None else []
    try:
        if fitted is not None:
            tr: traffic.Traffic = matrix.write_matrix_background(
                net,
                net_file,
                workdir,
                matrix.Matrix.of(fitted),
                counts,
                begin,
                max(to_s, last_planned),
                seed,
                bg_file,
                connector_m=float(tv.get("connector_m", 300.0)),
                reroute_period_s=float(tv.get("reroute_period_s", 60.0)),
                should_stop=reporter.should_stop,
                emission_class=car_class,
            )
        else:
            tr = traffic.write_background(
                net,
                net_file,
                workdir,
                data.ways,
                scenario.get("streets", []),
                tv,
                begin,
                max(to_s, last_planned),
                seed,
                bg_file,
                reporter.should_stop,
                car_class,
            )
    except Stopped:
        return "stopped", None
    except ToolTimeout as e:
        raise RuntimeError(
            f"Planning the background traffic took longer than {e.timeout_s / 60:.0f} minutes and was "
            "stopped. Run a shorter period or fewer lines, or lower the traffic peaks of the streets"
        ) from None
    if reporter.should_stop():
        return "stopped", None
    result["traffic"] = {
        "cars": tr.cars,
        "target_car_km": tr.target_car_km,
        "sampled_car_km": tr.sampled_car_km,
    }
    count_measures = ""
    if isinstance(tr, matrix.MatrixTraffic):
        result["traffic"].update(source="matrix", matrix_cars=tr.matrix_cars, kept_share=tr.kept_share)
        if tr.kept_share < 1.0:
            result["notes"].append(
                note(
                    f"The car matrix asks for more than {matrix.MAX_CARS} cars; every trip was cut to "
                    f"{tr.kept_share:.0%}",
                    "road.note.matrixCut",
                    max=matrix.MAX_CARS,
                    share=round(tr.kept_share * 100),
                )
            )
        if tr.placed.missing:
            result["notes"].append(
                note(
                    f"{len(tr.placed.missing)} traffic counts are not on a street of the run's network",
                    "road.note.countsNotFound",
                    n=len(tr.placed.missing),
                )
            )
        count_measures = os.path.join(workdir, "counts.add.xml")
        if not matrix.write_count_measures(
            count_measures, os.path.join(workdir, "counted.xml"), counts, tr.placed
        ):
            count_measures = ""

    def progress(t: float, until: float) -> None:
        extra = {"period": period} if period > 1 else {}
        reporter.report({"step": "simulating", **extra, "t": t, "begin": begin, "end": until}, shown)

    # The cars' exhaust per street, added up by SUMO over the run.
    measures = os.path.join(workdir, "measures.add.xml")
    emissions_file = os.path.join(workdir, "emissions.xml")
    sim.write_measures(measures, emissions_file)
    # Corridor signal plans: each corridor's lights get a program for its plan (#282).
    by_osm = _nodes_by_osm(net.net)
    corridors = corridor.corridors_of(net, scenario.get("signal_plan"), by_osm)
    for c, kept in _kept_by_corridor(corridors, corridor.build(net, corridors)):
        result["notes"].append(
            note(
                f"{kept} traffic lights of the corridor {c} have no separate green for its street and the "
                "cross streets and keep their own program",
                "road.note.corridorLightsKept",
                corridor=c,
                n=kept,
            )
        )
    plan_file = ""
    if any(t.phases for c in corridors for t in c.junctions):
        plan_file = os.path.join(workdir, "corridors.add.xml")
        corridor.write_programs(corridors, plan_file)
    # The junction report: the junctions the line vehicles drive through, their traffic counted by SUMO per
    # lane over the period and their queues and green times watched while it runs. The corridors' junctions
    # are watched too, for their delays with and without the plan, but only reported with the corridor.
    routes_of = [v.route for pl in runnable for v in pl.vehicles]
    on_routes = {j.id for j in junctions.select(net, routes_of)}
    report_junctions = junctions.select(
        net, routes_of, also=[t.node for c in corridors for t in c.junctions if t.phases]
    )
    approach_edges = {j.id: [a.edge for a in j.approaches] for j in report_junctions}
    lines_of = {v.id: pl.index for pl in runnable for v in pl.vehicles}
    paths = corridor.Paths(corridors, lines_of, from_s)
    lane_data = ""
    sampler = junctions.Sampler(report_junctions, from_s, to_s)
    if report_junctions:
        lane_data = os.path.join(workdir, "junctions.add.xml")
        junctions.write_lane_data(
            lane_data,
            os.path.join(workdir, "junctions_all.xml"),
            os.path.join(workdir, "junctions_bus.xml"),
            from_s,
            to_s,
            [f"line{pl.index}" for pl in runnable],
        )
    # The junctions' own priority settings apply to the lines and the trams alike.
    rules = {int(ln["index"]): r for ln in lines if (r := priority.line_rule(ln)) is not None}
    depot_runs = depot_routes.router_for([v for pl in runnable for v in pl.vehicles], depot_yard)
    street_trams = built.make_trams(begin, (from_s, to_s)) if built.make_trams is not None else None
    if street_trams is not None:
        # Measured in the reported period; sampled at the replay's frames (as ``sim.run_sumo`` takes them).
        street_trams.period = (from_s, to_s)
        street_trams.ssm = isinstance(scenario.get("conflicts"), Mapping)
        street_trams.frame_s = sim.frame_interval(sum(len(pl.vehicles) for pl in runnable), end - begin)
        street_trams.frame_begin = begin
    # Signal priority for the lines that ask for it, and for every tram in the streets.
    prio = priority.Priority(
        runnable,
        rules,
        priority.overrides_of(net, scenario.get("junctions", []), by_osm),
        priority.PriorityValues.of(scenario.get("signal_priority")),
        trams=street_trams is not None,
    )
    # With the railway in the run, its trains close the level crossings it knows as they come.
    barriers = level_crossings.CrossingControl(
        built.level_crossings,
        begin,
        end,
        (from_s, to_s),
        live=street_trams.crossing_states if street_trams is not None else None,
    )
    hooks = [
        h
        for h, on in (
            (street_trams.step if street_trams else _no_step, street_trams is not None),
            (depot_runs.step, depot_runs.on),
            (barriers.step, barriers.on),
            (sampler.step, bool(report_junctions)),
            (prio.step, prio.on),
            (paths.step, bool(plan_file)),
        )
        if on
    ]

    def each_step(libsumo: Any, t: float, s: float) -> None:
        for h in hooks:
            h(libsumo, t, s)

    routes = f"{bg_file},{transit_file}"
    if crossings.walks:
        walks_file = os.path.join(workdir, "crossings.rou.xml")
        write_crossing_walks(crossings.walks, begin, end, walks_file)
        routes += f",{walks_file}"
    files = {
        "net": net_file,
        "routes": routes,
        "additional": ",".join(f for f in (additional, plan_file, measures, lane_data, count_measures) if f),
        "stops": os.path.join(workdir, "stops.xml"),
        "tripinfo": os.path.join(workdir, "tripinfo.xml"),
    }
    # Conflicts between vehicles are looked for only when the scenario asks: it slows the run.
    limits: sim.ConflictLimits | None = None
    asked = scenario.get("conflicts")
    if isinstance(asked, Mapping):
        limits = sim.ConflictLimits(
            ttc_s=float(asked.get("ttc_s", sim.ConflictLimits.ttc_s)),
            drac_mps2=float(asked.get("drac_mps2", sim.ConflictLimits.drac_mps2)),
            pet_s=float(asked.get("pet_s", sim.ConflictLimits.pet_s)),
        )
        files["ssm"] = os.path.join(workdir, "ssm.xml")
    log.info(
        "road run step",
        step="simulating",
        after_s=round(time.monotonic() - started, 1),
        cars=tr.cars,
        vehicles=sum(len(pl.vehicles) for pl in runnable),
    )
    out = sim.run_sumo(
        files=files,
        plans=runnable,
        begin=begin,
        end=end,
        step_s=step_s,
        seed=seed,
        report=progress,
        should_stop=reporter.should_stop,
        conflicts=limits,
        each_step=each_step if hooks else None,
        period=(from_s, to_s),
    )
    stops = sim.read_stops(files["stops"])
    by_index = {int(ln["index"]): ln for ln in lines}
    result["lines"] = [line_results(pl, by_index[pl.index], stops, out, from_s, to_s) for pl in plans]
    runs_of = depot_runs.results()
    for ln in result["lines"]:
        if ln["index"] in runs_of:
            ln["depot_runs"] = runs_of[ln["index"]]
    result["events"] = out.events[:500]
    result["hotspots"] = sim.hotspot_list(out.hotspots)
    if barriers.on:
        lost = {
            h.ref: (h.period_lost_s, sorted(h.period_lines))
            for h in out.hotspots.values()
            if h.kind == "level_crossing"
        }
        result["level_crossings"] = barriers.results(lost)
    if street_trams is not None:
        street_trams.finish()
        result["trams"] = street_trams.results()
        if street_trams.restarted:
            result["notes"].append(
                note(
                    f"Trams: the railway locked up before this peak ({street_trams.restarted}); its trams "
                    "started afresh with the peak's own service, as a capacity period does",
                    "road.note.tramsRestarted",
                    why=street_trams.restarted,
                )
            )
        if street_trams.error:
            result["notes"].append(
                note(
                    f"Trams: the railway could not go on ({street_trams.error}); "
                    "the run went on without them",
                    "road.note.tramsStopped",
                    why=street_trams.error,
                )
            )
    if isinstance(tr, matrix.MatrixTraffic) and counts:
        result["counts"] = matrix.count_report(
            counts,
            tr.placed,
            matrix.read_counted(os.path.join(workdir, "counted.xml")),
            float(tv.get("geh_ok", 5.0)),
        )
    full_report: list[dict[str, Any]] | None = None
    if report_junctions:
        full_report = junctions.report(
            report_junctions,
            junctions.read_lane_data(os.path.join(workdir, "junctions_all.xml")),
            junctions.read_lane_data(os.path.join(workdir, "junctions_bus.xml")),
            sampler,
            junctions.JunctionValues.of(scenario.get("junction_report")),
        )
        shown_report = [j for j in full_report if str(j["id"]) in on_routes]
        if shown_report:
            result["junctions"] = shown_report
    emissions = sim.read_emissions(
        emissions_file,
        {e.getID(): (str(e.getName() or ""), float(e.getLength())) for e in net.net.getEdges()},
    )
    if emissions is not None:
        result["emissions"] = {"model": car_class, **emissions}
    if limits is not None:

        def locate(lon: float, lat: float) -> sim.ConflictPlace | None:
            junction = net.junction_near((lon, lat))
            if junction is not None:
                return sim.ConflictPlace("junction", junction[0], junction[1], junction[2])
            street = net.street_near((lon, lat))
            return sim.ConflictPlace("street", street[0], street[1], (lon, lat)) if street else None

        conflicts = sim.read_conflicts(
            files["ssm"],
            limits,
            locate,
            {v.id: pl.index for pl in runnable for v in pl.vehicles},
            lambda vid, at_s: vid in out.watches and sim.in_slot(out.watches[vid], at_s),
            street_trams.line_of if street_trams is not None else None,
        )
        if conflicts is not None:
            result["conflicts"] = conflicts
    if street_trams is not None:
        # Each tram line on the streets; with the conflicts its trams were in, when the run looked for them.
        by_line = result.get("conflicts", {}).get("by_tram_line")
        result["tram_lines"] = [
            {**ln, **({"conflicts": by_line.get(ln["line"], 0)} if by_line is not None else {})}
            for ln in street_trams.line_results()
        ]
    result["run"] = {
        "begin": begin,
        "end": out.sim_end,
        "from_s": from_s,
        "to_s": to_s,
        "teleports": out.teleports,
        "collisions": out.collisions,
        "background_inserted": out.background_inserted,
        "background_removed": out.background_removed,
        "vehicles": sum(len(pl.vehicles) for pl in runnable),
        "back_in_depot": sum(1 for w in out.watches.values() if w.arrived and w.vehicle.slot_in),
        "gridlocks": sum(1 for e in out.events if e["kind"] == "gridlock"),
        "wall_s": out.wall_s,
        "speedup": (out.sim_end - begin) / out.wall_s if out.wall_s > 0 else 0.0,
        "seed": seed,
        "step_s": step_s,
        "complete": not out.stopped,
    }
    if out.background_removed:
        result["notes"].append(
            note(
                f"{out.background_removed:,} background cars stood for over {sim.CAR_STUCK_S / 60:.0f} "
                "minutes and were taken out of the traffic to clear jams; the streets may be busier than "
                "they can carry",
                "road.note.carsRemoved",
                n=out.background_removed,
                min=round(sim.CAR_STUCK_S / 60),
            )
        )

    def compare(tag: str, plan: str, with_prio: bool) -> _Comparison | None:
        """Run the same period once more in ``workdir/tag``, with the corridor programs ``plan`` (or none).

        With or without signal priority; None when it was stopped.
        """
        base_dir = os.path.join(workdir, tag)
        os.makedirs(base_dir, exist_ok=True)
        base_sampler = junctions.Sampler(report_junctions, from_s, to_s)
        base_lane = ""
        if report_junctions:
            base_lane = os.path.join(base_dir, "junctions.add.xml")
            junctions.write_lane_data(
                base_lane,
                os.path.join(base_dir, "junctions_all.xml"),
                os.path.join(base_dir, "junctions_bus.xml"),
                from_s,
                to_s,
                [f"line{pl.index}" for pl in runnable],
            )
        base_files = {
            "net": net_file,
            "routes": routes,
            "additional": ",".join(f for f in (additional, plan, base_lane) if f),
            "stops": os.path.join(base_dir, "stops.xml"),
            "tripinfo": os.path.join(base_dir, "tripinfo.xml"),
        }
        base_trams = built.make_trams(begin, (from_s, to_s)) if built.make_trams is not None else None
        base_prio = priority.Priority(
            runnable,
            rules if with_prio else {},
            priority.overrides_of(net, scenario.get("junctions", []), by_osm),
            priority.PriorityValues.of(scenario.get("signal_priority")),
            # The trams keep their priority: the comparison is about the lines' own.
            trams=base_trams is not None,
        )
        base_paths = corridor.Paths(corridors, lines_of, from_s)
        base_depot_runs = depot_routes.router_for([v for pl in runnable for v in pl.vehicles], depot_yard)
        base_barriers = level_crossings.CrossingControl(
            built.level_crossings,
            begin,
            end,
            (from_s, to_s),
            live=base_trams.crossing_states if base_trams is not None else None,
        )
        base_hooks = [
            h
            for h, on in (
                (base_trams.step if base_trams else _no_step, base_trams is not None),
                (base_depot_runs.step, base_depot_runs.on),
                (base_barriers.step, base_barriers.on),
                (base_sampler.step, bool(report_junctions)),
                (base_prio.step, base_prio.on),
                (base_paths.step, bool(plan_file)),
            )
            if on
        ]

        def base_step(libsumo: Any, t: float, s: float) -> None:
            for h in base_hooks:
                h(libsumo, t, s)

        def progress_without(t: float, until: float) -> None:
            extra = {"period": period} if period > 1 else {}
            flag = "without_plan" if tag == "without_plan" else "without_priority"
            reporter.report(
                {"step": "simulating", **extra, flag: True, "t": t, "begin": begin, "end": until}, shown
            )

        base = sim.run_sumo(
            files=base_files,
            plans=runnable,
            begin=begin,
            end=end,
            step_s=step_s,
            seed=seed,
            report=progress_without,
            should_stop=reporter.should_stop,
            each_step=base_step if base_hooks else None,
        )
        if base.stopped:
            return None
        base_stops = sim.read_stops(base_files["stops"])
        base_lines = [line_results(pl, by_index[pl.index], base_stops, base, from_s, to_s) for pl in runnable]
        base_report = (
            junctions.report(
                report_junctions,
                junctions.read_lane_data(os.path.join(base_dir, "junctions_all.xml")),
                junctions.read_lane_data(os.path.join(base_dir, "junctions_bus.xml")),
                base_sampler,
                junctions.JunctionValues.of(scenario.get("junction_report")),
            )
            if report_junctions
            else None
        )
        return _Comparison(base_lines, base_report, base_paths)

    if prio.for_lines and not out.stopped:
        # The same run without priority (with the corridor plans), for the time it saves the lines and costs
        # the cross traffic.
        cmp = compare("without", plan_file, False)
        if cmp is None:
            return "stopped", None
        shown_before = (
            [j for j in cmp.report if str(j["id"]) in on_routes] if cmp.report is not None else None
        )
        result["priority"] = priority.summary(
            rules, result["lines"], cmp.lines, result.get("junctions"), shown_before, prio.stats(), net
        )
    if plan_file and not out.stopped:
        # The same run without the corridor plans (with priority as it is), for what the plans change.
        cmp = compare("without_plan", "", True)
        if cmp is None:
            return "stopped", None
        result["corridors"] = corridor.summary(
            corridors,
            paths,
            cmp.paths,
            {pl.index: pl.name for pl in runnable},
            full_report,
            cmp.report,
            approach_edges,
        )
    replay = sim.pack_replay(
        runnable,
        out,
        stops,
        sizes=sim.vehicle_sizes(lines),
        sections=sim.vehicle_sections(lines),
        trams=street_trams.tracks if street_trams is not None else (),
    )
    return ("stopped" if out.stopped else "done"), replay
