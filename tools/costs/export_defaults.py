#!/usr/bin/env python3
"""Export the cost unit values for the web app's cost tables (ADR-0039).

Usage:
  python3 tools/costs/export_defaults.py           # write apps/web/src/features/costs/defaults.generated.json
  python3 tools/costs/export_defaults.py --check   # fail if it is stale

Reads assumptions/parameters/costs.yaml (validated by tools/assumptions/check.py), mode.spare_share
from modes.yaml and the timetable waits (vehicle blocks, overtaking) from operations.yaml, and
writes every parameter as [low, central, high] for "*" and each mode whose value differs, with its
label and unit, so the tables can show and edit them.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "assumptions"))
from export_common import render_params, run

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "apps" / "web" / "src" / "features" / "costs" / "defaults.generated.json"
EXTRA = {
    "mode.spare_share",
    "mode.vehicle_capacity",
    "timetable.max_overtake_wait_min",
    "timetable.max_terminal_wait_min",
}


def render() -> str:
    return render_params("cost.", EXTRA, "costs")


def main() -> int:
    return run(OUT, render, "costs", "cost defaults")


if __name__ == "__main__":
    sys.exit(main())
