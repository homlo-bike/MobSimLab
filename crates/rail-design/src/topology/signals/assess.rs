//! The planner's changes on top of the generated signal plan, how they are assessed, and the
//! signals in export form.

use super::{generate_signals, to_section, Area, Generated};
use crate::design::Design;
use crate::topology::{
    rd, CrossingOut, LevelCrossingOut, NodeAt, PlatformEdge, Section, Seg, SignalOut, SwitchOut,
};
use std::collections::BTreeMap;

/// A signal of the effective plan on a section: section index, offset, governs towards the
/// `to` end, kind, export id and the speed it shows.
#[allow(clippy::type_complexity)]
type Placed = (
    usize,
    f64,
    bool,
    crate::signal::SignalKind,
    String,
    Option<f64>,
);

/// The signal plan in export form, and what the export keeps beside it.
pub(in crate::topology) struct SignalPlan {
    /// The signals of the plan on the sections.
    pub(in crate::topology) signals: Vec<SignalOut>,
    /// The plan is the generated one, with no change of the planner's.
    pub(in crate::topology) signals_generated: bool,
    /// The generated plan in document form.
    pub(in crate::topology) generated: Vec<crate::signal::Signal>,
    /// The plan in document form.
    pub(in crate::topology) plan: Vec<crate::signal::PlanSignal>,
    /// The assessment of the planner's changes.
    pub(in crate::topology) signal_issues: Vec<crate::issue::Issue>,
}

/// Purpose: the signal plan: the generated plan, with the planner's signals and removals on top,
/// and their assessment.
#[allow(clippy::too_many_arguments)]
pub(in crate::topology) fn signal_plan(
    dz: &Design,
    segs: &[Seg],
    sections: &[Section],
    nodes: &[NodeAt],
    node_of: &BTreeMap<(usize, usize), String>,
    switches: &[SwitchOut],
    crossings: &[CrossingOut],
    level_crossings: &[LevelCrossingOut],
    platforms: &[PlatformEdge],
) -> SignalPlan {
    let net = &dz.network;
    // Signals: the generated plan, with the planner's signals and removals on top.
    let gen = generate_signals(
        dz,
        segs,
        sections,
        nodes,
        node_of,
        switches,
        crossings,
        level_crossings,
        platforms,
    );
    let planner: Vec<&crate::signal::Signal> = net.signals.iter().flatten().collect();
    let replaced = |d: &crate::signal::Signal| {
        planner
            .iter()
            .any(|p| crate::signal::same_signal(&p.at, p.facing, &d.at, d.facing))
    };
    let removed = |d: &crate::signal::Signal| {
        net.signals_removed
            .iter()
            .any(|k| crate::signal::same_signal(&k.at, k.facing, &d.at, d.facing))
    };
    let signals_generated = planner.is_empty() && net.signals_removed.is_empty();
    let mut placed: Vec<Placed> = Vec::new();
    let mut plan: Vec<crate::signal::PlanSignal> = Vec::new();
    for (n, (g, doc)) in gen.signals.iter().enumerate() {
        if doc.as_ref().is_some_and(|d| replaced(d) || removed(d)) {
            continue;
        }
        placed.push((g.seg, g.x, g.to, g.kind, format!("g{n}"), g.speed_kmh));
        if let Some(d) = doc {
            plan.push(crate::signal::PlanSignal {
                signal: d.clone(),
                auto: true,
            });
        }
    }
    for sg in &planner {
        plan.push(crate::signal::PlanSignal {
            signal: (*sg).clone(),
            auto: false,
        });
        if let Some((seg, x)) = to_section(dz, segs, &sg.at) {
            placed.push((
                seg,
                x,
                sg.facing > 0,
                sg.kind,
                format!("sg{}", sg.id),
                sg.speed_kmh,
            ));
        }
    }
    placed.sort_by(|a, b| {
        segs[a.0]
            .id
            .cmp(&segs[b.0].id)
            .then(a.1.total_cmp(&b.1))
            .then(b.2.cmp(&a.2))
    });
    let signal_issues = assess_signals(dz, segs, sections, &gen, &planner, &placed, &removed);
    let generated: Vec<crate::signal::Signal> =
        gen.signals.iter().filter_map(|(_, d)| d.clone()).collect();
    let signals = placed
        .iter()
        .map(|(seg, x, to, kind, id, speed_kmh)| {
            let (seg, x, to, kind, id, speed_kmh) = (*seg, *x, *to, *kind, id.clone(), *speed_kmh);
            let p = dz.params_for(segs[seg].mode);
            let kmh = sections[seg]
                .speed_kmh
                .iter()
                .find(|r| x >= r.from_m - 1e-6 && x <= r.to_m + 1e-6)
                .map_or(p.design_speed_kmh, |r| r.value);
            SignalOut {
                id,
                section: segs[seg].id.clone(),
                chainage_m: rd(x),
                facing: if to { "to" } else { "from" },
                kind,
                overlap_m: if matches!(
                    kind,
                    crate::signal::SignalKind::Main
                        | crate::signal::SignalKind::Block
                        | crate::signal::SignalKind::Shunting
                ) {
                    crate::signal::overlap_m(p, kmh)
                } else {
                    None
                },
                lineside: !(kind == crate::signal::SignalKind::Block
                    && crate::signal::system_of(p) == crate::signal::System::Cab),
                speed_kmh,
            }
        })
        .collect();
    SignalPlan {
        signals,
        signals_generated,
        generated,
        plan,
        signal_issues,
    }
}

/// Purpose: assess the planner's changes to the generated signal plan (ADR-0033 decision 15).
///
/// - A generated signal the planner removed, with nothing in its place: a warning saying what
///   is then unprotected (a switch or crossing, a platform end) or how long the block grows.
/// - A signal of the planner's: an error inside a switch, crossing or level crossing area; a
///   warning when a train stopped at it reaches back into one, when a main signal protecting an
///   area became another kind, or when the next signal is closer than the braking distance;
///   otherwise a note on what it adds (shorter blocks, so trains can follow closer).
///
/// Output: the issues, at the signals they are about.
fn assess_signals(
    dz: &Design,
    segs: &[Seg],
    sections: &[Section],
    gen: &Generated,
    planner: &[&crate::signal::Signal],
    placed: &[Placed],
    removed: &dyn Fn(&crate::signal::Signal) -> bool,
) -> Vec<crate::issue::Issue> {
    use crate::issue::{fmt_m, msg, Issue};
    use crate::signal::{braking_m, same_signal, system_of, SignalKind, System};
    let mut out = Vec::new();
    let at = |a: &crate::signal::SignalAt| crate::signal::locate(dz, a).map(|x| x.0);
    let speed = |seg: usize, x: f64| {
        sections[seg]
            .speed_kmh
            .iter()
            .find(|r| x >= r.from_m - 1e-6 && x <= r.to_m + 1e-6)
            .map_or(dz.params_for(segs[seg].mode).design_speed_kmh, |r| r.value)
    };
    // The next signal of the plan for the same direction on the section, ahead or behind.
    let next = |seg: usize, x: f64, to: bool, ahead: bool| -> Option<f64> {
        let d = placed
            .iter()
            .filter(|p| {
                p.0 == seg && p.2 == to && matches!(p.3, SignalKind::Main | SignalKind::Block)
            })
            .map(|p| if to == ahead { p.1 - x } else { x - p.1 })
            .filter(|d| *d > 0.5)
            .fold(f64::INFINITY, f64::min);
        d.is_finite().then_some(d)
    };
    let replaced = |d: &crate::signal::Signal| {
        planner
            .iter()
            .any(|p| same_signal(&p.at, p.facing, &d.at, d.facing))
    };

    // Removed generated signals.
    for (g, doc) in &gen.signals {
        let Some(d) = doc else { continue };
        if !removed(d) || replaced(d) {
            continue;
        }
        let text = match &g.purpose {
            Area::Switch(_) | Area::Crossing(_) | Area::LevelCrossing(_) => {
                msg!("rail.signal.removed_area", area = g.purpose.label())
            }
            Area::Platform => msg!("rail.signal.removed_starter"),
            Area::StorageExit => msg!("rail.signal.removed_storage_exit"),
            Area::Block => {
                let p = dz.params_for(segs[g.seg].mode);
                let behind = next(g.seg, g.x, g.to, false)
                    .unwrap_or(g.x.min(sections[g.seg].length_m - g.x));
                let ahead = next(g.seg, g.x, g.to, true).unwrap_or(0.0);
                msg!(
                    "rail.signal.removed_block",
                    block = fmt_m(behind + ahead),
                    enough = fmt_m(crate::signal::block_length_m(p, speed(g.seg, g.x))),
                    speed = format!("{} km/h", speed(g.seg, g.x).round())
                )
            }
            Area::Distant => msg!("rail.signal.removed_distant"),
            Area::Speed => msg!(
                "rail.signal.removed_speed",
                speed = format!("{} km/h", g.speed_kmh.unwrap_or(0.0).round())
            ),
        };
        out.push(Issue::warning(text, at(&d.at), d.id));
    }

    // The planner's signals.
    for sg in planner {
        let name = if sg.name.is_empty() {
            sg.id.to_string()
        } else {
            sg.name.clone()
        };
        let Some((seg, x)) = to_section(dz, segs, &sg.at) else {
            continue;
        };
        let to = sg.facing > 0;
        let here = at(&sg.at);
        let p = dz.params_for(segs[seg].mode);
        let sys = system_of(p);
        let matched = gen.signals.iter().find(|(_, d)| {
            d.as_ref()
                .is_some_and(|d| same_signal(&sg.at, sg.facing, &d.at, d.facing))
        });
        if let Some(a) = gen.areas[seg]
            .iter()
            .find(|(a, b, _)| x > a + 0.5 && x < b - 0.5)
        {
            out.push(Issue::error(
                msg!(
                    "rail.signal.inside_area",
                    signal = name.clone(),
                    area = a.2.label()
                ),
                here,
                sg.id,
            ));
            continue;
        }
        let train = dz.train_length_for(segs[seg].mode);
        let (lo, hi) = if to {
            (x - train, x - 0.5)
        } else {
            (x + 0.5, x + train)
        };
        if let Some(a) = gen.areas[seg].iter().find(|(a, b, _)| *a < hi && *b > lo) {
            out.push(Issue::warning(
                msg!(
                    "rail.signal.train_reaches_back",
                    train = fmt_m(train),
                    signal = name.clone(),
                    area = a.2.label()
                ),
                here,
                sg.id,
            ));
            continue;
        }
        if let Some((g, _)) = matched {
            if matches!(g.purpose, Area::Switch(_) | Area::Crossing(_))
                && g.kind == SignalKind::Main
                && matches!(sg.kind, SignalKind::Block | SignalKind::Distant)
            {
                out.push(Issue::warning(
                    msg!(
                        "rail.signal.not_main",
                        signal = name.clone(),
                        area = g.purpose.label()
                    ),
                    here,
                    sg.id,
                ));
            }
            continue;
        }
        // A signal of the planner's own, on plain line.
        if sys == System::LineOfSight {
            out.push(Issue::info(
                msg!("rail.signal.line_of_sight", signal = name.clone()),
                here,
                Some(sg.id),
            ));
            continue;
        }
        if !matches!(sg.kind, SignalKind::Main | SignalKind::Block) {
            continue;
        }
        let kmh = speed(seg, x);
        let brake = braking_m(p, kmh);
        let ahead = next(seg, x, to, true);
        let behind = next(seg, x, to, false);
        if let Some(d) = ahead.filter(|d| *d < brake) {
            out.push(Issue::warning(
                msg!(
                    "rail.signal.next_too_close",
                    distance = fmt_m(d),
                    signal = name.clone(),
                    braking = fmt_m(brake),
                    speed = format!("{} km/h", kmh.round())
                ),
                here,
                sg.id,
            ));
        } else if let Some(d) = behind.filter(|d| *d < brake) {
            out.push(Issue::warning(
                msg!(
                    "rail.signal.previous_too_close",
                    signal = name.clone(),
                    distance = fmt_m(d),
                    braking = fmt_m(brake),
                    speed = format!("{} km/h", kmh.round())
                ),
                here,
                sg.id,
            ));
        } else {
            out.push(Issue::info(
                match (behind, ahead) {
                    (Some(b), Some(a)) => msg!(
                        "rail.signal.splits_line_blocks",
                        signal = name.clone(),
                        behind = fmt_m(b),
                        ahead = fmt_m(a)
                    ),
                    _ => msg!("rail.signal.splits_line", signal = name.clone()),
                },
                here,
                Some(sg.id),
            ));
        }
    }
    out
}
