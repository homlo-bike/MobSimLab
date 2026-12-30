//! Finishing the list of findings: the planner's accepted findings turned into information,
//! the too-tight curves of one track grouped into one error and its gentle curves into one
//! warning, errors first, and the all-OK line.

use super::Design;
use crate::geom::P2;
use crate::issue::{msg, Issue, Severity};
use std::collections::BTreeMap;

/// Purpose: sort the findings, errors first, and say so when nothing needs attention.
pub(super) fn finish_issues(dz: &mut Design) {
    apply_accepted(dz);
    group_tight_curves(dz);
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
                grouped: false,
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

/// The same for a turnout on a curve, m: any place, as the switch's id names the finding. A change to
/// its track's curves before it can move an unpinned switch by more than any fixed distance.
const ACCEPTED_SWITCH_M: f64 = f64::INFINITY;

/// Purpose: mark the findings a planner may accept (tight curves, steep stretches, track ends on
/// station tracks nothing leaves at the other end and turnouts on tight curves), and turn
/// those they accepted into information carrying their reason.
/// Side effects: changes `dz.issues`.
fn apply_accepted(dz: &mut Design) {
    use crate::model::{AcceptKind, Accepted};
    /// An accepted finding, and for a curve the bend of its track nearest to it with how far it is.
    type Candidate<'a> = (&'a Accepted, Option<(P2, f64)>);
    let accepted = std::mem::take(&mut dz.network.accepted);
    // The bend of a track nearest to a point, and how far it is: its inner vertices.
    let bends: BTreeMap<u32, &[P2]> = dz
        .tracks
        .iter()
        .map(|g| {
            let n = g.verts.len();
            let inner: &[P2] = if n > 2 { &g.verts[1..n - 1] } else { &[] };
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
    let code = |k: AcceptKind| match k {
        AcceptKind::Curve => 0u8,
        AcceptKind::Gradient => 1,
        AcceptKind::StationTracks => 2,
        AcceptKind::Switch => 3,
    };
    // The accepted findings by kind and track, in the order they were accepted, each curve with its track's
    // bend nearest to it, found once. Looking that bend up again for every finding and every accepted curve
    // before it took 90 to 100 s a save once about 2,000 curves were accepted on long tracks (Syria, 29 Dec 2026).
    let mut by: BTreeMap<(u8, u32), Vec<Candidate>> = BTreeMap::new();
    for a in &accepted {
        let bend = if a.kind == AcceptKind::Curve {
            nearest_bend(a.track, P2::new(a.x, a.y))
        } else {
            None
        };
        by.entry((code(a.kind), a.track))
            .or_default()
            .push((a, bend));
    }
    for i in &mut dz.issues {
        let kind = match i.msg.key.as_str() {
            "rail.alignment.radius_below_minimum"
            | "rail.alignment.radius_below_minimum_squeezed"
            | "rail.alignment.radius_below_recommended" => AcceptKind::Curve,
            "rail.terrain.track_climbs" | "rail.terrain.track_falls" => AcceptKind::Gradient,
            "rail.track.station_tracks_end" => AcceptKind::StationTracks,
            "rail.switch.on_curve" => AcceptKind::Switch,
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
            AcceptKind::Switch => ACCEPTED_SWITCH_M,
        };
        let same = |(a, bend): &&Candidate| {
            at.dist(P2::new(a.x, a.y)) <= within
                || (kind == AcceptKind::Curve
                    && bend.is_some_and(|(v, d)| d <= ACCEPTED_CURVE_MOVED_M && v.dist(at) < 1e-6))
        };
        if let Some((a, _)) = by
            .get(&(code(kind), id))
            .and_then(|list| list.iter().find(same))
        {
            i.severity = Severity::Info;
            i.accepted = Some(a.reason.clone());
        }
    }
    drop(by);
    dz.network.accepted = accepted;
}

/// More curves than this below the minimum radius on one track are one error.
const MANY_TIGHT_CURVES: usize = 3;

/// Purpose: one error per track for its curves below the minimum radius, where it has many: a
/// line drawn by hand with a point every 60 to 80 m had a curve too tight at nearly every point,
/// 112 errors on one track (Syria, 30 Dec 2026), and the other errors were lost among them. The
/// error stands at the tightest curve, names how many there are and the speed that curve allows.
/// Each curve stays listed as information that can still be accepted on its own; once all are
/// accepted, or only a few are left, the error goes. Side effects: changes `dz.issues`.
fn group_tight_curves(dz: &mut Design) {
    let tight = |i: &Issue| {
        i.severity == Severity::Error
            && i.accepted.is_none()
            && matches!(
                i.msg.key.as_str(),
                "rail.alignment.radius_below_minimum"
                    | "rail.alignment.radius_below_minimum_squeezed"
            )
    };
    let mut by_track: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
    for (k, i) in dz.issues.iter().enumerate() {
        if let (true, Some(t)) = (tight(i), i.ref_id) {
            by_track.entry(t).or_default().push(k);
        }
    }
    let mut grouped = Vec::new();
    for (track, ks) in by_track {
        if ks.len() <= MANY_TIGHT_CURVES {
            continue;
        }
        // Each curve's fitted radius and the speed it allows, from the track's geometry (the text
        // has them rounded; the curve's speed allows for street track without cant).
        let geo = dz.tracks.iter().find(|g| g.id == track);
        let curve = |k: usize| {
            let at = dz.issues[k].at?;
            let g = geo?;
            g.curves
                .iter()
                .find(|c| g.verts.get(c.vertex).is_some_and(|v| v.dist(at) < 1e-6))
        };
        let radius = |k: usize| {
            curve(k).map_or_else(
                || text_arg(&dz.issues[k], "radius").map_or(f64::INFINITY, |t| metres(&t)),
                |c| c.radius,
            )
        };
        let tightest = ks
            .iter()
            .copied()
            .min_by(|&a, &b| radius(a).total_cmp(&radius(b)))
            .unwrap_or(ks[0]);
        let mode = dz.track_modes.get(&track).copied().unwrap_or(dz.mode);
        let params = dz.modes.get(&mode).unwrap_or(&dz.params);
        let speed = curve(tightest).map_or_else(
            || crate::alignment::curve_speed(radius(tightest), params, false).speed_kmh,
            |c| c.speed_kmh,
        );
        let t = &dz.issues[tightest];
        let what = match t.msg.args.get("what") {
            Some(engine_msg::Arg::Msg(m)) => m.clone(),
            _ => msg!(
                "rail.alignment.for_speed",
                speed = format!("{} km/h", params.design_speed_kmh.round())
            ),
        };
        grouped.push(Issue::error(
            msg!(
                "rail.alignment.radius_below_minimum_many",
                count = ks.len().to_string(),
                minimum = text_arg(t, "minimum").unwrap_or_default(),
                what = what,
                radius = text_arg(t, "radius").unwrap_or_default(),
                speed = format!("{} km/h", speed.round())
            ),
            t.at,
            track,
        ));
        for k in ks {
            dz.issues[k].severity = Severity::Info;
            dz.issues[k].grouped = true;
        }
    }
    dz.issues.extend(grouped);
}

/// Purpose: a finding's text argument, such as its radius (pure).
fn text_arg(i: &Issue, k: &str) -> Option<String> {
    match i.msg.args.get(k) {
        Some(engine_msg::Arg::Text(t)) => Some(t.clone()),
        _ => None,
    }
}

/// Purpose: "350 m" or "1.25 km" back to metres (pure).
fn metres(t: &str) -> f64 {
    let (n, unit) = t.split_once(' ').unwrap_or((t, "m"));
    n.replace(',', "")
        .parse::<f64>()
        .map_or(f64::INFINITY, |v| if unit == "km" { v * 1000.0 } else { v })
}

/// More curves than this below the recommended radius on one track are one warning.
const MANY_GENTLE_CURVES: usize = 3;

/// Purpose: one warning per track for its curves below the recommended radius (but not the
/// minimum), where it has many: a network drawn along existing lines had about 450 of them, one
/// per curve, and the real problems were lost among them (Syria test). The warning stands at the
/// tightest of them and names it. Curves accepted with a reason stay information of their own.
/// Side effects: changes `issues`.
pub(super) fn group_gentle_curves(issues: &mut Vec<Issue>) {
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
