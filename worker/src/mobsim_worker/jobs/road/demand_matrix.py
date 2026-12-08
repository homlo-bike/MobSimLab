"""A road run's car matrix from a finished demand run (#286): its car trips of every period, as cars an hour.

The road run names the demand run (``traffic.matrix.demand_run_id``); before the run starts, the worker reads
that run's zones (centre of each), its values (period boundaries and car occupancy, the library's where the
run set none) and its ``od.omx``, and puts the matrix in the scenario as the road run reads it
(``matrix.Matrix.of``). numpy and openmatrix come with the worker's ``demand`` extra.
"""

from __future__ import annotations

import tempfile
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

#: The demand model's periods in the order of its day.
PERIODS = ("am", "md", "pm", "ev", "nt")

#: Smallest car flow between two zones kept, cars an hour (smaller flows would give no whole car in a run).
MIN_CARS_H = 0.05

LOAD_RUN = """
SELECT kind, status, input, result FROM simulation.run WHERE id = %(id)s::uuid
"""

LOAD_OD = """
SELECT content FROM simulation.run_file WHERE run_id = %(id)s::uuid AND name = 'od.omx'
"""


@dataclass
class DemandRun:
    """What a road run reads from its demand run."""

    status: str
    values: dict[str, Any]
    zones: list[dict[str, Any]]
    od: bytes | None


#: Reads a demand run by id; None when there is no demand run with that id.
Loader = Callable[[str], DemandRun | None]


def db_loader(conn: Any) -> Loader:
    """A loader that reads the demand run, its zones and its ``od.omx`` from the database."""

    def load(run_id: str) -> DemandRun | None:
        row = conn.execute(LOAD_RUN, {"id": run_id}).fetchone()
        if row is None or row[0] != "demand":
            return None
        _, status, given, result = row
        f = conn.execute(LOAD_OD, {"id": run_id}).fetchone()
        values = given.get("values") if isinstance(given, dict) else None
        zones = result.get("zones") if isinstance(result, dict) else None
        return DemandRun(
            status=str(status),
            values=values if isinstance(values, dict) else {},
            zones=zones if isinstance(zones, list) else [],
            od=bytes(f[0]) if f is not None else None,
        )

    return load


def _value(values: Mapping[str, Any], key: str) -> float:
    if key in values:
        return float(values[key])
    from mobsim_worker.demand.inputs import library_values  # noqa: PLC0415

    return library_values()[key]


def period_bounds(values: Mapping[str, Any]) -> dict[str, list[tuple[float, float]]]:
    """Each period's time windows in the day, s (the night runs from the evening's end over midnight)."""
    h = [
        _value(values, k)
        for k in (
            "demand.period.am_start_h",
            "demand.period.am_end_h",
            "demand.period.pm_start_h",
            "demand.period.pm_end_h",
            "demand.period.ev_end_h",
        )
    ]
    s = [x * 3600.0 for x in h]
    return {
        "am": [(s[0], s[1])],
        "md": [(s[1], s[2])],
        "pm": [(s[2], s[3])],
        "ev": [(s[3], s[4])],
        "nt": [(s[4], 86_400.0), (0.0, s[0])],
    }


def car_matrix(run: DemandRun) -> dict[str, Any]:
    """The run's car trips as the road run's matrix: zones with their centres, and cars an hour per period.

    Raises:
        ValueError: The run has not finished, saved no matrices, or its zones have no centres.
    """
    import numpy as np  # noqa: PLC0415
    import openmatrix as omx  # noqa: PLC0415

    if run.status != "done" or run.od is None:
        raise ValueError("the demand run the background traffic comes from has not finished; run it first")
    zones = [z for z in run.zones if isinstance(z, Mapping)]
    if not zones or any(not z.get("lonlat") for z in zones):
        raise ValueError("the demand run has no zone centres; run the demand model again for the car matrix")
    occupancy = max(_value(run.values, "demand.car_occupancy"), 1e-6)
    bounds = period_bounds(run.values)
    ids = [str(z["id"]) for z in zones]
    periods: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "od.omx"
        path.write_bytes(run.od)
        f = omx.open_file(str(path), "r")
        try:
            names = set(f.list_matrices())
            mapped = [z.decode() if isinstance(z, bytes) else str(z) for z in f.mapping("zone")]
            order_of = {z: i for i, z in enumerate(mapped)}
            missing = [z for z in ids if z not in order_of]
            if missing:
                raise ValueError("the demand run's matrices do not have its zones")
            order = np.array([order_of[z] for z in ids])
            for per in PERIODS:
                if f"car_{per}" not in names:
                    continue
                hours = sum(b - a for a, b in bounds[per]) / 3600.0
                if hours <= 0:
                    continue
                m = np.asarray(f[f"car_{per}"], dtype=np.float64)[np.ix_(order, order)]
                cars_h = m / occupancy / hours
                np.fill_diagonal(cars_h, 0.0)
                i, j = np.nonzero(cars_h >= MIN_CARS_H)
                trips = [[int(a), int(b), round(float(cars_h[a, b]), 3)] for a, b in zip(i, j, strict=True)]
                periods += [{"from_s": a, "to_s": b, "trips": trips} for a, b in bounds[per]]
        finally:
            f.close()
    return {
        "zones": [{"id": str(z["id"]), "lonlat": list(z["lonlat"])} for z in zones],
        "periods": periods,
    }


def resolve(scenario: Any, load: Loader) -> Any:
    """The scenario with a demand run's car matrix put in place of its id (unchanged without one).

    Raises:
        ValueError: The demand run is gone or cannot give a matrix.
    """
    traffic = scenario.get("traffic") if isinstance(scenario, dict) else None
    if not isinstance(traffic, dict):
        return scenario
    m = traffic.get("matrix")
    if not isinstance(m, dict) or not m.get("demand_run_id"):
        return scenario
    run = load(str(m["demand_run_id"]))
    if run is None:
        raise ValueError("the demand run the background traffic comes from no longer exists")
    return {**scenario, "traffic": {**traffic, "matrix": car_matrix(run)}}
