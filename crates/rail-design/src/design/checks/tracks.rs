//! The checks of tracks: their ends, joins to other railway systems, changeover points, station tracks
//! that no train runs through or reaches, and the layout of each station.

use crate::design::{changeover_at, changeover_modes, merge_at, system_joins, Design, JoinWhat};
use crate::geom::P2;
use crate::issue::{fmt_m, msg, Issue};
use crate::model::{Anchor, Network, TrackUse};

/// Control points of a track closer than this (m) are on top of each other.
const STACKED_POINTS_M: f64 = 0.5;

/// Purpose: the checks of each track's ends, its control points, the station tracks it joins and, for a
/// storage track, its length.
/// Inputs: the design, its document, the track still being drawn. Side effects: adds findings.
pub(in crate::design) fn ends(
    dz: &Design,
    net: &Network,
    draft: Option<u32>,
    iss: &mut Vec<Issue>,
) {
    for t in &net.tracks {
        let Some(g) = dz.track(t.id) else {
            iss.push(Issue::warning(msg!("rail.track.lost_start"), None, t.id));
            continue;
        };
        let end_at = g.centre.last().map(|q| q.p);
        let joined = |end: u8| {
            dz.joins.iter().any(|j| j.track == t.id && j.end == end)
                || dz.ends_met.contains(&(t.id, end))
                || merge_at(net, t.id, end).is_some()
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
}

/// Purpose: a track joins a station, switch or track of another railway system: on purpose at a system
/// changeover point the planner marked, else a warning. Modes that share track
/// ([`crate::params::RailMode::shares_track_with`]) join freely. A different gauge is an error either way.
/// Inputs: the design, its document, the track still being drawn. Side effects: adds findings.
pub(in crate::design) fn other_systems(
    dz: &Design,
    net: &Network,
    draft: Option<u32>,
    iss: &mut Vec<Issue>,
) {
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
        } else if changeover_at(net, j.at).is_some() {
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
}

/// Purpose: a changeover point where no tracks of two systems join does nothing.
/// Inputs: the design, its document, the track still being drawn. Side effects: adds findings.
pub(in crate::design) fn changeovers(
    dz: &Design,
    net: &Network,
    draft: Option<u32>,
    iss: &mut Vec<Issue>,
) {
    for c in &net.changeovers {
        if changeover_modes(dz, c, draft).is_empty() {
            iss.push(Issue::warning(
                msg!("rail.changeover.no_join"),
                Some(P2::new(c.x, c.y)),
                c.id,
            ));
        }
    }
}

/// Purpose: a running track that arrives on station tracks no track leaves at the other end: zoomed out,
/// a click easily takes a loop track instead of the through tracks (Syria test, bug 39).
/// Inputs: the design, its document, the track still being drawn. Side effects: adds findings.
pub(in crate::design) fn station_tracks_end(
    dz: &Design,
    net: &Network,
    draft: Option<u32>,
    iss: &mut Vec<Issue>,
) {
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
}

/// Purpose: whole-network layout checks of each station (railML / RailTopoModel-style consistency
/// rules): a double track that narrows to one station track through a station, so it works as
/// single track there (Syria test, Hama), and a platform track no track joins at either end, so no
/// train reaches it (Syria test, station throats at Qadam, Aleppo and Homs).
/// Inputs: the design, its document, the track still being drawn. Side effects: adds warnings.
pub(in crate::design) fn station_layout(
    dz: &Design,
    net: &Network,
    draft: Option<u32>,
    iss: &mut Vec<Issue>,
) {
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

/// Purpose: a storage track joined to station tracks no running track reaches: no train can get to it,
/// and the timetable planner stables the line's trains elsewhere, however far (Syria test, B070).
/// Inputs: the design, its document, the track still being drawn. Side effects: adds findings.
pub(in crate::design) fn storage_unreached(
    dz: &Design,
    net: &Network,
    draft: Option<u32>,
    iss: &mut Vec<Issue>,
) {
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
}
