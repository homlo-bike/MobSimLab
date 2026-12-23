# Vehicle catalogue

Licence: **CC BY 4.0** (see `CONTRIBUTING.md`). Manufacturer, model and operator names are trademarks of their owners and are used for identification only. Values are facts taken from the sources in `_sources/sources.yaml`; no brochure or encyclopedia text or images are copied.

## Layout

| Path | Content |
|------|---------|
| `<mode>/<manufacturer>_<model>.json` | Catalogue vehicles. Core fields (length, width, seats, standing places, top speed, energy source) are sourced (ADR-0026). |
| `_drafts/<mode>/…` | Vehicles still missing a sourced core field; `draftReason` says which. Standing places, and a bus's top speed, may instead be an educated guess with a range (ADR-0026 amendments). Usable as project-level vehicles, not shipped as catalogue entries. |
| `_sources/sources.yaml` | Source register, same entry shape as `assumptions/sources.yaml`; rewritten by `convert.py`. |
| `_sources/hand-written.yaml` | Sources of the hand-written vehicles (ferries, cable cars), kept by hand in the same shape. |
| `_import/<date>/` | Imported vehicle records the files are generated from: the 2026-10-26 catalogue, unchanged, and `2026-10-27-datasheets/`, transcribed from manufacturer data sheets. |
| `_import/additions.yaml` | Values looked up after the import, each with its source. |
| `_import/wikipedia.yaml` | Wikipedia article per vehicle (by `legacyId`), copied into the `wikipedia` field. |
| `_import/schematics.yaml` | Hand-drawn schematics for generated vehicles (none yet), copied into the `schematic` field. |
| `_schematics/` | Hand-drawn side views as SVG, CC BY 4.0. See `_schematics/README.md`. |
| `schema/vehicle.schema.json` | JSON Schema 2020-12 for one vehicle file. |

Mode folders: `bus`, `brt`, `trolleybus`, `intercity-bus`, `tram`, `light-rail`, `metro`, `commuter-rail`, `regional-rail`, `long-distance-rail`, `high-speed-rail`, `ferry`, `cable-car`. The `mode` field uses the assumption library's ids (`intercity_bus`, `light_rail`, …).

## Ferries

`ferry/` holds passenger vessels for the ferry plugin's lines (ADR-0037 §4). They are written by hand, not from an import, and their sources are in `_sources/hand-written.yaml`. Builders publish the certified passenger total and a service speed rather than seats, standing places and a top speed, so a ferry's core fields are **length** (overall, or moulded when only that is given), **width** (beam), **passengerCapacity**, **serviceSpeedKn**, **energySource** and **vesselType** (`monohull`, `catamaran` or `hydrofoil`, the plugin's `vessel_type`). Optional vessel fields: `draught` (keel below the waterline), `airDraught` (highest fixed point above it), `maxSpeedKn`, `minCrew`, `regulatoryClass`, `waveLimitHs` and `chargingPower`, next to the shared ones (`seats`, `height`, `power`, `batteryCapacity`, `wheelchairSpaces`, `bicycleSpaces`, …). Heights read off a builder's dimensioned profile are `documented`, with how they were measured.

`tools/vehicles/ferry_vessels.py` copies what the ferry tool needs (vessel type, service speed, passengers, draught, air draught, length) into `apps/web/src/kits/vessels.ts`. A line that runs a catalogue vessel takes its speed, passengers, draught and air draught instead of the plugin's values for the vessel type; a value the catalogue does not have stays the plugin's.

## Cable cars

`cable-car/` holds aerial ropeway cabins for the aerial-lift plugin's cable car lines (ADR-0037). Like the ferries they are written by hand, with their sources in `_sources/hand-written.yaml`. Cabin makers publish places per cabin and the ropeway system's line speed rather than seats, standing places and a top speed, so a cabin's core fields are **length**, **width**, **cabinCapacity** (places per cabin, seated plus standing as published; the plugin's `ropeway.cabin_capacity`), **maxLineSpeed** (highest rope speed of the system the cabin runs on, m/s; the plugin's `ropeway.line_speed_ms`), **energySource** (`rope`: hauled by a rope driven from a station) and **ropewaySystem** (`mgd`, `2s`, `3s`, `funitel`, `pulsed` or `reversible`, the plugin's `ropeway_system`). `height` is required too, for the side view. Optional: `seats` and `standingQuoted` when the maker splits the places, `weightEmpty`, `doorClearWidth`, `wheelchairSpaces`, `bicycleSpaces`.

`tools/vehicles/cable_cabins.py` copies what the cable car tool needs (ropeway system, places, highest line speed, length) into `apps/web/src/kits/cabins.ts`. A line that runs a catalogue cabin takes its places instead of the plugin's `ropeway.cabin_capacity`, and the lower of the plugin's line speed and the cabin's highest one; the planner's own line speed still wins.

## Values and provenance

Every value is a record `{value, unit, assumed, basis, sources, rationale}`, with `basis` one of `cited`, `documented` (derived, working in `rationale`) or `educated-guess` (assumed, with `low`/`central`/`high`). Fields a file leaves out fall back to the assumption library by mode at run time; nothing is invented in the file.

- `standingQuoted` and `totalCapacityQuoted` keep the source's figures. Planning capacity is recomputed from `standingArea` at the project's standing density (08-vehicles.md §3 rule 4). When the source states no density, `standingArea` is an educated guess at 4 pers/m² (range 3–6).
- `supplySystems` lists the electrical supply systems the vehicle can take power from, as ids defined in `assumptions/supply-systems.yaml` (`ocl-25kv-50hz`, `ocl-1000v-dc`, `trolley-600v-dc`, `third-rail-750v-dc`, …).
- `electricPropulsionNoiseDelta` (optional, electric road vehicles) is the change to the CNOSSOS-EU propulsion noise term against a diesel vehicle of the same category, in dB (negative is quieter), for example from a manufacturer's pass-by comparison. The noise map uses it for lines run by that vehicle instead of the project's `noise.electric_road_propulsion_delta_db`.
- `turningCircle` is the wall-to-wall diameter (the path of the outer front body corner), which is how the depot and swept-path model reads it. A kerb-to-kerb figure is converted, with the working in `rationale`.
- `costRecords` are published order values, usually for a whole fleet, not per-vehicle prices.
- `livery` colours are always educated guesses.
- `wikipedia` is a link to identify the vehicle, `{url, scope, checked_via}`. `scope` says whether the article covers this `model`, its product `family`, or the operator's `fleet`. Nothing from the article is copied, and photos are not embedded: the app shows a link that opens the article.
- `schematic` (optional) points at a hand-drawn SVG in `_schematics/` that replaces the side view the app draws from the geometry fields.

## Regenerating and checking

```sh
python tools/vehicles/convert.py      # rebuilds <mode>/, _drafts/ and _sources/sources.yaml from every _import/<date>/ folder
python tools/vehicles/ferry_vessels.py   # rewrites the ferry tool's vessel list after a change in ferry/
python tools/vehicles/cable_cabins.py    # rewrites the cable car tool's cabin list after a change in cable-car/
uv run --no-project --with jsonschema --with pyyaml python tools/vehicles/check.py
```

Edit `_import/additions.yaml` (not the generated files) to add a looked-up value to an imported vehicle. New vehicles that are not from the import can be written by hand; `check.py` validates them the same way.
