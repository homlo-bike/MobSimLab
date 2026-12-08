//! LandXML 1.2 export of the alignments (#291).
//!
//! One `<Alignment>` per drawn track and per station track, with its horizontal geometry in
//! `<CoordGeom>` (`<Line>`, `<Spiral spiType="clothoid">`, `<Curve crvType="arc">`) and, where the
//! terrain gave heights, its vertical profile in `<Profile><ProfAlign>` as PVIs with parabolic
//! vertical curves (`<ParaCurve>`). Points are "northing easting" in the UTM grid of
//! [`super::crs::Grid`], named in `<CoordinateSystem epsgCode>`; lengths, radii and stations are grid
//! lengths. A `<Feature name="MobSimLab">` keeps what LandXML has no place for: the number of tracks,
//! their centre distance and whether the alignment is a station track, so a file exported here and
//! imported again gives the same tracks.

use super::crs::Grid;
use super::{xml_escape, Alignment, Exchange, HKind};
use crate::geom::P2;
use std::fmt::Write as _;

/// The LandXML 1.2 namespace.
pub const NS: &str = "http://www.landxml.org/schema/LandXML-1.2";

fn ne(p: P2) -> String {
    format!("{:.4} {:.4}", p.y, p.x)
}

fn num(v: f64) -> String {
    let s = format!("{v:.4}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" {
        "0".into()
    } else {
        s.to_string()
    }
}

/// An alignment in the grid: its elements' grid lengths and the chainage map from local metres.
struct OnGrid {
    /// Per element: local start chainage, local length, grid start station, scale.
    pieces: Vec<(f64, f64, f64, f64)>,
    /// Grid length per local metre.
    k: f64,
}

impl OnGrid {
    /// One scale for the whole alignment, the grid's at its middle, so the radii of a curve's spirals
    /// and arc agree; it changes by about 1e-5 over 10 km across the zone.
    fn new(a: &Alignment, grid: &Grid) -> OnGrid {
        let mid = a.horizontal[a.horizontal.len() / 2];
        let (k, _) = grid.similarity_at(mid.start.add(mid.end).mul(0.5));
        let mut sta = 0.0;
        let pieces = a
            .horizontal
            .iter()
            .map(|e| {
                let p = (e.s0, e.length, sta, k);
                sta += e.length * k;
                p
            })
            .collect();
        OnGrid { pieces, k }
    }
    fn length(&self) -> f64 {
        self.pieces.last().map_or(0.0, |p| p.2 + p.1 * p.3)
    }
    fn station(&self, s: f64) -> f64 {
        let i = self.pieces.partition_point(|p| p.0 <= s).saturating_sub(1);
        match self.pieces.get(i) {
            Some(p) => p.2 + (s - p.0).clamp(0.0, p.1) * p.3,
            None => s,
        }
    }
}

/// Purpose: the exchange as a LandXML 1.2 document.
/// Inputs: what to write, the grid, the date (`YYYY-MM-DD`) and time (`hh:mm:ss`) the file is
/// written, and the project's name for `<Project>`.
/// Output: the document's text (UTF-8).
pub fn write(ex: &Exchange, grid: &Grid, project: &str, date: &str, time: &str) -> String {
    let mut o = String::new();
    let _ = writeln!(o, r#"<?xml version="1.0" encoding="UTF-8"?>"#);
    let _ = writeln!(
        o,
        r#"<LandXML xmlns="{NS}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="{NS} http://www.landxml.org/schema/LandXML-1.2/LandXML-1.2.xsd" version="1.2" date="{}" time="{}" readOnly="false" language="English">"#,
        xml_escape(date),
        xml_escape(time)
    );
    let _ = writeln!(o, "  <Units>");
    let _ = writeln!(
        o,
        r#"    <Metric areaUnit="squareMeter" linearUnit="meter" volumeUnit="cubicMeter" temperatureUnit="celsius" pressureUnit="milliBars" angularUnit="decimal degrees" directionUnit="decimal degrees"/>"#
    );
    let _ = writeln!(o, "  </Units>");
    let _ = writeln!(
        o,
        r#"  <CoordinateSystem name="{}" epsgCode="{}" horizontalDatum="WGS84" horizontalCoordinateSystemName="{}"/>"#,
        grid.name(),
        grid.epsg(),
        grid.name()
    );
    let _ = writeln!(o, r#"  <Project name="{}"/>"#, xml_escape(project));
    let _ = writeln!(
        o,
        r#"  <Application name="MobSimLab" manufacturer="MobSimLab" version="{}"/>"#,
        env!("CARGO_PKG_VERSION")
    );
    let _ = writeln!(o, r#"  <Alignments name="{}">"#, xml_escape(project));
    for a in &ex.alignments {
        alignment(&mut o, a, grid);
    }
    let _ = writeln!(o, "  </Alignments>");
    let _ = writeln!(o, "</LandXML>");
    o
}

fn alignment(o: &mut String, a: &Alignment, grid: &Grid) {
    let og = OnGrid::new(a, grid);
    let _ = writeln!(
        o,
        r#"    <Alignment name="{}" length="{}" staStart="0" desc="{}">"#,
        xml_escape(&a.name),
        num(og.length()),
        if a.station_track {
            "station track"
        } else if a.tracks == 2 {
            "double track (centre line)"
        } else {
            "single track"
        }
    );
    let _ = writeln!(o, "      <CoordGeom>");
    for (e, piece) in a.horizontal.iter().zip(&og.pieces) {
        let k = piece.3;
        let (s, t) = (grid.to_grid(e.start), grid.to_grid(e.end));
        let rot = if e.left { "ccw" } else { "cw" };
        match e.kind {
            HKind::Line => {
                let _ = writeln!(
                    o,
                    r#"        <Line length="{}"><Start>{}</Start><End>{}</End></Line>"#,
                    num(e.length * k),
                    ne(s),
                    ne(t)
                );
            }
            HKind::Arc { radius, centre } => {
                let pi = e.pi().map(|p| format!("<PI>{}</PI>", ne(grid.to_grid(p))));
                let _ = writeln!(
                    o,
                    r#"        <Curve rot="{rot}" crvType="arc" radius="{}" length="{}"><Start>{}</Start><Center>{}</Center><End>{}</End>{}</Curve>"#,
                    num(radius * k),
                    num(e.length * k),
                    ne(s),
                    ne(grid.to_grid(centre)),
                    ne(t),
                    pi.unwrap_or_default()
                );
            }
            HKind::Clothoid { r_start, r_end } => {
                let r = |v: Option<f64>| v.map_or("INF".to_string(), |r| num(r * k));
                let pi = e.pi().unwrap_or(e.start.add(e.end).mul(0.5));
                let _ = writeln!(
                    o,
                    r#"        <Spiral length="{}" radiusStart="{}" radiusEnd="{}" rot="{rot}" spiType="clothoid"><Start>{}</Start><PI>{}</PI><End>{}</End></Spiral>"#,
                    num(e.length * k),
                    r(r_start),
                    r(r_end),
                    ne(s),
                    ne(grid.to_grid(pi)),
                    ne(t)
                );
            }
        }
    }
    let _ = writeln!(o, "      </CoordGeom>");
    if a.vertical.len() >= 2 {
        let _ = writeln!(o, r#"      <Profile name="{}">"#, xml_escape(&a.name));
        let _ = writeln!(o, r#"        <ProfAlign name="Rail top">"#);
        for p in &a.vertical {
            let sta = og.station(p.s);
            if p.curve > 0.01 {
                let k = og.k;
                let _ = writeln!(
                    o,
                    r#"          <ParaCurve length="{}">{} {}</ParaCurve>"#,
                    num(p.curve * k),
                    num(sta),
                    num(p.z)
                );
            } else {
                let _ = writeln!(o, "          <PVI>{} {}</PVI>", num(sta), num(p.z));
            }
        }
        let _ = writeln!(o, "        </ProfAlign>");
        let _ = writeln!(o, "      </Profile>");
    }
    let _ = writeln!(o, r#"      <Feature name="MobSimLab">"#);
    let _ = writeln!(
        o,
        r#"        <Property label="tracks" value="{}"/>"#,
        a.tracks
    );
    if a.spacing > 0.0 {
        let _ = writeln!(
            o,
            r#"        <Property label="trackCentreDistance" value="{}"/>"#,
            num(a.spacing)
        );
    }
    if a.station_track {
        let _ = writeln!(
            o,
            r#"        <Property label="stationTrack" value="true"/>"#
        );
    }
    let _ = writeln!(o, "      </Feature>");
    let _ = writeln!(o, "    </Alignment>");
}
