//! The track elements in export form: switches, crossings with their slips, level crossings,
//! street running, joins to existing railways and depot groups.

use super::{fouling, rd, NodeAt, Seg};
use super::{CrossingOut, CrossingTrack, DepotGroup, ExistingJoinOut, LevelCrossingOut};
use super::{LevelCrossingStreet, Node, Section, SlipEndOut, SlipOut, SlipRouteOut};
use super::{StreetRunningOut, SwitchOut};
use crate::design::{CrossingKind, Design};
use crate::geom::{nearest, P2};
use std::collections::BTreeMap;

/// Purpose: the line sections of a track over a chainage range.
fn line_sections(segs: &[Seg], track: u32, a: f64, b: f64) -> Vec<String> {
    segs.iter()
        .filter(|s| s.source.kind == "track" && s.source.id == track)
        .filter(|s| s.span.is_some_and(|sp| sp[0] < b && sp[1] > a))
        .map(|s| s.id.clone())
        .collect()
}

/// Purpose: the switches in export form, with their fouling points.
/// Inputs: the segments, the nodes, the joins a train runs straight through, and the nodes in
/// export form.
pub(super) fn switches(
    dz: &Design,
    segs: &[Seg],
    nodes: &[NodeAt],
    next_at: &BTreeMap<(usize, usize), (usize, usize)>,
    node_out: &[Node],
) -> Vec<SwitchOut> {
    // Fouling points: along each section leaving a switch point, the last place within the
    // clearance marker distance of the switch point's other routes.
    let fouling_of =
        |sw: &crate::switch::SwitchGeo| fouling::fouling_points(dz, segs, nodes, next_at, sw);
    let over = |track: u32, a: f64, b: f64| line_sections(segs, track, a, b);

    let switches: Vec<SwitchOut> = dz
        .switches
        .iter()
        .map(|sw| {
            let legs: Vec<String> = (0..sw.paths.len())
                .map(|k| format!("w{}.{k}", sw.id))
                .collect();
            let mut conflict = legs.clone();
            conflict.extend(over(sw.track, sw.s0, sw.s1));
            SwitchOut {
                id: sw.id,
                kind: sw.kind,
                element: sw.element.clone(),
                label: sw.label.clone(),
                track: sw.track,
                chainage_m: [rd(sw.s0), rd(sw.s1)],
                nodes: node_out
                    .iter()
                    .filter(|n| n.switch == Some(sw.id))
                    .map(|n| n.id.clone())
                    .collect(),
                legs,
                conflict_sections: conflict,
                diverging_speed_kmh: sw.turnout.diverging_kmh,
                radius_m: rd(sw.turnout.radius),
                crossing_ratio_n: sw.turnout.n,
                fouling_points: fouling_of(sw),
            }
        })
        .collect();
    switches
}

/// Purpose: the crossings of two alignments in export form, with their slips.
pub(super) fn crossings(dz: &Design, segs: &[Seg]) -> Vec<CrossingOut> {
    let over = |track: u32, a: f64, b: f64| line_sections(segs, track, a, b);
    // Crossings: fouling points where the other alignment's nearest track comes within the
    // clearance marker distance (the larger of the two systems').
    let crossings: Vec<CrossingOut> = dz
        .crossings
        .iter()
        .filter_map(|c| {
            let (ga, gb) = (dz.track(c.tracks[0])?, dz.track(c.tracks[1])?);
            let sa = nearest(&ga.centre, c.p)?.s;
            let sb = nearest(&gb.centre, c.p)?.s;
            let cm = dz
                .track_params(ga.id)
                .clearance_marker_m
                .max(dz.track_params(gb.id).clearance_marker_m);
            let (sin, cos) = (c.angle.sin().max(0.05), c.angle.cos().abs());
            let (ea, eb) = (ga.spacing_at(sa), gb.spacing_at(sb));
            let foul = |own: f64, other: f64| rd((cm + other / 2.0) / sin + own / 2.0 * cos / sin);
            let (fa, fb) = (foul(ea, eb), foul(eb, ea));
            let conflict = c.kind == CrossingKind::Diamond;
            let side = |g: &crate::alignment::TrackGeo, s: f64, f: f64| CrossingTrack {
                track: g.id,
                chainage_m: rd(s),
                fouling_before_m: rd(f.min(s)),
                fouling_after_m: rd(f.min(g.length - s)),
                sections: if conflict {
                    over(g.id, s - f, s + f)
                } else {
                    vec![]
                },
            };
            Some(CrossingOut {
                id: c.id.clone(),
                kind: match c.kind {
                    CrossingKind::Diamond => "diamond",
                    CrossingKind::GradeSeparated => "grade_separated",
                    CrossingKind::Clash => "clash",
                },
                conflict,
                modes: c.modes,
                angle_deg: rd(c.angle.to_degrees()),
                x: rd(c.p.x),
                y: rd(c.p.y),
                tracks: [side(ga, sa, fa), side(gb, sb, fb)],
                slip: dz
                    .slips
                    .iter()
                    .find(|s| s.crossing == c.id && s.ok)
                    .map(|s| {
                        let end = |e: &crate::slip::SlipEnd| {
                            let at = if e.track == s.tracks[0] {
                                s.s[0]
                            } else {
                                s.s[1]
                            };
                            let (a, b) = if e.ahead {
                                (at, at + s.half_length_m)
                            } else {
                                (at - s.half_length_m, at)
                            };
                            SlipEndOut {
                                track: e.track,
                                side: if e.ahead { "ahead" } else { "behind" },
                                sections: over(e.track, a, b),
                            }
                        };
                        SlipOut {
                            element: s.element.clone(),
                            kind: s.kind,
                            half_length_m: rd(s.half_length_m),
                            diverging_speed_kmh: s.diverging_speed_kmh,
                            routes: s
                                .routes
                                .iter()
                                .map(|(f, t)| SlipRouteOut {
                                    from: end(f),
                                    to: end(t),
                                })
                                .collect(),
                        }
                    }),
            })
        })
        .collect();
    crossings
}

/// Purpose: the level crossings with streets in export form.
pub(super) fn level_crossings(dz: &Design, segs: &[Seg]) -> Vec<LevelCrossingOut> {
    let over = |track: u32, a: f64, b: f64| line_sections(segs, track, a, b);
    let level_crossings: Vec<LevelCrossingOut> = dz
        .level_crossings
        .iter()
        .map(|x| LevelCrossingOut {
            id: x.id.clone(),
            protection: x.protection,
            standard: x.standard,
            special_measures: x.special_measures.clone(),
            mode: x.mode,
            angle_deg: rd(x.angle.to_degrees()),
            x: rd(x.p.x),
            y: rd(x.p.y),
            lonlat: {
                let [lon, lat] = dz.proj.to_lonlat(x.p);
                [(lon * 1e7).round() / 1e7, (lat * 1e7).round() / 1e7]
            },
            track: x.track,
            chainage_m: rd(x.s),
            rail_zone_m: rd(x.rail_zone_m),
            sections: over(x.track, x.s - x.rail_zone_m, x.s + x.rail_zone_m),
            line_speed_kmh: rd(x.line_speed_kmh),
            warning_time_s: x.warning_time_s,
            approach_m: rd(x.approach_m),
            road_closure: crate::street::RoadClosure {
                train_length_m: rd(x.road_closure.train_length_m),
                reopen_s: rd(x.road_closure.reopen_s),
                closure_s: rd(x.road_closure.closure_s),
                assumed_trains_per_hour_peak: rd(x.road_closure.assumed_trains_per_hour_peak),
                assumed_trains_per_hour_off_peak: rd(x
                    .road_closure
                    .assumed_trains_per_hour_off_peak),
            },
            street: LevelCrossingStreet {
                way: x.way,
                name: x.street.clone(),
                class: x.class.clone(),
                offset_m: rd(x.street_offset_m),
                width_m: rd(x.street_width_m),
                keep_clear_m: rd(x.keep_clear_m),
                bus: x.bus,
                trolley_wire: x.trolley_wire,
                path: x.path,
            },
        })
        .collect();
    level_crossings
}

/// Purpose: the street running stretches in export form.
pub(super) fn street_running(dz: &Design, segs: &[Seg]) -> Vec<StreetRunningOut> {
    let over = |track: u32, a: f64, b: f64| line_sections(segs, track, a, b);
    let street_running: Vec<StreetRunningOut> = dz
        .street_running
        .iter()
        .map(|r| StreetRunningOut {
            id: r.id.clone(),
            track: r.track,
            from_m: rd(r.from_m),
            to_m: rd(r.to_m),
            sections: over(r.track, r.from_m, r.to_m),
            running: r.running,
            speed_limit_kmh: rd(r.speed_limit_kmh),
            street: crate::street_running::RunningStreet {
                width_m: rd(r.street.width_m),
                ..r.street.clone()
            },
            stops: r.stops.clone(),
            separated: r.separated,
            source: r.source,
            traffic_delay_share: r.traffic_delay_share,
        })
        .collect();
    street_running
}

/// Purpose: the joins to existing railways in export form, with the end nodes they meet.
pub(super) fn existing_joins(dz: &Design, node_out: &[Node]) -> Vec<ExistingJoinOut> {
    let existing_joins: Vec<ExistingJoinOut> = dz
        .joins
        .iter()
        .map(|j| {
            let at = dz.track(j.track).and_then(|g| {
                let q = if j.end == 0 {
                    g.centre.first()
                } else {
                    g.centre.last()
                }?;
                Some((
                    q.p,
                    g.spacing_at(q.s) * f64::from(g.ntracks.max(1)) / 2.0 + 1.0,
                ))
            });
            ExistingJoinOut {
                track: j.track,
                end: j.end,
                nodes: node_out
                    .iter()
                    .filter(|n| {
                        n.kind == "end" && at.is_some_and(|(p, r)| P2::new(n.x, n.y).dist(p) <= r)
                    })
                    .map(|n| n.id.clone())
                    .collect(),
                way: j.way,
                name: j.name.clone(),
                railway: j.kind.clone(),
                continues: j.continues,
            }
        })
        .collect();
    existing_joins
}

/// Purpose: the depot groups: storage sections joined by movements.
/// Inputs: the segments, the sections in export form and the sections each passes into.
pub(super) fn depot_groups(
    dz: &Design,
    segs: &[Seg],
    sections: &[Section],
    adj: &BTreeMap<usize, Vec<usize>>,
) -> Vec<DepotGroup> {
    // Depot groups: storage sections joined by movements.
    let storage: Vec<bool> = sections.iter().map(|s| s.usage == "storage").collect();
    let mut seen = vec![false; segs.len()];
    let mut depot_groups = Vec::new();
    for i in 0..segs.len() {
        if !storage[i] || seen[i] {
            continue;
        }
        let (mut stack, mut members) = (vec![i], vec![]);
        seen[i] = true;
        while let Some(x) = stack.pop() {
            members.push(x);
            for &y in adj.get(&x).into_iter().flatten() {
                if storage[y] && !seen[y] {
                    seen[y] = true;
                    stack.push(y);
                }
            }
        }
        let mut tracks: Vec<u32> = members.iter().filter_map(|m| segs[*m].track).collect();
        tracks.sort_unstable();
        tracks.dedup();
        let mut ids: Vec<String> = members.iter().map(|m| segs[*m].id.clone()).collect();
        ids.sort();
        let yard = dz
            .network
            .yards
            .iter()
            .find(|y| y.tracks.iter().any(|t| tracks.contains(t)));
        depot_groups.push(DepotGroup {
            id: format!("d{}", tracks.first().copied().unwrap_or(0)),
            kind: if yard.is_some() {
                "rail_yard"
            } else {
                "siding"
            },
            yard: yard.map(|y| y.id),
            name: yard.map(|y| y.name.clone()),
            charging: yard.map(|y| y.charging),
            cleaning: yard.map(|y| y.cleaning),
            tracks,
            sections: ids,
            length_m: rd(members.iter().map(|m| sections[*m].length_m).sum()),
        });
    }
    depot_groups
}
