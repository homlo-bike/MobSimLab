# ADR-0026: Vehicle catalogue as sourced JSON files with per-field provenance

- Status: Accepted (architecture PR approved by product owner, 2026-10-27)
- Date: 2026-10-27
- Related: FR-VEH-01..03, C-11

## Context

The brief asks for a large catalogue with many fields that are not publicly documented.

## Decision

One JSON file per vehicle under `vehicles/<mode>/<manufacturer>_<model>.json`, validated by JSON Schema in CI. Required core fields must be sourced; all others sourced or assumed with ranges. Catalogue data under CC BY 4.0 with attribution. Names used nominatively with trademark notice; no copied brochure text or images. Start with 2–3 well-documented models per mode, grow to the brief's 2–10.

## Consequences

Slower initial catalogue growth, but trustworthy numbers.

## Amendment, 2026-12-22

Many makers publish seats but no standing places, which kept otherwise well-documented regional trains out of the catalogue. Standing places (`standingQuoted`) may now be an educated guess when no source states them. The guess needs a source, a low/central/high range and its working in `rationale`, and stays marked `assumed`. All other core fields must still be sourced. Approved by the product owner, 2026-12-22.

Second amendment, same day: a bus's top speed (`topSpeed`, for the bus, BRT, trolleybus and intercity-bus modes) may also be an educated guess when the maker publishes none, on the same terms. Bus makers often leave it out, and city buses run speed-limited well below it. Approved by the product owner, 2026-12-22.
