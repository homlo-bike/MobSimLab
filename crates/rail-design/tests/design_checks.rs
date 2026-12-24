//! Design checks that no other test reaches, pinned as they are today: each case changes the
//! example network so that one check speaks, asserts the finding and compares the whole design
//! with its snapshot in `tests/snapshots/design/` (write them again with `UPDATE_SNAPSHOTS=1`).
//! Together with the topology snapshots they let `design.rs` be split into smaller files with
//! its behaviour checked unchanged.

mod snapshot;

use std::collections::BTreeMap;

use rail_design::design::{build, build_with_values, Design};
use rail_design::geom::at_s;
use rail_design::model::{Anchor, Level, Network, Switch, SwitchKind, Track, TrackUse};
use rail_design::sample::sample;
use rail_design::RailMode;

/// Purpose: the example network of a mode, as the other tests place it.
fn example(m: RailMode) -> Network {
    sample(m, 7.0, 50.9)
}

/// Purpose: compare a design with its snapshot `check-<name>` and give it back.
fn pinned(name: &str, dz: Design) -> Design {
    snapshot::check_design(&format!("check-{name}"), &dz);
    dz
}

/// Purpose: assert that a design has a finding with this catalog key.
fn has(dz: &Design, key: &str) {
    assert!(
        dz.issues.iter().any(|i| i.msg.key == key),
        "no {key} in {:#?}",
        dz.issues
            .iter()
            .map(|i| i.msg.key.as_str())
            .collect::<Vec<_>>()
    );
}

/// Purpose: a track of the network by id, to change.
fn track(net: &mut Network, id: u32) -> &mut Track {
    net.tracks.iter_mut().find(|t| t.id == id).unwrap()
}

/// Purpose: a turnout of the network's default kind on track `track` at chainage `s`.
fn turnout(net: &Network, id: u32, track: u32, s: f64) -> Switch {
    let element = net
        .switches
        .first()
        .map_or(String::new(), |w| w.element.clone());
    Switch {
        id,
        kind: SwitchKind::Turnout,
        track,
        s,
        element,
        side: 1,
        direction: 1,
        flip: false,
        pin: None,
    }
}

/// Purpose: the length of a built track.
fn length(net: &Network, id: u32) -> f64 {
    build(net, None).track(id).unwrap().length
}

#[test]
fn a_track_starting_at_a_station_that_is_gone_is_lost() {
    let mut net = example(RailMode::RegionalRail);
    track(&mut net, 3).start = Anchor::Station {
        station: 99,
        end: 1,
        tracks: vec![0, 1],
    };
    has(
        &pinned("lost-start", build(&net, None)),
        "rail.track.lost_start",
    );
}

#[test]
fn a_track_ending_at_a_switch_that_is_gone_is_lost() {
    let mut net = example(RailMode::RegionalRail);
    track(&mut net, 7).end = Some(Anchor::Switch { switch: 99, leg: 0 });
    has(
        &pinned("lost-end", build(&net, None)),
        "rail.track.lost_end",
    );
}

#[test]
fn a_double_track_on_one_station_track_and_a_single_on_two() {
    let mut net = example(RailMode::RegionalRail);
    track(&mut net, 3).start = Anchor::Station {
        station: 1,
        end: 1,
        tracks: vec![0],
    };
    let dz = pinned("double-joins-one", build(&net, None));
    has(&dz, "rail.track.double_joins_one");

    let mut net = example(RailMode::RegionalRail);
    let t = track(&mut net, 3);
    t.tracks = 1;
    let dz = pinned("single-joins-two", build(&net, None));
    has(&dz, "rail.track.single_joins_two");
}

#[test]
fn a_storage_track_shorter_than_the_train() {
    let mut net = example(RailMode::RegionalRail);
    let dz = build(&net, None);
    let g = dz.track(6).unwrap();
    let q = at_s(&g.centre, 30.0);
    track(&mut net, 6).end = Some(Anchor::Free {
        x: q.p.x,
        y: q.p.y,
        level: None,
    });
    let dz = pinned("storage-short", build(&net, None));
    has(&dz, "rail.track.storage_short");

    track(&mut net, 6).name.clear();
    let dz = pinned("storage-short-unnamed", build(&net, None));
    has(&dz, "rail.track.storage_short_unnamed");
}

#[test]
fn switches_overlapping_past_the_end_and_of_an_unknown_kind() {
    let net = example(RailMode::RegionalRail);
    let s5 = net.switches.iter().find(|w| w.id == 5).unwrap().s;
    let len = length(&net, 3);

    let mut over = net.clone();
    over.switches.push(turnout(&net, 8, 3, s5 + 2.0));
    has(
        &pinned("switch-overlap", build(&over, None)),
        "rail.switch.overlap",
    );

    let mut past = net.clone();
    past.switches.push(turnout(&net, 8, 3, len - 1.0));
    has(
        &pinned("switch-past-end", build(&past, None)),
        "rail.switch.past_end",
    );

    let mut unknown = net.clone();
    let mut w = turnout(&net, 8, 3, len / 2.0);
    w.element = "no-such-switch".into();
    unknown.switches.push(w);
    has(
        &pinned("switch-unknown", build(&unknown, None)),
        "rail.switch.unknown_element",
    );
}

#[test]
fn a_switch_where_the_double_track_spreads_and_on_a_ramp() {
    let net = example(RailMode::RegionalRail);
    let mut spread = net.clone();
    spread.switches.push(turnout(&net, 8, 3, 2.0));
    has(
        &pinned("switch-in-spread", build(&spread, None)),
        "rail.switch.in_spread",
    );

    // The metro example climbs out of its underground station on track 3.
    let net = example(RailMode::Metro);
    let g = build(&net, None).track(3).cloned().unwrap();
    let r = g.ramps.first().unwrap();
    let mut ramp = net.clone();
    ramp.switches.push(turnout(&net, 8, 3, 0.5 * (r.s0 + r.s1)));
    has(
        &pinned("switch-on-ramp", build(&ramp, None)),
        "rail.switch.on_ramp",
    );
}

#[test]
fn a_high_speed_line_crossed_on_the_level() {
    let mut net = example(RailMode::HighSpeedRail);
    let t = track(&mut net, 7);
    t.level = Level::Street;
    for a in [Some(&mut t.start), t.end.as_mut()].into_iter().flatten() {
        if let Anchor::Free { level, .. } = a {
            *level = Some(Level::Street);
        }
    }
    has(
        &pinned("crossing-flat-high-speed", build(&net, None)),
        "rail.crossing.flat_high_speed",
    );
}

#[test]
fn a_diamond_between_two_gauges() {
    let net = example(RailMode::RegionalRail);
    let values = BTreeMap::from([("tram.gauge_mm".to_string(), 1000.0)]);
    let dz = build_with_values(&net, None, &[], &[], &values);
    let dz = pinned("crossing-gauges", dz);
    has(&dz, "rail.crossing.gauges_differ");
    has(&dz, "rail.crossing.overhead_systems");
}

#[test]
fn a_track_through_a_station_it_does_not_stop_at() {
    let mut net = example(RailMode::RegionalRail);
    let st = net.stations.iter().find(|s| s.id == 1).unwrap().clone();
    let mut t = net.tracks.iter().find(|t| t.id == 7).unwrap().clone();
    t.id = 20;
    t.name = "Through track".into();
    t.mode = None;
    t.points = vec![];
    t.tracks = 1;
    t.start = Anchor::Free {
        x: st.x - 400.0,
        y: st.y + 40.0,
        level: Some(Level::Street),
    };
    t.end = Some(Anchor::Free {
        x: st.x + 400.0,
        y: st.y - 40.0,
        level: Some(Level::Street),
    });
    net.tracks.push(t);
    has(
        &pinned("through-station", build(&net, None)),
        "rail.track.through_station",
    );
}

#[test]
fn termini_without_a_crossover() {
    let mut net = example(RailMode::RegionalRail);
    net.switches.retain(|w| w.id != 4);
    let dz = pinned("terminus-no-crossover", build(&net, None));
    has(&dz, "rail.station.terminus_no_crossover_ahead");
    has(&dz, "rail.station.terminus_no_crossover_rear");
}

#[test]
fn a_line_with_nothing_to_report_is_all_ok() {
    let mut net = example(RailMode::RegionalRail);
    net.tracks.retain(|t| t.id != 7);
    let dz = pinned("all-ok", build(&net, None));
    has(&dz, "rail.design.all_ok");
}

#[test]
fn station_tracks_no_track_reaches() {
    let mut net = example(RailMode::RegionalRail);
    for s in net.stations.iter_mut() {
        s.island_platforms = 2;
    }
    let dz = pinned("tracks-unreached", build(&net, None));
    has(&dz, "rail.station.tracks_unreached");
}

#[test]
fn a_storage_track_on_running_track_is_kept_as_it_is() {
    // The siding of the example, made a running track: its free end is an open end.
    let mut net = example(RailMode::RegionalRail);
    track(&mut net, 6).usage = TrackUse::Running;
    pinned("siding-running", build(&net, None));
}

#[test]
fn the_syria_test_network() {
    // A national network drawn in the app (the web tests' fixture): 14 stations, 30 tracks, loops,
    // yards and accepted findings.
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../apps/web/test/fixtures/syria-n1/railway.json");
    let text = std::fs::read_to_string(path).unwrap();
    let net: Network = serde_json::from_str(&text).unwrap();
    pinned("syria-n1", build(&net, None));
}
