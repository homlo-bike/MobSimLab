//! The checks between tracks: crossings, clearance, and tracks running through a station.

use crate::alignment::TrackGeo;
use crate::design::{Crossing, CrossingKind, Design};
use crate::geom::{poly_cross, BBox, Grid, Sample, P2};
use crate::issue::{msg, Issue};
use crate::model::{Anchor, Network};
use crate::params::{defaults, RailMode};
use std::collections::BTreeMap;

/// Purpose: the checks between tracks: where two tracks cross (each kept as one of the design's crossings, a
/// diamond on one level or a bridge between two), the clearance between tracks of different alignments on the
/// same level, and tracks running through a station they are not attached to.
/// Inputs: the design and its document. Output: the crossings. Side effects: adds findings.
pub(in crate::design) fn between_tracks(
    dz: &Design,
    net: &Network,
    iss: &mut Vec<Issue>,
) -> Vec<Crossing> {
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
    crossings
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
