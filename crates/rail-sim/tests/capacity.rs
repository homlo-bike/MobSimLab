//! The capacity run (ADR-0032 §3 step 8) and the kernel cases its frequency sweep found.

use rail_model::{examples, Model};
use rail_plan::examples::metro_m1;
use rail_plan::{plan, Band, PlanParams};
use rail_sim::capacity::{
    bottleneck_section, capacity_run, capacity_run_until, practical_maximum, replay,
    sweep_headways, sweep_point, sweep_point_until, CapacityParams, SectionKind, Verdict,
};
use rail_sim::network::{NetParams, NetworkSim};

fn model() -> Model {
    Model::compile(&examples::metro_line()).unwrap()
}

#[test]
fn a_stopped_run_ends_between_its_kernel_runs() {
    let m = model();
    // One run at a time, so the stop check is asked before each run, as a loop would.
    let p = CapacityParams {
        threads: 1,
        ..CapacityParams::default()
    };
    // Told to stop at the third question: the clean run and one stability run, then nothing more.
    let asked = std::cell::Cell::new(0);
    let stop = || {
        asked.set(asked.get() + 1);
        asked.get() >= 3
    };
    assert!(capacity_run_until(&m, &[metro_m1()], &p, &stop)
        .unwrap()
        .is_none());
    assert_eq!(asked.get(), 3);
    // Never told to stop, it asks before the clean run and each stability run.
    let asked = std::cell::Cell::new(0);
    let go_on = || {
        asked.set(asked.get() + 1);
        false
    };
    assert!(capacity_run_until(&m, &[metro_m1()], &p, &go_on)
        .unwrap()
        .is_some());
    assert_eq!(asked.get(), 1 + p.stability_runs);
}

#[test]
fn a_stopped_sweep_point_ends_between_its_kernel_runs() {
    let m = model();
    let lines = [metro_m1()];
    let p = CapacityParams {
        threads: 1,
        ..CapacityParams::default()
    };
    // Pause and Stop reach a sweep point too, not only after it (Damascus run, 24 Dec 2026: a
    // point of 8 to 15 minutes could not be paused).
    let asked = std::cell::Cell::new(0);
    let stop = || {
        asked.set(asked.get() + 1);
        asked.get() >= 2
    };
    assert!(sweep_point_until(&m, &lines, &p, 0, 240.0, &stop)
        .unwrap()
        .is_none());
    assert_eq!(asked.get(), 2);
    // Never told to stop, it gives the same point as `sweep_point`.
    let go_on = || false;
    assert_eq!(
        sweep_point_until(&m, &lines, &p, 0, 240.0, &go_on)
            .unwrap()
            .unwrap(),
        sweep_point(&m, &lines, &p, 0, 240.0).unwrap()
    );
}

#[test]
fn the_runs_side_by_side_give_the_same_result_as_one_after_another() {
    // Each stability run keeps its seed, so the cores a run gets never change its result.
    let m = model();
    let one = CapacityParams {
        threads: 1,
        ..CapacityParams::default()
    };
    let four = CapacityParams {
        threads: 4,
        ..CapacityParams::default()
    };
    let a = capacity_run(&m, &[metro_m1()], &one).unwrap();
    let b = capacity_run(&m, &[metro_m1()], &four).unwrap();
    assert_eq!(a.lines, b.lines);
    assert_eq!(a.verdict, b.verdict);
    assert_eq!(a.fleet, b.fleet);
    assert_eq!(a.issues, b.issues);
    // The thread cap is not written with the settings, so results read as before.
    assert!(!serde_json::to_string(&CapacityParams::default())
        .unwrap()
        .contains("threads"));
    // Stopped while the runs go side by side, it ends without a result.
    let asked = std::cell::Cell::new(0);
    let stop = || {
        asked.set(asked.get() + 1);
        asked.get() >= 2
    };
    assert!(capacity_run_until(&m, &[metro_m1()], &four, &stop)
        .unwrap()
        .is_none());
}

#[test]
fn the_morning_peak_of_m1_runs_but_is_near_the_limit() {
    let m = model();
    let run = capacity_run(&m, &[metro_m1()], &CapacityParams::default()).unwrap();
    assert_eq!(run.lines.len(), 1);
    let pt = &run.lines[0].planned;
    assert_eq!(pt.headway_s, 300.0);
    assert_eq!(pt.unplaced, 0);
    // Each way: every 5 minutes from 06:30 to 09:00 (the period and its warm-up), then every
    // 10 minutes in the half-hour after it.
    assert_eq!(pt.trips, 2 * (30 + 3));
    assert!(pt.problems.is_empty(), "{:?}", pt.problems);
    assert!(pt.punctuality > 0.99);
    assert!(pt.stable, "residual {} s", pt.residual_delay_s);
    // The Westpark terminal platforms are the bottleneck, at about 85 %.
    assert_eq!(pt.terminal, "Westpark");
    assert!(pt.terminal_share > 0.8 && pt.terminal_share < 0.9);
    assert!(pt.theoretical_per_hour > 12.0 && pt.theoretical_per_hour < 16.0);
    assert_eq!(run.verdict, Verdict::NearLimit);
    // The busiest section is described for the advice: what it is, how long, and the block length.
    let sec = pt.bottleneck_section.as_ref().expect("bottleneck section");
    assert!(sec.length_m > 0.0 && sec.to_m > sec.from_m);
    assert!(sec.speed_kmh > 0.0 && sec.block_m > 0.0);
}

#[test]
fn a_bottleneck_section_is_told_apart_as_platform_switch_area_or_plain_line() {
    let m = model();
    let line = metro_m1();
    let kinds: Vec<SectionKind> = m
        .tds
        .iter()
        .filter_map(|t| bottleneck_section(&m, &t.id, &line, 150.0).map(|s| s.kind))
        .collect();
    assert_eq!(kinds.len(), m.tds.len());
    for k in [
        SectionKind::Platform,
        SectionKind::Switches,
        SectionKind::Plain,
    ] {
        assert!(kinds.contains(&k), "no {k:?} section in {kinds:?}");
    }
    // A block is the train's braking distance at line speed plus the sighting distance.
    let plain = m
        .tds
        .iter()
        .filter_map(|t| bottleneck_section(&m, &t.id, &line, 150.0))
        .find(|s| s.kind == SectionKind::Plain)
        .unwrap();
    let v = plain.speed_kmh / 3.6;
    let expect = v * v / (2.0 * line.train.service_decel_mps2) + 150.0;
    assert!((plain.block_m - expect).abs() < 1e-6);
    assert!(bottleneck_section(&m, "no such section", &line, 150.0).is_none());
}

#[test]
fn the_capacity_run_is_deterministic_for_a_seed() {
    let m = model();
    let p = CapacityParams::default();
    let a = capacity_run(&m, &[metro_m1()], &p).unwrap();
    let b = capacity_run(&m, &[metro_m1()], &p).unwrap();
    assert_eq!(a, b);
    assert!(
        a.lines[0].planned.knock_on_s > 0.0,
        "primary delays were injected"
    );
}

#[test]
fn the_stability_test_gives_the_mean_and_spread_of_lateness() {
    let m = model();
    let p = CapacityParams::default();
    let a = capacity_run(&m, &[metro_m1()], &p).unwrap();
    let l = &a.lines[0].planned;
    // Primary delays make some calls late: a mean and a spread above 0, the spread at most
    // what a call as late as the worst knock-on could give.
    assert!(l.mean_lateness_s > 0.0, "{}", l.mean_lateness_s);
    assert!(l.sd_lateness_s > 0.0, "{}", l.sd_lateness_s);
    assert!(l.sd_lateness_s < p.primary_delay_max_s * 3.0);
    // A trip's planned time on board end to end: minutes, not seconds or hours.
    assert!(l.run_s > 300.0 && l.run_s < 7200.0, "{}", l.run_s);
    // Without stability runs there is nothing to measure.
    let quiet = CapacityParams {
        stability_runs: 0,
        ..CapacityParams::default()
    };
    let q = capacity_run(&m, &[metro_m1()], &quiet).unwrap();
    assert_eq!(
        (
            q.lines[0].planned.mean_lateness_s,
            q.lines[0].planned.sd_lateness_s
        ),
        (0.0, 0.0)
    );
}

#[test]
fn the_sweep_finds_the_practical_maximum() {
    let m = model();
    let lines = [metro_m1()];
    let p = CapacityParams::default();
    let run = capacity_run(&m, &lines, &p).unwrap();
    let hs = sweep_headways(&lines[0], &p, true);
    assert_eq!(hs, vec![240.0, 180.0, 150.0, 120.0]);
    // Every 4 minutes still fits; every 3 minutes no longer fits the Westpark turn-backs. (Every
    // 4 minutes used to lose a trip only because the ramp into the peak put two trains five
    // seconds apart, Damascus test, bug 25.)
    let four = sweep_point(&m, &lines, &p, 0, 240.0).unwrap();
    assert_eq!(four.verdict, Verdict::NearLimit);
    assert_eq!(four.unplaced, 0);
    let three = sweep_point(&m, &lines, &p, 0, 180.0).unwrap();
    assert_eq!(three.verdict, Verdict::NotEnoughCapacity);
    assert!(three.unplaced > 0);
    // The trips that ran and the ones left out are both counted, so the on-time share can be
    // read against the trips that ran.
    assert!(
        three.trips > four.trips / 2,
        "{} ran, {} left out",
        three.trips,
        three.unplaced
    );
    let points = [&run.lines[0].planned, &four, &three];
    assert_eq!(practical_maximum(&points), Some(15.0));
}

#[test]
fn a_period_without_service_is_refused() {
    let m = model();
    let p = CapacityParams {
        from_s: 1.0 * 3600.0,
        to_s: 2.0 * 3600.0,
        ..CapacityParams::default()
    };
    assert!(capacity_run(&m, &[metro_m1()], &p).is_err());
}

fn cut_plan(peak_headway_s: f64) -> (Model, rail_plan::Plan) {
    let m = model();
    let mut l = metro_m1();
    let h = |x: f64| x * 3600.0;
    l.bands = vec![
        Band {
            from_s: h(6.5),
            to_s: h(7.0),
            headway_s: 300.0,
        },
        Band {
            from_s: h(7.0),
            to_s: h(9.0),
            headway_s: peak_headway_s,
        },
        Band {
            from_s: h(9.0),
            to_s: h(9.5),
            headway_s: 600.0,
        },
    ];
    let p = plan(&m, &[l], &PlanParams::default()).unwrap();
    (m, p)
}

#[test]
fn trains_stabled_on_neighbouring_sidings_start_on_their_own_siding() {
    // Every 3.5 minutes the plan stables trains on both Eastgate sidings behind switch ess.
    let (m, p) = cut_plan(210.0);
    assert!(p.stabling_start["es1"].len() == 1 && p.stabling_start["es2"].len() == 1);
    let mut sim = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
    sim.run_until(10.0 * 3600.0).unwrap();
}

#[test]
fn a_switch_moves_while_a_train_waits_at_the_signal_in_front_of_it() {
    // Every 6 minutes a train waits at H_E for the Eastgate platform 2 route while
    // switch esc must move; it stands on the track in front of the switch, not on it.
    let (m, p) = cut_plan(360.0);
    let mut sim = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
    sim.run_until(10.0 * 3600.0).unwrap();
    assert!(sim.finished());
}

#[test]
fn the_projects_signalling_values_reach_the_planner_and_kernel() {
    use rail_sim::capacity::Signalling;
    let p: CapacityParams = serde_json::from_str(
        r#"{"signalling": {"route_setting_s": 8, "sighting_m": 200, "supervision_tolerance_kmh": 3.6, "terminal_separation_s": 120}}"#,
    )
    .unwrap();
    let pp = p.signalling.plan(rail_plan::PlanParams::default());
    assert_eq!(pp.blocking.route_setting_s, 8.0);
    assert_eq!(pp.blocking.sighting_m, 200.0);
    assert_eq!(pp.terminal_separation_s, 120.0);
    let np = p.signalling.net(rail_sim::network::NetParams::default());
    assert_eq!(np.interlocking.route_setting_s, 8.0);
    assert_eq!(np.request_margin_m, 200.0);
    assert!((np.supervision_tol_mps - 1.0).abs() < 1e-9);
    // Left out, the defaults stay, and the run's settings serialise as before.
    assert!(Signalling::default().is_empty());
    let out = serde_json::to_value(CapacityParams::default()).unwrap();
    assert!(out.get("signalling").is_none());
}

#[test]
fn the_replay_moves_every_train_along_the_track_through_the_period() {
    let m = model();
    let p = CapacityParams::default();
    let r = replay(&m, &[metro_m1()], &p, 10.0).unwrap();
    assert!(r.stopped.is_none(), "{:?}", r.stopped);
    assert_eq!(r.begin, p.from_s - p.warmup_s);
    assert_eq!(
        r.frames,
        ((p.to_s + p.recovery_s - r.begin) / 10.0) as usize + 1
    );
    assert_eq!(r.lines, vec![("M1".to_string(), "M1".to_string())]);
    assert!(!r.trains.is_empty());
    let track_ids: Vec<&str> = m.tracks.iter().map(|t| t.id.as_str()).collect();
    assert!(r
        .tracks
        .iter()
        .all(|(t, from)| track_ids.contains(&t.as_str()) && *from == 0.0));
    for tr in &r.trains {
        assert_eq!(tr.s.len(), r.frames * 3);
        assert_eq!(tr.st.len() % 5, 0);
    }
    // Trains move: some train is somewhere else at the end of the period than at its start.
    let at = |tr: &rail_sim::capacity::ReplayTrain, k: usize| (tr.s[k * 3], tr.s[k * 3 + 1]);
    assert!(r.trains.iter().any(|tr| at(tr, 0) != at(tr, r.frames / 2)));
    assert!(r
        .trains
        .iter()
        .any(|tr| tr.s.chunks(3).any(|x| x[2] > 30.0)));
    // A train with passenger calls ends its day with a last call, and arrives at its stops.
    let busy = r.trains.iter().find(|tr| !tr.st.is_empty()).unwrap();
    assert_eq!(busy.st[busy.st.len() - 2], 2.0);
    assert!(busy.st.chunks(5).filter(|c| c[1] >= 0.0).count() > 1);
}

#[test]
fn every_call_of_the_replay_names_its_platform() {
    let m = model();
    let p = CapacityParams::default();
    let r = replay(&m, &[metro_m1()], &p, 10.0).unwrap();
    assert!(!r.stops.is_empty());
    let calls: Vec<&[f64]> = r.trains.iter().flat_map(|tr| tr.st.chunks(5)).collect();
    assert!(!calls.is_empty());
    for c in &calls {
        let k = c[4];
        assert!(k >= 0.0 && (k as usize) < r.stops.len(), "call {c:?}");
    }
    // Each stop is a platform of the network, at that platform on the map, used by some call.
    for (i, s) in r.stops.iter().enumerate() {
        let pf = m.platforms.iter().find(|pf| pf.id == s.id).unwrap();
        let station = &m.stations[pf.station as usize];
        let group = &m.groups[station.group as usize];
        assert_eq!(
            (s.name.as_str(), s.group.as_str()),
            (group.name.as_str(), group.key.as_str())
        );
        assert_eq!(s.platform, pf.label);
        assert_eq!(r.tracks[s.track].0, m.tracks[pf.track].id);
        assert!(s.chainage_m >= pf.from_m - 0.1 && s.chainage_m <= pf.to_m + 0.1);
        assert!(calls.iter().any(|c| c[4] as usize == i));
    }
    // A terminus call and a call along the way are at different platforms.
    let busy = r.trains.iter().find(|tr| tr.st.len() >= 10).unwrap();
    assert_ne!(busy.st[4], busy.st[9]);
}

#[test]
fn a_train_turning_back_does_not_jump_a_train_length_in_the_replay() {
    let m = model();
    let p = CapacityParams::default();
    let r = replay(&m, &[metro_m1()], &p, 10.0).unwrap();
    // The replay gives the middle of the train, which stays where it is when the train turns
    // back at a terminus; its head would jump to the other end, a train length away.
    for tr in &r.trains {
        for k in 1..r.frames {
            let (a, b) = (&tr.s[(k - 1) * 3..k * 3], &tr.s[k * 3..k * 3 + 3]);
            if a[0] < 0.0 || a[0] != b[0] {
                continue;
            }
            let carries = a[2].max(b[2]) / 3.6 * r.frame_s * 1.2 + 5.0;
            assert!(
                (a[1] - b[1]).abs() <= carries,
                "train {} moved {:.1} m on one track in {} s at {} → {} km/h (frame {k})",
                tr.vehicle,
                b[1] - a[1],
                r.frame_s,
                a[2],
                b[2]
            );
        }
    }
}

#[test]
fn the_replay_gives_the_way_a_train_went_where_it_changed_tracks_between_frames() {
    let m = model();
    let p = CapacityParams::default();
    let r = replay(&m, &[metro_m1()], &p, 10.0).unwrap();
    let mut ways = 0;
    for tr in &r.trains {
        for (&k, way) in &tr.via {
            ways += 1;
            assert!(k > 0 && way.len() % 3 == 0 && way.len() >= 6, "{way:?}");
            let (a, b) = (&tr.s[(k - 1) * 3..k * 3], &tr.s[k * 3..k * 3 + 3]);
            // From where the train was at the frame before to where it is now, track by track.
            assert_eq!(way[0], a[0]);
            assert!((way[1] - a[1]).abs() <= 0.11, "{way:?} from {a:?}");
            let n = way.len();
            assert_eq!(way[n - 3], b[0]);
            assert!((way[n - 1] - b[1]).abs() <= 0.11, "{way:?} to {b:?}");
        }
    }
    assert!(ways > 0);
}
