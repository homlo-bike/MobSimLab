"""The network kernel stepped with the road simulation (``mobsim_kernels.StreetCoSim``, ADR-0007)."""

from __future__ import annotations

import json

import pytest


def test_the_kernel_steps_a_planned_day_for_the_road_simulation() -> None:
    kernels = pytest.importorskip("mobsim_kernels")
    lines = kernels.CapacityRunner.example_lines()
    sim = kernels.StreetCoSim("example:metro", lines, "{}")
    # The example network is not a topology export: it has no street.
    assert json.loads(sim.stretches()) == []
    sim.run_until(7 * 3600.0)
    t = sim.time()
    assert t >= 7 * 3600.0
    sim.step()
    assert sim.time() > t
    assert json.loads(sim.street_trains()) == []
    assert json.loads(sim.street_events()) == []
    # Not out on a street: the report is not used.
    assert sim.drive_on_street(0, 5.0, 5.0, False) is False


def test_a_bad_network_is_refused() -> None:
    kernels = pytest.importorskip("mobsim_kernels")
    with pytest.raises(ValueError):
        kernels.StreetCoSim("{not json", "[]", "{}")
