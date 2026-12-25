"""The line design run (ADR-0049): street lines and headways designed from finished demand model trips.

The run names a demand run, or a full simulation whose Ridership step ran the demand model, of the same
project (the API checks it is the same project and finished). The worker reads that run's bundle, street
tiles, demand values and origin–destination matrices (``od.omx``) and designs lines for the car and public
transport trips of every period of the day (``linedesign.design``).
"""

from __future__ import annotations

import json
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import numpy as np

from mobsim_worker.jobs.demand import Reporter, street_bikes, street_tiles, with_tiles


@dataclass
class DemandRun:
    """What a line design reads from its demand run."""

    status: str
    network: str
    lines: str
    values: dict[str, Any]
    #: The origin–destination matrices the demand run saved (OMX), or None when it saved none.
    od: bytes | None


#: Reads a demand run by id; None when there is no demand run with that id.
DemandLoader = Callable[[str], DemandRun | None]

LOAD_RUN = """
SELECT r.kind, r.status, r.input, r.network, r.lines, t.data
FROM simulation.run r LEFT JOIN simulation.street_tiles t ON t.id = r.tiles_id
WHERE r.id = %(id)s::uuid
"""

LOAD_OD = """
SELECT content FROM simulation.run_file WHERE run_id = %(id)s::uuid AND name = 'od.omx'
"""


def db_loader(conn: Any) -> DemandLoader:
    """A loader that reads the demand run, or the simulation, and its ``od.omx`` from the database.

    A simulation gives its Ridership step's bundle (``lines["demand"]``), its street tiles and its demand
    values; one whose step ran the quick model (a test of one period) gives none, as its trips are between
    larger zones.
    """

    def load(run_id: str) -> DemandRun | None:
        row = conn.execute(LOAD_RUN, {"id": run_id}).fetchone()
        if row is None or row[0] not in ("demand", "simulation"):
            return None
        kind, status, given, network, lines, *more = row
        network = with_tiles(network, more[0] if more else None)
        given = given if isinstance(given, dict) else {}
        if kind == "simulation":
            demand = given.get("demand")
            if not isinstance(demand, dict) or demand.get("quick"):
                return None
            given = demand
            try:
                own = json.loads(lines or "{}")
            except ValueError:
                return None
            bundle = own.get("demand") if isinstance(own, dict) else None
            if not isinstance(bundle, str) or not bundle:
                return None
            lines = bundle
        f = conn.execute(LOAD_OD, {"id": run_id}).fetchone()
        values = given.get("values")
        return DemandRun(
            status=str(status),
            network=network or "",
            lines=lines or "",
            values=values if isinstance(values, dict) else {},
            od=bytes(f[0]) if f is not None else None,
        )

    return load


#: The demand model's periods, in the order of its day (worker ``demand.inputs.ALL_PERIODS``).
DAY_PERIODS = ("am", "md", "pm", "ev", "nt")


def day_trips(od: bytes, zone_ids: list[str]) -> dict[str, np.ndarray]:
    """Car and public transport trips of each period of the day from an ``od.omx``, in ``zone_ids`` order.

    Raises:
        ValueError: The file is not the demand run's matrices, or its zones are not the bundle's.
    """
    import openmatrix as omx  # noqa: PLC0415

    out: dict[str, np.ndarray] = {}
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "od.omx"
        path.write_bytes(od)
        f = omx.open_file(str(path), "r")
        try:
            names = set(f.list_matrices())
            for per in DAY_PERIODS:
                if {f"car_{per}", f"transit_{per}"} <= names:
                    out[per] = np.asarray(f[f"car_{per}"], dtype=np.float64) + np.asarray(
                        f[f"transit_{per}"], dtype=np.float64
                    )
            if not out:
                raise ValueError("the demand run's matrices have no trips by car or public transport")
            zones = [z.decode() if isinstance(z, bytes) else str(z) for z in f.mapping("zone")]
        finally:
            f.close()
    n = len(zone_ids)
    if len(zones) != n or any(m.shape != (n, n) for m in out.values()):
        raise ValueError("the demand run's matrices do not have the zones of its bundle")
    at = {z: i for i, z in enumerate(zones)}
    try:
        order = np.array([at[z] for z in zone_ids])
    except KeyError as e:
        raise ValueError("the demand run's matrices do not have the zones of its bundle") from e
    return {k: m[np.ix_(order, order)] for k, m in out.items()}


def run_line_design_job(
    settings: dict[str, Any], reporter: Reporter, load: DemandLoader
) -> tuple[Literal["done", "stopped"], dict[str, Any]]:
    """Design lines and headways for the demand run, or full simulation, the settings name.

    Args:
        settings: The run's settings: ``demand_run_id`` and the design settings (``design.Settings.of``).
        reporter: Where progress goes.
        load: Reads the demand run or simulation (``db_loader``).

    Raises:
        RuntimeError: This worker was built without the demand model.
        ValueError: The demand run is missing, not finished, or its input cannot be used.
    """
    try:
        from mobsim_worker.demand.inputs import parse_bundle  # noqa: PLC0415
        from mobsim_worker.linedesign.design import run_design  # noqa: PLC0415
    except ImportError as e:
        raise RuntimeError("this worker was built without the demand model (the 'demand' extra)") from e
    run_id = str(settings.get("demand_run_id") or "")
    reporter.report({"step": "demand run"}, {})
    dr = load(run_id) if run_id else None
    if dr is None:
        raise ValueError("the demand run or simulation this design is based on no longer exists")
    if dr.status != "done" or dr.od is None:
        raise ValueError(
            "the demand run or simulation this design is based on has not finished or kept no trips; "
            "run it again first"
        )
    if dr.lines:
        bundle = parse_bundle(dr.lines, dr.values, street_tiles(dr.network), street_bikes(dr.network))
    else:
        bundle = parse_bundle(dr.network, dr.values)
    trips = day_trips(dr.od, bundle.zones.ids)
    outcome, result = run_design(bundle, trips, settings, reporter)
    if result:
        result["demand_run_id"] = run_id
    return outcome, result
