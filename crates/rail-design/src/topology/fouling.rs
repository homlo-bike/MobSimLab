//! Fouling points: where a train on one route from a switch point is clear of the others.

use super::{length, outward, passes_through, rd, FoulingPoint, NodeAt, Seg};
use crate::design::Design;
use crate::geom::{with_headings, BBox, P2};
use std::collections::BTreeMap;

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

/// Purpose: the fouling points of a switch: along each section leaving one of its switch points,
/// the last place within the clearance marker distance of the switch point's other routes.
/// Inputs: the segments, the nodes, the joins a train runs straight through, and the switch.
pub(super) fn fouling_points(
    dz: &Design,
    segs: &[Seg],
    nodes: &[NodeAt],
    next_at: &BTreeMap<(usize, usize), (usize, usize)>,
    sw: &crate::switch::SwitchGeo,
) -> Vec<FoulingPoint> {
    let cm = dz.track_params(sw.track).clearance_marker_m;
    let prefix = format!("w{}.", sw.id);
    let mut out = Vec::new();
    for n in nodes
        .iter()
        .filter(|n| n.2.len() > 2 && n.0.starts_with(&prefix) && !n.0.contains(".p"))
    {
        let walks: Vec<Walk> =
            n.2.iter()
                .map(|e| walk(segs, *e, next_at, FOULING_SEARCH_M))
                .collect();
        // Routes a train passes from one into the other are the same track, not a
        // conflict: the approach to a switch point fouls neither of its legs.
        let dirs: Vec<P2> =
            n.2.iter()
                .map(|e| outward(&segs[e.0].pts, e.1 == 0))
                .collect();
        let through: Vec<Vec<bool>> = dirs
            .iter()
            .map(|a| dirs.iter().map(|b| passes_through(*a, *b)).collect())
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
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_segments_near_a_stretch_leave_out_none_within_reach() {
        // A long winding route, as a section of a national line has, and a stretch beside part of it.
        let route: Vec<P2> = (0..5000)
            .map(|i| {
                let x = f64::from(i) * 7.0;
                P2::new(x, 300.0 * (x / 900.0).sin())
            })
            .collect();
        let blocks = block_boxes(&route);
        let within = 3.5;
        let whole = |q: P2| {
            route
                .windows(2)
                .map(|w| dist2_to_segment(q, w[0], w[1]))
                .fold(f64::INFINITY, f64::min)
        };
        for (from, side) in [
            (0.0, 2.0),
            (4_321.0, -3.0),
            (20_000.0, 3.4),
            (34_990.0, 60.0),
        ] {
            let stretch: Vec<P2> = (0..=400)
                .map(|i| {
                    let x = from + f64::from(i) * 0.5;
                    P2::new(x, 300.0 * (x / 900.0).sin() + side)
                })
                .collect();
            let mut close = Vec::new();
            segments_near(
                &route,
                &blocks,
                &BBox::of(stretch.iter().copied()),
                within,
                &mut close,
            );
            assert!(close.len() < 200, "{} segments kept", close.len());
            for q in stretch {
                let near = close
                    .iter()
                    .map(|w| dist2_to_segment(q, w[0], w[1]))
                    .fold(f64::INFINITY, f64::min);
                // Whether the route is within reach is the same, and so is how near it is there.
                assert_eq!(near.sqrt() < within, whole(q).sqrt() < within);
                if whole(q).sqrt() < within {
                    assert_eq!(near, whole(q));
                }
            }
        }
    }
}
