"""The results of one period of the road run (``job._run_period``): per line, per junction, the comparisons.

Each part here is the part of ``job.py`` it was, moved as it was: ``line_results`` and its helpers,
``fill_results`` (everything read after the SUMO run) and ``compare_runs`` (the same period run once more
without priority or without the corridor plans).
"""

from __future__ import annotations

import math
import os
from collections.abc import Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, cast

from mobsim_worker.jobs.road import (
    checkpoint,
    corridor,
    depot_routes,
    junctions,
    matrix,
    priority,
    service,
    sim,
)
from mobsim_worker.jobs.road import (
    crossings as level_crossings,
)
from mobsim_worker.jobs.road.messages import note
from mobsim_worker.jobs.road.period_setup import Background, Hooks, Planned, Watching, _no_step

if TYPE_CHECKING:
    from mobsim_worker.jobs.road.job import Reporter, _Built

#: A stop departure later than this is late, s (the system test's ``recording.late_threshold_s``).
LATE_S = 120.0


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


@dataclass
class _Comparison:
    """The results of the same run once more without priority or without the corridor plans."""

    lines: list[dict[str, Any]]
    report: list[dict[str, Any]] | None
    paths: corridor.Paths


def fill_results(
    scenario: Mapping[str, Any],
    lines: list[dict[str, Any]],
    workdir: str,
    net: Any,
    planned: Planned,
    bg: Background,
    w: Watching,
    hk: Hooks,
    files: Mapping[str, str],
    limits: sim.ConflictLimits | None,
    out: sim.SimOutcome,
    from_s: float,
    to_s: float,
    seed: int,
    step_s: float,
    result: dict[str, Any],
) -> tuple[list[dict[str, str]], dict[int, dict[str, Any]], list[dict[str, Any]] | None]:
    """Read the SUMO run into ``result``: lines, events, crossings, trams, counts, junctions and exhaust.

    Returns the stops SUMO wrote, the lines by index and the whole junction report (None without one), for
    the comparison runs and the replay.
    """
    plans, runnable, begin = planned.plans, planned.runnable, planned.begin
    tr, car_class, tv, counts = bg.tr, bg.car_class, bg.tv, bg.counts
    emissions_file, on_routes, report_junctions, sampler = (
        w.emissions_file,
        w.on_routes,
        w.report_junctions,
        w.sampler,
    )
    depot_runs, street_trams, barriers = hk.depot_runs, hk.street_trams, hk.barriers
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
            matrix.read_counted(os.path.join(workdir, "counted.xml"), [(c.from_s, c.to_s) for c in counts]),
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
    return stops, by_index, full_report


def compare_runs(
    built: _Built,
    scenario: Mapping[str, Any],
    workdir: str,
    planned: Planned,
    w: Watching,
    hk: Hooks,
    routes: str,
    out: sim.SimOutcome,
    by_index: Mapping[int, Mapping[str, Any]],
    full_report: list[dict[str, Any]] | None,
    from_s: float,
    to_s: float,
    seed: int,
    step_s: float,
    reporter: Reporter,
    shown: dict[str, Any],
    period: int,
    result: dict[str, Any],
    store: checkpoint.Store | None = None,
) -> bool:
    """Run the period once more without priority, and without the corridor plans, when it has them.

    Adds ``priority`` and ``corridors`` to ``result``; False when the run was stopped. With ``store``, each
    of these runs saves checkpoints and goes on from them, and keeps its result once it is done.
    """
    net, net_file = built.net, built.net_file
    runnable, depot_yard, begin, end, additional = (
        planned.runnable,
        planned.depot_yard,
        planned.begin,
        planned.end,
        planned.additional,
    )
    by_osm, corridors, plan_file, on_routes = w.by_osm, w.corridors, w.plan_file, w.on_routes
    report_junctions, approach_edges, lines_of, paths = (
        w.report_junctions,
        w.approach_edges,
        w.lines_of,
        w.paths,
    )
    rules, prio = hk.rules, hk.prio

    def compare(tag: str, plan: str, with_prio: bool) -> _Comparison | None:
        """Run the same period once more in ``workdir/tag``, with the corridor programs ``plan`` (or none).

        With or without signal priority; None when it was stopped.
        """
        shared = checkpoint.Shared(runnable, net)
        if store is not None:
            kept = store.get(tag, "finished", shared)
            if kept is not None:
                return cast(_Comparison, kept)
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
                built.every_s,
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

        stage = None
        if store is not None:
            keep = {
                name: obj
                for name, obj in (
                    ("trams", base_trams),
                    ("depot_runs", base_depot_runs),
                    ("barriers", base_barriers),
                    ("sampler", base_sampler),
                    ("prio", base_prio),
                    ("paths", base_paths),
                )
                if obj is not None
            }
            if base_trams is not None:
                base_trams.record(os.path.join(store.folder, f"{tag}.kernel.log.gz"))
            outputs = [base_files["stops"], base_files["tripinfo"]]
            if base_lane:
                outputs += [
                    os.path.join(base_dir, "junctions_all.xml"),
                    os.path.join(base_dir, "junctions_bus.xml"),
                ]
            stage = checkpoint.Stage(store, tag, shared, keep, outputs, from_s, workdir)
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
            checkpoint=stage,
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
        found = _Comparison(base_lines, base_report, base_paths)
        if store is not None:
            store.put(tag, "finished", found, shared)
            store.drop(tag)
        return found

    if prio.for_lines and not out.stopped:
        # The same run without priority (with the corridor plans), for the time it saves the lines and costs
        # the cross traffic.
        cmp = compare("without", plan_file, False)
        if cmp is None:
            return False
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
            return False
        result["corridors"] = corridor.summary(
            corridors,
            paths,
            cmp.paths,
            {pl.index: pl.name for pl in runnable},
            full_report,
            cmp.report,
            approach_edges,
        )
    return True
