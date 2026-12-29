//! The railway design document: what the planner draws and what is saved.
//!
//! Positions are metres in the project's local frame around `origin` (x east, y north, see
//! [`crate::proj`]). Ids are unique across stations, tracks and switches. Geometry, checks and
//! the map drawing are derived from this document by [`crate::design::build`].

use crate::params::{ModeParams, RailMode};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Vertical level of a station or a stretch of track (ADR-0030 point 3).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Level {
    /// Second underground level.
    Underground2,
    /// First underground level.
    Underground,
    /// Open cutting: below the street but uncovered (a trench between tunnels), half as deep as level −1.
    Cutting,
    /// Street level (at grade).
    Street,
    /// First elevated level (viaduct).
    Elevated,
    /// Second elevated level.
    Elevated2,
}

impl Level {
    /// All levels, lowest first.
    pub const ALL: [Level; 6] = [
        Level::Underground2,
        Level::Underground,
        Level::Cutting,
        Level::Street,
        Level::Elevated,
        Level::Elevated2,
    ];
    /// Purpose: drawing order, 0 (lowest) to 5; tracks of different orders cross without meeting.
    pub fn order(self) -> u8 {
        self as u8
    }
    /// Purpose: in a tunnel or underground box (covered); an open cutting is below the street but not
    /// underground.
    pub fn underground(self) -> bool {
        self < Level::Cutting
    }
    /// Purpose: below street level, covered or not (tunnel or cutting).
    pub fn below_street(self) -> bool {
        self < Level::Street
    }
    /// Purpose: above street level.
    pub fn elevated(self) -> bool {
        self > Level::Street
    }
    /// Purpose: height of the rails relative to the street, metres.
    pub fn height_m(self, p: &ModeParams) -> f64 {
        match self {
            Level::Underground2 => -2.0 * p.underground_level_depth_m,
            Level::Underground => -p.underground_level_depth_m,
            Level::Cutting => -0.5 * p.underground_level_depth_m,
            Level::Street => 0.0,
            Level::Elevated => p.elevated_level_height_m,
            Level::Elevated2 => 2.0 * p.elevated_level_height_m,
        }
    }
    /// Purpose: display name as a message (shown in the user's language).
    pub fn label_msg(self) -> engine_msg::Msg {
        engine_msg::Msg::new(match self {
            Level::Underground2 => "rail.level.underground2",
            Level::Underground => "rail.level.underground",
            Level::Cutting => "rail.level.cutting",
            Level::Street => "rail.level.street",
            Level::Elevated => "rail.level.elevated",
            Level::Elevated2 => "rail.level.elevated2",
        })
    }
    /// Purpose: display name.
    pub fn label(self) -> &'static str {
        match self {
            Level::Underground2 => "underground −2",
            Level::Underground => "underground −1",
            Level::Cutting => "open cutting",
            Level::Street => "street level",
            Level::Elevated => "elevated +1",
            Level::Elevated2 => "elevated +2",
        }
    }
}

/// The whole drawing.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Network {
    /// Longitude and latitude of the local frame's origin, degrees.
    pub origin: [f64; 2],
    /// Rail mode; sets the design values.
    pub mode: RailMode,
    /// Project overrides of the mode's design values; the library defaults when absent.
    #[serde(default)]
    pub params: Option<ModeParams>,
    /// Longest train planned on the line, m; defaults to the platform length minus 5 m.
    #[serde(default)]
    pub train_length_m: Option<f64>,
    /// Longest train that stops at each station (by station id), m, from the service lines. A
    /// station's platforms are checked against it; a station no line stops at against the mode's
    /// usual train. Empty: every platform against `train_length_m`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub station_train_m: BTreeMap<u32, f64>,
    /// Stations.
    #[serde(default)]
    pub stations: Vec<Station>,
    /// Tracks (alignments).
    #[serde(default)]
    pub tracks: Vec<Track>,
    /// Switches and crossovers.
    #[serde(default)]
    pub switches: Vec<Switch>,
    /// The planner's own signals: placed with the Signal tool, or generated ones they edited.
    /// They come on top of the generated plan; `None` or empty when there are none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signals: Option<Vec<crate::signal::Signal>>,
    /// Generated signals the planner removed or replaced; they stay out of the plan.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub signals_removed: Vec<crate::signal::SignalKey>,
    /// Slips the planner put into diamond crossings.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub slips: Vec<crate::slip::Slip>,
    /// Stabling yards.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub yards: Vec<Yard>,
    /// Findings the planner accepted, each with a reason: they stay in the list but no longer
    /// count as errors or warnings.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub accepted: Vec<Accepted>,
    /// System changeover points: where the planner joins tracks of two railway systems on purpose.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub changeovers: Vec<Changeover>,
}

/// A system changeover point: a place where tracks of two railway systems join on purpose (a
/// tram-train link where tram track meets regional rail track), with what may pass it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Changeover {
    /// Id.
    pub id: u32,
    /// Optional name.
    #[serde(default)]
    pub name: String,
    /// m east.
    pub x: f64,
    /// m north.
    pub y: f64,
    /// Railway systems whose trains may pass; empty: those of the tracks that join here.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub modes: Vec<RailMode>,
    /// Vehicles of the catalogue (ids) that may pass; empty: any vehicle of those systems.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub vehicles: Vec<String>,
}

/// What kind of finding can be accepted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AcceptKind {
    /// A curve below the minimum or recommended radius: trains take it at the speed it allows.
    Curve,
    /// A stretch steeper than the maximum gradient, for example where the terrain heights beside
    /// an existing line are not those of the line.
    Gradient,
    /// A running track on station tracks no track leaves at the other end: a bay or loop track
    /// the planner meant.
    StationTracks,
    /// A turnout on a curve tighter than its turnout allows, kept there by decision at the speed it
    /// allows (Syria, 29 Dec 2026: junctions on curves with no straight track near them).
    Switch,
}

/// A finding the planner accepted, found again by its track and place.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Accepted {
    /// Kind of finding.
    pub kind: AcceptKind,
    /// The track it is about; for a switch finding, the switch.
    pub track: u32,
    /// Where the finding was, local metres east.
    pub x: f64,
    /// Where the finding was, local metres north.
    pub y: f64,
    /// Why the planner accepts it.
    pub reason: String,
}

impl Network {
    /// Purpose: empty drawing for a mode around an origin.
    pub fn new(mode: RailMode, origin: [f64; 2]) -> Self {
        Self {
            origin,
            mode,
            params: None,
            train_length_m: None,
            station_train_m: BTreeMap::new(),
            stations: vec![],
            tracks: vec![],
            switches: vec![],
            signals: None,
            signals_removed: vec![],
            slips: vec![],
            yards: vec![],
            accepted: vec![],
            changeovers: vec![],
        }
    }
    /// Purpose: the next free id.
    pub fn next_id(&self) -> u32 {
        let s = self.stations.iter().map(|o| o.id);
        let t = self.tracks.iter().map(|o| o.id);
        let w = self.switches.iter().map(|o| o.id);
        let y = self.yards.iter().map(|o| o.id);
        let c = self.changeovers.iter().map(|o| o.id);
        s.chain(t).chain(w).chain(y).chain(c).max().unwrap_or(0) + 1
    }
    /// Purpose: a track of the drawing by id.
    pub fn track(&self, id: u32) -> Option<&Track> {
        self.tracks.iter().find(|t| t.id == id)
    }
    /// Purpose: a station of the drawing by id.
    pub fn station(&self, id: u32) -> Option<&Station> {
        self.stations.iter().find(|s| s.id == id)
    }
    /// Purpose: a switch of the drawing by id.
    pub fn switch(&self, id: u32) -> Option<&Switch> {
        self.switches.iter().find(|s| s.id == id)
    }
}

/// A station: platforms with one track per platform edge (ADR-0030 point 1).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Station {
    /// Id.
    pub id: u32,
    /// Name.
    pub name: String,
    /// Centre, m east.
    pub x: f64,
    /// Centre, m north.
    pub y: f64,
    /// Direction of the platforms, degrees counter-clockwise from east.
    #[serde(default)]
    pub rotation_deg: f64,
    /// Level.
    pub level: Level,
    /// Side platforms, 0 to 2 (one track each).
    pub side_platforms: u8,
    /// Island platforms, 0 to 3 (two tracks each).
    pub island_platforms: u8,
    /// Platform length, m.
    pub platform_length_m: f64,
    /// Railway system of the station; `None` is the network's mode. Stations of different modes
    /// are separate infrastructure in one drawing (a tram stop next to a metro station).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<RailMode>,
    /// Radius of the station's one constant curve, m: positive turns left looking along the rotation,
    /// negative right; `None` is straight.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub curve_radius_m: Option<f64>,
    /// The two ends, behind and ahead of the rotation: parallel or tapered.
    #[serde(default, skip_serializing_if = "StationEnd::both_parallel")]
    pub ends: [StationEnd; 2],
}

/// One end of a station. A tapered end brings the tracks round the islands together to the normal
/// track spacing on reverse curves, so the narrowed platform tips are not for boarding.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct StationEnd {
    /// The tracks close up at this end.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub taper: bool,
    /// How far past the platform end the tracks are back at the normal spacing, m; `None` is the
    /// automatic length (reverse curves at the mode's recommended radius).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub taper_length_m: Option<f64>,
}

impl StationEnd {
    /// Purpose: whether both ends are parallel with no length set (nothing to save).
    pub fn both_parallel(ends: &[StationEnd; 2]) -> bool {
        ends.iter().all(|e| *e == StationEnd::default())
    }
}

/// Where a track begins or ends.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Anchor {
    /// A free point (buffer stop, or not yet connected).
    Free {
        /// m east.
        x: f64,
        /// m north.
        y: f64,
        /// Level at this point; the track's level when absent.
        #[serde(default)]
        level: Option<Level>,
    },
    /// A station connection point.
    Station {
        /// Station id.
        station: u32,
        /// 0 = the end behind the platforms' start, 1 = the end ahead (in the rotation direction).
        end: u8,
        /// Station track indices, right to left looking along the rotation: one, or two adjacent.
        tracks: Vec<usize>,
    },
    /// The diverging leg of a turnout or double junction.
    Switch {
        /// Switch id.
        switch: u32,
        /// Leg index (0 for the only leg).
        #[serde(default)]
        leg: usize,
    },
}

/// Electrification of a track.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Power {
    /// The mode's default supply system.
    #[default]
    Auto,
    /// Overhead line.
    Overhead,
    /// Third rail.
    ThirdRail,
    /// Not electrified.
    None,
}

/// What a track is used for (ADR-0030 point 10).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrackUse {
    /// Running track that trains are routed over.
    #[default]
    Running,
    /// Stabling siding or depot track.
    Storage,
}

/// Track bed at street level.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Bed {
    /// Embedded for tram and light rail, ballast otherwise.
    #[default]
    Auto,
    /// Ballast and sleepers.
    Ballast,
    /// Embedded in the street surface (no cant).
    Embedded,
}

/// How the underground stretches of a track are built (for the cost estimate).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TunnelMethod {
    /// Cut and cover on the first underground level, bored (TBM) on the second.
    #[default]
    Auto,
    /// Dug from the surface and covered again.
    CutAndCover,
    /// Bored with a tunnel boring machine.
    Tbm,
}

/// What carries the elevated stretches of a track (for the cost estimate).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Structure {
    /// An elevated guideway for tram, light rail and metro; a viaduct for main-line railways.
    #[default]
    Auto,
    /// An elevated guideway on columns, usually along a street.
    Elevated,
    /// A long multi-span viaduct across open land or a valley.
    Viaduct,
    /// A bridge over a river, road or railway.
    Bridge,
}

/// Running direction of one track relative to the drawing direction.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    /// From start to end.
    Forward,
    /// From end to start.
    Back,
    /// Both ways.
    Both,
}

/// An intersection point the planner clicked; a curve is fitted round it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pi {
    /// m east.
    pub x: f64,
    /// m north.
    pub y: f64,
    /// Curve radius; the mode's recommended radius when absent.
    #[serde(default)]
    pub radius_m: Option<f64>,
    /// Length of each transition (clothoid) of the curve, m; worked out from the speed and cant when absent
    /// (an imported design keeps its own, #291).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transition_m: Option<f64>,
    /// Level from this point on; the track's level when absent.
    #[serde(default)]
    pub level: Option<Level>,
}

/// A track alignment between two anchors, single or double track (ADR-0030 point 4).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Track {
    /// Id.
    pub id: u32,
    /// Optional name.
    #[serde(default)]
    pub name: String,
    /// Start.
    pub start: Anchor,
    /// End; open while drawing.
    #[serde(default)]
    pub end: Option<Anchor>,
    /// Intersection points between the ends.
    #[serde(default)]
    pub points: Vec<Pi>,
    /// 1 or 2 tracks.
    pub tracks: u8,
    /// Default level of the points.
    pub level: Level,
    /// Electrification.
    #[serde(default)]
    pub power: Power,
    /// Running or storage.
    #[serde(default, rename = "use")]
    pub usage: TrackUse,
    /// Track bed at street level.
    #[serde(default)]
    pub bed: Bed,
    /// How the underground stretches are built.
    #[serde(default, skip_serializing_if = "is_default")]
    pub tunnel: TunnelMethod,
    /// What carries the elevated stretches.
    #[serde(default, skip_serializing_if = "is_default")]
    pub structure: Structure,
    /// Straight run out of the start anchor before the first curve, m.
    #[serde(default = "default_lead")]
    pub lead_start_m: f64,
    /// Straight run into the end anchor after the last curve, m.
    #[serde(default = "default_lead")]
    pub lead_end_m: f64,
    /// Radius of the curve after the start lead.
    #[serde(default)]
    pub radius_start_m: Option<f64>,
    /// Radius of the curve before the end lead.
    #[serde(default)]
    pub radius_end_m: Option<f64>,
    /// How far the track keeps the curve of the curved station it starts at before easing out of it, m: a station
    /// placed on a curve, where the track's curve carries on past the station's end. Part of the start lead; when
    /// set, the easing takes the rest of the lead but its last metre (the curve's own transition).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub station_curve_start_m: Option<f64>,
    /// The same into the curved station at the end, m. Part of the end lead.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub station_curve_end_m: Option<f64>,
    /// Running direction per track (left track first on double track); right-hand running when empty.
    #[serde(default)]
    pub directions: Vec<Direction>,
    /// Railway system of the track; `None` takes the mode of what it starts from (station or
    /// switch), else the network's mode. Tracks of different modes may cross on one level.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<RailMode>,
    /// What trains stand on a storage track for; `None` leaves it to the planner to infer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub storage_role: Option<StorageRole>,
    /// The track renews an existing railway on the same alignment: lying on top of it is the
    /// plan, not a mistake (Syria test, N1 rebuilds the old line).
    #[serde(default, skip_serializing_if = "is_false")]
    pub renews_existing: bool,
    /// OpenStreetMap ways the track was taken over from: they are no longer drawn or joined as
    /// existing railways, since the track is them now.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub osm_ways: Vec<i64>,
    /// The track is an existing railway, kept, renewed or upgraded (cost estimate): like
    /// `renews_existing`, lying on top of the existing line is the plan. `None` is new construction.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub existing_track: Option<ExistingTrack>,
    /// What OpenStreetMap said of a taken-over track (the drawing keeps more there for the planner
    /// and a later OSM refresh).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub osm_source: Option<OsmSource>,
    /// Stretches of a double track built as one track that trains use both ways (a single-track
    /// bridge), by their chainages on the centre line, m: a crossover at each end leads the
    /// right track onto the left one (Syria test, B091).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub single: Vec<[f64; 2]>,
    /// Rail top heights fixed by an imported design (#291), used instead of the profile worked out from
    /// the ground.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub design_profile: Option<DesignProfile>,
    /// Bridges, viaducts and tunnels on stretches of the track, by their chainages: the rail top
    /// there is the structure's, not the ground's, for the gradients and the cost (Damascus test,
    /// B101: a tram bridge at the deck level of a road bridge).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub structures: Vec<StructureSpan>,
}

/// A bridge, viaduct or tunnel on a stretch of a track.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct StructureSpan {
    /// Where it begins, m along the track.
    pub from_m: f64,
    /// Where it ends, m along the track.
    pub to_m: f64,
    /// What it is.
    pub kind: SpanKind,
    /// Rail top on it, m above sea level; `None`: a straight grade between the rail tops at its ends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rail_m: Option<f64>,
}

/// What carries a stretch of track.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpanKind {
    /// A bridge over a river, road or railway.
    Bridge,
    /// A long multi-span viaduct across open land or a valley.
    Viaduct,
    /// A tunnel.
    Tunnel,
}

impl Track {
    /// Purpose: whether the track is an abandoned railway, left out of the services and checks.
    pub fn abandoned(&self) -> bool {
        self.existing_track == Some(ExistingTrack::Abandoned)
    }

    /// Purpose: the speed an existing railway kept as it is runs at, from OSM's `maxspeed`, km/h:
    /// its curves are checked against it, not against the mode's design speed for new track.
    /// None for new, renewed or upgraded track and where OSM gives no speed.
    pub fn kept_speed_kmh(&self) -> Option<f64> {
        if self.existing_track != Some(ExistingTrack::Keep) {
            return None;
        }
        self.osm_source
            .as_ref()
            .and_then(|o| o.maxspeed_kmh)
            .filter(|v| v.is_finite() && *v > 0.0)
    }
}

/// What OpenStreetMap said of a taken-over track that the engine uses.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct OsmSource {
    /// Speed limit from OSM, km/h.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maxspeed_kmh: Option<f64>,
}

impl StructureSpan {
    /// Purpose: whether chainage `s` lies on the structure (its ends in either order).
    pub fn holds(&self, s: f64) -> bool {
        s >= self.from_m.min(self.to_m) && s <= self.from_m.max(self.to_m)
    }
}

/// A vertical profile given by a design: points of intersection with vertical curves between them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DesignProfile {
    /// The track's length the chainages are along, m: they are stretched onto the track as fitted.
    pub length_m: f64,
    /// The points of intersection, by chainage.
    pub pvis: Vec<DesignPvi>,
}

/// A point of intersection of a design profile.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct DesignPvi {
    /// Chainage from the track's start, m.
    pub s_m: f64,
    /// Rail top, m above the geoid.
    pub z_m: f64,
    /// Length of the parabolic vertical curve centred on it, m (0: none).
    #[serde(default)]
    pub curve_m: f64,
}

impl DesignProfile {
    /// Purpose: the rail top at chainage `s` of the profile's own length: straight grades between the
    /// points of intersection, rounded by a parabola over each vertical curve; level beyond the ends.
    pub fn height_at(&self, s: f64) -> f64 {
        let v = &self.pvis;
        match v.len() {
            0 => return 0.0,
            1 => return v[0].z_m,
            _ => {}
        }
        let grade = |i: usize| (v[i + 1].z_m - v[i].z_m) / (v[i + 1].s_m - v[i].s_m).max(1e-9);
        if s <= v[0].s_m {
            return v[0].z_m;
        }
        if s >= v[v.len() - 1].s_m {
            return v[v.len() - 1].z_m;
        }
        // On a vertical curve?
        for (i, q) in v.iter().enumerate().take(v.len() - 1).skip(1) {
            let l = q.curve_m;
            if l <= 0.0 {
                continue;
            }
            let b = q.s_m - l / 2.0;
            if s >= b && s <= b + l {
                let (g1, g2) = (grade(i - 1), grade(i));
                let zb = q.z_m - g1 * l / 2.0;
                let x = s - b;
                return zb + g1 * x + (g2 - g1) / (2.0 * l) * x * x;
            }
        }
        let i = v.partition_point(|p| p.s_m <= s).clamp(1, v.len() - 1) - 1;
        v[i].z_m + grade(i) * (s - v[i].s_m)
    }
}

fn is_false(v: &bool) -> bool {
    !*v
}

/// What the project does to an existing railway that a track is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExistingTrack {
    /// Kept as it is: no construction cost.
    Keep,
    /// Renewed like for like.
    Renew,
    /// Upgraded for higher speed or axle load.
    Upgrade,
    /// Out of use and left as it is: drawn, but no trains run on it, it is not checked and costs
    /// nothing.
    Abandoned,
}

/// What a storage track is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StorageRole {
    /// Short turnback layovers between trips.
    Layover,
    /// Trains standing overnight.
    Overnight,
    /// Both.
    Both,
}

/// A stabling yard: storage tracks grouped as a rail depot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Yard {
    /// Id.
    pub id: u32,
    /// Name.
    #[serde(default)]
    pub name: String,
    /// Storage track ids in the yard.
    #[serde(default)]
    pub tracks: Vec<u32>,
    /// Trains can charge there.
    #[serde(default)]
    pub charging: bool,
    /// Trains are cleaned there.
    #[serde(default)]
    pub cleaning: bool,
}

fn is_default<T: Default + PartialEq>(v: &T) -> bool {
    *v == T::default()
}

fn default_lead() -> f64 {
    30.0
}

/// Kind of a switch placed on a track.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SwitchKind {
    /// One turnout; the leg starts a single track.
    Turnout,
    /// Double junction on double track: two turnouts and a diamond; the leg starts a double track.
    DoubleJunction,
    /// Crossover between the two tracks of a double track.
    Crossover,
    /// Scissors crossover: two crossovers and a diamond.
    Scissors,
    /// Merge at a double track's end: both lines bend in symmetrically and meet on the centre axis
    /// in a symmetric turnout, so a single track carries on along the axis from its one leg. It
    /// always sits at the end its `direction` faces (1: the track's end, −1: its start); `s`,
    /// `side` and `flip` are not used.
    Merge,
}

/// A catalogue switch placed on a track at a chainage (ADR-0030 point 5).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Switch {
    /// Id.
    pub id: u32,
    /// Kind.
    pub kind: SwitchKind,
    /// The track (alignment) it sits on.
    pub track: u32,
    /// Chainage of the switch start (blade tip of the first turnout), m.
    pub s: f64,
    /// Turnout id from the catalogue (crossovers are built from two of them).
    pub element: String,
    /// Side the diverging track leaves to: 1 left, −1 right (looking along the track).
    #[serde(default = "one")]
    pub side: i8,
    /// 1 when the switch faces increasing chainage, −1 when it faces back.
    #[serde(default = "one")]
    pub direction: i8,
    /// Crossovers: mirror (from the left track to the right one instead).
    #[serde(default)]
    pub flip: bool,
    /// Where the switch start lies on the map, so it stays there when its track's curves change (a mode
    /// change, a new radius, a station at the track's start): see [`SwitchPin`]. `None`: placed by `s` alone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pin: Option<SwitchPin>,
}

/// Where a switch start lies on the map, m east and north, with the chainage `s` it had there.
///
/// A switch's chainage is measured along its track as built, so anything that changes the track's curves
/// moved every switch on it, the further along the more (Syria test, 23 Dec 2026: up to 466 m on a 300 km
/// line after a mode change). The build puts a pinned switch at the point of its track nearest the pin
/// instead. The pin holds only while the switch's `s` is the one it was taken with: a change of `s` (the
/// switch moved on purpose, by a tool that does not know the pin) places the switch by `s` again, until the
/// next save pins it anew.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct SwitchPin {
    /// m east.
    pub x: f64,
    /// m north.
    pub y: f64,
    /// The switch's chainage when the pin was taken, m.
    pub s: f64,
}

fn one() -> i8 {
    1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn construction_types_default_to_auto_and_round_trip() {
        let json =
            r#"{"id":1,"start":{"type":"free","x":0,"y":0},"tracks":2,"level":"underground"}"#;
        let t: Track = serde_json::from_str(json).unwrap();
        assert_eq!(t.tunnel, TunnelMethod::Auto);
        assert_eq!(t.structure, Structure::Auto);
        let out = serde_json::to_value(&t).unwrap();
        assert!(out.get("tunnel").is_none() && out.get("structure").is_none());

        let json = r#"{"id":1,"start":{"type":"free","x":0,"y":0},"tracks":2,"level":"elevated","tunnel":"tbm","structure":"bridge"}"#;
        let t: Track = serde_json::from_str(json).unwrap();
        assert_eq!(
            (t.tunnel, t.structure),
            (TunnelMethod::Tbm, Structure::Bridge)
        );
        let out = serde_json::to_value(&t).unwrap();
        assert_eq!(out["tunnel"], "tbm");
        assert_eq!(out["structure"], "bridge");
    }
}
