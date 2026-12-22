use super::*;
use crate::design::build;
use crate::model::TrackUse;
use crate::params::RailMode;
use crate::sample::sample;
use crate::signal::SignalKind;

#[test]
fn the_segments_near_a_stretch_leave_out_none_within_reach() {
    // A long winding route, as a section of a national line has, and a stretch beside part of it.
    let route: Vec<P2> = (0..5000)
        .map(|i| {
            let x = f64::from(i) * 7.0;
            P2::new(x, 300.0 * (x / 900.0).sin())
        })
        .collect();
    let blocks = block_boxes(&route);
    let within = 3.5;
    let whole = |q: P2| {
        route
            .windows(2)
            .map(|w| dist2_to_segment(q, w[0], w[1]))
            .fold(f64::INFINITY, f64::min)
    };
    for (from, side) in [
        (0.0, 2.0),
        (4_321.0, -3.0),
        (20_000.0, 3.4),
        (34_990.0, 60.0),
    ] {
        let stretch: Vec<P2> = (0..=400)
            .map(|i| {
                let x = from + f64::from(i) * 0.5;
                P2::new(x, 300.0 * (x / 900.0).sin() + side)
            })
            .collect();
        let mut close = Vec::new();
        segments_near(
            &route,
            &blocks,
            &BBox::of(stretch.iter().copied()),
            within,
            &mut close,
        );
        assert!(close.len() < 200, "{} segments kept", close.len());
        for q in stretch {
            let near = close
                .iter()
                .map(|w| dist2_to_segment(q, w[0], w[1]))
                .fold(f64::INFINITY, f64::min);
            // Whether the route is within reach is the same, and so is how near it is there.
            assert_eq!(near.sqrt() < within, whole(q).sqrt() < within);
            if whole(q).sqrt() < within {
                assert_eq!(near, whole(q));
            }
        }
    }
}

#[test]
fn every_example_is_one_connected_graph_with_switch_movements() {
    for m in RailMode::ALL {
        let t = topology(&build(&sample(m, 7.0, 50.9), None));
        assert!(t.valid, "{m:?}: {:?}", t.errors);
        // A switch point joins three sections and allows two movements: through and
        // diverging, never from one leg into the other.
        for n in t.nodes.iter().filter(|n| n.kind == "switch") {
            let links = t.links.iter().filter(|l| l.node == n.id).count();
            assert_eq!(links, 2, "{m:?} node {}", n.id);
        }
        // The main line runs from one station to the other through the switches.
        let find = |id: &str| t.sections.iter().position(|s| s.id == id).unwrap();
        let mut seen = vec![false; t.sections.len()];
        let mut stack = vec![find("s1.0")];
        while let Some(i) = stack.pop() {
            if std::mem::replace(&mut seen[i], true) {
                continue;
            }
            let id = &t.sections[i].id;
            for l in &t.links {
                if &l.a.section == id {
                    stack.push(find(&l.b.section));
                } else if &l.b.section == id {
                    stack.push(find(&l.a.section));
                }
            }
        }
        for s in ["s2.0", "s2.1", "s1.1", "w4.0"] {
            assert!(seen[find(s)], "{m:?}: {s} not reachable from s1.0");
        }
        assert_eq!(t.platform_edges.len(), 4, "{m:?}");
        assert_eq!(t.depot_groups.len(), 1, "{m:?}");
        assert_eq!(t.depot_groups[0].tracks, vec![6]);
        assert_eq!(t.depot_groups[0].kind, "siding");
    }
}

#[test]
fn a_single_track_stretch_joins_both_lines_onto_one_run_both_ways() {
    let mut net = sample(RailMode::RegionalRail, 7.0, 50.9);
    let main = net
        .tracks
        .iter()
        .filter(|t| t.tracks == 2 && t.usage == TrackUse::Running)
        .max_by(|a, b| {
            let d = build(&net, None);
            let len = |id| d.track(id).map_or(0.0, |g| g.length);
            len(a.id).total_cmp(&len(b.id))
        })
        .unwrap()
        .id;
    // In the longest stretch clear of the drawn switches, with room for the crossovers.
    let d0 = build(&net, None);
    let len = d0.track(main).unwrap().length;
    let mut ends: Vec<f64> = vec![0.0];
    let mut used: Vec<[f64; 2]> = d0
        .switches
        .iter()
        .filter(|x| x.track == main)
        .map(|x| [x.s0, x.s1])
        .collect();
    used.sort_by(|x, y| x[0].total_cmp(&y[0]));
    for u in &used {
        ends.push(u[0]);
        ends.push(u[1]);
    }
    ends.push(len);
    let (lo, hi) = ends
        .chunks(2)
        .map(|c| (c[0], c[1]))
        .max_by(|x, y| (x.1 - x.0).total_cmp(&(y.1 - y.0)))
        .unwrap();
    let (a, b) = (lo + 0.35 * (hi - lo), lo + 0.65 * (hi - lo));
    net.tracks.iter_mut().find(|t| t.id == main).unwrap().single = vec![[a, b]];
    let dz = build(&net, None);
    let t = topology(&dz);
    assert!(t.valid, "{:?}", t.errors);
    let g = dz.track(main).unwrap();
    assert_eq!(g.dropped.len(), 1, "{:?}", dz.issues);
    // No right line along the stretch; the left line there runs both ways.
    let on = |s: &Section, li: usize| {
        s.source.kind == "track" && s.source.id == main && s.source.index == li
    };
    let mid = (a + b) / 2.0;
    let covers = |s: &Section| {
        s.source
            .chainage_m
            .is_some_and(|[x, y]| x <= mid && mid <= y)
    };
    assert!(!t.sections.iter().any(|s| on(s, 1) && covers(s)));
    let single: Vec<_> = t
        .sections
        .iter()
        .filter(|s| on(s, 0) && covers(s))
        .collect();
    assert_eq!(single.len(), 1);
    assert_eq!(single[0].running, "both");
    // Both station tracks of each end still reach the other station.
    let find = |id: &str| t.sections.iter().position(|s| s.id == id).unwrap();
    let reach = |from: &str| {
        let mut seen = vec![false; t.sections.len()];
        let mut stack = vec![find(from)];
        while let Some(i) = stack.pop() {
            if std::mem::replace(&mut seen[i], true) {
                continue;
            }
            let id = &t.sections[i].id;
            for l in &t.links {
                if &l.a.section == id {
                    stack.push(find(&l.b.section));
                } else if &l.b.section == id {
                    stack.push(find(&l.a.section));
                }
            }
        }
        seen
    };
    for from in ["s1.0", "s1.1"] {
        let seen = reach(from);
        for to in ["s2.0", "s2.1"] {
            assert!(seen[find(to)], "{to} not reachable from {from}");
        }
    }
}

#[test]
fn stabling_yards_and_storage_roles_reach_the_export() {
    use crate::model::{StorageRole, Yard};
    let mut net = sample(RailMode::Tram, 7.0, 50.9);
    let id = net.next_id();
    net.yards.push(Yard {
        id,
        name: "North yard".into(),
        tracks: vec![6],
        charging: true,
        cleaning: false,
    });
    net.tracks
        .iter_mut()
        .find(|t| t.id == 6)
        .unwrap()
        .storage_role = Some(StorageRole::Overnight);
    let t = topology(&build(&net, None));
    let g = &t.depot_groups[0];
    assert_eq!(
        (g.kind, g.yard, g.name.as_deref(), g.charging, g.cleaning),
        (
            "rail_yard",
            Some(id),
            Some("North yard"),
            Some(true),
            Some(false)
        )
    );
    let json = serde_json::to_value(&t).unwrap();
    let roles: Vec<_> = json["sections"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|s| s.get("storage_role"))
        .collect();
    assert!(!roles.is_empty() && roles.iter().all(|r| *r == "overnight"));
    // A running track's role is not exported.
    net.tracks
        .iter_mut()
        .find(|t| t.usage == TrackUse::Running)
        .unwrap()
        .storage_role = Some(StorageRole::Layover);
    let t = topology(&build(&net, None));
    let json = serde_json::to_value(&t).unwrap();
    assert!(json["sections"]
        .as_array()
        .unwrap()
        .iter()
        .all(|s| s.get("storage_role").is_none_or(|r| *r == "overnight")));
    // The drawing keeps the fields only when set.
    let doc = serde_json::to_value(sample(RailMode::Tram, 7.0, 50.9)).unwrap();
    assert!(doc.get("yards").is_none());
}

#[test]
fn a_same_level_crossing_between_systems_is_a_conflict_with_fouling_points() {
    let t = topology(&build(&sample(RailMode::RegionalRail, 7.0, 50.9), None));
    let x = t.crossings.iter().find(|c| c.id == "x3-7-0").unwrap();
    assert!(x.conflict);
    assert_eq!(x.modes, [RailMode::RegionalRail, RailMode::Tram]);
    for tr in &x.tracks {
        assert!(tr.fouling_before_m > 3.0 && tr.fouling_after_m > 3.0);
        assert_eq!(tr.sections.len(), 2, "both lines of the double track");
    }
}

#[test]
fn switches_give_fouling_points_short_of_the_whole_line_section() {
    let t = topology(&build(&sample(RailMode::RegionalRail, 7.0, 50.9), None));
    let sw = t.switches.iter().find(|s| s.id == 5).unwrap();
    let get = |sec: &str| sw.fouling_points.iter().find(|f| f.section == sec).unwrap();
    // The approach to the switch point is the same track as both routes: no fouling.
    assert_eq!(get("t3.0.1").distance_m, 0.0);
    // A 1:9 turnout with a = 12.2 m: the routes are 3.5 m apart about a + 3.5 · 9 ≈ 44 m
    // from the switch point (a little more, because the diverging track starts curved).
    for sec in ["t3.0.2", "w5.0"] {
        let f = get(sec);
        assert!(f.distance_m > 43.0 && f.distance_m < 55.0, "{sec}: {f:?}");
    }
    // The leg is shorter than that, so its fouling point lies on the siding beyond it.
    assert_eq!(get("w5.0").at_section, "t6.0.0");
    let main = t.sections.iter().find(|s| s.id == "t3.0.2").unwrap();
    assert!(get("t3.0.2").distance_m < main.length_m / 10.0);
}

#[test]
fn a_level_crossing_lists_both_lines_and_the_street() {
    let net = sample(RailMode::RegionalRail, 7.0, 50.9);
    let streets = crate::sample::sample_streets(&build(&net, None));
    let t = topology(&crate::design::build_with_streets(&net, None, &streets));
    let x = &t.level_crossings[0];
    assert_eq!(x.id, "lc3-1001-0");
    assert!(x.standard && x.special_measures.is_empty() && t.valid);
    assert_eq!(x.sections.len(), 2, "both lines of the double track");
    assert_eq!(x.street.name, "Station Road");
    assert!(x.approach_m > 500.0);
    // 25 s warning, a 160 m train over 3 m of rail zone at 160 km/h, 10 s barriers rising.
    let c = &x.road_closure;
    let want = x.warning_time_s + (x.rail_zone_m + c.train_length_m) / (160.0 / 3.6) + c.reopen_s;
    assert!((c.closure_s - want).abs() < 0.01, "{c:?}");
    assert!(c.assumed_trains_per_hour_peak >= c.assumed_trains_per_hour_off_peak);
    assert!(c.assumed_trains_per_hour_peak > 0.0);
    assert!((x.lonlat[0] - 7.0).abs() < 0.05 && (x.lonlat[1] - 50.9).abs() < 0.05);
}

#[test]
fn street_running_is_exported_and_caps_the_section_speeds() {
    let net = sample(RailMode::Tram, 7.0, 50.9);
    let streets = crate::sample::sample_streets(&build(&net, None));
    let t = topology(&crate::design::build_with_streets(&net, None, &streets));
    let r = &t.street_running[0];
    assert_eq!(r.id, "sr3-1002-0");
    assert_eq!(r.running, crate::street_running::Running::Reserved);
    assert!(!r.sections.is_empty() && t.valid);
    // The street's 50 km/h shows in the section's speeds; without the street it does not.
    let speeds = |t: &Topology| {
        let sec = t.sections.iter().find(|s| s.id == r.sections[0]).unwrap();
        sec.speed_kmh.iter().map(|x| x.value).collect::<Vec<_>>()
    };
    let plain = topology(&build(&net, None));
    assert!(speeds(&t).contains(&50.0), "{:?}", speeds(&t));
    assert!(!speeds(&plain).contains(&50.0), "{:?}", speeds(&plain));
}

#[test]
fn a_slip_lists_its_turning_routes_on_the_crossing() {
    let t = topology(&build(&crate::sample::sample_slip(7.0, 50.9), None));
    assert!(t.valid, "{:?}", t.errors);
    let c = &t.crossings[0];
    assert!(c.conflict, "a slip is still a diamond: one train at a time");
    let s = c.slip.as_ref().expect("slip");
    assert_eq!(s.kind, crate::params::Element::DoubleSlip);
    assert_eq!(s.routes.len(), 2);
    assert_eq!(
        (s.routes[0].from.track, s.routes[0].from.side),
        (1, "behind")
    );
    assert_eq!((s.routes[0].to.track, s.routes[0].to.side), (2, "ahead"));
    assert!(s
        .routes
        .iter()
        .all(|r| !r.from.sections.is_empty() && !r.to.sections.is_empty()));
}

#[test]
fn a_join_to_an_existing_railway_names_its_end_nodes() {
    for mode in RailMode::ALL {
        let net = sample(mode, 7.0, 50.9);
        let plain = build(&net, None);
        let rails = crate::sample::sample_railways(&plain);
        let dz = crate::design::build_with_osm(&net, None, &[], &rails);
        let t = topology(&dz);
        assert_eq!(t.existing_joins.len(), 1, "{mode:?}");
        let j = &t.existing_joins[0];
        assert!(j.continues && j.track == 7 && j.end == 1, "{mode:?}");
        assert_eq!(j.nodes.len(), 2, "{mode:?}: {:?}", j.nodes);
        assert!(
            !dz.issues.iter().any(|i| i.ref_id == Some(7)
                && matches!(
                    i.severity,
                    crate::issue::Severity::Error | crate::issue::Severity::Warning
                )
                && (i.text.contains("existing") || i.text.starts_with("Open track end"))),
            "{mode:?}: {:?}",
            dz.issues
        );
    }
}

#[test]
fn signals_are_generated_per_system_and_survive_a_round_trip() {
    for mode in [RailMode::Tram, RailMode::RegionalRail, RailMode::Metro] {
        let net = sample(mode, 7.0, 50.9);
        let dz = build(&net, None);
        let t = topology(&dz);
        assert!(t.signals_generated && !t.signals.is_empty(), "{mode:?}");
        for s in &t.signals {
            let sec = t.sections.iter().find(|x| x.id == s.section).unwrap();
            assert!(
                s.chainage_m >= 0.0 && s.chainage_m <= sec.length_m + 1e-6,
                "{s:?}"
            );
        }
        let blocks: Vec<_> = t
            .signals
            .iter()
            .filter(|s| s.kind == SignalKind::Block)
            .collect();
        match mode {
            RailMode::Tram => {
                assert!(blocks.is_empty());
                assert!(t.signals.iter().all(|s| s.overlap_m.is_none()));
            }
            RailMode::Metro => {
                assert!(!blocks.is_empty() && blocks.iter().all(|s| !s.lineside))
            }
            _ => assert!(blocks.iter().all(|s| s.lineside)),
        }
        // Freezing the generated plan into the document gives the same signals.
        let mut planned = net.clone();
        planned.signals = Some(t.generated.clone());
        let t2 = topology(&build(&planned, None));
        assert!(!t2.signals_generated);
        assert_eq!(t.signals.len(), t2.signals.len(), "{mode:?}");
        for (a, b) in t.signals.iter().zip(&t2.signals) {
            assert_eq!(
                (&a.section, a.facing, a.kind),
                (&b.section, b.facing, b.kind)
            );
            assert!((a.chainage_m - b.chainage_m).abs() < 0.01, "{a:?} {b:?}");
        }
    }
}

#[test]
fn signals_follow_the_design_and_the_planners_changes_are_assessed() {
    use crate::issue::Severity;
    use crate::signal::{SignalAt, SignalKey};
    let net = sample(RailMode::RegionalRail, 7.0, 50.9);
    let dz = build(&net, None);
    // Without changes every signal is generated and none is assessed.
    assert!(!dz.signals.is_empty() && dz.signals.iter().all(|s| s.auto));
    let about = |dz: &Design, id: u32| -> Vec<(Severity, String)> {
        dz.issues
            .iter()
            .filter(|i| i.ref_id == Some(id))
            .map(|i| (i.severity, i.text.clone()))
            .collect()
    };
    assert!(dz
        .signals
        .iter()
        .all(|s| about(&dz, s.signal.id).is_empty()));

    // Removing a generated main signal leaves it out and warns what it protected.
    let main = dz
        .signals
        .iter()
        .find(|s| s.signal.kind == SignalKind::Main)
        .unwrap()
        .signal
        .clone();
    let mut removed = net.clone();
    removed.signals_removed.push(SignalKey {
        at: main.at,
        facing: main.facing,
    });
    let dz2 = build(&removed, None);
    assert_eq!(dz2.signals.len() + 1, dz.signals.len());
    assert!(
        dz2.issues.iter().any(|i| i.severity == Severity::Warning
            && (i.text.starts_with("No signal in front of")
                || i.text.starts_with("No starter signal"))),
        "{:?}",
        dz2.issues
    );
    let t = topology(&dz2);
    assert!(!t.signals_generated);
    assert_eq!(t.signals.len() + 1, topology(&dz).signals.len());

    // A signal inside a switch area is an error.
    let sw = net.switches[0].id;
    let mut inside = net.clone();
    let id = crate::signal::next_id(&inside);
    inside.signals = Some(vec![crate::signal::Signal {
        id,
        at: SignalAt::Leg {
            switch: sw,
            leg: 0,
            x: 3.0,
        },
        facing: 1,
        kind: SignalKind::Main,
        name: String::new(),
        speed_kmh: None,
    }]);
    let dz3 = build(&inside, None);
    assert!(
        about(&dz3, id)
            .iter()
            .any(|(s, t)| *s == Severity::Error && t.contains("inside switch")),
        "{:?}",
        about(&dz3, id)
    );

    // A block signal of the planner's 10 m beyond a generated one is too close; one halfway
    // between two generated ones is assessed too.
    let blocks: Vec<_> = dz
        .signals
        .iter()
        .filter(|s| s.signal.kind == SignalKind::Block && s.signal.facing == 1)
        .filter_map(|s| match s.signal.at {
            SignalAt::Track { track, line, s: c } => Some((track, line, c)),
            _ => None,
        })
        .collect();
    let (track, line, c) = blocks[0];
    let mut close = net.clone();
    let id = crate::signal::next_id(&close);
    close.signals = Some(vec![crate::signal::Signal {
        id,
        at: SignalAt::Track {
            track,
            line,
            s: c + 10.0,
        },
        facing: 1,
        kind: SignalKind::Block,
        name: "B1".into(),
        speed_kmh: None,
    }]);
    let dz4 = build(&close, None);
    assert!(
        about(&dz4, id)
            .iter()
            .any(|(s, t)| *s == Severity::Warning && t.contains("B1 is only 10 m")),
        "{:?}",
        about(&dz4, id)
    );
    // The planner's signal comes on top: the generated one 10 m before it stays.
    assert_eq!(dz4.signals.len(), dz.signals.len() + 1);
}

#[test]
fn lineside_lines_get_distant_and_speed_signals() {
    let speeds = |m: RailMode| {
        let dz = build(&sample(m, 7.0, 50.9), None);
        let t = topology(&dz);
        (dz, t)
    };
    // Light rail: curves below line speed are signed, and announced from the higher speed.
    let (dz, t) = speeds(RailMode::LightRail);
    let sp: Vec<_> = dz
        .signals
        .iter()
        .filter(|s| s.signal.kind == SignalKind::Speed)
        .collect();
    assert!(!sp.is_empty());
    assert!(sp
        .iter()
        .all(|s| s.signal.speed_kmh.is_some_and(|v| v > 0.0)));
    assert!(dz
        .signals
        .iter()
        .any(|s| s.signal.kind == SignalKind::SpeedWarning));
    assert!(t
        .signals
        .iter()
        .filter(|s| s.kind == SignalKind::Speed)
        .all(|s| s.speed_kmh.is_some() && s.overlap_m.is_none()));
    // Commuter rail: main signals without a signal a block length before them get a distant.
    let (dz, _) = speeds(RailMode::CommuterRail);
    assert!(dz
        .signals
        .iter()
        .any(|s| s.signal.kind == SignalKind::Distant));
    // Cab signalling and driving on sight need neither.
    for m in [RailMode::Metro, RailMode::Tram] {
        let (dz, _) = speeds(m);
        assert!(dz.signals.iter().all(|s| !matches!(
            s.signal.kind,
            SignalKind::Distant | SignalKind::Speed | SignalKind::SpeedWarning
        )));
    }
}
