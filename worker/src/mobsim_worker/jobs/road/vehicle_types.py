"""How a street line's vehicle speeds up and brakes in SUMO, from the project values and the vehicle.

- **Starting acceleration** and **braking** come from the run's line (``accel_ms2`` and ``decel_ms2``:
  the project's ``mode.acceleration_ms2`` and ``mode.service_braking_ms2``). Runs saved before these were
  sent keep the old values (1.0 and 1.5 m/s²).
- **Power.** With the power that reaches the wheels (``wheel_power_kw``: the catalogue vehicle's rated
  power times ``road.traction_efficiency``) and the running mass, acceleration above walking pace is limited
  by power: a(v) = min(a₀, P / (m · v)). SUMO takes this as a speed table (``speedTable``) with the most a
  vehicle can accelerate at each speed (``maxAccelProfile``), interpolated in between. Running resistance and
  gradients are left to SUMO.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

#: Starting acceleration when the run does not send one (SUMO's value used before), m/s².
DEFAULT_ACCEL_MPS2 = 1.0

#: Service braking when the run does not send one (the value used before), m/s².
DEFAULT_DECEL_MPS2 = 1.5

#: Speed step of the acceleration table above the speed where power starts to limit, m/s.
PROFILE_STEP_MPS = 2.0


#: Least gap between two speeds of the table, so they stay apart when written with two decimals, m/s.
MIN_SPEED_GAP_MPS = 0.05


def accel_profile(
    accel: float, wheel_power_kw: float | None, mass_t: float, max_speed_mps: float
) -> tuple[list[float], list[float]] | None:
    """The most a vehicle can accelerate at each speed, limited by its starting acceleration and its power.

    Args:
        accel: Starting acceleration, m/s².
        wheel_power_kw: Power at the wheels, kW; None or not above 0: no power limit.
        mass_t: Running mass, t.
        max_speed_mps: Top speed, m/s.

    Returns:
        Speeds (m/s, rising, from 0) and the acceleration at each (m/s²); None when power never limits the
        acceleration below top speed, so the starting acceleration holds at every speed.
    """
    if not wheel_power_kw or wheel_power_kw <= 0 or mass_t <= 0 or accel <= 0 or max_speed_mps <= 0:
        return None
    force_per_mass = wheel_power_kw * 1000.0 / (mass_t * 1000.0)  # P / m, W/kg = m²/s³
    knee = force_per_mass / accel  # speed where P / (m v) falls to the starting acceleration
    if knee >= max_speed_mps - MIN_SPEED_GAP_MPS:
        return None
    speeds = [0.0, knee]
    v = knee + PROFILE_STEP_MPS
    while v < max_speed_mps - MIN_SPEED_GAP_MPS:
        speeds.append(v)
        v += PROFILE_STEP_MPS
    speeds.append(max_speed_mps)
    accels = [accel, *(min(accel, force_per_mass / s) for s in speeds[1:])]
    return speeds, accels


def driving_attrs(vehicle: Mapping[str, Any], max_speed_mps: float) -> dict[str, str]:
    """The ``vType`` attributes for how a line's vehicle speeds up and brakes.

    Args:
        vehicle: The run's line vehicle (``accel_ms2``, ``decel_ms2``, ``wheel_power_kw``, ``mass_t``,
            ``weight_t``).
        max_speed_mps: The vehicle's top speed, m/s.

    Returns:
        ``accel`` and ``decel``, and ``speedTable`` with ``maxAccelProfile`` when power limits acceleration.
    """
    accel = float(vehicle.get("accel_ms2") or DEFAULT_ACCEL_MPS2)
    decel = float(vehicle.get("decel_ms2") or DEFAULT_DECEL_MPS2)
    attrs = {"accel": f"{accel:.2f}", "decel": f"{decel:.2f}"}
    power = vehicle.get("wheel_power_kw")
    mass = float(vehicle.get("mass_t") or vehicle.get("weight_t") or 18.0)
    profile = accel_profile(accel, float(power) if power else None, mass, max_speed_mps)
    if profile is not None:
        speeds, accels = profile
        attrs["speedTable"] = " ".join(f"{s:.2f}" for s in speeds)
        attrs["maxAccelProfile"] = " ".join(f"{a:.3f}" for a in accels)
    return attrs
