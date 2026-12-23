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

/// Purpose: the design's errors, as the topology lists them.
pub(crate) fn design_errors(dz: &Design) -> Vec<String> {
    dz.issues
        .iter()
        .filter(|i| i.severity == Severity::Error)
        .map(|i| i.text.clone())
        .collect()
}

/// Purpose: the topology of a design: the one its full build made (`Design::topology`), else worked out now
/// (a quick build). Same as [`topology`] on the finished design, as long as the design is not changed after its build.
pub fn built_topology(dz: &Design) -> std::borrow::Cow<'_, Topology> {
    match &dz.topology {
        Some(t) => std::borrow::Cow::Borrowed(t.as_ref()),
        None => std::borrow::Cow::Owned(topology(dz)),
    }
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

    let signals::SignalPlan {
        signals,
        signals_generated,
        generated,
        plan,
        signal_issues,
    } = signals::signal_plan(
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

    let errors = design_errors(dz);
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
