"""Shared rules for the vehicle catalogue: mode folders and the ADR-0026 core-field gate."""

from __future__ import annotations

from typing import Any

# Mode id (as used by the assumption library) -> catalogue folder (08-vehicles.md §1).
MODE_FOLDERS = {
    "bus": "bus",
    "brt": "brt",
    "trolleybus": "trolleybus",
    "intercity_bus": "intercity-bus",
    "tram": "tram",
    "light_rail": "light-rail",
    "metro": "metro",
    "commuter_rail": "commuter-rail",
    "regional_rail": "regional-rail",
    "long_distance_rail": "long-distance-rail",
    "high_speed_rail": "high-speed-rail",
    "ferry": "ferry",
    "cable_car": "cable-car",
}

# ADR-0026 / 08 §3 rule 1: these must be sourced (not assumed) before a file enters the catalogue.
# Capacity is seats plus standing places at a stated density; standing area is then derived.
CORE_FIELDS = ("length", "width", "seats", "standingQuoted", "topSpeed", "energySource")
# Ferries (ADR-0037 §4): builders publish the certified passenger total and the service speed rather than
# seats, standing places and a top speed, so these are a vessel's core fields instead.
FERRY_CORE_FIELDS = ("length", "width", "passengerCapacity", "serviceSpeedKn", "energySource", "vesselType")
# Cable car cabins (ADR-0037): makers publish places per cabin and the ropeway system's line speed rather
# than seats, standing places and a top speed, so these are a cabin's core fields (the cable car tool's).
CABLE_CAR_CORE_FIELDS = ("length", "width", "cabinCapacity", "maxLineSpeed", "energySource", "ropewaySystem")
# Core fields by mode, where a mode does not use CORE_FIELDS.
MODE_CORE_FIELDS = {"ferry": FERRY_CORE_FIELDS, "cable_car": CABLE_CAR_CORE_FIELDS}
# ADR-0026 amendment (2026-12-22): standing places may be an educated guess, because many makers
# publish only seats. The guess must carry a source, a low/high range and its working.
MAY_BE_ESTIMATED = ("standingQuoted",)
# Second amendment (2026-12-22): a bus's top speed may be estimated too, because bus makers often
# publish none and city buses run speed-limited well below it.
BUS_MODES = ("bus", "brt", "trolleybus", "intercity_bus")
MAY_BE_ESTIMATED_FOR_BUSES = ("topSpeed",)


def core_gaps(rec: dict[str, Any]) -> list[str]:
    """Return the core fields of ``rec`` that are missing, assumed, or unknown.

    Input: a catalogue record. Output: field names in ``CORE_FIELDS`` order (``MODE_CORE_FIELDS`` for a
    ferry or a cable car); empty means the record may enter the catalogue. A field in
    ``MAY_BE_ESTIMATED`` (and, for a bus, in ``MAY_BE_ESTIMATED_FOR_BUSES``) may be assumed when it has
    sources, a low and high value and a rationale. No side effects.
    """
    estimable: tuple[str, ...] = MAY_BE_ESTIMATED
    if rec.get("mode") in BUS_MODES:
        estimable += MAY_BE_ESTIMATED_FOR_BUSES
    gaps = []
    for field in MODE_CORE_FIELDS.get(rec.get("mode", ""), CORE_FIELDS):
        q = rec.get(field)
        if not isinstance(q, dict) or not q.get("sources"):
            gaps.append(field)
        elif q.get("assumed", True) and not (field in estimable and {"low", "high", "rationale"} <= q.keys()):
            gaps.append(field)
        elif field == "energySource" and q.get("value") == "unknown":
            gaps.append(field)
    return gaps
