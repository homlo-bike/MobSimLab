//! The stations on the map: each station's box or deck and its walls, with openings where tracks
//! leave, its platforms and their tapered tips, its label, its tracks and its corridor.

use super::Layers;
use crate::design::Design;
use crate::geom::{with_headings, P2};
use crate::model::{Anchor, Level};
use crate::station::StationGeo;
use serde_json::json;

/// Purpose: draw the stations (`stations`, the design's own or none when only the checks' layers
/// are made).
/// Inputs: the design, the layers drawn into and the stations to draw.
/// Side effects: adds each station's features to the layers, then the track pieces of its tracks
/// (broken third rails where `gaps` says).
pub(super) fn stations(
    dz: &Design,
    ly: &mut Layers<'_>,
    stations: &[StationGeo],
    gaps: &super::tracks::Gaps,
) {
    let net = &dz.network;
    let mut pieces: Vec<super::tracks::Piece> = Vec::new();
    for (st, doc) in stations.iter().zip(&net.stations) {
        let z = st.level.order();
        let sm = dz.station_mode(doc);
        let sp = dz.params_for(sm);
        // The box follows the station's curve: its right side, then its left side back.
        let right_side = st.offset_points(-st.half_w);
        let left_side = st.offset_points(st.half_w);
        let mut box_ring = right_side.clone();
        box_ring.extend(left_side.iter().rev());
        let kind = if st.level.underground() {
            "station_box"
        } else if st.level.elevated() {
            "deck"
        } else if st.level == Level::Cutting {
            "cutting"
        } else {
            "ballast"
        };
        ly.polygon(
            "structures",
            &box_ring,
            json!({"kind": kind, "z": z, "ref": st.id, "deep": st.level == Level::Underground2}),
        );
        if st.level != Level::Street {
            let wall = if st.level.underground() {
                "tunnel_wall"
            } else if st.level == Level::Cutting {
                "cutting_edge"
            } else {
                "deck_edge"
            };
            let props = json!({"kind": wall, "z": z, "ref": st.id, "deep": st.level == Level::Underground2});
            ly.line("edges", &right_side, props.clone());
            ly.line("edges", &left_side, props.clone());
            // End walls with openings where tracks leave.
            for end in [0u8, 1] {
                let a = st.end_a(end);
                let mut open: Vec<(f64, f64)> = Vec::new();
                for t in &net.tracks {
                    for anc in [Some(&t.start), t.end.as_ref()].into_iter().flatten() {
                        if let Anchor::Station {
                            station,
                            end: e,
                            tracks,
                        } = anc
                        {
                            if *station == st.id && *e == end {
                                let ns: Vec<f64> = tracks
                                    .iter()
                                    .filter(|i| **i < st.tracks.len())
                                    .map(|i| st.track_n(*i, a))
                                    .collect();
                                if let (Some(lo), Some(hi)) = (
                                    ns.iter().copied().reduce(f64::min),
                                    ns.iter().copied().reduce(f64::max),
                                ) {
                                    open.push((lo - 2.5, hi + 2.5));
                                }
                            }
                        }
                    }
                }
                open.sort_by(|x, y| x.0.total_cmp(&y.0));
                let mut n = -st.half_w;
                for (o0, o1) in open {
                    if o0 > n {
                        ly.line("edges", &[st.point(a, n), st.point(a, o0)], props.clone());
                    }
                    n = n.max(o1);
                }
                if n < st.half_w {
                    ly.line(
                        "edges",
                        &[st.point(a, n), st.point(a, st.half_w)],
                        props.clone(),
                    );
                }
            }
        }
        for j in 0..st.platforms.len() {
            ly.polygon(
                "platforms",
                &st.platform_ring(j),
                json!({"kind": "platform", "z": z, "ref": st.id, "name": doc.name}),
            );
            for left in [false, true] {
                ly.line(
                    "platforms",
                    &st.platform_edge_points(j, left),
                    json!({"kind": "platform_edge", "z": z, "ref": st.id}),
                );
            }
            // Tapered tips are too narrow to board from: drawn hatched, outside the usable length.
            for e in [0u8, 1] {
                let end = &st.ends[e as usize];
                if !end.taper || end.start >= st.platform_half {
                    continue;
                }
                let sg = if e == 1 { 1.0 } else { -1.0 };
                let xs = st.stations_between(sg * end.start, sg * st.platform_half);
                let wide: Vec<f64> = xs
                    .into_iter()
                    .filter(|a| {
                        let (n0, n1) = st.platform_edges(j, *a);
                        n1 - n0 >= 0.6
                    })
                    .collect();
                if wide.len() < 2 {
                    continue;
                }
                let mut tip: Vec<P2> = wide
                    .iter()
                    .map(|a| st.point(*a, st.platform_edges(j, *a).0))
                    .collect();
                tip.extend(
                    wide.iter()
                        .rev()
                        .map(|a| st.point(*a, st.platform_edges(j, *a).1)),
                );
                ly.polygon(
                    "platforms",
                    &tip,
                    json!({"kind": "platform_tip", "z": z, "ref": st.id}),
                );
            }
        }
        ly.point(
            "markers",
            st.point(0.0, st.half_w + 6.0),
            json!({"kind": "station_label", "z": z, "ref": st.id, "name": doc.name}),
        );
        let embedded = sm.street_running() && st.level == Level::Street;
        for (i, t) in st.tracks.iter().enumerate() {
            let pts = with_headings(&st.track_points(i));
            let third_side = if t.platform_left { -1.0 } else { 1.0 };
            pieces.push((
                pts,
                json!({"kind": "station", "ref": st.id, "index": i, "z": z, "bed": if embedded {"embedded"} else {"ballast"},
                       "use": "running", "third": sp.third_rail_default(), "third_side": third_side,
                       "overhead": !sp.third_rail_default() && sp.electrification != "none",
                       "underground": st.level.underground(), "mode": sm, "gauge": sp.gauge_m()}),
            ));
        }
        ly.line(
            "corridors",
            &st.offset_points(0.0),
            json!({"kind": "station", "z": z, "ref": st.id, "underground": st.level.underground()}),
        );
    }
    // The station tracks, after every station, as the tracks layer has always listed them.
    for (pts, props) in &pieces {
        super::tracks::draw_piece(ly, pts, props, gaps);
    }
}
