//! Track topology for railway operations (ADR-0032, ADR-0033): the built design as a graph of
//! physical track sections, nodes and the movements allowed through them, with switches,
//! platform edges, crossings as conflicts and depot groups. The JSON form is defined by
//! `contracts/rail-topology.schema.json`.
//!
//! Ids are derived from the document's ids, so they stay the same while the elements they
//! come from stay:
//!
//! - sections: `t{track}.{line}.{piece}` (a line of an alignment between switch points, line 0
//!   the left track of a double track), `s{station}.{track}` (a station track) and
//!   `w{switch}.{leg}` (a diverging leg of a switch);
//! - nodes: `w{switch}.{toe}` at switch points, else the first section end that meets there
//!   (`s{station}.{track}.a`, `t{track}.{line}.a`, …; `a` is the start, `b` the end);
//! - platform edges: `p{station}.{track}.l` or `.r`;
//! - crossings: the design's crossing id (`x{trackA}-{trackB}-{n}`);
//! - level crossings: `lc{track}-{osm way}-{n}` (street-level track crossing a street);
//! - depot groups: `d{lowest storage track id}`.

use crate::design::Design;
use crate::geom::{Sample, P2};
use crate::issue::Severity;

mod elements;
mod fouling;
mod graph;
mod sections;
mod signals;
mod types;

use graph::{NodeAt, Seg};
use sections::section_scale;
use signals::{generate_signals, to_section, Area, Generated};

pub use types::{
    CrossingOut, CrossingTrack, DepotGroup, End, ExistingJoinOut, FoulingPoint, LevelCrossingOut,
    LevelCrossingStreet, Link, Node, PlatformEdge, Power, Range, Section, SignalOut, SlipEndOut,
    SlipOut, SlipRouteOut, Source, StreetRunningOut, SwitchOut, Topology,
};

#[cfg(test)]
mod tests;

/// Schema id of the export.
pub const SCHEMA: &str = "mobsimlab.rail-topology/1";
/// Section ends closer than this are one node, m.
const JOIN_M: f64 = 0.5;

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

fn rd(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

fn length(pts: &[Sample]) -> f64 {
    pts.windows(2).map(|w| w[0].p.dist(w[1].p)).sum()
}

/// Purpose: whether a train passes from one section end at a node into another: they leave the
/// node in roughly opposite directions (so a train cannot run from one leg of a switch into the
/// other). Inputs: the directions out of the node ([`outward`]).
fn passes_through(a: P2, b: P2) -> bool {
    a.dot(b) < -0.5
}

/// Purpose: unit direction pointing out of a segment at one end, from the end to a point about
/// two metres inside.
fn outward(pts: &[Sample], at_start: bool) -> P2 {
    let n = pts.len();
    if n < 2 {
        return P2::new(0.0, 0.0);
    }
    let (e, it): (P2, Box<dyn Iterator<Item = &Sample>>) = if at_start {
        (pts[0].p, Box::new(pts.iter().skip(1)))
    } else {
        (pts[n - 1].p, Box::new(pts.iter().rev().skip(1)))
    };
    let mut last = e;
    for q in it {
        last = q.p;
        if q.p.dist(e) >= 2.0 {
            break;
        }
    }
    e.sub(last).unit()
}

/// Purpose: the topology of a built design (pure).
pub fn topology(dz: &Design) -> Topology {
    let net = &dz.network;
    let segs = graph::segments(dz);
    let (nodes, node_of) = graph::nodes(&segs);
    let (links, adj) = graph::links(&segs, &nodes);
    let node_out = graph::node_out(&nodes);

    let platforms = sections::platform_edges(dz);
    let sections = sections::sections(dz, &segs, &node_of, &platforms);

    let next_at = graph::straight_through(&nodes, &adj);
    let switches = elements::switches(dz, &segs, &nodes, &next_at, &node_out);
    let crossings = elements::crossings(dz, &segs);
    let level_crossings = elements::level_crossings(dz, &segs);
    let street_running = elements::street_running(dz, &segs);
    let existing_joins = elements::existing_joins(dz, &node_out);
    let depot_groups = elements::depot_groups(dz, &segs, &sections, &adj);

    // Signals: the generated plan, with the planner's signals and removals on top.
    let gen = generate_signals(
        dz,
        &segs,
        &sections,
        &nodes,
        &node_of,
        &switches,
        &crossings,
        &level_crossings,
        &platforms,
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
        if let Some((seg, x)) = to_section(dz, &segs, &sg.at) {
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
    let signal_issues = assess_signals(dz, &segs, &sections, &gen, &planner, &placed, &removed);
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

    let errors: Vec<String> = dz
        .issues
        .iter()
        .filter(|i| i.severity == Severity::Error)
        .map(|i| i.text.clone())
        .collect();
    Topology {
        schema: SCHEMA,
        origin: net.origin,
        mode: dz.mode,
        modes: dz.modes.keys().copied().collect(),
        valid: errors.is_empty(),
        errors,
        nodes: node_out,
        sections,
        links,
        switches,
        platform_edges: platforms,
        crossings,
        level_crossings,
        depot_groups,
        street_running,
        existing_joins,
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
