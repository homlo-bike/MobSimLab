//! Street service line drawn as a closed circuit of route points (ADR-0029).
//!
//! The planner adds points in order; each leg is routed to the next point and
//! the last point routes back to the first. Points are via points, stops or end
//! stops. Editing a point re-routes only its two adjacent legs.

use crate::crossings::{passes, CrossingWait, LevelCrossing};
use crate::geo::{dist, SegmentProjection};
use crate::graph::RoadGraph;
use crate::junctions::{is_junction, path_waits, JunctionWaitView, JunctionWaits};
use crate::profile::{RoutingRules, TrafficSide, VehicleProfile};
use crate::router::{route, segment_speeds_kmh, Anchor, Path, SearchOptions};
use engine_msg::{msg, Msg};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::HashMap;

/// A leg longer than this many times the straight distance between its points (and over twice the detour
/// threshold longer) is reported as a likely wrong-side point.
const WRONG_SIDE_RATIO: f64 = 2.5;

/// Turning round that adds less than this is not flagged by the share of the direct distance alone, m: about a
/// short urban block, the least a bus goes round when it cannot turn (the detour limit still applies).
const DETOUR_SHARE_MIN_M: f64 = 100.0;

/// Role of a route point.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PointKind {
    /// Shapes the path; no passengers.
    Via,
    /// Passenger stop on the sidewalk; served only from the door side.
    Stop,
    /// Stop where the vehicle lays over; splits the circuit into directions.
    EndStop,
}

impl PointKind {
    fn is_stop(self) -> bool {
        self != PointKind::Via
    }
}

/// How a stop is built (TCRP Report 19 stop designs).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StopDesign {
    /// The vehicle stops in the kerb-side lane, at the kerb; traffic behind it waits or overtakes.
    #[default]
    Curbside,
    /// A bay cut into the sidewalk: the vehicle pulls out of the lane into it, so traffic can pass.
    Bay,
}

/// Purpose: whether the segments p–q and a–b cross (touching counts).
fn segments_cross(p: (f64, f64), q: (f64, f64), a: (f64, f64), b: (f64, f64)) -> bool {
    let side = |o: (f64, f64), u: (f64, f64), v: (f64, f64)| {
        (u.0 - o.0) * (v.1 - o.1) - (u.1 - o.1) * (v.0 - o.0)
    };
    let (d1, d2) = (side(a, b, p), side(a, b, q));
    let (d3, d4) = (side(p, q, a), side(p, q, b));
    d1 * d2 <= 0.0 && d3 * d4 <= 0.0
}

/// How much further than the nearest road a stop may snap to another road that can serve its
/// sidewalk, m: across a divided avenue's median or a junction at the end of the line, not a block away.
const OTHER_ROAD_M: f64 = 20.0;

/// Depth of a bus bay, from the kerb line into the sidewalk, m.
pub const BAY_DEPTH_M: f64 = 3.0;
/// Length of the taper into and out of a stop, m.
pub const STOP_TAPER_M: f64 = 15.0;

/// Severity of a leg or point problem.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    /// No problem.
    Ok,
    /// Works, but the planner should look at it.
    Warning,
    /// Not drivable as drawn.
    Error,
}

/// A point the planner placed.
#[derive(Debug, Clone)]

pub struct RoutePoint {
    /// Stable id for the UI.
    pub id: u32,
    /// Where the planner clicked or dropped it (local metres).
    pub click: (f64, f64),
    /// Role.
    pub kind: PointKind,
    /// Name set by the planner (stops); otherwise derived from the street.
    pub name: Option<String>,
    candidates: Vec<Anchor>,
    anchor: Option<Anchor>,
    error: Option<Msg>,
    side: Option<f64>,
    /// How the stop is built (stops only).
    design: StopDesign,
}

/// One depot gate, snapped to the streets.
#[derive(Debug, Clone)]
struct Gate {
    click: (f64, f64),
    candidates: Vec<Anchor>,
    error: Option<Msg>,
}

/// The depot where vehicles start and end their day: pull-out leaves by an exit gate, pull-in comes in by
/// an entrance gate (the same point for a depot drawn as one gate).
#[derive(Debug, Clone)]
struct Depot {
    exits: Vec<Gate>,
    entrances: Vec<Gate>,
}

impl Depot {
    fn gates(&self, pull_out: bool) -> &[Gate] {
        if pull_out {
            &self.exits
        } else {
            &self.entrances
        }
    }
    fn first(&self) -> Option<&Gate> {
        self.exits.first().or(self.entrances.first())
    }
}

/// One routed leg from point `i` to the next point.
#[derive(Debug, Clone)]
struct Leg {
    path: Option<Path>,
    direct_m: Option<f64>,
    status: Status,
    message: Option<Msg>,
}

/// A street line being drawn.
#[derive(Debug, Clone)]
pub struct StreetLine {
    /// Vehicle used for routing.
    pub profile: VehicleProfile,
    /// Project rules.
    pub rules: RoutingRules,
    points: Vec<RoutePoint>,
    legs: Vec<Leg>,
    depot: Option<Depot>,
    next_id: u32,
    /// Number of legs routed so far (lets tests check that edits stay local).
    pub legs_routed: usize,
    /// Level crossings with railways, with the expected wait at each ([`crate::crossings`]).
    pub level_crossings: Vec<LevelCrossing>,
    /// Expected waits at junctions by their control ([`crate::junctions`]).
    pub junction_waits: JunctionWaits,
    /// Quickest time between two anchors, by (from arc, from t, to arc, to t). Valid for one road graph
    /// and vehicle: cleared when either changes.
    leg_costs: RefCell<HashMap<(u32, u64, u32, u64), f64>>,
}

/// Point as reported to the UI.
#[derive(Debug, Clone, Serialize)]
pub struct PointView {
    /// Id.
    pub id: u32,
    /// Position in the circuit (0-based).
    pub seq: usize,
    /// Role.
    pub kind: PointKind,
    /// Display name (planner's name or the street name).
    pub name: String,
    /// Where it is drawn: on the centreline for via points, on the sidewalk for stops.
    pub lonlat: [f64; 2],
    /// Problem with this point, if any.
    pub status: Status,
    /// Explanation, in English.
    pub message: Option<String>,
    /// The same as a message, for the app to show in the user's language.
    pub message_msg: Option<Msg>,
    /// Direction of travel through the point, degrees clockwise from north.
    pub bearing_deg: Option<f64>,
    /// Stops: the waiting area on the sidewalk beside the kerb (vehicle length + 3 m long), as a closed
    /// ring in degrees.
    pub bay: Option<Vec<[f64; 2]>>,
    /// Stops: how the stop is built.
    pub design: StopDesign,
    /// Stops built as a bay: the recess cut into the sidewalk where the vehicle stands, with its tapers,
    /// as a closed ring in degrees.
    pub recess: Option<Vec<[f64; 2]>>,
}

/// Leg as reported to the UI.
#[derive(Debug, Clone, Serialize)]
pub struct LegView {
    /// Index in the circuit; leg `i` runs from point `i` to point `i + 1` (the last one closes the loop).
    pub index: usize,
    /// From point id.
    pub from: u32,
    /// To point id.
    pub to: u32,
    /// Polyline in degrees; a straight line when the leg failed.
    pub coords: Vec<[f64; 2]>,
    /// The same route in the lane the vehicle drives in (the kerb-side lane of its direction), for drawing at
    /// street level; empty when the leg failed.
    pub lane_coords: Vec<[f64; 2]>,
    /// Legal speed on each segment of `coords` (from point `i` to point `i + 1`), km/h, capped at the
    /// vehicle's top speed; empty when the leg failed.
    pub speeds_kmh: Vec<f64>,
    /// Length in metres.
    pub length_m: f64,
    /// Running time in seconds, including the expected delay in main-road traffic and the
    /// expected wait at level crossings.
    pub time_s: f64,
    /// Expected wait at level crossings on this leg, s (part of `time_s`).
    pub crossing_wait_s: f64,
    /// Level crossings this leg passes.
    pub level_crossings: Vec<LegCrossingView>,
    /// Waits at junctions on this leg (lights, stop signs, zebras); their `wait_s` is part of `time_s`.
    pub junction_waits: JunctionWaitView,
    /// Of `time_s`, the expected delay in main-road traffic, s.
    pub traffic_delay_s: f64,
    /// Length on main roads in the general traffic (no bus lane), m.
    pub mixed_traffic_m: f64,
    /// Length on main roads in a bus lane, m.
    pub bus_lane_m: f64,
    /// Shortest length if U-turns were allowed (for the detour warning).
    pub direct_m: Option<f64>,
    /// Problem level.
    pub status: Status,
    /// Explanation, in English.
    pub message: Option<String>,
    /// The same as a message, for the app to show in the user's language.
    pub message_msg: Option<Msg>,
    /// OSM way ids driven, in order, without repeats (for exports and checks).
    pub ways: Vec<i64>,
    /// The way the leg would go if the GIS tab's street setups did not close streets to buses, when
    /// that way runs along such a street: the route as drawn, which the line now goes round.
    pub setup_detour: Option<SetupDetour>,
}

/// The route a leg would take along streets the street setups closed to buses.
#[derive(Debug, Clone, Serialize)]
pub struct SetupDetour {
    /// Polyline in degrees, as it would run without the closures.
    pub coords: Vec<[f64; 2]>,
    /// Names of the closed streets it runs along, in order (empty names for unnamed streets).
    pub streets: Vec<String>,
    /// OSM way ids of the closed streets, in order.
    pub ways: Vec<i64>,
    /// How much longer the leg is because of the closures, m; `None` when it has no route now.
    pub extra_m: Option<f64>,
}

/// A level crossing on one leg.
#[derive(Debug, Clone, Serialize)]
pub struct LegCrossingView {
    /// Index into [`LineView::level_crossings`].
    pub crossing: usize,
    /// Times the leg passes it.
    pub passes: usize,
    /// Expected wait there on this leg, s.
    pub wait_s: f64,
}

/// A level crossing the line passes, with its expected wait.
#[derive(Debug, Clone, Serialize)]
pub struct LineCrossingView {
    /// Topology ids of the level crossings at this place.
    pub ids: Vec<String>,
    /// Street name.
    pub street: String,
    /// Railway systems.
    pub modes: Vec<String>,
    /// `barriers` or `traffic_signals`.
    pub protection: String,
    /// Crossing point `[lon, lat]`.
    pub lonlat: [f64; 2],
    /// Expected wait per pass and where it comes from.
    pub wait: CrossingWait,
    /// Times the circuit passes it.
    pub passes: usize,
    /// Expected wait per circuit, s.
    pub wait_s: f64,
}

/// One direction of the line between end stops (or the whole circuit).
#[derive(Debug, Clone, Serialize)]
pub struct DirectionView {
    /// 0 or 1 (GTFS `direction_id`).
    pub direction: u8,
    /// Point ids of the stops served, in order.
    pub stops: Vec<u32>,
    /// Leg indices in order.
    pub legs: Vec<usize>,
    /// Length in metres.
    pub length_m: f64,
    /// Running time in seconds (without dwell).
    pub time_s: f64,
    /// Straight distance between the direction's first and last stop, m (0 on a circular line, whose
    /// one direction starts and ends at the same stop).
    pub straight_m: f64,
    /// Route directness: `length_m / straight_m`; `None` on a circular line or when the end stops are
    /// closer than `RoutingRules::directness_min_m`, where the ratio says little.
    pub directness: Option<f64>,
}

/// Stops shown to passengers as one station.
#[derive(Debug, Clone, Serialize)]
pub struct StationGroupView {
    /// Name, from the first stop in the group.
    pub name: String,
    /// Stop point ids.
    pub stops: Vec<u32>,
}

/// A depot that may serve a line: its id and its exit gates, `[lon, lat]`.
#[derive(Debug, Clone, Deserialize)]
pub struct DepotGates {
    /// Depot id.
    pub id: String,
    /// Exit gates.
    #[serde(default)]
    pub exits: Vec<[f64; 2]>,
}

/// The dead run from one depot to a line ([`StreetLine::depot_dead_runs`]).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DepotDeadRun {
    /// Depot id.
    pub depot: String,
    /// The shortest pull-out on the streets to one of the line's terminals, m; None: no way found.
    pub length_m: Option<f64>,
}

/// Non-revenue trip between the depot and a terminal stop.
#[derive(Debug, Clone, Serialize)]
pub struct DepotTripView {
    /// `pull_out` (depot to first stop) or `pull_in` (last stop to depot).
    pub kind: &'static str,
    /// Terminal stop id.
    pub stop: u32,
    /// Polyline in degrees (empty when no legal path).
    pub coords: Vec<[f64; 2]>,
    /// Length in metres.
    pub length_m: f64,
    /// Running time in seconds, with the expected wait at level crossings and junctions.
    pub time_s: f64,
    /// Expected wait at level crossings, s (part of `time_s`).
    pub crossing_wait_s: f64,
    /// Waits at junctions; their `wait_s` is part of `time_s`.
    pub junction_waits: JunctionWaitView,
    /// Problem level.
    pub status: Status,
    /// Explanation, in English.
    pub message: Option<String>,
    /// The same as a message, for the app to show in the user's language.
    pub message_msg: Option<Msg>,
}

/// Everything the editor shows.
#[derive(Debug, Clone, Serialize)]
pub struct LineView {
    /// Points in circuit order.
    pub points: Vec<PointView>,
    /// Legs in circuit order.
    pub legs: Vec<LegView>,
    /// Directions for timetables and GTFS.
    pub directions: Vec<DirectionView>,
    /// Station groups.
    pub station_groups: Vec<StationGroupView>,
    /// Depot position in degrees.
    pub depot: Option<[f64; 2]>,
    /// Pull-out and pull-in trips.
    pub depot_trips: Vec<DepotTripView>,
    /// Line-level problems, in English.
    pub issues: Vec<String>,
    /// The same as messages, one per entry of `issues`.
    pub issue_msgs: Vec<Msg>,
    /// Circuit length in metres.
    pub length_m: f64,
    /// Circuit running time in seconds, with the expected wait at level crossings.
    pub time_s: f64,
    /// Level crossings the circuit passes.
    pub level_crossings: Vec<LineCrossingView>,
    /// Expected wait at level crossings per circuit, s (part of `time_s`).
    pub crossing_wait_s: f64,
    /// Waits at junctions per circuit (lights, stop signs, zebras); their `wait_s` is part of `time_s`.
    pub junction_waits: JunctionWaitView,
    /// Of `time_s`, the expected delay in main-road traffic over the circuit, s.
    pub traffic_delay_s: f64,
    /// Circuit length on main roads in the general traffic, m.
    pub mixed_traffic_m: f64,
    /// Circuit length on main roads in a bus lane, m.
    pub bus_lane_m: f64,
    /// Main roads the line runs along in the general traffic, longest first: OSM way, name and
    /// length, for the reliability check and the GIS tab.
    pub mixed_streets: Vec<MixedStreet>,
}

/// A main road a street line runs along in the general traffic.
#[derive(Debug, Clone, Serialize)]
pub struct MixedStreet {
    /// OSM way id.
    pub way: i64,
    /// Street name (or `ref`), empty when unnamed.
    pub name: String,
    /// Length driven in traffic over the circuit, m.
    pub length_m: f64,
}

/// A line runs late when at least this much of its circuit is in main-road traffic, m.
const MIXED_WARN_M: f64 = 200.0;

impl StreetLine {
    /// Purpose: empty line for a vehicle and project rules.
    pub fn new(profile: VehicleProfile, rules: RoutingRules) -> Self {
        Self {
            profile,
            rules,
            points: Vec::new(),
            legs: Vec::new(),
            depot: None,
            next_id: 1,
            legs_routed: 0,
            level_crossings: Vec::new(),
            junction_waits: JunctionWaits::default(),
            leg_costs: RefCell::new(HashMap::new()),
        }
    }

    /// Purpose: number of points.
    pub fn len(&self) -> usize {
        self.points.len()
    }

    /// Purpose: whether the line has no points.
    pub fn is_empty(&self) -> bool {
        self.points.is_empty()
    }

    /// Purpose: the arc and position a point is routed through (`None` when it is not on a usable road).
    pub fn anchor(&self, id: u32) -> Option<Anchor> {
        self.points
            .iter()
            .find(|p| p.id == id)
            .and_then(|p| p.anchor)
    }

    fn index_of(&self, id: u32) -> Result<usize, Msg> {
        self.points
            .iter()
            .position(|p| p.id == id)
            .ok_or_else(|| msg!("street.error.no_point", id = id.to_string()))
    }

    /// Purpose: append a point after the last one (before the loop closes).
    /// Output: the new point id. Side effects: routes the two legs touching it.
    pub fn add_point(&mut self, g: &RoadGraph, lon: f64, lat: f64, kind: PointKind) -> u32 {
        self.insert_point(g, self.points.len(), lon, lat, kind)
    }

    /// Purpose: insert a point at circuit position `seq` (0 = first; `len()` = append).
    /// Output: the new point id. Side effects: routes the two legs touching it.
    pub fn insert_point(
        &mut self,
        g: &RoadGraph,
        seq: usize,
        lon: f64,
        lat: f64,
        kind: PointKind,
    ) -> u32 {
        let seq = seq.min(self.points.len());
        let id = self.next_id;
        self.next_id += 1;
        let p = RoutePoint {
            id,
            click: g.proj.to_xy(lon, lat),
            kind,
            name: None,
            candidates: Vec::new(),
            anchor: None,
            error: None,
            side: None,
            design: StopDesign::default(),
        };
        self.points.insert(seq, p);
        self.legs.insert(seq, Leg::empty());
        self.resnap(g, seq);
        let n = self.points.len();
        self.reroute_after_edit(g, &[(seq + n - 1) % n, seq]);
        id
    }

    /// Purpose: move a point; re-routes only its two adjacent legs.
    pub fn move_point(&mut self, g: &RoadGraph, id: u32, lon: f64, lat: f64) -> Result<(), Msg> {
        let i = self.index_of(id)?;
        self.points[i].click = g.proj.to_xy(lon, lat);
        self.resnap(g, i);
        let n = self.points.len();
        self.reroute_after_edit(g, &[(i + n - 1) % n, i]);
        Ok(())
    }

    /// Purpose: move a stop to the sidewalk across the street (its click mirrored over the
    /// centreline), re-snapping and re-routing as a move does.
    /// Output: Err for an unknown id, a via point, or a stop not near a usable road.
    pub fn switch_side(&mut self, g: &RoadGraph, id: u32) -> Result<(), Msg> {
        let i = self.index_of(id)?;
        if !self.points[i].kind.is_stop() {
            return Err(msg!("street.line.side_stops_only"));
        }
        let click = self
            .other_side_click(g, i)
            .ok_or_else(|| msg!("street.line.stop_not_by_road"))?;
        self.points[i].click = click;
        self.resnap(g, i);
        let n = self.points.len();
        self.reroute_after_edit(g, &[(i + n - 1) % n, i]);
        Ok(())
    }

    /// Purpose: how much longer (positive) or shorter (negative) the whole circuit would be with
    /// the stop on the other sidewalk, in metres; None when that side cannot be served or a leg
    /// fails either way. Side effects: none (works on a copy).
    pub fn side_cost_m(&self, g: &RoadGraph, id: u32) -> Option<f64> {
        let now = self.circuit_length_m()?;
        let mut other = self.clone();
        other.switch_side(g, id).ok()?;
        let i = other.index_of(id).ok()?;
        if other.points[i].error.is_some() {
            return None;
        }
        Some(other.circuit_length_m()? - now)
    }

    /// The routed length of the whole circuit, or None while a leg has no route.
    fn circuit_length_m(&self) -> Option<f64> {
        if self.points.len() < 2 {
            return None;
        }
        self.legs
            .iter()
            .map(|l| l.path.as_ref().map(|p| p.length_m))
            .sum()
    }

    /// Where a click on the other sidewalk of the stop's street would be.
    fn other_side_click(&self, g: &RoadGraph, i: usize) -> Option<(f64, f64)> {
        let p = &self.points[i];
        let (seg_id, pr) = g.nearest_segment(p.click, &self.profile, self.rules.max_snap_m)?;
        let seg = &g.segments[seg_id as usize];
        let (sa, sb) = (g.nodes[seg.a as usize].xy, g.nodes[seg.b as usize].xy);
        let (dx, dy) = (sb.0 - sa.0, sb.1 - sa.1);
        let len = dx.hypot(dy).max(1e-9);
        // Left normal of a → b; the stop goes to the opposite side of where it is now.
        let (nx, ny) = (-dy / len, dx / len);
        let to = if pr.cross > 0.0 { -1.0 } else { 1.0 };
        let off = (seg.width_m / 2.0 + 1.5) * to;
        Some((pr.q.0 + nx * off, pr.q.1 + ny * off))
    }

    /// Purpose: delete a point; re-routes the leg that now joins its neighbours.
    pub fn delete_point(&mut self, g: &RoadGraph, id: u32) -> Result<(), Msg> {
        let i = self.index_of(id)?;
        self.points.remove(i);
        self.legs.remove(i);
        if !self.points.is_empty() {
            let prev = (i + self.points.len() - 1) % self.points.len();
            self.reroute_after_edit(g, &[prev]);
        }
        Ok(())
    }

    /// Purpose: promote or demote a point; a stop moves to the sidewalk on the side it was placed.
    pub fn set_kind(&mut self, g: &RoadGraph, id: u32, kind: PointKind) -> Result<(), Msg> {
        let i = self.index_of(id)?;
        let was_stop = self.points[i].kind.is_stop();
        self.points[i].kind = kind;
        if was_stop != kind.is_stop() {
            self.resnap(g, i);
            let n = self.points.len();
            self.reroute_after_edit(g, &[(i + n - 1) % n, i]);
        }
        Ok(())
    }

    /// Purpose: set how a stop is built (curbside or bay); the route's lane line follows it.
    pub fn set_design(&mut self, id: u32, design: StopDesign) -> Result<(), Msg> {
        let i = self.index_of(id)?;
        self.points[i].design = design;
        Ok(())
    }

    /// Purpose: set the planner's name for a point (`None` = automatic street name).
    pub fn set_name(&mut self, id: u32, name: Option<String>) -> Result<(), Msg> {
        let i = self.index_of(id)?;
        self.points[i].name = name.filter(|n| !n.trim().is_empty());
        Ok(())
    }

    /// Purpose: change the vehicle; every point is re-snapped and every leg re-routed.
    pub fn set_profile(&mut self, g: &RoadGraph, profile: VehicleProfile) {
        self.profile = profile;
        self.leg_costs.borrow_mut().clear();
        for i in 0..self.points.len() {
            self.resnap(g, i);
        }
        self.reroute_all(g);
    }

    /// Purpose: after the road graph was rebuilt (more area loaded), snap every point and the depot
    /// again and re-route the whole circuit. The graph must use the same projection as before.
    pub fn rebuild(&mut self, g: &RoadGraph) {
        self.leg_costs.borrow_mut().clear();
        for i in 0..self.points.len() {
            self.resnap(g, i);
        }
        if let Some(d) = &self.depot {
            let ll = |x: &Gate| g.proj.to_lonlat(x.click.0, x.click.1);
            let exits: Vec<_> = d.exits.iter().map(ll).collect();
            let entrances: Vec<_> = d.entrances.iter().map(ll).collect();
            self.set_depot_gates(g, &exits, &entrances);
        }
        self.reroute_all(g);
    }

    /// Purpose: place (or move) the depot as one gate for pull-out and pull-in. `None` removes it.
    pub fn set_depot(&mut self, g: &RoadGraph, lonlat: Option<(f64, f64)>) {
        match lonlat {
            Some(p) => self.set_depot_gates(g, &[p], &[p]),
            None => self.depot = None,
        }
    }

    /// Purpose: use a depot with exit gates (pull-out) and entrance gates (pull-in); the depot runs take
    /// the quickest gate. Both lists empty removes the depot.
    pub fn set_depot_gates(
        &mut self,
        g: &RoadGraph,
        exits: &[(f64, f64)],
        entrances: &[(f64, f64)],
    ) {
        if exits.is_empty() && entrances.is_empty() {
            self.depot = None;
            return;
        }
        self.depot = Some(self.snap_depot(g, exits, entrances));
    }

    /// Purpose: a depot's gates snapped to the streets.
    fn snap_depot(&self, g: &RoadGraph, exits: &[(f64, f64)], entrances: &[(f64, f64)]) -> Depot {
        let gate = |(lon, lat): &(f64, f64)| {
            let click = g.proj.to_xy(*lon, *lat);
            let (candidates, error) = match self.snap(g, click, false) {
                Ok((c, _)) => (c, None),
                Err(e) => (Vec::new(), Some(e)),
            };
            Gate {
                click,
                candidates,
                error,
            }
        };
        Depot {
            exits: exits.iter().map(gate).collect(),
            entrances: entrances.iter().map(gate).collect(),
        }
    }

    /// Purpose: the line's terminals: its end stops, else its first stop (indices into its points).
    fn terminals(&self) -> Vec<usize> {
        let n = self.points.len();
        let ends: Vec<usize> = (0..n)
            .filter(|&i| self.points[i].kind == PointKind::EndStop)
            .collect();
        if !ends.is_empty() {
            return ends;
        }
        (0..n)
            .find(|&i| self.points[i].kind.is_stop())
            .into_iter()
            .collect()
    }

    /// Purpose: the dead run from each of several depots to this line, on the streets: the shortest
    /// pull-out from the depot's exit gates to one of the line's terminals, as the depot runs are routed
    /// (the quickest legal way for the line's vehicle). The fleet step chooses the line's depot by it.
    /// Output: per depot in input order, its id and the length (None: no gate on the loaded streets, or
    /// no legal way to a terminal).
    pub fn depot_dead_runs(&self, g: &RoadGraph, depots: &[DepotGates]) -> Vec<DepotDeadRun> {
        let terminals = self.terminals();
        depots
            .iter()
            .map(|d| {
                let exits: Vec<(f64, f64)> = d.exits.iter().map(|p| (p[0], p[1])).collect();
                let length_m = if exits.is_empty() || terminals.is_empty() {
                    None
                } else {
                    let depot = self.snap_depot(g, &exits, &[]);
                    terminals
                        .iter()
                        .map(|&t| self.depot_trip(g, &depot, &self.points[t], true))
                        .filter(|v| v.status != Status::Error)
                        .map(|v| v.length_m)
                        .min_by(f64::total_cmp)
                };
                DepotDeadRun {
                    depot: d.id.clone(),
                    length_m,
                }
            })
            .collect()
    }

    /// Purpose: choose the travel direction at every point for the shortest whole circuit and route all legs.
    pub fn reroute_all(&mut self, g: &RoadGraph) {
        self.choose_directions(g);
        for i in 0..self.points.len() {
            self.route_leg(g, i);
        }
    }

    /// Purpose: after an edit, choose the travel direction at every point for the shortest whole circuit
    /// (as when the streets load again, so the route does not change on its own later), then route the
    /// legs given and the legs at every point whose direction changed. Other legs keep their paths.
    fn reroute_after_edit(&mut self, g: &RoadGraph, legs: &[usize]) {
        let n = self.points.len();
        let before: Vec<Option<Anchor>> = self.points.iter().map(|p| p.anchor).collect();
        self.choose_directions(g);
        let mut todo = vec![false; n];
        for &i in legs {
            if i < n {
                todo[i] = true;
            }
        }
        for (k, b) in before.iter().enumerate() {
            if !same_anchor(*b, self.points[k].anchor) {
                todo[(k + n - 1) % n] = true;
                todo[k] = true;
            }
        }
        for (i, t) in todo.into_iter().enumerate() {
            if t {
                self.route_leg(g, i);
            }
        }
    }

    /// Purpose: pick each point's anchor (the travel direction on its street) so that the whole circuit
    /// is quickest. Points that are not on a usable road are left out of the circuit for this choice.
    fn choose_directions(&mut self, g: &RoadGraph) {
        let on_road: Vec<usize> = (0..self.points.len())
            .filter(|&k| !self.points[k].candidates.is_empty())
            .collect();
        let n = on_road.len();
        if n < 2 {
            for &k in &on_road {
                self.points[k].anchor = self.points[k].candidates.first().copied();
            }
            return;
        }
        // Cycle DP over candidate anchors: fix the first point's candidate, sweep forward, close the loop.
        let cands: Vec<Vec<Anchor>> = on_road
            .iter()
            .map(|&k| self.points[k].candidates.clone())
            .collect();
        let mut best: Option<(f64, Vec<usize>)> = None;
        for c0 in 0..cands[0].len() {
            // cost[k][c] = best cost to reach candidate c of point k; back[k][c] = chosen predecessor.
            let mut cost = vec![vec![f64::INFINITY; 0]; n];
            let mut back = vec![Vec::new(); n];
            cost[0] = (0..cands[0].len())
                .map(|c| if c == c0 { 0.0 } else { f64::INFINITY })
                .collect();
            back[0] = vec![0; cands[0].len()];
            for k in 1..n {
                cost[k] = vec![f64::INFINITY; cands[k].len()];
                back[k] = vec![0; cands[k].len()];
                for (cj, &to) in cands[k].iter().enumerate() {
                    for (ci, &from) in cands[k - 1].iter().enumerate() {
                        if !cost[k - 1][ci].is_finite() {
                            continue;
                        }
                        let c = cost[k - 1][ci] + self.leg_cost(g, from, to);
                        if c < cost[k][cj] {
                            cost[k][cj] = c;
                            back[k][cj] = ci;
                        }
                    }
                }
            }
            for (cl, &last) in cands[n - 1].iter().enumerate() {
                if !cost[n - 1][cl].is_finite() {
                    continue;
                }
                let total = cost[n - 1][cl] + self.leg_cost(g, last, cands[0][c0]);
                if best.as_ref().is_none_or(|b| total < b.0) {
                    let mut choice = vec![0; n];
                    choice[n - 1] = cl;
                    for k in (1..n).rev() {
                        choice[k - 1] = back[k][choice[k]];
                    }
                    best = Some((total, choice));
                }
            }
        }
        if let Some((_, choice)) = best {
            for (k, c) in choice.into_iter().enumerate() {
                let p = &mut self.points[on_road[k]];
                p.anchor = p.candidates.get(c).copied();
            }
        }
    }

    fn leg_cost(&self, g: &RoadGraph, from: Anchor, to: Anchor) -> f64 {
        let key = (from.arc, from.t.to_bits(), to.arc, to.t.to_bits());
        if let Some(&c) = self.leg_costs.borrow().get(&key) {
            return c;
        }
        let c = route(
            g,
            &self.profile,
            from,
            to,
            SearchOptions {
                allow_u_turns: false,
            },
        )
        .map_or(1e12, |p| p.time_s);
        self.leg_costs.borrow_mut().insert(key, c);
        c
    }

    /// Snap a click to the road. Stops keep only the arc that has the click on its door side.
    /// A stop whose nearest road cannot be served from that sidewalk (a one-way carriageway of a
    /// divided avenue, a turning loop or a cross street at the end of the line) snaps to the
    /// nearest road close by that can, before it is reported on the wrong sidewalk.
    fn snap(
        &self,
        g: &RoadGraph,
        click: (f64, f64),
        stop: bool,
    ) -> Result<(Vec<Anchor>, f64), Msg> {
        let (seg_id, pr) = g
            .nearest_segment(click, &self.profile, self.rules.max_snap_m)
            .ok_or_else(|| {
                msg!(
                    "street.line.no_road_near",
                    distance = format!("{} m", self.rules.max_snap_m)
                )
            })?;
        if let Some(found) = self.anchors_on(g, seg_id, &pr, stop) {
            return Ok(found);
        }
        if stop {
            let reach = (pr.dist + OTHER_ROAD_M).min(self.rules.max_snap_m);
            let near = &g.segments[seg_id as usize];
            let (a, b) = (g.nodes[near.a as usize].xy, g.nodes[near.b as usize].xy);
            // Not across the nearest road: the far carriageway of a divided road would put the
            // stop's passengers on the other side of the street from the vehicle.
            if let Some((s, p)) = g.nearest_segment_where(click, &self.profile, reach, |s, p| {
                s != seg_id
                    && !segments_cross(click, p.q, a, b)
                    && self.anchors_on(g, s, p, true).is_some()
            }) {
                if let Some(found) = self.anchors_on(g, s, &p, true) {
                    return Ok(found);
                }
            }
        }
        Err(msg!("street.line.wrong_sidewalk"))
    }

    /// Purpose: the arcs of a segment a point may anchor to (for a stop, those with the point on
    /// their door side) and the side of the segment it is on; None when there are none.
    fn anchors_on(
        &self,
        g: &RoadGraph,
        seg_id: u32,
        pr: &SegmentProjection,
        stop: bool,
    ) -> Option<(Vec<Anchor>, f64)> {
        let seg = &g.segments[seg_id as usize];
        // cross > 0: click is left of a → b. For the reverse arc the sides swap.
        let mut out = Vec::new();
        for (arc, t, left) in [
            (seg.fwd, pr.t, pr.cross > 0.0),
            (seg.bwd, 1.0 - pr.t, pr.cross <= 0.0),
        ] {
            let Some(arc) = arc else { continue };
            if !g.allows(arc, &self.profile) {
                continue;
            }
            let door_side_ok = self.profile.doors_both_sides
                || match self.rules.traffic_side {
                    TrafficSide::Right => !left,
                    TrafficSide::Left => left,
                };
            if !stop || door_side_ok {
                out.push(Anchor { arc, t });
            }
        }
        if out.is_empty() {
            return None;
        }
        let side = if pr.cross > 0.0 { 1.0 } else { -1.0 };
        Some((out, side))
    }

    fn resnap(&mut self, g: &RoadGraph, i: usize) {
        let p = &self.points[i];
        match self.snap(g, p.click, p.kind.is_stop()) {
            Ok((c, side)) => {
                let p = &mut self.points[i];
                p.anchor = c.first().copied();
                p.candidates = c;
                p.error = None;
                p.side = Some(side);
            }
            Err(e) => {
                let p = &mut self.points[i];
                p.candidates.clear();
                p.anchor = None;
                p.error = Some(e);
                p.side = None;
            }
        }
    }

    fn route_leg(&mut self, g: &RoadGraph, i: usize) {
        let n = self.points.len();
        self.legs_routed += 1;
        let j = (i + 1) % n;
        if n < 2 {
            self.legs[i] = Leg::empty();
            return;
        }
        let (Some(a), Some(b)) = (self.points[i].anchor, self.points[j].anchor) else {
            // Name the point and say why, so the planner can fix that point (for example a stop
            // on the sidewalk the doors don't open to) instead of guessing.
            let (k, p) = if self.points[i].anchor.is_none() {
                (i, &self.points[i])
            } else {
                (j, &self.points[j])
            };
            let why = p
                .error
                .clone()
                .unwrap_or_else(|| msg!("street.line.not_on_road"));
            self.legs[i] = Leg {
                path: None,
                direct_m: None,
                status: Status::Error,
                message: Some(msg!(
                    "street.line.point_problem",
                    point = (k + 1).to_string(),
                    why = why
                )),
            };
            return;
        };
        let path = route(
            g,
            &self.profile,
            a,
            b,
            SearchOptions {
                allow_u_turns: false,
            },
        );
        self.legs[i] = self.judge(g, a, b, path);
    }

    fn judge(&self, g: &RoadGraph, a: Anchor, b: Anchor, path: Option<Path>) -> Leg {
        let Some(path) = path else {
            return Leg {
                path: None,
                direct_m: None,
                status: Status::Error,
                message: Some(msg!("street.line.no_legal_path")),
            };
        };
        let direct = self.direct_m(g, a, b);
        let mut status = Status::Ok;
        let mut message = None;
        if let Some(d) = direct {
            let extra = path.length_m - d;
            // Either limit is enough: more than the detour limit, or more than its share of the direct
            // distance once the extra is at least `DETOUR_SHARE_MIN_M` (so short legs are not all flagged).
            if extra > self.rules.detour_warn_m
                || (extra > self.rules.detour_warn_ratio * d && extra >= DETOUR_SHARE_MIN_M)
            {
                status = Status::Warning;
                message = Some(msg!(
                    "street.line.turning_detour",
                    extra = format!("{extra:.0} m"),
                    length = format!("{:.0} m", path.length_m),
                    direct = format!("{d:.0} m")
                ));
            }
        }
        // A leg far longer than the straight line usually means a point snapped to the far half of a divided road
        // (or a one-way street against the line), which the turning check above cannot see: each half is its own
        // way, so even "with U-turns" the bus must go round.
        if status == Status::Ok {
            let crow = dist(g.point_on_arc(a.arc, a.t), g.point_on_arc(b.arc, b.t));
            if path.length_m > WRONG_SIDE_RATIO * crow
                && path.length_m - crow > 2.0 * self.rules.detour_warn_m
            {
                status = Status::Warning;
                message = Some(msg!(
                    "street.line.wrong_side",
                    length = format!("{:.0} m", path.length_m),
                    straight = format!("{crow:.0} m")
                ));
            }
        }
        if self.profile.mode == crate::profile::Mode::Trolleybus && path.max_off_wire_m > 0.0 {
            if path.max_off_wire_m > self.profile.battery_range_m {
                status = Status::Error;
                message = Some(msg!(
                    "street.line.beyond_battery",
                    length = format!("{:.0} m", path.max_off_wire_m),
                    range = format!("{:.0} m", self.profile.battery_range_m)
                ));
            } else if status == Status::Ok {
                message = Some(msg!(
                    "street.line.on_battery",
                    length = format!("{:.0} m", path.max_off_wire_m)
                ));
            }
        }
        Leg {
            path: Some(path),
            direct_m: direct,
            status,
            message,
        }
    }

    /// Shortest length with U-turns allowed and either direction at both ends.
    fn direct_m(&self, g: &RoadGraph, a: Anchor, b: Anchor) -> Option<f64> {
        let both = |x: Anchor| {
            let seg = &g.segments[g.arcs[x.arc as usize].segment as usize];
            let mut v = vec![x];
            for r in [seg.fwd, seg.bwd].into_iter().flatten() {
                if r != x.arc && g.allows(r, &self.profile) {
                    v.push(Anchor {
                        arc: r,
                        t: 1.0 - x.t,
                    });
                }
            }
            v
        };
        let mut best: Option<f64> = None;
        for s in both(a) {
            for e in both(b) {
                if let Some(p) = route(
                    g,
                    &self.profile,
                    s,
                    e,
                    SearchOptions {
                        allow_u_turns: true,
                    },
                ) {
                    best = Some(best.map_or(p.length_m, |m: f64| m.min(p.length_m)));
                }
            }
        }
        best
    }

    fn point_name(&self, g: &RoadGraph, p: &RoutePoint, seq: usize) -> String {
        if let Some(n) = &p.name {
            return n.clone();
        }
        let Some(a) = p.anchor else {
            return format!("Point {}", seq + 1);
        };
        let arc = &g.arcs[a.arc as usize];
        let node = if a.t < 0.5 { arc.from } else { arc.to };
        let here = g.point_on_arc(a.arc, a.t);
        let near_junction = dist(here, g.nodes[node as usize].xy) < 40.0;
        let Some(street) = arc.name.clone() else {
            // An unnamed street near a named one takes the named street's name rather than a number.
            let named = near_junction
                .then(|| {
                    g.out[node as usize]
                        .iter()
                        .find_map(|&o| g.arcs[o as usize].name.clone())
                })
                .flatten();
            return named.unwrap_or_else(|| format!("Stop {}", seq + 1));
        };
        // Near a junction with another named street: "A / B" (06 §9.3 rule 4).
        if near_junction {
            let cross = g.out[node as usize]
                .iter()
                .filter_map(|&o| g.arcs[o as usize].name.as_ref())
                .find(|n| **n != street);
            if let Some(c) = cross {
                return format!("{street} / {c}");
            }
        }
        street
    }

    /// The stop's waiting area on the sidewalk beside the kerb, as long as the vehicle plus 3 m and
    /// centred on the stop along the street; the vehicle itself stops in the kerb-side lane next to it.
    fn bay(&self, g: &RoadGraph, p: &RoutePoint) -> Option<Vec<[f64; 2]>> {
        let a = p.anchor.filter(|_| p.kind.is_stop())?;
        let arc = &g.arcs[a.arc as usize];
        let seg = &g.segments[arc.segment as usize];
        let on = g.point_on_arc(a.arc, a.t);
        let (ux, uy) = (arc.heading.cos(), arc.heading.sin());
        // Door side: right of travel in right-hand traffic.
        let sign = match self.rules.traffic_side {
            TrafficSide::Right => -1.0,
            TrafficSide::Left => 1.0,
        };
        let (nx, ny) = (-uy * sign, ux * sign);
        let half = (self.profile.length_m + 3.0) / 2.0;
        // From the kerb (half the carriageway from the centreline) to `SIDEWALK_STOP_M` onto the sidewalk;
        // behind the recess when the stop is a bay.
        let inner = seg.width_m / 2.0
            + if p.design == StopDesign::Bay {
                BAY_DEPTH_M
            } else {
                0.0
            };
        let outer = inner + SIDEWALK_STOP_M;
        let corner = |along: f64, off: f64| {
            let (lon, lat) = g
                .proj
                .to_lonlat(on.0 + ux * along + nx * off, on.1 + uy * along + ny * off);
            [lon, lat]
        };
        Some(vec![
            corner(-half, inner),
            corner(half, inner),
            corner(half, outer),
            corner(-half, outer),
            corner(-half, inner),
        ])
    }

    /// A bay stop's recess in the sidewalk: as long as the stop's waiting area, `BAY_DEPTH_M` deep from the
    /// kerb, with a taper of `STOP_TAPER_M` at each end; None for other points and curbside stops.
    fn recess(&self, g: &RoadGraph, p: &RoutePoint) -> Option<Vec<[f64; 2]>> {
        let a = p
            .anchor
            .filter(|_| p.kind.is_stop() && p.design == StopDesign::Bay)?;
        let arc = &g.arcs[a.arc as usize];
        let seg = &g.segments[arc.segment as usize];
        let on = g.point_on_arc(a.arc, a.t);
        let (ux, uy) = (arc.heading.cos(), arc.heading.sin());
        let sign = match self.rules.traffic_side {
            TrafficSide::Right => -1.0,
            TrafficSide::Left => 1.0,
        };
        let (nx, ny) = (-uy * sign, ux * sign);
        let half = (self.profile.length_m + 3.0) / 2.0;
        let kerb = seg.width_m / 2.0;
        let back = kerb + BAY_DEPTH_M;
        let corner = |along: f64, off: f64| {
            let (lon, lat) = g
                .proj
                .to_lonlat(on.0 + ux * along + nx * off, on.1 + uy * along + ny * off);
            [lon, lat]
        };
        Some(vec![
            corner(-half - STOP_TAPER_M, kerb),
            corner(half + STOP_TAPER_M, kerb),
            corner(half, back),
            corner(-half, back),
            corner(-half - STOP_TAPER_M, kerb),
        ])
    }

    /// How far beyond the middle of its lane a vehicle stands at stop `i`, towards the kerb, m: at the kerb
    /// for a curbside stop, in the middle of the recess for a bay; None for via points or unsnapped stops.
    fn stop_shift(&self, g: &RoadGraph, i: usize) -> Option<f64> {
        let p = &self.points[i];
        let a = p.anchor.filter(|_| p.kind.is_stop())?;
        let seg = &g.segments[g.arcs[a.arc as usize].segment as usize];
        let kerb = seg.width_m / 2.0;
        let lane = kerb_lane_offset(g, a.arc);
        let target = match p.design {
            StopDesign::Curbside => kerb - VEHICLE_WIDTH_M / 2.0 - 0.2,
            StopDesign::Bay => kerb + BAY_DEPTH_M / 2.0,
        };
        Some((target - lane).max(0.0))
    }

    /// The route of a leg in its lane, swinging towards the kerb (or into the bay) at the stops at its ends.
    fn leg_lane(&self, g: &RoadGraph, p: &Path, i: usize, j: usize) -> Vec<[f64; 2]> {
        let lane = lane_line(g, p, self.rules.traffic_side);
        let ends = (self.stop_shift(g, i), self.stop_shift(g, j));
        if ends == (None, None) {
            return to_lonlat(g, &lane);
        }
        let half = (self.profile.length_m + 3.0) / 2.0;
        to_lonlat(
            g,
            &swing(&lane, ends, half, STOP_TAPER_M, self.rules.traffic_side),
        )
    }

    fn display_xy(&self, g: &RoadGraph, p: &RoutePoint) -> (f64, f64) {
        let Some(a) = p.anchor else { return p.click };
        let on = g.point_on_arc(a.arc, a.t);
        if !p.kind.is_stop() {
            return on;
        }
        // Stops sit on the sidewalk: half the carriageway plus 1.5 m from the centreline.
        let arc = &g.arcs[a.arc as usize];
        let seg = &g.segments[arc.segment as usize];
        let (sa, sb) = (g.nodes[seg.a as usize].xy, g.nodes[seg.b as usize].xy);
        let (dx, dy) = (sb.0 - sa.0, sb.1 - sa.1);
        let len = dx.hypot(dy).max(1e-9);
        // Behind the recess when the stop is a bay.
        let bay = if p.design == StopDesign::Bay {
            BAY_DEPTH_M
        } else {
            0.0
        };
        let off = (seg.width_m / 2.0 + bay + 1.5) * p.side.unwrap_or(-1.0);
        (on.0 - dy / len * off, on.1 + dx / len * off)
    }

    fn depot_trip(
        &self,
        g: &RoadGraph,
        depot: &Depot,
        stop: &RoutePoint,
        pull_out: bool,
    ) -> DepotTripView {
        let kind = if pull_out { "pull_out" } else { "pull_in" };
        let fail = |m: Msg| DepotTripView {
            kind,
            stop: stop.id,
            coords: Vec::new(),
            length_m: 0.0,
            time_s: 0.0,
            crossing_wait_s: 0.0,
            junction_waits: JunctionWaitView::default(),
            status: Status::Error,
            message: Some(m.english()),
            message_msg: Some(m),
        };
        let gates = depot.gates(pull_out);
        if gates.is_empty() {
            return fail(if pull_out {
                msg!("street.depot.no_exit_gate")
            } else {
                msg!("street.depot.no_entrance_gate")
            });
        }
        if gates.iter().all(|x| x.error.is_some()) {
            return fail(
                gates[0]
                    .error
                    .clone()
                    .unwrap_or_else(|| msg!("street.line.not_on_road")),
            );
        }
        let Some(s) = stop.anchor else {
            return fail(msg!("street.depot.terminal_off_road"));
        };
        let best = gates
            .iter()
            .flat_map(|x| x.candidates.iter())
            .filter_map(|&d| {
                let (a, b) = if pull_out { (d, s) } else { (s, d) };
                route(
                    g,
                    &self.profile,
                    a,
                    b,
                    SearchOptions {
                        allow_u_turns: false,
                    },
                )
            })
            .min_by(|x, y| x.time_s.total_cmp(&y.time_s));
        match best {
            Some(p) => {
                let wait: f64 = self
                    .level_crossings
                    .iter()
                    .map(|lc| passes(g, &p, lc) as f64 * lc.wait.wait_s)
                    .sum();
                let junction_waits = path_waits(g, &p, &self.junction_waits);
                DepotTripView {
                    kind,
                    stop: stop.id,
                    coords: to_lonlat(g, &p.xy),
                    length_m: p.length_m,
                    time_s: p.time_s + wait + junction_waits.wait_s,
                    crossing_wait_s: wait,
                    junction_waits,
                    status: Status::Ok,
                    message: None,
                    message_msg: None,
                }
            }
            None => fail(msg!("street.depot.no_path")),
        }
    }

    /// Purpose: say where the GIS tab's street setups make the line go round a street, or move a stop
    /// off one. `osm` is the road graph of the same streets without the setups (same projection), and
    /// `closed` what the setups take away from buses ([`crate::closures::bus_closures`]).
    /// Side effects: marks the legs and stops of `view` (from [`StreetLine::view`] on `g`): a leg gets
    /// the route as drawn ([`LegView::setup_detour`]) and a warning; a stop moved to another street
    /// gets a warning, a stop with no street left an error naming the closed street.
    pub fn mark_setup_closures(
        &self,
        view: &mut LineView,
        g: &RoadGraph,
        osm: &RoadGraph,
        closed: &HashMap<i64, crate::closures::Closed>,
    ) {
        if closed.is_empty() || self.points.is_empty() {
            return;
        }
        let blocked = |a: u32| {
            let arc = &osm.arcs[a as usize];
            closed.get(&arc.way).is_some_and(|c| {
                if osm.segments[arc.segment as usize].fwd == Some(a) {
                    c.forward
                } else {
                    c.backward
                }
            })
        };
        let street = |name: &Option<String>| name.clone().unwrap_or_default();
        let mut free = self.clone();
        free.rebuild(osm);
        for (i, lv) in view.legs.iter_mut().enumerate() {
            let Some(op) = free.legs.get(i).and_then(|l| l.path.as_ref()) else {
                continue;
            };
            let mut streets = Vec::new();
            let mut ways = Vec::new();
            for &a in &op.arcs {
                if !blocked(a) {
                    continue;
                }
                let arc = &osm.arcs[a as usize];
                if ways.last() != Some(&arc.way) {
                    ways.push(arc.way);
                    streets.push(street(&arc.name));
                }
            }
            if ways.is_empty() {
                continue;
            }
            let routed = self.legs.get(i).and_then(|l| l.path.as_ref());
            let extra_m = routed.map(|p| (p.length_m - op.length_m).max(0.0));
            let names = join_names(&streets);
            // The closure is why the leg goes another way: it is said over any other warning of the
            // leg (a long detour, turning round), which it usually explains. A leg not found keeps its error.
            if lv.status != Status::Error {
                let m = match extra_m {
                    Some(e) => msg!(
                        "street.line.setup_closed",
                        streets = names,
                        extra = format!("{e:.0} m")
                    ),
                    None => msg!("street.line.setup_closed_no_route", streets = names),
                };
                lv.status = Status::Warning;
                lv.message = Some(m.english());
                lv.message_msg = Some(m);
            }
            lv.setup_detour = Some(SetupDetour {
                coords: to_lonlat(osm, &op.xy),
                streets,
                ways,
                extra_m,
            });
        }
        for (k, pv) in view.points.iter_mut().enumerate() {
            let (Some(fp), Some(p)) = (free.points.get(k), self.points.get(k)) else {
                continue;
            };
            if !p.kind.is_stop() {
                continue;
            }
            let Some(fa) = fp.anchor else { continue };
            if !blocked(fa.arc) {
                continue;
            }
            let from = street(&osm.arcs[fa.arc as usize].name);
            let m = match p.anchor {
                Some(a) => {
                    let d = dist(osm.point_on_arc(fa.arc, fa.t), g.point_on_arc(a.arc, a.t));
                    let to = street(&g.arcs[a.arc as usize].name);
                    if pv.status != Status::Ok {
                        continue;
                    }
                    pv.status = Status::Warning;
                    msg!(
                        "street.line.stop_moved",
                        from = from,
                        to = to,
                        distance = format!("{d:.0} m")
                    )
                }
                None => {
                    // One direction closed: the point's own message (the sidewalk the doors
                    // don't open to) already says what to do.
                    let way = osm.arcs[fa.arc as usize].way;
                    if !closed.get(&way).is_some_and(|c| c.forward && c.backward) {
                        continue;
                    }
                    pv.status = Status::Error;
                    msg!("street.line.stop_closed", street = from)
                }
            };
            pv.message = Some(m.english());
            pv.message_msg = Some(m);
        }
    }

    /// Purpose: a leg as the UI sees it: its path in degrees and lane, speeds, waits and checks.
    /// Inputs: the leg, its index, the indexes of the points it runs from and to, and their positions (drawn as a
    /// straight line when the leg failed).
    #[allow(clippy::too_many_arguments)]
    fn leg_view(
        &self,
        g: &RoadGraph,
        l: &Leg,
        i_leg: usize,
        i: usize,
        j: usize,
        from_ll: [f64; 2],
        to_ll: [f64; 2],
    ) -> LegView {
        let coords = match &l.path {
            Some(p) => to_lonlat(g, &p.xy),
            None => vec![from_ll, to_ll],
        };
        let lane_coords = l
            .path
            .as_ref()
            .map(|p| self.leg_lane(g, p, i, j))
            .unwrap_or_default();
        let mut ways: Vec<i64> = Vec::new();
        for a in l.path.iter().flat_map(|p| &p.arcs) {
            let w = g.arcs[*a as usize].way;
            if ways.last() != Some(&w) {
                ways.push(w);
            }
        }
        let level_crossings: Vec<LegCrossingView> = l
            .path
            .iter()
            .flat_map(|p| {
                self.level_crossings
                    .iter()
                    .enumerate()
                    .filter_map(move |(k, lc)| {
                        let n = passes(g, p, lc);
                        (n > 0).then_some(LegCrossingView {
                            crossing: k,
                            passes: n,
                            wait_s: n as f64 * lc.wait.wait_s,
                        })
                    })
            })
            .collect();
        let crossing_wait_s = level_crossings.iter().map(|c| c.wait_s).sum();
        let junction_waits = l
            .path
            .as_ref()
            .map(|p| path_waits(g, p, &self.junction_waits))
            .unwrap_or_default();
        LegView {
            index: i_leg,
            from: self.points[i].id,
            to: self.points[j].id,
            coords,
            lane_coords,
            speeds_kmh: l
                .path
                .as_ref()
                .map(|p| segment_speeds_kmh(g, &self.profile, p))
                .unwrap_or_default(),
            length_m: l.path.as_ref().map_or(0.0, |p| p.length_m),
            time_s: l.path.as_ref().map_or(0.0, |p| p.time_s)
                + crossing_wait_s
                + junction_waits.wait_s,
            crossing_wait_s,
            level_crossings,
            junction_waits,
            traffic_delay_s: l.path.as_ref().map_or(0.0, |p| p.traffic_delay_s),
            mixed_traffic_m: l.path.as_ref().map_or(0.0, |p| p.mixed_traffic_m),
            bus_lane_m: l.path.as_ref().map_or(0.0, |p| p.bus_lane_m),
            direct_m: l.direct_m,
            status: l.status,
            message: l.message.as_ref().map(Msg::english),
            message_msg: l.message.clone(),
            ways,
            setup_detour: None,
        }
    }

    /// Purpose: the route a short turn takes from the stop where its trips turn back to the stop they start back
    /// from (`from` and `to` are point ids), routed and checked like a leg of the line. Its index is the line's
    /// number of legs. None when either point is not on the line.
    pub fn turn_leg(&self, g: &RoadGraph, from: u32, to: u32) -> Option<LegView> {
        let i = self.points.iter().position(|p| p.id == from)?;
        let j = self.points.iter().position(|p| p.id == to)?;
        let lonlat = |k: usize| {
            let (x, y) = self.display_xy(g, &self.points[k]);
            let (lon, lat) = g.proj.to_lonlat(x, y);
            [lon, lat]
        };
        let leg = match (self.points[i].anchor, self.points[j].anchor) {
            (Some(a), Some(b)) => {
                let path = route(
                    g,
                    &self.profile,
                    a,
                    b,
                    SearchOptions {
                        allow_u_turns: false,
                    },
                );
                self.judge(g, a, b, path)
            }
            _ => Leg {
                path: None,
                direct_m: None,
                status: Status::Error,
                message: Some(msg!("street.line.not_on_road")),
            },
        };
        Some(self.leg_view(g, &leg, self.points.len(), i, j, lonlat(i), lonlat(j)))
    }

    /// Purpose: everything the editor draws and lists.
    pub fn view(&self, g: &RoadGraph) -> LineView {
        let n = self.points.len();
        let mut issues = Vec::new();
        let points: Vec<PointView> = self
            .points
            .iter()
            .enumerate()
            .map(|(seq, p)| {
                let (lon, lat) = g
                    .proj
                    .to_lonlat(self.display_xy(g, p).0, self.display_xy(g, p).1);
                let bearing_deg = p.anchor.map(|a| {
                    let h = g.arcs[a.arc as usize].heading.to_degrees();
                    (90.0 - h).rem_euclid(360.0)
                });
                PointView {
                    bearing_deg,
                    bay: self.bay(g, p),
                    design: p.design,
                    recess: self.recess(g, p),
                    id: p.id,
                    seq,
                    kind: p.kind,
                    name: self.point_name(g, p, seq),
                    lonlat: [lon, lat],
                    status: if p.error.is_some() {
                        Status::Error
                    } else {
                        Status::Ok
                    },
                    message: p.error.as_ref().map(Msg::english),
                    message_msg: p.error.clone(),
                }
            })
            .collect();
        // A stop that stands just before a junction blocks it, or the turn lanes leading to it.
        let mut points = points;
        let clearance = self.rules.stop_junction_clearance_m;
        if clearance > 0.0 {
            for (pv, p) in points.iter_mut().zip(&self.points) {
                if pv.status != Status::Ok || !p.kind.is_stop() {
                    continue;
                }
                let Some(a) = p.anchor else { continue };
                let Some(d) = junction_ahead_m(g, a.arc, a.t, clearance) else {
                    continue;
                };
                let m = msg!(
                    "street.line.stop_near_junction",
                    distance = format!("{d:.0} m"),
                    limit = format!("{clearance:.0} m")
                );
                pv.status = Status::Warning;
                pv.message = Some(m.english());
                pv.message_msg = Some(m);
            }
        }
        let legs: Vec<LegView> = if n < 2 {
            Vec::new()
        } else {
            self.legs
                .iter()
                .enumerate()
                .map(|(i, l)| {
                    let j = (i + 1) % n;
                    self.leg_view(g, l, i, i, j, points[i].lonlat, points[j].lonlat)
                })
                .collect()
        };
        let length_m = legs.iter().map(|l| l.length_m).sum();
        let time_s = legs.iter().map(|l| l.time_s).sum();
        let crossing_wait_s = legs.iter().map(|l| l.crossing_wait_s).sum();
        let mut junction_waits = JunctionWaitView::default();
        for l in &legs {
            junction_waits.add(&l.junction_waits, 1);
        }
        // Crossings the circuit passes, renumbered in order of first pass.
        let mut used: Vec<usize> = Vec::new();
        for l in &legs {
            for c in &l.level_crossings {
                if !used.contains(&c.crossing) {
                    used.push(c.crossing);
                }
            }
        }
        let mut legs = legs;
        for l in &mut legs {
            for c in &mut l.level_crossings {
                c.crossing = used.iter().position(|&k| k == c.crossing).expect("listed");
            }
        }
        let level_crossings: Vec<LineCrossingView> = used
            .iter()
            .enumerate()
            .map(|(k, &i)| {
                let lc = &self.level_crossings[i];
                let on: Vec<&LegCrossingView> = legs
                    .iter()
                    .flat_map(|l| &l.level_crossings)
                    .filter(|c| c.crossing == k)
                    .collect();
                LineCrossingView {
                    ids: lc.ids.clone(),
                    street: lc.street.clone(),
                    modes: lc.modes.clone(),
                    protection: lc.protection.clone(),
                    lonlat: lc.lonlat,
                    wait: lc.wait.clone(),
                    passes: on.iter().map(|c| c.passes).sum(),
                    wait_s: on.iter().map(|c| c.wait_s).sum(),
                }
            })
            .collect();
        let traffic_delay_s: f64 = legs.iter().map(|l| l.traffic_delay_s).sum();
        let mixed_traffic_m: f64 = legs.iter().map(|l| l.mixed_traffic_m).sum();
        let bus_lane_m = legs.iter().map(|l| l.bus_lane_m).sum();
        let mixed_streets = mixed_streets(g, &self.legs);
        // Only when the traffic holds the buses up by a minute or more a round: the text says they run late, and
        // "about 0 min" says they don't.
        if mixed_traffic_m >= MIXED_WARN_M && traffic_delay_s >= 30.0 {
            let names: Vec<&str> = mixed_streets
                .iter()
                .filter(|m| !m.name.is_empty())
                .map(|m| m.name.as_str())
                .fold(Vec::new(), |mut v, n| {
                    if !v.contains(&n) {
                        v.push(n);
                    }
                    v
                });
            let length = format!("{:.1} km", mixed_traffic_m / 1000.0);
            let delay = format!("{:.0} min", traffic_delay_s / 60.0);
            issues.push(match names.len() {
                0 => msg!("street.line.mixed_traffic", length = length, delay = delay),
                1..=3 => msg!(
                    "street.line.mixed_traffic_along",
                    length = length,
                    streets = names.join(", "),
                    delay = delay
                ),
                _ => msg!(
                    "street.line.mixed_traffic_along_more",
                    length = length,
                    streets = names[..3].join(", "),
                    more = (names.len() - 3).to_string(),
                    delay = delay
                ),
            });
        }

        let stops: Vec<usize> = (0..n).filter(|&i| self.points[i].kind.is_stop()).collect();
        let ends: Vec<usize> = (0..n)
            .filter(|&i| self.points[i].kind == PointKind::EndStop)
            .collect();
        if n >= 2 && stops.len() < 2 {
            issues.push(msg!("street.line.two_stops"));
        }
        if ends.len() > 2 {
            issues.push(msg!("street.line.end_stops"));
        }
        if legs.iter().any(|l| l.status == Status::Error) {
            issues.push(msg!("street.line.red_legs"));
        }
        let directions = if n < 2 || stops.is_empty() || ends.len() > 2 {
            Vec::new()
        } else {
            let starts: Vec<usize> = if ends.is_empty() {
                vec![stops[0]]
            } else {
                ends.clone()
            };
            starts
                .iter()
                .enumerate()
                .map(|(d, &s)| {
                    let stop_at = starts.get((d + 1) % starts.len()).copied().unwrap_or(s);
                    let mut leg_ids = Vec::new();
                    let mut stop_ids = vec![self.points[s].id];
                    let mut k = s;
                    loop {
                        leg_ids.push(k);
                        k = (k + 1) % n;
                        if self.points[k].kind.is_stop() {
                            stop_ids.push(self.points[k].id);
                        }
                        if k == stop_at {
                            break;
                        }
                    }
                    let length_m: f64 = leg_ids.iter().map(|&l| legs[l].length_m).sum();
                    let straight_m = if stop_at == s {
                        0.0
                    } else {
                        let (a, b) = (points[s].lonlat, points[stop_at].lonlat);
                        dist(g.proj.to_xy(a[0], a[1]), g.proj.to_xy(b[0], b[1]))
                    };
                    let directness = (straight_m > 0.0
                        && straight_m >= self.rules.directness_min_m)
                        .then_some(length_m / straight_m);
                    DirectionView {
                        direction: d as u8,
                        stops: stop_ids,
                        length_m,
                        time_s: leg_ids.iter().map(|&l| legs[l].time_s).sum(),
                        legs: leg_ids,
                        straight_m,
                        directness,
                    }
                })
                .collect()
        };
        if !legs.iter().any(|l| l.status == Status::Error) {
            for dv in &directions {
                let Some(ratio) = dv.directness else { continue };
                if ratio <= self.rules.directness_warn_ratio {
                    continue;
                }
                let name = |id: u32| {
                    points
                        .iter()
                        .find(|p| p.id == id)
                        .map(|p| p.name.clone())
                        .unwrap_or_default()
                };
                let (first, last) = (dv.stops[0], *dv.stops.last().unwrap_or(&dv.stops[0]));
                issues.push(msg!(
                    "street.line.indirect",
                    from = name(first),
                    to = name(last),
                    ratio = format!("{ratio:.2}"),
                    length = format!("{:.1} km", dv.length_m / 1000.0),
                    straight = format!("{:.1} km", dv.straight_m / 1000.0),
                    limit = format!("{:.2}", self.rules.directness_warn_ratio)
                ));
            }
        }
        let station_groups = self.groups(&stops, &points);
        let terminals: Vec<usize> = if !ends.is_empty() {
            ends
        } else {
            stops.first().copied().into_iter().collect()
        };
        let depot_trips = match &self.depot {
            Some(d) => terminals
                .iter()
                .flat_map(|&t| {
                    [
                        self.depot_trip(g, d, &self.points[t], true),
                        self.depot_trip(g, d, &self.points[t], false),
                    ]
                })
                .collect(),
            None => Vec::new(),
        };
        let depot = self.depot.as_ref().and_then(Depot::first).map(|d| {
            let xy = d
                .candidates
                .first()
                .map_or(d.click, |a| g.point_on_arc(a.arc, a.t));
            let (lon, lat) = g.proj.to_lonlat(xy.0, xy.1);
            [lon, lat]
        });
        if let Some(d) = &self.depot {
            for e in d
                .exits
                .iter()
                .chain(&d.entrances)
                .filter_map(|x| x.error.clone())
            {
                let m = msg!("street.depot.problem", problem = e);
                if !issues.contains(&m) {
                    issues.push(m);
                }
            }
        }
        LineView {
            points,
            legs,
            directions,
            station_groups,
            depot,
            depot_trips,
            issues: issues.iter().map(Msg::english).collect(),
            issue_msgs: issues,
            length_m,
            time_s,
            level_crossings,
            crossing_wait_s,
            junction_waits,
            traffic_delay_s,
            mixed_traffic_m,
            bus_lane_m,
            mixed_streets,
        }
    }

    /// Stops within the grouping distance form one station group named after its first stop.
    fn groups(&self, stops: &[usize], points: &[PointView]) -> Vec<StationGroupView> {
        let mut parent: Vec<usize> = (0..stops.len()).collect();
        fn find(p: &mut [usize], i: usize) -> usize {
            let mut r = i;
            while p[r] != r {
                r = p[r];
            }
            p[i] = r;
            r
        }
        for x in 0..stops.len() {
            for y in x + 1..stops.len() {
                let (a, b) = (&self.points[stops[x]], &self.points[stops[y]]);
                if dist(a.click, b.click) <= self.rules.grouping_distance_m {
                    let (rx, ry) = (find(&mut parent, x), find(&mut parent, y));
                    parent[rx.max(ry)] = rx.min(ry);
                }
            }
        }
        let mut groups: Vec<StationGroupView> = Vec::new();
        let mut root_of: Vec<Option<usize>> = vec![None; stops.len()];
        for x in 0..stops.len() {
            let r = find(&mut parent, x);
            match root_of[r] {
                Some(gi) => groups[gi].stops.push(points[stops[x]].id),
                None => {
                    root_of[r] = Some(groups.len());
                    groups.push(StationGroupView {
                        name: points[stops[x]].name.clone(),
                        stops: vec![points[stops[x]].id],
                    });
                }
            }
        }
        groups
    }
}

/// Purpose: the main roads driven in the general traffic over all legs, longest first.
fn mixed_streets(g: &RoadGraph, legs: &[Leg]) -> Vec<MixedStreet> {
    let mut out: Vec<MixedStreet> = Vec::new();
    for p in legs.iter().filter_map(|l| l.path.as_ref()) {
        for &a in &p.arcs {
            let arc = &g.arcs[a as usize];
            if !arc.main_road || arc.bus_lane {
                continue;
            }
            match out.iter_mut().find(|m| m.way == arc.way) {
                Some(m) => m.length_m += arc.length_m,
                None => out.push(MixedStreet {
                    way: arc.way,
                    name: arc.name.clone().unwrap_or_default(),
                    length_m: arc.length_m,
                }),
            }
        }
    }
    out.sort_by(|a, b| b.length_m.total_cmp(&a.length_m));
    out
}

impl Leg {
    fn empty() -> Self {
        Leg {
            path: None,
            direct_m: None,
            status: Status::Ok,
            message: None,
        }
    }
}

/// Body width of a bus or tram, m (the vehicle profile has none).
const VEHICLE_WIDTH_M: f64 = 2.55;

/// Spacing of the points a lane line is cut into where it swings to a stop, m.
const SWING_STEP_M: f64 = 2.0;

/// Purpose: a lane line moved sideways near its ends, where it serves a stop: by `ends.0` at its start and
/// `ends.1` at its end (m towards the kerb; None: no stop), fully within `hold` m of the end and easing back
/// to the lane over `taper` m after that.
/// Output: the moved line, cut into points `SWING_STEP_M` apart (local metres).
fn swing(
    line: &[(f64, f64)],
    ends: (Option<f64>, Option<f64>),
    hold: f64,
    taper: f64,
    side: TrafficSide,
) -> Vec<(f64, f64)> {
    // Points along the line, close enough together for the bend, with the distance from the start.
    let mut pts: Vec<((f64, f64), f64)> = Vec::new();
    let mut s = 0.0;
    for w in line.windows(2) {
        let (a, b) = (w[0], w[1]);
        let d = (b.0 - a.0).hypot(b.1 - a.1);
        let n = (d / SWING_STEP_M).ceil().max(1.0) as usize;
        for k in 0..n {
            let f = k as f64 / n as f64;
            pts.push(((a.0 + (b.0 - a.0) * f, a.1 + (b.1 - a.1) * f), s + d * f));
        }
        s += d;
    }
    if let Some(&last) = line.last() {
        pts.push((last, s));
    }
    let total = s;
    if pts.len() < 2 {
        return line.to_vec();
    }
    let sign = match side {
        TrafficSide::Right => 1.0,
        TrafficSide::Left => -1.0,
    };
    // Full shift within `hold`, then a smooth ease back over `taper`.
    let weight = |d: f64| {
        if d <= hold {
            1.0
        } else if d >= hold + taper {
            0.0
        } else {
            let x = 1.0 - (d - hold) / taper;
            x * x * (3.0 - 2.0 * x)
        }
    };
    let n = pts.len();
    (0..n)
        .map(|k| {
            let (p, d) = pts[k];
            let shift =
                (ends.0.unwrap_or(0.0) * weight(d)).max(ends.1.unwrap_or(0.0) * weight(total - d));
            if shift <= 0.0 {
                return p;
            }
            let (a, b) = (pts[k.saturating_sub(1)].0, pts[(k + 1).min(n - 1)].0);
            let (dx, dy) = (b.0 - a.0, b.1 - a.1);
            let len = dx.hypot(dy);
            if len < 1e-9 {
                return p;
            }
            // Right of travel is (dy, -dx).
            (p.0 + dy / len * shift * sign, p.1 - dx / len * shift * sign)
        })
        .collect()
}

/// Depth of a stop's waiting area on the sidewalk, from the kerb, m.
const SIDEWALK_STOP_M: f64 = 2.5;

/// Width of a traffic lane where OSM gives no lane count, m.
const LANE_M: f64 = 3.25;

/// Purpose: how far the middle of the kerb-side lane of an arc's direction is from the street's centreline,
/// m: on a two-way street the kerb lane of its half, on a one-way street the kerb lane of the whole width.
fn kerb_lane_offset(g: &RoadGraph, arc: u32) -> f64 {
    let a = &g.arcs[arc as usize];
    let seg = &g.segments[a.segment as usize];
    let two_way = seg.fwd.is_some() && seg.bwd.is_some();
    let half = seg.width_m / 2.0;
    let side = if two_way { half } else { seg.width_m };
    let lane = LANE_M.min(side);
    // From the centreline to the kerb, less half a lane.
    (half - lane / 2.0).max(0.0)
}

/// One piece of a path moved sideways: its start, its end, and its direction (None with no length).
type Piece = ((f64, f64), (f64, f64), Option<(f64, f64)>);

/// Purpose: a path's polyline moved, arc by arc, into the kerb-side lane of the direction driven (right of
/// travel in right-hand traffic, left in left-hand traffic), corners joined where the moved lines meet.
/// Output: points in local metres, as many as the path's.
pub(crate) fn lane_line(g: &RoadGraph, p: &Path, side: TrafficSide) -> Vec<(f64, f64)> {
    let xy = &p.xy;
    if xy.len() < 2 || p.arcs.len() + 1 != xy.len() {
        return xy.clone();
    }
    let sign = match side {
        TrafficSide::Right => 1.0,
        TrafficSide::Left => -1.0,
    };
    // Each piece moved sideways: start, end, and its direction (None for a piece with no length).
    let pieces: Vec<Piece> = (0..p.arcs.len())
        .map(|k| {
            let (a, b) = (xy[k], xy[k + 1]);
            let (dx, dy) = (b.0 - a.0, b.1 - a.1);
            let len = dx.hypot(dy);
            if len < 1e-6 {
                return (a, b, None);
            }
            let (ux, uy) = (dx / len, dy / len);
            // Right of travel is (uy, -ux).
            let off = kerb_lane_offset(g, p.arcs[k]) * sign;
            let (nx, ny) = (uy * off, -ux * off);
            ((a.0 + nx, a.1 + ny), (b.0 + nx, b.1 + ny), Some((ux, uy)))
        })
        .collect();
    let mut out = Vec::with_capacity(xy.len());
    for (i, &here) in xy.iter().enumerate() {
        let before = i.checked_sub(1).map(|k| pieces[k]);
        let after = pieces.get(i).copied();
        let at = match (before, after) {
            (Some(b), Some(a)) => match (b.2, a.2) {
                (Some(u), Some(v)) => {
                    // Where the two moved lines cross; the middle of their ends when they are about parallel
                    // or cross far away (a sharp turn).
                    let mid = ((b.1 .0 + a.0 .0) / 2.0, (b.1 .1 + a.0 .1) / 2.0);
                    let cross = u.0 * v.1 - u.1 * v.0;
                    if cross.abs() < 0.05 {
                        mid
                    } else {
                        let (wx, wy) = (a.0 .0 - b.1 .0, a.0 .1 - b.1 .1);
                        let t = (wx * v.1 - wy * v.0) / cross;
                        let q = (b.1 .0 + u.0 * t, b.1 .1 + u.1 * t);
                        if (q.0 - here.0).hypot(q.1 - here.1) > 15.0 {
                            mid
                        } else {
                            q
                        }
                    }
                }
                (Some(_), None) => b.1,
                (None, Some(_)) => a.0,
                (None, None) => here,
            },
            (Some(b), None) => b.1,
            (None, Some(a)) => a.0,
            (None, None) => here,
        };
        out.push(at);
    }
    out
}

fn to_lonlat(g: &RoadGraph, xy: &[(f64, f64)]) -> Vec<[f64; 2]> {
    xy.iter()
        .map(|&(x, y)| {
            let (lon, lat) = g.proj.to_lonlat(x, y);
            [lon, lat]
        })
        .collect()
}

/// Whether two anchors are the same place and direction.
fn same_anchor(a: Option<Anchor>, b: Option<Anchor>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => a.arc == b.arc && a.t.to_bits() == b.t.to_bits(),
        _ => false,
    }
}

/// Purpose: street names for a message: the named ones, without repeats, joined by commas.
fn join_names(names: &[String]) -> String {
    let mut seen: Vec<&str> = Vec::new();
    for n in names.iter().filter(|n| !n.is_empty()) {
        if !seen.contains(&n.as_str()) {
            seen.push(n);
        }
    }
    if seen.is_empty() {
        "an unnamed street".into()
    } else {
        seen.join(", ")
    }
}

/// Purpose: how far ahead of a point on `arc` (at `t`, 0 to 1) the next junction is, along the street in the
/// direction driven, following the street through nodes that are not junctions.
/// Output: the distance in metres when a junction is closer than `within`, else None (also on a dead end).
fn junction_ahead_m(g: &RoadGraph, arc: u32, t: f64, within: f64) -> Option<f64> {
    let first = &g.arcs[arc as usize];
    let mut d = (1.0 - t.clamp(0.0, 1.0)) * first.length_m;
    let (mut from, mut node) = (first.from, first.to);
    for _ in 0..64 {
        if d >= within {
            return None;
        }
        if is_junction(g, node) {
            return Some(d);
        }
        // The street goes on through a node with one other neighbour: follow it.
        let next = g.out[node as usize]
            .iter()
            .map(|&k| &g.arcs[k as usize])
            .find(|n| n.to != from)?;
        d += next.length_m;
        from = node;
        node = next.to;
    }
    None
}
