//! Alignment exchange with civil and BIM tools (#291): the design's tracks as horizontal elements
//! (straights, clothoids, arcs) and vertical profiles (grades and parabolic vertical curves), written
//! as LandXML 1.2 ([`landxml`]) and IFC 4.3 ([`ifc`]), georeferenced through [`crs`].
//!
//! Each drawn track is one alignment along its centre line (the middle between the two tracks of a
//! double track) and each station track one straight alignment. The horizontal elements are the
//! clothoid–arc–clothoid curves the design fitted ([`crate::alignment`]), computed exactly from their
//! radius, transition length and deflection, with straights between them. The vertical profile comes
//! from the rail heights the terrain gave ([`crate::terrain`]); without terrain there is none.

pub mod crs;
pub mod grids;
pub mod ifc;
pub mod landxml;
pub mod landxml_read;

use crate::alignment::TrackGeo;
use crate::design::Design;
use crate::geom::P2;
use crate::terrain::Profile;

/// What a horizontal element is.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum HKind {
    /// A straight.
    Line,
    /// A circular arc.
    Arc {
        /// Radius, m.
        radius: f64,
        /// Centre.
        centre: P2,
    },
    /// A clothoid (Euler spiral) from one curvature to another.
    Clothoid {
        /// Radius at the start, m; None for a straight (curvature 0).
        r_start: Option<f64>,
        /// Radius at the end, m; None for a straight.
        r_end: Option<f64>,
    },
}

/// One horizontal element of an alignment.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HElement {
    /// What it is.
    pub kind: HKind,
    /// Start point.
    pub start: P2,
    /// End point.
    pub end: P2,
    /// Heading at the start, rad counter-clockwise from east.
    pub h0: f64,
    /// Heading at the end, rad.
    pub h1: f64,
    /// Length along the element, m.
    pub length: f64,
    /// Chainage at the start, m.
    pub s0: f64,
    /// Turns left (counter-clockwise); false for right and for straights.
    pub left: bool,
}

impl HElement {
    /// Purpose: the point where the tangents at the start and end meet (the element's PI), for arcs
    /// and clothoids; None for a straight or when the tangents are parallel.
    pub fn pi(&self) -> Option<P2> {
        if matches!(self.kind, HKind::Line) {
            return None;
        }
        let (d0, d1) = (P2::dir(self.h0), P2::dir(self.h1));
        let den = d0.cross(d1);
        if den.abs() < 1e-12 {
            return None;
        }
        let t = self.end.sub(self.start).cross(d1) / den;
        Some(self.start.add(d0.mul(t)))
    }
}

/// A point of a vertical profile: a PVI with the length of its parabolic vertical curve (0 for
/// none).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pvi {
    /// Chainage, m.
    pub s: f64,
    /// Rail top, m above the geoid.
    pub z: f64,
    /// Length of the vertical curve centred on it, m.
    pub curve: f64,
}

/// One alignment to exchange.
#[derive(Debug, Clone, PartialEq)]
pub struct Alignment {
    /// Name, unique in the file.
    pub name: String,
    /// The drawn track's id, or the station's id for a station track.
    pub id: u32,
    /// A station track rather than a drawn track.
    pub station_track: bool,
    /// Number of tracks along it: 1 or 2.
    pub tracks: u8,
    /// Track centre distance of a double track, m (0 for one track).
    pub spacing: f64,
    /// Horizontal elements in order.
    pub horizontal: Vec<HElement>,
    /// Vertical profile, PVIs in chainage order; empty without terrain.
    pub vertical: Vec<Pvi>,
}

impl Alignment {
    /// Purpose: the length of the horizontal alignment, m.
    pub fn length(&self) -> f64 {
        self.horizontal.iter().map(|e| e.length).sum()
    }
}

/// A station to exchange: where it is and its platforms.
#[derive(Debug, Clone, PartialEq)]
pub struct StationOut {
    /// Station id.
    pub id: u32,
    /// Name.
    pub name: String,
    /// Centre.
    pub centre: P2,
    /// Direction of the platforms, rad.
    pub heading: f64,
    /// Rail top at the station, m above the geoid; None without terrain.
    pub rail_m: Option<f64>,
    /// Platform outlines in the station's frame (x along the heading, y to the left), m.
    pub platforms: Vec<Vec<P2>>,
    /// Platform height above the rail, m.
    pub platform_height_m: f64,
}

/// Everything a file holds.
#[derive(Debug, Clone, PartialEq)]
pub struct Exchange {
    /// Alignments: drawn tracks first, then station tracks.
    pub alignments: Vec<Alignment>,
    /// Stations.
    pub stations: Vec<StationOut>,
    /// Longitude and latitude of the local frame's origin, degrees.
    pub origin: [f64; 2],
}

/// Purpose: the point and heading `l` metres along a clothoid that starts with curvature 0 at the
/// origin heading +x and reaches radius `r` after `ls` metres, turning left. Fresnel series to six
/// terms: below a micrometre for l ≤ 1.2·A (A² = r·ls), which covers every transition the design fits
/// (l ≤ ls, θ ≤ π/2).
fn clothoid(l: f64, r: f64, ls: f64) -> (f64, f64) {
    if l <= 0.0 || ls <= 0.0 {
        return (0.0, 0.0);
    }
    let a2 = r * ls;
    // θ = l²/(2A²); x = l·Σ (−1)^n θ^(2n)/((4n+1)(2n)!), y = l·Σ (−1)^n θ^(2n+1)/((4n+3)(2n+1)!).
    let th = l * l / (2.0 * a2);
    let (mut x, mut y) = (0.0, 0.0);
    let mut term = 1.0; // θ^m / m!
    for m in 0..14 {
        if m > 0 {
            term *= th / m as f64;
        }
        let sign = if (m / 2) % 2 == 0 { 1.0 } else { -1.0 };
        let v = sign * term / (2 * m + 1) as f64;
        if m % 2 == 0 {
            x += v;
        } else {
            y += v;
        }
    }
    (l * x, l * y)
}

/// Purpose: a point `(x, y)` of a curve's own frame (x along the start heading, y to the left when it
/// turns left) placed at `start` with heading `h`, turning `sg` (1 left, −1 right).
fn place(start: P2, h: f64, sg: f64, x: f64, y: f64) -> P2 {
    let d = P2::dir(h);
    start.add(d.mul(x)).add(d.left().mul(sg * y))
}

/// Purpose: the horizontal elements of a fitted track: straights between its curves, each curve as
/// clothoid, arc, clothoid (or one of them alone), computed exactly from the fitted values.
/// Output: the elements in order with chainages from 0.
pub fn horizontal(g: &TrackGeo) -> Vec<HElement> {
    let mut out: Vec<HElement> = Vec::new();
    let mut s = 0.0;
    let mut cur = g.verts.first().copied().unwrap_or_default();
    let push_line = |out: &mut Vec<HElement>, s: &mut f64, cur: &mut P2, to: P2| {
        let len = to.dist(*cur);
        if len < 1e-4 {
            *cur = to;
            return;
        }
        let h = to.sub(*cur).heading();
        out.push(HElement {
            kind: HKind::Line,
            start: *cur,
            end: to,
            h0: h,
            h1: h,
            length: len,
            s0: *s,
            left: false,
        });
        *s += len;
        *cur = to;
    };
    let mut curves: Vec<_> = g.curves.iter().collect();
    curves.sort_by(|a, b| a.s0.total_cmp(&b.s0));
    for c in curves {
        let (r, d) = (c.radius, c.deflection.abs());
        if r <= 0.0 || d < 1e-9 {
            continue;
        }
        let sg = c.deflection.signum();
        let left = sg > 0.0;
        let ls = c.transition.max(0.0);
        let th = (ls / (2.0 * r)).min(d / 2.0);
        let lc = (r * (d - 2.0 * th)).max(0.0);
        push_line(&mut out, &mut s, &mut cur, c.start);
        let h = c.heading;
        let mut at = c.start;
        if ls > 1e-6 {
            let (x, y) = clothoid(ls, r, ls);
            let sc = place(c.start, h, sg, x, y);
            out.push(HElement {
                kind: HKind::Clothoid {
                    r_start: None,
                    r_end: Some(r),
                },
                start: at,
                end: sc,
                h0: h,
                h1: h + sg * th,
                length: ls,
                s0: s,
                left,
            });
            s += ls;
            at = sc;
        }
        let ha = h + sg * th;
        if lc > 1e-6 {
            let centre = at.add(P2::dir(ha).left().mul(sg * r));
            let hb = ha + sg * lc / r;
            let cs = centre.sub(P2::dir(hb).left().mul(sg * r));
            out.push(HElement {
                kind: HKind::Arc { radius: r, centre },
                start: at,
                end: cs,
                h0: ha,
                h1: hb,
                length: lc,
                s0: s,
                left,
            });
            s += lc;
            at = cs;
        }
        if ls > 1e-6 {
            // The exit spiral mirrors the entry: its chord leaves the arc's end tangent at θ − φ,
            // where φ is the entry chord's angle to the start tangent.
            let hb = ha + sg * lc / r;
            let he = h + sg * d;
            let (x, y) = clothoid(ls, r, ls);
            let phi = y.atan2(x);
            let st_exact = at.add(P2::dir(hb + sg * (th - phi)).mul(x.hypot(y)));
            out.push(HElement {
                kind: HKind::Clothoid {
                    r_start: Some(r),
                    r_end: None,
                },
                start: at,
                end: st_exact,
                h0: hb,
                h1: he,
                length: ls,
                s0: s,
                left,
            });
            s += ls;
            at = st_exact;
        }
        cur = at;
    }
    if let Some(last) = g.verts.last() {
        push_line(&mut out, &mut s, &mut cur, *last);
    }
    out
}

/// Purpose: a vertical profile as PVIs: the rail top thinned to within `tol` m (Douglas and Peucker),
/// with a parabolic vertical curve of radius `rv` at each inner PVI, shortened where two would overlap.
pub fn vertical(p: &Profile, rv: f64, tol: f64) -> Vec<Pvi> {
    let n = p.s.len().min(p.rail.len());
    if n < 2 {
        return vec![];
    }
    let mut keep = vec![false; n];
    keep[0] = true;
    keep[n - 1] = true;
    let mut stack = vec![(0usize, n - 1)];
    while let Some((a, b)) = stack.pop() {
        let (sa, za, sb, zb) = (p.s[a], p.rail[a], p.s[b], p.rail[b]);
        let mut worst = None;
        let mut far = tol;
        for i in a + 1..b {
            let k = if sb - sa > 1e-9 {
                (p.s[i] - sa) / (sb - sa)
            } else {
                0.0
            };
            let d = (p.rail[i] - (za + (zb - za) * k)).abs();
            if d > far {
                far = d;
                worst = Some(i);
            }
        }
        if let Some(w) = worst {
            keep[w] = true;
            stack.push((a, w));
            stack.push((w, b));
        }
    }
    let pts: Vec<(f64, f64)> = (0..n)
        .filter(|i| keep[*i])
        .map(|i| (p.s[i], p.rail[i]))
        .collect();
    let grade = |i: usize| (pts[i + 1].1 - pts[i].1) / (pts[i + 1].0 - pts[i].0).max(1e-9);
    let mut out: Vec<Pvi> = pts
        .iter()
        .map(|(s, z)| Pvi {
            s: *s,
            z: *z,
            curve: 0.0,
        })
        .collect();
    for i in 1..pts.len() - 1 {
        let want = rv * (grade(i) - grade(i - 1)).abs();
        // Half of each neighbouring stretch at most, so curves never overlap.
        let room = (pts[i].0 - pts[i - 1].0).min(pts[i + 1].0 - pts[i].0);
        out[i].curve = want.min(room).max(0.0);
    }
    out
}

/// Purpose: everything of a design to exchange: each track's alignment and profile, each station
/// track as a straight, and the stations with their platforms.
pub fn collect(dz: &Design) -> Exchange {
    let mut alignments = Vec::new();
    let mut names = std::collections::BTreeSet::new();
    let mut unique = |base: String| {
        let mut name = base.clone();
        let mut k = 2;
        while !names.insert(name.clone()) {
            name = format!("{base} ({k})");
            k += 1;
        }
        name
    };
    for g in &dz.tracks {
        let Some(doc) = dz.doc_track(g.id) else {
            continue;
        };
        let p = dz.params_for(dz.track_mode(g.id));
        let base = if doc.name.trim().is_empty() {
            format!("Track {}", g.id)
        } else {
            doc.name.trim().to_string()
        };
        let horizontal = horizontal(g);
        if horizontal.is_empty() {
            continue;
        }
        let vertical = dz
            .heights
            .tracks
            .get(&g.id)
            .map(|pr| vertical(pr, p.vertical_radius_m, crate::terrain::PROFILE_SIMPLIFY_M))
            .unwrap_or_default();
        alignments.push(Alignment {
            name: unique(base),
            id: g.id,
            station_track: false,
            tracks: g.ntracks,
            spacing: if g.ntracks == 2 { g.spacing } else { 0.0 },
            horizontal,
            vertical,
        });
    }
    let mut stations = Vec::new();
    for st in &dz.stations {
        let Some(doc) = dz.network.stations.iter().find(|s| s.id == st.id) else {
            continue;
        };
        let name = if doc.name.trim().is_empty() {
            format!("Station {}", st.id)
        } else {
            doc.name.trim().to_string()
        };
        let rail = dz.heights.stations.get(&st.id).map(|h| h.rail_m);
        for i in 0..st.tracks.len() {
            // A straight station track is one line; a curved or tapered one is a chain of short lines.
            let pts = st.track_points(i);
            let mut horizontal = Vec::new();
            let mut len = 0.0;
            for w in pts.windows(2) {
                let (a, b) = (w[0], w[1]);
                let h = b.sub(a).heading();
                let l = a.dist(b);
                horizontal.push(HElement {
                    kind: HKind::Line,
                    start: a,
                    end: b,
                    h0: h,
                    h1: h,
                    length: l,
                    s0: len,
                    left: false,
                });
                len += l;
            }
            alignments.push(Alignment {
                name: unique(format!("{name} track {}", i + 1)),
                id: st.id,
                station_track: true,
                tracks: 1,
                spacing: 0.0,
                horizontal,
                vertical: rail
                    .map(|z| {
                        vec![
                            Pvi {
                                s: 0.0,
                                z,
                                curve: 0.0,
                            },
                            Pvi {
                                s: len,
                                z,
                                curve: 0.0,
                            },
                        ]
                    })
                    .unwrap_or_default(),
            });
        }
        stations.push(StationOut {
            id: st.id,
            name,
            centre: st.centre,
            heading: st.u.heading(),
            rail_m: rail,
            platforms: (0..st.platforms.len())
                .map(|j| {
                    // In the station's own frame: x along the heading, y to the left.
                    st.platform_ring(j)
                        .into_iter()
                        .map(|q| {
                            let d = q.sub(st.centre);
                            P2::new(d.dot(st.u), d.dot(st.v))
                        })
                        .collect()
                })
                .collect(),
            platform_height_m: dz.params_for(dz.station_mode(doc)).platform_height_mm / 1000.0,
        });
    }
    Exchange {
        alignments,
        stations,
        origin: dz.network.origin,
    }
}

/// Purpose: escape text for an XML attribute or element.
pub(crate) fn xml_escape(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            '\'' => o.push_str("&apos;"),
            c if (c as u32) < 0x20 && !matches!(c, '\t' | '\n' | '\r') => {}
            c => o.push(c),
        }
    }
    o
}

#[cfg(test)]
mod tests;
