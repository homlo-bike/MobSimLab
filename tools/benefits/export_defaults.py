#!/usr/bin/env python3
"""Export the benefit parameters for the web app's benefit tables (ADR-0040).

Usage:
  python3 tools/benefits/export_defaults.py           # write apps/web/src/features/benefits/defaults.generated.json
  python3 tools/benefits/export_defaults.py --check   # fail if it is stale

Reads assumptions/parameters/benefits.yaml (validated by tools/assumptions/check.py) and mode.catchment_m
from modes.yaml, and writes every parameter as [low, central, high] for "*" and each mode whose value
differs, with its label and unit, so the benefit tables can show and edit them.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "assumptions"))
from export_common import render_params, run

ROOT = Path(__file__).resolve().parents[2]
OUT = (
    ROOT / "apps" / "web" / "src" / "features" / "benefits" / "defaults.generated.json"
)
EXTRA = {"mode.catchment_m", "demand.walk_speed_kmh", "journey.walk_detour_factor"}


def render() -> str:
    return render_params("benefit.", EXTRA, "benefits")


def main() -> int:
    return run(OUT, render, "benefits", "benefit defaults")


if __name__ == "__main__":
    sys.exit(main())
