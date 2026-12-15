//! Taking over existing railways from OpenStreetMap as project tracks.
//!
//! OSM holds a railway as many ways, each a dense polyline, split wherever a mapper split it and
//! one way per track of a double track. The project holds a railway as tracks between ends, each
//! with corner points and a curve radius at each, single or double. This module turns the one
//! into the other:
//!
//! - **Lines.** Ways are cut where they meet other ways (junctions, switches) and chained end to
//!   end where exactly two meet and they are the same kind of railway, so a line runs from
//!   junction to junction. A line with any point inside the project area is kept whole (decided
//!   9 Dec: whole lines that start inside).
//! - **Double track.** Two lines side by side (centres 2.5 to 6.5 m apart along at least 80 % of
//!   both) become one double track on the line between them.
//! - **Curves.** Each line is fitted with straights and circular curves: the stretches where it
//!   turns become one corner point each, at the meeting of the straights on either side, with the
//!   radius that gives the curve's length. The largest distance from the OSM line to the fitted
//!   one is reported, so the planner sees how well it fits.
//! - **What is guessed.** Gauge, power, speed and the number of tracks are taken from OSM where
//!   tagged and otherwise left to the mode; each line says which were guessed.
//!
//! - **Levels.** Bridges, tunnels and cuttings give the line its levels
//!   ([`crate::existing::level_stretches`]): a corner point marks where each ramp begins and
//!   ends, and every corner point carries its level. Structures shorter than `MIN_STRUCTURE_M`
//!   (a culvert, a road over the line) stay at street level.
//!
//! Stations and switches are added from the lines by [`crate::takeover_plan`]: with
//! [`Filter::through`] set, lines run on through junctions so that the ways leaving them become
//! branches off a switch.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use serde::Serialize;

use crate::existing::{level_stretches, ExistingRail, LevelStretch};
use crate::geom::{BBox, P2};
use crate::model::Level;
use crate::osm_changes::{neighbours, way_marks, NodeIndex};
use crate::params::{defaults, RailMode};
use crate::proj::LocalTm;

/// Spacing of the samples the fit and the pairing work on, m.
const STEP_M: f64 = 10.0;
/// Turning slower than this (rad/m, a radius of 8 km) counts as straight.
const STRAIGHT_K: f64 = 1.0 / 8_000.0;
/// A curve turning through less than this (rad) is left as a straight.
const MIN_DEFLECTION: f64 = 0.004;
/// Track centres of a double track, m: least and most.
const PAIR_MIN_M: f64 = 2.5;
const PAIR_MAX_M: f64 = 6.5;
/// Share of each line's length that must run beside the other for a double track.
const PAIR_SHARE: f64 = 0.8;
/// Turns the same way with less straight than this between them are one curve, m.
const MERGE_M: f64 = 200.0;
/// A fitted curve further than this from the OSM line is split in two, m.
const SPLIT_OFF_M: f64 = 3.0;
/// Piece ends at different OSM nodes this close together meet, m.
const SAME_SPOT_M: f64 = 0.5;
/// Lines shorter than this are left out (stubs at the edge of the data), m.
const MIN_LINE_M: f64 = 5.0;
/// Bridges, tunnels and cuttings shorter than this stay at street level, m.
const MIN_STRUCTURE_M: f64 = 50.0;
/// A level mark this near a curve's tangent point, or nearer the curve, moves onto its corner, m.
const MARK_CLEAR_M: f64 = 5.0;

/// Which existing railways to take over: empty lists take all.
#[derive(Debug, Clone, Default, serde::Deserialize)]
pub struct Filter {
    /// `active`, `construction`, `disused`, `abandoned`, `preserved`.
    #[serde(default)]
    pub statuses: Vec<String>,
    /// OSM `railway` kinds: `rail`, `narrow_gauge`, `light_rail`, `tram`, `subway`, …
    #[serde(default)]
    pub kinds: Vec<String>,
    /// Only these OSM ways (a planner's selection); empty takes all.
    #[serde(default)]
    pub ways: Vec<i64>,
    /// Lines run on through junctions (the straightest two ways of the same kind carry on), so
    /// that the other ways there become branches off a switch on them: for taking over stations
    /// and switches too ([`crate::takeover_plan`]).
    #[serde(default)]
    pub through: bool,
}

impl Filter {
    fn keeps(&self, r: &ExistingRail) -> bool {
        (self.statuses.is_empty() || self.statuses.contains(&r.status))
            && (self.kinds.is_empty() || self.kinds.contains(&r.kind))
    }
}

/// A corner point of a fitted line.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, serde::Deserialize)]
pub struct Corner {
    /// m east.
    pub x: f64,
    /// m north.
    pub y: f64,
    /// Radius of the curve there, m; 0 for a point on a straight that only marks a change of
    /// level.
    pub radius_m: f64,
    /// Level from this point on (set on every point when the line changes level).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level: Option<Level>,
}

/// An existing line as it would be taken over: one track from end to end.
#[derive(Debug, Clone, Serialize)]
pub struct Line {
    /// OSM ways of the line, in order (both tracks' ways for a double track).
    pub ways: Vec<i64>,
    /// OSM nodes along the line, in order (of the first track for a double track).
    pub nodes: Vec<i64>,
    /// A double track's second track's OSM nodes, in the line's order; empty for one track.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub nodes_other: Vec<i64>,
    /// OSM `railway` kind of the line.
    pub kind: String,
    /// `active`, `construction`, `disused`, `abandoned` or `preserved`.
    pub status: String,
    /// `service` (`siding`, `yard`, `spur`, `crossover`), empty for a running line.
    pub service: String,
    /// `usage` (`main`, `branch`, …), empty when not said.
    pub usage: String,
    /// Name, empty when unnamed.
    pub name: String,
    /// Mode proposed from the OSM tags.
    pub mode: RailMode,
    /// 1 or 2.
    pub tracks: u8,
    /// Start, local metres.
    pub start: [f64; 2],
    /// End, local metres.
    pub end: [f64; 2],
    /// Level at the start (the track's level).
    pub level: Level,
    /// Corner points between the ends.
    pub corners: Vec<Corner>,
    /// Length along the OSM line, m.
    pub length_m: f64,
    /// Largest distance from the OSM line to the fitted one, m.
    pub max_offset_m: f64,
    /// Gauge from OSM, mm.
    pub gauge_mm: Option<f64>,
    /// OSM `electrified`, empty when not said.
    pub electrified: String,
    /// Speed limit from OSM, km/h.
    pub maxspeed_kmh: Option<f64>,
    /// What OSM does not say and the mode fills in: `gauge`, `power`, `speed`.
    pub guessed: Vec<&'static str>,
    /// The OSM line in local metres, for the preview.
    pub osm: Vec<[f64; 2]>,
    /// Marks of each way's shape and tags, in the order of `ways`
    /// ([`crate::osm_changes::way_marks`]): kept with the track, so a later OSM import can say
    /// what changed under it.
    pub marks: Vec<[u32; 2]>,
    /// Other OSM ways that touch the line's ways (of any kind and status), sorted.
    pub neighbours: Vec<i64>,
}

/// Purpose: the mode an existing line most likely belongs to: tram, light rail and subway by
/// kind; rail by speed (250 km/h or more is high-speed) and usage (`main` is long-distance,
/// anything else regional).
pub fn proposed_mode(r: &ExistingRail) -> RailMode {
    match r.kind.as_str() {
        "tram" => RailMode::Tram,
        "light_rail" => RailMode::LightRail,
        "subway" => RailMode::Metro,
        _ if r.maxspeed_kmh.is_some_and(|v| v >= 250.0) => RailMode::HighSpeedRail,
        _ if r.usage == "main" => RailMode::LongDistanceRail,
        _ => RailMode::RegionalRail,
    }
}

/// Purpose: whether a point lies inside a polygon (even-odd rule).
fn inside(poly: &[P2], q: P2) -> bool {
    let mut c = false;
    let n = poly.len();
    for i in 0..n {
        let (a, b) = (poly[i], poly[(i + n - 1) % n]);
        if (a.y > q.y) != (b.y > q.y) && q.x < (b.x - a.x) * (q.y - a.y) / (b.y - a.y) + a.x {
            c = !c;
        }
    }
    c
}

/// A piece of one way between junctions.
#[derive(Debug, Clone)]
struct Piece {
    way: i64,
    rail: usize,
    nodes: Vec<i64>,
    pts: Vec<P2>,
    /// Longitude and latitude of the points.
    coords: Vec<[f64; 2]>,
}

/// Purpose: cut the ways at every node they share with another way or piece end, so pieces meet
/// only at their ends.
fn pieces(rails: &[ExistingRail], keep: &[usize], tm: &LocalTm) -> Vec<Piece> {
    let mut uses: HashMap<i64, u32> = HashMap::new();
    for &i in keep {
        let r = &rails[i];
        for (k, n) in r.nodes.iter().enumerate() {
            // An end counts once, a node inside a way twice: a node is a junction when it is used
            // more than twice, or is the end of one way and inside another.
            let end = k == 0 || k + 1 == r.nodes.len();
            *uses.entry(*n).or_default() += if end { 1 } else { 2 };
        }
    }
    let mut out = vec![];
    for &i in keep {
        let r = &rails[i];
        let pts: Vec<P2> = r.coords.iter().map(|c| tm.to_xy(c[0], c[1])).collect();
        if r.nodes.len() != pts.len() || pts.len() < 2 {
            // Without node ids the way cannot be joined to others: one piece on its own.
            if pts.len() >= 2 {
                out.push(Piece {
                    way: r.way,
                    rail: i,
                    nodes: vec![],
                    pts,
                    coords: r.coords.clone(),
                });
            }
            continue;
        }
        let mut from = 0;
        for k in 1..pts.len() {
            let last = k + 1 == pts.len();
            if last || uses.get(&r.nodes[k]).copied().unwrap_or(0) > 2 {
                out.push(Piece {
                    way: r.way,
                    rail: i,
                    nodes: r.nodes[from..=k].to_vec(),
                    pts: pts[from..=k].to_vec(),
                    coords: r.coords[from..=k].to_vec(),
                });
                from = k;
            }
        }
    }
    out
}

/// What must be the same for two pieces to be one line.
fn same_line(a: &ExistingRail, b: &ExistingRail) -> bool {
    a.kind == b.kind && a.status == b.status && a.service == b.service
}

/// A chained line: its points, nodes and ways, and the index of its first way's railway.
type RawLine = (Vec<P2>, Vec<i64>, Vec<i64>, usize, Vec<ExistingRail>);

/// A chain of pieces: (piece index, reversed) in running order.
type Chain = Vec<(usize, bool)>;

/// Purpose: the direction a piece leaves a node by: towards its point about 20 m from that end.
fn leaving(p: &Piece, at_end: bool) -> P2 {
    let n = p.pts.len();
    let o = if at_end { p.pts[n - 1] } else { p.pts[0] };
    let mut q = o;
    for k in 1..n {
        q = if at_end { p.pts[n - 1 - k] } else { p.pts[k] };
        if q.dist(o) >= 20.0 {
            break;
        }
    }
    q.sub(o).unit()
}

/// Purpose: chain pieces end to end through nodes where exactly two piece ends meet and both are
/// the same kind of railway (also where the status or service changes there, as long as the line
/// runs straight on, under 45°, and neither or both are abandoned, even at a buffer stop: alpha
/// retest 10 Dec, where each such node
/// left two tracks that were not joined; ends at separate nodes on one spot count as one node);
/// with `through`, also through junctions: there the two ends of the
/// same kind that turn least (under 45°) carry on, then the next two, and the rest end there.
fn chains(
    ps: &[Piece],
    rails: &[ExistingRail],
    through: bool,
    buffer_stops: &BTreeSet<i64>,
) -> Vec<Chain> {
    // Piece ends at separate OSM nodes on the same spot (a way mapped up to a node of its own beside
    // the other's end) meet as at one node: the smallest id stands for them all (O24, Damascus Qadam).
    let mut ends: Vec<(i64, P2)> = vec![];
    for p in ps {
        if let (Some(a), Some(b), Some(pa), Some(pb)) =
            (p.nodes.first(), p.nodes.last(), p.pts.first(), p.pts.last())
        {
            ends.push((*a, *pa));
            ends.push((*b, *pb));
        }
    }
    // Looked up by grid cell: comparing every end with every other took seconds for a national network.
    let cell_of = |q: P2| {
        (
            (q.x / SAME_SPOT_M).floor() as i64,
            (q.y / SAME_SPOT_M).floor() as i64,
        )
    };
    let mut by_cell: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
    for (i, &(_, q)) in ends.iter().enumerate() {
        by_cell.entry(cell_of(q)).or_default().push(i);
    }
    let mut same_spot: HashMap<i64, i64> = HashMap::new();
    for &(n, q) in &ends {
        let (cx, cy) = cell_of(q);
        let k = (cx - 1..=cx + 1)
            .flat_map(|x| (cy - 1..=cy + 1).map(move |y| (x, y)))
            .filter_map(|c| by_cell.get(&c))
            .flatten()
            .map(|&i| ends[i])
            .filter(|(_, o)| o.dist(q) <= SAME_SPOT_M)
            .map(|(m, _)| m)
            .min()
            .unwrap_or(n);
        if k != n {
            same_spot.insert(n, k);
        }
    }
    let key = |n: &i64| same_spot.get(n).copied().unwrap_or(*n);
    let mut at: HashMap<i64, Vec<(usize, bool)>> = HashMap::new();
    for (i, p) in ps.iter().enumerate() {
        if let (Some(a), Some(b)) = (p.nodes.first(), p.nodes.last()) {
            at.entry(key(a)).or_default().push((i, false));
            at.entry(key(b)).or_default().push((i, true));
        }
    }
    // The piece end that carries on from each piece end.
    let mut pair: HashMap<(usize, bool), (usize, bool)> = HashMap::new();
    let mut nodes: Vec<&i64> = at.keys().collect();
    nodes.sort();
    for n in nodes {
        let here = &at[n];
        let same = |x: &(usize, bool), y: &(usize, bool)| {
            x.0 != y.0 && same_line(&rails[ps[x.0].rail], &rails[ps[y.0].rail])
        };
        if here.len() == 2 {
            let (x, y) = (here[0], here[1]);
            let straight_on = || {
                -leaving(&ps[x.0], x.1).dot(leaving(&ps[y.0], y.1))
                    > std::f64::consts::FRAC_PI_4.cos()
            };
            // Across a buffer stop too (Homlo, 14 Dec, O24): one track, not two free ends on one
            // point. But never from track there into abandoned track: the line takes one status,
            // and an abandoned stretch taken over as track in use ran trains on track that is gone
            // (Syria test, 15 Dec); abandoned track is now a track of its own, out of the checks.
            let _ = buffer_stops;
            let (rx, ry) = (&rails[ps[x.0].rail], &rails[ps[y.0].rail]);
            if same(&x, &y)
                || (x.0 != y.0
                    && rx.kind == ry.kind
                    && (rx.status == "abandoned") == (ry.status == "abandoned")
                    && straight_on())
            {
                pair.insert(here[0], here[1]);
                pair.insert(here[1], here[0]);
            }
            continue;
        }
        if !through {
            continue;
        }
        let dirs: Vec<P2> = here.iter().map(|&(i, e)| leaving(&ps[i], e)).collect();
        let mut cands: Vec<(f64, usize, usize)> = vec![];
        for a in 0..here.len() {
            for b in a + 1..here.len() {
                // Straight on: the two leave in opposite directions.
                let turn = (-dirs[a].dot(dirs[b])).clamp(-1.0, 1.0).acos();
                if same(&here[a], &here[b]) && turn < std::f64::consts::FRAC_PI_4 {
                    cands.push((turn, a, b));
                }
            }
        }
        cands.sort_by(|x, y| x.0.total_cmp(&y.0));
        let mut taken = vec![false; here.len()];
        for (_, a, b) in cands {
            if !taken[a] && !taken[b] {
                taken[a] = true;
                taken[b] = true;
                pair.insert(here[a], here[b]);
                pair.insert(here[b], here[a]);
            }
        }
    }
    // The piece that carries on from piece `i` at its end `at_end`, and whether it is entered at
    // its own end.
    let next =
        |i: usize, at_end: bool| -> Option<(usize, bool)> { pair.get(&(i, at_end)).copied() };
    let mut used = vec![false; ps.len()];
    let mut out = vec![];
    for i in 0..ps.len() {
        if used[i] {
            continue;
        }
        used[i] = true;
        // Backwards from the piece's start, then forwards from its end.
        let mut back: Chain = vec![];
        let (mut cur, mut at_end) = (i, false);
        while let Some((j, e)) = next(cur, at_end) {
            if used[j] {
                break;
            }
            used[j] = true;
            // Entered at its end: running order is forwards; leave at its start.
            back.push((j, !e));
            (cur, at_end) = (j, !e);
        }
        back.reverse();
        let mut chain: Chain = back;
        chain.push((i, false));
        let (mut cur, mut at_end) = (i, true);
        while let Some((j, e)) = next(cur, at_end) {
            if used[j] {
                break;
            }
            used[j] = true;
            // Entered at its end: it runs backwards.
            chain.push((j, e));
            (cur, at_end) = (j, !e);
        }
        out.push(chain);
    }
    out
}

/// Purpose: a chain's points, nodes and ways in running order, and its pieces as ways of their
/// own in running order (for the levels).
fn chain_line(
    ps: &[Piece],
    c: &Chain,
    rails: &[ExistingRail],
) -> (Vec<P2>, Vec<i64>, Vec<i64>, Vec<ExistingRail>) {
    let mut pts: Vec<P2> = vec![];
    let mut nodes: Vec<i64> = vec![];
    let mut ways: Vec<i64> = vec![];
    let mut parts: Vec<ExistingRail> = vec![];
    for &(i, rev) in c {
        let p = &ps[i];
        let (mut q, mut n) = (p.pts.clone(), p.nodes.clone());
        let mut part = rails[p.rail].clone();
        part.coords = p.coords.clone();
        if rev {
            q.reverse();
            n.reverse();
            part.coords.reverse();
        }
        parts.push(part);
        let skip = usize::from(!pts.is_empty());
        pts.extend(q.into_iter().skip(skip));
        nodes.extend(n.into_iter().skip(skip.min(p.nodes.len())));
        if ways.last() != Some(&p.way) {
            ways.push(p.way);
        }
    }
    (pts, nodes, ways, parts)
}

/// Purpose: the length of a polyline, m.
pub(crate) fn length(pts: &[P2]) -> f64 {
    pts.windows(2).map(|w| w[0].dist(w[1])).sum()
}

/// Purpose: points every `step` metres along a polyline (both ends kept).
fn resample(pts: &[P2], step: f64) -> Vec<P2> {
    let total = length(pts);
    if pts.len() < 2 || total == 0.0 {
        return pts.to_vec();
    }
    let n = (total / step).ceil().max(1.0) as usize;
    let mut out = Vec::with_capacity(n + 1);
    let (mut i, mut s0) = (0usize, 0.0);
    for k in 0..=n {
        let s = total * k as f64 / n as f64;
        while i + 2 < pts.len() && s0 + pts[i].dist(pts[i + 1]) < s {
            s0 += pts[i].dist(pts[i + 1]);
            i += 1;
        }
        let seg = pts[i].dist(pts[i + 1]);
        let u = if seg > 0.0 {
            ((s - s0) / seg).clamp(0.0, 1.0)
        } else {
            0.0
        };
        out.push(pts[i].add(pts[i + 1].sub(pts[i]).mul(u)));
    }
    out
}

/// Purpose: the distance from a point to a polyline, m.
pub(crate) fn dist_to(line: &[P2], q: P2) -> f64 {
    line.windows(2)
        .map(|w| {
            let d = w[1].sub(w[0]);
            let l2 = d.dot(d);
            let u = if l2 > 0.0 {
                (q.sub(w[0]).dot(d) / l2).clamp(0.0, 1.0)
            } else {
                0.0
            };
            w[0].add(d.mul(u)).dist(q)
        })
        .fold(f64::INFINITY, f64::min)
}

/// Purpose: the nearest point on a polyline to `q`, and the direction of the polyline there.
pub(crate) fn nearest(line: &[P2], q: P2) -> (P2, P2) {
    let mut best = (f64::INFINITY, line[0], P2::new(1.0, 0.0));
    for w in line.windows(2) {
        let d = w[1].sub(w[0]);
        let l2 = d.dot(d);
        if l2 == 0.0 {
            continue;
        }
        let u = (q.sub(w[0]).dot(d) / l2).clamp(0.0, 1.0);
        let p = w[0].add(d.mul(u));
        let e = p.dist(q);
        if e < best.0 {
            best = (e, p, d.unit());
        }
    }
    (best.1, best.2)
}

/// Purpose: whether `a` runs beside line `b` (track centres apart) along at least `PAIR_SHARE` of
/// its length, in the same or the opposite direction. Output: whether `b` runs the other way.
fn beside(a: &[P2], b: usize, grid: &SegGrid) -> Option<bool> {
    let sa = resample(a, STEP_M);
    if sa.len() < 3 {
        return None;
    }
    let mut near = 0usize;
    let mut same = 0i64;
    for w in sa.windows(2) {
        // Nothing of `b` within PAIR_MAX_M: not beside it there.
        let Some((d, _, dir)) = grid.nearest(b, w[0]) else {
            continue;
        };
        if (PAIR_MIN_M..=PAIR_MAX_M).contains(&d) {
            let along = w[1].sub(w[0]).unit().dot(dir);
            if along.abs() > 0.98 {
                near += 1;
                same += if along > 0.0 { 1 } else { -1 };
            }
        }
    }
    (near as f64 >= PAIR_SHARE * (sa.len() - 1) as f64).then_some(same < 0)
}

/// Purpose: the line midway between two lines side by side (`b` in the same direction as `a`;
/// line `j` of the grid, perhaps the other way round).
fn midway(a: &[P2], b: &[P2], j: usize, grid: &SegGrid) -> Vec<P2> {
    let sa = resample(a, STEP_M);
    let mut mid: Vec<P2> = sa
        .iter()
        .map(|q| {
            // Beside it, the grid finds the nearest point at once; elsewhere it is looked for.
            let p = grid
                .nearest(j, *q)
                .map_or_else(|| nearest(b, *q).0, |(_, p, _)| p);
            q.add(p).mul(0.5)
        })
        .collect();
    mid.dedup_by(|x, y| x.dist(*y) < 0.5);
    mid
}

/// The segments of some lines by the grid cells (`PAIR_MAX_M` across) they pass through, to find
/// what lies within `PAIR_MAX_M` of a point without measuring every line: pairing the lines of a
/// national network (2,000 OSM ways) two by two took many minutes (Syria, 15 Dec).
struct SegGrid<'a> {
    lines: Vec<&'a [P2]>,
    cells: HashMap<(i64, i64), Vec<(u32, u32)>>,
}

impl<'a> SegGrid<'a> {
    /// Purpose: index the segments (line, index) of the lines by every cell each passes through.
    fn new(lines: Vec<&'a [P2]>) -> Self {
        let mut cells: HashMap<(i64, i64), Vec<(u32, u32)>> = HashMap::new();
        let c = |v: f64| (v / PAIR_MAX_M).floor() as i64;
        for (l, pts) in lines.iter().enumerate() {
            for (k, w) in pts.windows(2).enumerate() {
                let (a, b) = (w[0], w[1]);
                // Row by row, the stretch of the segment within the row's band.
                for row in c(a.y.min(b.y))..=c(a.y.max(b.y)) {
                    let (lo, hi) = (row as f64 * PAIR_MAX_M, (row + 1) as f64 * PAIR_MAX_M);
                    let (x0, x1) = if a.y == b.y {
                        (a.x, b.x)
                    } else {
                        let at =
                            |y: f64| a.x + (b.x - a.x) * ((y - a.y) / (b.y - a.y)).clamp(0.0, 1.0);
                        (at(lo), at(hi))
                    };
                    for col in c(x0.min(x1))..=c(x0.max(x1)) {
                        cells
                            .entry((col, row))
                            .or_default()
                            .push((l as u32, k as u32));
                    }
                }
            }
        }
        SegGrid { lines, cells }
    }

    /// Purpose: the segments (line, index) in the cells round `q`: every segment within
    /// `PAIR_MAX_M` of it is among them, some more than once.
    fn around(&self, q: P2) -> impl Iterator<Item = (usize, usize)> + '_ {
        let (cx, cy) = (
            (q.x / PAIR_MAX_M).floor() as i64,
            (q.y / PAIR_MAX_M).floor() as i64,
        );
        (cx - 1..=cx + 1)
            .flat_map(move |x| (cy - 1..=cy + 1).map(move |y| (x, y)))
            .filter_map(|c| self.cells.get(&c))
            .flatten()
            .map(|&(l, k)| (l as usize, k as usize))
    }

    /// Purpose: the nearest point of line `l` to `q` (its distance, the point and the line's
    /// direction there), as [`nearest`] finds it, when it is within `PAIR_MAX_M`; else None.
    fn nearest(&self, l: usize, q: P2) -> Option<(f64, P2, P2)> {
        let pts = self.lines[l];
        // Compared squared, the root taken once.
        let mut best: Option<(f64, usize, P2, P2)> = None;
        for (m, k) in self.around(q) {
            if m != l {
                continue;
            }
            let (a, b) = (pts[k], pts[k + 1]);
            if a == b {
                continue;
            }
            let (v, u, _) = foot(a, b, q);
            let e2 = v.dot(v);
            // The first segment of the nearest, as `nearest` takes it.
            if best.is_none_or(|x| e2 < x.0 || (e2 == x.0 && k < x.1)) {
                let d = b.sub(a);
                best = Some((e2, k, a.add(d.mul(u)), d.unit()));
            }
        }
        best.map(|(_, _, p, dir)| (p.dist(q), p, dir))
            .filter(|x| x.0 <= PAIR_MAX_M)
    }

    /// Purpose: the lines other than `l` that come within `PAIR_MAX_M` of at least `share` of
    /// the samples of `l` (every line `l` runs beside is among them), in order.
    fn near_lines(&self, l: usize, samples: &[P2], share: f64) -> Vec<usize> {
        let mut count: HashMap<usize, usize> = HashMap::new();
        let mut here: Vec<usize> = vec![];
        for q in samples {
            here.clear();
            here.extend(self.around(*q).map(|(m, _)| m).filter(|&m| m != l));
            here.sort_unstable();
            here.dedup();
            for &m in &here {
                *count.entry(m).or_default() += 1;
            }
        }
        let mut out: Vec<usize> = count
            .into_iter()
            .filter(|&(_, n)| n as f64 >= share)
            .map(|(m, _)| m)
            .collect();
        out.sort_unstable();
        out
    }
}

/// Purpose: fit straights and circular curves to a line.
/// Inputs: the line in local metres. Output: the corner points between its ends, each with the
/// radius of its curve, and the largest distance from the line to the fitted alignment, m.
/// Each stretch that turns (faster than a radius of 8 km, through more than 0.25°) becomes one
/// corner where the straights on either side meet, with radius = curve length / deflection.
pub fn fit(pts: &[P2]) -> (Vec<Corner>, f64) {
    let s = resample(pts, STEP_M);
    let n = s.len();
    if n < 4 {
        return (vec![], 0.0);
    }
    let step = length(&s) / (n - 1) as f64;
    // Heading of each segment, unwrapped so turning adds up.
    let mut h: Vec<f64> = s.windows(2).map(|w| w[1].sub(w[0]).heading()).collect();
    for i in 1..h.len() {
        let mut d = h[i] - h[i - 1];
        while d > std::f64::consts::PI {
            d -= std::f64::consts::TAU;
        }
        while d < -std::f64::consts::PI {
            d += std::f64::consts::TAU;
        }
        h[i] = h[i - 1] + d;
    }
    // Turning per metre at each inner sample, smoothed over three samples (OSM lines zigzag).
    let k: Vec<f64> = (0..h.len())
        .map(|i| {
            let (a, b) = (i.saturating_sub(1), (i + 1).min(h.len() - 1));
            if b == a {
                0.0
            } else {
                (h[b] - h[a]) / (step * (b - a) as f64)
            }
        })
        .collect();
    // Runs of turning the same way. OSM nodes are often far apart (87 m in the middle in one
    // national network), so a curve shows as turns at its nodes with chords between: turns the
    // same way with less than `MERGE_M` of straight between them are one curve.
    let mut found: Vec<(usize, usize)> = vec![];
    let mut i = 0;
    while i < k.len() {
        if k[i].abs() < STRAIGHT_K {
            i += 1;
            continue;
        }
        let sign = k[i].signum();
        let start = i;
        let mut end = i;
        let mut j = i;
        while j < k.len() {
            if k[j].abs() >= STRAIGHT_K && k[j].signum() == sign {
                end = j + 1;
            } else if k[j].abs() >= STRAIGHT_K || (j - end) as f64 * step > MERGE_M {
                break;
            }
            j += 1;
        }
        found.push((start, end));
        i = end;
    }
    // A curve turning through more than a right angle is two corners (one corner far out where
    // the straights would meet fits badly); then any curve the fit misses by more than
    // `SPLIT_OFF_M` is split in two, a few times over.
    let mut runs = halve_while(found, |a, b| {
        let d = h[b.min(h.len() - 1)] - h[a.saturating_sub(1)];
        d.abs() > std::f64::consts::FRAC_PI_2 && b - a >= 4
    });
    let chunks = Chunked::new(&s);
    let mut corners: Vec<Corner>;
    let mut rounds = 0;
    loop {
        let made: Vec<Option<Corner>> = (0..runs.len())
            .map(|r| corner(&s, &chunks, &h, &runs, r, step))
            .collect();
        corners = made.iter().flatten().copied().collect();
        rounds += 1;
        if rounds > 6 {
            break;
        }
        let off = offsets(&s, &alignment(s[0], s[n - 1], &corners));
        let bad: BTreeSet<usize> = runs
            .iter()
            .enumerate()
            .filter(|(_, &(a, b))| {
                b - a >= 4 && off[a..=b.min(n - 1)].iter().any(|d| *d > SPLIT_OFF_M)
            })
            .map(|(r, _)| r)
            .collect();
        if bad.is_empty() {
            break;
        }
        let mut r = 0;
        runs = halve_while(runs, |_, _| {
            r += 1;
            bad.contains(&(r - 1))
        });
    }
    // The quick look-up can only overstate a distance: where it says far, measure exactly.
    let fitted = alignment(s[0], s[n - 1], &corners);
    let exact = Chunked::new(&fitted);
    let off = offsets(&s, &fitted)
        .into_iter()
        .zip(&s)
        .map(|(d, q)| {
            if d > SPLIT_OFF_M {
                exact.dist(&fitted, *q, d)
            } else {
                d
            }
        })
        .fold(0.0, f64::max);
    (corners, off)
}

/// A polyline in runs of segments with the box round each, to measure the distance to it from a
/// point without measuring every segment: measuring every segment for every corner, sample and
/// node took most of a minute for the long lines of a national network (Syria, 15 Dec).
pub(crate) struct Chunked {
    /// The first point of each run, how far along the line it is, and the box round its points.
    runs: Vec<(usize, f64, BBox)>,
}

impl Chunked {
    const RUN: usize = 64;

    /// Purpose: cut a polyline into runs of `RUN` segments, each with its box.
    pub(crate) fn new(line: &[P2]) -> Self {
        let mut at = 0.0;
        let mut runs = vec![];
        for k in 0..line.len().saturating_sub(1) {
            if k % Self::RUN == 0 {
                let end = (k + Self::RUN).min(line.len() - 1);
                runs.push((k, at, BBox::of(line[k..=end].iter().copied())));
            }
            // Summed as chainage_of sums them, so the chainages are the same.
            let d = line[k + 1].sub(line[k]);
            at += d.dot(d).sqrt();
        }
        Chunked { runs }
    }

    /// Purpose: the distance from `q` to the polyline, as [`dist_to`] gives it, knowing it is at
    /// most `upto` (a distance to some point of the line, or infinity): runs whose box is
    /// further away are skipped. Distances are compared squared and the root taken once (a root
    /// for each segment, in software in the browser, made this most of the work there).
    pub(crate) fn dist(&self, line: &[P2], q: P2, upto: f64) -> f64 {
        let mut best = (upto * upto, None);
        for &(k, _, b) in &self.runs {
            if box_dist2(&b, q) > best.0 {
                continue;
            }
            for w in line[k..=(k + Self::RUN).min(line.len() - 1)].windows(2) {
                let (v, _, _) = foot(w[0], w[1], q);
                let e2 = v.dot(v);
                if e2 < best.0 {
                    best = (e2, Some(v));
                }
            }
        }
        best.1.map_or(upto, |v: P2| v.len().min(upto))
    }

    /// Purpose: how far along the polyline its nearest point to `q` is, as [`chainage_of`] gives
    /// it (the first of equally near points).
    pub(crate) fn chainage(&self, line: &[P2], q: P2) -> f64 {
        let (mut best, mut out) = (f64::INFINITY, 0.0);
        for &(k, start, b) in &self.runs {
            if box_dist2(&b, q) > best {
                continue;
            }
            let mut at = start;
            for w in line[k..=(k + Self::RUN).min(line.len() - 1)].windows(2) {
                let (v, u, l2) = foot(w[0], w[1], q);
                let e2 = v.dot(v);
                if e2 < best {
                    (best, out) = (e2, at + u * l2.sqrt());
                }
                at += l2.sqrt();
            }
        }
        out
    }
}

/// Purpose: the nearest point of segment `a`–`b` to `q`: the vector from `q` to it, how far
/// along the segment it is (0 to 1), and the segment's squared length.
fn foot(a: P2, b: P2, q: P2) -> (P2, f64, f64) {
    let d = b.sub(a);
    let l2 = d.dot(d);
    let u = if l2 > 0.0 {
        (q.sub(a).dot(d) / l2).clamp(0.0, 1.0)
    } else {
        0.0
    };
    (a.add(d.mul(u)).sub(q), u, l2)
}

/// Purpose: the squared distance from a point to a box (0 inside it).
fn box_dist2(b: &BBox, q: P2) -> f64 {
    let dx = (b.min.x - q.x).max(q.x - b.max.x).max(0.0);
    let dy = (b.min.y - q.y).max(q.y - b.max.y).max(0.0);
    dx * dx + dy * dy
}

/// Purpose: the distance from each sample of a line to a polyline that runs the same way: each
/// sample is looked up a little way on from where the one before it was (linear, not quadratic).
fn offsets(samples: &[P2], line: &[P2]) -> Vec<f64> {
    const AHEAD: usize = 80;
    let mut j = 0usize;
    samples
        .iter()
        .map(|q| {
            // Compared squared, the root taken of the nearest only (a root for each segment made
            // this most of the work in the browser).
            let mut best = (f64::INFINITY, j, P2::new(f64::INFINITY, 0.0));
            for k in j.saturating_sub(5)..(j + AHEAD).min(line.len().saturating_sub(1)) {
                let (v, _, _) = foot(line[k], line[k + 1], *q);
                let e2 = v.dot(v);
                if e2 < best.0 {
                    best = (e2, k, v);
                }
            }
            j = best.1;
            best.2.len()
        })
        .collect()
}

/// Purpose: split runs `[a, b)` in half once where `split(a, b)` says so (called once per run, in
/// order), and again for the halves of a curve turning through more than a right angle.
fn halve_while(
    runs: Vec<(usize, usize)>,
    mut split: impl FnMut(usize, usize) -> bool,
) -> Vec<(usize, usize)> {
    let mut out = vec![];
    for (a, b) in runs {
        if split(a, b) && b - a >= 2 {
            let m = (a + b) / 2;
            out.push((a, m));
            out.push((m, b));
        } else {
            out.push((a, b));
        }
    }
    out
}

/// Purpose: the corner of run `r` of a resampled line: where the straights either side meet,
/// with the radius whose arc passes the corner as far off as the line does.
fn corner(
    s: &[P2],
    chunks: &Chunked,
    h: &[f64],
    runs: &[(usize, usize)],
    r: usize,
    step: f64,
) -> Option<Corner> {
    let n = s.len();
    let (a, b) = runs[r];
    // The straights either side: up to 100 m of them, not into the next curve.
    let before = if r == 0 { 0 } else { runs[r - 1].1 };
    let after = runs.get(r + 1).map_or(n - 1, |x| x.0);
    let a0 = a.saturating_sub(10).max(before);
    let b1 = (b + 10).min(after).min(n - 1);
    let din = if a > a0 {
        s[a].sub(s[a0]).unit()
    } else {
        P2::dir(h[a.saturating_sub(1)])
    };
    let dout = if b1 > b {
        s[b1].sub(s[b]).unit()
    } else {
        P2::dir(h[b.min(h.len() - 1)])
    };
    let defl = din.cross(dout).atan2(din.dot(dout));
    if defl.abs() < MIN_DEFLECTION || defl.abs() > 3.0 {
        return None;
    }
    let (p0, p1) = (s[a], s[b.min(n - 1)]);
    // Where the straights meet: p0 + t·din = p1 − u·dout.
    let den = din.cross(dout);
    if den.abs() < 1e-9 {
        return None;
    }
    let t = p1.sub(p0).cross(dout) / den;
    let pi = p0.add(din.mul(t));
    // External distance E = R (sec Δ/2 − 1); for a slight turn, the curve's length over its turn.
    let e = chunks.dist(s, pi, dist_to(&s[a..=b.min(n - 1)], pi));
    let sec = 1.0 / (defl.abs() / 2.0).cos() - 1.0;
    let by_length = step * (b - a) as f64 / defl.abs();
    let radius = if defl.abs() > 0.05 && e > 0.05 {
        e / sec
    } else {
        by_length
    };
    Some(Corner {
        x: pi.x,
        y: pi.y,
        radius_m: radius.max(10.0),
        level: None,
    })
}

/// Purpose: the pieces of a line with bridges, tunnels and cuttings shorter than
/// `MIN_STRUCTURE_M` (together with the pieces of the same level next to them) set to street
/// level: a culvert or a road over the line does not lift or sink the track.
fn short_structures_level(parts: &[ExistingRail]) -> Vec<ExistingRail> {
    let mut out = parts.to_vec();
    let len = |w: &ExistingRail| {
        let Some(o) = w.coords.first() else {
            return 0.0;
        };
        let tm = LocalTm::new(o[0], o[1]);
        let pts: Vec<P2> = w.coords.iter().map(|c| tm.to_xy(c[0], c[1])).collect();
        length(&pts)
    };
    let mut k = 0;
    while k < out.len() {
        let lv = out[k].osm_level();
        let mut j = k;
        let mut run = 0.0;
        while j < out.len() && out[j].osm_level() == lv {
            run += len(&out[j]);
            j += 1;
        }
        if lv != Level::Street && run < MIN_STRUCTURE_M {
            for w in &mut out[k..j] {
                w.bridge = false;
                w.tunnel = false;
                w.cutting = false;
            }
        }
        k = j;
    }
    out
}

/// Purpose: the point `s` m along a polyline.
pub(crate) fn point_at(line: &[P2], s: f64) -> P2 {
    let mut at = 0.0;
    for w in line.windows(2) {
        let d = w[0].dist(w[1]);
        if at + d >= s && d > 0.0 {
            return w[0].add(w[1].sub(w[0]).mul((s - at) / d));
        }
        at += d;
    }
    line[line.len() - 1]
}

/// Purpose: how far along a polyline its nearest point to `q` is, m.
pub(crate) fn chainage_of(line: &[P2], q: P2) -> f64 {
    let (mut best, mut at, mut out) = (f64::INFINITY, 0.0, 0.0);
    for w in line.windows(2) {
        let d = w[1].sub(w[0]);
        let l2 = d.dot(d);
        let u = if l2 > 0.0 {
            (q.sub(w[0]).dot(d) / l2).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let e = w[0].add(d.mul(u)).dist(q);
        if e < best {
            (best, out) = (e, at + u * l2.sqrt());
        }
        at += l2.sqrt();
    }
    out
}

/// Purpose: the level of a line `s` m along it: on a ramp the shallower of its two levels (the
/// ramp lies against the point at its deeper end).
fn level_at(stretches: &[LevelStretch], s: f64) -> Level {
    let Some(st) = stretches.iter().find(|st| s < st.to_m).or(stretches.last()) else {
        return Level::Street;
    };
    if st.from == st.to {
        st.from
    } else {
        let p = defaults().mode(RailMode::RegionalRail);
        if st.from.height_m(p).abs() <= st.to.height_m(p).abs() {
            st.from
        } else {
            st.to
        }
    }
}

/// Purpose: give a fitted line its levels. Each ramp's ends become points on the straights,
/// carrying the level there, so the editor puts the ramp against the point at its deeper end,
/// where the bridge or tunnel begins. An end that falls on a curve (or by its tangent point) moves
/// onto the curve's corner instead, the deeper level winning there.
/// Inputs: the line's ends, its corners, its level stretches, and the OSM line they are measured
/// along. Output: the level at the start and the points with their levels (none when the line
/// keeps one level throughout).
fn with_levels(
    a: P2,
    z: P2,
    corners: Vec<Corner>,
    stretches: &[LevelStretch],
    line: &[P2],
) -> (Level, Vec<Corner>) {
    let first = stretches.first().map_or(Level::Street, |st| st.from);
    if stretches
        .iter()
        .all(|st| st.from == first && st.to == first)
    {
        return (first, corners);
    }
    let pis: Vec<P2> = std::iter::once(a)
        .chain(corners.iter().map(|c| P2::new(c.x, c.y)))
        .chain(std::iter::once(z))
        .collect();
    // Tangent length of each point of `pis` (0 at the ends).
    let tangent: Vec<f64> = (0..pis.len())
        .map(|i| {
            if i == 0 || i + 1 == pis.len() {
                return 0.0;
            }
            let (din, dout) = (pis[i].sub(pis[i - 1]).unit(), pis[i + 1].sub(pis[i]).unit());
            let defl = din.cross(dout).atan2(din.dot(dout));
            corners[i - 1].radius_m * (defl.abs() / 2.0).tan()
        })
        .collect();
    let at_s: Vec<f64> = pis.iter().map(|p| chainage_of(line, *p)).collect();
    let mut out: Vec<(f64, Corner)> = corners
        .iter()
        .enumerate()
        .map(|(k, c)| {
            let mut c = *c;
            c.level = Some(level_at(stretches, at_s[k + 1]));
            (at_s[k + 1], c)
        })
        .collect();
    let p = defaults().mode(RailMode::RegionalRail);
    let depth = |l: Level| l.height_m(p).abs();
    for st in stretches.iter().filter(|st| st.from != st.to) {
        for (s, lv) in [(st.from_m, st.from), (st.to_m, st.to)] {
            let deep = depth(lv) >= depth(st.from).max(depth(st.to));
            let q = point_at(line, s);
            // The leg of the tangent polygon the mark lies on.
            let k = at_s[1..]
                .iter()
                .position(|&x| x > s)
                .unwrap_or(pis.len() - 2);
            let (p0, p1) = (pis[k], pis[k + 1]);
            let leg = p1.sub(p0);
            let ll = leg.len();
            if ll < 1e-6 {
                continue;
            }
            let u = q.sub(p0).dot(leg) / ll;
            if u < tangent[k] + MARK_CLEAR_M || u > ll - tangent[k + 1] - MARK_CLEAR_M {
                // By a curve or an end: onto the nearer corner.
                let j = if u < ll / 2.0 { k } else { k + 1 };
                if j == 0 || j + 1 == pis.len() {
                    continue;
                }
                if deep {
                    out[j - 1].1.level = Some(lv);
                }
                continue;
            }
            let at = p0.add(leg.mul(u / ll));
            out.push((
                at_s[k] + u,
                Corner {
                    x: at.x,
                    y: at.y,
                    radius_m: 0.0,
                    level: Some(lv),
                },
            ));
        }
    }
    out.sort_by(|x, y| x.0.total_cmp(&y.0));
    (first, out.into_iter().map(|(_, c)| c).collect())
}

/// Purpose: the fitted alignment as a polyline: straights between the corners' tangent points
/// and each curve as an arc of its radius (transitions left out).
pub fn alignment(start: P2, end: P2, corners: &[Corner]) -> Vec<P2> {
    let pis: Vec<P2> = std::iter::once(start)
        .chain(corners.iter().map(|c| P2::new(c.x, c.y)))
        .chain(std::iter::once(end))
        .collect();
    let mut out = vec![start];
    for (i, c) in corners.iter().enumerate() {
        let (prev, pi, next) = (pis[i], pis[i + 1], pis[i + 2]);
        let (din, dout) = (pi.sub(prev).unit(), next.sub(pi).unit());
        let defl = din.cross(dout).atan2(din.dot(dout));
        let t = c.radius_m * (defl.abs() / 2.0).tan();
        let tin = pi.sub(din.mul(t));
        let centre = tin.add(din.left().mul(c.radius_m * defl.signum()));
        let steps = ((defl.abs() * c.radius_m) / 5.0).ceil().max(1.0) as usize;
        let a0 = tin.sub(centre).heading();
        for k in 0..=steps {
            let a = a0 + defl * k as f64 / steps as f64;
            out.push(centre.add(P2::dir(a).mul(c.radius_m)));
        }
    }
    out.push(end);
    out
}

/// Purpose: the existing railways to take over, as lines ready to become tracks.
/// Inputs: the existing railways (each OSM way with its node ids), the local frame, the project
/// area's polygons in local metres (none: everything), and the filter.
/// Output: one line per chain of ways from junction to junction that has a point inside the area,
/// with parallel lines paired into double track, fitted with corners and radii. Lines are sorted
/// by their first OSM way.
pub fn lines(rails: &[ExistingRail], tm: &LocalTm, area: &[Vec<P2>], filter: &Filter) -> Vec<Line> {
    lines_with(rails, tm, area, filter, &BTreeSet::new())
}

/// Purpose: [`lines`], knowing the OSM buffer stops (node ids): a line ends at one even where
/// another way of the same kind carries on.
pub fn lines_with(
    rails: &[ExistingRail],
    tm: &LocalTm,
    area: &[Vec<P2>],
    filter: &Filter,
    buffer_stops: &BTreeSet<i64>,
) -> Vec<Line> {
    let wanted: BTreeSet<i64> = filter.ways.iter().copied().collect();
    let keep: Vec<usize> = (0..rails.len())
        .filter(|&i| filter.keeps(&rails[i]))
        .collect();
    let ps = pieces(rails, &keep, tm);
    let by_way: HashMap<i64, &ExistingRail> = rails.iter().map(|r| (r.way, r)).collect();
    let index = NodeIndex::new(rails);
    let cs = chains(&ps, rails, filter.through, buffer_stops);
    let mut raw: Vec<RawLine> = cs
        .iter()
        .map(|c| {
            let (pts, nodes, ways, parts) = chain_line(&ps, c, rails);
            // The line is what most of it is (its status, service, name, speed): the longest piece.
            let main = c
                .iter()
                .max_by(|a, b| length(&ps[a.0].pts).total_cmp(&length(&ps[b.0].pts)))
                .map_or(ps[c[0].0].rail, |x| ps[x.0].rail);
            (pts, nodes, ways, main, parts)
        })
        .filter(|(pts, _, ways, _, _)| {
            length(pts) >= MIN_LINE_M
                && (area.is_empty() || pts.iter().any(|q| area.iter().any(|poly| inside(poly, *q))))
                && (wanted.is_empty() || ways.iter().any(|w| wanted.contains(w)))
        })
        .collect();
    raw.sort_by_key(|(_, _, ways, _, _)| ways.first().copied().unwrap_or(0));
    // Pair running lines side by side into double track.
    let boxes: Vec<BBox> = raw.iter().map(|r| BBox::of(r.0.iter().copied())).collect();
    let grid = SegGrid::new(raw.iter().map(|r| r.0.as_slice()).collect());
    let mut partner: BTreeMap<usize, (usize, bool)> = BTreeMap::new();
    for i in 0..raw.len() {
        if partner.contains_key(&i) || !rails[raw[i].3].service.is_empty() {
            continue;
        }
        // Only the lines near enough to run beside this one along its length are measured.
        let sa = resample(&raw[i].0, STEP_M);
        let near = if sa.len() < 3 {
            vec![]
        } else {
            grid.near_lines(i, &sa[..sa.len() - 1], PAIR_SHARE * (sa.len() - 1) as f64)
        };
        for j in near.into_iter().filter(|&j| j > i) {
            if partner.contains_key(&j)
                || !boxes[i].overlaps(&boxes[j], PAIR_MAX_M)
                || !same_line(&rails[raw[i].3], &rails[raw[j].3])
            {
                continue;
            }
            if let (Some(rev), Some(_)) = (beside(&raw[i].0, j, &grid), beside(&raw[j].0, i, &grid))
            {
                partner.insert(i, (j, rev));
                partner.insert(j, (i, rev));
                break;
            }
        }
    }
    let mut out = vec![];
    let mut done = BTreeSet::new();
    for i in 0..raw.len() {
        if !done.insert(i) {
            continue;
        }
        let r = &rails[raw[i].3];
        let (centre, ways, tracks, nodes_other) = match partner.get(&i) {
            Some(&(j, rev)) => {
                done.insert(j);
                let mut b = raw[j].0.clone();
                let mut other = raw[j].1.clone();
                if rev {
                    b.reverse();
                    other.reverse();
                }
                let mut ways = raw[i].2.clone();
                ways.extend(raw[j].2.iter().copied());
                (midway(&raw[i].0, &b, j, &grid), ways, 2u8, other)
            }
            None => (
                raw[i].0.clone(),
                raw[i].2.clone(),
                r.tracks.unwrap_or(1).clamp(1, 2),
                vec![],
            ),
        };
        if centre.len() < 2 {
            continue;
        }
        let (corners, max_offset_m) = fit(&centre);
        let (a, z) = (centre[0], centre[centre.len() - 1]);
        let stretches = level_stretches(
            &short_structures_level(&raw[i].4),
            defaults().mode(proposed_mode(r)),
        );
        let (level, corners) = with_levels(a, z, corners, &stretches, &raw[i].0);
        let mut guessed = vec![];
        if r.gauge_mm.is_empty() {
            guessed.push("gauge");
        }
        if r.electrified.is_empty() {
            guessed.push("power");
        }
        if r.maxspeed_kmh.is_none() {
            guessed.push("speed");
        }
        out.push(Line {
            nodes: raw[i].1.clone(),
            nodes_other,
            kind: r.kind.clone(),
            status: r.status.clone(),
            service: r.service.clone(),
            usage: r.usage.clone(),
            name: r.name.clone(),
            mode: proposed_mode(r),
            tracks,
            level,
            start: [a.x, a.y],
            end: [z.x, z.y],
            corners,
            length_m: length(&centre),
            max_offset_m,
            gauge_mm: r.gauge_mm.first().copied(),
            electrified: r.electrified.clone(),
            maxspeed_kmh: r.maxspeed_kmh,
            guessed,
            osm: crate::geom::simplify(&centre, 0.5)
                .iter()
                .map(|p| [p.x, p.y])
                .collect(),
            marks: ways
                .iter()
                .map(|w| by_way.get(w).map_or([0, 0], |r| way_marks(r)))
                .collect(),
            neighbours: neighbours(rails, &index, &ways),
            ways,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const O: [f64; 2] = [36.3, 33.5];

    /// A way through local points (m), with node ids from `first`.
    fn way(id: i64, first: i64, pts: &[(f64, f64)], tm: &LocalTm) -> ExistingRail {
        ExistingRail {
            way: id,
            kind: "rail".into(),
            status: "active".into(),
            nodes: (0..pts.len() as i64).map(|k| first + k).collect(),
            coords: pts
                .iter()
                .map(|&(x, y)| tm.to_lonlat(P2::new(x, y)))
                .collect(),
            ..Default::default()
        }
    }

    /// Points along a straight, a curve of radius `r` turning left through `deg`, and a straight.
    fn bend(r: f64, deg: f64, offset: f64) -> Vec<(f64, f64)> {
        let mut pts = vec![];
        for k in 0..=30 {
            pts.push((-300.0 + 10.0 * k as f64, -offset));
        }
        let a = deg.to_radians();
        let steps = (r * a / 10.0).ceil() as usize;
        let rr = r + offset;
        for k in 1..=steps {
            let t = a * k as f64 / steps as f64;
            pts.push((rr * t.sin(), r - rr * t.cos()));
        }
        let (ex, ey) = (rr * a.sin(), r - rr * a.cos());
        for k in 1..=30 {
            let d = 10.0 * k as f64;
            pts.push((ex + d * a.cos(), ey + d * a.sin()));
        }
        pts
    }

    #[test]
    fn a_curve_becomes_one_corner_with_its_radius() {
        let pts: Vec<P2> = bend(600.0, 40.0, 0.0)
            .into_iter()
            .map(|(x, y)| P2::new(x, y))
            .collect();
        let (corners, off) = fit(&pts);
        assert_eq!(corners.len(), 1, "{corners:?}");
        let c = corners[0];
        assert!((c.radius_m - 600.0).abs() < 40.0, "{c:?}");
        // The straights meet at 600·tan(20°) = 218 m along the first straight.
        assert!((c.x - 218.4).abs() < 15.0 && c.y.abs() < 5.0, "{c:?}");
        assert!(off < 3.0, "{off}");
    }

    #[test]
    fn a_curve_mapped_with_nodes_far_apart_is_still_one_curve() {
        // Nodes every 87 m round a curve of 1,200 m through 50°: chords with turns at the nodes.
        let mut pts: Vec<P2> = (0..=5)
            .map(|k| P2::new(-500.0 + 100.0 * k as f64, 0.0))
            .collect();
        let a = 50f64.to_radians();
        let n = (1200.0 * a / 87.0).ceil() as usize;
        for k in 1..=n {
            let t = a * k as f64 / n as f64;
            pts.push(P2::new(1200.0 * t.sin(), 1200.0 - 1200.0 * t.cos()));
        }
        let e = *pts.last().unwrap();
        for k in 1..=5 {
            pts.push(e.add(P2::dir(a).mul(100.0 * k as f64)));
        }
        let (corners, off) = fit(&pts);
        assert_eq!(corners.len(), 1, "{corners:?}");
        assert!((corners[0].radius_m - 1200.0).abs() < 60.0, "{corners:?}");
        assert!(off < 4.0, "{off}");
    }

    #[test]
    fn ways_split_by_mappers_become_one_line_and_parallel_tracks_one_double_track() {
        let tm = LocalTm::new(O[0], O[1]);
        let left = bend(800.0, 30.0, 0.0);
        let right = bend(800.0, 30.0, 4.5);
        let (l1, l2) = left.split_at(20);
        let mut l2 = l2.to_vec();
        l2.insert(0, l1[l1.len() - 1]);
        // The left track in two ways sharing node 120, the right track in one way drawn the other
        // way round.
        let mut rev = right.clone();
        rev.reverse();
        let rails = vec![
            way(1, 100, l1, &tm),
            way(2, 119, &l2, &tm),
            way(3, 500, &rev, &tm),
        ];
        let got = lines(&rails, &tm, &[], &Filter::default());
        assert_eq!(got.len(), 1, "{got:#?}");
        let l = &got[0];
        assert_eq!(l.tracks, 2);
        assert_eq!(l.ways, vec![1, 2, 3]);
        assert_eq!(l.corners.len(), 1);
        assert!(
            (l.corners[0].radius_m - 802.0).abs() < 60.0,
            "{:?}",
            l.corners
        );
        assert!(l.max_offset_m < 3.0, "{}", l.max_offset_m);
        assert_eq!(l.guessed, vec!["gauge", "power", "speed"]);
        assert_eq!(l.mode, RailMode::RegionalRail);
    }

    #[test]
    fn a_junction_splits_lines_and_the_area_and_filter_choose_them() {
        let tm = LocalTm::new(O[0], O[1]);
        // A main line through node 105 and a branch leaving there.
        let main: Vec<(f64, f64)> = (0..=10).map(|k| (100.0 * k as f64, 0.0)).collect();
        let mut branch = way(2, 205, &[(500.0, 0.0), (900.0, 300.0)], &tm);
        branch.nodes[0] = 105;
        branch.status = "disused".into();
        let rails = vec![way(1, 100, &main, &tm), branch];
        let all = lines(&rails, &tm, &[], &Filter::default());
        assert_eq!(all.len(), 3, "{all:#?}");
        // Only the disused branch.
        let f = Filter {
            statuses: vec!["disused".into()],
            ..Default::default()
        };
        assert_eq!(lines(&rails, &tm, &[], &f)[0].ways, vec![2]);
        // An area round the first half keeps the line that starts inside it, whole.
        let area = vec![vec![
            P2::new(-50.0, -50.0),
            P2::new(200.0, -50.0),
            P2::new(200.0, 50.0),
            P2::new(-50.0, 50.0),
        ]];
        let inside = lines(&rails, &tm, &area, &Filter::default());
        assert_eq!(inside.len(), 1);
        assert!((inside[0].length_m - 500.0).abs() < 1.0);
    }

    #[test]
    fn a_bridge_gives_the_line_ramps_and_a_culvert_does_not() {
        let tm = LocalTm::new(O[0], O[1]);
        let xs = [0.0, 1500.0, 1800.0, 3500.0, 3520.0, 5000.0];
        let mut rails: Vec<ExistingRail> = xs
            .windows(2)
            .enumerate()
            .map(|(k, w)| {
                way(
                    k as i64 + 1,
                    100 + k as i64,
                    &[(w[0], 0.0), (w[1], 0.0)],
                    &tm,
                )
            })
            .collect();
        rails[1].bridge = true;
        rails[3].bridge = true;
        let all = lines(&rails, &tm, &[], &Filter::default());
        assert_eq!(all.len(), 1, "{all:#?}");
        let l = &all[0];
        assert_eq!(l.level, Level::Street);
        let marks: Vec<(f64, Option<Level>)> =
            l.corners.iter().map(|c| (c.x.round(), c.level)).collect();
        assert_eq!(marks.len(), 4, "{marks:?}");
        assert!(l
            .corners
            .iter()
            .all(|c| c.radius_m == 0.0 && c.y.abs() < 0.01));
        // Ramps against the bridge: up to its start, down from its end.
        assert_eq!(marks[1], (1500.0, Some(Level::Elevated)));
        assert_eq!(marks[2], (1800.0, Some(Level::Elevated)));
        assert_eq!(
            (marks[0].1, marks[3].1),
            (Some(Level::Street), Some(Level::Street))
        );
        assert!(marks[0].0 < 1500.0 && marks[3].0 > 1800.0 && marks[3].0 < 3500.0);
    }

    #[test]
    fn ways_meeting_end_to_end_with_another_status_make_one_line_unless_they_turn() {
        let tm = LocalTm::new(O[0], O[1]);
        // 800 m in use and 300 m disused, straight on: one line, in use as most of it is.
        let mut old = way(2, 101, &[(800.0, 0.0), (1100.0, 0.0)], &tm);
        old.status = "disused".into();
        let rails = vec![way(1, 100, &[(0.0, 0.0), (800.0, 0.0)], &tm), old.clone()];
        let all = lines(&rails, &tm, &[], &Filter::default());
        assert_eq!(all.len(), 1, "{all:#?}");
        assert_eq!(
            (all[0].ways.clone(), all[0].status.as_str()),
            (vec![1, 2], "active")
        );
        // A buffer stop between them does not part them (O24).
        let stops: BTreeSet<i64> = [101].into();
        assert_eq!(
            lines_with(&rails, &tm, &[], &Filter::default(), &stops).len(),
            1
        );
        // Nor do two nodes on one spot, one ending each way.
        let mut apart = old.clone();
        apart.nodes[0] = 999;
        let two = vec![rails[0].clone(), apart];
        assert_eq!(lines(&two, &tm, &[], &Filter::default()).len(), 1);
        // So does a sharp turn.
        let mut bent = way(2, 101, &[(800.0, 0.0), (900.0, 300.0)], &tm);
        bent.status = "disused".into();
        let two = vec![rails[0].clone(), bent];
        assert_eq!(lines(&two, &tm, &[], &Filter::default()).len(), 2);
        // An abandoned way carrying on straight is a line of its own, with its own status,
        // whichever is longer.
        let mut gone = way(2, 101, &[(800.0, 0.0), (3000.0, 0.0)], &tm);
        gone.status = "abandoned".into();
        let rails = vec![rails[0].clone(), gone];
        let mut parts: Vec<(Vec<i64>, String)> = lines(&rails, &tm, &[], &Filter::default())
            .into_iter()
            .map(|l| (l.ways, l.status))
            .collect();
        parts.sort();
        assert_eq!(
            parts,
            vec![
                (vec![1], "active".to_string()),
                (vec![2], "abandoned".to_string())
            ]
        );
        // So do two abandoned ways meeting straight on.
        let mut more = way(3, 201, &[(3000.0, 0.0), (4000.0, 0.0)], &tm);
        more.nodes[0] = rails[1].nodes[rails[1].nodes.len() - 1];
        more.status = "abandoned".into();
        let all = lines(&[rails[1].clone(), more], &tm, &[], &Filter::default());
        assert_eq!(all.len(), 1, "{all:#?}");
        assert_eq!(all[0].status, "abandoned");
    }

    /// A national network of about 2,000 OSM ways and 2,900 km (Syria, 15 Dec: the take-over
    /// panel never finished): eight meandering main lines of 360 km cut into 1.5 km ways with
    /// nodes every 50 m, one of them double track, a passing loop every 20 km, and each line
    /// after the first leaving the first at a junction.
    fn national_network(tm: &LocalTm) -> Vec<ExistingRail> {
        let mut seed = 7u64;
        let mut rnd = move || {
            seed = seed
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            (seed >> 33) as f64 / (1u64 << 31) as f64
        };
        let (mut rails, mut next_way, mut next_node) = (vec![], 1i64, 1i64);
        let push = |pts: &[P2], nodes: Vec<i64>, rails: &mut Vec<ExistingRail>, id: &mut i64| {
            let mut r = way(
                *id,
                0,
                &pts.iter().map(|p| (p.x, p.y)).collect::<Vec<_>>(),
                tm,
            );
            r.nodes = nodes;
            rails.push(r);
            *id += 1;
        };
        let mut first: Vec<(i64, P2)> = vec![];
        for line in 0..8 {
            // The line's points: straights and curves of 600 m to 3 km radius.
            let (mut at, mut heading) = match line {
                0 => (P2::new(-180_000.0, 0.0), 0.0),
                _ => (first[line * 800].1, (line as f64 * 0.7).sin() * 1.4 + 1.6),
            };
            let mut pts: Vec<(i64, P2)> = vec![];
            if line > 0 {
                pts.push(first[line * 800]);
            } else {
                pts.push((next_node, at));
                next_node += 1;
            }
            let (mut turn, mut left) = (0.0, 0.0);
            while pts.len() < 7_200 {
                if left <= 0.0 {
                    let r = 600.0 + 2_400.0 * rnd();
                    turn = if rnd() < 0.5 {
                        0.0
                    } else {
                        (rnd() - 0.5).signum() * 50.0 / r
                    };
                    left = 500.0 + 3_000.0 * rnd();
                }
                heading += turn;
                left -= 50.0;
                at = at.add(P2::dir(heading).mul(50.0));
                pts.push((next_node, at));
                next_node += 1;
            }
            if line == 0 {
                first = pts.clone();
            }
            // Ways of 1.5 km, and the second track of line 1 4.5 m to the left.
            for c in 0..240 {
                let part = &pts[c * 30..=(c * 30 + 30).min(pts.len() - 1)];
                let p: Vec<P2> = part.iter().map(|x| x.1).collect();
                push(
                    &p,
                    part.iter().map(|x| x.0).collect(),
                    &mut rails,
                    &mut next_way,
                );
                if line == 1 {
                    let q: Vec<P2> = p
                        .iter()
                        .enumerate()
                        .map(|(k, x)| {
                            let d = p[(k + 1).min(p.len() - 1)]
                                .sub(p[k.saturating_sub(1)])
                                .unit();
                            x.add(d.left().mul(4.5))
                        })
                        .collect();
                    let n: Vec<i64> = (0..q.len() as i64)
                        .map(|k| 10_000_000 + c as i64 * 30 + k)
                        .collect();
                    push(&q, n, &mut rails, &mut next_way);
                }
            }
            // A passing loop every 20 km: 800 m beside the line, joined to it at both ends.
            for s in (200..7_000).step_by(400) {
                let p: Vec<P2> = (0..=16)
                    .map(|k| {
                        let (a, b) = (pts[s + k].1, pts[s + k + 1].1);
                        let off = if k == 0 || k == 16 { 0.0 } else { -4.5 };
                        a.add(b.sub(a).unit().left().mul(off))
                    })
                    .collect();
                let mut n: Vec<i64> = (0..17)
                    .map(|k| 20_000_000 + line as i64 * 1_000_000 + s as i64 * 20 + k)
                    .collect();
                n[0] = pts[s].0;
                n[16] = pts[s + 16].0;
                push(&p, n, &mut rails, &mut next_way);
            }
        }
        rails
    }

    /// Run with `cargo test --release -p rail-design -- --ignored national`: a measure, too slow
    /// for a debug build. Before 15 Dec the lines alone took more than three minutes; now 2 to 4 s
    /// for each filter, and about 2 s for the plan of stations and switches.
    #[test]
    #[ignore]
    fn a_national_network_is_taken_over_in_seconds() {
        let tm = LocalTm::new(O[0], O[1]);
        let rails = national_network(&tm);
        assert!(rails.len() > 1_900, "{}", rails.len());
        for through in [false, true] {
            let f = Filter {
                through,
                ..Default::default()
            };
            let t = std::time::Instant::now();
            let got = lines(&rails, &tm, &[], &f);
            let took = t.elapsed();
            eprintln!("through {through}: {} lines in {took:?}", got.len());
            // The double track is paired, the passing loops are not.
            assert!(got.iter().any(|l| l.tracks == 2));
            assert!(took.as_secs_f64() < 20.0, "{took:?}");
            if through {
                let plan_lines: Vec<crate::takeover_plan::PlanLine> =
                    serde_json::from_str(&serde_json::to_string(&got).unwrap()).unwrap();
                let t = std::time::Instant::now();
                crate::takeover_plan::plan(&plan_lines, &rails, &Default::default(), &tm);
                eprintln!("plan in {:?}", t.elapsed());
                assert!(t.elapsed().as_secs_f64() < 20.0);
            }
        }
    }

    #[test]
    fn the_mode_follows_kind_speed_and_usage() {
        let mut r = ExistingRail {
            kind: "rail".into(),
            usage: "main".into(),
            ..Default::default()
        };
        assert_eq!(proposed_mode(&r), RailMode::LongDistanceRail);
        r.maxspeed_kmh = Some(300.0);
        assert_eq!(proposed_mode(&r), RailMode::HighSpeedRail);
        r.kind = "tram".into();
        assert_eq!(proposed_mode(&r), RailMode::Tram);
    }
}
