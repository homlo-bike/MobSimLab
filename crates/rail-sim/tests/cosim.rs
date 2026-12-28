//! Street running with the road simulation (ADR-0007): the kernel hands trams out at a street
//! stretch, takes the road simulation's motion there, and takes them back at the far end.

use std::collections::BTreeMap;

use rail_model::{examples, InfraSpec, LevelCrossingSpec, Model, TrainProtection};
use rail_plan::{plan, Plan, PlanParams};
use rail_sim::network::cosim::{stretches_from_topology, StreetEvent, Stretch};
use rail_sim::network::{NetParams, NetworkSim, Status};

#[path = "../../rail-plan/tests/common/mod.rs"]
mod common;

/// Purpose: the example metro line driven on sight, as the topology import gives trams.
fn tram_line() -> InfraSpec {
    let mut spec = examples::metro_line();
    spec.default_overlap_m = 0.0;
    for t in &mut spec.tracks {
        t.protection = TrainProtection::LineOfSight;
    }
    spec
}

fn day() -> (Model, Plan) {
    let m = Model::compile(&tram_line()).unwrap();
    let p = plan(&m, &[common::metro_m1()], &PlanParams::default()).unwrap();
    (m, p)
}

/// Purpose: a street eastbound from 100 m into `e1`, through Birch (platform track `ea2`), to
/// 300 m into `e2`.
fn street() -> Vec<Stretch> {
    vec![Stretch {
        id: "sr-high-street".into(),
        line: 0,
        parts: vec![
            ("e1".into(), 100.0, 800.0),
            ("ea2".into(), 0.0, 150.0),
            ("e2".into(), 0.0, 300.0),
        ],
    }]
}

fn sim<'m>(m: &'m Model, p: &Plan) -> NetworkSim<'m> {
    let mut s = NetworkSim::new(
        m,
        p,
        NetParams {
            check_invariants: true,
            ..NetParams::default()
        },
    )
    .unwrap();
    s.set_street(street());
    s
}

/// Purpose: a stand-in for the road simulation: it drives each tram it is given at most
/// `cap_mps` (traffic), brakes for its next stop and the end of its authority, and holds it at a
/// stop while the kernel says it dwells.
fn road_step(s: &mut NetworkSim, cap_mps: f64, dt: f64) {
    let status: BTreeMap<usize, Status> =
        s.trains().iter().map(|t| (t.vehicle, t.status)).collect();
    for st in s.street_trains() {
        if !st.out {
            continue;
        }
        let stop = st.stops.first().map(|x| x.0);
        let to = stop.unwrap_or(f64::INFINITY).min(st.authority_m);
        let dist = (to - st.head_m).max(0.0);
        let dwelling = matches!(status.get(&st.train), Some(Status::Dwelling { until }) if s.time() + dt < *until);
        let at_stop = stop.is_some_and(|x| (x - st.head_m).abs() < 0.5);
        if dwelling {
            assert!(s.drive_on_street(st.train, 0.0, 0.0, true));
            continue;
        }
        let v = cap_mps
            .min(st.max_speed_mps)
            .min((2.0 * 1.0 * dist).sqrt())
            .max(if at_stop { 1.0 } else { 0.0 });
        let ds = (v * dt).min(if at_stop { v * dt } else { dist });
        let arrives = stop.is_some_and(|x| !at_stop && (x - (st.head_m + ds)).abs() < 0.5);
        assert!(s.drive_on_street(st.train, ds, if arrives { 0.0 } else { v }, arrives));
    }
}

fn late_at_birch(s: &NetworkSim) -> Vec<f64> {
    s.calls()
        .iter()
        .filter(|c| c.place.starts_with("birch-1"))
        .filter_map(|c| Some(c.arrive_s? - c.planned_arrive_s?))
        .collect()
}

#[test]
fn trams_on_the_street_are_driven_by_the_road_simulation_and_come_back() {
    let (m, p) = day();
    let mut s = sim(&m, &p);
    let mut events = Vec::new();
    while s.time() < 9.0 * 3600.0 {
        road_step(&mut s, 6.0, 0.5);
        s.step().unwrap();
        events.extend(s.street_events());
        // Each tram names its line (the example's one line, M1).
        assert!(s.street_trains().iter().all(|t| t.line == 0));
    }
    let out = events
        .iter()
        .filter(|e| matches!(e, StreetEvent::HandedOut { .. }))
        .count();
    let back = events
        .iter()
        .filter(|e| matches!(e, StreetEvent::TakenBack { .. }))
        .count();
    assert!(out > 20, "{out} trams handed out");
    // Each tram that came back went out first; at most a few are still on the street.
    assert!(back <= out && out - back <= 3, "{out} out, {back} back");
    // Every eastbound tram stopped at Birch on the street, later than planned (traffic).
    let late = late_at_birch(&s);
    assert!(late.len() > 20);
    assert!(late.iter().all(|d| *d > 0.0), "{late:?}");
    // Without the street, the same trams are on time there.
    let mut plain = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
    plain.run_until(9.0 * 3600.0).unwrap();
    assert!(late_at_birch(&plain).iter().all(|d| d.abs() < 30.0));
}

#[test]
fn a_tram_stops_at_the_portal_while_the_street_has_no_room() {
    let (m, p) = day();
    let mut s = sim(&m, &p);
    let (shut, open) = (7.0 * 3600.0, 7.0 * 3600.0 + 600.0);
    let (mut held, mut out_while_shut, mut out_after) = (false, 0, 0);
    while s.time() < 8.0 * 3600.0 {
        let closed = s.time() >= shut && s.time() < open;
        s.set_entry_open(0, 0, !closed);
        road_step(&mut s, 6.0, 0.5);
        for st in s.street_trains() {
            if !st.out && st.end == 0 {
                assert!(
                    st.head_m <= 1e-6,
                    "tram {} passed the portal: {st:?}",
                    st.train
                );
                held |= closed && st.head_m.abs() < 1.0 && st.speed_mps == 0.0;
            }
        }
        s.step().unwrap();
        for e in s.street_events() {
            if let StreetEvent::HandedOut { t, end: 0, .. } = e {
                if t > shut + 1.0 && t <= open {
                    out_while_shut += 1;
                } else if t > open {
                    out_after += 1;
                }
            }
        }
    }
    assert!(held, "no tram waited at the portal");
    assert_eq!(out_while_shut, 0);
    assert!(out_after > 0);
}

#[test]
fn without_reports_a_tram_on_the_street_drives_itself() {
    let (m, p) = day();
    let mut s = sim(&m, &p);
    s.run_until(9.0 * 3600.0).unwrap();
    assert!(late_at_birch(&s).iter().all(|d| d.abs() < 30.0));
    assert!(!s.street_events().is_empty());
}

#[test]
fn the_street_stretches_of_a_topology_export_are_found_on_the_network() {
    let topo = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../rail-model/tests/data/tram_signals.json"
    ))
    .unwrap();
    let imp = rail_model::topology::import_json(&topo, &Default::default()).unwrap();
    let m = Model::compile(&imp.spec).unwrap();
    let found = stretches_from_topology(&topo, &m).unwrap();
    // One stretch on each track of the double track, as long as the street (185 m of centre
    // line, scaled to each track's length).
    assert_eq!(found.len(), 2);
    assert_eq!(found.iter().map(|s| s.line).collect::<Vec<_>>(), vec![0, 1]);
    for st in &found {
        assert!(st.id == "sr3-1002-0");
        let len: f64 = st.parts.iter().map(|p| p.2 - p.1).sum();
        assert!((150.0..230.0).contains(&len), "{} m", len);
        for (id, a, b) in &st.parts {
            let t = m.tracks.iter().find(|t| &t.id == id).unwrap();
            assert!(*a >= 0.0 && b <= &(t.length_m + 1e-6) && a < b);
        }
    }
}

#[test]
fn a_tram_the_road_simulation_drives_past_a_stop_still_calls_there() {
    let (m, p) = day();
    let mut s = sim(&m, &p);
    while s.time() < 8.0 * 3600.0 {
        // A road simulation without the tram stops: it drives on, only up to the authority.
        for st in s.street_trains() {
            if st.out {
                let dist = (st.authority_m - st.head_m).max(0.0);
                let v = 6.0_f64.min(st.max_speed_mps).min((2.0 * dist).sqrt());
                assert!(s.drive_on_street(st.train, (v * 0.5).min(dist), v, false));
            }
        }
        s.step().unwrap();
    }
    let birch: Vec<_> = s
        .calls()
        .iter()
        .filter(|c| c.place.starts_with("birch-1") && c.planned_arrive_s < Some(7.5 * 3600.0))
        .collect();
    assert!(birch.len() > 10);
    assert!(birch
        .iter()
        .all(|c| c.arrive_s.is_some() && c.depart_s.is_some()));
}

#[test]
fn level_crossings_on_the_street_close_for_the_trams_the_road_simulation_drives() {
    let mut spec = tram_line();
    spec.level_crossings.push(LevelCrossingSpec {
        id: "mill-lane".into(),
        track: "e1".into(),
        position_m: 600.0,
        rail_zone_m: 5.0,
        approach_m: 300.0,
        warning_time_s: 20.0,
        protection: "barriers".into(),
        street_way: 1,
        street_name: "Mill Lane".into(),
        keep_clear_m: 3.0,
        bus: true,
        special_measures: vec![],
        reopen_s: None,
    });
    let m = Model::compile(&spec).unwrap();
    let p = plan(&m, &[common::metro_m1()], &PlanParams::default()).unwrap();
    let mut s = sim(&m, &p);
    let mut seen = Vec::new();
    let mut last = "open";
    while s.time() < 9.0 * 3600.0 {
        road_step(&mut s, 6.0, 0.5);
        s.step().unwrap();
        let states = s.crossing_states();
        assert_eq!(states.len(), 1);
        assert_eq!(states[0].id, "mill-lane");
        let now = states[0].state;
        if now != last {
            seen.push((last, now));
            last = now;
        }
    }
    // Each closure warns first, then closes, then opens again: as many as the interlocking counts.
    let closures = seen.iter().filter(|x| *x == &("closed", "open")).count();
    assert!(closures > 20, "{closures} closures");
    assert!(
        seen.iter().all(|x| matches!(
            x,
            ("open", "closing") | ("closing", "closed") | ("closed", "open")
        )),
        "{seen:?}"
    );
    let counted = s.interlocking().closures.len();
    assert!(counted.abs_diff(closures) <= 1, "{counted} vs {closures}");
}

#[test]
fn the_level_crossings_on_a_street_stretch_are_known() {
    let mut spec = tram_line();
    for (id, at) in [("mill-lane", 600.0), ("oak-road", 50.0)] {
        spec.level_crossings.push(LevelCrossingSpec {
            id: id.into(),
            track: "e1".into(),
            position_m: at,
            rail_zone_m: 5.0,
            approach_m: 300.0,
            warning_time_s: 20.0,
            protection: "traffic_signals".into(),
            street_way: 1,
            street_name: id.into(),
            keep_clear_m: 3.0,
            bus: true,
            special_measures: vec![],
            reopen_s: None,
        });
    }
    let m = Model::compile(&spec).unwrap();
    let p = plan(&m, &[common::metro_m1()], &PlanParams::default()).unwrap();
    let s = sim(&m, &p);
    // Mill Lane is on the street (100 m to 800 m into e1), Oak Road before it, on the railway.
    let on: Vec<String> = s
        .street_crossings(&[0])
        .into_iter()
        .map(|id| id.split('@').next().unwrap().to_string())
        .collect();
    assert_eq!(on, ["mill-lane"]);
    assert!(s.street_crossings(&[]).is_empty());
    assert!(s.street_crossings(&[7]).is_empty());
}

#[test]
fn trams_queued_behind_one_stuck_in_traffic_wait_for_the_road_not_a_deadlock() {
    let (m, p) = day();
    let mut s = sim(&m, &p);
    // A jam on the street for well over the kernel's deadlock timeout: the trams in it stand,
    // those behind them queue up on the railway, and once it clears trams wait long for the late
    // ones to pass first.
    let (jam, clear) = (7.0 * 3600.0, 7.0 * 3600.0 + 8.0 * 900.0);
    let mut back_after = 0;
    while s.time() < clear + 2.0 * 3600.0 {
        if s.time() >= jam && s.time() < clear {
            for st in s.street_trains() {
                if st.out {
                    assert!(s.drive_on_street(st.train, 0.0, 0.0, false));
                }
            }
        } else {
            road_step(&mut s, 6.0, 0.5);
        }
        s.step().unwrap();
        back_after += s
            .street_events()
            .iter()
            .filter(|e| matches!(e, StreetEvent::TakenBack { t, .. } if *t > clear))
            .count();
    }
    assert!(back_after > 5, "{back_after} trams came back after the jam");
}

#[test]
fn a_run_that_starts_on_the_street_is_placed_along_the_whole_stretch() {
    // The street runs through a west terminal platform, where runs start, and on: a run's way
    // covers only the part of the stretch past where it starts. The road simulation drives the
    // whole stretch, so the tram's place is given from the stretch's end (Damascus: a run from a
    // stop 4 m before the end of a 263 m street was put on the road 61 times too far along).
    let (m, p) = day();
    let mut s = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
    s.set_street(vec![Stretch {
        id: "sr-terminal".into(),
        line: 0,
        parts: vec![("wp1".into(), 0.0, 160.0), ("wm1a".into(), 0.0, 100.0)],
    }]);
    // Where each eastbound run is first seen: standing at the platform, well into the stretch.
    let mut first: BTreeMap<(usize, String), f64> = BTreeMap::new();
    while s.time() < 8.0 * 3600.0 {
        s.step().unwrap();
        let runs: BTreeMap<usize, String> =
            s.trains().into_iter().map(|t| (t.vehicle, t.run)).collect();
        for st in s.street_trains() {
            assert!((st.length_m - 260.0).abs() < 1e-6, "{st:?}");
            assert!(st.stops.iter().all(|x| x.0 <= 260.0 + 1e-6), "{st:?}");
            if st.end == 0 {
                first
                    .entry((st.train, runs[&st.train].clone()))
                    .or_insert(st.head_m);
            }
        }
    }
    assert!(!first.is_empty());
    assert!(first.values().all(|h| *h > 0.0 && *h < 160.0), "{first:?}");
}

#[test]
fn a_tram_too_close_to_stop_before_a_portal_that_shuts_goes_in() {
    let (m, p) = day();
    let mut s = sim(&m, &p);
    // Shut the portal just as a tram runs up to it too fast to stop (a car came onto its lane).
    let mut shut_on = None;
    while s.time() < 9.0 * 3600.0 && shut_on.is_none() {
        road_step(&mut s, 6.0, 0.5);
        s.step().unwrap();
        for st in s.street_trains() {
            let bd = st.speed_mps * st.speed_mps / (2.0 * 1.2);
            if !st.out && st.end == 0 && st.speed_mps > 5.0 && -st.head_m > 3.0 && -st.head_m < bd {
                shut_on = Some(st.train);
            }
        }
    }
    let train = shut_on.expect("no tram ran up to the portal");
    s.set_entry_open(0, 0, false);
    let mut went_in = false;
    for _ in 0..120 {
        road_step(&mut s, 6.0, 0.5);
        s.step().unwrap(); // No overspeed: it is not asked to stop short.
        went_in |= s
            .street_events()
            .iter()
            .any(|e| matches!(e, StreetEvent::HandedOut { train: t, .. } if *t == train));
    }
    assert!(went_in, "tram {train} did not go in");
}
