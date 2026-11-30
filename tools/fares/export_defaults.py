#!/usr/bin/env python3
"""Export the fare parameters for the web app's fare revenue table (ADR-0044).

Usage:
  python3 tools/fares/export_defaults.py           # write apps/web/src/features/fares/defaults.generated.json
  python3 tools/fares/export_defaults.py --check   # fail if it is stale

Reads assumptions/parameters/fares.yaml (validated by tools/assumptions/check.py)
and writes every parameter as [low, central, high] for "*" and each mode whose value
differs, with its label and unit, so the fare revenue table can show and edit them.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "assumptions"))
from export_common import render_params, run

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "apps" / "web" / "src" / "features" / "fares" / "defaults.generated.json"
EXTRA: set[str] = set()


def render() -> str:
    return render_params("fare.", EXTRA, "fares")


def main() -> int:
    return run(OUT, render, "fares", "fare defaults")


if __name__ == "__main__":
    sys.exit(main())
