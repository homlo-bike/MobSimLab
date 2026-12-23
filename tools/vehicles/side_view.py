"""Read body sections and wheels out of a side-view SVG and compare them with ``consist.sections``.

A side view (vehicles/_schematics/README.md) draws each body section as shapes clipped by one
``clipPath`` (or, unclipped, as a ``line-colour`` rect, polygon or path at least 40 % of the
drawing's height), and each wheel as a ``circle`` (with a smaller hub circle on top). Rail
bogies have a frame drawn as a ``rect`` filled ``#3a3a3a`` with a stroke around their wheels.
``<use>`` copies and ``translate``, ``scale`` and unskewed ``matrix`` transforms are followed,
so repeated middle cars count once per copy.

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
# Drawn from the door side, so the front may be at the right edge (README, Direction).
MAY_FACE_RIGHT_MODES = ROAD_MODES | {"tram", "light_rail"}
BOGIE_WHEELBASE_MAX_MM = 3300  # two axles closer than this, without a drawn frame, make one bogie
JACOBS_WHEELBASE_MAX_MM = (
    2500  # an unframed bogie under a joint; wider pairs across a joint are two cars' axles
)
VIEWPORT_SHARE = 0.95  # a clip this wide (of the drawing) frames the whole view
WHEEL_ZONE = 0.6  # wheels are circles centred in the bottom 40 % of the drawing
TOLERANCE_M = 0.15  # how far a drawing may sit from consist.sections (README, Sections)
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


Affine = tuple[float, float, float, float]  # x' = ax * x + bx, y' = ay * y + by
IDENTITY: Affine = (1.0, 0.0, 1.0, 0.0)


def _transform(el: ET.Element) -> Affine:
    """The element's ``transform`` as an axis-aligned affine map; ``ValueError`` on rotation or skew."""
    ax, bx, ay, by = IDENTITY
    for name, args in re.findall(r"(\w+)\(([^)]*)\)", el.get("transform") or ""):
        v = [float(n) for n in _NUM.findall(args)]
        if name == "translate":
            t = (1.0, v[0], 1.0, v[1] if len(v) > 1 else 0.0)
        elif name == "scale":
            t = (v[0], 0.0, v[1] if len(v) > 1 else v[0], 0.0)
        elif name == "matrix" and len(v) == 6 and v[1] == 0 and v[2] == 0:
            t = (v[0], v[4], v[3], v[5])
        else:
            raise ValueError(f"transform {name}() is not supported in a side view")
        ax, bx, ay, by = ax * t[0], ax * t[1] + bx, ay * t[2], ay * t[3] + by
    return ax, bx, ay, by


def _then(outer: Affine, inner: Affine) -> Affine:
    """``inner`` applied first, then ``outer``."""
    return (
        outer[0] * inner[0],
        outer[0] * inner[1] + outer[1],
        outer[2] * inner[2],
        outer[2] * inner[3] + outer[3],
    )


_NUM = re.compile(r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?")
_ARGS = {"M": 2, "L": 2, "T": 2, "H": 1, "V": 1, "C": 6, "S": 4, "Q": 4, "A": 7, "Z": 0}


def _path_points(d: str) -> list[tuple[float, float]]:
    """Every point a path's ``d`` reaches (end and control points), with relative commands resolved."""
    pts_out: list[tuple[float, float]] = []
    x = y = x0 = y0 = 0.0
    for cmd, body in re.findall(r"([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)", d):
        up, rel = cmd.upper(), cmd.islower()
        if up == "Z":
            x, y = x0, y0
            continue
        nums = [float(n) for n in _NUM.findall(body)]
        n = _ARGS[up]
        for k in range(0, len(nums) - n + 1, n):
            a = nums[k : k + n]
            if up == "H":
                x = a[0] + (x if rel else 0)
                pts_out.append((x, y))
                continue
            if up == "V":
                y = a[0] + (y if rel else 0)
                pts_out.append((x, y))
                continue
            pts = [a[5:7]] if up == "A" else [a[m : m + 2] for m in range(0, n, 2)]
            bx, by = x, y
            for px, py in pts:
                pts_out.append((px + (bx if rel else 0), py + (by if rel else 0)))
            x, y = pts[-1][0] + (bx if rel else 0), pts[-1][1] + (by if rel else 0)
            if up == "M" and k == 0:
                x0, y0 = x, y
            if up == "M":
                up = "L"  # further pairs after a moveto are linetos
    return pts_out


def _path_xs(d: str) -> list[float]:
    """Every x a path's ``d`` reaches (end and control points), with relative commands resolved."""
    return [px for px, _ in _path_points(d)]


def _box(el: ET.Element, tag: str) -> tuple[float, float, float, float] | None:
    """A rect's, polygon's or path's bounding box (x0, x1, y0, y1) in its own user space."""
    if tag == "rect":
        x0, y0 = float(el.get("x", 0)), float(el.get("y", 0))
        return x0, x0 + float(el.get("width", 0)), y0, y0 + float(el.get("height", 0))
    if tag in ("polygon", "polyline"):
        nums = [float(v) for v in _NUM.findall(el.get("points", ""))]
        pts = list(zip(nums[0::2], nums[1::2], strict=False))
    elif tag == "path":
        pts = _path_points(el.get("d", ""))
    else:
        return None
    if not pts:
        return None
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return min(xs), max(xs), min(ys), max(ys)


def _x_extent(clip: ET.Element) -> tuple[float, float] | None:
    """The x range a clipPath covers, in the user space of the element it clips."""
    if clip.get("clipPathUnits", "userSpaceOnUse") != "userSpaceOnUse":
        raise ValueError("clipPathUnits other than userSpaceOnUse are not supported in a side view")
    xs: list[float] = []

    def walk(e: ET.Element, m: Affine) -> None:
        m = _then(m, _transform(e))
        tag = e.tag.removeprefix(SVG)
        raw: list[float] = []
        if tag == "path":
            raw = _path_xs(e.get("d", ""))
        elif tag in ("polygon", "polyline"):
            raw = [float(v) for v in _NUM.findall(e.get("points", ""))[0::2]]
        elif tag == "rect":
            left = float(e.get("x", 0))
            raw = [left, left + float(e.get("width", 0))]
        elif tag in ("circle", "ellipse"):
            cx, r = float(e.get("cx", 0)), float(e.get("r", e.get("rx", 0)))
            raw = [cx - r, cx + r]
        xs.extend(m[0] * v + m[1] for v in raw)
        for child in e:
            walk(child, m)

    walk(clip, IDENTITY)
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
    circles: list[tuple[float, float, float]] = []  # x, y, r
    frames: list[tuple[float, float, float, float]] = []  # x from, x to, y from, y to

    width, view_height = (float(v) for v in (root.get("viewBox") or "0 0 0 0").replace(",", " ").split()[2:4])
    bodies: set[tuple[float, float]] = set()  # unclipped body rects

    def walk(el: ET.Element, m: Affine, clipped: bool = False, using: tuple[int, ...] = ()) -> None:
        tag = el.tag.removeprefix(SVG)
        if tag in _SKIP:
            return
        m = _then(m, _transform(el))

        def x(v: float) -> float:
            return m[0] * v + m[1]

        def y(v: float) -> float:
            return m[2] * v + m[3]

        ref = re.search(r"#([^)]+)", el.get("clip-path") or "")
        if ref and ref.group(1) in clips:
            a, b = clips[ref.group(1)]
            sections.add(tuple(sorted((round(x(a)), round(x(b))))))  # type: ignore[arg-type]
            clipped = True
        box = _box(el, tag) if not clipped and "line-colour" in (el.get("class") or "").split() else None
        if box and (box[3] - box[2]) * abs(m[2]) >= 0.4 * view_height:
            bodies.add(tuple(sorted((round(x(box[0])), round(x(box[1]))))))  # type: ignore[arg-type]
        if tag == "circle":
            circles.append(
                (x(float(el.get("cx", 0))), y(float(el.get("cy", 0))), float(el.get("r", 0)) * abs(m[2]))
            )
        elif tag == "rect" and (el.get("fill") or "").lower() == "#3a3a3a" and el.get("stroke"):
            left = float(el.get("x", 0))
            x0, x1 = sorted((x(left), x(left + float(el.get("width", 0)))))
            y0, y1 = sorted((y(float(el.get("y", 0))), y(float(el.get("y", 0)) + float(el.get("height", 0)))))
            frames.append((x0, x1, y0, y1))
        elif tag == "use":
            target = ids.get((el.get("href") or el.get(XLINK_HREF) or "#")[1:])
            if target is not None:
                if id(target) in using:
                    raise ValueError(f"<use> of #{target.get('id')} refers back to itself")
                at = _then(m, (1.0, float(el.get("x", 0)), 1.0, float(el.get("y", 0))))
                walk(target, at, clipped, (*using, id(target)))
            return
        for child in el:
            walk(child, m, clipped, (*using, id(el)))

    walk(root, IDENTITY)
    spans = {sp for sp in sections | bodies if sp[1] - sp[0] > 1500}
    # A clip over the whole drawing frames the view; it is not a body section when others exist.
    whole = {sp for sp in spans if sp[1] - sp[0] >= VIEWPORT_SHARE * width}
    if spans - whole:
        spans -= whole
    body = _merge(sorted(spans))
    # Wheels run along the bottom of the drawing; lamps, logos and roof gear sit higher.
    low = [(cx, cy, r) for cx, cy, r in circles if cy >= WHEEL_ZONE * view_height]
    r_max = max((r for _, _, r in low), default=0)
    wheel_circles = [(cx, cy, r) for cx, cy, r in low if r >= 0.6 * r_max]
    wheels = sorted({round(cx) for cx, _, _ in wheel_circles})
    # A bogie frame is drawn at wheel height; stroked dark boxes higher up are roof or underfloor gear.
    frames = [f for f in frames if any(f[2] <= cy + r and f[3] >= cy - r for _, cy, r in wheel_circles)]
    return SideView(body, wheels if road else _bogies(wheels, [(a, b) for a, b, _, _ in frames], body), width)


def _merge(spans: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Join clip spans that overlap (a cab clip inside a body clip) into one section."""
    out: list[tuple[float, float]] = []
    for a, b in spans:
        if out and a < out[-1][1] - 50:
            out[-1] = (out[-1][0], max(b, out[-1][1]))
        else:
            out.append((a, b))
    return out


def _bogies(
    wheels: list[float], frames: list[tuple[float, float]], body: list[tuple[float, float]] = ()
) -> list[float]:
    """Group rail wheels into bogies (by drawn frame, else in pairs) and return their centres.

    Unframed wheels more than JACOBS_WHEELBASE_MAX_MM apart pair only under the same body
    section, so single axles at the ends of two coupled cars (VAL) stay apart.
    """
    groups: dict[tuple[float, float], list[float]] = {}
    for w in wheels:
        around = [f for f in frames if f[0] <= w <= f[1]]
        if around:
            groups.setdefault(min(around, key=lambda f: f[1] - f[0]), []).append(w)
    # A frame around a single wheel is an axle box, not a bogie frame: pair those wheels instead.
    framed = {w for g in groups.values() if len(g) > 1 for w in g}
    groups = {f: g for f, g in groups.items() if len(g) > 1}
    loose: list[list[float]] = []
    for w in wheels:
        if w in framed:
            continue
        if (
            loose
            and len(loose[-1]) == 1
            and w - loose[-1][0] < BOGIE_WHEELBASE_MAX_MM
            and (
                w - loose[-1][0] < JACOBS_WHEELBASE_MAX_MM
                or not any(loose[-1][0] < b and a < w for (_, b), (a, _) in zip(body, body[1:], strict=False))
            )
        ):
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


def compare(
    sections: list[dict[str, Any]], view: SideView, may_face_right: bool, tol: float = TOLERANCE_M
) -> list[str]:
    """Where ``consist.sections`` and a side view disagree by more than ``tol`` metres.

    Road vehicles and one-sided trams are drawn from the door side, so their front may be at either
    edge (README, Direction). The view is read from the left edge and, if that does not match and
    ``may_face_right`` (see ``MAY_FACE_RIGHT_MODES``), from the right one. Double-sided rail vehicles
    have cab A on the left, so their sections must be listed from there. The problems reported are
    those read from the left edge.
    """
    problems = _compare(sections, view, tol)
    if problems and may_face_right and not _compare(sections, view.turned(), tol):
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
