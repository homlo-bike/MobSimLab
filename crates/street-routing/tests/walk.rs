//! Walk coverage and stop spacing on small synthetic networks (ADR-0035 §5, §6).

use street_routing::osm::parse_osm_xml;
use street_routing::walk::{
    apply_junction_signals, stop_spacing, CoverageGroup, CoverageRequest, DemandPoint,
    JunctionSignals, Metric, SpacingRequest, StopPoint, WalkGraph, WalkSettings,
};

const LON0: f64 = 7.0;
const LAT0: f64 = 50.0;
const DLAT: f64 = 1.0 / 111_195.0;
const DLON: f64 = 1.0 / (111_195.0 * 0.642_787_6);

fn ll(x: f64, y: f64) -> (f64, f64) {
    (LON0 + x * DLON, LAT0 + y * DLAT)
}

struct Osm {
    xml: String,
    next_way: i64,
}

impl Osm {
    fn new() -> Self {
        Osm {
            xml: String::new(),
            next_way: 1,
        }
    }
    fn node(&mut self, id: i64, x: f64, y: f64, tags: &[(&str, &str)]) {
        let (lon, lat) = ll(x, y);
        let t: String = tags
            .iter()
            .map(|(k, v)| format!(r#"<tag k="{k}" v="{v}"/>"#))
            .collect();
        self.xml.push_str(&format!(
            r#"<node id="{id}" lat="{lat}" lon="{lon}">{t}</node>"#
        ));
    }
    fn way(&mut self, nodes: &[i64], tags: &[(&str, &str)]) {
        self.next_way += 1;
        let nd: String = nodes
            .iter()
            .map(|n| format!(r#"<nd ref="{n}"/>"#))
            .collect();
        let t: String = tags
            .iter()
            .map(|(k, v)| format!(r#"<tag k="{k}" v="{v}"/>"#))
            .collect();
        self.xml
            .push_str(&format!(r#"<way id="{}">{nd}{t}</way>"#, self.next_way));
    }
    fn graph(&self) -> WalkGraph {
        let d = parse_osm_xml(&format!("<osm>{}</osm>", self.xml)).unwrap();
        WalkGraph::from_osm(&d, None).unwrap()
    }
}

/// A grid of residential streets every 100 m from -1000 to 1000 m in both directions.
fn grid() -> Osm {
    let mut o = Osm::new();
    let id = |i: i64, j: i64| 1 + (i + 10) * 100 + (j + 10);
    for i in -10..=10 {
        for j in -10..=10 {
            o.node(id(i, j), i as f64 * 100.0, j as f64 * 100.0, &[]);
        }
    }
    for i in -10..=10 {
        let row: Vec<i64> = (-10..=10).map(|j| id(j, i)).collect();
        let col: Vec<i64> = (-10..=10).map(|j| id(i, j)).collect();
        o.way(&row, &[("highway", "residential")]);
        o.way(&col, &[("highway", "residential")]);
    }
    o
}

fn stop(id: &str, x: f64, y: f64) -> StopPoint {
    let (lon, lat) = ll(x, y);
    StopPoint {
        id: id.into(),
        lon,
        lat,
    }
}

fn demand(x: f64, y: f64) -> DemandPoint {
    let (lon, lat) = ll(x, y);
    DemandPoint {
        lon,
        lat,
        weight: 1.0,
    }
}

fn fifteen_minutes(stops: Vec<StopPoint>, points: Vec<DemandPoint>) -> CoverageRequest {
    CoverageRequest {
        groups: vec![CoverageGroup {
            label: "15 min".into(),
            stops: (0..stops.len()).collect(),
            metric: Metric::Time,
            limit: 900.0,
        }],
        stops,
        demand: Some(points),
        study_area: None,
        settings: WalkSettings::default(),
        list_uncovered: 10,
        street_cells_m: None,
    }
}

#[test]
fn walk_time_follows_streets_not_circles() {
    let g = grid().graph();
    // 15 min at 4.5 km/h is 1125 m. (0, 1000) is 1000 m along one street: covered.
    // (700, 700) is 990 m as the crow flies but 1400 m on the grid: inside the circle, not covered.
    let r = g.coverage(&fifteen_minutes(
        vec![stop("S", 0.0, 0.0)],
        vec![demand(0.0, 1000.0), demand(700.0, 700.0)],
    ));
    assert_eq!(r.demand_kind, "points");
    assert_eq!(r.total, 2.0);
    assert_eq!(r.covered, 1.0);
    assert_eq!(
        r.buffer_share, 1.0,
        "both points are inside the 1125 m circle"
    );
    assert_eq!(r.uncovered.len(), 1);
    let walk_s = r.uncovered[0].nearest.unwrap();
    assert!(
        (walk_s - 1400.0 / 1.25).abs() < 2.0,
        "1400 m at 1.25 m/s, got {walk_s}"
    );
    // Bands: one point at 13.3 min (10–15), one at 18.7 min (15–20).
    assert_eq!(r.minutes_bands[2].demand, 1.0);
    assert_eq!(r.minutes_bands[3].demand, 1.0);
}

#[test]
fn nearest_of_several_stops_counts() {
    let g = grid().graph();
    let r = g.coverage(&fifteen_minutes(
        vec![stop("A", -800.0, 0.0), stop("B", 800.0, 800.0)],
        vec![
            demand(700.0, 700.0),
            demand(-800.0, 900.0),
            demand(0.0, -1000.0),
        ],
    ));
    // (700,700) is 200 m from B; (-800,900) is 900 m from A; (0,-1000) is 1800 m from A.
    assert_eq!(r.covered, 2.0);
}

#[test]
fn signals_add_delay_and_steps_can_be_excluded() {
    let mut o = Osm::new();
    o.node(1, 0.0, 0.0, &[]);
    o.node(2, 500.0, 0.0, &[("highway", "traffic_signals")]);
    o.node(3, 1000.0, 0.0, &[]);
    o.node(4, 1000.0, 50.0, &[]);
    o.way(&[1, 2, 3], &[("highway", "footway")]);
    o.way(&[3, 4], &[("highway", "steps")]);
    let g = o.graph();
    let mut req = fifteen_minutes(vec![stop("S", 0.0, 0.0)], vec![demand(1000.0, 50.0)]);
    req.groups[0].limit = 1050.0 / 1.25 + 10.0; // enough without the signal delay
    assert_eq!(
        g.coverage(&req).covered,
        0.0,
        "20 s signal delay pushes it over"
    );
    req.groups[0].limit += 20.0;
    assert_eq!(g.coverage(&req).covered, 1.0);
    req.settings.step_free = true;
    req.settings.max_snap_m = 20.0;
    // Without the steps the point is 50 m from the footway end: off the network.
    let r = g.coverage(&req);
    assert_eq!(r.covered, 0.0);
    assert_eq!(r.demand_off_network, 1);
    // The bands still add up to the whole demand: a place off the network is in the last band.
    let banded: f64 = r.minutes_bands.iter().map(|b| b.demand).sum();
    assert_eq!(banded, r.total);
    assert_eq!(r.minutes_bands[4].demand, 1.0);
}

#[test]
fn junction_setup_adds_or_removes_the_wait_at_its_crossings() {
    // A crossroads at node 2 with a pedestrian crossing 10 m out (node 5) and the next junction at 6.
    let build = |signals: &[(&str, &str)]| {
        let mut o = Osm::new();
        o.node(1, 0.0, 0.0, &[]);
        o.node(
            5,
            490.0,
            0.0,
            &[("highway", "crossing"), ("crossing", "uncontrolled")],
        );
        o.node(2, 500.0, 0.0, signals);
        o.node(3, 1000.0, 0.0, &[]);
        o.node(4, 500.0, 50.0, &[]);
        o.node(6, 515.0, 0.0, &[]);
        o.node(7, 515.0, 50.0, &[("highway", "traffic_signals")]);
        o.way(&[1, 5, 2, 6, 3], &[("highway", "residential")]);
        o.way(&[2, 4], &[("highway", "residential")]);
        o.way(&[6, 7], &[("highway", "residential")]);
        parse_osm_xml(&format!("<osm>{}</osm>", o.xml)).unwrap()
    };
    let tags = |d: &street_routing::osm::OsmData, id: i64| {
        d.nodes.iter().find(|n| n.id == id).unwrap().tags.clone()
    };
    let mut d = build(&[]);
    let on = JunctionSignals {
        nodes: vec![2],
        signals: true,
    };
    assert_eq!(apply_junction_signals(&mut d, &[on]), (1, 0));
    assert_eq!(tags(&d, 2)["highway"], "traffic_signals");
    assert_eq!(tags(&d, 5)["crossing"], "traffic_signals");
    let g = WalkGraph::from_osm(&d, None).unwrap();
    assert_eq!(g.signals.iter().filter(|s| **s).count(), 3);

    let mut d = build(&[("highway", "traffic_signals")]);
    let off = JunctionSignals {
        nodes: vec![2, 999],
        signals: false,
    };
    assert_eq!(apply_junction_signals(&mut d, &[off]), (0, 1));
    assert!(!tags(&d, 2).contains_key("highway"));
    assert_eq!(
        tags(&d, 7)["highway"],
        "traffic_signals",
        "the next junction's street keeps its lights"
    );
    let g = WalkGraph::from_osm(&d, None).unwrap();
    assert_eq!(g.signals.iter().filter(|s| **s).count(), 1);
}

#[test]
fn motorways_and_foot_no_are_not_walkable() {
    let mut o = Osm::new();
    o.node(1, 0.0, 0.0, &[]);
    o.node(2, 300.0, 0.0, &[]);
    o.node(3, 0.0, 300.0, &[]);
    o.way(&[1, 2], &[("highway", "motorway")]);
    o.way(&[1, 3], &[("highway", "primary"), ("foot", "no")]);
    let d = parse_osm_xml(&format!("<osm>{}</osm>", o.xml)).unwrap();
    assert!(WalkGraph::from_osm(&d, None).is_err());
}

#[test]
fn a_river_makes_the_walk_long() {
    // Two parallel streets 100 m apart joined only by a bridge 1 km away.
    let mut o = Osm::new();
    o.node(1, 0.0, 0.0, &[]);
    o.node(2, 1000.0, 0.0, &[]);
    o.node(3, 0.0, 100.0, &[]);
    o.node(4, 1000.0, 100.0, &[]);
    o.way(&[1, 2], &[("highway", "residential")]);
    o.way(&[3, 4], &[("highway", "residential")]);
    o.way(&[2, 4], &[("highway", "footway"), ("bridge", "yes")]);
    let g = o.graph();
    let r = g.coverage(&CoverageRequest {
        groups: vec![CoverageGroup {
            label: "SDG 11.2.1 low capacity".into(),
            stops: vec![0],
            metric: Metric::Distance,
            limit: 500.0,
        }],
        ..fifteen_minutes(vec![stop("S", 0.0, 0.0)], vec![demand(0.0, 100.0)])
    });
    assert_eq!(r.covered, 0.0, "2100 m on foot");
    assert_eq!(r.buffer_share, 1.0, "100 m as the crow flies");
}

#[test]
fn street_length_is_the_proxy_without_demand_points() {
    let mut o = Osm::new();
    o.node(1, 0.0, 0.0, &[]);
    o.node(2, 1000.0, 0.0, &[]);
    o.node(3, 2000.0, 0.0, &[]);
    o.way(&[1, 2, 3], &[("highway", "residential")]);
    let g = o.graph();
    let mut req = fifteen_minutes(vec![stop("S", 0.0, 0.0)], vec![]);
    req.demand = None;
    req.groups[0].metric = Metric::Distance;
    req.groups[0].limit = 500.0;
    let r = g.coverage(&req);
    assert_eq!(r.demand_kind, "street_length_m");
    assert!((r.total - 2000.0).abs() < 1.0);
    assert!((r.covered - 500.0).abs() < 1.0, "covered {}", r.covered);
}

#[test]
fn catchment_lists_edges_with_minutes() {
    let g = grid().graph();
    let gj: serde_json::Value = serde_json::from_str(&g.catchment_geojson(
        &[stop("S", 0.0, 0.0)],
        5.0,
        &WalkSettings::default(),
    ))
    .unwrap();
    let feats = gj["features"].as_array().unwrap();
    assert!(!feats.is_empty());
    for f in feats {
        let m = f["properties"]["minutes"].as_f64().unwrap();
        assert!(m <= 5.0);
        assert_eq!(f["properties"]["stop"], "S");
    }
}

#[test]
fn spacing_along_route_and_on_foot() {
    let g = grid().graph();
    let stops = vec![
        stop("A", -1000.0, 0.0),
        stop("B", -700.0, 0.0),
        stop("C", 0.0, 0.0),
        stop("D", 0.0, 500.0),
    ];
    let route: Vec<[f64; 2]> = [(-1000.0, 0.0), (0.0, 0.0), (0.0, 500.0)]
        .iter()
        .map(|&(x, y)| {
            let (lon, lat) = ll(x, y);
            [lon, lat]
        })
        .collect();
    let r = stop_spacing(
        &SpacingRequest {
            stops,
            route: Some(route),
            guidance_m: Some([350.0, 600.0]),
            settings: WalkSettings::default(),
        },
        Some(&g),
    );
    assert_eq!(r.geometry, "route");
    let along: Vec<f64> = r.segments.iter().map(|s| s.along_m).collect();
    assert_eq!(along, vec![300.0, 700.0, 500.0]);
    assert_eq!(r.short, 1);
    assert_eq!(r.long, 1);
    assert_eq!(r.segments[1].walk_m, Some(700.0));
    assert_eq!(r.along.count, 3);
    assert_eq!(r.along.median, 500.0);
    assert_eq!(r.along.min, 300.0);
    assert_eq!(r.histogram.iter().map(|b| b.count).sum::<usize>(), 3);
}

#[test]
fn spacing_without_geometry_uses_straight_lines() {
    let r = stop_spacing(
        &SpacingRequest {
            stops: vec![stop("A", 0.0, 0.0), stop("B", 300.0, 400.0)],
            route: None,
            guidance_m: None,
            settings: WalkSettings::default(),
        },
        None,
    );
    assert_eq!(r.geometry, "straight");
    assert_eq!(r.segments[0].along_m, 500.0);
    assert_eq!(r.segments[0].walk_m, None);
}

#[test]
fn street_cells_gather_length_and_gaps_are_listed() {
    let g = grid().graph();
    let mut req = fifteen_minutes(vec![stop("S", -1000.0, -1000.0)], vec![]);
    req.demand = None;
    req.street_cells_m = Some(200.0);
    let r = g.coverage(&req);
    assert_eq!(r.demand_kind, "street_cells");
    // The whole grid has 2 × 21 streets of 2000 m.
    assert!((r.total - 84_000.0).abs() < 50.0, "total {}", r.total);
    assert!(r.share > 0.0 && r.share < 0.5);
    assert_eq!(r.uncovered.len(), 10);
}

#[test]
fn suggested_stop_covers_the_far_corner() {
    use street_routing::walk::SuggestRequest;
    let g = grid().graph();
    let candidates: Vec<StopPoint> = (-10..=10)
        .map(|i| stop(&format!("c{i}"), i as f64 * 100.0, i as f64 * 100.0))
        .collect();
    let r = g.suggest_stops(&SuggestRequest {
        existing: vec![stop("S", -1000.0, -1000.0)],
        candidates,
        demand: None,
        street_cells_m: Some(200.0),
        study_area: None,
        limit_s: 600.0,
        k: 2,
        min_spacing_m: 500.0,
        settings: WalkSettings::default(),
        return_instance: true,
    });
    assert_eq!(r.suggestions.len(), 2);
    // The covering problem for the exact solver: candidates that cover something, their cover sets,
    // and pairs closer than the minimum spacing.
    let inst = r.instance.as_ref().expect("instance asked for");
    assert_eq!(inst.candidates.len(), inst.cover.len());
    assert!(!inst.weights.is_empty());
    assert!(inst.cover.iter().flatten().all(|&p| p < inst.weights.len()));
    assert!(inst
        .conflicts
        .iter()
        .all(|[a, b]| a < b && *b < inst.candidates.len()));
    assert!(
        !inst.conflicts.is_empty(),
        "candidates 141 m apart conflict at 500 m spacing"
    );
    assert!(r.covered_after > r.covered_before);
    let gains: Vec<f64> = r.suggestions.iter().map(|s| s.gain).collect();
    assert!(
        gains[0] >= gains[1],
        "greedy picks the biggest gain first: {gains:?}"
    );
    // The first pick is away from the existing corner stop.
    let first = &r.suggestions[0];
    let (fx, _) = (first.lon - LON0, first.lat - LAT0);
    assert!(
        fx > -0.006,
        "first suggestion should not sit next to S: {first:?}"
    );
}

/// A straight street 1 km long running north from (0, 0), climbing 10 % to the north, with its graph
/// given ground heights through the height cells.
fn hill() -> WalkGraph {
    let mut o = Osm::new();
    for i in 0..=10 {
        o.node(1 + i, 0.0, i as f64 * 100.0, &[]);
    }
    o.way(&(1..=11).collect::<Vec<_>>(), &[("highway", "residential")]);
    let mut g = o.graph();
    let cells = g.height_cells(10.0);
    let heights: Vec<Option<f64>> = cells
        .iter()
        .map(|c| Some((c[1] - LAT0) / DLAT * 0.1))
        .collect();
    assert_eq!(g.set_cell_heights(10.0, &heights).unwrap(), 11);
    g
}

fn walk_s(g: &WalkGraph, stop_y: f64, from_y: f64, k: f64) -> f64 {
    let mut req = fifteen_minutes(vec![stop("S", 0.0, stop_y)], vec![demand(0.0, from_y)]);
    req.groups[0].limit = 3600.0;
    req.settings.walk_slope_k = k;
    req.list_uncovered = 0;
    let r = g.coverage(&req);
    assert_eq!(r.covered, 1.0);
    // The 5-minute bands place the walk; the time itself is checked through the catchment.
    let c: serde_json::Value =
        serde_json::from_str(&g.catchment_geojson(&[stop("S", 0.0, stop_y)], 60.0, &req.settings))
            .unwrap();
    let far = if from_y > stop_y { 1 } else { 0 };
    let f = &c["features"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| {
            let y = f["geometry"]["coordinates"][far]
                .as_array()
                .map(|p| (p[1].as_f64().unwrap() - LAT0) / DLAT)
                .unwrap();
            (y - from_y).abs() < 1.0
        })
        .unwrap()["properties"]["minutes"];
    f.as_f64().unwrap() * 60.0
}

#[test]
fn walks_up_to_a_stop_take_longer_than_walks_down() {
    let g = hill();
    // Edge midpoint 950 m from the stop: 760 s on the flat at 1.25 m/s.
    let flat = walk_s(&g, 1000.0, 0.0, 0.0);
    assert!((flat - 760.0).abs() < 7.0, "flat {flat}");
    // Up to a stop at the top: Tobler on +10 % is exp(3.5 × (0.15 − 0.05)) = 1.42 times as long.
    let up = walk_s(&g, 1000.0, 0.0, 3.5);
    assert!((up / flat - 1.419).abs() < 0.03, "up {up}, flat {flat}");
    // Down to a stop at the bottom on −10 %: |−0.10 + 0.05| = 0.05, so as fast as on the flat.
    let down = walk_s(&g, 0.0, 1000.0, 3.5);
    assert!((down / flat - 1.0).abs() < 0.03, "down {down}, flat {flat}");
}

#[test]
fn walks_without_heights_are_flat() {
    let mut o = Osm::new();
    for i in 0..=10 {
        o.node(1 + i, 0.0, i as f64 * 100.0, &[]);
    }
    o.way(&(1..=11).collect::<Vec<_>>(), &[("highway", "residential")]);
    let g = o.graph();
    let flat = walk_s(&g, 1000.0, 0.0, 3.5);
    assert!((flat - 760.0).abs() < 7.0, "flat {flat}");
}

#[test]
fn height_count_must_match_the_cells() {
    let mut g = hill();
    assert!(g.set_cell_heights(10.0, &[Some(1.0)]).is_err());
}

#[test]
fn walk_paths_follow_the_streets_in_walking_order() {
    let g = grid().graph();
    let s = WalkSettings::default();
    let at = |x: f64, y: f64| {
        let (lon, lat) = ll(x, y);
        [lon, lat]
    };
    // 20 m off the street at both ends, three blocks east and two north.
    let (a, b) = (at(0.0, 20.0 - 100.0), at(300.0, 120.0));
    let out = g.walk_paths(a, &[b, at(50_000.0, 0.0)], true, 3600.0, &s);
    let w = out[0].as_ref().expect("a walk");
    assert!(out[1].is_none(), "a point off the network has no walk");
    // 20 m to the street, then at least 300 m east and 200 m north, then 20 m off it.
    assert!((w.distance_m - 540.0).abs() < 45.0, "{}", w.distance_m);
    assert!((w.duration_s - w.distance_m / (4.5 / 3.6)).abs() < 1.0);
    assert_eq!(w.path.first(), Some(&a));
    assert_eq!(w.path.last(), Some(&b));
    // Every step of the path runs along a street: east-west or north-south.
    for p in w.path[1..w.path.len() - 1].windows(2) {
        let (dx, dy) = ((p[1][0] - p[0][0]) / DLON, (p[1][1] - p[0][1]) / DLAT);
        assert!(dx.abs() < 0.5 || dy.abs() < 0.5, "{dx} {dy}");
    }
    // Walking to the point is the same walk the other way round.
    let back = g.walk_paths(a, &[b], false, 3600.0, &s)[0].clone().unwrap();
    assert!((back.distance_m - w.distance_m).abs() < 1e-6);
    assert_eq!(back.path.first(), Some(&b));
    assert_eq!(back.path.last(), Some(&a));
    // Too long for the limit.
    assert!(g.walk_paths(a, &[b], true, 60.0, &s)[0].is_none());
}

#[test]
fn spacing_measures_each_piece_at_its_own_latitude() {
    // A line from 33° N up to 36° N, then 1° east: the east piece is measured at 36° N, not at the first stop's
    // latitude, as validate_scenario measures it.
    let at = |id: &str, lon: f64, lat: f64| StopPoint {
        id: id.into(),
        lon,
        lat,
    };
    let stops = vec![
        at("A", 36.0, 33.0),
        at("B", 36.0, 36.0),
        at("C", 37.0, 36.0),
    ];
    let east = 111_195.08 * 36.0_f64.to_radians().cos();
    for route in [None, Some(vec![[36.0, 33.0], [36.0, 36.0], [37.0, 36.0]])] {
        let r = stop_spacing(
            &SpacingRequest {
                stops: stops.clone(),
                route,
                guidance_m: None,
                settings: WalkSettings::default(),
            },
            None,
        );
        assert!(
            (r.segments[0].along_m - 333_585.0).abs() <= 1.0,
            "{}",
            r.segments[0].along_m
        );
        assert!(
            (r.segments[1].along_m - east).abs() <= 1.0,
            "{}",
            r.segments[1].along_m
        );
        assert!((r.segments[1].straight_m - east).abs() <= 1.0);
    }
}
