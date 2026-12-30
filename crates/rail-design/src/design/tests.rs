use super::findings::group_gentle_curves;
use super::*;
use crate::geom::at_s;
use crate::issue::{fmt_m, msg, Severity};
use crate::model::{Anchor, Level, Power, SwitchKind, TrackUse};
use crate::params::defaults;

#[test]
fn a_geometry_build_lays_out_the_same_tracks_without_the_checks() {
    let net = crate::sample::sample(RailMode::RegionalRail, 7.0, 50.9);
    let terrain = crate::terrain::Terrain::new();
    let (values, choice) = (BTreeMap::new(), crate::params::SwitchChoice::default());
    let full = build_with_choice(&net, None, &[], &[], &values, &choice, &terrain);
    let quick = build_geometry(&net, None, &[], &values, &choice, &terrain);
    assert_eq!(quick.tracks.len(), full.tracks.len());
    for (a, b) in quick.tracks.iter().zip(&full.tracks) {
        assert_eq!(a.id, b.id);
        assert!((a.length - b.length).abs() < 1e-9);
    }
    assert_eq!(quick.switches.len(), full.switches.len());
    assert!(!full.signals.is_empty());
    assert!(quick.signals.is_empty());
}

/// The tram example with one track marked abandoned.
fn abandoned_in_sample(id: u32) -> (Network, Design) {
    let mut net = crate::sample::sample(RailMode::Tram, 36.3, 33.5);
    for t in net.tracks.iter_mut().filter(|t| t.id == id) {
        t.existing_track = Some(crate::model::ExistingTrack::Abandoned);
    }
    let d = build(&net, None);
    (net, d)
}

#[test]
fn abandoned_track_is_drawn_but_not_run_or_checked() {
    let before = build(&crate::sample::sample(RailMode::Tram, 36.3, 33.5), None);
    assert!(before.crossings.iter().any(|c| c.tracks.contains(&7)));
    let (_, d) = abandoned_in_sample(7);
    assert!(d.track(7).is_none());
    assert_eq!(
        d.abandoned.iter().map(|(t, _)| t.id).collect::<Vec<_>>(),
        [7]
    );
    assert!(d.abandoned[0].1.length > 10.0);
    assert!(!d.crossings.iter().any(|c| c.tracks.contains(&7)));
    assert!(!d.issues.iter().any(|i| i.ref_id == Some(7)));
    let topo = crate::topology::topology(&d);
    assert!(!topo
        .sections
        .iter()
        .any(|s| s.source.kind == "track" && s.source.id == 7));
    assert!(topo
        .sections
        .iter()
        .any(|s| s.source.kind == "track" && s.source.id == 3));
}

#[test]
fn track_off_a_switch_on_an_abandoned_track_keeps_its_place() {
    let before = build(&crate::sample::sample(RailMode::Tram, 36.3, 33.5), None);
    let siding = before.track(6).expect("the example has its siding").clone();
    let (_, d) = abandoned_in_sample(3);
    assert!(d.track(3).is_none());
    assert!(d.switches.is_empty());
    let after = d.track(6).expect("the siding is still built");
    let (a, b) = (siding.centre[0].p, after.centre[0].p);
    assert!((a.x - b.x).abs() < 0.01 && (a.y - b.y).abs() < 0.01);
    assert!(!d
        .issues
        .iter()
        .any(|i| [3, 4, 5].contains(&i.ref_id.unwrap_or(0))));
}

fn straight(id: u32, a: (f64, f64), b: (f64, f64), mode: Option<RailMode>) -> Track {
    Track {
        id,
        name: String::new(),
        start: Anchor::Free {
            x: a.0,
            y: a.1,
            level: None,
        },
        end: Some(Anchor::Free {
            x: b.0,
            y: b.1,
            level: None,
        }),
        points: vec![],
        tracks: 1,
        level: Level::Street,
        power: Power::Auto,
        usage: TrackUse::Running,
        bed: Bed::Auto,
        tunnel: Default::default(),
        structure: Default::default(),
        lead_start_m: 30.0,
        lead_end_m: 30.0,
        radius_start_m: None,
        radius_end_m: None,
        station_curve_start_m: None,
        station_curve_end_m: None,
        directions: vec![],
        mode,
        storage_role: None,
        renews_existing: false,
        osm_ways: Vec::new(),
        existing_track: None,
        osm_source: None,
        single: Vec::new(),
        design_profile: None,
        structures: Vec::new(),
    }
}

#[test]
fn a_track_drawn_on_from_a_track_end_at_another_level_leaves_in_its_direction() {
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.tracks.push(straight(1, (0.0, 0.0), (400.0, 0.0), None));
    net.tracks[0].level = Level::Underground;
    // Drawn on from the tunnel's end at street level, towards a point off its line.
    let mut up = straight(2, (400.0, 0.0), (900.0, 150.0), None);
    up.start = Anchor::Free {
        x: 400.0,
        y: 0.0,
        level: Some(Level::Underground),
    };
    net.tracks.push(up);
    let dz = build(&net, None);
    let g = dz.track(2).expect("built");
    assert!(
        g.centre[0].h.abs() < 1e-6,
        "leaves at {} rad",
        g.centre[0].h
    );
    assert!(g.centre.last().unwrap().p.dist(P2::new(900.0, 150.0)) < 0.01);
    assert!(dz.ends_met.contains(&(2, 0)));

    // The same track ending on the tunnel's start: it arrives in the tunnel's direction.
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.tracks.push(straight(1, (0.0, 0.0), (400.0, 0.0), None));
    net.tracks
        .push(straight(2, (-500.0, -150.0), (0.0, 0.0), None));
    net.tracks[1].level = Level::Underground;
    let g = build(&net, None).track(2).expect("built").clone();
    assert!(g.centre.last().unwrap().h.abs() < 1e-6);

    // A track that turns back from the end is left as drawn.
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.tracks.push(straight(1, (0.0, 0.0), (400.0, 0.0), None));
    net.tracks
        .push(straight(2, (400.0, 0.0), (100.0, 300.0), None));
    let g = build(&net, None).track(2).expect("built").clone();
    assert!((g.centre[0].h - 135f64.to_radians()).abs() < 1e-6);
}

#[test]
fn a_single_track_drawn_on_from_one_line_of_a_double_track_carries_it_on() {
    let issues = |dz: &Design, id: u32| -> Vec<String> {
        dz.issues
            .iter()
            .filter(|i| i.ref_id == Some(id) && i.severity != Severity::Info)
            .map(|i| i.text.clone())
            .collect()
    };
    for single_first in [false, true] {
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        let mut double = straight(1, (0.0, 0.0), (400.0, 0.0), None);
        double.tracks = 2;
        let left = build(
            &Network {
                tracks: vec![double.clone()],
                ..net.clone()
            },
            None,
        )
        .track(1)
        .unwrap()
        .lines[0]
            .last()
            .unwrap()
            .p;
        // On from the left line's end, towards a point off its line.
        let single = straight(2, (left.x, left.y), (2000.0, 100.0), None);
        net.tracks = if single_first {
            vec![Track { id: 1, ..single }, Track { id: 2, ..double }]
        } else {
            vec![double, single]
        };
        let (d, s) = if single_first { (2, 1) } else { (1, 2) };
        let dz = build(&net, None);
        assert!(dz.ends_met.contains(&(d, 1)) && dz.ends_met.contains(&(s, 0)));
        // No open ends at the join, and no clearance error between the two.
        let at_join = |id: u32, other_end: &str| -> Vec<String> {
            issues(&dz, id)
                .into_iter()
                .filter(|t| {
                    (t.starts_with("Open track") && !t.starts_with(other_end))
                        || t.contains("clearance marker")
                })
                .collect()
        };
        assert_eq!(at_join(s, "Open track end"), Vec::<String>::new());
        assert_eq!(at_join(d, "Open track start"), Vec::<String>::new());
        // The single track leaves in the line's direction (the track drawn second follows the first), and
        // trains run from the line onto it.
        let (h0, h1) = (
            dz.track(s).unwrap().centre[0].h,
            dz.track(d).unwrap().lines[0].last().unwrap().h,
        );
        assert!((h0 - h1).abs() < 1e-3, "{h0} rad on from {h1} rad");
        let topo = crate::topology::topology(&dz);
        assert!(topo.links.iter().any(|l| {
            let secs = [l.a.section.as_str(), l.b.section.as_str()];
            secs.iter().any(|x| x.starts_with(&format!("t{d}.0.")))
                && secs.iter().any(|x| x.starts_with(&format!("t{s}.0.")))
        }));
        // A buffer stop on the other line's end only.
        let v = crate::view::view(&dz);
        let buffers = v["layers"]["markers"]["features"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|f| f["properties"]["kind"] == "buffer" && f["properties"]["ref"] == d)
            .count();
        assert_eq!(
            buffers, 3,
            "two at the start, one on the right line at the end"
        );
        // The same in the quick build the editor draws them from.
        let quick = build_geometry(
            &net,
            None,
            &[],
            &BTreeMap::new(),
            &Default::default(),
            &crate::terrain::Terrain::new(),
        );
        let buffers = crate::view::view(&quick)["layers"]["markers"]["features"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|f| f["properties"]["kind"] == "buffer" && f["properties"]["ref"] == d)
            .count();
        assert_eq!(buffers, 3, "quick build");
    }
}

#[test]
fn a_track_split_in_two_carries_on_without_open_ends() {
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.tracks.push(straight(1, (0.0, 0.0), (400.0, 0.0), None));
    net.tracks
        .push(straight(2, (400.0, 0.0), (900.0, 0.0), None));
    for t in &mut net.tracks {
        t.tracks = 2;
    }
    let dz = build(&net, None);
    assert_eq!(
        dz.ends_met.iter().copied().collect::<Vec<_>>(),
        vec![(1, 1), (2, 0)]
    );
    let open: Vec<_> = dz
        .issues
        .iter()
        .filter(|i| i.text.starts_with("Open track"))
        .filter_map(|i| i.at)
        .collect();
    // Only the two outer ends are open.
    assert_eq!(open.len(), 2, "{open:?}");
    assert!(open.iter().all(|p| p.x < 1.0 || p.x > 899.0), "{open:?}");
    // The topology runs through: both lines join at the split.
    let topo = crate::topology::topology(&dz);
    let v = serde_json::to_value(&topo).unwrap();
    let joins = v["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|n| n["kind"] == "join")
        .count();
    assert!(joins >= 2, "{}", v["nodes"]);
    // A different number of tracks, or a turn back, is not carrying on.
    let mut other = net.clone();
    other.tracks[1].tracks = 1;
    assert!(build(&other, None).ends_met.is_empty());
    let mut back = net.clone();
    back.tracks[1] = straight(2, (400.0, 0.0), (400.0, 500.0), None);
    back.tracks[1].tracks = 2;
    assert!(build(&back, None).ends_met.is_empty());
    // Halves of different railway systems still meet, with the warning a station or switch of
    // another system gets (once), or an error when the gauges differ.
    let systems = |m: RailMode| {
        let mut n = net.clone();
        n.tracks[1].mode = Some(m);
        build(&n, None)
            .issues
            .into_iter()
            .filter(|i| i.msg.key.starts_with("rail.track.joins_other"))
            .map(|i| (i.severity, i.msg.key))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        systems(RailMode::Metro),
        vec![(
            Severity::Warning,
            "rail.track.joins_other_system_track".to_string()
        )]
    );
    assert_eq!(systems(RailMode::RegionalRail), vec![]);
    // Intercity continuing a regional track is one main-line system: no warning.
    assert_eq!(systems(RailMode::LongDistanceRail), vec![]);
}

fn join_errors(dz: &Design) -> Vec<(String, String)> {
    dz.issues
        .iter()
        .filter(|i| i.msg.key.starts_with("rail.track.join_") && i.msg.key.contains("differs"))
        .inspect(|i| assert_eq!(i.severity, Severity::Error))
        .map(|i| (i.msg.key.clone(), i.text.clone()))
        .collect()
}

fn flat_profile(length_m: f64, z_m: f64) -> crate::model::DesignProfile {
    crate::model::DesignProfile {
        length_m,
        pvis: vec![crate::model::DesignPvi {
            s_m: 0.0,
            z_m,
            curve_m: 0.0,
        }],
    }
}

#[test]
fn tracks_meeting_end_to_end_on_different_levels_are_an_error() {
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.tracks.push(straight(1, (0.0, 0.0), (400.0, 0.0), None));
    net.tracks
        .push(straight(2, (400.0, 0.0), (900.0, 0.0), None));
    assert_eq!(join_errors(&build(&net, None)), vec![]);
    // A bridge meeting street-level track: one error, with the height difference.
    let mut bridge = net.clone();
    bridge.tracks[1].level = Level::Elevated;
    let dz = build(&bridge, None);
    let errs = join_errors(&dz);
    assert_eq!(errs.len(), 1, "{errs:?}");
    assert_eq!(errs[0].0, "rail.track.join_level_differs_track");
    let h = Level::Elevated.height_m(dz.track_params(2));
    assert!(errs[0].1.contains(&format!("{h:.1} m apart")), "{errs:?}");
    // A tunnel end meeting a surface end.
    let mut tunnel = net.clone();
    tunnel.tracks[0].level = Level::Underground;
    let errs = join_errors(&build(&tunnel, None));
    assert_eq!(errs.len(), 1, "{errs:?}");
    assert!(errs[0].1.contains("Underground") || errs[0].1.contains("underground"));
    // A track that ramps down to the other's level before the join is fine.
    let mut ramped = bridge.clone();
    ramped.tracks[1].start = Anchor::Free {
        x: 400.0,
        y: 0.0,
        level: Some(Level::Street),
    };
    assert_eq!(join_errors(&build(&ramped, None)), vec![]);
}

#[test]
fn design_heights_that_differ_at_a_join_are_an_error() {
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.tracks.push(straight(1, (0.0, 0.0), (400.0, 0.0), None));
    net.tracks
        .push(straight(2, (400.0, 0.0), (900.0, 0.0), None));
    net.tracks[0].design_profile = Some(flat_profile(400.0, 100.0));
    net.tracks[1].design_profile = Some(flat_profile(500.0, 100.05));
    assert_eq!(join_errors(&build(&net, None)), vec![]);
    net.tracks[1].design_profile = Some(flat_profile(500.0, 101.5));
    let errs = join_errors(&build(&net, None));
    assert_eq!(errs.len(), 1, "{errs:?}");
    assert_eq!(errs[0].0, "rail.track.join_height_differs_track");
    assert!(errs[0].1.contains("1.50 m"), "{errs:?}");

    // A track off a switch whose design height is not the main track's there.
    let mut sw = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    sw.tracks.push(straight(1, (0.0, 0.0), (3000.0, 0.0), None));
    sw.switches.push(crate::model::Switch {
        id: 2,
        kind: SwitchKind::Turnout,
        track: 1,
        s: 1000.0,
        element: "db-ew-500-1-12".into(),
        side: -1,
        direction: 1,
        flip: false,
        pin: None,
    });
    let mut b = straight(3, (0.0, 0.0), (2000.0, -60.0), None);
    b.start = Anchor::Switch { switch: 2, leg: 0 };
    sw.tracks.push(b);
    sw.tracks[0].design_profile = Some(flat_profile(3000.0, 200.0));
    let dz = build(&sw, None);
    let errs = join_errors(&dz);
    assert!(errs.is_empty(), "{errs:?}");
    sw.tracks[1].design_profile = Some(flat_profile(1000.0, 203.0));
    let errs = join_errors(&build(&sw, None));
    assert_eq!(errs.len(), 1, "{errs:?}");
    assert_eq!(errs[0].0, "rail.track.join_height_differs_switch");
    assert!(errs[0].1.contains("3.00 m"), "{errs:?}");
}

#[test]
fn tracks_that_end_on_each_others_switches_are_all_built_with_their_ends() {
    // Track 1 carries the switch that track 3 starts from, and ends itself at a switch on track 3:
    // each needs the other first (taken-over railways, alpha retest 10 Dec).
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    let mut a = straight(1, (0.0, 0.0), (3600.0, -120.0), None);
    a.end = Some(Anchor::Switch { switch: 20, leg: 0 });
    net.tracks.push(a);
    let turnout = |id: u32, track: u32, s: f64, side: i8, direction: i8| crate::model::Switch {
        id,
        kind: SwitchKind::Turnout,
        track,
        s,
        element: "db-ew-500-1-12".into(),
        side,
        direction,
        flip: false,
        pin: None,
    };
    net.switches.push(turnout(10, 1, 800.0, -1, 1));
    net.switches.push(turnout(20, 3, 2500.0, 1, -1));
    let mut b = straight(3, (0.0, 0.0), (4500.0, -300.0), None);
    b.start = Anchor::Switch { switch: 10, leg: 0 };
    net.tracks.push(b);
    // And a chain of branches deeper than the build's old fixed number of passes.
    for k in 0..12u32 {
        let (host, sw, id) = (if k == 0 { 3 } else { 100 + k - 1 }, 200 + k, 100 + k);
        net.switches.push(turnout(sw, host, 300.0, -1, 1));
        let mut t = straight(id, (0.0, 0.0), (2000.0, -400.0 * (k + 2) as f64), None);
        t.start = Anchor::Switch { switch: sw, leg: 0 };
        net.tracks.push(t);
    }
    let dz = build(&net, None);
    let lost: Vec<_> = dz
        .issues
        .iter()
        .filter(|i| i.msg.key.starts_with("rail.track.lost_"))
        .map(|i| (i.ref_id, i.msg.key.clone()))
        .collect();
    assert_eq!(lost, vec![]);
    assert!(net.tracks.iter().all(|t| dz.track(t.id).is_some()));
    assert!(dz.track(1).is_some_and(|g| g.end.is_some()));
}

#[test]
fn an_accepted_tight_curve_is_information_with_its_reason() {
    use crate::model::{AcceptKind, Accepted, Pi};
    let mut net = Network::new(RailMode::Metro, [7.0, 50.9]);
    let mut t = straight(1, (0.0, 0.0), (0.0, 120.0), None);
    t.points = vec![
        Pi {
            x: 100.0,
            y: 0.0,
            radius_m: None,
            transition_m: None,
            level: None,
        },
        Pi {
            x: 120.0,
            y: 100.0,
            radius_m: None,
            transition_m: None,
            level: None,
        },
    ];
    net.tracks.push(t);
    let tight = |dz: &Design| -> Vec<Issue> {
        dz.issues
            .iter()
            .filter(|i| i.msg.key.starts_with("rail.alignment.radius_below"))
            .cloned()
            .collect()
    };
    let before = tight(&build(&net, None));
    assert!(before.iter().any(|i| i.severity == Severity::Error));
    // Every tight curve can be accepted, and none is yet.
    assert!(before
        .iter()
        .all(|i| i.accept == Some(AcceptKind::Curve) && i.accepted.is_none()));
    let first = before
        .iter()
        .find(|i| i.severity == Severity::Error)
        .unwrap();
    let at = first.at.unwrap();
    net.accepted.push(Accepted {
        kind: AcceptKind::Curve,
        track: 1,
        x: at.x,
        y: at.y,
        reason: "Existing curve at the river bridge".into(),
    });
    let after = tight(&build(&net, None));
    let kept = after.iter().find(|i| i.at == Some(at)).unwrap();
    assert_eq!(kept.severity, Severity::Info);
    assert_eq!(
        kept.accepted.as_deref(),
        Some("Existing curve at the river bridge")
    );
    // The other curve is judged as before, and an acceptance of another kind changes nothing.
    assert_eq!(
        after.iter().filter(|i| i.accepted.is_some()).count(),
        1,
        "{after:?}"
    );
    net.accepted[0].kind = AcceptKind::Gradient;
    assert!(tight(&build(&net, None))
        .iter()
        .all(|i| i.accepted.is_none()));
    net.accepted[0].kind = AcceptKind::Curve;

    // An edit elsewhere on the track (a point removed, a platform lengthened) moved the accepted
    // curve's bend 40 m: it is still the track's bend nearest to where it was accepted (B053).
    net.accepted[0].x += 40.0;
    let after = tight(&build(&net, None));
    let kept = after.iter().find(|i| i.at == Some(at)).unwrap();
    assert_eq!(
        kept.accepted.as_deref(),
        Some("Existing curve at the river bridge")
    );
    assert_eq!(after.iter().filter(|i| i.accepted.is_some()).count(), 1);
    // Accepted where no bend is near any more: nothing is accepted.
    net.accepted[0].x += 1000.0;
    assert!(tight(&build(&net, None))
        .iter()
        .all(|i| i.accepted.is_none()));
}

#[test]
fn many_gentle_curves_of_a_track_are_one_warning_at_the_tightest() {
    // Syria test: about 450 such warnings along existing lines hid the real problems.
    let curve = |track: u32, r: f64, x: f64| {
        Issue::warning(
            msg!(
                "rail.alignment.radius_below_recommended",
                radius = fmt_m(r),
                recommended = fmt_m(2000.0),
                speed = "120 km/h"
            ),
            Some(P2::new(x, 0.0)),
            track,
        )
    };
    let mut issues = vec![
        curve(1, 1800.0, 0.0),
        curve(1, 1200.0, 1.0),
        curve(1, 900.0, 2.0),
        curve(1, 1500.0, 3.0),
        curve(2, 900.0, 4.0),
        Issue::error(msg!("rail.track.open_end"), None, 1),
    ];
    group_gentle_curves(&mut issues);
    let keys: Vec<(&str, Option<u32>)> = issues
        .iter()
        .map(|i| (i.msg.key.as_str(), i.ref_id))
        .collect();
    assert_eq!(
        keys,
        [
            ("rail.alignment.radius_below_recommended", Some(2)),
            ("rail.track.open_end", Some(1)),
            ("rail.alignment.radius_below_recommended_many", Some(1)),
        ]
    );
    let many = &issues[2];
    assert_eq!(many.at, Some(P2::new(2.0, 0.0)));
    assert!(many.text.starts_with("4 curves"), "{}", many.text);
    assert!(many.text.contains("900 m"), "{}", many.text);
}

#[test]
fn control_points_on_top_of_each_other_are_a_warning() {
    // Syria test, Homs–Hama: clicks while the map moved left points piled on one spot.
    use crate::model::Pi;
    let pi = |x: f64, y: f64| Pi {
        x,
        y,
        radius_m: None,
        transition_m: None,
        level: None,
    };
    let stacked = |points: Vec<Pi>| {
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        let mut t = straight(1, (0.0, 0.0), (4000.0, 0.0), None);
        t.points = points;
        net.tracks.push(t);
        build(&net, None)
            .issues
            .into_iter()
            .find(|i| i.msg.key == "rail.track.stacked_points")
    };
    let i = stacked(vec![
        pi(1000.0, 300.0),
        pi(1000.1, 300.0),
        pi(1000.0, 300.2),
        pi(2500.0, 300.0),
    ])
    .expect("a warning");
    assert_eq!(i.ref_id, Some(1));
    assert!(i.text.starts_with("2 control points"), "{}", i.text);
    assert!(stacked(vec![pi(1000.0, 300.0), pi(2500.0, 300.0)]).is_none());
}

#[test]
fn a_turnout_on_a_gentle_curve_is_a_warning_and_on_a_tight_one_an_error() {
    // Syria N1: a main line fitted as one long curve has no straight part for its turnout.
    use crate::model::Pi;
    let mode = RailMode::RegionalRail;
    let limit = defaults().mode(mode).switch_min_main_radius_m;
    let issue = |radius: f64| {
        let mut net = Network::new(mode, [7.0, 50.9]);
        let mut t = straight(1, (0.0, 0.0), (4000.0, 0.0), None);
        t.points = vec![Pi {
            x: 2000.0,
            y: 400.0,
            radius_m: Some(radius),
            transition_m: None,
            level: None,
        }];
        net.tracks.push(t);
        // The middle of the curve, where the track bends most.
        let dz = build(&net, None);
        let g = dz.track(1).unwrap();
        let bent: Vec<f64> = g
            .centre
            .iter()
            .filter(|q| q.k.abs() > 1e-7)
            .map(|q| q.s)
            .collect();
        assert!(!bent.is_empty());
        net.switches.push(crate::model::Switch {
            id: 2,
            kind: SwitchKind::Turnout,
            track: 1,
            s: (bent[0] + bent[bent.len() - 1]) / 2.0,
            element: defaults().mode(mode).default_turnout.clone(),
            side: 1,
            direction: 1,
            flip: false,
            pin: None,
        });
        let found = build(&net, None)
            .issues
            .into_iter()
            .find(|i| i.ref_id == Some(2) && i.msg.key.starts_with("rail.switch.on_"));
        (net, found)
    };
    let gentle = issue(limit * 2.0).1.expect("a curved turnout is reported");
    assert_eq!(gentle.msg.key, "rail.switch.on_gentle_curve");
    assert_eq!(gentle.severity, Severity::Warning);
    let (mut net, tight) = issue(limit * 0.7);
    let tight = tight.expect("a turnout on a tight curve is reported");
    assert_eq!(tight.msg.key, "rail.switch.on_curve");
    assert_eq!(tight.severity, Severity::Error);
    // A junction kept on the curve by decision (Syria, 29 Dec 2026): accepted with a reason, it is
    // information, found again by its switch wherever it moved to.
    use crate::model::{AcceptKind, Accepted};
    assert_eq!(tight.accept, Some(AcceptKind::Switch));
    assert!(
        gentle.accept.is_none(),
        "a warning on a gentle curve is not accepted"
    );
    let place = tight.at.unwrap();
    let on_curve = |net: &Network| {
        build(net, None)
            .issues
            .into_iter()
            .find(|i| i.ref_id == Some(2) && i.msg.key == "rail.switch.on_curve")
            .unwrap()
    };
    let accepted = |track: u32, dx: f64| Accepted {
        kind: AcceptKind::Switch,
        track,
        x: place.x + dx,
        y: place.y,
        reason: "No straight track near the junction; reduced diverging speed".into(),
    };
    net.accepted.push(accepted(2, 0.0));
    let kept = on_curve(&net);
    assert_eq!(kept.severity, Severity::Info);
    assert_eq!(
        kept.accepted.as_deref(),
        Some("No straight track near the junction; reduced diverging speed")
    );
    net.accepted = vec![accepted(2, 50.0)];
    assert_eq!(on_curve(&net).severity, Severity::Info);
    // Another switch's acceptance or the track's does not count.
    for other in [accepted(3, 0.0), accepted(1, 0.0)] {
        net.accepted = vec![other];
        assert_eq!(on_curve(&net).severity, Severity::Error);
    }
    net.accepted = vec![Accepted {
        kind: AcceptKind::Curve,
        ..accepted(2, 0.0)
    }];
    assert_eq!(on_curve(&net).severity, Severity::Error);
}

#[test]
fn a_pinned_switch_stays_put_when_its_tracks_curves_change() {
    // Syria test, 23 Dec 2026: a mode change gave a long line other curves, and every switch on it moved
    // along it by the difference in length before it.
    use crate::model::{Pi, SwitchPin};
    let pi = |x: f64, y: f64| Pi {
        x,
        y,
        radius_m: None,
        transition_m: None,
        level: None,
    };
    let mut net = Network::new(RailMode::LongDistanceRail, [38.0, 35.0]);
    let mut t = straight(1, (0.0, 0.0), (20000.0, 3000.0), None);
    t.points = vec![pi(4000.0, 1500.0), pi(8000.0, 0.0), pi(12000.0, 2000.0)];
    net.tracks.push(t);
    net.switches.push(crate::model::Switch {
        id: 2,
        kind: SwitchKind::Turnout,
        track: 1,
        s: 18000.0,
        element: defaults()
            .mode(RailMode::LongDistanceRail)
            .default_turnout
            .clone(),
        side: 1,
        direction: 1,
        flip: false,
        pin: None,
    });
    // Where the switch starts on the map.
    let toe = |n: &Network| {
        let dz = build(n, None);
        let g = dz.switches.iter().find(|w| w.id == 2).expect("built");
        at_s(&dz.track(1).unwrap().centre, g.s0).p
    };
    let was = toe(&net);
    let reshaped = |n: &Network| {
        let mut n = n.clone();
        n.tracks[0].mode = Some(RailMode::Tram);
        n
    };
    // Unpinned, it moves with the new length of the curves before it.
    let drift = toe(&reshaped(&net)).dist(was);
    assert!(
        drift > 5.0,
        "the test's curves should move an unpinned switch: {drift}"
    );
    // Pinned, it stays where it was, and the build says where it is now.
    net.switches[0].pin = Some(SwitchPin {
        x: was.x,
        y: was.y,
        s: 18000.0,
    });
    let now = reshaped(&net);
    assert!(toe(&now).dist(was) < 0.5);
    let dz = build(&now, None);
    let w = &dz.network.switches[0];
    assert!((w.s - 18000.0).abs() > 5.0);
    assert_eq!(w.pin.map(|p| p.s), Some(w.s));
    // A switch moved since its pin was taken goes by its chainage: the pin is stale.
    let mut moved = now.clone();
    moved.switches[0].s = 17000.0;
    let dz = build(&moved, None);
    assert_eq!(dz.network.switches[0].s, 17000.0);
    // A pin far off the track (the track drawn anew elsewhere) does not pull the switch either.
    let mut far = now.clone();
    far.switches[0].pin = Some(SwitchPin {
        x: was.x,
        y: was.y + 500.0,
        s: 18000.0,
    });
    assert_eq!(build(&far, None).network.switches[0].s, 18000.0);
    // Nor does a pin beyond the end of a track shortened since: the switch keeps its chainage.
    let mut short = now.clone();
    let along = P2::new(8000.0, 1000.0).unit();
    let end = was.sub(along.mul(10.0));
    short.tracks[0].end = Some(Anchor::Free {
        x: end.x,
        y: end.y,
        level: None,
    });
    let dz = build(&short, None);
    assert_eq!(pinned_s(&short.switches[0], dz.track(1).unwrap()), None);
    // Short of the end, the same pin holds.
    assert!(pinned_s(&now.switches[0], build(&now, None).track(1).unwrap()).is_some());
    // Only the stretch of line within reach of the saved chainage is searched: a pin saved with a chainage
    // far from where its point lies on the line is not followed there.
    let mut elsewhere = now.clone();
    elsewhere.switches[0].s = 5000.0;
    elsewhere.switches[0].pin = Some(SwitchPin {
        x: was.x,
        y: was.y,
        s: 5000.0,
    });
    assert_eq!(build(&elsewhere, None).network.switches[0].s, 5000.0);
}

#[test]
fn a_turnout_without_a_diverging_track_is_a_warning() {
    // Syria test: turnout 12 on track 9 was placed and flipped, but its branch was never drawn,
    // and no check said so.
    let mode = RailMode::RegionalRail;
    let mut net = Network::new(mode, [7.0, 50.9]);
    net.tracks
        .push(straight(1, (0.0, 0.0), (4000.0, 0.0), None));
    net.switches.push(crate::model::Switch {
        id: 2,
        kind: SwitchKind::Turnout,
        track: 1,
        s: 1000.0,
        element: defaults().mode(mode).default_turnout.clone(),
        side: 1,
        direction: 1,
        flip: false,
        pin: None,
    });
    let branch_free = |net: &Network, draft: Option<u32>| {
        build(net, draft)
            .issues
            .into_iter()
            .filter(|i| i.msg.key == "rail.switch.branch_free")
            .collect::<Vec<_>>()
    };
    let found = branch_free(&net, None);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].ref_id, Some(2));
    assert_eq!(found[0].severity, Severity::Warning);
    // A crossover has no diverging track of its own.
    let mut crossover = net.clone();
    crossover.switches[0].kind = SwitchKind::Crossover;
    assert!(branch_free(&crossover, None).is_empty());
    // Its branch drawn, or being drawn: no warning.
    let mut branch = straight(3, (0.0, 0.0), (1200.0, 300.0), None);
    branch.start = Anchor::Switch { switch: 2, leg: 0 };
    net.tracks.push(branch);
    assert!(branch_free(&net, None).is_empty());
    assert!(branch_free(&net, Some(3)).is_empty());
}

#[test]
fn a_crossover_on_a_gentle_curve_is_fine_and_on_a_tight_one_a_warning() {
    // Damascus airport: a station's double track with a slight curve had no straight part long
    // enough for a crossover.
    use crate::model::Pi;
    for mode in [RailMode::Tram, RailMode::RegionalRail] {
        let limit = defaults().mode(mode).switch_min_main_radius_m;
        let issues = |radius: f64| {
            let mut net = Network::new(mode, [7.0, 50.9]);
            let mut t = straight(1, (0.0, 0.0), (4000.0, 0.0), None);
            t.tracks = 2;
            t.points = vec![Pi {
                x: 2000.0,
                y: radius / 4.0,
                radius_m: Some(radius),
                transition_m: None,
                level: None,
            }];
            net.tracks.push(t);
            let g = build(&net, None).track(1).cloned().unwrap();
            let bent: Vec<f64> = g
                .centre
                .iter()
                .filter(|q| q.k.abs() > 1e-7)
                .map(|q| q.s)
                .collect();
            assert!(!bent.is_empty());
            net.switches.push(crate::model::Switch {
                id: 2,
                kind: SwitchKind::Crossover,
                track: 1,
                s: (bent[0] + bent[bent.len() - 1]) / 2.0 - 20.0,
                element: defaults().mode(mode).default_turnout.clone(),
                side: 1,
                direction: 1,
                flip: false,
                pin: None,
            });
            build(&net, None)
                .issues
                .into_iter()
                .filter(|i| i.ref_id == Some(2))
                .collect::<Vec<_>>()
        };
        let gentle = issues(limit * 2.0);
        assert!(
            !gentle.iter().any(|i| i.msg.key.contains("curve")),
            "{mode:?}: {gentle:?}"
        );
        let tight = issues(limit * 0.7);
        let on_curve = tight
            .iter()
            .find(|i| i.msg.key == "rail.switch.crossover_on_curve")
            .unwrap_or_else(|| panic!("{mode:?}: {tight:?}"));
        assert_eq!(on_curve.severity, Severity::Warning);
        assert!(
            !tight.iter().any(|i| i.msg.key == "rail.switch.on_curve"),
            "{mode:?}: {tight:?}"
        );
    }
}

#[test]
fn default_crossovers_and_scissors_build_without_errors_for_every_mode() {
    for mode in RailMode::ALL {
        for kind in [SwitchKind::Crossover, SwitchKind::Scissors] {
            let mut net = Network::new(mode, [7.0, 50.9]);
            let mut t = straight(1, (0.0, 0.0), (1500.0, 0.0), None);
            t.tracks = 2;
            net.tracks.push(t);
            net.switches.push(crate::model::Switch {
                id: 2,
                kind,
                track: 1,
                s: 400.0,
                element: defaults().mode(mode).default_turnout.clone(),
                side: 1,
                direction: 1,
                flip: false,
                pin: None,
            });
            let dz = build(&net, None);
            let errors: Vec<_> = dz
                .issues
                .iter()
                .filter(|i| i.ref_id == Some(2) && i.severity == Severity::Error)
                .map(|i| i.text.clone())
                .collect();
            assert!(errors.is_empty(), "{mode:?} {kind:?}: {errors:?}");
            assert!(
                dz.switches.iter().any(|s| s.id == 2 && s.fits),
                "{mode:?} {kind:?}"
            );
        }
    }
}

#[test]
fn no_generated_signal_holds_a_tram_on_its_scissors_crossover() {
    // Damascus, signal g27: on the short piece of track between the two halves of a tram
    // scissors, a tram held at the signal stood on the half behind it, which the next train's
    // route needed, and both waited for ever.
    let mode = RailMode::Tram;
    let mut net = Network::new(mode, [7.0, 50.9]);
    let mut t = straight(1, (0.0, 0.0), (1500.0, 0.0), None);
    t.tracks = 2;
    net.tracks.push(t);
    net.switches.push(crate::model::Switch {
        id: 2,
        kind: SwitchKind::Scissors,
        track: 1,
        s: 400.0,
        element: defaults().mode(mode).default_turnout.clone(),
        side: 1,
        direction: 1,
        flip: false,
        pin: None,
    });
    let t = crate::topology::topology(&build(&net, None));
    let sw = t.switches.iter().find(|s| s.id == 2).unwrap();
    let inner: Vec<&str> = t
        .sections
        .iter()
        .filter(|s| {
            sw.nodes.contains(&s.from) && sw.nodes.contains(&s.to) && !sw.legs.contains(&s.id)
        })
        .map(|s| s.id.as_str())
        .collect();
    assert!(!inner.is_empty(), "{:?}", sw.nodes);
    let on: Vec<_> = t
        .signals
        .iter()
        .filter(|g| inner.contains(&g.section.as_str()))
        .collect();
    assert!(on.is_empty(), "{on:?}");
    // The scissors is still protected from both sides of both tracks.
    assert!(t.signals.len() >= 4, "{:?}", t.signals);
}

#[test]
fn a_tram_scissors_too_tight_for_its_diamond_is_two_mirrored_crossovers_of_its_own_turnout() {
    let mode = RailMode::Tram;
    let mut net = Network::new(mode, [7.0, 50.9]);
    let mut t = straight(1, (0.0, 0.0), (1500.0, 0.0), None);
    t.tracks = 2;
    net.tracks.push(t);
    let element = defaults().mode(mode).default_turnout.clone();
    net.switches.push(crate::model::Switch {
        id: 2,
        kind: SwitchKind::Scissors,
        track: 1,
        s: 400.0,
        element: element.clone(),
        side: 1,
        direction: 1,
        flip: false,
        pin: None,
    });
    let dz = build(&net, None);
    let sw = dz.switches.iter().find(|s| s.id == 2).unwrap();
    assert!(sw.fits);
    assert_eq!(sw.element, element, "built with the project's own turnout");
    assert!(sw.diamonds.is_empty(), "no diamond between the tracks");
    assert_eq!(sw.paths.len(), 2);
    // Four separate blade tips: two on each track, none shared by the two crossovers.
    assert_eq!(sw.toes.len(), 4);
    for i in 0..4 {
        for j in i + 1..4 {
            assert!(sw.toes[i].dist(sw.toes[j]) > 1.0, "{:?}", sw.toes);
        }
    }
    // The two crossovers lean opposite ways: trains cross from either track in either direction.
    let lean = |k: usize| {
        let p = &sw.paths[k];
        let (a, b) = (p[0].p, p[p.len() - 1].p);
        ((b.y - a.y) * (b.x - a.x)).signum()
    };
    assert_ne!(lean(0), lean(1));
    assert!(!dz
        .issues
        .iter()
        .any(|i| i.ref_id == Some(2) && i.text.contains("built with")));
}

#[test]
fn a_tram_scissors_with_no_room_ahead_before_a_curve_is_built_towards_the_other_side() {
    let mut net = Network::new(RailMode::Tram, [7.0, 50.9]);
    let mut t = straight(1, (-600.0, 0.0), (300.0, 600.0), None);
    t.tracks = 2;
    t.points = vec![crate::model::Pi {
        x: 300.0,
        y: 0.0,
        radius_m: Some(100.0),
        transition_m: None,
        level: None,
    }];
    net.tracks.push(t);
    let dz0 = build(&net, None);
    let curve_s = dz0
        .track(1)
        .unwrap()
        .centre
        .iter()
        .find(|q| q.k.abs() > 1e-6)
        .map(|q| q.s)
        .unwrap();
    // One crossover (about 27 m) fits before the curve; two in a row (about 56 m) do not.
    net.switches.push(crate::model::Switch {
        id: 2,
        kind: SwitchKind::Scissors,
        track: 1,
        s: curve_s - 35.0,
        element: defaults().mode(RailMode::Tram).default_turnout.clone(),
        side: 1,
        direction: 1,
        flip: false,
        pin: None,
    });
    let dz = build(&net, None);
    let sw = dz.switches.iter().find(|s| s.id == 2).unwrap();
    assert!(sw.diamonds.is_empty(), "two crossovers in a row");
    assert!(
        sw.s1 <= curve_s,
        "{} .. {} runs into the curve at {curve_s}",
        sw.s0,
        sw.s1
    );
    let errors: Vec<_> = dz
        .issues
        .iter()
        .filter(|i| i.ref_id == Some(2) && i.severity == Severity::Error)
        .map(|i| i.text.clone())
        .collect();
    assert!(errors.is_empty(), "{errors:?}");
}

#[test]
fn a_crossover_running_into_a_curve_ends_on_both_tracks() {
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    let mut t = straight(1, (-600.0, 0.0), (300.0, 600.0), None);
    t.tracks = 2;
    t.points = vec![crate::model::Pi {
        x: 300.0,
        y: 0.0,
        radius_m: Some(300.0),
        transition_m: None,
        level: None,
    }];
    net.tracks.push(t);
    let dz0 = build(&net, None);
    let g = dz0.track(1).unwrap();
    // The curve (with its transition) starts where the curvature first leaves zero.
    let curve_s = g
        .centre
        .iter()
        .find(|q| q.k.abs() > 1e-6)
        .map(|q| q.s)
        .unwrap();
    let element = defaults()
        .mode(RailMode::RegionalRail)
        .default_turnout
        .clone();
    net.switches.push(crate::model::Switch {
        id: 2,
        kind: SwitchKind::Crossover,
        track: 1,
        s: curve_s - 30.0,
        element,
        side: 1,
        direction: 1,
        flip: false,
        pin: None,
    });
    let dz = build(&net, None);
    let g = dz.track(1).unwrap();
    let sw = dz
        .switches
        .iter()
        .find(|s| s.id == 2)
        .expect("crossover built");
    assert!(
        sw.s1 > curve_s + 10.0,
        "the crossover reaches into the curve"
    );
    let off_track = |p: crate::geom::P2| {
        g.lines
            .iter()
            .map(|l| {
                l.windows(2)
                    .map(|w| {
                        let (a, b) = (w[0].p, w[1].p);
                        let ab = b.sub(a);
                        let t = (p.sub(a).dot(ab) / ab.dot(ab).max(1e-12)).clamp(0.0, 1.0);
                        a.add(ab.mul(t)).dist(p)
                    })
                    .fold(f64::INFINITY, f64::min)
            })
            .fold(f64::INFINITY, f64::min)
    };
    let path = &sw.paths[0];
    for end in [path.first().unwrap().p, path.last().unwrap().p] {
        assert!(
            off_track(end) < 0.15,
            "crossover end {:?} is {:.2} m off the tracks",
            end,
            off_track(end)
        );
    }
}

#[test]
fn main_line_modes_share_track_through_switches_stations_and_joints() {
    // Syria: intercity, regional and commuter trains run on one network. A regional track
    // continuing an intercity one, and a commuter branch off an intercity turnout, are one
    // railway system: no warning and no changeover point needed.
    use crate::model::Switch;
    let joins = |dz: &Design| {
        dz.issues
            .iter()
            .filter(|i| i.msg.key.starts_with("rail.track.joins_other"))
            .map(|i| i.msg.key.clone())
            .collect::<Vec<_>>()
    };
    let mut net = Network::new(RailMode::LongDistanceRail, [36.3, 33.5]);
    net.tracks
        .push(straight(1, (-2000.0, 0.0), (0.0, 0.0), None));
    net.tracks.push(straight(
        2,
        (0.0, 0.0),
        (2000.0, 0.0),
        Some(RailMode::RegionalRail),
    ));
    net.switches.push(Switch {
        id: 3,
        kind: SwitchKind::Turnout,
        track: 1,
        s: 1000.0,
        element: defaults()
            .mode(RailMode::LongDistanceRail)
            .default_turnout
            .clone(),
        side: 1,
        direction: 1,
        flip: false,
        pin: None,
    });
    let mut branch = straight(
        4,
        (0.0, 0.0),
        (-200.0, 2000.0),
        Some(RailMode::CommuterRail),
    );
    branch.start = Anchor::Switch { switch: 3, leg: 0 };
    net.tracks.push(branch);
    let dz = build(&net, None);
    assert!(joins(&dz).is_empty(), "{:?}", joins(&dz));
    // They are still told apart, so a changeover point placed there has something to mark.
    assert_eq!(system_joins(&dz, None).len(), 2);
    // A different gauge is still an error.
    let mut narrow = net.clone();
    let mut p = defaults().mode(RailMode::LongDistanceRail).clone();
    p.gauge_mm = 1000.0;
    narrow.params = Some(p);
    let dz = build(&narrow, None);
    assert_eq!(
        joins(&dz),
        [
            "rail.track.joins_other_gauge",
            "rail.track.joins_other_gauge"
        ]
    );
    // A metro branch off the intercity turnout is another system: a warning, as before.
    net.tracks[2].mode = Some(RailMode::Metro);
    let dz = build(&net, None);
    assert_eq!(joins(&dz), ["rail.track.joins_other_system_switch"]);
}

#[test]
fn rail_modes_share_track_within_their_system_only() {
    use RailMode::*;
    let main = [CommuterRail, RegionalRail, LongDistanceRail, HighSpeedRail];
    for a in main {
        for b in main {
            assert!(a.shares_track_with(b), "{a:?} {b:?}");
        }
        for b in [Tram, LightRail, Metro] {
            assert!(
                !a.shares_track_with(b) && !b.shares_track_with(a),
                "{a:?} {b:?}"
            );
        }
    }
    assert!(Tram.shares_track_with(LightRail));
    assert!(!Tram.shares_track_with(Metro) && !LightRail.shares_track_with(Metro));
}

#[test]
fn a_marked_changeover_turns_a_join_of_two_systems_into_information() {
    use crate::model::Changeover;
    let key = |dz: &Design, k: &str| {
        dz.issues
            .iter()
            .filter(|i| i.msg.key == k)
            .map(|i| i.severity)
            .collect::<Vec<_>>()
    };
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.tracks
        .push(straight(1, (-400.0, 0.0), (0.0, 0.0), None));
    net.tracks
        .push(straight(2, (0.0, 0.0), (400.0, 0.0), Some(RailMode::Tram)));
    // Free ends of two systems that meet: a warning, on one of the two tracks.
    let dz = build(&net, None);
    assert_eq!(
        key(&dz, "rail.track.joins_other_system_track"),
        [Severity::Warning]
    );
    let j = system_joins(&dz, None);
    assert_eq!(j.len(), 1);
    assert_eq!(
        (j[0].track, j[0].mode, j[0].other, j[0].what),
        (2, RailMode::Tram, RailMode::RegionalRail, JoinWhat::Track)
    );
    // Marked as a changeover point: information instead.
    net.changeovers.push(Changeover {
        id: 3,
        name: "Tram-train link".into(),
        x: 8.0,
        y: 2.0,
        modes: vec![RailMode::Tram, RailMode::RegionalRail],
        vehicles: vec![],
    });
    assert_eq!(net.next_id(), 4);
    let dz = build(&net, None);
    assert!(key(&dz, "rail.track.joins_other_system_track").is_empty());
    assert_eq!(
        key(&dz, "rail.track.joins_other_system_marked"),
        [Severity::Info]
    );
    assert!(key(&dz, "rail.changeover.no_join").is_empty());
    let mut both = vec![RailMode::Tram, RailMode::RegionalRail];
    both.sort();
    assert_eq!(changeover_modes(&dz, &net.changeovers[0], None), both);
    // The view lists it with the systems that join there.
    let v = crate::view::view(&dz);
    assert_eq!(v["changeovers"][0]["id"], 3);
    assert_eq!(v["changeovers"][0]["joins"].as_array().unwrap().len(), 2);
    // A different gauge stays an error, marked or not.
    let mut narrow = net.clone();
    let mut p = defaults().mode(RailMode::RegionalRail).clone();
    p.gauge_mm = 1000.0;
    narrow.params = Some(p);
    let dz = build(&narrow, None);
    assert_eq!(key(&dz, "rail.track.joins_other_gauge"), [Severity::Error]);
    assert!(key(&dz, "rail.track.joins_other_system_marked").is_empty());
    // A changeover point away from any join does nothing, and says so.
    net.changeovers[0].x = 200.0;
    net.changeovers[0].y = 100.0;
    let dz = build(&net, None);
    assert_eq!(
        key(&dz, "rail.track.joins_other_system_track"),
        [Severity::Warning]
    );
    assert_eq!(key(&dz, "rail.changeover.no_join"), [Severity::Warning]);
    // It round-trips through the saved document, and is left out when there is none.
    let back: Network = serde_json::from_value(serde_json::to_value(&net).unwrap()).unwrap();
    assert_eq!(back.changeovers, net.changeovers);
    net.changeovers.clear();
    assert!(serde_json::to_value(&net)
        .unwrap()
        .get("changeovers")
        .is_none());
}

#[test]
fn a_track_joining_a_station_of_another_system_at_a_changeover_is_information() {
    use crate::model::{Changeover, Station};
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.stations.push(Station {
        id: 1,
        name: "Hub".into(),
        x: 0.0,
        y: 0.0,
        rotation_deg: 0.0,
        level: Level::Street,
        side_platforms: 2,
        island_platforms: 0,
        platform_length_m: 120.0,
        mode: None,
        curve_radius_m: None,
        ends: Default::default(),
    });
    let mut t = straight(2, (0.0, 0.0), (500.0, 0.0), Some(RailMode::Tram));
    t.start = Anchor::Station {
        station: 1,
        end: 1,
        tracks: vec![0],
    };
    net.tracks.push(t);
    let dz = build(&net, None);
    let j = system_joins(&dz, None);
    assert_eq!(j.len(), 1);
    assert_eq!(j[0].what, JoinWhat::Station);
    assert!(dz
        .issues
        .iter()
        .any(|i| i.msg.key == "rail.track.joins_other_system_station"
            && i.severity == Severity::Warning));
    net.changeovers.push(Changeover {
        id: 3,
        name: String::new(),
        x: j[0].at.x,
        y: j[0].at.y,
        modes: vec![],
        vehicles: vec!["some-tram-train".into()],
    });
    let dz = build(&net, None);
    assert!(!dz
        .issues
        .iter()
        .any(|i| i.msg.key == "rail.track.joins_other_system_station"));
    assert!(dz
        .issues
        .iter()
        .any(|i| i.msg.key == "rail.track.joins_other_system_marked"
            && i.severity == Severity::Info
            && i.ref_id == Some(2)));
}

#[test]
fn two_systems_cross_on_one_shared_diamond() {
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.tracks
        .push(straight(1, (-400.0, 0.0), (400.0, 0.0), None));
    net.tracks.push(straight(
        2,
        (0.0, -300.0),
        (0.0, 300.0),
        Some(RailMode::Tram),
    ));
    let dz = build(&net, None);
    assert_eq!(dz.track_mode(1), RailMode::RegionalRail);
    assert_eq!(dz.track_mode(2), RailMode::Tram);
    // Each track keeps its own design values.
    assert_eq!(
        dz.track_params(2).label,
        defaults().mode(RailMode::Tram).label
    );
    assert_eq!(dz.crossings.len(), 1, "{:?}", dz.crossings);
    let c = &dz.crossings[0];
    assert_eq!(c.kind, CrossingKind::Diamond);
    assert_eq!(c.modes, [RailMode::RegionalRail, RailMode::Tram]);
    assert_eq!(c.id, "x1-2-0");
    assert!(dz
        .issues
        .iter()
        .any(|i| i.text.contains("Only one train at a time")));
    assert!(!dz.issues.iter().any(|i| i.severity == Severity::Error));
}

#[test]
fn a_track_in_an_open_cutting_passes_under_a_street_level_track() {
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.tracks
        .push(straight(1, (-400.0, 0.0), (400.0, 0.0), None));
    let mut cut = straight(2, (0.0, -300.0), (0.0, 300.0), None);
    cut.level = Level::Cutting;
    net.tracks.push(cut);
    let dz = build(&net, None);
    assert_eq!(dz.crossings.len(), 1, "{:?}", dz.crossings);
    assert_eq!(dz.crossings[0].kind, CrossingKind::GradeSeparated);
    let g = dz.track(2).unwrap();
    assert_eq!(g.level_at(g.length / 2.0), Some(Level::Cutting));
    // Open, below the street, between a tunnel and the street.
    assert!(!Level::Cutting.underground() && Level::Cutting.below_street());
    let p = dz.track_params(2);
    assert!(
        Level::Underground.height_m(p) < Level::Cutting.height_m(p)
            && Level::Cutting.height_m(p) < 0.0
    );
    // The map draws the trench and its walls on the cutting's own level.
    let v = crate::view::view(&dz);
    let z = Level::Cutting.order();
    let has = |layer: &str, kind: &str| {
        v["layers"][layer]["features"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| {
                f["properties"]["kind"] == kind
                    && f["properties"]["z"] == z
                    && f["properties"]["ref"] == 2
            })
    };
    assert!(has("structures", "cutting"));
    assert!(has("edges", "cutting_edge"));
    assert!(
        !dz.issues.iter().any(|i| i.severity == Severity::Error),
        "{:?}",
        dz.issues
    );
}

/// A high-speed main track with a 1:26.5 turnout and a track from its leg through `via`.
fn branch_off_a_high_speed_track(via: (f64, f64), to_x: f64) -> Design {
    let mut net = Network::new(RailMode::HighSpeedRail, [7.0, 50.9]);
    net.tracks
        .push(straight(1, (0.0, 0.0), (3000.0, 0.0), None));
    net.switches.push(crate::model::Switch {
        id: 2,
        kind: SwitchKind::Turnout,
        track: 1,
        s: 1000.0,
        element: "db-ew-2500-1-26.5-fb".into(),
        side: -1,
        direction: 1,
        flip: false,
        pin: None,
    });
    let mut b = straight(3, (0.0, 0.0), (to_x, via.1), None);
    b.start = Anchor::Switch { switch: 2, leg: 0 };
    b.points = vec![crate::model::Pi {
        x: via.0,
        y: via.1,
        radius_m: None,
        transition_m: None,
        level: None,
    }];
    net.tracks.push(b);
    build(&net, None)
}

fn clearance_errors(dz: &Design) -> Vec<String> {
    dz.issues
        .iter()
        .filter(|i| i.severity == Severity::Error && i.text.contains("clearance marker"))
        .map(|i| i.text.clone())
        .collect()
}

#[test]
fn a_loop_off_a_flat_high_speed_turnout_is_not_too_close_while_it_moves_away() {
    // Damascus–Aleppo test: the leg ends 1.8 m from the main track and the loop reaches the
    // 3.5 m clearance some 45 m further on, beyond the fixed allowance after a switch.
    let dz = branch_off_a_high_speed_track((1232.0, -7.0), 2500.0);
    assert!(
        clearance_errors(&dz).is_empty(),
        "{:?}",
        clearance_errors(&dz)
    );
}

#[test]
fn a_track_off_a_flat_turnout_that_stays_near_the_main_track_is_too_close() {
    let dz = branch_off_a_high_speed_track((1500.0, -3.2), 2500.0);
    assert!(!clearance_errors(&dz).is_empty(), "{:?}", dz.issues);
}

#[test]
fn a_flat_crossing_with_a_high_speed_line_is_an_error() {
    let mut net = Network::new(RailMode::HighSpeedRail, [7.0, 50.9]);
    net.tracks
        .push(straight(1, (-2000.0, 0.0), (2000.0, 0.0), None));
    net.tracks.push(straight(
        2,
        (0.0, -300.0),
        (0.0, 300.0),
        Some(RailMode::Tram),
    ));
    let dz = build(&net, None);
    assert!(dz
        .issues
        .iter()
        .any(|i| i.severity == Severity::Error && i.text.contains("high-speed")));
}

#[test]
fn a_too_flat_diamond_names_both_tracks() {
    // A branch crossing its own line's other track at about 3°: the error names both, by name
    // or as "track 2" (Syria test).
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    let mut main = straight(1, (-2000.0, 0.0), (2000.0, 0.0), None);
    main.name = "Main line".into();
    net.tracks.push(main);
    net.tracks
        .push(straight(2, (-1000.0, -50.0), (1000.0, 50.0), None));
    let dz = build(&net, None);
    let flat = dz
        .issues
        .iter()
        .find(|i| i.msg.key == "rail.crossing.diamond_too_flat")
        .unwrap_or_else(|| panic!("{:?}", dz.issues));
    assert_eq!(flat.severity, Severity::Error);
    assert!(
        flat.text.contains("between Main line and track 2"),
        "{}",
        flat.text
    );
}

#[test]
fn a_track_joining_another_systems_station_is_flagged() {
    let mut net = Network::new(RailMode::Metro, [7.0, 50.9]);
    net.stations.push(Station {
        id: 1,
        name: "Riverside".into(),
        x: 0.0,
        y: 0.0,
        rotation_deg: 0.0,
        level: Level::Street,
        side_platforms: 0,
        island_platforms: 1,
        platform_length_m: 120.0,
        mode: None,
        curve_radius_m: None,
        ends: Default::default(),
    });
    let mut t = straight(2, (0.0, 0.0), (600.0, 0.0), Some(RailMode::Tram));
    t.start = Anchor::Station {
        station: 1,
        end: 1,
        tracks: vec![0],
    };
    net.tracks.push(t);
    let dz = build(&net, None);
    assert!(dz
        .issues
        .iter()
        .any(|i| i.text.contains("separate railway systems")));
}

#[test]
fn a_platform_on_straight_station_track_is_not_flagged_as_curved() {
    let mut net = Network::new(RailMode::Tram, [7.0, 50.9]);
    net.stations.push(Station {
        id: 1,
        name: "S1".into(),
        x: 0.0,
        y: 0.0,
        rotation_deg: 30.0,
        level: Level::Street,
        side_platforms: 2,
        island_platforms: 0,
        platform_length_m: 45.0,
        mode: None,
        curve_radius_m: None,
        ends: Default::default(),
    });
    let d = build(&net, None);
    assert!(d.stations[0].platform_radius_m().is_infinite());
    assert!(d.params_for(RailMode::Tram).platform_min_radius_m > 0.0);
    assert!(!d
        .issues
        .iter()
        .any(|i| i.msg.key == "rail.station.platform_curved"));
    // Curved tighter than the platform minimum: warned, with the real radius.
    net.stations[0].curve_radius_m = Some(100.0);
    let d = build(&net, None);
    assert!(d.stations[0].platform_radius_m() < d.params_for(RailMode::Tram).platform_min_radius_m);
    assert!(d
        .issues
        .iter()
        .any(|i| i.msg.key == "rail.station.platform_curved"));
    // Gently curved: no warning.
    net.stations[0].curve_radius_m = Some(-2000.0);
    let d = build(&net, None);
    assert!(!d
        .issues
        .iter()
        .any(|i| i.msg.key == "rail.station.platform_curved"));
}

#[test]
fn a_short_track_between_curved_stations_still_fits() {
    use crate::alignment::VertexKind;
    let mut net = Network::new(RailMode::Metro, [36.3, 33.5]);
    for (id, x) in [(1u32, 0.0), (2, 260.0)] {
        net.stations.push(Station {
            id,
            name: format!("S{id}"),
            x,
            y: 0.0,
            rotation_deg: 0.0,
            level: Level::Street,
            side_platforms: 2,
            island_platforms: 0,
            platform_length_m: 120.0,
            mode: None,
            curve_radius_m: Some(400.0),
            ends: Default::default(),
        });
    }
    let at = |station: u32, end: u8| Anchor::Station {
        station,
        end,
        tracks: vec![0, 1],
    };
    let t: crate::model::Track = serde_json::from_value(serde_json::json!({
        "id": 10, "start": at(1, 1), "end": at(2, 0), "tracks": 2, "level": Level::Street,
    }))
    .unwrap();
    let (lead0, lead1) = (t.lead_start_m, t.lead_end_m);
    net.tracks.push(t);
    let d = build(&net, None);
    assert!(!d
        .issues
        .iter()
        .any(|i| i.msg.key == "rail.alignment.turn_too_sharp"));
    let g = d.track(10).unwrap();
    // Both easings are there, as curves the speed profile sees, and the leads keep their length
    // from the stations.
    assert_eq!(g.curves.first().unwrap().kind, VertexKind::Start);
    assert_eq!(g.curves.last().unwrap().kind, VertexKind::End);
    let lead_at = |k: VertexKind| g.kinds.iter().position(|x| *x == k).map(|i| g.vert_s[i]);
    if let Some(s) = lead_at(VertexKind::LeadStart) {
        assert!((s - lead0).abs() < 1.0, "lead start at {s}, wanted {lead0}");
    }
    if let Some(s) = lead_at(VertexKind::LeadEnd) {
        assert!(
            (g.length - s - lead1).abs() < 1.0,
            "lead end at {}, wanted {lead1}",
            g.length - s
        );
    }
}

#[test]
fn attached_tracks_follow_a_reshaped_station() {
    for mode in [RailMode::Metro, RailMode::Tram] {
        let mut net = crate::sample::sample(mode, 36.3, 33.5);
        let before = build(&net, None);
        for st in net.stations.iter_mut() {
            st.curve_radius_m = Some(400.0);
            if st.island_platforms > 0 {
                st.ends = [crate::model::StationEnd {
                    taper: true,
                    taper_length_m: None,
                }; 2];
            }
        }
        let d = build(&net, None);
        for t in &net.tracks {
            let g = d.track(t.id).unwrap();
            for (a, q) in [
                (Some(&t.start), g.centre.first()),
                (t.end.as_ref(), g.centre.last()),
            ] {
                let (Some(a @ Anchor::Station { .. }), Some(q)) = (a, q) else {
                    continue;
                };
                let r = resolve(a, &d.stations, &d.switches).unwrap();
                assert!(
                    q.p.dist(r.p) < 0.05,
                    "track {} misses its station by {} m",
                    t.id,
                    q.p.dist(r.p)
                );
            }
        }
        let keys = |d: &Design| {
            let mut v: Vec<String> = d.issues.iter().map(|i| i.msg.key.to_string()).collect();
            v.sort();
            v
        };
        println!("{mode:?} before {:?}\n after {:?}", keys(&before), keys(&d));
    }
}

#[test]
fn a_line_track_eases_out_of_a_curved_station() {
    let mut net = crate::sample::sample(RailMode::Metro, 36.3, 33.5);
    let st = net.stations[0].id;
    net.stations[0].curve_radius_m = Some(500.0);
    let d = build(&net, None);
    let attached = |a: &Anchor| matches!(a, Anchor::Station { station, .. } if *station == st);
    let mut seen = 0;
    for t in net.tracks.iter().filter(|t| attached(&t.start)) {
        let g = d.track(t.id).unwrap();
        // It starts on the station's curve (about 1/500 m, the station track being a little off the
        // centre line) and eases off: the curvature never jumps, and the easing ends straight.
        let k0 = g.centre[0].k.abs();
        assert!(k0 > 1.0 / 520.0 && k0 < 1.0 / 480.0, "starts at k {k0}");
        for w in g.centre.windows(2) {
            let pi = std::f64::consts::PI;
            let dh = (w[1].h - w[0].h + pi).rem_euclid(2.0 * pi) - pi;
            assert!(dh.abs() < 0.02, "heading jumps by {dh} at {} m", w[0].s);
            assert!(
                (w[1].k - w[0].k).abs() < 1e-3,
                "curvature jumps at {} m",
                w[0].s
            );
        }
        assert!(g.centre.iter().any(|q| q.s > 5.0 && q.k.abs() < 1e-9));
        seen += 1;
    }
    assert!(seen > 0);
    // A straight station's tracks start straight, as before.
    net.stations[0].curve_radius_m = None;
    let d = build(&net, None);
    for t in net.tracks.iter().filter(|t| attached(&t.start)) {
        assert_eq!(d.track(t.id).unwrap().centre[0].k, 0.0);
    }
}

#[test]
fn a_line_track_keeps_a_curved_stations_curve_before_easing_out() {
    let mut net = crate::sample::sample(RailMode::Metro, 36.3, 33.5);
    let st = net.stations[0].id;
    net.stations[0].curve_radius_m = Some(500.0);
    let attached = |a: &Anchor| matches!(a, Anchor::Station { station, .. } if *station == st);
    let id = net.tracks.iter().find(|t| attached(&t.start)).unwrap().id;
    let plain = build(&net, None);
    let natural = plain.track(id).unwrap().curves.first().unwrap().transition;
    let t = net.tracks.iter_mut().find(|t| t.id == id).unwrap();
    t.lead_start_m = 80.0 + natural + 1.0;
    t.station_curve_start_m = Some(80.0);
    let d = build(&net, None);
    let g = d.track(id).unwrap();
    // The station's curvature for the first 80 m, then the transition down to straight, all smooth.
    let k0 = g.centre[0].k;
    for q in g.centre.iter().take_while(|q| q.s <= 80.0) {
        assert!((q.k - k0).abs() < 1e-9, "curvature {} at {} m", q.k, q.s);
    }
    let pi = std::f64::consts::PI;
    let eased = 80.0 + natural;
    for w in g.centre.windows(2).take_while(|w| w[1].s <= eased + 1e-6) {
        let dh = (w[1].h - w[0].h + pi).rem_euclid(2.0 * pi) - pi;
        assert!(dh.abs() < 0.02, "heading jumps by {dh} at {} m", w[0].s);
        assert!(
            (w[1].k - w[0].k).abs() < 1e-3,
            "curvature jumps at {} m",
            w[0].s
        );
    }
    let end = g.centre.iter().find(|q| q.s >= eased - 1e-6).unwrap();
    assert!(
        end.k.abs() < 1e-9,
        "curvature {} where the easing ends",
        end.k
    );
    // One curve from the station: the transition takes the rest of the lead but a metre, and the curve turns
    // by the arc and half the transition.
    let c = g.curves.first().unwrap();
    assert_eq!(c.kind, crate::alignment::VertexKind::Start);
    assert!((c.transition - natural).abs() < 1e-6);
    assert!((c.s1 - c.s0 - 80.0 - c.transition).abs() < 0.01);
    assert!((c.deflection - k0 * (80.0 + c.transition / 2.0)).abs() < 1e-6);
    let no_room = |d: &Design| {
        d.issues
            .iter()
            .any(|i| i.msg.key == "rail.alignment.no_room_to_ease")
    };
    assert!(!no_room(&d));
    // The curve's own transition, shorter than the one its radius needs (the planner's), or none: as given,
    // with nothing to say.
    for ls in [20.0, 0.0] {
        let t = net.tracks.iter_mut().find(|t| t.id == id).unwrap();
        t.lead_start_m = 80.0 + ls + 1.0;
        let d = build(&net, None);
        let c = d.track(id).unwrap().curves.first().unwrap().clone();
        assert!(
            (c.s1 - c.s0 - 80.0 - ls).abs() < 0.01,
            "{ls}: {} m",
            c.s1 - c.s0
        );
        assert!(!no_room(&d), "{ls}");
    }
}

#[test]
fn a_lead_too_short_to_ease_out_of_a_curved_station_warns() {
    let mut net = crate::sample::sample(RailMode::Metro, 36.3, 33.5);
    let key = "rail.alignment.no_room_to_ease";
    let warned = |net: &Network| {
        build(net, None)
            .issues
            .iter()
            .filter(|i| i.msg.key == key)
            .count()
    };
    // Straight stations, or long leads out of curved ones: nothing to say.
    assert_eq!(warned(&net), 0);
    for s in net.stations.iter_mut() {
        s.curve_radius_m = Some(400.0);
    }
    assert_eq!(warned(&net), 0);
    // A metro curve of 400 m needs about 45 m to ease off; a 20 m lead at either end cuts it short.
    let t = net
        .tracks
        .iter_mut()
        .find(|t| matches!(t.start, Anchor::Station { .. }))
        .unwrap();
    t.lead_start_m = 20.0;
    assert_eq!(warned(&net), 1);
    let t = net
        .tracks
        .iter_mut()
        .find(|t| matches!(t.start, Anchor::Station { .. }))
        .unwrap();
    t.lead_end_m = 20.0;
    let d = build(&net, None);
    let found: Vec<_> = d.issues.iter().filter(|i| i.msg.key == key).collect();
    assert_eq!(found.len(), 2);
    assert!(found
        .iter()
        .all(|i| matches!(i.severity, Severity::Warning)));
    assert!(
        found[0].text.contains("no room to ease"),
        "{}",
        found[0].text
    );
    // Storage tracks have no transitions to cut short.
    let t = net
        .tracks
        .iter_mut()
        .find(|t| matches!(t.start, Anchor::Station { .. }))
        .unwrap();
    t.usage = crate::model::TrackUse::Storage;
    assert_eq!(warned(&net), 0);
}

#[test]
fn a_short_taper_warns_and_shortens_the_usable_platform() {
    let mut net = Network::new(RailMode::Metro, [36.3, 33.5]);
    net.stations.push(Station {
        id: 1,
        name: "Hijaz".into(),
        x: 0.0,
        y: 0.0,
        rotation_deg: 0.0,
        level: Level::Underground,
        side_platforms: 0,
        island_platforms: 1,
        platform_length_m: 120.0,
        mode: None,
        curve_radius_m: None,
        ends: [
            Default::default(),
            crate::model::StationEnd {
                taper: true,
                taper_length_m: Some(10.0),
            },
        ],
    });
    let d = build(&net, None);
    assert!(d
        .issues
        .iter()
        .any(|i| i.msg.key == "rail.station.taper_tight"));
    assert!(d.stations[0].usable_platform_m() < 120.0);
    // The automatic taper keeps to the recommended radius: no warning.
    net.stations[0].ends[1].taper_length_m = None;
    let d = build(&net, None);
    assert!(!d
        .issues
        .iter()
        .any(|i| i.msg.key == "rail.station.taper_tight"));
    // The station tracks in the track graph follow the taper.
    let topo = crate::topology::topology(&d);
    assert!(!topo.sections.is_empty());
}

#[test]
fn a_platform_is_checked_against_the_trains_that_stop_there() {
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    for (id, x) in [(1, 0.0), (2, 3000.0)] {
        net.stations.push(Station {
            id,
            name: format!("S{id}"),
            x,
            y: 0.0,
            rotation_deg: 0.0,
            level: Level::Street,
            side_platforms: 0,
            island_platforms: 1,
            platform_length_m: 170.0,
            mode: None,
            curve_radius_m: None,
            ends: Default::default(),
        });
    }
    let short = |net: &Network| -> Vec<u32> {
        build(net, None)
            .issues
            .iter()
            .filter(|i| i.msg.key == "rail.station.platform_short")
            .filter_map(|i| i.ref_id)
            .collect()
    };
    // The longest train of the project, 179 m, everywhere: both platforms are too short.
    net.train_length_m = Some(179.0);
    assert_eq!(short(&net), vec![1, 2]);
    // It stops only at station 1; station 2 is passed, and checked against the mode's usual train.
    net.station_train_m = [(1, 179.0)].into_iter().collect();
    assert_eq!(short(&net), vec![1]);
}

#[test]
fn a_storage_track_on_station_tracks_no_running_track_reaches_is_flagged() {
    let mut net = Network::new(RailMode::Metro, [7.0, 50.9]);
    net.stations.push(Station {
        id: 1,
        name: "Qadam".into(),
        x: 0.0,
        y: 0.0,
        rotation_deg: 0.0,
        level: Level::Street,
        side_platforms: 0,
        island_platforms: 1,
        platform_length_m: 120.0,
        mode: None,
        curve_radius_m: None,
        ends: Default::default(),
    });
    let at = |end: u8, track: usize| Anchor::Station {
        station: 1,
        end,
        tracks: vec![track],
    };
    // The line arrives on station track 1 from the west.
    let mut line = straight(2, (-900.0, 0.0), (0.0, 0.0), None);
    line.end = Some(at(0, 0));
    net.tracks.push(line);
    // A siding beyond the other end of station track 2, which no running track reaches (B070).
    let mut siding = straight(3, (0.0, 0.0), (200.0, 0.0), None);
    siding.start = at(1, 1);
    siding.usage = TrackUse::Storage;
    net.tracks.push(siding);
    let flagged = |net: &Network| -> Vec<u32> {
        build(net, None)
            .issues
            .iter()
            .filter(|i| i.msg.key == "rail.track.storage_unreached")
            .filter_map(|i| i.ref_id)
            .collect()
    };
    assert_eq!(flagged(&net), vec![3]);
    // Beyond station track 1, which the line uses: trains reach it.
    net.tracks[1].start = at(1, 0);
    assert!(flagged(&net).is_empty());
}

/// A station of three tracks (one side platform and an island) with a double track at each end.
fn through_station(west: Vec<usize>, east: Vec<usize>) -> Network {
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.stations.push(Station {
        id: 1,
        name: "Hama".into(),
        x: 0.0,
        y: 0.0,
        rotation_deg: 0.0,
        level: Level::Street,
        side_platforms: 1,
        island_platforms: 1,
        platform_length_m: 170.0,
        mode: None,
        curve_radius_m: None,
        ends: Default::default(),
    });
    let mut w = straight(2, (-3000.0, 0.0), (0.0, 0.0), None);
    w.tracks = 2;
    w.end = Some(Anchor::Station {
        station: 1,
        end: 0,
        tracks: west,
    });
    let mut e = straight(3, (0.0, 0.0), (3000.0, 0.0), None);
    e.tracks = 2;
    e.start = Anchor::Station {
        station: 1,
        end: 1,
        tracks: east,
    };
    net.tracks.push(w);
    net.tracks.push(e);
    net
}

#[test]
fn a_double_track_joining_other_station_tracks_on_each_side_is_flagged() {
    let found = |net: &Network, key: &str| -> Vec<Issue> {
        build(net, None)
            .issues
            .into_iter()
            .filter(|i| i.msg.key == key)
            .collect()
    };
    // Hama (Syria test): station tracks 2–3 on one side, 1–2 on the other. Only track 2 runs through.
    let hama = through_station(vec![1, 2], vec![0, 1]);
    let narrows = found(&hama, "rail.station.double_track_narrows");
    assert_eq!(narrows.len(), 1);
    assert_eq!(narrows[0].ref_id, Some(1));
    assert_eq!(narrows[0].severity, Severity::Warning);
    assert!(narrows[0]
        .text
        .contains("only station track 2 runs through"));
    // The same station tracks on both sides, in either order (Mislay): no finding.
    for (w, e) in [(vec![0, 1], vec![0, 1]), (vec![1, 0], vec![0, 1])] {
        assert!(found(&through_station(w, e), "rail.station.double_track_narrows").is_empty());
    }
    // Station track 3 of the even layout is joined at neither end: no train reaches its platform.
    let unreached = found(
        &through_station(vec![0, 1], vec![0, 1]),
        "rail.station.track_unreached",
    );
    assert_eq!(unreached.len(), 1);
    assert!(unreached[0].text.contains("station track 3 at Hama"));
    // At Hama every station track is joined at one end at least.
    assert!(found(&hama, "rail.station.track_unreached").is_empty());
}

#[test]
fn a_track_on_station_tracks_nothing_leaves_at_the_other_end_is_flagged() {
    let mut net = Network::new(RailMode::Metro, [7.0, 50.9]);
    net.stations.push(Station {
        id: 1,
        name: "Damir".into(),
        x: 0.0,
        y: 0.0,
        rotation_deg: 0.0,
        level: Level::Street,
        side_platforms: 0,
        island_platforms: 1,
        platform_length_m: 120.0,
        mode: None,
        curve_radius_m: None,
        ends: Default::default(),
    });
    let at = |end: u8, track: usize| Anchor::Station {
        station: 1,
        end,
        tracks: vec![track],
    };
    let mut east = straight(2, (0.0, 0.0), (900.0, 0.0), None);
    east.start = at(1, 0);
    net.tracks.push(east);
    let flagged = |net: &Network| -> Vec<u32> {
        build(net, None)
            .issues
            .iter()
            .filter(|i| i.msg.key == "rail.track.station_tracks_end")
            .filter_map(|i| i.ref_id)
            .collect()
    };
    // A terminus: nothing leaves at the other end, so nothing is flagged.
    assert!(flagged(&net).is_empty());
    // The line goes on from the other station track: neither track runs through.
    let mut west = straight(3, (-900.0, 0.0), (0.0, 0.0), None);
    west.end = Some(at(0, 1));
    net.tracks.push(west);
    let mut both = flagged(&net);
    both.sort_unstable();
    assert_eq!(both, vec![2, 3]);
    let dz = build(&net, None);
    let one = dz
        .issues
        .iter()
        .find(|i| i.msg.key == "rail.track.station_tracks_end" && i.ref_id == Some(3))
        .unwrap();
    assert_eq!(one.severity, Severity::Warning);
    assert!(
        one.text.contains("Damir on station track 2,"),
        "{}",
        one.text
    );
    // The planner meant it: accepted with a reason, it is information.
    let place = one.at.unwrap();
    assert_eq!(one.accept, Some(crate::model::AcceptKind::StationTracks));
    net.accepted.push(crate::model::Accepted {
        kind: crate::model::AcceptKind::StationTracks,
        track: 3,
        x: place.x,
        y: place.y,
        reason: "Bay platform for the branch".into(),
    });
    let dz = build(&net, None);
    let kept = dz
        .issues
        .iter()
        .find(|i| i.msg.key == "rail.track.station_tracks_end" && i.ref_id == Some(3))
        .unwrap();
    assert_eq!(kept.severity, Severity::Info);
    assert_eq!(
        kept.accepted.as_deref(),
        Some("Bay platform for the branch")
    );
    net.accepted.clear();
    // On the same station track the line runs through.
    net.tracks[1].end = Some(at(0, 0));
    assert!(flagged(&net).is_empty());
    // A storage track on the other station track is a siding, not a line that ends.
    let mut siding = straight(4, (-900.0, 30.0), (0.0, 0.0), None);
    siding.end = Some(at(0, 1));
    siding.usage = TrackUse::Storage;
    net.tracks.push(siding);
    assert!(flagged(&net).is_empty());
}

#[test]
fn thousands_of_accepted_curves_are_matched_quickly() {
    // Long tracks drawn along existing lines carry thousands of tight curves, and planners accept them all
    // (Syria, 29 Dec 2026: about 2,100). Every curve finding is matched to its acceptance, in a few seconds at
    // most even in a debug build.
    use crate::model::{AcceptKind, Accepted, Pi};
    let mut net = Network::new(RailMode::Metro, [7.0, 50.9]);
    for track in 1..=2u32 {
        let y0 = track as f64 * 50_000.0;
        let mut t = straight(track, (0.0, y0), (30.0 * 1201.0, y0), None);
        t.points = (0..1200)
            .map(|k| Pi {
                x: 30.0 * (k as f64 + 1.0),
                y: y0 + if k % 2 == 0 { 12.0 } else { -12.0 },
                radius_m: None,
                transition_m: None,
                level: None,
            })
            .collect();
        net.tracks.push(t);
    }
    let curves = |dz: &Design| -> Vec<Issue> {
        dz.issues
            .iter()
            .filter(|i| i.accept == Some(AcceptKind::Curve))
            .cloned()
            .collect()
    };
    let before = curves(&build(&net, None));
    assert!(before.len() > 1000, "{}", before.len());
    for i in &before {
        let at = i.at.unwrap();
        net.accepted.push(Accepted {
            kind: AcceptKind::Curve,
            track: i.ref_id.unwrap(),
            x: at.x,
            y: at.y,
            reason: "Existing line".into(),
        });
    }
    let started = std::time::Instant::now();
    let after = curves(&build(&net, None));
    let took = started.elapsed();
    assert_eq!(after.len(), before.len());
    assert!(after
        .iter()
        .all(|i| i.accepted.as_deref() == Some("Existing line")));
    assert!(took.as_secs_f64() < 20.0, "{took:?}");
    eprintln!(
        "build with {} accepted curves: {took:?}",
        net.accepted.len()
    );
}

#[test]
fn many_tight_curves_on_one_track_are_one_error() {
    // Syria, 30 Dec 2026: a line drawn by hand with a point every 60 to 80 m had 112 curves too
    // tight for 160 km/h, one error each.
    use crate::model::{AcceptKind, Accepted, Pi};
    let zigzag = |corners: usize| {
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        let n = corners as f64 + 1.0;
        let mut t = straight(1, (0.0, 0.0), (n * 80.0, 0.0), None);
        t.points = (1..=corners)
            .map(|i| Pi {
                x: i as f64 * 80.0,
                y: if i % 2 == 0 { 8.0 } else { -8.0 },
                radius_m: None,
                transition_m: None,
                level: None,
            })
            .collect();
        net.tracks.push(t);
        net
    };
    let tight = |i: &&Issue| {
        matches!(
            i.msg.key.as_str(),
            "rail.alignment.radius_below_minimum" | "rail.alignment.radius_below_minimum_squeezed"
        )
    };
    let net = zigzag(8);
    let d = build(&net, None);
    let curves: Vec<&Issue> = d.issues.iter().filter(tight).collect();
    assert!(
        curves.len() > 3,
        "the zigzag has tight curves: {}",
        curves.len()
    );
    assert!(
        curves
            .iter()
            .all(|i| i.severity == Severity::Info && i.accept.is_some()),
        "each curve stays listed as information that can be accepted"
    );
    let many: Vec<&Issue> = d
        .issues
        .iter()
        .filter(|i| i.msg.key == "rail.alignment.radius_below_minimum_many")
        .collect();
    assert_eq!(many.len(), 1);
    assert_eq!(many[0].severity, Severity::Error);
    assert_eq!(many[0].ref_id, Some(1));
    assert!(
        many[0]
            .text
            .starts_with(&format!("{} curves", curves.len())),
        "{}",
        many[0].text
    );
    assert!(many[0].text.contains("km/h"), "{}", many[0].text);

    // Every curve accepted: no error left for the track.
    let mut all = net.clone();
    all.accepted = curves
        .iter()
        .map(|i| {
            let at = i.at.expect("a place");
            Accepted {
                kind: AcceptKind::Curve,
                track: 1,
                x: at.x,
                y: at.y,
                reason: "slow line".into(),
            }
        })
        .collect();
    let d = build(&all, None);
    assert!(!d
        .issues
        .iter()
        .any(|i| i.severity == Severity::Error && (i.msg.key.ends_with("_many") || tight(&i))));

    // A few tight curves stay errors of their own.
    let d = build(&zigzag(2), None);
    assert!(d
        .issues
        .iter()
        .filter(tight)
        .all(|i| i.severity == Severity::Error));
    assert!(!d
        .issues
        .iter()
        .any(|i| i.msg.key == "rail.alignment.radius_below_minimum_many"));
}
