//! The sections in export form, with their properties along them, and the platform edges.

use super::{rd, PlatformEdge, Power, Range, Section, Seg};
use crate::design::Design;
use crate::geom::simplify;
use crate::model::{Anchor, Level, Network, TrackUse};
use std::collections::BTreeMap;

/// Purpose: which way trains run on a section in normal working ([`Section::running`]).
/// Inputs: the section and the document track it is a line of (none for station tracks and
/// switch legs). Output: `up`, `down` or `both`.
fn running_of(s: &Seg, doc: Option<&crate::model::Track>, net: &Network) -> &'static str {
    use crate::model::Direction;
    let Some(t) = doc.filter(|t| s.source.kind == "track" && t.usage == TrackUse::Running) else {
        return "both";
    };
    let li = s.source.index;
    // A double track from a station that merges into one track at its other end: trains that turn
    // back at the station leave on the track they came in on, so both tracks are run both ways.
    if t.tracks == 2 {
        let from_station = |end: u8| {
            let a = if end == 0 {
                Some(&t.start)
            } else {
                t.end.as_ref()
            };
            matches!(a, Some(Anchor::Station { .. }))
        };
        if (0..2u8)
            .any(|end| from_station(end) && crate::design::merge_at(net, t.id, 1 - end).is_some())
        {
            return "both";
        }
    }
    // A single-track stretch of a double track is run both ways (B091).
    if t.tracks == 2
        && s.span.is_some_and(|[a, b]| {
            t.single
                .iter()
                .any(|x| a >= x[0].min(x[1]) - 0.5 && b <= x[0].max(x[1]) + 0.5)
        })
    {
        return "both";
    }
    let d = match t.directions.get(li) {
        Some(d) => *d,
        // Right-hand running: the right line (1) runs along the drawing, the left (0) against it.
        None if t.tracks == 2 && li == 1 => Direction::Forward,
        None if t.tracks == 2 => Direction::Back,
        None => Direction::Both,
    };
    // Track sections run from the lower chainage to the higher.
    match d {
        Direction::Forward => "up",
        Direction::Back => "down",
        Direction::Both => "both",
    }
}

/// Purpose: values that change along a track, cut to a segment's chainage span, as ranges from
/// the segment's start.
fn ranges<T: Clone + PartialEq>(span: [f64; 2], items: &[(f64, f64, T)]) -> Vec<Range<T>> {
    let (s0, s1) = (span[0], span[1]);
    let mut out: Vec<Range<T>> = Vec::new();
    for (a, b, v) in items {
        let (a, b) = (a.max(s0), b.min(s1));
        if b - a < 1e-6 {
            continue;
        }
        if let Some(l) = out.last_mut() {
            if l.value == *v && (l.to_m - (a - s0)).abs() < 0.01 {
                l.to_m = rd(b - s0);
                continue;
            }
        }
        out.push(Range {
            from_m: rd(a - s0),
            to_m: rd(b - s0),
            value: v.clone(),
        });
    }
    out
}

/// Purpose: scale from centre-line chainage to distance along a track section.
pub(super) fn section_scale(s: &Seg) -> Option<(f64, f64)> {
    let span = s.span?;
    Some((span[0], s.len / (span[1] - span[0]).max(1e-9)))
}

/// Purpose: ranges along a track's centre line as distances along a section, scaled by `k`.
fn scaled<T>(v: Vec<Range<T>>, k: f64) -> Vec<Range<T>> {
    v.into_iter()
        .map(|r| Range {
            from_m: rd(r.from_m * k),
            to_m: rd(r.to_m * k),
            value: r.value,
        })
        .collect()
}

/// Purpose: the platform edges of the stations.
pub(super) fn platform_edges(dz: &Design) -> Vec<PlatformEdge> {
    let net = &dz.network;
    // Platform edges.
    let mut platforms = Vec::new();
    for (st, doc) in dz.stations.iter().zip(&net.stations) {
        let p = dz.params_for(dz.station_mode(doc));
        for (i, t) in st.tracks.iter().enumerate() {
            for (on, side) in [(t.platform_left, "left"), (t.platform_right, "right")] {
                if on {
                    // Trains stop along the usable part; tapered tips are too narrow to board from.
                    let (a0, a1) = st.usable_span();
                    platforms.push(PlatformEdge {
                        id: format!("p{}.{i}.{}", st.id, &side[..1]),
                        station: st.id,
                        station_name: doc.name.clone(),
                        track: i,
                        side,
                        section: format!("s{}.{i}", st.id),
                        from_m: rd(st.track_s(i, a0)),
                        to_m: rd(st.track_s(i, a1)),
                        length_m: rd(st.track_s(i, a1) - st.track_s(i, a0)),
                        height_mm: p.platform_height_mm,
                        mode: dz.station_mode(doc),
                    });
                }
            }
        }
    }
    platforms
}

/// Purpose: the sections in export form, with their properties along them.
/// Inputs: the segments, the node of each segment end and the platform edges.
pub(super) fn sections(
    dz: &Design,
    segs: &[Seg],
    node_of: &BTreeMap<(usize, usize), String>,
    platforms: &[PlatformEdge],
) -> Vec<Section> {
    let net = &dz.network;
    // Sections with their properties.
    let mut sections = Vec::new();
    for (i, s) in segs.iter().enumerate() {
        let p = dz.params_for(s.mode);
        let doc = s.track.and_then(|t| dz.doc_track(t));
        let g = s.track.and_then(|t| dz.track(t));
        let len = s.len;
        let station = match s.source.kind {
            "station" => dz.stations.iter().find(|st| st.id == s.source.id),
            _ => None,
        };
        let sw = match s.source.kind {
            "switch" => dz.switch(s.source.id),
            _ => None,
        };
        let usage = if doc.is_some_and(|t| t.usage == TrackUse::Storage) {
            "storage"
        } else {
            "running"
        };
        let (overhead, third) = match (doc, station) {
            (Some(t), _) => (dz.overhead(t), dz.third_rail(t)),
            _ => (
                !p.third_rail_default() && p.electrification != "none",
                p.third_rail_default(),
            ),
        };
        let power = Power {
            kind: if third {
                "third_rail"
            } else if overhead {
                "overhead"
            } else {
                "none"
            },
            system: (third || overhead).then(|| p.electrification.clone()),
        };
        let name =
            |l: Option<Level>| l.map_or("ramp".to_string(), |l| format!("{l:?}").to_lowercase());
        let level_name = |l: Level| {
            serde_json::to_value(l)
                .ok()
                .and_then(|v| v.as_str().map(String::from))
                .unwrap_or_else(|| name(Some(l)))
        };
        let (levels, speed, gradient, radius, delay) = match (s.span, g) {
            (Some(span), Some(g)) => {
                let zl: Vec<(f64, f64, String)> = g
                    .zones
                    .iter()
                    .map(|z| (z.s0, z.s1, z.level.map_or("ramp".into(), level_name)))
                    .collect();
                let sp: Vec<(f64, f64, f64)> = dz.speeds.get(&g.id).map_or(vec![], |sp| {
                    sp.s.windows(2)
                        .zip(&sp.limit)
                        .map(|(w, l)| (w[0], w[1], rd(*l)))
                        .collect()
                });
                // From the vertical profile when there is terrain, else the ramps at their
                // gradient.
                let gr: Vec<(f64, f64, f64)> = match dz.heights.tracks.get(&g.id) {
                    Some(prof) => crate::terrain::gradient_ranges(prof),
                    None => g
                        .ramps
                        .iter()
                        .map(|r| {
                            let up = r.to.order() > r.from.order();
                            let v = (r.gradient_permille * 10.0).round() / 10.0;
                            (r.s0, r.s1, if up { v } else { -v })
                        })
                        .collect(),
                };
                let rr: Vec<(f64, f64, f64)> = g
                    .curves
                    .iter()
                    .map(|c| (c.s0, c.s1, rd(c.radius)))
                    .collect();
                let mut dl: Vec<(f64, f64, f64)> = dz
                    .street_running
                    .iter()
                    .filter(|r| r.track == g.id && r.traffic_delay_share > 0.0)
                    .map(|r| (r.from_m, r.to_m, rd(r.traffic_delay_share)))
                    .collect();
                dl.sort_by(|a, b| a.0.total_cmp(&b.0));
                // Chainage ranges are the centre line's; scale them to this line's length.
                let (_, k) = section_scale(s).unwrap_or((span[0], 1.0));
                let sc = |v: Vec<Range<f64>>| scaled(v, k);
                let lv = scaled(ranges(span, &zl), k);
                (
                    lv,
                    sc(ranges(span, &sp)),
                    sc(ranges(span, &gr)),
                    sc(ranges(span, &rr)),
                    sc(ranges(span, &dl)),
                )
            }
            _ => {
                let lvl = station.map(|st| st.level).or_else(|| {
                    let (sw, g) = (sw?, g?);
                    g.level_at((sw.s0 + sw.s1) / 2.0)
                });
                let lv = vec![Range {
                    from_m: 0.0,
                    to_m: rd(len),
                    value: lvl.map_or("ramp".into(), level_name),
                }];
                let v = sw.map_or(p.design_speed_kmh, |w| {
                    w.turnout.diverging_kmh.min(p.design_speed_kmh)
                });
                let r = sw.map_or(vec![], |w| {
                    vec![Range {
                        from_m: 0.0,
                        to_m: rd(len),
                        value: rd(w.turnout.radius),
                    }]
                });
                let sp = vec![Range {
                    from_m: 0.0,
                    to_m: rd(len),
                    value: rd(v),
                }];
                (lv, sp, vec![], r, vec![])
            }
        };
        sections.push(Section {
            id: s.id.clone(),
            source: s.source.clone(),
            from: node_of[&(i, 0)].clone(),
            to: node_of[&(i, 1)].clone(),
            length_m: rd(len),
            mode: s.mode,
            gauge_mm: p.gauge_mm,
            usage,
            storage_role: doc
                .filter(|t| t.usage == TrackUse::Storage)
                .and_then(|t| t.storage_role),
            running: running_of(s, doc, net),
            power,
            train_protection: p.signalling_system.clone(),
            levels,
            speed_kmh: speed,
            gradient_permille: gradient,
            radius_m: radius,
            traffic_delay_share: delay,
            platform_edges: platforms
                .iter()
                .filter(|e| e.section == s.id)
                .map(|e| e.id.clone())
                .collect(),
            geometry: simplify(&s.pts.iter().map(|q| q.p).collect::<Vec<_>>(), 0.02)
                .iter()
                .map(|q| [rd(q.x), rd(q.y)])
                .collect(),
        });
    }
    sections
}
