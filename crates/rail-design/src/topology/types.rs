//! The export types of the track topology: what [`super::topology`] gives and the JSON form of
//! `contracts/rail-topology.schema.json`.

use crate::model::StorageRole;
use crate::params::RailMode;
use serde::Serialize;

/// The whole export.
#[derive(Debug, Clone, Serialize)]
pub struct Topology {
    /// Schema id ([`SCHEMA`](super::SCHEMA)).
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
