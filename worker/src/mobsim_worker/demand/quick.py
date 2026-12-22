"""The quick run of the demand model: the same four steps on fewer, larger zones and without the appraisal.

The run time grows with the square of the zone count (mode choice and distribution work on every pair of
zones): on a city network about 600 zones take 20 to 30 seconds of model time, about 150 zones about 10. The
quick run gathers the bundle's zones into squares until at most ``QUICK_ZONES`` are left, adding up their
people, jobs, pupils and visits. It leaves out the users' benefit the appraisal needs (about a quarter of the
time) and stops the road assignment at a relative gap of ``QUICK_ROAD_GAP``: the larger zones load the roads
more, and the assignment then takes most of the time. Its boardings answer "roughly how many riders" in
seconds; only a full run is used as the project's ridership.
"""

from __future__ import annotations

import math
from dataclasses import replace

import numpy as np
from numpy.typing import NDArray

from mobsim_worker.demand.inputs import Bundle, Floats, Values, Zones

#: Most zones a quick run keeps.
QUICK_ZONES = 200
#: The road assignment's relative gap in a quick run, when the project's is smaller (1 % against 0.1 %).
QUICK_ROAD_GAP = 0.01

#: Columns of a zone that add up when zones are gathered.
_SUMS = ("area_km2", "population", "workers", "children", "retail_jobs", "other_jobs", "pupils", "visits")


def _cells(x: Floats, y: Floats, size: float) -> NDArray[np.int64]:
    """The square of side ``size`` (m) each point falls in, as one integer per point."""
    cx = np.floor((x - x.min()) / size).astype(np.int64)
    cy = np.floor((y - y.min()) / size).astype(np.int64)
    out: NDArray[np.int64] = cy * (int(cx.max()) + 1) + cx
    return out


def gather_zones(z: Zones, most: int | None = None) -> Zones:
    """Gather zones into squares until at most ``most`` (``QUICK_ZONES``) are left; fewer are left alone.

    A gathered zone has the sum of its zones' areas, people, workers, children, jobs, pupils and visits, and
    its centre at their centre weighted by people and jobs. Its parking cost is the mean of those given. It is
    a centre zone when one of its zones is marked so, not one when all are marked not, else the job density
    decides.
    """
    most = QUICK_ZONES if most is None else most
    n = len(z)
    if n <= most or most < 2:
        return z
    lat0 = math.radians(float(np.mean(z.lonlat[:, 1])))
    x = z.lonlat[:, 0] * 111_320.0 * math.cos(lat0)
    y = z.lonlat[:, 1] * 110_574.0
    span = max(float(np.ptp(x)), float(np.ptp(y)), 1.0)
    size = span / math.sqrt(most)
    cell = _cells(x, y, size)
    while len(np.unique(cell)) > most:
        size *= 1.1
        cell = _cells(x, y, size)
    keys, group = np.unique(cell, return_inverse=True)
    if len(keys) < 2:
        return z
    weight = z.population + z.retail_jobs + z.other_jobs
    ids: list[str] = []
    names: list[str] = []
    lonlat = np.zeros((len(keys), 2))
    cols = {k: np.zeros(len(keys)) for k in _SUMS}
    parking = np.full(len(keys), math.nan)
    cbd: list[bool | None] = []
    for g in range(len(keys)):
        members = np.flatnonzero(group == g)
        ids.append(f"quick-{g + 1}")
        first = z.names[int(members[0])]
        names.append(first if len(members) == 1 else f"{first} +{len(members) - 1}")
        w = weight[members]
        if w.sum() > 0:
            lonlat[g] = (z.lonlat[members] * w[:, None]).sum(axis=0) / w.sum()
        else:
            lonlat[g] = z.lonlat[members].mean(axis=0)
        for k in _SUMS:
            cols[k][g] = float(getattr(z, k)[members].sum())
        given = z.parking[members]
        given = given[~np.isnan(given)]
        if len(given):
            parking[g] = float(given.mean())
        flags = [z.cbd[int(i)] for i in members]
        cbd.append(True if True in flags else False if all(f is False for f in flags) else None)
    return Zones(ids=ids, names=names, lonlat=lonlat, cbd=cbd, parking=parking, **cols)


def quick_bundle(b: Bundle) -> tuple[Bundle, dict[str, int]]:
    """The bundle of a quick run (gathered zones, a looser road assignment) and its zone counts."""
    zones = gather_zones(b.zones)
    gap = max(b.values["demand.road.relative_gap"], QUICK_ROAD_GAP)
    values = Values({**b.values.values, "demand.road.relative_gap": gap})
    return replace(b, zones=zones, values=values), {"zones_given": len(b.zones), "zones": len(zones)}
