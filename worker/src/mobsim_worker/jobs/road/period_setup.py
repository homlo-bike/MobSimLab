"""Setting up one period of the road run (``job._run_period``): its lines, traffic, watching and hooks.

Each step here is the part of ``_run_period`` it was, moved as it was; ``_run_period`` calls them in order
and then runs SUMO (``sim.run_sumo``).
"""

from __future__ import annotations

import os
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

import structlog

from mobsim_worker.jobs.road import (
    corridor,
    depot_routes,
    junctions,
    matrix,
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
from mobsim_worker.jobs.road.network import RoadNet, Stopped, ToolTimeout, _nodes_by_osm, write_crossing_walks

if TYPE_CHECKING:
    from mobsim_worker.jobs.road.job import Reporter, _Built

log = structlog.get_logger("mobsim_worker")

#: Simulated time allowed after the last planned arrival for vehicles to get back to their depot, s.
RETURN_S = 3600.0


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


@dataclass
class Planned:
    """The period's planned lines and the files of their vehicles (``plan_lines``)."""

    plans: list[service.LinePlan]
    runnable: list[service.LinePlan]
    depot_yard: frozenset[str]
    #: The run's first and last second: from the warm-up (or the first vehicle out), to the last planned
    #: arrival and the time to get back to the depots.
    begin: float
    end: float
    last_planned: float
    transit_file: str
    #: The trolleybus wires' additional file ("" without one).
    additional: str


def plan_lines(
    built: _Built,
    scenario: Mapping[str, Any],
    lines: list[dict[str, Any]],
    workdir: str,
    reporter: Reporter,
    result: dict[str, Any],
    begin: float,
    to_s: float,
) -> Planned | None:
    """Plan the period's lines and write their vehicles; None when the run was stopped.

    Raises:
        ValueError: No line can run.
    """
    net, depot_ways, wired = built.net, built.depot_ways, built.wired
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
            return None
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
    return Planned(plans, runnable, depot_yard, begin, end, last_planned, transit_file, additional)


@dataclass
class Background:
    """The period's background traffic (``plan_traffic``)."""

    tr: traffic.Traffic
    bg_file: str
    car_class: str
    #: The scenario's traffic values.
    tv: Mapping[str, Any]
    counts: list[matrix.Count]
    #: SUMO's additional file counting the cars at the counts ("" without one).
    count_measures: str


def plan_traffic(
    built: _Built,
    scenario: Mapping[str, Any],
    workdir: str,
    reporter: Reporter,
    result: dict[str, Any],
    begin: float,
    to_s: float,
    last_planned: float,
    seed: int,
    anchor: float = 0.0,
) -> Background | None:
    """Plan the period's background traffic and note it in ``result``; None when the run was stopped.

    Raises:
        RuntimeError: Planning the traffic took too long.
    """
    net, net_file, data = built.net, built.net_file, built.data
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
        return None
    except ToolTimeout as e:
        raise RuntimeError(
            f"Planning the background traffic took longer than {e.timeout_s / 60:.0f} minutes and was "
            "stopped. Run a shorter period or fewer lines, or lower the traffic peaks of the streets"
        ) from None
    if reporter.should_stop():
        return None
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
            count_measures,
            os.path.join(workdir, "counted.xml"),
            counts,
            tr.placed,
            built.every_s,
            anchor,
        ):
            count_measures = ""
    return Background(tr, bg_file, car_class, tv, counts, count_measures)


@dataclass
class Watching:
    """What the period's run measures besides the lines: exhaust, corridor plans and junctions (``watch``)."""

    measures: str
    emissions_file: str
    by_osm: dict[str, Any]
    corridors: list[corridor.Corridor]
    #: The corridors' programs ("" without a corridor plan).
    plan_file: str
    #: The junctions the line vehicles drive through.
    on_routes: set[str]
    report_junctions: list[junctions.Junction]
    approach_edges: dict[str, list[str]]
    lines_of: dict[str, int]
    paths: corridor.Paths
    sampler: junctions.Sampler
    #: The junctions' lane counts ("" without junctions to report).
    lane_data: str


def watch(
    net: RoadNet,
    scenario: Mapping[str, Any],
    runnable: list[service.LinePlan],
    workdir: str,
    from_s: float,
    to_s: float,
    result: dict[str, Any],
    every_s: float = 0.0,
) -> Watching:
    """Write what SUMO measures in the period: exhaust, the corridors' programs and the junctions' counts."""
    # The cars' exhaust per street, added up by SUMO over the run.
    measures = os.path.join(workdir, "measures.add.xml")
    emissions_file = os.path.join(workdir, "emissions.xml")
    sim.write_measures(measures, emissions_file, every_s=every_s, anchor=from_s)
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
            every_s,
        )
    return Watching(
        measures,
        emissions_file,
        by_osm,
        corridors,
        plan_file,
        on_routes,
        report_junctions,
        approach_edges,
        lines_of,
        paths,
        sampler,
        lane_data,
    )


@dataclass
class Hooks:
    """What runs after each SUMO step of the period: trams, depot runs, crossings, junctions, priority."""

    rules: dict[int, priority.LineRule]
    depot_runs: depot_routes.DepotRouter
    street_trams: trams.Trams | None
    prio: priority.Priority
    barriers: level_crossings.CrossingControl
    #: The hooks that are on, in the order they run.
    hooks: Sequence[Callable[[Any, float, float], None]]


def hooks_for(
    built: _Built,
    scenario: Mapping[str, Any],
    lines: list[dict[str, Any]],
    planned: Planned,
    w: Watching,
    from_s: float,
    to_s: float,
) -> Hooks:
    """Start what runs after each step of the period's run."""
    net = built.net
    runnable, depot_yard, begin, end = planned.runnable, planned.depot_yard, planned.begin, planned.end
    by_osm, report_junctions, sampler = w.by_osm, w.report_junctions, w.sampler
    paths, plan_file = w.paths, w.plan_file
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
    return Hooks(rules, depot_runs, street_trams, prio, barriers, hooks)


def run_files(
    built: _Built,
    scenario: Mapping[str, Any],
    workdir: str,
    planned: Planned,
    bg: Background,
    w: Watching,
) -> tuple[str, dict[str, str], sim.ConflictLimits | None]:
    """The period's SUMO files: its routes, the files given to ``sim.run_sumo``, and the conflict limits."""
    net_file, crossings = built.net_file, built.crossings
    begin, end, transit_file, additional = (
        planned.begin,
        planned.end,
        planned.transit_file,
        planned.additional,
    )
    bg_file, count_measures = bg.bg_file, bg.count_measures
    plan_file, measures, lane_data = w.plan_file, w.measures, w.lane_data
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
    return routes, files, limits
