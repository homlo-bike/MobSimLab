//! Expected waits of a bus at junctions, added to a street line's running times like the waits at
//! level crossings.
//!
//! A bus waits at traffic lights, stops at a STOP sign when it comes from a side street of a two-way
//! stop, stops at every all-way stop, and slows down for a zebra crossing where people go first,
//! waiting for those on it. Each wait is a planning value from the assumption library
//! (`street.junction_wait_*`); the planner's junction setup from the GIS tab decides the control
//! of a junction ([`apply_junction_setups`]), else OpenStreetMap's tags do.
//!
//! Lights, stop signs and zebras mapped on a junction's approaches belong to that junction:
//! a wait is counted once per place a bus passes ([`SAME_PLACE_M`]).

use crate::geo::{dist, LocalProjection};
use crate::graph::RoadGraph;
use crate::osm::{OsmData, Tags};
use crate::router::Path;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// Expected wait at traffic lights per pass, s (assumption `street.junction_wait_signals_s`).
pub const SIGNALS_WAIT_S: f64 = 20.0;
/// Expected wait at a STOP sign of a two-way stop, from a side street, s
/// (`street.junction_wait_stop_s`).
pub const STOP_WAIT_S: f64 = 10.0;
/// Expected wait at an all-way stop, s (`street.junction_wait_all_way_stop_s`).
pub const ALL_WAY_STOP_WAIT_S: f64 = 8.0;
/// Time lost slowing down for a zebra crossing where people go first, s
/// (`street.junction_wait_zebra_s`).
pub const ZEBRA_WAIT_S: f64 = 3.0;
/// How long one person on a zebra crossing holds up a bus, s (`street.zebra_person_hold_s`).
pub const ZEBRA_PERSON_S: f64 = 6.0;
/// People per hour across a junction's priority crossings where its setup gives none
/// (`road.crossing_pedestrians_per_hour`).
pub const CROSSING_PEOPLE_PER_HOUR: f64 = 90.0;

/// Lights, stop signs and zebras on the approaches of a junction up to this far out belong to it, m.
pub const APPROACH_M: f64 = crate::walk::APPROACH_SIGNAL_M;
/// Two waits of one kind closer than this along a route are the same place (a junction mapped with
/// lights on each approach, or a dual carriageway), m.
pub const SAME_PLACE_M: f64 = 40.0;

/// OSM tag the planner's main road of a two-way stop is written to (ways joined with `;`).
const MAIN_TAG: &str = "mobsim:main";
/// OSM tag of a junction the planner gave priority crossings.
const ZEBRA_TAG: &str = "mobsim:zebra";
/// OSM tag of the people per hour across a junction's crossings, as the planner set it.
const PEOPLE_TAG: &str = "mobsim:people";

/// The expected waits per junction control: the assumption library's, or the project's own.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct JunctionWaits {
    /// At traffic lights, s per pass.
    pub signals_s: f64,
    /// At a STOP sign from a side street of a two-way stop, s.
    pub stop_s: f64,
    /// At an all-way stop, s.
    pub all_way_stop_s: f64,
    /// Slowing down for a zebra crossing where people go first, s.
    pub zebra_s: f64,
    /// How long one person on the crossing holds a bus up, s.
    pub zebra_person_s: f64,
    /// People per hour across a junction's crossings where its setup gives none.
    pub people_per_hour: f64,
}

impl Default for JunctionWaits {
    fn default() -> Self {
        Self {
            signals_s: SIGNALS_WAIT_S,
            stop_s: STOP_WAIT_S,
            all_way_stop_s: ALL_WAY_STOP_WAIT_S,
            zebra_s: ZEBRA_WAIT_S,
            zebra_person_s: ZEBRA_PERSON_S,
            people_per_hour: CROSSING_PEOPLE_PER_HOUR,
        }
    }
}

impl JunctionWaits {
    /// Purpose: the wait at one zebra crossing: slowing down, and the people on it. With people
    /// arriving at random, a bus finds the crossing held a share `people × hold / 3600` of the time
    /// and then waits half a hold on average.
    pub fn zebra_wait_s(&self, people_per_hour: f64) -> f64 {
        let hold = self.zebra_person_s.max(0.0);
        self.zebra_s.max(0.0) + people_per_hour.max(0.0) * hold * hold / 7200.0
    }
}

/// Traffic control mapped on one node of the road graph.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct NodeControl {
    /// Traffic lights (or a crossing with lights).
    pub signals: bool,
    /// A STOP sign.
    pub stop: bool,
    /// The STOP sign is an all-way stop (`stop=all`).
    pub all_way: bool,
    /// The planner's main road of a two-way stop (OSM ways); empty: the biggest street there.
    pub main: Vec<i64>,
    /// A zebra crossing where people on foot go first.
    pub zebra: bool,
    /// People per hour across the crossings, as the planner set it.
    pub people: Option<f64>,
}

fn tag<'a>(t: &'a Tags, k: &str) -> Option<&'a str> {
    t.get(k).map(String::as_str)
}

fn is_signal(t: &Tags) -> bool {
    tag(t, "highway") == Some("traffic_signals")
        || tag(t, "crossing") == Some("traffic_signals")
        || tag(t, "crossing:signals") == Some("yes")
}

fn is_zebra(t: &Tags) -> bool {
    tag(t, "crossing") == Some("zebra")
        || tag(t, "crossing_ref") == Some("zebra")
        || tag(t, "crossing:markings") == Some("zebra")
        || (tag(t, "highway") == Some("crossing") && tag(t, "crossing") == Some("uncontrolled"))
}

impl NodeControl {
    /// Purpose: the control OSM (with the planner's setup applied) maps on a node.
    pub fn from_tags(t: &Tags) -> Self {
        Self {
            signals: is_signal(t),
            stop: tag(t, "highway") == Some("stop"),
            all_way: tag(t, "highway") == Some("stop") && tag(t, "stop") == Some("all"),
            main: tag(t, MAIN_TAG)
                .map(|v| v.split(';').filter_map(|w| w.trim().parse().ok()).collect())
                .unwrap_or_default(),
            zebra: is_zebra(t) || tag(t, ZEBRA_TAG) == Some("yes"),
            people: tag(t, PEOPLE_TAG).and_then(|v| v.parse().ok()),
        }
    }
}

/// Purpose: rank of a street's class for a two-way stop's main road, biggest first (as the GIS tab's
/// junction panel ranks them).
pub fn class_rank(tags: &Tags) -> u8 {
    const CLASSES: [&str; 9] = [
        "motorway",
        "trunk",
        "primary",
        "secondary",
        "tertiary",
        "unclassified",
        "residential",
        "living_street",
        "service",
    ];
    let hw = tag(tags, "highway").unwrap_or("");
    let hw = hw.strip_suffix("_link").unwrap_or(hw);
    CLASSES
        .iter()
        .position(|c| *c == hw)
        .map_or(0, |i| (CLASSES.len() - i) as u8)
}

/// A junction the planner set up in the GIS tab (`JunctionSetup`); missing parts keep what OSM maps.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct JunctionSetup {
    /// The junction's OSM nodes (osm2streets may merge several into one junction).
    pub nodes: Vec<i64>,
    /// Traffic lights or none, from setups saved before `control`.
    pub signals: Option<bool>,
    /// `signals`, `two_way_stop`, `all_way_stop` or `none`.
    pub control: Option<String>,
    /// A two-way stop's main road (OSM ways).
    pub main: Option<Vec<i64>>,
    /// Zebra crossings where people go first (`true`) or none (`false`).
    pub priority_crossings: Option<bool>,
    /// People per hour across its crossings.
    pub pedestrians_per_hour: Option<f64>,
}

/// Purpose: the nodes of the ways into a junction up to [`APPROACH_M`] out, never past the next junction.
fn approach_nodes(data: &OsmData, here: &[i64]) -> Vec<i64> {
    let pos: HashMap<i64, (f64, f64)> = data.nodes.iter().map(|n| (n.id, (n.lon, n.lat))).collect();
    let mut uses: HashMap<i64, usize> = HashMap::new();
    for w in &data.ways {
        let seen: HashSet<i64> = w.nodes.iter().copied().collect();
        for n in seen {
            *uses.entry(n).or_default() += 1;
        }
    }
    let mut near = Vec::new();
    for w in &data.ways {
        for (i, n) in w.nodes.iter().enumerate() {
            if !here.contains(n) {
                continue;
            }
            for step in [-1i64, 1] {
                let (mut j, mut d) = (i as i64, 0.0);
                while j + step >= 0 && ((j + step) as usize) < w.nodes.len() {
                    let (a, b) = (w.nodes[j as usize], w.nodes[(j + step) as usize]);
                    let (Some(pa), Some(pb)) = (pos.get(&a), pos.get(&b)) else {
                        break;
                    };
                    let proj = LocalProjection::new(pa.0, pa.1);
                    d += dist(proj.to_xy(pa.0, pa.1), proj.to_xy(pb.0, pb.1));
                    if d > APPROACH_M || uses.get(&b).copied().unwrap_or(0) > 1 {
                        break;
                    }
                    j += step;
                    near.push(b);
                }
            }
        }
    }
    near
}

/// Purpose: write the planner's junction setups into the OSM data before the road graph is built: a
/// junction with a control set loses the lights and STOP signs mapped on it and on its approaches and
/// gets the planner's; one with priority crossings set loses OSM's zebras there and gets them only when
/// they are on. Junctions the planner left alone keep OSM's tags.
/// Side effects: changes node tags of `data`.
pub fn apply_junction_setups(data: &mut OsmData, setups: &[JunctionSetup]) {
    let index: HashMap<i64, usize> = data
        .nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (n.id, i))
        .collect();
    for s in setups {
        let here: Vec<i64> = s
            .nodes
            .iter()
            .copied()
            .filter(|n| index.contains_key(n))
            .collect();
        if here.is_empty() {
            continue;
        }
        let near = approach_nodes(data, &here);
        let all: Vec<i64> = here.iter().chain(near.iter()).copied().collect();
        let control = s
            .control
            .as_deref()
            .filter(|c| matches!(*c, "signals" | "two_way_stop" | "all_way_stop" | "none"));
        // Lights alone (setups saved before controls): only the lights change.
        let lights_only = control.is_none().then_some(s.signals).flatten();
        if control.is_some() || lights_only.is_some() {
            for id in &all {
                let t = &mut data.nodes[index[id]].tags;
                if tag(t, "highway") == Some("traffic_signals") {
                    t.remove("highway");
                }
                if tag(t, "crossing") == Some("traffic_signals") {
                    t.insert("crossing".into(), "uncontrolled".into());
                }
                t.remove("crossing:signals");
                if control.is_some() && tag(t, "highway") == Some("stop") {
                    t.remove("highway");
                    t.remove("stop");
                }
            }
            let signals = control == Some("signals") || lights_only == Some(true);
            for id in &here {
                let t = &mut data.nodes[index[id]].tags;
                if signals {
                    t.insert("highway".into(), "traffic_signals".into());
                } else if control == Some("two_way_stop") {
                    t.insert("highway".into(), "stop".into());
                    t.remove("stop");
                    let main = s.main.clone().unwrap_or_default();
                    if !main.is_empty() {
                        let ways: Vec<String> = main.iter().map(i64::to_string).collect();
                        t.insert(MAIN_TAG.into(), ways.join(";"));
                    }
                } else if control == Some("all_way_stop") {
                    t.insert("highway".into(), "stop".into());
                    t.insert("stop".into(), "all".into());
                }
            }
        }
        if let Some(on) = s.priority_crossings {
            for id in &all {
                let t = &mut data.nodes[index[id]].tags;
                if is_zebra(t) {
                    t.remove("crossing_ref");
                    t.remove("crossing:markings");
                    t.insert("crossing".into(), "unmarked".into());
                }
                t.remove(ZEBRA_TAG);
            }
            if on {
                for id in &here {
                    data.nodes[index[id]]
                        .tags
                        .insert(ZEBRA_TAG.into(), "yes".into());
                }
            }
        }
        if let Some(p) = s
            .pedestrians_per_hour
            .filter(|p| p.is_finite() && *p >= 0.0)
        {
            for id in &all {
                let t = &mut data.nodes[index[id]].tags;
                if here.contains(id) || is_zebra(t) {
                    t.insert(PEOPLE_TAG.into(), p.to_string());
                }
            }
        }
    }
}

/// The waits at junctions on a route: how many of each, and the expected time they add.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct JunctionWaitView {
    /// Traffic lights passed.
    pub signals: usize,
    /// STOP signs of two-way stops the bus stops at (from a side street).
    pub stops: usize,
    /// All-way stops.
    pub all_way_stops: usize,
    /// Zebra crossings where people go first.
    pub zebras: usize,
    /// Expected wait at all of them, s.
    pub wait_s: f64,
}

impl JunctionWaitView {
    /// Purpose: add the waits of another route (`times` passes of it).
    pub fn add(&mut self, o: &JunctionWaitView, times: usize) {
        self.signals += o.signals * times;
        self.stops += o.stops * times;
        self.all_way_stops += o.all_way_stops * times;
        self.zebras += o.zebras * times;
        self.wait_s += o.wait_s * times as f64;
    }
}

/// Purpose: whether a node is a junction: streets lead from it to at least three other nodes.
pub(crate) fn is_junction(g: &RoadGraph, n: u32) -> bool {
    let mut next: HashSet<u32> = HashSet::new();
    for &a in &g.out[n as usize] {
        next.insert(g.arcs[a as usize].to);
    }
    for &a in &g.inc[n as usize] {
        next.insert(g.arcs[a as usize].from);
    }
    next.len() >= 3
}

/// Purpose: whether a bus coming in on `arc` gives way at the two-way stop at `node`: it is not on the
/// planner's main road, or (without one) not on the biggest street class there.
fn from_side_street(g: &RoadGraph, node: u32, arc: u32) -> bool {
    let c = &g.nodes[node as usize].control;
    let a = &g.arcs[arc as usize];
    if !c.main.is_empty() {
        return !c.main.contains(&a.way);
    }
    let top = g.out[node as usize]
        .iter()
        .chain(g.inc[node as usize].iter())
        .map(|&x| g.arcs[x as usize].rank)
        .max()
        .unwrap_or(0);
    // Streets all of one class: nothing says which go first, so every one stops.
    let all_equal = g.out[node as usize]
        .iter()
        .chain(g.inc[node as usize].iter())
        .all(|&x| g.arcs[x as usize].rank == top);
    all_equal || a.rank < top
}

/// Purpose: the expected waits at the junctions a route passes (the nodes between its arcs).
/// Inputs: the graph, the route and the waits per control.
pub fn path_waits(g: &RoadGraph, path: &Path, w: &JunctionWaits) -> JunctionWaitView {
    let mut out = JunctionWaitView::default();
    // The nodes passed, with the arc the bus comes in on and the distance along the route.
    let mut passed: Vec<(u32, u32, f64)> = Vec::new();
    let mut pos = 0.0;
    for (i, &a) in path.arcs.iter().enumerate() {
        if i + 1 == path.arcs.len() {
            break;
        }
        if i > 0 {
            pos += g.arcs[a as usize].length_m;
        }
        passed.push((g.arcs[a as usize].to, a, pos));
    }
    let junction: Vec<bool> = passed.iter().map(|p| is_junction(g, p.0)).collect();
    let within = |k: usize, ahead: bool, behind: bool, f: &dyn Fn(usize) -> bool| {
        passed.iter().enumerate().any(|(j, p)| {
            let d = p.2 - passed[k].2;
            ((ahead && (0.0..=APPROACH_M).contains(&d))
                || (behind && (-APPROACH_M..=0.0).contains(&d)))
                && f(j)
        })
    };
    let near_signals = |k: usize| {
        passed.iter().any(|p| {
            (p.2 - passed[k].2).abs() <= SAME_PLACE_M && g.nodes[p.0 as usize].control.signals
        })
    };
    let (mut last_signal, mut last_stop, mut last_zebra) =
        (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for (k, &(n, arc, at)) in passed.iter().enumerate() {
        let c = &g.nodes[n as usize].control;
        if c.signals && at - last_signal > SAME_PLACE_M {
            out.signals += 1;
            out.wait_s += w.signals_s;
            last_signal = at;
        }
        if c.stop && at - last_stop > SAME_PLACE_M {
            // On the junction: the side streets stop (all at an all-way stop). Before it: the
            // street it is mapped on stops, in the direction of the junction.
            let applies = if junction[k] {
                c.all_way || from_side_street(g, n, arc)
            } else {
                within(k, true, false, &|j| junction[j])
            };
            if applies {
                if c.all_way {
                    out.all_way_stops += 1;
                    out.wait_s += w.all_way_stop_s;
                } else {
                    out.stops += 1;
                    out.wait_s += w.stop_s;
                }
                last_stop = at;
            }
        }
        if c.zebra
            && at - last_zebra > SAME_PLACE_M
            && (junction[k] || within(k, true, true, &|j| junction[j]))
            && !near_signals(k)
        {
            let people = c
                .people
                .or_else(|| {
                    passed
                        .iter()
                        .filter(|p| (p.2 - at).abs() <= APPROACH_M)
                        .find_map(|p| g.nodes[p.0 as usize].control.people)
                })
                .unwrap_or(w.people_per_hour);
            out.zebras += 1;
            out.wait_s += w.zebra_wait_s(people);
            last_zebra = at;
        }
    }
    out
}
