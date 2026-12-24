"""Vehicle catalogue check (08-vehicles.md §3 rule 5).

Fails if any catalogue file:
- does not validate against ``vehicles/schema/vehicle.schema.json``;
- sits in a folder that does not match its ``mode``, or is not named ``<manufacturer>_<model>.json``;
- repeats another file's ``id`` or ``legacyId``;
- cites a source id that is in no source register;
- lists a supply system that ``assumptions/supply-systems.yaml`` does not define (once it exists);
- has a derived capacity value that does not match its inputs;
- points at a schematic that does not exist or is not named after the catalogue file, or whose SVG breaks
  ``vehicles/_schematics/README.md`` (size, allowed elements, ids, line-colour shapes, viewBox), or
  whose references are only Wikipedia or Wikimedia pages;
- lists ``consist.sections`` that do not add up to its length, put a wheel outside its section,
  miss a joint between sections, or do not match its side view (section count, section lengths and
  bogie or axle positions, within 0.15 m);
- is in the catalogue (not ``_drafts/``) with a core field missing or assumed (ADR-0026; standing
  places, and a bus's top speed, may be assumed with a range and rationale).

Also checks that every source register entry has the shared shape.

Usage:
    python tools/vehicles/check.py [--root .]
Exit code 0 if all pass, 1 otherwise (problems printed).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET  # noqa: S405 (only parses the repository's own SVG files)
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import yaml
from jsonschema import Draft202012Validator

sys.path.insert(0, str(Path(__file__).parent))
from catalogue import MODE_FOLDERS, core_gaps  # noqa: E402
from side_view import MAY_FACE_RIGHT_MODES, ROAD_MODES, compare, read_side_view  # noqa: E402

SUPPLY_SYSTEMS = "assumptions/supply-systems.yaml"
# sources.yaml is rewritten by convert.py; hand-written vehicles (ferries, cable cars) keep theirs in
# hand-written.yaml.
REGISTERS = (
    "vehicles/_sources/sources.yaml",
    "vehicles/_sources/hand-written.yaml",
    "assumptions/sources.yaml",
)
SOURCE_KEYS = {"id", "title", "publisher", "url", "licence", "access", "retrieved", "checked_via"}
FILE_NAME = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*_[a-z0-9]+(-[a-z0-9]+)*\.json$")

SVG_NS = "{http://www.w3.org/2000/svg}"
SVG_MAX_BYTES = 60_000
SVG_ELEMENTS = {
    "svg",
    "title",
    "g",
    "path",
    "rect",
    "circle",
    "ellipse",
    "line",
    "polyline",
    "polygon",
    "defs",
    "clipPath",
    "use",
}
# Heights the README tells drawers to use when the vehicle has none, by mode.
DEFAULT_HEIGHT_MM = {
    "bus": 3400,
    "trolleybus": 3400,
    "brt": 3400,
    "intercity_bus": 3700,
    "tram": 3600,
    "light_rail": 3600,
    "metro": 3700,
}


def check_svg(svg: Path, rec: dict[str, Any]) -> list[str]:
    """Problems with a side-view SVG against vehicles/_schematics/README.md."""
    out: list[str] = []
    raw = svg.read_bytes()
    if len(raw) > SVG_MAX_BYTES:
        out.append(f"schematic is {len(raw)} bytes (at most {SVG_MAX_BYTES})")
    try:
        root = ET.fromstring(raw)  # noqa: S314 (a repository file, under 60 KB, checked before review)
    except ET.ParseError as e:
        return out + [f"schematic is not well-formed XML: {e}"]
    if root.tag != f"{SVG_NS}svg":
        return out + ["schematic root is not an SVG element in the SVG namespace"]
    if not any("line-colour" in (el.get("class") or "").split() for el in root.iter()):
        out.append('schematic has no class="line-colour" shape for the line colour')
    for el in root.iter():
        name = el.tag.removeprefix(SVG_NS)
        if el.get("id") and not el.get("id", "").startswith(f"{svg.stem}-"):
            out.append(f"schematic id {el.get('id')} does not start with {svg.stem}-")
        if name not in SVG_ELEMENTS:
            out.append(f"schematic uses <{name}>, which is not allowed")
        for attr, value in el.attrib.items():
            key = attr.rsplit("}", 1)[-1]
            if key.startswith("on") or key == "style":
                out.append(f"schematic <{name}> has a {key} attribute, which is not allowed")
            if key == "href" and not value.startswith("#"):
                out.append(f"schematic <{name}> links to {value}; only #ids in the same file are allowed")
    box = root.get("viewBox", "").replace(",", " ").split()
    try:
        x, y, w, h = (float(v) for v in box)
    except ValueError:
        return out + ["schematic has no viewBox of four numbers"]
    try:
        length = float(rec["length"]["value"]) * 1000
        height = (
            float(rec["height"]["value"]) * 1000
            if rec.get("height")
            else DEFAULT_HEIGHT_MM.get(rec.get("mode", ""), 4000)
        )
    except (KeyError, TypeError, ValueError):
        return out + ["schematic viewBox not checked: the vehicle has no valid length or height"]
    if (x, y) != (0, 0) or abs(w - length) > 1 or abs(h - height) > 1:
        out.append(
            f"schematic viewBox is {root.get('viewBox')}; expected 0 0 {length:.0f} {height:.0f} "
            "(length and height in mm)"
        )
    return out


def load_sources(root: Path) -> tuple[set[str], list[str]]:
    """Load all source registers under ``root``; return (ids, problems)."""
    ids: set[str] = set()
    problems: list[str] = []
    for rel in REGISTERS:
        path = root / rel
        if not path.exists():
            continue
        for entry in yaml.safe_load(path.read_text(encoding="utf-8")) or []:
            missing = SOURCE_KEYS - entry.keys()
            if missing:
                problems.append(f"{rel}: {entry.get('id')}: missing {sorted(missing)}")
            if entry.get("id") in ids and rel != REGISTERS[-1]:
                problems.append(f"{rel}: duplicate id {entry['id']}")
            ids.add(entry.get("id"))
    return ids, problems


def load_supply_systems(root: Path) -> set[str] | None:
    """Return the supply-system ids defined in the assumption library, or None if it has none yet."""
    path = root / SUPPLY_SYSTEMS
    if not path.exists():
        return None
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or []
    if isinstance(data, dict):
        data = data.get("systems", data)
    if isinstance(data, dict):
        return set(data)
    return {e["id"] for e in data if isinstance(e, dict) and "id" in e}


def quantities(rec: Any, path: str = "") -> Iterator[tuple[str, dict[str, Any]]]:
    """Yield (path, record) for every object in ``rec`` that carries a ``sources`` list."""
    if isinstance(rec, dict):
        if isinstance(rec.get("sources"), list):
            yield path, rec
        for k, v in rec.items():
            if k != "sources":
                yield from quantities(v, f"{path}.{k}" if path else k)
    elif isinstance(rec, list):
        for i, v in enumerate(rec):
            yield from quantities(v, f"{path}[{i}]")


def check_derived(rec: dict[str, Any]) -> list[str]:
    """Check documented capacity derivations against their inputs."""
    problems = []
    seats, total, standing = rec.get("seats"), rec.get("totalCapacityQuoted"), rec.get("standingQuoted")
    if standing and standing["basis"] == "documented" and seats and total:
        if standing["value"] != total["value"] - seats["value"]:
            problems.append("standingQuoted is not totalCapacityQuoted − seats")
    area, density = rec.get("standingArea"), rec.get("standingDensityQuoted")
    if area and standing:
        used = density["value"] if density else 4.0
        if abs(area["value"] - standing["value"] / used) > 0.06:
            problems.append(f"standingArea {area['value']} ≠ {standing['value']} / {used}")
    return problems


SECTION_GAP_MAX_M = 1.5  # bellows or coupler gap allowed per joint (vehicles/_schematics/README.md, Sections)


def _well_formed(sections: Any) -> bool:
    """Whether consist.sections is a non-empty list of sections with a numeric length and wheels."""
    return (
        isinstance(sections, list)
        and bool(sections)
        and all(
            isinstance(sec, dict)
            and isinstance(sec.get("length"), (int, float))
            and isinstance(sec.get("wheels"), list)
            and all(isinstance(w, (int, float)) for w in sec["wheels"])
            for sec in sections
        )
    )


def check_sections(rec: dict[str, Any]) -> list[str]:
    """Check consist.sections against the vehicle's length and its own joints."""
    sections = ((rec.get("consist") or {}).get("sections") or {}).get("value")
    if not _well_formed(sections):
        return []  # the schema check reports a malformed list
    out = []
    for i, sec in enumerate(sections):
        out += [
            f"consist.sections[{i}]: wheel at {w} m is outside the {sec['length']} m section"
            for w in sec["wheels"]
            if w > sec["length"]
        ]
        last = i == len(sections) - 1
        if last and "joint" in sec:
            out.append(f"consist.sections[{i}]: the last section has a joint")
        if not last and "joint" not in sec:
            out.append(f"consist.sections[{i}]: no joint to the next section")
    try:
        length = rec["length"]["value"]
    except (KeyError, TypeError):
        return out
    spare = length - sum(sec["length"] for sec in sections)
    joints = len(sections) - 1
    if spare < -0.05 or spare > SECTION_GAP_MAX_M * joints + 0.05:
        out.append(
            f"consist.sections add up to {length - spare:.2f} m; the vehicle is {length} m long "
            f"(joints may take up to {SECTION_GAP_MAX_M} m each)"
        )
    return out


def check_sections_match_view(svg: Path, rec: dict[str, Any]) -> list[str]:
    """Compare consist.sections with the sections and wheels drawn in the side view."""
    sections = ((rec.get("consist") or {}).get("sections") or {}).get("value")
    if not _well_formed(sections):
        return []  # check_sections and the schema report a malformed list
    try:
        view = read_side_view(svg, rec.get("mode") in ROAD_MODES)
    except ValueError as e:
        return [f"side view not compared with consist.sections: {e}"]
    return [
        f"consist.sections: {p}" for p in compare(sections, view, rec.get("mode") in MAY_FACE_RIGHT_MODES)
    ]


def check(root: Path) -> list[str]:
    """Run every check on the catalogue under ``root``; return the problems found."""
    schema = json.loads((root / "vehicles/schema/vehicle.schema.json").read_text(encoding="utf-8"))
    validator = Draft202012Validator(schema)
    source_ids, problems = load_sources(root)
    supply_ids = load_supply_systems(root)
    folder_mode = {v: k for k, v in MODE_FOLDERS.items()}
    seen: dict[str, str] = {}
    for base, draft in ((root / "vehicles", False), (root / "vehicles/_drafts", True)):
        for path in sorted(base.glob("*/*.json")):
            if path.parent.name not in folder_mode:
                continue
            rel = path.relative_to(root).as_posix()
            rec = json.loads(path.read_text(encoding="utf-8"))
            out = [f"{e.json_path}: {e.message}" for e in validator.iter_errors(rec)]
            if rec.get("mode") != folder_mode[path.parent.name]:
                out.append(f"mode {rec.get('mode')!r} does not match folder {path.parent.name}/")
            if not FILE_NAME.match(path.name):
                out.append("file name is not <manufacturer>_<model>.json")
            for key in ("id", "legacyId"):
                if key in rec:
                    other = seen.setdefault(f"{key}:{rec[key]}", rel)
                    if other != rel:
                        out.append(f"{key} {rec[key]} also used by {other}")
            for qpath, q in quantities(rec):
                out += [f"{qpath}: unknown source {s}" for s in q["sources"] if s not in source_ids]
            if supply_ids is not None and "supplySystems" in rec:
                out += [
                    f"supplySystems: {s} is not in {SUPPLY_SYSTEMS}"
                    for s in rec["supplySystems"]["value"]
                    if s not in supply_ids
                ]
            out += check_derived(rec)
            section_problems = check_sections(rec)
            out += section_problems
            if "schematic" in rec:
                svg = rec["schematic"]["file"]
                if not (root / svg).is_file():
                    out.append(f"schematic {svg} does not exist")
                elif Path(svg).stem != path.stem:
                    out.append(f"schematic {svg} is not named {path.stem}.svg")
                else:
                    svg_problems = check_svg(root / svg, rec)
                    out += svg_problems
                    if not svg_problems and not section_problems:
                        out += check_sections_match_view(root / svg, rec)
                if not any(not _wiki(u) for u in rec["schematic"].get("references", [])):
                    out.append(
                        "schematic references are only Wikipedia or Wikimedia; add the drawings, data "
                        "sheets or other sources found (vehicles/_schematics/README.md, Research first)"
                    )
            gaps = core_gaps(rec)
            if draft and "draftReason" not in rec:
                out.append("draft without draftReason")
            if not draft and gaps:
                out.append(f"core fields not sourced: {', '.join(gaps)} (move to vehicles/_drafts/)")
            problems += [f"{rel}: {p}" for p in out]
    return problems


def _wiki(url: str) -> bool:
    host = urlparse(url).hostname or ""
    wikis = ("wikipedia.org", "wikimedia.org", "wikidata.org")
    return any(host == d or host.endswith("." + d) for d in wikis)


def main(argv: list[str] | None = None) -> int:
    """Check the catalogue and print problems; return the exit code."""
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", type=Path, default=Path("."))
    args = ap.parse_args(argv)
    problems = check(args.root)
    for p in problems:
        print(p)
    n = sum(1 for p in (args.root / "vehicles").glob("*/*.json") if p.parent.name in MODE_FOLDERS.values())
    print(f"{len(problems)} problems in {n} catalogue files" if problems else f"OK: {n} catalogue files")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
