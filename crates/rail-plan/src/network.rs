//! Whole-network check of the service lines on the drawn track: the operational and capacity
//! layers of a network check, after the layout rules the design tool checks on every build
//! (`rail_design`: track ends, double track through stations, platforms, sidings).
//!
//! - **Layer 2, per line** ([`check_lines`], on the topology export before planning): whether each
//!   line has a way through its stops in both directions that keeps to the track of its direction
//!   on double track, whether its trains can turn at each terminal (arrive on one track, leave on
//!   the other), whether a faster line sharing its track has a station with a second track where a
//!   slower train can wait to be passed. Timetable studies check these before planning (OpenTrack,
//!   RailSys, LUKS); here they come from the track graph alone.
//! - **Layer 2, from the day's plan** ([`plan_findings`]): overnight stabling places against the
//!   trains the lines need, and terminal waits longer than the planner lets a train stand in its
//!   platform.
//! - **Layer 3, capacity** ([`plan_findings`]): UIC 406 capacity consumption of each line section
//!   between two stations, with all trains of all lines compressed hour by hour, against the
//!   recommended limit (`capacity.occupancy_limit_share`).
//!
//! The running direction of each double-track line comes from the export's `running` (the
//! drawing's directions, right-hand running when unset). A path may run up to
//! [`AGAINST_TOLERANCE_M`] against it in one stretch, as a train crossing over in a station throat
//! does.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, BinaryHeap, HashMap};

use engine_msg::{msg, Msg};
use rail_model::{Model, TdsId};
use serde::{Deserialize, Serialize};

use crate::service::{mode_priority, LineReport, ServiceLine};
use crate::{compress, route_steps, LineSpec, Plan, RunKind};

/// Longest stretch a path may run against the direction of its track, m: the crossover and the
/// track between it and the platform at a terminal (as the planner's own tolerance).
pub const AGAINST_TOLERANCE_M: f64 = 500.0;

/// Cost per metre run against the direction of the track, in metres of track: a path takes a
/// long way round before it runs against the other direction.
const AGAINST_PENALTY: f64 = 50.0;

/// One finding of the network check.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Finding {
    /// Layer: 2 operation of the lines, 3 capacity (layer 1 is the design's own checks).
    pub layer: u8,
    /// `error`, `warning` or `info`.
    pub severity: &'static str,
    /// The finding in English.
    pub text: String,
    /// The same as a message, for the app to show in the user's language.
    pub msg: Msg,
    /// Document id of the station or track it is about, to show it on the map.
    pub ref_id: Option<u32>,
    /// Id of the service line it is about, so the app can open the line (left out when none).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<String>,
    /// Planned trips that could not run because of it, so the app can list the costliest first.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trips_lost: Option<usize>,
}

impl Finding {
    fn new(layer: u8, severity: &'static str, msg: Msg, ref_id: Option<u32>) -> Self {
        Self {
            layer,
            severity,
            text: msg.english(),
            msg,
            ref_id,
            line: None,
            trips_lost: None,
        }
    }
}

/// Purpose: the drawn track a train detection section lies on, from the section's id (`t<track>`,
/// `t<track>.<n>` or `t<track>/<n>`). Output: the track's document id; None for any other section.
fn track_of_tds(id: &str) -> Option<u32> {
    id.strip_prefix('t').and_then(leading_id)
}

/// Purpose: the drawn element a train detection section lies on: the track of a line section
/// (`t<track>…`), the station of a station track (`s<station>.<n>…`) or the switch of a switch's
/// legs (`w<switch>.<n>…`). Output: its document id; None for any other section.
fn element_of_tds(id: &str) -> Option<u32> {
    track_of_tds(id).or_else(|| {
        id.strip_prefix('s')
            .or_else(|| id.strip_prefix('w'))
            .and_then(leading_id)
    })
}

/// Purpose: the number at the start of a section id's rest, up to its first `.`, `/` or `#`.
fn leading_id(rest: &str) -> Option<u32> {
    rest.split(['.', '/', '#']).next()?.parse::<u32>().ok()
}

// ---------------------------------------------------------------------------------------------
// The track graph of the topology export.

#[derive(Deserialize)]
struct Topo {
    #[serde(default)]
    sections: Vec<TSection>,
    #[serde(default)]
    links: Vec<TLink>,
    #[serde(default)]
    platform_edges: Vec<TEdge>,
}

#[derive(Deserialize)]
struct TSection {
    id: String,
    length_m: f64,
    #[serde(rename = "use", default)]
    usage: String,
    source: TSource,
    #[serde(default)]
    running: Option<String>,
}

#[derive(Deserialize)]
struct TSource {
    kind: String,
    #[serde(rename = "ref")]
    id: u32,
}

#[derive(Deserialize)]
struct TLink {
    a: TEnd,
    b: TEnd,
}

#[derive(Deserialize)]
struct TEnd {
    section: String,
    end: String,
}

#[derive(Deserialize)]
struct TEdge {
    station: u32,
    station_name: String,
    section: String,
}

/// A section of the graph.
struct Sec {
    len: f64,
    /// Running direction: 1 up only, -1 down only, 0 both.
    running: i8,
    storage: bool,
    /// Station of a station track with a platform.
    platform_of: Option<u32>,
    /// Document track of a track section.
    track: Option<u32>,
}

/// The sections and how they join: from (section, end 0 `from` / 1 `to`) to the section ends a
/// train may run on into.
struct Graph {
    secs: Vec<Sec>,
    next: HashMap<(usize, u8), Vec<(usize, u8)>>,
    /// Platform sections by station id.
    platforms: BTreeMap<u32, Vec<usize>>,
    names: BTreeMap<u32, String>,
}

/// A train on a section: section and direction (0 from `from` to `to`, 1 back).
type State = (usize, u8);

impl Graph {
    fn parse(json: &str) -> Result<Graph, Msg> {
        let t: Topo = serde_json::from_str(json)
            .map_err(|e| msg!("rail.model.topology_unreadable", error = e.to_string()))?;
        let index: HashMap<&str, usize> = t
            .sections
            .iter()
            .enumerate()
            .map(|(i, s)| (s.id.as_str(), i))
            .collect();
        let mut platforms: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
        let mut platform_of: HashMap<usize, u32> = HashMap::new();
        let mut names = BTreeMap::new();
        for e in &t.platform_edges {
            names.insert(e.station, e.station_name.clone());
            if let Some(&i) = index.get(e.section.as_str()) {
                if platform_of.insert(i, e.station).is_none() {
                    platforms.entry(e.station).or_default().push(i);
                }
            }
        }
        let secs = t
            .sections
            .iter()
            .enumerate()
            .map(|(i, s)| Sec {
                len: s.length_m.max(0.0),
                running: match s.running.as_deref() {
                    Some("up") => 1,
                    Some("down") => -1,
                    _ => 0,
                },
                storage: s.usage == "storage",
                platform_of: platform_of.get(&i).copied(),
                track: (s.source.kind == "track").then_some(s.source.id),
            })
            .collect();
        let end = |e: &TEnd| -> Option<(usize, u8)> {
            let i = *index.get(e.section.as_str())?;
            Some((i, u8::from(e.end == "to")))
        };
        let mut next: HashMap<(usize, u8), Vec<(usize, u8)>> = HashMap::new();
        for l in &t.links {
            if let (Some(a), Some(b)) = (end(&l.a), end(&l.b)) {
                next.entry(a).or_default().push(b);
                next.entry(b).or_default().push(a);
            }
        }
        Ok(Graph {
            secs,
            next,
            platforms,
            names,
        })
    }

    /// Purpose: how far a train runs against the direction of the track on a section, m.
    fn against(&self, (i, d): State) -> f64 {
        let s = &self.secs[i];
        match (s.running, d) {
            (1, 1) | (-1, 0) => s.len,
            _ => 0.0,
        }
    }

    /// Purpose: the sections a train on `st` may run on into next, with their direction.
    fn successors(&self, (i, d): State) -> impl Iterator<Item = State> + '_ {
        // Leaving by the `to` end when running up, by `from` when running down.
        let exit = if d == 0 { 1 } else { 0 };
        self.next
            .get(&(i, exit))
            .into_iter()
            .flatten()
            .filter(|(j, _)| !self.secs[*j].storage)
            // Entering at `from` runs up.
            .map(|&(j, e)| (j, if e == 0 { 0 } else { 1 }))
    }

    fn name(&self, station: u32) -> String {
        self.names
            .get(&station)
            .cloned()
            .unwrap_or_else(|| format!("{station}"))
    }
}

/// A way through a list of stops.
struct Way {
    /// Sections in order, with where each stop was made (index into `steps`).
    steps: Vec<State>,
    /// Index into `steps` of each stop.
    stops: Vec<usize>,
}

impl Way {
    /// Purpose: the stretches run against the direction of the track, longer than the tolerance:
    /// (first step, last step, length m).
    fn against(&self, g: &Graph) -> Vec<(usize, usize, f64)> {
        // A stretch runs on over station tracks and switch legs, which have no direction, and ends
        // where the way is back on the track of its direction.
        let mut out = Vec::new();
        let mut cur: Option<(usize, usize, f64)> = None;
        for (k, &st) in self.steps.iter().enumerate() {
            let a = g.against(st);
            if a > 0.0 {
                let c = cur.get_or_insert((k, k, 0.0));
                c.1 = k;
                c.2 += a;
            } else if g.secs[st.0].running != 0 {
                out.extend(cur.take());
            }
        }
        out.extend(cur);
        out.retain(|c| c.2 > AGAINST_TOLERANCE_M);
        out
    }

    /// Purpose: the stations whose platform tracks the way runs over, in order, without repeats.
    fn stations(&self, g: &Graph) -> Vec<u32> {
        let mut out: Vec<u32> = Vec::new();
        for &(i, _) in &self.steps {
            if let Some(s) = g.secs[i].platform_of {
                if out.last() != Some(&s) {
                    out.push(s);
                }
            }
        }
        out
    }
}

#[derive(PartialEq)]
struct Item(f64, State, usize);
impl Eq for Item {}
impl PartialOrd for Item {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Item {
    fn cmp(&self, o: &Self) -> Ordering {
        o.0.total_cmp(&self.0)
            .then_with(|| o.1.cmp(&self.1))
            .then_with(|| o.2.cmp(&self.2))
    }
}

/// Purpose: the cheapest way from a platform of the first stop through each further stop in
/// order (each a set of platform sections it may stop on), counting track run against its
/// direction [`AGAINST_PENALTY`] times. Trains do not reverse on the way.
/// Output: the way, or None when no track joins the stops.
fn find_way(g: &Graph, stops: &[Vec<usize>]) -> Option<Way> {
    let n = stops.len();
    if n < 2 {
        return None;
    }
    // State plus the number of stops made so far.
    type Key = (State, usize);
    let mut best: HashMap<Key, f64> = HashMap::new();
    let mut parent: HashMap<Key, Key> = HashMap::new();
    let mut heap = BinaryHeap::new();
    for &p in &stops[0] {
        for d in 0..2u8 {
            best.insert(((p, d), 1), 0.0);
            heap.push(Item(0.0, (p, d), 1));
        }
    }
    let mut goal: Option<Key> = None;
    while let Some(Item(c, st, k)) = heap.pop() {
        if best.get(&(st, k)).is_some_and(|&b| c > b + 1e-9) {
            continue;
        }
        if k == n {
            goal = Some((st, k));
            break;
        }
        for nx in g.successors(st) {
            let s = &g.secs[nx.0];
            let cost = c + s.len + AGAINST_PENALTY * g.against(nx);
            let mut ks = vec![k];
            if stops[k].contains(&nx.0) {
                ks.push(k + 1);
            }
            for nk in ks {
                let key = (nx, nk);
                if best.get(&key).is_none_or(|&b| cost < b - 1e-9) {
                    best.insert(key, cost);
                    parent.insert(key, (st, k));
                    heap.push(Item(cost, nx, nk));
                }
            }
        }
    }
    let mut key = goal?;
    let mut rev: Vec<Key> = vec![key];
    while let Some(&p) = parent.get(&key) {
        rev.push(p);
        key = p;
    }
    rev.reverse();
    let steps: Vec<State> = rev.iter().map(|k| k.0).collect();
    let mut stops_at = vec![0];
    for w in 1..rev.len() {
        if rev[w].1 > rev[w - 1].1 {
            stops_at.push(w);
        }
    }
    Some(Way {
        steps,
        stops: stops_at,
    })
}

/// Purpose: whether a way through the stops keeps to the direction of its track.
fn keeps_to_track(g: &Graph, stops: &[Vec<usize>]) -> Option<bool> {
    find_way(g, stops).map(|w| w.against(g).is_empty())
}

/// Purpose: a list of names as text: "A", "A and B", "A, B and C".
fn names(list: &[String]) -> engine_msg::Arg {
    match list {
        [] => engine_msg::Arg::Text(String::new()),
        [one] => engine_msg::Arg::Text(one.clone()),
        [rest @ .., last] => msg!("rail.check.and", a = rest.join(", "), b = last.clone()).into(),
    }
}

fn km(m: f64) -> String {
    if m >= 1000.0 {
        format!("{:.1} km", m / 1000.0)
    } else {
        format!("{:.0} m", m)
    }
}

fn station_id(s: &str) -> Option<u32> {
    s.strip_prefix("st")?.parse().ok()
}

/// Lines running against the track of their direction between two stops: the lines, the longest
/// stretch (m) and the track it is mostly on.
type Against = (Vec<String>, f64, Option<u32>);
/// Lines turning at a terminal: the lines, the platforms where trains of all of them can turn, and
/// the trains an hour times their turn-back time (s).
type Terminal = (Vec<String>, Option<BTreeSet<usize>>, f64);
/// A line section's busiest hour: consumption over the limit, consumption, hour, trains, limit, the
/// two station groups and the drawn track most of it lies on.
type SectionRow = (f64, f64, u32, usize, f64, u32, u32, Option<u32>);

/// Purpose: the operational checks of each line on the track (layer 2) before planning: a way
/// through its stops in both directions that keeps to the track of its direction, trains turning at
/// each terminal on another track than they came in on, and stations where a slower train can wait
/// for a faster line sharing its track.
/// Inputs: the topology export (JSON text) and the day's service lines.
/// Output: the findings, plain-language warnings; Err when the export cannot be read.
pub fn check_lines(topology_json: &str, lines: &[ServiceLine]) -> Result<Vec<Finding>, Msg> {
    let g = Graph::parse(topology_json)?;
    let mut out = Vec::new();
    // Each line's stops as station ids, those without platforms left out.
    let stops: Vec<Vec<u32>> = lines
        .iter()
        .map(|l| {
            l.stations
                .iter()
                .filter_map(|s| station_id(s))
                .filter(|s| g.platforms.contains_key(s))
                .collect()
        })
        .collect();
    let plats = |s: u32| g.platforms.get(&s).cloned().unwrap_or_default();

    // (1) Both directions on their own track. Found per line and direction; the same stretch for
    // several lines is one finding.
    // (from, to) -> (lines, length, track it is mostly on)
    let mut against: BTreeMap<(u32, u32), Against> = BTreeMap::new();
    // Each line's ways, by direction, for the overtaking check.
    let mut ways: Vec<[Option<Way>; 2]> = Vec::new();
    for (li, l) in lines.iter().enumerate() {
        let mut both: [Option<Way>; 2] = [None, None];
        for (dir, slot) in both.iter_mut().enumerate() {
            let mut st = stops[li].clone();
            if dir == 1 {
                st.reverse();
            }
            if st.len() < 2 {
                continue;
            }
            let calls: Vec<Vec<usize>> = st.iter().map(|&s| plats(s)).collect();
            let Some(w) = find_way(&g, &calls) else {
                continue;
            };
            for (a, b, len) in w.against(&g) {
                // The stops around the stretch.
                let from = w.stops.iter().rposition(|&k| k <= a).unwrap_or(0);
                let to = w
                    .stops
                    .iter()
                    .position(|&k| k >= b)
                    .unwrap_or(st.len() - 1)
                    .max(from + 1)
                    .min(st.len() - 1);
                // The track it is mostly on.
                let mut by: BTreeMap<u32, f64> = BTreeMap::new();
                for &s in &w.steps[a..=b] {
                    if let Some(t) = g.secs[s.0].track {
                        *by.entry(t).or_default() += g.against(s);
                    }
                }
                let track = by.iter().max_by(|x, y| x.1.total_cmp(y.1)).map(|(t, _)| *t);
                let e = against
                    .entry((st[from], st[to]))
                    .or_insert((Vec::new(), 0.0, track));
                if !e.0.contains(&l.name) {
                    e.0.push(l.name.clone());
                }
                if len > e.1 {
                    e.1 = len;
                    e.2 = track;
                }
            }
            *slot = Some(w);
        }
        ways.push(both);
    }
    for ((from, to), (ls, len, track)) in against {
        out.push(Finding::new(
            2,
            "warning",
            msg!(
                "rail.check.against",
                lines = names(&ls),
                from = g.name(from),
                to = g.name(to),
                length = km(len)
            ),
            track,
        ));
    }

    // (2) Turning at the terminals: a platform where trains from the line's next stop arrive and
    // leave again, each on the track of its direction.
    // Terminal -> (lines, platforms trains of all of them can turn in, trains an hour × turn-back s)
    let mut terminals: BTreeMap<u32, Terminal> = BTreeMap::new();
    let mut turn_cache: HashMap<(u32, usize), bool> = HashMap::new();
    for (li, l) in lines.iter().enumerate() {
        let st = &stops[li];
        if st.len() < 2 {
            continue;
        }
        for (t, nb) in [(st[0], st[1]), (st[st.len() - 1], st[st.len() - 2])] {
            if t == nb {
                continue;
            }
            let near = plats(nb);
            let mut turning = BTreeSet::new();
            let mut reached = false;
            for p in plats(t) {
                let ok = *turn_cache.entry((nb, p)).or_insert_with(|| {
                    let arrive = keeps_to_track(&g, &[near.clone(), vec![p]]);
                    let leave = keeps_to_track(&g, &[vec![p], near.clone()]);
                    arrive == Some(true) && leave == Some(true)
                });
                reached |= ok || find_way(&g, &[near.clone(), vec![p]]).is_some();
                if ok {
                    turning.insert(p);
                }
            }
            if !reached {
                continue;
            }
            let e = terminals.entry(t).or_insert((Vec::new(), None, 0.0));
            if !e.0.contains(&l.name) {
                e.0.push(l.name.clone());
                let headway = l.peak_headway_s.min(l.offpeak_headway_s);
                if headway > 0.0 {
                    let turnback = l.turnback_s.unwrap_or(0.0).max(0.0);
                    e.2 += 3600.0 / headway * turnback;
                }
            }
            e.1 = Some(match e.1.take() {
                Some(s) => s.union(&turning).copied().collect(),
                None => turning,
            });
        }
    }
    for (t, (ls, turning, busy_s)) in terminals {
        let turning = turning.unwrap_or_default();
        let m = if turning.is_empty() {
            msg!(
                "rail.check.no_turning_platform",
                lines = names(&ls),
                station = g.name(t)
            )
        } else if turning.len() == 1 && ls.len() > 1 {
            msg!(
                "rail.check.one_turning_platform",
                lines = names(&ls),
                station = g.name(t)
            )
        } else if busy_s > 3600.0 * turning.len() as f64 {
            msg!(
                "rail.check.turning_platforms_busy",
                lines = names(&ls),
                station = g.name(t),
                count = turning.len().to_string(),
                minutes = format!("{:.0}", busy_s / 60.0)
            )
        } else {
            continue;
        };
        out.push(Finding::new(2, "warning", m, Some(t)));
    }

    // (3) Overtaking: where a faster line shares the track of a slower one over three stations or
    // more, a station between where the slower train can wait on a second track of its direction.
    let runs: Vec<(usize, Vec<u32>)> = ways
        .iter()
        .enumerate()
        .flat_map(|(li, w)| w.iter().flatten().map(move |w| (li, w)))
        .map(|(li, w)| (li, w.stations(&g)))
        .collect();
    let mut loop_cache: HashMap<(u32, u32, u32), bool> = HashMap::new();
    // (fast, slow, first, last) -> directions without a place to pass
    let mut lacking: BTreeMap<(usize, usize, u32, u32), Vec<u32>> = BTreeMap::new();
    for (ai, (la, sa)) in runs.iter().enumerate() {
        for (lb, sb) in runs.iter().skip(ai + 1) {
            if la == lb {
                continue;
            }
            let Some(shared) = longest_shared(sa, sb) else {
                continue;
            };
            if shared.len() < 3 {
                continue;
            }
            let stops_on = |li: usize| shared.iter().filter(|s| stops[li].contains(s)).count();
            let (a, b) = (&lines[*la], &lines[*lb]);
            let faster = |x: &ServiceLine, xi: usize, y: &ServiceLine, yi: usize| {
                let (px, py) = (mode_priority(&x.mode), mode_priority(&y.mode));
                px > py
                    || (px == py && stops_on(xi) < stops_on(yi))
                    || (px == py
                        && stops_on(xi) == stops_on(yi)
                        && x.vehicle.top_speed_kmh > y.vehicle.top_speed_kmh * 1.1)
            };
            let (fast, slow) = if faster(a, *la, b, *lb) {
                (*la, *lb)
            } else if faster(b, *lb, a, *la) {
                (*lb, *la)
            } else {
                continue;
            };
            let has_loop = shared.windows(3).any(|w| {
                *loop_cache.entry((w[0], w[1], w[2])).or_insert_with(|| {
                    let ok = plats(w[1])
                        .into_iter()
                        .filter(|&p| {
                            keeps_to_track(&g, &[plats(w[0]), vec![p], plats(w[2])]) == Some(true)
                        })
                        .count();
                    ok >= 2
                })
            });
            if has_loop {
                continue;
            }
            let (first, last) = (shared[0], shared[shared.len() - 1]);
            // One entry per pair and stretch, whichever way it is run.
            let key = (fast, slow, first.min(last), first.max(last));
            let e = lacking.entry(key).or_default();
            if !e.contains(&last) {
                e.push(last);
            }
        }
    }
    for ((fast, slow, a, b), towards) in lacking {
        let (f, s) = (&lines[fast].name, &lines[slow].name);
        let m = if towards.len() > 1 {
            msg!(
                "rail.check.no_overtaking",
                fast = f.clone(),
                slow = s.clone(),
                from = g.name(a),
                to = g.name(b)
            )
        } else {
            let to = towards[0];
            let from = if to == a { b } else { a };
            msg!(
                "rail.check.no_overtaking_towards",
                fast = f.clone(),
                slow = s.clone(),
                from = g.name(from),
                to = g.name(to)
            )
        };
        out.push(Finding::new(2, "warning", m, None));
    }
    Ok(out)
}

/// Purpose: the longest run of stations two ways pass in the same order.
fn longest_shared(a: &[u32], b: &[u32]) -> Option<Vec<u32>> {
    let mut best: Option<(usize, usize)> = None;
    for i in 0..a.len() {
        for j in 0..b.len() {
            let mut k = 0;
            while i + k < a.len() && j + k < b.len() && a[i + k] == b[j + k] {
                k += 1;
            }
            if k > best.map_or(0, |b| b.1) {
                best = Some((i, k));
            }
        }
    }
    best.map(|(i, k)| a[i..i + k].to_vec())
}

// ---------------------------------------------------------------------------------------------
// From the day's plan.

/// Purpose: the UIC 406 recommended limit of capacity consumption in the peak hour for a mode
/// (`capacity.occupancy_limit_share`, central values): 85 % on dedicated suburban lines (metro,
/// commuter rail), 75 % on mixed-traffic lines.
pub fn occupancy_limit(mode: &str) -> f64 {
    match mode {
        "metro" | "commuter_rail" | "tram" | "light_rail" => 0.85,
        _ => 0.75,
    }
}

fn clock_hour(h: u32) -> String {
    format!("{:02}:00–{:02}:00", h % 24, (h + 1) % 24)
}

fn percent(x: f64) -> String {
    format!("{:.0} %", x * 100.0)
}

/// Purpose: the checks that need the day's plan: overnight stabling places against the trains the
/// lines need (layer 2), terminal waits longer than the longest a train may stand in its platform
/// (layer 2), and the UIC 406 capacity consumption of each line section between two stations with
/// all trains (layer 3).
/// Inputs: the model, the plan, the lines and their specs and reports (input order), the longest
/// wait in a terminal (s) and the minimum buffer time between trains (s).
/// Output: the findings.
pub fn plan_findings(
    m: &Model,
    p: &Plan,
    lines: &[ServiceLine],
    specs: &[LineSpec],
    reports: &[LineReport],
    max_idle_s: f64,
    min_buffer_s: f64,
) -> Vec<Finding> {
    let mut out = Vec::new();
    // Trains each line needs in the peak, from its running times: the round trip with the
    // turn-back at both ends over the headway.
    let mut needed = 0usize;
    let mut waits: Vec<(String, f64)> = Vec::new();
    for ((l, s), r) in lines.iter().zip(specs).zip(reports) {
        let (Some(out_s), Some(ret_s)) = (r.outbound_s.or(r.return_s), r.return_s.or(r.outbound_s))
        else {
            continue;
        };
        let round = out_s + ret_s;
        let turn = 2.0 * s.turnback_s.max(0.0);
        if l.peak_headway_s > 0.0 {
            needed += ((round + turn) / l.peak_headway_s).ceil() as usize;
        }
        let h = l.offpeak_headway_s;
        if h > 0.0 && l.last_s - l.first_s > 2.0 * h {
            let trains = ((round + turn) / h).ceil();
            let wait = (trains * h - round) / 2.0;
            if wait > max_idle_s + 60.0 {
                waits.push((l.name.clone(), wait));
            }
        }
    }
    // Overnight places: each storage track holds as many of the longest trains as fit.
    let longest = specs
        .iter()
        .map(|s| s.train.length_m)
        .fold(0.0f64, f64::max);
    if longest > 0.0 && needed > 0 {
        let mut by_track: BTreeMap<String, f64> = BTreeMap::new();
        for t in m
            .tracks
            .iter()
            .filter(|t| t.usage == rail_model::TrackUse::Storage)
        {
            let base = t.id.split('/').next().unwrap_or(&t.id);
            let drawn = base.split('.').next().unwrap_or(base).to_string();
            *by_track.entry(drawn).or_default() += t.length_m;
        }
        let gap = crate::PlanParams::default().stabling_gap_m;
        let places: usize = by_track
            .values()
            .map(|len| ((len + gap) / (longest + gap)).floor() as usize)
            .sum();
        if places < needed {
            let m = if by_track.is_empty() {
                msg!("rail.check.no_stabling", trains = needed.to_string())
            } else {
                msg!(
                    "rail.check.stabling_short",
                    trains = needed.to_string(),
                    places = places.to_string(),
                    tracks = by_track.len().to_string()
                )
            };
            // Too few places is an error (Homlo, 14 Dec, O91); no storage track at all is a
            // design where trains stand in the platforms overnight, so it stays a warning.
            let severity = if by_track.is_empty() {
                "warning"
            } else {
                "error"
            };
            out.push(Finding::new(2, severity, m, None));
        }
    }
    // Trips that could not run are an error of the timetable, not a note (O91: 83 trips not run
    // while the result said "0 errors").
    // Where trips were held up by other trains: the drawn track, station or switch of each
    // blocking section, with how many trips it cost and of which lines, so the costliest place
    // can be shown first.
    let mut held: BTreeMap<u32, (usize, Vec<String>)> = BTreeMap::new();
    for (l, r) in lines.iter().zip(reports) {
        if !r.unplaced.is_empty() {
            // With the line's id, so choosing the check opens the line (it opened nothing before).
            out.push(Finding {
                line: Some(l.id.clone()),
                trips_lost: Some(r.unplaced.len()),
                ..Finding::new(
                    2,
                    "error",
                    msg!(
                        "rail.check.trips_not_run",
                        line = &l.name,
                        count = r.unplaced.len().to_string(),
                        planned = (r.trips + r.unplaced.len()).to_string()
                    ),
                    None,
                )
            });
        }
        for u in &r.unplaced {
            let Some(place) = u.section.as_deref().and_then(element_of_tds) else {
                continue;
            };
            let e = held.entry(place).or_default();
            e.0 += 1;
            if !e.1.contains(&l.name) {
                e.1.push(l.name.clone());
            }
        }
    }
    let mut held: Vec<(u32, (usize, Vec<String>))> = held.into_iter().collect();
    held.sort_by(|a, b| b.1 .0.cmp(&a.1 .0).then(a.0.cmp(&b.0)));
    for (place, (count, ls)) in held {
        out.push(Finding {
            trips_lost: Some(count),
            ..Finding::new(
                2,
                "warning",
                msg!(
                    "rail.check.trips_held_here",
                    count = count.to_string(),
                    lines = names(&ls)
                ),
                Some(place),
            )
        });
    }
    if !waits.is_empty() {
        let longest_wait = waits.iter().map(|w| w.1).fold(0.0, f64::max);
        let ls: Vec<String> = waits.into_iter().map(|w| w.0).collect();
        out.push(Finding::new(
            2,
            "info",
            msg!(
                "rail.check.long_terminal_waits",
                lines = names(&ls),
                minutes = format!("{:.0}", longest_wait / 60.0),
                limit = format!("{:.0}", max_idle_s / 60.0)
            ),
            None,
        ));
    }
    out.extend(section_capacity(m, p, lines, min_buffer_s));
    out
}

/// Purpose: UIC 406 capacity consumption of each line section between two stations, all trains
/// of the day compressed hour by hour; a warning for each section above the recommended limit of
/// the lines on it, else a note naming the busiest.
fn section_capacity(m: &Model, p: &Plan, lines: &[ServiceLine], min_buffer_s: f64) -> Vec<Finding> {
    // Station group of each platform track.
    let mut group_of: HashMap<usize, u32> = HashMap::new();
    for pf in &m.platforms {
        group_of.insert(pf.track, m.stations[pf.station as usize].group);
    }
    // Line sections: (group, group) in order of their ids -> sections between them, lines on it.
    let mut parts: BTreeMap<(u32, u32), (BTreeSet<TdsId>, BTreeSet<usize>)> = BTreeMap::new();
    for r in p.runs.iter().filter(|r| r.kind == RunKind::Service) {
        let Ok(steps) = route_steps(m, &r.run.routes) else {
            continue;
        };
        let mut at: Option<u32> = None;
        let mut between: BTreeSet<TdsId> = BTreeSet::new();
        for st in &steps {
            let pc = &m.pieces[st.piece as usize];
            match group_of.get(&pc.track) {
                Some(&g) => {
                    if let Some(a) = at.filter(|&a| a != g) {
                        if !between.is_empty() {
                            let e = parts.entry((a.min(g), a.max(g))).or_default();
                            e.0.extend(between.iter().copied());
                            e.1.insert(r.line);
                        }
                    }
                    if at != Some(g) {
                        between.clear();
                    }
                    at = Some(g);
                }
                None => {
                    if at.is_some() {
                        between.insert(pc.tds);
                    }
                }
            }
        }
    }
    let blocks = p.blocks();
    let (first_h, last_h) = p.runs.iter().fold((u32::MAX, 0u32), |(a, b), r| {
        (
            a.min((r.depart_s() / 3600.0).floor().max(0.0) as u32),
            b.max((r.arrive_s() / 3600.0).floor().max(0.0) as u32),
        )
    });
    // (consumption over the limit, consumption, hour, trains, limit, a, b, track)
    let mut over: Vec<SectionRow> = Vec::new();
    let mut busiest: Option<SectionRow> = None;
    for ((a, b), (tds, on)) in &parts {
        let limit = on
            .iter()
            .filter_map(|&li| lines.get(li))
            .map(|l| occupancy_limit(&l.mode))
            .fold(1.0, f64::min);
        let own: Vec<_> = blocks
            .iter()
            .copied()
            .filter(|bk| tds.contains(&bk.tds))
            .collect();
        if own.is_empty() || first_h > last_h {
            continue;
        }
        let mut worst: Option<(f64, u32, usize)> = None;
        for h in first_h..=last_h {
            let c = compress(&own, Some(tds), h as f64 * 3600.0, 3600.0, min_buffer_s);
            if c.shifts.len() < 2 {
                continue;
            }
            if worst.is_none_or(|w| c.consumption > w.0) {
                worst = Some((c.consumption, h, c.shifts.len()));
            }
        }
        let Some((c, h, n)) = worst else {
            continue;
        };
        // The drawn track most of the section lies on, to show it.
        let mut by: BTreeMap<u32, usize> = BTreeMap::new();
        for t in tds {
            if let Some(n) = track_of_tds(&m.tds[*t as usize].id) {
                *by.entry(n).or_default() += 1;
            }
        }
        let track = by.iter().max_by_key(|x| *x.1).map(|x| *x.0);
        let row = (c - limit, c, h, n, limit, *a, *b, track);
        if c > limit {
            over.push(row);
        }
        if busiest.is_none_or(|x| row.0 > x.0) {
            busiest = Some(row);
        }
    }
    let name = |g: u32| m.groups[g as usize].name.clone();
    over.sort_by(|x, y| y.0.total_cmp(&x.0));
    let mut out: Vec<Finding> = over
        .into_iter()
        .map(|(_, c, h, n, limit, a, b, track)| {
            // Over 100 % the trains do not fit in the hour at all: an error (O91); above the
            // recommended limit only, a warning.
            Finding::new(
                3,
                if c > 1.0 { "error" } else { "warning" },
                msg!(
                    "rail.check.capacity_over",
                    from = name(a),
                    to = name(b),
                    share = percent(c),
                    hour = clock_hour(h),
                    trains = n.to_string(),
                    limit = percent(limit)
                ),
                track,
            )
        })
        .collect();
    if out.is_empty() {
        if let Some((_, c, h, n, limit, a, b, track)) = busiest {
            out.push(Finding::new(
                3,
                "info",
                msg!(
                    "rail.check.capacity_busiest",
                    from = name(a),
                    to = name(b),
                    share = percent(c),
                    hour = clock_hour(h),
                    trains = n.to_string(),
                    limit = percent(limit)
                ),
                track,
            ));
        }
    }
    out
}
