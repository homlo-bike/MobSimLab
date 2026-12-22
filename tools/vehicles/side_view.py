"""Read body sections and wheels out of a side-view SVG and compare them with ``consist.sections``.

A side view (vehicles/_schematics/README.md) draws each body section as shapes clipped by one
``clipPath`` (or, unclipped, as a ``line-colour`` rect at least 40 % of the drawing's height), and
each wheel as a ``circle`` (with a smaller hub circle on top). Rail bogies have a frame drawn as a
``rect`` filled ``#3a3a3a`` with a stroke around their wheels. ``<use>`` copies and ``translate``,
``scale`` and unskewed ``matrix`` transforms are followed, so repeated middle cars count once per copy.

Only x matters here: 1 SVG unit is 1 mm along the vehicle, from the front (x = 0).
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET  # noqa: S405 (only parses the repository's own SVG files)
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

SVG = "{http://www.w3.org/2000/svg}"
XLINK_HREF = "{http://www.w3.org/1999/xlink}href"
ROAD_MODES = {"bus", "brt", "trolleybus", "intercity_bus"}
BOGIE_WHEELBASE_MAX_MM = 3300  # two axles closer than this, without a drawn frame, make one bogie
TOLERANCE_M = 0.15  # how far a drawing may sit from consist.sections (README, Sections)
_PAIR = re.compile(r"(-?\d+(?:\.\d+)?(?:e-?\d+)?)[ ,]+(-?\d+(?:\.\d+)?(?:e-?\d+)?)")
_SKIP = {"defs", "clipPath", "symbol", "title", "mask", "pattern"}


@dataclass
class SideView:
    """What a side view shows along the vehicle, in mm from the front."""

    sections: list[tuple[float, float]] = field(default_factory=list)
    """Start and end of each body section, front to back."""
    wheels: list[float] = field(default_factory=list)
    """Each bogie centre (rail) or axle (road), front to back."""
    length: float = 0.0
    """The drawing's width (its viewBox), which is the vehicle's length."""

    def turned(self) -> SideView:
        """The same view read from the other end, for a vehicle drawn facing right."""
        return SideView(
            sorted((self.length - b, self.length - a) for a, b in self.sections),
            sorted(self.length - w for w in self.wheels),
            self.length,
        )


def _x_transform(el: ET.Element) -> tuple[float, float]:
    """The element's transform along x, as (a, b) for x' = a * x + b."""
    a, b = 1.0, 0.0
    for name, args in re.findall(r"(\w+)\(([^)]*)\)", el.get("transform") or ""):
        v = [float(x) for x in re.split(r"[ ,]+", args.strip())]
        if name == "translate":
            ta, tb = 1.0, v[0]
        elif name == "scale":
            ta, tb = v[0], 0.0
        elif name == "matrix" and len(v) == 6 and v[2] == 0:
            ta, tb = v[0], v[4]
        else:
            raise ValueError(f"transform {name}() is not supported in a side view")
        a, b = a * ta, a * tb + b
    return a, b


def _x_extent(clip: ET.Element) -> tuple[float, float] | None:
    xs: list[float] = []
    for e in clip.iter():
        tag = e.tag.removeprefix(SVG)
        if tag == "path":
            xs += [float(x) for x, _ in _PAIR.findall(e.get("d", ""))]
        elif tag == "polygon":
            xs += [float(x) for x, _ in _PAIR.findall(e.get("points", ""))]
        elif tag == "rect":
            x = float(e.get("x", 0))
            xs += [x, x + float(e.get("width", 0))]
    return (min(xs), max(xs)) if xs else None


def read_side_view(svg: Path, road: bool) -> SideView:
    """Read the body sections and wheels of the side view ``svg``.

    ``road`` says the vehicle runs on axles (each wheel is one), not bogies (wheels in one frame, or two
    within 3.3 m, are one bogie, at their middle). Raises ``ValueError`` on a rotate or skew transform.
    """
    root = ET.parse(svg).getroot()  # noqa: S314 (a repository file, size-checked by check.py)
    ids = {e.get("id"): e for e in root.iter() if e.get("id")}
    clips = {
        cid: ext for cid, e in ids.items() if e.tag == f"{SVG}clipPath" and (ext := _x_extent(e)) is not None
    }
    sections: set[tuple[float, float]] = set()
    circles: list[tuple[float, float]] = []  # x, r
    frames: list[tuple[float, float]] = []

    view_height = float((root.get("viewBox") or "0 0 0 0").replace(",", " ").split()[3])
    bodies: set[tuple[float, float]] = set()  # unclipped body rects

    def walk(el: ET.Element, m: tuple[float, float], clipped: bool = False) -> None:
        tag = el.tag.removeprefix(SVG)
        if tag in _SKIP:
            return
        ta, tb = _x_transform(el)
        m = (m[0] * ta, m[0] * tb + m[1])

        def x(v: float) -> float:
            return m[0] * v + m[1]

        ref = re.search(r"#([^)]+)", el.get("clip-path") or "")
        if ref and ref.group(1) in clips:
            a, b = clips[ref.group(1)]
            sections.add(tuple(sorted((round(x(a)), round(x(b))))))  # type: ignore[arg-type]
            clipped = True
        if (
            tag == "rect"
            and not clipped
            and "line-colour" in (el.get("class") or "").split()
            and float(el.get("height", 0)) >= 0.4 * view_height
        ):
            left = float(el.get("x", 0))
            bodies.add(tuple(sorted((round(x(left)), round(x(left + float(el.get("width", 0))))))))  # type: ignore[arg-type]
        if tag == "circle":
            circles.append((x(float(el.get("cx", 0))), float(el.get("r", 0))))
        elif tag == "rect" and (el.get("fill") or "").lower() == "#3a3a3a" and el.get("stroke"):
            left = float(el.get("x", 0))
            frames.append(tuple(sorted((x(left), x(left + float(el.get("width", 0)))))))  # type: ignore[arg-type]
        elif tag == "use":
            target = ids.get((el.get("href") or el.get(XLINK_HREF) or "#")[1:])
            if target is not None:
                walk(target, (m[0], x(float(el.get("x", 0)))), clipped)
            return
        for child in el:
            walk(child, m, clipped)

    walk(root, (1.0, 0.0))
    body = _merge(sorted(s for s in sections | bodies if s[1] - s[0] > 1500))
    r_max = max((r for _, r in circles), default=0)
    wheels = sorted({round(cx) for cx, r in circles if r >= 0.6 * r_max})
    width = float((root.get("viewBox") or "0 0 0 0").replace(",", " ").split()[2])
    return SideView(body, wheels if road else _bogies(wheels, frames), width)


def _merge(spans: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Join clip spans that overlap (a cab clip inside a body clip) into one section."""
    out: list[tuple[float, float]] = []
    for a, b in spans:
        if out and a < out[-1][1] - 50:
            out[-1] = (out[-1][0], max(b, out[-1][1]))
        else:
            out.append((a, b))
    return out


def _bogies(wheels: list[float], frames: list[tuple[float, float]]) -> list[float]:
    """Group rail wheels into bogies (by drawn frame, else in pairs) and return their centres."""
    groups: dict[tuple[float, float], list[float]] = {}
    loose: list[list[float]] = []
    for w in wheels:
        around = [f for f in frames if f[0] <= w <= f[1]]
        if around:
            groups.setdefault(min(around, key=lambda f: f[1] - f[0]), []).append(w)
        elif loose and len(loose[-1]) == 1 and w - loose[-1][0] < BOGIE_WHEELBASE_MAX_MM:
            loose[-1].append(w)
        else:
            loose.append([w])
    return sorted(sum(g) / len(g) for g in [*groups.values(), *loose])


def layout(
    sections: list[dict[str, Any]], gaps: list[float]
) -> tuple[list[tuple[float, float]], list[float]]:
    """Place ``consist.sections`` along the vehicle with the given joint gaps (m).

    Returns each section's start and end and every wheel, own or Jacobs (centred in its joint), in m.
    """
    spans: list[tuple[float, float]] = []
    wheels: list[float] = []
    at = 0.0
    for i, sec in enumerate(sections):
        spans.append((at, at + sec["length"]))
        wheels += [at + w for w in sec["wheels"]]
        at += sec["length"]
        if i < len(gaps):
            if sec.get("joint") == "jacobs":
                wheels.append(at + gaps[i] / 2)
            at += gaps[i]
    return spans, sorted(wheels)


def compare(sections: list[dict[str, Any]], view: SideView, tol: float = TOLERANCE_M) -> list[str]:
    """Where ``consist.sections`` and a side view disagree by more than ``tol`` metres.

    Road vehicles and one-sided trams are drawn from the door side, so their front may be at either
    edge (README, Direction); the view is read from the left edge and, if that does not match, from the
    right one. The problems reported are those read from the left edge.
    """
    problems = _compare(sections, view, tol)
    if problems and not _compare(sections, view.turned(), tol):
        return []
    return problems


def _compare(sections: list[dict[str, Any]], view: SideView, tol: float) -> list[str]:
    """Compare reading the view from its left edge.

    Checks the number of sections, each section's length, and every bogie or axle position. The joint
    gaps are taken from the drawing, so a different bellows width does not shift every later section.
    """
    if len(sections) != len(view.sections):
        return [
            f"the side view has {len(view.sections)} body sections; consist.sections lists {len(sections)}"
        ]
    drawn = [(a / 1000, b / 1000) for a, b in view.sections]
    # Couplers or buffers drawn beyond the end bodies belong to the end sections (README, Sections).
    drawn[0] = (0.0, drawn[0][1])
    drawn[-1] = (drawn[-1][0], view.length / 1000)
    gaps = [drawn[i + 1][0] - drawn[i][1] for i in range(len(drawn) - 1)]
    out = []
    for i, (sec, (a, b)) in enumerate(zip(sections, drawn, strict=True)):
        if abs(sec["length"] - (b - a)) > tol:
            out.append(
                f"section {i + 1} is {b - a:.3f} m long in the side view; "
                f"consist.sections says {sec['length']}"
            )
    _, wheels = layout(sections, gaps)
    seen = [w / 1000 for w in view.wheels]
    if len(wheels) != len(seen):
        return [*out, f"the side view has {len(seen)} bogies or axles; consist.sections places {len(wheels)}"]
    out += [
        f"bogie or axle {n + 1} is at {s:.3f} m from the front in the side view; "
        f"consist.sections puts it at {w:.3f} m"
        for n, (w, s) in enumerate(zip(wheels, seen, strict=True))
        if abs(w - s) > tol
    ]
    return out
