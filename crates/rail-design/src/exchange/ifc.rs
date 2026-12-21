//! IFC 4.3 export of the railway (#291): IFC4X3_ADD2 (ISO 16739-1:2024) as STEP physical file
//! (ISO 10303-21).
//!
//! - Georeferencing: the model is in the design's local metres; an `IfcMapConversion` from its
//!   context to an `IfcProjectedCRS` (the UTM zone of [`super::crs::Grid`]) gives the origin's grid
//!   easting and northing, the rotation of the local axes in the grid and the scale. The site carries
//!   the origin's latitude and longitude. Heights are metres above the geoid where the terrain gave
//!   them, else 0 at street level.
//! - Spatial structure: project, site, one `IfcRailway`; each drawn track an `IfcRailwayPart` of type
//!   TRACK, each station an `IfcRailwayPart` (STATION) holding its station tracks (TRACK) and its
//!   platforms (`IfcBuildingElementProxy` PLATFORM, a box of the platform's size and height).
//! - Alignments: one `IfcAlignment` per drawn track and station track, aggregated by the project,
//!   referenced in the railway and positioning its track part (`IfcRelPositions`). Each nests an
//!   `IfcAlignmentHorizontal` with LINE, CLOTHOID and CIRCULARARC segments and, where there are
//!   heights, an `IfcAlignmentVertical` with CONSTANTGRADIENT and PARABOLICARC segments, each layout
//!   ending in a segment of zero length. The alignment's geometry is the horizontal layout as an
//!   `IfcCompositeCurve` of `IfcCurveSegment`s on `IfcLine`, `IfcCircle` and `IfcClothoid` (the
//!   standard's mapping of the layout to geometry).

use super::crs::Grid;
use super::{Alignment, Exchange, HElement, HKind, StationOut};
use crate::geom::P2;
use std::fmt::Write as _;

/// The schema identifier written in the header.
pub const SCHEMA: &str = "IFC4X3_ADD2";

/// Purpose: a real in STEP syntax: always with a decimal point, no needless digits.
fn r(v: f64) -> String {
    rd(v, 6)
}

/// Purpose: [`r`] with `d` decimals.
fn rd(v: f64, d: usize) -> String {
    if !v.is_finite() {
        return "0.".into();
    }
    let s = format!("{v:.d$}");
    let s = s.trim_end_matches('0');
    let s = if s == "-0." { "0." } else { s };
    s.to_string()
}

/// Purpose: a string in STEP syntax: quotes doubled, backslashes doubled, characters beyond ASCII as
/// `\X2\` hex (UTF-16) runs.
fn st(s: &str) -> String {
    let mut o = String::from("'");
    let mut wide: Vec<u16> = Vec::new();
    let flush = |o: &mut String, wide: &mut Vec<u16>| {
        if !wide.is_empty() {
            o.push_str("\\X2\\");
            for u in wide.iter() {
                let _ = write!(o, "{u:04X}");
            }
            o.push_str("\\X0\\");
            wide.clear();
        }
    };
    for c in s.chars() {
        if (' '..='~').contains(&c) {
            flush(&mut o, &mut wide);
            match c {
                '\'' => o.push_str("''"),
                '\\' => o.push_str("\\\\"),
                c => o.push(c),
            }
        } else if !c.is_control() {
            let mut b = [0u16; 2];
            wide.extend_from_slice(c.encode_utf16(&mut b));
        }
    }
    flush(&mut o, &mut wide);
    o.push('\'');
    o
}

const B64: &[u8; 64] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/// Purpose: a stable IFC GlobalId (22 characters of IFC's base 64) from a text key, so exporting the
/// same design again gives the same ids.
pub fn guid(key: &str) -> String {
    let fnv = |seed: u64| {
        let mut h = seed;
        for b in key.bytes() {
            h ^= b as u64;
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
        h
    };
    let v = ((fnv(0xcbf2_9ce4_8422_2325) as u128) << 64) | fnv(0x8422_2325_cbf2_9ce4) as u128;
    let mut o = String::with_capacity(22);
    o.push(B64[(v >> 126) as usize] as char);
    for i in (0..21).rev() {
        o.push(B64[((v >> (6 * i)) & 63) as usize] as char);
    }
    o
}

/// Purpose: an angle in degrees as IFC's compound measure (degrees, minutes, seconds, millionths),
/// every part with the angle's sign.
fn compound(deg: f64) -> String {
    let sg = if deg < 0.0 { -1 } else { 1 };
    let mut micro = (deg.abs() * 3600.0 * 1e6).round() as i64;
    let d = micro / 3_600_000_000;
    micro -= d * 3_600_000_000;
    let m = micro / 60_000_000;
    micro -= m * 60_000_000;
    let s = micro / 1_000_000;
    micro -= s * 1_000_000;
    format!("({},{},{},{})", sg * d, sg * m, sg * s, sg * micro)
}

/// Writes numbered entity instances.
struct W {
    out: String,
    next: u32,
}

impl W {
    fn add(&mut self, e: impl AsRef<str>) -> u32 {
        let id = self.next;
        self.next += 1;
        let _ = writeln!(self.out, "#{id}={};", e.as_ref());
        id
    }
    fn pt2(&mut self, p: P2) -> u32 {
        self.add(format!("IFCCARTESIANPOINT(({},{}))", r(p.x), r(p.y)))
    }
    fn dir2(&mut self, h: f64) -> u32 {
        self.add(format!("IFCDIRECTION(({},{}))", r(h.cos()), r(h.sin())))
    }
    fn place2(&mut self, p: P2, h: f64) -> u32 {
        let (a, b) = (self.pt2(p), self.dir2(h));
        self.add(format!("IFCAXIS2PLACEMENT2D(#{a},#{b})"))
    }
    fn place3(&mut self, p: P2, z: f64, h: f64) -> u32 {
        let a = self.add(format!(
            "IFCCARTESIANPOINT(({},{},{}))",
            r(p.x),
            r(p.y),
            r(z)
        ));
        if h.abs() < 1e-12 {
            return self.add(format!("IFCAXIS2PLACEMENT3D(#{a},$,$)"));
        }
        let zx = self.add("IFCDIRECTION((0.,0.,1.))");
        let x = self.add(format!("IFCDIRECTION(({},{},0.))", r(h.cos()), r(h.sin())));
        self.add(format!("IFCAXIS2PLACEMENT3D(#{a},#{zx},#{x})"))
    }
    fn local(&mut self, rel: Option<u32>, p: P2, z: f64, h: f64) -> u32 {
        let a = self.place3(p, z, h);
        let rel = rel.map_or("$".to_string(), |r| format!("#{r}"));
        self.add(format!("IFCLOCALPLACEMENT({rel},#{a})"))
    }
}

fn refs(ids: &[u32]) -> String {
    let v: Vec<String> = ids.iter().map(|i| format!("#{i}")).collect();
    format!("({})", v.join(","))
}

/// Signed radius as IFC's alignment segments give it: positive turning left, 0 for a straight.
fn signed(r: Option<f64>, left: bool) -> f64 {
    r.map_or(0.0, |r| if left { r } else { -r })
}

fn radii(e: &HElement) -> (f64, f64) {
    match e.kind {
        HKind::Line => (0.0, 0.0),
        HKind::Arc { radius, .. } => (signed(Some(radius), e.left), signed(Some(radius), e.left)),
        HKind::Clothoid { r_start, r_end } => (signed(r_start, e.left), signed(r_end, e.left)),
    }
}

/// Purpose: the geometry of one horizontal element as an `IfcCurveSegment` (the standard's mapping:
/// the parent curve's point at SegmentStart is placed at the segment's start, along its heading).
fn curve_segment(w: &mut W, e: &HElement, transition: &str) -> u32 {
    let place = w.place2(e.start, e.h0);
    let (rs, re) = radii(e);
    let (parent, start, length) = match e.kind {
        HKind::Line => {
            let p = w.pt2(P2::new(0.0, 0.0));
            let d = w.dir2(0.0);
            let v = w.add(format!("IFCVECTOR(#{d},1.)"));
            (w.add(format!("IFCLINE(#{p},#{v})")), 0.0, e.length)
        }
        HKind::Arc { radius, .. } => {
            let pos = w.place2(P2::new(0.0, 0.0), 0.0);
            let c = w.add(format!("IFCCIRCLE(#{pos},{})", r(radius)));
            (c, 0.0, if e.left { e.length } else { -e.length })
        }
        HKind::Clothoid { .. } => {
            let inv = |v: f64| if v == 0.0 { 0.0 } else { e.length / v };
            let f = inv(re) - inv(rs);
            let a = e.length / f.abs().sqrt() * f.signum();
            let pos = w.place2(P2::new(0.0, 0.0), 0.0);
            let c = w.add(format!("IFCCLOTHOID(#{pos},{})", r(a)));
            // From straight to curve the parent starts at its inflection; from curve to straight it
            // ends there.
            let start = if re == 0.0 { -e.length } else { 0.0 };
            (c, start, e.length)
        }
    };
    w.add(format!(
        "IFCCURVESEGMENT(.{transition}.,#{place},IFCLENGTHMEASURE({}),IFCLENGTHMEASURE({}),#{parent})",
        r(start),
        r(length)
    ))
}

/// Ids every product needs.
struct Ctx {
    owner: String,
    axis_ctx: u32,
    body_ctx: u32,
    project: u32,
}

fn alignment(w: &mut W, c: &Ctx, a: &Alignment, key: &str, rel_placement: u32) -> u32 {
    let o = &c.owner;
    let n = a.horizontal.len();
    // Horizontal layout.
    let mut hsegs = Vec::new();
    for (i, e) in a.horizontal.iter().enumerate() {
        let (rs, re) = radii(e);
        let kind = match e.kind {
            HKind::Line => "LINE",
            HKind::Arc { .. } => "CIRCULARARC",
            HKind::Clothoid { .. } => "CLOTHOID",
        };
        let p = w.pt2(e.start);
        let d = w.add(format!(
            "IFCALIGNMENTHORIZONTALSEGMENT($,$,#{p},{},{},{},{},$,.{kind}.)",
            r(e.h0),
            r(rs),
            r(re),
            r(e.length)
        ));
        let seg_place = w.local(Some(rel_placement), P2::new(0.0, 0.0), 0.0, 0.0);
        hsegs.push(w.add(format!(
            "IFCALIGNMENTSEGMENT({},{o},$,$,$,#{seg_place},$,#{d})",
            st(&guid(&format!("{key}/h/{i}")))
        )));
    }
    // The layout ends in a segment of zero length at its end point.
    let last = a.horizontal[n - 1];
    let p = w.pt2(last.end);
    let d = w.add(format!(
        "IFCALIGNMENTHORIZONTALSEGMENT($,$,#{p},{},0.,0.,0.,$,.LINE.)",
        r(last.h1)
    ));
    let seg_place = w.local(Some(rel_placement), P2::new(0.0, 0.0), 0.0, 0.0);
    hsegs.push(w.add(format!(
        "IFCALIGNMENTSEGMENT({},{o},$,$,$,#{seg_place},$,#{d})",
        st(&guid(&format!("{key}/h/end")))
    )));
    let hplace = w.local(Some(rel_placement), P2::new(0.0, 0.0), 0.0, 0.0);
    let horizontal = w.add(format!(
        "IFCALIGNMENTHORIZONTAL({},{o},$,$,$,#{hplace},$)",
        st(&guid(&format!("{key}/h")))
    ));
    w.add(format!(
        "IFCRELNESTS({},{o},$,$,#{horizontal},{})",
        st(&guid(&format!("{key}/h/nests"))),
        refs(&hsegs)
    ));
    let mut layouts = vec![horizontal];

    // Vertical layout: grades between PVIs, a parabola centred on each PVI with a curve.
    if a.vertical.len() >= 2 {
        let v = &a.vertical;
        let grade = |i: usize| (v[i + 1].z - v[i].z) / (v[i + 1].s - v[i].s).max(1e-9);
        // (start, length, start height, start grade, end grade, parabola)
        let mut parts: Vec<(f64, f64, f64, f64, f64, bool)> = Vec::new();
        let mut at = v[0].s;
        let mut z = v[0].z;
        for i in 0..v.len() - 1 {
            let g = grade(i);
            let end = if i + 1 < v.len() - 1 {
                v[i + 1].s - v[i + 1].curve / 2.0
            } else {
                v[i + 1].s
            };
            if end - at > 1e-6 {
                parts.push((at, end - at, z, g, g, false));
                z += g * (end - at);
                at = end;
            }
            if i + 1 < v.len() - 1 && v[i + 1].curve > 1e-6 {
                let (g1, l) = (grade(i + 1), v[i + 1].curve);
                parts.push((at, l, z, g, g1, true));
                z += (g + g1) / 2.0 * l;
                at += l;
            }
        }
        let mut vsegs = Vec::new();
        for (i, (s0, l, z0, g0, g1, para)) in parts.iter().enumerate() {
            let d = if *para {
                let rad = if (g1 - g0).abs() > 1e-12 {
                    l / (g1 - g0)
                } else {
                    0.0
                };
                w.add(format!(
                    "IFCALIGNMENTVERTICALSEGMENT($,$,{},{},{},{},{},{},.PARABOLICARC.)",
                    r(*s0),
                    r(*l),
                    r(*z0),
                    r(*g0),
                    r(*g1),
                    r(rad)
                ))
            } else {
                w.add(format!(
                    "IFCALIGNMENTVERTICALSEGMENT($,$,{},{},{},{},{},$,.CONSTANTGRADIENT.)",
                    r(*s0),
                    r(*l),
                    r(*z0),
                    r(*g0),
                    r(*g1)
                ))
            };
            let seg_place = w.local(Some(rel_placement), P2::new(0.0, 0.0), 0.0, 0.0);
            vsegs.push(w.add(format!(
                "IFCALIGNMENTSEGMENT({},{o},$,$,$,#{seg_place},$,#{d})",
                st(&guid(&format!("{key}/v/{i}")))
            )));
        }
        let g_end = grade(v.len() - 2);
        let d = w.add(format!(
            "IFCALIGNMENTVERTICALSEGMENT($,$,{},0.,{},{},{},$,.CONSTANTGRADIENT.)",
            r(at),
            r(z),
            r(g_end),
            r(g_end)
        ));
        let seg_place = w.local(Some(rel_placement), P2::new(0.0, 0.0), 0.0, 0.0);
        vsegs.push(w.add(format!(
            "IFCALIGNMENTSEGMENT({},{o},$,$,$,#{seg_place},$,#{d})",
            st(&guid(&format!("{key}/v/end")))
        )));
        let vplace = w.local(Some(rel_placement), P2::new(0.0, 0.0), 0.0, 0.0);
        let vertical = w.add(format!(
            "IFCALIGNMENTVERTICAL({},{o},$,$,$,#{vplace},$)",
            st(&guid(&format!("{key}/v")))
        ));
        w.add(format!(
            "IFCRELNESTS({},{o},$,$,#{vertical},{})",
            st(&guid(&format!("{key}/v/nests"))),
            refs(&vsegs)
        ));
        layouts.push(vertical);
    }

    // Geometry: the horizontal layout as a composite curve.
    let mut csegs = Vec::new();
    for (i, e) in a.horizontal.iter().enumerate() {
        let next = a.horizontal.get(i + 1);
        let transition = match next {
            Some(nx) => {
                let k = |r: f64| if r == 0.0 { 0.0 } else { 1.0 / r };
                if (k(radii(e).1) - k(radii(nx).0)).abs() < 1e-6 {
                    "CONTSAMEGRADIENTSAMECURVATURE"
                } else {
                    "CONTSAMEGRADIENT"
                }
            }
            None => "CONTSAMEGRADIENT",
        };
        csegs.push(curve_segment(w, e, transition));
    }
    let zero = HElement {
        kind: HKind::Line,
        start: last.end,
        end: last.end,
        h0: last.h1,
        h1: last.h1,
        length: 0.0,
        s0: last.s0 + last.length,
        left: false,
    };
    csegs.push(curve_segment(w, &zero, "DISCONTINUOUS"));
    let curve = w.add(format!("IFCCOMPOSITECURVE({},.F.)", refs(&csegs)));
    let rep = w.add(format!(
        "IFCSHAPEREPRESENTATION(#{},'Axis','Curve2D',(#{curve}))",
        c.axis_ctx
    ));
    let shape = w.add(format!("IFCPRODUCTDEFINITIONSHAPE($,$,(#{rep}))"));
    let place = w.local(Some(rel_placement), P2::new(0.0, 0.0), 0.0, 0.0);
    let desc = if a.station_track {
        "station track".to_string()
    } else if a.tracks == 2 {
        "double track (centre line)".to_string()
    } else {
        "single track".to_string()
    };
    let al = w.add(format!(
        "IFCALIGNMENT({},{o},{},{},$,#{place},#{shape},.NOTDEFINED.)",
        st(&guid(key)),
        st(&a.name),
        st(&desc)
    ));
    w.add(format!(
        "IFCRELNESTS({},{o},$,$,#{al},{})",
        st(&guid(&format!("{key}/nests"))),
        refs(&layouts)
    ));
    // What IFC has no attribute for.
    let mut props = vec![w.add(format!(
        "IFCPROPERTYSINGLEVALUE('Tracks',$,IFCINTEGER({}),$)",
        a.tracks
    ))];
    if a.spacing > 0.0 {
        props.push(w.add(format!(
            "IFCPROPERTYSINGLEVALUE('TrackCentreDistance',$,IFCLENGTHMEASURE({}),$)",
            r(a.spacing)
        )));
    }
    let pset = w.add(format!(
        "IFCPROPERTYSET({},{o},'MobSimLab_Track',$,{})",
        st(&guid(&format!("{key}/pset"))),
        refs(&props)
    ));
    w.add(format!(
        "IFCRELDEFINESBYPROPERTIES({},{o},$,$,(#{al}),#{pset})",
        st(&guid(&format!("{key}/pset/rel")))
    ));
    let _ = c.project;
    al
}

fn station(w: &mut W, c: &Ctx, s: &StationOut, railway_place: u32) -> (u32, u32, Vec<u32>) {
    let o = &c.owner;
    let key = format!("station/{}", s.id);
    let z = s.rail_m.unwrap_or(0.0);
    let place = w.local(Some(railway_place), s.centre, z, s.heading);
    let part = w.add(format!(
        "IFCRAILWAYPART({},{o},{},$,'STATION',#{place},$,$,.ELEMENT.,.REGION.,.USERDEFINED.)",
        st(&guid(&key)),
        st(&s.name)
    ));
    let mut platforms = Vec::new();
    for (i, ring) in s.platforms.iter().enumerate() {
        // The outline follows a curved or tapered platform; a closed polyline repeats its first point.
        let mut ids: Vec<String> = ring
            .iter()
            .map(|q| {
                format!(
                    "#{}",
                    w.add(format!("IFCCARTESIANPOINT(({},{}))", r(q.x), r(q.y)))
                )
            })
            .collect();
        if let Some(first) = ids.first().cloned() {
            ids.push(first);
        }
        let poly = w.add(format!("IFCPOLYLINE(({}))", ids.join(",")));
        let prof = w.add(format!("IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#{poly})"));
        let pos = w.place3(P2::new(0.0, 0.0), 0.0, 0.0);
        let up = w.add("IFCDIRECTION((0.,0.,1.))");
        let solid = w.add(format!(
            "IFCEXTRUDEDAREASOLID(#{prof},#{pos},#{up},{})",
            r(s.platform_height_m.max(0.05))
        ));
        let rep = w.add(format!(
            "IFCSHAPEREPRESENTATION(#{},'Body','SweptSolid',(#{solid}))",
            c.body_ctx
        ));
        let shape = w.add(format!("IFCPRODUCTDEFINITIONSHAPE($,$,(#{rep}))"));
        let pp = w.local(Some(place), P2::new(0.0, 0.0), 0.0, 0.0);
        platforms.push(w.add(format!(
            "IFCBUILDINGELEMENTPROXY({},{o},{},$,'PLATFORM',#{pp},#{shape},$,.USERDEFINED.)",
            st(&guid(&format!("{key}/platform/{i}"))),
            st(&format!("{} platform {}", s.name, i + 1))
        )));
    }
    (part, place, platforms)
}

/// Purpose: the exchange as an IFC 4.3 STEP file.
/// Inputs: what to write, the grid it is georeferenced in, the project's name, the file name for the
/// header and the time stamp (ISO 8601, `YYYY-MM-DDThh:mm:ss`).
/// Output: the file's text (ASCII).
pub fn write(ex: &Exchange, grid: &Grid, project: &str, file_name: &str, stamp: &str) -> String {
    let mut w = W {
        out: String::new(),
        next: 1,
    };
    // Header data, then the units and contexts.
    let metre = w.add("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)");
    let radian = w.add("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)");
    let units = w.add(format!("IFCUNITASSIGNMENT((#{metre},#{radian}))"));
    let wcs = w.place3(P2::new(0.0, 0.0), 0.0, 0.0);
    let north = w.add("IFCDIRECTION((0.,1.))");
    let model = w.add(format!(
        "IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#{wcs},#{north})"
    ));
    let axis_ctx = w.add(format!(
        "IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Axis','Model',*,*,*,*,#{model},$,.MODEL_VIEW.,$)"
    ));
    let body_ctx = w.add(format!(
        "IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#{model},$,.MODEL_VIEW.,$)"
    ));
    let project_id = w.add(format!(
        "IFCPROJECT({},$,{},$,$,$,$,(#{model}),#{units})",
        st(&guid("project")),
        st(project)
    ));
    // Georeferencing: local origin → grid, local x axis's direction in the grid, scale.
    let crs = w.add(format!(
        "IFCPROJECTEDCRS({},{},'WGS84',$,'UTM',{},#{metre})",
        st(&format!("EPSG:{}", grid.epsg())),
        st(&grid.name()),
        st(&format!(
            "{}{}",
            grid.zone,
            if grid.south { 'S' } else { 'N' }
        ))
    ));
    let o = grid.to_grid(P2::new(0.0, 0.0));
    let (k, rot) = grid.similarity_at(P2::new(0.0, 0.0));
    w.add(format!(
        "IFCMAPCONVERSION(#{model},#{crs},{},{},0.,{},{},{})",
        rd(o.x, 4),
        rd(o.y, 4),
        rd(rot.cos(), 12),
        rd(rot.sin(), 12),
        rd(k, 12)
    ));
    let c = Ctx {
        owner: "$".into(),
        axis_ctx,
        body_ctx,
        project: project_id,
    };
    let site_place = w.local(None, P2::new(0.0, 0.0), 0.0, 0.0);
    let site = w.add(format!(
        "IFCSITE({},$,{},$,$,#{site_place},$,$,.ELEMENT.,{},{},0.,$,$)",
        st(&guid("site")),
        st(project),
        compound(ex.origin[1]),
        compound(ex.origin[0])
    ));
    let rail_place = w.local(Some(site_place), P2::new(0.0, 0.0), 0.0, 0.0);
    let railway = w.add(format!(
        "IFCRAILWAY({},$,{},$,$,#{rail_place},$,$,.ELEMENT.,.NOTDEFINED.)",
        st(&guid("railway")),
        st(project)
    ));
    w.add(format!(
        "IFCRELAGGREGATES({},$,$,$,#{site},(#{railway}))",
        st(&guid("site/railway"))
    ));

    let mut railway_parts = Vec::new();
    let mut alignments = Vec::new();
    let mut station_parts: std::collections::BTreeMap<u32, (u32, u32, Vec<u32>)> =
        Default::default();
    for s in &ex.stations {
        let (part, place, platforms) = station(&mut w, &c, s, rail_place);
        railway_parts.push(part);
        if !platforms.is_empty() {
            w.add(format!(
                "IFCRELCONTAINEDINSPATIALSTRUCTURE({},$,$,$,{},#{part})",
                st(&guid(&format!("station/{}/contains", s.id))),
                refs(&platforms)
            ));
        }
        station_parts.insert(s.id, (part, place, vec![]));
    }
    let align_place = w.local(None, P2::new(0.0, 0.0), 0.0, 0.0);
    for (i, a) in ex.alignments.iter().enumerate() {
        if a.horizontal.is_empty() {
            continue;
        }
        let key = if a.station_track {
            format!("station/{}/track/{i}", a.id)
        } else {
            format!("track/{}", a.id)
        };
        let al = alignment(&mut w, &c, a, &key, align_place);
        alignments.push(al);
        // The track as a part of the railway (or of its station), positioned by its alignment.
        let parent = if a.station_track {
            station_parts.get(&a.id).map(|s| s.1)
        } else {
            None
        }
        .unwrap_or(rail_place);
        let pp = w.local(Some(parent), P2::new(0.0, 0.0), 0.0, 0.0);
        let part = w.add(format!(
            "IFCRAILWAYPART({},$,{},$,$,#{pp},$,$,.ELEMENT.,.LONGITUDINAL.,.TRACK.)",
            st(&guid(&format!("{key}/part"))),
            st(&a.name)
        ));
        w.add(format!(
            "IFCRELPOSITIONS({},$,$,$,#{al},(#{part}))",
            st(&guid(&format!("{key}/positions")))
        ));
        match station_parts.get_mut(&a.id) {
            Some(s) if a.station_track => s.2.push(part),
            _ => railway_parts.push(part),
        }
    }
    for (id, (part, _, tracks)) in &station_parts {
        if !tracks.is_empty() {
            w.add(format!(
                "IFCRELAGGREGATES({},$,$,$,#{part},{})",
                st(&guid(&format!("station/{id}/tracks"))),
                refs(tracks)
            ));
        }
    }
    if !railway_parts.is_empty() {
        w.add(format!(
            "IFCRELAGGREGATES({},$,$,$,#{railway},{})",
            st(&guid("railway/parts")),
            refs(&railway_parts)
        ));
    }
    let mut top = vec![site];
    top.extend(&alignments);
    w.add(format!(
        "IFCRELAGGREGATES({},$,$,$,#{project_id},{})",
        st(&guid("project/aggregates")),
        refs(&top)
    ));
    if !alignments.is_empty() {
        w.add(format!(
            "IFCRELREFERENCEDINSPATIALSTRUCTURE({},$,$,$,{},#{railway})",
            st(&guid("railway/alignments")),
            refs(&alignments)
        ));
    }

    let mut o = String::new();
    let _ = writeln!(o, "ISO-10303-21;");
    let _ = writeln!(o, "HEADER;");
    let _ = writeln!(
        o,
        "FILE_DESCRIPTION(('ViewDefinition [Alignment-basedReferenceView]'),'2;1');"
    );
    let _ = writeln!(
        o,
        "FILE_NAME({},{},(''),(''),'MobSimLab','MobSimLab','');",
        st(file_name),
        st(stamp)
    );
    let _ = writeln!(o, "FILE_SCHEMA(('{SCHEMA}'));");
    let _ = writeln!(o, "ENDSEC;");
    let _ = writeln!(o, "DATA;");
    o.push_str(&w.out);
    let _ = writeln!(o, "ENDSEC;");
    let _ = writeln!(o, "END-ISO-10303-21;");
    o
}
