//! The cache of the railway drawing view, and each track's JSON text, written mostly from it: the
//! drawn coordinates kept between builds, found by a fingerprint of the points they were worked
//! out from.

use super::{level_name, Layers};
use crate::design::Design;
use crate::geom::{Sample, P2};
use serde_json::json;
use std::collections::HashMap;
use std::fmt::Write;

/// Drawn coordinates kept between builds, found by the points they were worked out from: a line or
/// outline that did not change since the last build is not simplified, projected and written
/// again. Most of a rebuild after one edit of a national network went into drawing the tracks that
/// had not changed (Syria test: 13 MB of map features per build).
#[derive(Default)]
pub struct ViewCache {
    /// The projection the coordinates were worked out with; another one starts again.
    pub(super) proj: Option<crate::proj::LocalTm>,
    /// GeoJSON coordinates text by the fingerprint of the points, and the build that last used it.
    pub(super) coords: HashMap<(u64, u64), (std::rc::Rc<str>, u32)>,
    /// Whole elements drawn (a track, a switch, a signal): their features and their entry in the view's
    /// lists, by the fingerprint of everything they are drawn from, and the build that last used them. An
    /// element that did not change is neither drawn nor written again: after one edit of a national network
    /// the whole view was written out again from cached coordinates, about 0.5 s (Syria v3552).
    pub(super) drawn: HashMap<(u64, u64), (std::rc::Rc<Drawn>, u32)>,
    /// Number of the build under way.
    pub(super) build: u32,
}

impl ViewCache {
    /// Purpose: start a build: coordinates and elements no feature of the build before used are forgotten.
    pub(super) fn begin(&mut self, proj: crate::proj::LocalTm) {
        if self.proj != Some(proj) {
            self.coords.clear();
            self.drawn.clear();
            self.proj = Some(proj);
        }
        let last = self.build;
        self.coords.retain(|_, v| v.1 == last);
        self.drawn.retain(|_, v| v.1 == last);
        self.build = last.wrapping_add(1);
    }
}

/// A map feature as GeoJSON text, with the fingerprint of its text: two features with the same
/// fingerprint are the same feature (see [`super::ViewSent`]).
#[derive(Clone)]
pub struct Feature {
    pub(super) text: std::rc::Rc<str>,
    pub(super) fp: (u64, u64),
}

impl Feature {
    pub(super) fn new(text: String) -> Self {
        let fp = text_fingerprint(&text);
        Self {
            text: text.into(),
            fp,
        }
    }
}

/// What an element drew: its features by layer (index in [`super::LAYER_NAMES`]) in the order drawn,
/// and its entry in one of the view's lists, if it has one.
#[derive(Default)]
pub(super) struct Drawn {
    pub(super) features: Vec<(usize, Feature)>,
    pub(super) entry: Option<Feature>,
}

/// A fingerprint under way (see [`fingerprint`]). As a [`std::hash::Hasher`] it takes any value
/// that can be hashed: enums, ids, flags.
pub(super) struct Fingerprint(pub(super) u64, pub(super) u64);

impl std::hash::Hasher for Fingerprint {
    fn finish(&self) -> u64 {
        self.0 ^ self.1
    }
    fn write(&mut self, bytes: &[u8]) {
        self.add(bytes.len() as u64);
        let (chunks, rest) = bytes.as_chunks::<8>();
        for c in chunks {
            self.add(u64::from_le_bytes(*c));
        }
        let mut last = [0u8; 8];
        last[..rest.len()].copy_from_slice(rest);
        self.add(u64::from_le_bytes(last));
    }
    fn write_u64(&mut self, x: u64) {
        self.add(x);
    }
    fn write_u32(&mut self, x: u32) {
        self.add(u64::from(x));
    }
    fn write_u8(&mut self, x: u8) {
        self.add(u64::from(x));
    }
    fn write_usize(&mut self, x: usize) {
        self.add(x as u64);
    }
    fn write_isize(&mut self, x: isize) {
        self.add(x as u64);
    }
}

impl Fingerprint {
    pub(super) fn new(kind: u64) -> Self {
        Self(
            0x9e37_79b9_7f4a_7c15_u64 ^ kind,
            0xc2b2_ae3d_27d4_eb4f_u64 ^ kind,
        )
    }
    pub(super) fn add(&mut self, x: u64) {
        self.0 = (self.0.rotate_left(5) ^ x).wrapping_mul(0x517c_c1b7_2722_0a95);
        let mut y = x ^ (x >> 33);
        y = y.wrapping_mul(0xff51_afd7_ed55_8ccd);
        y ^= y >> 29;
        self.1 = (self.1 ^ y)
            .wrapping_mul(0x9e37_79b9_7f4a_7c15)
            .rotate_left(27);
    }
    pub(super) fn add_p(&mut self, p: P2) {
        self.add(p.x.to_bits());
        self.add(p.y.to_bits());
    }
    pub(super) fn add_f(&mut self, x: f64) {
        self.add(x.to_bits());
    }
    /// Purpose: add samples: every field, so that anything drawn from them is told apart.
    pub(super) fn add_samples(&mut self, pts: &[Sample]) {
        self.add(pts.len() as u64);
        for q in pts {
            self.add_p(q.p);
            self.add(q.h.to_bits());
            self.add(q.k.to_bits());
            self.add(q.s.to_bits());
        }
    }
    /// Purpose: add any value that can be hashed.
    pub(super) fn add_h<T: std::hash::Hash + ?Sized>(&mut self, x: &T) {
        x.hash(self);
    }
    pub(super) fn key(&self) -> (u64, u64) {
        (self.0, self.1)
    }
}

/// Purpose: the fingerprint of a text (see [`Feature`]).
pub(super) fn text_fingerprint(text: &str) -> (u64, u64) {
    let mut f = Fingerprint::new(TEXT_KIND);
    std::hash::Hasher::write(&mut f, text.as_bytes());
    f.key()
}

/// Purpose: fingerprint of points and how they are drawn (128 bits, so that two different lines
/// sharing one is not a practical concern).
pub(super) fn fingerprint(pts: &[P2], kind: u64) -> (u64, u64) {
    let mut f = Fingerprint::new(kind);
    f.add(pts.len() as u64);
    for p in pts {
        f.add_p(*p);
    }
    (f.0, f.1)
}

/// Purpose: write a number as JSON (null when it is not finite), as `serde_json` does.
pub(super) fn write_number(out: &mut String, v: f64) {
    match serde_json::Number::from_f64(v) {
        Some(n) => {
            let _ = write!(out, "{n}");
        }
        None => out.push_str("null"),
    }
}

/// Fingerprint kinds of a track's centre line and lines in the view's cache (layer coordinates use
/// 0 and 1).
pub(super) const CENTRE_KIND: u64 = 2;
pub(super) const LINES_KIND: u64 = 3;
/// Fingerprint kinds of a line and a band beside a track's samples (see [`Layers::offset_text`]).
pub(super) const OFFSET_KIND: u64 = 4;
pub(super) const BAND_KIND: u64 = 5;
/// Fingerprint kind of a track's centre samples (see [`Layers::track_centre_text`]).
pub(super) const TRACK_CENTRE_KIND: u64 = 6;
/// Fingerprint kind of a feature's or an entry's text.
pub(super) const TEXT_KIND: u64 = 7;
/// Fingerprint kinds of the elements drawn whole (see [`ViewCache::drawn`]).
pub(super) const TRACK_GEO_KIND: u64 = 8;
pub(super) const TRACK_BODY_KIND: u64 = 9;
pub(super) const SWITCH_KIND: u64 = 10;
pub(super) const SIGNAL_KIND: u64 = 11;
pub(super) const TRACK_ENTRY_KIND: u64 = 12;
pub(super) const PARAMS_KIND: u64 = 13;

/// Purpose: each track as JSON text for the view's `tracks` member, taken from the cache when
/// everything it is written from is the same as in the build before.
/// Inputs: the design and the layers, whose cache gives each track's centre line and lines.
/// Outputs: one JSON object per track, in the design's order.
/// Side effects: the cache keeps the coordinates and the entries written.
pub(super) fn tracks(dz: &Design, ly: &mut Layers<'_>) -> Vec<Feature> {
    dz.tracks
        .iter()
        .filter_map(|g| {
            let key = track_entry_fp(dz, ly, g);
            ly.drawn(key, |ly| Some(track_entry(dz, ly, g)))
        })
        .collect()
}

/// Purpose: the fingerprint of everything a track's entry in the view's `tracks` list is written from.
fn track_entry_fp(dz: &Design, ly: &mut Layers<'_>, g: &crate::alignment::TrackGeo) -> (u64, u64) {
    let mut f = Fingerprint::new(TRACK_ENTRY_KIND);
    let geo = ly.geo_fp(g);
    let pf = ly.params_fp(dz.track_params(g.id));
    for x in [geo.0, geo.1, pf.0, pf.1] {
        f.add(x);
    }
    let t = dz.doc_track(g.id);
    f.add_h(&dz.track_mode(g.id));
    f.add_h(&(t.map(|t| t.points.len()), t.is_some_and(|t| dz.embedded(t))));
    f.add(g.curves.len() as u64);
    for c in &g.curves {
        f.add_h(&c.pi);
        f.add_h(&std::mem::discriminant(&c.kind));
        for x in [
            c.radius,
            c.nominal_radius,
            c.deflection,
            c.transition,
            c.speed_kmh,
            c.cant_mm,
            c.cant_deficiency_mm,
            c.s0,
            c.s1,
        ] {
            f.add_f(x);
        }
    }
    f.add_h(&g.pi_of);
    f.add(g.vert_s.len() as u64);
    for s in &g.vert_s {
        f.add_f(*s);
    }
    match dz.speeds.get(&g.id) {
        Some(sp) => {
            f.add(1);
            f.add_f(sp.vmax);
            f.add_f(sp.time_s);
            for list in [&sp.s, &sp.limit, &sp.v] {
                f.add(list.len() as u64);
                for x in list.iter() {
                    f.add_f(*x);
                }
            }
        }
        None => f.add(0),
    }
    match dz.heights.tracks.get(&g.id) {
        Some(h) => {
            f.add(1);
            for list in [&h.s, &h.ground_smooth, &h.rail, &h.grade_permille] {
                f.add(list.len() as u64);
                for x in list.iter() {
                    f.add_f(*x);
                }
            }
        }
        None => f.add(0),
    }
    f.key()
}

/// Purpose: a track's entry in the view's `tracks` list, as JSON text.
fn track_entry(dz: &Design, ly: &mut Layers<'_>, g: &crate::alignment::TrackGeo) -> String {
    {
        {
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
        }
    }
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

/// Purpose: the fingerprint of a track's geometry, all the view draws and lists of it but its curves and
/// the chainages of its points (which only its entry in the view's `tracks` lists; see [`track_entry_fp`]).
pub(super) fn track_geo(g: &crate::alignment::TrackGeo) -> (u64, u64) {
    let mut f = Fingerprint::new(TRACK_GEO_KIND);
    f.add(u64::from(g.id));
    f.add_f(g.length);
    f.add(u64::from(g.ntracks));
    for x in [
        g.spacing,
        g.spacing_start,
        g.spacing_end,
        g.spread_start,
        g.spread_end,
    ] {
        f.add_f(x);
    }
    f.add_samples(&g.centre);
    f.add(g.lines.len() as u64);
    for l in &g.lines {
        f.add_samples(l);
    }
    f.add(g.zones.len() as u64);
    for z in &g.zones {
        f.add_f(z.s0);
        f.add_f(z.s1);
        f.add_h(&z.level);
        f.add_h(&z.ramp);
    }
    f.add(g.ramps.len() as u64);
    for r in &g.ramps {
        for x in [r.s0, r.s1, r.dh, r.length, r.gradient_permille] {
            f.add_f(x);
        }
        f.add_h(&r.from);
        f.add_h(&r.to);
    }
    for list in [&g.merged, &g.dropped] {
        f.add(list.len() as u64);
        for d in list.iter() {
            f.add_f(d[0]);
            f.add_f(d[1]);
        }
    }
    f.key()
}

/// Purpose: the fingerprint of a mode's design values (all of them: what a feature reads of them is
/// not listed one by one).
pub(super) fn params_fp(p: &crate::params::ModeParams) -> (u64, u64) {
    let mut f = Fingerprint::new(PARAMS_KIND);
    std::hash::Hasher::write(
        &mut f,
        serde_json::to_string(p).unwrap_or_default().as_bytes(),
    );
    f.key()
}
