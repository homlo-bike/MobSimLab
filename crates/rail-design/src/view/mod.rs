//! What the map editor shows: GeoJSON layers drawn to scale, edit handles, connection points,
//! summaries for the side panel and the issue list.
//!
//! Every drawn feature carries `z`, the level's drawing order (0 = underground −2 … 4 = elevated
//! +2, ramps with the structure they belong to). The editor draws one stack of layers per level,
//! lowest first, and inside each level all beds and sleepers before all rails, so tracks that
//! meet or cross on one level merge into one piece of trackwork (ADR-0030, ADR-0033).

use crate::design::Design;
use crate::geom::{slice, Sample, P2};
use crate::model::{Anchor, Level, Network};
use crate::params::{defaults, Element};
use serde_json::{json, Value};
use std::collections::BTreeMap;

mod cache;
mod crossings;
mod handles;
mod members;
mod signals;
mod stations;
mod tracks;

/// Lateral position of a third rail from the track centre: outside the running rail, m.
const THIRD_RAIL_OFFSET_M: f64 = 0.72;
/// Overhead line mast distance from the track centre, m (drawing).
const MAST_OFFSET_M: f64 = 2.8;

pub use cache::ViewCache;
use cache::{
    fingerprint, write_number, Fingerprint, BAND_KIND, CENTRE_KIND, LINES_KIND, OFFSET_KIND,
    TRACK_CENTRE_KIND,
};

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
    stations::stations(dz, &mut ly, drawn(checks_only, &dz.stations), &mut pieces);

    // Tracks.
    tracks::tracks(dz, &mut ly, drawn(checks_only, &dz.tracks), &mut pieces);

    // Switch paths.
    tracks::switch_paths(dz, &mut ly, drawn(checks_only, &dz.switches), &mut pieces);
    // Crossings of two tracks.
    crossings::crossings(dz, &mut ly);
    // System changeover points.
    let changeovers = crossings::changeovers(dz, &mut ly);

    // Level crossings.
    crossings::level_crossings(dz, &mut ly);

    // Street running.
    crossings::street_running(dz, &mut ly);

    // Existing railways from OpenStreetMap.
    signals::existing(dz, &mut ly);

    // Signals of the effective plan.
    let signal_list = signals::signals(dz, &mut ly);

    // Track pieces.
    tracks::track_pieces(dz, &mut ly, drawn(checks_only, &dz.slips), pieces);

    // Connection points.
    let conn_out = tracks::connections(dz, &mut ly);

    // Abandoned tracks.
    tracks::abandoned(&mut ly, drawn(checks_only, &dz.abandoned));

    // Edit handles.
    let handles = handles::handles(dz, &ly);

    let (head, tail) = members::members(dz, &mut ly, conn_out, changeovers, signal_list, handles);
    ViewParts {
        head,
        tail,
        layers: ly.out.into_iter().collect(),
    }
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

#[cfg(test)]
mod tests;
