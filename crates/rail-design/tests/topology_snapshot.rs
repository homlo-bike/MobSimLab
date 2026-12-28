//! Whole-output snapshots of the track topology (`rail_design::topology::topology`) and of the
//! design it is made from (`rail_design::design::build`), so that moving their code into smaller
//! files can be checked for unchanged behaviour: every node, section, movement, switch, crossing,
//! signal and signal issue of a set of designs, every part and finding of the designs, and every
//! layer and member of their views (`rail_design::view`).

mod snapshot;

use rail_design::design::{build, build_with_osm, build_with_streets, Design};
use rail_design::model::{
    Anchor, Level, Network, StorageRole, Switch, SwitchKind, Track, TrackUse, Yard,
};
use rail_design::sample::{sample, sample_railways, sample_slip, sample_streets};
use rail_design::signal::{next_id, Signal, SignalAt, SignalKey, SignalKind};
use rail_design::topology::topology;
use rail_design::RailMode;

/// Purpose: the snapshot name of a mode, such as `regional-rail`.
fn mode_name(m: RailMode) -> String {
    serde_json::to_value(m)
        .unwrap()
        .as_str()
        .unwrap()
        .replace('_', "-")
}

/// Purpose: compare a design, its topology and its view with their snapshots.
fn check(name: &str, dz: &Design) {
    snapshot::check(name, &topology(dz));
    snapshot::check_design(name, dz);
    snapshot::check_view(name, dz);
}

#[test]
fn the_example_of_every_mode() {
    for m in RailMode::ALL {
        check(
            &format!("example-{}", mode_name(m)),
            &build(&sample(m, 7.0, 50.9), None),
        );
    }
}

#[test]
fn a_double_slip() {
    check("double-slip", &build(&sample_slip(7.0, 50.9), None));
}

#[test]
fn a_double_track_merging_into_one_at_both_ends() {
    let free = |x: f64| Anchor::Free {
        x,
        y: 0.0,
        level: None,
    };
    let track = |id: u32, start: Anchor, end: Anchor, tracks: u8| -> Track {
        serde_json::from_value(serde_json::json!({
            "id": id, "start": start, "end": end, "tracks": tracks, "level": Level::Street,
        }))
        .unwrap()
    };
    let merge = |id: u32, on: u32, direction: i8| Switch {
        id,
        kind: SwitchKind::Merge,
        track: on,
        s: 0.0,
        element: "db-ew-190-1-9".into(),
        side: 1,
        direction,
        flip: false,
        pin: None,
    };
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.tracks.push(track(1, free(0.0), free(1000.0), 2));
    net.switches.push(merge(3, 1, 1));
    net.switches.push(merge(4, 1, -1));
    net.tracks.push(track(
        2,
        Anchor::Switch { switch: 3, leg: 0 },
        free(1500.0),
        1,
    ));
    net.tracks.push(track(
        5,
        Anchor::Switch { switch: 4, leg: 0 },
        free(-500.0),
        1,
    ));
    check("merge", &build(&net, None));
}

#[test]
fn a_depot_by_a_double_junction() {
    let mut net = sample(RailMode::Tram, 7.0, 50.9);
    for sw in net.switches.iter_mut().filter(|s| s.id == 5) {
        sw.kind = SwitchKind::DoubleJunction;
    }
    for t in net.tracks.iter_mut().filter(|t| t.id == 6) {
        t.tracks = 2;
    }
    check("double-junction", &build(&net, None));
}

#[test]
fn a_scissors_crossover() {
    let mut net = sample(RailMode::Tram, 7.0, 50.9);
    net.switches.retain(|s| s.id != 5);
    net.tracks.retain(|t| t.id != 6);
    for sw in net.switches.iter_mut().filter(|s| s.id == 4) {
        sw.kind = SwitchKind::Scissors;
    }
    check("scissors", &build(&net, None));
}

/// A tram network with a double layover siding beyond the terminal, joined to both platform
/// tracks with no switch.
fn siding_beyond_terminal(mode: RailMode) -> Network {
    let mut net = sample(mode, 7.0, 50.9);
    let st = net.stations.iter().find(|s| s.id == 1).unwrap().clone();
    net.tracks.push(
        serde_json::from_value(serde_json::json!({
            "id": 99,
            "use": "storage",
            "level": "street",
            "tracks": 2,
            "start": { "type": "station", "station": 1, "end": 0, "tracks": [0, 1] },
            "end": { "type": "free", "x": st.x - 250.0, "y": st.y, "level": "street" },
            "points": [],
            "storage_role": "layover"
        }))
        .unwrap(),
    );
    net
}

#[test]
fn a_siding_beyond_a_terminal_and_a_stabling_yard() {
    for mode in [RailMode::Tram, RailMode::RegionalRail] {
        let mut net = siding_beyond_terminal(mode);
        let id = net.next_id();
        net.yards.push(Yard {
            id,
            name: "North yard".into(),
            tracks: vec![6],
            charging: true,
            cleaning: false,
        });
        for t in net.tracks.iter_mut().filter(|t| t.id == 6) {
            t.storage_role = Some(StorageRole::Overnight);
        }
        check(&format!("sidings-{}", mode_name(mode)), &build(&net, None));
    }
}

#[test]
fn street_running_and_level_crossings() {
    for mode in [RailMode::Tram, RailMode::RegionalRail] {
        let net = sample(mode, 7.0, 50.9);
        let streets = sample_streets(&build(&net, None));
        check(
            &format!("streets-{}", mode_name(mode)),
            &build_with_streets(&net, None, &streets),
        );
    }
}

#[test]
fn a_join_to_an_existing_railway() {
    let net = sample(RailMode::RegionalRail, 7.0, 50.9);
    let rails = sample_railways(&build(&net, None));
    check("existing-join", &build_with_osm(&net, None, &[], &rails));
}

/// Purpose: the generated signals of a network.
fn generated(net: &Network) -> Vec<Signal> {
    build(net, None)
        .signals
        .iter()
        .filter(|s| s.auto)
        .map(|s| s.signal.clone())
        .collect()
}

#[test]
fn every_generated_signal_removed() {
    // Each removal is assessed by what the signal protected: a switch, a crossing, a platform
    // end, a storage exit, a block, a distant or a speed signal.
    for (name, net) in [
        ("commuter-rail", sample(RailMode::CommuterRail, 7.0, 50.9)),
        ("light-rail", sample(RailMode::LightRail, 7.0, 50.9)),
        ("regional-rail", sample(RailMode::RegionalRail, 7.0, 50.9)),
        ("tram-siding", siding_beyond_terminal(RailMode::Tram)),
    ] {
        let mut removed = net.clone();
        removed.signals_removed = generated(&net)
            .into_iter()
            .map(|s| SignalKey {
                at: s.at,
                facing: s.facing,
            })
            .collect();
        check(&format!("removed-{name}"), &build(&removed, None));
    }
}

#[test]
fn the_planners_signals_are_assessed() {
    for mode in [
        RailMode::RegionalRail,
        RailMode::CommuterRail,
        RailMode::Tram,
    ] {
        let net = sample(mode, 7.0, 50.9);
        let gen = generated(&net);
        let mut id = next_id(&net);
        let mut add = |at: SignalAt, facing: i8, kind: SignalKind, name: &str| {
            id += 1;
            Signal {
                id,
                at,
                facing,
                kind,
                name: name.into(),
                speed_kmh: None,
            }
        };
        let mut own = Vec::new();
        // The generated plan with every main signal made a block signal: the ones protecting a
        // switch or crossing are then the wrong kind.
        for g in &gen {
            let kind = if g.kind == SignalKind::Main {
                SignalKind::Block
            } else {
                g.kind
            };
            own.push(add(g.at, g.facing, kind, ""));
        }
        let mut planned = net.clone();
        planned.signals = Some(own);
        check(
            &format!("planner-kinds-{}", mode_name(mode)),
            &build(&planned, None),
        );

        // Signals of the planner's own beside each generated signal on a track line, at several
        // distances on both sides: inside an area, a train reaching back into one, too close to
        // the next or the previous signal, or splitting a block.
        let mut own = Vec::new();
        for g in &gen {
            let SignalAt::Track { track, line, s } = g.at else {
                continue;
            };
            for d in [-120.0, -15.0, 15.0, 120.0] {
                let at = SignalAt::Track {
                    track,
                    line,
                    s: s + d,
                };
                own.push(add(at, g.facing, SignalKind::Main, "P"));
            }
        }
        // One on a switch leg, one on a station track.
        if let Some(sw) = net.switches.first() {
            own.push(add(
                SignalAt::Leg {
                    switch: sw.id,
                    leg: 0,
                    x: 3.0,
                },
                1,
                SignalKind::Main,
                "",
            ));
        }
        if let Some(st) = net.stations.first() {
            own.push(add(
                SignalAt::Station {
                    station: st.id,
                    track: 0,
                    x: 0.0,
                },
                -1,
                SignalKind::Block,
                "S",
            ));
        }
        let mut planned = net.clone();
        planned.signals = Some(own);
        check(
            &format!("planner-near-{}", mode_name(mode)),
            &build(&planned, None),
        );
    }
}

#[test]
fn a_single_track_stretch_and_set_directions() {
    use rail_design::model::Direction;
    let mut net = sample(RailMode::RegionalRail, 7.0, 50.9);
    let dz = build(&net, None);
    let main = net
        .tracks
        .iter()
        .filter(|t| t.tracks == 2 && t.usage == TrackUse::Running)
        .max_by(|a, b| {
            let len = |id| dz.track(id).map_or(0.0, |g| g.length);
            len(a.id).total_cmp(&len(b.id))
        })
        .unwrap()
        .id;
    let len = dz.track(main).unwrap().length;
    let mut ends = vec![0.0];
    let mut used: Vec<[f64; 2]> = dz
        .switches
        .iter()
        .filter(|x| x.track == main)
        .map(|x| [x.s0, x.s1])
        .collect();
    used.sort_by(|x, y| x[0].total_cmp(&y[0]));
    for u in &used {
        ends.extend([u[0], u[1]]);
    }
    ends.push(len);
    let (lo, hi) = ends
        .chunks(2)
        .map(|c| (c[0], c[1]))
        .max_by(|x, y| (x.1 - x.0).total_cmp(&(y.1 - y.0)))
        .unwrap();
    let t = net.tracks.iter_mut().find(|t| t.id == main).unwrap();
    t.single = vec![[lo + 0.35 * (hi - lo), lo + 0.65 * (hi - lo)]];
    check("single-track-stretch", &build(&net, None));

    // Directions set on the lines: both lines run along the drawing, then both ways.
    for (name, d) in [("forward", Direction::Forward), ("both", Direction::Both)] {
        let mut set = sample(RailMode::RegionalRail, 7.0, 50.9);
        for t in set.tracks.iter_mut().filter(|t| t.tracks == 2) {
            t.directions = vec![d, d];
        }
        check(&format!("directions-{name}"), &build(&set, None));
    }
}
