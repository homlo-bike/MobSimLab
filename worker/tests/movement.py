"""Movement checks for a road run's replay, as the map plays it (apps/web/src/features/road-sim/replay.ts).

The same checks as the web app's movement checks (apps/web/test/movement/movementChecks.ts), for what the
road simulation hands the map:

- **Off the street**: a vehicle shown away from every street, between frames too (the map moves a vehicle in a
  straight line from one frame to the next, so one that cuts a corner counts).
- **Teleporting**: a vehicle that moves further between two frames than its speed allows.
- **Too fast**: a speed shown above the fastest a vehicle may go.
- **Collisions**: two moving vehicles shown at the same place.

Each check returns its problems as short texts (vehicle, time, what was wrong), so a failing test says where
to look.
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Sequence
from typing import Any

LonLat = tuple[float, float]
M_PER_DEG = 111_320.0


def metres(a: LonLat, b: LonLat) -> float:
    """Distance between two points, m (equirectangular, as the app's own)."""
    x = (b[0] - a[0]) * math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot(x, b[1] - a[1]) * M_PER_DEG


def _to_segment(p: LonLat, a: LonLat, b: LonLat) -> float:
    """Distance from a point to a segment, m."""
    c = math.cos(math.radians(p[1]))
    px, py = p[0] * c * M_PER_DEG, p[1] * M_PER_DEG
    ax, ay = a[0] * c * M_PER_DEG, a[1] * M_PER_DEG
    bx, by = b[0] * c * M_PER_DEG, b[1] * M_PER_DEG
    dx, dy = bx - ax, by - ay
    n = dx * dx + dy * dy
    k = 0.0 if n == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / n))
    return math.hypot(px - (ax + dx * k), py - (ay + dy * k))


def distance_to_paths(p: LonLat, paths: Sequence[Sequence[LonLat]]) -> float:
    """Distance from a point to the nearest of the paths (polylines), m."""
    return min(
        (_to_segment(p, line[i - 1], line[i]) for line in paths for i in range(1, len(line))),
        default=math.inf,
    )


def _frames(v: dict[str, Any]) -> list[tuple[LonLat, float]]:
    """A vehicle's samples as (position, speed km/h), from its first frame."""
    s = v["s"]
    return [((s[i] / 1e5, s[i + 1] / 1e5), float(s[i + 3])) for i in range(0, len(s) - 4, 5)]


def _hhmm(t: float) -> str:
    return f"{int(t // 3600):02d}:{int(t % 3600 // 60):02d}:{int(t % 60):02d}"


def _shown(replay: dict[str, Any], substeps: int) -> Iterable[tuple[str, float, LonLat, float]]:
    """Each vehicle where the map shows it: (id, time, position, speed), between frames too."""
    for v in replay["vehicles"]:
        if v["f0"] < 0:
            continue
        fs = _frames(v)
        for k in range(len(fs)):
            t0 = replay["begin"] + (v["f0"] + k) * replay["frame_s"]
            (a, va) = fs[k]
            (b, vb) = fs[min(k + 1, len(fs) - 1)]
            steps = substeps if k + 1 < len(fs) else 1
            for j in range(steps):
                w = j / steps
                at = (a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w)
                yield v["id"], t0 + w * replay["frame_s"], at, va + (vb - va) * w


def off_path(
    replay: dict[str, Any], paths: Sequence[Sequence[LonLat]], within_m: float, substeps: int = 4
) -> list[str]:
    """The first place each vehicle is shown further than ``within_m`` from every path."""
    out: dict[str, str] = {}
    for vid, t, at, _ in _shown(replay, substeps):
        if vid in out:
            continue
        d = distance_to_paths(at, paths)
        if d > within_m:
            out[vid] = f"off the street: {vid} at {_hhmm(t)} is {d:.1f} m from it at {at[0]:.5f}, {at[1]:.5f}"
    return list(out.values())


def jumps_and_speeds(replay: dict[str, Any], max_kmh: float, slack_m: float = 15.0) -> list[str]:
    """Vehicles that jump between two frames, or are shown faster than ``max_kmh``: the first of each."""
    out: list[str] = []
    dt = replay["frame_s"]
    for v in replay["vehicles"]:
        if v["f0"] < 0:
            continue
        fs = _frames(v)
        jumped = fast = False
        for k, (at, kmh) in enumerate(fs):
            t = replay["begin"] + (v["f0"] + k) * dt
            if not fast and kmh > max_kmh * 1.02 + 1:
                fast = True
                out.append(f"too fast: {v['id']} at {_hhmm(t)} shows {kmh} km/h, {max_kmh} km/h at most")
            if k == 0 or jumped:
                continue
            (prev, pkmh) = fs[k - 1]
            d = metres(prev, at)
            allowed = max(kmh, pkmh) / 3.6 * dt * 1.2 + slack_m
            if d > allowed:
                jumped = True
                out.append(
                    f"teleport: {v['id']} at {_hhmm(t)} moved {d:.0f} m in {dt} s at {pkmh} → {kmh} km/h"
                    f" (at most {allowed:.0f} m)"
                )
            if not fast and d / dt * 3.6 > max_kmh * 1.1 + slack_m / dt * 3.6:
                fast = True
                out.append(f"too fast: {v['id']} at {_hhmm(t)} covered {d:.0f} m in {dt} s")
    return out


def collisions(replay: dict[str, Any], within_m: float = 2.0) -> list[str]:
    """Two vehicles shown closer than ``within_m`` at a frame while at least one of them moves."""
    out: list[str] = []
    seen: set[tuple[str, str]] = set()
    by_frame: dict[int, list[tuple[str, LonLat, float]]] = {}
    for v in replay["vehicles"]:
        if v["f0"] < 0:
            continue
        for k, (at, kmh) in enumerate(_frames(v)):
            by_frame.setdefault(v["f0"] + k, []).append((v["id"], at, kmh))
    for f, shown in sorted(by_frame.items()):
        for i, (a, pa, va) in enumerate(shown):
            for b, pb, vb in shown[i + 1 :]:
                pair = (min(a, b), max(a, b))
                if pair in seen or (va <= 0 and vb <= 0):
                    continue
                d = metres(pa, pb)
                if d < within_m:
                    seen.add(pair)
                    t = replay["begin"] + f * replay["frame_s"]
                    out.append(
                        f"collision: {a} and {b} at {_hhmm(t)} are {d:.1f} m apart,"
                        f" moving at {va} and {vb} km/h"
                    )
    return out
