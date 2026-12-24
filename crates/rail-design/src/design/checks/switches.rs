//! The checks of switches, and the curve and spread tests of where a switch may lie, which the build uses too.

use crate::alignment::TrackGeo;
use crate::design::Design;
use crate::geom::Sample;
use crate::issue::{fmt_m, msg, Issue};
use crate::model::{Anchor, Network, SwitchKind};

/// Purpose: the smallest radius of a track's centre line between chainages `s0` and `s1`, or
/// `None` when that stretch is straight (a switch there is a curved turnout when `Some`).
fn min_radius(g: &TrackGeo, s0: f64, s1: f64) -> Option<f64> {
    curved(g, s0, s1).map(|q| 1.0 / q.k.abs()).reduce(f64::min)
}

/// Purpose: whether chainages `s0` to `s1` of a track are free of curves.
fn on_straight(g: &TrackGeo, s0: f64, s1: f64) -> bool {
    curved(g, s0, s1).next().is_none()
}

/// Purpose: the points of a track's centre line on a curve between chainages `s0` and `s1`, with half a
/// metre's margin at each end (pure).
fn curved(g: &TrackGeo, s0: f64, s1: f64) -> impl Iterator<Item = &Sample> {
    g.centre
        .iter()
        .filter(move |q| q.s >= s0 - 0.5 && q.s <= s1 + 0.5 && q.k.abs() > 1e-7)
}

/// Purpose: whether chainages `s0` to `s1` of a double track reach where its tracks spread apart.
fn in_spread(g: &TrackGeo, s0: f64, s1: f64) -> bool {
    g.ntracks == 2
        && ((g.spread_start > 0.0 && s0 < g.spread_start)
            || (g.spread_end > 0.0 && s1 > g.length - g.spread_end))
}

/// Purpose: whether a switch spanning chainages `s0` to `s1` of a track sits on straight track
/// with the tracks parallel, as catalogue switches must (the checks in [`fn@crate::design::build`]).
pub(in crate::design) fn on_straight_parallel_track(g: &TrackGeo, s0: f64, s1: f64) -> bool {
    on_straight(g, s0, s1) && !in_spread(g, s0, s1)
}

/// Purpose: the checks of each switch: too close to the next line, merges with no room, a joined end or a
/// free leg, a turnout whose branch was never drawn, on a curve, in the spread of a double track, on a ramp,
/// past the end of its track, and overlapping another switch on the same track.
/// Inputs: the design and its document. Side effects: adds findings.
pub(in crate::design) fn switches(dz: &Design, net: &Network, iss: &mut Vec<Issue>) {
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
}
