"""Parked buses in the depot, in SUMO (``road/depot_parking.py``, ``road/sim.py``)."""

from __future__ import annotations

import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

from mobsim_worker.jobs.road.depot_parking import depot_stop
from mobsim_worker.jobs.road.sim import Watch, _leave_slot_charged


def _network(tmp: Path, binary: Path) -> None:
    (tmp / "n.nod.xml").write_text('<nodes><node id="a" x="0" y="0"/><node id="b" x="1000" y="0"/></nodes>')
    (tmp / "n.edg.xml").write_text('<edges><edge id="ab" from="a" to="b" numLanes="1" speed="14"/></edges>')
    subprocess.run(  # noqa: S603 (SUMO's own tool, fixed arguments)
        [str(binary / "netconvert"), "-n", "n.nod.xml", "-e", "n.edg.xml", "-o", "n.net.xml"],
        cwd=tmp,
        check=True,
        capture_output=True,
    )


def test_a_battery_bus_leaves_its_slot_full_and_its_wait_is_not_counted(tmp_path: Path) -> None:
    sumo = pytest.importorskip("sumo")
    libsumo = pytest.importorskip("libsumo")
    binary = Path(sumo.SUMO_HOME) / "bin"
    _network(tmp_path, binary)
    root = ET.Element("routes")
    vt = ET.SubElement(root, "vType", id="t", vClass="bus", emissionClass="Energy/unknown")
    for key, value in {
        "has.battery.device": "true",
        "device.battery.capacity": "100000",
        "device.battery.chargeLevel": "100000",
        "constantPowerIntake": "20000",
    }.items():
        ET.SubElement(vt, "param", key=key, value=value)
    el = ET.SubElement(root, "vehicle", id="v", type="t", depart="0", departPos="20", departSpeed="0")
    ET.SubElement(el, "route", edges="ab")
    ET.SubElement(el, "stop", depot_stop("ab_0", 20.0, 600.0, 12.0))
    ET.ElementTree(root).write(tmp_path / "r.rou.xml")
    net, routes = str(tmp_path / "n.net.xml"), str(tmp_path / "r.rou.xml")
    libsumo.start([str(binary / "sumo"), "-n", net, "-r", routes])
    try:
        while libsumo.simulation.getTime() < 605:
            libsumo.simulationStep()
        get = libsumo.vehicle.getParameter
        # Standing in its slot it used some energy (SUMO counts little of the auxiliary power at rest).
        assert float(get("v", "device.battery.chargeLevel")) < 100_000
        w = Watch(vehicle=None)  # type: ignore[arg-type]
        _leave_slot_charged(libsumo, "v", w)
        assert float(get("v", "device.battery.chargeLevel")) == pytest.approx(100_000, abs=1)
        assert w.consumed_before_wh > 0
    finally:
        libsumo.close()
