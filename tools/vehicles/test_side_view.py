"""Tests for reading side views and comparing them with consist.sections."""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import check  # noqa: E402
from side_view import MAY_FACE_RIGHT_MODES, ROAD_MODES, compare, read_side_view  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"'


def svg(tmp_path: Path, width: int, body: str) -> Path:
    path = tmp_path / "view.svg"
    path.write_text(f'<svg {NS} viewBox="0 0 {width} 3500">{body}</svg>', encoding="utf-8")
    return path


def section(cid: str, a: int, b: int) -> str:
    return (
        f'<clipPath id="{cid}"><rect x="{a}" y="0" width="{b - a}" height="3000"/></clipPath>'
        f'<g clip-path="url(#{cid})">'
        f'<rect x="{a}" y="0" width="{b - a}" height="3000" class="line-colour"/></g>'
    )


def wheel(x: float) -> str:
    return f'<circle cx="{x}" cy="3100" r="400"/><circle cx="{x}" cy="3100" r="120"/>'


def bogie(x: float) -> str:
    frame = f'<rect x="{x - 1500}" y="2900" width="3000" height="300" fill="#3a3a3a" stroke="#888"/>'
    return frame + wheel(x - 1000) + wheel(x + 1000)


def sections_of(path: Path) -> list[dict]:
    rec = json.loads(path.read_text(encoding="utf-8"))
    return rec["consist"]["sections"]["value"]


CATALOGUE = [
    p
    for p in sorted((REPO / "vehicles").glob("*/*.json"))
    if p.parent.name not in ("schema",)
    and "schematic" in json.loads(p.read_text())
    and "sections" in json.loads(p.read_text()).get("consist", {})
]


@pytest.mark.parametrize("path", CATALOGUE, ids=lambda p: p.stem)
def test_each_vehicle_matches_its_side_view(path: Path) -> None:
    rec = json.loads(path.read_text(encoding="utf-8"))
    view = read_side_view(REPO / rec["schematic"]["file"], rec["mode"] in ROAD_MODES)
    assert compare(rec["consist"]["sections"]["value"], view, rec["mode"] in MAY_FACE_RIGHT_MODES) == []


def test_two_car_train_with_bogies(tmp_path: Path) -> None:
    view = read_side_view(
        svg(
            tmp_path,
            40500,
            section("a", 0, 20000)
            + section("b", 20500, 40500)
            + bogie(3000)
            + bogie(17000)
            + bogie(23500)
            + bogie(37500),
        ),
        road=False,
    )
    assert view.sections == [(0, 20000), (20500, 40500)]
    assert view.wheels == [3000, 17000, 23500, 37500]
    cars = [
        {"length": 20.0, "wheels": [3.0, 17.0], "joint": "coupler"},
        {"length": 20.0, "wheels": [3.0, 17.0]},
    ]
    assert compare(cars, view, False) == []
    moved = [cars[0], {"length": 20.0, "wheels": [3.0, 16.5]}]
    assert compare(moved, view, False) == [
        "bogie or axle 4 is at 37.500 m from the front in the side view; consist.sections puts it at 37.000 m"
    ]


def test_jacobs_bogie_sits_in_the_joint(tmp_path: Path) -> None:
    view = read_side_view(
        svg(
            tmp_path,
            30400,
            section("a", 0, 15000) + section("b", 15400, 30400) + bogie(3000) + bogie(15200) + bogie(27400),
        ),
        road=False,
    )
    cars = [{"length": 15.0, "wheels": [3.0], "joint": "jacobs"}, {"length": 15.0, "wheels": [12.0]}]
    assert compare(cars, view, False) == []
    assert compare([cars[0] | {"joint": "coupler"}, cars[1]], view, False)  # the shared bogie is missing


def test_use_copies_and_couplers_beyond_the_ends(tmp_path: Path) -> None:
    # A middle car drawn once and copied with <use>; the end bodies stop 300 mm short of the couplers.
    car = f'<g id="car">{section("m", 0, 15000)}{bogie(2500)}{bogie(12500)}</g>'
    body = (
        f"<defs>{car}</defs>"
        + section("a", 300, 15300)
        + bogie(3000)
        + bogie(13000)
        + '<use href="#car" x="15500"/>'
        + '<use xlink:href="#car" x="30700"/>'
        + section("z", 45900, 60900)
        + bogie(48200)
        + bogie(58200)
    )
    view = read_side_view(svg(tmp_path, 61200, body), road=False)
    assert len(view.sections) == 4
    end = {"length": 15.3, "wheels": [3.0, 13.0], "joint": "coupler"}
    mid = {"length": 15.0, "wheels": [2.5, 12.5], "joint": "coupler"}
    assert compare([end, mid, mid, {"length": 15.3, "wheels": [2.3, 12.3]}], view, False) == []


def test_bus_drawn_facing_right_is_read_from_its_front(tmp_path: Path) -> None:
    # Front at the right edge, drawn by mirroring the whole bus.
    bus = section("b", 0, 12000) + wheel(2700) + wheel(8600)
    body = f'<g transform="translate(12000 0) scale(-1 1)">{bus}</g>'
    view = read_side_view(svg(tmp_path, 12000, body), road=True)
    assert view.wheels == [3400, 9300]
    assert compare([{"length": 12.0, "wheels": [2.7, 8.6]}], view, True) == []
    assert compare([{"length": 12.0, "wheels": [2.7, 8.6]}], view, False)  # a train must face left
    assert compare([{"length": 12.0, "wheels": [2.7, 8.0]}], view, True)


def test_unclipped_body_rects_and_matrix_transforms(tmp_path: Path) -> None:
    body = (
        f'<g transform="matrix(-1 0 0 1 10000 0)">{section("p", 0, 10000)}{bogie(2500)}{bogie(7500)}</g>'
        '<rect x="10400" y="0" width="9600" height="3000" class="line-colour"/>'
        '<rect x="12000" y="0" width="6000" height="400" class="line-colour"/>'  # roof box, not a body
        + bogie(10200)
        + bogie(19000)
    )
    view = read_side_view(svg(tmp_path, 20000, body), road=False)
    assert view.sections == [(0, 10000), (10400, 20000)]
    assert view.wheels == [2500, 7500, 10200, 19000]


def test_skewed_transform_is_reported(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="not supported"):
        read_side_view(svg(tmp_path, 1000, '<g transform="rotate(5)"/>'), road=True)


def test_check_reports_sections_that_disagree_with_the_side_view(tmp_path: Path) -> None:
    shutil.copytree(REPO / "vehicles", tmp_path / "vehicles", ignore=shutil.ignore_patterns("_import"))
    path = tmp_path / CATALOGUE[0].relative_to(REPO)
    rec = json.loads(path.read_text(encoding="utf-8"))
    first = rec["consist"]["sections"]["value"][0]
    w = first["wheels"][0]
    first["wheels"][0] = round(
        w + 0.5 if w + 0.5 < first["length"] else w - 0.5, 3
    )  # one bogie or axle moved
    path.write_text(json.dumps(rec), encoding="utf-8")
    problems = check.check(tmp_path)
    assert any(path.name in p and "in the side view" in p for p in problems)


def test_clip_paths_with_relative_and_line_commands(tmp_path: Path) -> None:
    body = (
        '<clipPath id="a"><path d="M0 0 H15000 V3000 H0 Z"/></clipPath>'
        '<g clip-path="url(#a)"><rect width="20000" height="3000" class="line-colour"/></g>'
        '<clipPath id="b"><path d="m15500 0 l15000 0 0 3000 -15000 0z"/></clipPath>'
        '<g clip-path="url(#b)"><rect width="31000" height="3000" class="line-colour"/></g>'
    )
    view = read_side_view(svg(tmp_path, 30500, body), road=False)
    assert view.sections == [(0, 15000), (15500, 30500)]


def test_only_wheel_height_circles_and_frames_count(tmp_path: Path) -> None:
    body = (
        section("a", 0, 20000)
        + bogie(3000)
        + bogie(17000)
        + '<circle cx="500" cy="1500" r="900"/>'  # a logo, higher up and larger than the wheels
        + '<circle cx="19800" cy="2000" r="300"/>'  # a lamp
        + '<rect x="15500" y="200" width="1200" height="400" fill="#3a3a3a" stroke="#888"/>'  # roof box
    )
    view = read_side_view(svg(tmp_path, 20000, body), road=False)
    assert view.wheels == [3000, 17000]


def test_malformed_sections_are_left_to_the_schema(tmp_path: Path) -> None:
    shutil.copytree(REPO / "vehicles", tmp_path / "vehicles", ignore=shutil.ignore_patterns("_import"))
    path = tmp_path / CATALOGUE[0].relative_to(REPO)
    rec = json.loads(path.read_text(encoding="utf-8"))
    del rec["consist"]["sections"]["value"][0]["wheels"]
    path.write_text(json.dumps(rec), encoding="utf-8")
    assert any(path.name in p and "wheels" in p for p in check.check(tmp_path))  # reported, no crash


def test_a_clip_over_the_whole_view_is_not_a_section(tmp_path: Path) -> None:
    body = (
        '<clipPath id="v"><rect x="0" y="0" width="30500" height="3500"/></clipPath>'
        f'<g clip-path="url(#v)">{section("a", 0, 15000)}{section("b", 15500, 30500)}</g>'
    )
    view = read_side_view(svg(tmp_path, 30500, body), road=False)
    assert view.sections == [(0, 15000), (15500, 30500)]


def test_axle_box_frames_still_pair_into_bogies(tmp_path: Path) -> None:
    def boxed(x: float) -> str:
        box = f'<rect x="{x - 230}" y="2900" width="460" height="400" fill="#3a3a3a" stroke="#888"/>'
        return box + wheel(x)

    body = section("a", 0, 20000) + boxed(2000) + boxed(4500) + boxed(15500) + boxed(18000)
    view = read_side_view(svg(tmp_path, 20000, body), road=False)
    assert view.wheels == [3250, 16750]


def test_unclipped_line_colour_polygons_and_paths_are_sections(tmp_path: Path) -> None:
    body = (
        '<polygon points="0,3000 0,600 300,200 14000,200 14000,3000" class="line-colour"/>'
        '<path d="M14500,3000 L14500,200 H29000 V3000 Z" class="line-colour"/>'
        '<polygon points="2000,1000 6000,1000 6000,1400" class="line-colour"/>'  # a stripe, too low
    )
    view = read_side_view(svg(tmp_path, 29000, body), road=False)
    assert view.sections == [(0, 14000), (14500, 29000)]


def test_single_axles_of_two_cars_stay_apart_but_an_unframed_jacobs_pairs(tmp_path: Path) -> None:
    val = (
        section("a", 0, 12900) + section("b", 13200, 26100) + "".join(map(wheel, (1450, 11550, 14590, 24690)))
    )
    assert read_side_view(svg(tmp_path, 26100, val), road=False).wheels == [1450, 11550, 14590, 24690]
    jacobs = (
        section("a", 0, 9300) + section("b", 9800, 19100) + "".join(map(wheel, (2500, 8750, 10350, 16600)))
    )
    assert read_side_view(svg(tmp_path, 19100, jacobs), road=False).wheels == [2500, 9550, 16600]


def test_a_use_that_refers_back_to_itself_is_reported(tmp_path: Path) -> None:
    body = section("a", 0, 12000) + '<g id="loop"><use href="#loop" x="100"/></g>'
    with pytest.raises(ValueError, match="refers back"):
        read_side_view(svg(tmp_path, 12000, body), road=False)
