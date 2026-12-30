//! Track alignments fitted from straights, clothoids and circular arcs (ADR-0030 point 4).
//!
//! The planner gives intersection points (PIs). At every PI the tool fits a symmetric
//! clothoid–arc–clothoid curve of the PI's radius (the mode's recommended radius by default) with
//! transition curves long enough for the curve's cant and cant deficiency, so there are no sharp
//! corners. When two curves do not fit between their PIs both are tightened and the radius check
//! raises an error instead of making a corner. Tracks leave a station or a switch leg straight,
//! along the connection's direction. Level changes between PIs become ramps sized from the
//! maximum gradient and the vertical curve radius (point 3).

use crate::geom::{slice, Sample, P2};
use crate::issue::{fmt_m, msg, Issue};
use crate::model::{Level, Track, TrackUse};
use crate::params::ModeParams;
use std::f64::consts::PI;

/// An anchor resolved to a position.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolvedAnchor {
    /// Position.
    pub p: P2,
    /// Direction the track must leave in (pointing away from the station or switch); free
    /// points have none.
    pub dir: Option<P2>,
    /// Track centre distance of a double-track connection (0 for one track).
    pub spacing: f64,
    /// Level at the anchor.
    pub level: Option<Level>,
    /// Curvature the track starts with, going along `dir` (1/m, left positive): a curved station's own. The
    /// track eases out of it on a transition curve before its straight lead. 0 for a straight anchor.
    pub k: f64,
}

/// What a vertex of the fitted polygon is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VertexKind {
    /// The start anchor.
    Start,
    /// End of the straight lead out of the start anchor.
    LeadStart,
    /// A planner's PI.
    Pi,
    /// Start of the straight lead into the end anchor.
    LeadEnd,
    /// The end anchor.
    End,
}

/// A fitted curve.
#[derive(Debug, Clone, PartialEq)]
pub struct Curve {
    /// Vertex index.
    pub vertex: usize,
    /// Vertex kind.
    pub kind: VertexKind,
    /// PI index for planner's points.
    pub pi: Option<usize>,
    /// Radius after fitting, m.
    pub radius: f64,
    /// Requested radius, m.
    pub nominal_radius: f64,
    /// Transition length at each end, m.
    pub transition: f64,
    /// Chainage where the curve begins, m.
    pub s0: f64,
    /// Chainage where it ends, m.
    pub s1: f64,
    /// Where the curve begins (the tangent-to-spiral point, or tangent-to-curve without
    /// transitions).
    pub start: P2,
    /// Heading where the curve begins, rad.
    pub heading: f64,
    /// Signed deflection, rad (positive left).
    pub deflection: f64,
    /// Permitted speed in the curve, km/h.
    pub speed_kmh: f64,
    /// Applied cant, mm.
    pub cant_mm: f64,
    /// Cant deficiency at that speed, mm.
    pub cant_deficiency_mm: f64,
}

/// A change of level.
#[derive(Debug, Clone, PartialEq)]
pub struct Ramp {
    /// Start chainage.
    pub s0: f64,
    /// End chainage.
    pub s1: f64,
    /// Level at `s0`.
    pub from: Level,
    /// Level at `s1`.
    pub to: Level,
    /// Height difference, m.
    pub dh: f64,
    /// Length needed, m.
    pub length: f64,
    /// Gradient of its straight part, ‰ (unsigned): the mode's maximum, or gentler where the
    /// track's level comes from its ends and the clear length allows.
    pub gradient_permille: f64,
}

impl Ramp {
    /// Purpose: drawing order of a ramp: with the tunnel or cutting when it goes below the street, else
    /// with the viaduct.
    pub fn order(&self) -> u8 {
        if self.from.below_street() || self.to.below_street() {
            self.from.order().min(self.to.order())
        } else {
            self.from.order().max(self.to.order())
        }
    }
}

/// A stretch of an alignment on one level, or on a ramp.
#[derive(Debug, Clone, PartialEq)]
pub struct Zone {
    /// Start chainage.
    pub s0: f64,
    /// End chainage.
    pub s1: f64,
    /// Level, or None on a ramp.
    pub level: Option<Level>,
    /// Ramp index.
    pub ramp: Option<usize>,
}

/// Derived alignment geometry.
#[derive(Debug, Clone, PartialEq)]
pub struct TrackGeo {
    /// Track id.
    pub id: u32,
    /// Centre line.
    pub centre: Vec<Sample>,
    /// Length, m.
    pub length: f64,
    /// Fitted polygon.
    pub verts: Vec<P2>,
    /// Vertex kinds.
    pub kinds: Vec<VertexKind>,
    /// PI index per vertex.
    pub pi_of: Vec<Option<usize>>,
    /// Level per vertex.
    pub vert_levels: Vec<Level>,
    /// Chainage of each vertex (curve middle).
    pub vert_s: Vec<f64>,
    /// Curves.
    pub curves: Vec<Curve>,
    /// Track lines: one, or left then right for double track. Chainages are the centre line's.
    pub lines: Vec<Vec<Sample>>,
    /// Number of tracks.
    pub ntracks: u8,
    /// Line track centre distance, m.
    pub spacing: f64,
    /// Spacing at the start connection, m.
    pub spacing_start: f64,
    /// Spacing at the end connection, m.
    pub spacing_end: f64,
    /// Length over which the tracks spread to the start connection's spacing, m.
    pub spread_start: f64,
    /// Same at the end, m.
    pub spread_end: f64,
    /// Ramps.
    pub ramps: Vec<Ramp>,
    /// Level zones.
    pub zones: Vec<Zone>,
    /// Start anchor.
    pub start: ResolvedAnchor,
    /// End anchor.
    pub end: Option<ResolvedAnchor>,
    /// Findings of the fitting.
    pub issues: Vec<Issue>,
    /// Chainage ranges where the right line (line 1) is not built: the single-track stretches
    /// with their crossovers (set once those are placed; B091).
    pub dropped: Vec<[f64; 2]>,
    /// Chainage ranges where neither line is built: the merges at the track's ends, whose legs
    /// take the lines' place (set once those are placed).
    pub merged: Vec<[f64; 2]>,
}

/// Purpose: the levels of a track's two ends when its level comes from them: both ends at a
/// level and different, no point with a level of its own, and the track's level that of one end
/// (any other track level is the planner's override, ramped at the ends as drawn).
fn derived_levels(t: &Track, start: Option<Level>, end: Option<Level>) -> Option<(Level, Level)> {
    let (l0, l1) = (start?, end?);
    (l0 != l1 && t.points.iter().all(|q| q.level.is_none()) && (t.level == l0 || t.level == l1))
        .then_some((l0, l1))
}

/// Purpose: the longest stretch of `[0, length]` outside the `keep_clear` ranges, as (start, end).
fn longest_clear(length: f64, keep_clear: &[[f64; 2]]) -> (f64, f64) {
    let mut cuts: Vec<[f64; 2]> = keep_clear
        .iter()
        .map(|c| [c[0].min(c[1]).max(0.0), c[0].max(c[1]).min(length)])
        .filter(|c| c[1] > c[0])
        .collect();
    cuts.sort_by(|a, b| a[0].total_cmp(&b[0]));
    let (mut best, mut at) = ((0.0, 0.0), 0.0);
    for c in cuts.iter().chain(std::iter::once(&[length, length])) {
        if c[0] - at > best.1 - best.0 {
            best = (at, c[0]);
        }
        at = f64::max(at, c[1]);
    }
    best
}

/// Purpose: the gentlest gradient (fraction) at which a ramp of height `dh` with vertical curves of
/// radius `rv` fits in `len` (ramp length dh/g + rv·g), at most `max`; None when it does not fit.
pub fn gentlest_gradient(dh: f64, len: f64, rv: f64, max: f64) -> Option<f64> {
    if dh <= 0.0 || len <= 0.0 {
        return None;
    }
    let g = if rv <= 0.0 {
        dh / len
    } else {
        let disc = len * len - 4.0 * rv * dh;
        if disc < 0.0 {
            return None;
        }
        (len - disc.sqrt()) / (2.0 * rv)
    };
    (g <= max + 1e-9).then_some(g)
}

fn blend(u: f64) -> f64 {
    if u >= 1.0 {
        0.0
    } else if u <= 0.0 {
        1.0
    } else {
        (1.0 + (PI * u).cos()) / 2.0
    }
}

impl TrackGeo {
    /// Purpose: track centre distance at a chainage (double track), including the spread to
    /// wider station spacings near the ends.
    pub fn spacing_at(&self, s: f64) -> f64 {
        if self.ntracks < 2 {
            return 0.0;
        }
        let mut e = self.spacing;
        if self.spread_start > 0.0 {
            e += (self.spacing_start - self.spacing) * blend(s / self.spread_start);
        }
        if self.spread_end > 0.0 {
            e += (self.spacing_end - self.spacing) * blend((self.length - s) / self.spread_end);
        }
        e
    }
    /// Purpose: the zone containing chainage `s`.
    pub fn zone_at(&self, s: f64) -> &Zone {
        self.zones
            .iter()
            .find(|z| s >= z.s0 - 1e-6 && s <= z.s1 + 1e-6)
            .unwrap_or_else(|| self.zones.last().expect("at least one zone"))
    }
    /// Purpose: drawing order (0 lowest) at chainage `s`.
    pub fn order_at(&self, s: f64) -> u8 {
        let z = self.zone_at(s);
        match (z.level, z.ramp) {
            (Some(l), _) => l.order(),
            (None, Some(r)) => self.ramps[r].order(),
            _ => Level::Street.order(),
        }
    }
    /// Purpose: level at `s`, None on a ramp.
    pub fn level_at(&self, s: f64) -> Option<Level> {
        self.zone_at(s).level
    }
    /// Purpose: the centre line between two chainages.
    pub fn centre_between(&self, s0: f64, s1: f64) -> Vec<Sample> {
        slice(&self.centre, s0, s1)
    }
}

/// Curve speed, cant and cant deficiency for a radius.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CurveSpeed {
    /// Permitted speed, km/h (multiple of 5).
    pub speed_kmh: f64,
    /// Applied cant, mm.
    pub cant_mm: f64,
    /// Cant deficiency at that speed, mm.
    pub deficiency_mm: f64,
}

/// Purpose: permitted speed in a curve and the cant to apply.
/// v = √((D + I)·R / 11.8) with D, I in mm, R in m, v in km/h, capped at the design speed.
/// The applied cant leaves half the permitted deficiency as margin (so slower trains do not run
/// with excessive cant); embedded street track has no cant.
pub fn curve_speed(radius: f64, p: &ModeParams, embedded: bool) -> CurveSpeed {
    let emax = if embedded { 0.0 } else { p.max_cant_mm };
    let imax = p.max_cant_deficiency_mm;
    let mut v = p
        .design_speed_kmh
        .min(((emax + imax) * radius / 11.8).sqrt());
    if v >= 5.0 {
        v = (v / 5.0).floor() * 5.0;
    }
    let eq = 11.8 * v * v / radius.max(1.0);
    let cant = ((eq - imax / 2.0).clamp(0.0, emax) / 5.0).round() * 5.0;
    CurveSpeed {
        speed_kmh: v,
        cant_mm: cant,
        deficiency_mm: (eq - cant).max(0.0),
    }
}

/// Purpose: transition (clothoid) length for a curve: the longest of
/// speed·cant / rate of change of cant, speed·deficiency / rate of change of deficiency, and
/// cant / cant gradient (EN 13803 approach), rounded up to whole metres.
pub fn transition_length(radius: f64, p: &ModeParams, embedded: bool) -> f64 {
    let c = curve_speed(radius, p, embedded);
    let v = c.speed_kmh / 3.6;
    let l = (v * c.cant_mm / p.cant_change_rate_mm_s)
        .max(v * c.deficiency_mm / p.cant_deficiency_change_rate_mm_s)
        .max(c.cant_mm / p.max_cant_gradient_mm_m);
    l.ceil()
}

/// Purpose: the transition curve a track eases out of a curved station on: curvature from `k` (1/m, left
/// positive) down to 0 over the transition length its radius needs, at most `max_len` (the lead it takes the
/// place of), starting at `p` heading along `dir`. With `arc` (a station placed on a curve, whose curve carries on
/// past its end): first that many metres more of the station's own curve, then the transition over the rest of
/// `max_len`, the curve's own transition as the station tool sized the lead.
/// Output: samples from `p` (s from 0) with the length of the transition in them, or none when the anchor is
/// straight or needs no transition.
fn easing(
    p: P2,
    dir: P2,
    k: f64,
    arc: Option<f64>,
    params: &ModeParams,
    embedded: bool,
    max_len: f64,
) -> (Vec<Sample>, f64) {
    if k.abs() < 1e-6 {
        return (Vec::new(), 0.0);
    }
    let len = match arc {
        Some(_) => f64::INFINITY,
        None => transition_length(1.0 / k.abs(), params, embedded),
    };
    let arc = arc
        .filter(|a| a.is_finite())
        .map_or(0.0, |a| a.clamp(0.0, max_len.max(0.0)));
    let len = len.min(max_len - arc);
    let len = if len < 1.0 { 0.0 } else { len };
    if len + arc < 1.0 {
        return (Vec::new(), 0.0);
    }
    let h0 = dir.heading();
    // Heading and curvature at `s`: the arc, then the transition.
    let heading = |s: f64| {
        if s <= arc {
            h0 + k * s
        } else {
            let x = s - arc;
            h0 + k * arc + k * x - k * x * x / (2.0 * len)
        }
    };
    let curvature = |s: f64| {
        if s <= arc || len <= 0.0 {
            k
        } else {
            k * (1.0 - (s - arc) / len)
        }
    };
    let mut out = vec![Sample {
        p,
        h: h0,
        k,
        s: 0.0,
    }];
    let mut at = p;
    // Each part in steps of at most half a metre, ending exactly where the arc ends.
    for (from, to) in [(0.0, arc), (arc, arc + len)] {
        if to - from < 1e-9 {
            continue;
        }
        let steps = ((to - from) / 0.5).ceil() as usize;
        let ds = (to - from) / steps as f64;
        for i in 1..=steps {
            let (s0, s1) = (from + (i - 1) as f64 * ds, from + i as f64 * ds);
            // Midpoint rule: the chord of each half-metre step follows the heading at its middle.
            at = at.add(P2::dir(heading((s0 + s1) / 2.0)).mul(ds));
            out.push(Sample {
                p: at,
                h: heading(s1),
                k: if len > 0.0 && i == steps && to > arc {
                    0.0
                } else {
                    curvature(s1)
                },
                s: s1,
            });
        }
    }
    (out, len)
}

struct Template {
    pts: Vec<(f64, f64, f64, f64)>, // x, y, heading, curvature (turning left, unit sign)
    tangent: f64,
    transition: f64,
}

/// Clothoid–arc–clothoid turning left by `d` with radius `r` and transitions `ls`, starting at
/// the origin heading +x.
fn template(r: f64, ls: f64, d: f64) -> Template {
    let mut ls = ls.max(0.0);
    let mut th = ls / (2.0 * r);
    if 2.0 * th > d {
        ls = r * d;
        th = d / 2.0;
    }
    let lc = r * (d - 2.0 * th);
    let tot = 2.0 * ls + lc;
    let n = ((tot / (r / 40.0).clamp(0.25, 4.0)).ceil() as usize).clamp(12, 4000);
    let ds = tot / n as f64;
    let head = |s: f64| {
        if ls > 0.0 && s < ls {
            s * s / (2.0 * ls * r)
        } else if ls == 0.0 || s <= ls + lc {
            th + (s - ls) / r
        } else {
            d - (tot - s) * (tot - s) / (2.0 * ls * r)
        }
    };
    let curv = |s: f64| {
        if ls > 0.0 && s < ls {
            s / (ls * r)
        } else if ls == 0.0 || s <= ls + lc {
            1.0 / r
        } else {
            (tot - s) / (ls * r)
        }
    };
    let mut pts = vec![(0.0, 0.0, 0.0, curv(0.0))];
    let (mut x, mut y) = (0.0, 0.0);
    for i in 1..=n {
        let hm = head((i as f64 - 0.5) * ds);
        x += hm.cos() * ds;
        y += hm.sin() * ds;
        let s = i as f64 * ds;
        pts.push((x, y, head(s), curv(s)));
    }
    Template {
        tangent: x - y / d.tan(),
        pts,
        transition: ls,
    }
}

/// A corner's curve as fitted: its direction in, deflection, radius and transitions as asked, tangent length,
/// and the share of the radius it keeps where it is squeezed between its neighbours (`k`, 1 when it fits).
#[derive(Debug, Clone)]
pub(crate) struct VertexInfo {
    pub(crate) a: P2,
    pub(crate) deflection: f64,
    pub(crate) radius: f64,
    pub(crate) transition: f64,
    pub(crate) tangent: f64,
    pub(crate) k: f64,
}

/// What one corner of a track's polygon gets, before curves are tightened to fit between their
/// neighbours ([`squeeze`]).
pub(crate) enum VertexFit {
    /// The track runs straight on through it.
    Straight,
    /// It turns too sharply for a curve (`rail.alignment.turn_too_sharp`).
    TooSharp,
    /// A curve of the radius and transitions the planner or the design gives it.
    Curve(VertexInfo),
}

/// Purpose: the curve corner `i` of a track's polygon (`verts`, with each corner's own radius in `radii` and
/// its planner's point in `pis`) gets before the curves are tightened to fit ([`squeeze`]): what [`fit`] fits
/// there, and what a search for better corners (`design::corner_moves`) tries again for a corner it moves.
/// Inputs: `i` from 1 to the polygon's last corner but one.
pub(crate) fn vertex_fit(
    inp: &FitInput,
    verts: &[P2],
    radii: &[Option<f64>],
    pis: &[Option<usize>],
    i: usize,
) -> VertexFit {
    let (t, p) = (inp.track, inp.params);
    let storage = t.usage == TrackUse::Storage;
    let (a0, a1, a2) = (verts[i - 1], verts[i], verts[i + 1]);
    let da = a1.sub(a0).unit();
    let db = a2.sub(a1).unit();
    let d = da.cross(db).atan2(da.dot(db));
    if d.abs() < 1e-5 {
        return VertexFit::Straight;
    }
    if d.abs() > 2.6 {
        return VertexFit::TooSharp;
    }
    let mut r = radii[i]
        .unwrap_or(if storage {
            inp.storage_radius
        } else {
            p.recommended_radius_m
        })
        .max(1.0);
    // The planner's transition length where the curve point has one, else the one speed and cant need.
    let own_ls = pis[i]
        .and_then(|j| t.points[j].transition_m)
        .filter(|l| l.is_finite())
        .map(|l| l.max(0.0));
    let ls_for = |r: f64| match own_ls {
        Some(l) => l,
        None if storage => 0.0,
        None => transition_length(r, p, inp.embedded),
    };
    // A point without its own radius at a street corner: the largest radius (down to the mode's
    // minimum) whose curve keeps off the corner of the block.
    // The inside corner of the block lies h / cos(d/2) from the point (h: half the street's width); the
    // curve's middle stays the tram's half width (half the clearance marker distance), and on double track
    // half the track spacing more, short of it.
    let room = pis[i]
        .filter(|_| radii[i].is_none() && !storage)
        .and_then(|j| inp.street_half_width.get(j).copied().flatten())
        .map(|h| {
            let inner = if t.tracks >= 2 {
                p.track_centre_m / 2.0
            } else {
                0.0
            };
            h / (d.abs() / 2.0).cos() - p.clearance_marker_m / 2.0 - inner
        });
    if let Some(room) = room {
        let lo = p.min_radius_m.max(1.0);
        if r > lo && external_distance(r, ls_for(r), d.abs()) > room {
            let (mut a, mut b) = (lo, r);
            if external_distance(lo, ls_for(lo), d.abs()) > room {
                b = lo;
            } else {
                for _ in 0..30 {
                    let m = (a + b) / 2.0;
                    if external_distance(m, ls_for(m), d.abs()) > room {
                        b = m;
                    } else {
                        a = m;
                    }
                }
                b = a;
            }
            r = b;
        }
    }
    let ls = ls_for(r);
    let tp = template(r, ls, d.abs());
    VertexFit::Curve(VertexInfo {
        a: da,
        deflection: d,
        radius: r,
        transition: ls,
        tangent: tp.tangent,
        k: 1.0,
    })
}

/// Purpose: tighten the curves whose tangents do not fit between their corners (each curve's `k`, the share
/// of its radius it keeps), as [`fit`] fits them.
pub(crate) fn squeeze(info: &mut [Option<VertexInfo>], verts: &[P2]) {
    let n = verts.len();
    let seg_len: Vec<f64> = (0..n.saturating_sub(1))
        .map(|j| verts[j + 1].dist(verts[j]))
        .collect();
    for _ in 0..8 {
        for j in 0..seg_len.len() {
            let tl = info[j].as_ref().map_or(0.0, |v| v.tangent * v.k);
            let tr = info[j + 1].as_ref().map_or(0.0, |v| v.tangent * v.k);
            if tl + tr > seg_len[j] {
                let f = seg_len[j] / (tl + tr) * 0.999;
                if let Some(v) = info[j].as_mut() {
                    v.k *= f;
                }
                if let Some(v) = info[j + 1].as_mut() {
                    v.k *= f;
                }
            }
        }
    }
}

/// Purpose: the smallest radius a curve of the track may have without an error: a storage track's
/// (the default turnout's radius), an existing railway kept as it is the radius whose curve speed reaches
/// its own speed from OSM (R = 11.8 v² / (D + I)), else the mode's minimum for new track, m.
pub(crate) fn min_radius(inp: &FitInput) -> f64 {
    let (t, p) = (inp.track, inp.params);
    if t.usage == TrackUse::Storage {
        inp.storage_radius
    } else if let Some(v) = t.kept_speed_kmh() {
        radius_for_speed(v, p, inp.embedded)
    } else {
        p.min_radius_m
    }
}

/// Purpose: the radius whose curve speed reaches `v` km/h with the mode's most cant and cant deficiency
/// (none of the cant on embedded street track): R = 11.8 v² / (D + I), m.
pub fn radius_for_speed(v: f64, p: &ModeParams, embedded: bool) -> f64 {
    let emax = if embedded { 0.0 } else { p.max_cant_mm };
    11.8 * v * v / (emax + p.max_cant_deficiency_mm).max(1.0)
}

/// Inputs to fit one alignment.
pub struct FitInput<'a> {
    /// The track.
    pub track: &'a Track,
    /// Resolved start.
    pub start: ResolvedAnchor,
    /// Resolved end, if any.
    pub end: Option<ResolvedAnchor>,
    /// Mode values.
    pub params: &'a ModeParams,
    /// Default radius for storage tracks (the default turnout's radius), m.
    pub storage_radius: f64,
    /// Whether street-level stretches are embedded (no cant).
    pub embedded: bool,
    /// Chainage ranges a ramp from the track's ends should stay off (switches on the track), m.
    pub keep_clear: &'a [[f64; 2]],
    /// By planner's point (index in the track's points): half the carriageway width of the streets the track
    /// turns between there, at street level, m. A point without a radius of its own then gets the largest
    /// radius whose curve keeps the tram off the inside corner of the block (O80); `None` or a missing entry:
    /// no street there.
    pub street_half_width: &'a [Option<f64>],
}

/// Purpose: how far the middle of a curve of radius `r`, transitions `ls` and deflection `d` lies from its
/// intersection point, m (the external distance, transitions included).
fn external_distance(r: f64, ls: f64, d: f64) -> f64 {
    let tp = template(r, ls, d);
    tp.pts
        .iter()
        .map(|q| (q.0 - tp.tangent).hypot(q.1))
        .fold(f64::INFINITY, f64::min)
}

/// Purpose: the straight leads out of the start anchor and into the end anchor, m, as asked (`start`, `end`)
/// but no longer than the room ahead of them. A lead that reached past the point it leads to sent the
/// track out beyond that point and back to it, drawn stretched far out of a station or a turnout, with its
/// lead grip out there too (Homlo, 22 Dec 2026): a lead dragged too long, a point moved close to the
/// station, or the design's shortest lead on a short track. Such a lead stops a metre short of the point;
/// two leads with no point between them are shortened alike until neither reaches past the other (pure).
fn straight_leads(
    t: &Track,
    a: &ResolvedAnchor,
    e: Option<&ResolvedAnchor>,
    start: f64,
    end: f64,
) -> (f64, f64) {
    // How far ahead of an anchor, along its lead, a point lies (None without a lead there).
    let ahead = |r: &ResolvedAnchor, q: P2| r.dir.map(|d| q.sub(r.p).dot(d));
    let first = t.points.first().map(|q| P2::new(q.x, q.y));
    let last = t.points.last().map(|q| P2::new(q.x, q.y));
    // Room short of the point ahead: the lead stops a metre before it.
    let cap = |lead: f64, room: Option<f64>| match room {
        Some(room) if room > 2.0 && lead > room - 1.0 => room - 1.0,
        _ => lead,
    };
    match (first, last) {
        (Some(f), Some(l)) => (
            cap(start, ahead(a, f)),
            e.map_or(end, |e| cap(end, ahead(e, l))),
        ),
        _ => {
            let Some(e) = e else {
                return (start, end);
            };
            match (a.dir, e.dir) {
                (Some(da), Some(de)) if ahead(a, e.p) > Some(2.0) && ahead(e, a.p) > Some(2.0) => {
                    // Each lead's far point stays at least a metre ahead of the other's, seen from its own
                    // anchor: both shortened by the same share until they do.
                    let fits = |f: f64| {
                        let ls = a.p.add(da.mul(start * f));
                        let le = e.p.add(de.mul(end * f));
                        le.sub(ls).dot(da) >= 1.0 && ls.sub(le).dot(de) >= 1.0
                    };
                    if fits(1.0) {
                        return (start, end);
                    }
                    let (mut lo, mut hi) = (0.0, 1.0);
                    for _ in 0..40 {
                        let m = (lo + hi) / 2.0;
                        if fits(m) {
                            lo = m;
                        } else {
                            hi = m;
                        }
                    }
                    ((start * lo).max(1.0), (end * lo).max(1.0))
                }
                _ => (
                    cap(start, ahead(a, e.p)),
                    cap(end, e.dir.and(ahead(e, a.p))),
                ),
            }
        }
    }
}

/// What [`level_ramps`] needs of a fitted track.
#[derive(Clone, Copy)]
pub struct RampInput<'a> {
    /// The track.
    pub track: &'a Track,
    /// Level at the start anchor.
    pub start_level: Option<Level>,
    /// Level at the end anchor.
    pub end_level: Option<Level>,
    /// Level per vertex of the fitted polygon.
    pub levels: &'a [Level],
    /// Chainage of each vertex, m.
    pub vert_s: &'a [f64],
    /// The fitted polygon.
    pub verts: &'a [P2],
    /// Length of the track, m.
    pub length: f64,
    /// Chainage ranges a ramp from the track's ends should stay off, m.
    pub keep_clear: &'a [[f64; 2]],
    /// Mode values.
    pub params: &'a ModeParams,
}

/// Share of the maximum gradient a ramp still climbs relative to the ground when the ground itself
/// rises (or falls) almost as steeply in the same direction: it bounds the ramp's length, and the
/// terrain check reports the steep ground.
const MIN_RAMP_GRADIENT_SHARE: f64 = 0.25;

/// Purpose: the length of a ramp of height difference `dh` (signed, along the chainage) whose rail
/// top climbs at no more than the maximum gradient `g` over the ground `z` (height by chainage): the
/// ramp climbs relative to the ground at `g` less the ground's own slope along it in the ramp's
/// direction, so it is longer where the ground rises with it and shorter where the ground falls
/// away. The slope is the ground's mean over the ramp where `place` puts it, found again until the
/// length settles. A ramp longer than the track is kept to the track's length (or the flat-ground
/// length when even that does not fit).
/// Output: (length m, rail gradient of the ramp's straight part in m per m, unsigned).
fn on_ground(
    z: &dyn Fn(f64) -> f64,
    dh: f64,
    flat: f64,
    length: f64,
    rv: f64,
    g: f64,
    place: &dyn Fn(f64) -> (f64, f64),
) -> (f64, f64) {
    let up = dh.signum();
    let slope = |len: f64| {
        let (s0, s1) = place(len);
        let (a, b) = (s0.clamp(0.0, length), s1.clamp(0.0, length));
        if b - a > 1e-6 {
            (z(b) - z(a)) / (b - a)
        } else {
            0.0
        }
    };
    let cap = flat.max(length);
    // The gradient of the ramp's straight part relative to the ground, and the ramp's length.
    let size = |sigma: f64| {
        let ge = (g - up * sigma).clamp(g * MIN_RAMP_GRADIENT_SHARE, 2.0 * g);
        (ge, dh.abs() / ge + rv * ge)
    };
    let mut len = flat;
    for k in 0..12 {
        let next = size(slope(len)).1.min(cap);
        if (next - len).abs() < 0.1 {
            len = next;
            break;
        }
        // Where the ramp's position decides its slope and the two disagree, meet half way.
        len = if k < 6 { next } else { (len + next) / 2.0 };
    }
    let sigma = slope(len);
    let (ge, need) = size(sigma);
    // Kept shorter than it needs: of the gradients whose ramp has that length, the one nearer the
    // gradient it needed.
    let rel = if need <= len + 0.5 {
        ge
    } else if rv <= 0.0 {
        dh.abs() / len.max(1e-9)
    } else {
        let disc = len * len - 4.0 * rv * dh.abs();
        if disc < 0.0 {
            ge
        } else {
            let (a, b) = (
                (len - disc.sqrt()) / (2.0 * rv),
                (len + disc.sqrt()) / (2.0 * rv),
            );
            if (a - ge).abs() <= (b - ge).abs() {
                a
            } else {
                b
            }
        }
    };
    (len, (sigma + up * rel).abs())
}

/// Purpose: the ramps between the levels of a fitted track and its level zones. Each ramp sits
/// against the deeper (or higher) end of its level change. Without `ground` (height by chainage) it
/// is sized for flat ground; with it, for the ground under it ([`on_ground`]). A track whose level
/// comes from its ends gets one ramp at the gentlest gradient over the longest stretch clear of
/// switches. Side effects: adds the ramps' findings to `issues`.
pub fn level_ramps(
    inp: &RampInput,
    ground: Option<&dyn Fn(f64) -> f64>,
    issues: &mut Vec<Issue>,
) -> (Vec<Ramp>, Vec<Zone>) {
    let RampInput {
        track: t,
        levels,
        vert_s,
        verts,
        length,
        params: p,
        ..
    } = *inp;
    let n = levels.len().min(vert_s.len()).min(verts.len());
    let g = p.max_gradient().max(1e-4);
    let mut ramps: Vec<(Ramp, usize, P2)> = Vec::new();
    // The same ramps as on flat ground, to fall back on.
    let mut flat_ramps: Vec<Ramp> = Vec::new();
    for i in 1..n {
        if levels[i - 1] == levels[i] {
            continue;
        }
        let (h0, h1) = (levels[i - 1].height_m(p), levels[i].height_m(p));
        let dh = (h1 - h0).abs();
        let rv = p.vertical_radius_m;
        let flat = dh / g + rv * g;
        let deep_prev = h0.abs() >= h1.abs();
        let place = |len: f64| {
            let (mut s0, mut s1) = if deep_prev {
                (vert_s[i - 1], vert_s[i - 1] + len)
            } else {
                (vert_s[i] - len, vert_s[i])
            };
            // Against the deeper end it would run past the track's end (a level change at a short
            // lead before a station): end it at the other point instead, or slide it onto the track.
            if s0 < -0.5 || s1 > length + 0.5 {
                let (a0, a1) = if deep_prev {
                    (vert_s[i] - len, vert_s[i])
                } else {
                    (vert_s[i - 1], vert_s[i - 1] + len)
                };
                if a0 >= -0.5 && a1 <= length + 0.5 {
                    (s0, s1) = (a0, a1);
                } else if len <= length + 0.5 {
                    s0 = s0.clamp(0.0, (length - len).max(0.0));
                    s1 = s0 + len;
                }
            }
            (s0, s1)
        };
        let (len, gradient) = match ground {
            None => (flat, g),
            Some(z) => on_ground(z, h1 - h0, flat, length, rv, g, &place),
        };
        let (s0, s1) = place(len);
        let at = verts[if deep_prev { i - 1 } else { i }];
        if s0 < -0.5 || s1 > length + 0.5 {
            issues.push(Issue::error(
                msg!(
                    "rail.alignment.ramp_too_long",
                    from = levels[i - 1].label_msg(),
                    to = levels[i].label_msg(),
                    ramp = fmt_m(len),
                    gradient = format!("{:.1} ‰", p.max_gradient_permille),
                    vertical_radius = fmt_m(p.vertical_radius_m),
                    length = fmt_m(length),
                    short = fmt_m(len - length)
                ),
                Some(at),
                t.id,
            ));
        }
        let ramp = Ramp {
            s0: s0.clamp(0.0, length),
            s1: s1.clamp(0.0, length),
            from: levels[i - 1],
            to: levels[i],
            dh,
            length: len,
            gradient_permille: gradient * 1000.0,
        };
        let (f0, f1) = place(flat);
        flat_ramps.push(Ramp {
            s0: f0.clamp(0.0, length),
            s1: f1.clamp(0.0, length),
            length: flat,
            gradient_permille: g * 1000.0,
            ..ramp
        });
        ramps.push((ramp, i, at));
    }
    // Sized for the ground, two ramps may run into each other where on flat ground they don't (a
    // short level stretch on a steep slope): those keep their flat-ground length and place, and the
    // terrain check reports the steep ground.
    if ground.is_some() {
        let apart = |a: &Ramp, b: &Ramp| a.s1 <= b.s0 + 0.5 || b.s1 <= a.s0 + 0.5;
        let mut changed = true;
        while changed {
            changed = false;
            for x in 0..ramps.len() {
                for y in x + 1..ramps.len() {
                    if !apart(&ramps[x].0, &ramps[y].0) && apart(&flat_ramps[x], &flat_ramps[y]) {
                        for k in [x, y] {
                            if ramps[k].0 != flat_ramps[k] {
                                ramps[k].0 = flat_ramps[k].clone();
                                changed = true;
                            }
                        }
                    }
                }
            }
        }
    }
    // A track whose level comes from its ends (both ends at a level, no point with a level of
    // its own, the track's level that of one end): one ramp at the gentlest gradient that fits the
    // longest stretch clear of switches.
    let derived = derived_levels(t, inp.start_level, inp.end_level);
    if let (Some((l0, l1)), [(r, _, at)]) = (derived, ramps.as_mut_slice()) {
        let stretch = longest_clear(length, inp.keep_clear);
        let (c0, c1) = stretch;
        match gentlest_gradient(r.dh, c1 - c0, p.vertical_radius_m, g) {
            Some(gx) => {
                r.s0 = c0;
                r.s1 = c1;
                r.length = c1 - c0;
                r.gradient_permille = gx * 1000.0;
            }
            None if r.length <= length + 0.5 && c1 - c0 < length - 0.5 => {
                issues.push(Issue::error(
                    msg!(
                        "rail.alignment.ramp_not_clear",
                        from = l0.label_msg(),
                        to = l1.label_msg(),
                        ramp = fmt_m(r.length),
                        gradient = format!("{:.1} ‰", p.max_gradient_permille),
                        clear = fmt_m(c1 - c0),
                        start = fmt_m(c0),
                        end = fmt_m(c1)
                    ),
                    Some(*at),
                    t.id,
                ));
            }
            None => {}
        }
    }
    ramps.sort_by(|x, y| x.0.s0.total_cmp(&y.0.s0));
    for w in ramps.windows(2) {
        if w[1].0.s0 < w[0].0.s1 - 0.5 {
            issues.push(Issue::error(
                msg!(
                    "rail.alignment.ramps_overlap",
                    first = fmt_m(w[0].0.length),
                    second = fmt_m(w[1].0.length)
                ),
                Some(w[1].2),
                t.id,
            ));
        }
    }
    let derived_ramp = derived.and_then(|l| ramps.first().map(|r| (l, r.0.s0)));
    let flat_level = |x: f64| -> Level {
        if let Some(((l0, l1), s0)) = derived_ramp {
            return if x < s0 { l0 } else { l1 };
        }
        for j in 0..n.saturating_sub(1) {
            if x >= vert_s[j] - 1e-6 && x <= vert_s[j + 1] + 1e-6 {
                if levels[j] == levels[j + 1] {
                    return levels[j];
                }
                return match ramps.iter().find(|r| r.1 == j + 1) {
                    Some(r) if x < r.0.s0 => levels[j],
                    _ => levels[j + 1],
                };
            }
        }
        *levels.last().unwrap_or(&t.level)
    };
    let mut bounds = vec![0.0, length];
    for r in &ramps {
        bounds.push(r.0.s0);
        bounds.push(r.0.s1);
    }
    bounds.sort_by(f64::total_cmp);
    let mut zones: Vec<Zone> = Vec::new();
    for w in bounds.windows(2) {
        let (z0, z1) = (w[0], w[1]);
        if z1 - z0 < 0.01 {
            continue;
        }
        let mid = (z0 + z1) / 2.0;
        let ramp = ramps.iter().position(|r| mid > r.0.s0 && mid < r.0.s1);
        let z = Zone {
            s0: z0,
            s1: z1,
            level: if ramp.is_some() {
                None
            } else {
                Some(flat_level(mid))
            },
            ramp,
        };
        match zones.last_mut() {
            Some(l) if l.level.is_some() && l.level == z.level => l.s1 = z1,
            Some(l) if l.ramp.is_some() && l.ramp == z.ramp => l.s1 = z1,
            _ => zones.push(z),
        }
    }
    if zones.is_empty() {
        zones.push(Zone {
            s0: 0.0,
            s1: length,
            level: Some(levels.first().copied().unwrap_or(t.level)),
            ramp: None,
        });
    }
    (ramps.into_iter().map(|r| r.0).collect(), zones)
}

/// Purpose: size and place a fitted track's ramps again for the ground under it (height by chainage),
/// and its level zones with them. Output: the ramps' findings, in place of the flat-ground ones the
/// fitting gave ([`RAMP_FINDINGS`]).
pub fn ramps_on_ground(
    geo: &mut TrackGeo,
    track: &Track,
    params: &ModeParams,
    keep_clear: &[[f64; 2]],
    ground: &dyn Fn(f64) -> f64,
) -> Vec<Issue> {
    let mut issues = Vec::new();
    let (ramps, zones) = level_ramps(
        &RampInput {
            track,
            start_level: geo.start.level,
            end_level: geo.end.and_then(|e| e.level),
            levels: &geo.vert_levels,
            vert_s: &geo.vert_s,
            verts: &geo.verts,
            length: geo.length,
            keep_clear,
            params,
        },
        Some(ground),
        &mut issues,
    );
    geo.ramps = ramps;
    geo.zones = zones;
    geo.issues
        .retain(|i| !(i.ref_id == Some(geo.id) && RAMP_FINDINGS.contains(&i.msg.key.as_str())));
    geo.issues.extend(issues.iter().cloned());
    issues
}

/// Catalog keys of the findings [`level_ramps`] gives.
pub const RAMP_FINDINGS: [&str; 3] = [
    "rail.alignment.ramp_too_long",
    "rail.alignment.ramp_not_clear",
    "rail.alignment.ramps_overlap",
];

/// Purpose: fit the alignment and derive its tracks, levels and ramps.
/// Output: the geometry with the fitting's own findings (radius, sharp turns, ramps).
pub fn fit(inp: &FitInput) -> TrackGeo {
    let (t, p) = (inp.track, inp.params);
    let mut issues = Vec::new();
    let a = inp.start;
    let e_anchor = inp.end;
    let level_of_pi = |i: usize| t.points[i].level.unwrap_or(t.level);
    let first_level = if t.points.is_empty() {
        t.level
    } else {
        level_of_pi(0)
    };
    let last_level = if t.points.is_empty() {
        t.level
    } else {
        level_of_pi(t.points.len() - 1)
    };

    // Out of a curved station the track first eases onto a straight (a transition curve from the station's
    // curvature), and the straight lead starts where it ends; the same, reversed, into a curved station.
    // The easing is part of the lead, which is still measured from the station: the planner's leads and
    // the chainages along the track stay where they were. Storage tracks have no transitions, so none here.
    let storage = t.usage == TrackUse::Storage;
    let (arc_start, arc_end) = (t.station_curve_start_m, t.station_curve_end_m);
    let (ease_start, ease_start_transition) = match a.dir {
        Some(d) if !storage => easing(
            a.p,
            d,
            a.k,
            arc_start,
            p,
            inp.embedded,
            t.lead_start_m - 1.0,
        ),
        _ => (Vec::new(), 0.0),
    };
    let (ease_end, ease_end_transition) = match e_anchor.and_then(|e| e.dir.map(|d| (e, d))) {
        Some((e, d)) if !storage => {
            easing(e.p, d, e.k, arc_end, p, inp.embedded, t.lead_end_m - 1.0)
        }
        _ => (Vec::new(), 0.0),
    };
    let ease_start_len = ease_start.last().map_or(0.0, |q| q.s);
    let ease_end_len = ease_end.last().map_or(0.0, |q| q.s);
    // An easing cut short by its lead leaves the track turning where the station's curve meets the lead's
    // straight or the first bend: say so at that station end.
    let ease_needed = |r: &ResolvedAnchor| {
        if storage || r.dir.is_none() || r.k.abs() < 1e-6 {
            0.0
        } else {
            transition_length(1.0 / r.k.abs(), p, inp.embedded)
        }
    };
    // Carrying on a station's curve, the track eases out on the transition its curve had: the planner's own.
    let ends_short = [
        (arc_start.is_none() && ease_needed(&a) > ease_start_transition + 0.5).then_some(a.p),
        e_anchor.and_then(|e| {
            (arc_end.is_none() && ease_needed(&e) > ease_end_transition + 0.5).then_some(e.p)
        }),
    ];
    for at in ends_short.into_iter().flatten() {
        let name = t.name.trim();
        let track: engine_msg::Arg = if name.is_empty() {
            msg!("rail.what.track_n", id = t.id.to_string()).into()
        } else {
            name.into()
        };
        issues.push(Issue::warning(
            msg!("rail.alignment.no_room_to_ease", track = track),
            Some(at),
            t.id,
        ));
    }
    let a = match ease_start.last() {
        Some(q) => ResolvedAnchor {
            p: q.p,
            dir: Some(P2::dir(q.h)),
            ..a
        },
        None => a,
    };
    let e_anchor = match (e_anchor, ease_end.last()) {
        (Some(e), Some(q)) => Some(ResolvedAnchor {
            p: q.p,
            dir: Some(P2::dir(q.h)),
            ..e
        }),
        (e, _) => e,
    };
    let (lead_start, lead_end) = straight_leads(
        t,
        &a,
        e_anchor.as_ref(),
        (t.lead_start_m - ease_start_len).max(1.0),
        (t.lead_end_m - ease_end_len).max(1.0),
    );
    let mut verts = Vec::new();
    let mut radii: Vec<Option<f64>> = Vec::new();
    let mut kinds = Vec::new();
    let mut levels = Vec::new();
    let mut pis = Vec::new();
    let mut push = |v: P2, r: Option<f64>, k: VertexKind, l: Level, pi: Option<usize>| {
        verts.push(v);
        radii.push(r);
        kinds.push(k);
        levels.push(l);
        pis.push(pi);
    };
    push(
        a.p,
        None,
        VertexKind::Start,
        a.level.unwrap_or(t.level),
        None,
    );
    if let Some(d) = a.dir {
        push(
            a.p.add(d.mul(lead_start)),
            t.radius_start_m,
            VertexKind::LeadStart,
            first_level,
            None,
        );
    }
    for (i, q) in t.points.iter().enumerate() {
        push(
            P2::new(q.x, q.y),
            q.radius_m,
            VertexKind::Pi,
            level_of_pi(i),
            Some(i),
        );
    }
    if let Some(e) = e_anchor {
        if let Some(d) = e.dir {
            push(
                e.p.add(d.mul(lead_end)),
                t.radius_end_m,
                VertexKind::LeadEnd,
                last_level,
                None,
            );
        }
        push(
            e.p,
            None,
            VertexKind::End,
            e.level.unwrap_or(last_level),
            None,
        );
    }
    // drop coincident vertices
    let mut i = verts.len();
    while i > 1 {
        i -= 1;
        if verts[i].dist(verts[i - 1]) < 0.05 {
            verts.remove(i);
            radii.remove(i);
            kinds.remove(i);
            levels.remove(i);
            pis.remove(i);
        }
    }
    let n = verts.len();
    let kept_speed = t.kept_speed_kmh();
    let mut info: Vec<Option<VertexInfo>> = (0..n).map(|_| None).collect();
    for i in 1..n.saturating_sub(1) {
        match vertex_fit(inp, &verts, &radii, &pis, i) {
            VertexFit::Straight => {}
            VertexFit::TooSharp => issues.push(Issue::error(
                msg!("rail.alignment.turn_too_sharp"),
                Some(verts[i]),
                t.id,
            )),
            VertexFit::Curve(v) => info[i] = Some(v),
        }
    }
    // Tighten curves whose tangents do not fit between their vertices.
    squeeze(&mut info, &verts);
    let seg_len: Vec<f64> = (0..n.saturating_sub(1))
        .map(|j| verts[j + 1].dist(verts[j]))
        .collect();
    let total_poly: f64 = seg_len.iter().sum();
    let step = (total_poly / 2500.0).clamp(0.5, 10.0);
    let mut centre: Vec<Sample> = Vec::new();
    let h0 = if n > 1 {
        verts[1].sub(verts[0]).heading()
    } else {
        0.0
    };
    // The easing out of a curved station comes first; the polygon starts where it ends.
    centre.extend(ease_start.iter().copied());
    let mut s = ease_start.last().map_or(0.0, |q| q.s);
    if centre.is_empty() {
        centre.push(Sample {
            p: verts[0],
            h: h0,
            k: 0.0,
            s: 0.0,
        });
    }
    let mut cur = verts[0];
    let straight = |to: P2, centre: &mut Vec<Sample>, s: &mut f64, cur: &mut P2| {
        let len = to.dist(*cur);
        if len < 1e-6 {
            return;
        }
        let h = to.sub(*cur).heading();
        let k = (len / step).ceil().max(1.0) as usize;
        for i in 1..=k {
            let f = i as f64 / k as f64;
            centre.push(Sample {
                p: cur.add(to.sub(*cur).mul(f)),
                h,
                k: 0.0,
                s: *s + len * f,
            });
        }
        *s += len;
        *cur = to;
    };
    let mut curves = Vec::new();
    let mut vert_s = vec![0.0; n];
    // An easing is a curve of the track too: the speed profile and the switch checks see it.
    // With the station's curve carried on before the transition, the easing turns by that much more.
    let ease_curve =
        |ease: &[Sample], transition: f64, s0: f64, vertex: usize, kind: VertexKind, into: bool| {
            let (first, last) = (ease.first()?, ease.last()?);
            let radius = 1.0 / first.k.abs();
            let cs = curve_speed(radius, p, inp.embedded);
            let turn = first.k * (last.s - transition / 2.0);
            Some(Curve {
                vertex,
                kind,
                pi: None,
                radius,
                nominal_radius: radius,
                transition,
                s0,
                s1: s0 + last.s,
                start: if into { last.p } else { first.p },
                heading: if into { last.h + PI } else { first.h },
                deflection: if into { -turn } else { turn },
                speed_kmh: cs.speed_kmh,
                cant_mm: cs.cant_mm,
                cant_deficiency_mm: cs.deficiency_mm,
            })
        };
    if n > 0 {
        vert_s[0] = ease_start_len;
    }
    curves.extend(ease_curve(
        &ease_start,
        ease_start_transition,
        0.0,
        0,
        VertexKind::Start,
        false,
    ));
    for i in 1..n.saturating_sub(1) {
        let Some(v) = info[i].as_ref() else {
            straight(verts[i], &mut centre, &mut s, &mut cur);
            vert_s[i] = s;
            continue;
        };
        let r = v.radius * v.k;
        let tp = template(r, v.transition * v.k, v.deflection.abs());
        let sg = v.deflection.signum();
        let ts = verts[i].sub(v.a.mul(tp.tangent));
        straight(ts, &mut centre, &mut s, &mut cur);
        let ha = v.a.heading();
        let pe = v.a.left();
        let s0 = s;
        for q in tp.pts.iter().skip(1) {
            let pt = ts.add(v.a.mul(q.0)).add(pe.mul(sg * q.1));
            s += pt.dist(cur);
            centre.push(Sample {
                p: pt,
                h: ha + sg * q.2,
                k: sg * q.3,
                s,
            });
            cur = pt;
        }
        vert_s[i] = (s0 + s) / 2.0;
        let cs = curve_speed(r, p, inp.embedded);
        curves.push(Curve {
            vertex: i,
            kind: kinds[i],
            pi: pis[i],
            radius: r,
            nominal_radius: v.radius,
            transition: tp.transition,
            s0,
            s1: s,
            start: ts,
            heading: ha,
            deflection: v.deflection,
            speed_kmh: cs.speed_kmh,
            cant_mm: cs.cant_mm,
            cant_deficiency_mm: cs.deficiency_mm,
        });
        // An existing railway kept as it is is checked against its own speed from OSM: the radius
        // whose curve speed reaches it (R = 11.8 v² / (D + I)), not the minimum for new track at
        // the mode's design speed (Syria test: 472 errors on five main lines taken over).
        let kept = kept_speed.filter(|_| !storage);
        let min_r = min_radius(inp);
        if r < min_r * 0.995 {
            let what = if storage {
                msg!("rail.alignment.for_storage_track")
            } else {
                msg!(
                    "rail.alignment.for_speed",
                    speed = format!("{} km/h", kept.map_or(p.design_speed_kmh, f64::round))
                )
            };
            issues.push(Issue::error(
                if v.k < 0.999 {
                    msg!(
                        "rail.alignment.radius_below_minimum_squeezed",
                        radius = fmt_m(r),
                        minimum = fmt_m(min_r),
                        what = what
                    )
                } else {
                    msg!(
                        "rail.alignment.radius_below_minimum",
                        radius = fmt_m(r),
                        minimum = fmt_m(min_r),
                        what = what
                    )
                },
                Some(verts[i]),
                t.id,
            ));
        } else if !storage && r < p.recommended_radius_m * 0.995 {
            issues.push(Issue::warning(
                msg!(
                    "rail.alignment.radius_below_recommended",
                    radius = fmt_m(r),
                    recommended = fmt_m(p.recommended_radius_m),
                    speed = format!("{} km/h", cs.speed_kmh)
                ),
                Some(verts[i]),
                t.id,
            ));
        }
    }
    if n > 1 {
        straight(verts[n - 1], &mut centre, &mut s, &mut cur);
    }
    // Into a curved station: its easing run backwards, from the end of the straight lead to the station.
    let end_s = s;
    curves.extend(ease_curve(
        &ease_end,
        ease_end_transition,
        s,
        n.saturating_sub(1),
        VertexKind::End,
        true,
    ));
    if let Some(last) = ease_end.last() {
        let s_end = s + last.s;
        for q in ease_end.iter().rev().skip(1) {
            centre.push(Sample {
                p: q.p,
                h: q.h + PI,
                k: -q.k,
                s: s_end - q.s,
            });
        }
        s = s_end;
    }
    let length = s;
    if n > 0 {
        vert_s[n - 1] = end_s;
    }

    // Double track: line spacing, spreading to the wider spacing of station tracks.
    let ntracks = t.tracks.clamp(1, 2);
    let e = p.track_centre_m;
    let e_s = if ntracks == 2 && a.spacing > 0.0 {
        a.spacing
    } else {
        e
    };
    let e_e = match e_anchor {
        Some(x) if ntracks == 2 && x.spacing > 0.0 => x.spacing,
        _ => e,
    };
    let r_spread = p.min_radius_m.max(150.0);
    let spread = |de: f64| {
        if de.abs() > 0.01 {
            2.0 * (r_spread * de.abs() / 2.0).sqrt()
        } else {
            0.0
        }
    };

    // Level changes: a ramp sits against the deeper (or higher) end, sized for flat ground here; the
    // terrain pass sizes it again for the ground under it (crate::terrain).
    let (ramps, zones) = level_ramps(
        &RampInput {
            track: t,
            start_level: a.level,
            end_level: e_anchor.and_then(|e| e.level),
            levels: &levels,
            vert_s: &vert_s,
            verts: &verts,
            length,
            keep_clear: inp.keep_clear,
            params: p,
        },
        None,
        &mut issues,
    );

    let mut geo = TrackGeo {
        id: t.id,
        centre,
        length,
        verts,
        kinds,
        pi_of: pis,
        vert_levels: levels,
        vert_s,
        curves,
        lines: vec![],
        ntracks,
        spacing: e,
        spacing_start: e_s,
        spacing_end: e_e,
        spread_start: spread(e_s - e),
        spread_end: spread(e_e - e),
        ramps,
        zones,
        start: a,
        end: e_anchor,
        issues,
        dropped: Vec::new(),
        merged: Vec::new(),
    };
    geo.lines = if ntracks == 2 {
        [1.0, -1.0]
            .iter()
            .map(|sg| {
                geo.centre
                    .iter()
                    .map(|q| Sample {
                        p: q.offset(sg * geo.spacing_at(q.s) / 2.0),
                        ..*q
                    })
                    .collect()
            })
            .collect()
    } else {
        vec![geo.centre.clone()]
    };
    geo
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Anchor, Bed, Pi, Power};
    use crate::params::{defaults, RailMode};

    fn track(points: Vec<Pi>, ntracks: u8) -> Track {
        Track {
            id: 7,
            name: String::new(),
            start: Anchor::Free {
                x: 0.0,
                y: 0.0,
                level: None,
            },
            end: Some(Anchor::Free {
                x: 2000.0,
                y: 0.0,
                level: None,
            }),
            points,
            tracks: ntracks,
            level: Level::Street,
            power: Power::Auto,
            usage: TrackUse::Running,
            bed: Bed::Auto,
            tunnel: Default::default(),
            structure: Default::default(),
            lead_start_m: 30.0,
            lead_end_m: 30.0,
            radius_start_m: None,
            radius_end_m: None,
            station_curve_start_m: None,
            station_curve_end_m: None,
            directions: vec![],
            mode: None,
            storage_role: None,
            renews_existing: false,
            osm_ways: Vec::new(),
            existing_track: None,
            osm_source: None,
            single: Vec::new(),
            design_profile: None,
            structures: Vec::new(),
        }
    }

    fn free(x: f64, y: f64) -> ResolvedAnchor {
        ResolvedAnchor {
            p: P2::new(x, y),
            dir: None,
            spacing: 0.0,
            level: None,
            k: 0.0,
        }
    }

    fn fit_metro(t: &Track, end: P2) -> TrackGeo {
        let p = defaults().mode(RailMode::Metro);
        fit(&FitInput {
            track: t,
            start: free(0.0, 0.0),
            end: Some(free(end.x, end.y)),
            params: p,
            storage_radius: 190.0,
            embedded: false,
            keep_clear: &[],
            street_half_width: &[],
        })
    }

    fn anchored(x: f64, y: f64, dx: f64, dy: f64) -> ResolvedAnchor {
        ResolvedAnchor {
            dir: Some(P2::new(dx, dy)),
            ..free(x, y)
        }
    }

    fn fit_anchored(t: &Track, start: ResolvedAnchor, end: Option<ResolvedAnchor>) -> TrackGeo {
        fit(&FitInput {
            track: t,
            start,
            end,
            params: defaults().mode(RailMode::Metro),
            storage_radius: 190.0,
            embedded: false,
            keep_clear: &[],
            street_half_width: &[],
        })
    }

    fn pi(x: f64, y: f64) -> Pi {
        Pi {
            x,
            y,
            radius_m: None,
            transition_m: None,
            level: None,
        }
    }

    #[test]
    fn a_lead_past_the_next_point_stops_short_of_it() {
        // Out of a station heading east, the first point 60 m ahead and off to the north: a 200 m lead used to
        // run the track 140 m past the point and back to it (Homlo, 22 Dec 2026).
        let mut t = track(vec![pi(60.0, 300.0)], 1);
        t.lead_start_m = 200.0;
        let g = fit_anchored(&t, anchored(0.0, 0.0, 1.0, 0.0), Some(free(60.0, 900.0)));
        let lead = g
            .kinds
            .iter()
            .position(|k| *k == VertexKind::LeadStart)
            .unwrap();
        assert!((g.verts[lead].x - 59.0).abs() < 1e-9, "{:?}", g.verts[lead]);
        assert!(
            g.centre.iter().all(|q| q.p.x < 60.5),
            "the track runs past the point"
        );
        assert!(g.length < 1000.0, "{}", g.length);
    }

    #[test]
    fn a_lead_short_of_the_next_point_is_kept() {
        let mut t = track(vec![pi(300.0, 300.0)], 1);
        t.lead_start_m = 120.0;
        let g = fit_anchored(&t, anchored(0.0, 0.0, 1.0, 0.0), Some(free(300.0, 900.0)));
        let lead = g
            .kinds
            .iter()
            .position(|k| *k == VertexKind::LeadStart)
            .unwrap();
        assert!((g.verts[lead].x - 120.0).abs() < 1e-9);
    }

    #[test]
    fn leads_facing_each_other_do_not_cross() {
        // Two turnouts 40 m apart along one line, both leads 80 m: they crossed and the track went out and back.
        let mut t = track(vec![], 1);
        t.lead_start_m = 80.0;
        t.lead_end_m = 80.0;
        let g = fit_anchored(
            &t,
            anchored(0.0, 0.0, 1.0, 0.0),
            Some(anchored(40.0, 4.0, -1.0, 0.0)),
        );
        let s = g
            .kinds
            .iter()
            .position(|k| *k == VertexKind::LeadStart)
            .unwrap();
        let e = g
            .kinds
            .iter()
            .position(|k| *k == VertexKind::LeadEnd)
            .unwrap();
        assert!(
            g.verts[e].x - g.verts[s].x >= 1.0 - 1e-6,
            "{:?} {:?}",
            g.verts[s],
            g.verts[e]
        );
        assert!(g.length < 60.0, "{}", g.length);
    }

    #[test]
    fn leads_of_an_s_bend_that_fit_are_kept() {
        // Offset anchors whose leads do not reach past each other keep them (Syria, track 1082).
        let mut t = track(vec![], 2);
        t.lead_start_m = 128.0;
        t.lead_end_m = 128.0;
        let d = P2::new(0.77, 0.64).unit();
        let g = fit_anchored(
            &t,
            anchored(0.0, 0.0, d.x, d.y),
            Some({
                let e = P2::new(-0.74, -0.67).unit();
                anchored(317.0, 275.0, e.x, e.y)
            }),
        );
        let s = g
            .kinds
            .iter()
            .position(|k| *k == VertexKind::LeadStart)
            .unwrap();
        assert!((g.verts[s].dist(P2::new(0.0, 0.0)) - 128.0).abs() < 1e-6);
    }

    #[test]
    fn curve_has_no_corner_and_meets_the_radius() {
        let pi = Pi {
            x: 1000.0,
            y: 0.0,
            radius_m: None,
            transition_m: None,
            level: None,
        };
        let t = track(vec![pi], 1);
        let g = fit_metro(&t, P2::new(1000.0, 1000.0));
        assert_eq!(g.curves.len(), 1);
        let c = &g.curves[0];
        let p = defaults().mode(RailMode::Metro);
        assert!((c.radius - p.recommended_radius_m).abs() < 1e-6);
        assert!(c.transition > 0.0);
        // heading changes smoothly: no step bigger than the sampling allows
        for w in g.centre.windows(2) {
            let dh = crate::geom::wrap(w[1].h - w[0].h).abs();
            let ds = w[1].s - w[0].s;
            assert!(dh <= ds / c.radius * 1.01 + 1e-9, "corner at s={}", w[0].s);
        }
        // ends where it should
        let last = g.centre.last().unwrap();
        assert!(last.p.dist(P2::new(1000.0, 1000.0)) < 1e-6);
        assert!(g.issues.is_empty(), "{:?}", g.issues);
    }

    #[test]
    fn an_existing_track_kept_is_checked_against_its_own_speed() {
        use crate::model::{ExistingTrack, OsmSource};
        let p = defaults().mode(RailMode::LongDistanceRail);
        let pi = Pi {
            x: 1000.0,
            y: 0.0,
            radius_m: Some(300.0),
            transition_m: None,
            level: None,
        };
        let errors = |t: &Track| -> Vec<String> {
            let g = fit(&FitInput {
                track: t,
                start: free(0.0, 0.0),
                end: Some(free(1000.0, 1000.0)),
                params: p,
                storage_radius: 190.0,
                embedded: false,
                keep_clear: &[],
                street_half_width: &[],
            });
            g.issues
                .iter()
                .filter(|i| i.msg.key == "rail.alignment.radius_below_minimum")
                .map(|i| format!("{:?}", i.msg.args))
                .collect()
        };
        let speed = |v: f64| {
            let mut t = track(vec![pi.clone()], 1);
            t.existing_track = Some(ExistingTrack::Keep);
            t.osm_source = Some(OsmSource {
                maxspeed_kmh: Some(v),
            });
            t
        };
        // New track: below the minimum for the mode's design speed.
        let new = errors(&track(vec![pi.clone()], 1));
        assert_eq!(new.len(), 1);
        assert!(
            new[0].contains(&format!("{} km/h", p.design_speed_kmh)),
            "{new:?}"
        );
        // Kept at 80 km/h, which 300 m allows: no error.
        assert_eq!(errors(&speed(80.0)), Vec::<String>::new());
        // Kept at 160 km/h, which needs a wider curve: an error for 160 km/h.
        let fast = errors(&speed(160.0));
        assert_eq!(fast.len(), 1);
        assert!(fast[0].contains("160 km/h"), "{fast:?}");
        // Kept without a speed from OSM, or upgraded: the mode's rules.
        let mut unknown = speed(80.0);
        unknown.osm_source = Some(OsmSource::default());
        assert_eq!(errors(&unknown).len(), 1);
        let mut upgraded = speed(80.0);
        upgraded.existing_track = Some(ExistingTrack::Upgrade);
        assert_eq!(errors(&upgraded).len(), 1);
    }

    #[test]
    fn a_curve_point_keeps_its_own_transition_length() {
        let pi = |l: Option<f64>| Pi {
            x: 1000.0,
            y: 0.0,
            radius_m: Some(800.0),
            transition_m: l,
            level: None,
        };
        let auto = fit_metro(&track(vec![pi(None)], 1), P2::new(1000.0, 1000.0));
        let own = fit_metro(&track(vec![pi(Some(37.0))], 1), P2::new(1000.0, 1000.0));
        assert!((auto.curves[0].transition - 37.0).abs() > 1.0);
        assert!((own.curves[0].transition - 37.0).abs() < 1e-6);
        assert!((own.curves[0].radius - 800.0).abs() < 1e-6);
        // None at all: a plain arc.
        let arc = fit_metro(&track(vec![pi(Some(0.0))], 1), P2::new(1000.0, 1000.0));
        assert_eq!(arc.curves[0].transition, 0.0);
    }

    #[test]
    fn tight_points_shrink_the_radius_and_raise_an_error() {
        let pis = vec![
            Pi {
                x: 100.0,
                y: 0.0,
                radius_m: None,
                transition_m: None,
                level: None,
            },
            Pi {
                x: 120.0,
                y: 100.0,
                radius_m: None,
                transition_m: None,
                level: None,
            },
        ];
        let t = track(pis, 1);
        let g = fit_metro(&t, P2::new(0.0, 120.0));
        assert!(g.issues.iter().any(|i| i.text.contains("below the")));
    }

    #[test]
    fn level_change_makes_a_ramp_of_the_right_length() {
        let pis = vec![Pi {
            x: 1000.0,
            y: 0.0,
            radius_m: None,
            transition_m: None,
            level: Some(Level::Underground),
        }];
        let t = track(pis, 2);
        let g = fit_metro(&t, P2::new(2000.0, 0.0));
        assert_eq!(g.ramps.len(), 1);
        assert_eq!(g.zones.len(), 3);
        let p = defaults().mode(RailMode::Metro);
        let want =
            p.underground_level_depth_m / p.max_gradient() + p.vertical_radius_m * p.max_gradient();
        assert!((g.ramps[0].length - want).abs() < 1e-6);
        assert_eq!(g.lines.len(), 2);
        let mid = crate::geom::at_s(&g.lines[0], 500.0).p;
        assert!((mid.y - p.track_centre_m / 2.0).abs() < 1e-6);
    }

    /// The metro track of [`level_change_makes_a_ramp_of_the_right_length`] (street level, going
    /// underground at 1000 m) with its ramp sized again for ground of slope `k` (m per m, rising
    /// with the chainage). Output: the track, its rail gradient along the ramp (signed, m per m) and
    /// the ramp's findings.
    fn ramp_on_slope(k: f64) -> (TrackGeo, f64, Vec<Issue>) {
        let pis = vec![Pi {
            x: 1000.0,
            y: 0.0,
            radius_m: None,
            transition_m: None,
            level: Some(Level::Underground),
        }];
        let t = track(pis, 2);
        let mut g = fit_metro(&t, P2::new(2000.0, 0.0));
        let p = defaults().mode(RailMode::Metro);
        let ground = |s: f64| 100.0 + k * s;
        let found = ramps_on_ground(&mut g, &t, p, &[], &ground);
        let r = &g.ramps[0];
        let dh = r.to.height_m(p) - r.from.height_m(p);
        // The rail top as the terrain profile gives it: the ground plus the level's height, linear
        // along the ramp, so the ramp's mean gradient; its straight part is steeper by the vertical
        // curves at its ends.
        let straight = r.length - p.vertical_radius_m * (dh.abs() / r.length);
        let grade = k + dh / straight.max(1.0);
        (g, grade, found)
    }

    #[test]
    fn a_ramp_on_flat_ground_stays_as_fitted() {
        let pis = vec![Pi {
            x: 1000.0,
            y: 0.0,
            radius_m: None,
            transition_m: None,
            level: Some(Level::Underground),
        }];
        let t = track(pis, 2);
        let fitted = fit_metro(&t, P2::new(2000.0, 0.0));
        let (g, _, found) = ramp_on_slope(0.0);
        assert!(found.is_empty(), "{found:?}");
        assert_eq!(g.ramps.len(), 1);
        assert!((g.ramps[0].length - fitted.ramps[0].length).abs() < 1e-6);
        assert!((g.ramps[0].s0 - fitted.ramps[0].s0).abs() < 1e-6);
        assert!((g.ramps[0].gradient_permille - fitted.ramps[0].gradient_permille).abs() < 1e-6);
        assert_eq!(g.zones, fitted.zones);
    }

    #[test]
    fn a_ramp_on_a_slope_keeps_the_rail_within_the_maximum_gradient() {
        let p = defaults().mode(RailMode::Metro);
        let flat = ramp_on_slope(0.0).0.ramps[0].length;
        // Going underground (falling) on ground that falls with the chainage: the ground takes
        // part of the gradient, so the ramp gets longer.
        let (g, grade, found) = ramp_on_slope(-0.015);
        let r = &g.ramps[0];
        assert!(found.is_empty(), "{found:?}");
        assert!(r.length > flat + 50.0, "{} vs {flat}", r.length);
        assert!(grade.abs() <= p.max_gradient() + 1e-3, "{grade}");
        assert!(
            (r.gradient_permille - p.max_gradient_permille).abs() < 0.5,
            "{r:?}"
        );
        // The ramp still ends at the point where the level changes, and the zones follow it.
        assert!((r.s1 - 1000.0).abs() < 1e-6, "{r:?}");
        assert!(g.zones.iter().any(|z| z.ramp == Some(0)
            && (z.s0 - r.s0).abs() < 1e-6
            && (z.s1 - r.s1).abs() < 1e-6));
        // On ground that rises with the chainage the ramp falls against it and is shorter.
        let (g, grade, _) = ramp_on_slope(0.015);
        assert!(
            g.ramps[0].length < flat - 20.0,
            "{} vs {flat}",
            g.ramps[0].length
        );
        assert!(grade.abs() <= p.max_gradient() + 1e-3, "{grade}");
    }

    #[test]
    fn ramps_on_steep_ground_do_not_run_into_each_other() {
        // Street level, underground from 900 m to 1300 m, street level again from 1600 m.
        let pi = |x: f64, level: Level| Pi {
            x,
            y: 0.0,
            radius_m: None,
            transition_m: None,
            level: Some(level),
        };
        let t = track(
            vec![
                pi(900.0, Level::Underground),
                pi(1300.0, Level::Underground),
                pi(1600.0, Level::Street),
            ],
            1,
        );
        let mut g = fit_metro(&t, P2::new(2000.0, 0.0));
        assert_eq!(g.ramps.len(), 2);
        assert!(g
            .issues
            .iter()
            .all(|i| !RAMP_FINDINGS.contains(&i.msg.key.as_str())));
        let p = defaults().mode(RailMode::Metro);
        for k in [p.max_gradient(), -p.max_gradient(), 0.02, -0.02] {
            let mut on = g.clone();
            let ground = |s: f64| 100.0 + k * s;
            let found = ramps_on_ground(&mut on, &t, p, &[], &ground);
            assert!(found.is_empty(), "{k}: {found:?} {:?}", on.ramps);
            assert_eq!(on.ramps.len(), 2);
            assert!(
                on.ramps[0].s1 <= on.ramps[1].s0 + 0.5,
                "{k}: {:?}",
                on.ramps
            );
        }
        // Flat ground gives the fitted ramps.
        let fitted = g.ramps.clone();
        ramps_on_ground(&mut g, &t, p, &[], &|_| 100.0);
        assert_eq!(g.ramps, fitted);
    }

    #[test]
    fn a_ramp_on_ground_as_steep_as_the_maximum_stays_on_the_track() {
        let p = defaults().mode(RailMode::Metro);
        // Ground falling at the maximum gradient: no length keeps the rail within it, so the ramp
        // is bounded and fits the track; the terrain check reports the steep ground.
        let (g, _, found) = ramp_on_slope(-p.max_gradient());
        let r = &g.ramps[0];
        assert!(r.s0 >= -1e-6 && r.s1 <= g.length + 1e-6, "{r:?}");
        assert!(found.is_empty(), "{found:?}");
    }

    #[test]
    fn a_level_change_next_to_the_track_end_ramps_into_the_track() {
        // Street level at the start, underground from a point 30 m in (a short lead before a
        // station): the ramp cannot sit before that point, so it runs on into the track.
        let pis = vec![Pi {
            x: 30.0,
            y: 0.0,
            radius_m: None,
            transition_m: None,
            level: Some(Level::Underground),
        }];
        let t = track(pis, 1);
        let g = fit_metro(&t, P2::new(1000.0, 0.0));
        assert!(
            !g.issues
                .iter()
                .any(|i| i.text.contains("Not enough length")),
            "{:?}",
            g.issues
        );
        assert_eq!(g.ramps.len(), 1);
        assert!(g.ramps[0].s0.abs() < 1e-6 && g.ramps[0].s1 > 30.0);
    }

    fn fit_between(t: &Track, l0: Level, l1: Level, len: f64, keep_clear: &[[f64; 2]]) -> TrackGeo {
        let p = defaults().mode(RailMode::Metro);
        let at = |x: f64, l: Level| ResolvedAnchor {
            level: Some(l),
            ..free(x, 0.0)
        };
        fit(&FitInput {
            track: t,
            start: at(0.0, l0),
            end: Some(at(len, l1)),
            params: p,
            storage_radius: 190.0,
            embedded: false,
            keep_clear,
            street_half_width: &[],
        })
    }

    #[test]
    fn a_track_between_two_levels_ramps_at_the_gentlest_gradient() {
        let p = defaults().mode(RailMode::Metro);
        let mut t = track(vec![], 1);
        t.level = Level::Underground;
        let g = fit_between(&t, Level::Underground, Level::Street, 1000.0, &[]);
        assert_eq!(g.ramps.len(), 1, "{:?}", g.issues);
        let r = &g.ramps[0];
        // The whole track, at the gradient that just fits it.
        assert!(r.s0.abs() < 1e-6 && (r.s1 - 1000.0).abs() < 1e-6);
        let gx = r.gradient_permille / 1000.0;
        assert!(gx < p.max_gradient());
        assert!((r.dh / gx + p.vertical_radius_m * gx - 1000.0).abs() < 1e-6);
        assert!(g.issues.iter().all(|i| !i.text.contains("Not enough")));
        // A level of its own (not one of the ends) is the planner's: ramps at the maximum.
        t.level = Level::Underground2;
        let g = fit_between(&t, Level::Underground, Level::Street, 1000.0, &[]);
        assert!(g
            .ramps
            .iter()
            .all(|r| (r.gradient_permille - p.max_gradient_permille).abs() < 1e-6));
    }

    #[test]
    fn a_ramp_from_the_ends_keeps_clear_of_switches() {
        let p = defaults().mode(RailMode::Metro);
        let mut t = track(vec![], 1);
        t.level = Level::Underground;
        let g = fit_between(
            &t,
            Level::Underground,
            Level::Street,
            1000.0,
            &[[600.0, 660.0]],
        );
        let r = &g.ramps[0];
        assert!(r.s0.abs() < 1e-6 && (r.s1 - 600.0).abs() < 1e-6, "{r:?}");
        // Not enough room on either side of the switch: say how much is clear.
        let need =
            p.underground_level_depth_m / p.max_gradient() + p.vertical_radius_m * p.max_gradient();
        let at = need * 0.6;
        let g = fit_between(
            &t,
            Level::Underground,
            Level::Street,
            need * 1.3,
            &[[at, at + 20.0]],
        );
        assert!(
            g.issues
                .iter()
                .any(|i| i.text.contains("clear of switches")),
            "{:?}",
            g.issues
        );
    }

    #[test]
    fn gentlest_gradient_solves_the_ramp_length() {
        assert!((gentlest_gradient(6.0, 600.0, 0.0, 0.04).unwrap() - 0.01).abs() < 1e-12);
        assert!(gentlest_gradient(6.0, 100.0, 0.0, 0.04).is_none());
        let g = gentlest_gradient(6.0, 600.0, 2000.0, 0.04).unwrap();
        assert!((6.0 / g + 2000.0 * g - 600.0).abs() < 1e-9);
    }

    #[test]
    fn tram_curve_speed_follows_cant_and_deficiency() {
        let p = defaults().mode(RailMode::Tram);
        let c = curve_speed(50.0, p, true);
        // no cant when embedded: v = sqrt(I·R/11.8)
        let want = ((p.max_cant_deficiency_mm * 50.0 / 11.8).sqrt() / 5.0).floor() * 5.0;
        assert_eq!(c.speed_kmh, want);
        assert_eq!(c.cant_mm, 0.0);
    }
}
