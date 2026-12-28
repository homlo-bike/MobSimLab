//! The tracks on the map: each track's structures, beds, edges, wires and masts by level, the switch
//! paths, the slip curves of diamond crossings, the track pieces (centre lines, rails, wires and third
//! rail), the connection points a track can start or end at, and abandoned tracks.

use super::{anchor_mode, FreeEnd, Layers, MAP_TOLERANCE_M, MAST_OFFSET_M, THIRD_RAIL_OFFSET_M};
use crate::alignment::TrackGeo;
use crate::design::{CrossingKind, Design};
use crate::geom::{slice, Grid, Sample, P2};
use crate::model::{Anchor, Level, SwitchKind, Track, TrackUse};
use crate::slip::SlipGeo;
use crate::switch::SwitchGeo;
use serde_json::{json, Value};

/// Purpose: draw the tracks (`tracks`, the design's own or none when only the checks' layers are
/// made): structures, beds, edges, wires and masts along each track, zone by zone.
/// Inputs: the design, the layers drawn into and the tracks to draw.
/// Side effects: adds the features to the layers, and each track's pieces to `pieces`, drawn later
/// by [`track_pieces`].
pub(super) fn tracks(
    dz: &Design,
    ly: &mut Layers<'_>,
    tracks: &[TrackGeo],
    pieces: &mut Vec<(Vec<Sample>, Value)>,
) {
    // Coarse cells: only the masts ask, a few metres round each, and each cell made is an allocation.
    let mut grid = Grid::new(100.0);
    for g in tracks {
        for l in &g.lines {
            grid.add(g.id, l);
        }
    }
    // Tracks.
    for g in tracks {
        let Some(t) = dz.doc_track(g.id) else {
            continue;
        };
        if g.length < 0.1 {
            continue;
        }
        let tm = dz.track_mode(g.id);
        let p = dz.track_params(g.id);
        let gauge = p.gauge_m();
        let embedded = dz.embedded(t);
        let third = dz.third_rail(t);
        let overhead = dz.overhead(t);
        let storage = t.usage == TrackUse::Storage;
        let half = |q: &Sample| g.spacing_at(q.s) / 2.0 + gauge / 2.0 + p.structure_outline_m;
        for z in &g.zones {
            let order = match (z.level, z.ramp) {
                (Some(l), _) => l.order(),
                (None, Some(r)) => g.ramps[r].order(),
                _ => Level::Street.order(),
            };
            let centre = slice(&g.centre, z.s0, z.s1);
            let lvl = z.level;
            let underground = lvl.map_or_else(
                || {
                    z.ramp
                        .is_some_and(|r| g.ramps[r].order() < Level::Cutting.order())
                },
                |l| l.underground(),
            );
            let common = json!({"ref": g.id, "z": order, "mode": tm});
            let props = |extra: Value| {
                let mut m = common.as_object().unwrap().clone();
                m.extend(extra.as_object().unwrap().clone());
                Value::Object(m)
            };
            match lvl {
                Some(l) if l.underground() => {
                    ly.band(
                        "structures",
                        &centre,
                        half,
                        props(json!({"kind": "tunnel", "deep": l == Level::Underground2})),
                    );
                    for sg in [1.0, -1.0] {
                        ly.offset_line(
                            "edges",
                            &centre,
                            |q| sg * (half(q) + 0.3),
                            props(json!({"kind": "tunnel_wall", "deep": l == Level::Underground2})),
                        );
                    }
                }
                Some(l) if l.elevated() => {
                    ly.band(
                        "structures",
                        &centre,
                        half,
                        props(json!({"kind": "deck", "deep": l == Level::Elevated2})),
                    );
                    for sg in [1.0, -1.0] {
                        ly.offset_line(
                            "edges",
                            &centre,
                            |q| sg * half(q),
                            props(json!({"kind": "deck_edge", "deep": l == Level::Elevated2})),
                        );
                    }
                }
                Some(Level::Cutting) => {
                    // An open cutting: the trench with its walls, the track bed in it.
                    ly.band(
                        "structures",
                        &centre,
                        |q| half(q) + 0.3,
                        props(json!({"kind": "cutting"})),
                    );
                    ly.band(
                        "structures",
                        &centre,
                        |q| half(q) - 0.4,
                        props(json!({"kind": "ballast"})),
                    );
                    for sg in [1.0, -1.0] {
                        ly.offset_line(
                            "edges",
                            &centre,
                            |q| sg * (half(q) + 0.3),
                            props(json!({"kind": "cutting_edge", "deep": false})),
                        );
                    }
                }
                Some(_) => {
                    let kind = if embedded { "paving" } else { "ballast" };
                    ly.band(
                        "structures",
                        &centre,
                        |q| half(q) - 0.4,
                        props(json!({"kind": kind})),
                    );
                }
                None => {
                    let r = &g.ramps[z.ramp.unwrap_or(0)];
                    ly.band(
                        "structures",
                        &centre,
                        half,
                        props(json!({"kind": "ramp", "underground": underground})),
                    );
                    // A ramp into an open cutting runs between cutting walls, not on a deck.
                    let open_cut = !underground && (r.from.below_street() || r.to.below_street());
                    let edge = if underground {
                        "tunnel_wall"
                    } else if open_cut {
                        "cutting_edge"
                    } else {
                        "deck_edge"
                    };
                    for sg in [1.0, -1.0] {
                        ly.offset_line(
                            "edges",
                            &centre,
                            |q| sg * half(q),
                            props(json!({"kind": edge, "deep": false})),
                        );
                    }
                    // Portal or abutment across the deep (or high) end; none where a cutting meets the street.
                    let deep_start = r.from.height_m(p).abs() >= r.to.height_m(p).abs();
                    let q = if open_cut {
                        None
                    } else if deep_start {
                        centre.first()
                    } else {
                        centre.last()
                    };
                    if let Some(q) = q {
                        let w = half(q) + 0.6;
                        ly.line(
                            "edges",
                            &[q.offset(w), q.offset(-w)],
                            props(json!({"kind": "portal", "deep": false})),
                        );
                    }
                }
            }
            ly.line(
                "corridors",
                &centre.iter().map(|q| q.p).collect::<Vec<_>>(),
                props(json!({"kind": "track", "underground": underground, "use": if storage {"storage"} else {"running"}})),
            );
            for (li, line) in g.lines.iter().enumerate() {
                // The right line is not built along a single-track stretch (B091).
                // Neither line over a merge.
                let mut gone = g.merged.clone();
                if li == 1 {
                    gone.extend(g.dropped.iter().copied());
                }
                let parts = built_parts(z.s0, z.s1, &gone);
                for [s0, s1] in parts {
                    let pts = slice(line, s0, s1);
                    // Third rail on the outer side, away from the other track.
                    let third_side = if g.ntracks == 2 {
                        if li == 0 {
                            1.0
                        } else {
                            -1.0
                        }
                    } else {
                        -1.0
                    };
                    pieces.push((
                    pts,
                    props(json!({"kind": "track", "line": li, "bed": if lvl == Some(Level::Street) && embedded {"embedded"} else {"ballast"},
                                 "use": if storage {"storage"} else {"running"}, "third": third, "third_side": third_side,
                                 "overhead": overhead, "underground": underground, "gauge": gauge})),
                ));
                }
            }
        }
        // Buffer stops at free ends, not where a track carries on: on a double track's end that a single
        // track carries on from one line of, the other line's.
        for (anchor, at_start) in [(Some(&t.start), true), (t.end.as_ref(), false)] {
            let free = anchor.is_none_or_free();
            let end = if at_start { 0 } else { 1 };
            if !free {
                continue;
            }
            let met = dz.ends_met.contains(&(g.id, end));
            // A merge at this end leads the lines into one track: no buffer stops.
            let edge = if at_start { 0.0 } else { g.length };
            if g.merged
                .iter()
                .any(|m| (m[0] - 0.5..=m[1] + 0.5).contains(&edge))
            {
                continue;
            }
            for line in &g.lines {
                let q = if at_start { line.first() } else { line.last() };
                if met && q.is_some_and(|q| crate::design::line_end_met(dz, g.id, end, q.p)) {
                    continue;
                }
                if let Some(q) = q {
                    ly.line(
                        "markers",
                        &[q.offset(1.2), q.offset(-1.2)],
                        json!({"kind": "buffer", "z": g.order_at(q.s), "ref": g.id}),
                    );
                }
            }
        }
        // Overhead line masts outside the tracks, not in tunnels.
        if overhead {
            let span = p.ocl_span_m.max(10.0);
            let mut s = span / 2.0;
            let mut mast_props: Option<(u8, String, String)> = None;
            while s < g.length {
                let open = g.level_at(s).is_some_and(|l| !l.underground());
                if open {
                    let q = crate::geom::at_s(&g.centre, s);
                    let e = g.spacing_at(s) / 2.0;
                    let sides: &[f64] = if g.ntracks == 2 {
                        &[1.0, -1.0]
                    } else {
                        &[-1.0]
                    };
                    for sg in sides {
                        let mast = q.offset(sg * (e + MAST_OFFSET_M));
                        let mut blocked = false;
                        grid.near(mast, 2.5, |owner, _, _| blocked |= owner != g.id);
                        if blocked {
                            continue;
                        }
                        // The properties written once for each level along the track: a long
                        // electrified network has tens of thousands of masts.
                        let z = g.order_at(s);
                        if mast_props.as_ref().is_none_or(|m| m.0 != z) {
                            mast_props = Some((
                                z,
                                json!({"kind": "mast", "z": z, "ref": g.id}).to_string(),
                                json!({"kind": "cantilever", "z": z, "ref": g.id}).to_string(),
                            ));
                        }
                        let Some((_, mp, cp)) = mast_props.as_ref() else {
                            continue;
                        };
                        let mut at = String::with_capacity(32);
                        ly.write_ll(&mut at, mast);
                        ly.push_text("masts", "Point", &at, mp);
                        let arm = ly.coordinates(&[mast, q.offset(sg * e)], MAP_TOLERANCE_M, false);
                        ly.push_text("masts", "LineString", &arm, cp);
                    }
                }
                s += span;
            }
        }
    }
}

/// Purpose: draw the switch paths (`switches`, the design's own or none when only the checks'
/// layers are made).
/// Inputs: the design, the layers drawn into and the switches to draw.
/// Side effects: adds the features to the layers, and each switch path to `pieces`.
pub(super) fn switch_paths(
    dz: &Design,
    ly: &mut Layers<'_>,
    switches: &[SwitchGeo],
    pieces: &mut Vec<(Vec<Sample>, Value)>,
) {
    // Switch paths.
    for sw in switches {
        let Some(g) = dz.track(sw.track) else {
            continue;
        };
        let t = dz.doc_track(sw.track);
        let mid = (sw.s0 + sw.s1) / 2.0;
        let z = g.order_at(mid.clamp(0.0, g.length));
        let lvl = g.level_at(mid.clamp(0.0, g.length));
        let embedded = t.is_some_and(|t| dz.embedded(t)) && lvl == Some(Level::Street);
        let overhead = t.is_some_and(|t| dz.overhead(t));
        let sm = dz.track_mode(sw.track);
        let p = dz.params_for(sm);
        let gauge = p.gauge_m();
        let half_w = gauge / 2.0 + p.structure_outline_m;
        for path in &sw.paths {
            if lvl.is_some_and(|l| l != Level::Street) {
                let kind = if lvl.is_some_and(|l| l.underground()) {
                    "tunnel"
                } else if lvl == Some(Level::Cutting) {
                    "cutting"
                } else {
                    "deck"
                };
                ly.band(
                    "structures",
                    path,
                    |_| half_w,
                    json!({"kind": kind, "z": z, "ref": sw.id, "deep": false}),
                );
            } else {
                let kind = if embedded { "paving" } else { "ballast" };
                ly.band(
                    "structures",
                    path,
                    |_| half_w - 0.4,
                    json!({"kind": kind, "z": z, "ref": sw.id}),
                );
            }
            pieces.push((
                path.clone(),
                json!({"kind": "switch", "ref": sw.id, "z": z, "bed": if embedded {"embedded"} else {"ballast"},
                       "use": "running", "third": false, "third_side": 0.0, "overhead": overhead,
                       "underground": lvl.is_some_and(|l| l.underground()), "mode": sm, "gauge": gauge}),
            ));
        }
        for d in &sw.diamonds {
            ly.point(
                "markers",
                *d,
                json!({"kind": "diamond", "z": z, "ref": sw.id}),
            );
        }
        for toe in &sw.toes {
            ly.point(
                "markers",
                *toe,
                json!({"kind": "toe", "z": z, "ref": sw.id}),
            );
        }
    }
}

/// Purpose: draw the slip curves of diamond crossings (`slips`, the design's own or none when only
/// the checks' layers are made) as track pieces, then every track piece.
/// Inputs: the design, the layers drawn into, the slips and the pieces of the stations, tracks and
/// switch paths.
/// Side effects: adds the features to the layers.
pub(super) fn track_pieces(
    dz: &Design,
    ly: &mut Layers<'_>,
    slips: &[SlipGeo],
    mut pieces: Vec<(Vec<Sample>, Value)>,
) {
    // Track pieces: centre line (beds, sleepers, single-line view), rails, wires and third rail.
    let gaps: Vec<(u32, f64, f64)> = dz
        .switches
        .iter()
        .map(|s| (s.track, s.s0 - 4.0, s.s1 + 4.0))
        .collect();
    // Slip curves in diamond crossings, drawn as track.
    for sl in slips.iter().filter(|s| s.ok) {
        let (Some(t), Some(g)) = (dz.doc_track(sl.tracks[0]), dz.track(sl.tracks[0])) else {
            continue;
        };
        let m = dz.track_mode(t.id);
        let lvl = g.level_at(sl.s[0]).unwrap_or(t.level);
        for c in &sl.curves {
            pieces.push((
                crate::geom::with_headings(c),
                json!({"kind": "slip", "ref": t.id, "z": lvl.order(), "bed": if dz.embedded(t) {"embedded"} else {"ballast"},
                       "use": "running", "third": false, "third_side": 0.0, "overhead": dz.overhead(t),
                       "underground": lvl.underground(), "mode": m, "gauge": dz.params_for(m).gauge_m()}),
            ));
        }
    }
    for (pts, props) in &pieces {
        if pts.len() < 2 {
            continue;
        }
        let centre: Vec<P2> = pts.iter().map(|q| q.p).collect();
        let gauge = props["gauge"].as_f64().unwrap_or(1.435);
        ly.line("tracks", &centre, props.clone());
        let mut rp = props.clone();
        rp["kind"] = json!("rail");
        ly.offset_line("rails", pts, |_| gauge / 2.0, rp.clone());
        ly.offset_line("rails", pts, |_| -gauge / 2.0, rp);
        let underground = props["underground"].as_bool().unwrap_or(false);
        let z = props["z"].clone();
        let r = props["ref"].clone();
        if props["overhead"].as_bool().unwrap_or(false) {
            ly.line(
                "wires",
                &centre,
                json!({"kind": "contact_wire", "z": z, "ref": r, "underground": underground}),
            );
        }
        if props["third"].as_bool().unwrap_or(false) {
            let side = props["third_side"].as_f64().unwrap_or(1.0);
            let id = r.as_u64().unwrap_or(0) as u32;
            let mut run: Vec<P2> = Vec::new();
            let flush = |run: &mut Vec<P2>, ly: &mut Layers| {
                if run.len() >= 2 {
                    ly.line(
                        "wires",
                        run,
                        json!({"kind": "third_rail", "z": z, "ref": r}),
                    );
                }
                run.clear();
            };
            for q in pts {
                let in_gap = gaps
                    .iter()
                    .any(|(t, a, b)| *t == id && q.s > *a && q.s < *b)
                    || dz
                        .crossings
                        .iter()
                        .any(|c| c.kind == CrossingKind::Diamond && c.p.dist(q.p) < 9.0);
                if in_gap {
                    flush(&mut run, ly);
                } else {
                    run.push(q.offset(side * (gauge / 2.0 + THIRD_RAIL_OFFSET_M)));
                }
            }
            flush(&mut run, ly);
        }
    }
}

/// Purpose: draw the connection points a track can start or end at: the station ends and the
/// switch legs.
/// Inputs: the design and the layers drawn into.
/// Outputs: the connection points as the view lists them.
/// Side effects: adds a point for each to the `connections` layer.
pub(super) fn connections(dz: &Design, ly: &mut Layers<'_>) -> Vec<Value> {
    let net = &dz.network;
    // Connection points a track can start or end at.
    let mut used: Vec<Anchor> = Vec::new();
    for t in &net.tracks {
        used.push(t.start.clone());
        if let Some(e) = &t.end {
            used.push(e.clone());
        }
    }
    let mut connections = Vec::new();
    for st in &dz.stations {
        for c in &st.connections {
            let anchor = Anchor::Station {
                station: st.id,
                end: c.end,
                tracks: c.tracks.clone(),
            };
            connections.push((anchor, c.p, c.dir, c.tracks.len(), st.level));
        }
    }
    for sw in &dz.switches {
        for (leg, a) in sw.anchors.iter().enumerate() {
            let anchor = Anchor::Switch { switch: sw.id, leg };
            let n = if sw.kind == SwitchKind::DoubleJunction {
                2
            } else {
                1
            };
            connections.push((
                anchor,
                a.p,
                a.dir.unwrap_or_default(),
                n,
                a.level.unwrap_or(Level::Street),
            ));
        }
    }
    let mut conn_out = Vec::new();
    for (i, (anchor, at, dir, n, level)) in connections.iter().enumerate() {
        let is_used = used.contains(anchor);
        ly.point(
            "connections",
            *at,
            json!({"index": i, "tracks": n, "used": is_used, "z": level.order(), "pair": *n == 2}),
        );
        conn_out.push(json!({
            "index": i, "anchor": anchor, "lonlat": ly.ll(*at), "tracks": n, "used": is_used, "level": level,
            "mode": anchor_mode(dz, anchor),
            "bearing_deg": (90.0 - dir.heading().to_degrees()).rem_euclid(360.0),
        }));
    }
    conn_out
}

/// Purpose: draw the abandoned tracks (`abandoned`, the design's own or none when only the checks'
/// layers are made).
/// Inputs: the layers drawn into and the abandoned tracks.
/// Side effects: adds each one's centre line to the `abandoned` layer.
pub(super) fn abandoned(ly: &mut Layers<'_>, abandoned: &[(Track, TrackGeo)]) {
    // Abandoned tracks: their centre line only.
    for (_, g) in abandoned {
        if g.length >= 0.1 {
            ly.line(
                "abandoned",
                &g.centre.iter().map(|q| q.p).collect::<Vec<_>>(),
                json!({"kind": "track", "ref": g.id}),
            );
        }
    }
}

/// Purpose: the parts of a range of chainage outside the given ranges (where a line is built).
pub(super) fn built_parts(s0: f64, s1: f64, dropped: &[[f64; 2]]) -> Vec<[f64; 2]> {
    let mut out = vec![[s0, s1]];
    for d in dropped {
        out = out
            .into_iter()
            .flat_map(|[a, b]| {
                [[a, b.min(d[0])], [a.max(d[1]), b]]
                    .into_iter()
                    .filter(|r| r[1] - r[0] > 0.01)
            })
            .collect();
    }
    out
}
