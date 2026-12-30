//! The network kernel runs planned days through the interlocking (ADR-0032 §4).

use proptest::prelude::*;
use rail_model::{examples, InfraSpec, LevelCrossingSpec, Model, TrainProtection};
use rail_plan::{plan, Plan, PlanParams};
use std::sync::Arc;

use rail_sim::network::{NetEvent, NetParams, NetworkSim, PlanTimings};

#[path = "../../rail-plan/tests/common/mod.rs"]
mod common;

fn day(spec: &InfraSpec) -> (Model, Plan) {
    let m = Model::compile(spec).unwrap();
    let p = plan(&m, &[common::metro_m1()], &PlanParams::default()).unwrap();
    assert!(p.issues.is_empty());
    (m, p)
}

fn crossing(special: bool) -> InfraSpec {
    let mut spec = examples::metro_line();
    spec.level_crossings.push(LevelCrossingSpec {
        id: "mill-lane".into(),
        track: "e1".into(),
        position_m: 600.0,
        rail_zone_m: 5.0,
        approach_m: 800.0,
        warning_time_s: 30.0,
        protection: "barriers".into(),
        street_way: 1,
        street_name: "Mill Lane".into(),
        keep_clear_m: 3.0,
        bus: false,
        special_measures: if special {
            vec!["line_speed".into()]
        } else {
            vec![]
        },
        reopen_s: None,
    });
    spec
}

fn delays(sim: &NetworkSim) -> Vec<f64> {
    sim.calls()
        .iter()
        .filter_map(|c| Some(c.arrive_s? - c.planned_arrive_s?))
        .collect()
}

#[test]
fn a_planned_day_runs_on_time_through_the_interlocking() {
    let (m, p) = day(&examples::metro_line());
    let mut sim = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
    sim.run_until(30.0 * 3600.0).unwrap();
    assert!(sim.finished());
    let calls = sim.calls();
    assert_eq!(calls.len(), 294 * 5);
    assert!(calls
        .iter()
        .all(|c| c.arrive_s.is_some() || c.planned_arrive_s.is_none()));
    assert!(calls
        .iter()
        .all(|c| c.depart_s.is_some() || c.planned_depart_s.is_none()));
    // Never early, and within seconds of the plan.
    for c in calls {
        if let (Some(a), Some(p)) = (c.depart_s, c.planned_depart_s) {
            assert!(a >= p - 0.5, "{} left {} early", c.name, p - a);
        }
    }
    let d = delays(&sim);
    let worst = d.iter().copied().fold(0.0, f64::max);
    assert!(worst < 10.0, "worst arrival delay {worst} s");
    assert!(sim.events().is_empty(), "{:?}", &sim.events()[..1]);
}

/// Purpose: check that a plan's timings are those each run has alone, and that a day run on timings
/// worked out before runs as one that works them out itself.
/// Output: how many speed profiles the plan's runs share.
fn shared_timings_are_the_same(m: &Model, p: &Plan) -> usize {
    let t = PlanTimings::of(m, p).unwrap();
    let mut distinct: Vec<*const rail_dynamics::SpeedProfile> = (0..p.runs.len())
        .map(|i| Arc::as_ptr(&t.get(i).profile))
        .collect();
    distinct.sort();
    distinct.dedup();
    for (i, pr) in p.runs.iter().enumerate() {
        let own =
            rail_plan::run_timing(m, &pr.run, i, &rail_plan::BlockingParams::default()).unwrap();
        assert_eq!(t.get(i), &own, "run {i}");
    }
    let mut alone = NetworkSim::new(m, p, NetParams::default()).unwrap();
    alone.run_until(30.0 * 3600.0).unwrap();
    let mut shared = NetworkSim::with_timings(m, p, NetParams::default(), &t).unwrap();
    shared.run_until(30.0 * 3600.0).unwrap();
    assert_eq!(alone.calls(), shared.calls());
    distinct.len()
}

/// Purpose: the runs of one shape share one speed profile, and a day run on timings worked out
/// before runs as one that works them out itself (the nine runs of a capacity check share them;
/// each working out its own took 0.3 GB a run on the Damascus copy, Webtop 29 Dec 2026).
#[test]
fn runs_of_one_shape_share_their_profile_and_the_day_runs_the_same() {
    let (m, p) = day(&examples::metro_line());
    let n = shared_timings_are_the_same(&m, &p);
    assert!(
        n * 10 < p.runs.len(),
        "{n} profiles for {} runs",
        p.runs.len()
    );
}

/// Runs that differ in one thing only (the train, the dwells, the stops passed, the running-time
/// supplement) must not get each other's profile: three lines on the same track, driven by signals
/// and on sight.
#[test]
fn runs_of_different_shapes_on_one_track_keep_their_own_profiles() {
    for spec in [examples::metro_line(), on_sight()] {
        let m = Model::compile(&spec).unwrap();
        let line = |id: &str, from_h: f64| {
            let mut l = common::metro_m1();
            l.id = id.into();
            l.name = id.into();
            l.bands = vec![rail_plan::Band {
                from_s: from_h * 3600.0,
                to_s: (from_h + 2.0) * 3600.0,
                headway_s: 1800.0,
            }];
            l
        };
        let m1 = line("M1", 6.0);
        let mut slow = line("M2", 6.0 + 1.0 / 6.0);
        slow.train.max_speed_mps = 60.0 / 3.6;
        slow.dwell_s = 45.0;
        let mut fast = line("M3", 6.0 + 1.0 / 3.0);
        fast.calls[2].stop = false;
        fast.supplement_share = 0.10;
        let mut p = plan(&m, &[m1, slow, fast], &PlanParams::default()).unwrap();
        for li in 0..3 {
            let n = p.runs.iter().filter(|r| r.line == li).count();
            assert!(n >= 4, "line {li} has {n} runs");
        }
        // One run more like another but for its train's length and weight.
        let k = p
            .runs
            .iter()
            .position(|r| r.name.starts_with("M1-0-"))
            .unwrap();
        p.runs[k].run.train.length_m -= 40.0;
        p.runs[k].run.train.mass_kg += 20_000.0;
        let n = shared_timings_are_the_same(&m, &p);
        // Each line has its own shape in each direction, and the changed run one more.
        assert!(
            (7..p.runs.len()).contains(&n),
            "{n} profiles for {} runs",
            p.runs.len()
        );
    }
}

#[test]
fn level_crossing_closes_for_each_train_and_opens_between() {
    let (m, p) = day(&crossing(false));
    let mut sim = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
    sim.run_until(9.0 * 3600.0).unwrap();
    let cl = &sim.interlocking().closures;
    assert!(cl.len() > 20, "{} closures", cl.len());
    for c in cl {
        let d = c.to_s - c.from_s;
        assert!(d > 15.0 && d < 120.0, "closed for {d:.0} s");
    }
    // Trains do not wait for the crossing.
    let worst = delays(&sim).into_iter().fold(0.0, f64::max);
    assert!(worst < 10.0, "worst delay {worst} s");
}

#[test]
fn obstacle_detection_holds_trains_until_the_road_zone_is_clear() {
    let (m, p) = day(&crossing(true));
    let mut sim = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
    sim.run_until(6.0 * 3600.0).unwrap();
    // A vehicle stuck in the road zone for ten minutes.
    sim.set_road_zone_clear(0, false);
    sim.run_until(6.0 * 3600.0 + 600.0).unwrap();
    sim.set_road_zone_clear(0, true);
    sim.run_until(8.0 * 3600.0).unwrap();
    assert!(sim
        .events()
        .iter()
        .any(|e| matches!(e, NetEvent::HeldAtCrossing { .. })));
    // Each event names the run the train was on: one along the crossing's track, not its pull-out.
    for e in sim.events() {
        if let NetEvent::HeldAtCrossing { train, run, .. } = e {
            assert_eq!(p.runs[*run].vehicle, *train);
            assert!(
                p.runs[*run].name.starts_with("M1-0-"),
                "{}",
                p.runs[*run].name
            );
        }
    }
    let worst = delays(&sim).into_iter().fold(0.0, f64::max);
    assert!(
        worst > 60.0,
        "a train waited at the crossing (worst delay {worst} s)"
    );
}

#[test]
fn moving_block_lets_a_train_follow_a_late_one_closely() {
    let mut spec = examples::metro_line();
    for t in &mut spec.tracks {
        t.protection = TrainProtection::Cbtc;
    }
    let (m, p) = day(&spec);
    let mut sim = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
    // Hold the 07:00 eastbound departure for four minutes: the next train catches up.
    let late = p
        .runs
        .iter()
        .position(|r| r.name.starts_with("M1-0-") && r.depart_s() >= 7.0 * 3600.0)
        .unwrap();
    assert!(sim.delay_departure(late, 240.0));
    sim.run_until(9.0 * 3600.0).unwrap();
    assert!(sim.interlocking().following_moves > 0);
}

/// Purpose: the example metro line driven on sight, as the topology import gives trams (no overlaps).
fn on_sight() -> InfraSpec {
    let mut spec = examples::metro_line();
    spec.default_overlap_m = 0.0;
    for t in &mut spec.tracks {
        t.protection = TrainProtection::LineOfSight;
    }
    spec
}

#[test]
fn trains_on_sight_run_a_planned_day_on_time() {
    let (m, p) = day(&on_sight());
    let mut sim = NetworkSim::new(
        &m,
        &p,
        NetParams {
            check_invariants: true,
            ..NetParams::default()
        },
    )
    .unwrap();
    sim.run_until(30.0 * 3600.0).unwrap();
    assert!(sim.finished());
    let worst = delays(&sim).into_iter().fold(0.0, f64::max);
    assert!(worst < 30.0, "worst delay {worst} s");
}

#[test]
fn a_tram_on_sight_follows_a_late_one_closely() {
    let (m, p) = day(&on_sight());
    let mut sim = NetworkSim::new(
        &m,
        &p,
        NetParams {
            check_invariants: true,
            ..NetParams::default()
        },
    )
    .unwrap();
    let late = p
        .runs
        .iter()
        .position(|r| r.name.starts_with("M1-0-") && r.depart_s() >= 7.0 * 3600.0)
        .unwrap();
    assert!(sim.delay_departure(late, 240.0));
    sim.run_until(9.0 * 3600.0).unwrap();
    assert!(sim.interlocking().following_moves > 0);
}

/// Purpose: plan the example metro line with every band at most `headway_s` apart and run the
/// day through the kernel with the invariants checked.
fn dense_day(headway_s: f64, protection: TrainProtection) -> Result<(), engine_msg::Msg> {
    let mut spec = examples::metro_line();
    for t in &mut spec.tracks {
        t.protection = protection;
    }
    let m = Model::compile(&spec).unwrap();
    let mut l = common::metro_m1();
    for b in &mut l.bands {
        b.headway_s = b.headway_s.min(headway_s);
    }
    let p = plan(&m, &[l], &PlanParams::default()).unwrap();
    let np = NetParams {
        check_invariants: true,
        ..NetParams::default()
    };
    let mut sim = NetworkSim::new(&m, &p, np).unwrap();
    sim.run_until(26.0 * 3600.0)
}

#[test]
fn a_dense_day_stacks_trains_in_the_depot_and_runs_without_a_deadlock() {
    // At 3 and 4 minutes the day stopped: two trains on one depot track overlapped (a train
    // stopped 50 m behind the one ahead instead of the 10 m stabling gap, so the last one did
    // not fit), a train left a stack before the one in front of it, and a train whose trip was
    // dropped stood in a terminal platform another train was planned into. At 2 minutes, far
    // over the line's capacity, such a train could not leave in time either: the trips planned
    // into its platform are taken back.
    for h in [120.0, 180.0, 240.0] {
        for protection in [TrainProtection::default(), TrainProtection::LineOfSight] {
            let r = dense_day(h, protection);
            assert!(r.is_ok(), "{h} s, {protection:?}: {r:?}");
        }
    }
}

#[test]
fn trains_stabled_in_terminal_platforms_run_their_day() {
    // A line with no storage track keeps its trains overnight in the terminal platforms. The
    // planner put two trains in one platform track and planned trains into platforms where a
    // train stood stabled, and the kernel stopped (on main too).
    let topo = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../rail-model/tests/data/metro.json"
    ))
    .unwrap();
    let line = rail_plan::ServiceLine {
        id: "M7".into(),
        name: "M7".into(),
        color: None,
        stations: vec!["st1".into(), "st2".into()],
        vehicle: rail_plan::ServiceVehicle {
            id: "stadler_bvg-j-4-car".into(),
            name: "Stadler Class J".into(),
            length_m: 64.2,
            top_speed_kmh: 70.0,
            power_kw: Some(1200.0),
            empty_mass_t: None,
            capacity: 463.0,
        },
        units: 1,
        other_vehicles: Vec::new(),
        mode: "metro".into(),
        first_s: 6.0 * 3600.0,
        last_s: 10.0 * 3600.0,
        peak_headway_s: 600.0,
        offpeak_headway_s: 1200.0,
        peaks: vec![[7.0 * 3600.0, 9.0 * 3600.0]],
        dwell_s: None,
        stop_dwells_s: None,
        turnback_s: None,
        accel_ms2: None,
        decel_ms2: None,
        supplement_share: None,
        reverse_at: Vec::new(),
        reverse_s: None,
        bands: Vec::new(),
        short_turns: Vec::new(),
    };
    let imp = rail_model::topology::import_json(&topo, &Default::default()).unwrap();
    let m = Model::compile(&imp.spec).unwrap();
    let specs = [rail_plan::line_spec_with_roles(
        &line,
        &m,
        &imp.storage_roles,
    )];
    let p = plan(&m, &specs, &PlanParams::default()).unwrap();
    let mut sim = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
    sim.run_until(12.0 * 3600.0).unwrap();
    assert!(sim.finished());
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(6))]
    /// Random departure delays never break a safety invariant or deadlock the line.
    #[test]
    fn invariants_hold_under_random_delays(
        picks in proptest::collection::vec((0usize..80, 0.0f64..360.0), 1..5),
        cbtc in any::<bool>(),
    ) {
        let mut spec = crossing(false);
        if cbtc {
            for t in &mut spec.tracks {
                t.protection = TrainProtection::Cbtc;
            }
        }
        let (m, p) = day(&spec);
        let mut sim = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
        for (i, d) in picks {
            sim.delay_departure(i, d);
        }
        let r = sim.run_until(8.0 * 3600.0);
        prop_assert!(r.is_ok(), "{:?}", r);
    }
}

#[test]
fn trains_of_different_lengths_start_the_day_on_one_storage_track_without_overlapping() {
    // Syria N1, train test at 04:41: since storage tracks hold trains by their length, 179 m
    // intercity trains and 71 m units stand on one siding. The kernel placed each morning train
    // a number of its own lengths from the front, so a short train behind a long one stood in it.
    let spec = examples::metro_line();
    let m = Model::compile(&spec).unwrap();
    let mut l = common::metro_m1();
    for b in &mut l.bands {
        b.headway_s = b.headway_s.min(180.0);
    }
    let mut p = plan(&m, &[l], &PlanParams::default()).unwrap();
    let stack = p
        .stabling_start
        .values()
        .find(|vs| vs.len() >= 2)
        .expect("a storage track with two morning trains")
        .clone();
    // The trains in front of the last one are 40 m shorter: they still fit.
    for r in &mut p.runs {
        if stack[..stack.len() - 1].contains(&r.vehicle) {
            r.run.train.length_m -= 40.0;
        }
    }
    let np = NetParams {
        check_invariants: true,
        ..NetParams::default()
    };
    let sim = NetworkSim::new(&m, &p, np).unwrap();
    assert!(sim.check().is_ok(), "{:?}", sim.check());
}

/// Purpose: a hand-made day on the example terminal station with the westbound main open both
/// ways and a signal `SX` at the east end of `m2a`, like Daraa: run `d` leaves platform 1 at
/// 100 s over `xo`, `m2a` and the crossover `xo2` to the eastbound main, and run `a` comes in
/// on `m2b` at 160 s, after it, into platform 2. From `SX` the overlap runs straight on into
/// `m2b`, where `a` stands at `H2`.
fn crossover_day() -> (Model, Plan) {
    use rail_model::{Dir, Directions, SignalKind, SignalSpec};
    use rail_plan::{run_timing, BlockingParams, PlannedRun, RunKind, TrainRun};
    let mut spec = examples::terminal_station();
    for t in &mut spec.tracks {
        if t.id == "m2a" || t.id == "m2b" {
            t.directions = Directions::Both;
        }
    }
    spec.signals.push(SignalSpec {
        id: "SX".into(),
        track: "m2a".into(),
        position_m: 100.0,
        facing: Dir::Up,
        kind: SignalKind::Main,
        overlap_m: None,
        lineside: true,
    });
    let m = Model::compile(&spec).unwrap();
    let route = |id: &str| {
        m.routes.iter().position(|r| r.id == id).unwrap_or_else(|| {
            panic!(
                "{id}: {:?}",
                m.routes.iter().map(|r| &r.id).collect::<Vec<_>>()
            )
        }) as u32
    };
    let train = rail_dynamics::TrainParams {
        length_m: 100.0,
        mass_kg: 150_000.0,
        rotating_mass_factor: 1.06,
        max_tractive_effort_n: 200_000.0,
        power_w: 2.0e6,
        davis_a_n: 2_000.0,
        davis_b_n_per_mps: 25.0,
        davis_c_n_per_mps2: 5.0,
        service_decel_mps2: 0.8,
        max_speed_mps: 120.0 / 3.6,
    };
    let run = |name: &str, vehicle: usize, routes: Vec<u32>, depart_s: f64| {
        let r = TrainRun {
            name: name.into(),
            train: train.clone(),
            routes,
            start_m: 0.0,
            depart_s,
            stops: vec![],
            stop_at_end: true,
            end_m: None,
            occupy_until_s: None,
            supplement_share: 0.05,
        };
        let t = run_timing(&m, &r, 0, &BlockingParams::default()).unwrap();
        PlannedRun {
            name: name.into(),
            line: 0,
            kind: RunKind::Service,
            direction: 0,
            vehicle,
            planned_depart_s: depart_s,
            run: r,
            calls: vec![],
            blocking: t.blocking,
        }
    };
    let runs = vec![
        run(
            "d",
            0,
            vec![route("S_P1>SX"), route("SX>B1"), route("B1>end")],
            100.0,
        ),
        run("a", 1, vec![route("B2>H2"), route("H2>buf2")], 160.0),
    ];
    let p = Plan {
        runs,
        issues: vec![],
        vehicles: 2,
        stabling_start: Default::default(),
        stabling_end: Default::default(),
        trip_starts: Default::default(),
    };
    (m, p)
}

#[test]
fn an_arriving_train_waits_before_its_overlap_reaches_a_crossing_planned_for_a_late_departure() {
    // Syria test, 07:31 at Daraa: a departing train was late. The arriving train, due over the
    // crossover after it, ran up to the signal before the crossover with its overlap locked
    // over it. The departing train got no route, as its overlap ran back onto the section
    // where the arriving train stood, and the arriving train waited for it.
    let (m, p) = crossover_day();
    let mut sim = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
    assert!(sim.delay_departure(0, 300.0));
    let r = sim.run_until(3600.0);
    assert!(r.is_ok(), "{r:?}");
    assert!(sim.finished());
}
