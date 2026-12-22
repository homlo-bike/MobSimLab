"""How street line vehicles speed up and brake in SUMO (``road/vehicle_types.py``)."""

from __future__ import annotations

import re
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

from mobsim_worker.jobs.road.service import vtype
from mobsim_worker.jobs.road.vehicle_types import accel_profile, driving_attrs


def test_power_limits_acceleration_above_the_knee() -> None:
    # 229.5 kW at the wheels, 22 t: P / m = 10.4 m²/s³, so 1.2 m/s² holds up to 8.7 m/s.
    speeds, accels = accel_profile(1.2, 229.5, 22.0, 85 / 3.6) or ([], [])
    assert speeds[0] == 0.0 and accels[0] == 1.2
    assert speeds[1] == pytest.approx(229.5 / 22.0 / 1.2)
    assert accels[1] == pytest.approx(1.2)
    assert speeds[-1] == pytest.approx(85 / 3.6)
    assert accels[-1] == pytest.approx(229.5 / 22.0 / (85 / 3.6))
    assert speeds == sorted(speeds) and len(set(speeds)) == len(speeds)
    assert all(b <= a for a, b in zip(accels, accels[1:], strict=False))


def test_no_profile_without_power_or_when_power_never_limits() -> None:
    assert accel_profile(1.2, None, 18.0, 20.0) is None
    assert accel_profile(1.2, 0.0, 18.0, 20.0) is None
    # 1,000 kW on 10 t: 100 m²/s³ / 1.2 = 83 m/s, above the top speed.
    assert accel_profile(1.2, 1000.0, 10.0, 20.0) is None


def test_speeds_stay_apart_near_top_speed() -> None:
    # A knee 0.004 m/s below top speed: no table; a step 0.004 below top speed is not written.
    assert accel_profile(1.0, 21.996 * 18.0, 18.0, 22.0) is None
    speeds, _ = accel_profile(1.0, 9.996 * 18.0, 18.0, 22.0) or ([], [])
    text = [f"{s:.2f}" for s in speeds]
    assert len(set(text)) == len(text) and text[-1] == "22.00"


def test_attrs_use_the_project_values_and_fall_back_to_the_old_ones() -> None:
    old = driving_attrs({"weight_t": 18.0}, 20.0)
    assert old == {"accel": "1.00", "decel": "1.50"}
    new = driving_attrs(
        {"accel_ms2": 1.2, "decel_ms2": 1.25, "wheel_power_kw": 170.0, "mass_t": 19.0}, 80 / 3.6
    )
    assert new["accel"] == "1.20" and new["decel"] == "1.25"
    assert len(new["speedTable"].split()) == len(new["maxAccelProfile"].split())


def test_vtype_writes_the_driving_attrs() -> None:
    root = ET.Element("routes")
    line = {
        "index": 3,
        "color": "#123456",
        "vehicle": {
            "length_m": 18.0,
            "width_m": 2.55,
            "max_speed_kmh": 80.0,
            "weight_t": 28.0,
            "mass_t": 24.0,
            "energy": "other",
            "accel_ms2": 1.2,
            "decel_ms2": 1.25,
            "wheel_power_kw": 225.0,
        },
    }
    vtype(root, line)
    t = root.find("vType")
    assert t is not None
    assert t.get("accel") == "1.20" and t.get("decel") == "1.25"
    assert t.get("speedTable") and t.get("maxAccelProfile")


def _speeds(tmp: Path, vehicle: dict[str, float]) -> list[float]:
    """Speeds each second of one vehicle starting from rest on a straight 3 km road in SUMO."""
    sumo = pytest.importorskip("sumo")
    binary = Path(sumo.SUMO_HOME) / "bin"
    (tmp / "n.nod.xml").write_text('<nodes><node id="a" x="0" y="0"/><node id="b" x="3000" y="0"/></nodes>')
    (tmp / "n.edg.xml").write_text('<edges><edge id="ab" from="a" to="b" numLanes="1" speed="30"/></edges>')
    subprocess.run(  # noqa: S603 (SUMO's own tool, fixed arguments)
        [str(binary / "netconvert"), "-n", "n.nod.xml", "-e", "n.edg.xml", "-o", "n.net.xml"],
        cwd=tmp,
        check=True,
        capture_output=True,
    )
    root = ET.Element("routes")
    attrs = {"id": "t", "vClass": "bus", "maxSpeed": "22", "speedDev": "0", "sigma": "0"}
    attrs.update(driving_attrs(vehicle, 22.0))
    ET.SubElement(root, "vType", attrs)
    ET.SubElement(root, "route", id="r", edges="ab")
    ET.SubElement(root, "vehicle", id="v", type="t", depart="0", departSpeed="0", route="r")
    ET.ElementTree(root).write(tmp / "r.rou.xml")
    subprocess.run(  # noqa: S603
        [str(binary / "sumo"), "-n", "n.net.xml", "-r", "r.rou.xml", "--fcd-output", "f.xml", "-e", "40"],
        cwd=tmp,
        check=True,
        capture_output=True,
    )
    return [float(x) for x in re.findall(r' speed="([0-9.]+)"', (tmp / "f.xml").read_text())]


def test_sumo_takes_the_profile_and_a_weaker_bus_is_slower(tmp_path: Path) -> None:
    strong = tmp_path / "strong"
    weak = tmp_path / "weak"
    strong.mkdir()
    weak.mkdir()
    fast = _speeds(strong, {"accel_ms2": 1.2, "decel_ms2": 1.25, "wheel_power_kw": 1000.0, "mass_t": 18.0})
    slow = _speeds(weak, {"accel_ms2": 1.2, "decel_ms2": 1.25, "wheel_power_kw": 120.0, "mass_t": 18.0})
    # Same start (1.2 m/s² below the knee at 5.6 m/s) ...
    assert fast[3] == pytest.approx(slow[3], abs=0.05)
    # ... then the 120 kW bus falls behind: at 15 m/s it can add only 0.44 m/s² against 1.2.
    assert slow[20] < fast[20] - 3.0
