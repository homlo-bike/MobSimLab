//! The cache of the railway drawing view, and each track's JSON text, written mostly from it: the
//! drawn coordinates kept between builds, found by a fingerprint of the points they were worked
//! out from.

use super::{level_name, Layers};
use crate::design::Design;
use crate::geom::P2;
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
    /// Number of the build under way.
    pub(super) build: u32,
}

impl ViewCache {
    /// Purpose: start a build: coordinates no feature of the build before used are forgotten.
    pub(super) fn begin(&mut self, proj: crate::proj::LocalTm) {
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
pub(super) struct Fingerprint(pub(super) u64, pub(super) u64);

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

/// Purpose: each track as JSON text for the view's `tracks` member.
/// Inputs: the design and the layers, whose cache gives each track's centre line and lines.
/// Outputs: one JSON object per track, in the design's order.
/// Side effects: the cache keeps the coordinates written.
pub(super) fn tracks(dz: &Design, ly: &mut Layers<'_>) -> Vec<String> {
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
    tracks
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
