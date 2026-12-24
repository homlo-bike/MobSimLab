//! Where track ends meet: ends that carry on from another track, merges, the heights and levels
//! at joins, and joins between railway systems at changeover points.

use super::Design;
use crate::alignment::TrackGeo;
use crate::geom::{Sample, P2};
use crate::issue::Issue;
use crate::model::{Anchor, Network, SwitchKind};
use crate::params::RailMode;

/// Purpose: the merge at one end of a track (0 its start, 1 its end), if it has one.
pub fn merge_at(net: &Network, track: u32, end: u8) -> Option<&crate::model::Switch> {
    net.switches.iter().find(|w| {
        w.kind == SwitchKind::Merge && w.track == track && (w.direction >= 0) == (end == 1)
    })
}

/// Two free ends this close meet, m: a drawing tolerance (a split leaves both ends on one point).
pub const ENDS_MEET_M: f64 = 0.5;

/// Purpose: the first or last sample of a line.
pub(super) fn end_sample(line: &[Sample], start: bool) -> Option<Sample> {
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
pub(super) fn join_levels(dz: &mut Design) {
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
