"""How long the trains of a simulation stand at each stop, from the riders of its Ridership step.

The web app sends a **dwell plan** with a simulation that has the Ridership step: for each drawn rail line
its stations in riding order, its weekday boardings by station as the page knows them (the Tables tab's
estimate, shared among the lines that call there, and the planner's own numbers), its trains per hour, its
train length and usual dwell, and the dwell model's values. Once the demand model has run, its boardings by
stop replace the estimate at every station where it has some (the planner's own numbers stay), and each
station's dwell is worked out as the system test works it out (``apps/web/src/features/capacity/dwells.ts``
and ``loads.ts``):

* an hour in a peak window carries ``peak_hour`` of the day's boardings, the other service hours share
  the rest;
* people who board at a station ride to the line's other stations in proportion to their boardings, in the
  direction that takes them there in the fewest links; in a peak hour the busier direction carries
  ``peak_direction`` of the riders (not on a loop);
* a train stands ``ceil(door + peaking × (boarders × board + alighters × alight) / channels)``, with the
  boarders and alighters of a train of the hour and ``channels_per_100m`` door channels per 100 m of train;
* a station's dwell is the longest of the period's hours, kept only where it is longer than the usual one.
"""

from __future__ import annotations

import json
import math
import re
import unicodedata
from collections.abc import Mapping
from typing import Any

#: Default peak windows, s after midnight, for a line that names none.
DEFAULT_PEAKS = ((7 * 3600.0, 9 * 3600.0), (16 * 3600.0, 19 * 3600.0))


def norm(name: str) -> str:
    """A stop name as the page compares them: no accents, lower case, single spaces."""
    s = unicodedata.normalize("NFD", name)
    s = "".join(c for c in s if not ("\u0300" <= c <= "\u036f"))
    return re.sub(r"\s+", " ", s.lower()).strip()


def demand_stop_boardings(result: Mapping[str, Any]) -> dict[str, float]:
    """The demand model's weekday boardings by stop name (normalised), all lines together."""
    out: dict[str, float] = {}
    stops = ((result.get("transit") or {}).get("stops")) or {}
    for s in stops.values() if isinstance(stops, Mapping) else []:
        if not isinstance(s, Mapping):
            continue
        b = float(s.get("boardings") or 0.0)
        if b > 0 and s.get("name"):
            key = norm(str(s["name"]))
            out[key] = out.get(key, 0.0) + b
    return out


def _hour_share(hour_s: float, shares: Mapping[str, float], day: Mapping[str, Any]) -> float:
    mid = hour_s + 1800
    first, last = float(day["first_s"]), float(day["last_s"])
    if not (first <= mid < last):
        return 0.0
    peaks = [(float(a), float(b)) for a, b in day.get("peaks") or []]
    peak_hours = sum((b - a) / 3600 for a, b in peaks)
    service_hours = (last - first) / 3600
    if any(a <= mid < b for a, b in peaks):
        return float(shares["peak_hour"])
    return max(0.0, 1 - peak_hours * float(shares["peak_hour"])) / max(1.0, service_hours - peak_hours)


def _is_peak(hour_s: float, day: Mapping[str, Any]) -> bool:
    return any(float(a) <= hour_s + 1800 < float(b) for a, b in day.get("peaks") or [])


def _flows(
    seqs: list[list[str]], loop: bool, hourly: Mapping[str, float]
) -> tuple[list[list[float]], list[list[float]], list[list[float]]]:
    """Riders on each link, boarding and alighting at each stop, per direction (gravity split in the line)."""
    names = list(dict.fromkeys(n for s in seqs for n in s))
    links = [[0.0] * (len(s) if loop else max(0, len(s) - 1)) for s in seqs]
    on = [[0.0] * len(s) for s in seqs]
    off = [[0.0] * len(s) for s in seqs]
    total = sum(hourly.get(n, 0.0) for n in names)
    for a in names:
        pa = hourly.get(a, 0.0)
        rest = total - pa
        if pa <= 0 or rest <= 0:
            continue
        for b in names:
            if b == a:
                continue
            flow = pa * hourly.get(b, 0.0) / rest
            if flow <= 0:
                continue
            best: tuple[int, int, int, int] | None = None
            for d, s in enumerate(seqs):
                if a not in s or b not in s:
                    continue
                i, j = s.index(a), s.index(b)
                n = j - i if j > i else (len(s) - i + j if loop else -1)
                if n > 0 and (best is None or n < best[3]):
                    best = (d, i, j, n)
            if best is None:
                continue
            d, i, j, n = best
            link = links[d]
            for k in range(n):
                link[(i + k) % len(link)] += flow
            on[d][i] += flow
            off[d][j] += flow
    return links, on, off


def _peak_direction(
    loop: bool,
    flows: tuple[list[list[float]], list[list[float]], list[list[float]]],
    hour_s: float,
    shares: Mapping[str, float],
    day: Mapping[str, Any],
) -> None:
    links = flows[0]
    if loop or len(links) != 2 or not _is_peak(hour_s, day):
        return
    sums = [sum(x) for x in links]
    every = sums[0] + sums[1]
    if not (every > 0 and sums[0] > 0 and sums[1] > 0):
        return
    busy = 0 if sums[0] >= sums[1] else 1
    pd = float(shares["peak_direction"])
    k = [(pd if d == busy else 1 - pd) * every / sums[d] for d in (0, 1)]
    for part in flows:
        for d, row in enumerate(part):
            for i in range(len(row)):
                row[i] *= k[d]


def _trains_per_hour(line: Mapping[str, Any], hour_s: float) -> float:
    mid = hour_s + 1800
    if mid < float(line["first_s"]) or mid >= float(line["last_s"]):
        return 0.0
    peaks = line.get("peaks") or DEFAULT_PEAKS
    peak = any(float(a) <= mid < float(b) for a, b in peaks)
    h = float(line["peak_headway_s"] if peak else line["offpeak_headway_s"])
    return 3600 / h if h > 0 else 0.0


def _train_dwell(boarders: float, alighters: float, channels: float, m: Mapping[str, float]) -> float:
    work = boarders * float(m["board_s"]) + alighters * float(m["alight_s"])
    return float(math.ceil(float(m["door_s"]) + float(m["peaking"]) * work / max(1.0, channels)))


def line_dwells(
    line: Mapping[str, Any],
    boardings: Mapping[str, float],
    window: tuple[float, float],
    shares: Mapping[str, float],
    day: Mapping[str, Any],
) -> list[float | None]:
    """Each station's dwell of a line in the window, s, where longer than the usual one; else None."""
    seqs = [list(map(str, s)) for s in line.get("sequences") or []]
    stations = seqs[0] if seqs else []
    n = len(stations)
    usual = float(line["usual_s"])
    best = [usual] * n
    m = line["model"]
    channels = float(m["channels_per_100m"]) * float(line["train_length_m"]) / 100
    loop = bool(line.get("loop"))
    names = list(dict.fromkeys(x for s in seqs for x in s))
    h = math.floor(window[0] / 3600) * 3600.0
    while h < window[1]:
        trains = _trains_per_hour(line, h)
        if trains > 0:
            share = _hour_share(h, shares, day)
            hourly = {x: boardings.get(x, 0.0) * share for x in names}
            flows = _flows(seqs, loop, hourly)
            _peak_direction(loop, flows, h, shares, day)
            _, on, off = flows
            for d, row in enumerate(on):
                for i, b in enumerate(row):
                    s = i if d == 0 else n - 1 - i
                    if 0 <= s < n:
                        dwell = _train_dwell(b / trains, off[d][i] / trains, channels, m)
                        best[s] = max(best[s], dwell)
        h += 3600
    return [d if d > usual else None for d in best]


def plan_dwells(plan: Mapping[str, Any], result: Mapping[str, Any]) -> dict[str, list[float | None]]:
    """Each planned line's stop dwells with the demand model's boardings in place of the estimate.

    A station takes the planner's own number (``own``) where there is one, else the demand model's boardings
    at a stop of that name shared among the lines that call there (``lines_at``), else the page's
    ``boardings``.
    """
    demand = demand_stop_boardings(result)
    window = (float(plan["window"]["from_s"]), float(plan["window"]["to_s"]))
    shares, day = plan["shares"], plan["day"]
    out: dict[str, list[float | None]] = {}
    for line in plan.get("lines") or []:
        own = set(line.get("own") or [])
        lines_at = line.get("lines_at") or {}
        boardings: dict[str, float] = {k: float(v) for k, v in (line.get("boardings") or {}).items()}
        for name in dict.fromkeys(x for s in line.get("sequences") or [] for x in s):
            v = demand.get(norm(str(name)))
            if v is not None and name not in own:
                boardings[name] = v / max(1.0, float(lines_at.get(name, 1)))
        # Every planned line, even with no stop longer than usual: its dwells then go back to the usual one.
        out[str(line["id"])] = line_dwells(line, boardings, window, shares, day)
    return out


def with_stop_dwells(lines_json: str, dwells: Mapping[str, list[float | None]]) -> str:
    """The service lines (``{"service_lines": [...]}``) with ``stop_dwells_s`` of each line in ``dwells``.

    A line in ``dwells`` takes them in place of what the page worked out, or none where no stop is longer
    than usual; a line not in it keeps what it had.
    """
    if not lines_json or not dwells:
        return lines_json
    doc = json.loads(lines_json)
    for line in doc.get("service_lines") or []:
        d = dwells.get(str(line.get("id")))
        if d is None:
            continue
        if any(x is not None for x in d):
            line["stop_dwells_s"] = d
        else:
            line.pop("stop_dwells_s", None)
    return json.dumps(doc)
