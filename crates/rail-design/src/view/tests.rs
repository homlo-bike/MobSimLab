//! Tests of the railway drawing view.

use super::*;
use crate::design::build;
use crate::params::RailMode;
use crate::sample::sample;

#[test]
fn the_checks_view_has_the_checks_layers_and_the_rest_of_the_whole_view() {
    // SYR-2: the editor's checks worker makes only the layers it sends; they and the rest of the view must be
    // those of the whole view.
    let mut signals = 0;
    for mode in RailMode::ALL {
        let d = build(&sample(mode, 7.0, 50.9), None);
        let whole = view_parts(&d, &mut ViewCache::default());
        let checks = view_parts_checks(&d, &mut ViewCache::default());
        assert_eq!(whole.head, checks.head, "{mode:?}");
        assert_eq!(whole.tail, checks.tail, "{mode:?}");
        let of_checks: Vec<_> = whole
            .layers
            .iter()
            .filter(|(k, _)| CHECK_LAYERS.contains(&k.as_str()))
            .cloned()
            .collect();
        assert_eq!(of_checks, checks.layers, "{mode:?}");
        signals += checks
            .layers
            .iter()
            .filter(|(k, f)| k == "signals" && !f.is_empty())
            .count();
    }
    assert!(signals > 0, "the samples have signals to draw");
}

#[test]
fn a_view_drawn_with_the_cache_of_the_build_before_is_the_view_drawn_anew() {
    for mode in [RailMode::Tram, RailMode::RegionalRail, RailMode::Metro] {
        let mut net = sample(mode, 7.0, 50.9);
        let mut cache = ViewCache::default();
        let before = view_json(&build(&net, None), &mut cache);
        assert_eq!(before, view_json(&build(&net, None), &mut cache));
        // One track moved: the others are drawn from the cache, this one anew.
        let t = net
            .tracks
            .iter_mut()
            .find(|t| !t.points.is_empty())
            .unwrap();
        t.points[0].x += 3.0;
        t.points[0].y -= 2.0;
        let dz = build(&net, None);
        let warm = view_json(&dz, &mut cache);
        assert_ne!(warm, before);
        assert_eq!(warm, view_json(&dz, &mut ViewCache::default()), "{mode:?}");
    }
}

#[test]
fn an_abandoned_track_is_drawn_on_its_own_layer_with_its_handles() {
    let mut net = sample(RailMode::Tram, 7.0, 50.9);
    for t in net.tracks.iter_mut().filter(|t| t.id == 7) {
        t.existing_track = Some(crate::model::ExistingTrack::Abandoned);
    }
    let v = view(&build(&net, None));
    let drawn = v["layers"]["abandoned"]["features"].as_array().unwrap();
    assert_eq!(drawn.len(), 1);
    assert_eq!(drawn[0]["properties"]["ref"], 7);
    assert!(!v["tracks"].as_array().unwrap().iter().any(|t| t["id"] == 7));
    assert!(v["handles"]
        .as_array()
        .unwrap()
        .iter()
        .any(|h| h["track"] == 7));
    let corridors = v["layers"]["corridors"]["features"].as_array().unwrap();
    assert!(!corridors.iter().any(|f| f["properties"]["ref"] == 7));
}

#[test]
fn a_line_on_the_map_keeps_few_points_and_strays_from_none_by_more_than_the_tolerance() {
    // A 300 m curve sampled every metre, and a straight after it.
    let r = 300.0;
    let mut pts: Vec<P2> = (0..=200)
        .map(|i| {
            let a = f64::from(i) / r;
            P2::new(r * a.sin(), r * (1.0 - a.cos()))
        })
        .collect();
    let end = *pts.last().unwrap();
    pts.extend((1..=500).map(|i| P2::new(end.x + f64::from(i), end.y)));
    let kept = simplify_within(&pts, MAP_TOLERANCE_M);
    assert!(kept.len() < 60, "{} points kept", kept.len());
    assert_eq!(kept[0], pts[0]);
    assert_eq!(*kept.last().unwrap(), *pts.last().unwrap());
    // Every point lies within the tolerance of the drawn line.
    for p in &pts {
        let off = kept
            .windows(2)
            .map(|w| {
                let (a, b) = (w[0], w[1]);
                let ab = b.sub(a);
                let t = (p.sub(a).dot(ab) / ab.dot(ab)).clamp(0.0, 1.0);
                p.dist(a.add(ab.mul(t)))
            })
            .fold(f64::INFINITY, f64::min);
        assert!(
            off <= MAP_TOLERANCE_M + 1e-9,
            "a point {off} m off the line"
        );
    }
}

#[test]
fn a_signal_is_one_line_and_one_point_on_the_map() {
    let net = sample(RailMode::RegionalRail, 7.0, 50.9);
    let v = view(&build(&net, None));
    let signals = v["signals"].as_array().unwrap().len();
    assert!(signals > 0);
    let drawn = v["layers"]["signals"]["features"].as_array().unwrap();
    let posts = drawn
        .iter()
        .filter(|f| f["properties"]["kind"] == "signal_post")
        .count();
    let heads = drawn
        .iter()
        .filter(|f| f["properties"]["kind"] == "signal")
        .count();
    assert_eq!((posts, heads, drawn.len()), (signals, signals, 2 * signals));
}

#[test]
fn a_view_drawn_from_kept_coordinates_is_the_same_text() {
    for m in RailMode::ALL {
        let mut net = sample(m, 7.0, 50.9);
        let mut kept = ViewCache::default();
        let first = view_json(&build(&net, None), &mut kept);
        // The same drawing again: every line comes from the cache.
        assert_eq!(view_json(&build(&net, None), &mut kept), first);
        // One station moved: what changed is drawn anew, the rest comes from the cache.
        net.stations[0].x += 3.0;
        let moved = build(&net, None);
        let again = view_json(&moved, &mut kept);
        assert_ne!(again, first);
        assert_eq!(again, view_json(&moved, &mut ViewCache::default()));
        // Another origin projects every point elsewhere.
        net.origin[0] += 0.01;
        let shifted = build(&net, None);
        assert_eq!(
            view_json(&shifted, &mut kept),
            view_json(&shifted, &mut ViewCache::default())
        );
    }
}

#[test]
fn the_parts_of_a_view_join_to_the_whole_view() {
    let dz = build(&sample(RailMode::Tram, 7.0, 50.9), None);
    let parts = view_parts(&dz, &mut ViewCache::default());
    let whole: Value = serde_json::from_str(&parts.json()).expect("JSON");
    assert_eq!(whole, view(&dz));
    let names: Vec<&str> = parts.layers.iter().map(|l| l.0.as_str()).collect();
    assert!(names.is_sorted() && names.contains(&"tracks") && names.contains(&"edges"));
    for (name, features) in &parts.layers {
        let listed = whole["layers"][name]["features"]
            .as_array()
            .expect("features");
        let lines: Vec<&str> = features.split('\n').filter(|f| !f.is_empty()).collect();
        assert_eq!(lines.len(), listed.len(), "{name}");
        for (line, f) in lines.iter().zip(listed) {
            assert_eq!(&serde_json::from_str::<Value>(line).expect("a feature"), f);
        }
    }
}
