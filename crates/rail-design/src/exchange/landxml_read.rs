//! LandXML 1.0 to 1.2 import of railway alignments (#291).
//!
//! Each `<Alignment>` becomes one track: its horizontal geometry (`<Line>`, `<Spiral>`, `<Curve>` in
//! `<CoordGeom>`) is read as straights joined by curves, and each curve (an arc with the spirals
//! beside it) becomes a curve point at the intersection of the straights, with the arc's radius and
//! the spirals' length (the mean of the two where they differ: a curve point has one length for both).
//! The first `<ProfAlign>` of its `<Profile>` becomes the track's fixed design heights: the PVIs with
//! the parabolic or circular vertical curves on them.
//!
//! The file's coordinates are in the grid its `<CoordinateSystem>` names by EPSG code
//! ([`super::grids::MapGrid`]); they are taken to WGS 84 and into the design's local metres, and the
//! grid lengths (radii, spiral lengths, stations) to true lengths by the grid's scale there. A
//! `<Feature name="MobSimLab">` (written by [`super::landxml`]) gives the number of tracks; its
//! station tracks are left out, as the stations are not imported.

use super::grids::MapGrid;
use crate::geom::P2;
use crate::model::{DesignProfile, DesignPvi};
use crate::proj::LocalTm;
use engine_msg::{msg, Msg};
use quick_xml::events::{BytesStart, Event};
use quick_xml::{Reader, XmlVersion};
use serde::Serialize;

/// The most alignments read from one file.
pub const MAX_ALIGNMENTS: usize = 2000;

/// An element of the file, with what the import reads of it.
#[derive(Debug, Default)]
struct Node {
    name: String,
    attrs: Vec<(String, String)>,
    text: String,
    children: Vec<Node>,
}

impl Node {
    fn attr(&self, k: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(a, _)| a.eq_ignore_ascii_case(k))
            .map(|(_, v)| v.as_str())
    }
    fn num(&self, k: &str) -> Option<f64> {
        self.attr(k)
            .and_then(|v| v.trim().parse::<f64>().ok())
            .filter(|v| v.is_finite())
    }
    fn child(&self, name: &str) -> Option<&Node> {
        self.children.iter().find(|c| c.name == name)
    }
    fn all<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Node> + 'a {
        self.children.iter().filter(move |c| c.name == name)
    }
    /// Every element of a name below this one.
    fn find<'a>(&'a self, name: &str, out: &mut Vec<&'a Node>) {
        for c in &self.children {
            if c.name == name {
                out.push(c);
            } else {
                c.find(name, out);
            }
        }
    }
    /// The numbers of the text ("northing easting [elevation]", "station elevation").
    fn numbers(&self) -> Vec<f64> {
        self.text
            .split_whitespace()
            .filter_map(|t| t.parse::<f64>().ok())
            .collect()
    }
}

fn local(e: &BytesStart) -> String {
    String::from_utf8_lossy(e.local_name().as_ref()).into_owned()
}

fn attrs(e: &BytesStart) -> Vec<(String, String)> {
    e.attributes()
        .flatten()
        .filter_map(|a| {
            let k = String::from_utf8_lossy(a.key.local_name().as_ref()).into_owned();
            a.normalized_value(XmlVersion::Implicit1_0)
                .ok()
                .map(|v| (k, v.into_owned()))
        })
        .collect()
}

fn parse(xml: &str) -> Result<Node, Msg> {
    let mut reader = Reader::from_str(xml);
    let mut stack: Vec<Node> = vec![Node::default()];
    loop {
        let ev = reader.read_event().map_err(|e| {
            msg!(
                "rail.landxml.unreadable",
                error = format!("{e} (byte {})", reader.buffer_position())
            )
        })?;
        match ev {
            Event::Start(e) => stack.push(Node {
                name: local(&e),
                attrs: attrs(&e),
                ..Node::default()
            }),
            Event::Empty(e) => {
                let n = Node {
                    name: local(&e),
                    attrs: attrs(&e),
                    ..Node::default()
                };
                if let Some(top) = stack.last_mut() {
                    top.children.push(n);
                }
            }
            Event::Text(t) => {
                if let (Some(top), Ok(s)) =
                    (stack.last_mut(), t.xml_content(XmlVersion::Implicit1_0))
                {
                    top.text.push_str(&s);
                    top.text.push(' ');
                }
            }
            Event::End(_) => {
                if stack.len() > 1 {
                    let n = stack.pop().unwrap_or_default();
                    if let Some(top) = stack.last_mut() {
                        top.children.push(n);
                    }
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }
    let root = stack.into_iter().next().unwrap_or_default();
    let mut found = Vec::new();
    root.find("LandXML", &mut found);
    if found.is_empty() && root.child("LandXML").is_none() {
        return Err(msg!("rail.landxml.not_landxml"));
    }
    Ok(root)
}

/// A curve point of an imported track, in the design's local metres.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ImportedPi {
    /// m east.
    pub x: f64,
    /// m north.
    pub y: f64,
    /// Radius of the curve's arc, true metres.
    pub radius_m: f64,
    /// Length of each spiral, true metres (0: none).
    pub transition_m: f64,
}

/// One alignment of the file, ready to be added as a track.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ImportedTrack {
    /// The alignment's name.
    pub name: String,
    /// Single or double track, where the file says (MobSimLab's own files).
    pub tracks: Option<u8>,
    /// Start, local metres.
    pub start: [f64; 2],
    /// End, local metres.
    pub end: [f64; 2],
    /// The curve points between.
    pub points: Vec<ImportedPi>,
    /// The vertical profile, where the file has one.
    pub design_profile: Option<DesignProfile>,
}

/// What a LandXML file gave.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Imported {
    /// The design's origin: the one given, or the middle of the file's alignments.
    pub origin: [f64; 2],
    /// The grid the file is in, "EPSG:25832".
    pub crs: String,
    /// The tracks.
    pub tracks: Vec<ImportedTrack>,
    /// Alignments left out: station tracks, and alignments without horizontal geometry.
    pub skipped: usize,
}

/// Metres per linear unit of the file.
fn unit_m(root: &Node) -> f64 {
    let mut units = Vec::new();
    root.find("Units", &mut units);
    let Some(u) = units.first() else { return 1.0 };
    let lin = u
        .children
        .iter()
        .find_map(|c| c.attr("linearUnit"))
        .unwrap_or("meter")
        .to_ascii_lowercase();
    match lin.as_str() {
        "foot" | "internationalfoot" => 0.3048,
        "ussurveyfoot" => 1200.0 / 3937.0,
        "millimeter" => 0.001,
        "centimeter" => 0.01,
        "kilometer" => 1000.0,
        _ => 1.0,
    }
}

/// The EPSG code the file names, from `epsgCode`, an EPSG name or the WKT's authority.
fn epsg_of(cs: &Node) -> Option<u32> {
    if let Some(c) = cs.num("epsgCode") {
        return Some(c as u32);
    }
    let digits = |s: &str| -> Option<u32> {
        let t: String = s.chars().take_while(|c| c.is_ascii_digit()).collect();
        t.parse().ok()
    };
    for key in ["name", "horizontalCoordinateSystemName", "desc"] {
        if let Some(v) = cs.attr(key) {
            let up = v.to_ascii_uppercase();
            if let Some(i) = up.find("EPSG:") {
                let rest = up[i + 5..].trim_start_matches(':');
                if let Some(c) = digits(rest) {
                    return Some(c);
                }
            }
        }
    }
    // The last AUTHORITY["EPSG","xxxx"] of the WKT is the CRS's own.
    let wkt = cs.attr("ogcWktCode")?;
    let up = wkt.to_ascii_uppercase();
    let i = up.rfind("AUTHORITY[\"EPSG\",\"")?;
    digits(&up[i + 18..])
}

/// One horizontal element in grid metres.
#[derive(Debug, Clone)]
enum El {
    Line {
        a: P2,
        b: P2,
    },
    Arc {
        a: P2,
        b: P2,
        /// Tangent at the start and at the end.
        ta: P2,
        tb: P2,
        radius: f64,
    },
    Spiral {
        a: P2,
        b: P2,
        ta: P2,
        tb: P2,
        length: f64,
        /// Radius at the start and at the end (infinite: straight).
        r_start: f64,
        r_end: f64,
    },
}

impl El {
    fn start(&self) -> P2 {
        match self {
            El::Line { a, .. } | El::Arc { a, .. } | El::Spiral { a, .. } => *a,
        }
    }
    fn end(&self) -> P2 {
        match self {
            El::Line { b, .. } | El::Arc { b, .. } | El::Spiral { b, .. } => *b,
        }
    }
    fn tan_start(&self) -> P2 {
        match self {
            El::Line { a, b } => b.sub(*a).unit(),
            El::Arc { ta, .. } | El::Spiral { ta, .. } => *ta,
        }
    }
    fn tan_end(&self) -> P2 {
        match self {
            El::Line { a, b } => b.sub(*a).unit(),
            El::Arc { tb, .. } | El::Spiral { tb, .. } => *tb,
        }
    }
}

/// "northing easting" of a point element, as (easting, northing) metres.
fn pt(n: Option<&Node>, u: f64) -> Option<P2> {
    let v = n?.numbers();
    (v.len() >= 2).then(|| P2::new(v[1] * u, v[0] * u))
}

/// Radius of a spiral end: "INF" and 0 are straight.
fn spiral_radius(n: &Node, k: &str, u: f64) -> f64 {
    match n.attr(k).map(str::trim) {
        Some(v) if v.eq_ignore_ascii_case("inf") => f64::INFINITY,
        Some(v) => v
            .parse::<f64>()
            .ok()
            .filter(|r| r.is_finite() && *r > 0.0)
            .map_or(f64::INFINITY, |r| r * u),
        None => f64::INFINITY,
    }
}

fn elements(cg: &Node, u: f64) -> Vec<El> {
    let mut out = Vec::new();
    for e in &cg.children {
        let (a, b) = (pt(e.child("Start"), u), pt(e.child("End"), u));
        let (Some(a), Some(b)) = (a, b) else { continue };
        match e.name.as_str() {
            "Line" => out.push(El::Line { a, b }),
            "Curve" => {
                let Some(c) = pt(e.child("Center"), u) else {
                    continue;
                };
                let ccw = !e.attr("rot").is_some_and(|r| r.eq_ignore_ascii_case("cw"));
                let left = |v: P2| P2::new(-v.y, v.x);
                let ra = a.sub(c);
                let rb = b.sub(c);
                let (ta, tb) = if ccw {
                    (left(ra).unit(), left(rb).unit())
                } else {
                    (left(ra).unit().mul(-1.0), left(rb).unit().mul(-1.0))
                };
                let radius = e.num("radius").map_or(ra.len(), |r| r * u);
                out.push(El::Arc {
                    a,
                    b,
                    ta,
                    tb,
                    radius,
                });
            }
            "Spiral" => {
                let length = e.num("length").map_or(a.dist(b), |l| l * u);
                let (r_start, r_end) = (
                    spiral_radius(e, "radiusStart", u),
                    spiral_radius(e, "radiusEnd", u),
                );
                // The spiral's PI is where its end tangents meet.
                let (ta, tb) = match pt(e.child("PI"), u) {
                    Some(p) if p.dist(a) > 1e-6 && b.dist(p) > 1e-6 => {
                        (p.sub(a).unit(), b.sub(p).unit())
                    }
                    // Without its PI: a clothoid's chord is a third of its turn off the tangent at its
                    // straight end and two thirds off the one at its curved end.
                    _ => {
                        let chord = b.sub(a).unit();
                        let left = !e.attr("rot").is_some_and(|r| r.eq_ignore_ascii_case("cw"));
                        let sg = if left { 1.0 } else { -1.0 };
                        let r = r_start.min(r_end);
                        let th = if r.is_finite() {
                            length / (2.0 * r)
                        } else {
                            0.0
                        };
                        let turn = |v: P2, d: f64| {
                            P2::new(v.x * d.cos() - v.y * d.sin(), v.x * d.sin() + v.y * d.cos())
                        };
                        if r_start.is_infinite() {
                            (
                                turn(chord, -sg * th / 3.0),
                                turn(chord, sg * 2.0 * th / 3.0),
                            )
                        } else if r_end.is_infinite() {
                            (
                                turn(chord, -sg * 2.0 * th / 3.0),
                                turn(chord, sg * th / 3.0),
                            )
                        } else {
                            (chord, chord)
                        }
                    }
                };
                out.push(El::Spiral {
                    a,
                    b,
                    ta,
                    tb,
                    length,
                    r_start,
                    r_end,
                });
            }
            _ => {}
        }
    }
    out
}

/// Where two lines meet: `a + s·da` and `b + t·db`; None when they are parallel.
fn meet(a: P2, da: P2, b: P2, db: P2) -> Option<P2> {
    let den = da.cross(db);
    if den.abs() < 1e-9 {
        return None;
    }
    let s = b.sub(a).cross(db) / den;
    Some(a.add(da.mul(s)))
}

/// A curve of the alignment in grid metres: its PI, arc radius and spiral length.
struct GridCurve {
    pi: P2,
    radius: f64,
    transition: f64,
}

/// Purpose: the curves of an alignment: runs of arcs and spirals between straights (or between the
/// alignment's ends), each with the intersection of the tangents it starts and ends on.
fn curves(els: &[El]) -> Vec<GridCurve> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < els.len() {
        if matches!(els[i], El::Line { .. }) {
            i += 1;
            continue;
        }
        let j0 = i;
        while i < els.len() && !matches!(els[i], El::Line { .. }) {
            i += 1;
        }
        let run = &els[j0..i];
        // A run of spirals and arcs may hold several curves where it passes through a straight
        // (infinite radius) between two spirals: split there.
        let mut parts: Vec<&[El]> = Vec::new();
        let mut k0 = 0;
        for k in 1..run.len() {
            let (prev, cur) = (&run[k - 1], &run[k]);
            let straight_between = matches!(
                (prev, cur),
                (El::Spiral { r_end, .. }, El::Spiral { r_start, .. })
                    if r_end.is_infinite() && r_start.is_infinite()
            );
            if straight_between {
                parts.push(&run[k0..k]);
                k0 = k;
            }
        }
        parts.push(&run[k0..]);
        for part in parts {
            let (first, last) = (&part[0], &part[part.len() - 1]);
            let (ta, tb) = (first.tan_start(), last.tan_end());
            if ta.cross(tb).abs() < 1e-7 && ta.dot(tb) > 0.0 {
                continue;
            }
            let Some(pi) = meet(first.start(), ta, last.end(), tb) else {
                continue;
            };
            let arcs: Vec<f64> = part
                .iter()
                .filter_map(|e| match e {
                    El::Arc { radius, .. } => Some(*radius),
                    _ => None,
                })
                .collect();
            let spirals: Vec<(f64, f64)> = part
                .iter()
                .filter_map(|e| match e {
                    El::Spiral {
                        length,
                        r_start,
                        r_end,
                        ..
                    } => Some((*length, r_start.min(*r_end))),
                    _ => None,
                })
                .collect();
            let radius = arcs
                .iter()
                .copied()
                .fold(f64::INFINITY, f64::min)
                .min(spirals.iter().map(|s| s.1).fold(f64::INFINITY, f64::min));
            if !radius.is_finite() {
                continue;
            }
            let transition = if spirals.is_empty() {
                0.0
            } else {
                spirals.iter().map(|s| s.0).sum::<f64>() / spirals.len() as f64
            };
            out.push(GridCurve {
                pi,
                radius,
                transition,
            });
        }
    }
    out
}

/// The vertical profile: PVIs with the length of their vertical curves, stations from the start.
fn profile(al: &Node, u: f64, sta0: f64) -> Option<Vec<(f64, f64, f64)>> {
    let pa = al.child("Profile")?.child("ProfAlign")?;
    let mut out = Vec::new();
    for e in &pa.children {
        let v = e.numbers();
        if v.len() < 2 {
            continue;
        }
        let (s, z) = (v[0] * u - sta0, v[1] * u);
        match e.name.as_str() {
            "PVI" => out.push((s, z, 0.0)),
            "ParaCurve" => out.push((s, z, e.num("length").unwrap_or(0.0) * u)),
            "CircCurve" => {
                // Its length where given, else worked out with the grades around it below.
                let l = e.num("length").map(|l| l * u);
                let r = e.num("radius").map(|r| r * u);
                out.push((s, z, l.unwrap_or(-r.unwrap_or(0.0))));
            }
            _ => {}
        }
    }
    out.sort_by(|a, b| a.0.total_cmp(&b.0));
    // A circular curve given by its radius: the length is the radius times the change of grade.
    for i in 0..out.len() {
        if out[i].2 < 0.0 {
            let r = -out[i].2;
            out[i].2 = if i > 0 && i + 1 < out.len() {
                let g1 = (out[i].1 - out[i - 1].1) / (out[i].0 - out[i - 1].0).max(1e-9);
                let g2 = (out[i + 1].1 - out[i].1) / (out[i + 1].0 - out[i].0).max(1e-9);
                r * (g2 - g1).abs()
            } else {
                0.0
            };
        }
    }
    (out.len() >= 2).then_some(out)
}

/// Purpose: read the alignments of a LandXML file as tracks of a design.
/// Inputs: the file's text; the design's origin `[lon, lat]`, or None to put it in the middle of the
/// file's alignments (an empty drawing).
/// Output: the tracks in the design's local metres, or why the file cannot be read: not LandXML, no
/// alignments, no coordinate system or one that is not supported.
pub fn read(xml: &str, origin: Option<[f64; 2]>) -> Result<Imported, Msg> {
    let root = parse(xml)?;
    let mut cs = Vec::new();
    root.find("CoordinateSystem", &mut cs);
    let Some(cs) = cs.first() else {
        return Err(msg!("rail.landxml.no_crs"));
    };
    let Some(code) = epsg_of(cs) else {
        let name = cs
            .attr("name")
            .or_else(|| cs.attr("horizontalCoordinateSystemName"))
            .unwrap_or("?");
        return Err(msg!("rail.landxml.crs_unknown", name = name.to_string()));
    };
    let Some(grid) = MapGrid::from_epsg(code) else {
        return Err(msg!(
            "rail.landxml.crs_unsupported",
            code = format!("EPSG:{code}")
        ));
    };
    let u = unit_m(&root);
    let mut als = Vec::new();
    root.find("Alignment", &mut als);
    if als.is_empty() {
        return Err(msg!("rail.landxml.no_alignments"));
    }
    if als.len() > MAX_ALIGNMENTS {
        return Err(msg!(
            "rail.landxml.too_many",
            count = als.len().to_string(),
            max = MAX_ALIGNMENTS.to_string()
        ));
    }
    // The design's origin: the one given, or the middle of every alignment's ends.
    let origin = match origin {
        Some(o) => o,
        None => {
            let ends: Vec<P2> = als
                .iter()
                .filter_map(|a| a.child("CoordGeom"))
                .flat_map(|cg| {
                    let els = elements(cg, u);
                    [els.first().map(El::start), els.last().map(El::end)]
                })
                .flatten()
                .collect();
            if ends.is_empty() {
                return Err(msg!("rail.landxml.no_alignments"));
            }
            let (lo, hi) = ends.iter().fold(
                (
                    P2::new(f64::INFINITY, f64::INFINITY),
                    P2::new(f64::NEG_INFINITY, f64::NEG_INFINITY),
                ),
                |(lo, hi), p| {
                    (
                        P2::new(lo.x.min(p.x), lo.y.min(p.y)),
                        P2::new(hi.x.max(p.x), hi.y.max(p.y)),
                    )
                },
            );
            grid.to_lonlat((lo.x + hi.x) / 2.0, (lo.y + hi.y) / 2.0)
        }
    };
    let tm = LocalTm::new(origin[0], origin[1]);
    let to_local = |p: P2| {
        let [lon, lat] = grid.to_lonlat(p.x, p.y);
        tm.to_xy(lon, lat)
    };
    let mut tracks = Vec::new();
    let mut skipped = 0;
    for al in als {
        // MobSimLab's own properties.
        let mut feats = Vec::new();
        al.find("Feature", &mut feats);
        let prop = |name: &str| {
            feats
                .iter()
                .filter(|f| f.attr("name") == Some("MobSimLab"))
                .flat_map(|f| f.all("Property"))
                .find(|p| p.attr("label") == Some(name))
                .and_then(|p| p.attr("value"))
        };
        if prop("stationTrack") == Some("true") {
            skipped += 1;
            continue;
        }
        let Some(cg) = al.child("CoordGeom") else {
            skipped += 1;
            continue;
        };
        let els = elements(cg, u);
        if els.is_empty() {
            skipped += 1;
            continue;
        }
        let (a, b) = (els[0].start(), els[els.len() - 1].end());
        // The grid's scale at the alignment's middle: grid metres per true metre.
        let mid = a.add(b).mul(0.5);
        let k = {
            let (p, q) = (to_local(mid), to_local(mid.add(P2::new(100.0, 0.0))));
            100.0 / p.dist(q).max(1e-9)
        };
        let points = curves(&els)
            .into_iter()
            .map(|c| {
                let p = to_local(c.pi);
                ImportedPi {
                    x: p.x,
                    y: p.y,
                    radius_m: c.radius / k,
                    transition_m: c.transition / k,
                }
            })
            .collect();
        let sta0 = al.num("staStart").unwrap_or(0.0) * u;
        let length = al.num("length").map_or_else(
            || {
                els.iter()
                    .map(|e| match e {
                        El::Spiral { length, .. } => *length,
                        El::Arc {
                            a,
                            b,
                            ta,
                            tb,
                            radius,
                        } => {
                            let d = ta.cross(*tb).atan2(ta.dot(*tb)).abs();
                            if d > 1e-9 {
                                radius * d
                            } else {
                                a.dist(*b)
                            }
                        }
                        El::Line { a, b } => a.dist(*b),
                    })
                    .sum()
            },
            |l| l * u,
        );
        let design_profile = profile(al, u, sta0).map(|pv| DesignProfile {
            length_m: length / k,
            pvis: pv
                .into_iter()
                .map(|(s, z, l)| DesignPvi {
                    s_m: s / k,
                    z_m: z,
                    curve_m: l / k,
                })
                .collect(),
        });
        let (sa, sb) = (to_local(a), to_local(b));
        tracks.push(ImportedTrack {
            name: al.attr("name").unwrap_or("").chars().take(120).collect(),
            tracks: prop("tracks")
                .and_then(|v| v.parse::<u8>().ok())
                .filter(|n| (1..=2).contains(n)),
            start: [sa.x, sa.y],
            end: [sb.x, sb.y],
            points,
            design_profile,
        });
    }
    if tracks.is_empty() {
        return Err(msg!("rail.landxml.no_alignments"));
    }
    Ok(Imported {
        origin,
        crs: format!("EPSG:{code}"),
        tracks,
        skipped,
    })
}
