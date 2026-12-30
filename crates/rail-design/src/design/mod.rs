//! Build the whole design from the document: stations, fitted tracks, switches, crossings,
//! speeds and the live checks of 06 §9.2.

use crate::alignment::TrackGeo;
use crate::geom::P2;
use crate::issue::Issue;
use crate::model::{Bed, Network, Station, Track};
use crate::params::{ModeParams, RailMode};
use crate::proj::LocalTm;
use crate::station::StationGeo;
use crate::switch::SwitchGeo;
use std::collections::BTreeMap;

mod anchors;
mod build;
mod checks;
mod corner_moves;
mod findings;
mod joins;
mod speeds;

use anchors::{continued_ends, mode_of, refers_to_missing, resolve};
pub use anchors::{pinned_s, PIN_REACH_M, PIN_WINDOW_M, PIN_WINDOW_SHARE};
use build::{build_used, without_abandoned};
pub use corner_moves::{
    CornerMove, CornerMoveAsk, CornerMoves, CornerOut, CurveFix, RadiusChange, TrackCornerMoves,
    DEFAULT_MAX_MOVE_M, MAX_MOVE_M, MAX_TRACKS as MAX_CORNER_MOVE_TRACKS,
};
use joins::end_sample;
pub(crate) use joins::{changeover_at, system_joins, ENDS_MEET_M};
pub use joins::{changeover_modes, ends_met, line_end_met, merge_at, JoinWhat, SystemJoin};
pub(crate) use speeds::cap_speeds;
use speeds::speed_profile;

/// How two tracks cross.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CrossingKind {
    /// Same level: one piece of trackwork with a diamond.
    Diamond,
    /// Different levels: the upper track bridges the lower.
    GradeSeparated,
    /// Same level on a ramp: cannot be built.
    Clash,
}

/// A crossing of two tracks' centre lines.
#[derive(Debug, Clone, PartialEq)]
pub struct Crossing {
    /// Stable id: the two track ids and the crossing's number between them along the first
    /// track ("x3-7-0"). It stays the same while neither track changes, so operations can use it
    /// as a conflict that one train at a time may occupy.
    pub id: String,
    /// Where.
    pub p: P2,
    /// Crossing angle, rad (0..π/2).
    pub angle: f64,
    /// The two tracks.
    pub tracks: [u32; 2],
    /// The two tracks' railway systems (equal unless two systems cross).
    pub modes: [RailMode; 2],
    /// Kind.
    pub kind: CrossingKind,
}

/// Speed along a track for a train running from start to end.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct SpeedProfile {
    /// Chainages, m.
    pub s: Vec<f64>,
    /// Permitted speed, km/h.
    pub limit: Vec<f64>,
    /// Speed reached with the mode's acceleration and braking, km/h.
    pub v: Vec<f64>,
    /// Running time, s.
    pub time_s: f64,
    /// Highest speed reached, km/h.
    pub vmax: f64,
}

/// The built design.
#[derive(Debug, Clone)]
pub struct Design {
    /// The network's mode: the default for stations and tracks without their own.
    pub mode: RailMode,
    /// Design values of the network's mode.
    pub params: ModeParams,
    /// Design values of every mode in the drawing, the network's mode included.
    pub modes: BTreeMap<RailMode, ModeParams>,
    /// Mode of each track by id.
    pub track_modes: BTreeMap<u32, RailMode>,
    /// Projection between local metres and degrees.
    pub proj: LocalTm,
    /// Longest train of the network's mode, m.
    pub train_length: f64,
    /// Station geometry.
    pub stations: Vec<StationGeo>,
    /// Track geometry (tracks whose start could be resolved).
    pub tracks: Vec<TrackGeo>,
    /// The abandoned tracks with their geometry: drawn only, out of the services, the checks and
    /// the costs (they are not in `tracks` or in `network`).
    pub abandoned: Vec<(Track, TrackGeo)>,
    /// Switch geometry.
    pub switches: Vec<SwitchGeo>,
    /// Crossings between tracks.
    pub crossings: Vec<Crossing>,
    /// Level crossings of street-level track with streets.
    pub level_crossings: Vec<crate::street::LevelCrossing>,
    /// Stretches where tram track runs along a street.
    pub street_running: Vec<crate::street_running::StreetRunning>,
    /// Existing railways from OpenStreetMap around the design.
    pub existing: Vec<crate::existing::ExistingGeo>,
    /// Free track ends that join an existing railway.
    pub joins: Vec<crate::existing::Join>,
    /// Free track ends that meet another track's free end, carrying on in the same direction with
    /// the same number of tracks (a track split in two): `(track id, 0 start / 1 end)`. Trains run
    /// through (the topology joins them by position); they are not open ends.
    pub ends_met: std::collections::BTreeSet<(u32, u8)>,
    /// Slips in diamond crossings.
    pub slips: Vec<crate::slip::SlipGeo>,
    /// Speed limits imposed on stretches of track by street running and slips, per track id:
    /// (from m, to m, km/h).
    pub speed_caps: BTreeMap<u32, Vec<(f64, f64, f64)>>,
    /// Speed profile per track id.
    pub speeds: BTreeMap<u32, SpeedProfile>,
    /// All findings, errors first.
    pub issues: Vec<Issue>,
    /// Heights from the terrain: the tracks' vertical profiles and the stations' levels (empty
    /// without terrain).
    pub heights: crate::terrain::Heights,
    /// The effective signal plan: generated from this design, with the planner's changes.
    pub signals: Vec<crate::signal::PlanSignal>,
    /// The topology a full build made for its signal plan, with the design errors of the finished build: kept
    /// so asking for it again does not work out the whole network once more (`topology::built_topology`). A
    /// national network took seconds each time (Syria, SYR-2). None for a quick build.
    pub topology: Option<std::sync::Arc<crate::topology::Topology>>,
    /// The document it was built from.
    pub network: Network,
    /// The project's choice from the switches and crossings catalogue.
    pub switch_choice: crate::params::SwitchChoice,
}

impl Design {
    /// Purpose: track geometry by id.
    pub fn track(&self, id: u32) -> Option<&TrackGeo> {
        self.tracks.iter().find(|t| t.id == id)
    }
    /// Purpose: station geometry by id.
    pub fn station(&self, id: u32) -> Option<&StationGeo> {
        self.stations.iter().find(|t| t.id == id)
    }
    /// Purpose: switch geometry by id.
    pub fn switch(&self, id: u32) -> Option<&SwitchGeo> {
        self.switches.iter().find(|t| t.id == id)
    }
    /// Purpose: the document's track by id.
    pub fn doc_track(&self, id: u32) -> Option<&Track> {
        self.network.tracks.iter().find(|t| t.id == id)
    }
    /// Purpose: design values of a mode (the network's own values for the network's mode).
    pub fn params_for(&self, m: RailMode) -> &ModeParams {
        self.modes.get(&m).unwrap_or(&self.params)
    }
    /// Purpose: the railway system a track belongs to.
    pub fn track_mode(&self, id: u32) -> RailMode {
        self.track_modes.get(&id).copied().unwrap_or(self.mode)
    }
    /// Purpose: design values of a track's mode.
    pub fn track_params(&self, id: u32) -> &ModeParams {
        self.params_for(self.track_mode(id))
    }
    /// Purpose: design values of the railway system a signal stands on, None when its track,
    /// station or switch is gone.
    pub fn signal_params(&self, at: &crate::signal::SignalAt) -> Option<&ModeParams> {
        use crate::signal::SignalAt;
        Some(match *at {
            SignalAt::Track { track, .. } => self.track(track).map(|_| self.track_params(track))?,
            SignalAt::Station { station, .. } => {
                let st = self.network.stations.iter().find(|s| s.id == station)?;
                self.params_for(self.station_mode(st))
            }
            SignalAt::Leg { switch, .. } => self.track_params(self.switch(switch)?.track),
        })
    }
    /// Purpose: the railway system a station belongs to.
    pub fn station_mode(&self, st: &Station) -> RailMode {
        st.mode.unwrap_or(self.mode)
    }
    /// Purpose: longest train of a mode: the planner's value for the network's mode, else the
    /// mode's platform length less 5 m.
    pub fn train_length_for(&self, m: RailMode) -> f64 {
        if m == self.mode {
            self.train_length
        } else {
            let p = self.params_for(m);
            (p.platform_length_m - p.stopping_tolerance_m).max(1.0)
        }
    }
    /// Purpose: whether street-level track of this alignment is embedded in the road.
    pub fn embedded(&self, t: &Track) -> bool {
        match t.bed {
            Bed::Embedded => true,
            Bed::Ballast => false,
            Bed::Auto => self.track_mode(t.id).street_running(),
        }
    }
    /// Purpose: whether a track is fed by a third rail (else overhead line or none).
    pub fn third_rail(&self, t: &Track) -> bool {
        match t.power {
            crate::model::Power::ThirdRail => true,
            crate::model::Power::Auto => self.track_params(t.id).third_rail_default(),
            _ => false,
        }
    }
    /// Purpose: whether a track is electrified with an overhead line.
    pub fn overhead(&self, t: &Track) -> bool {
        let p = self.track_params(t.id);
        match t.power {
            crate::model::Power::Overhead => true,
            crate::model::Power::Auto => !p.third_rail_default() && p.electrification != "none",
            _ => false,
        }
    }
}

/// Purpose: build the design and run every check.
/// Inputs: the document, and the id of a track still being drawn (no open-end warning for it).
/// Output: the design (pure; no side effects).
pub fn build(net: &Network, draft: Option<u32>) -> Design {
    build_with_osm(net, draft, &[], &[])
}

/// Purpose: build the design and find its level crossings with the given streets (pure).
/// Inputs: the document, the id of a track still being drawn, streets from OpenStreetMap.
pub fn build_with_streets(
    net: &Network,
    draft: Option<u32>,
    streets: &[crate::street::Street],
) -> Design {
    build_with_osm(net, draft, streets, &[])
}

/// Purpose: build the design against what OpenStreetMap already holds around it (pure): level
/// crossings and street running with the streets, joins to and conflicts with existing railways.
/// Inputs: the document, the id of a track still being drawn, streets and existing railways.
pub fn build_with_osm(
    net: &Network,
    draft: Option<u32>,
    streets: &[crate::street::Street],
    railways: &[crate::existing::ExistingRail],
) -> Design {
    build_with_values(net, draft, streets, railways, &BTreeMap::new())
}

/// Purpose: as [`build_with_osm`], with values the project's preferences set for every mode (by
/// design value name, for example `street_mixed_traffic_delay_share`; pure).
pub fn build_with_values(
    net: &Network,
    draft: Option<u32>,
    streets: &[crate::street::Street],
    railways: &[crate::existing::ExistingRail],
    values: &BTreeMap<String, f64>,
) -> Design {
    build_with_terrain(
        net,
        draft,
        streets,
        railways,
        values,
        &crate::terrain::Terrain::new(),
    )
}

/// Purpose: as [`build_with_values`], with ground heights: every track gets a vertical profile
/// from the terrain, stations are level and the gradients are checked (pure).
pub fn build_with_terrain(
    net: &Network,
    draft: Option<u32>,
    streets: &[crate::street::Street],
    railways: &[crate::existing::ExistingRail],
    values: &BTreeMap<String, f64>,
    terrain: &crate::terrain::Terrain,
) -> Design {
    build_with_choice(
        net,
        draft,
        streets,
        railways,
        values,
        &crate::params::SwitchChoice::default(),
        terrain,
    )
}

/// Purpose: as [`build_with_terrain`], with the project's choice from the switches and crossings
/// catalogue: the default turnout per mode, and the elements the panel offers (pure).
/// Abandoned tracks are left out of the design and its checks, with the switches and signals on
/// them; they are fitted on their own afterwards, to be drawn ([`Design::abandoned`]).
pub fn build_with_choice(
    net: &Network,
    draft: Option<u32>,
    streets: &[crate::street::Street],
    railways: &[crate::existing::ExistingRail],
    values: &BTreeMap<String, f64>,
    choice: &crate::params::SwitchChoice,
    terrain: &crate::terrain::Terrain,
) -> Design {
    if !net.tracks.iter().any(Track::abandoned) {
        return build_used(net, draft, streets, railways, values, choice, terrain, true);
    }
    // The whole drawing's geometry first, without the checks: the abandoned tracks are drawn as
    // fitted there, and the ends of tracks in use at switches on abandoned tracks stay where they
    // were.
    let all = build_used(net, draft, streets, &[], values, choice, terrain, false);
    let used = without_abandoned(net, &all.switches);
    // The ways an abandoned track was taken over from are that track: not existing railways.
    let taken: std::collections::BTreeSet<i64> = net
        .tracks
        .iter()
        .filter(|t| t.abandoned())
        .flat_map(|t| t.osm_ways.iter().copied())
        .collect();
    let railways: Vec<_> = railways
        .iter()
        .filter(|r| !taken.contains(&r.way))
        .cloned()
        .collect();
    let mut design = build_used(
        &used, draft, streets, &railways, values, choice, terrain, true,
    );
    design.abandoned = all
        .tracks
        .into_iter()
        .filter_map(|g| {
            let t = net.tracks.iter().find(|t| t.id == g.id && t.abandoned())?;
            Some((t.clone(), g))
        })
        .collect();
    design
}

/// Purpose: the geometry of the drawing only, as [`build_with_choice`] lays it out, without the
/// checks, the terrain profiles, street running and level crossings: a quick build for the editor
/// to show while something is dragged or a track is drawn, followed by a full build once the
/// planner lets go (Damascus, Hijaz: every drag step waited for the whole network's checks).
/// Abandoned tracks are fitted with the rest. With the streets, its tracks lie as in the full build
/// (a tram curve at a street corner keeps off the corner), so the editor can draw them from it (pure).
pub fn build_geometry(
    net: &Network,
    draft: Option<u32>,
    streets: &[crate::street::Street],
    values: &BTreeMap<String, f64>,
    choice: &crate::params::SwitchChoice,
    terrain: &crate::terrain::Terrain,
) -> Design {
    build_used(net, draft, streets, &[], values, choice, terrain, false)
}

fn validate(dz: &mut Design, draft: Option<u32>) {
    let mut iss: Vec<Issue> = std::mem::take(&mut dz.issues);
    let net = dz.network.clone();
    for g in &dz.tracks {
        iss.extend(g.issues.iter().cloned());
    }
    checks::tracks::ends(dz, &net, draft, &mut iss);
    checks::tracks::other_systems(dz, &net, draft, &mut iss);
    checks::tracks::changeovers(dz, &net, draft, &mut iss);
    checks::tracks::station_tracks_end(dz, &net, draft, &mut iss);
    checks::tracks::station_layout(dz, &net, draft, &mut iss);
    checks::tracks::storage_unreached(dz, &net, draft, &mut iss);
    checks::switches::switches(dz, &net, &mut iss);
    let crossings = checks::crossings::between_tracks(dz, &net, &mut iss);
    checks::stations::platforms_and_termini(dz, &net, &mut iss);
    // Speeds.
    for g in &dz.tracks {
        if let Some(t) = net.track(g.id) {
            let sp = speed_profile(dz, t, g, &[]);
            dz.speeds.insert(g.id, sp);
        }
    }
    dz.crossings = crossings;
    dz.issues = iss;
}

#[cfg(test)]
mod tests;
