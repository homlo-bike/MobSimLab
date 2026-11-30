#!/usr/bin/env python3
"""Export the appraisal parameters for the web app's appraisal (ADR-0045).

Usage:
  python3 tools/appraisal/export_defaults.py           # write apps/web/src/features/appraisal/defaults.generated.json
  python3 tools/appraisal/export_defaults.py --check   # fail if it is stale

Reads assumptions/parameters/appraisal.yaml (validated by tools/assumptions/check.py)
and writes every parameter as [low, central, high] for "*" and each mode whose value
differs, with its label and unit, so the appraisal can show and edit them.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "assumptions"))
from export_common import render_params, run

ROOT = Path(__file__).resolve().parents[2]
OUT = (
    ROOT / "apps" / "web" / "src" / "features" / "appraisal" / "defaults.generated.json"
)
EXTRA: set[str] = set()


def render() -> str:
    return render_params("appraisal.", EXTRA, "appraisal")


def main() -> int:
    return run(OUT, render, "appraisal", "appraisal defaults")


if __name__ == "__main__":
    sys.exit(main())
