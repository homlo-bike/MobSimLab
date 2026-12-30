#!/usr/bin/env bash
# Writes the lock files the desktop release installs its conda-forge programs from: every package by address and
# SHA-256, so a release holds what was reviewed and can be built again. Run it (with micromamba on PATH) to take
# newer versions, and commit the changed files.
#   desktop/conda/lock.sh
set -euo pipefail
cd "$(dirname "$0")"
root=$(mktemp -d)
trap 'rm -rf -- "${root:?}"' EXIT

# lock <platform> <package>...   (the oldest system each installer is meant for, where a package asks)
lock() {
  local platform="$1"
  shift
  CONDA_OVERRIDE_GLIBC=2.35 CONDA_OVERRIDE_OSX=13.3 CONDA_OVERRIDE_WIN=10.0 CONDA_OVERRIDE_UNIX=1 \
    CONDA_OVERRIDE_LINUX=5.15 micromamba create --dry-run --json -y -r "$root" -n lock --platform "$platform" \
    -c conda-forge --override-channels "$@" >"$root/solved.json"
  {
    echo "# conda-forge: $* (desktop/conda/lock.sh)"
    echo "@EXPLICIT"
    node -e 'const s = require(process.argv[1]); for (const p of s.actions.LINK) {
      if (!p.url || !p.sha256) throw new Error("no address or SHA-256 for " + p.name);
      console.log(p.url + "#sha256:" + p.sha256); }' "$root/solved.json"
  } >"$platform.lock"
  echo "$platform.lock: $(grep -c '^https' "$platform.lock") packages"
}

lock linux-64 postgresql=18 postgis=3.7 osmium-tool osm2pgsql
lock osx-arm64 postgresql=18 postgis=3.7 osmium-tool osm2pgsql
# On Windows conda-forge's postgresql only gives psql: the server with PostGIS comes from the workflow's next step.
lock win-64 osmium-tool osm2pgsql postgresql
