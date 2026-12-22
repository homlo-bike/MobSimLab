//! Track topology for railway operations (ADR-0032, ADR-0033): the built design as a graph of
//! physical track sections, nodes and the movements allowed through them, with switches,
//! platform edges, crossings as conflicts and depot groups. The JSON form is defined by
//! `contracts/rail-topology.schema.json`.
//!
//! Ids are derived from the document's ids, so they stay the same while the elements they
//! come from stay:
//!
//! - sections: `t{track}.{line}.{piece}` (a line of an alignment between switch points, line 0
//!   the left track of a double track), `s{station}.{track}` (a station track) and
//!   `w{switch}.{leg}` (a diverging leg of a switch);
//! - nodes: `w{switch}.{toe}` at switch points, else the first section end that meets there
//!   (`s{station}.{track}.a`, `t{track}.{line}.a`, …; `a` is the start, `b` the end);
//! - platform edges: `p{station}.{track}.l` or `.r`;
//! - crossings: the design's crossing id (`x{trackA}-{trackB}-{n}`);
//! - level crossings: `lc{track}-{osm way}-{n}` (street-level track crossing a street);
//! - depot groups: `d{lowest storage track id}`.

use crate::design::{CrossingKind, Design};
use crate::geom::{nearest, simplify, slice, with_headings, BBox, Sample, P2};
use crate::issue::Severity;
use crate::model::{Anchor, Level, Network, TrackUse};
use crate::params::RailMode;
use std::collections::{BTreeMap, HashMap};

mod types;

pub use types::{
    CrossingOut, CrossingTrack, DepotGroup, End, ExistingJoinOut, FoulingPoint, LevelCrossingOut,
    LevelCrossingStreet, Link, Node, PlatformEdge, Power, Range, Section, SignalOut, SlipEndOut,
    SlipOut, SlipRouteOut, Source, StreetRunningOut, SwitchOut, Topology,
};

#[cfg(test)]
mod tests;

/// Schema id of the export.
pub const SCHEMA: &str = "mobsimlab.rail-topology/1";
/// Section ends closer than this are one node, m.
const JOIN_M: f64 = 0.5;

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

struct Seg {
    id: String,
    source: Source,
    pts: Vec<Sample>,
    /// Length along `pts`, m (asked for with every signal placed; measured once).
    len: f64,
    ends: [String; 2],
    mode: RailMode,
    /// Track whose properties apply (switch legs: the parent track).
    track: Option<u32>,
    /// Chainage on that track's centre line where the segment starts and ends.
    span: Option<[f64; 2]>,
}

/// A signal of the effective plan on a section: section index, offset, governs towards the
/// `to` end, kind, export id and the speed it shows.
#[allow(clippy::type_complexity)]
type Placed = (
    usize,
    f64,
    bool,
    crate::signal::SignalKind,
    String,
    Option<f64>,
);

type NodeAt = (String, P2, Vec<(usize, usize)>);

fn rd(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

fn length(pts: &[Sample]) -> f64 {
    pts.windows(2).map(|w| w[0].p.dist(w[1].p)).sum()
}

/// Purpose: unit direction pointing out of a segment at one end, from the end to a point about
/// two metres inside.
fn outward(pts: &[Sample], at_start: bool) -> P2 {
    let n = pts.len();
    if n < 2 {
        return P2::new(0.0, 0.0);
    }
    let (e, it): (P2, Box<dyn Iterator<Item = &Sample>>) = if at_start {
        (pts[0].p, Box::new(pts.iter().skip(1)))
    } else {
        (pts[n - 1].p, Box::new(pts.iter().rev().skip(1)))
    };
    let mut last = e;
    for q in it {
        last = q.p;
        if q.p.dist(e) >= 2.0 {
            break;
        }
    }
    e.sub(last).unit()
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

/// How far a fouling point is searched along a route from a switch point, m.
const FOULING_SEARCH_M: f64 = 400.0;

/// Segments in square cells as wide as the distance asked about, so a point is compared with the
/// few segments around it instead of all near the stretch of route: the fouling search compared
/// every half metre of every route with every segment near it, most of a build of a large network
/// (Hijaz, 17 Dec).
#[derive(Default)]
struct SegmentCells {
    cell: f64,
    cells: std::collections::HashMap<
        (i64, i64),
        Vec<u32>,
        std::hash::BuildHasherDefault<crate::geom::CellHasher>,
    >,
}

impl SegmentCells {
    fn key(&self, x: f64, y: f64) -> (i64, i64) {
        (
            (x / self.cell).floor() as i64,
            (y / self.cell).floor() as i64,
        )
    }
    /// Purpose: put each segment in every cell its box touches; cells `within` metres wide.
    fn fill(&mut self, segs: &[[P2; 2]], within: f64) {
        self.cell = within.max(1.0);
        self.cells.clear();
        for (k, w) in segs.iter().enumerate() {
            let a = self.key(w[0].x.min(w[1].x), w[0].y.min(w[1].y));
            let b = self.key(w[0].x.max(w[1].x), w[0].y.max(w[1].y));
            for x in a.0..=b.0 {
                for y in a.1..=b.1 {
                    self.cells.entry((x, y)).or_default().push(k as u32);
                }
            }
        }
    }
    /// Purpose: the squared distance from `q` to the nearest segment, exact for any segment within
    /// `within` metres (one farther may be left out: the answer is then `within`² or more).
    fn nearest2(&self, segs: &[[P2; 2]], q: P2, within: f64) -> f64 {
        let a = self.key(q.x - within, q.y - within);
        let b = self.key(q.x + within, q.y + within);
        let mut best = f64::INFINITY;
        for x in a.0..=b.0 {
            for y in a.1..=b.1 {
                for &k in self.cells.get(&(x, y)).map_or(&[][..], Vec::as_slice) {
                    let w = segs[k as usize];
                    best = best.min(dist2_to_segment(q, w[0], w[1]));
                }
            }
        }
        best
    }
}

/// Purpose: squared distance from a point to the segment `a`–`b`.
/// The fouling search asks this every half metre along every route near a switch, so it compares
/// squared distances and takes one square root: `hypot` per segment is slow in WebAssembly, where
/// the Tables tab runs it (bug 21).
fn dist2_to_segment(q: P2, a: P2, b: P2) -> f64 {
    let ab = b.sub(a);
    let l2 = ab.dot(ab);
    let t = if l2 < 1e-12 {
        0.0
    } else {
        (q.sub(a).dot(ab) / l2).clamp(0.0, 1.0)
    };
    let d = q.sub(a.add(ab.mul(t)));
    d.dot(d)
}

/// Length of route the fouling search collects the other routes' nearby segments for at a time, m.
const FOULING_STRETCH_M: f64 = 200.0;
/// Segments of a route per bounding box in [`block_boxes`].
const BLOCK_SEGMENTS: usize = 64;

/// Purpose: bounding boxes of a polyline's segments, [`BLOCK_SEGMENTS`] at a time, so the
/// segments near a place are found without looking at every one.
fn block_boxes(pts: &[P2]) -> Vec<BBox> {
    let segments = pts.len().saturating_sub(1);
    (0..segments)
        .step_by(BLOCK_SEGMENTS)
        .map(|i| BBox::of(pts[i..=(i + BLOCK_SEGMENTS).min(segments)].iter().copied()))
        .collect()
}

/// Purpose: add to `out` every segment of a polyline that can be within `within` metres of a
/// point in `reach` (those whose own box is that near; no nearer segment is left out).
/// Inputs: the polyline, its [`block_boxes`], the box of the points asked about.
fn segments_near(pts: &[P2], blocks: &[BBox], reach: &BBox, within: f64, out: &mut Vec<[P2; 2]>) {
    for (k, b) in blocks.iter().enumerate() {
        if !b.overlaps(reach, within) {
            continue;
        }
        let i0 = k * BLOCK_SEGMENTS;
        for w in pts[i0..=(i0 + BLOCK_SEGMENTS).min(pts.len() - 1)].windows(2) {
            if BBox::of([w[0], w[1]]).overlaps(reach, within) {
                out.push([w[0], w[1]]);
            }
        }
    }
}

/// A section on a walked route: (segment, distance where the route enters it, walked from the
/// segment's `to` end, length).
type Piece = (usize, f64, bool, f64);

/// A route walked from a node: its points and the sections it passes.
struct Walk {
    pts: Vec<P2>,
    pieces: Vec<Piece>,
}

/// Purpose: walk away from a node into section end `start` and on through joins (nodes with
/// two ends that a train passes), up to `max` metres.
fn walk(
    segs: &[Seg],
    start: (usize, usize),
    next_at: &BTreeMap<(usize, usize), (usize, usize)>,
    max: f64,
) -> Walk {
    let (mut pts, mut pieces): (Vec<P2>, Vec<Piece>) = (vec![], vec![]);
    let (mut cur, mut acc) = (start, 0.0);
    loop {
        let s = &segs[cur.0];
        let mut p: Vec<P2> = s.pts.iter().map(|q| q.p).collect();
        let rev = cur.1 == 1;
        if rev {
            p.reverse();
        }
        let l = s.len;
        pieces.push((cur.0, acc, rev, l));
        if pts.is_empty() {
            pts = p;
        } else {
            pts.extend(p.into_iter().skip(1));
        }
        acc += l;
        let far = (cur.0, 1 - cur.1);
        match next_at.get(&far) {
            Some(n) if acc < max && !pieces.iter().any(|x| x.0 == n.0) => cur = *n,
            _ => break,
        }
    }
    Walk { pts, pieces }
}

/// Purpose: the topology of a built design (pure).
pub fn topology(dz: &Design) -> Topology {
    let net = &dz.network;
    let mut segs: Vec<Seg> = Vec::new();

    // Station tracks.
    for (st, doc) in dz.stations.iter().zip(&net.stations) {
        let mode = dz.station_mode(doc);
        for i in 0..st.tracks.len() {
            let pts = with_headings(&st.track_points(i));
            segs.push(Seg {
                id: format!("s{}.{i}", st.id),
                source: Source {
                    kind: "station",
                    id: st.id,
                    index: i,
                    chainage_m: None,
                },
                len: length(&pts),
                pts,
                ends: [format!("s{}.{i}.a", st.id), format!("s{}.{i}.b", st.id)],
                mode,
                track: None,
                span: None,
            });
        }
    }
    // Alignment lines, cut at the switch points on them.
    for g in &dz.tracks {
        let mode = dz.track_mode(g.id);
        for (li, line) in g.lines.iter().enumerate() {
            let mut cuts: Vec<(f64, String)> = vec![
                (0.0, format!("t{}.{li}.a", g.id)),
                (g.length, format!("t{}.{li}.b", g.id)),
            ];
            for sw in dz.switches.iter().filter(|s| s.track == g.id) {
                for (k, toe) in sw.toes.iter().enumerate() {
                    if let Some(n) = nearest(line, *toe).filter(|n| n.d < JOIN_M) {
                        cuts.push((n.s, format!("w{}.{k}", sw.id)));
                    }
                }
                // A merge's legs leave the lines where they start to bend.
                if sw.kind == crate::model::SwitchKind::Merge {
                    for (k, path) in sw.paths.iter().enumerate() {
                        let Some(q) = path.first() else { continue };
                        if let Some(n) = nearest(line, q.p).filter(|n| n.d < JOIN_M) {
                            cuts.push((n.s, format!("w{}.m{k}", sw.id)));
                        }
                    }
                }
            }
            cuts.sort_by(|a, b| a.0.total_cmp(&b.0));
            cuts.dedup_by(|b, a| (b.0 - a.0).abs() < 0.05);
            for (k, w) in cuts.windows(2).enumerate() {
                // The right line is not built along a single-track stretch (B091), and neither
                // line over a merge.
                let inside = |d: &[f64; 2]| w[0].0 >= d[0] - 0.5 && w[1].0 <= d[1] + 0.5;
                if (li == 1 && g.dropped.iter().any(inside)) || g.merged.iter().any(inside) {
                    continue;
                }
                let pts = slice(line, w[0].0, w[1].0);
                if pts.len() < 2 {
                    continue;
                }
                segs.push(Seg {
                    id: format!("t{}.{li}.{k}", g.id),
                    source: Source {
                        kind: "track",
                        id: g.id,
                        index: li,
                        chainage_m: Some([rd(w[0].0), rd(w[1].0)]),
                    },
                    len: length(&pts),
                    pts,
                    ends: [w[0].1.clone(), w[1].1.clone()],
                    mode,
                    track: Some(g.id),
                    span: Some([w[0].0, w[1].0]),
                });
            }
        }
    }
    // Switch legs.
    for sw in &dz.switches {
        let mode = dz.track_mode(sw.track);
        for (k, path) in sw.paths.iter().enumerate() {
            segs.push(Seg {
                id: format!("w{}.{k}", sw.id),
                source: Source {
                    kind: "switch",
                    id: sw.id,
                    index: k,
                    chainage_m: None,
                },
                len: length(path),
                pts: path.clone(),
                // A merge's legs end at its one switch point, which names the node there.
                ends: [
                    format!("w{}.p{k}.a", sw.id),
                    if sw.kind == crate::model::SwitchKind::Merge {
                        format!("w{}.0", sw.id)
                    } else {
                        format!("w{}.p{k}.b", sw.id)
                    },
                ],
                mode,
                track: Some(sw.track),
                span: None,
            });
        }
    }

    // Nodes: section ends that meet. Switch points name their node first.
    let mut ends: Vec<(usize, usize, P2, &String)> = Vec::new();
    for (i, s) in segs.iter().enumerate() {
        ends.push((i, 0, s.pts[0].p, &s.ends[0]));
        ends.push((i, 1, s.pts[s.pts.len() - 1].p, &s.ends[1]));
    }
    let rank = |l: &str| match l.as_bytes()[0] {
        b'w' if !l.contains(".p") => 0,
        b's' => 1,
        b't' => 2,
        _ => 3,
    };
    ends.sort_by(|a, b| rank(a.3).cmp(&rank(b.3)).then(a.3.cmp(b.3)));
    // (id, position, section ends: (segment, 0 start / 1 end))
    let mut nodes: Vec<NodeAt> = Vec::new();
    for (i, e, p, label) in ends {
        match nodes.iter_mut().find(|n| n.1.dist(p) < JOIN_M) {
            Some(n) => n.2.push((i, e)),
            None => nodes.push((label.clone(), p, vec![(i, e)])),
        }
    }
    let mut node_of: BTreeMap<(usize, usize), String> = BTreeMap::new();
    for n in &nodes {
        for k in &n.2 {
            node_of.insert(*k, n.0.clone());
        }
    }

    // Movements: two ends at a node pass into each other when they leave it in roughly opposite
    // directions (so a train cannot run from one leg of a switch into the other).
    let end_name = |e: usize| if e == 0 { "from" } else { "to" };
    let mut links = Vec::new();
    let mut adj: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for n in &nodes {
        for x in 0..n.2.len() {
            for y in x + 1..n.2.len() {
                let (a, b) = (n.2[x], n.2[y]);
                let (da, db) = (
                    outward(&segs[a.0].pts, a.1 == 0),
                    outward(&segs[b.0].pts, b.1 == 0),
                );
                if da.dot(db) < -0.5 {
                    links.push(Link {
                        node: n.0.clone(),
                        a: End {
                            section: segs[a.0].id.clone(),
                            end: end_name(a.1),
                        },
                        b: End {
                            section: segs[b.0].id.clone(),
                            end: end_name(b.1),
                        },
                    });
                    adj.entry(a.0).or_default().push(b.0);
                    adj.entry(b.0).or_default().push(a.0);
                }
            }
        }
    }
    let node_out: Vec<Node> = nodes
        .iter()
        .map(|n| Node {
            id: n.0.clone(),
            kind: match n.2.len() {
                1 => "end",
                2 => "join",
                _ => "switch",
            },
            switch: n
                .0
                .strip_prefix('w')
                .and_then(|r| r.split('.').next())
                .and_then(|v| v.parse().ok())
                .filter(|_| n.2.len() > 2),
            x: rd(n.1.x),
            y: rd(n.1.y),
        })
        .collect();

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
                let k = len / (span[1] - span[0]).max(1e-9);
                let sc = |v: Vec<Range<f64>>| {
                    v.into_iter()
                        .map(|r| Range {
                            from_m: rd(r.from_m * k),
                            to_m: rd(r.to_m * k),
                            value: r.value,
                        })
                        .collect::<Vec<_>>()
                };
                let lv = ranges(span, &zl)
                    .into_iter()
                    .map(|r| Range {
                        from_m: rd(r.from_m * k),
                        to_m: rd(r.to_m * k),
                        value: r.value,
                    })
                    .collect();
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

    // Joins a train runs straight through: the other end at a node with exactly two ends.
    let mut next_at: BTreeMap<(usize, usize), (usize, usize)> = BTreeMap::new();
    for n in nodes.iter().filter(|n| n.2.len() == 2) {
        let (a, b) = (n.2[0], n.2[1]);
        if adj.get(&a.0).is_some_and(|v| v.contains(&b.0)) {
            next_at.insert(a, b);
            next_at.insert(b, a);
        }
    }
    // Fouling points: along each section leaving a switch point, the last place within the
    // clearance marker distance of the switch point's other routes.
    let fouling_of = |sw: &crate::switch::SwitchGeo| -> Vec<FoulingPoint> {
        let cm = dz.track_params(sw.track).clearance_marker_m;
        let prefix = format!("w{}.", sw.id);
        let mut out = Vec::new();
        for n in nodes
            .iter()
            .filter(|n| n.2.len() > 2 && n.0.starts_with(&prefix) && !n.0.contains(".p"))
        {
            let walks: Vec<Walk> =
                n.2.iter()
                    .map(|e| walk(&segs, *e, &next_at, FOULING_SEARCH_M))
                    .collect();
            // Routes a train passes from one into the other are the same track, not a
            // conflict: the approach to a switch point fouls neither of its legs.
            let dirs: Vec<P2> =
                n.2.iter()
                    .map(|e| outward(&segs[e.0].pts, e.1 == 0))
                    .collect();
            let through: Vec<Vec<bool>> = dirs
                .iter()
                .map(|a| dirs.iter().map(|b| a.dot(*b) < -0.5).collect())
                .collect();
            let blocks: Vec<Vec<BBox>> = walks.iter().map(|o| block_boxes(&o.pts)).collect();
            for (i, w) in walks.iter().enumerate() {
                let (mut d, mut last, step) = (0.0, 0.0, 0.5);
                let line = with_headings(&w.pts);
                let total = length(&line);
                // The other routes' segments that can be within the clearance marker distance of
                // the next stretch of this route: a route is checked every half metre along its
                // whole length, and one through a long section against every point of the others
                // took seconds on a national network (Syria test).
                let mut close: Vec<[P2; 2]> = Vec::new();
                let mut cells = SegmentCells::default();
                let mut close_to = f64::NEG_INFINITY;
                while d <= total {
                    if d > close_to {
                        close_to = d + FOULING_STRETCH_M;
                        let reach = BBox::of(
                            crate::geom::slice(&line, d, close_to + step)
                                .iter()
                                .map(|q| q.p),
                        );
                        close.clear();
                        for (j, o) in walks.iter().enumerate() {
                            if j != i && !through[i][j] {
                                segments_near(&o.pts, &blocks[j], &reach, cm, &mut close);
                            }
                        }
                        cells.fill(&close, cm);
                    }
                    // Only the segments in the cells around the point can be within the distance.
                    if !close.is_empty() {
                        let q = crate::geom::at_s(&line, d).p;
                        let near = cells.nearest2(&close, q, cm).sqrt();
                        if near < cm - 1e-6 {
                            last = d;
                        }
                    }
                    d += step;
                }
                let at = w
                    .pieces
                    .iter()
                    .rev()
                    .find(|p| p.1 <= last + 1e-9)
                    .copied()
                    .unwrap_or(w.pieces[0]);
                let local = (last - at.1).min(at.3);
                out.push(FoulingPoint {
                    node: n.0.clone(),
                    section: segs[n.2[i].0].id.clone(),
                    distance_m: rd(last),
                    at_section: segs[at.0].id.clone(),
                    at_offset_m: rd(if at.2 { at.3 - local } else { local }),
                });
            }
        }
        out
    };

    // Line sections of a track over a chainage range.
    let over = |track: u32, a: f64, b: f64| -> Vec<String> {
        segs.iter()
            .filter(|s| s.source.kind == "track" && s.source.id == track)
            .filter(|s| s.span.is_some_and(|sp| sp[0] < b && sp[1] > a))
            .map(|s| s.id.clone())
            .collect()
    };

    let switches: Vec<SwitchOut> = dz
        .switches
        .iter()
        .map(|sw| {
            let legs: Vec<String> = (0..sw.paths.len())
                .map(|k| format!("w{}.{k}", sw.id))
                .collect();
            let mut conflict = legs.clone();
            conflict.extend(over(sw.track, sw.s0, sw.s1));
            SwitchOut {
                id: sw.id,
                kind: sw.kind,
                element: sw.element.clone(),
                label: sw.label.clone(),
                track: sw.track,
                chainage_m: [rd(sw.s0), rd(sw.s1)],
                nodes: node_out
                    .iter()
                    .filter(|n| n.switch == Some(sw.id))
                    .map(|n| n.id.clone())
                    .collect(),
                legs,
                conflict_sections: conflict,
                diverging_speed_kmh: sw.turnout.diverging_kmh,
                radius_m: rd(sw.turnout.radius),
                crossing_ratio_n: sw.turnout.n,
                fouling_points: fouling_of(sw),
            }
        })
        .collect();

    // Crossings: fouling points where the other alignment's nearest track comes within the
    // clearance marker distance (the larger of the two systems').
    let crossings: Vec<CrossingOut> = dz
        .crossings
        .iter()
        .filter_map(|c| {
            let (ga, gb) = (dz.track(c.tracks[0])?, dz.track(c.tracks[1])?);
            let sa = nearest(&ga.centre, c.p)?.s;
            let sb = nearest(&gb.centre, c.p)?.s;
            let cm = dz
                .track_params(ga.id)
                .clearance_marker_m
                .max(dz.track_params(gb.id).clearance_marker_m);
            let (sin, cos) = (c.angle.sin().max(0.05), c.angle.cos().abs());
            let (ea, eb) = (ga.spacing_at(sa), gb.spacing_at(sb));
            let foul = |own: f64, other: f64| rd((cm + other / 2.0) / sin + own / 2.0 * cos / sin);
            let (fa, fb) = (foul(ea, eb), foul(eb, ea));
            let conflict = c.kind == CrossingKind::Diamond;
            let side = |g: &crate::alignment::TrackGeo, s: f64, f: f64| CrossingTrack {
                track: g.id,
                chainage_m: rd(s),
                fouling_before_m: rd(f.min(s)),
                fouling_after_m: rd(f.min(g.length - s)),
                sections: if conflict {
                    over(g.id, s - f, s + f)
                } else {
                    vec![]
                },
            };
            Some(CrossingOut {
                id: c.id.clone(),
                kind: match c.kind {
                    CrossingKind::Diamond => "diamond",
                    CrossingKind::GradeSeparated => "grade_separated",
                    CrossingKind::Clash => "clash",
                },
                conflict,
                modes: c.modes,
                angle_deg: rd(c.angle.to_degrees()),
                x: rd(c.p.x),
                y: rd(c.p.y),
                tracks: [side(ga, sa, fa), side(gb, sb, fb)],
                slip: dz
                    .slips
                    .iter()
                    .find(|s| s.crossing == c.id && s.ok)
                    .map(|s| {
                        let end = |e: &crate::slip::SlipEnd| {
                            let at = if e.track == s.tracks[0] {
                                s.s[0]
                            } else {
                                s.s[1]
                            };
                            let (a, b) = if e.ahead {
                                (at, at + s.half_length_m)
                            } else {
                                (at - s.half_length_m, at)
                            };
                            SlipEndOut {
                                track: e.track,
                                side: if e.ahead { "ahead" } else { "behind" },
                                sections: over(e.track, a, b),
                            }
                        };
                        SlipOut {
                            element: s.element.clone(),
                            kind: s.kind,
                            half_length_m: rd(s.half_length_m),
                            diverging_speed_kmh: s.diverging_speed_kmh,
                            routes: s
                                .routes
                                .iter()
                                .map(|(f, t)| SlipRouteOut {
                                    from: end(f),
                                    to: end(t),
                                })
                                .collect(),
                        }
                    }),
            })
        })
        .collect();

    let level_crossings: Vec<LevelCrossingOut> = dz
        .level_crossings
        .iter()
        .map(|x| LevelCrossingOut {
            id: x.id.clone(),
            protection: x.protection,
            standard: x.standard,
            special_measures: x.special_measures.clone(),
            mode: x.mode,
            angle_deg: rd(x.angle.to_degrees()),
            x: rd(x.p.x),
            y: rd(x.p.y),
            lonlat: {
                let [lon, lat] = dz.proj.to_lonlat(x.p);
                [(lon * 1e7).round() / 1e7, (lat * 1e7).round() / 1e7]
            },
            track: x.track,
            chainage_m: rd(x.s),
            rail_zone_m: rd(x.rail_zone_m),
            sections: over(x.track, x.s - x.rail_zone_m, x.s + x.rail_zone_m),
            line_speed_kmh: rd(x.line_speed_kmh),
            warning_time_s: x.warning_time_s,
            approach_m: rd(x.approach_m),
            road_closure: crate::street::RoadClosure {
                train_length_m: rd(x.road_closure.train_length_m),
                reopen_s: rd(x.road_closure.reopen_s),
                closure_s: rd(x.road_closure.closure_s),
                assumed_trains_per_hour_peak: rd(x.road_closure.assumed_trains_per_hour_peak),
                assumed_trains_per_hour_off_peak: rd(x
                    .road_closure
                    .assumed_trains_per_hour_off_peak),
            },
            street: LevelCrossingStreet {
                way: x.way,
                name: x.street.clone(),
                class: x.class.clone(),
                offset_m: rd(x.street_offset_m),
                width_m: rd(x.street_width_m),
                keep_clear_m: rd(x.keep_clear_m),
                bus: x.bus,
                trolley_wire: x.trolley_wire,
                path: x.path,
            },
        })
        .collect();

    let street_running: Vec<StreetRunningOut> = dz
        .street_running
        .iter()
        .map(|r| StreetRunningOut {
            id: r.id.clone(),
            track: r.track,
            from_m: rd(r.from_m),
            to_m: rd(r.to_m),
            sections: over(r.track, r.from_m, r.to_m),
            running: r.running,
            speed_limit_kmh: rd(r.speed_limit_kmh),
            street: crate::street_running::RunningStreet {
                width_m: rd(r.street.width_m),
                ..r.street.clone()
            },
            stops: r.stops.clone(),
            separated: r.separated,
            source: r.source,
            traffic_delay_share: r.traffic_delay_share,
        })
        .collect();

    let existing_joins: Vec<ExistingJoinOut> = dz
        .joins
        .iter()
        .map(|j| {
            let at = dz.track(j.track).and_then(|g| {
                let q = if j.end == 0 {
                    g.centre.first()
                } else {
                    g.centre.last()
                }?;
                Some((
                    q.p,
                    g.spacing_at(q.s) * f64::from(g.ntracks.max(1)) / 2.0 + 1.0,
                ))
            });
            ExistingJoinOut {
                track: j.track,
                end: j.end,
                nodes: node_out
                    .iter()
                    .filter(|n| {
                        n.kind == "end" && at.is_some_and(|(p, r)| P2::new(n.x, n.y).dist(p) <= r)
                    })
                    .map(|n| n.id.clone())
                    .collect(),
                way: j.way,
                name: j.name.clone(),
                railway: j.kind.clone(),
                continues: j.continues,
            }
        })
        .collect();

    // Depot groups: storage sections joined by movements.
    let storage: Vec<bool> = sections.iter().map(|s| s.usage == "storage").collect();
    let mut seen = vec![false; segs.len()];
    let mut depot_groups = Vec::new();
    for i in 0..segs.len() {
        if !storage[i] || seen[i] {
            continue;
        }
        let (mut stack, mut members) = (vec![i], vec![]);
        seen[i] = true;
        while let Some(x) = stack.pop() {
            members.push(x);
            for &y in adj.get(&x).into_iter().flatten() {
                if storage[y] && !seen[y] {
                    seen[y] = true;
                    stack.push(y);
                }
            }
        }
        let mut tracks: Vec<u32> = members.iter().filter_map(|m| segs[*m].track).collect();
        tracks.sort_unstable();
        tracks.dedup();
        let mut ids: Vec<String> = members.iter().map(|m| segs[*m].id.clone()).collect();
        ids.sort();
        let yard = dz
            .network
            .yards
            .iter()
            .find(|y| y.tracks.iter().any(|t| tracks.contains(t)));
        depot_groups.push(DepotGroup {
            id: format!("d{}", tracks.first().copied().unwrap_or(0)),
            kind: if yard.is_some() {
                "rail_yard"
            } else {
                "siding"
            },
            yard: yard.map(|y| y.id),
            name: yard.map(|y| y.name.clone()),
            charging: yard.map(|y| y.charging),
            cleaning: yard.map(|y| y.cleaning),
            tracks,
            sections: ids,
            length_m: rd(members.iter().map(|m| sections[*m].length_m).sum()),
        });
    }

    // Signals: the generated plan, with the planner's signals and removals on top.
    let gen = generate_signals(
        dz,
        &segs,
        &sections,
        &nodes,
        &node_of,
        &switches,
        &crossings,
        &level_crossings,
        &platforms,
    );
    let planner: Vec<&crate::signal::Signal> = net.signals.iter().flatten().collect();
    let replaced = |d: &crate::signal::Signal| {
        planner
            .iter()
            .any(|p| crate::signal::same_signal(&p.at, p.facing, &d.at, d.facing))
    };
    let removed = |d: &crate::signal::Signal| {
        net.signals_removed
            .iter()
            .any(|k| crate::signal::same_signal(&k.at, k.facing, &d.at, d.facing))
    };
    let signals_generated = planner.is_empty() && net.signals_removed.is_empty();
    let mut placed: Vec<Placed> = Vec::new();
    let mut plan: Vec<crate::signal::PlanSignal> = Vec::new();
    for (n, (g, doc)) in gen.signals.iter().enumerate() {
        if doc.as_ref().is_some_and(|d| replaced(d) || removed(d)) {
            continue;
        }
        placed.push((g.seg, g.x, g.to, g.kind, format!("g{n}"), g.speed_kmh));
        if let Some(d) = doc {
            plan.push(crate::signal::PlanSignal {
                signal: d.clone(),
                auto: true,
            });
        }
    }
    for sg in &planner {
        plan.push(crate::signal::PlanSignal {
            signal: (*sg).clone(),
            auto: false,
        });
        if let Some((seg, x)) = to_section(dz, &segs, &sg.at) {
            placed.push((
                seg,
                x,
                sg.facing > 0,
                sg.kind,
                format!("sg{}", sg.id),
                sg.speed_kmh,
            ));
        }
    }
    placed.sort_by(|a, b| {
        segs[a.0]
            .id
            .cmp(&segs[b.0].id)
            .then(a.1.total_cmp(&b.1))
            .then(b.2.cmp(&a.2))
    });
    let signal_issues = assess_signals(dz, &segs, &sections, &gen, &planner, &placed, &removed);
    let generated: Vec<crate::signal::Signal> =
        gen.signals.iter().filter_map(|(_, d)| d.clone()).collect();
    let signals = placed
        .iter()
        .map(|(seg, x, to, kind, id, speed_kmh)| {
            let (seg, x, to, kind, id, speed_kmh) = (*seg, *x, *to, *kind, id.clone(), *speed_kmh);
            let p = dz.params_for(segs[seg].mode);
            let kmh = sections[seg]
                .speed_kmh
                .iter()
                .find(|r| x >= r.from_m - 1e-6 && x <= r.to_m + 1e-6)
                .map_or(p.design_speed_kmh, |r| r.value);
            SignalOut {
                id,
                section: segs[seg].id.clone(),
                chainage_m: rd(x),
                facing: if to { "to" } else { "from" },
                kind,
                overlap_m: if matches!(
                    kind,
                    crate::signal::SignalKind::Main
                        | crate::signal::SignalKind::Block
                        | crate::signal::SignalKind::Shunting
                ) {
                    crate::signal::overlap_m(p, kmh)
                } else {
                    None
                },
                lineside: !(kind == crate::signal::SignalKind::Block
                    && crate::signal::system_of(p) == crate::signal::System::Cab),
                speed_kmh,
            }
        })
        .collect();

    let errors: Vec<String> = dz
        .issues
        .iter()
        .filter(|i| i.severity == Severity::Error)
        .map(|i| i.text.clone())
        .collect();
    Topology {
        schema: SCHEMA,
        origin: net.origin,
        mode: dz.mode,
        modes: dz.modes.keys().copied().collect(),
        valid: errors.is_empty(),
        errors,
        nodes: node_out,
        sections,
        links,
        switches,
        platform_edges: platforms,
        crossings,
        level_crossings,
        depot_groups,
        street_running,
        existing_joins,
        signals,
        signals_generated,
        generated,
        plan,
        signal_issues,
    }
}

/// Purpose: assess the planner's changes to the generated signal plan (ADR-0033 decision 15).
///
/// - A generated signal the planner removed, with nothing in its place: a warning saying what
///   is then unprotected (a switch or crossing, a platform end) or how long the block grows.
/// - A signal of the planner's: an error inside a switch, crossing or level crossing area; a
///   warning when a train stopped at it reaches back into one, when a main signal protecting an
///   area became another kind, or when the next signal is closer than the braking distance;
///   otherwise a note on what it adds (shorter blocks, so trains can follow closer).
///
/// Output: the issues, at the signals they are about.
fn assess_signals(
    dz: &Design,
    segs: &[Seg],
    sections: &[Section],
    gen: &Generated,
    planner: &[&crate::signal::Signal],
    placed: &[Placed],
    removed: &dyn Fn(&crate::signal::Signal) -> bool,
) -> Vec<crate::issue::Issue> {
    use crate::issue::{fmt_m, msg, Issue};
    use crate::signal::{braking_m, same_signal, system_of, SignalKind, System};
    let mut out = Vec::new();
    let at = |a: &crate::signal::SignalAt| crate::signal::locate(dz, a).map(|x| x.0);
    let speed = |seg: usize, x: f64| {
        sections[seg]
            .speed_kmh
            .iter()
            .find(|r| x >= r.from_m - 1e-6 && x <= r.to_m + 1e-6)
            .map_or(dz.params_for(segs[seg].mode).design_speed_kmh, |r| r.value)
    };
    // The next signal of the plan for the same direction on the section, ahead or behind.
    let next = |seg: usize, x: f64, to: bool, ahead: bool| -> Option<f64> {
        let d = placed
            .iter()
            .filter(|p| {
                p.0 == seg && p.2 == to && matches!(p.3, SignalKind::Main | SignalKind::Block)
            })
            .map(|p| if to == ahead { p.1 - x } else { x - p.1 })
            .filter(|d| *d > 0.5)
            .fold(f64::INFINITY, f64::min);
        d.is_finite().then_some(d)
    };
    let replaced = |d: &crate::signal::Signal| {
        planner
            .iter()
            .any(|p| same_signal(&p.at, p.facing, &d.at, d.facing))
    };

    // Removed generated signals.
    for (g, doc) in &gen.signals {
        let Some(d) = doc else { continue };
        if !removed(d) || replaced(d) {
            continue;
        }
        let text = match &g.purpose {
            Area::Switch(_) | Area::Crossing(_) | Area::LevelCrossing(_) => {
                msg!("rail.signal.removed_area", area = g.purpose.label())
            }
            Area::Platform => msg!("rail.signal.removed_starter"),
            Area::StorageExit => msg!("rail.signal.removed_storage_exit"),
            Area::Block => {
                let p = dz.params_for(segs[g.seg].mode);
                let behind = next(g.seg, g.x, g.to, false)
                    .unwrap_or(g.x.min(sections[g.seg].length_m - g.x));
                let ahead = next(g.seg, g.x, g.to, true).unwrap_or(0.0);
                msg!(
                    "rail.signal.removed_block",
                    block = fmt_m(behind + ahead),
                    enough = fmt_m(crate::signal::block_length_m(p, speed(g.seg, g.x))),
                    speed = format!("{} km/h", speed(g.seg, g.x).round())
                )
            }
            Area::Distant => msg!("rail.signal.removed_distant"),
            Area::Speed => msg!(
                "rail.signal.removed_speed",
                speed = format!("{} km/h", g.speed_kmh.unwrap_or(0.0).round())
            ),
        };
        out.push(Issue::warning(text, at(&d.at), d.id));
    }

    // The planner's signals.
    for sg in planner {
        let name = if sg.name.is_empty() {
            sg.id.to_string()
        } else {
            sg.name.clone()
        };
        let Some((seg, x)) = to_section(dz, segs, &sg.at) else {
            continue;
        };
        let to = sg.facing > 0;
        let here = at(&sg.at);
        let p = dz.params_for(segs[seg].mode);
        let sys = system_of(p);
        let matched = gen.signals.iter().find(|(_, d)| {
            d.as_ref()
                .is_some_and(|d| same_signal(&sg.at, sg.facing, &d.at, d.facing))
        });
        if let Some(a) = gen.areas[seg]
            .iter()
            .find(|(a, b, _)| x > a + 0.5 && x < b - 0.5)
        {
            out.push(Issue::error(
                msg!(
                    "rail.signal.inside_area",
                    signal = name.clone(),
                    area = a.2.label()
                ),
                here,
                sg.id,
            ));
            continue;
        }
        let train = dz.train_length_for(segs[seg].mode);
        let (lo, hi) = if to {
            (x - train, x - 0.5)
        } else {
            (x + 0.5, x + train)
        };
        if let Some(a) = gen.areas[seg].iter().find(|(a, b, _)| *a < hi && *b > lo) {
            out.push(Issue::warning(
                msg!(
                    "rail.signal.train_reaches_back",
                    train = fmt_m(train),
                    signal = name.clone(),
                    area = a.2.label()
                ),
                here,
                sg.id,
            ));
            continue;
        }
        if let Some((g, _)) = matched {
            if matches!(g.purpose, Area::Switch(_) | Area::Crossing(_))
                && g.kind == SignalKind::Main
                && matches!(sg.kind, SignalKind::Block | SignalKind::Distant)
            {
                out.push(Issue::warning(
                    msg!(
                        "rail.signal.not_main",
                        signal = name.clone(),
                        area = g.purpose.label()
                    ),
                    here,
                    sg.id,
                ));
            }
            continue;
        }
        // A signal of the planner's own, on plain line.
        if sys == System::LineOfSight {
            out.push(Issue::info(
                msg!("rail.signal.line_of_sight", signal = name.clone()),
                here,
                Some(sg.id),
            ));
            continue;
        }
        if !matches!(sg.kind, SignalKind::Main | SignalKind::Block) {
            continue;
        }
        let kmh = speed(seg, x);
        let brake = braking_m(p, kmh);
        let ahead = next(seg, x, to, true);
        let behind = next(seg, x, to, false);
        if let Some(d) = ahead.filter(|d| *d < brake) {
            out.push(Issue::warning(
                msg!(
                    "rail.signal.next_too_close",
                    distance = fmt_m(d),
                    signal = name.clone(),
                    braking = fmt_m(brake),
                    speed = format!("{} km/h", kmh.round())
                ),
                here,
                sg.id,
            ));
        } else if let Some(d) = behind.filter(|d| *d < brake) {
            out.push(Issue::warning(
                msg!(
                    "rail.signal.previous_too_close",
                    signal = name.clone(),
                    distance = fmt_m(d),
                    braking = fmt_m(brake),
                    speed = format!("{} km/h", kmh.round())
                ),
                here,
                sg.id,
            ));
        } else {
            out.push(Issue::info(
                match (behind, ahead) {
                    (Some(b), Some(a)) => msg!(
                        "rail.signal.splits_line_blocks",
                        signal = name.clone(),
                        behind = fmt_m(b),
                        ahead = fmt_m(a)
                    ),
                    _ => msg!("rail.signal.splits_line", signal = name.clone()),
                },
                here,
                Some(sg.id),
            ));
        }
    }
    out
}

/// Purpose: the line speed at a distance along a section, km/h (None outside its ranges).
fn speed_at(s: &Section, x: f64) -> Option<f64> {
    s.speed_kmh
        .iter()
        .find(|r| x >= r.from_m - 1e-6 && x <= r.to_m + 1e-6)
        .map(|r| r.value)
}

/// A generated signal on a section.
struct SecSignal {
    seg: usize,
    x: f64,
    /// Governs trains moving from the section's `from` end towards its `to` end.
    to: bool,
    kind: crate::signal::SignalKind,
    /// What it is there for.
    purpose: Area,
    /// Speed shown by a speed signal, km/h.
    speed_kmh: Option<f64>,
}

/// What a generated signal protects, and what a stretch of section is kept clear for.
#[derive(Debug, Clone, PartialEq)]
enum Area {
    /// A switch's area up to its fouling points (document id).
    Switch(u32),
    /// A same-level crossing of two tracks (export id).
    Crossing(String),
    /// A level crossing with a street (export id).
    LevelCrossing(String),
    /// The end of a platform track (starter signal).
    Platform,
    /// The exit of a storage track joined straight to a running track.
    StorageExit,
    /// Plain line (block signal).
    Block,
    /// Announcing a main signal at braking distance (distant signal).
    Distant,
    /// A drop in line speed (speed signal, or its announcement).
    Speed,
}

impl Area {
    /// Purpose: the area in a sentence ("switch 5", "the crossing x3-7-0").
    fn label(&self) -> engine_msg::Msg {
        use engine_msg::msg;
        match self {
            Area::Switch(id) => msg!("rail.area.switch", id = id.to_string()),
            Area::Crossing(id) => msg!("rail.area.crossing", id = id.to_string()),
            Area::LevelCrossing(id) => msg!("rail.area.level_crossing", id = id.to_string()),
            Area::Platform => msg!("rail.area.platform"),
            Area::StorageExit => msg!("rail.area.storage_exit"),
            Area::Block => msg!("rail.area.block"),
            Area::Distant => msg!("rail.area.distant"),
            Area::Speed => msg!("rail.area.speed"),
        }
    }
}

/// The generated plan: on sections, in document form, and the areas no train may stand in.
struct Generated {
    /// Each generated signal on its section, with the same signal in document form (None when
    /// it has no document position).
    signals: Vec<(SecSignal, Option<crate::signal::Signal>)>,
    /// Per section: switch, crossing and level crossing areas `(from, to, what)`.
    areas: Vec<Vec<(f64, f64, Area)>>,
}

/// Purpose: scale from centre-line chainage to distance along a track section.
fn section_scale(s: &Seg) -> Option<(f64, f64)> {
    let span = s.span?;
    Some((span[0], s.len / (span[1] - span[0]).max(1e-9)))
}

/// Purpose: a document signal's section and offset from the section's `from` end.
fn to_section(dz: &Design, segs: &[Seg], at: &crate::signal::SignalAt) -> Option<(usize, f64)> {
    use crate::signal::SignalAt;
    match *at {
        SignalAt::Track { track, line, s } => segs.iter().enumerate().find_map(|(i, g)| {
            let span = g.span?;
            (g.source.kind == "track"
                && g.source.id == track
                && g.source.index == line
                && s >= span[0] - 1e-6
                && s <= span[1] + 1e-6)
                .then(|| {
                    let (s0, k) = section_scale(g).unwrap_or((span[0], 1.0));
                    (i, (s - s0) * k)
                })
        }),
        SignalAt::Station { station, track, x } => {
            let st = dz.station(station)?;
            let i = segs
                .iter()
                .position(|g| g.id == format!("s{station}.{track}"))?;
            Some((i, st.track_s(track, x)))
        }
        SignalAt::Leg { switch, leg, x } => {
            let i = segs
                .iter()
                .position(|g| g.id == format!("w{switch}.{leg}"))?;
            Some((i, x))
        }
    }
}

/// Purpose: a section position in document form.
fn to_anchor(dz: &Design, g: &Seg, x: f64) -> Option<crate::signal::SignalAt> {
    use crate::signal::SignalAt;
    match g.source.kind {
        "track" => {
            let (s0, k) = section_scale(g)?;
            Some(SignalAt::Track {
                track: g.source.id,
                line: g.source.index,
                s: s0 + x / k,
            })
        }
        "station" => {
            let st = dz.station(g.source.id)?;
            Some(SignalAt::Station {
                station: g.source.id,
                track: g.source.index,
                x: st.track_a(g.source.index, x),
            })
        }
        _ => Some(SignalAt::Leg {
            switch: g.source.id,
            leg: g.source.index,
            x,
        }),
    }
}

/// Purpose: whether a train standing `rest_m` beyond one end of a section, on the sections joined
/// to it there, would stand in a switch, crossing or level crossing area.
/// Inputs: the segments, nodes, node of each section end, the areas and lengths per section, the
/// section end (section, 0 start / 1 end), the length beyond it, m, and how many sections deep to
/// look. Output: true when it would.
#[allow(clippy::too_many_arguments)]
fn fouls_behind(
    segs: &[Seg],
    nodes: &[NodeAt],
    node_of: &BTreeMap<(usize, usize), String>,
    areas: &[Vec<(f64, f64, Area)>],
    len: &[f64],
    (seg, end): (usize, usize),
    rest_m: f64,
    depth: u32,
) -> bool {
    let Some(id) = node_of.get(&(seg, end)) else {
        return false;
    };
    let Some(n) = nodes.iter().find(|n| &n.0 == id) else {
        return false;
    };
    let out = outward(&segs[seg].pts, end == 0);
    n.2.iter()
        .filter(|&&(si, e)| (si, e) != (seg, end))
        // Only the sections a train passes into from this one (as for the links).
        .filter(|&&(si, e)| outward(&segs[si].pts, e == 0).dot(out) < -0.5)
        .any(|&(si, e)| {
            let (lo, hi) = if e == 0 {
                (0.0, rest_m)
            } else {
                (len[si] - rest_m, len[si])
            };
            areas[si]
                .iter()
                .any(|(a, b, _)| *a < hi - 0.5 && *b > lo + 0.5)
                || (rest_m > len[si] + 0.5
                    && depth > 0
                    && fouls_behind(
                        segs,
                        nodes,
                        node_of,
                        areas,
                        len,
                        (si, 1 - e),
                        rest_m - len[si],
                        depth - 1,
                    ))
        })
}

/// Purpose: generate the signal plan (ADR-0030 point 7) on the sections, and the same plan in
/// document form. Rules (see [`crate::signal`]):
///
/// - main signals facing every switch area: `signal_before_switch_m` in front of a switch point,
///   at the fouling point on a leg; facing every same-level crossing at its fouling points;
///   none where it would stand inside another area, or where a train waiting at it would not
///   fit before the area behind it, on its section or the ones behind (the two areas are then
///   protected as one);
/// - starter signals at the ends of platform tracks that continue (not for driving on sight);
/// - block signals on plain running line, both directions, no further apart than the block
///   length (braking distance + sighting + overlap), avoiding switch areas, crossings and level
///   crossings (not for driving on sight).
#[allow(clippy::too_many_arguments)]
fn generate_signals(
    dz: &Design,
    segs: &[Seg],
    sections: &[Section],
    nodes: &[NodeAt],
    node_of: &BTreeMap<(usize, usize), String>,
    switches: &[SwitchOut],
    crossings: &[CrossingOut],
    level_crossings: &[LevelCrossingOut],
    platforms: &[PlatformEdge],
) -> Generated {
    use crate::signal::{block_length_m, system_of, SignalKind, System};
    let idx: BTreeMap<&str, usize> = segs
        .iter()
        .enumerate()
        .map(|(i, s)| (s.id.as_str(), i))
        .collect();
    let len: Vec<f64> = sections.iter().map(|s| s.length_m).collect();
    let storage = |i: usize| sections[i].usage == "storage";
    let params = |i: usize| dz.params_for(segs[i].mode);
    let mut areas: Vec<Vec<(f64, f64, Area)>> = vec![vec![]; segs.len()];
    let mut cands: Vec<SecSignal> = Vec::new();
    let main_kind = |i: usize| {
        if storage(i) {
            SignalKind::Shunting
        } else {
            SignalKind::Main
        }
    };

    // Switch areas, from the fouling points.
    for sw in switches {
        for f in &sw.fouling_points {
            let (Some(&si), Some(&ai)) =
                (idx.get(f.section.as_str()), idx.get(f.at_section.as_str()))
            else {
                continue;
            };
            let Some(n) = nodes.iter().find(|n| n.0 == f.node) else {
                continue;
            };
            let Some(&(_, e)) = n.2.iter().find(|x| x.0 == si) else {
                continue;
            };
            if si == ai {
                let d = f.distance_m.min(len[si]);
                let (x, to, (a0, a1)) = if e == 0 {
                    let x = if d == 0.0 {
                        params(si).signal_before_switch_m.min(len[si])
                    } else {
                        d
                    };
                    (x, false, (0.0, d))
                } else {
                    let x = if d == 0.0 {
                        (len[si] - params(si).signal_before_switch_m).max(0.0)
                    } else {
                        len[si] - d
                    };
                    (x, true, (len[si] - d, len[si]))
                };
                areas[si].push((a0, a1, Area::Switch(sw.id)));
                cands.push(SecSignal {
                    seg: si,
                    x,
                    to,
                    kind: main_kind(si),
                    purpose: Area::Switch(sw.id),
                    speed_kmh: None,
                });
            } else {
                areas[si].push((0.0, len[si], Area::Switch(sw.id)));
                let far = &node_of[&(si, 1 - e)];
                let entered_from = node_of.get(&(ai, 0)) == Some(far);
                let o = f.at_offset_m;
                if entered_from {
                    areas[ai].push((0.0, o, Area::Switch(sw.id)));
                    cands.push(SecSignal {
                        seg: ai,
                        x: o,
                        to: false,
                        kind: main_kind(ai),
                        purpose: Area::Switch(sw.id),
                        speed_kmh: None,
                    });
                } else {
                    areas[ai].push((o, len[ai], Area::Switch(sw.id)));
                    cands.push(SecSignal {
                        seg: ai,
                        x: o,
                        to: true,
                        kind: main_kind(ai),
                        purpose: Area::Switch(sw.id),
                        speed_kmh: None,
                    });
                }
            }
        }
    }
    // Same-level crossings of two alignments, at their fouling points.
    for c in crossings.iter().filter(|c| c.conflict) {
        for tr in &c.tracks {
            for sid in &tr.sections {
                let Some(&i) = idx.get(sid.as_str()) else {
                    continue;
                };
                let Some((s0, k)) = section_scale(&segs[i]) else {
                    continue;
                };
                let a = (tr.chainage_m - tr.fouling_before_m - s0) * k;
                let b = (tr.chainage_m + tr.fouling_after_m - s0) * k;
                areas[i].push((a.max(0.0), b.min(len[i]), Area::Crossing(c.id.clone())));
                if a >= 0.0 {
                    cands.push(SecSignal {
                        seg: i,
                        x: a,
                        to: true,
                        kind: main_kind(i),
                        purpose: Area::Crossing(c.id.clone()),
                        speed_kmh: None,
                    });
                }
                if b <= len[i] {
                    cands.push(SecSignal {
                        seg: i,
                        x: b,
                        to: false,
                        kind: main_kind(i),
                        purpose: Area::Crossing(c.id.clone()),
                        speed_kmh: None,
                    });
                }
            }
        }
    }
    // Level crossings: no train stands on them.
    for lc in level_crossings {
        for sid in &lc.sections {
            let Some(&i) = idx.get(sid.as_str()) else {
                continue;
            };
            let Some((s0, k)) = section_scale(&segs[i]) else {
                continue;
            };
            let (a, b) = (
                (lc.chainage_m - lc.rail_zone_m - s0) * k,
                (lc.chainage_m + lc.rail_zone_m - s0) * k,
            );
            areas[i].push((
                a.max(0.0),
                b.min(len[i]),
                Area::LevelCrossing(lc.id.clone()),
            ));
        }
    }
    let inside = |i: usize, x: f64, areas: &Vec<Vec<(f64, f64, Area)>>| {
        areas[i].iter().any(|(a, b, _)| x > a + 0.5 && x < b - 0.5)
    };
    let mut out: Vec<SecSignal> = Vec::new();
    // The signals of each section and direction, by their place in `out`: looking through all of them for
    // each new one took most of a large railway's build (Syria, 17 Dec).
    let mut by: HashMap<(usize, bool), Vec<usize>> = HashMap::new();
    let push =
        |out: &mut Vec<SecSignal>, by: &mut HashMap<(usize, bool), Vec<usize>>, sig: SecSignal| {
            let here = by.entry((sig.seg, sig.to)).or_default();
            if !here.iter().any(|&k| (out[k].x - sig.x).abs() < 1.0) {
                here.push(out.len());
                out.push(sig);
            }
        };
    // The legs of a double junction or scissors crossover cross the other track inside the
    // switch: the whole leg is one switch area for train detection, so a signal part-way along
    // it would split that area and the layout could not be used (Damascus test, bug 8). A
    // signal for trains coming off the leg's far end goes to that end, where the leg meets the
    // track beyond (so trains leaving a depot through the junction still get a route); one for
    // trains entering the leg from the switch is left out, the signals in front of the switch
    // protect it.
    let leg_of_junction = |seg: usize| {
        let g = &segs[seg];
        g.source.kind == "switch"
            && dz.switch(g.source.id).is_some_and(|w| {
                matches!(
                    w.kind,
                    crate::model::SwitchKind::DoubleJunction | crate::model::SwitchKind::Scissors
                )
            })
    };
    let mut moved: Vec<SecSignal> = Vec::new();
    for mut c in cands {
        if leg_of_junction(c.seg) && c.x > 0.5 && c.x < len[c.seg] - 0.5 {
            if c.to {
                continue;
            }
            // On the plain section beyond the leg's far end, at the end that meets the leg, so
            // a train standing there (for example on a depot's storage track) starts its route
            // at it; on the leg's end when nothing plain follows.
            let beyond = node_of.get(&(c.seg, 1)).and_then(|id| {
                nodes.iter().find(|n| &n.0 == id).and_then(|n| {
                    n.2.iter()
                        .find(|&&(si, _)| si != c.seg && segs[si].source.kind != "switch")
                        .copied()
                })
            });
            match beyond {
                Some((si, e)) => {
                    c.seg = si;
                    c.to = e == 1;
                    c.x = if e == 1 { len[si] } else { 0.0 };
                    c.kind = main_kind(si);
                }
                None => c.x = len[c.seg],
            }
        }
        moved.push(c);
    }
    for c in moved {
        if inside(c.seg, c.x, &areas) {
            continue;
        }
        // The train waits behind the signal: it must fit before the area behind it.
        let train = dz.train_length_for(segs[c.seg].mode);
        let (lo, hi) = if c.to {
            (c.x - train, c.x - 0.5)
        } else {
            (c.x + 0.5, c.x + train)
        };
        if areas[c.seg].iter().any(|(a, b, _)| *a < hi && *b > lo) {
            continue;
        }
        // Where the section is shorter than the train, the rest of it stands on the sections
        // behind: not in a switch area there either. Signal g27 of the Damascus drawing stood on a
        // 2 m piece between the two halves of scissors crossover w173, and a tram held at it stood
        // on the crossover's first half, which the next train's route needed (deadlock).
        let spill = if c.to {
            train - c.x
        } else {
            c.x + train - len[c.seg]
        };
        let back = usize::from(!c.to);
        if spill > 0.5 && fouls_behind(segs, nodes, node_of, &areas, &len, (c.seg, back), spill, 4)
        {
            continue;
        }
        push(&mut out, &mut by, c);
    }
    // Starters at the ends of platform tracks that continue.
    let mut seen = std::collections::BTreeSet::new();
    for pe in platforms {
        let Some(&i) = idx.get(pe.section.as_str()) else {
            continue;
        };
        if !seen.insert(i) || system_of(params(i)) == System::LineOfSight {
            continue;
        }
        for e in [0usize, 1] {
            let continues = nodes
                .iter()
                .find(|n| n.0 == node_of[&(i, e)])
                .is_some_and(|n| n.2.len() > 1);
            if continues {
                push(
                    &mut out,
                    &mut by,
                    SecSignal {
                        seg: i,
                        x: if e == 1 { len[i] } else { 0.0 },
                        to: e == 1,
                        kind: SignalKind::Main,
                        purpose: Area::Platform,
                        speed_kmh: None,
                    },
                );
            }
        }
    }
    // Exits of storage tracks joined straight to a running track (a siding beyond a terminal
    // station's end, with no switch): the signals in front of a switch do not cover them, so a
    // train put away there would have no signal to leave by (Damascus test, bug 15). On any
    // signalling system, trams included, since a route starts only at a signal.
    for i in (0..segs.len()).filter(|&i| storage(i)) {
        for e in [0usize, 1] {
            let Some(n) = node_of
                .get(&(i, e))
                .and_then(|id| nodes.iter().find(|n| &n.0 == id))
            else {
                continue;
            };
            let others: Vec<usize> = n.2.iter().map(|x| x.0).filter(|&s| s != i).collect();
            let plain_join = !others.is_empty()
                && others
                    .iter()
                    .all(|&s| !storage(s) && segs[s].source.kind != "switch");
            let to = e == 1;
            let x = if to { len[i] } else { 0.0 };
            if !plain_join || inside(i, x, &areas) || by.contains_key(&(i, to)) {
                continue;
            }
            push(
                &mut out,
                &mut by,
                SecSignal {
                    seg: i,
                    x,
                    to,
                    kind: SignalKind::Shunting,
                    purpose: Area::StorageExit,
                    speed_kmh: None,
                },
            );
        }
    }
    // Block signals on plain running line.
    for i in 0..segs.len() {
        let p = params(i);
        if segs[i].source.kind != "track" || storage(i) || system_of(p) == System::LineOfSight {
            continue;
        }
        let vmax = sections[i]
            .speed_kmh
            .iter()
            .map(|r| r.value)
            .fold(0.0, f64::max)
            .max(1.0);
        let block = block_length_m(p, vmax);
        for to in [true, false] {
            let mut cuts: Vec<f64> = vec![0.0, len[i]];
            cuts.extend(by.get(&(i, to)).into_iter().flatten().map(|&k| out[k].x));
            for (a, b, _) in &areas[i] {
                cuts.push(*a);
                cuts.push(*b);
            }
            cuts.retain(|x| *x >= 0.0 && *x <= len[i]);
            cuts.sort_by(f64::total_cmp);
            for w in cuts.windows(2) {
                let gap = w[1] - w[0];
                if inside(i, (w[0] + w[1]) / 2.0, &areas) {
                    continue;
                }
                let n = (gap / block).ceil() as usize;
                for k in 1..n {
                    let x = w[0] + gap * k as f64 / n as f64;
                    if !inside(i, x, &areas) {
                        push(
                            &mut out,
                            &mut by,
                            SecSignal {
                                seg: i,
                                x,
                                to,
                                kind: SignalKind::Block,
                                purpose: Area::Block,
                                speed_kmh: None,
                            },
                        );
                    }
                }
            }
        }
    }
    // Distant signals: a main signal with no main or block signal of its direction within a
    // block length behind it on its section is announced at braking distance plus sighting
    // distance (lineside fixed block only; under cab signalling the cab announces it).
    let mut distant = Vec::new();
    for o in out.iter().filter(|o| o.kind == SignalKind::Main) {
        let p = params(o.seg);
        if storage(o.seg) || system_of(p) != System::FixedBlock {
            continue;
        }
        let kmh = speed_at(&sections[o.seg], o.x).unwrap_or(p.design_speed_kmh);
        let back = |x: f64| if o.to { o.x - x } else { x - o.x };
        let block = block_length_m(p, kmh);
        let announced = by
            .get(&(o.seg, o.to))
            .into_iter()
            .flatten()
            .map(|&k| &out[k])
            .any(|q| {
                matches!(q.kind, SignalKind::Main | SignalKind::Block)
                    && back(q.x) > 0.5
                    && back(q.x) <= block
            });
        let d = crate::signal::braking_m(p, kmh) + p.sighting_m;
        let x = if o.to { o.x - d } else { o.x + d };
        if announced || x < 0.0 || x > len[o.seg] || inside(o.seg, x, &areas) {
            continue;
        }
        distant.push(SecSignal {
            seg: o.seg,
            x,
            to: o.to,
            kind: SignalKind::Distant,
            purpose: Area::Distant,
            speed_kmh: None,
        });
    }
    for d in distant {
        push(&mut out, &mut by, d);
    }
    // Speed signals where the line speed drops along a section, and their announcement at
    // braking distance from the higher speed to the lower (lineside fixed block only).
    for i in 0..segs.len() {
        let p = params(i);
        if segs[i].source.kind != "track" || storage(i) || system_of(p) != System::FixedBlock {
            continue;
        }
        let r = &sections[i].speed_kmh;
        for w in r.windows(2) {
            let (v1, v2) = (w[0].value, w[1].value);
            if (v1 - v2).abs() < 1.0 {
                continue;
            }
            // Trains moving to the `to` end slow down at the start of w[1]; trains moving the
            // other way at the end of w[0].
            let (to, x, high, low) = if v2 < v1 {
                (true, w[1].from_m, v1, v2)
            } else {
                (false, w[0].to_m, v2, v1)
            };
            let b = p.service_braking_ms2.max(0.1);
            let d = ((high / 3.6).powi(2) - (low / 3.6).powi(2)) / (2.0 * b) + p.sighting_m;
            push(
                &mut out,
                &mut by,
                SecSignal {
                    seg: i,
                    x,
                    to,
                    kind: SignalKind::Speed,
                    purpose: Area::Speed,
                    speed_kmh: Some(low),
                },
            );
            let xw = if to { x - d } else { x + d };
            if (0.0..=len[i]).contains(&xw) {
                push(
                    &mut out,
                    &mut by,
                    SecSignal {
                        seg: i,
                        x: xw,
                        to,
                        kind: SignalKind::SpeedWarning,
                        purpose: Area::Speed,
                        speed_kmh: Some(low),
                    },
                );
            }
        }
    }
    out.sort_by(|a, b| {
        segs[a.seg]
            .id
            .cmp(&segs[b.seg].id)
            .then(a.x.total_cmp(&b.x))
            .then(b.to.cmp(&a.to))
    });
    let mut id = crate::signal::next_id(&dz.network);
    let signals = out
        .into_iter()
        .map(|o| {
            // Leg and line sections run with their source's direction; station tracks too.
            let doc = to_anchor(dz, &segs[o.seg], o.x).map(|at| {
                let sig = crate::signal::Signal {
                    id,
                    at,
                    facing: if o.to { 1 } else { -1 },
                    kind: o.kind,
                    name: String::new(),
                    speed_kmh: o.speed_kmh,
                };
                id += 1;
                sig
            });
            (o, doc)
        })
        .collect();
    Generated { signals, areas }
}
