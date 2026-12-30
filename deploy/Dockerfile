# syntax=docker/dockerfile:1.7
# MobSimLab application image: API + SPA + simulation worker, supervised by s6-overlay (ADR-0003). compose.yaml runs
# it twice: mobsimlab (API, SPA, jobs; MOBSIMLAB_RUN_WORKER=false) and mobsimlab-worker (the worker alone).
# To build and switch a running instance to it, use deploy/scripts/update. To build only, from the repository root:
#   docker build -f deploy/Dockerfile --build-arg MOBSIMLAB_BUILD="$(git describe --tags --always --match 'v*')" -t mobsimlab .
# A build without MOBSIMLAB_BUILD stops in its first seconds: the About dialog would not know its version.

# Node 24 or later: its AsyncLocalStorage (the API's log and agent call context) no longer hooks every promise,
# which took about 14% of the API's thread on Node 22 (Webtop profile, 23 Dec 2026). Keep .nvmrc the same.
ARG NODE_VERSION=24
ARG PYTHON_VERSION=3.12
ARG RUST_VERSION=1.97
ARG S6_OVERLAY_VERSION=3.2.1.0
# SHA-256 of that version's archives, kept here so that a replaced release asset stops the build. Change them with
# the version.
ARG S6_NOARCH_SHA256=42e038a9a00fc0fef70bf0bc42f625a9c14f8ecdfe77d4ad93281edf717e10c5
ARG S6_X86_64_SHA256=8bcbc2cada58426f976b159dcc4e06cbb1454d5f39252b3bb0c778ccf71c9435
ARG S6_AARCH64_SHA256=c8fd6b1f0380d399422fc986a1e6799f6a287e2cfa24813ad0b6a4fb4fa755cc
# Base images are pinned by digest as well as tag (security review), so a re-pushed tag cannot change a release
# build. To update one, change the version above and its digest here together:
#   docker buildx imagetools inspect <image>:<tag>   (the first "Digest:" line, the multi-platform index)
ARG RUST_DIGEST=sha256:2775a09d208ff0d7c1f50490c45b62db929e87ba1dcbc3f2132ac71a704bcdd3
ARG NODE_DIGEST=sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
ARG PYTHON_DIGEST=sha256:935c3c5b12357a7e10caa9c1e6ca5692344d97cf229832ef584be2cec9fc03df

# ---- Version check: the version and build the About dialog shows (apps/api/src/shared/buildVersion.ts). The
# release workflow passes the tag and commit; a build from a checkout passes `git describe --tags --always` as
# MOBSIMLAB_BUILD (deploy/scripts/update does), as the checkout's history is not sent to the build. Without it the
# build stops here, at once, instead of making an image that calls itself "dev". This stage has no dependencies, so
# it runs and fails before the long compile stages get far.
FROM node:${NODE_VERSION}-bookworm-slim@${NODE_DIGEST} AS build-info
ARG MOBSIMLAB_VERSION=""
ARG MOBSIMLAB_BUILD=""
RUN set -eu; \
    if ! printf '%s' "${MOBSIMLAB_BUILD}" | grep -Eqx '[0-9a-f]{7,40}|v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?(-[0-9]+-g[0-9a-f]{4,40})?(-dirty)?'; then \
      echo "MOBSIMLAB_BUILD is \"${MOBSIMLAB_BUILD}\": pass the commit, for example" >&2; \
      echo "  --build-arg MOBSIMLAB_BUILD=\"\$(git describe --tags --always --match 'v*')\"" >&2; \
      echo "or build and switch with deploy/scripts/update, which does it for you." >&2; \
      exit 1; \
    fi; \
    if [ -z "${MOBSIMLAB_VERSION}" ] && printf '%s' "${MOBSIMLAB_BUILD}" | grep -Eqx '[0-9a-f]{7,40}'; then \
      echo "MOBSIMLAB_BUILD is only a commit, which does not say the version: pass git describe --tags as above" >&2; \
      echo "(it names the release too), or the release in MOBSIMLAB_VERSION." >&2; \
      exit 1; \
    fi; \
    if [ -n "${MOBSIMLAB_VERSION}" ] && ! printf '%s' "${MOBSIMLAB_VERSION}" | grep -Eqx 'v?[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?'; then \
      echo "MOBSIMLAB_VERSION is \"${MOBSIMLAB_VERSION}\", not a version such as 2026.11.3-alpha" >&2; exit 1; \
    fi; \
    printf '{"version":"%s","build":"%s"}\n' "${MOBSIMLAB_VERSION}" "${MOBSIMLAB_BUILD}" > /build-info.json

# ---- 0. Street routing, railway design and journey planner compiled to WebAssembly
FROM rust:${RUST_VERSION}-slim-bookworm@${RUST_DIGEST} AS wasm-build
ARG WASM_BINDGEN_VERSION=0.2.129
RUN apt-get update && apt-get install -y --no-install-recommends pkg-config libssl-dev && rm -rf /var/lib/apt/lists/*
RUN rustup target add wasm32-unknown-unknown \
 && cargo install wasm-bindgen-cli --version "${WASM_BINDGEN_VERSION}" --locked
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates crates
COPY tools/wasm tools/wasm
RUN tools/wasm/build-street-routing.sh && tools/wasm/build-street-geometry.sh && tools/wasm/build-rail-design.sh && tools/wasm/build-rail-sim.sh && tools/wasm/build-journey-planner.sh \
 && tools/wasm/build-mode-kits.sh \
 && tools/wasm/build-noise.sh \
 && tools/wasm/build-energy.sh \
 && tools/wasm/build-gtfs.sh \
 && tools/wasm/build-cargo-bike.sh \
 && tools/wasm/build-depot-layout.sh \
 && tools/wasm/build-api.sh

# ---- 1. Web SPA and API (Node) ------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim@${NODE_DIGEST} AS node-build
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY apps apps
# The vehicle side views the web app bundles (vehicles/_schematics/README.md).
COPY vehicles/_schematics vehicles/_schematics
COPY --from=wasm-build /src/apps/web/src/wasm apps/web/src/wasm
COPY --from=wasm-build /src/apps/api/wasm apps/api/wasm
# The version and build, checked in the build-info stage above. The web build bakes them into the About dialog;
# the API reads them from build-info.json (apps/api/src/config/build-info.ts) for clients that only talk to it (MCP).
COPY --from=build-info /build-info.json /tmp/build-info.json
ARG MOBSIMLAB_VERSION=""
ARG MOBSIMLAB_BUILD=""
RUN MOBSIMLAB_VERSION="${MOBSIMLAB_VERSION}" MOBSIMLAB_BUILD="${MOBSIMLAB_BUILD}" pnpm -r build \
 && pnpm --filter @mobsimlab/api deploy --prod --legacy /out/api \
 && cp /tmp/build-info.json /out/api/build-info.json \
 && cp -r apps/api/dist /out/api/dist \
 && rm -rf /out/api/wasm && cp -r apps/api/wasm /out/api/wasm \
 && cp -r apps/web/dist /out/web
# The licence and notice texts of the npm packages the API and the web app ship (tools/license-gate/third-party.mjs).
COPY tools/license-gate/third-party.mjs tools/license-gate/
RUN pnpm licenses list --prod --json > /tmp/npm-licenses.json \
 && mkdir -p /out/licences && node tools/license-gate/third-party.mjs npm /tmp/npm-licenses.json /out/licences/npm.json

# ---- 2. Rust kernels as a Python wheel --------------------------------------
FROM rust:${RUST_VERSION}-slim-bookworm@${RUST_DIGEST} AS rust-build
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv libstdc++6 && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/maturin && /opt/maturin/bin/pip install --no-cache-dir "maturin>=1.9,<2"
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates crates
RUN /opt/maturin/bin/maturin build --release -m crates/mobsim-py/Cargo.toml -o /wheels
# The licence and notice texts of the Rust crates built into the kernels and the WebAssembly modules (Node from the
# build-info stage, which needs nothing else built first).
COPY --from=build-info /usr/local/bin/node /usr/local/bin/node
COPY tools/license-gate/third-party.mjs tools/license-gate/
RUN cargo metadata --format-version 1 --locked > /tmp/cargo-metadata.json \
 && mkdir -p /licences && node tools/license-gate/third-party.mjs cargo /tmp/cargo-metadata.json /licences/cargo.json

# ---- 3. Python worker virtualenv --------------------------------------------
FROM python:${PYTHON_VERSION}-slim-bookworm@${PYTHON_DIGEST} AS py-build
COPY --from=ghcr.io/astral-sh/uv:0.11@sha256:77280f2f771df71f90786c314fe1bbc1e023feac652969bbf139c280babf2eb7 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /src/worker
COPY worker/pyproject.toml worker/uv.lock ./
RUN uv venv /app/venv && VIRTUAL_ENV=/app/venv uv sync --active --frozen --no-dev --no-install-project --extra sim --extra demand
COPY worker/src src
COPY --from=rust-build /wheels /wheels
RUN VIRTUAL_ENV=/app/venv uv pip install --no-deps . /wheels/*.whl

# ---- LOOM (GPL-3.0, University of Freiburg): lays out the Schematic tab's network map in the style of the transit
# maps (ADR-0025, ADR-0041 amendment). Built from a pinned commit; `loom` orders the lines on shared sections and
# `octi` lays the network out at 45° steps. They run as separate programs, never linked into MobSimLab.
FROM python:${PYTHON_VERSION}-slim-bookworm@${PYTHON_DIGEST} AS loom-build
ARG LOOM_COMMIT=1e4757838104d1e4d22186c9b77d5fc4b98681a0
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git g++ make cmake zlib1g-dev libbz2-dev \
 && rm -rf /var/lib/apt/lists/*
RUN git clone https://github.com/ad-freiburg/loom.git /loom \
 && cd /loom && git checkout "$LOOM_COMMIT" && git submodule update --init --recursive \
 && mkdir build && cd build && cmake .. -DCMAKE_BUILD_TYPE=Release && make -j"$(nproc)" loom octi \
 && mkdir -p /out && cp loom octi /out/ && cp /loom/LICENSE /out/LOOM-LICENSE

# ---- 4. Runtime ----------------------------------------------------------------
FROM python:${PYTHON_VERSION}-slim-bookworm@${PYTHON_DIGEST} AS runtime
ARG S6_OVERLAY_VERSION
ARG S6_NOARCH_SHA256
ARG S6_X86_64_SHA256
ARG S6_AARCH64_SHA256
ARG TARGETARCH
# Which commit the image was built from, so deploy/scripts/update can reuse an image and check what runs.
ARG MOBSIMLAB_BUILD=""
LABEL org.opencontainers.image.revision="${MOBSIMLAB_BUILD}"
LABEL org.opencontainers.image.source="https://github.com/homlo-bike/MobSimLab" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later" \
      org.opencontainers.image.title="MobSimLab"

# osmium-tool (GPL-3.0) and osm2pgsql (GPL-2.0) import a project's OpenStreetMap data (ADR-0046); they run as
# separate programs, never linked into MobSimLab. libgomp1 and libbz2-1.0: LOOM's loom and octi (stage loom-build).
# libatomic1: the eclipse-sumo wheel's netconvert and sumo link
# against libatomic.so.1, which the slim image lacks (road runs failed with "libatomic.so.1: cannot open shared
# object file"). The sumo program is built with its GUI libraries, so it also needs the system's X11 and OpenGL
# client libraries (libX11, libXext, libXrender, libGL) and libexpat, which the wheel does not bundle; nothing
# draws on a screen, they only have to load.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates xz-utils curl osmium-tool osm2pgsql \
      libgomp1 libbz2-1.0 libatomic1 libx11-6 libxext6 libxrender1 libgl1 libexpat1 fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

# s6-overlay (ISC). Each archive is checked against the SHA-256 pinned above.
RUN set -eu; \
    case "${TARGETARCH:-amd64}" in \
      amd64) a=x86_64; sum="$S6_X86_64_SHA256" ;; arm64) a=aarch64; sum="$S6_AARCH64_SHA256" ;; \
      *) echo "unsupported arch" >&2; exit 1 ;; \
    esac; \
    base="https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}"; \
    cd /tmp; \
    for f in "noarch $S6_NOARCH_SHA256" "$a $sum"; do \
      name="s6-overlay-${f% *}.tar.xz"; \
      curl -fsSLO "$base/$name"; echo "${f#* }  $name" | sha256sum -c -; \
      tar -C / -Jxpf "$name"; rm "$name"; \
    done; \
    apt-get purge -y curl xz-utils && apt-get autoremove -y

COPY --from=node-build /usr/local/bin/node /usr/local/bin/node
COPY --from=loom-build /out/loom /out/octi /usr/local/bin/
COPY --from=loom-build /out/LOOM-LICENSE /usr/share/doc/loom/LICENSE
COPY --from=node-build /out/api /app/api
COPY --from=node-build /out/web /app/web
COPY --from=py-build /app/venv /app/venv
# Fail the build, not a planner's road run, when a SUMO program cannot start (a shared library missing).
RUN /app/venv/bin/python -c "import os, subprocess, sumo; b = os.path.join(os.path.dirname(sumo.__file__), 'bin'); \
    [subprocess.run([os.path.join(b, x), '--version'], check=True, stdout=subprocess.DEVNULL) for x in ('netconvert', 'sumo')]"
COPY db/migrations /app/db/migrations
COPY tools/osm/mobsimlab-flex.lua tools/osm/tag_mapping.lua /app/osm/
COPY deploy/bin /app/bin
COPY deploy/s6/s6-rc.d /etc/s6-overlay/s6-rc.d
COPY LICENSE /app/LICENSE
COPY LICENSES /app/LICENSES
# THIRD_PARTY_LICENSES.txt: every third-party package's licence and notice texts (npm, Rust, Python), also served
# to the browser as /third-party-licenses.txt, which the About dialog links to.
COPY tools/license-gate/third-party.mjs /tmp/third-party.mjs
COPY --from=node-build /out/licences/npm.json /tmp/licences/npm.json
COPY --from=rust-build /licences/cargo.json /tmp/licences/cargo.json
RUN node /tmp/third-party.mjs python "$(echo /app/venv/lib/python3*/site-packages)" /tmp/licences/python.json \
 && node /tmp/third-party.mjs render /app/THIRD_PARTY_LICENSES.txt /tmp/licences/npm.json /tmp/licences/cargo.json /tmp/licences/python.json \
 && cp /app/THIRD_PARTY_LICENSES.txt /app/web/third-party-licenses.txt \
 && rm -rf /tmp/licences /tmp/third-party.mjs

RUN groupadd --system --gid 10001 mobsimlab \
 && useradd --system --uid 10001 --gid mobsimlab --home-dir /data --shell /usr/sbin/nologin mobsimlab \
 && mkdir -p /data && chown mobsimlab:mobsimlab /data

ENV PATH="/app/venv/bin:/command:${PATH}" \
    NODE_ENV=production \
    MOBSIMLAB_WEB_DIR=/app/web \
    MOBSIMLAB_PORT=8080 \
    MOBSIMLAB_OSM_STYLE_DIR=/app/osm \
    MOBSIMLAB_LOG_DIR=/data/logs \
    MOBSIMLAB_JOBS=queue \
    S6_READ_ONLY_ROOT=1 \
    S6_BEHAVIOUR_IF_STAGE2_FAILS=2 \
    S6_CMD_WAIT_FOR_SERVICES_MAXTIME=120000

USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD ["/app/bin/healthcheck"]
ENTRYPOINT ["/init"]
