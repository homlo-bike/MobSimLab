//! The checks of stations: platforms, tapered ends and termini.

use crate::design::{merge_at, Design};
use crate::issue::{fmt_m, msg, Issue};
use crate::model::{Anchor, Network, SwitchKind};

/// Purpose: the checks of each station: platforms too short for the longest train that stops there or too
/// curved, tapered ends on reverse curves tighter than the mode recommends, and a terminus of a double track
/// with no crossover (or merge) to turn trains back.
/// Inputs: the design and its document. Side effects: adds findings.
pub(in crate::design) fn platforms_and_termini(dz: &Design, net: &Network, iss: &mut Vec<Issue>) {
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
                    merge_at(net, t.id, far).is_some()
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
}
