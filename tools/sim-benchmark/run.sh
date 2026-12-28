#!/usr/bin/env bash
# A full Run in Sim Lab, timed step by step on the Syria N1 railway and the Damascus example
# (docs/testing/run-benchmark.md): the page's half (prepare.mjs) and the worker's (run.py).
#
# Needs the project runs bundle (pnpm --filter @mobsimlab/web build:runs, after the WebAssembly builds in
# tools/wasm) and the worker with its Rust kernels (in worker/: uv sync, then
# uv run --no-sync maturin develop --release -m ../crates/mobsim-py/Cargo.toml).
#
# Usage: tools/sim-benchmark/run.sh [out dir] [syria-n1|damascus ...]
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
out="$(realpath -m "${1:-$root/tools/sim-benchmark/out}")"
shift || true
mkdir -p "$out"
node "$root/tools/sim-benchmark/prepare.mjs" "$out" "$@"
cd "$root/worker"
uv run --no-sync python "$root/tools/sim-benchmark/run.py" "$out" "$@"
