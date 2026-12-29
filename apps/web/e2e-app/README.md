# End-to-end test of the one-Run workflow

One Playwright test (`one-run.spec.ts`) drives the whole app, with its real database, API and simulation worker,
along the path a planner takes once a network is drawn:

1. Open a project file from the projects home.
2. In Sim Lab, Run a full simulation of the scenario shown ("Today").
3. Tables shows the service that Run's timetable runs, line by line, T5 included, and names the scenario shown.
4. Switch to the second scenario ("Without T5"): nothing was worked out for it yet, so Tables shows none of the
   first scenario's figures, and says this scenario has not been Run yet.
5. Run it in Sim Lab: its timetable has fewer trips, the saved simulation carries its name, and Tables shows the
   same lines as before but T5.
6. Switch back: Tables shows the first scenario's service again, value for value, without a new Run.

The project is the Damascus example (`examples/projects`), with a second scenario added by `fixture.ts`: every
object of the network belongs to both scenarios, except the tram line T5, which stays in "Today" only. The
project file is built from the example each time the test starts, so it follows the example.

The map data the app fetches for this area (streets, places, buildings and elevation) comes with the project
file, from `fetched/`, as a saved project brings what it fetched. Without it every tile the app asks for fails
only after about 20 seconds, and a Run waits for them. When the example changes area, record the data again,
online (about 10 minutes); `record.spec.ts` runs only then:

```bash
E2E_RECORD=1 pnpm --filter @mobsimlab/web test:app record
```

Drawing the network by mouse is not part of this test: the drawing tools have their own tests, and clicks on a
map make an end-to-end test slow and fragile.

## Sources of the kept data

`fetched/` holds data from these sources, under their terms:

- Streets, places and buildings: © OpenStreetMap contributors, under the Open Database Licence (ODbL 1.0),
  https://www.openstreetmap.org/copyright.
- Heights: Copernicus DEM GLO-30, © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided
  under COPERNICUS by the European Union and ESA.
- Country figures: World Bank World Development Indicators (CC BY 4.0) and Our World in Data, energy dataset
  (Ember; Energy Institute; CC BY 4.0). Climate: Open-Meteo (CC BY 4.0). Public holidays: Nager.Date.

## What it does not cover

Nothing comes from the internet: the basemap, OpenStreetMap, population maps, elevation and World Bank figures
are all refused. So the Run leaves out **Ridership estimates** (the demand model needs population and the
country's figures) and **Simulate street peaks** and **Count vehicle conflicts** (they need SUMO, which the
test's worker does not install). The deploy checklist (`docs/releases/deploy-checklist.md`) covers those by hand
on the test instance.

## Run it

`stack.ts` starts everything, as the desktop app's local mode does (`desktop/src/local.ts`): PostGIS in a Docker
container, the database set-up and migrations, the API (which serves the built web app) and one worker, all on
127.0.0.1. It needs Docker and these builds of this checkout:

```bash
tools/wasm/build-*.sh                                   # the WebAssembly engines, as for pnpm build
pnpm --filter @mobsimlab/web build:server build:compute build:report build:runs
pnpm -r build                                           # the API and the web app
(cd worker && uv sync --frozen --no-dev && uv pip install "maturin>=1.9,<2" \
  && uv run --no-sync maturin develop --release -m ../crates/mobsim-py/Cargo.toml)
pnpm --filter @mobsimlab/web exec playwright install chromium   # once
pnpm --filter @mobsimlab/web test:app
```

The logs of the API, the worker, the database and the browser's console are written to `apps/web/test-results/app-logs/`; CI keeps them,
with the screenshot of a failed step, in the artifact `end-to-end`.
