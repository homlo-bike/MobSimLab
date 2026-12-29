#!/usr/bin/env bash
# Writes THIRD_PARTY_LICENSES.txt for the npm packages and Rust crates of this checkout (the web app, the API and
# the WebAssembly modules), for builds outside the image: the desktop app and the static viewer
# (.github/workflows/release-desktop.yml, release-static.yml). The image also adds its Python packages (deploy/Dockerfile).
#   tools/license-gate/third-party.sh <output file>
# Needs pnpm install done, cargo and node.
set -euo pipefail
out="${1:?usage: third-party.sh <output file>}"
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
(cd "$here/../.." && pnpm licenses list --prod --json) > "$tmp/npm-licenses.json"
(cd "$here/../.." && cargo metadata --format-version 1 --locked) > "$tmp/cargo-metadata.json"
node "$here/third-party.mjs" npm "$tmp/npm-licenses.json" "$tmp/npm.json"
node "$here/third-party.mjs" cargo "$tmp/cargo-metadata.json" "$tmp/cargo.json"
node "$here/third-party.mjs" render "$out" "$tmp/npm.json" "$tmp/cargo.json"
