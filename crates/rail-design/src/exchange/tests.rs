use super::crs::Grid;
use super::*;
use crate::geom::nearest;
use crate::model::{Anchor, Bed, Level, Network, Pi, Power, Station, Track, TrackUse};
use crate::params::RailMode;
use crate::terrain::{missing_tiles, Terrain};
use std::collections::BTreeMap;

fn track(id: u32, start: Anchor, end: Anchor, points: Vec<Pi>, ntracks: u8) -> Track {
    Track {
        id,
        name: format!("Line {id}"),
        start,
        end: Some(end),
        points,
        tracks: ntracks,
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
        directions: vec![],
        mode: None,
        storage_role: None,
        renews_existing: false,
        single: Vec::new(),
        design_profile: None,
    }
}

fn pi(x: f64, y: f64, r: Option<f64>) -> Pi {
    Pi {
        x,
        y,
        radius_m: r,
        transition_m: None,
        level: None,
    }
}

fn free(x: f64, y: f64) -> Anchor {
    Anchor::Free { x, y, level: None }
}

/// A regional line: a station, a double track leaving it round two curves (one left, one right), and
/// a single track with a tight curve.
fn network() -> Network {
    let mut n = Network::new(RailMode::RegionalRail, [13.4, 52.5]);
    n.stations.push(Station {
        id: 1,
        name: "Nord & Süd".into(),
        x: 0.0,
        y: 0.0,
        rotation_deg: 0.0,
        level: Level::Street,
        side_platforms: 2,
        island_platforms: 0,
        platform_length_m: 160.0,
        mode: None,
    });
    n.tracks.push(track(
        2,
        Anchor::Station {
            station: 1,
            end: 1,
            tracks: vec![0, 1],
        },
        free(4000.0, 2500.0),
        vec![pi(1500.0, 0.0, None), pi(2500.0, 2200.0, Some(1500.0))],
        2,
    ));
    n.tracks.push(track(
        3,
        free(-500.0, -800.0),
        free(-2500.0, -800.0),
        vec![pi(-1500.0, -1600.0, Some(600.0))],
        1,
    ));
    n
}

fn on_slope(net: &Network) -> Design {
    let none = BTreeMap::new();
    let mut t = Terrain::new();
    let mut dz = crate::design::build_with_terrain(net, None, &[], &[], &none, &t);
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
        dz = crate::design::build_with_terrain(net, None, &[], &[], &none, &t);
    }
    dz
}

#[test]
fn clothoid_series_matches_integration() {
    let (r, ls) = (500.0, 120.0);
    let n = 200_000;
    let (mut x, mut y) = (0.0, 0.0);
    let ds = ls / n as f64;
    for i in 0..n {
        let s = (i as f64 + 0.5) * ds;
        let h = s * s / (2.0 * r * ls);
        x += h.cos() * ds;
        y += h.sin() * ds;
    }
    let (cx, cy) = clothoid(ls, r, ls);
    assert!(
        (cx - x).abs() < 1e-6 && (cy - y).abs() < 1e-6,
        "{cx} {cy} vs {x} {y}"
    );
}

#[test]
fn elements_chain_follows_the_fitted_centre_line() {
    let dz = crate::build(&network(), None);
    assert!(dz.tracks.len() >= 2);
    for g in &dz.tracks {
        let els = horizontal(g);
        assert!(!els.is_empty());
        // Continuous in position and heading.
        for w in els.windows(2) {
            assert!(w[0].end.dist(w[1].start) < 1e-3, "{:?} {:?}", w[0], w[1]);
            assert!(crate::geom::wrap(w[0].h1 - w[1].h0).abs() < 1e-4);
        }
        // Starts and ends where the fitted line does, as long as it (to the fitting's few cm).
        let first = els.first().unwrap();
        let last = els.last().unwrap();
        assert!(first.start.dist(g.centre[0].p) < 1e-6);
        assert!(
            last.end.dist(g.centre.last().unwrap().p) < 0.05,
            "{:?}",
            last.end
        );
        let len: f64 = els.iter().map(|e| e.length).sum();
        assert!((len - g.length).abs() < 0.1, "{len} {}", g.length);
        // Every element's ends lie on the fitted line.
        for e in &els {
            for p in [e.start, e.end] {
                let n = nearest(&g.centre, p).unwrap();
                assert!(n.d < 0.05, "{p:?} is {} m off", n.d);
            }
            if let HKind::Arc { radius, centre } = e.kind {
                assert!((centre.dist(e.start) - radius).abs() < 1e-6);
                assert!((centre.dist(e.end) - radius).abs() < 1e-6);
            }
        }
        // Curves are clothoid, arc, clothoid with the fitted radius.
        for c in &g.curves {
            let arc = els
                .iter()
                .find(|e| {
                    matches!(e.kind, HKind::Arc { .. }) && (e.s0 - c.s0).abs() < c.transition + 1.0
                })
                .expect("an arc in each curve");
            assert!(
                matches!(arc.kind, HKind::Arc { radius, .. } if (radius - c.radius).abs() < 1e-6)
            );
            assert_eq!(arc.left, c.deflection > 0.0);
        }
    }
}

#[test]
fn profile_becomes_pvis_with_vertical_curves() {
    let dz = on_slope(&network());
    let ex = collect(&dz);
    let a = ex
        .alignments
        .iter()
        .find(|a| a.id == 2 && !a.station_track)
        .unwrap();
    assert!(a.vertical.len() >= 3, "{:?}", a.vertical);
    let prof = &dz.heights.tracks[&2];
    for p in &a.vertical {
        assert!((p.z - prof.rail_at(p.s)).abs() < 0.06);
    }
    assert!(a.vertical.iter().any(|p| p.curve > 0.0));
    for w in a.vertical.windows(2) {
        assert!(w[1].s > w[0].s);
        assert!(w[0].s + w[0].curve / 2.0 <= w[1].s - w[1].curve / 2.0 + 1e-6);
    }
    // Station tracks are level at the station's rail top.
    let st = ex.alignments.iter().find(|a| a.station_track).unwrap();
    assert_eq!(st.vertical.len(), 2);
    assert_eq!(st.vertical[0].z, st.vertical[1].z);
    assert_eq!(ex.stations.len(), 1);
    assert_eq!(ex.stations[0].platforms.len(), 2);
}

#[test]
fn landxml_has_every_alignment_in_the_grid() {
    let dz = on_slope(&network());
    let ex = collect(&dz);
    let grid = Grid::for_origin(ex.origin);
    let x = landxml::write(&ex, &grid, "Test <&> line", "2026-12-08", "10:00:00");
    assert!(x.starts_with("<?xml"));
    assert!(x.contains(r#"epsgCode="32633""#));
    assert!(x.contains("Test &lt;&amp;&gt; line"));
    assert_eq!(x.matches("<Alignment ").count(), ex.alignments.len());
    assert!(x.contains(r#"spiType="clothoid""#));
    assert!(x.contains(r#"radiusStart="INF""#));
    assert!(x.contains("<ParaCurve"));
    assert!(x.contains(r#"<Property label="stationTrack" value="true"/>"#));
    assert!(x.contains(r#"<Property label="tracks" value="2"/>"#));
    // The first point is the origin's grid position, northing first.
    let o = grid.to_grid(dz.tracks[0].centre[0].p);
    assert!(x.contains(&format!("<Start>{:.4} {:.4}</Start>", o.y, o.x)));
}

#[test]
fn ifc_has_entities_and_georeference() {
    let dz = on_slope(&network());
    let ex = collect(&dz);
    let grid = Grid::for_origin(ex.origin);
    let f = ifc::write(&ex, &grid, "Nord & Süd", "test.ifc", "2026-12-08T10:00:00");
    assert!(f.starts_with("ISO-10303-21;"));
    assert!(f.contains("FILE_SCHEMA(('IFC4X3_ADD2'));"));
    assert!(f.contains("IFCMAPCONVERSION("));
    assert!(f.contains("'EPSG:32633'"));
    assert!(f.contains("S\\X2\\00FC\\X0\\d"));
    assert_eq!(f.matches("=IFCALIGNMENT(").count(), ex.alignments.len());
    assert!(f.contains(".CLOTHOID.)"));
    assert!(f.contains(".PARABOLICARC.)"));
    assert!(f.contains("IFCCLOTHOID("));
    assert!(f.contains("'STATION'"));
    assert!(f.contains("'PLATFORM'"));
    assert!(f.is_ascii());
    // Stable ids: the same design gives the same file.
    assert_eq!(
        f,
        ifc::write(&ex, &grid, "Nord & Süd", "test.ifc", "2026-12-08T10:00:00")
    );
    if let Ok(dir) = std::env::var("MOBSIM_EXCHANGE_OUT") {
        std::fs::write(format!("{dir}/test.ifc"), &f).unwrap();
        std::fs::write(
            format!("{dir}/test.xml"),
            landxml::write(&ex, &grid, "Test", "2026-12-08", "10:00:00"),
        )
        .unwrap();
    }
}

#[test]
fn guids_are_22_characters_and_differ() {
    let a = ifc::guid("track/1");
    let b = ifc::guid("track/2");
    assert_eq!(a.len(), 22);
    assert_ne!(a, b);
    assert!(matches!(a.as_bytes()[0], b'0'..=b'3'));
}
