"""Tests for the vehicle catalogue conversion and check."""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import check  # noqa: E402
import convert  # noqa: E402
from catalogue import core_gaps  # noqa: E402

REPO = Path(__file__).resolve().parents[2]


@pytest.fixture()
def repo(tmp_path: Path) -> Path:
    """A copy of the catalogue, schema and source register to tamper with."""
    shutil.copytree(REPO / "vehicles", tmp_path / "vehicles", ignore=shutil.ignore_patterns("_import"))
    return tmp_path


def first(root: Path) -> Path:
    return sorted((root / "vehicles/tram").glob("*.json"))[0]


def edit(path: Path, fn) -> None:
    rec = json.loads(path.read_text(encoding="utf-8"))
    fn(rec)
    path.write_text(json.dumps(rec), encoding="utf-8")


def test_catalogue_passes() -> None:
    assert check.check(REPO) == []


def test_unknown_source_fails(repo: Path) -> None:
    edit(first(repo), lambda r: r["length"]["sources"].append("no-such-source"))
    assert any("unknown source no-such-source" in p for p in check.check(repo))


def test_assumed_core_field_fails(repo: Path) -> None:
    def assume(r):
        r["width"].update(assumed=True, basis="educated-guess", rationale="x", low=2.2, central=2.3, high=2.4)

    edit(first(repo), assume)
    assert any("core fields not sourced: width" in p for p in check.check(repo))


def test_estimated_standing_with_range_passes(repo: Path) -> None:
    def estimate(r):
        r["standingQuoted"].update(
            assumed=True, basis="educated-guess", rationale="x", low=10, central=20, high=30
        )

    edit(first(repo), estimate)
    assert not any("core fields not sourced" in p for p in check.check(repo))


def test_estimated_standing_without_range_fails(repo: Path) -> None:
    def estimate(r):
        r["standingQuoted"].update(assumed=True, basis="educated-guess", rationale="x")
        for k in ("low", "central", "high"):
            r["standingQuoted"].pop(k, None)

    edit(first(repo), estimate)
    assert any("core fields not sourced: standingQuoted" in p for p in check.check(repo))


def estimate_top_speed(r) -> None:
    r["topSpeed"].update(assumed=True, basis="educated-guess", rationale="x", low=70, central=80, high=95)


def test_estimated_top_speed_passes_for_a_bus(repo: Path) -> None:
    edit(sorted((repo / "vehicles/bus").glob("*.json"))[0], estimate_top_speed)
    assert not any("core fields not sourced" in p for p in check.check(repo))


def test_estimated_top_speed_fails_for_a_tram(repo: Path) -> None:
    edit(first(repo), estimate_top_speed)
    assert any("core fields not sourced: topSpeed" in p for p in check.check(repo))


def test_wrong_folder_fails(repo: Path) -> None:
    edit(first(repo), lambda r: r.update(mode="metro"))
    assert any("does not match folder" in p for p in check.check(repo))


def test_bad_derived_standing_fails(repo: Path) -> None:
    f = repo / "vehicles/tram/siemens_avenio-munich-4-car.json"
    edit(f, lambda r: r["standingArea"].update(value=99.0))
    assert any("standingArea" in p for p in check.check(repo))


def test_cited_value_without_source_fails_schema(repo: Path) -> None:
    edit(first(repo), lambda r: r["length"].update(sources=[]))
    assert check.check(repo)


def test_uuid7_is_stable_and_versioned() -> None:
    a, b = convert.uuid7_for("x"), convert.uuid7_for("x")
    assert a == b and a[14] == "7" and a[19] in "89ab"


def test_supply_systems() -> None:
    assert convert.supply_systems({"supply": "overhead_wire", "supplySystems": ["dc_600"]}, "trolleybus") == [
        "trolley-600v-dc"
    ]
    assert convert.supply_systems({"supply": "third_rail", "supplySystems": ["dc_750"]}, "metro") == [
        "third-rail-750v-dc"
    ]


def test_standing_area_assumed_when_no_density() -> None:
    rec = {
        "seats": convert.quantity(40, "count", "cited", ["s"], None),
        "totalCapacityQuoted": convert.quantity(200, "count", "cited", ["s"], None),
    }
    convert.derive_capacity(rec)
    assert rec["standingQuoted"]["value"] == 160
    area = rec["standingArea"]
    assert area["assumed"] and area["central"] == 40.0 and area["low"] < area["central"] < area["high"]


def test_conversion_is_reproducible(tmp_path: Path) -> None:
    out = tmp_path / "vehicles"
    shutil.copytree(REPO / "vehicles/schema", out / "schema")
    convert.main(
        [
            "--import-dir",
            *[str(d) for d in sorted((REPO / "vehicles/_import").glob("20*/"))],
            "--additions",
            str(REPO / "vehicles/_import/additions.yaml"),
            "--out",
            str(out),
        ]
    )
    for f in out.rglob("*.json"):
        if "schema" in f.parts:
            continue
        rel = f.relative_to(out)
        assert f.read_text(encoding="utf-8") == (REPO / "vehicles" / rel).read_text(encoding="utf-8"), rel


def test_supply_system_ids_checked_against_library(repo: Path) -> None:
    (repo / "assumptions").mkdir()
    (repo / "assumptions/supply-systems.yaml").write_text("- id: ocl-750v-dc\n", encoding="utf-8")
    problems = check.check(repo)
    assert any("trolley-600v-dc is not in" in p for p in problems)
    assert not any("ocl-750v-dc is not in" in p for p in problems)


def test_assumed_seats_make_standing_assumed() -> None:
    seats = convert.quantity(50, "count", "educated-guess", ["s"], "guess")
    seats.update(low=40, central=50, high=60)
    rec = {"seats": seats, "totalCapacityQuoted": convert.quantity(200, "count", "cited", ["s"], None)}
    convert.derive_capacity(rec)
    standing = rec["standingQuoted"]
    assert standing["assumed"] and (standing["low"], standing["high"]) == (140, 160)


def test_addition_can_remove_an_imported_field() -> None:
    rec = {"totalCapacityQuoted": {"value": 100}, "consist": {"cars": {"value": 2}}}
    adds = [{"field": "totalCapacityQuoted", "remove": True}, {"field": "consist.cars", "remove": True}]
    convert.apply_additions(rec, adds, convert.Register())
    assert rec == {"consist": {}}


def test_addition_adds_cost_records_with_their_source() -> None:
    rec: dict = {}
    order = {"item": "10 trams", "value": 30e6, "currency": "EUR", "priceBaseYear": 2020, "region": "Germany"}
    src = {"url": "https://example.org/order", "title": "Order", "publisher": "Ex", "accessed": "2026-12-22"}
    reg = convert.Register()
    convert.apply_additions(rec, [{"field": "costRecords", "value": order, "source": src}], reg)
    assert rec["costRecords"] == [order | {"sources": [reg.entries()[0]["id"]]}]


def test_duplicate_yaml_key_fails() -> None:
    with pytest.raises(ValueError, match="duplicate key 'a'"):
        convert.load_yaml("a:\n- 1\nb: 2\na:\n- 3\n")


def test_every_generated_file_comes_from_an_import() -> None:
    imported = {p.stem for p in (REPO / "vehicles/_import").glob("20*/*/*.json")}
    for f in [*(REPO / "vehicles").glob("*/*.json"), *(REPO / "vehicles/_drafts").glob("*/*.json")]:
        if f.parent.name == "schema":
            continue
        rec = json.loads(f.read_text(encoding="utf-8"))
        # Hand-written vehicles (ferries, cable cars) have no legacyId and are not rebuilt by convert.py.
        if "legacyId" in rec or f.parent.name not in ("ferry", "cable-car"):
            assert rec["legacyId"] in imported, f


def test_ferries_have_their_own_core_fields() -> None:
    ferry = json.loads((REPO / "vehicles/ferry/damen_fast-ferry-4212.json").read_text(encoding="utf-8"))
    assert core_gaps(ferry) == []
    del ferry["serviceSpeedKn"]
    assert core_gaps(ferry) == ["serviceSpeedKn"]
    # A ferry needs no standing places; a bus does.
    assert "standingQuoted" in core_gaps({**ferry, "mode": "bus"})


def test_ferry_without_vessel_fields_fails_the_schema(repo: Path) -> None:
    path = repo / "vehicles/ferry/damen_ferry-1806.json"
    edit(path, lambda r: r.pop("passengerCapacity"))
    assert any("passengerCapacity" in p for p in check.check(repo))


def cabin(ferry: dict) -> dict:
    """A cable car cabin made from a ferry record, every value cited from the ferry's own source."""
    src = ferry["length"]["sources"]

    def q(value, unit=None):
        return {"value": value, "assumed": False, "basis": "cited", "sources": src} | (
            {"unit": unit} if unit else {}
        )

    rec = {k: ferry[k] for k in ("schemaVersion", "id", "name", "manufacturer", "model", "trademarkNotice")}
    return rec | {
        "type": "gondola-cabin",
        "mode": "cable_car",
        "ropewaySystem": q("mgd"),
        "length": q(2.0, "m"),
        "width": q(1.8, "m"),
        "height": q(2.5, "m"),
        "cabinCapacity": q(10, "count"),
        "maxLineSpeed": q(6, "m/s"),
        "energySource": q("rope"),
    }


def test_cable_cars_have_their_own_core_fields() -> None:
    ferry = json.loads((REPO / "vehicles/ferry/damen_ferry-1806.json").read_text(encoding="utf-8"))
    rec = cabin(ferry)
    assert core_gaps(rec) == []
    del rec["maxLineSpeed"]
    assert core_gaps(rec) == ["maxLineSpeed"]
    # A cabin needs no seats or top speed; a tram does.
    assert {"seats", "topSpeed"} <= set(core_gaps({**rec, "mode": "tram"}))


def test_cable_car_needs_its_cabin_fields(repo: Path) -> None:
    ferry = repo / "vehicles/ferry/damen_ferry-1806.json"
    rec = cabin(json.loads(ferry.read_text(encoding="utf-8")))
    rec["id"] = "019b4878-6a10-7c42-8b3e-4a2e6c8d3bff"
    (repo / "vehicles/cable-car").mkdir(exist_ok=True)
    path = repo / "vehicles/cable-car/test_cabin.json"
    path.write_text(json.dumps(rec), encoding="utf-8")
    assert check.check(repo) == []
    edit(path, lambda r: (r.pop("cabinCapacity"), r["ropewaySystem"].update(value="chairlift")))
    problems = check.check(repo)
    assert any("cabinCapacity" in p for p in problems)
    assert any("chairlift" in p for p in problems)


def test_wikipedia_links_cover_known_vehicles() -> None:
    import yaml

    links = yaml.safe_load((REPO / "vehicles/_import/wikipedia.yaml").read_text(encoding="utf-8"))
    paths = [*REPO.glob("vehicles/*/*.json"), *REPO.glob("vehicles/_drafts/*/*.json")]
    legacy = {json.loads(p.read_text(encoding="utf-8")).get("legacyId") for p in paths}
    assert set(links) <= legacy


def test_non_wikipedia_link_fails(repo: Path) -> None:
    link = {"url": "https://example.com/wiki/Tram", "scope": "model", "checked_via": "search"}
    edit(first(repo), lambda r: r.update(wikipedia=link))
    assert any("wikipedia" in p for p in check.check(repo))


SCHEMATIC = {
    "author": "Homlo",
    "licence": "CC-BY-4.0",
    "references": ["https://example.org/photo"],
    "review": {"result": "approved", "date": "2026-12-22", "rounds": 1},
}


def test_schematic_must_exist_and_match(repo: Path) -> None:
    f = first(repo)
    svg = f"vehicles/_schematics/{f.stem}.svg"
    (repo / svg).unlink(missing_ok=True)  # the catalogue may already ship a drawing for this vehicle
    edit(f, lambda r: r.update(schematic=SCHEMATIC | {"file": svg}))
    assert any("does not exist" in p for p in check.check(repo))
    (repo / "vehicles/_schematics").mkdir(exist_ok=True)
    rec = json.loads(f.read_text(encoding="utf-8"))
    length = rec["length"]["value"] * 1000
    height = (
        rec["height"]["value"] * 1000 if rec.get("height") else check.DEFAULT_HEIGHT_MM.get(rec["mode"], 4000)
    )
    good = (
        f"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 {length:.0f} {height:.0f}'>"
        "<rect class='line-colour' width='1' height='1'/></svg>"
    )
    (repo / svg).write_text(good, encoding="utf-8")
    assert not any("schematic" in p for p in check.check(repo))


def test_schematic_needs_a_source_beyond_wikipedia(repo: Path) -> None:
    f = first(repo)
    only_wiki = ["https://en.wikipedia.org/wiki/Tram", "https://commons.wikimedia.org/wiki/File:Tram.jpg"]
    svg = f"vehicles/_schematics/{f.stem}.svg"
    edit(f, lambda r: r.update(schematic=SCHEMATIC | {"file": svg, "references": only_wiki}))
    assert any("only Wikipedia or Wikimedia" in p for p in check.check(repo))
    edit(f, lambda r: r["schematic"].update(references=[*only_wiki, "https://maker.example/datasheet.pdf"]))
    assert not any("only Wikipedia" in p for p in check.check(repo))


def test_schematic_needs_an_approved_review(repo: Path) -> None:
    f = first(repo)
    unreviewed = {k: v for k, v in SCHEMATIC.items() if k != "review"}
    edit(f, lambda r: r.update(schematic=unreviewed | {"file": f"vehicles/_schematics/{f.stem}.svg"}))
    assert any("review" in p for p in check.check(repo))


def test_schematic_svg_follows_the_spec(repo: Path) -> None:
    f = first(repo)
    svg = f"vehicles/_schematics/{f.stem}.svg"
    edit(f, lambda r: r.update(schematic=SCHEMATIC | {"file": svg}))
    (repo / "vehicles/_schematics").mkdir(exist_ok=True)
    bad = (
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'>"
        "<text>x</text><rect id='c0' onclick='x()'/><use href='other.svg#a'/></svg>"
    )
    (repo / svg).write_text(bad, encoding="utf-8")
    problems = " ".join(check.check(repo))
    for expected in ("<text>", "onclick", "other.svg", "id c0", "line-colour", "viewBox"):
        assert expected in problems


def test_schematic_on_a_vehicle_without_length_is_reported_not_crashed(repo: Path) -> None:
    f = first(repo)
    svg = f"vehicles/_schematics/{f.stem}.svg"
    (repo / "vehicles/_schematics").mkdir(exist_ok=True)
    (repo / svg).write_text(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'><rect class='line-colour'/></svg>",
        encoding="utf-8",
    )
    edit(f, lambda r: (r.update(schematic=SCHEMATIC | {"file": svg}), r.pop("length")))
    assert any("no valid length" in p for p in check.check(repo))


def test_sections_must_add_up_and_keep_wheels_inside(repo: Path) -> None:
    f = first(repo)
    edit(f, lambda r: r.pop("schematic", None))  # made-up sections; the side-view match is tested apart
    rec = json.loads(f.read_text(encoding="utf-8"))
    length, sources = rec["length"]["value"], rec["length"]["sources"]
    front, rear = round(length * 0.6, 3), round(length * 0.4 - 0.8, 3)
    good = [
        {"length": front, "wheels": [1.0, front - 1.0], "joint": "articulation"},
        {"length": rear, "wheels": [rear - 1.0]},
    ]

    def put(value: list) -> None:
        q = {"value": value, "unit": "m", "assumed": False, "basis": "cited", "sources": sources}
        edit(f, lambda r: r.setdefault("consist", {}).update(sections=q))

    put(good)
    assert not any("consist.sections" in p for p in check.check(repo))
    put([good[0] | {"wheels": [front + 1]}, good[1]])
    assert any("outside" in p for p in check.check(repo))
    put([{"length": front, "wheels": []}, good[1]])
    assert any("no joint" in p for p in check.check(repo))
    put([good[0], {"length": rear + 5, "wheels": []}])
    assert any("add up to" in p for p in check.check(repo))
    put([{"length": front}, "not a section"])
    assert any("consist" in p for p in check.check(repo))  # reported by the schema, no crash
