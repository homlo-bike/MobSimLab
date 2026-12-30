//! Tests of the railway drawing view.

use super::*;
use crate::design::build;
use crate::params::RailMode;
use crate::sample::sample;
use std::collections::{BTreeMap, HashMap};

#[test]
fn the_checks_view_has_the_checks_layers_and_the_rest_of_the_whole_view() {
    // SYR-2: the editor's checks worker makes only the layers it sends; they and the rest of the view must be
    // those of the whole view.
    let mut signals = 0;
    for mode in RailMode::ALL {
        let d = build(&sample(mode, 7.0, 50.9), None);
        let whole = view_parts(&d, &mut ViewCache::default());
        let checks = view_parts_checks(&d, &mut ViewCache::default());
        assert_eq!(whole.head(), checks.head(), "{mode:?}");
        assert_eq!(whole.tail(), checks.tail(), "{mode:?}");
        let of_checks: Vec<_> = whole
            .layers()
            .iter()
            .filter(|(k, _)| CHECK_LAYERS.contains(&k.as_str()))
            .cloned()
            .collect();
        assert_eq!(of_checks, checks.layers(), "{mode:?}");
        signals += checks
            .layers()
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
    let layers = parts.layers();
    let names: Vec<&str> = layers.iter().map(|l| l.0.as_str()).collect();
    assert!(names.is_sorted() && names.contains(&"tracks") && names.contains(&"edges"));
    for (name, features) in &layers {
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

/// The railway editor's side of what [`ViewSent`] answers (editorLayers.ts, editorRest.ts): every
/// feature by its number, and the rest of the view.
#[derive(Default)]
struct Editor {
    layers: BTreeMap<String, HashMap<u32, String>>,
    rest: serde_json::Map<String, Value>,
}

impl Editor {
    /// Purpose: apply what a build answered (see [`ViewSent::build`]).
    fn build(&mut self, out: &[String]) {
        self.rest(&out[0]);
        self.layers(&out[1..]);
    }
    /// Purpose: apply the layers' changes (four texts a layer).
    fn layers(&mut self, out: &[String]) {
        assert_eq!(out.len() % 4, 0);
        for c in out.chunks(4) {
            let layer = self.layers.entry(c[0].clone()).or_default();
            let numbers = |t: &str| -> Vec<u32> {
                t.split(',')
                    .filter(|n| !n.is_empty())
                    .map(|n| n.parse().expect("a number"))
                    .collect()
            };
            for id in numbers(&c[1]) {
                assert!(layer.remove(&id).is_some(), "{} had no feature {id}", c[0]);
            }
            let ids = numbers(&c[2]);
            let texts: Vec<&str> = if ids.is_empty() {
                vec![]
            } else {
                c[3].split('\n').collect()
            };
            assert_eq!(ids.len(), texts.len());
            for (id, t) in ids.into_iter().zip(texts) {
                assert!(layer.insert(id, t.to_string()).is_none(), "{id} sent twice");
            }
        }
    }
    /// Purpose: apply the rest's changes (see `ViewSent::rest`).
    fn rest(&mut self, text: &str) {
        let members: Vec<Value> = serde_json::from_str(text).expect("JSON");
        let mut out = serde_json::Map::new();
        for m in members {
            let key = m[0].as_str().expect("a key").to_string();
            let value = match m[1].as_u64() {
                Some(0) => self.rest[&key].clone(),
                Some(1) => m[2].clone(),
                _ => {
                    let was = self
                        .rest
                        .get(&key)
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default();
                    let mut added = m[3].as_array().expect("entries").iter();
                    Value::Array(
                        m[2].as_array()
                            .expect("places")
                            .iter()
                            .map(|k| match k.as_i64() {
                                Some(k) if k >= 0 => was[k as usize].clone(),
                                _ => added.next().expect("an entry").clone(),
                            })
                            .collect(),
                    )
                }
            };
            out.insert(key, value);
        }
        self.rest = out;
    }
    /// Purpose: check that the editor has the view, with the layers `send` sends.
    fn has(&self, v: &ViewParts, send: SendLayers, what: &str) {
        let mut want: serde_json::Map<String, Value> =
            serde_json::from_str(&format!("{}{{}}{}", v.head(), v.tail())).expect("JSON");
        want.remove("layers");
        assert!(self.rest == want, "the rest of the view, {what}");
        for (name, text) in v.layers() {
            let sent = match send {
                SendLayers::All => true,
                SendLayers::Geometry => !CHECK_LAYERS.contains(&name.as_str()),
                SendLayers::Checks => CHECK_LAYERS.contains(&name.as_str()),
            };
            if !sent {
                continue;
            }
            let mut want: Vec<&str> = text.split('\n').filter(|f| !f.is_empty()).collect();
            let mut got: Vec<&str> = self
                .layers
                .get(&name)
                .map(|l| l.values().map(String::as_str).collect())
                .unwrap_or_default();
            want.sort_unstable();
            got.sort_unstable();
            assert!(got == want, "layer {name}, {what}");
        }
    }
}

/// Purpose: move a corner of the track `id` by a few metres.
fn move_track(net: &mut crate::model::Network, id: u32) {
    let t = net
        .tracks
        .iter_mut()
        .find(|t| t.id == id)
        .expect("the track");
    let i = t.points.len() / 2;
    t.points[i].x += 3.0;
    t.points[i].y -= 2.0;
}

#[test]
fn an_editor_sent_only_what_changed_has_the_whole_view_build_after_build() {
    for mode in [RailMode::Tram, RailMode::RegionalRail, RailMode::Metro] {
        for send in [SendLayers::All, SendLayers::Geometry, SendLayers::Checks] {
            let mut net = sample(mode, 7.0, 50.9);
            let (mut cache, mut part_cache) = (ViewCache::default(), ViewCache::default());
            let mut sent = ViewSent::default();
            let mut editor = Editor::default();
            let mut step = |net: &crate::model::Network, what: &str| {
                let v = view_parts(&build(net, None), &mut cache);
                editor.build(&sent.build(&v, send));
                editor.has(&v, send, what);
            };
            step(&net, "first build");
            step(&net, "the same build again");
            let id = net
                .tracks
                .iter()
                .find(|t| !t.points.is_empty())
                .expect("a track")
                .id;
            move_track(&mut net, id);
            step(&net, "one track moved");
            net.tracks.retain(|t| t.id != id);
            step(&net, "one track gone");
            let mut back = sample(mode, 7.0, 50.9);
            step(&back, "back as at first");
            if send == SendLayers::Checks {
                continue;
            }
            // A part build of the moved track, then the whole build after it.
            move_track(&mut back, id);
            let part = view_parts(&build(&back, None), &mut part_cache);
            editor.layers(&sent.part(&part, &[u64::from(id)]));
            let v = view_parts(&build(&back, None), &mut cache);
            editor.build(&sent.build(&v, send));
            editor.has(&v, send, &format!("{mode:?} after a part build"));
        }
    }
}

#[test]
fn a_one_track_edit_sends_only_that_tracks_features_and_entries() {
    for mode in [RailMode::Tram, RailMode::RegionalRail, RailMode::Metro] {
        let mut net = sample(mode, 7.0, 50.9);
        let mut cache = ViewCache::default();
        let mut sent = ViewSent::default();
        sent.build(&view_parts(&build(&net, None), &mut cache), SendLayers::All);
        // A track with free ends: moving it moves nothing else drawn (it still crosses other tracks,
        // whose crossings, signals and findings change with it).
        let id = net
            .tracks
            .iter()
            .find(|t| !t.points.is_empty() && matches!(t.start, crate::model::Anchor::Free { .. }))
            .expect("a free track")
            .id;
        move_track(&mut net, id);
        let out = sent.build(&view_parts(&build(&net, None), &mut cache), SendLayers::All);
        let mut geometry = 0;
        for c in out[1..].chunks(4) {
            if CHECK_LAYERS.contains(&c[0].as_str()) {
                continue;
            }
            for f in c[3].split('\n').filter(|f| !f.is_empty()) {
                let f: Value = serde_json::from_str(f).expect("a feature");
                assert_eq!(f["properties"]["ref"], json!(id), "{mode:?} {}: {f}", c[0]);
                geometry += 1;
            }
        }
        assert!(geometry > 0, "{mode:?}: the track's features are sent");
        let rest: Vec<Value> = serde_json::from_str(&out[0]).expect("JSON");
        let member = |k: &str| rest.iter().find(|m| m[0] == k).expect("the member").clone();
        let tracks = member("tracks");
        assert_eq!(tracks[1], 2, "{mode:?}");
        let new = tracks[3].as_array().expect("entries");
        assert_eq!(new.len(), 1, "{mode:?}: only the moved track's entry");
        assert_eq!(new[0]["id"], json!(id));
        let places = tracks[2].as_array().expect("places");
        assert_eq!(places.iter().filter(|k| k.as_i64() == Some(-1)).count(), 1);
        for h in member("handles")[3].as_array().expect("entries") {
            assert_eq!(h["track"], json!(id), "{mode:?}: {h}");
        }
        for k in ["stations", "switches", "connections", "params", "modes"] {
            assert_eq!(member(k)[1], 0, "{mode:?}: {k} is the same");
        }
    }
}

#[test]
fn elements_drawn_whole_from_the_cache_give_the_view_drawn_anew_after_any_edit() {
    // Each edit changes something a track, switch or signal is drawn from other than its points.
    type Edit = fn(&mut crate::model::Network);
    let edits: [(&str, Edit); 7] = [
        ("third rail", |n| {
            for t in &mut n.tracks {
                t.power = crate::model::Power::ThirdRail;
            }
        }),
        ("not electrified", |n| {
            for t in &mut n.tracks {
                t.power = crate::model::Power::None;
            }
        }),
        ("embedded", |n| {
            for t in &mut n.tracks {
                t.bed = crate::model::Bed::Embedded;
            }
        }),
        ("storage", |n| {
            for t in &mut n.tracks {
                t.usage = crate::model::TrackUse::Storage;
            }
        }),
        ("elevated", |n| {
            for t in &mut n.tracks {
                t.level = crate::model::Level::Elevated;
            }
        }),
        ("design values", |n| {
            let mut p = crate::params::defaults().mode(n.mode).clone();
            p.structure_outline_m += 0.5;
            p.ocl_span_m += 7.0;
            n.params = Some(p);
        }),
        ("a track gone", |n| {
            n.tracks.pop();
        }),
    ];
    for mode in [RailMode::Tram, RailMode::RegionalRail, RailMode::Metro] {
        let mut net = sample(mode, 7.0, 50.9);
        let mut cache = ViewCache::default();
        view_json(&build(&net, None), &mut cache);
        for (what, edit) in edits {
            edit(&mut net);
            let dz = build(&net, None);
            assert!(
                view_json(&dz, &mut cache) == view_json(&dz, &mut ViewCache::default()),
                "{mode:?}: {what}"
            );
        }
    }
}
