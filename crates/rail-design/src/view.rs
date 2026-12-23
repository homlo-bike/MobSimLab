//! What the map editor shows: GeoJSON layers drawn to scale, edit handles, connection points,
//! summaries for the side panel and the issue list.
//!
//! Every drawn feature carries `z`, the level's drawing order (0 = underground −2 … 4 = elevated
//! +2, ramps with the structure they belong to). The editor draws one stack of layers per level,
//! lowest first, and inside each level all beds and sleepers before all rails, so tracks that
//! meet or cross on one level merge into one piece of trackwork (ADR-0030, ADR-0033).

use crate::alignment::VertexKind;
use crate::design::{CrossingKind, Design};
use crate::geom::{slice, with_headings, Grid, Sample, P2};
use crate::issue::Severity;
use crate::model::{Anchor, Level, Network, SwitchKind, TrackUse};
use crate::params::{defaults, Element};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write;

/// Lateral position of a third rail from the track centre: outside the running rail, m.
const THIRD_RAIL_OFFSET_M: f64 = 0.72;
/// Overhead line mast distance from the track centre, m (drawing).
const MAST_OFFSET_M: f64 = 2.8;

/// Drawn coordinates kept between builds, found by the points they were worked out from: a line or
/// outline that did not change since the last build is not simplified, projected and written
/// again. Most of a rebuild after one edit of a national network went into drawing the tracks that
/// had not changed (Syria test: 13 MB of map features per build).
#[derive(Default)]
pub struct ViewCache {
    /// The projection the coordinates were worked out with; another one starts again.
    proj: Option<crate::proj::LocalTm>,
    /// GeoJSON coordinates text by the fingerprint of the points, and the build that last used it.
    coords: HashMap<(u64, u64), (std::rc::Rc<str>, u32)>,
    /// Number of the build under way.
    build: u32,
}

impl ViewCache {
    /// Purpose: start a build: coordinates no feature of the build before used are forgotten.
    fn begin(&mut self, proj: crate::proj::LocalTm) {
        if self.proj != Some(proj) {
            self.coords.clear();
            self.proj = Some(proj);
        }
        let last = self.build;
        self.coords.retain(|_, v| v.1 == last);
        self.build = last.wrapping_add(1);
    }
}

/// A fingerprint under way (see [`fingerprint`]).
struct Fingerprint(u64, u64);

impl Fingerprint {
    fn new(kind: u64) -> Self {
        Self(
            0x9e37_79b9_7f4a_7c15_u64 ^ kind,
            0xc2b2_ae3d_27d4_eb4f_u64 ^ kind,
        )
    }
    fn add(&mut self, x: u64) {
        self.0 = (self.0.rotate_left(5) ^ x).wrapping_mul(0x517c_c1b7_2722_0a95);
        let mut y = x ^ (x >> 33);
        y = y.wrapping_mul(0xff51_afd7_ed55_8ccd);
        y ^= y >> 29;
        self.1 = (self.1 ^ y)
            .wrapping_mul(0x9e37_79b9_7f4a_7c15)
            .rotate_left(27);
    }
    fn add_p(&mut self, p: P2) {
        self.add(p.x.to_bits());
        self.add(p.y.to_bits());
    }
}

/// Purpose: fingerprint of points and how they are drawn (128 bits, so that two different lines
/// sharing one is not a practical concern).
fn fingerprint(pts: &[P2], kind: u64) -> (u64, u64) {
    let mut f = Fingerprint::new(kind);
    f.add(pts.len() as u64);
    for p in pts {
        f.add_p(*p);
    }
    (f.0, f.1)
}

/// Purpose: write a number as JSON (null when it is not finite), as `serde_json` does.
fn write_number(out: &mut String, v: f64) {
    match serde_json::Number::from_f64(v) {
        Some(n) => {
            let _ = write!(out, "{n}");
        }
        None => out.push_str("null"),
    }
}

/// Fingerprint kinds of a track's centre line and lines in the view's cache (layer coordinates use
/// 0 and 1).
const CENTRE_KIND: u64 = 2;
const LINES_KIND: u64 = 3;
/// Fingerprint kinds of a line and a band beside a track's samples (see [`Layers::offset_text`]).
const OFFSET_KIND: u64 = 4;
const BAND_KIND: u64 = 5;
/// Fingerprint kind of a track's centre samples (see [`Layers::track_centre_text`]).
const TRACK_CENTRE_KIND: u64 = 6;

struct Layers<'a> {
    proj: crate::proj::LocalTm,
    /// The features of each layer as JSON text, one per line (JSON text has no line breaks).
    out: BTreeMap<String, String>,
    cache: &'a mut ViewCache,
    /// Only the layers a full build adds from its checks ([`CHECK_LAYERS`]): see [`view_parts_checks`].
    checks_only: bool,
}

impl Layers<'_> {
    fn ll(&self, p: P2) -> Value {
        let [lon, lat] = self.proj.to_lonlat(p);
        json!([(lon * 1e8).round() / 1e8, (lat * 1e8).round() / 1e8])
    }
    /// Purpose: write a position as GeoJSON `[lon, lat]`, rounded as [`Layers::ll`] rounds it.
    fn write_ll(&self, out: &mut String, p: P2) {
        let [lon, lat] = self.proj.to_lonlat(p);
        out.push('[');
        write_number(out, (lon * 1e8).round() / 1e8);
        out.push(',');
        write_number(out, (lat * 1e8).round() / 1e8);
        out.push(']');
    }
    /// Purpose: add a feature to a layer. `coordinates` is its GeoJSON coordinates as JSON text.
    fn push(&mut self, layer: &str, kind: &str, coordinates: &str, props: &Value) {
        self.push_text(layer, kind, coordinates, &props.to_string());
    }
    /// Purpose: [`Layers::push`] with the properties already written as JSON text.
    fn push_text(&mut self, layer: &str, kind: &str, coordinates: &str, props: &str) {
        if self.checks_only && !CHECK_LAYERS.contains(&layer) {
            return;
        }
        let fc = match self.out.get_mut(layer) {
            Some(fc) => fc,
            None => self.out.entry(layer.to_string()).or_default(),
        };
        if !fc.is_empty() {
            fc.push('\n');
        }
        // Keys in alphabetical order, as `serde_json` writes an object.
        fc.push_str("{\"geometry\":{\"coordinates\":");
        fc.push_str(coordinates);
        fc.push_str(",\"type\":\"");
        fc.push_str(kind);
        fc.push_str("\"},\"properties\":");
        fc.push_str(props);
        fc.push_str(",\"type\":\"Feature\"}");
    }
    /// Purpose: the coordinates text of a line or a polygon's ring, from the cache when these
    /// points were drawn in the last build.
    fn coordinates(&mut self, pts: &[P2], tol: f64, ring: bool) -> std::rc::Rc<str> {
        let key = fingerprint(pts, u64::from(ring));
        let build = self.cache.build;
        if let Some(c) = self.cache.coords.get_mut(&key) {
            c.1 = build;
            return c.0.clone();
        }
        let kept = simplify_within(pts, tol);
        let mut c = String::with_capacity(kept.len() * 24 + 8);
        c.push_str(if ring { "[[" } else { "[" });
        for (i, p) in kept.iter().enumerate() {
            if i > 0 {
                c.push(',');
            }
            self.write_ll(&mut c, *p);
        }
        if ring {
            // A ring ends where it starts.
            c.push(',');
            self.write_ll(&mut c, kept[0]);
            c.push(']');
        }
        c.push(']');
        let c: std::rc::Rc<str> = c.into();
        self.cache.coords.insert(key, (c.clone(), build));
        c
    }
    /// Purpose: a track's centre line as JSON `[[lon, lat], ...]` text, from the cache when the
    /// same points were written in the build before.
    fn centre_text(&mut self, pts: &[P2]) -> std::rc::Rc<str> {
        let key = fingerprint(pts, CENTRE_KIND);
        let build = self.cache.build;
        if let Some(c) = self.cache.coords.get_mut(&key) {
            c.1 = build;
            return c.0.clone();
        }
        let mut c = String::with_capacity(pts.len() * 24 + 2);
        c.push('[');
        for (i, p) in pts.iter().enumerate() {
            if i > 0 {
                c.push(',');
            }
            self.write_ll(&mut c, *p);
        }
        c.push(']');
        let c: std::rc::Rc<str> = c.into();
        self.cache.coords.insert(key, (c.clone(), build));
        c
    }
    /// Purpose: [`Layers::centre_text`] of a track's centre line from 0 to `length` m, at most about
    /// 400 points, from the cache when the same samples were drawn in the build before: they are then
    /// not cut and thinned out again.
    fn track_centre_text(&mut self, centre: &[Sample], length: f64) -> std::rc::Rc<str> {
        let mut f = Fingerprint::new(TRACK_CENTRE_KIND);
        f.add(centre.len() as u64);
        f.add(length.to_bits());
        for q in centre {
            f.add_p(q.p);
            f.add(q.h.to_bits());
            f.add(q.k.to_bits());
            f.add(q.s.to_bits());
        }
        let key = (f.0, f.1);
        let build = self.cache.build;
        if let Some(c) = self.cache.coords.get_mut(&key) {
            c.1 = build;
            return c.0.clone();
        }
        let c = self.centre_text(
            &slice(centre, 0.0, length)
                .iter()
                .step_by((centre.len() / 400).max(1))
                .map(|q| q.p)
                .collect::<Vec<_>>(),
        );
        self.cache.coords.insert(key, (c.clone(), build));
        c
    }
    /// Purpose: a double track's lines as JSON `[[[lon, lat, s], ...], ...]` text (at most about 400
    /// points a line, and its last one; chainage on the centre line, m, to 0.1 m), from the cache
    /// when the same samples were written in the build before.
    fn lines_text(&mut self, lines: &[Vec<Sample>]) -> std::rc::Rc<str> {
        // The fingerprint of each line's length and its points and chainages, without gathering them first.
        let mut f = Fingerprint::new(LINES_KIND);
        f.add(lines.iter().map(|l| 1 + 2 * l.len()).sum::<usize>() as u64);
        for l in lines {
            f.add_p(P2::new(l.len() as f64, f64::NAN));
            for q in l {
                f.add_p(q.p);
                f.add_p(P2::new(q.s, 0.0));
            }
        }
        let key = (f.0, f.1);
        let build = self.cache.build;
        if let Some(c) = self.cache.coords.get_mut(&key) {
            c.1 = build;
            return c.0.clone();
        }
        let mut c = String::from("[");
        for (k, l) in lines.iter().enumerate() {
            if k > 0 {
                c.push(',');
            }
            c.push('[');
            let step = (l.len() / 400).max(1);
            let last = l.last().filter(|_| (l.len() - 1) % step != 0);
            for (i, q) in l.iter().step_by(step).chain(last).enumerate() {
                if i > 0 {
                    c.push(',');
                }
                self.write_ll(&mut c, q.p);
                c.pop();
                c.push(',');
                write_number(&mut c, (q.s * 10.0).round() / 10.0);
                c.push(']');
            }
            c.push(']');
        }
        c.push(']');
        let c: std::rc::Rc<str> = c.into();
        self.cache.coords.insert(key, (c.clone(), build));
        c
    }
    fn line(&mut self, layer: &str, pts: &[P2], props: Value) {
        if pts.len() < 2 {
            return;
        }
        let c = self.coordinates(pts, MAP_TOLERANCE_M, false);
        self.push(layer, "LineString", &c, &props);
    }
    fn polygon(&mut self, layer: &str, ring: &[P2], props: Value) {
        if ring.len() < 3 {
            return;
        }
        let c = self.coordinates(ring, MAP_TOLERANCE_M, true);
        self.push(layer, "Polygon", &c, &props);
    }
    /// Purpose: the coordinates text of a line beside the samples `pts`, `o(sample)` metres to the
    /// left, or with `band` of the outline `o(sample)` metres to each side (see [`band`]), from the
    /// cache when the same samples and distances were drawn in the build before: the points beside a
    /// track are then not worked out again (most of redrawing a large network after one edit went
    /// into the rails, beds and walls of the tracks that had not changed: Syria test).
    fn offset_text(
        &mut self,
        pts: &[Sample],
        o: impl Fn(&Sample) -> f64,
        band_of: bool,
    ) -> std::rc::Rc<str> {
        let mut f = Fingerprint::new(if band_of { BAND_KIND } else { OFFSET_KIND });
        f.add(pts.len() as u64);
        for q in pts {
            f.add_p(q.p);
            f.add(q.h.to_bits());
            f.add(o(q).to_bits());
        }
        let key = (f.0, f.1);
        let build = self.cache.build;
        if let Some(c) = self.cache.coords.get_mut(&key) {
            c.1 = build;
            return c.0.clone();
        }
        let c = if band_of {
            self.coordinates(&band(pts, o), MAP_TOLERANCE_M, true)
        } else {
            self.coordinates(&offset_line(pts, |q| o(q)), MAP_TOLERANCE_M, false)
        };
        self.cache.coords.insert(key, (c.clone(), build));
        c
    }
    /// Purpose: [`Layers::line`] of the line `o(sample)` metres left of the samples `pts`.
    fn offset_line(
        &mut self,
        layer: &str,
        pts: &[Sample],
        o: impl Fn(&Sample) -> f64,
        props: Value,
    ) {
        if pts.len() < 2 {
            return;
        }
        let c = self.offset_text(pts, o, false);
        self.push(layer, "LineString", &c, &props);
    }
    /// Purpose: [`Layers::polygon`] of the band `half(sample)` metres each side of the samples `pts`.
    fn band(&mut self, layer: &str, pts: &[Sample], half: impl Fn(&Sample) -> f64, props: Value) {
        if 2 * pts.len() < 3 {
            return;
        }
        let c = self.offset_text(pts, half, true);
        self.push(layer, "Polygon", &c, &props);
    }
    fn point(&mut self, layer: &str, p: P2, props: Value) {
        let mut c = String::with_capacity(32);
        self.write_ll(&mut c, p);
        self.push(layer, "Point", &c, &props);
    }
}

/// How far a line or outline drawn on the map may stray from its points, m: a few centimetres, under a pixel
/// at the closest zoom. Points kept every few millimetres made the map layers of a large network megabytes
/// that the map tiled anew on each edit (Homlo: the rail editor is slow).
const MAP_TOLERANCE_M: f64 = 0.03;
/// Points a kept stretch may span at most, so that the check of a long straight stays short.
const MAX_SPAN: usize = 256;

/// Purpose: the points of a line to draw, without those that lie within `tol` of the line between the
/// points kept on either side of them (every point left out is checked, so the drawn line strays by at most
/// `tol` from any of them).
fn simplify_within(pts: &[P2], tol: f64) -> Vec<P2> {
    if pts.len() < 3 {
        return pts.to_vec();
    }
    let mut out = vec![pts[0]];
    let mut a = 0;
    let mut i = 1;
    while i < pts.len() - 1 {
        let b = pts[i + 1];
        let (pa, ab) = (pts[a], b.sub(pts[a]));
        let l = ab.len();
        let strays = |p: P2| {
            if l > 0.0 {
                ab.cross(p.sub(pa)).abs() / l > tol
            } else {
                p.dist(pa) > tol
            }
        };
        if i + 1 - a > MAX_SPAN || pts[a + 1..=i].iter().any(|&p| strays(p)) {
            out.push(pts[i]);
            a = i;
        }
        i += 1;
    }
    out.push(pts[pts.len() - 1]);
    out
}

fn offset_line(pts: &[Sample], o: impl Fn(&Sample) -> f64) -> Vec<P2> {
    pts.iter().map(|q| q.offset(o(q))).collect()
}

/// Band polygon round a centre line, `half(sample)` metres each side.
fn band(pts: &[Sample], half: impl Fn(&Sample) -> f64) -> Vec<P2> {
    let mut ring: Vec<P2> = pts.iter().map(|q| q.offset(half(q))).collect();
    ring.extend(pts.iter().rev().map(|q| q.offset(-half(q))));
    ring
}

fn level_name(l: Option<Level>) -> Value {
    l.map_or(json!("ramp"), |l| json!(l))
}

/// A view in parts: the map layers apart from the rest, so that an editor can compare each layer
/// with the one before and redraw only the features that changed.
pub struct ViewParts {
    /// The view's JSON text up to the value of its `layers` member.
    pub head: String,
    /// The view's JSON text after the value of its `layers` member.
    pub tail: String,
    /// The layers by name, in alphabetical order: each one's GeoJSON features as JSON text, one
    /// feature per line.
    pub layers: Vec<(String, String)>,
}

impl ViewParts {
    /// Purpose: the whole view as JSON text (see [`view`]).
    pub fn json(&self) -> String {
        let n: usize = self.layers.iter().map(|l| l.1.len() + l.0.len() + 48).sum();
        let mut out = String::with_capacity(self.head.len() + self.tail.len() + n + 2);
        out.push_str(&self.head);
        out.push('{');
        for (i, (k, v)) in self.layers.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&Value::String(k.clone()).to_string());
            out.push_str(":{\"features\":[");
            // One feature per line becomes the members of a JSON array.
            for (j, f) in v.split('\n').enumerate() {
                if j > 0 {
                    out.push(',');
                }
                out.push_str(f);
            }
            out.push_str("],\"type\":\"FeatureCollection\"}");
        }
        out.push('}');
        out.push_str(&self.tail);
        out
    }
}

/// Purpose: everything the editor needs after a rebuild, as one JSON value.
pub fn view(dz: &Design) -> Value {
    serde_json::from_str(&view_json(dz, &mut ViewCache::default())).unwrap_or(Value::Null)
}

/// Purpose: [`view`] as JSON text, written without building the whole value first.
/// Inputs: the design, and the coordinates kept from the build before (an empty one works too).
/// Side effects: `cache` afterwards holds the coordinates this view drew.
pub fn view_json(dz: &Design, cache: &mut ViewCache) -> String {
    view_parts(dz, cache).json()
}

/// The map layers a full build adds to the quick build's, from its checks: the signals, level crossings and
/// crossings of tracks, street running and the existing railways joined. Every other layer is the same in a
/// quick build (with the streets). The railway editor's `CHECK_LAYERS` (railEdit.worker.ts) lists the same.
pub const CHECK_LAYERS: [&str; 4] = ["existing", "level_crossings", "signals", "street_running"];

/// Purpose: [`view_json`] with the map layers apart from the rest (see [`ViewParts`]).
pub fn view_parts(dz: &Design, cache: &mut ViewCache) -> ViewParts {
    parts(dz, cache, false)
}

/// Purpose: [`view_parts`] with only the layers of [`CHECK_LAYERS`], the rest of the view whole. The railway
/// editor draws the other layers from the quick build of its geometry worker and kept only these of its checks
/// worker's full build: making and sending every layer there took seconds on a national network (Syria, SYR-2).
pub fn view_parts_checks(dz: &Design, cache: &mut ViewCache) -> ViewParts {
    parts(dz, cache, true)
}

/// Purpose: the view in parts, with every layer or only those of the checks (`checks_only`).
fn parts(dz: &Design, cache: &mut ViewCache, checks_only: bool) -> ViewParts {
    let net = &dz.network;
    cache.begin(dz.proj);
    let mut ly = Layers {
        proj: dz.proj,
        out: BTreeMap::new(),
        cache,
        checks_only,
    };
    // The elements the geometry layers are drawn from: none when only the checks' layers are made.
    fn drawn<T>(checks_only: bool, all: &[T]) -> &[T] {
        if checks_only {
            &[]
        } else {
            all
        }
    }
    for k in [
        "structures",
        "edges",
        "tracks",
        "rails",
        "platforms",
        "wires",
        "masts",
        "markers",
        "level_crossings",
        "signals",
        "street_running",
        "existing",
        "corridors",
        "connections",
        "abandoned",
    ] {
        if !checks_only || CHECK_LAYERS.contains(&k) {
            ly.out.insert(k.into(), String::new());
        }
    }
    let mut pieces: Vec<(Vec<Sample>, Value)> = Vec::new();

    // Stations.
    for (st, doc) in drawn(checks_only, &dz.stations).iter().zip(&net.stations) {
        let z = st.level.order();
        let sm = dz.station_mode(doc);
        let sp = dz.params_for(sm);
        // The box follows the station's curve: its right side, then its left side back.
        let right_side = st.offset_points(-st.half_w);
        let left_side = st.offset_points(st.half_w);
        let mut box_ring = right_side.clone();
        box_ring.extend(left_side.iter().rev());
        let kind = if st.level.underground() {
            "station_box"
        } else if st.level.elevated() {
            "deck"
        } else if st.level == Level::Cutting {
            "cutting"
        } else {
            "ballast"
        };
        ly.polygon(
            "structures",
            &box_ring,
            json!({"kind": kind, "z": z, "ref": st.id, "deep": st.level == Level::Underground2}),
        );
        if st.level != Level::Street {
            let wall = if st.level.underground() {
                "tunnel_wall"
            } else if st.level == Level::Cutting {
                "cutting_edge"
            } else {
                "deck_edge"
            };
            let props = json!({"kind": wall, "z": z, "ref": st.id, "deep": st.level == Level::Underground2});
            ly.line("edges", &right_side, props.clone());
            ly.line("edges", &left_side, props.clone());
            // End walls with openings where tracks leave.
            for end in [0u8, 1] {
                let a = st.end_a(end);
                let mut open: Vec<(f64, f64)> = Vec::new();
                for t in &net.tracks {
                    for anc in [Some(&t.start), t.end.as_ref()].into_iter().flatten() {
                        if let Anchor::Station {
                            station,
                            end: e,
                            tracks,
                        } = anc
                        {
                            if *station == st.id && *e == end {
                                let ns: Vec<f64> = tracks
                                    .iter()
                                    .filter(|i| **i < st.tracks.len())
                                    .map(|i| st.track_n(*i, a))
                                    .collect();
                                if let (Some(lo), Some(hi)) = (
                                    ns.iter().copied().reduce(f64::min),
                                    ns.iter().copied().reduce(f64::max),
                                ) {
                                    open.push((lo - 2.5, hi + 2.5));
                                }
                            }
                        }
                    }
                }
                open.sort_by(|x, y| x.0.total_cmp(&y.0));
                let mut n = -st.half_w;
                for (o0, o1) in open {
                    if o0 > n {
                        ly.line("edges", &[st.point(a, n), st.point(a, o0)], props.clone());
                    }
                    n = n.max(o1);
                }
                if n < st.half_w {
                    ly.line(
                        "edges",
                        &[st.point(a, n), st.point(a, st.half_w)],
                        props.clone(),
                    );
                }
            }
        }
        for j in 0..st.platforms.len() {
            ly.polygon(
                "platforms",
                &st.platform_ring(j),
                json!({"kind": "platform", "z": z, "ref": st.id, "name": doc.name}),
            );
            for left in [false, true] {
                ly.line(
                    "platforms",
                    &st.platform_edge_points(j, left),
                    json!({"kind": "platform_edge", "z": z, "ref": st.id}),
                );
            }
            // Tapered tips are too narrow to board from: drawn hatched, outside the usable length.
            for e in [0u8, 1] {
                let end = &st.ends[e as usize];
                if !end.taper || end.start >= st.platform_half {
                    continue;
                }
                let sg = if e == 1 { 1.0 } else { -1.0 };
                let xs = st.stations_between(sg * end.start, sg * st.platform_half);
                let wide: Vec<f64> = xs
                    .into_iter()
                    .filter(|a| {
                        let (n0, n1) = st.platform_edges(j, *a);
                        n1 - n0 >= 0.6
                    })
                    .collect();
                if wide.len() < 2 {
                    continue;
                }
                let mut tip: Vec<P2> = wide
                    .iter()
                    .map(|a| st.point(*a, st.platform_edges(j, *a).0))
                    .collect();
                tip.extend(
                    wide.iter()
                        .rev()
                        .map(|a| st.point(*a, st.platform_edges(j, *a).1)),
                );
                ly.polygon(
                    "platforms",
                    &tip,
                    json!({"kind": "platform_tip", "z": z, "ref": st.id}),
                );
            }
        }
        ly.point(
            "markers",
            st.point(0.0, st.half_w + 6.0),
            json!({"kind": "station_label", "z": z, "ref": st.id, "name": doc.name}),
        );
        let embedded = sm.street_running() && st.level == Level::Street;
        for (i, t) in st.tracks.iter().enumerate() {
            let pts = with_headings(&st.track_points(i));
            let third_side = if t.platform_left { -1.0 } else { 1.0 };
            pieces.push((
                pts,
                json!({"kind": "station", "ref": st.id, "index": i, "z": z, "bed": if embedded {"embedded"} else {"ballast"},
                       "use": "running", "third": sp.third_rail_default(), "third_side": third_side,
                       "overhead": !sp.third_rail_default() && sp.electrification != "none",
                       "underground": st.level.underground(), "mode": sm, "gauge": sp.gauge_m()}),
            ));
        }
        ly.line(
            "corridors",
            &st.offset_points(0.0),
            json!({"kind": "station", "z": z, "ref": st.id, "underground": st.level.underground()}),
        );
    }

    // Coarse cells: only the masts ask, a few metres round each, and each cell made is an allocation.
    let mut grid = Grid::new(100.0);
    for g in drawn(checks_only, &dz.tracks) {
        for l in &g.lines {
            grid.add(g.id, l);
        }
    }
    // Tracks.
    for g in drawn(checks_only, &dz.tracks) {
        let Some(t) = dz.doc_track(g.id) else {
            continue;
        };
        if g.length < 0.1 {
            continue;
        }
        let tm = dz.track_mode(g.id);
        let p = dz.track_params(g.id);
        let gauge = p.gauge_m();
        let embedded = dz.embedded(t);
        let third = dz.third_rail(t);
        let overhead = dz.overhead(t);
        let storage = t.usage == TrackUse::Storage;
        let half = |q: &Sample| g.spacing_at(q.s) / 2.0 + gauge / 2.0 + p.structure_outline_m;
        for z in &g.zones {
            let order = match (z.level, z.ramp) {
                (Some(l), _) => l.order(),
                (None, Some(r)) => g.ramps[r].order(),
                _ => Level::Street.order(),
            };
            let centre = slice(&g.centre, z.s0, z.s1);
            let lvl = z.level;
            let underground = lvl.map_or_else(
                || {
                    z.ramp
                        .is_some_and(|r| g.ramps[r].order() < Level::Cutting.order())
                },
                |l| l.underground(),
            );
            let common = json!({"ref": g.id, "z": order, "mode": tm});
            let props = |extra: Value| {
                let mut m = common.as_object().unwrap().clone();
                m.extend(extra.as_object().unwrap().clone());
                Value::Object(m)
            };
            match lvl {
                Some(l) if l.underground() => {
                    ly.band(
                        "structures",
                        &centre,
                        half,
                        props(json!({"kind": "tunnel", "deep": l == Level::Underground2})),
                    );
                    for sg in [1.0, -1.0] {
                        ly.offset_line(
                            "edges",
                            &centre,
                            |q| sg * (half(q) + 0.3),
                            props(json!({"kind": "tunnel_wall", "deep": l == Level::Underground2})),
                        );
                    }
                }
                Some(l) if l.elevated() => {
                    ly.band(
                        "structures",
                        &centre,
                        half,
                        props(json!({"kind": "deck", "deep": l == Level::Elevated2})),
                    );
                    for sg in [1.0, -1.0] {
                        ly.offset_line(
                            "edges",
                            &centre,
                            |q| sg * half(q),
                            props(json!({"kind": "deck_edge", "deep": l == Level::Elevated2})),
                        );
                    }
                }
                Some(Level::Cutting) => {
                    // An open cutting: the trench with its walls, the track bed in it.
                    ly.band(
                        "structures",
                        &centre,
                        |q| half(q) + 0.3,
                        props(json!({"kind": "cutting"})),
                    );
                    ly.band(
                        "structures",
                        &centre,
                        |q| half(q) - 0.4,
                        props(json!({"kind": "ballast"})),
                    );
                    for sg in [1.0, -1.0] {
                        ly.offset_line(
                            "edges",
                            &centre,
                            |q| sg * (half(q) + 0.3),
                            props(json!({"kind": "cutting_edge", "deep": false})),
                        );
                    }
                }
                Some(_) => {
                    let kind = if embedded { "paving" } else { "ballast" };
                    ly.band(
                        "structures",
                        &centre,
                        |q| half(q) - 0.4,
                        props(json!({"kind": kind})),
                    );
                }
                None => {
                    let r = &g.ramps[z.ramp.unwrap_or(0)];
                    ly.band(
                        "structures",
                        &centre,
                        half,
                        props(json!({"kind": "ramp", "underground": underground})),
                    );
                    // A ramp into an open cutting runs between cutting walls, not on a deck.
                    let open_cut = !underground && (r.from.below_street() || r.to.below_street());
                    let edge = if underground {
                        "tunnel_wall"
                    } else if open_cut {
                        "cutting_edge"
                    } else {
                        "deck_edge"
                    };
                    for sg in [1.0, -1.0] {
                        ly.offset_line(
                            "edges",
                            &centre,
                            |q| sg * half(q),
                            props(json!({"kind": edge, "deep": false})),
                        );
                    }
                    // Portal or abutment across the deep (or high) end; none where a cutting meets the street.
                    let deep_start = r.from.height_m(p).abs() >= r.to.height_m(p).abs();
                    let q = if open_cut {
                        None
                    } else if deep_start {
                        centre.first()
                    } else {
                        centre.last()
                    };
                    if let Some(q) = q {
                        let w = half(q) + 0.6;
                        ly.line(
                            "edges",
                            &[q.offset(w), q.offset(-w)],
                            props(json!({"kind": "portal", "deep": false})),
                        );
                    }
                }
            }
            ly.line(
                "corridors",
                &centre.iter().map(|q| q.p).collect::<Vec<_>>(),
                props(json!({"kind": "track", "underground": underground, "use": if storage {"storage"} else {"running"}})),
            );
            for (li, line) in g.lines.iter().enumerate() {
                // The right line is not built along a single-track stretch (B091).
                // Neither line over a merge.
                let mut gone = g.merged.clone();
                if li == 1 {
                    gone.extend(g.dropped.iter().copied());
                }
                let parts = built_parts(z.s0, z.s1, &gone);
                for [s0, s1] in parts {
                    let pts = slice(line, s0, s1);
                    // Third rail on the outer side, away from the other track.
                    let third_side = if g.ntracks == 2 {
                        if li == 0 {
                            1.0
                        } else {
                            -1.0
                        }
                    } else {
                        -1.0
                    };
                    pieces.push((
                    pts,
                    props(json!({"kind": "track", "line": li, "bed": if lvl == Some(Level::Street) && embedded {"embedded"} else {"ballast"},
                                 "use": if storage {"storage"} else {"running"}, "third": third, "third_side": third_side,
                                 "overhead": overhead, "underground": underground, "gauge": gauge})),
                ));
                }
            }
        }
        // Buffer stops at free ends, not where a track carries on: on a double track's end that a single
        // track carries on from one line of, the other line's.
        for (anchor, at_start) in [(Some(&t.start), true), (t.end.as_ref(), false)] {
            let free = anchor.is_none_or_free();
            let end = if at_start { 0 } else { 1 };
            if !free {
                continue;
            }
            let met = dz.ends_met.contains(&(g.id, end));
            // A merge at this end leads the lines into one track: no buffer stops.
            let edge = if at_start { 0.0 } else { g.length };
            if g.merged
                .iter()
                .any(|m| (m[0] - 0.5..=m[1] + 0.5).contains(&edge))
            {
                continue;
            }
            for line in &g.lines {
                let q = if at_start { line.first() } else { line.last() };
                if met && q.is_some_and(|q| crate::design::line_end_met(dz, g.id, end, q.p)) {
                    continue;
                }
                if let Some(q) = q {
                    ly.line(
                        "markers",
                        &[q.offset(1.2), q.offset(-1.2)],
                        json!({"kind": "buffer", "z": g.order_at(q.s), "ref": g.id}),
                    );
                }
            }
        }
        // Overhead line masts outside the tracks, not in tunnels.
        if overhead {
            let span = p.ocl_span_m.max(10.0);
            let mut s = span / 2.0;
            let mut mast_props: Option<(u8, String, String)> = None;
            while s < g.length {
                let open = g.level_at(s).is_some_and(|l| !l.underground());
                if open {
                    let q = crate::geom::at_s(&g.centre, s);
                    let e = g.spacing_at(s) / 2.0;
                    let sides: &[f64] = if g.ntracks == 2 {
                        &[1.0, -1.0]
                    } else {
                        &[-1.0]
                    };
                    for sg in sides {
                        let mast = q.offset(sg * (e + MAST_OFFSET_M));
                        let mut blocked = false;
                        grid.near(mast, 2.5, |owner, _, _| blocked |= owner != g.id);
                        if blocked {
                            continue;
                        }
                        // The properties written once for each level along the track: a long
                        // electrified network has tens of thousands of masts.
                        let z = g.order_at(s);
                        if mast_props.as_ref().is_none_or(|m| m.0 != z) {
                            mast_props = Some((
                                z,
                                json!({"kind": "mast", "z": z, "ref": g.id}).to_string(),
                                json!({"kind": "cantilever", "z": z, "ref": g.id}).to_string(),
                            ));
                        }
                        let Some((_, mp, cp)) = mast_props.as_ref() else {
                            continue;
                        };
                        let mut at = String::with_capacity(32);
                        ly.write_ll(&mut at, mast);
                        ly.push_text("masts", "Point", &at, mp);
                        let arm = ly.coordinates(&[mast, q.offset(sg * e)], MAP_TOLERANCE_M, false);
                        ly.push_text("masts", "LineString", &arm, cp);
                    }
                }
                s += span;
            }
        }
    }

    // Switch paths.
    for sw in drawn(checks_only, &dz.switches) {
        let Some(g) = dz.track(sw.track) else {
            continue;
        };
        let t = dz.doc_track(sw.track);
        let mid = (sw.s0 + sw.s1) / 2.0;
        let z = g.order_at(mid.clamp(0.0, g.length));
        let lvl = g.level_at(mid.clamp(0.0, g.length));
        let embedded = t.is_some_and(|t| dz.embedded(t)) && lvl == Some(Level::Street);
        let overhead = t.is_some_and(|t| dz.overhead(t));
        let sm = dz.track_mode(sw.track);
        let p = dz.params_for(sm);
        let gauge = p.gauge_m();
        let half_w = gauge / 2.0 + p.structure_outline_m;
        for path in &sw.paths {
            if lvl.is_some_and(|l| l != Level::Street) {
                let kind = if lvl.is_some_and(|l| l.underground()) {
                    "tunnel"
                } else if lvl == Some(Level::Cutting) {
                    "cutting"
                } else {
                    "deck"
                };
                ly.band(
                    "structures",
                    path,
                    |_| half_w,
                    json!({"kind": kind, "z": z, "ref": sw.id, "deep": false}),
                );
            } else {
                let kind = if embedded { "paving" } else { "ballast" };
                ly.band(
                    "structures",
                    path,
                    |_| half_w - 0.4,
                    json!({"kind": kind, "z": z, "ref": sw.id}),
                );
            }
            pieces.push((
                path.clone(),
                json!({"kind": "switch", "ref": sw.id, "z": z, "bed": if embedded {"embedded"} else {"ballast"},
                       "use": "running", "third": false, "third_side": 0.0, "overhead": overhead,
                       "underground": lvl.is_some_and(|l| l.underground()), "mode": sm, "gauge": gauge}),
            ));
        }
        for d in &sw.diamonds {
            ly.point(
                "markers",
                *d,
                json!({"kind": "diamond", "z": z, "ref": sw.id}),
            );
        }
        for toe in &sw.toes {
            ly.point(
                "markers",
                *toe,
                json!({"kind": "toe", "z": z, "ref": sw.id}),
            );
        }
    }
    // Crossings of two tracks come from the checks: drawn with the level crossings, which only a full
    // build makes, so the editor can draw the geometry from a quick build and these from the full one.
    for c in &dz.crossings {
        let kind = match c.kind {
            CrossingKind::Diamond => "diamond",
            CrossingKind::GradeSeparated => "bridge",
            CrossingKind::Clash => "clash",
        };
        ly.point(
            "level_crossings",
            c.p,
            json!({"kind": kind, "z": 4, "ref": c.tracks[1]}),
        );
    }
    // System changeover points, with the railway systems that join at each.
    let mut changeovers = Vec::new();
    for c in &net.changeovers {
        let p = P2::new(c.x, c.y);
        ly.point(
            "markers",
            p,
            json!({"kind": "changeover", "z": 5, "ref": c.id, "name": c.name}),
        );
        changeovers.push(json!({
            "id": c.id, "lonlat": ly.ll(p),
            "joins": crate::design::changeover_modes(dz, c, None),
        }));
    }

    // Level crossings: the street surface across the sleepers (rails stay on top), the stop
    // lines road vehicles wait behind and, where the crossing has them, the barriers.
    for x in &dz.level_crossings {
        let Some(g) = dz.track(x.track) else {
            continue;
        };
        let p = dz.track_params(x.track);
        let ds = x.street_dir;
        let dt = P2::dir(crate::geom::at_s(&g.centre, x.s).h);
        let sin = x.angle.sin().max(0.05);
        // The deck covers the sleepers of every line: half the spacing plus half a sleeper.
        let deck = g.spacing_at(x.s) / 2.0 + (p.gauge_m() + 1.165) / 2.0 + 0.3;
        let (a, b) = (deck / sin, x.street_width_m / 2.0 / sin);
        let corner = |i: f64, j: f64| x.p.add(ds.mul(i * a)).add(dt.mul(j * b));
        let z = Level::Street.order();
        let props = |kind: &str| json!({"kind": kind, "z": z, "ref": x.track, "id": x.id, "standard": x.standard, "path": x.path});
        ly.polygon(
            "level_crossings",
            &[
                corner(-1.0, -1.0),
                corner(1.0, -1.0),
                corner(1.0, 1.0),
                corner(-1.0, 1.0),
            ],
            props("deck"),
        );
        let n = ds.left();
        let half = x.street_width_m / 2.0;
        for k in [-1.0, 1.0] {
            let c = x.p.add(ds.mul(k * x.keep_clear_m));
            ly.line(
                "level_crossings",
                &[c.add(n.mul(-half)), c.add(n.mul(half))],
                props("stop_line"),
            );
            if matches!(
                x.protection,
                crate::street::Protection::Barriers | crate::street::Protection::PathGates
            ) {
                // A half barrier across the lane that approaches the crossing (right-hand
                // traffic), 1 m beyond the stop line.
                let c = x.p.add(ds.mul(k * (x.keep_clear_m - 1.0)));
                let side = n.mul(k);
                ly.line(
                    "level_crossings",
                    &[c.add(side.mul(half)), c],
                    props("barrier"),
                );
            }
        }
    }

    // Street running: the edges of the tram's own lane (solid) or, in mixed traffic, of the
    // space the tram sweeps in the traffic lane (dashed).
    for r in &dz.street_running {
        let Some(g) = dz.track(r.track) else {
            continue;
        };
        if r.running == crate::street_running::Running::PedestrianZone {
            continue;
        }
        let pts = slice(&g.centre, r.from_m, r.to_m);
        let z = Level::Street.order();
        let kind = match r.running {
            crate::street_running::Running::Reserved => "tram_lane",
            _ => "shared_lane",
        };
        for side in [-1.0, 1.0] {
            ly.line(
                "street_running",
                &offset_line(&pts, |_| side * r.tram_lane_m / 2.0),
                json!({"kind": kind, "z": z, "ref": r.track, "id": r.id}),
            );
        }
    }

    // Existing railways from OpenStreetMap, under the design, and where new track joins them.
    for e in &dz.existing {
        let r = &e.rail;
        ly.line(
            "existing",
            &e.pts,
            json!({"kind": r.kind, "status": r.status, "name": r.name, "way": r.way,
                   "z": r.level().order(), "electrified": r.electrified, "service": r.service}),
        );
    }
    for j in &dz.joins {
        ly.point(
            "existing",
            j.p,
            json!({"kind": "join", "ref": j.track, "way": j.way, "continues": j.continues}),
        );
    }

    // Signals of the effective plan: a post on the right of the track in the direction of travel, and a
    // short arm pointing that way, so the facing reads on the map.
    let mut signal_list: Vec<Value> = Vec::new();
    for ps in &dz.signals {
        let sg = &ps.signal;
        let Some((p, h)) = crate::signal::locate(dz, &sg.at) else {
            continue;
        };
        let dir = P2::dir(h).mul(f64::from(sg.facing.signum()));
        let right = dir.left().mul(-1.0);
        let z = match sg.at {
            crate::signal::SignalAt::Track { track, s, .. } => {
                dz.track(track).map_or(2, |g| g.order_at(s))
            }
            crate::signal::SignalAt::Station { station, .. } => {
                dz.station(station).map_or(2, |st| st.level.order())
            }
            crate::signal::SignalAt::Leg { switch, .. } => dz
                .switch(switch)
                .and_then(|sw| dz.track(sw.track).map(|g| g.order_at(sw.s0)))
                .unwrap_or(2),
        };
        let lineside = !(sg.kind == crate::signal::SignalKind::Block
            && dz
                .signal_params(&sg.at)
                .is_some_and(|p| crate::signal::system_of(p) == crate::signal::System::Cab));
        let props = |kind: &str| json!({"kind": kind, "z": z, "ref": sg.id, "signal": sg.kind, "lineside": lineside, "auto": ps.auto});
        let (foot, head) = (p.add(right.mul(1.6)), p.add(right.mul(3.0)));
        // Post and arm in one line, and only what draws it: a network of a few hundred kilometres has thousands
        // of signals, each two lines with every property made the layer megabytes.
        ly.line(
            "signals",
            &[foot, head, head.add(dir.mul(2.0))],
            json!({"kind": "signal_post"}),
        );
        ly.point("signals", head, props("signal"));
        signal_list.push(json!({
            "id": sg.id, "kind": sg.kind, "name": sg.name, "facing": sg.facing, "at": sg.at,
            "lineside": lineside, "lonlat": ly.ll(head), "auto": ps.auto, "speed_kmh": sg.speed_kmh,
        }));
    }

    // Track pieces: centre line (beds, sleepers, single-line view), rails, wires and third rail.
    let gaps: Vec<(u32, f64, f64)> = dz
        .switches
        .iter()
        .map(|s| (s.track, s.s0 - 4.0, s.s1 + 4.0))
        .collect();
    // Slip curves in diamond crossings, drawn as track.
    for sl in drawn(checks_only, &dz.slips).iter().filter(|s| s.ok) {
        let (Some(t), Some(g)) = (dz.doc_track(sl.tracks[0]), dz.track(sl.tracks[0])) else {
            continue;
        };
        let m = dz.track_mode(t.id);
        let lvl = g.level_at(sl.s[0]).unwrap_or(t.level);
        for c in &sl.curves {
            pieces.push((
                crate::geom::with_headings(c),
                json!({"kind": "slip", "ref": t.id, "z": lvl.order(), "bed": if dz.embedded(t) {"embedded"} else {"ballast"},
                       "use": "running", "third": false, "third_side": 0.0, "overhead": dz.overhead(t),
                       "underground": lvl.underground(), "mode": m, "gauge": dz.params_for(m).gauge_m()}),
            ));
        }
    }
    for (pts, props) in &pieces {
        if pts.len() < 2 {
            continue;
        }
        let centre: Vec<P2> = pts.iter().map(|q| q.p).collect();
        let gauge = props["gauge"].as_f64().unwrap_or(1.435);
        ly.line("tracks", &centre, props.clone());
        let mut rp = props.clone();
        rp["kind"] = json!("rail");
        ly.offset_line("rails", pts, |_| gauge / 2.0, rp.clone());
        ly.offset_line("rails", pts, |_| -gauge / 2.0, rp);
        let underground = props["underground"].as_bool().unwrap_or(false);
        let z = props["z"].clone();
        let r = props["ref"].clone();
        if props["overhead"].as_bool().unwrap_or(false) {
            ly.line(
                "wires",
                &centre,
                json!({"kind": "contact_wire", "z": z, "ref": r, "underground": underground}),
            );
        }
        if props["third"].as_bool().unwrap_or(false) {
            let side = props["third_side"].as_f64().unwrap_or(1.0);
            let id = r.as_u64().unwrap_or(0) as u32;
            let mut run: Vec<P2> = Vec::new();
            let flush = |run: &mut Vec<P2>, ly: &mut Layers| {
                if run.len() >= 2 {
                    ly.line(
                        "wires",
                        run,
                        json!({"kind": "third_rail", "z": z, "ref": r}),
                    );
                }
                run.clear();
            };
            for q in pts {
                let in_gap = gaps
                    .iter()
                    .any(|(t, a, b)| *t == id && q.s > *a && q.s < *b)
                    || dz
                        .crossings
                        .iter()
                        .any(|c| c.kind == CrossingKind::Diamond && c.p.dist(q.p) < 9.0);
                if in_gap {
                    flush(&mut run, &mut ly);
                } else {
                    run.push(q.offset(side * (gauge / 2.0 + THIRD_RAIL_OFFSET_M)));
                }
            }
            flush(&mut run, &mut ly);
        }
    }

    // Connection points a track can start or end at.
    let mut used: Vec<Anchor> = Vec::new();
    for t in &net.tracks {
        used.push(t.start.clone());
        if let Some(e) = &t.end {
            used.push(e.clone());
        }
    }
    let mut connections = Vec::new();
    for st in &dz.stations {
        for c in &st.connections {
            let anchor = Anchor::Station {
                station: st.id,
                end: c.end,
                tracks: c.tracks.clone(),
            };
            connections.push((anchor, c.p, c.dir, c.tracks.len(), st.level));
        }
    }
    for sw in &dz.switches {
        for (leg, a) in sw.anchors.iter().enumerate() {
            let anchor = Anchor::Switch { switch: sw.id, leg };
            let n = if sw.kind == SwitchKind::DoubleJunction {
                2
            } else {
                1
            };
            connections.push((
                anchor,
                a.p,
                a.dir.unwrap_or_default(),
                n,
                a.level.unwrap_or(Level::Street),
            ));
        }
    }
    let mut conn_out = Vec::new();
    for (i, (anchor, at, dir, n, level)) in connections.iter().enumerate() {
        let is_used = used.contains(anchor);
        ly.point(
            "connections",
            *at,
            json!({"index": i, "tracks": n, "used": is_used, "z": level.order(), "pair": *n == 2}),
        );
        conn_out.push(json!({
            "index": i, "anchor": anchor, "lonlat": ly.ll(*at), "tracks": n, "used": is_used, "level": level,
            "mode": anchor_mode(dz, anchor),
            "bearing_deg": (90.0 - dir.heading().to_degrees()).rem_euclid(360.0),
        }));
    }

    // Abandoned tracks: their centre line only.
    for (_, g) in drawn(checks_only, &dz.abandoned) {
        if g.length >= 0.1 {
            ly.line(
                "abandoned",
                &g.centre.iter().map(|q| q.p).collect::<Vec<_>>(),
                json!({"kind": "track", "ref": g.id}),
            );
        }
    }

    // Edit handles.
    let mut handles = Vec::new();
    let abandoned = dz.abandoned.iter().map(|(t, g)| (g, Some(t)));
    for (g, t) in dz
        .tracks
        .iter()
        .map(|g| (g, dz.doc_track(g.id)))
        .chain(abandoned)
    {
        let Some(t) = t else {
            continue;
        };
        for (i, v) in g.verts.iter().enumerate() {
            let kind = match g.kinds[i] {
                VertexKind::Pi => "pi",
                VertexKind::LeadStart => "lead_start",
                VertexKind::LeadEnd => "lead_end",
                VertexKind::End if matches!(t.end, Some(Anchor::Free { .. })) => "end",
                VertexKind::Start if matches!(t.start, Anchor::Free { .. }) => "start",
                _ => continue,
            };
            let mut h = json!({"track": g.id, "kind": kind, "index": g.pi_of[i], "lonlat": ly.ll(*v), "level": g.vert_levels[i]});
            // Past a curved station the lead's straight starts where the easing out of it ends; the lead's
            // length still counts from the station, so the easing's length comes with it.
            let from = match g.kinds[i] {
                VertexKind::LeadStart => g.verts.first().zip(g.vert_s.first().copied()),
                VertexKind::LeadEnd => g.verts.last().zip(g.vert_s.last().map(|s| g.length - s)),
                _ => None,
            };
            if let Some((f, eased)) = from {
                h["lead_from"] = json!(ly.ll(*f));
                h["lead_from_m"] = json!((eased * 10.0).round() / 10.0);
            }
            handles.push(h);
        }
    }
    for (st, doc) in dz.stations.iter().zip(&net.stations) {
        let rot = st.point(0.0, st.half_w + 14.0);
        handles.push(json!({"station": doc.id, "kind": "rotate", "lonlat": ly.ll(rot)}));
        // The bend grip faces the rotation grip across the station; the end grips sit past each end,
        // only where an end can taper (tracks round an island to bring together).
        let bend = st.point(0.0, -(st.half_w + 14.0));
        handles.push(json!({"station": doc.id, "kind": "bend", "lonlat": ly.ll(bend)}));
        if st.max_delta > 0.0 {
            for e in [0u8, 1] {
                let sg = if e == 1 { 1.0 } else { -1.0 };
                let at = st.point(st.end_a(e) + sg * 10.0, 0.0);
                let kind = if st.ends[e as usize].taper {
                    "end_taper"
                } else {
                    "end_parallel"
                };
                handles
                    .push(json!({"station": doc.id, "kind": kind, "end": e, "lonlat": ly.ll(at)}));
            }
        }
    }

    let stations: Vec<Value> = dz
        .stations
        .iter()
        .zip(&net.stations)
        .map(|(st, doc)| {
            let layout: Vec<&str> = {
                let mut v = Vec::new();
                let mut plats = st.platforms.iter().peekable();
                let mut tracks = st.tracks.iter().peekable();
                // right to left: platforms and tracks interleave by offset
                loop {
                    match (plats.peek(), tracks.peek()) {
                        (Some(pl), Some(tr)) if pl.n0 < tr.n => {
                            v.push(if pl.island { "I" } else { "S" });
                            plats.next();
                        }
                        (_, Some(_)) => {
                            v.push("│");
                            tracks.next();
                        }
                        (Some(pl), None) => {
                            v.push(if pl.island { "I" } else { "S" });
                            plats.next();
                        }
                        (None, None) => break,
                    }
                }
                v
            };
            json!({
                "id": doc.id, "name": doc.name, "tracks": st.tracks.len(),
                "platform_edges": st.tracks.iter().filter(|t| t.platform_left || t.platform_right).count(),
                "layout": layout.join(" "), "box_length_m": st.end_a(1) - st.end_a(0), "box_width_m": st.half_w * 2.0,
                "platform_height_mm": dz.params_for(dz.station_mode(doc)).platform_height_mm, "lonlat": ly.ll(st.centre),
                "mode": dz.station_mode(doc),
                "shape": station_shape(st, dz.params_for(dz.station_mode(doc))),
                "height": dz.heights.stations.get(&st.id).map(|h| json!({
                    "rail_m": h.rail_m, "ground_min_m": h.ground_min_m, "ground_max_m": h.ground_max_m})),
            })
        })
        .collect();

    // Each track as JSON text: its centre line and lines in degrees, the most of it, come from the
    // cache when the track's samples did not change (Damascus, Hijaz: every drag step wrote them all again).
    let tracks: Vec<String> = dz
        .tracks
        .iter()
        .map(|g| {
            let centre = ly.track_centre_text(&g.centre, g.length);
            let lines = if g.ntracks == 2 {
                ly.lines_text(&g.lines)
            } else {
                "[]".into()
            };
            let sp = dz.speeds.get(&g.id);
            let mut pi_s: Vec<Option<f64>> = vec![
                None;
                dz.network
                    .tracks
                    .iter()
                    .find(|t| t.id == g.id)
                    .map_or(0, |t| t.points.len())
            ];
            for (k, pi) in g.pi_of.iter().enumerate() {
                if let (Some(i), Some(s)) = (pi, g.vert_s.get(k)) {
                    if let Some(x) = pi_s.get_mut(*i) {
                        *x = Some(*s);
                    }
                }
            }
            let v = json!({
                "id": g.id, "length_m": g.length, "tracks": g.ntracks, "mode": dz.track_mode(g.id),
                "curves": g.curves.iter().map(|c| json!({
                    "pi": c.pi, "kind": format!("{:?}", c.kind).to_lowercase(), "radius_m": c.radius, "nominal_radius_m": c.nominal_radius,
                    "deflection_deg": c.deflection.to_degrees(), "transition_m": c.transition, "speed_kmh": c.speed_kmh,
                    "cant_mm": c.cant_mm, "cant_deficiency_mm": c.cant_deficiency_mm, "s0_m": c.s0, "s1_m": c.s1,
                })).collect::<Vec<_>>(),
                // Chainage of each of the planner's points (its curve's middle), by point index.
                "pi_s": pi_s,
                "ramps": g.ramps.iter().map(|r| json!({"from": r.from, "to": r.to, "dh_m": r.dh, "length_m": r.length, "gradient_permille": r.gradient_permille})).collect::<Vec<_>>(),
                "level_profile": level_profile(g, dz.params_for(dz.track_mode(g.id))),
                "levels": g.zones.iter().map(|z| json!({"from_m": z.s0, "to_m": z.s1, "level": level_name(z.level)})).collect::<Vec<_>>(),
                "spread_m": [g.spread_start, g.spread_end],
                "embedded": dz.doc_track(g.id).is_some_and(|t| dz.embedded(t)),
                "speed": sp.map(|s| json!({"max_kmh": s.vmax, "time_s": s.time_s,
                    "profile": s.s.iter().zip(&s.limit).zip(&s.v).step_by((s.s.len() / 120).max(1)).map(|((a, b), c)| json!([a, b, c])).collect::<Vec<_>>()})),
                "elevation": dz.heights.tracks.get(&g.id).map(|h| {
                    let (lo, hi) = h.rail.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), v| (a.min(*v), b.max(*v)));
                    json!({
                        "rail_min_m": lo, "rail_max_m": hi, "steepest_permille": h.steepest(),
                        "max_permille": dz.track_params(g.id).max_gradient_permille,
                        // Chainage, smoothed ground, rail top; at most about 200 points.
                        "profile": h.s.iter().zip(&h.ground_smooth).zip(&h.rail).enumerate()
                            .filter(|(i, _)| i % (h.s.len() / 200).max(1) == 0 || *i + 1 == h.s.len())
                            .map(|(_, ((a, b), c))| json!([a, b, c])).collect::<Vec<_>>(),
                    })
                }),
            });
            // The centre line and, for a double track, each line as [lon, lat, chainage on the centre
            // line m], so a map can draw a service line on the side it runs on; empty for a single track.
            let mut text = v.to_string();
            text.pop();
            text.push_str(",\"centre\":");
            text.push_str(&centre);
            text.push_str(",\"lines\":");
            text.push_str(&lines);
            text.push('}');
            text
        })
        .collect();

    let drawn_switches: std::collections::HashMap<u32, &crate::model::Switch> =
        dz.network.switches.iter().map(|w| (w.id, w)).collect();
    let switches: Vec<Value> = dz
        .switches
        .iter()
        .map(|s| {
            let mut v = json!({"id": s.id, "track": s.track, "label": s.label, "element": s.element, "kind": s.kind, "length_m": s.s1 - s.s0,
                   "diverging_speed_kmh": s.turnout.diverging_kmh, "crossing_ratio_n": s.turnout.n, "radius_m": s.turnout.radius,
                   "s0": s.s0, "s1": s.s1});
            // The pin a save gives the switch: where it was built, local m, with its chainage (`SwitchPin`).
            let drawn = drawn_switches.get(&s.id).filter(|w| w.kind != crate::model::SwitchKind::Merge);
            if let (Some(w), Some(g)) = (drawn, dz.track(s.track)) {
                let p = crate::geom::at_s(&g.centre, w.s).p;
                v["pin"] = json!({"x": p.x, "y": p.y, "s": w.s});
            }
            v
        })
        .collect();

    let issues: Vec<Value> = dz
        .issues
        .iter()
        .map(|i| {
            let mut v = json!({"severity": i.severity, "text": i.text, "msg": i.msg, "at": i.at.map(|a| ly.ll(a)), "ref_id": i.ref_id});
            // What the editor stores when the planner accepts the finding, and their reason once they did.
            if let (Some(kind), Some(at), Some(track)) = (i.accept, i.at, i.ref_id) {
                v["accept"] = json!({"kind": kind, "track": track, "x": at.x, "y": at.y});
            }
            if let Some(reason) = &i.accepted {
                v["accepted"] = json!(reason);
            }
            v
        })
        .collect();

    let all: Vec<P2> = dz
        .tracks
        .iter()
        .flat_map(|g| g.centre.iter().map(|q| q.p))
        .chain(
            dz.stations
                .iter()
                .flat_map(|s| [0u8, 1].into_iter().map(move |e| s.point(s.end_a(e), 0.0))),
        )
        .collect();
    let bbox = if all.is_empty() {
        Value::Null
    } else {
        let b = crate::geom::BBox::of(all);
        let (sw, ne) = (ly.ll(b.min), ly.ll(b.max));
        json!([sw[0], sw[1], ne[0], ne[1]])
    };

    let counts = json!({
        "errors": dz.issues.iter().filter(|i| i.severity == Severity::Error).count(),
        "warnings": dz.issues.iter().filter(|i| i.severity == Severity::Warning).count(),
        "track_km": dz.tracks.iter().map(|g| g.length * g.ntracks as f64 - g.dropped.iter().chain(&g.merged).map(|d| d[1] - d[0]).sum::<f64>() - g.merged.iter().map(|d| d[1] - d[0]).sum::<f64>()).sum::<f64>() / 1000.0,
        "route_km": dz.tracks.iter().filter(|g| dz.doc_track(g.id).is_some_and(|t| t.usage == TrackUse::Running)).map(|g| g.length).sum::<f64>() / 1000.0,
    });

    let crossings: Vec<Value> = dz.crossings.iter().map(|c| json!({
        "id": c.id, "kind": format!("{:?}", c.kind).to_lowercase(), "tracks": c.tracks, "modes": c.modes,
        "angle_deg": c.angle.to_degrees(), "ratio_n": 1.0 / c.angle.tan().max(1e-6), "lonlat": ly.ll(c.p),
        "single_tracks": c.tracks.iter().all(|t| dz.track(*t).is_some_and(|g| g.ntracks == 1)),
    })).collect();
    let slip_elements: Vec<Value> = defaults()
        .switches
        .iter()
        .filter(|s| matches!(s.element, crate::params::Element::SingleSlip | crate::params::Element::DoubleSlip))
        .filter(|s| dz.switch_choice.uses(&s.id))
        .map(|s| json!({"id": s.id, "label": s.label, "element": s.element, "crossing_ratio_n": s.crossing_ratio_n,
                        "typical_modes": s.typical_modes, "diverging_speed_kmh": s.diverging_speed_kmh}))
        .collect();

    let level_crossings: Vec<Value> = dz
        .level_crossings
        .iter()
        .map(|x| {
            json!({
                "id": x.id, "track": x.track, "mode": x.mode, "street": x.street, "class": x.class,
                "angle_deg": x.angle.to_degrees(), "protection": x.protection, "standard": x.standard, "special_measures": x.special_measures,
                "bus": x.bus, "trolley_wire": x.trolley_wire, "keep_clear_m": x.keep_clear_m, "path": x.path,
                "approach_m": x.approach_m, "lonlat": ly.ll(x.p),
            })
        })
        .collect();

    let street_running: Vec<Value> = dz.street_running.iter().map(|r| json!({
            "id": r.id, "track": r.track, "running": r.running, "speed_limit_kmh": r.speed_limit_kmh,
            "length_m": r.to_m - r.from_m, "street": r.street.name, "class": r.street.class, "bus": r.street.bus,
            "stops": r.stops, "way": r.street.way, "separated": r.separated, "source": r.source,
            "bike_lane": r.street.bike_lane, "traffic_delay_share": r.traffic_delay_share,
            "lonlat": dz.track(r.track).map(|g| ly.ll(crate::geom::at_s(&g.centre, (r.from_m + r.to_m) / 2.0).p)),
        })).collect::<Vec<_>>();

    let existing_joins: Vec<Value> = dz
        .joins
        .iter()
        .map(|j| {
            json!({
                "track": j.track, "end": j.end, "way": j.way, "name": j.name, "railway": j.kind,
                "continues": j.continues, "angle_deg": j.angle_deg, "lonlat": ly.ll(j.p),
            })
        })
        .collect();
    let existing_count = dz.existing.len();
    let slips: Vec<Value> = dz
        .slips
        .iter()
        .map(|s| {
            json!({"crossing": s.crossing, "element": s.element, "kind": s.kind, "tracks": s.tracks,
                   "routes": s.routes.len(), "diverging_speed_kmh": s.diverging_speed_kmh, "ok": s.ok})
        })
        .collect();

    let rest = json!({
        "connections": conn_out,
        "handles": handles,
        "stations": stations,
        // Written as text below.
        "tracks": Value::Null,
        "switches": switches,
        "issues": issues,
        "params": dz.params,
        "train_length_m": dz.train_length,
        "turnouts": turnouts(dz.mode, &dz.switch_choice),
        "modes": dz.modes.iter().map(|(m, p)| (m.id().to_string(), json!({"params": p, "turnouts": turnouts(*m, &dz.switch_choice)}))).collect::<Map<String, Value>>(),
        "crossings": crossings,
        "changeovers": changeovers,
        "level_crossings": level_crossings,
        "signals": signal_list,
        "street_running": street_running,
        "existing_joins": existing_joins,
        "slips": slips,
        "slip_elements": slip_elements,
        "existing_count": existing_count,
        "signals_edited": net.signals.as_ref().is_some_and(|l| !l.is_empty()) || !net.signals_removed.is_empty(),
        "signals_removed": net.signals_removed.len(),
        "counts": counts,
        "bbox": bbox,
    });
    // The layers are text already: their place is between the other members, in alphabetical
    // order as `serde_json` writes an object.
    let (mut head, mut tail) = (String::from("{"), String::new());
    if let Value::Object(m) = &rest {
        for (k, v) in m {
            let out = if k.as_str() < "layers" {
                &mut head
            } else {
                &mut tail
            };
            if k.as_str() < "layers" {
                if out.len() > 1 {
                    out.push(',');
                }
            } else {
                out.push(',');
            }
            out.push_str(&Value::String(k.clone()).to_string());
            out.push(':');
            if k == "tracks" {
                out.push('[');
                out.push_str(&tracks.join(","));
                out.push(']');
            } else {
                out.push_str(&v.to_string());
            }
        }
    }
    if head.len() > 1 {
        head.push(',');
    }
    head.push_str("\"layers\":");
    tail.push('}');
    ViewParts {
        head,
        tail,
        layers: ly.out.into_iter().collect(),
    }
}

/// Purpose: a mode's catalogue turnouts the project uses, for the panel.
fn turnouts(m: crate::params::RailMode, choice: &crate::params::SwitchChoice) -> Vec<Value> {
    defaults()
        .turnouts_for(m)
        .iter()
        .filter(|s| choice.uses(&s.id))
        .map(|s| {
            json!({
                "id": s.id, "label": s.label, "radius_m": s.radius_m, "crossing_ratio_n": s.crossing_ratio_n,
                "diverging_speed_kmh": s.diverging_speed_kmh, "total_length_m": s.total_length_m, "length_a_m": s.length_a_m,
            })
        })
        .collect()
}

/// Purpose: the railway system a connection point belongs to.
fn anchor_mode(dz: &Design, a: &Anchor) -> crate::params::RailMode {
    match a {
        Anchor::Station { station, .. } => dz
            .network
            .stations
            .iter()
            .find(|s| s.id == *station)
            .map_or(dz.mode, |s| dz.station_mode(s)),
        Anchor::Switch { switch, .. } => dz
            .switch(*switch)
            .map_or(dz.mode, |s| dz.track_mode(s.track)),
        Anchor::Free { .. } => dz.mode,
    }
}

trait FreeEnd {
    fn is_none_or_free(&self) -> bool;
}

impl FreeEnd for Option<&Anchor> {
    fn is_none_or_free(&self) -> bool {
        matches!(self, None | Some(Anchor::Free { .. }))
    }
}

/// Purpose: the catalogue's turnouts and diamonds for a mode, for the panel's pickers.
pub fn catalogue_for(mode: crate::params::RailMode) -> Value {
    let d = defaults();
    json!(d
        .switches
        .iter()
        .filter(|s| s.typical_modes.contains(&mode) && matches!(s.element, Element::Turnout))
        .map(|s| json!({"id": s.id, "label": s.label, "radius_m": s.radius_m, "diverging_speed_kmh": s.diverging_speed_kmh}))
        .collect::<Vec<_>>())
}

/// Purpose: an empty document for a mode around an origin, as JSON.
pub fn empty(mode: crate::params::RailMode, lon: f64, lat: f64) -> Network {
    Network::new(mode, [lon, lat])
}

/// Purpose: a track's heights from its levels and ramps, relative to street level, as
/// [chainage m, height m] at each zone end: the vertical profile when there are no terrain heights.
fn level_profile(g: &crate::alignment::TrackGeo, p: &crate::params::ModeParams) -> Vec<[f64; 2]> {
    let mut out: Vec<[f64; 2]> = Vec::new();
    for z in &g.zones {
        let (h0, h1) = match (z.level, z.ramp.and_then(|r| g.ramps.get(r))) {
            (Some(l), _) => (l.height_m(p), l.height_m(p)),
            (None, Some(r)) => {
                let at = |s: f64| {
                    let k = ((s - r.s0) / (r.s1 - r.s0).max(1e-9)).clamp(0.0, 1.0);
                    r.from.height_m(p) + (r.to.height_m(p) - r.from.height_m(p)) * k
                };
                (at(z.s0), at(z.s1))
            }
            _ => (0.0, 0.0),
        };
        let r2 = |v: f64| (v * 100.0).round() / 100.0;
        if out
            .last()
            .is_none_or(|l| (l[0] - r2(z.s0)).abs() > 1e-9 || (l[1] - r2(h0)).abs() > 1e-9)
        {
            out.push([r2(z.s0), r2(h0)]);
        }
        out.push([r2(z.s1), r2(h1)]);
    }
    out
}

/// Purpose: the parts of a range of chainage outside the given ranges (where a line is built).
fn built_parts(s0: f64, s1: f64, dropped: &[[f64; 2]]) -> Vec<[f64; 2]> {
    let mut out = vec![[s0, s1]];
    for d in dropped {
        out = out
            .into_iter()
            .flat_map(|[a, b]| {
                [[a, b.min(d[0])], [a.max(d[1]), b]]
                    .into_iter()
                    .filter(|r| r[1] - r[0] > 0.01)
            })
            .collect();
    }
    out
}

/// Purpose: what the station panel shows about a station's curve and ends, with the limits its grips
/// keep to. Output: JSON (radii in m, the door gap in mm; infinite radii as null).
fn station_shape(st: &crate::station::StationGeo, p: &crate::params::ModeParams) -> Value {
    let fin = |r: f64| {
        if r.is_finite() {
            json!(rd1(r))
        } else {
            Value::Null
        }
    };
    let (taper_min, taper_auto) = crate::station::taper_bounds(p, st.max_delta);
    let ends: Vec<Value> = st
        .ends
        .iter()
        .map(|e| {
            json!({"taper": e.taper, "past_platform_m": rd1(e.reach - st.platform_half),
                   "radius_m": fin(e.radius), "into_platform_m": rd1((st.platform_half - e.start).max(0.0))})
        })
        .collect();
    json!({
        "curve_radius_m": if st.k == 0.0 { Value::Null } else { json!(rd1(1.0 / st.k)) },
        "platform_radius_m": fin(st.platform_radius_m()),
        "door_gap_mm": st.curve_gap_mm().round(),
        "usable_platform_m": rd1(st.usable_platform_m()),
        "platform_length_m": rd1(2.0 * st.platform_half),
        "can_taper": st.max_delta > 0.0,
        "max_delta_m": st.max_delta,
        "ends": ends,
        "taper_min_m": rd1(taper_min),
        "taper_auto_m": rd1(taper_auto),
        "min_radius_m": p.min_radius_m,
        "recommended_radius_m": p.recommended_radius_m,
        "platform_min_radius_m": p.platform_min_radius_m,
        "half_width_m": rd1(st.half_w),
        "inner_offset_m": rd1(st.tracks.iter().map(|t| t.n.abs()).fold(0.0, f64::max)),
    })
}

/// Purpose: a number rounded to 0.1.
fn rd1(x: f64) -> f64 {
    (x * 10.0).round() / 10.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::design::build;
    use crate::params::RailMode;
    use crate::sample::sample;

    #[test]
    fn the_checks_view_has_the_checks_layers_and_the_rest_of_the_whole_view() {
        // SYR-2: the editor's checks worker makes only the layers it sends; they and the rest of the view must be
        // those of the whole view.
        let mut signals = 0;
        for mode in RailMode::ALL {
            let d = build(&sample(mode, 7.0, 50.9), None);
            let whole = view_parts(&d, &mut ViewCache::default());
            let checks = view_parts_checks(&d, &mut ViewCache::default());
            assert_eq!(whole.head, checks.head, "{mode:?}");
            assert_eq!(whole.tail, checks.tail, "{mode:?}");
            let of_checks: Vec<_> = whole
                .layers
                .iter()
                .filter(|(k, _)| CHECK_LAYERS.contains(&k.as_str()))
                .cloned()
                .collect();
            assert_eq!(of_checks, checks.layers, "{mode:?}");
            signals += checks
                .layers
                .iter()
                .filter(|(k, f)| k == "signals" && !f.is_empty())
                .count();
        }
        assert!(signals > 0, "the samples have signals to draw");
    }

    #[test]
    fn a_view_drawn_with_the_cache_of_the_build_before_is_the_view_drawn_anew() {
        for mode in [RailMode::Tram, RailMode::RegionalRail, RailMode::Metro] {
            let mut net = sample(mode, 7.0, 50.9);
            let mut cache = ViewCache::default();
            let before = view_json(&build(&net, None), &mut cache);
            assert_eq!(before, view_json(&build(&net, None), &mut cache));
            // One track moved: the others are drawn from the cache, this one anew.
            let t = net
                .tracks
                .iter_mut()
                .find(|t| !t.points.is_empty())
                .unwrap();
            t.points[0].x += 3.0;
            t.points[0].y -= 2.0;
            let dz = build(&net, None);
            let warm = view_json(&dz, &mut cache);
            assert_ne!(warm, before);
            assert_eq!(warm, view_json(&dz, &mut ViewCache::default()), "{mode:?}");
        }
    }

    #[test]
    fn an_abandoned_track_is_drawn_on_its_own_layer_with_its_handles() {
        let mut net = sample(RailMode::Tram, 7.0, 50.9);
        for t in net.tracks.iter_mut().filter(|t| t.id == 7) {
            t.existing_track = Some(crate::model::ExistingTrack::Abandoned);
        }
        let v = view(&build(&net, None));
        let drawn = v["layers"]["abandoned"]["features"].as_array().unwrap();
        assert_eq!(drawn.len(), 1);
        assert_eq!(drawn[0]["properties"]["ref"], 7);
        assert!(!v["tracks"].as_array().unwrap().iter().any(|t| t["id"] == 7));
        assert!(v["handles"]
            .as_array()
            .unwrap()
            .iter()
            .any(|h| h["track"] == 7));
        let corridors = v["layers"]["corridors"]["features"].as_array().unwrap();
        assert!(!corridors.iter().any(|f| f["properties"]["ref"] == 7));
    }

    #[test]
    fn a_line_on_the_map_keeps_few_points_and_strays_from_none_by_more_than_the_tolerance() {
        // A 300 m curve sampled every metre, and a straight after it.
        let r = 300.0;
        let mut pts: Vec<P2> = (0..=200)
            .map(|i| {
                let a = f64::from(i) / r;
                P2::new(r * a.sin(), r * (1.0 - a.cos()))
            })
            .collect();
        let end = *pts.last().unwrap();
        pts.extend((1..=500).map(|i| P2::new(end.x + f64::from(i), end.y)));
        let kept = simplify_within(&pts, MAP_TOLERANCE_M);
        assert!(kept.len() < 60, "{} points kept", kept.len());
        assert_eq!(kept[0], pts[0]);
        assert_eq!(*kept.last().unwrap(), *pts.last().unwrap());
        // Every point lies within the tolerance of the drawn line.
        for p in &pts {
            let off = kept
                .windows(2)
                .map(|w| {
                    let (a, b) = (w[0], w[1]);
                    let ab = b.sub(a);
                    let t = (p.sub(a).dot(ab) / ab.dot(ab)).clamp(0.0, 1.0);
                    p.dist(a.add(ab.mul(t)))
                })
                .fold(f64::INFINITY, f64::min);
            assert!(
                off <= MAP_TOLERANCE_M + 1e-9,
                "a point {off} m off the line"
            );
        }
    }

    #[test]
    fn a_signal_is_one_line_and_one_point_on_the_map() {
        let net = sample(RailMode::RegionalRail, 7.0, 50.9);
        let v = view(&build(&net, None));
        let signals = v["signals"].as_array().unwrap().len();
        assert!(signals > 0);
        let drawn = v["layers"]["signals"]["features"].as_array().unwrap();
        let posts = drawn
            .iter()
            .filter(|f| f["properties"]["kind"] == "signal_post")
            .count();
        let heads = drawn
            .iter()
            .filter(|f| f["properties"]["kind"] == "signal")
            .count();
        assert_eq!((posts, heads, drawn.len()), (signals, signals, 2 * signals));
    }

    #[test]
    fn a_view_drawn_from_kept_coordinates_is_the_same_text() {
        for m in RailMode::ALL {
            let mut net = sample(m, 7.0, 50.9);
            let mut kept = ViewCache::default();
            let first = view_json(&build(&net, None), &mut kept);
            // The same drawing again: every line comes from the cache.
            assert_eq!(view_json(&build(&net, None), &mut kept), first);
            // One station moved: what changed is drawn anew, the rest comes from the cache.
            net.stations[0].x += 3.0;
            let moved = build(&net, None);
            let again = view_json(&moved, &mut kept);
            assert_ne!(again, first);
            assert_eq!(again, view_json(&moved, &mut ViewCache::default()));
            // Another origin projects every point elsewhere.
            net.origin[0] += 0.01;
            let shifted = build(&net, None);
            assert_eq!(
                view_json(&shifted, &mut kept),
                view_json(&shifted, &mut ViewCache::default())
            );
        }
    }

    #[test]
    fn the_parts_of_a_view_join_to_the_whole_view() {
        let dz = build(&sample(RailMode::Tram, 7.0, 50.9), None);
        let parts = view_parts(&dz, &mut ViewCache::default());
        let whole: Value = serde_json::from_str(&parts.json()).expect("JSON");
        assert_eq!(whole, view(&dz));
        let names: Vec<&str> = parts.layers.iter().map(|l| l.0.as_str()).collect();
        assert!(names.is_sorted() && names.contains(&"tracks") && names.contains(&"edges"));
        for (name, features) in &parts.layers {
            let listed = whole["layers"][name]["features"]
                .as_array()
                .expect("features");
            let lines: Vec<&str> = features.split('\n').filter(|f| !f.is_empty()).collect();
            assert_eq!(lines.len(), listed.len(), "{name}");
            for (line, f) in lines.iter().zip(listed) {
                assert_eq!(&serde_json::from_str::<Value>(line).expect("a feature"), f);
            }
        }
    }
}
