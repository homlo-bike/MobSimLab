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

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "assumptions"))
from export_common import assumption_check, render_params, run

ROOT = Path(__file__).resolve().parents[2]
OUT = (
    ROOT / "apps" / "web" / "src" / "features" / "appraisal" / "defaults.generated.json"
)
# The demand model's crowding weights, which the crowding benefit shares (#304).
EXTRA: set[str] = {
    "demand.transit.crowding.start_load_factor",
    "demand.transit.crowding.full_multiplier",
    "demand.transit.crowding.max_multiplier",
}
# The tables whose values the confidence labels weigh (#314): the appraisal's own, the cost tables', the
# demand model's and the benefit tables'.
CHECKED_PREFIXES = ("appraisal.", "cost.", "demand.", "benefit.")


def checked_shares() -> dict[str, float]:
    """Each parameter's share of values whose source was read (`read` or `secondary`), by key."""
    out: dict[str, float] = {}
    for p in assumption_check().load_parameters():
        if not p["key"].startswith(CHECKED_PREFIXES):
            continue
        vals = p["values"]
        ok = sum(1 for v in vals if v.get("check") in ("read", "secondary"))
        out[p["key"]] = round(ok / len(vals), 4) if vals else 0.0
    return dict(sorted(out.items()))


def render() -> str:
    data = json.loads(render_params("appraisal.", EXTRA, "appraisal"))
    data["checked"] = checked_shares()
    return json.dumps(data, indent=1, ensure_ascii=False) + "\n"


def main() -> int:
    return run(OUT, render, "appraisal", "appraisal defaults")


if __name__ == "__main__":
    sys.exit(main())
