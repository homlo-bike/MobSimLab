//! Finishing the list of findings: the planner's accepted findings turned into information,
//! gentle curves of one track grouped into one warning, errors first, and the all-OK line.

use super::Design;
use crate::geom::P2;
use crate::issue::{msg, Issue, Severity};
use std::collections::BTreeMap;

/// Purpose: sort the findings, errors first, and say so when nothing needs attention.
pub(super) fn finish_issues(dz: &mut Design) {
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
