//! Taking over stations and switches from OpenStreetMap with the lines of a take-over
//! ([`crate::takeover`]).
//!
//! The lines (taken with [`crate::takeover::Filter::through`], so that a line runs on through a
//! junction and the other ways there end on it) become tracks, stations and switches:
//!
//! - **Switches.** A line that ends on a node inside another line leaves it by a switch there:
//!   a turnout, or a double junction where a double track leaves a double track. A short line
//!   between the two tracks of one double track is a crossover instead of a track. Two turnouts
//!   at one node (an OSM three-way switch) become two turnouts one after the other, and are marked
//!   so that the planner checks them. A `railway=switch` node inside a line with no line leaving
//!   it becomes a turnout towards the OSM way that leaves there.
//! - **Stations.** A `railway=station` or `railway=halt` node within 100 m of a running line
//!   becomes a station on it, named from OSM. Its platforms come from the OSM platforms beside the
//!   line near it (`railway=platform`, `public_transport=platform`): their number, whether each is
//!   an island (tracks on both sides) and their length; untagged, from the tracks there and the
//!   mode's platform length. A line that leaves the line by switches on either side of the station
//!   and runs beside it (a passing loop) becomes a station track. A station never reaches past a
//!   switch or the line's end: its platforms are shortened to fit, and it is left out when they
//!   would be shorter than 30 m.
//! - **Slips.** Nodes tagged as single or double slips are listed, for the editor to put into the
//!   diamond crossings that the build finds there.
//!
//! Everything here is in the drawing's local metres. Stations, tracks and switches refer to each
//! other by their index in the plan; the editor gives them ids.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

use crate::existing::ExistingRail;
use crate::geom::{BBox, P2};
use crate::model::{Level, SwitchKind};
use crate::params::{defaults, RailMode};
use crate::proj::LocalTm;
use crate::station::{MAX_ISLAND_PLATFORMS, MAX_SIDE_PLATFORMS};
use crate::takeover::{dist_to, length, point_at, Chunked, Corner};

/// A station node is matched to a running line this near, m.
const STATION_NEAR_M: f64 = 100.0;
/// A platform belongs to a station when its middle is this near the station node, m …
const PLATFORM_NEAR_M: f64 = 300.0;
/// … and this near the line, m.
const PLATFORM_BESIDE_M: f64 = 25.0;
/// Tracks within this distance on both sides of a platform make it an island, m.
const ISLAND_TRACK_M: f64 = 10.0;
/// A station's track ends keep this clear of a switch or a line end, m.
const STATION_CLEAR_M: f64 = 20.0;
/// Shortest platform a station is made with, m.
const MIN_PLATFORM_M: f64 = 30.0;
/// A node this near a line's end is not inside it, m.
const INSIDE_M: f64 = 5.0;
/// A line between the two tracks of a double track shorter than this is a crossover, m.
const CROSSOVER_MAX_M: f64 = 400.0;
/// A passing loop's middle lies this near the line, m.
const LOOP_BESIDE_M: f64 = 20.0;
/// Corner points this near a cut at a station are left out (the station's track is straight), m.
const CUT_CLEAR_M: f64 = 15.0;

/// A station or halt from OSM.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OsmStation {
    /// OSM node id.
    pub node: i64,
    /// Name, empty when unnamed.
    pub name: String,
    /// `[lon, lat]`.
    pub lonlat: [f64; 2],
}

/// A platform from OSM (a line or an area).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OsmPlatform {
    /// OSM way id.
    pub way: i64,
    /// Shape, `[lon, lat]`.
    pub coords: Vec<[f64; 2]>,
}

/// What OSM holds besides the railway lines, for the take-over.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct OsmFeatures {
    /// Stations and halts by node.
    pub stations: BTreeMap<i64, OsmStation>,
    /// Platforms by way.
    pub platforms: BTreeMap<i64, OsmPlatform>,
    /// `railway=switch` nodes: their `railway:switch` value (`default`, `three_way`,
    /// `single_slip`, …; empty when not said).
    pub switches: BTreeMap<i64, String>,
    /// Node positions of the switches and slips, `[lon, lat]`.
    pub switch_at: BTreeMap<i64, [f64; 2]>,
    /// `railway=buffer_stop` nodes.
    #[serde(default)]
    pub buffer_stops: std::collections::BTreeSet<i64>,
}

impl OsmFeatures {
    /// Purpose: read the stations, platforms and switches of an OSM node or way into the
    /// features. Inputs: the object's id, whether it is a node, its tags and its shape (one point
    /// for a node).
    pub fn add(
        &mut self,
        id: i64,
        node: bool,
        tags: &BTreeMap<String, String>,
        coords: &[[f64; 2]],
    ) {
        let railway = tags.get("railway").map_or("", String::as_str);
        let yes = |k: &str| tags.get(k).is_some_and(|v| v == "yes");
        if node {
            let Some(&p) = coords.first() else {
                return;
            };
            if matches!(railway, "station" | "halt") {
                self.stations.insert(
                    id,
                    OsmStation {
                        node: id,
                        name: tags.get("name").cloned().unwrap_or_default(),
                        lonlat: p,
                    },
                );
            } else if railway == "switch" {
                self.switches
                    .insert(id, tags.get("railway:switch").cloned().unwrap_or_default());
                self.switch_at.insert(id, p);
            } else if railway == "buffer_stop" {
                self.buffer_stops.insert(id);
            }
        } else if coords.len() >= 2
            && (railway == "platform"
                || (tags
                    .get("public_transport")
                    .is_some_and(|v| v == "platform")
                    && (yes("train") || yes("subway") || yes("light_rail") || yes("tram"))))
        {
            // A platform across a tile edge comes once per tile, each time with the nodes of that
            // tile only: keep the longer shape, as the railways do.
            if self
                .platforms
                .get(&id)
                .is_none_or(|old| old.coords.len() < coords.len())
            {
                self.platforms.insert(
                    id,
                    OsmPlatform {
                        way: id,
                        coords: coords.to_vec(),
                    },
                );
            }
        }
    }

    /// Purpose: forget everything.
    pub fn clear(&mut self) {
        *self = OsmFeatures::default();
    }
}

/// A line to take over, as the editor got it from [`crate::takeover::lines`].
#[derive(Debug, Clone, Deserialize)]
pub struct PlanLine {
    /// OSM nodes along the line.
    pub nodes: Vec<i64>,
    /// A double track's second track's nodes.
    #[serde(default)]
    pub nodes_other: Vec<i64>,
    /// 1 or 2.
    pub tracks: u8,
    /// `service`; empty for a running line.
    #[serde(default)]
    pub service: String,
    /// Mode proposed from OSM.
    pub mode: RailMode,
    /// Level at the start.
    pub level: Level,
    /// Start, local metres.
    pub start: [f64; 2],
    /// End, local metres.
    pub end: [f64; 2],
    /// Corner points.
    pub corners: Vec<Corner>,
    /// The line in local metres.
    pub osm: Vec<[f64; 2]>,
}

/// Where a planned track begins or ends.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PlanEnd {
    /// A free point.
    Free {
        /// m east.
        x: f64,
        /// m north.
        y: f64,
    },
    /// A station's end (0 behind, 1 ahead) and its tracks.
    Station {
        /// Index into [`Plan::stations`].
        station: usize,
        /// 0 or 1.
        end: u8,
        /// Station tracks, right to left.
        tracks: Vec<usize>,
    },
    /// A switch's diverging leg.
    Switch {
        /// Index into [`Plan::switches`].
        switch: usize,
    },
}

/// A track to make: (part of) a line.
#[derive(Debug, Clone, Serialize)]
pub struct PlanTrack {
    /// Index of the line it is part of.
    pub line: usize,
    /// Start.
    pub start: PlanEnd,
    /// End.
    pub end: PlanEnd,
    /// Corner points.
    pub corners: Vec<Corner>,
    /// Level at the start.
    pub level: Level,
    /// The line's OSM nodes along this part.
    pub nodes: Vec<i64>,
}

/// A station to make.
#[derive(Debug, Clone, Serialize)]
pub struct PlanStation {
    /// OSM node.
    pub node: i64,
    /// Name from OSM, empty when unnamed.
    pub name: String,
    /// Centre, m east.
    pub x: f64,
    /// Centre, m north.
    pub y: f64,
    /// Direction of the line there, degrees anticlockwise from east.
    pub rotation_deg: f64,
    /// Level.
    pub level: Level,
    /// Side platforms.
    pub side_platforms: u8,
    /// Island platforms.
    pub island_platforms: u8,
    /// Platform length, m.
    pub platform_length_m: f64,
    /// Mode of its line.
    pub mode: RailMode,
    /// Number, kind and length of the platforms are from OSM platforms.
    pub platforms_from_osm: bool,
}

/// A switch to make.
#[derive(Debug, Clone, Serialize)]
pub struct PlanSwitch {
    /// OSM node (of the first turnout of a double junction or crossover).
    pub node: i64,
    /// Kind.
    pub kind: SwitchKind,
    /// Index into [`Plan::tracks`] of the track it sits on.
    pub track: usize,
    /// Chainage on that track, m.
    pub s: f64,
    /// 1: the branch leaves to the left (looking along the chainage), −1 to the right.
    pub side: i8,
    /// 1: facing increasing chainage.
    pub direction: i8,
    /// Crossovers: from the left track to the right one.
    pub flip: bool,
    /// The mode's default turnout.
    pub element: String,
    /// One of two turnouts made for an OSM three-way switch: for the planner to check.
    pub three_way: bool,
}

/// A slip OSM tags at a diamond crossing.
#[derive(Debug, Clone, Serialize)]
pub struct PlanSlip {
    /// OSM node.
    pub node: i64,
    /// m east.
    pub x: f64,
    /// m north.
    pub y: f64,
    /// `[lon, lat]`.
    pub lonlat: [f64; 2],
    /// A double slip (else single).
    pub double: bool,
}

/// What a take-over makes.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Plan {
    /// Tracks.
    pub tracks: Vec<PlanTrack>,
    /// Stations.
    pub stations: Vec<PlanStation>,
    /// Switches.
    pub switches: Vec<PlanSwitch>,
    /// Slips.
    pub slips: Vec<PlanSlip>,
    /// Names (or node ids) of the OSM stations by the lines that had no room.
    pub stations_left_out: Vec<String>,
}

/// A switch while planning: on a line, at its chainage.
struct Sw {
    node: i64,
    kind: SwitchKind,
    line: usize,
    s: f64,
    side: i8,
    direction: i8,
    flip: bool,
    three_way: bool,
    /// Length along the line it takes, m.
    len: f64,
}

/// A station while planning.
struct St {
    station: PlanStation,
    line: usize,
    c: f64,
    half: f64,
    tracks: Vec<usize>,
}

/// One line's geometry.
struct Geo {
    c: Vec<P2>,
    len: f64,
    /// `c` in runs, for finding where the line's nodes lie on it.
    runs: Chunked,
}

impl Geo {
    fn heading(&self, s: f64) -> P2 {
        let (a, b) = (
            point_at(&self.c, (s - 5.0).max(0.0)),
            point_at(&self.c, (s + 5.0).min(self.len)),
        );
        let d = b.sub(a);
        if d.len() < 1e-9 {
            P2::new(1.0, 0.0)
        } else {
            d.unit()
        }
    }
    /// Signed distance of `q` from the line, left positive.
    fn offset(&self, q: P2) -> f64 {
        let s = self.runs.chainage(&self.c, q);
        let p = point_at(&self.c, s);
        let d = self.runs.dist(&self.c, q, f64::INFINITY);
        if self.heading(s).cross(q.sub(p)) >= 0.0 {
            d
        } else {
            -d
        }
    }
}

/// Purpose: the length of the mode's default turnout along the line (to the end of its leg), m.
fn leg_m(mode: RailMode) -> f64 {
    let d = defaults();
    let id = &d.mode(mode).default_turnout;
    d.switches.iter().find(|s| &s.id == id).map_or(40.0, |s| {
        s.length_a_m.unwrap_or(20.0) + s.length_b_m.unwrap_or(20.0)
    })
}

/// Purpose: the level of a line `s` m along it, from its corner points' levels.
fn level_along(l: &PlanLine, g: &Geo, s: f64) -> Level {
    let mut lv = l.level;
    for c in &l.corners {
        if g.runs.chainage(&g.c, P2::new(c.x, c.y)) > s {
            break;
        }
        if let Some(x) = c.level {
            lv = x;
        }
    }
    lv
}

/// Purpose: plan the stations, switches and tracks of a take-over.
/// Inputs: the lines chosen (as [`crate::takeover::lines`] gave them, with
/// [`crate::takeover::Filter::through`]), the existing railways (for node positions and the ways
/// at switches and platforms), the OSM stations, platforms and switches, and the local frame.
/// Output: the plan. Lines that become crossovers or station tracks are not among its tracks.
pub fn plan(lines: &[PlanLine], rails: &[ExistingRail], osm: &OsmFeatures, tm: &LocalTm) -> Plan {
    let mut out = Plan::default();
    let geo: Vec<Geo> = lines
        .iter()
        .map(|l| {
            let c: Vec<P2> = l.osm.iter().map(|p| P2::new(p[0], p[1])).collect();
            let len = length(&c);
            let runs = Chunked::new(&c);
            Geo { c, len, runs }
        })
        .collect();
    let mut pos: HashMap<i64, P2> = HashMap::new();
    for r in rails {
        for (n, c) in r.nodes.iter().zip(&r.coords) {
            pos.entry(*n).or_insert_with(|| tm.to_xy(c[0], c[1]));
        }
    }
    for (n, c) in &osm.switch_at {
        pos.entry(*n).or_insert_with(|| tm.to_xy(c[0], c[1]));
    }
    // Where each node lies on the lines: (line, chainage, which track).
    let mut on: HashMap<i64, Vec<(usize, f64, u8)>> = HashMap::new();
    for (i, l) in lines.iter().enumerate() {
        for (k, ns) in [&l.nodes, &l.nodes_other].into_iter().enumerate() {
            for n in ns {
                if let Some(p) = pos.get(n) {
                    on.entry(*n).or_default().push((
                        i,
                        geo[i].runs.chainage(&geo[i].c, *p),
                        k as u8,
                    ));
                }
            }
        }
    }
    let inside = |m: usize, s: f64| s > INSIDE_M && s < geo[m].len - INSIDE_M;
    // A line's end nodes: (node, which track).
    let ends = |l: &PlanLine, at_end: bool| -> Vec<i64> {
        let pick = |v: &Vec<i64>| if at_end { v.last() } else { v.first() }.copied();
        [pick(&l.nodes), pick(&l.nodes_other)]
            .into_iter()
            .flatten()
            .collect()
    };
    // The direction a line leaves its end by.
    let away = |b: usize, at_end: bool| -> P2 {
        let g = &geo[b];
        let d = 30f64.min(g.len / 2.0);
        let (o, q) = if at_end {
            (point_at(&g.c, g.len), point_at(&g.c, g.len - d))
        } else {
            (point_at(&g.c, 0.0), point_at(&g.c, d))
        };
        q.sub(o).unit()
    };
    let sign = |v: f64| if v >= 0.0 { 1i8 } else { -1i8 };

    let mut sws: Vec<Sw> = vec![];
    // Each line's anchor at its start and end: a switch (index into `sws`).
    let mut anchor: Vec<[Option<usize>; 2]> = vec![[None, None]; lines.len()];
    let mut dropped = vec![false; lines.len()];

    // Crossovers: a short single line from one track of a double track to its other track.
    for (b, l) in lines.iter().enumerate() {
        if l.tracks != 1 || geo[b].len > CROSSOVER_MAX_M {
            continue;
        }
        let at = |n: Option<&i64>| -> Vec<(usize, f64, u8)> {
            n.and_then(|n| on.get(n)).map_or(vec![], |v| {
                v.iter()
                    .filter(|x| x.0 != b && lines[x.0].tracks == 2 && inside(x.0, x.1))
                    .copied()
                    .collect()
            })
        };
        let (a0, a1) = (at(l.nodes.first()), at(l.nodes.last()));
        let found = a0.iter().find_map(|x| {
            a1.iter()
                .find(|y| y.0 == x.0 && y.2 != x.2)
                .map(|y| (*x, *y))
        });
        let Some((x, y)) = found else {
            continue;
        };
        let m = x.0;
        let (lo, hi, lo_node) = if x.1 <= y.1 {
            (x.1, y.1, l.nodes[0])
        } else {
            (y.1, x.1, *l.nodes.last().unwrap_or(&0))
        };
        let left = pos.get(&lo_node).is_some_and(|p| geo[m].offset(*p) > 0.0);
        sws.push(Sw {
            node: lo_node,
            kind: SwitchKind::Crossover,
            line: m,
            s: lo,
            side: 1,
            direction: 1,
            flip: left,
            three_way: false,
            len: (hi - lo).max(1.0),
        });
        dropped[b] = true;
    }

    // Turnouts and double junctions where a line ends inside another.
    for (b, l) in lines.iter().enumerate() {
        if dropped[b] {
            continue;
        }
        for at_end in [false, true] {
            let ns = ends(l, at_end);
            let host = ns.iter().find_map(|n| {
                on.get(n)?
                    .iter()
                    .find(|x| x.0 != b && !dropped[x.0] && inside(x.0, x.1))
                    .map(|x| (*n, *x))
            });
            let Some((node, (m, s, _))) = host else {
                continue;
            };
            let host_l = &lines[m];
            let kind = match (l.tracks, host_l.tracks) {
                (2, 2) => SwitchKind::DoubleJunction,
                (2, _) => continue,
                _ => SwitchKind::Turnout,
            };
            let dir = away(b, at_end);
            let h = geo[m].heading(s);
            let (side, direction) = (sign(h.cross(dir)), sign(h.dot(dir)));
            // A double junction starts at the first of its two turnouts as the switch faces.
            let s = if kind == SwitchKind::DoubleJunction {
                let ss: Vec<f64> = ns
                    .iter()
                    .filter_map(|n| on.get(n)?.iter().find(|x| x.0 == m).map(|x| x.1))
                    .collect();
                if direction > 0 {
                    ss.iter().copied().fold(s, f64::min)
                } else {
                    ss.iter().copied().fold(s, f64::max)
                }
            } else {
                s
            };
            anchor[b][usize::from(at_end)] = Some(sws.len());
            sws.push(Sw {
                node,
                kind,
                line: m,
                s,
                side,
                direction,
                flip: false,
                three_way: false,
                len: leg_m(host_l.mode),
            });
        }
    }

    // OSM switches with no line leaving them: a turnout towards the OSM way that leaves there.
    let near_switch = |sws: &[Sw], m: usize, s: f64| {
        sws.iter().any(|w| {
            w.line == m && s >= w.s.min(w.s + w.direction as f64 * w.len) - INSIDE_M && {
                let far = w.s.max(w.s + w.direction as f64 * w.len);
                s <= far + INSIDE_M
            }
        })
    };
    for (&n, kind) in &osm.switches {
        let Some(p) = pos.get(&n) else {
            continue;
        };
        if kind.ends_with("slip") {
            out.slips.push(PlanSlip {
                node: n,
                x: p.x,
                y: p.y,
                lonlat: tm.to_lonlat(*p),
                double: kind == "double_slip",
            });
            continue;
        }
        let Some(&(m, s, _)) = on
            .get(&n)
            .and_then(|v| v.iter().find(|x| !dropped[x.0] && inside(x.0, x.1)))
        else {
            continue;
        };
        if near_switch(&sws, m, s) {
            continue;
        }
        // The neighbour, along any OSM way through the node, furthest off the line.
        let mut best: Option<(f64, P2)> = None;
        for r in rails {
            let Some(k) = r.nodes.iter().position(|x| *x == n) else {
                continue;
            };
            for step in [-1i64, 1] {
                let mut j = k as i64 + step;
                while j >= 0 && (j as usize) < r.nodes.len() {
                    let Some(q) = pos.get(&r.nodes[j as usize]) else {
                        break;
                    };
                    if q.dist(*p) >= 15.0 || j == 0 || j as usize + 1 == r.nodes.len() {
                        let off = geo[m].runs.dist(&geo[m].c, *q, f64::INFINITY);
                        if off > 1.5 && best.is_none_or(|b| off > b.0) {
                            best = Some((off, *q));
                        }
                        break;
                    }
                    j += step;
                }
            }
        }
        let Some((_, q)) = best else {
            continue;
        };
        let dir = q.sub(*p).unit();
        let h = geo[m].heading(s);
        sws.push(Sw {
            node: n,
            kind: SwitchKind::Turnout,
            line: m,
            s,
            side: sign(h.cross(dir)),
            direction: sign(h.dot(dir)),
            flip: false,
            three_way: false,
            len: leg_m(lines[m].mode),
        });
    }

    // Two turnouts at one place (a three-way switch): the second one follows the first.
    for i in 0..sws.len() {
        if sws[i].kind != SwitchKind::Turnout {
            continue;
        }
        for j in i + 1..sws.len() {
            let (a, b) = (&sws[i], &sws[j]);
            if b.kind == SwitchKind::Turnout && a.line == b.line && (a.s - b.s).abs() < INSIDE_M {
                let shift = a.direction as f64 * a.len / 2.0;
                let s = (b.s + shift).clamp(0.0, geo[b.line].len);
                sws[j].s = s;
                sws[i].three_way = true;
                sws[j].three_way = true;
            }
        }
    }

    // Stations.
    let rail_boxes: Vec<(BBox, Vec<P2>)> = rails
        .iter()
        .map(|r| {
            let pts: Vec<P2> = r.coords.iter().map(|c| tm.to_xy(c[0], c[1])).collect();
            (BBox::of(pts.iter().copied()), pts)
        })
        .collect();
    let platforms: Vec<Vec<P2>> = osm
        .platforms
        .values()
        .map(|w| w.coords.iter().map(|c| tm.to_xy(c[0], c[1])).collect())
        .collect();
    let mut sts: Vec<St> = vec![];
    // Lines that become station tracks: (line, station, station track).
    let mut loops: Vec<(usize, usize, usize)> = vec![];
    for st in osm.stations.values() {
        let q = tm.to_xy(st.lonlat[0], st.lonlat[1]);
        let label = if st.name.is_empty() {
            format!("node {}", st.node)
        } else {
            st.name.clone()
        };
        // The nearest running line, but the line a passing loop leaves rather than the loop.
        let mut near: Vec<(usize, f64)> = (0..lines.len())
            .filter(|&i| !dropped[i] && lines[i].service.is_empty() && geo[i].len > 0.0)
            .map(|i| (i, geo[i].runs.dist(&geo[i].c, q, f64::INFINITY)))
            .filter(|x| x.1 <= STATION_NEAR_M)
            .collect();
        near.sort_by(|a, b| a.1.total_cmp(&b.1));
        let is_loop = |b: usize| match anchor[b] {
            [Some(w0), Some(w1)] => {
                sws[w0].line == sws[w1].line && near.iter().any(|x| x.0 == sws[w0].line)
            }
            _ => false,
        };
        let Some(&(m, _)) = near.iter().find(|x| !is_loop(x.0)).or(near.first()) else {
            continue;
        };
        let g = &geo[m];
        let l = &lines[m];
        let p = defaults().mode(l.mode);
        // The OSM platforms beside the line near the station.
        let mut lo = f64::INFINITY;
        let mut hi = f64::NEG_INFINITY;
        let (mut sides, mut islands) = (0u8, 0u8);
        for pl in &platforms {
            let mid = point_at(pl, length(pl) / 2.0);
            if mid.dist(q) > PLATFORM_NEAR_M
                || g.runs.dist(&g.c, mid, f64::INFINITY) > PLATFORM_BESIDE_M
            {
                continue;
            }
            for x in pl {
                let s = g.runs.chainage(&g.c, *x);
                lo = lo.min(s);
                hi = hi.max(s);
            }
            let h = g.heading(g.runs.chainage(&g.c, mid));
            let (mut left, mut right) = (false, false);
            let probe = BBox::of([mid]);
            for (bb, pts) in &rail_boxes {
                if !bb.overlaps(&probe, ISLAND_TRACK_M) {
                    continue;
                }
                let d = dist_to(pts, mid);
                if d <= ISLAND_TRACK_M {
                    let (np, _) = crate::takeover::nearest(pts, mid);
                    if h.cross(np.sub(mid)) > 0.0 {
                        left = true;
                    } else {
                        right = true;
                    }
                }
            }
            if left && right {
                islands += 1;
            } else {
                sides += 1;
            }
        }
        let from_osm = hi > lo;
        let (c, mut platform) = if from_osm {
            ((lo + hi) / 2.0, (hi - lo).clamp(MIN_PLATFORM_M, 1_000.0))
        } else {
            (g.runs.chainage(&g.c, q), p.platform_length_m)
        };
        // Room between the switches, the line's ends and other stations.
        let mut room = c.min(g.len - c);
        for w in sws.iter().filter(|w| w.line == m) {
            for e in [w.s, w.s + w.direction as f64 * w.len] {
                room = room.min((e - c).abs());
            }
        }
        for o in sts.iter().filter(|o| o.line == m) {
            room = room.min((o.c - c).abs() - o.half);
        }
        let beyond = p.track_beyond_platform_m;
        let half_max = room - STATION_CLEAR_M;
        if platform / 2.0 + beyond > half_max {
            platform = 2.0 * (half_max - beyond);
        }
        if platform < MIN_PLATFORM_M {
            out.stations_left_out.push(label);
            continue;
        }
        let half = platform / 2.0 + beyond;
        // Passing loops: single lines that leave the line by switches on either side of the
        // station and run beside it.
        let mut by: Vec<(usize, f64)> = vec![];
        for (b, bl) in lines.iter().enumerate() {
            if b == m || dropped[b] || bl.tracks != 1 || loops.iter().any(|x| x.0 == b) {
                continue;
            }
            let [Some(w0), Some(w1)] = anchor[b] else {
                continue;
            };
            if sws[w0].line != m || sws[w1].line != m {
                continue;
            }
            let (s0, s1) = (sws[w0].s.min(sws[w1].s), sws[w0].s.max(sws[w1].s));
            let mid = point_at(&geo[b].c, geo[b].len / 2.0);
            if s0 < c - half
                && s1 > c + half
                && g.runs.dist(&g.c, mid, f64::INFINITY) <= LOOP_BESIDE_M
            {
                by.push((b, g.offset(mid)));
            }
        }
        let room_tracks = 8usize.saturating_sub(usize::from(l.tracks));
        by.sort_by(|a, b| a.1.abs().total_cmp(&b.1.abs()));
        by.truncate(room_tracks);
        let mut right: Vec<(usize, f64)> = by.iter().filter(|x| x.1 < 0.0).copied().collect();
        let left: Vec<(usize, f64)> = by.iter().filter(|x| x.1 >= 0.0).copied().collect();
        // Right to left: the outermost loop on the right first.
        right.reverse();
        let n = right.len() + usize::from(l.tracks) + left.len();
        let k = sts.len();
        for (i, (b, _)) in right.iter().enumerate() {
            loops.push((*b, k, i));
        }
        let own: Vec<usize> = (right.len()..right.len() + usize::from(l.tracks)).collect();
        for (i, (b, _)) in left.iter().enumerate() {
            loops.push((*b, k, right.len() + usize::from(l.tracks) + i));
        }
        // Platforms: as OSM has them when they serve the tracks, else from the number of tracks.
        let (sides, islands) = if from_osm && usize::from(sides) + 2 * usize::from(islands) == n {
            (
                sides.min(MAX_SIDE_PLATFORMS),
                islands.min(MAX_ISLAND_PLATFORMS),
            )
        } else {
            match n {
                1 => (1, 0),
                2 if islands > 0 => (0, 1),
                2 => (2, 0),
                // One side platform for an odd number of tracks, two for an even one; islands
                // between.
                n => {
                    let sides = 2 - n % 2;
                    (
                        sides as u8,
                        ((n - sides) / 2).min(usize::from(MAX_ISLAND_PLATFORMS)) as u8,
                    )
                }
            }
        };
        let at = point_at(&g.c, c);
        sts.push(St {
            station: PlanStation {
                node: st.node,
                name: st.name.clone(),
                x: at.x,
                y: at.y,
                rotation_deg: g.heading(c).heading().to_degrees(),
                level: level_along(l, g, c),
                side_platforms: sides,
                island_platforms: islands,
                platform_length_m: platform.round(),
                mode: l.mode,
                platforms_from_osm: from_osm,
            },
            line: m,
            c,
            half,
            tracks: own,
        });
    }

    // Tracks: each line cut at its stations.
    let mut track_of: Vec<Vec<(f64, f64, usize, f64)>> = vec![vec![]; lines.len()];
    // Each planned track's length in chainage (`None` for passing loops' tracks).
    let mut span: Vec<Option<f64>> = vec![];
    for (i, l) in lines.iter().enumerate() {
        if dropped[i] || loops.iter().any(|x| x.0 == i) {
            continue;
        }
        let g = &geo[i];
        let mut cuts: Vec<(usize, &St)> =
            sts.iter().enumerate().filter(|x| x.1.line == i).collect();
        cuts.sort_by(|a, b| a.1.c.total_cmp(&b.1.c));
        let mut from = 0.0;
        let mut start = match anchor[i][0] {
            Some(w) => PlanEnd::Switch { switch: w },
            None => PlanEnd::Free {
                x: l.start[0],
                y: l.start[1],
            },
        };
        let leg = |a: &PlanEnd| match a {
            PlanEnd::Switch { switch } => sws[*switch].len + 10.0,
            PlanEnd::Station { .. } => CUT_CLEAR_M,
            PlanEnd::Free { .. } => 0.0,
        };
        let mut parts: Vec<(f64, f64, PlanEnd, PlanEnd)> = vec![];
        for (k, st) in &cuts {
            parts.push((
                from,
                st.c - st.half,
                start,
                PlanEnd::Station {
                    station: *k,
                    end: 0,
                    tracks: st.tracks.clone(),
                },
            ));
            from = st.c + st.half;
            start = PlanEnd::Station {
                station: *k,
                end: 1,
                tracks: st.tracks.clone(),
            };
        }
        let end = match anchor[i][1] {
            Some(w) => PlanEnd::Switch { switch: w },
            None => PlanEnd::Free {
                x: l.end[0],
                y: l.end[1],
            },
        };
        parts.push((from, g.len, start, end));
        for (a, z, start, end) in parts {
            let (ca, cz) = (a + leg(&start), z - leg(&end));
            let corners: Vec<Corner> = l
                .corners
                .iter()
                .filter(|c| {
                    let s = g.runs.chainage(&g.c, P2::new(c.x, c.y));
                    s > ca && s < cz
                })
                .copied()
                .collect();
            let nodes: Vec<i64> = l
                .nodes
                .iter()
                .filter(|n| {
                    pos.get(n)
                        .is_some_and(|p| (a..=z).contains(&g.runs.chainage(&g.c, *p)))
                })
                .copied()
                .collect();
            // Chainage 0 of the track: where it starts (a switch's leg ends past the node).
            let zero = match &start {
                PlanEnd::Switch { switch } => a + sws[*switch].len,
                _ => a,
            };
            track_of[i].push((a, z, out.tracks.len(), zero));
            // Length in chainage: to the end, or to where the end switch's leg starts.
            span.push(Some(
                z - zero
                    - match &end {
                        PlanEnd::Switch { switch } => sws[*switch].len,
                        _ => 0.0,
                    },
            ));
            out.tracks.push(PlanTrack {
                line: i,
                level: level_along(l, g, a),
                start,
                end,
                corners,
                nodes,
            });
        }
    }
    // Passing loops become a track from each switch to the station.
    for &(b, k, t) in &loops {
        let [Some(w0), Some(w1)] = anchor[b] else {
            continue;
        };
        let (wa, wz) = if sws[w0].s <= sws[w1].s {
            (w0, w1)
        } else {
            (w1, w0)
        };
        let level = sts[k].station.level;
        span.extend([None, None]);
        out.tracks.push(PlanTrack {
            line: b,
            start: PlanEnd::Switch { switch: wa },
            end: PlanEnd::Station {
                station: k,
                end: 0,
                tracks: vec![t],
            },
            corners: vec![],
            level,
            nodes: vec![],
        });
        out.tracks.push(PlanTrack {
            line: b,
            start: PlanEnd::Station {
                station: k,
                end: 1,
                tracks: vec![t],
            },
            end: PlanEnd::Switch { switch: wz },
            corners: vec![],
            level,
            nodes: vec![],
        });
    }
    // Switches onto the tracks they sit on.
    let mut keep: Vec<Option<usize>> = vec![None; sws.len()];
    for (i, w) in sws.iter().enumerate() {
        let Some(&(_, _, t, zero)) = track_of[w.line]
            .iter()
            .find(|x| w.s >= x.0 - 1e-6 && w.s <= x.1 + 1e-6)
        else {
            continue;
        };
        keep[i] = Some(out.switches.len());
        out.switches.push(PlanSwitch {
            node: w.node,
            kind: w.kind,
            track: t,
            s: (w.s - zero).max(0.0),
            side: w.side,
            direction: w.direction,
            flip: w.flip,
            element: defaults().mode(lines[w.line].mode).default_turnout.clone(),
            three_way: w.three_way,
        });
    }
    // Anchors at switches that were not made become free ends.
    for t in &mut out.tracks {
        let g = &geo[t.line];
        for (e, a) in [(0usize, &mut t.start), (1, &mut t.end)] {
            if let PlanEnd::Switch { switch } = a {
                match keep[*switch] {
                    Some(k) => *switch = k,
                    None => {
                        let p = point_at(&g.c, if e == 0 { 0.0 } else { g.len });
                        *a = PlanEnd::Free { x: p.x, y: p.y };
                    }
                }
            }
        }
    }
    out.stations = sts.into_iter().map(|s| s.station).collect();
    break_start_rings(&mut out, &span);
    out
}

/// Purpose: the track a planned track's start depends on: the one its start switch sits on.
fn start_host(p: &Plan, t: usize) -> Option<usize> {
    match p.tracks[t].start {
        PlanEnd::Switch { switch } => p.switches.get(switch).map(|w| w.track),
        _ => None,
    }
}

/// Purpose: turn round tracks that start at switches on each other in a ring (each needs the
/// other built first, so none can be: alpha retest, 10 Dec), until no ring is left or none can be
/// turned. A track can be turned when its length is known and it carries only turnouts.
/// Side effects: the turned track's ends, corners (with their levels), level and nodes, and the
/// chainage, side and direction of the turnouts on it.
fn break_start_rings(p: &mut Plan, span: &[Option<f64>]) {
    for _ in 0..p.tracks.len() {
        let ring = (0..p.tracks.len()).find_map(|t0| {
            let mut seen = vec![t0];
            let mut t = t0;
            while let Some(h) = start_host(p, t) {
                if h == t0 {
                    return Some(seen);
                }
                if seen.contains(&h) {
                    return None;
                }
                seen.push(h);
                t = h;
            }
            None
        });
        let Some(ring) = ring else {
            return;
        };
        let turnable = |t: usize| {
            span.get(t).copied().flatten().is_some()
                && p.switches
                    .iter()
                    .all(|w| w.track != t || w.kind == SwitchKind::Turnout)
        };
        // Rather one whose other end is not at a switch, so turning it makes no new ring.
        let Some(t) = ring
            .iter()
            .copied()
            .filter(|&t| turnable(t))
            .min_by_key(|&t| matches!(p.tracks[t].end, PlanEnd::Switch { .. }))
        else {
            return;
        };
        let len = span[t].unwrap_or(0.0);
        let tr = &mut p.tracks[t];
        std::mem::swap(&mut tr.start, &mut tr.end);
        tr.nodes.reverse();
        if tr.corners.iter().any(|c| c.level.is_some()) {
            // A corner's level holds from it on: turned round, from each corner on holds the level
            // that held up to it before.
            let mut before = tr.level;
            let mut levels = vec![];
            for c in &tr.corners {
                levels.push(before);
                before = c.level.unwrap_or(before);
            }
            tr.level = before;
            for (c, l) in tr.corners.iter_mut().zip(levels) {
                c.level = Some(l);
            }
        }
        tr.corners.reverse();
        for w in p.switches.iter_mut().filter(|w| w.track == t) {
            w.s = (len - w.s).max(0.0);
            w.side = -w.side;
            w.direction = -w.direction;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tracks_that_start_on_each_other_in_a_ring_are_turned_round() {
        let corner = |x: f64, level: Option<Level>| Corner {
            x,
            y: 0.0,
            radius_m: 0.0,
            level,
        };
        let sw = |track: usize, s: f64| PlanSwitch {
            node: 1,
            kind: SwitchKind::Turnout,
            track,
            s,
            side: 1,
            direction: 1,
            flip: false,
            element: "x".into(),
            three_way: false,
        };
        let free = |x: f64| PlanEnd::Free { x, y: 0.0 };
        let mut p = Plan {
            tracks: vec![
                // Starts at switch 1 (on track 1), carries switch 0 at 100 m, 1000 m long.
                PlanTrack {
                    line: 0,
                    start: PlanEnd::Switch { switch: 1 },
                    end: free(1000.0),
                    corners: vec![
                        corner(300.0, Some(Level::Elevated)),
                        corner(600.0, Some(Level::Street)),
                    ],
                    level: Level::Street,
                    nodes: vec![1, 2, 3],
                },
                // Starts at switch 0 (on track 0), carries switch 1, and ends at another switch.
                PlanTrack {
                    line: 1,
                    start: PlanEnd::Switch { switch: 0 },
                    end: PlanEnd::Switch { switch: 2 },
                    corners: vec![],
                    level: Level::Street,
                    nodes: vec![],
                },
            ],
            switches: vec![sw(0, 100.0), sw(1, 50.0), sw(0, 700.0)],
            ..Default::default()
        };
        break_start_rings(&mut p, &[Some(1000.0), Some(500.0)]);
        // Track 0 is turned (its other end is free), so it no longer waits for track 1.
        assert_eq!(start_host(&p, 0), None);
        assert_eq!(start_host(&p, 1), Some(0));
        let t = &p.tracks[0];
        assert_eq!(t.start, free(1000.0));
        assert_eq!(t.end, PlanEnd::Switch { switch: 1 });
        assert_eq!(t.nodes, vec![3, 2, 1]);
        // Elevated between the two corners, either way round.
        assert_eq!(t.level, Level::Street);
        let lv: Vec<(f64, Option<Level>)> = t.corners.iter().map(|c| (c.x, c.level)).collect();
        assert_eq!(
            lv,
            vec![(600.0, Some(Level::Elevated)), (300.0, Some(Level::Street))]
        );
        assert_eq!(
            (p.switches[0].s, p.switches[0].side, p.switches[0].direction),
            (900.0, -1, -1)
        );
        assert_eq!(p.switches[1].s, 50.0);
    }
    use crate::takeover::{lines, Filter, Line};

    const O: [f64; 2] = [10.0, 45.0];

    fn way(id: i64, nodes: &[i64], pts: &[(f64, f64)], tm: &LocalTm) -> ExistingRail {
        ExistingRail {
            way: id,
            kind: "rail".into(),
            status: "active".into(),
            nodes: nodes.to_vec(),
            coords: pts
                .iter()
                .map(|&(x, y)| tm.to_lonlat(P2::new(x, y)))
                .collect(),
            ..Default::default()
        }
    }

    /// Node ids `first..` for points every 100 m from x0 to x1 at y.
    fn straight(first: i64, x0: f64, x1: f64, y: f64) -> (Vec<i64>, Vec<(f64, f64)>) {
        let n = ((x1 - x0) / 100.0).round() as i64;
        (
            (0..=n).map(|k| first + k).collect(),
            (0..=n)
                .map(|k| (x0 + (x1 - x0) * k as f64 / n as f64, y))
                .collect(),
        )
    }

    fn as_plan(ls: &[Line]) -> Vec<PlanLine> {
        ls.iter()
            .map(|l| serde_json::from_value(serde_json::to_value(l).unwrap()).unwrap())
            .collect()
    }

    fn take(rails: &[ExistingRail], osm: &OsmFeatures, tm: &LocalTm) -> (Vec<Line>, Plan) {
        let f = Filter {
            through: true,
            ..Default::default()
        };
        let ls = lines(rails, tm, &[], &f);
        let p = plan(&as_plan(&ls), rails, osm, tm);
        (ls, p)
    }

    #[test]
    fn a_branch_leaves_the_main_line_by_a_turnout_facing_it() {
        let tm = LocalTm::new(O[0], O[1]);
        // Main line west to east through node 105 at x = 500; a branch leaves it to the north-east.
        let (mn, mp) = straight(100, 0.0, 1000.0, 0.0);
        let rails = vec![
            way(1, &mn, &mp, &tm),
            way(
                2,
                &[105, 201, 202],
                &[(500.0, 0.0), (700.0, 60.0), (1000.0, 300.0)],
                &tm,
            ),
        ];
        let mut osm = OsmFeatures::default();
        osm.switches.insert(105, String::new());
        let (ls, p) = take(&rails, &osm, &tm);
        // The main line runs on through the junction.
        assert_eq!(ls.len(), 2, "{ls:#?}");
        assert_eq!(p.switches.len(), 1, "{:#?}", p.switches);
        let w = &p.switches[0];
        assert_eq!(w.kind, SwitchKind::Turnout);
        assert_eq!((w.side, w.direction), (1, 1));
        assert!((w.s - 500.0).abs() < 2.0, "{w:?}");
        assert!(!w.element.is_empty());
        let main = &p.tracks[w.track];
        assert_eq!(ls[main.line].ways, vec![1]);
        let branch = p.tracks.iter().find(|t| t.line != main.line).unwrap();
        assert_eq!(branch.start, PlanEnd::Switch { switch: 0 });
    }

    #[test]
    fn a_short_line_between_the_tracks_of_a_double_track_is_a_crossover() {
        let tm = LocalTm::new(O[0], O[1]);
        // Two tracks 4.5 m apart; a crossover from the right (south) track at x = 400 to the left
        // one at x = 460.
        let (an, ap) = straight(100, 0.0, 1000.0, 0.0);
        let (bn, bp) = straight(300, 0.0, 1000.0, 4.5);
        let mut a = way(1, &an, &ap, &tm);
        let mut b = way(2, &bn, &bp, &tm);
        a.nodes.insert(5, 150);
        a.coords.insert(5, tm.to_lonlat(P2::new(400.0, 0.0)));
        b.nodes.insert(5, 350);
        b.coords.insert(5, tm.to_lonlat(P2::new(460.0, 4.5)));
        let mut x = way(3, &[150, 350], &[(400.0, 0.0), (460.0, 4.5)], &tm);
        x.service = "crossover".into();
        let rails = vec![a, b, x];
        let (ls, p) = take(&rails, &OsmFeatures::default(), &tm);
        let double: Vec<&Line> = ls.iter().filter(|l| l.tracks == 2).collect();
        assert_eq!(double.len(), 1, "{ls:#?}");
        assert_eq!(p.tracks.len(), 1, "{:#?}", p.tracks);
        assert_eq!(p.switches.len(), 1);
        let w = &p.switches[0];
        assert_eq!(w.kind, SwitchKind::Crossover);
        assert!(!w.flip, "from the right track: {w:?}");
        assert!((w.s - 400.0).abs() < 3.0, "{w:?}");
    }

    #[test]
    fn a_station_with_osm_platforms_cuts_the_line_and_takes_its_passing_loop() {
        let tm = LocalTm::new(O[0], O[1]);
        // A single line 0..3000 m; a loop on its left from x = 1200 (node 112) to x = 1800
        // (node 118), 5 m off; a side platform on each side between x = 1350 and 1650.
        let (mn, mp) = straight(100, 0.0, 3000.0, 0.0);
        let rails = vec![
            way(1, &mn, &mp, &tm),
            way(
                2,
                &[112, 401, 402, 118],
                &[(1200.0, 0.0), (1300.0, 5.0), (1700.0, 5.0), (1800.0, 0.0)],
                &tm,
            ),
        ];
        let mut osm = OsmFeatures::default();
        osm.stations.insert(
            7,
            OsmStation {
                node: 7,
                name: "Riverside".into(),
                lonlat: tm.to_lonlat(P2::new(1500.0, 40.0)),
            },
        );
        for (id, y) in [(21, -3.5), (22, 8.5)] {
            osm.platforms.insert(
                id,
                OsmPlatform {
                    way: id,
                    coords: [(1350.0, y), (1650.0, y)]
                        .iter()
                        .map(|&(x, y)| tm.to_lonlat(P2::new(x, y)))
                        .collect(),
                },
            );
        }
        let (_, p) = take(&rails, &osm, &tm);
        assert_eq!(p.stations.len(), 1, "{:?}", p.stations_left_out);
        let st = &p.stations[0];
        assert_eq!(st.name, "Riverside");
        assert!(st.platforms_from_osm);
        assert_eq!((st.side_platforms, st.island_platforms), (2, 0));
        assert!((st.platform_length_m - 300.0).abs() < 2.0, "{st:?}");
        assert!((st.x - 1500.0).abs() < 2.0 && st.y.abs() < 1.0, "{st:?}");
        assert!(st.rotation_deg.abs() < 1.0);
        // The line in two parts at the station's ends, on its right track (0); the loop in two
        // parts from its switches to the left track (1).
        let at = |t: &PlanTrack, e: u8| match (e, &t.start, &t.end) {
            (0, PlanEnd::Station { tracks, .. }, _) | (1, _, PlanEnd::Station { tracks, .. }) => {
                Some(tracks.clone())
            }
            _ => None,
        };
        assert_eq!(p.tracks.len(), 4, "{:#?}", p.tracks);
        assert_eq!(at(&p.tracks[0], 1), Some(vec![0]));
        assert_eq!(at(&p.tracks[1], 0), Some(vec![0]));
        assert_eq!(at(&p.tracks[2], 1), Some(vec![1]));
        assert_eq!(at(&p.tracks[3], 0), Some(vec![1]));
        assert_eq!(p.switches.len(), 2);
        // Both switches sit on the line's parts outside the station, facing the loop.
        assert_eq!(p.switches[0].track, 0);
        assert_eq!(p.switches[1].track, 1);
        assert_eq!((p.switches[0].direction, p.switches[1].direction), (1, -1));
        assert!((p.switches[0].s - 1200.0).abs() < 2.0);
    }

    #[test]
    fn a_station_with_no_room_between_switches_is_left_out() {
        let tm = LocalTm::new(O[0], O[1]);
        let (mn, mp) = straight(100, 0.0, 1000.0, 0.0);
        let rails = vec![
            way(1, &mn, &mp, &tm),
            way(2, &[105, 201], &[(500.0, 0.0), (700.0, 100.0)], &tm),
            way(3, &[106, 202], &[(600.0, 0.0), (800.0, -100.0)], &tm),
        ];
        let mut osm = OsmFeatures::default();
        osm.stations.insert(
            7,
            OsmStation {
                node: 7,
                name: String::new(),
                lonlat: tm.to_lonlat(P2::new(550.0, 0.0)),
            },
        );
        let (_, p) = take(&rails, &osm, &tm);
        assert!(p.stations.is_empty());
        assert_eq!(p.stations_left_out, vec!["node 7".to_string()]);
        assert_eq!(p.switches.len(), 2);
    }

    #[test]
    fn two_branches_from_one_node_become_two_turnouts_in_a_row() {
        let tm = LocalTm::new(O[0], O[1]);
        let (mn, mp) = straight(100, 0.0, 1000.0, 0.0);
        let rails = vec![
            way(1, &mn, &mp, &tm),
            way(2, &[105, 201], &[(500.0, 0.0), (800.0, 150.0)], &tm),
            way(3, &[105, 202], &[(500.0, 0.0), (800.0, -150.0)], &tm),
        ];
        let (_, p) = take(&rails, &OsmFeatures::default(), &tm);
        assert_eq!(p.switches.len(), 2, "{:#?}", p.switches);
        assert!(p.switches.iter().all(|w| w.three_way));
        assert!(p.switches[1].s > p.switches[0].s + 5.0);
        assert_ne!(p.switches[0].side, p.switches[1].side);
    }

    #[test]
    fn features_are_read_from_osm_tags() {
        let mut f = OsmFeatures::default();
        let t = |kv: &[(&str, &str)]| -> BTreeMap<String, String> {
            kv.iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect()
        };
        f.add(
            1,
            true,
            &t(&[("railway", "halt"), ("name", "Mill Lane")]),
            &[[1.0, 2.0]],
        );
        f.add(
            2,
            true,
            &t(&[("railway", "switch"), ("railway:switch", "double_slip")]),
            &[[1.0, 2.0]],
        );
        f.add(
            3,
            false,
            &t(&[("public_transport", "platform"), ("train", "yes")]),
            &[[1.0, 2.0], [1.1, 2.0]],
        );
        f.add(
            4,
            false,
            &t(&[("public_transport", "platform"), ("bus", "yes")]),
            &[[1.0, 2.0], [1.1, 2.0]],
        );
        assert_eq!(f.stations[&1].name, "Mill Lane");
        assert_eq!(f.switches[&2], "double_slip");
        assert!(f.platforms.contains_key(&3) && !f.platforms.contains_key(&4));
    }

    #[test]
    fn a_platform_across_a_tile_edge_keeps_its_longer_shape() {
        let tags: BTreeMap<String, String> =
            [("railway".to_string(), "platform".to_string())].into();
        let whole = [[36.0, 33.0], [36.001, 33.0], [36.002, 33.0]];
        // The first tile has the whole platform, the next only the part inside it.
        let mut f = OsmFeatures::default();
        f.add(7, false, &tags, &whole);
        f.add(7, false, &tags, &whole[1..]);
        assert_eq!(f.platforms[&7].coords.len(), 3);
        // The other way round, the longer shape replaces the shorter.
        let mut g = OsmFeatures::default();
        g.add(7, false, &tags, &whole[1..]);
        g.add(7, false, &tags, &whole);
        assert_eq!(g.platforms[&7].coords.len(), 3);
    }
}
