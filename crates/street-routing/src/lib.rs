//! MobSimLab street routing for bus, BRT, trolleybus and intercity bus lines.
//!
//! - [`graph`]: directed road graph with bus access, one-ways, turn bans, vehicle
//!   limits, trolley wire and barriers, built from OSM data ([`osm`]).
//! - [`router`]: fastest legal path between two positions; no U-turns except at
//!   turning circles, turn bans respected (edge-based Dijkstra from `pathfinding`).
//! - [`line`]: the route-point tool of ADR-0029: a closed circuit of via points,
//!   stops and end stops, local re-routing on edits, detour warnings, directions,
//!   station groups and depot pull-out/pull-in trips.
//! - [`crossings`]: level crossings with railways and the expected wait of a bus at each,
//!   from the rail timetable's closures or the service assumed in the track topology.
//! - [`setup`]: the planner's street setup from the GIS tab (traffic lanes, bus and bike lanes,
//!   separation, tram share) as tag overrides, and the delay buses lose in main-road traffic.
//! - [`closures`]: what the street setups close to buses, so the line tool can say where a line
//!   goes round a street or a stop moved off one.
//! - [`junctions`]: expected waits of a bus at traffic lights, stop signs and zebra crossings, added to
//!   running times, with the planner's junction setups from the GIS tab.
//! - [`walk`]: pedestrian graph, walk coverage (the 15-minute walk rule, SDG 11.2.1) and stop
//!   spacing (ADR-0035).
//!
//! The same crate runs in the simulation worker and, compiled to WebAssembly, in
//! the map editor, so the planner sees exactly the path the simulation will drive.
#![warn(missing_docs)]

pub mod access;
pub mod closures;
pub mod crossings;
pub mod geo;
pub mod graph;
pub mod junctions;
pub mod line;
pub mod osm;
pub mod profile;
pub mod router;
pub mod sections;
pub mod setup;
pub mod walk;

pub use graph::RoadGraph;
pub use line::{LineView, PointKind, Status, StopDesign, StreetLine};
pub use osm::parse_osm_xml;
pub use profile::{Mode, RoutingRules, TrafficSide, VehicleProfile};
pub use router::{route, Anchor, Path, SearchOptions};
pub use sections::{Layout, RoadUser, Section, SectionDir, SectionKind};
pub use setup::{apply_setups, DelayShares, StreetSetup, TramShare};
pub use walk::{apply_junction_signals, JunctionSignals, WalkGraph, WalkSettings};
