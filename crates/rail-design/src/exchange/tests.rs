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
        station_curve_start_m: None,
        station_curve_end_m: None,
        directions: vec![],
        mode: None,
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
        curve_radius_m: None,
        ends: Default::default(),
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

/// Purpose: a track of the design from an imported alignment, as the web app adds it.
fn from_import(id: u32, t: &landxml_read::ImportedTrack) -> Track {
    let mut tr = track(
        id,
        free(t.start[0], t.start[1]),
        free(t.end[0], t.end[1]),
        t.points
            .iter()
            .map(|p| Pi {
                x: p.x,
                y: p.y,
                radius_m: Some(p.radius_m),
                transition_m: Some(p.transition_m),
                level: None,
            })
            .collect(),
        t.tracks.unwrap_or(1),
    );
    tr.name = t.name.clone();
    tr.design_profile = t.design_profile.clone();
    tr
}

#[test]
fn landxml_exported_here_imports_as_the_same_tracks() {
    let net = network();
    let dz = on_slope(&net);
    let ex = collect(&dz);
    let grid = Grid::for_origin(ex.origin);
    let x = landxml::write(&ex, &grid, "Test", "2026-12-08", "10:00:00");
    let imp = landxml_read::read(&x, Some(net.origin)).unwrap();
    assert_eq!(imp.crs, "EPSG:32633");
    // The station track is left out; the two drawn tracks come back.
    assert_eq!(
        imp.skipped,
        ex.alignments.iter().filter(|a| a.station_track).count()
    );
    assert_eq!(imp.tracks.len(), 2);
    let t3 = imp.tracks.iter().find(|t| t.name == "Line 3").unwrap();
    assert_eq!(t3.tracks, Some(1));
    assert!(
        (t3.start[0] + 500.0).abs() < 0.01 && (t3.start[1] + 800.0).abs() < 0.01,
        "{:?}",
        t3.start
    );
    assert_eq!(t3.points.len(), 1);
    let p = &t3.points[0];
    assert!(
        (p.x + 1500.0).abs() < 0.01 && (p.y + 1600.0).abs() < 0.01,
        "{p:?}"
    );
    let g3 = dz.track(3).unwrap();
    assert!((p.radius_m - g3.curves[0].radius).abs() < 0.01, "{p:?}");
    assert!(
        (p.transition_m - g3.curves[0].transition).abs() < 0.01,
        "{p:?}"
    );
    let t2 = imp.tracks.iter().find(|t| t.name == "Line 2").unwrap();
    assert_eq!(t2.tracks, Some(2));
    assert_eq!(t2.points.len(), 2);
    assert!((t2.points[1].radius_m - 1500.0).abs() < 0.01);

    // Built again from the import, the tracks have the same curves and heights.
    let mut again = Network::new(RailMode::RegionalRail, net.origin);
    again.tracks = imp
        .tracks
        .iter()
        .enumerate()
        .map(|(i, t)| from_import(10 + i as u32, t))
        .collect();
    let dz2 = crate::design::build_with_terrain(
        &again,
        None,
        &[],
        &[],
        &BTreeMap::new(),
        &Terrain::new(),
    );
    let g = dz2
        .tracks
        .iter()
        .find(|g| dz2.doc_track(g.id).unwrap().name == "Line 3")
        .unwrap();
    assert!(
        (g.length - g3.length).abs() < 0.05,
        "{} vs {}",
        g.length,
        g3.length
    );
    assert!((g.curves[0].transition - g3.curves[0].transition).abs() < 0.01);
    let (h0, h1) = (&dz.heights.tracks[&3], &dz2.heights.tracks[&g.id]);
    for s in [100.0, g3.length / 2.0, g3.length - 100.0] {
        assert!(
            (h0.rail_at(s) - h1.rail_at(s)).abs() < 0.3,
            "{s}: {} vs {}",
            h0.rail_at(s),
            h1.rail_at(s)
        );
    }
}

#[test]
fn landxml_in_a_national_grid_imports_in_place() {
    // A straight, a curve with spirals, a straight, in DHDN / Gauss-Krüger zone 4 (EPSG 31468), feet.
    let gk = grids::MapGrid::from_epsg(31468).unwrap();
    let o = gk.to_grid([11.58, 48.14]);
    let ft = 0.3048;
    let p = |e: f64, n: f64| format!("{:.4} {:.4}", (o[1] + n) / ft, (o[0] + e) / ft);
    // Turning left by 90° round a 300 m arc with 60 m spirals: built from the clothoid.
    let (r, ls) = (300.0, 60.0);
    let (cx, cy) = clothoid(ls, r, ls);
    let th = ls / (2.0 * r);
    let shift = cy - r * (1.0 - th.cos());
    let t = (r + shift) * (std::f64::consts::FRAC_PI_4).tan() + cx - r * th.sin();
    // PI at (1000, 0); the curve starts t before it and ends t after it, heading north.
    let ts = 1000.0 - t;
    let sc = (ts + cx, cy);
    let cs = (1000.0 - cy, t - cx);
    let st = (1000.0, t);
    let centre = (sc.0 - r * th.sin(), sc.1 + r * th.cos());
    let x = format!(
        r#"<?xml version="1.0"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">
  <Units><Imperial linearUnit="USSurveyFoot" areaUnit="squareFoot" volumeUnit="cubicYard"/></Units>
  <CoordinateSystem name="DHDN / 3-degree Gauss-Kruger zone 4" epsgCode="31468"/>
  <Alignments>
    <Alignment name="Branch" length="0" staStart="0">
      <CoordGeom>
        <Line><Start>{a}</Start><End>{b}</End></Line>
        <Spiral length="{l}" radiusStart="INF" radiusEnd="{rr}" rot="ccw" spiType="clothoid"><Start>{b}</Start><End>{c}</End></Spiral>
        <Curve rot="ccw" radius="{rr}"><Start>{c}</Start><Center>{m}</Center><End>{d}</End></Curve>
        <Spiral length="{l}" radiusStart="{rr}" radiusEnd="INF" rot="ccw" spiType="clothoid"><Start>{d}</Start><End>{e}</End></Spiral>
        <Line><Start>{e}</Start><End>{f}</End></Line>
      </CoordGeom>
    </Alignment>
  </Alignments>
</LandXML>"#,
        a = p(0.0, 0.0),
        b = p(ts, 0.0),
        c = p(sc.0, sc.1),
        m = p(centre.0, centre.1),
        d = p(cs.0, cs.1),
        e = p(st.0, st.1),
        f = p(1000.0, 1000.0),
        l = ls / ft,
        rr = r / ft,
    );
    let imp = landxml_read::read(&x, None).unwrap();
    assert_eq!(imp.crs, "EPSG:31468");
    let t = &imp.tracks[0];
    assert_eq!(t.name, "Branch");
    assert_eq!(t.points.len(), 1);
    let pi = &t.points[0];
    // Gauss-Krüger zone 4 has scale 1 on 12° E; at 11.58° E it is 1.0000013: well under a centimetre here.
    assert!((pi.radius_m - r).abs() < 0.01, "{pi:?}");
    assert!((pi.transition_m - ls).abs() < 0.01, "{pi:?}");
    // The PI sits 1 km east of the start, the end 1 km north of the PI, in true metres on the ground.
    let d = |a: [f64; 2], b: [f64; 2]| (a[0] - b[0]).hypot(a[1] - b[1]);
    assert!(
        (d(t.start, [pi.x, pi.y]) - 1000.0).abs() < 0.05,
        "{} {} {:?} {:?}",
        d(t.start, [pi.x, pi.y]),
        d([pi.x, pi.y], t.end),
        t,
        imp.origin
    );
    assert!((d([pi.x, pi.y], t.end) - 1000.0).abs() < 0.05);
    // The origin is in the middle of the file, where 11.58° E 48.14° N is near.
    assert!(
        (imp.origin[0] - 11.585).abs() < 0.02 && (imp.origin[1] - 48.144).abs() < 0.02,
        "{:?}",
        imp.origin
    );
}

#[test]
fn landxml_without_a_known_grid_says_why() {
    let no = landxml_read::read(r#"<LandXML><Alignments/></LandXML>"#, None).unwrap_err();
    assert_eq!(no.key, "rail.landxml.no_crs");
    let unknown = landxml_read::read(
        r#"<LandXML><CoordinateSystem epsgCode="5514"/><Alignments/></LandXML>"#,
        None,
    )
    .unwrap_err();
    assert_eq!(unknown.key, "rail.landxml.crs_unsupported");
    let not = landxml_read::read("<kml/>", None).unwrap_err();
    assert_eq!(not.key, "rail.landxml.not_landxml");
}
