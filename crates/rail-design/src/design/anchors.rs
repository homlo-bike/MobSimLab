//! Where a track's ends and its switches are: anchors resolved to points, pinned switches, the mode a
//! track takes from what it starts at, and free ends that continue a track already built.

use super::{end_sample, ENDS_MEET_M};
use crate::alignment::{ResolvedAnchor, TrackGeo};
use crate::geom::{Sample, P2};
use crate::model::{Anchor, Network, SwitchKind, Track};
use crate::params::RailMode;
use crate::station::StationGeo;
use crate::switch::SwitchGeo;

pub(super) fn resolve(
    a: &Anchor,
    stations: &[StationGeo],
    switches: &[SwitchGeo],
) -> Option<ResolvedAnchor> {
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
pub(super) fn mode_of(net: &Network, t: &Track, depth: u8) -> RailMode {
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
pub(super) fn continued_ends(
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

pub(super) fn refers_to_missing(a: &Anchor, net: &Network) -> bool {
    match a {
        Anchor::Free { .. } => false,
        Anchor::Station { station, .. } => !net.stations.iter().any(|s| s.id == *station),
        Anchor::Switch { switch, .. } => !net.switches.iter().any(|s| s.id == *switch),
    }
}
