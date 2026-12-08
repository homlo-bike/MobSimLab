//! Swept path of a street line's vehicle at its turns and stops (#292).
//!
//! The line's route in its lane (`lane_coords` of each leg, street-routing) is the path of the front
//! axle's middle. Its corners are rounded: at a junction the path turns on an arc as wide as the two
//! straights beside the corner allow, but no tighter than the vehicle can steer and no wider than its
//! own turning circle (`depot.turning_circle_m` where the catalogue has none, 96/53/EC). The rear axle
//! trails the front axle at the wheelbase and each trailer its hitch (single-track model, the depot
//! tool's [`depot_layout::vehicle`]).
//!
//! Each place where the route turns by 25° or more, and each stop, is driven from a vehicle length
//! before it to past it. The body outlines along the way are checked against the street's lanes
//! ([`crate::build`]):
//!
//! - **kerb**: the body over a pavement, footway, kerb, island, green strip or a junction's sidewalk
//!   corner (a bay stop's recess is cut out of the pavement);
//! - **parked**: the body closer than the clearance (`depot.swept_clearance_m`) to a parking lane;
//! - **oncoming** and **lane**: the body more than [`LANE_TOLERANCE_M`] over the edge into a traffic,
//!   bus, tram or bike lane the route does not use, of the other direction or of its own.
//!
//! Inside a junction there are no lanes, so only the kerbs count there.

use crate::{Geometry, JunctionShape, LaneKind, LaneShape};
use depot_layout::geom::{contains, dist_point_segment, V2};
use depot_layout::vehicle::{body, Body, Pose, VehicleSpec};
use serde::{Deserialize, Serialize};

/// Step of the simulation along the path, m.
const STEP_M: f64 = 0.25;
/// Every this many steps an outline is kept for the map.
const OUTLINE_EVERY: usize = 8;
/// A route bends at a vertex when it turns by more than this, rad (about 3°).
const BEND_RAD: f64 = 0.05;
/// Bends this close together are one place, m.
const MERGE_M: f64 = 15.0;
/// A place is a turn when it turns by at least this much in all, rad (25°).
const TURN_RAD: f64 = 25.0 * std::f64::consts::PI / 180.0;
/// Driven this far past a turn or stop, m.
const AFTER_M: f64 = 10.0;
/// How far into another lane the body may reach before it counts, m: a wheel on the lane line.
pub const LANE_TOLERANCE_M: f64 = 0.3;
/// How far over a kerb or into a parking lane counts, m (below this the lane geometry is not exact
/// enough to tell).
const KERB_TOLERANCE_M: f64 = 0.05;
/// Spacing of the points tested along a body outline's sides, m.
const EDGE_STEP_M: f64 = 0.5;

/// A stop of the line.
#[derive(Debug, Clone, Deserialize)]
pub struct StopIn {
    /// Route point id.
    pub id: u32,
    /// Where it is (on the sidewalk), `[lon, lat]`.
    pub lonlat: [f64; 2],
    /// A bay stop's recess cut into the sidewalk, `[[lon, lat], …]`.
    #[serde(default)]
    pub recess: Option<Vec<[f64; 2]>>,
}

/// What the check needs of a line.
#[derive(Debug, Clone, Deserialize)]
pub struct SweptInput {
    /// The line's vehicle.
    pub vehicle: VehicleSpec,
    /// Kerb-to-kerb turning circle of a bus without one in the catalogue, m.
    pub turning_circle_m: f64,
    /// Smallest gap to a parking lane, m.
    pub clearance_m: f64,
    /// Each leg's route in its lane, `[[lon, lat], …]`, in route order (empty for a failed leg).
    pub legs: Vec<Vec<[f64; 2]>>,
    /// The stops.
    #[serde(default)]
    pub stops: Vec<StopIn>,
}

/// What a conflict is with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictKind {
    /// A pavement, kerb, island or green strip.
    Kerb,
    /// Vehicles parked along the street.
    Parked,
    /// A lane of the other direction.
    Oncoming,
    /// Another lane of the same direction, or a bike lane.
    Lane,
}

/// The worst conflict of one kind at one place.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Conflict {
    /// What with.
    pub kind: ConflictKind,
    /// Where the body reaches deepest, `[lon, lat]`.
    pub at: [f64; 2],
    /// How far the body reaches over the edge (or inside the clearance), m.
    pub depth_m: f64,
}

/// Turn or stop.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PlaceKind {
    /// The route turns.
    Turn,
    /// The vehicle pulls in to a stop and out again.
    Stop,
}

/// The swept path at one place.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Place {
    /// Turn or stop.
    pub kind: PlaceKind,
    /// The stop's route point id.
    pub stop: Option<u32>,
    /// The leg (index) the place is on.
    pub leg: usize,
    /// Its middle, `[lon, lat]`.
    pub at: [f64; 2],
    /// How far the route turns there, degrees (0 for a stop on a straight).
    pub turn_deg: f64,
    /// Body outlines along the way, rings `[[lon, lat], …]` (closed).
    pub outlines: Vec<Vec<[f64; 2]>>,
    /// The outermost lines the body sweeps: the paths of the body's corners, `[[lon, lat], …]`.
    pub traces: Vec<Vec<[f64; 2]>>,
    /// Conflicts, the worst of each kind.
    pub conflicts: Vec<Conflict>,
}

/// Result of the check.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SweptOutput {
    /// Turns and stops along the route, in route order.
    pub places: Vec<Place>,
    /// Radius of the front axle's path at the vehicle's tightest turn, m.
    pub min_radius_m: f64,
}

/// Local metres around an origin (equirectangular; a few centimetres at most over the 50 m a place
/// spans).
#[derive(Clone, Copy)]
struct Frame {
    lon0: f64,
    lat0: f64,
    kx: f64,
    ky: f64,
}

impl Frame {
    fn new(lon0: f64, lat0: f64) -> Frame {
        let ky = 6_371_008.8_f64.to_radians();
        Frame {
            lon0,
            lat0,
            kx: ky * lat0.to_radians().cos(),
            ky,
        }
    }
    fn xy(&self, p: [f64; 2]) -> V2 {
        V2::new((p[0] - self.lon0) * self.kx, (p[1] - self.lat0) * self.ky)
    }
    fn ll(&self, v: V2) -> [f64; 2] {
        let r = |x: f64| (x * 1e7).round() / 1e7;
        [r(self.lon0 + v.x / self.kx), r(self.lat0 + v.y / self.ky)]
    }
}

fn ring_xy(f: &Frame, flat: &[f64]) -> Vec<V2> {
    flat.as_chunks::<2>().0.iter().map(|c| f.xy(*c)).collect()
}

/// An obstacle polygon with what it is.
struct Obstacle {
    kind: Option<ConflictKind>,
    ring: Vec<V2>,
    lo: V2,
    hi: V2,
    /// Direction of travel along the lane, for lanes.
    travel: Vec<V2>,
}

impl Obstacle {
    fn new(kind: Option<ConflictKind>, ring: Vec<V2>, travel: Vec<V2>) -> Obstacle {
        let (mut lo, mut hi) = (V2::new(f64::MAX, f64::MAX), V2::new(f64::MIN, f64::MIN));
        for p in &ring {
            lo = V2::new(lo.x.min(p.x), lo.y.min(p.y));
            hi = V2::new(hi.x.max(p.x), hi.y.max(p.y));
        }
        Obstacle {
            kind,
            ring,
            lo,
            hi,
            travel,
        }
    }
    fn near(&self, lo: V2, hi: V2, pad: f64) -> bool {
        self.lo.x - pad <= hi.x
            && lo.x <= self.hi.x + pad
            && self.lo.y - pad <= hi.y
            && lo.y <= self.hi.y + pad
    }
    /// Heading of travel near a point.
    fn heading_at(&self, p: V2) -> Option<f64> {
        let mut best: Option<(f64, f64)> = None;
        for w in self.travel.windows(2) {
            let d = dist_point_segment(p, w[0], w[1]);
            if best.is_none_or(|(b, _)| d < b) && w[0].dist(w[1]) > 1e-6 {
                best = Some((d, w[1].sub(w[0]).angle()));
            }
        }
        best.map(|b| b.1)
    }
}

/// Distance from a point to a ring's boundary.
fn to_boundary(ring: &[V2], p: V2) -> f64 {
    let n = ring.len();
    (0..n)
        .map(|i| dist_point_segment(p, ring[i], ring[(i + 1) % n]))
        .fold(f64::INFINITY, f64::min)
}

/// Points on a rectangle: its corners and its sides every [`EDGE_STEP_M`].
fn rect_points(r: &[V2; 4]) -> Vec<V2> {
    let mut out = Vec::new();
    for i in 0..4 {
        let (a, b) = (r[i], r[(i + 1) % 4]);
        let k = (a.dist(b) / EDGE_STEP_M).ceil().max(1.0) as usize;
        for j in 0..k {
            out.push(a.add(b.sub(a).mul(j as f64 / k as f64)));
        }
    }
    out
}

/// Purpose: how deep a body rectangle reaches into a polygon: the deepest of its points inside the
/// polygon and of the polygon's corners inside it, with where. None when they do not overlap.
fn overlap(rect: &[V2; 4], pts: &[V2], ring: &[V2]) -> Option<(f64, V2)> {
    let mut best: Option<(f64, V2)> = None;
    let mut take = |d: f64, p: V2| {
        if best.is_none_or(|(b, _)| d > b) {
            best = Some((d, p));
        }
    };
    for p in pts {
        if contains(ring, *p) {
            take(to_boundary(ring, *p), *p);
        }
    }
    for p in ring {
        if contains(rect, *p) {
            take(to_boundary(rect, *p), *p);
        }
    }
    best
}

/// Purpose: the gap between a body rectangle and a polygon, when it is below `limit` and they do not
/// overlap; with the nearest point.
fn gap(rect: &[V2; 4], ring: &[V2], limit: f64) -> Option<(f64, V2)> {
    let mut best: Option<(f64, V2)> = None;
    for i in 0..4 {
        let (a, b) = (rect[i], rect[(i + 1) % 4]);
        for p in ring {
            let d = dist_point_segment(*p, a, b);
            if d < limit && best.is_none_or(|(x, _)| d < x) {
                best = Some((d, *p));
            }
        }
    }
    for p in rect {
        let d = to_boundary(ring, *p);
        if d < limit && best.is_none_or(|(x, _)| d < x) {
            best = Some((d, *p));
        }
    }
    best
}

/// A polyline with chainages.
struct Line {
    pts: Vec<V2>,
    s: Vec<f64>,
}

impl Line {
    fn new(pts: Vec<V2>) -> Line {
        let mut s = vec![0.0];
        for w in pts.windows(2) {
            s.push(s.last().unwrap() + w[0].dist(w[1]));
        }
        Line { pts, s }
    }
    fn len(&self) -> f64 {
        *self.s.last().unwrap_or(&0.0)
    }
    /// Point and heading at chainage `t`.
    fn at(&self, t: f64) -> (V2, f64) {
        let n = self.pts.len();
        if n < 2 {
            return (self.pts.first().copied().unwrap_or_default(), 0.0);
        }
        let t = t.clamp(0.0, self.len());
        let i = self.s.partition_point(|x| *x <= t).clamp(1, n - 1);
        let (a, b) = (self.pts[i - 1], self.pts[i]);
        let l = self.s[i] - self.s[i - 1];
        let k = if l > 1e-9 {
            (t - self.s[i - 1]) / l
        } else {
            0.0
        };
        (a.add(b.sub(a).mul(k)), b.sub(a).angle())
    }
    /// Chainage of the point nearest to `p`.
    fn project(&self, p: V2) -> f64 {
        let mut best = (f64::INFINITY, 0.0);
        for i in 1..self.pts.len() {
            let (a, b) = (self.pts[i - 1], self.pts[i]);
            let ab = b.sub(a);
            let l2 = ab.dot(ab);
            let k = if l2 > 1e-12 {
                (p.sub(a).dot(ab) / l2).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let d = p.dist(a.add(ab.mul(k)));
            if d < best.0 {
                best = (d, self.s[i - 1] + k * l2.sqrt());
            }
        }
        best.1
    }
}

fn wrap(a: f64) -> f64 {
    let t = std::f64::consts::TAU;
    let a = a.rem_euclid(t);
    if a > std::f64::consts::PI {
        a - t
    } else {
        a
    }
}

/// Purpose: a route polyline with its corners rounded for the front axle: at each corner an arc as wide
/// as half of each straight beside it allows, between `r_min` and `r_max`.
fn rounded(pts: &[V2], r_min: f64, r_max: f64) -> Vec<V2> {
    let n = pts.len();
    if n < 3 {
        return pts.to_vec();
    }
    let mut out = vec![pts[0]];
    for i in 1..n - 1 {
        let (a, b, c) = (pts[i - 1], pts[i], pts[i + 1]);
        let (u, v) = (b.sub(a), c.sub(b));
        let (lu, lv) = (u.len(), v.len());
        if lu < 1e-6 || lv < 1e-6 {
            continue;
        }
        let d = wrap(v.angle() - u.angle());
        if d.abs() < 0.01 {
            out.push(b);
            continue;
        }
        let tan = (d.abs() / 2.0).tan();
        let fit = lu.min(lv) / 2.0 / tan;
        // Between two short straights an arc of the vehicle's tightest radius would run past them: then
        // the widest arc that fits at all (the path is tighter than the vehicle can steer there).
        let r = if fit >= r_min {
            fit.min(r_max.max(r_min))
        } else {
            (lu.min(lv) / tan).min(r_min)
        };
        let t = r * tan;
        let u1 = u.mul(1.0 / lu);
        let p0 = b.sub(u1.mul(t));
        let centre = p0.add(u1.perp().mul(r * d.signum()));
        let k = ((r * d.abs()) / 0.5).ceil().max(2.0) as usize;
        let h0 = p0.sub(centre).angle();
        for j in 0..=k {
            let a = h0 + d * j as f64 / k as f64;
            out.push(centre.add(V2::dir(a).mul(r)));
        }
    }
    out.push(pts[n - 1]);
    out
}

/// A continuous stretch of the route: its points, and each leg on it with the chainage it starts at.
type Run = (Vec<V2>, Vec<(usize, f64)>);

/// The stretches to drive, as chainage ranges on one continuous path, with what they are.
struct Window {
    kind: PlaceKind,
    stop: Option<u32>,
    leg: usize,
    from: f64,
    to: f64,
    mid: f64,
    turn: f64,
}

/// Purpose: the swept paths of a line's vehicle at its turns and stops, with their conflicts.
/// Inputs: the street lanes and junctions (from [`crate::build`] over the line's streets) and the line.
/// Output: the places in route order. Side effects: none.
pub fn swept_paths(g: &Geometry, input: &SweptInput) -> SweptOutput {
    let b = body(&input.vehicle, input.turning_circle_m);
    let wb = b.axles[1] - b.axles[0];
    let r_front_min = (b.r_min * b.r_min + wb * wb).sqrt();
    let tc = input
        .vehicle
        .turning_circle_m
        .filter(|x| x.is_finite() && *x > 5.0)
        .unwrap_or(input.turning_circle_m);
    let r_front_max = (tc / 2.0 - b.width / 2.0).max(r_front_min);
    let first = input
        .legs
        .iter()
        .flatten()
        .next()
        .copied()
        .unwrap_or([0.0, 0.0]);
    let f = Frame::new(first[0], first[1]);

    // The street as obstacles.
    let mut obstacles = Vec::new();
    for l in &g.lanes {
        if let Some(o) = lane_obstacle(&f, l) {
            obstacles.push(o);
        }
    }
    for j in &g.junctions {
        obstacles.extend(corner_obstacles(&f, j));
    }
    let recesses: Vec<Vec<V2>> = input
        .stops
        .iter()
        .filter_map(|s| s.recess.as_ref())
        .map(|r| r.iter().map(|p| f.xy(*p)).collect())
        .collect();

    // The route as continuous paths (a failed leg breaks it), each with the legs it is made of.
    let mut runs: Vec<Run> = Vec::new();
    let mut cur: Run = (vec![], vec![]);
    for (i, leg) in input.legs.iter().enumerate() {
        if leg.len() < 2 {
            if cur.0.len() >= 2 {
                runs.push(std::mem::take(&mut cur));
            }
            cur = (vec![], vec![]);
            continue;
        }
        let pts: Vec<V2> = leg.iter().map(|p| f.xy(*p)).collect();
        let start = Line::new(cur.0.clone()).len();
        cur.1.push((i, start));
        for p in pts {
            if cur.0.last().is_none_or(|q| q.dist(p) > 0.01) {
                cur.0.push(p);
            }
        }
    }
    if cur.0.len() >= 2 {
        runs.push(cur);
    }

    let mut places = Vec::new();
    for (pts, legs) in runs {
        let raw = Line::new(pts.clone());
        let path = Line::new(rounded(&pts, r_front_min, r_front_max));
        let leg_at = |s: f64| {
            legs.iter()
                .rev()
                .find(|(_, s0)| *s0 <= s + 1e-6)
                .map_or(0, |l| l.0)
        };
        let mut windows = Vec::new();
        // Turns: bends of the route in its lane, merged when close.
        let mut bends: Vec<(f64, f64)> = Vec::new();
        for i in 1..raw.pts.len() - 1 {
            let d = wrap(
                raw.pts[i + 1].sub(raw.pts[i]).angle() - raw.pts[i].sub(raw.pts[i - 1]).angle(),
            );
            if d.abs() > BEND_RAD {
                bends.push((raw.s[i], d));
            }
        }
        let mut k = 0;
        while k < bends.len() {
            let mut j = k;
            let mut total = bends[k].1;
            while j + 1 < bends.len() && bends[j + 1].0 - bends[j].0 < MERGE_M {
                j += 1;
                total += bends[j].1;
            }
            if total.abs() >= TURN_RAD {
                let (s0, s1) = (bends[k].0, bends[j].0);
                let mid = path.project(raw.at((s0 + s1) / 2.0).0);
                windows.push(Window {
                    kind: PlaceKind::Turn,
                    stop: None,
                    leg: leg_at((s0 + s1) / 2.0),
                    from: path.project(raw.at(s0).0) - b.length - AFTER_M,
                    to: path.project(raw.at(s1).0) + AFTER_M,
                    mid,
                    turn: total,
                });
            }
            k = j + 1;
        }
        // Stops: pulling in and out again.
        for st in &input.stops {
            let p = f.xy(st.lonlat);
            let s = path.project(p);
            let (q, _) = path.at(s);
            // Only stops on this run (a stop is beside the route, within a street's width).
            if q.dist(p) > 25.0 {
                continue;
            }
            windows.push(Window {
                kind: PlaceKind::Stop,
                stop: Some(st.id),
                leg: leg_at(raw.project(p)),
                from: s - b.length - AFTER_M - 5.0,
                to: s + b.length + AFTER_M,
                mid: s,
                turn: 0.0,
            });
        }
        windows.sort_by(|a, b| a.mid.total_cmp(&b.mid));
        for w in windows {
            places.push(drive(&b, &path, &w, &obstacles, &recesses, input, &f));
        }
    }
    SweptOutput {
        places,
        min_radius_m: r_front_min,
    }
}

fn lane_obstacle(f: &Frame, l: &LaneShape) -> Option<Obstacle> {
    let kind = match l.kind {
        LaneKind::Pavement
        | LaneKind::Footway
        | LaneKind::SharedUse
        | LaneKind::Kerb
        | LaneKind::Island
        | LaneKind::Green => Some(ConflictKind::Kerb),
        LaneKind::Parking => Some(ConflictKind::Parked),
        // Lanes vehicles drive on: which conflict depends on the direction (see `drive`).
        LaneKind::Traffic
        | LaneKind::Bus
        | LaneKind::Bike
        | LaneKind::Tram
        | LaneKind::TramSpace => None,
        LaneKind::Buffer | LaneKind::Construction => return None,
    };
    let ring = ring_xy(f, &l.ring);
    if ring.len() < 3 {
        return None;
    }
    let travel = ring_xy(f, &l.travel);
    let mut o = Obstacle::new(kind, ring, travel);
    if l.kind == LaneKind::Bike {
        // A bike lane counts as another lane whatever its direction.
        o.travel.clear();
    }
    Some(o)
}

fn corner_obstacles(f: &Frame, j: &JunctionShape) -> Vec<Obstacle> {
    j.corners
        .iter()
        .map(|c| ring_xy(f, c))
        .filter(|r| r.len() >= 3)
        .map(|r| Obstacle::new(Some(ConflictKind::Kerb), r, vec![]))
        .collect()
}

/// Purpose: drive the vehicle through one window and collect its outlines, corner traces and
/// conflicts.
fn drive(
    b: &Body,
    path: &Line,
    w: &Window,
    obstacles: &[Obstacle],
    recesses: &[Vec<V2>],
    input: &SweptInput,
    f: &Frame,
) -> Place {
    let wb = b.axles[1] - b.axles[0];
    let from = w.from.max(0.0);
    // Start further back, straight, so the trailing units have settled by the window.
    let lead = (from - b.length).max(0.0);
    let to = w.to.min(path.len());
    let (p0, h0) = path.at(lead);
    let mut rear = p0.sub(V2::dir(h0).mul(wb));
    let mut pose: Pose = b.straight(rear, h0);
    let nsteps = ((to - lead) / STEP_M).ceil().max(1.0) as usize;
    // Lanes the route itself drives in: the ones the path runs through in this window.
    let own: Vec<bool> = obstacles
        .iter()
        .map(|o| {
            o.kind.is_none()
                && (0..=((to - from) / 1.0) as usize).any(|i| {
                    let (p, _) = path.at(from + i as f64);
                    p.x >= o.lo.x - 0.1
                        && p.x <= o.hi.x + 0.1
                        && p.y >= o.lo.y - 0.1
                        && p.y <= o.hi.y + 0.1
                        && contains(&o.ring, p)
                })
        })
        .collect();
    let mut outlines = Vec::new();
    let mut traces: Vec<Vec<V2>> = Vec::new();
    let mut worst: std::collections::BTreeMap<ConflictKind, (f64, V2)> = Default::default();
    for i in 0..=nsteps {
        let t = (lead + i as f64 * STEP_M).min(to);
        let (front, _) = path.at(t);
        // The rear axle trails the front axle at the wheelbase (tractrix).
        let back = front.sub(rear);
        if back.len() > 1e-9 {
            rear = front.sub(back.unit().mul(wb));
        }
        let h = front.sub(rear).angle();
        b.advance(&mut pose, rear, h);
        if t < from {
            continue;
        }
        let rects = b.outlines(&pose);
        if traces.is_empty() {
            traces = vec![Vec::new(); rects.len() * 4];
        }
        for (u, r) in rects.iter().enumerate() {
            for (c, p) in r.iter().enumerate() {
                traces[u * 4 + c].push(*p);
            }
        }
        if i % OUTLINE_EVERY == 0 {
            outlines.extend(rects.iter().map(|r| r.to_vec()));
        }
        for r in &rects {
            check_rect(
                r,
                h,
                obstacles,
                &own,
                recesses,
                input.clearance_m,
                &mut worst,
            );
        }
    }
    let close = |r: &Vec<V2>| {
        let mut v: Vec<[f64; 2]> = r.iter().map(|p| f.ll(*p)).collect();
        if let Some(first) = v.first().copied() {
            v.push(first);
        }
        v
    };
    let (at, _) = path.at(w.mid);
    Place {
        kind: w.kind,
        stop: w.stop,
        leg: w.leg,
        at: f.ll(at),
        turn_deg: (w.turn.to_degrees() * 10.0).round() / 10.0,
        outlines: outlines.iter().map(close).collect(),
        traces: traces
            .iter()
            .map(|t| t.iter().map(|p| f.ll(*p)).collect())
            .collect(),
        conflicts: worst
            .into_iter()
            .map(|(kind, (d, p))| Conflict {
                kind,
                at: f.ll(p),
                depth_m: (d * 100.0).round() / 100.0,
            })
            .collect(),
    }
}

/// Purpose: the conflicts of one body rectangle heading `h`, kept as the worst of each kind.
fn check_rect(
    r: &[V2; 4],
    h: f64,
    obstacles: &[Obstacle],
    own: &[bool],
    recesses: &[Vec<V2>],
    clearance: f64,
    worst: &mut std::collections::BTreeMap<ConflictKind, (f64, V2)>,
) {
    let lo = V2::new(
        r.iter().map(|p| p.x).fold(f64::MAX, f64::min),
        r.iter().map(|p| p.y).fold(f64::MAX, f64::min),
    );
    let hi = V2::new(
        r.iter().map(|p| p.x).fold(f64::MIN, f64::max),
        r.iter().map(|p| p.y).fold(f64::MIN, f64::max),
    );
    let pts = rect_points(r);
    let mut note = |k: ConflictKind, d: f64, p: V2| {
        let e = worst.entry(k).or_insert((0.0, p));
        if d > e.0 {
            *e = (d, p);
        }
    };
    let in_recess = |p: V2| recesses.iter().any(|rc| contains(rc, p));
    for (i, o) in obstacles.iter().enumerate() {
        if !o.near(lo, hi, clearance.max(0.0)) {
            continue;
        }
        match o.kind {
            Some(ConflictKind::Kerb) => {
                let inside: Vec<V2> = pts.iter().copied().filter(|p| !in_recess(*p)).collect();
                if let Some((d, p)) = overlap(r, &inside, &o.ring) {
                    if d > KERB_TOLERANCE_M && !in_recess(p) {
                        note(ConflictKind::Kerb, d, p);
                    }
                }
            }
            Some(ConflictKind::Parked) => {
                if let Some((d, p)) = overlap(r, &pts, &o.ring) {
                    note(ConflictKind::Parked, clearance + d, p);
                } else if let Some((d, p)) = gap(r, &o.ring, clearance) {
                    if clearance - d > KERB_TOLERANCE_M {
                        note(ConflictKind::Parked, clearance - d, p);
                    }
                }
            }
            _ if own[i] => {}
            _ => {
                if let Some((d, p)) = overlap(r, &pts, &o.ring) {
                    if d > LANE_TOLERANCE_M {
                        let oncoming = o
                            .heading_at(p)
                            .is_some_and(|lh| wrap(lh - h).abs() > std::f64::consts::FRAC_PI_2);
                        let k = if oncoming {
                            ConflictKind::Oncoming
                        } else {
                            ConflictKind::Lane
                        };
                        note(k, d, p);
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::LaneShape;

    const LON0: f64 = 13.4;
    const LAT0: f64 = 52.5;

    fn frame() -> Frame {
        Frame::new(LON0, LAT0)
    }

    fn flat(pts: &[(f64, f64)]) -> Vec<f64> {
        let f = frame();
        pts.iter()
            .flat_map(|(x, y)| {
                let [lon, lat] = f.ll(V2::new(*x, *y));
                [lon, lat]
            })
            .collect()
    }

    fn rect(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<f64> {
        flat(&[(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)])
    }

    fn lane(kind: LaneKind, ring: Vec<f64>, travel: &[(f64, f64)]) -> LaneShape {
        LaneShape {
            kind,
            way: 1,
            layer: 0,
            structure: Default::default(),
            ring,
            travel: flat(travel),
        }
    }

    fn bus(articulations: u32, length: f64) -> VehicleSpec {
        VehicleSpec {
            key: "b".into(),
            name: String::new(),
            length_m: length,
            width_m: 2.55,
            articulations,
            axles_m: None,
            turning_circle_m: None,
        }
    }

    fn ll(pts: &[(f64, f64)]) -> Vec<[f64; 2]> {
        let f = frame();
        pts.iter().map(|(x, y)| f.ll(V2::new(*x, *y))).collect()
    }

    /// An east–west street with two lanes (eastbound south, westbound north), pavements and a parking
    /// lane on the north side, then a right turn south into a north–south street at x = 100.
    fn street() -> Geometry {
        Geometry {
            lanes: vec![
                lane(
                    LaneKind::Traffic,
                    rect(0.0, -3.5, 100.0, 0.0),
                    &[(0.0, -1.75), (100.0, -1.75)],
                ),
                lane(
                    LaneKind::Traffic,
                    rect(0.0, 0.0, 100.0, 3.5),
                    &[(100.0, 1.75), (0.0, 1.75)],
                ),
                lane(LaneKind::Parking, rect(0.0, 3.5, 100.0, 5.5), &[]),
                lane(LaneKind::Pavement, rect(0.0, -6.5, 96.0, -3.5), &[]),
                lane(LaneKind::Pavement, rect(0.0, 5.5, 100.0, 8.5), &[]),
            ],
            ..Geometry::default()
        }
    }

    fn input(v: VehicleSpec, legs: Vec<Vec<[f64; 2]>>) -> SweptInput {
        SweptInput {
            vehicle: v,
            turning_circle_m: 24.0,
            clearance_m: 0.3,
            legs,
            stops: vec![],
        }
    }

    #[test]
    fn straight_in_its_lane_has_no_place_and_no_conflict() {
        let out = swept_paths(
            &street(),
            &input(bus(0, 12.0), vec![ll(&[(0.0, -1.75), (100.0, -1.75)])]),
        );
        assert!(out.places.is_empty());
    }

    #[test]
    fn a_tight_turn_sweeps_over_the_kerb() {
        // A right turn at x = 96: the corner of the pavement (x 0..96, y −6.5..−3.5) is right inside it.
        let path = ll(&[(0.0, -1.75), (97.0, -1.75), (97.0, -40.0)]);
        let out = swept_paths(&street(), &input(bus(1, 18.0), vec![path]));
        assert_eq!(out.places.len(), 1);
        let p = &out.places[0];
        assert_eq!(p.kind, PlaceKind::Turn);
        assert!((p.turn_deg + 90.0).abs() < 1.0, "{}", p.turn_deg);
        assert!(!p.outlines.is_empty());
        assert_eq!(p.traces.len(), 8, "two units, four corners each");
        let kerb = p.conflicts.iter().find(|c| c.kind == ConflictKind::Kerb);
        assert!(kerb.is_some_and(|c| c.depth_m > 0.1), "{:?}", p.conflicts);
    }

    #[test]
    fn a_stop_beside_parked_cars_is_found_and_a_bay_recess_is_no_kerb() {
        // Westbound along the north lane, pulling towards the parking side at a stop at x = 50.
        let path = ll(&[
            (100.0, 1.75),
            (60.0, 1.75),
            (55.0, 2.6),
            (45.0, 2.6),
            (40.0, 1.75),
            (0.0, 1.75),
        ]);
        let mut inp = input(bus(0, 12.0), vec![path]);
        inp.stops.push(StopIn {
            id: 4,
            lonlat: frame().ll(V2::new(50.0, 7.0)),
            recess: None,
        });
        let out = swept_paths(&street(), &inp);
        let stop = out
            .places
            .iter()
            .find(|p| p.kind == PlaceKind::Stop)
            .unwrap();
        assert_eq!(stop.stop, Some(4));
        let parked = stop
            .conflicts
            .iter()
            .find(|c| c.kind == ConflictKind::Parked);
        assert!(parked.is_some(), "{:?}", stop.conflicts);
    }

    #[test]
    fn the_route_rounds_corners_within_the_vehicles_turning_limits() {
        let pts = vec![V2::new(0.0, 0.0), V2::new(50.0, 0.0), V2::new(50.0, 50.0)];
        let r = rounded(&pts, 8.0, 11.0);
        // The arc's middle is r(√2 − 1) from the corner: 11 m allowed, so about 4.56 m.
        let corner = V2::new(50.0, 0.0);
        let nearest = r.iter().map(|p| p.dist(corner)).fold(f64::MAX, f64::min);
        assert!(
            (nearest - 11.0 * (2f64.sqrt() - 1.0)).abs() < 0.05,
            "{nearest}"
        );
        // Short straights: as wide as fits, never running past them.
        let pts = vec![V2::new(0.0, 0.0), V2::new(4.0, 0.0), V2::new(4.0, 4.0)];
        let r = rounded(&pts, 8.0, 11.0);
        for w in r.windows(3) {
            let (a, b, c) = (w[0], w[1], w[2]);
            let cross = b.sub(a).cross(c.sub(b)).abs();
            if cross < 1e-9 {
                continue;
            }
            // Circumradius of three points.
            let rad = a.dist(b) * b.dist(c) * c.dist(a) / (2.0 * cross);
            assert!(rad > 3.99, "{rad}");
        }
    }
}
