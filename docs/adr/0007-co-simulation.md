# ADR-0007: Lock-step co-simulation between SUMO and the rail kernel with portal handover

- Status: Accepted (architecture PR approved by product owner, 2026-10-27); amended 2026-12-22 (trams with cars in the road run, see "Amendment" below)
- Date: 2026-10-27
- Related: FR-SIM-03, ADR-0005, ADR-0006, ADR-0032 (network kernel), ADR-0047 (lane geometry), [07 §5](../architecture/07-simulation.md), [spike S1](../spikes/s1-cosimulation.md)

## Context

Trams run both on streets (with cars, signals) and on segregated track. Level crossings link rail and road. Running a tram in only one engine either loses road interaction or rail signalling.

## Decision

- A Python **coordinator** owns the master clock and advances SUMO (fixed step) and the rail kernel (event-driven, `advance_to(t)`) in lock-step.
- **Portal nodes** mark where a vehicle moves between engines. Handover only when the receiving side's entry space is free; the vehicle waits otherwise. Position and persistent ID are preserved; no teleport.
- **Level crossings** are owned by the rail kernel; the coordinator drives SUMO signal states.
- When no interaction is pending in the next window, the rail kernel may run ahead in larger chunks.

## Amendment (2026-12-22): trams with cars in the road run

Since this ADR, the rail side moved on: the network kernel of ADR-0032 (`crates/rail-sim/src/network.rs`) runs a planned day under the interlocking, and the railway tool's topology export lists each **street-running stretch** (`street_running`: track, start and end on the track, its line sections, `reserved` / `mixed` / `pedestrian_zone`, its stops and the street's OSM way). The road run (`worker/.../road/`) runs buses and cars in SUMO and, since PR 831, closes level crossings from the published timetable. Spike S1 proved the handover with the older single-path kernel (`sim.rs`) only. Trams are still not in the road run. This amendment says how they get there.

1. **Which engine runs a tram where.** On a street-running stretch the tram is a SUMO vehicle (vClass `tram`) among the cars, buses and lights. Everywhere else it stays in the network kernel under its interlocking. A run of stretches joined only by short gaps (a junction the track turns through) is one street section. A tram line with no street-running stretch is not part of the road run.
2. **Portals are the ends of street sections**, taken from the topology export's `street_running` entries. No new field is needed in the topology export, so this does not wait for the topology refactor. The portal positions on the SUMO side are measured on SUMO's own lanes after `netconvert`, not on nominal geometry (S1 finding: netconvert shortens lanes at junctions).
3. **The tram's lane in SUMO.** The road run's street network comes from OpenStreetMap, which does not hold a planned tram. The coordinator adds the tram to the street edges along each stretch, as the stretch says: `mixed` allows `tram` on the lane on the track's side, so the tram drives in the traffic; `reserved` adds a tram-only lane on that side (and a separated one, `separated`, has no lane change into it); `pedestrian_zone` allows `tram` on the street. The tram stops of the stretch become SUMO stops on that lane, with the dwell of the plan.
4. **Kernel step interface.** A new module `crates/rail-sim/src/cosim.rs` wraps the network kernel for the coordinator, with only a call added in `network.rs`: advance to time *t* in the kernel's own fixed steps (the road run's step, 0.5 s by default, so both engines step together); **hand a tram out** at a portal (its head reaches the portal, its route ends there, and the coordinator has said the street's entry space is free); **take a tram back** at the far portal (the kernel locks the route from the portal for the tram's next planned run, atomically, or refuses and the tram waits at a SUMO stop before the portal); and report level-crossing state. While a tram is in SUMO, the kernel keeps the street section's line sections reserved for it, so no kernel train is routed onto the street behind the coordinator's back; trams following each other on the street are kept apart by SUMO's car-following. The binding goes into `crates/mobsim-py`.
5. **Handover rules** are those of spike S1. Rail → road: the exit opens only while the first stretch of the street is free; the tram is inserted in SUMO at the kernel's speed, one step ahead; until its tail has left kernel track, the kernel moves the tail at SUMO's speed. Road → rail: a SUMO stop at the end of the street holds the tram until the kernel takes it; the kernel path starts with a stub that overlaps the end of the street, so the body is never in two places. The persistent vehicle ID is kept. No teleports.
6. **Timetable in the street.** In SUMO the tram keeps its plan: it stops at each planned stop for at least the dwell and does not leave a timing point early, as the kernel's driver model does on its own track. Lateness is carried across both portals.
7. **Level crossings are driven by the trains.** When the road run has the kernel, the kernel's crossing state (triggered by the trains' locked routes, ADR-0032) drives the SUMO crossing lights in place of the timetable closures of PR 831; the coordinator reports whether each crossing's road zone is clear (`set_road_zone_clear`) from SUMO's vehicles on it, so the kernel's obstacle detection sees cars stuck on the tracks. Without trams in the run (no street-running stretch, or a rail network the kernel cannot compile), the timetable closures stay.
8. **Signal priority for trams** reuses the bus priority of `road/priority.py`.
9. **Lock-step only.** Both engines step at the same fixed step; the "run ahead in larger chunks" option above is not used for now (the network kernel is fixed-step, and S1 measured about 11 µs of coordinator overhead per step).
10. **Results.** Trams appear in the road run's replay and per-line results: punctuality, time lost in traffic on the street, waits at portals, and conflicts with cars from SUMO's safety device.

The work lands in steps, each with its own tests: this amendment; the kernel interface (`cosim.rs`, binding); trams in the road network (`road/trams.py`, coordinator loop in `road/sim.py`); crossings and priority; results and replay; performance (Damascus whole network at the morning peak must still run faster than real time).

## Alternatives considered

| Option | Why not |
|--------|---------|
| Trams fully in SUMO | Loses interlocking on segregated sections |
| Trams fully in rail kernel, cars ignore them | Unrealistic street running and signal priority |
| HLA/FMI co-simulation standard | Heavy for two in-process engines; can wrap later |
| Keep the tram in the kernel and only mirror it in SUMO as a ghost vehicle (amendment) | Cars would see the tram, but the tram would not see the cars ahead of it in mixed running or the lights; its time lost in traffic, the point of the step, would be missing |
| Take the trams' street lanes from OSM `railway=tram` (amendment) | A planned tram is not in OSM, and an existing one may be mapped differently from the design; the topology export is the design |
| A new portal field in the topology export (amendment) | `street_running` already gives the stretches; a new field would wait for the topology refactor |

## Consequences

- Coordinator is on the hot path; keep per-step work small (libsumo subscriptions, batched calls).
- Handover logic needs careful testing (queues at portals, failures at portals).
- Gridlock at portals is possible (a tram waiting to leave the street while the street waits for it); the step that adds the coordinator loop has a test scenario for it, and the run reports trams that waited at a portal.
- OSM tags street lanes only in part, so the tram's lane is placed by the stretch's side and running, not by lane tags; a street too narrow for a `reserved` stretch's extra lane is reported, not silently widened.
- The road run needs the project's railway topology and timetable whenever a tram line has street running, as the level crossings already do.
