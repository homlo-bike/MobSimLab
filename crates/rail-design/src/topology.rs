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
use crate::model::{Anchor, Level, Network, StorageRole, TrackUse};
use crate::params::RailMode;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};

/// Schema id of the export.
pub const SCHEMA: &str = "mobsimlab.rail-topology/1";
/// Section ends closer than this are one node, m.
const JOIN_M: f64 = 0.5;

/// The whole export.
#[derive(Debug, Clone, Serialize)]
pub struct Topology {
    /// Schema id ([`SCHEMA`]).
    pub schema: &'static str,
    /// Origin of the local metres, `[lon, lat]`.
    pub origin: [f64; 2],
    /// The network's mode.
    pub mode: RailMode,
    /// Railway systems in the drawing.
    pub modes: Vec<RailMode>,
    /// No design errors: the topology can be used for operations.
    pub valid: bool,
    /// Design errors, if any.
    pub errors: Vec<String>,
    /// Nodes.
    pub nodes: Vec<Node>,
    /// Physical track sections.
    pub sections: Vec<Section>,
    /// Movements a train may make through a node, in both directions.
    pub links: Vec<Link>,
    /// Switches.
    pub switches: Vec<SwitchOut>,
    /// Platform edges.
    pub platform_edges: Vec<PlatformEdge>,
    /// Crossings of two alignments.
    pub crossings: Vec<CrossingOut>,
    /// Level crossings with streets.
    pub level_crossings: Vec<LevelCrossingOut>,
    /// Groups of connected storage sections (stabling and depot).
    pub depot_groups: Vec<DepotGroup>,
    /// Stretches where tram or light rail track runs along a street.
    pub street_running: Vec<StreetRunningOut>,
    /// Where free ends of new track join existing railways from OpenStreetMap.
    pub existing_joins: Vec<ExistingJoinOut>,
    /// Signals: the generated plan with the planner's changes.
    pub signals: Vec<SignalOut>,
    /// The signals are the generated plan, without changes by the planner.
    pub signals_generated: bool,
    /// The whole generated plan in document form, before the planner's changes.
    #[serde(skip)]
    pub generated: Vec<crate::signal::Signal>,
    /// The effective plan in document form: generated signals not removed or replaced, and the
    /// planner's own.
    #[serde(skip)]
    pub plan: Vec<crate::signal::PlanSignal>,
    /// What the planner's changes to the generated plan do: missing, misplaced, or helpful
    /// signals.
    #[serde(skip)]
    pub signal_issues: Vec<crate::issue::Issue>,
}

/// Track running along a street (`crate::street_running`).
#[derive(Debug, Clone, Serialize)]
pub struct StreetRunningOut {
    /// Stable id `sr{track}-{way}-{n}`.
    pub id: String,
    /// Track (alignment) id.
    pub track: u32,
    /// Stretch on the track's centre line, m.
    pub from_m: f64,
    /// End of the stretch, m.
    pub to_m: f64,
    /// Line sections along the stretch.
    pub sections: Vec<String>,
    /// `reserved` (own lane), `mixed` (in road traffic) or `pedestrian_zone`.
    pub running: crate::street_running::Running,
    /// Road speed limit the tram keeps to, km/h (already in the sections' `speed_kmh`).
    pub speed_limit_kmh: f64,
    /// The street.
    pub street: crate::street_running::RunningStreet,
    /// Stations (tram stops) on the stretch.
    pub stops: Vec<u32>,
    /// The tram's own lane is separated from the traffic (kerb, barrier or track bed).
    pub separated: bool,
    /// `setup` (set in the GIS tab) or `osm` (inferred from the street's width).
    pub source: &'static str,
    /// Expected extra running time in traffic, share of the running time at the speed limit.
    pub traffic_delay_share: f64,
}

/// A free end of new track that joins an existing railway (`crate::existing`).
#[derive(Debug, Clone, Serialize)]
pub struct ExistingJoinOut {
    /// Track (alignment) id.
    pub track: u32,
    /// 0 the track's start, 1 its end.
    pub end: u8,
    /// The `end` nodes there (one per line of the track).
    pub nodes: Vec<String>,
    /// OSM way id of the existing track.
    pub way: i64,
    /// Existing railway's name, empty when unnamed.
    pub name: String,
    /// Its OSM `railway` kind (`rail`, `tram`, `light_rail`, `subway`, ...).
    pub railway: String,
    /// The new track continues the existing way at its end; otherwise a new turnout goes into the
    /// existing track.
    pub continues: bool,
}

/// A signal on a section.
#[derive(Debug, Clone, Serialize)]
pub struct SignalOut {
    /// Id: `sg{document id}` for planned signals, `g{n}` for generated ones.
    pub id: String,
    /// Section it stands on.
    pub section: String,
    /// Offset from the section's `from` end, m.
    pub chainage_m: f64,
    /// Direction of travel it governs: `to` (from `from` towards `to`) or `from`.
    pub facing: &'static str,
    /// `main`, `block`, `shunting`, `distant`, `speed` or `speed_warning`.
    pub kind: crate::signal::SignalKind,
    /// Overlap beyond the signal, m; null when trains drive on sight, and for distant and speed
    /// signals, which trains pass without stopping.
    pub overlap_m: Option<f64>,
    /// A lineside signal with lights; false for a block marker under cab signalling.
    pub lineside: bool,
    /// Speed shown by a speed signal or announced by a speed warning, km/h; null otherwise.
    pub speed_kmh: Option<f64>,
}

/// Where section ends meet.
#[derive(Debug, Clone, Serialize)]
pub struct Node {
    /// Id.
    pub id: String,
    /// `end` (one section: buffer stop or unconnected end), `join` or `switch`.
    pub kind: &'static str,
    /// Switch at this node.
    pub switch: Option<u32>,
    /// Position, m east and north of the origin.
    pub x: f64,
    /// Position, m north.
    pub y: f64,
}

/// A value over a stretch of a section, offsets from the section's `from` node.
#[derive(Debug, Clone, Serialize)]
pub struct Range<T> {
    /// Start, m.
    pub from_m: f64,
    /// End, m.
    pub to_m: f64,
    /// Value.
    pub value: T,
}

/// Electrification of a section.
#[derive(Debug, Clone, Serialize)]
pub struct Power {
    /// `overhead`, `third_rail` or `none`.
    pub kind: &'static str,
    /// Supply system id from the assumption library, if electrified.
    pub system: Option<String>,
}

/// What a section is part of.
#[derive(Debug, Clone, Serialize)]
pub struct Source {
    /// `track`, `station` or `switch`.
    pub kind: &'static str,
    /// Document id of the track, station or switch.
    #[serde(rename = "ref")]
    pub id: u32,
    /// Line of a double track (0 left, 1 right), station track index or switch leg.
    pub index: usize,
    /// Chainage range on the track's centre line (track sections only), m.
    pub chainage_m: Option<[f64; 2]>,
}

/// A physical track between two nodes.
#[derive(Debug, Clone, Serialize)]
pub struct Section {
    /// Id.
    pub id: String,
    /// Where it comes from.
    pub source: Source,
    /// Node at its start.
    pub from: String,
    /// Node at its end.
    pub to: String,
    /// Length, m.
    pub length_m: f64,
    /// Railway system.
    pub mode: RailMode,
    /// Gauge, mm.
    pub gauge_mm: f64,
    /// `running` or `storage`.
    #[serde(rename = "use")]
    pub usage: &'static str,
    /// What trains stand on a storage section for, as the planner set it; absent: infer.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub storage_role: Option<StorageRole>,
    /// Which way trains run on it in normal working: `up` from `from` to `to`, `down` the other
    /// way, `both` (single track, station tracks, switch legs, storage). On double track each line
    /// takes the direction the drawing sets (`Track::directions`), right-hand running when unset.
    pub running: &'static str,
    /// Electrification.
    pub power: Power,
    /// Train control (`signalling.system`): `line_of_sight`, `fixed_block`, or the moving-block
    /// cab systems `cbtc` and `etcs_l2`.
    pub train_protection: String,
    /// Levels along it (`ramp` between levels).
    pub levels: Vec<Range<String>>,
    /// Permitted speed, km/h.
    pub speed_kmh: Vec<Range<f64>>,
    /// Gradient, ‰ (positive rising from `from` to `to`); the ramp's maximum gradient.
    pub gradient_permille: Vec<Range<f64>>,
    /// Horizontal radius of the centre line in curves, m.
    pub radius_m: Vec<Range<f64>>,
    /// Expected extra running time in street traffic, share of the running time at the permitted
    /// speed (`street.mixed_traffic_delay_share` where a tram runs in a main road's traffic,
    /// `street.bus_lane_delay_share` in a painted own lane); only stretches with a delay.
    pub traffic_delay_share: Vec<Range<f64>>,
    /// Platform edges along it.
    pub platform_edges: Vec<String>,
    /// Polyline, m east and north of the origin (within 2 cm of the fitted line).
    pub geometry: Vec<[f64; 2]>,
}

/// One end of a section at a node.
#[derive(Debug, Clone, Serialize)]
pub struct End {
    /// Section id.
    pub section: String,
    /// `from` or `to`.
    pub end: &'static str,
}

/// A train may pass from `a` into `b` (and back) at `node`.
#[derive(Debug, Clone, Serialize)]
pub struct Link {
    /// Node id.
    pub node: String,
    /// One section end.
    pub a: End,
    /// The other.
    pub b: End,
}

/// A switch and its conflict area.
#[derive(Debug, Clone, Serialize)]
pub struct SwitchOut {
    /// Document id.
    pub id: u32,
    /// `turnout`, `double_junction`, `crossover` or `scissors`.
    pub kind: crate::model::SwitchKind,
    /// Catalogue element.
    pub element: String,
    /// Display name.
    pub label: String,
    /// Track it sits on.
    pub track: u32,
    /// Chainage range on that track, m.
    pub chainage_m: [f64; 2],
    /// Nodes at its switch points (blade tips).
    pub nodes: Vec<String>,
    /// Its diverging legs.
    pub legs: Vec<String>,
    /// Every section a train in the switch occupies or fouls: legs and the parent's line
    /// sections over its length. One train at a time.
    pub conflict_sections: Vec<String>,
    /// Diverging speed, km/h.
    pub diverging_speed_kmh: f64,
    /// Diverging radius, m.
    pub radius_m: f64,
    /// Crossing ratio 1:n.
    pub crossing_ratio_n: f64,
    /// Fouling points: for each section attached at one of its switch points, where a train on
    /// it stands clear of the switch's other routes (clearance marker). Detection and
    /// reservation of the switch need only the part of each section up to this point.
    pub fouling_points: Vec<FoulingPoint>,
}

/// Where a section leaving a switch point is clear of the switch's other routes: the track
/// centres there are the clearance marker distance apart.
#[derive(Debug, Clone, Serialize)]
pub struct FoulingPoint {
    /// Switch point node.
    pub node: String,
    /// Section attached at that node.
    pub section: String,
    /// Distance from the node along the section, and on through joins if the point lies beyond
    /// the section's end, m.
    pub distance_m: f64,
    /// Section the fouling point lies on (`section`, or one joined to it beyond its end).
    pub at_section: String,
    /// Offset of the fouling point from that section's `from` end, m.
    pub at_offset_m: f64,
}

/// A platform edge.
#[derive(Debug, Clone, Serialize)]
pub struct PlatformEdge {
    /// Id.
    pub id: String,
    /// Station id.
    pub station: u32,
    /// Station name (stations with the same name are one station, ADR-0032).
    pub station_name: String,
    /// Station track index.
    pub track: usize,
    /// `left` or `right` of the track, looking along the station's rotation.
    pub side: &'static str,
    /// Section of the station track.
    pub section: String,
    /// Start on the section, m.
    pub from_m: f64,
    /// End on the section, m.
    pub to_m: f64,
    /// Length, m.
    pub length_m: f64,
    /// Platform height, mm.
    pub height_mm: f64,
    /// Railway system.
    pub mode: RailMode,
}

/// Where one track of a crossing is.
#[derive(Debug, Clone, Serialize)]
pub struct CrossingTrack {
    /// Track id.
    pub track: u32,
    /// Chainage of the crossing on its centre line, m.
    pub chainage_m: f64,
    /// Distance from the crossing back to the fouling point (clearance marker), m.
    pub fouling_before_m: f64,
    /// Distance from the crossing ahead to the fouling point, m.
    pub fouling_after_m: f64,
    /// Line sections within the fouling points.
    pub sections: Vec<String>,
}

/// Two alignments crossing.
#[derive(Debug, Clone, Serialize)]
pub struct CrossingOut {
    /// Id.
    pub id: String,
    /// `diamond` (same level), `grade_separated` or `clash` (an error).
    pub kind: &'static str,
    /// Same-level crossing: one train at a time on all its sections between the fouling points.
    pub conflict: bool,
    /// The two railway systems.
    pub modes: [RailMode; 2],
    /// Crossing angle, degrees.
    pub angle_deg: f64,
    /// Position, m east.
    pub x: f64,
    /// Position, m north.
    pub y: f64,
    /// The two tracks.
    pub tracks: [CrossingTrack; 2],
    /// The slip built into the diamond, if any: trains may also turn between the tracks.
    pub slip: Option<SlipOut>,
}

/// A slip in a diamond crossing (`crate::slip`).
#[derive(Debug, Clone, Serialize)]
pub struct SlipOut {
    /// Catalogue element id.
    pub element: String,
    /// `single_slip` or `double_slip`.
    pub kind: crate::params::Element,
    /// Length from the crossing point to each end of the slip along either track, m.
    pub half_length_m: f64,
    /// Permitted speed on the turning routes, km/h.
    pub diverging_speed_kmh: Option<f64>,
    /// The turning routes (in both directions).
    pub routes: Vec<SlipRouteOut>,
}

/// A turning route through a slip, from one track to the other.
#[derive(Debug, Clone, Serialize)]
pub struct SlipRouteOut {
    /// Where it starts.
    pub from: SlipEndOut,
    /// Where it ends.
    pub to: SlipEndOut,
}

/// One end of a slip route.
#[derive(Debug, Clone, Serialize)]
pub struct SlipEndOut {
    /// Track id.
    pub track: u32,
    /// `ahead` (higher chainage on that track than the crossing) or `behind`.
    pub side: &'static str,
    /// The line sections on that side within the slip.
    pub sections: Vec<String>,
}

/// The street at a level crossing.
#[derive(Debug, Clone, Serialize)]
pub struct LevelCrossingStreet {
    /// OSM way id.
    pub way: i64,
    /// Name, empty when unnamed.
    pub name: String,
    /// OSM `highway` class.
    pub class: String,
    /// Distance along the OSM way from its first node to the crossing point, m.
    pub offset_m: f64,
    /// Carriageway width, m.
    pub width_m: f64,
    /// From the crossing point to each stop line along the street, m.
    pub keep_clear_m: f64,
    /// Buses use the street.
    pub bus: bool,
    /// A trolleybus wire runs along the street.
    pub trolley_wire: bool,
    /// A footpath or cycle path and who uses it (`foot`, `cycle`, `foot_cycle`); null for a
    /// street with road traffic.
    pub path: Option<crate::street::PathUse>,
}

/// A street-level track crossing a street or a path: a conflict between trains and road
/// vehicles, or people on foot and cyclists.
#[derive(Debug, Clone, Serialize)]
pub struct LevelCrossingOut {
    /// Id.
    pub id: String,
    /// `barriers` or `traffic_signals` for streets; `path_gates` or `marked` for paths.
    pub protection: crate::street::Protection,
    /// Meets the usual rules for level crossings.
    pub standard: bool,
    /// Why not, so special safety measures are needed: `mode`, `third_rail`, `motorway`,
    /// `line_speed`.
    pub special_measures: Vec<&'static str>,
    /// Railway system.
    pub mode: RailMode,
    /// Angle between track and street, degrees.
    pub angle_deg: f64,
    /// Position, m east.
    pub x: f64,
    /// Position, m north.
    pub y: f64,
    /// Position, `[lon, lat]` degrees, for tools that work on the map (the street line tool).
    pub lonlat: [f64; 2],
    /// Track id.
    pub track: u32,
    /// Chainage on the track's centre line, m.
    pub chainage_m: f64,
    /// Half the length of track covered by the street, each side of the crossing point, m.
    pub rail_zone_m: f64,
    /// Line sections within the rail zone.
    pub sections: Vec<String>,
    /// Line speed over the crossing, km/h.
    pub line_speed_kmh: f64,
    /// Warning time, s.
    pub warning_time_s: f64,
    /// Distance before the crossing, in either direction, where a train starts the warning, m.
    pub approach_m: f64,
    /// How long one train closes the street, and the service assumed until a timetable exists.
    pub road_closure: crate::street::RoadClosure,
    /// The street.
    pub street: LevelCrossingStreet,
}

/// Connected storage sections.
#[derive(Debug, Clone, Serialize)]
pub struct DepotGroup {
    /// Id.
    pub id: String,
    /// `rail_yard` when a track of the group is in a stabling yard, else `siding`.
    pub kind: &'static str,
    /// The stabling yard's id (rail yards only).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub yard: Option<u32>,
    /// The stabling yard's name (rail yards only).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Trains can charge there (rail yards only).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub charging: Option<bool>,
    /// Trains are cleaned there (rail yards only).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cleaning: Option<bool>,
    /// Track ids.
    pub tracks: Vec<u32>,
    /// Section ids.
    pub sections: Vec<String>,
    /// Total length, m.
    pub length_m: f64,
}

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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::design::build;
    use crate::sample::sample;
    use crate::signal::SignalKind;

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

    #[test]
    fn every_example_is_one_connected_graph_with_switch_movements() {
        for m in RailMode::ALL {
            let t = topology(&build(&sample(m, 7.0, 50.9), None));
            assert!(t.valid, "{m:?}: {:?}", t.errors);
            // A switch point joins three sections and allows two movements: through and
            // diverging, never from one leg into the other.
            for n in t.nodes.iter().filter(|n| n.kind == "switch") {
                let links = t.links.iter().filter(|l| l.node == n.id).count();
                assert_eq!(links, 2, "{m:?} node {}", n.id);
            }
            // The main line runs from one station to the other through the switches.
            let find = |id: &str| t.sections.iter().position(|s| s.id == id).unwrap();
            let mut seen = vec![false; t.sections.len()];
            let mut stack = vec![find("s1.0")];
            while let Some(i) = stack.pop() {
                if std::mem::replace(&mut seen[i], true) {
                    continue;
                }
                let id = &t.sections[i].id;
                for l in &t.links {
                    if &l.a.section == id {
                        stack.push(find(&l.b.section));
                    } else if &l.b.section == id {
                        stack.push(find(&l.a.section));
                    }
                }
            }
            for s in ["s2.0", "s2.1", "s1.1", "w4.0"] {
                assert!(seen[find(s)], "{m:?}: {s} not reachable from s1.0");
            }
            assert_eq!(t.platform_edges.len(), 4, "{m:?}");
            assert_eq!(t.depot_groups.len(), 1, "{m:?}");
            assert_eq!(t.depot_groups[0].tracks, vec![6]);
            assert_eq!(t.depot_groups[0].kind, "siding");
        }
    }

    #[test]
    fn a_single_track_stretch_joins_both_lines_onto_one_run_both_ways() {
        let mut net = sample(RailMode::RegionalRail, 7.0, 50.9);
        let main = net
            .tracks
            .iter()
            .filter(|t| t.tracks == 2 && t.usage == TrackUse::Running)
            .max_by(|a, b| {
                let d = build(&net, None);
                let len = |id| d.track(id).map_or(0.0, |g| g.length);
                len(a.id).total_cmp(&len(b.id))
            })
            .unwrap()
            .id;
        // In the longest stretch clear of the drawn switches, with room for the crossovers.
        let d0 = build(&net, None);
        let len = d0.track(main).unwrap().length;
        let mut ends: Vec<f64> = vec![0.0];
        let mut used: Vec<[f64; 2]> = d0
            .switches
            .iter()
            .filter(|x| x.track == main)
            .map(|x| [x.s0, x.s1])
            .collect();
        used.sort_by(|x, y| x[0].total_cmp(&y[0]));
        for u in &used {
            ends.push(u[0]);
            ends.push(u[1]);
        }
        ends.push(len);
        let (lo, hi) = ends
            .chunks(2)
            .map(|c| (c[0], c[1]))
            .max_by(|x, y| (x.1 - x.0).total_cmp(&(y.1 - y.0)))
            .unwrap();
        let (a, b) = (lo + 0.35 * (hi - lo), lo + 0.65 * (hi - lo));
        net.tracks.iter_mut().find(|t| t.id == main).unwrap().single = vec![[a, b]];
        let dz = build(&net, None);
        let t = topology(&dz);
        assert!(t.valid, "{:?}", t.errors);
        let g = dz.track(main).unwrap();
        assert_eq!(g.dropped.len(), 1, "{:?}", dz.issues);
        // No right line along the stretch; the left line there runs both ways.
        let on = |s: &Section, li: usize| {
            s.source.kind == "track" && s.source.id == main && s.source.index == li
        };
        let mid = (a + b) / 2.0;
        let covers = |s: &Section| {
            s.source
                .chainage_m
                .is_some_and(|[x, y]| x <= mid && mid <= y)
        };
        assert!(!t.sections.iter().any(|s| on(s, 1) && covers(s)));
        let single: Vec<_> = t
            .sections
            .iter()
            .filter(|s| on(s, 0) && covers(s))
            .collect();
        assert_eq!(single.len(), 1);
        assert_eq!(single[0].running, "both");
        // Both station tracks of each end still reach the other station.
        let find = |id: &str| t.sections.iter().position(|s| s.id == id).unwrap();
        let reach = |from: &str| {
            let mut seen = vec![false; t.sections.len()];
            let mut stack = vec![find(from)];
            while let Some(i) = stack.pop() {
                if std::mem::replace(&mut seen[i], true) {
                    continue;
                }
                let id = &t.sections[i].id;
                for l in &t.links {
                    if &l.a.section == id {
                        stack.push(find(&l.b.section));
                    } else if &l.b.section == id {
                        stack.push(find(&l.a.section));
                    }
                }
            }
            seen
        };
        for from in ["s1.0", "s1.1"] {
            let seen = reach(from);
            for to in ["s2.0", "s2.1"] {
                assert!(seen[find(to)], "{to} not reachable from {from}");
            }
        }
    }

    #[test]
    fn stabling_yards_and_storage_roles_reach_the_export() {
        use crate::model::{StorageRole, Yard};
        let mut net = sample(RailMode::Tram, 7.0, 50.9);
        let id = net.next_id();
        net.yards.push(Yard {
            id,
            name: "North yard".into(),
            tracks: vec![6],
            charging: true,
            cleaning: false,
        });
        net.tracks
            .iter_mut()
            .find(|t| t.id == 6)
            .unwrap()
            .storage_role = Some(StorageRole::Overnight);
        let t = topology(&build(&net, None));
        let g = &t.depot_groups[0];
        assert_eq!(
            (g.kind, g.yard, g.name.as_deref(), g.charging, g.cleaning),
            (
                "rail_yard",
                Some(id),
                Some("North yard"),
                Some(true),
                Some(false)
            )
        );
        let json = serde_json::to_value(&t).unwrap();
        let roles: Vec<_> = json["sections"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|s| s.get("storage_role"))
            .collect();
        assert!(!roles.is_empty() && roles.iter().all(|r| *r == "overnight"));
        // A running track's role is not exported.
        net.tracks
            .iter_mut()
            .find(|t| t.usage == TrackUse::Running)
            .unwrap()
            .storage_role = Some(StorageRole::Layover);
        let t = topology(&build(&net, None));
        let json = serde_json::to_value(&t).unwrap();
        assert!(json["sections"]
            .as_array()
            .unwrap()
            .iter()
            .all(|s| s.get("storage_role").is_none_or(|r| *r == "overnight")));
        // The drawing keeps the fields only when set.
        let doc = serde_json::to_value(sample(RailMode::Tram, 7.0, 50.9)).unwrap();
        assert!(doc.get("yards").is_none());
    }

    #[test]
    fn a_same_level_crossing_between_systems_is_a_conflict_with_fouling_points() {
        let t = topology(&build(&sample(RailMode::RegionalRail, 7.0, 50.9), None));
        let x = t.crossings.iter().find(|c| c.id == "x3-7-0").unwrap();
        assert!(x.conflict);
        assert_eq!(x.modes, [RailMode::RegionalRail, RailMode::Tram]);
        for tr in &x.tracks {
            assert!(tr.fouling_before_m > 3.0 && tr.fouling_after_m > 3.0);
            assert_eq!(tr.sections.len(), 2, "both lines of the double track");
        }
    }

    #[test]
    fn switches_give_fouling_points_short_of_the_whole_line_section() {
        let t = topology(&build(&sample(RailMode::RegionalRail, 7.0, 50.9), None));
        let sw = t.switches.iter().find(|s| s.id == 5).unwrap();
        let get = |sec: &str| sw.fouling_points.iter().find(|f| f.section == sec).unwrap();
        // The approach to the switch point is the same track as both routes: no fouling.
        assert_eq!(get("t3.0.1").distance_m, 0.0);
        // A 1:9 turnout with a = 12.2 m: the routes are 3.5 m apart about a + 3.5 · 9 ≈ 44 m
        // from the switch point (a little more, because the diverging track starts curved).
        for sec in ["t3.0.2", "w5.0"] {
            let f = get(sec);
            assert!(f.distance_m > 43.0 && f.distance_m < 55.0, "{sec}: {f:?}");
        }
        // The leg is shorter than that, so its fouling point lies on the siding beyond it.
        assert_eq!(get("w5.0").at_section, "t6.0.0");
        let main = t.sections.iter().find(|s| s.id == "t3.0.2").unwrap();
        assert!(get("t3.0.2").distance_m < main.length_m / 10.0);
    }

    #[test]
    fn a_level_crossing_lists_both_lines_and_the_street() {
        let net = sample(RailMode::RegionalRail, 7.0, 50.9);
        let streets = crate::sample::sample_streets(&build(&net, None));
        let t = topology(&crate::design::build_with_streets(&net, None, &streets));
        let x = &t.level_crossings[0];
        assert_eq!(x.id, "lc3-1001-0");
        assert!(x.standard && x.special_measures.is_empty() && t.valid);
        assert_eq!(x.sections.len(), 2, "both lines of the double track");
        assert_eq!(x.street.name, "Station Road");
        assert!(x.approach_m > 500.0);
        // 25 s warning, a 160 m train over 3 m of rail zone at 160 km/h, 10 s barriers rising.
        let c = &x.road_closure;
        let want =
            x.warning_time_s + (x.rail_zone_m + c.train_length_m) / (160.0 / 3.6) + c.reopen_s;
        assert!((c.closure_s - want).abs() < 0.01, "{c:?}");
        assert!(c.assumed_trains_per_hour_peak >= c.assumed_trains_per_hour_off_peak);
        assert!(c.assumed_trains_per_hour_peak > 0.0);
        assert!((x.lonlat[0] - 7.0).abs() < 0.05 && (x.lonlat[1] - 50.9).abs() < 0.05);
    }

    #[test]
    fn street_running_is_exported_and_caps_the_section_speeds() {
        let net = sample(RailMode::Tram, 7.0, 50.9);
        let streets = crate::sample::sample_streets(&build(&net, None));
        let t = topology(&crate::design::build_with_streets(&net, None, &streets));
        let r = &t.street_running[0];
        assert_eq!(r.id, "sr3-1002-0");
        assert_eq!(r.running, crate::street_running::Running::Reserved);
        assert!(!r.sections.is_empty() && t.valid);
        // The street's 50 km/h shows in the section's speeds; without the street it does not.
        let speeds = |t: &Topology| {
            let sec = t.sections.iter().find(|s| s.id == r.sections[0]).unwrap();
            sec.speed_kmh.iter().map(|x| x.value).collect::<Vec<_>>()
        };
        let plain = topology(&build(&net, None));
        assert!(speeds(&t).contains(&50.0), "{:?}", speeds(&t));
        assert!(!speeds(&plain).contains(&50.0), "{:?}", speeds(&plain));
    }

    #[test]
    fn a_slip_lists_its_turning_routes_on_the_crossing() {
        let t = topology(&build(&crate::sample::sample_slip(7.0, 50.9), None));
        assert!(t.valid, "{:?}", t.errors);
        let c = &t.crossings[0];
        assert!(c.conflict, "a slip is still a diamond: one train at a time");
        let s = c.slip.as_ref().expect("slip");
        assert_eq!(s.kind, crate::params::Element::DoubleSlip);
        assert_eq!(s.routes.len(), 2);
        assert_eq!(
            (s.routes[0].from.track, s.routes[0].from.side),
            (1, "behind")
        );
        assert_eq!((s.routes[0].to.track, s.routes[0].to.side), (2, "ahead"));
        assert!(s
            .routes
            .iter()
            .all(|r| !r.from.sections.is_empty() && !r.to.sections.is_empty()));
    }

    #[test]
    fn a_join_to_an_existing_railway_names_its_end_nodes() {
        for mode in RailMode::ALL {
            let net = sample(mode, 7.0, 50.9);
            let plain = build(&net, None);
            let rails = crate::sample::sample_railways(&plain);
            let dz = crate::design::build_with_osm(&net, None, &[], &rails);
            let t = topology(&dz);
            assert_eq!(t.existing_joins.len(), 1, "{mode:?}");
            let j = &t.existing_joins[0];
            assert!(j.continues && j.track == 7 && j.end == 1, "{mode:?}");
            assert_eq!(j.nodes.len(), 2, "{mode:?}: {:?}", j.nodes);
            assert!(
                !dz.issues.iter().any(|i| i.ref_id == Some(7)
                    && matches!(
                        i.severity,
                        crate::issue::Severity::Error | crate::issue::Severity::Warning
                    )
                    && (i.text.contains("existing") || i.text.starts_with("Open track end"))),
                "{mode:?}: {:?}",
                dz.issues
            );
        }
    }

    #[test]
    fn signals_are_generated_per_system_and_survive_a_round_trip() {
        for mode in [RailMode::Tram, RailMode::RegionalRail, RailMode::Metro] {
            let net = sample(mode, 7.0, 50.9);
            let dz = build(&net, None);
            let t = topology(&dz);
            assert!(t.signals_generated && !t.signals.is_empty(), "{mode:?}");
            for s in &t.signals {
                let sec = t.sections.iter().find(|x| x.id == s.section).unwrap();
                assert!(
                    s.chainage_m >= 0.0 && s.chainage_m <= sec.length_m + 1e-6,
                    "{s:?}"
                );
            }
            let blocks: Vec<_> = t
                .signals
                .iter()
                .filter(|s| s.kind == SignalKind::Block)
                .collect();
            match mode {
                RailMode::Tram => {
                    assert!(blocks.is_empty());
                    assert!(t.signals.iter().all(|s| s.overlap_m.is_none()));
                }
                RailMode::Metro => {
                    assert!(!blocks.is_empty() && blocks.iter().all(|s| !s.lineside))
                }
                _ => assert!(blocks.iter().all(|s| s.lineside)),
            }
            // Freezing the generated plan into the document gives the same signals.
            let mut planned = net.clone();
            planned.signals = Some(t.generated.clone());
            let t2 = topology(&build(&planned, None));
            assert!(!t2.signals_generated);
            assert_eq!(t.signals.len(), t2.signals.len(), "{mode:?}");
            for (a, b) in t.signals.iter().zip(&t2.signals) {
                assert_eq!(
                    (&a.section, a.facing, a.kind),
                    (&b.section, b.facing, b.kind)
                );
                assert!((a.chainage_m - b.chainage_m).abs() < 0.01, "{a:?} {b:?}");
            }
        }
    }

    #[test]
    fn signals_follow_the_design_and_the_planners_changes_are_assessed() {
        use crate::issue::Severity;
        use crate::signal::{SignalAt, SignalKey};
        let net = sample(RailMode::RegionalRail, 7.0, 50.9);
        let dz = build(&net, None);
        // Without changes every signal is generated and none is assessed.
        assert!(!dz.signals.is_empty() && dz.signals.iter().all(|s| s.auto));
        let about = |dz: &Design, id: u32| -> Vec<(Severity, String)> {
            dz.issues
                .iter()
                .filter(|i| i.ref_id == Some(id))
                .map(|i| (i.severity, i.text.clone()))
                .collect()
        };
        assert!(dz
            .signals
            .iter()
            .all(|s| about(&dz, s.signal.id).is_empty()));

        // Removing a generated main signal leaves it out and warns what it protected.
        let main = dz
            .signals
            .iter()
            .find(|s| s.signal.kind == SignalKind::Main)
            .unwrap()
            .signal
            .clone();
        let mut removed = net.clone();
        removed.signals_removed.push(SignalKey {
            at: main.at,
            facing: main.facing,
        });
        let dz2 = build(&removed, None);
        assert_eq!(dz2.signals.len() + 1, dz.signals.len());
        assert!(
            dz2.issues.iter().any(|i| i.severity == Severity::Warning
                && (i.text.starts_with("No signal in front of")
                    || i.text.starts_with("No starter signal"))),
            "{:?}",
            dz2.issues
        );
        let t = topology(&dz2);
        assert!(!t.signals_generated);
        assert_eq!(t.signals.len() + 1, topology(&dz).signals.len());

        // A signal inside a switch area is an error.
        let sw = net.switches[0].id;
        let mut inside = net.clone();
        let id = crate::signal::next_id(&inside);
        inside.signals = Some(vec![crate::signal::Signal {
            id,
            at: SignalAt::Leg {
                switch: sw,
                leg: 0,
                x: 3.0,
            },
            facing: 1,
            kind: SignalKind::Main,
            name: String::new(),
            speed_kmh: None,
        }]);
        let dz3 = build(&inside, None);
        assert!(
            about(&dz3, id)
                .iter()
                .any(|(s, t)| *s == Severity::Error && t.contains("inside switch")),
            "{:?}",
            about(&dz3, id)
        );

        // A block signal of the planner's 10 m beyond a generated one is too close; one halfway
        // between two generated ones is assessed too.
        let blocks: Vec<_> = dz
            .signals
            .iter()
            .filter(|s| s.signal.kind == SignalKind::Block && s.signal.facing == 1)
            .filter_map(|s| match s.signal.at {
                SignalAt::Track { track, line, s: c } => Some((track, line, c)),
                _ => None,
            })
            .collect();
        let (track, line, c) = blocks[0];
        let mut close = net.clone();
        let id = crate::signal::next_id(&close);
        close.signals = Some(vec![crate::signal::Signal {
            id,
            at: SignalAt::Track {
                track,
                line,
                s: c + 10.0,
            },
            facing: 1,
            kind: SignalKind::Block,
            name: "B1".into(),
            speed_kmh: None,
        }]);
        let dz4 = build(&close, None);
        assert!(
            about(&dz4, id)
                .iter()
                .any(|(s, t)| *s == Severity::Warning && t.contains("B1 is only 10 m")),
            "{:?}",
            about(&dz4, id)
        );
        // The planner's signal comes on top: the generated one 10 m before it stays.
        assert_eq!(dz4.signals.len(), dz.signals.len() + 1);
    }

    #[test]
    fn lineside_lines_get_distant_and_speed_signals() {
        let speeds = |m: RailMode| {
            let dz = build(&sample(m, 7.0, 50.9), None);
            let t = topology(&dz);
            (dz, t)
        };
        // Light rail: curves below line speed are signed, and announced from the higher speed.
        let (dz, t) = speeds(RailMode::LightRail);
        let sp: Vec<_> = dz
            .signals
            .iter()
            .filter(|s| s.signal.kind == SignalKind::Speed)
            .collect();
        assert!(!sp.is_empty());
        assert!(sp
            .iter()
            .all(|s| s.signal.speed_kmh.is_some_and(|v| v > 0.0)));
        assert!(dz
            .signals
            .iter()
            .any(|s| s.signal.kind == SignalKind::SpeedWarning));
        assert!(t
            .signals
            .iter()
            .filter(|s| s.kind == SignalKind::Speed)
            .all(|s| s.speed_kmh.is_some() && s.overlap_m.is_none()));
        // Commuter rail: main signals without a signal a block length before them get a distant.
        let (dz, _) = speeds(RailMode::CommuterRail);
        assert!(dz
            .signals
            .iter()
            .any(|s| s.signal.kind == SignalKind::Distant));
        // Cab signalling and driving on sight need neither.
        for m in [RailMode::Metro, RailMode::Tram] {
            let (dz, _) = speeds(m);
            assert!(dz.signals.iter().all(|s| !matches!(
                s.signal.kind,
                SignalKind::Distant | SignalKind::Speed | SignalKind::SpeedWarning
            )));
        }
    }
}
