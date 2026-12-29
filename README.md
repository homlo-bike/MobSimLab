<p align="center">
  <img src="docs/images/logo.svg" alt="MobSimLab logo" width="120" height="120">
</p>

<h1 align="center">MobSimLab</h1>

<p align="center">Mobility Simulator Lab: plan, simulate and test public transport.</p>

<p align="center">
  <b>English</b> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.pt.md">Português</a> ·
  <a href="README.zh.md">中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ar.md">العربية</a> ·
  <a href="README.hi.md">हिन्दी</a>
</p>

MobSimLab is an open-source, self-hosted web app for public transport planning, GIS analysis and operations simulation. Draw bus, tram, metro and rail lines on the real street and terrain data, test whether they run on time and fit their passengers, and see what they cost, what they bring and whether the project is worth it.

![The street line tool: a BRT line drawn on the streets, with its length, stops, cycle time, vehicles needed and reliability in the side panel](docs/images/street-line-editor.png)

## What it does

**Draw the network**

- **Street lines**: bus, BRT, trolleybus and intercity bus lines routed on OpenStreetMap streets. [Guide](docs/user/street-line-tool.md)
- **Railways**: tram, light rail, metro, commuter, regional, intercity and high-speed lines with stations, tracks, switches and crossings, all to scale. [Guide](docs/user/railway-tool.md)
- **Vehicles and fleet**: a sourced vehicle catalogue, plus the project's own vehicles and its list of individual vehicles. [Guide](docs/user/vehicles-and-fleet.md)

**Test it**

- **Sim Lab**: do the rail lines fit the tracks, do the trains and buses run on time, do small delays die out, and does everyone fit in the vehicles. [Guide](docs/user/simulator.md)
- **Road simulation**: street lines run in traffic with Eclipse SUMO, from their depots and back, with a replay. [Guide](docs/user/road-simulation.md)
- **Multi-year runs**: every simulation year (10 by default, up to 60) runs by day type (weekday, Saturday, Sunday, public holiday) with the project's calendar and climate. [ADR-0020](docs/adr/0020-multi-year-day-types.md)
- **Journey planner**: door-to-door times from A to B through the day, step-free if asked, by bicycle or car to the first station, with the fare. [Guide](docs/user/journey-planner.md)

**Analyse it**

- **Schematic**: the lines as a transport map and as strip maps, exported as SVG, PNG or PDF. [Guide](docs/user/schematic.md)
- **GIS**: how streets are shared, walk coverage and stop spacing, access to opportunities, population, regions and the noise map. [Streets](docs/user/gis-streets.md), [walk](docs/user/gis-walk.md), [access](docs/user/gis-access.md), [population](docs/user/gis-population.md), [regions](docs/user/gis-regions.md)
- **Tables**: network and fleet figures, timetables with vehicle blocks (CSV, PDF and GTFS downloads), costs, benefits, fare revenue and scenario comparison. [Network](docs/user/network-tables.md), [costs](docs/user/cost-tables.md), [benefits](docs/user/benefit-tables.md), [fares](docs/user/fare-revenue.md)
- **Demand model**: a four-step weekday forecast (generation, distribution, mode choice and assignment) run with AequilibraE. [Guide](docs/user/demand-model.md)
- **Appraisal**: economic and financial net present value, rates of return, benefit-cost ratio, multi-criteria analysis, sensitivity and Monte Carlo ranges. [Guide](docs/user/appraisal.md)

**Share and extend it**

- **Story map**: chapters that each set the map view, layers and a text, presented full screen. [Guide](docs/user/story-map.md)
- **Projects**: share a project with others, make it public to everyone signed in to the instance, or save it as a `.mslab` file. A deleted project stays in the bin for 30 days, where its Owner can restore it. [Project files](docs/user/project-files.md)
- **Static viewer**: a website with no server that shows saved projects read-only, ready for Cloudflare Pages. [Guide](docs/user/static-viewer.md)
- **Plugins**: bundled plugins add cable cars, ferries, cargo bikes, energy and emissions, GTFS import and export and the noise map; Admins can install more, which run in a sandbox. [Bundled plugins](plugins/README.md), [writing plugins](docs/plugins/README.md)
- **AI agents**: connect Claude or another MCP app to build scenarios and check them against the 15-minute walk rule. [Guide](docs/user/ai-agents.md)
- **32 languages** in the app.

## Screenshots

| | |
|---|---|
| ![Schematic network map with metro, regional rail and bus lines, tariff zones and station symbols](docs/images/schematic-network-map.png) | ![Timetables tab with vehicle blocks per line and the departures of a bus line on a Sunday](docs/images/timetables.png) |
| **Schematic**: the network map, with strip maps and SVG, PNG and PDF export | **Timetables**: vehicle blocks and departures per day type |
| ![Appraisal summary with net present value, benefit-cost ratio, rate of return, benefits against costs and the Monte Carlo spread](docs/images/appraisal.png) | ![GIS walk coverage map showing how far residents live from a stop, from green to red](docs/images/walk-coverage.png) |
| **Appraisal**: is the project worth it, and how sure is the result | **Walk coverage**: who lives within a short walk of a stop |
| ![Noise map showing L_den levels along a line and the buildings beside it](docs/images/noise-map.png) | |
| **Noise map**: L_den and L_night from the planned service, screened by buildings and terrain | |

## Quick start

```bash
deploy/scripts/init-secrets          # random database passwords in deploy/secrets (never committed)
cp .env.example .env                 # set MOBSIMLAB_VERSION, MOBSIMLAB_PUBLIC_URL and the OIDC provider
docker compose pull                  # ready-made image from ghcr.io, nothing to build
docker compose up -d                 # three containers: mobsimlab, mobsimlab-worker (simulations) and postgres
open http://localhost:8080
```

The secrets you create are two database passwords, `db_password` for MobSimLab's database roles and `db_admin_password` for PostgreSQL's superuser, both in `deploy/secrets` (`deploy/scripts/init-secrets` makes them; set `MOBSIMLAB_SECRETS_PATH` in `.env` to keep them elsewhere). On its first start the mobsimlab container creates the roles and the database with the superuser, then applies the migrations; it uses the superuser again only when `db_password` changes, so you may take `db_admin_password` away from the mobsimlab service once it runs. `session_secret` and `master_key` are optional and used only when you provide them as Docker secrets (see `.env.example`); without `session_secret` a random key is made at each start, so people reload the page after a restart. API keys and map service passwords that Admins save are stored encrypted with `master_key`; without it MobSimLab makes its own key on the first start and keeps it in the `mobsimlab-data` volume, apart from the database, so back up both volumes. Installs from 2026.11.1-alpha keep their four database passwords with `COMPOSE_FILE=compose.yaml:deploy/compose.separate-db-passwords.yaml` in `.env`.

Each release publishes a ready-made image for Intel/AMD and ARM servers to `ghcr.io/homlo-bike/mobsimlab`, tagged with its version only (for example `2026.12.28`; there is no `latest` tag). Set that version as `MOBSIMLAB_VERSION` in `.env` before pulling; to update, change it to the newer version and run `docker compose pull && docker compose up -d`. To run a build of this checkout instead, run `deploy/scripts/update` (the latest main) or `deploy/scripts/update <branch, tag or commit>`: in one step it builds the image from exactly that commit with its version and commit stamped in, backs up the database to `data/backups`, switches to the new image and keeps it in `.env` (`MOBSIMLAB_IMAGE`), waits until it is healthy and checks the version it reports, and goes back to the previous image if anything fails. Each run is logged in `data/updates`. An image build without its version stops at once, so About never shows a wrong one. To keep a test instance on the latest main by itself, without updating while people or simulation runs are at work, see [docs/user/auto-update.md](docs/user/auto-update.md).

Releases are made by pushing a version tag (`git tag -s v2026.12.28 -m "MobSimLab 2026.12.28" && git push origin v2026.12.28`). The **Release image** workflow builds, smoke-tests and publishes the image. The **Release desktop** workflow creates the GitHub release as a pre-release and attaches the desktop installers.

### Desktop app

The desktop app for Windows, macOS (Apple Silicon) and Linux runs MobSimLab on your own computer without an account, or connects to a MobSimLab server with its single sign-on. Download it from the [releases](https://github.com/homlo-bike/MobSimLab/releases). See [docs/user/desktop.md](docs/user/desktop.md).

### Sign-in and first setup

MobSimLab has no local passwords; people sign in with an OpenID Connect provider (Keycloak, Authentik, Entra ID, Google and others).

1. Register MobSimLab with your provider as a web application. Redirect URI: `<MOBSIMLAB_PUBLIC_URL>/api/auth/callback`. Post-logout redirect URI: `<MOBSIMLAB_PUBLIC_URL>/`.
2. Put the issuer URL and client ID in `.env` (`MOBSIMLAB_OIDC_ISSUER`, `MOBSIMLAB_OIDC_CLIENT_ID`). If the provider gave you a client secret, paste it into `deploy/secrets/oidc_client_secret`.
3. Name the first Owner in `.env`: `MOBSIMLAB_BOOTSTRAP_OWNER_EMAIL` (an e-mail the provider has verified) or `MOBSIMLAB_BOOTSTRAP_OWNER_SUBJECT` (the provider's user ID). Start the stack. The instance starts in **setup mode**: only that person can sign in, becomes **Owner**, and everyone else is refused until the Owner presses **Finish setup**. The setup wizard asks for the instance name, who may sign up (sign-up rules, default role and IdP group mappings) and the basemaps that need a key or a service (Esri World Imagery, WMS, WMTS and XYZ layers); all of it can be changed later in Administration. Without either setting MobSimLab refuses to start while it has no Owner (the log says which setting is missing), so nobody else at the provider can claim the instance first. The desktop app is exempt: its local Owner signs in without a provider.
4. After setup, new users wait for approval (auto-registration is off by default). Owners and Admins handle this under **Administration** in the account menu: approve or reject people, change roles (Restricted suspends an account without deleting it), set sign-up rules (auto-registration, allowed e-mail domains and IdP groups) and map IdP groups to roles. Only an Owner can create Owners or Admins, and the last Owner cannot be removed.
5. Behind a TLS reverse proxy, set `MOBSIMLAB_TRUSTED_PROXIES` to the proxy's address so sign-in rate limits (10 per minute per client by default) and audit records see the real client address, and browsers that arrive over plain http are sent to https. See [docs/user/reverse-proxy.md](docs/user/reverse-proxy.md) for an nginx example.
6. Profile pictures come from the provider's standard `picture` claim (in the `profile` scope). MobSimLab fetches the picture on the server at each sign-in, and again within the hour while the person uses the app, so a changed picture shows up without signing out; the browser only ever loads it from MobSimLab. Keycloak and Google send the claim when the user has a picture. In Authentik, add a scope mapping with the scope name `profile` and the expression `return {"picture": request.user.avatar}`, and select it on the MobSimLab provider next to the default ones. Without the claim, people see their initials.

**AI agents:** Owners, Admins and Editors can connect Claude or another MCP app at `<MOBSIMLAB_PUBLIC_URL>/mcp`. The instance must be reachable over HTTPS from the AI app, and `MOBSIMLAB_PUBLIC_URL` must be the address the app uses. See [docs/user/ai-agents.md](docs/user/ai-agents.md).

**Static viewer:** `pnpm build:static` builds the read-only website. See [docs/user/static-viewer.md](docs/user/static-viewer.md).

Lost the Owner account? Run `docker compose exec mobsimlab /app/bin/mobsimlab admin reset-owner`. This demotes the current Owner to Admin, signs them out, returns the instance to setup mode and records the action in the audit log. Only the person named by `MOBSIMLAB_BOOTSTRAP_OWNER_EMAIL` or `_SUBJECT` can then claim it, and never a Restricted account.

## Documentation

**Using MobSimLab**

- Drawing: [street lines](docs/user/street-line-tool.md), [railways](docs/user/railway-tool.md), [vehicles and fleet](docs/user/vehicles-and-fleet.md), [other projects as map layers](docs/user/other-projects.md)
- Testing: [Sim Lab](docs/user/simulator.md), [road simulation](docs/user/road-simulation.md), [journey planner](docs/user/journey-planner.md), [demand model](docs/user/demand-model.md)
- Analysing: [schematic](docs/user/schematic.md), GIS ([map data](docs/user/gis-map-data.md), [streets](docs/user/gis-streets.md), [walk](docs/user/gis-walk.md), [access](docs/user/gis-access.md), [population](docs/user/gis-population.md), [regions](docs/user/gis-regions.md)), tables ([network](docs/user/network-tables.md), [costs](docs/user/cost-tables.md), [benefits](docs/user/benefit-tables.md), [fares](docs/user/fare-revenue.md)) and [appraisal](docs/user/appraisal.md)
- Sharing: [project files](docs/user/project-files.md), [story map](docs/user/story-map.md), [static viewer](docs/user/static-viewer.md), [AI agents](docs/user/ai-agents.md), [desktop app](docs/user/desktop.md)

**Running an instance**

- [Reverse proxy and TLS](docs/user/reverse-proxy.md), [automatic updates of a test instance](docs/user/auto-update.md) and [database maintenance](docs/user/database-maintenance.md)
- Every setting, with its default, is explained in [`.env.example`](.env.example); the services are in [`compose.yaml`](compose.yaml)
- [Checklist before deploying a release](docs/releases/deploy-checklist.md) and [release notes](docs/releases/README.md)
- [API reference](docs/api/README.md) for scripts and other apps, with API tokens

**Extending and developing**

- [Bundled plugins](plugins/README.md) and [writing plugins](docs/plugins/README.md)
- [Architecture](docs/architecture/README.md), [challenged assumptions](docs/architecture/00-challenged-assumptions.md) and [Architecture Decision Records](docs/adr/README.md)
- [UI and text standard](docs/ui-standard.md), [visual review](docs/testing/visual-review.md) and [run benchmark](docs/testing/run-benchmark.md)
- Security: [policy](SECURITY.md), [threat model](docs/security/threat-model.md) and [alpha release review](docs/security/alpha-release-review.md)
- Spike reports: [S1 co-simulation](docs/spikes/s1-cosimulation.md), [S2 rail kernel performance](docs/spikes/s2-rail-kernel-performance.md), [S3 OSM import](docs/spikes/s3-osm-import.md)

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) first, and follow the [code of conduct](CODE_OF_CONDUCT.md). Report security issues as described in [SECURITY.md](SECURITY.md). [ACCESSIBILITY.md](ACCESSIBILITY.md) sets out the accessibility target and the known limitations.

## Licence

The code is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE). If you run a changed version for others over a network, offer them its source code (AGPL section 13). The vehicle catalogue, the assumption library and the documentation are licensed under CC BY 4.0.

MobSimLab uses open-source components and open data under their own licences; the [licence compliance report](docs/compliance/license-compliance-report.md) lists them, and every dependency is checked against an allowed list in CI (`tools/license-gate`). The map credits the data it shows, such as © OpenStreetMap contributors (ODbL).
