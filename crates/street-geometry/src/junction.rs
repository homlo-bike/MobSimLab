//! Junction details for the map: sidewalk corners, the street ends where stop lines, crossings, signs
//! and signal heads go, and the traffic control OpenStreetMap maps.
//!
//! The junction itself stays one polygon. Its corners, where the sidewalks of two streets meet, are drawn
//! as pavement over it, so a sidewalk carries on round the corner instead of stopping at the junction's
//! edge. Where only one of the two streets has a sidewalk on that corner, the sidewalk turns the corner
//! and ends at the kerb of the street without one.
//!
//! Each street end ([`Approach`]) carries the shapes every control type could need; the web app picks the
//! ones of the control the junction has (traffic lights, two-way stop, all-way stop, priority crossings),
//! so changing a junction's control does not rebuild the streets.

use std::collections::HashMap;

use geom::{Angle, Distance, PolyLine, Pt2D, Ring};
use osm2streets::{Direction, Intersection, LaneSpec, LaneType, Road, StreetNetwork};
use serde::Serialize;
use street_routing::osm::{OsmData, Tags};

/// From the junction's edge back along the street: where a crossing starts and ends, m.
pub const CROSSING_FROM_M: f64 = 1.0;
/// See [`CROSSING_FROM_M`].
pub const CROSSING_TO_M: f64 = 4.0;
/// Where the stop line is, m back from the junction's edge (behind the crossing).
pub const STOP_LINE_M: f64 = 5.0;
/// Width of one zebra stripe and of the gap after it, m.
pub const ZEBRA_STRIPE_M: f64 = 0.5;
/// A sidewalk corner whose ends are not on the junction's outline joins them straight when they are closer than
/// this, m (the straight side of a T junction).
pub const MAX_STRAIGHT_CORNER_M: f64 = 40.0;
/// Stop signs and crossings mapped on a street up to this far from the junction belong to it, m.
pub const APPROACH_TAG_M: f64 = 30.0;

/// The traffic control OpenStreetMap maps at a junction.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Control {
    /// No lights or stop signs mapped: give way by the road rules.
    #[default]
    None,
    /// Traffic lights (`highway=traffic_signals`).
    Signals,
    /// Stop signs on the minor streets only (`highway=stop` on some approaches).
    TwoWayStop,
    /// Stop signs on every approach (`stop=all`, or `highway=stop` on every approach).
    AllWayStop,
}

/// One street where it meets a junction, looking into the junction. Paths and rings are `[lon, lat, …]`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Approach {
    /// OSM way of the street.
    pub way: i64,
    /// Across the street where it meets the junction, from the left kerb to the right kerb, sidewalks
    /// left out (2 points).
    pub across: Vec<f64>,
    /// The stop line, across the lanes coming into the junction, [`STOP_LINE_M`] back (2 points); empty
    /// on a one-way street leaving the junction.
    pub stop_line: Vec<f64>,
    /// The crossing, across the street from [`CROSSING_FROM_M`] to [`CROSSING_TO_M`] back (ring); empty
    /// unless the street has a sidewalk on both sides.
    pub crossing: Vec<f64>,
    /// The zebra stripes of a priority crossing (rings); empty as `crossing`.
    pub zebra: Vec<Vec<f64>>,
    /// Where a stop sign or signal head stands: at the kerb beside the lanes coming in, at the stop line
    /// (`[lon, lat]`); empty as `stop_line`.
    pub sign: Vec<f64>,
    /// Whether the street has a sidewalk on its left and right side here (looking into the junction).
    pub walk_left: bool,
    /// See `walk_left`.
    pub walk_right: bool,
    /// Whether OpenStreetMap maps a stop sign on this approach.
    pub osm_stop: bool,
}

/// What one road looks like at a junction, looking into it.
struct End<'a> {
    road: &'a Road,
    /// Centre line pointing into the junction.
    pl: PolyLine,
    /// Lanes left to right looking into the junction.
    lanes: Vec<&'a LaneSpec>,
    /// Whether each lane runs into the junction.
    incoming: Vec<bool>,
}

fn end_of<'a>(road: &'a Road, i: &Intersection) -> End<'a> {
    let into = road.dst_i == i.id;
    let pl = if into {
        road.center_line.clone()
    } else {
        road.center_line.reversed()
    };
    let mut lanes: Vec<&LaneSpec> = road.lane_specs_ltr.iter().collect();
    if !into {
        lanes.reverse();
    }
    let incoming = lanes
        .iter()
        .map(|l| (l.dir == Direction::Forward) == into)
        .collect();
    End {
        road,
        pl,
        lanes,
        incoming,
    }
}

/// A real sidewalk (or footway or shared path along the street); shoulders are walked on but are not one.
fn sidewalk(lt: LaneType) -> bool {
    matches!(
        lt,
        LaneType::Sidewalk | LaneType::Footway | LaneType::SharedUse
    )
}

/// Purpose: the sidewalk corners of a junction, as pavement rings in map space.
/// Inputs: the network; the junction. Output: one ring per corner between two streets where at least one
/// of them has a sidewalk on that side (two shoulders also make a corner, as osm2streets draws them).
/// Where only one has a sidewalk, the corner takes its width on both sides: the sidewalk turns the corner
/// and ends at the other street's kerb.
pub fn sidewalk_corners(net: &StreetNetwork, i: &Intersection) -> Vec<Ring> {
    let ends: Vec<End> = i
        .roads
        .iter()
        .filter_map(|r| net.roads.get(r))
        .filter(|r| r.lane_specs_ltr.len() > 1 && r.src_i != r.dst_i)
        .map(|r| end_of(r, i))
        .collect();
    if ends.len() < 2 {
        return Vec::new();
    }
    let ring = i.polygon.get_outer_ring();
    let mut out = Vec::new();
    // Roads are clockwise round the junction: the left side (looking in) of one road faces the right
    // side of the next.
    for k in 0..ends.len() {
        let one = &ends[k];
        let two = &ends[(k + 1) % ends.len()];
        if std::ptr::eq(one.road, two.road) {
            continue;
        }
        let (Some(a), Some(b)) = (one.lanes.first(), two.lanes.last()) else {
            continue;
        };
        let shoulders = a.lt == LaneType::Shoulder && b.lt == LaneType::Shoulder;
        let width = match (sidewalk(a.lt), sidewalk(b.lt)) {
            (true, true) => None,
            (true, false) => Some(a.width),
            (false, true) => Some(b.width),
            (false, false) if shoulders => None,
            (false, false) => continue,
        };
        let (wa, wb) = width.map_or((a.width, b.width), |w| (w, w));
        let (Ok(edge1), Ok(edge2)) = (
            one.pl.shift_left(one.road.half_width()),
            two.pl.shift_right(two.road.half_width()),
        ) else {
            continue;
        };
        let (Ok(inner1), Ok(inner2)) = (edge1.shift_right(wa), edge2.shift_left(wb)) else {
            continue;
        };
        let (c1, c2) = (edge1.last_pt(), edge2.last_pt());
        let mut pts = if c1 == c2 {
            vec![c1]
        } else if let Some(pl) = ring.get_shorter_slice_btwn(c1, c2) {
            pl.into_points()
        } else if c1.dist_to(c2) < Distance::meters(MAX_STRAIGHT_CORNER_M) {
            // Not on the junction's outline (the straight side of a T junction): straight across.
            vec![c1, c2]
        } else {
            continue;
        };
        pts.push(inner2.last_pt());
        if let Some(meet) = inner1
            .last_line()
            .infinite()
            .intersection(&inner2.last_line().infinite())
        {
            if i.polygon.contains_pt(meet) {
                pts.push(meet);
            }
        }
        pts.push(inner1.last_pt());
        pts.push(pts[0]);
        if let Ok(r) = Ring::deduping_new(pts) {
            out.push(r);
        }
    }
    out
}

/// Where a point lies across and along a street end: `side` m right of the left kerb (of the whole
/// street), `back` m back from the junction's edge.
struct Frame {
    end: Pt2D,
    back: Angle,
    right: Angle,
    half: f64,
}

impl Frame {
    fn at(&self, side: f64, back: f64) -> Pt2D {
        self.end
            .project_away(Distance::meters(back), self.back)
            .project_away(Distance::meters(side - self.half), self.right)
    }
}

/// Purpose: the street ends of a junction with the shapes of every control type.
/// Inputs: the network; the junction; whether OSM maps a stop sign on each way's approach (by OSM way).
/// Output: one [`Approach`] per street that carries traffic (footways left out).
/// The shapes are drawn in map space; `flat` turns them into `[lon, lat, …]`.
pub fn approaches(
    net: &StreetNetwork,
    i: &Intersection,
    stops: &HashMap<i64, bool>,
    flat: impl Fn(&[Pt2D]) -> Vec<f64>,
) -> Vec<Approach> {
    let mut out = Vec::new();
    for road in i.roads.iter().filter_map(|r| net.roads.get(r)) {
        if road.is_footway() || road.src_i == road.dst_i {
            continue;
        }
        let e = end_of(road, i);
        let way = road.osm_ids.first().map(|id| id.0).unwrap_or(0);
        let line = e.pl.last_line();
        let total = road.total_width().inner_meters();
        let frame = Frame {
            end: e.pl.last_pt(),
            back: line.angle().opposite(),
            right: line.angle().rotate_degs(90.0),
            half: total / 2.0,
        };
        // Short streets: everything moves up so that it stays in the first half of the street.
        let room = (road.center_line.length().inner_meters() / 2.0 / (STOP_LINE_M + 0.5)).min(1.0);
        let walkish = |l: &LaneSpec| l.lt.is_walkable() || matches!(l.lt, LaneType::Buffer(_));
        let mut offsets = Vec::with_capacity(e.lanes.len() + 1);
        let mut o = 0.0;
        offsets.push(0.0);
        for l in &e.lanes {
            o += l.width.inner_meters();
            offsets.push(o);
        }
        let first = e.lanes.iter().position(|l| !walkish(l));
        let last = e.lanes.iter().rposition(|l| !walkish(l));
        let (Some(first), Some(last)) = (first, last) else {
            continue;
        };
        let (left, right) = (offsets[first], offsets[last + 1]);
        let walk_left = e.lanes[..first].iter().any(|l| sidewalk(l.lt));
        let walk_right = e.lanes[last + 1..].iter().any(|l| sidewalk(l.lt));
        let vehicles = |l: &LaneSpec| {
            matches!(
                l.lt,
                LaneType::Driving | LaneType::Bus | LaneType::Biking | LaneType::SharedLeftTurn
            )
        };
        let entry: Vec<usize> = (0..e.lanes.len())
            .filter(|&k| e.incoming[k] && vehicles(e.lanes[k]))
            .collect();
        let pts = |ps: &[Pt2D]| flat(ps);
        let stop = STOP_LINE_M * room;
        let (stop_line, sign) = match (entry.first(), entry.last()) {
            (Some(&a), Some(&b)) => {
                let (l, r) = (offsets[a], offsets[b + 1]);
                // The sign stands at the kerb on the outer side of the lanes coming in.
                let mid = (left + right) / 2.0;
                let outer = if (l - mid).abs() > (r - mid).abs() {
                    l - 0.8
                } else {
                    r + 0.8
                };
                (
                    pts(&[frame.at(l, stop), frame.at(r, stop)]),
                    pts(&[frame.at(outer, stop)]),
                )
            }
            _ => (Vec::new(), Vec::new()),
        };
        let (from, to) = (CROSSING_FROM_M * room, CROSSING_TO_M * room);
        let (crossing, zebra) = if walk_left && walk_right {
            let band = pts(&[
                frame.at(left, from),
                frame.at(right, from),
                frame.at(right, to),
                frame.at(left, to),
                frame.at(left, from),
            ]);
            let mut stripes = Vec::new();
            let mut s = left + ZEBRA_STRIPE_M / 2.0;
            while s + ZEBRA_STRIPE_M <= right {
                let t = s + ZEBRA_STRIPE_M;
                stripes.push(pts(&[
                    frame.at(s, from),
                    frame.at(t, from),
                    frame.at(t, to),
                    frame.at(s, to),
                    frame.at(s, from),
                ]));
                s += 2.0 * ZEBRA_STRIPE_M;
            }
            (band, stripes)
        } else {
            (Vec::new(), Vec::new())
        };
        out.push(Approach {
            way,
            across: pts(&[frame.at(left, 0.0), frame.at(right, 0.0)]),
            stop_line,
            crossing,
            zebra,
            sign,
            walk_left,
            walk_right,
            osm_stop: stops.get(&way).copied().unwrap_or(false),
        });
    }
    out
}

/// What OpenStreetMap maps at and around one junction.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Mapped {
    /// Ways with a stop sign on their approach (or every way, for a stop sign on the junction node).
    pub stops: HashMap<i64, bool>,
    /// `stop=all` on a stop sign here.
    pub all_way: bool,
    /// A zebra crossing on any approach.
    pub zebra: bool,
}

fn is_stop(t: &Tags) -> bool {
    t.get("highway").map(String::as_str) == Some("stop")
}

fn is_zebra(t: &Tags) -> bool {
    let v = |k: &str| t.get(k).map(String::as_str);
    v("crossing") == Some("zebra")
        || v("crossing_ref") == Some("zebra")
        || v("crossing:markings") == Some("zebra")
        || (v("highway") == Some("crossing") && v("crossing") == Some("uncontrolled"))
}

fn metres(a: (f64, f64), b: (f64, f64)) -> f64 {
    let k = 111_320.0;
    let dx = (b.0 - a.0) * k * ((a.1 + b.1) / 2.0).to_radians().cos();
    let dy = (b.1 - a.1) * k;
    dx.hypot(dy)
}

/// Purpose: the stop signs and zebra crossings OSM maps at a junction and on its streets up to
/// [`APPROACH_TAG_M`] away (before the next junction).
/// Inputs: the OSM data; the junction's OSM nodes; the ways that meet there.
pub fn mapped(data: &Index, nodes: &[i64], ways: &[i64]) -> Mapped {
    let mut m = Mapped::default();
    for n in nodes {
        if let Some((_, t)) = data.nodes.get(n) {
            if is_stop(t) {
                m.all_way |= t.get("stop").map(String::as_str) == Some("all");
                for w in ways {
                    m.stops.insert(*w, true);
                }
            }
            m.zebra |= is_zebra(t);
        }
    }
    for w in ways {
        let Some(list) = data.ways.get(w) else {
            continue;
        };
        for (idx, _) in list.iter().enumerate().filter(|(_, n)| nodes.contains(n)) {
            for step in [-1_isize, 1] {
                let (mut j, mut dist) = (idx as isize, 0.0);
                while let (Some(a), Some(b)) = (
                    list.get(j as usize),
                    usize::try_from(j + step).ok().and_then(|x| list.get(x)),
                ) {
                    let (Some(pa), Some(pb)) = (data.nodes.get(a), data.nodes.get(b)) else {
                        break;
                    };
                    dist += metres(pa.0, pb.0);
                    if dist > APPROACH_TAG_M || data.uses.get(b).copied().unwrap_or(0) > 1 {
                        break;
                    }
                    if is_stop(&pb.1) {
                        m.stops.insert(*w, true);
                        m.all_way |= pb.1.get("stop").map(String::as_str) == Some("all");
                    }
                    m.zebra |= is_zebra(&pb.1);
                    j += step;
                }
            }
        }
    }
    m
}

/// The OSM data by id, for [`mapped`].
#[derive(Debug, Default)]
pub struct Index {
    nodes: HashMap<i64, ((f64, f64), Tags)>,
    ways: HashMap<i64, Vec<i64>>,
    uses: HashMap<i64, usize>,
}

impl Index {
    /// Purpose: index the nodes (position, tags) and ways (node lists) of `data`, and count the ways
    /// each node is on (a node on two ways or more is a junction).
    pub fn new(data: &OsmData) -> Index {
        let mut uses: HashMap<i64, usize> = HashMap::new();
        for w in &data.ways {
            let mut seen: Vec<i64> = w.nodes.clone();
            seen.sort_unstable();
            seen.dedup();
            for n in seen {
                *uses.entry(n).or_default() += 1;
            }
        }
        Index {
            nodes: data
                .nodes
                .iter()
                .map(|n| (n.id, ((n.lon, n.lat), n.tags.clone())))
                .collect(),
            ways: data.ways.iter().map(|w| (w.id, w.nodes.clone())).collect(),
            uses,
        }
    }
}
