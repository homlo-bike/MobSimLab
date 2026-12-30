//! Whole-view snapshots (`rail_design::view`) of the designs the topology snapshots leave out, so
//! that every group of map layers the view draws is pinned before its code moves: abandoned tracks,
//! cuttings, tunnels and viaducts with switches on them, tapered platform tips, a system changeover
//! point, an accepted finding, ground heights and an empty network. The topology snapshots
//! (`topology_snapshot.rs`) check the view of their own designs too.

mod snapshot;

use std::collections::BTreeMap;

use rail_design::design::{build, build_geometry, build_with_terrain, Design};
use rail_design::model::{
    AcceptKind, Accepted, Anchor, Changeover, ExistingTrack, Level, Network, Pi, StationEnd, Track,
};
use rail_design::sample::sample;
use rail_design::terrain::{missing_tiles, Terrain};
use rail_design::view::{track_lines_json, view, ViewCache};
use rail_design::RailMode;

/// Purpose: a straight single track between two free ends, of the network's own mode or `mode`.
fn straight(id: u32, a: (f64, f64), b: (f64, f64), mode: Option<RailMode>) -> Track {
    let free = |(x, y): (f64, f64)| Anchor::Free { x, y, level: None };
    serde_json::from_value(serde_json::json!({
        "id": id, "start": free(a), "end": free(b), "tracks": 1, "level": Level::Street,
        "mode": mode,
    }))
    .unwrap()
}

#[test]
fn an_abandoned_track() {
    let mut net = sample(RailMode::Tram, 7.0, 50.9);
    for t in net.tracks.iter_mut().filter(|t| t.id == 7) {
        t.existing_track = Some(ExistingTrack::Abandoned);
    }
    snapshot::check_view("abandoned-tram", &build(&net, None));
}

#[test]
fn every_track_and_station_at_one_level() {
    for (name, level) in [
        ("cutting", Level::Cutting),
        ("underground", Level::Underground),
        ("elevated", Level::Elevated),
    ] {
        for mode in [RailMode::Metro, RailMode::RegionalRail] {
            let mut net = sample(mode, 7.0, 50.9);
            for t in &mut net.tracks {
                t.level = level;
            }
            for s in &mut net.stations {
                s.level = level;
            }
            let mode_name = if mode == RailMode::Metro {
                "metro"
            } else {
                "regional-rail"
            };
            snapshot::check_view(&format!("{name}-{mode_name}"), &build(&net, None));
        }
    }
}

#[test]
fn curved_stations_with_tapered_ends() {
    for (name, mode) in [("metro", RailMode::Metro), ("tram", RailMode::Tram)] {
        let mut net = sample(mode, 7.0, 50.9);
        for st in &mut net.stations {
            st.curve_radius_m = Some(400.0);
            if st.island_platforms > 0 {
                // One end at the automatic length, one short enough to reach into the platform,
                // which narrows to a tip there.
                st.ends = [
                    StationEnd {
                        taper: true,
                        taper_length_m: None,
                    },
                    StationEnd {
                        taper: true,
                        taper_length_m: Some(10.0),
                    },
                ];
            }
        }
        snapshot::check_view(&format!("tapered-{name}"), &build(&net, None));
    }
}

#[test]
fn a_system_changeover_point() {
    let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
    net.tracks
        .push(straight(1, (-400.0, 0.0), (0.0, 0.0), None));
    net.tracks
        .push(straight(2, (0.0, 0.0), (400.0, 0.0), Some(RailMode::Tram)));
    net.changeovers.push(Changeover {
        id: 3,
        name: "Tram-train link".into(),
        x: 8.0,
        y: 2.0,
        modes: vec![RailMode::Tram, RailMode::RegionalRail],
        vehicles: vec![],
    });
    snapshot::check_view("changeover", &build(&net, None));
}

#[test]
fn an_accepted_tight_curve() {
    let mut net = Network::new(RailMode::Metro, [7.0, 50.9]);
    let mut t = straight(1, (0.0, 0.0), (0.0, 120.0), None);
    let pi = |x: f64, y: f64| Pi {
        x,
        y,
        radius_m: None,
        transition_m: None,
        level: None,
    };
    t.points = vec![pi(100.0, 0.0), pi(120.0, 100.0)];
    net.tracks.push(t);
    let at = build(&net, None)
        .issues
        .iter()
        .find(|i| i.accept == Some(AcceptKind::Curve))
        .and_then(|i| i.at)
        .unwrap();
    net.accepted.push(Accepted {
        kind: AcceptKind::Curve,
        track: 1,
        x: at.x,
        y: at.y,
        reason: "Existing curve at the river bridge".into(),
    });
    snapshot::check_view("accepted-curve", &build(&net, None));
}

/// Purpose: a design built on sloping ground, with every terrain tile it asks for.
fn on_slope(net: &Network) -> Design {
    let none = BTreeMap::new();
    let mut t = Terrain::new();
    let mut dz = build_with_terrain(net, None, &[], &[], &none, &t);
    for _ in 0..3 {
        let want = missing_tiles(&dz, &t);
        if want.is_empty() {
            break;
        }
        for (x, y) in want {
            let h: Vec<Option<f64>> = Terrain::tile_points(x, y)
                .iter()
                .map(|[lon, lat]| {
                    let p = dz.proj.to_xy(*lon, *lat);
                    Some(100.0 + 0.008 * p.x + 5.0 * (p.y / 700.0).sin())
                })
                .collect();
            t.add_tile(x, y, &h).unwrap();
        }
        dz = build_with_terrain(net, None, &[], &[], &none, &t);
    }
    dz
}

#[test]
fn ground_heights() {
    snapshot::check_view(
        "terrain-regional-rail",
        &on_slope(&sample(RailMode::RegionalRail, 7.0, 50.9)),
    );
}

#[test]
fn an_empty_network() {
    snapshot::check_view(
        "empty",
        &build(&Network::new(RailMode::Tram, [7.0, 50.9]), None),
    );
}

#[test]
fn the_track_lines_of_a_geometry_build_are_those_of_the_whole_view() {
    for mode in [RailMode::Tram, RailMode::RegionalRail] {
        let net = sample(mode, 7.0, 50.9);
        let geometry = build_geometry(
            &net,
            None,
            &[],
            &BTreeMap::new(),
            &Default::default(),
            &Terrain::default(),
        );
        let lines: serde_json::Value =
            serde_json::from_str(&track_lines_json(&geometry, &mut ViewCache::default())).unwrap();
        let whole = view(&build(&net, None));
        let tracks = whole["tracks"].as_array().unwrap();
        assert!(!tracks.is_empty());
        let want: Vec<_> = tracks
            .iter()
            .map(|t| serde_json::json!({"id": t["id"], "centre": t["centre"]}))
            .collect();
        assert_eq!(lines, serde_json::json!({ "tracks": want }));
    }
}
