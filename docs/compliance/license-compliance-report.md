# License compliance report

- Project licence (accepted 2026-10-27): **AGPL-3.0-or-later** for code; **CC BY 4.0** for vehicle catalogue, assumption library and documentation (ADR-0002)
- First written: 2026-10-27, as a review of the planned dependencies. Checked again on 2026-12-29 against `main` at `1f528ae` (section 0).
- The CI licence gate (`tools/license-gate`, policy in `policy.json`) checks every npm production, Cargo and worker Python dependency on each pull request; items marked **Verify** below are not covered by it and must be confirmed against the upstream licence or terms.
- This is an engineering assessment, not legal advice.

## 0. State on 2026-12-29

**In order**

- The project licence is the same everywhere: `LICENSE` holds the AGPL-3.0 text, and the root, API, web and desktop `package.json`, the Cargo workspace (inherited by every crate), the worker's `pyproject.toml` and every bundled plugin's manifest (`license`, with `dataLicense: CC-BY-4.0`) say `AGPL-3.0-or-later`.
- The licence gate passed on `1f528ae` (npm production dependencies, Cargo metadata, and the worker with its `sim` and `demand` extras). Its self-test checks that a GPL-2.0-only package is blocked.
- AequilibraE's attribution clause is met: the demand model's result carries its citation and the Demand section shows it (ADR-0019).
- The About dialog names the licence, links to the source code and credits OpenStreetMap; the image ships `LICENSE` at `/app/LICENSE` and LOOM's licence at `/usr/share/doc/loom/LICENSE`.

**Gaps found, and fixed on 2026-12-29 (Homlo)**

1. **CC BY 4.0 text was not in the repository.** Now in `LICENSES/CC-BY-4.0.txt`, with `LICENSES/README.md` saying which folders it covers and how to credit them.
2. **No third-party licence texts were shipped.** `tools/license-gate/third-party.mjs` now collects the licence and NOTICE files of every npm package, Rust crate and (in the image) Python package, and writes them once each into `THIRD_PARTY_LICENSES.txt`. The image keeps it at `/app/THIRD_PARTY_LICENSES.txt`; the image, the desktop app and the static viewer serve it as `/third-party-licenses.txt`, which About links to. The CI licence gate job builds it on every pull request. The desktop app's Python packages keep their own licence files in its bundled Python.
3. **The About dialog's component list** showed PostGIS as `GPL-2.0` and left out Eclipse SUMO and AequilibraE. Fixed: PostGIS `GPL-2.0-or-later`, SUMO `EPL-2.0 OR GPL-2.0-or-later`, AequilibraE `MIT with attribution`.
4. **AGPL section 13.** About linked to the repository's `main`. It now links to the commit or tag of the running build (`sourceUrl` in `apps/web/src/shell/about.ts`). Whoever runs a changed build for others must still publish that source.

**Still open**

**Data sources added since 2026-10-27 were not listed** in section 6; they are added below, with **Verify** where the terms have not been confirmed. Older **Verify** items (Copernicus DEM wording, OpenFreeMap styles, Elevation-API.eu, Mobility Database, Transit Costs Project, OC4IDS) are still open.

## 1. Compatibility rules used

| Dependency licence | Linked into AGPL code | Shipped as separate program in image | Notes |
|--------------------|----------------------|--------------------------------------|-------|
| MIT, BSD-2/3, ISC, Zlib, 0BSD, Unlicense, CC0 | ✅ | ✅ | Keep notices |
| Apache-2.0 | ✅ (one-way into GPLv3/AGPLv3) | ✅ | Reproduce NOTICE files |
| MPL-2.0 | ✅ (file-level) | ✅ | Keep MPL files under MPL |
| LGPL-2.1+/3.0 | ✅ | ✅ | Allow relinking (automatic for dynamic libs/Python) |
| GPL-3.0(-or-later), GPL-2.0-or-later | ✅ (combined work under AGPLv3 via §13 / upgrade) | ✅ | |
| AGPL-3.0 | ✅ | ✅ | |
| GPL-2.0-only | ❌ | ✅ (mere aggregation) | Not linkable |
| EPL-2.0 with GPL secondary licence | ✅ via secondary licence | ✅ | Without secondary licence: ❌ for linking |
| EPL-2.0 without secondary | ❌ for linking | ✅ | |
| SSPL, BSL, Commons Clause, Elastic | ❌ | ❌ | Not open source |
| CC BY-NC / CC BY-NC-SA (data) | n/a | ❌ bundled; ⚠️ optional user-enabled with warning | Non-commercial conflicts with "free for any use" |
| Proprietary service ToS | n/a | ⚠️ optional, user-supplied key, off by default | |

## 2. Frontend (bundled into the SPA)

| Component | Licence | Status |
|-----------|---------|--------|
| React, React DOM | MIT | ✅ |
| TypeScript (build) | Apache-2.0 | ✅ |
| Vite (build) | MIT | ✅ |
| MapLibre GL JS | BSD-3-Clause | ✅ |
| deck.gl / luma.gl | MIT | ✅ |
| TanStack React Query | MIT | ✅ |
| Zustand | MIT | ✅ |
| Tailwind CSS | MIT | ✅ |
| shadcn/ui (copied components), Radix UI | MIT | ✅ Keep MIT headers in copied files |
| Turf.js | MIT | ✅ |
| d3-shape and other d3 modules | ISC | ✅ |
| react-hook-form | MIT | ✅ |
| Zod | MIT | ✅ |
| Pino (browser) | MIT | ✅ |
| i18next, react-i18next | MIT | ✅ |
| DOMPurify | MPL-2.0 OR Apache-2.0 | ✅ (choose Apache-2.0) |
| lucide-react (icons used by shadcn) | ISC | ✅ |

## 3. Backend (Node.js)

| Component | Licence | Status |
|-----------|---------|--------|
| Node.js runtime | MIT (+ bundled deps) | ✅ |
| NestJS packages | MIT | ✅ |
| Kysely | MIT | ✅ |
| node-postgres (`pg`) | MIT | ✅ |
| proj4js (`proj4`, coordinate systems of uploaded population files) | MIT | ✅ |
| polygon-clipping (merging the automatic project area's circles and bands), with splaytree (MIT) and robust-predicates (Unlicense) | MIT | ✅ |
| node-pg-migrate | MIT | ✅ |
| pg-boss | MIT | ✅ |
| openid-client | MIT | ✅ |
| Winston | MIT | ✅ |
| helmet | MIT | ✅ |
| @nestjs/throttler | MIT | ✅ |
| csrf-csrf | ISC | ✅ |
| country-coder (`@rapideditor/country-coder`, country borders shipped for offline country look-ups) with which-polygon, rbush, quickselect and lineclip | ISC | ✅ |
| Ajv | MIT | ✅ |
| msgpackr | MIT | ✅ |

## 4. Worker (Python) and Rust crates

| Component | Licence | Status |
|-----------|---------|--------|
| CPython | PSF-2.0 | ✅ |
| Eclipse SUMO (libsumo, netconvert, tools) | `EPL-2.0 OR GPL-2.0-or-later` | ✅ Verified 2026-10-27 (1.28.0). In-process libsumo used under GPL-2.0-or-later. |
| AequilibraE | MIT text + added clause: "Reference to the software has to be made in all documentation for work developed with the software" | ✅ Verified 2026-10-27. Compatible; non-OSI variant, allowlisted by name. Obligation: automatic citation in reports/exports and `ATTRIBUTION` (ADR-0019) |
| NumPy, SciPy, pandas | BSD-3-Clause | ✅ |
| PyArrow / Apache Arrow | Apache-2.0 | ✅ |
| pydantic | MIT | ✅ |
| structlog | MIT OR Apache-2.0 | ✅ |
| openmatrix (OMX) | Apache-2.0 | ✅ |
| h3 (Python/C) | Apache-2.0 | ✅ |
| psycopg 3 | LGPL-3.0 | ✅ |
| PyO3 | MIT OR Apache-2.0 | ✅ |
| petgraph | MIT OR Apache-2.0 | ✅ |
| pathfinding | MIT OR Apache-2.0 | ✅ |
| osm2streets, osm2lanes, streets_reader, abstutil, geom, osm-reader (git, A/B Street) | Apache-2.0 (repository `LICENSE`; no `license` field in `Cargo.toml`) | ✅ Verified 2026-11-23. Listed by name in the gate policy (ADR-0047) |
| muv-osm and its `muv-*` dependencies (git, GitLab) | MPL-2.0 | ✅ Verified 2026-11-23 (ADR-0047) |
| rayon, serde, tracing | MIT OR Apache-2.0 | ✅ |
| proptest (test) | MIT OR Apache-2.0 | ✅ |

## 5. Tools shipped in the image (separate programs)

| Tool | Licence | Status |
|------|---------|--------|
| PostgreSQL (separate container) | PostgreSQL License | ✅ |
| PostGIS (separate container) | GPL-2.0-or-later | ✅ Separate program |
| `imresamu/postgis` image (multi-arch build of the `postgis/postgis` Dockerfiles) | MIT (Dockerfile) + contents | ✅ |
| GDAL/OGR | MIT (some drivers other licences) | ✅ Build without non-free drivers |
| osmium-tool | GPL-3.0 (verified 2026-10-27) | ✅ Separate program |
| libosmium | BSL-1.0 | ✅ |
| osm2pgsql | GPL-2.0-or-later | ✅ Separate program |
| LOOM (`loom`, `octi`; University of Freiburg) | GPL-3.0 (verified 2026-12-13) | ✅ Separate program |
| MobilityData GTFS Validator | Apache-2.0 | ✅ |
| OpenJDK runtime (jlink) | GPL-2.0 with Classpath Exception | ✅ Separate runtime |
| s6-overlay | ISC | ✅ |
| Debian base image packages | Mixed FOSS | ✅ SBOM lists all |

## 6. Data sources

| Source | Licence / terms | Default | Obligations |
|--------|-----------------|---------|-------------|
| OpenStreetMap | ODbL 1.0 | On | "© OpenStreetMap contributors" on all maps/exports; share-alike for publicly distributed **derived databases**; produced works (maps, images) need attribution only |
| OpenFreeMap (tiles/styles) | Free service; OSM data ODbL; OpenMapTiles schema BSD-3 / CC-BY for styles (**Verify** per style) | On | OpenFreeMap + OpenMapTiles + OSM attribution |
| WorldPop | CC BY 4.0 | On | Attribution |
| GHSL (JRC) | CC BY 4.0 | On | Attribution |
| Copernicus DEM GLO-30 | Copernicus DEM licence (free, attribution) — **Verify** wording | On | Attribution |
| SRTM | Public domain (USGS) | Fallback | Courtesy attribution |
| Sentinel-2 cloudless 2016 (EOX) | CC BY 4.0 | On | EOX attribution text |
| NASA GIBS imagery (HLS, VIIRS) | NASA data, no restrictions on use; HLS Sentinel-2 contains modified Copernicus Sentinel data (free and open) | On (bundled plugin `org.mobsimlab.nasa-gibs`) | Acknowledge NASA GIBS; Copernicus and USGS credits in the attribution |
| Sentinel-2 cloudless 2018+ (EOX) | CC BY-NC-SA 4.0 | **Off** | Admin must acknowledge non-commercial terms; commercial users need EOX licence |
| Esri World Imagery | Esri terms of use, ArcGIS API key (ArcGIS Location Platform) | **Off** until an Admin saves a key and accepts Esri's terms (bundled plugin `org.mobsimlab.esri-imagery`) | Admin-supplied key kept on the server; "Powered by Esri" and "Esri, Maxar, Earthstar Geographics, and the GIS User Community" on the map; tiles passed through, not stored (the browser keeps them no longer than Esri's own max-age) |
| Panoramax street photos | Each photo's own open licence, mostly CC BY-SA 4.0 or Etalab 2.0 (both allow mapping from the photos) | On (bundled plugin `org.mobsimlab.panoramax`), no key | The panel shows each photo's author and licence with a link to it on Panoramax, and credits Panoramax; pictures passed through the API, not stored, not saved with projects or in `.mslab` exports |
| Catalogue of public map services (list from Open Infra Studio, `assets/servers/world.json`) | List: GPL-3.0-only, compatible with AGPL-3.0 (GPLv3 §13); it is shipped as `apps/web/src/admin/map-services.generated.json` with its source and commit. Each service: its own licence and terms | Offered to Admins only; nothing is added until an Admin presses Add | Source and licence of the list named in the file, the Configure window and the user guide; each row shows the service's licence, terms link and credit; the Admin accepts the terms by adding it; tiles passed through, not stored |
| OpenStreetMap via the Overpass API | ODbL 1.0; the public Overpass servers' usage policy | On, for project areas up to `MOBSIMLAB_OSM_OVERPASS_MAX_KM2` | As OpenStreetMap; keep within the servers' usage policy |
| Geofabrik and openstreetmap.fr extracts (`.osm.pbf`) | ODbL 1.0 (OpenStreetMap data) | On, for larger areas (`MOBSIMLAB_GEOFABRIK_URL`, `MOBSIMLAB_OSM_EXTRACT_MIRRORS`) | As OpenStreetMap |
| Terrain Tiles on AWS (Tilezen, terrarium) | Open data from several sources, each with its own credit line (**Verify** the list) | On where GLO-30 cannot be read (`MOBSIMLAB_TERRAIN_TILES`) | Credit the sources the tiles come from |
| Meta High Resolution Population Density Maps (HRSL) | CC BY 4.0 (**Verify**) | On, after WorldPop and GHSL (`MOBSIMLAB_HRSL`) | Attribution |
| GEBCO grid through the Open Topo Data API | GEBCO terms of use, free with attribution (**Verify**); Open Topo Data public API limits | On, for ferry route water depths (`MOBSIMLAB_GEBCO`) | Credit GEBCO; respect the API's rate limits |
| OpenTopoMap, mundialis and Ellipsis Drive map layers | OpenTopoMap: CC BY-SA 3.0 with OSM data under ODbL; mundialis and Ellipsis Drive: per layer (**Verify**) | On (`MOBSIMLAB_MAP_LAYER_DEFAULTS`); Admins can hide each | Credit line of each layer |
| Open-Meteo (historical weather for the project's climate) | Data CC BY 4.0; the free API is for non-commercial use, commercial use needs a key | On; key `openmeteo_api_key` for commercial use | "Weather data by Open-Meteo.com" |
| Open-Elevation (public API) | Service; software GPL-2.0 | Optional | Respect rate limits |
| Elevation-API.eu | Service terms **Verify** | Optional | |
| Mobility Database catalog | **Verify** catalog data licence; individual feeds have own licences | Optional | Record each feed's licence in Source registry |
| GTFS feeds | Per feed | User | Per feed |
| GBFS feeds | Per feed (often CC0/ODbL/custom) | User | Per feed |
| Transit Costs Project | **Verify** (NYU Ultraviolet dataset record) | Link only | Do not bundle until confirmed |
| World Bank Open Data | CC BY 4.0 | Optional | Attribution |
| OC4IDS schema | Open Contracting schema licence **Verify** (Apache-2.0 expected) | Optional | |
| Nager.Date | Code MIT; public API free | On | Attribution recommended |
| Weather APIs | Varies; many free tiers non-commercial | Off | Per provider |
| OpenRouteService API | Service terms, key and quotas; data ODbL | Off | Comparison only |
| CAMARA Population Density API | Spec Apache-2.0; data under operator contract | Off | Per contract |
| Vehicle specifications (manufacturer documents) | Facts cited, no copying of text/images | — | Cite source; trademark notice |
| Methodology sources (EU CBA Guide, EU Handbook on External Costs, TCQSM, TSI PRM) | Cited references; values are facts with citation | — | Cite; do not reproduce documents |

## 7. Generated compliance artefacts (planned CI)

| File | Generated from |
|------|----------------|
| `LICENSE` | AGPL-3.0 text (static) |
| `LICENSES/` | SPDX texts for CC-BY-4.0 and all third-party licences (REUSE layout) |
| `NOTICE` | Project notice + concatenated NOTICE files of Apache-2.0 dependencies (from SBOM) |
| `THIRD_PARTY_LICENSES.md` | CycloneDX SBOMs of npm (`@cyclonedx/cyclonedx-npm`), Python (`cyclonedx-py`), Rust (`cargo-cyclonedx`), image (`syft`) merged and rendered |
| `ATTRIBUTION` | Source registry (data sources, methods, vehicle specs) rendered with required credit lines |
| `SECURITY.md` | Template + supported versions table |
| `PRIVACY.md` | Template from data inventory in 05 §3.10 |
| About / Licenses / Attribution pages | Same data, served by the API |

**Licence gate (in CI):** `tools/license-gate/policy.json` holds the allowed licences (MIT, BSD-*, ISC, Apache-2.0, MPL-2.0, LGPL-*, GPL-2.0-or-later, GPL-3.0*, AGPL-3.0*, PSF-2.0, BSL-1.0, Zlib, CC0-1.0, CC-BY-4.0, Unlicense, PostgreSQL, Unicode and others) and, by name, the packages whose metadata has no standard licence. Anything else fails CI until an ADR approves it. `pnpm licenses list --prod`, `cargo metadata` and `pip-licenses` feed the gate. REUSE lint and per-file SPDX headers are not in place yet.

## 8. Open items before implementation

1. ~~Verify SUMO licence~~ Done 2026-10-27: `EPL-2.0 OR GPL-2.0-or-later`, libsumo in-process.
2. ~~Verify AequilibraE licence~~ Done 2026-10-27: MIT plus attribution clause (see §4).
3. ~~Verify LOOM licence~~ Done 2026-10-27: GPL-3.0, separate program. osm2pgsql (GPL-2.0-or-later) and MobilityData GTFS Validator (Apache-2.0) also confirmed.
4. Verify Transit Costs Project, Mobility Database catalog and Elevation-API.eu terms.
5. Confirm OpenFreeMap style licences.
6. ~~Product owner confirms AGPL-3.0-or-later (ADR-0002)~~ Done 2026-10-27. CC BY 4.0 for catalogue and assumption data follows ADR-0002.
