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
    checkpoint,
    osm,
    period_results,
    period_setup,
    sim,
    trams,
)
from mobsim_worker.jobs.road import (
    crossings as level_crossings,
)
from mobsim_worker.jobs.road.messages import note
from mobsim_worker.jobs.road.network import (
    RoadNet,
    Stopped,
    add_priority_crossings,
    index_point_edges,
    netconvert,
    set_main_roads,
)
from mobsim_worker.jobs.road.period_results import LATE_S as LATE_S
from mobsim_worker.jobs.road.period_results import dwell_summary as dwell_summary
from mobsim_worker.jobs.road.period_results import line_results as line_results

log = structlog.get_logger("mobsim_worker")

Outcome = Literal["done", "stopped"]

#: Room around the lines and depots kept in the network (background traffic needs streets to come from), m.
MARGIN_M = 600.0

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


def run_road(
    settings: Mapping[str, Any],
    scenario: Mapping[str, Any],
    tiles: list[str],
    reporter: Reporter,
    workdir: str | None = None,
) -> tuple[Outcome, dict[str, Any], bytes | None]:
    """Run the road simulation.

    Args:
        settings: ``params``: ``from_s``, ``to_s``, ``warmup_s``, ``seed``, ``step_s``, and ``checkpoints``:
            the folder where the run keeps checkpoints and goes on from them when it was stopped
            (``checkpoint.py``; removed when the run is done), or none.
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
    folder = dict(settings.get("params", {})).get("checkpoints")
    try:
        return _run_road(settings, scenario, tiles, reporter, workdir)
    except checkpoint.CheckpointUnusable:
        # A checkpoint that could not be put back leaves the run's trackers half restored: the run starts
        # over, in a fresh folder, without it.
        checkpoint.Store(str(folder)).clear()
        again = os.path.join(workdir, "again")
        os.makedirs(again, exist_ok=True)
        return _run_road(settings, scenario, tiles, reporter, again)


def _run_road(
    settings: Mapping[str, Any],
    scenario: Mapping[str, Any],
    tiles: list[str],
    reporter: Reporter,
    workdir: str,
) -> tuple[Outcome, dict[str, Any], bytes | None]:
    """``run_road`` in ``workdir``."""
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

    folder = p.get("checkpoints")
    built = _Built(
        net,
        net_file,
        data,
        depot_ways,
        wired,
        crossings,
        started,
        level,
        make_trams,
        str(folder) if folder else None,
    )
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
    if outcome == "done" and built.resumed:
        # Homlo's choice (RUN-2): a resumed peak is a valid run, but SUMO does not go on exactly as it would
        # have (its vehicles act on a 1 s step from where they were saved), so the result says so.
        result["notes"].append(
            note(
                "Resumed: this peak was paused and went on from its last saved point, so its numbers can "
                "differ slightly from a run that was not paused.",
                "road.note.resumed",
            )
        )
    if outcome == "done" and built.checkpoints:
        checkpoint.Store(built.checkpoints).clear()
    return outcome, result, replay


def _outputs(
    files: Mapping[str, str], w: period_setup.Watching, bg: period_setup.Background, workdir: str
) -> list[str]:
    """The files SUMO writes in a period's run: its outputs and its measures' (for checkpoints)."""
    out = [files["stops"], files["tripinfo"], w.emissions_file]
    if files.get("ssm"):
        out.append(files["ssm"])
    if w.lane_data:
        out += [os.path.join(workdir, "junctions_all.xml"), os.path.join(workdir, "junctions_bus.xml")]
    if bg.count_measures:
        out.append(os.path.join(workdir, "counted.xml"))
    return out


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
    #: Where the run keeps its checkpoints (``checkpoint.py``); None: it keeps none.
    checkpoints: str | None = None

    #: Whether a period went on from a checkpoint (the result says so).
    resumed: bool = False

    @property
    def every_s(self) -> float:
        """Simulated seconds between checkpoints; 0 when the run keeps none."""
        return checkpoint.EVERY_S if self.checkpoints else 0.0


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
    net, started = built.net, built.started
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
    planned = period_setup.plan_lines(built, scenario, lines, workdir, reporter, result, begin, to_s)
    if planned is None:
        return "stopped", None
    runnable, begin, end, last_planned = planned.runnable, planned.begin, planned.end, planned.last_planned

    if step("traffic"):
        return "stopped", None
    bg = period_setup.plan_traffic(
        built, scenario, workdir, reporter, result, begin, to_s, last_planned, seed, from_s
    )
    if bg is None:
        return "stopped", None
    tr = bg.tr

    def progress(t: float, until: float) -> None:
        extra = {"period": period} if period > 1 else {}
        reporter.report({"step": "simulating", **extra, "t": t, "begin": begin, "end": until}, shown)

    w = period_setup.watch(net, scenario, runnable, workdir, from_s, to_s, result, built.every_s)
    hk = period_setup.hooks_for(built, scenario, lines, planned, w, from_s, to_s)
    street_trams, hooks = hk.street_trams, hk.hooks

    def each_step(libsumo: Any, t: float, s: float) -> None:
        for h in hooks:
            h(libsumo, t, s)

    routes, files, limits = period_setup.run_files(built, scenario, workdir, planned, bg, w)
    log.info(
        "road run step",
        step="simulating",
        after_s=round(time.monotonic() - started, 1),
        cars=tr.cars,
        vehicles=sum(len(pl.vehicles) for pl in runnable),
    )
    store: checkpoint.Store | None = None
    shared = checkpoint.Shared(runnable, net)
    keep = {
        name: obj
        for name, obj in (
            ("trams", street_trams),
            ("depot_runs", hk.depot_runs),
            ("barriers", hk.barriers),
            ("sampler", w.sampler),
            ("prio", hk.prio),
            ("paths", w.paths),
        )
        if obj is not None
    }
    if built.checkpoints:
        store = checkpoint.Store(os.path.join(built.checkpoints, f"period{period}"))
        given = [files["net"], *routes.split(","), *[f for f in files.get("additional", "").split(",") if f]]
        try:
            if store.check(
                checkpoint.fingerprint(given, workdir, (seed, step_s, begin, end, from_s, to_s, limits))
            ):
                log.info("road checkpoint found", period=period)
        except OSError as e:
            # A folder that cannot be written (a full disk): the run goes on without checkpoints.
            log.warning("road checkpoints off", period=period, error=str(e) or type(e).__name__)
            store = None
    finished = store.get("run", "finished", shared) if store is not None else None
    if finished is None:
        stage = None
        if store is not None:
            if street_trams is not None:
                street_trams.record(os.path.join(store.folder, "run.kernel.log.gz"))
            stage = checkpoint.Stage(
                store, "run", shared, keep, _outputs(files, w, bg, workdir), from_s, workdir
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
            checkpoint=stage,
        )
        stops, by_index, full_report = period_results.fill_results(
            scenario,
            lines,
            workdir,
            net,
            planned,
            bg,
            w,
            hk,
            files,
            limits,
            out,
            from_s,
            to_s,
            seed,
            step_s,
            result,
        )
        if store is not None and not out.stopped:
            # What the runs without priority and the replay need of this run, so a stop in one of them
            # does not run this one again.
            store.put(
                "run",
                "finished",
                {
                    "out": out,
                    "result": result,
                    "stops": stops,
                    "by_index": by_index,
                    "full_report": full_report,
                    "hooks": {k: checkpoint.state_of(o) for k, o in keep.items()},
                },
                shared,
            )
            store.drop("run")
    else:
        log.info("road run went on after its finished SUMO run", period=period)
        out = finished["out"]
        result.clear()
        result.update(finished["result"])
        stops, by_index, full_report = finished["stops"], finished["by_index"], finished["full_report"]
        for k, obj in keep.items():
            checkpoint.restore(obj, finished["hooks"][k])
    if not period_results.compare_runs(
        built,
        scenario,
        workdir,
        planned,
        w,
        hk,
        routes,
        out,
        by_index,
        full_report,
        from_s,
        to_s,
        seed,
        step_s,
        reporter,
        shown,
        period,
        result,
        store,
    ):
        return "stopped", None
    if store is not None and store.resumed:
        built.resumed = True
    replay = sim.pack_replay(
        runnable,
        out,
        stops,
        sizes=sim.vehicle_sizes(lines),
        sections=sim.vehicle_sections(lines),
        trams=street_trams.tracks if street_trams is not None else (),
    )
    return ("stopped" if out.stopped else "done"), replay
