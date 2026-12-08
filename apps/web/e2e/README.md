# Screenshot tests

Playwright opens the Damascus example project (`examples/projects`) in the static viewer, built with every tab
(`--mode visual`, see `src/static/mode.ts`), and compares each main tab with the screenshot kept in
`__screenshots__/<device>/`: Simulator (with service lines, tracks and stations shown, and a close-up of the
trams), Create, Schematic, GIS, Tables and Preferences, plus the projects home. Each runs four times: desktop and
phone, light and dark.

The basemap is replaced by a plain background, so nothing comes from the internet and the screenshots change
only when MobSimLab draws something differently.

## Run them

The screenshots are kept from the Playwright container image of the version in `package.json`; take and compare
them there, or fonts and drawing differ:

```bash
tools/wasm/build-*.sh                        # the WebAssembly engines, as for pnpm build
pnpm --filter @mobsimlab/web build:visual    # writes apps/web/dist-visual
docker run --rm --ipc=host -v "$PWD:/work" -w /work/apps/web \
  mcr.microsoft.com/playwright:v1.63.0-noble npx playwright test
```

## When a test fails

The CI job uploads the artifact `screenshots`: open `playwright-report/index.html` to see the kept screenshot,
the new one and their difference side by side.

- **A bug**: fix it; the test passes again.
- **A change that was meant** (a new button, a new colour): take the screenshots again with
  `npx playwright test --update-snapshots` in the container above, look at each changed file in the pull request,
  and commit them. CI also keeps the screenshots it took where none was kept yet in the same artifact
  (`e2e/__screenshots__`).

## Movement checks

Whether lines and vehicles follow their tracks and streets, at their speed, without jumps or collisions, and
whether every vehicle stays on the map (no vehicle appears or disappears, also at a depot), is
checked on the replay data rather than on screenshots: `test/movementChecks.test.ts` (rail and street lines, as
the Simulator replays them) and `worker/tests/movement.py` (road runs). See `docs/testing/visual-review.md` for
the review a person does after each update.
