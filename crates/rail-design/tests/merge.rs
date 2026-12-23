//! Merges: a double track's two lines flowing into one track on its centre axis, through a
//! symmetric turnout derived from the catalogue (Homlo, 18 and 20 Dec 2026).

use rail_design::design::{build, Design};
use rail_design::geom::P2;
use rail_design::issue::Severity;
use rail_design::model::{Anchor, Level, Network, Pi, Station, Switch, SwitchKind, Track};
use rail_design::switch::merge_length;
use rail_design::topology::topology;
use rail_design::{defaults, RailMode};

const MODE: RailMode = RailMode::RegionalRail;

fn free(x: f64, y: f64) -> Anchor {
    Anchor::Free { x, y, level: None }
}

fn track(id: u32, start: Anchor, end: Anchor, tracks: u8) -> Track {
    serde_json::from_value(serde_json::json!({
        "id": id, "start": start, "end": end, "tracks": tracks, "level": Level::Street,
    }))
    .unwrap()
}

fn merge(id: u32, on: u32, direction: i8) -> Switch {
    Switch {
        id,
        kind: SwitchKind::Merge,
        track: on,
        s: 0.0,
        element: "db-ew-190-1-9".into(),
        side: 1,
        direction,
        flip: false,
        pin: None,
    }
}

/// A double track from (0, 0) to (1000, 0) merging at its end into a single track to (1500, 0).
fn network() -> Network {
    let mut net = Network::new(MODE, [7.0, 50.9]);
    net.tracks
        .push(track(1, free(0.0, 0.0), free(1000.0, 0.0), 2));
    net.switches.push(merge(3, 1, 1));
    net.tracks.push(track(
        2,
        Anchor::Switch { switch: 3, leg: 0 },
        free(1500.0, 0.0),
        1,
    ));
    net
}

fn errors(dz: &Design) -> Vec<String> {
    dz.issues
        .iter()
        .filter(|i| i.severity == Severity::Error)
        .map(|i| i.msg.key.clone())
        .collect()
}

#[test]
fn a_merge_is_as_long_as_its_symmetric_turnout_needs() {
    let d = defaults();
    let tg = |id: &str| d.switch(id).unwrap().turnout_geometry().unwrap();
    // Each leg turns by half the crossing angle on twice the radius, straight, then back.
    assert!((merge_length(&tg("db-ew-190-1-9"), 4.5) - 61.66).abs() < 0.05);
    assert!((merge_length(&tg("tram-r50"), 3.0) - 26.39).abs() < 0.05);
    // Speed √2 times the diverging speed, on twice the radius.
    let sym = tg("db-ew-190-1-9").symmetric();
    assert!((sym.diverging_kmh - 40.0 * 2f64.sqrt()).abs() < 1e-9);
    assert!((sym.radius - 2.0 * tg("db-ew-190-1-9").radius).abs() < 1e-9);
}

#[test]
fn both_lines_meet_on_the_centre_axis_where_the_single_track_carries_on() {
    let dz = build(&network(), None);
    assert!(errors(&dz).is_empty(), "{:?}", dz.issues);
    let sw = dz.switch(3).unwrap();
    let g = dz.track(1).unwrap();
    let e = g.spacing_at(g.length);
    assert_eq!(sw.paths.len(), 2);
    // The toe is the double track's end, on its centre axis.
    let end = P2::new(1000.0, 0.0);
    assert!(sw.toes[0].dist(end) < 0.01, "{:?}", sw.toes);
    assert!((sw.s1 - g.length).abs() < 0.01, "{} {}", sw.s1, g.length);
    let tg = defaults()
        .switch("db-ew-190-1-9")
        .unwrap()
        .turnout_geometry()
        .unwrap();
    assert!((sw.s1 - sw.s0 - merge_length(&tg, e)).abs() < 0.01);
    for (k, path) in sw.paths.iter().enumerate() {
        let (first, last) = (path.first().unwrap(), path.last().unwrap());
        // Each leg leaves its line tangentially (within the first chord of its arc), at half the
        // track spacing to its side ...
        let side = if k == 0 { 1.0 } else { -1.0 };
        assert!((first.p.y - side * e / 2.0).abs() < 0.01, "{:?}", first.p);
        assert!(first.h.sin().abs() < 5e-3);
        // ... and ends on the axis, tangent to it.
        assert!(last.p.dist(end) < 0.01, "{:?}", last.p);
        assert!(last.h.sin().abs() < 5e-3);
    }
    // The single track starts there, on the axis.
    let single = dz.track(2).unwrap();
    assert!(single.centre[0].p.dist(end) < 0.01);
    // No open track end, no buffer stop finding on the merged end.
    assert!(!dz
        .issues
        .iter()
        .any(|i| i.ref_id == Some(1) && i.msg.key == "rail.track.open_end"));
    // Neither line is built over the merge.
    assert_eq!(g.merged, vec![[sw.s0, sw.s1]]);
}

#[test]
fn trains_run_from_either_line_into_the_single_track_and_not_between_the_lines() {
    let dz = build(&network(), None);
    let t = topology(&dz);
    let node = t
        .nodes
        .iter()
        .find(|n| n.switch == Some(3))
        .expect("the merge's switch point is a node");
    assert_eq!(node.kind, "switch");
    let links: Vec<_> = t.links.iter().filter(|l| l.node == node.id).collect();
    assert_eq!(links.len(), 2, "{links:?}");
    for l in &links {
        let secs = [&l.a.section, &l.b.section];
        assert!(secs.iter().any(|s| s.starts_with("t2.")), "{secs:?}");
        assert!(secs.iter().any(|s| s.starts_with("w3.")), "{secs:?}");
    }
    // The lines end where the legs leave them, and each leg joins its line there.
    let sw = dz.switch(3).unwrap();
    for li in 0..2 {
        let line: Vec<_> = t
            .sections
            .iter()
            .filter(|s| s.source.kind == "track" && s.source.id == 1 && s.source.index == li)
            .collect();
        assert!(!line.is_empty());
        for s in &line {
            assert!(
                s.source.chainage_m.unwrap()[1] <= sw.s0 + 0.5,
                "{:?}",
                s.source
            );
        }
        let leg = format!("w3.{li}");
        assert!(t
            .links
            .iter()
            .any(|l| (l.a.section == leg || l.b.section == leg)
                && [&l.a.section, &l.b.section]
                    .iter()
                    .any(|x| x.starts_with(&format!("t1.{li}.")))));
    }
    let out = t.switches.iter().find(|s| s.id == 3).unwrap();
    assert_eq!(out.kind, SwitchKind::Merge);
    assert_eq!(out.legs, vec!["w3.0".to_string(), "w3.1".to_string()]);
    assert!((out.diverging_speed_kmh - 56.57).abs() < 0.1);
    // The single track is run both ways.
    for s in t
        .sections
        .iter()
        .filter(|s| s.source.kind == "track" && s.source.id == 2)
    {
        assert_eq!(s.running, "both");
    }
}

#[test]
fn a_merge_at_a_tracks_start_faces_back() {
    let mut net = Network::new(MODE, [7.0, 50.9]);
    net.tracks
        .push(track(1, free(0.0, 0.0), free(1000.0, 0.0), 2));
    net.switches.push(merge(3, 1, -1));
    net.tracks.push(track(
        2,
        free(-500.0, 0.0),
        Anchor::Switch { switch: 3, leg: 0 },
        1,
    ));
    let dz = build(&net, None);
    assert!(errors(&dz).is_empty(), "{:?}", dz.issues);
    let sw = dz.switch(3).unwrap();
    assert!(sw.toes[0].dist(P2::new(0.0, 0.0)) < 0.01);
    assert!(sw.s0.abs() < 0.01);
    let single = dz.track(2).unwrap();
    assert!(single.centre.last().unwrap().p.dist(P2::new(0.0, 0.0)) < 0.01);
    assert!(!dz
        .issues
        .iter()
        .any(|i| i.ref_id == Some(1) && i.msg.key == "rail.track.open_start"));
}

#[test]
fn a_double_track_shorter_than_its_merge_has_no_room() {
    let mut net = network();
    net.tracks[0] = track(1, free(960.0, 0.0), free(1000.0, 0.0), 2);
    let dz = build(&net, None);
    let i = dz
        .issues
        .iter()
        .find(|i| i.ref_id == Some(3) && i.msg.key == "rail.switch.merge_no_room")
        .expect("no room is an error");
    assert_eq!(i.severity, Severity::Error);
}

#[test]
fn a_merge_nothing_carries_on_from_is_a_dead_end() {
    let mut net = network();
    net.tracks.truncate(1);
    let dz = build(&net, None);
    assert!(dz
        .issues
        .iter()
        .any(|i| i.ref_id == Some(3) && i.msg.key == "rail.switch.merge_leg_free"));
}

#[test]
fn a_merge_on_a_curve_tighter_than_a_switch_should_sit_on_is_built_with_a_warning() {
    let mut net = network();
    // A 30° curve of 700 m running on to 5 m before the end: wider than the mode's minimum,
    // tighter than the 1,000 m a switch should sit on.
    let mut t = track(1, free(0.0, 0.0), free(768.9, 97.5), 2);
    t.points = vec![Pi {
        x: 600.0,
        y: 0.0,
        radius_m: Some(700.0),
        transition_m: Some(0.0),
        level: None,
    }];
    t.lead_end_m = 5.0;
    net.tracks[0] = t;
    net.tracks[1] = track(
        2,
        Anchor::Switch { switch: 3, leg: 0 },
        free(1200.0, 347.5),
        1,
    );
    let dz = build(&net, None);
    assert!(errors(&dz).is_empty(), "{:?}", dz.issues);
    let g = dz.track(1).unwrap();
    let end = g.centre.last().unwrap().p;
    let sw = dz.switch(3).unwrap();
    for path in &sw.paths {
        assert!(path.last().unwrap().p.dist(end) < 0.01);
    }
    assert!(dz
        .issues
        .iter()
        .any(|i| i.ref_id == Some(3) && i.msg.key == "rail.switch.crossover_on_curve"));
}

#[test]
fn a_merge_round_trips_in_the_drawing() {
    let net = network();
    let json = serde_json::to_value(&net.switches[0]).unwrap();
    assert_eq!(json["kind"], "merge");
    let back: Switch = serde_json::from_value(json).unwrap();
    assert_eq!(back, net.switches[0]);
}

/// A terminus at (0, 0) whose double track runs out to (1000, 0), with a merge facing `direction`.
fn terminus(direction: i8) -> Network {
    let p = defaults().mode(MODE).clone();
    let mut net = Network::new(MODE, [7.0, 50.9]);
    net.stations.push(Station {
        id: 1,
        name: "st1".into(),
        x: 0.0,
        y: 0.0,
        rotation_deg: 0.0,
        level: Level::Street,
        side_platforms: 2,
        island_platforms: 0,
        platform_length_m: p.platform_length_m,
        mode: None,
        curve_radius_m: None,
        ends: Default::default(),
    });
    let station = Anchor::Station {
        station: 1,
        end: 1,
        tracks: vec![0, 1],
    };
    net.tracks.push(track(1, station, free(1000.0, 0.0), 2));
    net.switches.push(merge(3, 1, direction));
    net.tracks.push(track(
        2,
        Anchor::Switch { switch: 3, leg: 0 },
        free(1500.0, 0.0),
        1,
    ));
    net
}

#[test]
fn trains_turn_back_at_a_terminus_through_the_merge_its_double_track_runs_into() {
    let dz = build(&terminus(1), None);
    // No crossover is needed on the approach: the merge leads both station tracks into one.
    assert!(errors(&dz).is_empty(), "{:?}", dz.issues);
    // A train leaves on the track it came in on, so both lines up to the merge run both ways.
    let t = topology(&dz);
    let lines: Vec<_> = t
        .sections
        .iter()
        .filter(|s| s.source.kind == "track" && s.source.id == 1)
        .collect();
    assert!(!lines.is_empty());
    for s in lines {
        assert_eq!(s.running, "both", "{:?}", s.source);
    }
}

#[test]
fn a_merge_facing_an_end_joined_to_a_station_would_cut_it_off() {
    let dz = build(&terminus(-1), None);
    assert!(
        errors(&dz).contains(&"rail.switch.merge_end_joined".to_string()),
        "{:?}",
        dz.issues
    );
}
