//! Existing railways from OpenStreetMap: the railway lines already built around the design, which
//! new track can join.
//!
//! Like streets ([`crate::street`]), existing railways are not part of the railway document. They
//! come from OSM railway tiles and are passed to [`crate::design::build_with_osm`]. The design:
//!
//! - draws them under the new track, by kind and status;
//! - treats a free end of a new track that lies on an existing railway as a **join** (no "open
//!   track" warning), and checks it: gauge (an error when the gauges differ), railway system and
//!   electrification (warnings), and the angle at which it meets the existing track;
//! - warns where new track crosses an existing railway on the same level, which needs a diamond in
//!   the existing track and interlocking with it, and where new track is drawn on top of an
//!   existing one;
//! - lists the joins in the topology export, where the design meets the existing network.
//!
//! Joins are found by position, with tolerances that are geometric, not design values: an end within
//! [`JOIN_M`] of an existing track centre line joins it.

use crate::alignment::gentlest_gradient;
use crate::design::Design;
use crate::geom::{at_s, poly_cross, BBox, P2};
use crate::issue::{msg, Issue, Msg};
use crate::model::{Anchor, Level};
use crate::params::{ModeParams, RailMode};
use crate::proj::LocalTm;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// An end of new track this close to an existing track's centre line joins it, m.
pub const JOIN_M: f64 = 2.5;
/// New track within this distance of an existing track, running the same way, lies on top of it, m.
const ON_TOP_M: f64 = 1.5;
/// Shortest stretch on top of an existing track that is reported, m.
const ON_TOP_MIN_M: f64 = 40.0;
/// A join within this distance of an existing way's end continues it (no new turnout needed), m.
const WAY_END_M: f64 = 5.0;
/// A join meeting the existing track at a larger angle needs a curve or a diamond, degrees.
const JOIN_ANGLE_DEG: f64 = 15.0;

/// An existing railway track from OpenStreetMap (one OSM way).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ExistingRail {
    /// OSM way id.
    pub way: i64,
    /// OSM `railway` value: `rail`, `light_rail`, `tram`, `subway`, `narrow_gauge`, `monorail` or
    /// `funicular` (for a line under construction, disused or preserved, the kind it has or had).
    pub kind: String,
    /// `active`, `construction`, `disused`, `abandoned` (track lifted, formation left) or
    /// `preserved`.
    pub status: String,
    /// Line name (`name`, else `ref`), empty when unnamed.
    #[serde(default)]
    pub name: String,
    /// Track gauges, mm (`gauge`; dual gauge track has two).
    #[serde(default)]
    pub gauge_mm: Vec<f64>,
    /// Electrification (`electrified`): `contact_line`, `rail`, `4th_rail`, `no`, or empty.
    #[serde(default)]
    pub electrified: String,
    /// Line voltage (`voltage`), V.
    #[serde(default)]
    pub voltage_v: Option<f64>,
    /// Speed limit (`maxspeed`), km/h.
    #[serde(default)]
    pub maxspeed_kmh: Option<f64>,
    /// `service`: `siding`, `yard`, `spur` or `crossover`, empty for a running line.
    #[serde(default)]
    pub service: String,
    /// Height layer: 0 at ground; positive on a bridge, negative in a tunnel.
    #[serde(default)]
    pub layer: i8,
    /// On a bridge or viaduct (`bridge`, any value but `no`).
    #[serde(default, skip_serializing_if = "is_false")]
    pub bridge: bool,
    /// In a tunnel or covered (`tunnel`, any value but `no`).
    #[serde(default, skip_serializing_if = "is_false")]
    pub tunnel: bool,
    /// `usage`: `main`, `branch`, `industrial`, `military`, `tourism`, `test`, or empty.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub usage: String,
    /// Number of tracks the way stands for (`tracks`); `None` when not said (usually one).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tracks: Option<u8>,
    /// Usual running direction along the way (`railway:preferred_direction`): `forward`, `backward`,
    /// `both`, or empty.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub preferred_direction: String,
    /// On an embankment (`embankment`).
    #[serde(default, skip_serializing_if = "is_false")]
    pub embankment: bool,
    /// In a cutting (`cutting`).
    #[serde(default, skip_serializing_if = "is_false")]
    pub cutting: bool,
    /// Names in other languages (`name:<lang>`), by language code.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub names: BTreeMap<String, String>,
    /// OSM node ids along the way, one per point of `coords` (empty when not known).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub nodes: Vec<i64>,
    /// Shape, `[lon, lat]` degrees.
    pub coords: Vec<[f64; 2]>,
}

fn is_false(b: &bool) -> bool {
    !*b
}

/// Railway kinds read from OSM.
const KINDS: [&str; 7] = [
    "rail",
    "light_rail",
    "tram",
    "subway",
    "narrow_gauge",
    "monorail",
    "funicular",
];

fn numbers(v: Option<&String>) -> Vec<f64> {
    v.map(|v| {
        v.split(';')
            .filter_map(|x| x.trim().parse::<f64>().ok())
            .filter(|x| *x > 0.0)
            .collect()
    })
    .unwrap_or_default()
}

/// Purpose: a speed from an OSM `maxspeed` value, km/h: a number in km/h, or with ` mph` or ` knots`
/// converted; the first of several (`;`). None for `none`, `signals`, zone codes and the like.
pub fn speed_kmh(v: &str) -> Option<f64> {
    let first = v.split(';').next()?.trim();
    let (num, factor) = if let Some(n) = first.strip_suffix("mph") {
        (n, 1.609_344)
    } else if let Some(n) = first.strip_suffix("knots") {
        (n, 1.852)
    } else if let Some(n) = first.strip_suffix("km/h") {
        (n, 1.0)
    } else {
        (first, 1.0)
    };
    num.trim()
        .parse::<f64>()
        .ok()
        .filter(|x| *x > 0.0)
        .map(|x| x * factor)
}

fn tag_yes(v: Option<&String>) -> bool {
    v.is_some_and(|v| v != "no")
}

/// Purpose: an existing railway from an OSM way's tags and shape, or None when the way is not a
/// railway track (platforms, razed lines, too short). An abandoned line is kept: its formation is
/// still there to follow, although the track is gone.
pub fn rail_from_osm(
    way: i64,
    tags: &BTreeMap<String, String>,
    coords: Vec<[f64; 2]>,
) -> Option<ExistingRail> {
    let r = tags.get("railway")?;
    if coords.len() < 2 {
        return None;
    }
    let (kind, status) = if KINDS.contains(&r.as_str()) {
        (r.clone(), "active")
    } else if matches!(
        r.as_str(),
        "construction" | "disused" | "abandoned" | "preserved"
    ) {
        let k = tags
            .get(r.as_str())
            .filter(|k| KINDS.contains(&k.as_str()))
            .cloned()
            .unwrap_or_else(|| "rail".into());
        (k, r.as_str())
    } else {
        return None;
    };
    let mut layer: i8 = tags
        .get("layer")
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(0);
    let bridge = tag_yes(tags.get("bridge"));
    let tunnel = tag_yes(tags.get("tunnel"));
    if bridge {
        layer = layer.max(1);
    }
    if tunnel {
        layer = layer.min(-1);
    }
    Some(ExistingRail {
        way,
        kind,
        status: status.into(),
        name: tags
            .get("name")
            .or_else(|| tags.get("ref"))
            .cloned()
            .unwrap_or_default(),
        gauge_mm: numbers(tags.get("gauge")),
        electrified: tags.get("electrified").cloned().unwrap_or_default(),
        voltage_v: numbers(tags.get("voltage")).first().copied(),
        maxspeed_kmh: tags.get("maxspeed").and_then(|v| speed_kmh(v)),
        service: tags.get("service").cloned().unwrap_or_default(),
        layer,
        bridge,
        tunnel,
        usage: tags.get("usage").cloned().unwrap_or_default(),
        tracks: tags
            .get("tracks")
            .and_then(|v| v.trim().parse::<u8>().ok())
            .filter(|n| *n > 0),
        preferred_direction: tags
            .get("railway:preferred_direction")
            .cloned()
            .unwrap_or_default(),
        embankment: tag_yes(tags.get("embankment")),
        cutting: tag_yes(tags.get("cutting")),
        names: tags
            .iter()
            .filter_map(|(k, v)| {
                let lang = k.strip_prefix("name:")?;
                (!lang.is_empty() && !lang.contains(':')).then(|| (lang.to_string(), v.clone()))
            })
            .collect(),
        nodes: Vec::new(),
        coords,
    })
}

impl ExistingRail {
    /// Purpose: the railway system this track most likely belongs to.
    pub fn mode(&self) -> RailMode {
        match self.kind.as_str() {
            "tram" => RailMode::Tram,
            "light_rail" => RailMode::LightRail,
            "subway" => RailMode::Metro,
            _ if self.maxspeed_kmh.is_some_and(|v| v >= 250.0) => RailMode::HighSpeedRail,
            _ => RailMode::RegionalRail,
        }
    }

    /// Purpose: a name for messages, as a message of the engine catalog.
    pub fn label_msg(&self) -> Msg {
        let what = match self.kind.as_str() {
            "tram" => "rail.existing.tram",
            "light_rail" => "rail.existing.light_rail",
            "subway" => "rail.existing.metro",
            "narrow_gauge" => "rail.existing.narrow_gauge",
            _ if !self.service.is_empty() => "rail.existing.siding",
            _ => "rail.existing.railway",
        };
        if self.name.is_empty() {
            Msg::new(what)
        } else {
            Msg::new(&format!("{what}_named")).arg("name", self.name.clone())
        }
    }

    /// Purpose: the level the track lies on (a bridge or tunnel is above or below the street).
    pub fn level(&self) -> Level {
        match self.layer {
            l if l >= 2 => Level::Elevated2,
            1 => Level::Elevated,
            0 => Level::Street,
            -1 => Level::Underground,
            _ => Level::Underground2,
        }
    }
}

impl ExistingRail {
    /// Purpose: the level the way's tags put the track on, for taking it over as design track.
    /// A tunnel is underground (level −2 when `layer` is −2 or lower), a bridge elevated (level +2
    /// when `layer` is 2 or higher), a cutting without a tunnel is an open cutting, and anything
    /// else (an embankment included) is at street level. `layer` alone, without `bridge` or
    /// `tunnel`, only orders drawings in OSM and does not change the level.
    pub fn osm_level(&self) -> Level {
        if self.tunnel {
            if self.layer <= -2 {
                Level::Underground2
            } else {
                Level::Underground
            }
        } else if self.bridge {
            if self.layer >= 2 {
                Level::Elevated2
            } else {
                Level::Elevated
            }
        } else if self.cutting {
            Level::Cutting
        } else {
            Level::Street
        }
    }
}

/// A stretch of existing railway on one level, or a ramp between two levels, along a chain of OSM
/// ways (from [`level_stretches`]).
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct LevelStretch {
    /// Start, m along the chain from the start of its first way.
    pub from_m: f64,
    /// End, m along the chain.
    pub to_m: f64,
    /// Level at `from_m`.
    pub from: Level,
    /// Level at `to_m`: the same as `from` on a level stretch, the other level on a ramp.
    pub to: Level,
    /// Gradient of a ramp's straight part, ‰ (unsigned); 0 on a level stretch. The mode's maximum
    /// when the ramp has the length it needs; steeper when the stretches around it are too short.
    pub gradient_permille: f64,
}

impl LevelStretch {
    /// Purpose: the stretch is a ramp from one level to another.
    pub fn is_ramp(&self) -> bool {
        self.from != self.to
    }
}

/// Purpose: the levels along a chain of existing OSM railway ways, for taking them over as design
/// track: level stretches from the ways' bridge, tunnel, `layer` and cutting tags
/// ([`ExistingRail::osm_level`]) with a ramp at each change of level.
///
/// Input: `ways`, the OSM ways one after the other along the line (each may run either way; only
/// its length and tags count, so a single way gives one level stretch), and `p`, the design values
/// of the mode the track will have.
///
/// Output: stretches covering the chain from 0 to its length without gaps, in order. Ways of the
/// same level next to each other make one stretch; a way with no length is left out. A ramp needs
/// `dh / g + rv · g` (height difference `dh` between the levels, the mode's maximum gradient `g`
/// and vertical curve radius `rv`), the same length the alignment gives a level change. In OSM a
/// bridge or tunnel way covers the structure only, so the ramp goes on the shallower side, ending
/// where the bridge or tunnel begins. Where the shallower stretch is too short (it may also carry
/// a ramp at its other end, which then shares it in proportion to what each needs), the ramp takes
/// the rest from the deeper side, and is steeper when that is not enough either.
pub fn level_stretches(ways: &[ExistingRail], p: &ModeParams) -> Vec<LevelStretch> {
    let Some(origin) = ways.iter().find_map(|w| w.coords.first()) else {
        return Vec::new();
    };
    let proj = LocalTm::new(origin[0], origin[1]);
    // Level runs: [start, end, level].
    let mut runs: Vec<(f64, f64, Level)> = Vec::new();
    let mut at = 0.0;
    for w in ways {
        let pts: Vec<P2> = w.coords.iter().map(|c| proj.to_xy(c[0], c[1])).collect();
        let len = polyline_len(&pts);
        if len <= 1e-6 {
            continue;
        }
        let level = w.osm_level();
        match runs.last_mut() {
            Some(r) if r.2 == level => r.1 = at + len,
            _ => runs.push((at, at + len, level)),
        }
        at += len;
    }
    let n = runs.len();
    if n == 0 {
        return Vec::new();
    }
    let g = p.max_gradient().max(1e-4);
    let rv = p.vertical_radius_m.max(0.0);
    // Per change of level k (between runs k and k + 1): height difference, length needed, and
    // which run is the shallower one (k or k + 1).
    let changes: Vec<(f64, f64, usize)> = (0..n - 1)
        .map(|k| {
            let (h0, h1) = (runs[k].2.height_m(p), runs[k + 1].2.height_m(p));
            let dh = (h1 - h0).abs();
            let shallow = if h0.abs() < h1.abs() { k } else { k + 1 };
            (dh, dh / g + rv * g, shallow)
        })
        .collect();
    // Length each run gives to the ramp at its start ([0]) and at its end ([1]).
    let mut used = vec![[0.0_f64; 2]; n];
    // First the shallower sides, shared in proportion where one run carries two ramps.
    for (k, &(_, need, shallow)) in changes.iter().enumerate() {
        used[shallow][if shallow == k { 1 } else { 0 }] = need;
    }
    for (r, u) in runs.iter().zip(used.iter_mut()) {
        let (len, want) = (r.1 - r.0, u[0] + u[1]);
        if want > len {
            *u = [u[0] * len / want, u[1] * len / want];
        }
    }
    // Then what is still short from the deeper sides.
    for (k, &(_, need, shallow)) in changes.iter().enumerate() {
        let (deep, side) = if shallow == k { (k + 1, 0) } else { (k, 1) };
        let short = need - used[shallow][1 - side];
        let free = runs[deep].1 - runs[deep].0 - used[deep][0] - used[deep][1];
        if short > 1e-9 && free > 1e-9 {
            used[deep][side] += short.min(free);
        }
    }
    let mut out = Vec::with_capacity(2 * n - 1);
    for (k, r) in runs.iter().enumerate() {
        let (s0, s1) = (r.0 + used[k][0], r.1 - used[k][1]);
        if s1 - s0 > 1e-6 {
            out.push(LevelStretch {
                from_m: s0,
                to_m: s1,
                from: r.2,
                to: r.2,
                gradient_permille: 0.0,
            });
        }
        if let Some(&(dh, need, _)) = changes.get(k) {
            let (a, b) = (used[k][1], used[k + 1][0]);
            let len = a + b;
            let grad = if len >= need - 1e-6 {
                g
            } else {
                gentlest_gradient(dh, len, rv, f64::INFINITY).unwrap_or(dh / len.max(1e-6))
            };
            out.push(LevelStretch {
                from_m: r.1 - a,
                to_m: r.1 + b,
                from: r.2,
                to: runs[k + 1].2,
                gradient_permille: grad * 1000.0,
            });
        }
    }
    out
}

/// An existing railway in local metres.
#[derive(Debug, Clone, PartialEq)]
pub struct ExistingGeo {
    /// The OSM railway.
    pub rail: ExistingRail,
    /// Shape, local metres.
    pub pts: Vec<P2>,
    /// Bounding box.
    pub bbox: BBox,
}

/// Where a free end of a new track meets an existing railway.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Join {
    /// Track (alignment) id.
    pub track: u32,
    /// 0 the track's start, 1 its end.
    pub end: u8,
    /// OSM way id of the existing track.
    pub way: i64,
    /// Existing railway's name.
    pub name: String,
    /// Its OSM `railway` kind.
    pub kind: String,
    /// The end continues the existing way at one of its ends (otherwise a new turnout goes into the
    /// existing track).
    pub continues: bool,
    /// Angle between the new and the existing track, degrees.
    pub angle_deg: f64,
    /// Where, local metres.
    #[serde(skip)]
    pub p: P2,
}

/// Purpose: existing railways in the design's local frame, without the ways taken over as tracks.
pub fn locate(dz: &Design, rails: &[ExistingRail]) -> Vec<ExistingGeo> {
    // Ways taken over as tracks are the tracks now.
    let taken: std::collections::BTreeSet<i64> = dz
        .network
        .tracks
        .iter()
        .flat_map(|t| t.osm_ways.iter().copied())
        .collect();
    rails
        .iter()
        .filter(|r| !taken.contains(&r.way))
        .map(|r| {
            let pts: Vec<P2> = r.coords.iter().map(|c| dz.proj.to_xy(c[0], c[1])).collect();
            let bbox = BBox::of(pts.iter().copied());
            ExistingGeo {
                rail: r.clone(),
                pts,
                bbox,
            }
        })
        .collect()
}

/// Purpose: nearest point on a polyline: distance, the point, the unit direction there, and the
/// distance along the polyline.
pub fn nearest_on(pts: &[P2], q: P2) -> Option<(f64, P2, P2, f64)> {
    let mut best: Option<(f64, P2, P2, f64)> = None;
    let mut along = 0.0;
    for w in pts.windows(2) {
        let ab = w[1].sub(w[0]);
        let l2 = ab.dot(ab);
        if l2 > 1e-9 {
            let t = (q.sub(w[0]).dot(ab) / l2).clamp(0.0, 1.0);
            let p = w[0].add(ab.mul(t));
            let d = p.dist(q);
            if best.is_none_or(|b| d < b.0) {
                best = Some((d, p, ab.unit(), along + t * l2.sqrt()));
            }
        }
        along += l2.sqrt();
    }
    best
}

fn polyline_len(pts: &[P2]) -> f64 {
    pts.windows(2).map(|w| w[0].dist(w[1])).sum()
}

/// Purpose: find the free ends of new track that lie on an existing railway (in use or under
/// construction). Used before the checks, so a joined end is not reported as open.
pub fn joins(dz: &Design) -> Vec<Join> {
    let mut out = Vec::new();
    for t in &dz.network.tracks {
        let Some(g) = dz.track(t.id) else {
            continue;
        };
        let ends = [
            (
                0u8,
                matches!(t.start, Anchor::Free { .. }),
                g.centre.first(),
            ),
            (
                1u8,
                matches!(t.end, Some(Anchor::Free { .. })),
                g.centre.last(),
            ),
        ];
        for (end, free, q) in ends {
            let Some(q) = q.filter(|_| free) else {
                continue;
            };
            let mut best: Option<(f64, &ExistingGeo, P2, P2, f64)> = None;
            for e in dz.existing.iter().filter(|e| {
                matches!(e.rail.status.as_str(), "active" | "construction")
                    && e.bbox.overlaps(&BBox::of([q.p]), JOIN_M + 1.0)
            }) {
                if let Some((d, p, dir, along)) = nearest_on(&e.pts, q.p) {
                    if d <= JOIN_M && best.as_ref().is_none_or(|b| d < b.0) {
                        best = Some((d, e, p, dir, along));
                    }
                }
            }
            let Some((_, e, p, dir, along)) = best else {
                continue;
            };
            let len = polyline_len(&e.pts);
            let angle = P2::dir(q.h)
                .cross(dir)
                .abs()
                .atan2(P2::dir(q.h).dot(dir).abs());
            out.push(Join {
                track: t.id,
                end,
                way: e.rail.way,
                name: e.rail.name.clone(),
                kind: e.rail.kind.clone(),
                continues: along <= WAY_END_M || along >= len - WAY_END_M,
                angle_deg: angle.to_degrees(),
                p,
            });
        }
    }
    out
}

/// Purpose: the electrification voltage in a supply system id such as `ocl-25kv-50hz` or
/// `third-rail-750v-dc`, V.
fn system_voltage(id: &str) -> Option<f64> {
    id.split('-').find_map(|part| {
        let p = part.to_ascii_lowercase();
        if let Some(n) = p.strip_suffix("kv") {
            n.parse::<f64>().ok().map(|v| v * 1000.0)
        } else if let Some(n) = p.strip_suffix('v') {
            n.parse::<f64>().ok()
        } else {
            None
        }
    })
}

/// Purpose: check the design against the existing railways: the joins (gauge, railway system,
/// electrification, angle), crossings on the same level, and new track drawn on top of existing
/// track. Side effects: appends to `dz.issues`.
pub fn check(dz: &mut Design) {
    let mut iss: Vec<Issue> = Vec::new();
    // Joins.
    for j in &dz.joins {
        let Some(e) = dz.existing.iter().find(|e| e.rail.way == j.way) else {
            continue;
        };
        let Some(t) = dz.doc_track(j.track) else {
            continue;
        };
        let mode = dz.track_mode(j.track);
        let p = dz.params_for(mode);
        let r = &e.rail;
        let what = r.label_msg();
        let where_ = if j.end == 0 {
            msg!("rail.existing.track_start")
        } else {
            msg!("rail.existing.track_end")
        };
        if !r.gauge_mm.is_empty() && !r.gauge_mm.iter().any(|g| (g - p.gauge_mm).abs() < 1.0) {
            let gauges: Vec<String> = r.gauge_mm.iter().map(|g| format!("{g:.0} mm")).collect();
            iss.push(Issue::error(
                msg!(
                    "rail.existing.gauge_differs",
                    track = where_.clone(),
                    existing = what.clone(),
                    gauge = format!("{:.0} mm", p.gauge_mm),
                    existing_gauge = gauges.join(" / ")
                ),
                Some(j.p),
                j.track,
            ));
        }
        let theirs = r.mode();
        let compatible = theirs == mode
            || matches!(
                (mode, theirs),
                (RailMode::Tram, RailMode::LightRail) | (RailMode::LightRail, RailMode::Tram)
            )
            || (!mode.street_running()
                && mode != RailMode::Metro
                && !theirs.street_running()
                && theirs != RailMode::Metro);
        if !compatible {
            iss.push(Issue::warning(
                msg!(
                    "rail.existing.other_system",
                    track = where_.clone(),
                    existing = what.clone(),
                    mode = mode.label_msg(),
                    existing_mode = theirs.label_msg()
                ),
                Some(j.p),
                j.track,
            ));
        }
        let overhead = dz.overhead(t);
        let third = dz.third_rail(t);
        let theirs_power = r.electrified.as_str();
        let power_differs = match theirs_power {
            "contact_line" => !overhead,
            "rail" | "4th_rail" => !third,
            "no" => overhead || third,
            _ => false,
        };
        let mine_v = system_voltage(&p.electrification);
        let volt_differs = !power_differs
            && (overhead || third)
            && mine_v
                .zip(r.voltage_v)
                .is_some_and(|(a, b)| (a - b).abs() > 1.0);
        if power_differs || volt_differs {
            let kind = if theirs_power == "contact_line" {
                msg!("rail.existing.overhead_line")
            } else {
                msg!("rail.existing.conductor_rail")
            };
            let theirs_text = match (theirs_power, r.voltage_v) {
                ("no", _) => msg!("rail.existing.not_electrified"),
                (_, Some(v)) => msg!(
                    "rail.existing.power_at",
                    kind = kind,
                    voltage = if v >= 1000.0 {
                        format!("{:.0} kV", v / 1000.0)
                    } else {
                        format!("{v:.0} V")
                    }
                ),
                (_, None) => kind,
            };
            iss.push(Issue::warning(
                msg!(
                    "rail.existing.power_differs",
                    track = where_.clone(),
                    existing = what.clone(),
                    power = theirs_text
                ),
                Some(j.p),
                j.track,
            ));
        }
        if j.angle_deg > JOIN_ANGLE_DEG && !j.continues {
            iss.push(Issue::warning(
                msg!(
                    "rail.existing.join_angle",
                    track = where_.clone(),
                    existing = what.clone(),
                    angle = format!("{:.0}°", j.angle_deg)
                ),
                Some(j.p),
                j.track,
            ));
        }
        iss.push(Issue::info(
            if j.continues {
                msg!("rail.existing.continues", track = where_, existing = what)
            } else {
                msg!("rail.existing.joins", track = where_, existing = what)
            },
            Some(j.p),
            Some(j.track),
        ));
    }
    // Crossings and track on top of existing track.
    let joined: Vec<(u32, P2)> = dz.joins.iter().map(|j| (j.track, j.p)).collect();
    let renewing: Vec<u32> = dz
        .network
        .tracks
        .iter()
        .filter(|t| t.renews_existing || t.existing_track.is_some())
        .map(|t| t.id)
        .collect();
    for g in &dz.tracks {
        let cp: Vec<P2> = g.centre.iter().map(|q| q.p).collect();
        let tb = BBox::of(cp.iter().copied());
        for e in dz
            .existing
            .iter()
            .filter(|e| e.rail.status == "active" && e.bbox.overlaps(&tb, 5.0))
        {
            let what = e.rail.label_msg();
            let their_level = e.rail.level();
            let mut hits = Vec::new();
            poly_cross(&cp, &e.pts, |h, i, _| hits.push((h, i)));
            let trams = dz.track_mode(g.id).street_running() && e.rail.mode().street_running();
            let mut seen: Vec<P2> = Vec::new();
            for (h, i) in hits {
                let s = g.centre[i].s + (g.centre[i + 1].s - g.centre[i].s) * h.t;
                // A join is not a crossing, and one crossing is reported once.
                if joined
                    .iter()
                    .any(|(t, p)| *t == g.id && p.dist(h.p) < JOIN_M * 4.0)
                    || seen.iter().any(|p| p.dist(h.p) < 20.0)
                    || h.angle.to_degrees() < JOIN_ANGLE_DEG
                {
                    continue;
                }
                seen.push(h.p);
                let mine = g.level_at(s);
                if mine != Some(their_level) && !(mine.is_none() && their_level == Level::Street) {
                    continue;
                }
                let angle = h.angle.to_degrees();
                // Trams cross trams on sight, as at any street junction: a diamond in the
                // existing track, no interlocking.
                iss.push(if trams {
                    Issue::info(
                        msg!(
                            "rail.existing.tram_crossing",
                            existing = what.clone(),
                            angle = format!("{angle:.0}°")
                        ),
                        Some(h.p),
                        Some(g.id),
                    )
                } else {
                    Issue::warning(
                        msg!(
                            "rail.existing.level_crossing",
                            existing = what.clone(),
                            angle = format!("{angle:.0}°")
                        ),
                        Some(h.p),
                        g.id,
                    )
                });
            }
            // On top: samples every 10 m within ON_TOP_M of the existing track, running alongside.
            // A track that renews the existing railway lies on top of it on purpose.
            if renewing.contains(&g.id) {
                continue;
            }
            let step = 10.0;
            let mut run: Option<(f64, f64)> = None;
            let report = |a: f64, b: f64, iss: &mut Vec<Issue>| {
                if b - a >= ON_TOP_MIN_M {
                    iss.push(Issue::warning(
                        msg!(
                            "rail.existing.on_top",
                            existing = what.clone(),
                            length = format!("{:.0} m", b - a)
                        ),
                        Some(at_s(&g.centre, (a + b) / 2.0).p),
                        g.id,
                    ));
                }
            };
            let mut s = 0.0;
            while s <= g.length {
                let q = at_s(&g.centre, s);
                let on = nearest_on(&e.pts, q.p).is_some_and(|(d, _, dir, _)| {
                    d <= ON_TOP_M + g.spacing_at(s) * f64::from(g.ntracks.max(1) - 1) / 2.0
                        && P2::dir(q.h).cross(dir).abs() < (JOIN_ANGLE_DEG.to_radians()).sin()
                }) && g.level_at(s).is_none_or_same(their_level);
                run = match (run, on) {
                    (Some((a, _)), true) => Some((a, s)),
                    (None, true) => Some((s, s)),
                    (Some((a, b)), false) => {
                        report(a, b, &mut iss);
                        None
                    }
                    (None, false) => None,
                };
                s += step;
            }
            if let Some((a, b)) = run {
                report(a, b, &mut iss);
            }
        }
    }
    dz.issues.extend(iss);
}

trait SameLevel {
    fn is_none_or_same(&self, l: Level) -> bool;
}

impl SameLevel for Option<Level> {
    fn is_none_or_same(&self, l: Level) -> bool {
        self.is_none_or(|m| m == l)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::design::build_with_osm;
    use crate::issue::Severity;
    use crate::model::{Bed, ExistingTrack, Network, Power, Track, TrackUse};
    use crate::proj::LocalTm;

    const ORIGIN: [f64; 2] = [7.0, 50.9];

    /// A straight single track along the x axis from −400 to 400 m.
    fn line(mode: RailMode, level: Level) -> Network {
        let mut net = Network::new(mode, ORIGIN);
        net.tracks.push(Track {
            id: 1,
            name: String::new(),
            start: Anchor::Free {
                x: -400.0,
                y: 0.0,
                level: None,
            },
            end: Some(Anchor::Free {
                x: 400.0,
                y: 0.0,
                level: None,
            }),
            points: vec![],
            tracks: 1,
            level,
            power: Power::Auto,
            usage: TrackUse::Running,
            bed: Bed::Auto,
            tunnel: Default::default(),
            structure: Default::default(),
            lead_start_m: 30.0,
            lead_end_m: 30.0,
            radius_start_m: None,
            radius_end_m: None,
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
        });
        net
    }

    /// An OSM railway way through the given points (local metres).
    fn osm(way: i64, tags: &[(&str, &str)], pts: &[(f64, f64)]) -> ExistingRail {
        let proj = LocalTm::new(ORIGIN[0], ORIGIN[1]);
        let t: BTreeMap<String, String> = tags
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        let coords = pts
            .iter()
            .map(|(x, y)| proj.to_lonlat(P2 { x: *x, y: *y }))
            .collect();
        rail_from_osm(way, &t, coords).expect("a railway")
    }

    fn texts(dz: &Design, sev: Severity) -> Vec<String> {
        dz.issues
            .iter()
            .filter(|i| i.severity == sev)
            .map(|i| i.text.clone())
            .collect()
    }

    const MAINLINE: [(&str, &str); 5] = [
        ("railway", "rail"),
        ("name", "Rhine Line"),
        ("gauge", "1435"),
        ("electrified", "contact_line"),
        ("voltage", "25000"),
    ];

    #[test]
    fn osm_tags_are_read() {
        let r = osm(
            7,
            &[
                ("railway", "disused"),
                ("disused", "light_rail"),
                ("gauge", "1435;1000"),
                ("bridge", "yes"),
                ("maxspeed", "60"),
            ],
            &[(0.0, 0.0), (10.0, 0.0)],
        );
        assert_eq!(
            (r.kind.as_str(), r.status.as_str()),
            ("light_rail", "disused")
        );
        assert_eq!(r.gauge_mm, vec![1435.0, 1000.0]);
        assert_eq!((r.layer, r.level()), (1, Level::Elevated));
        assert_eq!(r.mode(), RailMode::LightRail);
        assert_eq!(r.maxspeed_kmh, Some(60.0));
        let more = osm(
            11,
            &[
                ("railway", "rail"),
                ("maxspeed", "75 mph"),
                ("usage", "main"),
                ("tracks", "2"),
                ("railway:preferred_direction", "forward"),
                ("cutting", "yes"),
                ("embankment", "no"),
                ("name:en", "Hejaz Railway"),
                ("name:ar", "سكة حديد الحجاز"),
                ("name:etymology:wikidata", "Q1"),
            ],
            &[(0.0, 0.0), (10.0, 0.0)],
        );
        assert!((more.maxspeed_kmh.unwrap() - 120.7).abs() < 0.1);
        assert_eq!(more.usage, "main");
        assert_eq!(more.tracks, Some(2));
        assert_eq!(more.preferred_direction, "forward");
        assert!(more.cutting && !more.embankment);
        assert_eq!(more.names.len(), 2);
        assert_eq!(more.names["en"], "Hejaz Railway");
        assert_eq!(speed_kmh("none"), None);
        assert_eq!(speed_kmh("80;60"), Some(80.0));
        assert_eq!(speed_kmh("100 km/h"), Some(100.0));
        // A former line whose track is gone is kept, as the kind it had (a railway when not said).
        let former = osm(8, &[("railway", "abandoned")], &[(0.0, 0.0), (10.0, 0.0)]);
        assert_eq!(
            (former.kind.as_str(), former.status.as_str()),
            ("rail", "abandoned")
        );
        let tags: BTreeMap<String, String> =
            [("railway".to_string(), "platform".to_string())].into();
        assert!(rail_from_osm(1, &tags, vec![[0.0, 0.0], [1.0, 1.0]]).is_none());
    }

    #[test]
    fn an_end_continuing_an_existing_line_is_a_join_not_an_open_end() {
        let net = line(RailMode::RegionalRail, Level::Street);
        let plain = build_with_osm(&net, None, &[], &[]);
        assert!(texts(&plain, Severity::Warning)
            .iter()
            .any(|t| t.starts_with("Open track end")));
        let rail = osm(5, &MAINLINE, &[(400.0, 0.0), (900.0, 0.0)]);
        let dz = build_with_osm(&net, None, &[], &[rail]);
        assert_eq!(dz.joins.len(), 1);
        let j = &dz.joins[0];
        assert!(j.continues && j.end == 1 && j.angle_deg < 1.0, "{j:?}");
        let w = texts(&dz, Severity::Warning);
        assert!(!w.iter().any(|t| t.starts_with("Open track end")), "{w:?}");
        assert!(w.iter().any(|t| t.starts_with("Open track start")), "{w:?}");
        assert!(texts(&dz, Severity::Error).is_empty());
        assert!(texts(&dz, Severity::Info)
            .iter()
            .any(|t| t.contains("continues the existing railway Rhine Line")));
    }

    #[test]
    fn a_join_checks_gauge_system_and_power() {
        // A tram line ending on a metre gauge railway with no wires, midway along it.
        let net = line(RailMode::Tram, Level::Street);
        let rail = osm(
            6,
            &[
                ("railway", "narrow_gauge"),
                ("gauge", "1000"),
                ("electrified", "no"),
            ],
            &[(400.0, -300.0), (400.0, 0.0), (420.0, 300.0)],
        );
        let dz = build_with_osm(&net, None, &[], &[rail]);
        assert_eq!(dz.joins.len(), 1);
        assert!(!dz.joins[0].continues);
        let e = texts(&dz, Severity::Error);
        assert!(
            e.iter().any(|t| t.contains("gauge (1435 mm) differs")),
            "{e:?}"
        );
        let w = texts(&dz, Severity::Warning);
        assert!(
            w.iter().any(|t| t.contains("different railway system")),
            "{w:?}"
        );
        assert!(w.iter().any(|t| t.contains("not electrified")), "{w:?}");
        assert!(w.iter().any(|t| t.contains("meets the existing")), "{w:?}");
        assert!(texts(&dz, Severity::Info)
            .iter()
            .any(|t| t.contains("a new turnout goes into the existing track")));
    }

    #[test]
    fn crossing_or_doubling_an_existing_line_is_reported() {
        let net = line(RailMode::RegionalRail, Level::Street);
        let across = osm(8, &MAINLINE, &[(0.0, -200.0), (0.0, 200.0)]);
        let dz = build_with_osm(&net, None, &[], std::slice::from_ref(&across));
        let w = texts(&dz, Severity::Warning);
        assert!(
            w.iter()
                .any(|t| t
                    .contains("crosses the existing railway Rhine Line on the same level, at 90°")),
            "{w:?}"
        );
        // On a viaduct, the crossing is grade-separated.
        let high = build_with_osm(
            &line(RailMode::RegionalRail, Level::Elevated),
            None,
            &[],
            &[across],
        );
        assert!(!texts(&high, Severity::Warning)
            .iter()
            .any(|t| t.contains("crosses the existing")));
        // Trams cross trams on the level as a matter of course.
        let tram = osm(
            10,
            &[("railway", "tram"), ("name", "Ring")],
            &[(0.0, -200.0), (0.0, 200.0)],
        );
        let dz = build_with_osm(&line(RailMode::Tram, Level::Street), None, &[], &[tram]);
        assert!(!texts(&dz, Severity::Warning)
            .iter()
            .any(|t| t.contains("crosses the existing")));
        assert_eq!(
            texts(&dz, Severity::Info)
                .iter()
                .filter(|t| t.contains("crosses the existing tram line Ring on the level, at 90°"))
                .count(),
            1
        );
        // Drawn on top of an existing line.
        let on = osm(9, &MAINLINE, &[(-200.0, 0.5), (200.0, 0.5)]);
        let dz = build_with_osm(&net, None, &[], std::slice::from_ref(&on));
        // Taken over from that way, the track is the way: no warning, and it is not drawn twice.
        let mut taken = net.clone();
        taken.tracks[0].osm_ways = vec![9];
        let t = build_with_osm(&taken, None, &[], std::slice::from_ref(&on));
        assert!(t.existing.is_empty());
        assert!(!texts(&t, Severity::Warning)
            .iter()
            .any(|t| t.contains("lies on top of the existing")));
        let w = texts(&dz, Severity::Warning);
        assert!(
            w.iter()
                .any(|t| t.contains("lies on top of the existing railway Rhine Line for")),
            "{w:?}"
        );
        // A track marked as renewing the existing line lies on it on purpose: no warning.
        let mut renewed = net.clone();
        for t in &mut renewed.tracks {
            t.renews_existing = true;
        }
        let dz = build_with_osm(&renewed, None, &[], std::slice::from_ref(&on));
        assert!(!texts(&dz, Severity::Warning)
            .iter()
            .any(|t| t.contains("lies on top of the existing")));
        // So does a track that is the existing line, kept, renewed or upgraded.
        for how in [
            ExistingTrack::Keep,
            ExistingTrack::Renew,
            ExistingTrack::Upgrade,
        ] {
            let mut existing = net.clone();
            for t in &mut existing.tracks {
                t.existing_track = Some(how);
            }
            let dz = build_with_osm(&existing, None, &[], std::slice::from_ref(&on));
            assert!(
                !texts(&dz, Severity::Warning)
                    .iter()
                    .any(|t| t.contains("lies on top of the existing")),
                "{how:?}"
            );
        }
    }

    fn lv(r: &LevelStretch) -> (i64, i64, Level, Level) {
        (r.from_m.round() as i64, r.to_m.round() as i64, r.from, r.to)
    }

    #[test]
    fn osm_tags_give_the_level() {
        let at = |tags: &[(&str, &str)]| {
            let mut t = vec![("railway", "rail")];
            t.extend_from_slice(tags);
            osm(1, &t, &[(0.0, 0.0), (10.0, 0.0)]).osm_level()
        };
        assert_eq!(at(&[]), Level::Street);
        assert_eq!(at(&[("bridge", "viaduct")]), Level::Elevated);
        assert_eq!(at(&[("bridge", "yes"), ("layer", "2")]), Level::Elevated2);
        assert_eq!(at(&[("tunnel", "yes")]), Level::Underground);
        assert_eq!(
            at(&[("tunnel", "yes"), ("layer", "-3")]),
            Level::Underground2
        );
        assert_eq!(at(&[("cutting", "yes")]), Level::Cutting);
        assert_eq!(
            at(&[("cutting", "yes"), ("tunnel", "yes")]),
            Level::Underground
        );
        assert_eq!(at(&[("embankment", "yes")]), Level::Street);
        assert_eq!(at(&[("layer", "1")]), Level::Street);
        assert_eq!(at(&[("bridge", "no"), ("tunnel", "no")]), Level::Street);
    }

    #[test]
    fn a_bridge_gets_ramps_on_the_ground_either_side() {
        // Tram: 70 ‰ and 500 m vertical curves; 7 m up needs 7 / 0.07 + 500 · 0.07 = 135 m.
        let p = crate::params::defaults().mode(RailMode::Tram);
        let ways = [
            osm(1, &[("railway", "tram")], &[(0.0, 0.0), (300.0, 0.0)]),
            osm(
                2,
                &[("railway", "tram"), ("bridge", "yes")],
                &[(300.0, 0.0), (350.0, 0.0)],
            ),
            // Drawn the other way: only its length counts.
            osm(3, &[("railway", "tram")], &[(650.0, 0.0), (350.0, 0.0)]),
        ];
        let st = level_stretches(&ways, p);
        let got: Vec<_> = st.iter().map(lv).collect();
        assert_eq!(
            got,
            vec![
                (0, 165, Level::Street, Level::Street),
                (165, 300, Level::Street, Level::Elevated),
                (300, 350, Level::Elevated, Level::Elevated),
                (350, 485, Level::Elevated, Level::Street),
                (485, 650, Level::Street, Level::Street),
            ]
        );
        assert!((st[1].gradient_permille - 70.0).abs() < 1e-9);
        assert_eq!(st[2].gradient_permille, 0.0);
        assert!(st[1].is_ramp() && !st[2].is_ramp());
    }

    #[test]
    fn one_way_or_ways_on_one_level_give_one_stretch() {
        let p = crate::params::defaults().mode(RailMode::Tram);
        let one = [osm(
            1,
            &[("railway", "tram"), ("tunnel", "yes")],
            &[(0.0, 0.0), (80.0, 0.0)],
        )];
        let got: Vec<_> = level_stretches(&one, p).iter().map(lv).collect();
        assert_eq!(got, vec![(0, 80, Level::Underground, Level::Underground)]);
        let two = [
            osm(1, &[("railway", "tram")], &[(0.0, 0.0), (80.0, 0.0)]),
            osm(
                2,
                &[("railway", "tram"), ("embankment", "yes")],
                &[(80.0, 0.0), (120.0, 0.0)],
            ),
            osm(3, &[("railway", "tram")], &[(120.0, 0.0), (120.0, 0.0)]),
        ];
        let got: Vec<_> = level_stretches(&two, p).iter().map(lv).collect();
        assert_eq!(got, vec![(0, 120, Level::Street, Level::Street)]);
        assert!(level_stretches(&[], p).is_empty());
    }

    #[test]
    fn a_short_approach_is_shared_and_borrows_from_the_tunnel() {
        // 8 m down needs 8 / 0.07 + 35 = 149.3 m. 100 m of street between two tunnels gives each
        // ramp 50 m; the rest comes from the tunnels, which are long enough.
        let p = crate::params::defaults().mode(RailMode::Tram);
        let t = [("railway", "tram"), ("tunnel", "yes")];
        let ways = [
            osm(1, &t, &[(0.0, 0.0), (400.0, 0.0)]),
            osm(2, &[("railway", "tram")], &[(400.0, 0.0), (500.0, 0.0)]),
            osm(3, &t, &[(500.0, 0.0), (900.0, 0.0)]),
        ];
        let st = level_stretches(&ways, p);
        let ramps: Vec<_> = st.iter().filter(|r| r.is_ramp()).collect();
        assert_eq!(ramps.len(), 2);
        let need = 8.0 / 0.07 + 35.0;
        for r in &ramps {
            assert!((r.to_m - r.from_m - need).abs() < 0.01);
            assert!((r.gradient_permille - 70.0).abs() < 1e-9);
        }
        assert!((ramps[0].to_m - 450.0).abs() < 0.01);
        assert!((ramps[1].from_m - 450.0).abs() < 0.01);
        // Stretches follow each other without gaps.
        for w in st.windows(2) {
            assert!((w[0].to_m - w[1].from_m).abs() < 1e-6);
        }
        assert!((st.last().unwrap().to_m - 900.0).abs() < 0.01);
    }

    #[test]
    fn a_chain_too_short_for_the_ramp_is_steeper() {
        let p = crate::params::defaults().mode(RailMode::Tram);
        let ways = [
            osm(1, &[("railway", "tram")], &[(0.0, 0.0), (40.0, 0.0)]),
            osm(
                2,
                &[("railway", "tram"), ("bridge", "yes")],
                &[(40.0, 0.0), (80.0, 0.0)],
            ),
        ];
        let st = level_stretches(&ways, p);
        let got: Vec<_> = st.iter().map(lv).collect();
        assert_eq!(got, vec![(0, 80, Level::Street, Level::Elevated)]);
        assert!(st[0].gradient_permille > 70.0);
    }
}
