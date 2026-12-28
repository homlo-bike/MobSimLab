"""The worker's half of a full Run in Sim Lab, timed step by step.

Runs the simulation the page sends (``prepare.mjs`` writes it as ``<fixture>.input.json``) through the
worker's own ``run_simulation`` (``worker/src/mobsim_worker/jobs/simulation.py``) with the Rust kernels, as
``runner.py`` ``_simulation`` runs it, without the database: each progress report is turned into the JSON the
worker writes to the run's row (and its size kept), and each saved part is kept in memory.

Usage (from ``worker/``, with the kernels built: ``uv run --no-sync maturin develop --release -m
../crates/mobsim-py/Cargo.toml``)::

    uv run --no-sync python ../tools/sim-benchmark/run.py <out dir> [syria-n1 damascus ...]

Writes ``<out dir>/<fixture>.run.json``: each step's seconds, the progress reports (how many, how long turning
them into JSON took, and the largest), and the saved parts' sizes.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import sys
import time
from pathlib import Path
from typing import Any

from mobsim_worker.jobs.capacity import load_kernel
from mobsim_worker.jobs.simulation import run_simulation


class Reporter:
    """Records what the worker's ``RunReporter`` would write to the run's row, without a database."""

    def __init__(self) -> None:
        """Start with nothing reported."""
        self.reports = 0
        self.dump_s = 0.0
        self.largest = 0
        self.bytes = 0
        self.by_step: dict[str, dict[str, float]] = {}

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        """Turn the progress and the result into JSON, as psycopg's ``Jsonb`` does, and keep its size."""
        if step.get("done"):
            print(f"  {step.get('key')} done", file=sys.stderr, flush=True)
        t = time.perf_counter()
        # psycopg's Jsonb dumps the progress and the result with json.dumps for every report.
        size = len(json.dumps(step)) + len(json.dumps(result))
        took = time.perf_counter() - t
        self.reports += 1
        self.dump_s += took
        self.bytes += size
        self.largest = max(self.largest, size)
        s = self.by_step.setdefault(str(step.get("key")), {"reports": 0, "dump_s": 0.0, "bytes": 0})
        s["reports"] += 1
        s["dump_s"] += took
        s["bytes"] += size

    def should_stop(self) -> bool:
        """Never: the benchmark runs every step."""
        return False


def run(input_path: Path) -> dict[str, Any]:
    """Run one fixture's simulation and say how long each step took."""
    body = json.loads(input_path.read_text())
    network = body.get("network")
    topology = network["topology"] if network else None
    lines = network["lines"] if network else ""
    reporter = Reporter()
    parts: dict[str, int] = {}

    digests: dict[str, str] = {}

    def save_part(name: str, data: bytes) -> None:
        parts[name] = len(data)
        digests[name] = hashlib.sha256(gzip.decompress(data)).hexdigest()[:12]

    build_s: list[float] = []

    def factory(net: str, own: str | None = None) -> Any:
        t = time.perf_counter()
        k = load_kernel(net, own or lines)
        build_s.append(time.perf_counter() - t)
        return k

    sim = dict(body["simulation"])
    # The street peaks need SUMO and the instance's street tiles: they run only where both are (not offline).
    settings = {**sim, "plan": body["plan"], "params": body.get("params") or {}}
    started = time.perf_counter()
    outcome, result = run_simulation(
        factory if topology else None,
        topology,
        settings,
        reporter,
        save_part,
        None,
        None,
        [],
        None,
        None,
        None,
        lambda: lines,
    )
    total = time.perf_counter() - started
    return {
        "fixture": input_path.name.removesuffix(".input.json"),
        "outcome": outcome,
        "total_s": round(total, 2),
        "steps_s": result["timings"],
        "kernel_builds": {"count": len(build_s), "s": round(sum(build_s), 2)},
        "reports": {
            "count": reporter.reports,
            "dump_s": round(reporter.dump_s, 2),
            "mb_written": round(reporter.bytes / 1e6, 1),
            "largest_kb": round(reporter.largest / 1e3, 1),
            "by_step": {
                k: {
                    "reports": int(v["reports"]),
                    "dump_s": round(v["dump_s"], 2),
                    "mb": round(v["bytes"] / 1e6, 1),
                }
                for k, v in reporter.by_step.items()
            },
        },
        "result_kb": round(len(json.dumps(result)) / 1e3, 1),
        "parts_kb": {k: round(v / 1e3, 1) for k, v in parts.items()},
        "verdict": result.get("verdict"),
        # What the run found, without how long it took: the same before and after a speed fix.
        "result_digest": hashlib.sha256(
            json.dumps({k: v for k, v in result.items() if k != "timings"}, sort_keys=True).encode()
        ).hexdigest()[:12],
        "part_digests": digests,
    }


def main() -> None:
    """Run the fixtures asked for (all in the folder without names) and write their results."""
    if len(sys.argv) < 2:
        sys.exit("usage: run.py <out dir> [fixture ...]")
    out = Path(sys.argv[1])
    names = sys.argv[2:] or [p.name.removesuffix(".input.json") for p in sorted(out.glob("*.input.json"))]
    for name in names:
        r = run(out / f"{name}.input.json")
        (out / f"{name}.run.json").write_text(json.dumps(r, indent=2))
        print(json.dumps(r))


if __name__ == "__main__":
    main()
