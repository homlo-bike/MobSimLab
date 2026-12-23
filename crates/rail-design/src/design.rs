//! Build the whole design from the document: stations, fitted tracks, switches, crossings,
//! speeds and the live checks of 06 §9.2.

use crate::alignment::{fit, FitInput, ResolvedAnchor, TrackGeo};
use crate::geom::{at_s, poly_cross, BBox, Grid, Sample, P2};
use crate::issue::{fmt_m, msg, Issue, Severity};
use crate::model::{Anchor, Bed, Network, Station, SwitchKind, Track, TrackUse};
use crate::params::{defaults, ModeParams, RailMode};
use crate::proj::LocalTm;
use crate::station::{layout, StationGeo};
use crate::switch::{place, SwitchGeo};
use std::collections::BTreeMap;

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

fn resolve(a: &Anchor, stations: &[StationGeo], switches: &[SwitchGeo]) -> Option<ResolvedAnchor> {
    match a {
        Anchor::Free { x, y, level } => Some(ResolvedAnchor {
            p: P2::new(*x, *y),
            dir: None,
            spacing: 0.0,
            level: *level,
            k: 0.0,
        }),
        Anchor::Station {
            station,
            end,
            tracks,
        } => {
            let g = stations.iter().find(|s| s.id == *station)?;
            let c = g.connection(*end, tracks)?;
            Some(ResolvedAnchor {
                p: c.p,
                dir: Some(c.dir),
                spacing: c.spacing,
                level: Some(g.level),
                k: c.k,
            })
        }
        Anchor::Switch { switch, leg } => switches
            .iter()
            .find(|s| s.id == *switch)?
            .anchors
            .get(*leg)
            .copied(),
    }
}

/// How far from its track a pin may lie and still hold its switch, m: further off, the track was drawn
/// anew there rather than reshaped, and the switch goes with it by its chainage.
pub const PIN_REACH_M: f64 = 25.0;

/// How far along its track from its saved chainage a pinned switch is looked for, m, plus [`PIN_WINDOW_SHARE`] of
/// that chainage: a change to the curves before it changes the length there by a share of it (Syria test: 466 m
/// on a 300 km line).
pub const PIN_WINDOW_M: f64 = 2000.0;

/// See [`PIN_WINDOW_M`].
pub const PIN_WINDOW_SHARE: f64 = 0.05;

/// Purpose: the chainage on its track `parent` (as built) of a pinned switch: the point of the track's
/// centre line nearest the pin; where the line passes the pin more than once within a metre of that,
/// the one nearest the chainage the switch was saved with. `None` for a switch without a pin, a pin taken
/// at another chainage than the switch's (moved since by something that left the pin), a merge (it
/// stays at the end of its track), a pin more than [`PIN_REACH_M`] off the stretch of track within
/// [`PIN_WINDOW_M`] of the saved chainage, or a pin past an end of the track (pure).
pub fn pinned_s(sw: &crate::model::Switch, parent: &TrackGeo) -> Option<f64> {
    let pin = sw.pin?;
    if sw.kind == SwitchKind::Merge
        || (pin.s - sw.s).abs() > 0.01
        || !(pin.x.is_finite() && pin.y.is_finite())
    {
        return None;
    }
    let q = P2::new(pin.x, pin.y);
    let c = &parent.centre;
    if c.len() < 2 {
        return None;
    }
    // Only the stretch of the line within reach of the saved chainage: a reshaped track moves a switch by part of
    // the length before it, never by more (and a build with many switches on long lines stays quick).
    let window = PIN_WINDOW_M + PIN_WINDOW_SHARE * sw.s.abs();
    let first = c.partition_point(|x| x.s < sw.s - window).saturating_sub(1);
    let last = c.partition_point(|x| x.s <= sw.s + window).min(c.len() - 1);
    // The nearest point of each segment, as (distance, chainage, whether it is an end of the whole line).
    let mut least = f64::INFINITY;
    let mut near: Vec<(f64, f64, bool)> = Vec::new();
    for k in first..last {
        let (a, b) = (c[k], c[k + 1]);
        let ab = b.p.sub(a.p);
        let len2 = ab.dot(ab);
        let u = if len2 > 0.0 {
            (q.sub(a.p).dot(ab) / len2).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let d = a.p.add(ab.mul(u)).dist(q);
        if d > PIN_REACH_M {
            continue;
        }
        least = least.min(d);
        let end = (k == 0 && u <= 0.0) || (k + 2 == c.len() && u >= 1.0);
        near.push((d, a.s + (b.s - a.s) * u, end));
    }
    if least > PIN_REACH_M {
        return None;
    }
    // Each pass of the line near the pin, by its nearest point: points less than 50 m apart along the
    // line are one pass.
    near.retain(|x| x.0 <= least + 1.0);
    near.sort_by(|a, b| a.1.total_cmp(&b.1));
    let mut passes: Vec<(f64, f64, bool)> = Vec::new();
    let mut last_s = f64::NEG_INFINITY;
    for n in near {
        match passes.last_mut() {
            Some(p) if n.1 - last_s < 50.0 => {
                if n.0 < p.0 {
                    *p = n;
                }
            }
            _ => passes.push(n),
        }
        last_s = n.1;
    }
    let best = passes
        .into_iter()
        .min_by(|a, b| (a.1 - sw.s).abs().total_cmp(&(b.1 - sw.s).abs()))?;
    // A pin past an end of a shortened track lies off its end, not beside it: the switch goes by its chainage.
    (!best.2 || best.0 < 1.0).then_some(best.1)
}

/// Purpose: a track's mode: its own, else that of the station or switch it starts from, else the
/// network's.
fn mode_of(net: &Network, t: &Track, depth: u8) -> RailMode {
    if let Some(m) = t.mode {
        return m;
    }
    match &t.start {
        Anchor::Station { station, .. } => net
            .stations
            .iter()
            .find(|s| s.id == *station)
            .and_then(|s| s.mode)
            .unwrap_or(net.mode),
        Anchor::Switch { switch, .. } if depth < 16 => net
            .switches
            .iter()
            .find(|s| s.id == *switch)
            .and_then(|s| net.tracks.iter().find(|p| p.id == s.track))
            .map_or(net.mode, |p| mode_of(net, p, depth + 1)),
        _ => net.mode,
    }
}

/// Purpose: the ends of a track that begin at a free point where a track already built has a free end, given
/// that track's direction there, so the new track continues it without a kink. Tracks drawn on from a track end
/// at another level (a tunnel brought up to the street) stayed two tracks meeting at an angle (Homlo, Hijaz
/// lines). An end that would turn back by more than a right angle, or where more than one track ends, is left
/// free. Its straight lead runs at most half way to the next point of the track.
/// Output: the two ends, and the track with its leads for them when either end was given a direction.
fn continued_ends(
    net: &Network,
    t: &crate::model::Track,
    mut start: ResolvedAnchor,
    mut end: Option<ResolvedAnchor>,
    built: &[TrackGeo],
) -> (
    ResolvedAnchor,
    Option<ResolvedAnchor>,
    Option<crate::model::Track>,
) {
    let mut own: Option<crate::model::Track> = None;
    let first = t
        .points
        .first()
        .map(|q| P2::new(q.x, q.y))
        .or(end.map(|e| e.p));
    let last = t.points.last().map(|q| P2::new(q.x, q.y)).or(Some(start.p));
    if matches!(t.start, Anchor::Free { .. }) && start.dir.is_none() {
        if let Some((dir, lead)) = continue_at(net, t, start.p, first, t.lead_start_m, built) {
            start.dir = Some(dir);
            own.get_or_insert_with(|| t.clone()).lead_start_m = lead;
        }
    }
    if let (Some(Anchor::Free { .. }), Some(e)) = (&t.end, end.as_mut()) {
        if e.dir.is_none() {
            if let Some((dir, lead)) = continue_at(net, t, e.p, last, t.lead_end_m, built) {
                e.dir = Some(dir);
                own.get_or_insert_with(|| t.clone()).lead_end_m = lead;
            }
        }
    }
    (start, end, own)
}

/// Purpose: the direction a track leaves the free point `p` by to continue the one built track with a free end
/// there, and its lead: at most `lead`, at most half way to `next`, at least 1 m. A single track continues one
/// line of a double track's end, and a double track a single track that ends on one of its lines. None when no
/// track or more than one ends there, or when the track turns back from it.
fn continue_at(
    net: &Network,
    t: &crate::model::Track,
    p: P2,
    next: Option<P2>,
    lead: f64,
    built: &[TrackGeo],
) -> Option<(P2, f64)> {
    let next = next?;
    let mut found: Option<P2> = None;
    for g in built.iter().filter(|g| g.id != t.id) {
        let Some(nt) = net.tracks.iter().find(|x| x.id == g.id) else {
            continue;
        };
        // The direction from the point into the other track.
        let mut into = Vec::new();
        for (free, start) in [
            (matches!(nt.start, Anchor::Free { .. }), true),
            (matches!(nt.end, Some(Anchor::Free { .. })), false),
        ] {
            if !free {
                continue;
            }
            let towards = |q: &Sample| P2::dir(q.h).mul(if start { 1.0 } else { -1.0 });
            let points: Vec<Sample> = if t.tracks == 1 && g.ntracks == 2 {
                g.lines
                    .iter()
                    .filter_map(|l| end_sample(l, start))
                    .collect()
            } else {
                end_sample(&g.centre, start).into_iter().collect()
            };
            for q in &points {
                let meets = if t.tracks == 2 && g.ntracks == 1 {
                    // A single track ending on one line of this double track: half a track spacing to its side.
                    let off = q.p.sub(p);
                    let d = off.len();
                    (1.0..=3.5).contains(&d) && (off.dot(P2::dir(q.h)) / d).abs() < 0.1
                } else {
                    q.p.dist(p) <= ENDS_MEET_M
                };
                if meets {
                    into.push(towards(q));
                }
            }
        }
        for d in into {
            if found.is_some() {
                return None;
            }
            found = Some(d.mul(-1.0));
        }
    }
    let dir = found?;
    let along = next.sub(p).dot(dir);
    if along <= 0.0 {
        return None;
    }
    Some((dir, lead.min(0.5 * along).max(1.0)))
}

/// Control points of a track closer than this (m) are on top of each other.
const STACKED_POINTS_M: f64 = 0.5;

fn refers_to_missing(a: &Anchor, net: &Network) -> bool {
    match a {
        Anchor::Free { .. } => false,
        Anchor::Station { station, .. } => !net.stations.iter().any(|s| s.id == *station),
        Anchor::Switch { switch, .. } => !net.switches.iter().any(|s| s.id == *switch),
    }
}

/// Purpose: the smallest radius of a track's centre line between chainages `s0` and `s1`, or
/// `None` when that stretch is straight (a switch there is a curved turnout when `Some`).
fn min_radius(g: &TrackGeo, s0: f64, s1: f64) -> Option<f64> {
    g.centre
        .iter()
        .filter(|q| q.s >= s0 - 0.5 && q.s <= s1 + 0.5 && q.k.abs() > 1e-7)
        .map(|q| 1.0 / q.k.abs())
        .reduce(f64::min)
}

/// Purpose: whether chainages `s0` to `s1` of a track are free of curves.
fn on_straight(g: &TrackGeo, s0: f64, s1: f64) -> bool {
    !g.centre
        .iter()
        .any(|q| q.s >= s0 - 0.5 && q.s <= s1 + 0.5 && q.k.abs() > 1e-7)
}

/// Purpose: whether chainages `s0` to `s1` of a double track reach where its tracks spread apart.
fn in_spread(g: &TrackGeo, s0: f64, s1: f64) -> bool {
    g.ntracks == 2
        && ((g.spread_start > 0.0 && s0 < g.spread_start)
            || (g.spread_end > 0.0 && s1 > g.length - g.spread_end))
}

/// Purpose: whether a switch spanning chainages `s0` to `s1` of a track sits on straight track
/// with the tracks parallel, as catalogue switches must (the checks in [`build`]).
fn on_straight_parallel_track(g: &TrackGeo, s0: f64, s1: f64) -> bool {
    on_straight(g, s0, s1) && !in_spread(g, s0, s1)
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

/// Purpose: the document without its abandoned tracks and what lies on them: the switches on
/// them, the planner's signals on them or on those switches, slips in their crossings and their
/// places in yards. A track in use that starts or ends at a switch on an abandoned track gets a
/// free end there, where the switch's leg was built (`built`, the whole drawing's switches; pure).
fn without_abandoned(net: &Network, built: &[SwitchGeo]) -> Network {
    use crate::signal::SignalAt;
    let gone: std::collections::BTreeSet<u32> = net
        .tracks
        .iter()
        .filter(|t| t.abandoned())
        .map(|t| t.id)
        .collect();
    let mut used = net.clone();
    used.tracks.retain(|t| !gone.contains(&t.id));
    used.switches.retain(|s| !gone.contains(&s.track));
    let switches: std::collections::BTreeSet<u32> = used.switches.iter().map(|s| s.id).collect();
    let on_used = |at: &SignalAt| match at {
        SignalAt::Track { track, .. } => !gone.contains(track),
        SignalAt::Leg { switch, .. } => switches.contains(switch),
        SignalAt::Station { .. } => true,
    };
    if let Some(signals) = used.signals.as_mut() {
        signals.retain(|s| on_used(&s.at));
    }
    used.signals_removed.retain(|k| on_used(&k.at));
    // A crossing's id is `x{trackA}-{trackB}-{n}`.
    used.slips.retain(|s| {
        !s.crossing
            .trim_start_matches('x')
            .split('-')
            .take(2)
            .filter_map(|id| id.parse::<u32>().ok())
            .any(|id| gone.contains(&id))
    });
    for y in &mut used.yards {
        y.tracks.retain(|id| !gone.contains(id));
    }
    let free = |a: &mut Anchor| {
        let Anchor::Switch { switch, leg } = *a else {
            return;
        };
        if switches.contains(&switch) {
            return;
        }
        let at = built
            .iter()
            .find(|g| g.id == switch)
            .and_then(|g| g.anchors.get(leg));
        if let Some(r) = at {
            *a = Anchor::Free {
                x: r.p.x,
                y: r.p.y,
                level: r.level,
            };
        }
    };
    for t in &mut used.tracks {
        free(&mut t.start);
        if let Some(e) = t.end.as_mut() {
            free(e);
        }
    }
    used
}

/// Purpose: [`build_with_choice`] for a document without abandoned tracks; with `checks` false,
/// only the geometry of its stations, tracks and switches (pure).
#[allow(clippy::too_many_arguments)]
fn build_used(
    net: &Network,
    draft: Option<u32>,
    streets: &[crate::street::Street],
    railways: &[crate::existing::ExistingRail],
    values: &BTreeMap<String, f64>,
    choice: &crate::params::SwitchChoice,
    terrain: &crate::terrain::Terrain,
    checks: bool,
) -> Design {
    let d = defaults();
    let params = net
        .params
        .clone()
        .unwrap_or_else(|| d.mode(net.mode).clone())
        .with_mode_values(net.mode, values)
        .with_switch_choice(net.mode, choice);
    let track_modes: BTreeMap<u32, RailMode> = net
        .tracks
        .iter()
        .map(|t| (t.id, mode_of(net, t, 0)))
        .collect();
    let mut modes: BTreeMap<RailMode, ModeParams> = BTreeMap::new();
    modes.insert(net.mode, params.clone());
    for m in net
        .stations
        .iter()
        .filter_map(|s| s.mode)
        .chain(track_modes.values().copied())
    {
        modes.entry(m).or_insert_with(|| {
            d.mode(m)
                .with_mode_values(m, values)
                .with_switch_choice(m, choice)
        });
    }
    let mode_params = |m: RailMode| modes.get(&m).unwrap_or(&params);
    let storage_radius = |p: &ModeParams| {
        d.switch(&p.default_turnout)
            .and_then(|s| s.radius_m)
            .unwrap_or(p.min_radius_m)
    };
    // Streets at ground level, for the room a curve at a street corner has (O80).
    let corners =
        crate::street_running::corner_streets(streets, &LocalTm::new(net.origin[0], net.origin[1]));
    let half_widths = |t: &Track, tm: RailMode, tp: &ModeParams, embedded: bool| {
        if embedded && tm.street_running() && !streets.is_empty() {
            crate::street_running::corner_half_widths(t, tp, &corners)
        } else {
            Vec::new()
        }
    };
    let stations: Vec<StationGeo> = net
        .stations
        .iter()
        .map(|s| layout(s, mode_params(s.mode.unwrap_or(net.mode))))
        .collect();
    let mut tracks: Vec<TrackGeo> = Vec::new();
    let mut switches: Vec<SwitchGeo> = Vec::new();
    let mut switch_errors: Vec<Issue> = Vec::new();
    // Ends at switches that came only after their track was built, from the first round: tracks
    // that join each other's switches in a ring (taken-over networks, alpha retest 10 Dec) are
    // built again with these, so no end is lost.
    let mut late_ends: BTreeMap<u32, ResolvedAnchor> = BTreeMap::new();
    // Tracks with leads set for a free end that continues another track (`continued_ends`).
    let mut continued: BTreeMap<u32, crate::model::Track> = BTreeMap::new();
    // The chainages pinned switches were built at, by id.
    let mut pinned: BTreeMap<u32, f64> = BTreeMap::new();
    for round in 0..2 {
        pinned.clear();
        tracks.clear();
        switches.clear();
        switch_errors.clear();
        // Each pass builds the tracks whose anchors resolve and the switches on built tracks, until a
        // pass adds nothing; then passes that build the tracks whose end switch has not come, without
        // their end, go on while they add anything. A taken-over network chains tracks through
        // switches far deeper than a drawn one.
        let mut last = false;
        let mut pass = 0;
        loop {
            let before = (tracks.len(), switches.len(), switch_errors.len());
            for t in &net.tracks {
                if tracks.iter().any(|g| g.id == t.id) {
                    continue;
                }
                let Some(start) = resolve(&t.start, &stations, &switches) else {
                    continue;
                };
                let end = match &t.end {
                    None => None,
                    Some(a) => match resolve(a, &stations, &switches) {
                        Some(r) => Some(r),
                        None if late_ends.contains_key(&t.id) => late_ends.get(&t.id).copied(),
                        None if !last
                            && !refers_to_missing(a, net)
                            && matches!(a, Anchor::Switch { .. }) =>
                        {
                            continue
                        }
                        None => None,
                    },
                };
                // A free end on another track's free end leaves in that track's direction.
                let (start, end, own) = continued_ends(net, t, start, end, &tracks);
                let t = match own {
                    Some(o) => {
                        continued.insert(t.id, o);
                        &continued[&t.id]
                    }
                    None => {
                        continued.remove(&t.id);
                        t
                    }
                };
                let tm = track_modes[&t.id];
                let tp = mode_params(tm);
                let embedded = match t.bed {
                    Bed::Embedded => true,
                    Bed::Ballast => false,
                    Bed::Auto => tm.street_running(),
                };
                tracks.push(fit(&FitInput {
                    track: t,
                    start,
                    end,
                    params: tp,
                    storage_radius: storage_radius(tp),
                    embedded,
                    keep_clear: &[],
                    street_half_width: &half_widths(t, tm, tp, embedded),
                }));
            }
            let narrowing = narrowings(net, &tracks, |id| {
                let p = mode_params(track_modes[&id]);
                d.switch(&p.default_turnout)
                    .and_then(|x| x.turnout_geometry())
                    .map(|g| (p.default_turnout.clone(), g))
            });
            for sw in net.switches.iter().chain(&narrowing) {
                if switches.iter().any(|g| g.id == sw.id)
                    || switch_errors.iter().any(|i| i.ref_id == Some(sw.id))
                {
                    continue;
                }
                let Some(parent) = tracks.iter().find(|g| g.id == sw.track) else {
                    continue;
                };
                let Some(spec) = d.switch(&sw.element) else {
                    switch_errors.push(Issue::error(
                        msg!("rail.switch.unknown_element", element = sw.element.clone()),
                        None,
                        sw.id,
                    ));
                    continue;
                };
                // A pinned switch goes to the point of its track nearest its pin, wherever the track's curves
                // have moved the chainage it was saved with.
                let at_pin = pinned_s(sw, parent).map(|s| crate::model::Switch {
                    s,
                    pin: sw.pin.map(|p| crate::model::SwitchPin { s, ..p }),
                    ..sw.clone()
                });
                let sw = at_pin.as_ref().unwrap_or(sw);
                let placed_before = switches.len();
                let mode = track_modes[&sw.track];
                match place(sw, parent, spec, mode_params(mode)) {
                    Ok(g)
                        if !g.fits
                            && matches!(sw.kind, SwitchKind::Crossover | SwitchKind::Scissors) =>
                    {
                        // The chosen turnout's legs cannot meet at this track spacing (the tram
                        // default R 50 m 1:6 in a scissors at 3.00 m): build it from the first
                        // turnout of the mode that fits, and say so, rather than block publishing.
                        let other = d
                            .turnouts_for(mode)
                            .into_iter()
                            .filter(|o| o.id != spec.id)
                            .find_map(|o| {
                                place(sw, parent, o, mode_params(mode))
                                    .ok()
                                    .filter(|x| x.fits)
                            });
                        match other {
                            Some(x) => {
                                switch_errors.push(Issue::info(
                                    msg!(
                                        "rail.switch.built_with_legs",
                                        switch = x.label.clone(),
                                        built = d
                                            .switch(&x.element)
                                            .map_or(x.element.as_str(), |o| o.label.as_str()),
                                        chosen = spec.label.clone(),
                                        spacing = format!("{:.2} m", parent.spacing_at(sw.s))
                                    ),
                                    x.toes.first().copied(),
                                    Some(sw.id),
                                ));
                                switches.push(x);
                            }
                            None => switches.push(g),
                        }
                    }
                    Ok(g)
                        if sw.kind == SwitchKind::Scissors
                            && g.diamonds.is_empty()
                            && !on_straight_parallel_track(parent, g.s0, g.s1) =>
                    {
                        // A scissors built as two crossovers in a row is twice as long as one
                        // crossover and can run onto a curve or into the spread towards the platforms
                        // where the drawn element fitted: build it towards the other side of its
                        // position, else with the overlapping diamond of a turnout that has room for
                        // it, as before (Damascus test).
                        let back = crate::model::Switch {
                            direction: -sw.direction,
                            ..sw.clone()
                        };
                        let reversed = place(&back, parent, spec, mode_params(mode))
                            .ok()
                            .filter(|x| x.fits && on_straight_parallel_track(parent, x.s0, x.s1));
                        let overlapping = || {
                            d.turnouts_for(mode)
                                .into_iter()
                                .filter(|o| o.id != spec.id)
                                .find_map(|o| {
                                    place(sw, parent, o, mode_params(mode)).ok().filter(|x| {
                                        x.fits
                                            && !x.diamonds.is_empty()
                                            && on_straight_parallel_track(parent, x.s0, x.s1)
                                    })
                                })
                        };
                        match reversed {
                            Some(x) => switches.push(x),
                            None => match overlapping() {
                                Some(x) => {
                                    switch_errors.push(Issue::info(
                                        msg!(
                                            "rail.switch.built_with_scissors",
                                            switch = x.label.clone(),
                                            built = d
                                                .switch(&x.element)
                                                .map_or(x.element.as_str(), |o| o.label.as_str()),
                                            chosen = spec.label.clone()
                                        ),
                                        x.toes.first().copied(),
                                        Some(sw.id),
                                    ));
                                    switches.push(x);
                                }
                                None => switches.push(g),
                            },
                        }
                    }
                    Ok(g) => switches.push(g),
                    Err(e) => switch_errors.push(Issue::error(
                        e,
                        Some(at_s(&parent.centre, sw.s).p),
                        sw.id,
                    )),
                }
                // Only a switch built where its pin put it is measured there from here on.
                if switches.len() > placed_before {
                    if let Some(x) = &at_pin {
                        pinned.insert(x.id, x.s);
                    }
                }
            }
            pass += 1;
            let after = (tracks.len(), switches.len(), switch_errors.len());
            if after == before && last {
                break;
            }
            last = last || after == before || pass > net.tracks.len() + net.switches.len() + 2;
        }
        if round == 0 {
            for t in &net.tracks {
                let Some(a @ Anchor::Switch { .. }) = &t.end else {
                    continue;
                };
                if tracks.iter().any(|g| g.id == t.id && g.end.is_none()) {
                    if let Some(r) = resolve(a, &stations, &switches) {
                        late_ends.insert(t.id, r);
                    }
                }
            }
            if late_ends.is_empty() {
                break;
            }
        }
    }
    // From here on the drawing holds the pinned switches where they were built, so the checks, the
    // signals and the topology measure them there too.
    let with_pins;
    let net = if pinned.is_empty() {
        net
    } else {
        let mut n = net.clone();
        for sw in &mut n.switches {
            if let Some(&s) = pinned.get(&sw.id) {
                sw.s = s;
                if let Some(p) = sw.pin.as_mut() {
                    p.s = s;
                }
            }
        }
        with_pins = n;
        &with_pins
    };
    // A ramp from a track's ends should not run through switches on the track: fit those tracks
    // again with the switches kept clear (their line stays the same, so the switches still fit).
    for g in tracks.iter_mut() {
        let clear: Vec<[f64; 2]> = switches
            .iter()
            .filter(|sw| sw.track == g.id)
            .map(|sw| [sw.s0, sw.s1])
            .collect();
        let Some(t) = continued
            .get(&g.id)
            .or_else(|| net.tracks.iter().find(|t| t.id == g.id))
        else {
            continue;
        };
        if clear.is_empty()
            || g.ramps.len() != 1
            || !g
                .ramps
                .iter()
                .any(|r| clear.iter().any(|c| c[1] > r.s0 && c[0] < r.s1))
        {
            continue;
        }
        let tm = track_modes[&t.id];
        let tp = mode_params(tm);
        let embedded = match t.bed {
            Bed::Embedded => true,
            Bed::Ballast => false,
            Bed::Auto => tm.street_running(),
        };
        let again = fit(&FitInput {
            track: t,
            start: g.start,
            end: g.end,
            params: tp,
            storage_radius: storage_radius(tp),
            embedded,
            keep_clear: &clear,
            street_half_width: &half_widths(t, tm, tp, embedded),
        });
        if again.centre.len() == g.centre.len() {
            *g = again;
        }
    }
    // The right line is not built along a single-track stretch, from the crossover that leads it
    // onto the left line to the one that leads it off again (B091). Noted after the refit above,
    // which builds a track's geometry anew.
    for g in tracks.iter_mut() {
        let Some(t) = net.tracks.iter().find(|t| t.id == g.id) else {
            continue;
        };
        for k in 0..t.single.len() {
            let (a, b) = narrowing_ids(t.id, k);
            let on = switches.iter().find(|x| x.id == a);
            let off = switches.iter().find(|x| x.id == b);
            if let (Some(on), Some(off)) = (on, off) {
                g.dropped.push([on.s0, off.s1]);
            }
        }
        // Neither line is built over a merge: its two legs take their place.
        for sw in switches
            .iter()
            .filter(|x| x.track == g.id && x.kind == SwitchKind::Merge)
        {
            g.merged.push([sw.s0, sw.s1]);
        }
    }
    let train_length = net
        .train_length_m
        .unwrap_or(params.platform_length_m - params.stopping_tolerance_m)
        .max(1.0);
    let mut design = Design {
        mode: net.mode,
        params,
        modes,
        track_modes,
        proj: LocalTm::new(net.origin[0], net.origin[1]),
        train_length,
        stations,
        tracks,
        abandoned: vec![],
        switches,
        crossings: vec![],
        level_crossings: vec![],
        street_running: vec![],
        existing: vec![],
        joins: vec![],
        ends_met: Default::default(),
        slips: vec![],
        speed_caps: BTreeMap::new(),
        speeds: BTreeMap::new(),
        issues: switch_errors,
        heights: Default::default(),
        signals: vec![],
        topology: None,
        network: net.clone(),
        switch_choice: choice.clone(),
    };
    // Ends that meet in the quick build too: the editor draws the buffer stops from it, and put them on both
    // lines of a double track's end that single tracks carry on from (Hijaz, 17 Dec).
    design.ends_met = ends_met(&design);
    if !checks {
        return design;
    }
    design.existing = crate::existing::locate(&design, railways);
    // Joins before the checks: an end joining an existing railway is not an open end.
    design.joins = crate::existing::joins(&design);
    validate(&mut design, draft);
    crate::existing::check(&mut design);
    crate::slip::check(&mut design);
    // Street running first: the street's speed limit caps the tram's speed, which the level
    // crossings' approach distances use.
    crate::street_running::street_running(&mut design, streets);
    crate::street::level_crossings(&mut design, streets);
    crate::terrain::profiles(&mut design, terrain);
    join_levels(&mut design);
    crate::signal::check(&mut design);
    // Signals follow the design: generated on every build, with the planner's changes on top.
    let mut t = crate::topology::topology(&design);
    design.signals = t.plan.clone();
    design.issues.extend(t.signal_issues.iter().cloned());
    finish_issues(&mut design);
    // The topology as the finished design gives it: only its errors change with the findings added since.
    t.errors = crate::topology::design_errors(&design);
    t.valid = t.errors.is_empty();
    design.topology = Some(std::sync::Arc::new(t));
    design
}

/// Purpose: sort the findings, errors first, and say so when nothing needs attention.
fn finish_issues(dz: &mut Design) {
    apply_accepted(dz);
    group_gentle_curves(&mut dz.issues);
    let iss = &mut dz.issues;
    iss.sort_by_key(|i| i.severity);
    if !iss
        .iter()
        .any(|i| matches!(i.severity, Severity::Error | Severity::Warning))
        && !dz.tracks.is_empty()
    {
        iss.insert(
            0,
            Issue {
                severity: Severity::Ok,
                msg: msg!("rail.design.all_ok"),
                text: msg!("rail.design.all_ok").english(),
                at: None,
                ref_id: None,
                accept: None,
                accepted: None,
            },
        );
    }
}

/// How far from where it was accepted a curve finding is still the same one, m (the curve's point
/// was not moved).
const ACCEPTED_CURVE_M: f64 = 5.0;
/// How far an edit elsewhere on the track can move an accepted curve's bend and it is still the same
/// curve, as long as it is the track's bend nearest to where it was accepted, m: removing a point or
/// lengthening a platform moves the bends next to it (Syria test, B053).
const ACCEPTED_CURVE_MOVED_M: f64 = 300.0;
/// The same for a steep stretch, whose steepest spot shifts a little with the terrain loaded, m.
const ACCEPTED_GRADIENT_M: f64 = 100.0;

/// The same for a track end on station tracks nothing leaves at the other end, m (the end was not
/// moved to another connection point: those are a track spacing apart).
const ACCEPTED_STATION_TRACKS_M: f64 = 1.0;

/// Purpose: mark the findings a planner may accept (tight curves, steep stretches and track ends on
/// station tracks nothing leaves at the other end), and turn
/// those they accepted into information carrying their reason.
/// Side effects: changes `dz.issues`.
fn apply_accepted(dz: &mut Design) {
    use crate::model::AcceptKind;
    let accepted = dz.network.accepted.clone();
    // The bend of a track nearest to a point, and how far it is: its inner vertices.
    let bends: BTreeMap<u32, Vec<P2>> = dz
        .tracks
        .iter()
        .map(|g| {
            let n = g.verts.len();
            let inner = if n > 2 {
                g.verts[1..n - 1].to_vec()
            } else {
                vec![]
            };
            (g.id, inner)
        })
        .collect();
    let nearest_bend = |track: u32, q: P2| -> Option<(P2, f64)> {
        bends
            .get(&track)?
            .iter()
            .map(|v| (*v, v.dist(q)))
            .min_by(|a, b| a.1.total_cmp(&b.1))
    };
    for i in &mut dz.issues {
        let kind = match i.msg.key.as_str() {
            "rail.alignment.radius_below_minimum"
            | "rail.alignment.radius_below_minimum_squeezed"
            | "rail.alignment.radius_below_recommended" => AcceptKind::Curve,
            "rail.terrain.track_climbs" | "rail.terrain.track_falls" => AcceptKind::Gradient,
            "rail.track.station_tracks_end" => AcceptKind::StationTracks,
            _ => continue,
        };
        let (Some(at), Some(id)) = (i.at, i.ref_id) else {
            continue;
        };
        i.accept = Some(kind);
        let within = match kind {
            AcceptKind::Curve => ACCEPTED_CURVE_M,
            AcceptKind::Gradient => ACCEPTED_GRADIENT_M,
            AcceptKind::StationTracks => ACCEPTED_STATION_TRACKS_M,
        };
        let same = |a: &&crate::model::Accepted| {
            let q = P2::new(a.x, a.y);
            at.dist(q) <= within
                || (kind == AcceptKind::Curve
                    && nearest_bend(id, q)
                        .is_some_and(|(v, d)| d <= ACCEPTED_CURVE_MOVED_M && v.dist(at) < 1e-6))
        };
        if let Some(a) = accepted
            .iter()
            .filter(|a| a.kind == kind && a.track == id)
            .find(same)
        {
            i.severity = Severity::Info;
            i.accepted = Some(a.reason.clone());
        }
    }
}

/// More curves than this below the recommended radius on one track are one warning.
const MANY_GENTLE_CURVES: usize = 3;

/// Purpose: one warning per track for its curves below the recommended radius (but not the
/// minimum), where it has many: a network drawn along existing lines had about 450 of them, one
/// per curve, and the real problems were lost among them (Syria test). The warning stands at the
/// tightest of them and names it. Curves accepted with a reason stay information of their own.
/// Side effects: changes `issues`.
fn group_gentle_curves(issues: &mut Vec<Issue>) {
    const KEY: &str = "rail.alignment.radius_below_recommended";
    let arg = |i: &Issue, k: &str| match i.msg.args.get(k) {
        Some(engine_msg::Arg::Text(t)) => t.clone(),
        _ => String::new(),
    };
    // "350 m" or "1.25 km" back to metres.
    let metres = |t: &str| -> f64 {
        let (n, unit) = t.split_once(' ').unwrap_or((t, "m"));
        n.parse::<f64>()
            .map_or(f64::INFINITY, |v| if unit == "km" { v * 1000.0 } else { v })
    };
    let mut by_track: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
    for (k, i) in issues.iter().enumerate() {
        if i.msg.key == KEY && i.severity == Severity::Warning {
            if let Some(t) = i.ref_id {
                by_track.entry(t).or_default().push(k);
            }
        }
    }
    let mut gone = vec![false; issues.len()];
    let mut grouped = Vec::new();
    for (track, ks) in by_track {
        if ks.len() <= MANY_GENTLE_CURVES {
            continue;
        }
        let tightest = ks
            .iter()
            .copied()
            .min_by(|&a, &b| {
                metres(&arg(&issues[a], "radius")).total_cmp(&metres(&arg(&issues[b], "radius")))
            })
            .unwrap_or(ks[0]);
        let t = &issues[tightest];
        grouped.push(Issue::warning(
            msg!(
                "rail.alignment.radius_below_recommended_many",
                count = ks.len().to_string(),
                recommended = arg(t, "recommended"),
                radius = arg(t, "radius"),
                speed = arg(t, "speed")
            ),
            t.at,
            track,
        ));
        for k in ks {
            gone[k] = true;
        }
    }
    let mut k = 0;
    issues.retain(|_| {
        k += 1;
        !gone[k - 1]
    });
    issues.extend(grouped);
}

/// Purpose: whole-network layout checks of each station (railML / RailTopoModel-style consistency
/// rules): a double track that narrows to one station track through a station, so it works as
/// single track there (Syria test, Hama), and a platform track no track joins at either end, so no
/// train reaches it (Syria test, station throats at Qadam, Aleppo and Homs).
/// Inputs: the design, its document, the track still being drawn. Side effects: adds warnings.
fn station_layout(dz: &Design, net: &Network, draft: Option<u32>, iss: &mut Vec<Issue>) {
    let range = |t: &[usize]| match (t.iter().min(), t.iter().max()) {
        (Some(lo), Some(hi)) if lo == hi => format!("{}", lo + 1),
        (Some(lo), Some(hi)) => format!("{}–{}", lo + 1, hi + 1),
        _ => String::new(),
    };
    for st in &net.stations {
        let Some(geo) = dz.station(st.id) else {
            continue;
        };
        // (track id, double track?, station end, station tracks) of every track joined here.
        let mut uses: Vec<(u32, bool, u8, &Vec<usize>, TrackUse)> = vec![];
        for t in &net.tracks {
            if draft == Some(t.id) {
                continue;
            }
            for a in [Some(&t.start), t.end.as_ref()].into_iter().flatten() {
                if let Anchor::Station {
                    station,
                    end,
                    tracks,
                } = a
                {
                    if *station == st.id {
                        uses.push((t.id, t.tracks == 2, *end, tracks, t.usage));
                    }
                }
            }
        }
        let running: Vec<_> = uses.iter().filter(|u| u.4 == TrackUse::Running).collect();
        let continues = |k: usize, end: u8| {
            running
                .iter()
                .any(|o| (o.2 == 0) == (end == 0) && o.3.contains(&k))
        };
        // A double track on each side that share only one station track, the other track of each
        // ending in the station: one track runs through, so the double track is single here.
        'pairs: for a in running.iter().filter(|u| u.1 && u.2 == 0) {
            for b in running.iter().filter(|u| u.1 && u.2 != 0) {
                let common: Vec<usize> = a.3.iter().copied().filter(|k| b.3.contains(k)).collect();
                if common.len() != 1 {
                    continue;
                }
                let a_other = a.3.iter().any(|k| !common.contains(k) && continues(*k, 1));
                let b_other = b.3.iter().any(|k| !common.contains(k) && continues(*k, 0));
                if a_other || b_other {
                    continue;
                }
                iss.push(Issue::warning(
                    msg!(
                        "rail.station.double_track_narrows",
                        station = st.name.clone(),
                        a = range(a.3),
                        b = range(b.3),
                        through = range(&common)
                    ),
                    Some(geo.centre),
                    st.id,
                ));
                break 'pairs;
            }
        }
        // A platform track nothing joins at either end, in a station the line runs through.
        if running.is_empty() {
            continue;
        }
        let unreached: Vec<String> = (0..geo.tracks.len())
            .filter(|k| !uses.iter().any(|u| u.3.contains(k)))
            .map(|k| format!("{}", k + 1))
            .collect();
        let Some((last, rest)) = unreached.split_last() else {
            continue;
        };
        iss.push(Issue::warning(
            if rest.is_empty() {
                msg!(
                    "rail.station.track_unreached",
                    station = st.name.clone(),
                    track = last.clone()
                )
            } else {
                msg!(
                    "rail.station.tracks_unreached",
                    station = st.name.clone(),
                    tracks = rest.join(", "),
                    last = last.clone()
                )
            },
            Some(geo.centre),
            st.id,
        ));
    }
}

/// Purpose: the merge at one end of a track (0 its start, 1 its end), if it has one.
pub fn merge_at(net: &Network, track: u32, end: u8) -> Option<&crate::model::Switch> {
    net.switches.iter().find(|w| {
        w.kind == SwitchKind::Merge && w.track == track && (w.direction >= 0) == (end == 1)
    })
}

/// Two free ends this close meet, m: a drawing tolerance (a split leaves both ends on one point).
pub const ENDS_MEET_M: f64 = 0.5;

/// Purpose: the first or last sample of a line.
fn end_sample(line: &[Sample], start: bool) -> Option<Sample> {
    if start {
        line.first().copied()
    } else {
        line.last().copied()
    }
}

/// Purpose: the places a track's end can meet another: its centre line's end, then on a double track each
/// line's end, with the heading outward (away from the track). Inputs: the track, 0 for its start, 1 its end.
fn end_points(g: &TrackGeo, end: u8) -> Vec<Sample> {
    let start = end == 0;
    std::iter::once(g.centre.as_slice())
        .chain(g.lines.iter().map(|l| l.as_slice()))
        .filter_map(|l| end_sample(l, start))
        .map(|mut q| {
            if start {
                q.h += std::f64::consts::PI;
            }
            q
        })
        .collect()
}

/// Purpose: whether two track ends meet, leaving each other in opposite directions (within 10°): end to end
/// with the same number of tracks, or a single track on one line of a double track's end (Homlo: a single
/// track drawn on from one line of a double track). Inputs: the two tracks with their ends (0 start, 1 end).
fn ends_meet(a: &TrackGeo, ea: u8, b: &TrackGeo, eb: u8) -> bool {
    let (pa, pb) = (end_points(a, ea), end_points(b, eb));
    let opposite = |x: &Sample, y: &Sample| {
        x.p.dist(y.p) <= ENDS_MEET_M && P2::dir(x.h).dot(P2::dir(y.h)) < -10f64.to_radians().cos()
    };
    match (a.ntracks, b.ntracks) {
        (x, y) if x == y => opposite(&pa[0], &pb[0]),
        (1, 2) => pb[1..].iter().any(|q| opposite(&pa[0], q)),
        (2, 1) => pa[1..].iter().any(|q| opposite(q, &pb[0])),
        _ => false,
    }
}

/// Purpose: the free track ends that meet another track's free end, leaving it in the opposite
/// direction (within 10°) with the same number of tracks, or a single track on one line of a double
/// track's end ([`ends_meet`]): where a track was split in two, or drawn on from it.
pub fn ends_met(dz: &Design) -> std::collections::BTreeSet<(u32, u8)> {
    let mut ends: Vec<(&TrackGeo, u8)> = Vec::new();
    for t in &dz.network.tracks {
        let Some(g) = dz.track(t.id) else {
            continue;
        };
        if matches!(t.start, Anchor::Free { .. }) && !g.centre.is_empty() {
            ends.push((g, 0));
        }
        if matches!(t.end, Some(Anchor::Free { .. }) | None) && !g.centre.is_empty() {
            ends.push((g, 1));
        }
    }
    let mut out = std::collections::BTreeSet::new();
    for (i, a) in ends.iter().enumerate() {
        for b in &ends[i + 1..] {
            if a.0.id != b.0.id && ends_meet(a.0, a.1, b.0, b.1) {
                out.insert((a.0.id, a.1));
                out.insert((b.0.id, b.1));
            }
        }
    }
    out
}

/// Purpose: whether the end of one line of a track (its centre on a single track) meets the free end of
/// another track there, so no buffer stop goes on it. Inputs: the design, the track, its end (0 start, 1 end),
/// and where the line ends.
pub fn line_end_met(dz: &Design, id: u32, end: u8, at: P2) -> bool {
    let Some(g) = dz.track(id) else {
        return false;
    };
    dz.ends_met.iter().any(|&(u, f)| {
        u != id
            && dz.track(u).is_some_and(|ug| {
                ends_meet(g, end, ug, f)
                    && end_points(ug, f)
                        .iter()
                        .any(|q| q.p.dist(at) <= ENDS_MEET_M)
            })
    })
}

/// How near a system changeover point a join of two railway systems must be to be marked by it, m.
pub const CHANGEOVER_M: f64 = 25.0;

/// What a track joins at a join of two railway systems.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JoinWhat {
    /// A station of the other system.
    Station,
    /// A switch on a track of the other system.
    Switch,
    /// The free end of a track of the other system.
    Track,
}

/// A place where a track joins a station, switch or track of another railway system.
#[derive(Debug, Clone, PartialEq)]
pub struct SystemJoin {
    /// The joining track.
    pub track: u32,
    /// Its railway system.
    pub mode: RailMode,
    /// The railway system it joins.
    pub other: RailMode,
    /// What it joins.
    pub what: JoinWhat,
    /// Where, local metres.
    pub at: P2,
}

/// Purpose: every place where a track joins a station, switch or track of another railway system:
/// an end at a station or switch of another mode, or a free end on the free end of a track of
/// another mode (one join for the pair, on the track with the higher id).
/// Inputs: the built design, and the track being drawn (its free ends join nothing yet).
pub fn system_joins(dz: &Design, draft: Option<u32>) -> Vec<SystemJoin> {
    let net = &dz.network;
    let mut out = Vec::new();
    let mut free: Vec<(u32, RailMode, P2)> = Vec::new();
    for t in &net.tracks {
        let Some(g) = dz.track(t.id) else {
            continue;
        };
        let mode = dz.track_mode(t.id);
        for (e, a, q) in [
            (0u8, Some(&t.start), g.centre.first()),
            (1u8, t.end.as_ref(), g.centre.last()),
        ] {
            let (Some(a), Some(q)) = (a, q) else {
                continue;
            };
            let (other, what) = match a {
                Anchor::Station { station, .. } => (
                    net.stations
                        .iter()
                        .find(|s| s.id == *station)
                        .map(|s| dz.station_mode(s)),
                    JoinWhat::Station,
                ),
                Anchor::Switch { switch, .. } => (
                    dz.switch(*switch).map(|s| dz.track_mode(s.track)),
                    JoinWhat::Switch,
                ),
                Anchor::Free { .. } => {
                    if draft != Some(t.id) && dz.ends_met.contains(&(t.id, e)) {
                        free.push((t.id, mode, q.p));
                    }
                    continue;
                }
            };
            if let Some(other) = other.filter(|o| *o != mode) {
                out.push(SystemJoin {
                    track: t.id,
                    mode,
                    other,
                    what,
                    at: q.p,
                });
            }
        }
    }
    for (i, a) in free.iter().enumerate() {
        for b in &free[i + 1..] {
            if a.0 != b.0 && a.1 != b.1 && a.2.dist(b.2) <= ENDS_MEET_M {
                let (t, o) = if a.0 > b.0 { (a, b) } else { (b, a) };
                out.push(SystemJoin {
                    track: t.0,
                    mode: t.1,
                    other: o.1,
                    what: JoinWhat::Track,
                    at: t.2,
                });
            }
        }
    }
    out
}

/// Purpose: the system changeover point that marks a join of two railway systems at `p`, if any
/// (the nearest one within [`CHANGEOVER_M`]).
pub fn changeover_at(net: &Network, p: P2) -> Option<&crate::model::Changeover> {
    net.changeovers
        .iter()
        .map(|c| (c, P2::new(c.x, c.y).dist(p)))
        .filter(|(_, d)| *d < CHANGEOVER_M)
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(c, _)| c)
}

/// Purpose: the railway systems that join at a system changeover point (empty when none do there),
/// in the order of [`RailMode`].
pub fn changeover_modes(
    dz: &Design,
    c: &crate::model::Changeover,
    draft: Option<u32>,
) -> Vec<RailMode> {
    let mut modes: Vec<RailMode> = system_joins(dz, draft)
        .into_iter()
        .filter(|j| changeover_at(&dz.network, j.at).is_some_and(|m| m.id == c.id))
        .flat_map(|j| [j.mode, j.other])
        .collect();
    modes.sort();
    modes.dedup();
    modes
}

/// Purpose: the track with a higher id than `id` whose free end meets the free end `e` of `id` (see
/// `ends_met`), with that end: `(track id, 0 start / 1 end)`, so a meeting is judged once.
fn met_end(dz: &Design, id: u32, e: u8) -> Option<(u32, u8)> {
    let g = dz.track(id)?;
    dz.network.tracks.iter().find_map(|u| {
        if u.id <= id {
            return None;
        }
        let ug = dz.track(u.id)?;
        [(0u8, Some(&u.start)), (1u8, u.end.as_ref())]
            .into_iter()
            .find_map(|(f, a)| match a {
                Some(Anchor::Free { .. })
                    if dz.ends_met.contains(&(u.id, f)) && ends_meet(g, e, ug, f) =>
                {
                    Some((u.id, f))
                }
                _ => None,
            })
    })
}

/// Rail tops fixed by imported design profiles may differ by this much where two tracks join, m:
/// rounding of the given heights. A larger step cannot be run over.
pub const JOIN_HEIGHT_TOLERANCE_M: f64 = 0.1;

/// Purpose: the level at the start (`end` 0) or end (1) of a track; on a ramp running into that
/// end, the level the ramp reaches there.
fn end_level(g: &crate::alignment::TrackGeo, end: u8) -> crate::model::Level {
    let z = g.zone_at(if end == 0 { 0.0 } else { g.length });
    match (z.level, z.ramp) {
        (Some(l), _) => l,
        (None, Some(r)) if end == 0 => g.ramps[r].from,
        (None, Some(r)) => g.ramps[r].to,
        _ => crate::model::Level::Street,
    }
}

/// Purpose: check that tracks are at one height where they join: free ends that meet (see
/// `ends_met`) and tracks that start or end at a switch. Different levels at the join (a bridge
/// meeting street-level track, a tunnel end meeting a surface end) are an error with the height
/// difference; on one level, rail tops fixed by an imported design profile that differ by more than
/// [`JOIN_HEIGHT_TOLERANCE_M`] are too. Run after the profiles. Side effects: appends to `dz.issues`.
fn join_levels(dz: &mut Design) {
    use crate::geom::nearest;
    let mut iss: Vec<Issue> = Vec::new();
    let rail = |id: u32, s: f64| dz.heights.tracks.get(&id).map(|p| p.rail_at(s));
    let designed = |id: u32| dz.doc_track(id).is_some_and(|t| t.design_profile.is_some());
    for t in &dz.network.tracks {
        let Some(g) = dz.track(t.id) else {
            continue;
        };
        for (e, a) in [(0u8, Some(&t.start)), (1u8, t.end.as_ref())] {
            let Some(a) = a else { continue };
            let s = if e == 0 { 0.0 } else { g.length };
            let Some(at) = (if e == 0 {
                g.centre.first()
            } else {
                g.centre.last()
            })
            .map(|q| q.p) else {
                continue;
            };
            // The other side of the join: its track, chainage and level.
            let (other, os, ol, switch) = match a {
                Anchor::Free { .. } if dz.ends_met.contains(&(t.id, e)) => {
                    let Some((u, f)) = met_end(dz, t.id, e) else {
                        continue;
                    };
                    let Some(ug) = dz.track(u) else { continue };
                    (
                        u,
                        if f == 0 { 0.0 } else { ug.length },
                        end_level(ug, f),
                        false,
                    )
                }
                Anchor::Switch { switch, .. } => {
                    let Some(sw) = dz.switch(*switch) else {
                        continue;
                    };
                    let Some(pg) = dz.track(sw.track) else {
                        continue;
                    };
                    let Some(n) = nearest(&pg.centre, at) else {
                        continue;
                    };
                    // On a ramp: the switch's own finding says so.
                    let Some(l) = pg.level_at(n.s) else { continue };
                    (sw.track, n.s, l, true)
                }
                _ => continue,
            };
            let here = end_level(g, e);
            if here != ol {
                let dh = here.height_m(dz.track_params(t.id)) - ol.height_m(dz.track_params(other));
                let key = if switch {
                    "rail.track.join_level_differs_switch"
                } else {
                    "rail.track.join_level_differs_track"
                };
                iss.push(Issue::error(
                    crate::issue::Msg::new(key)
                        .arg("level", here.label_msg())
                        .arg("other_level", ol.label_msg())
                        .arg("height", format!("{:.1} m", dh.abs())),
                    Some(at),
                    t.id,
                ));
                continue;
            }
            if !(designed(t.id) || designed(other)) {
                continue;
            }
            let (Some(za), Some(zb)) = (rail(t.id, s), rail(other, os)) else {
                continue;
            };
            if (za - zb).abs() > JOIN_HEIGHT_TOLERANCE_M {
                let key = if switch {
                    "rail.track.join_height_differs_switch"
                } else {
                    "rail.track.join_height_differs_track"
                };
                iss.push(Issue::error(
                    crate::issue::Msg::new(key)
                        .arg("height", format!("{:.2} m", (za - zb).abs()))
                        .arg("here", format!("{za:.2} m"))
                        .arg("there", format!("{zb:.2} m")),
                    Some(at),
                    t.id,
                ));
            }
        }
    }
    dz.issues.extend(iss);
}

fn validate(dz: &mut Design, draft: Option<u32>) {
    let mut iss: Vec<Issue> = std::mem::take(&mut dz.issues);
    let net = dz.network.clone();
    for g in &dz.tracks {
        iss.extend(g.issues.iter().cloned());
    }
    // Track ends.
    for t in &net.tracks {
        let Some(g) = dz.track(t.id) else {
            iss.push(Issue::warning(msg!("rail.track.lost_start"), None, t.id));
            continue;
        };
        let end_at = g.centre.last().map(|q| q.p);
        let joined = |end: u8| {
            dz.joins.iter().any(|j| j.track == t.id && j.end == end)
                || dz.ends_met.contains(&(t.id, end))
                || merge_at(&net, t.id, end).is_some()
        };
        if matches!(t.start, Anchor::Free { .. }) && t.usage == TrackUse::Running && !joined(0) {
            iss.push(Issue::warning(
                msg!("rail.track.open_start"),
                g.centre.first().map(|q| q.p),
                t.id,
            ));
        }
        match &t.end {
            Some(a) if !matches!(a, Anchor::Free { .. }) && g.end.is_none() => {
                iss.push(Issue::warning(msg!("rail.track.lost_end"), end_at, t.id))
            }
            Some(Anchor::Station { .. }) | Some(Anchor::Switch { .. }) => {}
            _ if t.usage == TrackUse::Running && draft != Some(t.id) && !joined(1) => {
                iss.push(Issue::warning(msg!("rail.track.open_end"), end_at, t.id))
            }
            _ => {}
        }
        // Control points on top of each other: clicks while the map moved left 70 of them on a few
        // spots of one track, and it bent sharply there (Syria test, Homs–Hama).
        let stacked: Vec<P2> = t
            .points
            .windows(2)
            .filter(|w| (w[0].x - w[1].x).hypot(w[0].y - w[1].y) < STACKED_POINTS_M)
            .map(|w| P2::new(w[1].x, w[1].y))
            .collect();
        if let Some(&at) = stacked.first() {
            iss.push(Issue::warning(
                msg!(
                    "rail.track.stacked_points",
                    count = stacked.len().to_string()
                ),
                Some(at),
                t.id,
            ));
        }
        // A double track joined to one station track (or a single one to two) is laid out on
        // neither, so it is not connected there: a siding doubled in the track panel kept its one
        // station track, and no train could come out of it (Syria test, B073).
        for (a, at) in [
            (Some(&t.start), g.centre.first().map(|q| q.p)),
            (t.end.as_ref(), end_at),
        ] {
            let Some(Anchor::Station {
                station, tracks, ..
            }) = a
            else {
                continue;
            };
            if tracks.len() == usize::from(t.tracks) {
                continue;
            }
            let name = net
                .stations
                .iter()
                .find(|s| s.id == *station)
                .map_or_else(|| station.to_string(), |s| s.name.clone());
            iss.push(Issue::warning(
                if t.tracks == 2 {
                    msg!("rail.track.double_joins_one", station = name)
                } else {
                    msg!("rail.track.single_joins_two", station = name)
                },
                at,
                t.id,
            ));
        }
        let train = dz.train_length_for(dz.track_mode(t.id));
        if t.usage == TrackUse::Storage && g.length - 10.0 < train {
            iss.push(Issue::warning(
                if t.name.is_empty() {
                    msg!(
                        "rail.track.storage_short_unnamed",
                        length = fmt_m(g.length - 10.0),
                        train = fmt_m(train)
                    )
                } else {
                    msg!(
                        "rail.track.storage_short",
                        name = t.name.clone(),
                        length = fmt_m(g.length - 10.0),
                        train = fmt_m(train)
                    )
                },
                end_at,
                t.id,
            ));
        }
    }
    // A track joins a station, switch or track of another railway system: on purpose at a system
    // changeover point the planner marked, else a warning. Modes that share track
    // ([`RailMode::shares_track_with`]) join freely. A different gauge is an error either way.
    for j in system_joins(dz, draft) {
        let (pt, po) = (dz.params_for(j.mode), dz.params_for(j.other));
        let (mode, other) = (j.mode.label_msg(), j.other.label_msg());
        let text = match j.what {
            JoinWhat::Station => msg!(
                "rail.track.joins_other_system_station",
                mode = mode,
                other = other
            ),
            JoinWhat::Switch => msg!(
                "rail.track.joins_other_system_switch",
                mode = mode,
                other = other
            ),
            JoinWhat::Track => msg!(
                "rail.track.joins_other_system_track",
                mode = mode,
                other = other
            ),
        };
        if (pt.gauge_mm - po.gauge_mm).abs() > 0.5 {
            iss.push(Issue::error(
                msg!(
                    "rail.track.joins_other_gauge",
                    joins = text,
                    gauge = pt.gauge_mm.to_string(),
                    other_gauge = po.gauge_mm.to_string()
                ),
                Some(j.at),
                j.track,
            ));
        } else if j.mode.shares_track_with(j.other) {
            // Modes of one railway system (intercity and regional rail) share track: each mode only
            // sets the design rules of its own tracks (Syria: one network for every main-line service).
            continue;
        } else if changeover_at(&net, j.at).is_some() {
            iss.push(Issue::info(
                msg!(
                    "rail.track.joins_other_system_marked",
                    mode = j.mode.label_msg(),
                    other = j.other.label_msg()
                ),
                Some(j.at),
                Some(j.track),
            ));
        } else {
            iss.push(Issue::warning(text, Some(j.at), j.track));
        }
    }
    // A changeover point where no tracks of two systems join does nothing.
    for c in &net.changeovers {
        if changeover_modes(dz, c, draft).is_empty() {
            iss.push(Issue::warning(
                msg!("rail.changeover.no_join"),
                Some(P2::new(c.x, c.y)),
                c.id,
            ));
        }
    }
    // A running track that arrives on station tracks no track leaves at the other end: zoomed out,
    // a click easily takes a loop track instead of the through tracks (Syria test, bug 39).
    for st in &net.stations {
        // (track id, at its start?, station end, station tracks) of every running track joined here.
        let mut uses: Vec<(u32, bool, u8, &Vec<usize>)> = vec![];
        for t in &net.tracks {
            if t.usage != TrackUse::Running || draft == Some(t.id) {
                continue;
            }
            for (first, a) in [(true, Some(&t.start)), (false, t.end.as_ref())] {
                if let Some(Anchor::Station {
                    station,
                    end,
                    tracks,
                }) = a
                {
                    if *station == st.id {
                        uses.push((t.id, first, *end, tracks));
                    }
                }
            }
        }
        // A terminus, where no track leaves at one end, has nothing to run through to.
        if !(uses.iter().any(|u| u.2 == 0) && uses.iter().any(|u| u.2 != 0)) {
            continue;
        }
        for (id, first, end, tracks) in &uses {
            let through = uses
                .iter()
                .any(|o| (o.2 == 0) != (*end == 0) && o.3.iter().any(|k| tracks.contains(k)));
            if through {
                continue;
            }
            let (Some(lo), Some(hi)) = (tracks.iter().min(), tracks.iter().max()) else {
                continue;
            };
            let at = dz.track(*id).and_then(|g| {
                if *first {
                    g.centre.first().map(|q| q.p)
                } else {
                    g.centre.last().map(|q| q.p)
                }
            });
            iss.push(Issue::warning(
                msg!(
                    "rail.track.station_tracks_end",
                    station = st.name.clone(),
                    tracks = if lo == hi {
                        format!("{}", lo + 1)
                    } else {
                        format!("{}–{}", lo + 1, hi + 1)
                    }
                ),
                at,
                *id,
            ));
        }
    }
    station_layout(dz, &net, draft, &mut iss);
    // A storage track joined to station tracks no running track reaches: no train can get to it,
    // and the timetable planner stables the line's trains elsewhere, however far (Syria test, B070).
    for t in &net.tracks {
        if t.usage != TrackUse::Storage || draft == Some(t.id) {
            continue;
        }
        for (first, a) in [(true, Some(&t.start)), (false, t.end.as_ref())] {
            let Some(Anchor::Station {
                station, tracks, ..
            }) = a
            else {
                continue;
            };
            let reached = net.tracks.iter().any(|o| {
                o.usage == TrackUse::Running
                    && [Some(&o.start), o.end.as_ref()]
                        .into_iter()
                        .flatten()
                        .any(|b| {
                            matches!(b, Anchor::Station { station: s2, tracks: t2, .. }
                            if s2 == station && t2.iter().any(|k| tracks.contains(k)))
                        })
            });
            if reached {
                continue;
            }
            let (Some(st), Some(lo), Some(hi)) = (
                net.stations.iter().find(|s| s.id == *station),
                tracks.iter().min(),
                tracks.iter().max(),
            ) else {
                continue;
            };
            let at = dz.track(t.id).and_then(|g| {
                if first {
                    g.centre.first().map(|q| q.p)
                } else {
                    g.centre.last().map(|q| q.p)
                }
            });
            iss.push(Issue::warning(
                msg!(
                    "rail.track.storage_unreached",
                    station = st.name.clone(),
                    tracks = if lo == hi {
                        format!("{}", lo + 1)
                    } else {
                        format!("{}–{}", lo + 1, hi + 1)
                    }
                ),
                at,
                t.id,
            ));
        }
    }
    // Turnouts that make a crossover between two separate tracks: a track runs from the branch of one to the
    // branch of the other (`crossoverLink.ts`).
    let paired: std::collections::BTreeSet<u32> = dz
        .network
        .tracks
        .iter()
        .filter_map(|t| match (&t.start, &t.end) {
            (
                Anchor::Switch {
                    switch: a, leg: 0, ..
                },
                Some(Anchor::Switch {
                    switch: b, leg: 0, ..
                }),
            ) => Some([*a, *b]),
            _ => None,
        })
        .filter(|ids| {
            ids.iter().all(|id| {
                dz.switches
                    .iter()
                    .any(|x| x.id == *id && x.kind == SwitchKind::Turnout)
            })
        })
        .flatten()
        .collect();
    // Switches.
    for sw in &dz.switches {
        let Some(g) = dz.track(sw.track) else {
            continue;
        };
        let at = sw.toes.first().copied();
        let name = &sw.label;
        if !sw.fits {
            iss.push(Issue::error(
                msg!(
                    "rail.switch.too_close",
                    name = name,
                    spacing = format!("{:.2} m", g.spacing_at(sw.s0))
                ),
                at,
                sw.id,
            ));
        }
        // A merge is two turnout legs between the lines like a crossover, and is judged like one.
        let crossover = matches!(
            sw.kind,
            SwitchKind::Crossover | SwitchKind::Scissors | SwitchKind::Merge
        ) || paired.contains(&sw.id);
        if sw.kind == SwitchKind::Merge {
            // No room: the double track is shorter than the merge.
            if sw.s0 < -0.5 || sw.s1 > g.length + 0.5 {
                iss.push(Issue::error(
                    msg!(
                        "rail.switch.merge_no_room",
                        need = fmt_m(sw.s1 - sw.s0),
                        have = fmt_m(g.length)
                    ),
                    at,
                    sw.id,
                ));
                continue;
            }
            // The end it faces is joined: the lines it takes over led to a station or a switch,
            // which lose their connection.
            let joined = net
                .switches
                .iter()
                .find(|w| w.id == sw.id)
                .zip(net.tracks.iter().find(|t| t.id == sw.track))
                .and_then(|(w, t)| {
                    if w.direction >= 0 {
                        t.end.as_ref()
                    } else {
                        Some(&t.start)
                    }
                })
                .is_some_and(|a| !matches!(a, Anchor::Free { .. }));
            if joined {
                iss.push(Issue::error(
                    msg!("rail.switch.merge_end_joined", name = name),
                    at,
                    sw.id,
                ));
            }
            // Nothing carries on from its leg: trains run into a dead end.
            let used = net.tracks.iter().any(|t| {
                [Some(&t.start), t.end.as_ref()]
                    .into_iter()
                    .flatten()
                    .any(|a| matches!(a, Anchor::Switch { switch, .. } if *switch == sw.id))
            });
            if !used {
                iss.push(Issue::warning(
                    msg!("rail.switch.merge_leg_free", name = name),
                    at,
                    sw.id,
                ));
            }
        }
        // A turnout no track leaves on its diverging side leads nowhere: its branch was never drawn
        // (Syria test, turnout 12 on track 9: placed, flipped, and its branch left out).
        if matches!(sw.kind, SwitchKind::Turnout | SwitchKind::DoubleJunction)
            && net.switches.iter().any(|w| w.id == sw.id)
            && !net.tracks.iter().any(|t| {
                [Some(&t.start), t.end.as_ref()]
                    .into_iter()
                    .flatten()
                    .any(|a| matches!(a, Anchor::Switch { switch, .. } if *switch == sw.id))
            })
        {
            iss.push(Issue::warning(
                msg!("rail.switch.branch_free", name = name),
                at,
                sw.id,
            ));
        }
        if let Some(r) = min_radius(g, sw.s0, sw.s1) {
            let limit = dz.track_params(sw.track).switch_min_main_radius_m;
            let radius = format!("{r:.0} m");
            if crossover {
                // A crossover may sit on a curve no tighter than a curved turnout's main track, as it is
                // made of two; on a tighter one it is still built, with a warning (Homlo, Damascus airport:
                // a station track with a slight curve had no straight part long enough for a crossover).
                if r < limit {
                    iss.push(Issue::warning(
                        msg!(
                            "rail.switch.crossover_on_curve",
                            name = name,
                            radius = radius,
                            limit = format!("{limit:.0} m")
                        ),
                        at,
                        sw.id,
                    ));
                }
            } else if r >= limit {
                iss.push(Issue::warning(
                    msg!("rail.switch.on_gentle_curve", name = name, radius = radius),
                    at,
                    sw.id,
                ));
            } else {
                iss.push(Issue::error(
                    msg!(
                        "rail.switch.on_curve",
                        name = name,
                        radius = radius,
                        limit = format!("{limit:.0} m")
                    ),
                    at,
                    sw.id,
                ));
            }
        }
        if in_spread(g, sw.s0, sw.s1) {
            iss.push(Issue::error(
                msg!("rail.switch.in_spread", name = name),
                at,
                sw.id,
            ));
        }
        if g.ramps.iter().any(|r| !(sw.s1 < r.s0 || sw.s0 > r.s1)) {
            iss.push(Issue::warning(
                msg!("rail.switch.on_ramp", name = name),
                at,
                sw.id,
            ));
        }
        if sw.s0 < -0.5 || sw.s1 > g.length + 0.5 {
            iss.push(Issue::error(
                msg!("rail.switch.past_end", name = name),
                at,
                sw.id,
            ));
        }
        for o in &dz.switches {
            if o.id > sw.id && o.track == sw.track && !(o.s1 < sw.s0 || o.s0 > sw.s1) {
                iss.push(Issue::error(msg!("rail.switch.overlap"), at, sw.id));
            }
        }
    }
    // Crossings between tracks.
    let coarse = |g: &TrackGeo| -> Vec<Sample> {
        let k = (g.centre.len() / 600).max(1);
        let mut v: Vec<Sample> = g.centre.iter().step_by(k).copied().collect();
        if let Some(l) = g.centre.last() {
            if v.last() != Some(l) {
                v.push(*l);
            }
        }
        v
    };
    let flattest = defaults().flattest_diamond_n();
    let mut crossings = Vec::new();
    let geos = &dz.tracks;
    let boxes: Vec<BBox> = geos
        .iter()
        .map(|g| BBox::of(g.centre.iter().map(|q| q.p)))
        .collect();
    for i in 0..geos.len() {
        for j in i + 1..geos.len() {
            if !boxes[i].overlaps(&boxes[j], 0.0) {
                continue;
            }
            let (a, b) = (&geos[i], &geos[j]);
            let (ca, cb) = (coarse(a), coarse(b));
            let pa: Vec<P2> = ca.iter().map(|q| q.p).collect();
            let pb: Vec<P2> = cb.iter().map(|q| q.p).collect();
            poly_cross(&pa, &pb, |h, ii, jj| {
                let sa = ca[ii].s + (ca[ii + 1].s - ca[ii].s) * h.t;
                let sb = cb[jj].s + (cb[jj + 1].s - cb[jj].s) * h.u;
                if sa < 1.0 || sb < 1.0 || sa > a.length - 1.0 || sb > b.length - 1.0 {
                    return;
                }
                // A crossing exactly at a sample point is found on both neighbouring segments.
                if crossings
                    .iter()
                    .any(|c: &Crossing| c.tracks == [a.id, b.id] && c.p.dist(h.p) < 1.0)
                {
                    return;
                }
                let (oa, ob) = (a.order_at(sa), b.order_at(sb));
                let (la, lb) = (a.level_at(sa), b.level_at(sb));
                let deg = h.angle.to_degrees();
                let (ma, mb) = (dz.track_mode(a.id), dz.track_mode(b.id));
                let (pa, pb) = (dz.params_for(ma), dz.params_for(mb));
                let kind = if oa != ob {
                    CrossingKind::GradeSeparated
                } else if la.is_none() || lb.is_none() {
                    iss.push(Issue::error(
                        msg!("rail.crossing.ramp_same_height"),
                        Some(h.p),
                        b.id,
                    ));
                    CrossingKind::Clash
                } else {
                    if ma == RailMode::HighSpeedRail || mb == RailMode::HighSpeedRail {
                        iss.push(Issue::error(
                            msg!("rail.crossing.flat_high_speed"),
                            Some(h.p),
                            b.id,
                        ));
                    } else if h.angle < (1.0 / flattest).atan() {
                        // Both tracks named: a branch crossing its own line's other track was hard
                        // to find from the angle alone (Syria test).
                        iss.push(Issue::error(
                            msg!(
                                "rail.crossing.diamond_too_flat",
                                track = track_label(dz, a.id),
                                other = track_label(dz, b.id),
                                angle = format!("{deg:.1}°"),
                                ratio = format!("1:{flattest}")
                            ),
                            Some(h.p),
                            b.id,
                        ));
                    } else if ma != mb {
                        iss.push(Issue::info(
                            msg!(
                                "rail.crossing.shared_diamond",
                                mode = ma.label_msg(),
                                other = mb.label_msg(),
                                angle = format!("{deg:.0}°"),
                                level = la.map_or(msg!("rail.level.ramp"), |l| l.label_msg())
                            ),
                            Some(h.p),
                            Some(b.id),
                        ));
                    } else {
                        iss.push(Issue::info(
                            msg!(
                                "rail.crossing.diamond",
                                angle = format!("{deg:.0}°"),
                                level = la.map_or(msg!("rail.level.ramp"), |l| l.label_msg())
                            ),
                            Some(h.p),
                            Some(b.id),
                        ));
                    }
                    let supply = |id: &str| {
                        defaults()
                            .supply_systems
                            .get(id)
                            .map_or(id.to_string(), |s| s.label.clone())
                    };
                    let wired = |id: u32| {
                        net.tracks
                            .iter()
                            .find(|t| t.id == id)
                            .is_some_and(|t| dz.overhead(t))
                    };
                    if wired(a.id) && wired(b.id) && pa.electrification != pb.electrification {
                        iss.push(Issue::warning(
                            msg!(
                                "rail.crossing.overhead_systems",
                                mode = ma.label_msg(),
                                supply = supply(&pa.electrification),
                                other = mb.label_msg(),
                                other_supply = supply(&pb.electrification)
                            ),
                            Some(h.p),
                            b.id,
                        ));
                    }
                    if (pa.gauge_mm - pb.gauge_mm).abs() > 0.5 {
                        iss.push(Issue::warning(
                            msg!(
                                "rail.crossing.gauges_differ",
                                mode = ma.label_msg(),
                                gauge = pa.gauge_mm.to_string(),
                                other = mb.label_msg(),
                                other_gauge = pb.gauge_mm.to_string()
                            ),
                            Some(h.p),
                            b.id,
                        ));
                    }
                    CrossingKind::Diamond
                };
                let n = crossings
                    .iter()
                    .filter(|c: &&Crossing| c.tracks == [a.id, b.id])
                    .count();
                crossings.push(Crossing {
                    id: format!("x{}-{}-{n}", a.id, b.id),
                    modes: [ma, mb],
                    p: h.p,
                    angle: h.angle,
                    tracks: [a.id, b.id],
                    kind,
                });
            });
        }
    }
    // Clearance between tracks of different alignments on the same level.
    let anchored_near = |g: &TrackGeo, s: f64| {
        let lead = 40.0 + g.spread_start.max(g.spread_end);
        (g.start.dir.is_some() && s < lead)
            || (g.end.is_some_and(|e| e.dir.is_some()) && s > g.length - lead)
    };
    // Coarse cells: each cell made is an allocation, and the runs of segments in a cell that are not
    // near are passed over by their boxes.
    let mut grid = Grid::new(100.0);
    for g in geos {
        for l in &g.lines {
            grid.add(g.id, l);
        }
    }
    let by_id: BTreeMap<u32, &TrackGeo> = geos.iter().map(|g| (g.id, g)).collect();
    // Between two systems the larger clearance marker distance applies.
    let need = |a: u32, b: u32| {
        dz.track_params(a)
            .clearance_marker_m
            .max(dz.track_params(b).clearance_marker_m)
    };
    let reach = dz
        .modes
        .values()
        .map(|m| m.clearance_marker_m)
        .fold(0.0, f64::max);
    let mut worst: BTreeMap<(u32, u32), (f64, P2)> = BTreeMap::new();
    // A track leaving a switch is closer than the clearance marker distance to the track it leaves
    // until it has diverged far enough: with a flat high-speed turnout (1:26.5 and flatter) that is
    // further than the fixed lead above. Near such an end, a track is not too close to one that
    // passes its anchor while it still moves away from it (Damascus–Aleppo test).
    const DIVERGING_M: f64 = 400.0;
    const DIVERGING_RATIO: f64 = 60.0;
    let mut at_anchor: BTreeMap<(u32, bool), BTreeMap<u32, f64>> = BTreeMap::new();
    for a in geos {
        let ends = [(true, Some(&a.start)), (false, a.end.as_ref())];
        for (start, e) in ends {
            let Some(e) = e.filter(|e| e.dir.is_some()) else {
                continue;
            };
            let m = at_anchor.entry((a.id, start)).or_default();
            grid.near_others(e.p, reach, Some(a.id), |owner, dd, _| {
                let d = m.entry(owner).or_insert(f64::INFINITY);
                *d = d.min(dd);
            });
        }
    }
    let diverging = |a: &TrackGeo, s: f64, b: u32, dd: f64| {
        let (end, from) = if s < DIVERGING_M {
            (true, s)
        } else if s > a.length - DIVERGING_M {
            (false, a.length - s)
        } else {
            return false;
        };
        // Still moving away at least as fast as the flattest turnout (1:42) would on its own.
        at_anchor
            .get(&(a.id, end))
            .and_then(|m| m.get(&b))
            .is_some_and(|&d0| d0 < need(a.id, b) && dd >= d0 + from / DIVERGING_RATIO)
    };
    for a in geos {
        for la in &a.lines {
            for q in la.iter().step_by(2) {
                if anchored_near(a, q.s) || crossings.iter().any(|c| c.p.dist(q.p) < 40.0) {
                    continue;
                }
                grid.near_others(q.p, reach, Some(a.id), |owner, dd, sb| {
                    let b = by_id[&owner];
                    if anchored_near(b, sb) || a.order_at(q.s) != b.order_at(sb) {
                        return;
                    }
                    if diverging(a, q.s, owner, dd) || diverging(b, sb, a.id, dd) {
                        return;
                    }
                    if dd >= need(a.id, owner) {
                        return;
                    }
                    let key = (a.id.min(owner), a.id.max(owner));
                    if worst.get(&key).is_none_or(|w| dd < w.0) {
                        worst.insert(key, (dd, q.p));
                    }
                });
            }
        }
    }
    for ((a, b), (dd, at)) in worst {
        iss.push(Issue::error(
            msg!(
                "rail.track.clearance",
                distance = format!("{dd:.2} m"),
                needed = format!("{:.2} m", need(a, b))
            ),
            Some(at),
            b,
        ));
    }
    // Tracks running through a station box on its level without being attached to it. Only tracks that come
    // near the station are looked along (every station against every point of every track took a fifth of a
    // large railway's build: Syria, 17 Dec).
    for st in &dz.stations {
        // On a curve a point `a` along and `n` across lies at most |a| + |n| from the centre (an arc is longer
        // than its chord), so this square holds the whole box, straight or curved.
        let reach = st.ends[0].reach.max(st.ends[1].reach) + st.half_w;
        let near = BBox {
            min: P2::new(st.centre.x - reach, st.centre.y - reach),
            max: P2::new(st.centre.x + reach, st.centre.y + reach),
        };
        for (g, b) in geos.iter().zip(&boxes) {
            if !b.overlaps(&near, 0.0) {
                continue;
            }
            let attached =
                |a: &Anchor| matches!(a, Anchor::Station { station, .. } if *station == st.id);
            let t = net.tracks.iter().find(|t| t.id == g.id);
            if t.is_some_and(|t| attached(&t.start) || t.end.as_ref().is_some_and(attached)) {
                continue;
            }
            let hit = g.centre.iter().find(|q| {
                let (a, n) = st.local(q.p);
                a > st.end_a(0) + 1.0
                    && a < st.end_a(1) - 1.0
                    && n.abs() < st.half_w
                    && g.order_at(q.s) == st.level.order()
            });
            if let Some(q) = hit {
                iss.push(Issue::error(
                    msg!(
                        "rail.track.through_station",
                        station = net
                            .stations
                            .iter()
                            .find(|s| s.id == st.id)
                            .map_or("", |s| s.name.as_str())
                    ),
                    Some(q.p),
                    g.id,
                ));
            }
        }
    }
    // Platforms and termini.
    for (st, doc) in dz.stations.iter().zip(&net.stations) {
        // The longest train that stops here; a train that only passes does not need the platform
        // (Syria test, bug 48: every loop was checked against the intercity train).
        let mode = dz.station_mode(doc);
        let p = dz.params_for(mode);
        let train = if net.station_train_m.is_empty() {
            dz.train_length_for(mode)
        } else {
            net.station_train_m
                .get(&doc.id)
                .copied()
                .unwrap_or((p.platform_length_m - p.stopping_tolerance_m).max(1.0))
        };
        let tolerance = p.stopping_tolerance_m;
        // Tapered tips are too narrow to board from: only the full-width platform counts.
        let usable = st.usable_platform_m();
        if usable < train + tolerance {
            iss.push(Issue::error(
                msg!(
                    "rail.station.platform_short",
                    station = doc.name.clone(),
                    platform = fmt_m(usable),
                    train = fmt_m(train),
                    tolerance = fmt_m(tolerance)
                ),
                Some(st.centre),
                st.id,
            ));
        }
        // On a curve the gap between the train and the platform edge grows at the doors.
        let radius = st.platform_radius_m();
        if radius < p.platform_min_radius_m {
            iss.push(Issue::warning(
                msg!(
                    "rail.station.platform_curved",
                    station = doc.name.clone(),
                    radius = fmt_m(radius),
                    min = fmt_m(p.platform_min_radius_m)
                ),
                Some(st.centre),
                st.id,
            ));
        }
        // Tracks closing up on reverse curves tighter than the mode recommends.
        for e in [0u8, 1] {
            let end = &st.ends[e as usize];
            if end.taper && end.radius < p.recommended_radius_m - 0.5 {
                let out = st.dir_at(st.end_a(e)).mul(if e == 1 { 1.0 } else { -1.0 });
                let bearing = (90.0 - out.heading().to_degrees())
                    .rem_euclid(360.0)
                    .round()
                    % 360.0;
                iss.push(Issue::warning(
                    msg!(
                        "rail.station.taper_tight",
                        station = doc.name.clone(),
                        bearing = format!("{bearing:.0}°"),
                        radius = fmt_m(end.radius),
                        min = fmt_m(p.recommended_radius_m)
                    ),
                    Some(st.point(st.end_a(e), 0.0)),
                    st.id,
                ));
            }
        }
        let at_end = |e: u8| {
            net.tracks
                .iter()
                .filter(|t| {
                    [Some(&t.start), t.end.as_ref()]
                        .into_iter()
                        .flatten()
                        .any(|a| matches!(a, Anchor::Station { station, end, .. } if *station == st.id && *end == e))
                })
                .map(|t| t.id)
                .collect::<Vec<_>>()
        };
        for e in [0u8, 1] {
            let (here, other) = (at_end(e), at_end(1 - e));
            if !here.is_empty() || other.is_empty() {
                continue;
            }
            // A merge at the far end of a double track out of the station leads both station
            // tracks into one track: trains turn back on the track they came in on, which is run
            // both ways up to the merge, so it serves as a crossover does.
            let merges = |id: &u32| {
                net.tracks.iter().find(|t| t.id == *id).is_some_and(|t| {
                    let far = u8::from(matches!(
                        t.start,
                        Anchor::Station { station, end, .. } if station == st.id && end == 1 - e
                    ));
                    merge_at(&net, t.id, far).is_some()
                })
            };
            let has_crossover = dz.switches.iter().any(|s| {
                other.contains(&s.track)
                    && matches!(s.kind, SwitchKind::Crossover | SwitchKind::Scissors)
            }) || other.iter().any(merges);
            let double = other
                .iter()
                .any(|id| dz.track(*id).is_some_and(|g| g.ntracks == 2));
            let pos = st.point(st.end_a(e), 0.0);
            if double && !has_crossover {
                iss.push(Issue::error(
                    if e == 1 {
                        msg!(
                            "rail.station.terminus_no_crossover_ahead",
                            station = doc.name.clone()
                        )
                    } else {
                        msg!(
                            "rail.station.terminus_no_crossover_rear",
                            station = doc.name.clone()
                        )
                    },
                    Some(pos),
                    st.id,
                ));
            }
        }
    }
    // Speeds.
    for g in geos {
        if let Some(t) = net.tracks.iter().find(|t| t.id == g.id) {
            let sp = speed_profile(dz, t, g);
            dz.speeds.insert(g.id, sp);
        }
    }
    dz.crossings = crossings;
    dz.issues = iss;
}

/// Purpose: speed along a track: design speed capped by each curve, by the diverging speed when
/// it starts from a switch leg, 25 km/h on storage track; stops at station and buffer ends; mode
/// acceleration and braking between.
/// Purpose: lower a track's permitted speed on stretches `(from, to, km/h)` of its chainage (a
/// street's speed limit) and run its speed profile again.
/// Side effects: replaces `dz.speeds` for the track.
pub(crate) fn cap_speeds(dz: &mut Design, track: u32, caps: &[(f64, f64, f64)]) {
    let (Some(t), Some(g)) = (dz.doc_track(track).cloned(), dz.track(track).cloned()) else {
        return;
    };
    // Caps add up: street running and slips may both limit one track.
    let all = dz.speed_caps.entry(track).or_default();
    all.extend_from_slice(caps);
    let all = all.clone();
    let sp = speed_profile_capped(dz, &t, &g, &all);
    dz.speeds.insert(track, sp);
}

fn speed_profile(dz: &Design, t: &Track, g: &TrackGeo) -> SpeedProfile {
    speed_profile_capped(dz, t, g, &[])
}

fn speed_profile_capped(
    dz: &Design,
    t: &Track,
    g: &TrackGeo,
    caps: &[(f64, f64, f64)],
) -> SpeedProfile {
    let p = dz.track_params(t.id);
    let train_length = dz.train_length_for(dz.track_mode(t.id));
    let tot = g.length;
    if tot < 1.0 {
        return SpeedProfile::default();
    }
    let ds = (tot / 500.0).clamp(2.0, 40.0);
    let vdiv = match &t.start {
        Anchor::Switch { switch, .. } => dz.switch(*switch).map(|s| s.turnout.diverging_kmh),
        _ => None,
    };
    let (mut s, mut lim) = (Vec::new(), Vec::new());
    let mut x: f64 = 0.0;
    loop {
        let sv = x.min(tot);
        let mut l = if t.usage == TrackUse::Storage {
            p.design_speed_kmh.min(25.0)
        } else {
            p.design_speed_kmh
        };
        for c in &g.curves {
            if sv >= c.s0 - 1.0 && sv <= c.s1 + 1.0 {
                l = l.min(c.speed_kmh);
            }
        }
        if let Some(v) = vdiv {
            if sv < train_length {
                l = l.min(v);
            }
        }
        for (a, b, v) in caps {
            if sv >= *a - 1.0 && sv <= *b + 1.0 {
                l = l.min(*v);
            }
        }
        s.push(sv);
        lim.push(l);
        if sv >= tot {
            break;
        }
        x += ds;
    }
    let n = s.len();
    let mut v: Vec<f64> = lim.iter().map(|l| l / 3.6).collect();
    if vdiv.is_none() {
        v[0] = 0.0;
    }
    if !matches!(t.end, Some(Anchor::Switch { .. })) {
        v[n - 1] = 0.0;
    }
    for i in 1..n {
        v[i] = v[i].min((v[i - 1].powi(2) + 2.0 * p.acceleration_ms2 * (s[i] - s[i - 1])).sqrt());
    }
    for i in (0..n - 1).rev() {
        v[i] =
            v[i].min((v[i + 1].powi(2) + 2.0 * p.service_braking_ms2 * (s[i + 1] - s[i])).sqrt());
    }
    let mut time = 0.0;
    for i in 1..n {
        time += (s[i] - s[i - 1]) / ((v[i] + v[i - 1]) / 2.0).max(0.5);
    }
    let vmax = v.iter().copied().fold(0.0, f64::max) * 3.6;
    SpeedProfile {
        s,
        limit: lim,
        v: v.iter().map(|x| x * 3.6).collect(),
        time_s: time,
        vmax,
    }
}

/// Ids of the crossovers built at the ends of single-track stretches: above any drawn element's.
const NARROWING_ID: u32 = 3_000_000_000;

/// Purpose: the ids of the two crossovers of a track's single-track stretch `k` (onto the left
/// line at its start, off it at its end).
fn narrowing_ids(track: u32, k: usize) -> (u32, u32) {
    let base = NARROWING_ID
        .wrapping_add(track.wrapping_mul(64))
        .wrapping_add(2 * k as u32);
    (base, base + 1)
}

/// Purpose: the crossovers at the ends of the single-track stretches of double tracks (B091):
/// at the start one from the right line onto the left one, ending where the stretch starts; at
/// the end one from the left line back to the right one, starting where it ends. A stretch is
/// kept clear of the track's ends by a crossover length; one with no room left is not built.
/// Inputs: the drawing, the tracks fitted so far, and the default turnout of a track's mode
/// (its id and geometry). Output: the crossovers, as switches of the drawing.
fn narrowings(
    net: &Network,
    tracks: &[TrackGeo],
    turnout: impl Fn(u32) -> Option<(String, crate::params::TurnoutGeometry)>,
) -> Vec<crate::model::Switch> {
    let mut out = Vec::new();
    for t in net
        .tracks
        .iter()
        .filter(|t| t.tracks == 2 && !t.single.is_empty())
    {
        let (Some(g), Some((element, tg))) = (tracks.iter().find(|g| g.id == t.id), turnout(t.id))
        else {
            continue;
        };
        let lx = crate::switch::crossover_path(&tg, g.spacing).1;
        for (k, span) in t.single.iter().enumerate() {
            let a = span[0].min(span[1]).max(lx + g.spread_start + 1.0);
            let b = span[0].max(span[1]).min(g.length - lx - g.spread_end - 1.0);
            if b <= a {
                continue;
            }
            let (on, off) = narrowing_ids(t.id, k);
            let base = crate::model::Switch {
                id: on,
                kind: SwitchKind::Crossover,
                track: t.id,
                s: a - lx,
                element: element.clone(),
                side: 1,
                direction: 1,
                flip: false,
                pin: None,
            };
            out.push(crate::model::Switch {
                id: off,
                s: b,
                flip: true,
                ..base.clone()
            });
            out.push(base);
        }
    }
    out
}

/// Purpose: a track as a finding names it: its name, or "track 121" when it has none.
fn track_label(dz: &Design, id: u32) -> engine_msg::Arg {
    match dz
        .doc_track(id)
        .map(|t| t.name.trim())
        .filter(|n| !n.is_empty())
    {
        Some(n) => n.into(),
        None => msg!("rail.what.track_n", id = id.to_string()).into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Level, Power};

    #[test]
    fn a_geometry_build_lays_out_the_same_tracks_without_the_checks() {
        let net = crate::sample::sample(RailMode::RegionalRail, 7.0, 50.9);
        let terrain = crate::terrain::Terrain::new();
        let (values, choice) = (BTreeMap::new(), crate::params::SwitchChoice::default());
        let full = build_with_choice(&net, None, &[], &[], &values, &choice, &terrain);
        let quick = build_geometry(&net, None, &[], &values, &choice, &terrain);
        assert_eq!(quick.tracks.len(), full.tracks.len());
        for (a, b) in quick.tracks.iter().zip(&full.tracks) {
            assert_eq!(a.id, b.id);
            assert!((a.length - b.length).abs() < 1e-9);
        }
        assert_eq!(quick.switches.len(), full.switches.len());
        assert!(!full.signals.is_empty());
        assert!(quick.signals.is_empty());
    }

    /// The tram example with one track marked abandoned.
    fn abandoned_in_sample(id: u32) -> (Network, Design) {
        let mut net = crate::sample::sample(RailMode::Tram, 36.3, 33.5);
        for t in net.tracks.iter_mut().filter(|t| t.id == id) {
            t.existing_track = Some(crate::model::ExistingTrack::Abandoned);
        }
        let d = build(&net, None);
        (net, d)
    }

    #[test]
    fn abandoned_track_is_drawn_but_not_run_or_checked() {
        let before = build(&crate::sample::sample(RailMode::Tram, 36.3, 33.5), None);
        assert!(before.crossings.iter().any(|c| c.tracks.contains(&7)));
        let (_, d) = abandoned_in_sample(7);
        assert!(d.track(7).is_none());
        assert_eq!(
            d.abandoned.iter().map(|(t, _)| t.id).collect::<Vec<_>>(),
            [7]
        );
        assert!(d.abandoned[0].1.length > 10.0);
        assert!(!d.crossings.iter().any(|c| c.tracks.contains(&7)));
        assert!(!d.issues.iter().any(|i| i.ref_id == Some(7)));
        let topo = crate::topology::topology(&d);
        assert!(!topo
            .sections
            .iter()
            .any(|s| s.source.kind == "track" && s.source.id == 7));
        assert!(topo
            .sections
            .iter()
            .any(|s| s.source.kind == "track" && s.source.id == 3));
    }

    #[test]
    fn track_off_a_switch_on_an_abandoned_track_keeps_its_place() {
        let before = build(&crate::sample::sample(RailMode::Tram, 36.3, 33.5), None);
        let siding = before.track(6).expect("the example has its siding").clone();
        let (_, d) = abandoned_in_sample(3);
        assert!(d.track(3).is_none());
        assert!(d.switches.is_empty());
        let after = d.track(6).expect("the siding is still built");
        let (a, b) = (siding.centre[0].p, after.centre[0].p);
        assert!((a.x - b.x).abs() < 0.01 && (a.y - b.y).abs() < 0.01);
        assert!(!d
            .issues
            .iter()
            .any(|i| [3, 4, 5].contains(&i.ref_id.unwrap_or(0))));
    }

    fn straight(id: u32, a: (f64, f64), b: (f64, f64), mode: Option<RailMode>) -> Track {
        Track {
            id,
            name: String::new(),
            start: Anchor::Free {
                x: a.0,
                y: a.1,
                level: None,
            },
            end: Some(Anchor::Free {
                x: b.0,
                y: b.1,
                level: None,
            }),
            points: vec![],
            tracks: 1,
            level: Level::Street,
            power: Power::Auto,
            usage: TrackUse::Running,
            bed: Bed::Auto,
            tunnel: Default::default(),
            structure: Default::default(),
            lead_start_m: 30.0,
            lead_end_m: 30.0,
            radius_start_m: None,
            radius_end_m: None,
            station_curve_start_m: None,
            station_curve_end_m: None,
            directions: vec![],
            mode,
            storage_role: None,
            renews_existing: false,
            osm_ways: Vec::new(),
            existing_track: None,
            osm_source: None,
            single: Vec::new(),
            design_profile: None,
            structures: Vec::new(),
        }
    }

    #[test]
    fn a_track_drawn_on_from_a_track_end_at_another_level_leaves_in_its_direction() {
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        net.tracks.push(straight(1, (0.0, 0.0), (400.0, 0.0), None));
        net.tracks[0].level = Level::Underground;
        // Drawn on from the tunnel's end at street level, towards a point off its line.
        let mut up = straight(2, (400.0, 0.0), (900.0, 150.0), None);
        up.start = Anchor::Free {
            x: 400.0,
            y: 0.0,
            level: Some(Level::Underground),
        };
        net.tracks.push(up);
        let dz = build(&net, None);
        let g = dz.track(2).expect("built");
        assert!(
            g.centre[0].h.abs() < 1e-6,
            "leaves at {} rad",
            g.centre[0].h
        );
        assert!(g.centre.last().unwrap().p.dist(P2::new(900.0, 150.0)) < 0.01);
        assert!(dz.ends_met.contains(&(2, 0)));

        // The same track ending on the tunnel's start: it arrives in the tunnel's direction.
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        net.tracks.push(straight(1, (0.0, 0.0), (400.0, 0.0), None));
        net.tracks
            .push(straight(2, (-500.0, -150.0), (0.0, 0.0), None));
        net.tracks[1].level = Level::Underground;
        let g = build(&net, None).track(2).expect("built").clone();
        assert!(g.centre.last().unwrap().h.abs() < 1e-6);

        // A track that turns back from the end is left as drawn.
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        net.tracks.push(straight(1, (0.0, 0.0), (400.0, 0.0), None));
        net.tracks
            .push(straight(2, (400.0, 0.0), (100.0, 300.0), None));
        let g = build(&net, None).track(2).expect("built").clone();
        assert!((g.centre[0].h - 135f64.to_radians()).abs() < 1e-6);
    }

    #[test]
    fn a_single_track_drawn_on_from_one_line_of_a_double_track_carries_it_on() {
        let issues = |dz: &Design, id: u32| -> Vec<String> {
            dz.issues
                .iter()
                .filter(|i| i.ref_id == Some(id) && i.severity != Severity::Info)
                .map(|i| i.text.clone())
                .collect()
        };
        for single_first in [false, true] {
            let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
            let mut double = straight(1, (0.0, 0.0), (400.0, 0.0), None);
            double.tracks = 2;
            let left = build(
                &Network {
                    tracks: vec![double.clone()],
                    ..net.clone()
                },
                None,
            )
            .track(1)
            .unwrap()
            .lines[0]
                .last()
                .unwrap()
                .p;
            // On from the left line's end, towards a point off its line.
            let single = straight(2, (left.x, left.y), (2000.0, 100.0), None);
            net.tracks = if single_first {
                vec![Track { id: 1, ..single }, Track { id: 2, ..double }]
            } else {
                vec![double, single]
            };
            let (d, s) = if single_first { (2, 1) } else { (1, 2) };
            let dz = build(&net, None);
            assert!(dz.ends_met.contains(&(d, 1)) && dz.ends_met.contains(&(s, 0)));
            // No open ends at the join, and no clearance error between the two.
            let at_join = |id: u32, other_end: &str| -> Vec<String> {
                issues(&dz, id)
                    .into_iter()
                    .filter(|t| {
                        (t.starts_with("Open track") && !t.starts_with(other_end))
                            || t.contains("clearance marker")
                    })
                    .collect()
            };
            assert_eq!(at_join(s, "Open track end"), Vec::<String>::new());
            assert_eq!(at_join(d, "Open track start"), Vec::<String>::new());
            // The single track leaves in the line's direction (the track drawn second follows the first), and
            // trains run from the line onto it.
            let (h0, h1) = (
                dz.track(s).unwrap().centre[0].h,
                dz.track(d).unwrap().lines[0].last().unwrap().h,
            );
            assert!((h0 - h1).abs() < 1e-3, "{h0} rad on from {h1} rad");
            let topo = crate::topology::topology(&dz);
            assert!(topo.links.iter().any(|l| {
                let secs = [l.a.section.as_str(), l.b.section.as_str()];
                secs.iter().any(|x| x.starts_with(&format!("t{d}.0.")))
                    && secs.iter().any(|x| x.starts_with(&format!("t{s}.0.")))
            }));
            // A buffer stop on the other line's end only.
            let v = crate::view::view(&dz);
            let buffers = v["layers"]["markers"]["features"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|f| f["properties"]["kind"] == "buffer" && f["properties"]["ref"] == d)
                .count();
            assert_eq!(
                buffers, 3,
                "two at the start, one on the right line at the end"
            );
            // The same in the quick build the editor draws them from.
            let quick = build_geometry(
                &net,
                None,
                &[],
                &BTreeMap::new(),
                &Default::default(),
                &crate::terrain::Terrain::new(),
            );
            let buffers = crate::view::view(&quick)["layers"]["markers"]["features"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|f| f["properties"]["kind"] == "buffer" && f["properties"]["ref"] == d)
                .count();
            assert_eq!(buffers, 3, "quick build");
        }
    }

    #[test]
    fn a_track_split_in_two_carries_on_without_open_ends() {
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        net.tracks.push(straight(1, (0.0, 0.0), (400.0, 0.0), None));
        net.tracks
            .push(straight(2, (400.0, 0.0), (900.0, 0.0), None));
        for t in &mut net.tracks {
            t.tracks = 2;
        }
        let dz = build(&net, None);
        assert_eq!(
            dz.ends_met.iter().copied().collect::<Vec<_>>(),
            vec![(1, 1), (2, 0)]
        );
        let open: Vec<_> = dz
            .issues
            .iter()
            .filter(|i| i.text.starts_with("Open track"))
            .filter_map(|i| i.at)
            .collect();
        // Only the two outer ends are open.
        assert_eq!(open.len(), 2, "{open:?}");
        assert!(open.iter().all(|p| p.x < 1.0 || p.x > 899.0), "{open:?}");
        // The topology runs through: both lines join at the split.
        let topo = crate::topology::topology(&dz);
        let v = serde_json::to_value(&topo).unwrap();
        let joins = v["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|n| n["kind"] == "join")
            .count();
        assert!(joins >= 2, "{}", v["nodes"]);
        // A different number of tracks, or a turn back, is not carrying on.
        let mut other = net.clone();
        other.tracks[1].tracks = 1;
        assert!(build(&other, None).ends_met.is_empty());
        let mut back = net.clone();
        back.tracks[1] = straight(2, (400.0, 0.0), (400.0, 500.0), None);
        back.tracks[1].tracks = 2;
        assert!(build(&back, None).ends_met.is_empty());
        // Halves of different railway systems still meet, with the warning a station or switch of
        // another system gets (once), or an error when the gauges differ.
        let systems = |m: RailMode| {
            let mut n = net.clone();
            n.tracks[1].mode = Some(m);
            build(&n, None)
                .issues
                .into_iter()
                .filter(|i| i.msg.key.starts_with("rail.track.joins_other"))
                .map(|i| (i.severity, i.msg.key))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            systems(RailMode::Metro),
            vec![(
                Severity::Warning,
                "rail.track.joins_other_system_track".to_string()
            )]
        );
        assert_eq!(systems(RailMode::RegionalRail), vec![]);
        // Intercity continuing a regional track is one main-line system: no warning.
        assert_eq!(systems(RailMode::LongDistanceRail), vec![]);
    }

    fn join_errors(dz: &Design) -> Vec<(String, String)> {
        dz.issues
            .iter()
            .filter(|i| i.msg.key.starts_with("rail.track.join_") && i.msg.key.contains("differs"))
            .inspect(|i| assert_eq!(i.severity, Severity::Error))
            .map(|i| (i.msg.key.clone(), i.text.clone()))
            .collect()
    }

    fn flat_profile(length_m: f64, z_m: f64) -> crate::model::DesignProfile {
        crate::model::DesignProfile {
            length_m,
            pvis: vec![crate::model::DesignPvi {
                s_m: 0.0,
                z_m,
                curve_m: 0.0,
            }],
        }
    }

    #[test]
    fn tracks_meeting_end_to_end_on_different_levels_are_an_error() {
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        net.tracks.push(straight(1, (0.0, 0.0), (400.0, 0.0), None));
        net.tracks
            .push(straight(2, (400.0, 0.0), (900.0, 0.0), None));
        assert_eq!(join_errors(&build(&net, None)), vec![]);
        // A bridge meeting street-level track: one error, with the height difference.
        let mut bridge = net.clone();
        bridge.tracks[1].level = Level::Elevated;
        let dz = build(&bridge, None);
        let errs = join_errors(&dz);
        assert_eq!(errs.len(), 1, "{errs:?}");
        assert_eq!(errs[0].0, "rail.track.join_level_differs_track");
        let h = Level::Elevated.height_m(dz.track_params(2));
        assert!(errs[0].1.contains(&format!("{h:.1} m apart")), "{errs:?}");
        // A tunnel end meeting a surface end.
        let mut tunnel = net.clone();
        tunnel.tracks[0].level = Level::Underground;
        let errs = join_errors(&build(&tunnel, None));
        assert_eq!(errs.len(), 1, "{errs:?}");
        assert!(errs[0].1.contains("Underground") || errs[0].1.contains("underground"));
        // A track that ramps down to the other's level before the join is fine.
        let mut ramped = bridge.clone();
        ramped.tracks[1].start = Anchor::Free {
            x: 400.0,
            y: 0.0,
            level: Some(Level::Street),
        };
        assert_eq!(join_errors(&build(&ramped, None)), vec![]);
    }

    #[test]
    fn design_heights_that_differ_at_a_join_are_an_error() {
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        net.tracks.push(straight(1, (0.0, 0.0), (400.0, 0.0), None));
        net.tracks
            .push(straight(2, (400.0, 0.0), (900.0, 0.0), None));
        net.tracks[0].design_profile = Some(flat_profile(400.0, 100.0));
        net.tracks[1].design_profile = Some(flat_profile(500.0, 100.05));
        assert_eq!(join_errors(&build(&net, None)), vec![]);
        net.tracks[1].design_profile = Some(flat_profile(500.0, 101.5));
        let errs = join_errors(&build(&net, None));
        assert_eq!(errs.len(), 1, "{errs:?}");
        assert_eq!(errs[0].0, "rail.track.join_height_differs_track");
        assert!(errs[0].1.contains("1.50 m"), "{errs:?}");

        // A track off a switch whose design height is not the main track's there.
        let mut sw = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        sw.tracks.push(straight(1, (0.0, 0.0), (3000.0, 0.0), None));
        sw.switches.push(crate::model::Switch {
            id: 2,
            kind: SwitchKind::Turnout,
            track: 1,
            s: 1000.0,
            element: "db-ew-500-1-12".into(),
            side: -1,
            direction: 1,
            flip: false,
            pin: None,
        });
        let mut b = straight(3, (0.0, 0.0), (2000.0, -60.0), None);
        b.start = Anchor::Switch { switch: 2, leg: 0 };
        sw.tracks.push(b);
        sw.tracks[0].design_profile = Some(flat_profile(3000.0, 200.0));
        let dz = build(&sw, None);
        let errs = join_errors(&dz);
        assert!(errs.is_empty(), "{errs:?}");
        sw.tracks[1].design_profile = Some(flat_profile(1000.0, 203.0));
        let errs = join_errors(&build(&sw, None));
        assert_eq!(errs.len(), 1, "{errs:?}");
        assert_eq!(errs[0].0, "rail.track.join_height_differs_switch");
        assert!(errs[0].1.contains("3.00 m"), "{errs:?}");
    }

    #[test]
    fn tracks_that_end_on_each_others_switches_are_all_built_with_their_ends() {
        // Track 1 carries the switch that track 3 starts from, and ends itself at a switch on track 3:
        // each needs the other first (taken-over railways, alpha retest 10 Dec).
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        let mut a = straight(1, (0.0, 0.0), (3600.0, -120.0), None);
        a.end = Some(Anchor::Switch { switch: 20, leg: 0 });
        net.tracks.push(a);
        let turnout = |id: u32, track: u32, s: f64, side: i8, direction: i8| crate::model::Switch {
            id,
            kind: SwitchKind::Turnout,
            track,
            s,
            element: "db-ew-500-1-12".into(),
            side,
            direction,
            flip: false,
            pin: None,
        };
        net.switches.push(turnout(10, 1, 800.0, -1, 1));
        net.switches.push(turnout(20, 3, 2500.0, 1, -1));
        let mut b = straight(3, (0.0, 0.0), (4500.0, -300.0), None);
        b.start = Anchor::Switch { switch: 10, leg: 0 };
        net.tracks.push(b);
        // And a chain of branches deeper than the build's old fixed number of passes.
        for k in 0..12u32 {
            let (host, sw, id) = (if k == 0 { 3 } else { 100 + k - 1 }, 200 + k, 100 + k);
            net.switches.push(turnout(sw, host, 300.0, -1, 1));
            let mut t = straight(id, (0.0, 0.0), (2000.0, -400.0 * (k + 2) as f64), None);
            t.start = Anchor::Switch { switch: sw, leg: 0 };
            net.tracks.push(t);
        }
        let dz = build(&net, None);
        let lost: Vec<_> = dz
            .issues
            .iter()
            .filter(|i| i.msg.key.starts_with("rail.track.lost_"))
            .map(|i| (i.ref_id, i.msg.key.clone()))
            .collect();
        assert_eq!(lost, vec![]);
        assert!(net.tracks.iter().all(|t| dz.track(t.id).is_some()));
        assert!(dz.track(1).is_some_and(|g| g.end.is_some()));
    }

    #[test]
    fn an_accepted_tight_curve_is_information_with_its_reason() {
        use crate::model::{AcceptKind, Accepted, Pi};
        let mut net = Network::new(RailMode::Metro, [7.0, 50.9]);
        let mut t = straight(1, (0.0, 0.0), (0.0, 120.0), None);
        t.points = vec![
            Pi {
                x: 100.0,
                y: 0.0,
                radius_m: None,
                transition_m: None,
                level: None,
            },
            Pi {
                x: 120.0,
                y: 100.0,
                radius_m: None,
                transition_m: None,
                level: None,
            },
        ];
        net.tracks.push(t);
        let tight = |dz: &Design| -> Vec<Issue> {
            dz.issues
                .iter()
                .filter(|i| i.msg.key.starts_with("rail.alignment.radius_below"))
                .cloned()
                .collect()
        };
        let before = tight(&build(&net, None));
        assert!(before.iter().any(|i| i.severity == Severity::Error));
        // Every tight curve can be accepted, and none is yet.
        assert!(before
            .iter()
            .all(|i| i.accept == Some(AcceptKind::Curve) && i.accepted.is_none()));
        let first = before
            .iter()
            .find(|i| i.severity == Severity::Error)
            .unwrap();
        let at = first.at.unwrap();
        net.accepted.push(Accepted {
            kind: AcceptKind::Curve,
            track: 1,
            x: at.x,
            y: at.y,
            reason: "Existing curve at the river bridge".into(),
        });
        let after = tight(&build(&net, None));
        let kept = after.iter().find(|i| i.at == Some(at)).unwrap();
        assert_eq!(kept.severity, Severity::Info);
        assert_eq!(
            kept.accepted.as_deref(),
            Some("Existing curve at the river bridge")
        );
        // The other curve is judged as before, and an acceptance of another kind changes nothing.
        assert_eq!(
            after.iter().filter(|i| i.accepted.is_some()).count(),
            1,
            "{after:?}"
        );
        net.accepted[0].kind = AcceptKind::Gradient;
        assert!(tight(&build(&net, None))
            .iter()
            .all(|i| i.accepted.is_none()));
        net.accepted[0].kind = AcceptKind::Curve;

        // An edit elsewhere on the track (a point removed, a platform lengthened) moved the accepted
        // curve's bend 40 m: it is still the track's bend nearest to where it was accepted (B053).
        net.accepted[0].x += 40.0;
        let after = tight(&build(&net, None));
        let kept = after.iter().find(|i| i.at == Some(at)).unwrap();
        assert_eq!(
            kept.accepted.as_deref(),
            Some("Existing curve at the river bridge")
        );
        assert_eq!(after.iter().filter(|i| i.accepted.is_some()).count(), 1);
        // Accepted where no bend is near any more: nothing is accepted.
        net.accepted[0].x += 1000.0;
        assert!(tight(&build(&net, None))
            .iter()
            .all(|i| i.accepted.is_none()));
    }

    #[test]
    fn many_gentle_curves_of_a_track_are_one_warning_at_the_tightest() {
        // Syria test: about 450 such warnings along existing lines hid the real problems.
        let curve = |track: u32, r: f64, x: f64| {
            Issue::warning(
                msg!(
                    "rail.alignment.radius_below_recommended",
                    radius = fmt_m(r),
                    recommended = fmt_m(2000.0),
                    speed = "120 km/h"
                ),
                Some(P2::new(x, 0.0)),
                track,
            )
        };
        let mut issues = vec![
            curve(1, 1800.0, 0.0),
            curve(1, 1200.0, 1.0),
            curve(1, 900.0, 2.0),
            curve(1, 1500.0, 3.0),
            curve(2, 900.0, 4.0),
            Issue::error(msg!("rail.track.open_end"), None, 1),
        ];
        group_gentle_curves(&mut issues);
        let keys: Vec<(&str, Option<u32>)> = issues
            .iter()
            .map(|i| (i.msg.key.as_str(), i.ref_id))
            .collect();
        assert_eq!(
            keys,
            [
                ("rail.alignment.radius_below_recommended", Some(2)),
                ("rail.track.open_end", Some(1)),
                ("rail.alignment.radius_below_recommended_many", Some(1)),
            ]
        );
        let many = &issues[2];
        assert_eq!(many.at, Some(P2::new(2.0, 0.0)));
        assert!(many.text.starts_with("4 curves"), "{}", many.text);
        assert!(many.text.contains("900 m"), "{}", many.text);
    }

    #[test]
    fn control_points_on_top_of_each_other_are_a_warning() {
        // Syria test, Homs–Hama: clicks while the map moved left points piled on one spot.
        use crate::model::Pi;
        let pi = |x: f64, y: f64| Pi {
            x,
            y,
            radius_m: None,
            transition_m: None,
            level: None,
        };
        let stacked = |points: Vec<Pi>| {
            let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
            let mut t = straight(1, (0.0, 0.0), (4000.0, 0.0), None);
            t.points = points;
            net.tracks.push(t);
            build(&net, None)
                .issues
                .into_iter()
                .find(|i| i.msg.key == "rail.track.stacked_points")
        };
        let i = stacked(vec![
            pi(1000.0, 300.0),
            pi(1000.1, 300.0),
            pi(1000.0, 300.2),
            pi(2500.0, 300.0),
        ])
        .expect("a warning");
        assert_eq!(i.ref_id, Some(1));
        assert!(i.text.starts_with("2 control points"), "{}", i.text);
        assert!(stacked(vec![pi(1000.0, 300.0), pi(2500.0, 300.0)]).is_none());
    }

    #[test]
    fn a_turnout_on_a_gentle_curve_is_a_warning_and_on_a_tight_one_an_error() {
        // Syria N1: a main line fitted as one long curve has no straight part for its turnout.
        use crate::model::Pi;
        let mode = RailMode::RegionalRail;
        let limit = defaults().mode(mode).switch_min_main_radius_m;
        let issue = |radius: f64| {
            let mut net = Network::new(mode, [7.0, 50.9]);
            let mut t = straight(1, (0.0, 0.0), (4000.0, 0.0), None);
            t.points = vec![Pi {
                x: 2000.0,
                y: 400.0,
                radius_m: Some(radius),
                transition_m: None,
                level: None,
            }];
            net.tracks.push(t);
            // The middle of the curve, where the track bends most.
            let dz = build(&net, None);
            let g = dz.track(1).unwrap();
            let bent: Vec<f64> = g
                .centre
                .iter()
                .filter(|q| q.k.abs() > 1e-7)
                .map(|q| q.s)
                .collect();
            assert!(!bent.is_empty());
            net.switches.push(crate::model::Switch {
                id: 2,
                kind: SwitchKind::Turnout,
                track: 1,
                s: (bent[0] + bent[bent.len() - 1]) / 2.0,
                element: defaults().mode(mode).default_turnout.clone(),
                side: 1,
                direction: 1,
                flip: false,
                pin: None,
            });
            build(&net, None)
                .issues
                .into_iter()
                .find(|i| i.ref_id == Some(2) && i.msg.key.starts_with("rail.switch.on_"))
        };
        let gentle = issue(limit * 2.0).expect("a curved turnout is reported");
        assert_eq!(gentle.msg.key, "rail.switch.on_gentle_curve");
        assert_eq!(gentle.severity, Severity::Warning);
        let tight = issue(limit * 0.7).expect("a turnout on a tight curve is reported");
        assert_eq!(tight.msg.key, "rail.switch.on_curve");
        assert_eq!(tight.severity, Severity::Error);
    }

    #[test]
    fn a_pinned_switch_stays_put_when_its_tracks_curves_change() {
        // Syria test, 23 Dec 2026: a mode change gave a long line other curves, and every switch on it moved
        // along it by the difference in length before it.
        use crate::model::{Pi, SwitchPin};
        let pi = |x: f64, y: f64| Pi {
            x,
            y,
            radius_m: None,
            transition_m: None,
            level: None,
        };
        let mut net = Network::new(RailMode::LongDistanceRail, [38.0, 35.0]);
        let mut t = straight(1, (0.0, 0.0), (20000.0, 3000.0), None);
        t.points = vec![pi(4000.0, 1500.0), pi(8000.0, 0.0), pi(12000.0, 2000.0)];
        net.tracks.push(t);
        net.switches.push(crate::model::Switch {
            id: 2,
            kind: SwitchKind::Turnout,
            track: 1,
            s: 18000.0,
            element: defaults()
                .mode(RailMode::LongDistanceRail)
                .default_turnout
                .clone(),
            side: 1,
            direction: 1,
            flip: false,
            pin: None,
        });
        // Where the switch starts on the map.
        let toe = |n: &Network| {
            let dz = build(n, None);
            let g = dz.switches.iter().find(|w| w.id == 2).expect("built");
            at_s(&dz.track(1).unwrap().centre, g.s0).p
        };
        let was = toe(&net);
        let reshaped = |n: &Network| {
            let mut n = n.clone();
            n.tracks[0].mode = Some(RailMode::Tram);
            n
        };
        // Unpinned, it moves with the new length of the curves before it.
        let drift = toe(&reshaped(&net)).dist(was);
        assert!(
            drift > 5.0,
            "the test's curves should move an unpinned switch: {drift}"
        );
        // Pinned, it stays where it was, and the build says where it is now.
        net.switches[0].pin = Some(SwitchPin {
            x: was.x,
            y: was.y,
            s: 18000.0,
        });
        let now = reshaped(&net);
        assert!(toe(&now).dist(was) < 0.5);
        let dz = build(&now, None);
        let w = &dz.network.switches[0];
        assert!((w.s - 18000.0).abs() > 5.0);
        assert_eq!(w.pin.map(|p| p.s), Some(w.s));
        // A switch moved since its pin was taken goes by its chainage: the pin is stale.
        let mut moved = now.clone();
        moved.switches[0].s = 17000.0;
        let dz = build(&moved, None);
        assert_eq!(dz.network.switches[0].s, 17000.0);
        // A pin far off the track (the track drawn anew elsewhere) does not pull the switch either.
        let mut far = now.clone();
        far.switches[0].pin = Some(SwitchPin {
            x: was.x,
            y: was.y + 500.0,
            s: 18000.0,
        });
        assert_eq!(build(&far, None).network.switches[0].s, 18000.0);
        // Nor does a pin beyond the end of a track shortened since: the switch keeps its chainage.
        let mut short = now.clone();
        let along = P2::new(8000.0, 1000.0).unit();
        let end = was.sub(along.mul(10.0));
        short.tracks[0].end = Some(Anchor::Free {
            x: end.x,
            y: end.y,
            level: None,
        });
        let dz = build(&short, None);
        assert_eq!(pinned_s(&short.switches[0], dz.track(1).unwrap()), None);
        // Short of the end, the same pin holds.
        assert!(pinned_s(&now.switches[0], build(&now, None).track(1).unwrap()).is_some());
        // Only the stretch of line within reach of the saved chainage is searched: a pin saved with a chainage
        // far from where its point lies on the line is not followed there.
        let mut elsewhere = now.clone();
        elsewhere.switches[0].s = 5000.0;
        elsewhere.switches[0].pin = Some(SwitchPin {
            x: was.x,
            y: was.y,
            s: 5000.0,
        });
        assert_eq!(build(&elsewhere, None).network.switches[0].s, 5000.0);
    }

    #[test]
    fn a_turnout_without_a_diverging_track_is_a_warning() {
        // Syria test: turnout 12 on track 9 was placed and flipped, but its branch was never drawn,
        // and no check said so.
        let mode = RailMode::RegionalRail;
        let mut net = Network::new(mode, [7.0, 50.9]);
        net.tracks
            .push(straight(1, (0.0, 0.0), (4000.0, 0.0), None));
        net.switches.push(crate::model::Switch {
            id: 2,
            kind: SwitchKind::Turnout,
            track: 1,
            s: 1000.0,
            element: defaults().mode(mode).default_turnout.clone(),
            side: 1,
            direction: 1,
            flip: false,
            pin: None,
        });
        let branch_free = |net: &Network, draft: Option<u32>| {
            build(net, draft)
                .issues
                .into_iter()
                .filter(|i| i.msg.key == "rail.switch.branch_free")
                .collect::<Vec<_>>()
        };
        let found = branch_free(&net, None);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].ref_id, Some(2));
        assert_eq!(found[0].severity, Severity::Warning);
        // A crossover has no diverging track of its own.
        let mut crossover = net.clone();
        crossover.switches[0].kind = SwitchKind::Crossover;
        assert!(branch_free(&crossover, None).is_empty());
        // Its branch drawn, or being drawn: no warning.
        let mut branch = straight(3, (0.0, 0.0), (1200.0, 300.0), None);
        branch.start = Anchor::Switch { switch: 2, leg: 0 };
        net.tracks.push(branch);
        assert!(branch_free(&net, None).is_empty());
        assert!(branch_free(&net, Some(3)).is_empty());
    }

    #[test]
    fn a_crossover_on_a_gentle_curve_is_fine_and_on_a_tight_one_a_warning() {
        // Damascus airport: a station's double track with a slight curve had no straight part long
        // enough for a crossover.
        use crate::model::Pi;
        for mode in [RailMode::Tram, RailMode::RegionalRail] {
            let limit = defaults().mode(mode).switch_min_main_radius_m;
            let issues = |radius: f64| {
                let mut net = Network::new(mode, [7.0, 50.9]);
                let mut t = straight(1, (0.0, 0.0), (4000.0, 0.0), None);
                t.tracks = 2;
                t.points = vec![Pi {
                    x: 2000.0,
                    y: radius / 4.0,
                    radius_m: Some(radius),
                    transition_m: None,
                    level: None,
                }];
                net.tracks.push(t);
                let g = build(&net, None).track(1).cloned().unwrap();
                let bent: Vec<f64> = g
                    .centre
                    .iter()
                    .filter(|q| q.k.abs() > 1e-7)
                    .map(|q| q.s)
                    .collect();
                assert!(!bent.is_empty());
                net.switches.push(crate::model::Switch {
                    id: 2,
                    kind: SwitchKind::Crossover,
                    track: 1,
                    s: (bent[0] + bent[bent.len() - 1]) / 2.0 - 20.0,
                    element: defaults().mode(mode).default_turnout.clone(),
                    side: 1,
                    direction: 1,
                    flip: false,
                    pin: None,
                });
                build(&net, None)
                    .issues
                    .into_iter()
                    .filter(|i| i.ref_id == Some(2))
                    .collect::<Vec<_>>()
            };
            let gentle = issues(limit * 2.0);
            assert!(
                !gentle.iter().any(|i| i.msg.key.contains("curve")),
                "{mode:?}: {gentle:?}"
            );
            let tight = issues(limit * 0.7);
            let on_curve = tight
                .iter()
                .find(|i| i.msg.key == "rail.switch.crossover_on_curve")
                .unwrap_or_else(|| panic!("{mode:?}: {tight:?}"));
            assert_eq!(on_curve.severity, Severity::Warning);
            assert!(
                !tight.iter().any(|i| i.msg.key == "rail.switch.on_curve"),
                "{mode:?}: {tight:?}"
            );
        }
    }

    #[test]
    fn default_crossovers_and_scissors_build_without_errors_for_every_mode() {
        for mode in RailMode::ALL {
            for kind in [SwitchKind::Crossover, SwitchKind::Scissors] {
                let mut net = Network::new(mode, [7.0, 50.9]);
                let mut t = straight(1, (0.0, 0.0), (1500.0, 0.0), None);
                t.tracks = 2;
                net.tracks.push(t);
                net.switches.push(crate::model::Switch {
                    id: 2,
                    kind,
                    track: 1,
                    s: 400.0,
                    element: defaults().mode(mode).default_turnout.clone(),
                    side: 1,
                    direction: 1,
                    flip: false,
                    pin: None,
                });
                let dz = build(&net, None);
                let errors: Vec<_> = dz
                    .issues
                    .iter()
                    .filter(|i| i.ref_id == Some(2) && i.severity == Severity::Error)
                    .map(|i| i.text.clone())
                    .collect();
                assert!(errors.is_empty(), "{mode:?} {kind:?}: {errors:?}");
                assert!(
                    dz.switches.iter().any(|s| s.id == 2 && s.fits),
                    "{mode:?} {kind:?}"
                );
            }
        }
    }

    #[test]
    fn no_generated_signal_holds_a_tram_on_its_scissors_crossover() {
        // Damascus, signal g27: on the short piece of track between the two halves of a tram
        // scissors, a tram held at the signal stood on the half behind it, which the next train's
        // route needed, and both waited for ever.
        let mode = RailMode::Tram;
        let mut net = Network::new(mode, [7.0, 50.9]);
        let mut t = straight(1, (0.0, 0.0), (1500.0, 0.0), None);
        t.tracks = 2;
        net.tracks.push(t);
        net.switches.push(crate::model::Switch {
            id: 2,
            kind: SwitchKind::Scissors,
            track: 1,
            s: 400.0,
            element: defaults().mode(mode).default_turnout.clone(),
            side: 1,
            direction: 1,
            flip: false,
            pin: None,
        });
        let t = crate::topology::topology(&build(&net, None));
        let sw = t.switches.iter().find(|s| s.id == 2).unwrap();
        let inner: Vec<&str> = t
            .sections
            .iter()
            .filter(|s| {
                sw.nodes.contains(&s.from) && sw.nodes.contains(&s.to) && !sw.legs.contains(&s.id)
            })
            .map(|s| s.id.as_str())
            .collect();
        assert!(!inner.is_empty(), "{:?}", sw.nodes);
        let on: Vec<_> = t
            .signals
            .iter()
            .filter(|g| inner.contains(&g.section.as_str()))
            .collect();
        assert!(on.is_empty(), "{on:?}");
        // The scissors is still protected from both sides of both tracks.
        assert!(t.signals.len() >= 4, "{:?}", t.signals);
    }

    #[test]
    fn a_tram_scissors_too_tight_for_its_diamond_is_two_mirrored_crossovers_of_its_own_turnout() {
        let mode = RailMode::Tram;
        let mut net = Network::new(mode, [7.0, 50.9]);
        let mut t = straight(1, (0.0, 0.0), (1500.0, 0.0), None);
        t.tracks = 2;
        net.tracks.push(t);
        let element = defaults().mode(mode).default_turnout.clone();
        net.switches.push(crate::model::Switch {
            id: 2,
            kind: SwitchKind::Scissors,
            track: 1,
            s: 400.0,
            element: element.clone(),
            side: 1,
            direction: 1,
            flip: false,
            pin: None,
        });
        let dz = build(&net, None);
        let sw = dz.switches.iter().find(|s| s.id == 2).unwrap();
        assert!(sw.fits);
        assert_eq!(sw.element, element, "built with the project's own turnout");
        assert!(sw.diamonds.is_empty(), "no diamond between the tracks");
        assert_eq!(sw.paths.len(), 2);
        // Four separate blade tips: two on each track, none shared by the two crossovers.
        assert_eq!(sw.toes.len(), 4);
        for i in 0..4 {
            for j in i + 1..4 {
                assert!(sw.toes[i].dist(sw.toes[j]) > 1.0, "{:?}", sw.toes);
            }
        }
        // The two crossovers lean opposite ways: trains cross from either track in either direction.
        let lean = |k: usize| {
            let p = &sw.paths[k];
            let (a, b) = (p[0].p, p[p.len() - 1].p);
            ((b.y - a.y) * (b.x - a.x)).signum()
        };
        assert_ne!(lean(0), lean(1));
        assert!(!dz
            .issues
            .iter()
            .any(|i| i.ref_id == Some(2) && i.text.contains("built with")));
    }

    #[test]
    fn a_tram_scissors_with_no_room_ahead_before_a_curve_is_built_towards_the_other_side() {
        let mut net = Network::new(RailMode::Tram, [7.0, 50.9]);
        let mut t = straight(1, (-600.0, 0.0), (300.0, 600.0), None);
        t.tracks = 2;
        t.points = vec![crate::model::Pi {
            x: 300.0,
            y: 0.0,
            radius_m: Some(100.0),
            transition_m: None,
            level: None,
        }];
        net.tracks.push(t);
        let dz0 = build(&net, None);
        let curve_s = dz0
            .track(1)
            .unwrap()
            .centre
            .iter()
            .find(|q| q.k.abs() > 1e-6)
            .map(|q| q.s)
            .unwrap();
        // One crossover (about 27 m) fits before the curve; two in a row (about 56 m) do not.
        net.switches.push(crate::model::Switch {
            id: 2,
            kind: SwitchKind::Scissors,
            track: 1,
            s: curve_s - 35.0,
            element: defaults().mode(RailMode::Tram).default_turnout.clone(),
            side: 1,
            direction: 1,
            flip: false,
            pin: None,
        });
        let dz = build(&net, None);
        let sw = dz.switches.iter().find(|s| s.id == 2).unwrap();
        assert!(sw.diamonds.is_empty(), "two crossovers in a row");
        assert!(
            sw.s1 <= curve_s,
            "{} .. {} runs into the curve at {curve_s}",
            sw.s0,
            sw.s1
        );
        let errors: Vec<_> = dz
            .issues
            .iter()
            .filter(|i| i.ref_id == Some(2) && i.severity == Severity::Error)
            .map(|i| i.text.clone())
            .collect();
        assert!(errors.is_empty(), "{errors:?}");
    }

    #[test]
    fn a_crossover_running_into_a_curve_ends_on_both_tracks() {
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        let mut t = straight(1, (-600.0, 0.0), (300.0, 600.0), None);
        t.tracks = 2;
        t.points = vec![crate::model::Pi {
            x: 300.0,
            y: 0.0,
            radius_m: Some(300.0),
            transition_m: None,
            level: None,
        }];
        net.tracks.push(t);
        let dz0 = build(&net, None);
        let g = dz0.track(1).unwrap();
        // The curve (with its transition) starts where the curvature first leaves zero.
        let curve_s = g
            .centre
            .iter()
            .find(|q| q.k.abs() > 1e-6)
            .map(|q| q.s)
            .unwrap();
        let element = defaults()
            .mode(RailMode::RegionalRail)
            .default_turnout
            .clone();
        net.switches.push(crate::model::Switch {
            id: 2,
            kind: SwitchKind::Crossover,
            track: 1,
            s: curve_s - 30.0,
            element,
            side: 1,
            direction: 1,
            flip: false,
            pin: None,
        });
        let dz = build(&net, None);
        let g = dz.track(1).unwrap();
        let sw = dz
            .switches
            .iter()
            .find(|s| s.id == 2)
            .expect("crossover built");
        assert!(
            sw.s1 > curve_s + 10.0,
            "the crossover reaches into the curve"
        );
        let off_track = |p: crate::geom::P2| {
            g.lines
                .iter()
                .map(|l| {
                    l.windows(2)
                        .map(|w| {
                            let (a, b) = (w[0].p, w[1].p);
                            let ab = b.sub(a);
                            let t = (p.sub(a).dot(ab) / ab.dot(ab).max(1e-12)).clamp(0.0, 1.0);
                            a.add(ab.mul(t)).dist(p)
                        })
                        .fold(f64::INFINITY, f64::min)
                })
                .fold(f64::INFINITY, f64::min)
        };
        let path = &sw.paths[0];
        for end in [path.first().unwrap().p, path.last().unwrap().p] {
            assert!(
                off_track(end) < 0.15,
                "crossover end {:?} is {:.2} m off the tracks",
                end,
                off_track(end)
            );
        }
    }

    #[test]
    fn main_line_modes_share_track_through_switches_stations_and_joints() {
        // Syria: intercity, regional and commuter trains run on one network. A regional track
        // continuing an intercity one, and a commuter branch off an intercity turnout, are one
        // railway system: no warning and no changeover point needed.
        use crate::model::Switch;
        let joins = |dz: &Design| {
            dz.issues
                .iter()
                .filter(|i| i.msg.key.starts_with("rail.track.joins_other"))
                .map(|i| i.msg.key.clone())
                .collect::<Vec<_>>()
        };
        let mut net = Network::new(RailMode::LongDistanceRail, [36.3, 33.5]);
        net.tracks
            .push(straight(1, (-2000.0, 0.0), (0.0, 0.0), None));
        net.tracks.push(straight(
            2,
            (0.0, 0.0),
            (2000.0, 0.0),
            Some(RailMode::RegionalRail),
        ));
        net.switches.push(Switch {
            id: 3,
            kind: SwitchKind::Turnout,
            track: 1,
            s: 1000.0,
            element: defaults()
                .mode(RailMode::LongDistanceRail)
                .default_turnout
                .clone(),
            side: 1,
            direction: 1,
            flip: false,
            pin: None,
        });
        let mut branch = straight(
            4,
            (0.0, 0.0),
            (-200.0, 2000.0),
            Some(RailMode::CommuterRail),
        );
        branch.start = Anchor::Switch { switch: 3, leg: 0 };
        net.tracks.push(branch);
        let dz = build(&net, None);
        assert!(joins(&dz).is_empty(), "{:?}", joins(&dz));
        // They are still told apart, so a changeover point placed there has something to mark.
        assert_eq!(system_joins(&dz, None).len(), 2);
        // A different gauge is still an error.
        let mut narrow = net.clone();
        let mut p = defaults().mode(RailMode::LongDistanceRail).clone();
        p.gauge_mm = 1000.0;
        narrow.params = Some(p);
        let dz = build(&narrow, None);
        assert_eq!(
            joins(&dz),
            [
                "rail.track.joins_other_gauge",
                "rail.track.joins_other_gauge"
            ]
        );
        // A metro branch off the intercity turnout is another system: a warning, as before.
        net.tracks[2].mode = Some(RailMode::Metro);
        let dz = build(&net, None);
        assert_eq!(joins(&dz), ["rail.track.joins_other_system_switch"]);
    }

    #[test]
    fn rail_modes_share_track_within_their_system_only() {
        use RailMode::*;
        let main = [CommuterRail, RegionalRail, LongDistanceRail, HighSpeedRail];
        for a in main {
            for b in main {
                assert!(a.shares_track_with(b), "{a:?} {b:?}");
            }
            for b in [Tram, LightRail, Metro] {
                assert!(
                    !a.shares_track_with(b) && !b.shares_track_with(a),
                    "{a:?} {b:?}"
                );
            }
        }
        assert!(Tram.shares_track_with(LightRail));
        assert!(!Tram.shares_track_with(Metro) && !LightRail.shares_track_with(Metro));
    }

    #[test]
    fn a_marked_changeover_turns_a_join_of_two_systems_into_information() {
        use crate::model::Changeover;
        let key = |dz: &Design, k: &str| {
            dz.issues
                .iter()
                .filter(|i| i.msg.key == k)
                .map(|i| i.severity)
                .collect::<Vec<_>>()
        };
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        net.tracks
            .push(straight(1, (-400.0, 0.0), (0.0, 0.0), None));
        net.tracks
            .push(straight(2, (0.0, 0.0), (400.0, 0.0), Some(RailMode::Tram)));
        // Free ends of two systems that meet: a warning, on one of the two tracks.
        let dz = build(&net, None);
        assert_eq!(
            key(&dz, "rail.track.joins_other_system_track"),
            [Severity::Warning]
        );
        let j = system_joins(&dz, None);
        assert_eq!(j.len(), 1);
        assert_eq!(
            (j[0].track, j[0].mode, j[0].other, j[0].what),
            (2, RailMode::Tram, RailMode::RegionalRail, JoinWhat::Track)
        );
        // Marked as a changeover point: information instead.
        net.changeovers.push(Changeover {
            id: 3,
            name: "Tram-train link".into(),
            x: 8.0,
            y: 2.0,
            modes: vec![RailMode::Tram, RailMode::RegionalRail],
            vehicles: vec![],
        });
        assert_eq!(net.next_id(), 4);
        let dz = build(&net, None);
        assert!(key(&dz, "rail.track.joins_other_system_track").is_empty());
        assert_eq!(
            key(&dz, "rail.track.joins_other_system_marked"),
            [Severity::Info]
        );
        assert!(key(&dz, "rail.changeover.no_join").is_empty());
        let mut both = vec![RailMode::Tram, RailMode::RegionalRail];
        both.sort();
        assert_eq!(changeover_modes(&dz, &net.changeovers[0], None), both);
        // The view lists it with the systems that join there.
        let v = crate::view::view(&dz);
        assert_eq!(v["changeovers"][0]["id"], 3);
        assert_eq!(v["changeovers"][0]["joins"].as_array().unwrap().len(), 2);
        // A different gauge stays an error, marked or not.
        let mut narrow = net.clone();
        let mut p = defaults().mode(RailMode::RegionalRail).clone();
        p.gauge_mm = 1000.0;
        narrow.params = Some(p);
        let dz = build(&narrow, None);
        assert_eq!(key(&dz, "rail.track.joins_other_gauge"), [Severity::Error]);
        assert!(key(&dz, "rail.track.joins_other_system_marked").is_empty());
        // A changeover point away from any join does nothing, and says so.
        net.changeovers[0].x = 200.0;
        net.changeovers[0].y = 100.0;
        let dz = build(&net, None);
        assert_eq!(
            key(&dz, "rail.track.joins_other_system_track"),
            [Severity::Warning]
        );
        assert_eq!(key(&dz, "rail.changeover.no_join"), [Severity::Warning]);
        // It round-trips through the saved document, and is left out when there is none.
        let back: Network = serde_json::from_value(serde_json::to_value(&net).unwrap()).unwrap();
        assert_eq!(back.changeovers, net.changeovers);
        net.changeovers.clear();
        assert!(serde_json::to_value(&net)
            .unwrap()
            .get("changeovers")
            .is_none());
    }

    #[test]
    fn a_track_joining_a_station_of_another_system_at_a_changeover_is_information() {
        use crate::model::{Changeover, Station};
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        net.stations.push(Station {
            id: 1,
            name: "Hub".into(),
            x: 0.0,
            y: 0.0,
            rotation_deg: 0.0,
            level: Level::Street,
            side_platforms: 2,
            island_platforms: 0,
            platform_length_m: 120.0,
            mode: None,
            curve_radius_m: None,
            ends: Default::default(),
        });
        let mut t = straight(2, (0.0, 0.0), (500.0, 0.0), Some(RailMode::Tram));
        t.start = Anchor::Station {
            station: 1,
            end: 1,
            tracks: vec![0],
        };
        net.tracks.push(t);
        let dz = build(&net, None);
        let j = system_joins(&dz, None);
        assert_eq!(j.len(), 1);
        assert_eq!(j[0].what, JoinWhat::Station);
        assert!(dz
            .issues
            .iter()
            .any(|i| i.msg.key == "rail.track.joins_other_system_station"
                && i.severity == Severity::Warning));
        net.changeovers.push(Changeover {
            id: 3,
            name: String::new(),
            x: j[0].at.x,
            y: j[0].at.y,
            modes: vec![],
            vehicles: vec!["some-tram-train".into()],
        });
        let dz = build(&net, None);
        assert!(!dz
            .issues
            .iter()
            .any(|i| i.msg.key == "rail.track.joins_other_system_station"));
        assert!(dz
            .issues
            .iter()
            .any(|i| i.msg.key == "rail.track.joins_other_system_marked"
                && i.severity == Severity::Info
                && i.ref_id == Some(2)));
    }

    #[test]
    fn two_systems_cross_on_one_shared_diamond() {
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        net.tracks
            .push(straight(1, (-400.0, 0.0), (400.0, 0.0), None));
        net.tracks.push(straight(
            2,
            (0.0, -300.0),
            (0.0, 300.0),
            Some(RailMode::Tram),
        ));
        let dz = build(&net, None);
        assert_eq!(dz.track_mode(1), RailMode::RegionalRail);
        assert_eq!(dz.track_mode(2), RailMode::Tram);
        // Each track keeps its own design values.
        assert_eq!(
            dz.track_params(2).label,
            defaults().mode(RailMode::Tram).label
        );
        assert_eq!(dz.crossings.len(), 1, "{:?}", dz.crossings);
        let c = &dz.crossings[0];
        assert_eq!(c.kind, CrossingKind::Diamond);
        assert_eq!(c.modes, [RailMode::RegionalRail, RailMode::Tram]);
        assert_eq!(c.id, "x1-2-0");
        assert!(dz
            .issues
            .iter()
            .any(|i| i.text.contains("Only one train at a time")));
        assert!(!dz.issues.iter().any(|i| i.severity == Severity::Error));
    }

    #[test]
    fn a_track_in_an_open_cutting_passes_under_a_street_level_track() {
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        net.tracks
            .push(straight(1, (-400.0, 0.0), (400.0, 0.0), None));
        let mut cut = straight(2, (0.0, -300.0), (0.0, 300.0), None);
        cut.level = Level::Cutting;
        net.tracks.push(cut);
        let dz = build(&net, None);
        assert_eq!(dz.crossings.len(), 1, "{:?}", dz.crossings);
        assert_eq!(dz.crossings[0].kind, CrossingKind::GradeSeparated);
        let g = dz.track(2).unwrap();
        assert_eq!(g.level_at(g.length / 2.0), Some(Level::Cutting));
        // Open, below the street, between a tunnel and the street.
        assert!(!Level::Cutting.underground() && Level::Cutting.below_street());
        let p = dz.track_params(2);
        assert!(
            Level::Underground.height_m(p) < Level::Cutting.height_m(p)
                && Level::Cutting.height_m(p) < 0.0
        );
        // The map draws the trench and its walls on the cutting's own level.
        let v = crate::view::view(&dz);
        let z = Level::Cutting.order();
        let has = |layer: &str, kind: &str| {
            v["layers"][layer]["features"]
                .as_array()
                .unwrap()
                .iter()
                .any(|f| {
                    f["properties"]["kind"] == kind
                        && f["properties"]["z"] == z
                        && f["properties"]["ref"] == 2
                })
        };
        assert!(has("structures", "cutting"));
        assert!(has("edges", "cutting_edge"));
        assert!(
            !dz.issues.iter().any(|i| i.severity == Severity::Error),
            "{:?}",
            dz.issues
        );
    }

    /// A high-speed main track with a 1:26.5 turnout and a track from its leg through `via`.
    fn branch_off_a_high_speed_track(via: (f64, f64), to_x: f64) -> Design {
        let mut net = Network::new(RailMode::HighSpeedRail, [7.0, 50.9]);
        net.tracks
            .push(straight(1, (0.0, 0.0), (3000.0, 0.0), None));
        net.switches.push(crate::model::Switch {
            id: 2,
            kind: SwitchKind::Turnout,
            track: 1,
            s: 1000.0,
            element: "db-ew-2500-1-26.5-fb".into(),
            side: -1,
            direction: 1,
            flip: false,
            pin: None,
        });
        let mut b = straight(3, (0.0, 0.0), (to_x, via.1), None);
        b.start = Anchor::Switch { switch: 2, leg: 0 };
        b.points = vec![crate::model::Pi {
            x: via.0,
            y: via.1,
            radius_m: None,
            transition_m: None,
            level: None,
        }];
        net.tracks.push(b);
        build(&net, None)
    }

    fn clearance_errors(dz: &Design) -> Vec<String> {
        dz.issues
            .iter()
            .filter(|i| i.severity == Severity::Error && i.text.contains("clearance marker"))
            .map(|i| i.text.clone())
            .collect()
    }

    #[test]
    fn a_loop_off_a_flat_high_speed_turnout_is_not_too_close_while_it_moves_away() {
        // Damascus–Aleppo test: the leg ends 1.8 m from the main track and the loop reaches the
        // 3.5 m clearance some 45 m further on, beyond the fixed allowance after a switch.
        let dz = branch_off_a_high_speed_track((1232.0, -7.0), 2500.0);
        assert!(
            clearance_errors(&dz).is_empty(),
            "{:?}",
            clearance_errors(&dz)
        );
    }

    #[test]
    fn a_track_off_a_flat_turnout_that_stays_near_the_main_track_is_too_close() {
        let dz = branch_off_a_high_speed_track((1500.0, -3.2), 2500.0);
        assert!(!clearance_errors(&dz).is_empty(), "{:?}", dz.issues);
    }

    #[test]
    fn a_flat_crossing_with_a_high_speed_line_is_an_error() {
        let mut net = Network::new(RailMode::HighSpeedRail, [7.0, 50.9]);
        net.tracks
            .push(straight(1, (-2000.0, 0.0), (2000.0, 0.0), None));
        net.tracks.push(straight(
            2,
            (0.0, -300.0),
            (0.0, 300.0),
            Some(RailMode::Tram),
        ));
        let dz = build(&net, None);
        assert!(dz
            .issues
            .iter()
            .any(|i| i.severity == Severity::Error && i.text.contains("high-speed")));
    }

    #[test]
    fn a_too_flat_diamond_names_both_tracks() {
        // A branch crossing its own line's other track at about 3°: the error names both, by name
        // or as "track 2" (Syria test).
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        let mut main = straight(1, (-2000.0, 0.0), (2000.0, 0.0), None);
        main.name = "Main line".into();
        net.tracks.push(main);
        net.tracks
            .push(straight(2, (-1000.0, -50.0), (1000.0, 50.0), None));
        let dz = build(&net, None);
        let flat = dz
            .issues
            .iter()
            .find(|i| i.msg.key == "rail.crossing.diamond_too_flat")
            .unwrap_or_else(|| panic!("{:?}", dz.issues));
        assert_eq!(flat.severity, Severity::Error);
        assert!(
            flat.text.contains("between Main line and track 2"),
            "{}",
            flat.text
        );
    }

    #[test]
    fn a_track_joining_another_systems_station_is_flagged() {
        let mut net = Network::new(RailMode::Metro, [7.0, 50.9]);
        net.stations.push(Station {
            id: 1,
            name: "Riverside".into(),
            x: 0.0,
            y: 0.0,
            rotation_deg: 0.0,
            level: Level::Street,
            side_platforms: 0,
            island_platforms: 1,
            platform_length_m: 120.0,
            mode: None,
            curve_radius_m: None,
            ends: Default::default(),
        });
        let mut t = straight(2, (0.0, 0.0), (600.0, 0.0), Some(RailMode::Tram));
        t.start = Anchor::Station {
            station: 1,
            end: 1,
            tracks: vec![0],
        };
        net.tracks.push(t);
        let dz = build(&net, None);
        assert!(dz
            .issues
            .iter()
            .any(|i| i.text.contains("separate railway systems")));
    }

    #[test]
    fn a_platform_on_straight_station_track_is_not_flagged_as_curved() {
        let mut net = Network::new(RailMode::Tram, [7.0, 50.9]);
        net.stations.push(Station {
            id: 1,
            name: "S1".into(),
            x: 0.0,
            y: 0.0,
            rotation_deg: 30.0,
            level: Level::Street,
            side_platforms: 2,
            island_platforms: 0,
            platform_length_m: 45.0,
            mode: None,
            curve_radius_m: None,
            ends: Default::default(),
        });
        let d = build(&net, None);
        assert!(d.stations[0].platform_radius_m().is_infinite());
        assert!(d.params_for(RailMode::Tram).platform_min_radius_m > 0.0);
        assert!(!d
            .issues
            .iter()
            .any(|i| i.msg.key == "rail.station.platform_curved"));
        // Curved tighter than the platform minimum: warned, with the real radius.
        net.stations[0].curve_radius_m = Some(100.0);
        let d = build(&net, None);
        assert!(
            d.stations[0].platform_radius_m() < d.params_for(RailMode::Tram).platform_min_radius_m
        );
        assert!(d
            .issues
            .iter()
            .any(|i| i.msg.key == "rail.station.platform_curved"));
        // Gently curved: no warning.
        net.stations[0].curve_radius_m = Some(-2000.0);
        let d = build(&net, None);
        assert!(!d
            .issues
            .iter()
            .any(|i| i.msg.key == "rail.station.platform_curved"));
    }

    #[test]
    fn a_short_track_between_curved_stations_still_fits() {
        use crate::alignment::VertexKind;
        let mut net = Network::new(RailMode::Metro, [36.3, 33.5]);
        for (id, x) in [(1u32, 0.0), (2, 260.0)] {
            net.stations.push(Station {
                id,
                name: format!("S{id}"),
                x,
                y: 0.0,
                rotation_deg: 0.0,
                level: Level::Street,
                side_platforms: 2,
                island_platforms: 0,
                platform_length_m: 120.0,
                mode: None,
                curve_radius_m: Some(400.0),
                ends: Default::default(),
            });
        }
        let at = |station: u32, end: u8| Anchor::Station {
            station,
            end,
            tracks: vec![0, 1],
        };
        let t: crate::model::Track = serde_json::from_value(serde_json::json!({
            "id": 10, "start": at(1, 1), "end": at(2, 0), "tracks": 2, "level": Level::Street,
        }))
        .unwrap();
        let (lead0, lead1) = (t.lead_start_m, t.lead_end_m);
        net.tracks.push(t);
        let d = build(&net, None);
        assert!(!d
            .issues
            .iter()
            .any(|i| i.msg.key == "rail.alignment.turn_too_sharp"));
        let g = d.track(10).unwrap();
        // Both easings are there, as curves the speed profile sees, and the leads keep their length
        // from the stations.
        assert_eq!(g.curves.first().unwrap().kind, VertexKind::Start);
        assert_eq!(g.curves.last().unwrap().kind, VertexKind::End);
        let lead_at = |k: VertexKind| g.kinds.iter().position(|x| *x == k).map(|i| g.vert_s[i]);
        if let Some(s) = lead_at(VertexKind::LeadStart) {
            assert!((s - lead0).abs() < 1.0, "lead start at {s}, wanted {lead0}");
        }
        if let Some(s) = lead_at(VertexKind::LeadEnd) {
            assert!(
                (g.length - s - lead1).abs() < 1.0,
                "lead end at {}, wanted {lead1}",
                g.length - s
            );
        }
    }

    #[test]
    fn attached_tracks_follow_a_reshaped_station() {
        for mode in [RailMode::Metro, RailMode::Tram] {
            let mut net = crate::sample::sample(mode, 36.3, 33.5);
            let before = build(&net, None);
            for st in net.stations.iter_mut() {
                st.curve_radius_m = Some(400.0);
                if st.island_platforms > 0 {
                    st.ends = [crate::model::StationEnd {
                        taper: true,
                        taper_length_m: None,
                    }; 2];
                }
            }
            let d = build(&net, None);
            for t in &net.tracks {
                let g = d.track(t.id).unwrap();
                for (a, q) in [
                    (Some(&t.start), g.centre.first()),
                    (t.end.as_ref(), g.centre.last()),
                ] {
                    let (Some(a @ Anchor::Station { .. }), Some(q)) = (a, q) else {
                        continue;
                    };
                    let r = resolve(a, &d.stations, &d.switches).unwrap();
                    assert!(
                        q.p.dist(r.p) < 0.05,
                        "track {} misses its station by {} m",
                        t.id,
                        q.p.dist(r.p)
                    );
                }
            }
            let keys = |d: &Design| {
                let mut v: Vec<String> = d.issues.iter().map(|i| i.msg.key.to_string()).collect();
                v.sort();
                v
            };
            println!("{mode:?} before {:?}\n after {:?}", keys(&before), keys(&d));
        }
    }

    #[test]
    fn a_line_track_eases_out_of_a_curved_station() {
        let mut net = crate::sample::sample(RailMode::Metro, 36.3, 33.5);
        let st = net.stations[0].id;
        net.stations[0].curve_radius_m = Some(500.0);
        let d = build(&net, None);
        let attached = |a: &Anchor| matches!(a, Anchor::Station { station, .. } if *station == st);
        let mut seen = 0;
        for t in net.tracks.iter().filter(|t| attached(&t.start)) {
            let g = d.track(t.id).unwrap();
            // It starts on the station's curve (about 1/500 m, the station track being a little off the
            // centre line) and eases off: the curvature never jumps, and the easing ends straight.
            let k0 = g.centre[0].k.abs();
            assert!(k0 > 1.0 / 520.0 && k0 < 1.0 / 480.0, "starts at k {k0}");
            for w in g.centre.windows(2) {
                let pi = std::f64::consts::PI;
                let dh = (w[1].h - w[0].h + pi).rem_euclid(2.0 * pi) - pi;
                assert!(dh.abs() < 0.02, "heading jumps by {dh} at {} m", w[0].s);
                assert!(
                    (w[1].k - w[0].k).abs() < 1e-3,
                    "curvature jumps at {} m",
                    w[0].s
                );
            }
            assert!(g.centre.iter().any(|q| q.s > 5.0 && q.k.abs() < 1e-9));
            seen += 1;
        }
        assert!(seen > 0);
        // A straight station's tracks start straight, as before.
        net.stations[0].curve_radius_m = None;
        let d = build(&net, None);
        for t in net.tracks.iter().filter(|t| attached(&t.start)) {
            assert_eq!(d.track(t.id).unwrap().centre[0].k, 0.0);
        }
    }

    #[test]
    fn a_line_track_keeps_a_curved_stations_curve_before_easing_out() {
        let mut net = crate::sample::sample(RailMode::Metro, 36.3, 33.5);
        let st = net.stations[0].id;
        net.stations[0].curve_radius_m = Some(500.0);
        let attached = |a: &Anchor| matches!(a, Anchor::Station { station, .. } if *station == st);
        let id = net.tracks.iter().find(|t| attached(&t.start)).unwrap().id;
        let plain = build(&net, None);
        let natural = plain.track(id).unwrap().curves.first().unwrap().transition;
        let t = net.tracks.iter_mut().find(|t| t.id == id).unwrap();
        t.lead_start_m = 80.0 + natural + 1.0;
        t.station_curve_start_m = Some(80.0);
        let d = build(&net, None);
        let g = d.track(id).unwrap();
        // The station's curvature for the first 80 m, then the transition down to straight, all smooth.
        let k0 = g.centre[0].k;
        for q in g.centre.iter().take_while(|q| q.s <= 80.0) {
            assert!((q.k - k0).abs() < 1e-9, "curvature {} at {} m", q.k, q.s);
        }
        let pi = std::f64::consts::PI;
        let eased = 80.0 + natural;
        for w in g.centre.windows(2).take_while(|w| w[1].s <= eased + 1e-6) {
            let dh = (w[1].h - w[0].h + pi).rem_euclid(2.0 * pi) - pi;
            assert!(dh.abs() < 0.02, "heading jumps by {dh} at {} m", w[0].s);
            assert!(
                (w[1].k - w[0].k).abs() < 1e-3,
                "curvature jumps at {} m",
                w[0].s
            );
        }
        let end = g.centre.iter().find(|q| q.s >= eased - 1e-6).unwrap();
        assert!(
            end.k.abs() < 1e-9,
            "curvature {} where the easing ends",
            end.k
        );
        // One curve from the station: the transition takes the rest of the lead but a metre, and the curve turns
        // by the arc and half the transition.
        let c = g.curves.first().unwrap();
        assert_eq!(c.kind, crate::alignment::VertexKind::Start);
        assert!((c.transition - natural).abs() < 1e-6);
        assert!((c.s1 - c.s0 - 80.0 - c.transition).abs() < 0.01);
        assert!((c.deflection - k0 * (80.0 + c.transition / 2.0)).abs() < 1e-6);
        let no_room = |d: &Design| {
            d.issues
                .iter()
                .any(|i| i.msg.key == "rail.alignment.no_room_to_ease")
        };
        assert!(!no_room(&d));
        // The curve's own transition, shorter than the one its radius needs (the planner's), or none: as given,
        // with nothing to say.
        for ls in [20.0, 0.0] {
            let t = net.tracks.iter_mut().find(|t| t.id == id).unwrap();
            t.lead_start_m = 80.0 + ls + 1.0;
            let d = build(&net, None);
            let c = d.track(id).unwrap().curves.first().unwrap().clone();
            assert!(
                (c.s1 - c.s0 - 80.0 - ls).abs() < 0.01,
                "{ls}: {} m",
                c.s1 - c.s0
            );
            assert!(!no_room(&d), "{ls}");
        }
    }

    #[test]
    fn a_lead_too_short_to_ease_out_of_a_curved_station_warns() {
        let mut net = crate::sample::sample(RailMode::Metro, 36.3, 33.5);
        let key = "rail.alignment.no_room_to_ease";
        let warned = |net: &Network| {
            build(net, None)
                .issues
                .iter()
                .filter(|i| i.msg.key == key)
                .count()
        };
        // Straight stations, or long leads out of curved ones: nothing to say.
        assert_eq!(warned(&net), 0);
        for s in net.stations.iter_mut() {
            s.curve_radius_m = Some(400.0);
        }
        assert_eq!(warned(&net), 0);
        // A metro curve of 400 m needs about 45 m to ease off; a 20 m lead at either end cuts it short.
        let t = net
            .tracks
            .iter_mut()
            .find(|t| matches!(t.start, Anchor::Station { .. }))
            .unwrap();
        t.lead_start_m = 20.0;
        assert_eq!(warned(&net), 1);
        let t = net
            .tracks
            .iter_mut()
            .find(|t| matches!(t.start, Anchor::Station { .. }))
            .unwrap();
        t.lead_end_m = 20.0;
        let d = build(&net, None);
        let found: Vec<_> = d.issues.iter().filter(|i| i.msg.key == key).collect();
        assert_eq!(found.len(), 2);
        assert!(found
            .iter()
            .all(|i| matches!(i.severity, Severity::Warning)));
        assert!(
            found[0].text.contains("no room to ease"),
            "{}",
            found[0].text
        );
        // Storage tracks have no transitions to cut short.
        let t = net
            .tracks
            .iter_mut()
            .find(|t| matches!(t.start, Anchor::Station { .. }))
            .unwrap();
        t.usage = crate::model::TrackUse::Storage;
        assert_eq!(warned(&net), 0);
    }

    #[test]
    fn a_short_taper_warns_and_shortens_the_usable_platform() {
        let mut net = Network::new(RailMode::Metro, [36.3, 33.5]);
        net.stations.push(Station {
            id: 1,
            name: "Hijaz".into(),
            x: 0.0,
            y: 0.0,
            rotation_deg: 0.0,
            level: Level::Underground,
            side_platforms: 0,
            island_platforms: 1,
            platform_length_m: 120.0,
            mode: None,
            curve_radius_m: None,
            ends: [
                Default::default(),
                crate::model::StationEnd {
                    taper: true,
                    taper_length_m: Some(10.0),
                },
            ],
        });
        let d = build(&net, None);
        assert!(d
            .issues
            .iter()
            .any(|i| i.msg.key == "rail.station.taper_tight"));
        assert!(d.stations[0].usable_platform_m() < 120.0);
        // The automatic taper keeps to the recommended radius: no warning.
        net.stations[0].ends[1].taper_length_m = None;
        let d = build(&net, None);
        assert!(!d
            .issues
            .iter()
            .any(|i| i.msg.key == "rail.station.taper_tight"));
        // The station tracks in the track graph follow the taper.
        let topo = crate::topology::topology(&d);
        assert!(!topo.sections.is_empty());
    }

    #[test]
    fn a_platform_is_checked_against_the_trains_that_stop_there() {
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        for (id, x) in [(1, 0.0), (2, 3000.0)] {
            net.stations.push(Station {
                id,
                name: format!("S{id}"),
                x,
                y: 0.0,
                rotation_deg: 0.0,
                level: Level::Street,
                side_platforms: 0,
                island_platforms: 1,
                platform_length_m: 170.0,
                mode: None,
                curve_radius_m: None,
                ends: Default::default(),
            });
        }
        let short = |net: &Network| -> Vec<u32> {
            build(net, None)
                .issues
                .iter()
                .filter(|i| i.msg.key == "rail.station.platform_short")
                .filter_map(|i| i.ref_id)
                .collect()
        };
        // The longest train of the project, 179 m, everywhere: both platforms are too short.
        net.train_length_m = Some(179.0);
        assert_eq!(short(&net), vec![1, 2]);
        // It stops only at station 1; station 2 is passed, and checked against the mode's usual train.
        net.station_train_m = [(1, 179.0)].into_iter().collect();
        assert_eq!(short(&net), vec![1]);
    }

    #[test]
    fn a_storage_track_on_station_tracks_no_running_track_reaches_is_flagged() {
        let mut net = Network::new(RailMode::Metro, [7.0, 50.9]);
        net.stations.push(Station {
            id: 1,
            name: "Qadam".into(),
            x: 0.0,
            y: 0.0,
            rotation_deg: 0.0,
            level: Level::Street,
            side_platforms: 0,
            island_platforms: 1,
            platform_length_m: 120.0,
            mode: None,
            curve_radius_m: None,
            ends: Default::default(),
        });
        let at = |end: u8, track: usize| Anchor::Station {
            station: 1,
            end,
            tracks: vec![track],
        };
        // The line arrives on station track 1 from the west.
        let mut line = straight(2, (-900.0, 0.0), (0.0, 0.0), None);
        line.end = Some(at(0, 0));
        net.tracks.push(line);
        // A siding beyond the other end of station track 2, which no running track reaches (B070).
        let mut siding = straight(3, (0.0, 0.0), (200.0, 0.0), None);
        siding.start = at(1, 1);
        siding.usage = TrackUse::Storage;
        net.tracks.push(siding);
        let flagged = |net: &Network| -> Vec<u32> {
            build(net, None)
                .issues
                .iter()
                .filter(|i| i.msg.key == "rail.track.storage_unreached")
                .filter_map(|i| i.ref_id)
                .collect()
        };
        assert_eq!(flagged(&net), vec![3]);
        // Beyond station track 1, which the line uses: trains reach it.
        net.tracks[1].start = at(1, 0);
        assert!(flagged(&net).is_empty());
    }

    /// A station of three tracks (one side platform and an island) with a double track at each end.
    fn through_station(west: Vec<usize>, east: Vec<usize>) -> Network {
        let mut net = Network::new(RailMode::RegionalRail, [7.0, 50.9]);
        net.stations.push(Station {
            id: 1,
            name: "Hama".into(),
            x: 0.0,
            y: 0.0,
            rotation_deg: 0.0,
            level: Level::Street,
            side_platforms: 1,
            island_platforms: 1,
            platform_length_m: 170.0,
            mode: None,
            curve_radius_m: None,
            ends: Default::default(),
        });
        let mut w = straight(2, (-3000.0, 0.0), (0.0, 0.0), None);
        w.tracks = 2;
        w.end = Some(Anchor::Station {
            station: 1,
            end: 0,
            tracks: west,
        });
        let mut e = straight(3, (0.0, 0.0), (3000.0, 0.0), None);
        e.tracks = 2;
        e.start = Anchor::Station {
            station: 1,
            end: 1,
            tracks: east,
        };
        net.tracks.push(w);
        net.tracks.push(e);
        net
    }

    #[test]
    fn a_double_track_joining_other_station_tracks_on_each_side_is_flagged() {
        let found = |net: &Network, key: &str| -> Vec<Issue> {
            build(net, None)
                .issues
                .into_iter()
                .filter(|i| i.msg.key == key)
                .collect()
        };
        // Hama (Syria test): station tracks 2–3 on one side, 1–2 on the other. Only track 2 runs through.
        let hama = through_station(vec![1, 2], vec![0, 1]);
        let narrows = found(&hama, "rail.station.double_track_narrows");
        assert_eq!(narrows.len(), 1);
        assert_eq!(narrows[0].ref_id, Some(1));
        assert_eq!(narrows[0].severity, Severity::Warning);
        assert!(narrows[0]
            .text
            .contains("only station track 2 runs through"));
        // The same station tracks on both sides, in either order (Mislay): no finding.
        for (w, e) in [(vec![0, 1], vec![0, 1]), (vec![1, 0], vec![0, 1])] {
            assert!(found(&through_station(w, e), "rail.station.double_track_narrows").is_empty());
        }
        // Station track 3 of the even layout is joined at neither end: no train reaches its platform.
        let unreached = found(
            &through_station(vec![0, 1], vec![0, 1]),
            "rail.station.track_unreached",
        );
        assert_eq!(unreached.len(), 1);
        assert!(unreached[0].text.contains("station track 3 at Hama"));
        // At Hama every station track is joined at one end at least.
        assert!(found(&hama, "rail.station.track_unreached").is_empty());
    }

    #[test]
    fn a_track_on_station_tracks_nothing_leaves_at_the_other_end_is_flagged() {
        let mut net = Network::new(RailMode::Metro, [7.0, 50.9]);
        net.stations.push(Station {
            id: 1,
            name: "Damir".into(),
            x: 0.0,
            y: 0.0,
            rotation_deg: 0.0,
            level: Level::Street,
            side_platforms: 0,
            island_platforms: 1,
            platform_length_m: 120.0,
            mode: None,
            curve_radius_m: None,
            ends: Default::default(),
        });
        let at = |end: u8, track: usize| Anchor::Station {
            station: 1,
            end,
            tracks: vec![track],
        };
        let mut east = straight(2, (0.0, 0.0), (900.0, 0.0), None);
        east.start = at(1, 0);
        net.tracks.push(east);
        let flagged = |net: &Network| -> Vec<u32> {
            build(net, None)
                .issues
                .iter()
                .filter(|i| i.msg.key == "rail.track.station_tracks_end")
                .filter_map(|i| i.ref_id)
                .collect()
        };
        // A terminus: nothing leaves at the other end, so nothing is flagged.
        assert!(flagged(&net).is_empty());
        // The line goes on from the other station track: neither track runs through.
        let mut west = straight(3, (-900.0, 0.0), (0.0, 0.0), None);
        west.end = Some(at(0, 1));
        net.tracks.push(west);
        let mut both = flagged(&net);
        both.sort_unstable();
        assert_eq!(both, vec![2, 3]);
        let dz = build(&net, None);
        let one = dz
            .issues
            .iter()
            .find(|i| i.msg.key == "rail.track.station_tracks_end" && i.ref_id == Some(3))
            .unwrap();
        assert_eq!(one.severity, Severity::Warning);
        assert!(
            one.text.contains("Damir on station track 2,"),
            "{}",
            one.text
        );
        // The planner meant it: accepted with a reason, it is information.
        let place = one.at.unwrap();
        assert_eq!(one.accept, Some(crate::model::AcceptKind::StationTracks));
        net.accepted.push(crate::model::Accepted {
            kind: crate::model::AcceptKind::StationTracks,
            track: 3,
            x: place.x,
            y: place.y,
            reason: "Bay platform for the branch".into(),
        });
        let dz = build(&net, None);
        let kept = dz
            .issues
            .iter()
            .find(|i| i.msg.key == "rail.track.station_tracks_end" && i.ref_id == Some(3))
            .unwrap();
        assert_eq!(kept.severity, Severity::Info);
        assert_eq!(
            kept.accepted.as_deref(),
            Some("Bay platform for the branch")
        );
        net.accepted.clear();
        // On the same station track the line runs through.
        net.tracks[1].end = Some(at(0, 0));
        assert!(flagged(&net).is_empty());
        // A storage track on the other station track is a siding, not a line that ends.
        let mut siding = straight(4, (-900.0, 30.0), (0.0, 0.0), None);
        siding.end = Some(at(0, 1));
        siding.usage = TrackUse::Storage;
        net.tracks.push(siding);
        assert!(flagged(&net).is_empty());
    }
}
