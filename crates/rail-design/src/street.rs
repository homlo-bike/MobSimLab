//! Streets and level crossings: where street-level railway track crosses a street that road
//! vehicles use (buses, BRT, trolleybuses, depot runs, cars), or a footpath or cycle path.
//!
//! Streets are not part of the railway document. They come from OpenStreetMap, the same tiles the
//! street line tool routes on (ADR-0031), and are passed to [`crate::design::build_with_streets`].
//! A street on a bridge, in a tunnel or on another `layer` is grade separated and never forms a
//! level crossing.
//!
//! Every level crossing gets a stable id `lc{track}-{way}-{n}` (the track id, the OSM way id and
//! its number along that track), the zone a train and a road vehicle each occupy, the stop lines
//! road vehicles must keep clear of, and the approach distance at which the crossing closes.
//! Values come from the assumption library (`level_crossing.*`, `street.*`, `crossing.clearance_m`).

use crate::design::Design;
use crate::geom::{poly_cross, BBox, Sample, P2};
use crate::issue::{msg, Issue, Msg};
use crate::model::Level;
use crate::params::defaults;
use crate::params::{ModeParams, RailMode};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// A street from OpenStreetMap (one OSM way).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct Street {
    /// OSM way id.
    pub way: i64,
    /// Street name (`name`, else `ref`), empty when unnamed.
    #[serde(default)]
    pub name: String,
    /// OSM `highway` value.
    pub class: String,
    /// Lanes (`lanes`), when tagged.
    #[serde(default)]
    pub lanes: Option<f64>,
    /// Carriageway width (`width`), m, when tagged.
    #[serde(default)]
    pub width_m: Option<f64>,
    /// One-way street.
    #[serde(default)]
    pub oneway: bool,
    /// Height layer: 0 at ground; positive on a bridge, negative in a tunnel.
    #[serde(default)]
    pub layer: i8,
    /// Trolleybus overhead wire along the street (`trolley_wire`).
    #[serde(default)]
    pub trolley_wire: bool,
    /// Bus route or bus access (`bus`/`psv` designated, `busway`), for information.
    #[serde(default)]
    pub bus: bool,
    /// Speed limit (`maxspeed`), km/h, when tagged with a number.
    #[serde(default)]
    pub maxspeed_kmh: Option<f64>,
    /// Walking pace only: a living street, a pedestrian zone or `maxspeed=walk`.
    #[serde(default)]
    pub walking_pace: bool,
    /// A bike lane or cycle track along the street.
    #[serde(default)]
    pub bike_lane: bool,
    /// A bus lane along the street.
    #[serde(default)]
    pub bus_lane: bool,
    /// The tram or bus lane is separated from the traffic by a kerb, barrier or track bed (set
    /// in the GIS tab; `mobsimlab:separated`).
    #[serde(default)]
    pub separated: bool,
    /// How a tram shares the street, when the planner set it in the GIS tab
    /// (`mobsimlab:tram`); otherwise inferred from the street's width.
    #[serde(default)]
    pub tram: Option<TramShare>,
    /// The planner set the street up in the GIS tab (`mobsimlab:setup`).
    #[serde(default)]
    pub setup: bool,
    /// A footpath or cycle path without motor traffic, and who uses it; None for a road.
    #[serde(default)]
    pub path: Option<PathUse>,
    /// Shape, `[lon, lat]` degrees.
    pub coords: Vec<[f64; 2]>,
}

/// Who uses a footpath or cycle path.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PathUse {
    /// People on foot.
    Foot,
    /// Cyclists.
    Cycle,
    /// Both.
    FootCycle,
}

impl PathUse {
    /// Purpose: whether cyclists use the path.
    pub fn cycle(self) -> bool {
        matches!(self, PathUse::Cycle | PathUse::FootCycle)
    }
    /// Purpose: the users as a message (shown in the user's language).
    pub fn label_msg(self) -> Msg {
        Msg::new(match self {
            PathUse::Foot => "rail.street.users.foot",
            PathUse::Cycle => "rail.street.users.cycle",
            PathUse::FootCycle => "rail.street.users.foot_cycle",
        })
    }
    /// Purpose: the users in words ("people on foot and cyclists").
    pub fn label(self) -> &'static str {
        match self {
            PathUse::Foot => "people on foot",
            PathUse::Cycle => "cyclists",
            PathUse::FootCycle => "people on foot and cyclists",
        }
    }
}

/// Path classes without motor traffic that form level crossings with the track.
const PATH_CLASSES: [&str; 4] = ["footway", "cycleway", "path", "bridleway"];

/// Purpose: who uses a path way, from its class and its `foot` / `bicycle` tags.
fn path_use(class: &str, tags: &BTreeMap<String, String>) -> Option<PathUse> {
    let allowed = |k: &str, default: bool| match tags.get(k).map(String::as_str) {
        Some("no" | "private" | "dismount") => false,
        Some(_) => true,
        None => default,
    };
    let (foot, cycle) = match class {
        "footway" | "bridleway" => (allowed("foot", true), allowed("bicycle", false)),
        "cycleway" => (allowed("foot", false), allowed("bicycle", true)),
        _ => (allowed("foot", true), allowed("bicycle", true)),
    };
    match (foot, cycle) {
        (true, true) => Some(PathUse::FootCycle),
        (true, false) => Some(PathUse::Foot),
        (false, true) => Some(PathUse::Cycle),
        (false, false) => None,
    }
}

/// How a tram shares the street, as the planner sets it in the GIS tab.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TramShare {
    /// Own lane (reserved track); road traffic drives beside it.
    OwnLane,
    /// Road traffic drives on the track.
    Mixed,
}

/// Pedestrian zones: trams may run through them (street running), but they are no level
/// crossings for road vehicles.
const PEDESTRIAN: &str = "pedestrian";

/// Road classes used by motor vehicles. Footways, cycleways and paths are not included.
const ROAD_CLASSES: [&str; 18] = [
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
    "tertiary",
    "tertiary_link",
    "unclassified",
    "residential",
    "living_street",
    "service",
    "busway",
    "bus_guideway",
    "road",
    "track",
];

fn yes(v: Option<&String>) -> bool {
    v.is_some_and(|v| matches!(v.as_str(), "yes" | "true" | "1" | "designated"))
}

/// Purpose: a numeric OSM `maxspeed` in km/h (`50`, `30 mph`); None for `walk`, `none` and
/// country codes such as `DE:urban`.
fn maxspeed(v: Option<&String>) -> Option<f64> {
    let v = v?;
    let n = number(Some(v))?;
    Some(if v.contains("mph") { n * 1.609_344 } else { n })
}

fn number(v: Option<&String>) -> Option<f64> {
    let v = v?.trim();
    let n: String = v
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    n.parse().ok().filter(|x: &f64| *x > 0.0)
}

/// Purpose: a street from an OSM way's tags and shape: a road used by motor vehicles, a
/// pedestrian zone, or a footpath or cycle path (`path` set). None for other ways and ways too
/// short to cross anything.
pub fn street_from_osm(
    way: i64,
    tags: &BTreeMap<String, String>,
    coords: Vec<[f64; 2]>,
) -> Option<Street> {
    let class = tags.get("highway")?;
    let path = if PATH_CLASSES.contains(&class.as_str()) {
        Some(path_use(class, tags)?)
    } else {
        None
    };
    if !(ROAD_CLASSES.contains(&class.as_str()) || class == PEDESTRIAN || path.is_some())
        || coords.len() < 2
    {
        return None;
    }
    if tags.get("area").is_some_and(|v| v == "yes") {
        return None;
    }
    let mut layer: i8 = tags
        .get("layer")
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(0);
    let bridge = tags.get("bridge").is_some_and(|v| v != "no");
    let tunnel = tags
        .get("tunnel")
        .is_some_and(|v| v != "no" && v != "building_passage");
    if bridge {
        layer = layer.max(1);
    }
    if tunnel {
        layer = layer.min(-1);
    }
    Some(Street {
        way,
        name: tags
            .get("name")
            .or_else(|| tags.get("ref"))
            .cloned()
            .unwrap_or_default(),
        class: class.clone(),
        lanes: number(tags.get("lanes")),
        width_m: number(tags.get("width")),
        oneway: yes(tags.get("oneway")) || class == "motorway",
        layer,
        trolley_wire: yes(tags.get("trolley_wire"))
            || yes(tags.get("trolley_wire:forward"))
            || yes(tags.get("trolley_wire:backward")),
        bus: class == "busway"
            || yes(tags.get("bus"))
            || yes(tags.get("psv"))
            || tags.get("busway").is_some(),
        maxspeed_kmh: maxspeed(tags.get("maxspeed")),
        walking_pace: matches!(class.as_str(), "living_street" | "pedestrian")
            || tags
                .get("maxspeed")
                .is_some_and(|v| v.contains("walk") || v.contains("living_street")),
        bike_lane: [
            "cycleway",
            "cycleway:both",
            "cycleway:left",
            "cycleway:right",
        ]
        .iter()
        .any(|k| {
            tags.get(*k).is_some_and(|v| {
                matches!(
                    v.as_str(),
                    "lane" | "track" | "opposite_lane" | "opposite_track" | "share_busway"
                )
            })
        }) || tags.keys().any(|k| k.starts_with("cycleway:lanes"))
            || yes(tags.get("bicycle_road")),
        bus_lane: matches!(class.as_str(), "busway" | "bus_guideway")
            || ["busway", "busway:left", "busway:right", "busway:both"]
                .iter()
                .any(|k| {
                    tags.get(*k)
                        .is_some_and(|v| v == "lane" || v == "opposite_lane")
                })
            || tags.keys().any(|k| {
                k.starts_with("bus:lanes")
                    || k.starts_with("lanes:bus")
                    || k.starts_with("lanes:psv")
            }),
        separated: tags.get("mobsimlab:separated").is_some_and(|v| v == "yes"),
        tram: match tags.get("mobsimlab:tram").map(String::as_str) {
            Some("own_lane") => Some(TramShare::OwnLane),
            Some("mixed") => Some(TramShare::Mixed),
            _ => None,
        },
        setup: tags.get("mobsimlab:setup").is_some_and(|v| v == "yes"),
        path,
        coords,
    })
}

/// How a level crossing is protected.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Protection {
    /// Barriers and lights close the street before a train (ballasted railway track).
    Barriers,
    /// Traffic signals stop road traffic for the tram (track embedded in the street).
    TrafficSignals,
    /// A footpath or cycle path: lights with pedestrian gates or a maze close it before a train.
    PathGates,
    /// A footpath or cycle path over tram or light rail track: a marked crossing with warning
    /// signs, where people look out for the tram.
    Marked,
}

/// A street-level track crossing a street.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LevelCrossing {
    /// Stable id `lc{track}-{way}-{n}`.
    pub id: String,
    /// Track (alignment) id.
    pub track: u32,
    /// Railway system of the track.
    pub mode: RailMode,
    /// Chainage on the track's centre line, m.
    #[serde(rename = "chainage_m")]
    pub s: f64,
    /// Where, local metres.
    #[serde(skip)]
    pub p: P2,
    /// Angle between track and street, rad (0..π/2).
    #[serde(skip)]
    pub angle: f64,
    /// Unit direction of the street at the crossing.
    #[serde(skip)]
    pub street_dir: P2,
    /// OSM way id of the street.
    pub way: i64,
    /// Street name.
    pub street: String,
    /// OSM `highway` class.
    pub class: String,
    /// Distance along the OSM way from its first node, m.
    pub street_offset_m: f64,
    /// Carriageway width used, m.
    pub street_width_m: f64,
    /// Barriers or traffic signals.
    pub protection: Protection,
    /// Half the length of track covered by the street, each side of the crossing point, m.
    pub rail_zone_m: f64,
    /// Distance along the street from the crossing point to each stop line, m: road vehicles
    /// wait behind it and must not stop between the stop lines.
    pub keep_clear_m: f64,
    /// Line speed over the crossing, km/h.
    pub line_speed_kmh: f64,
    /// Warning time before a train arrives, s.
    pub warning_time_s: f64,
    /// Distance before the crossing where an approaching train starts the warning, m.
    pub approach_m: f64,
    /// How long one train closes the street, with the assumed service until a timetable exists.
    pub road_closure: RoadClosure,
    /// A trolleybus wire runs along the street.
    pub trolley_wire: bool,
    /// Buses use the street (bus lane, busway or bus access tagged).
    pub bus: bool,
    /// A footpath or cycle path, and who uses it; null for a street with road traffic.
    pub path: Option<PathUse>,
    /// The crossing meets the usual rules for level crossings.
    pub standard: bool,
    /// Why it does not, and so needs special safety measures: `mode` (a railway system that
    /// normally has none), `third_rail`, `motorway`, `line_speed`.
    pub special_measures: Vec<&'static str>,
}

/// How long one train closes the street at a level crossing, and how often trains are assumed
/// to pass until a timetable gives the real times (the street line tool's expected wait).
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct RoadClosure {
    /// Train length assumed: the mode's usual platform length, m.
    pub train_length_m: f64,
    /// From the train clearing the rail zone until road traffic may go, s.
    pub reopen_s: f64,
    /// Street closed per train at line speed: warning time + (rail zone + train length) / line
    /// speed + reopen time, s.
    pub closure_s: f64,
    /// Trains over the crossing per hour in the peak, both directions, from the longest peak
    /// headway of a line of the mode (`timetable.policy_headway_peak_min`).
    pub assumed_trains_per_hour_peak: f64,
    /// The same off-peak (`timetable.policy_headway_offpeak_min`).
    pub assumed_trains_per_hour_off_peak: f64,
}

impl RoadClosure {
    /// Purpose: the closure of one train at line speed and the assumed service for a mode.
    pub fn new(p: &ModeParams, warning_s: f64, rail_zone_m: f64, line_speed_kmh: f64) -> Self {
        let v = line_speed_kmh.max(5.0) / 3.6;
        let train_length_m = p.platform_length_m;
        let reopen_s = p.level_crossing_reopen_s;
        let per_hour = |min: f64| if min > 0.0 { 2.0 * 60.0 / min } else { 0.0 };
        RoadClosure {
            train_length_m,
            reopen_s,
            closure_s: warning_s + (rail_zone_m + train_length_m) / v + reopen_s,
            assumed_trains_per_hour_peak: per_hour(p.policy_headway_peak_min),
            assumed_trains_per_hour_off_peak: per_hour(p.policy_headway_offpeak_min),
        }
    }
}

/// Street drawn in local metres.
struct Local<'a> {
    st: &'a Street,
    pts: Vec<P2>,
    cum: Vec<f64>,
    bbox: BBox,
}

fn coarse(c: &[Sample]) -> Vec<Sample> {
    let k = (c.len() / 600).max(1);
    let mut v: Vec<Sample> = c.iter().step_by(k).copied().collect();
    if let Some(l) = c.last() {
        if v.last() != Some(l) {
            v.push(*l);
        }
    }
    v
}

/// Purpose: find the level crossings between the design's tracks and the streets, add them to
/// the design with their checks (errors, warnings and one line of information each).
/// Side effects: fills `dz.level_crossings` and appends to `dz.issues`.
pub fn level_crossings(dz: &mut Design, streets: &[Street]) {
    let local: Vec<Local> = streets
        .iter()
        .filter(|s| s.layer == 0 && s.class != PEDESTRIAN)
        .map(|st| {
            let pts: Vec<P2> = st
                .coords
                .iter()
                .map(|c| dz.proj.to_xy(c[0], c[1]))
                .collect();
            let mut cum = vec![0.0];
            for w in pts.windows(2) {
                cum.push(cum.last().unwrap() + w[0].dist(w[1]));
            }
            let bbox = BBox::of(pts.iter().copied());
            Local { st, pts, cum, bbox }
        })
        .collect();
    let mut out: Vec<LevelCrossing> = Vec::new();
    let mut iss: Vec<Issue> = Vec::new();
    let supply = &defaults().supply_systems;
    for g in &dz.tracks {
        let Some(t) = dz.doc_track(g.id) else {
            continue;
        };
        let mode = dz.track_mode(g.id);
        let p = dz.params_for(mode);
        let embedded = dz.embedded(t);
        let (third_rail, overhead) = (dz.third_rail(t), dz.overhead(t));
        let c = coarse(&g.centre);
        let cp: Vec<P2> = c.iter().map(|q| q.p).collect();
        let tb = BBox::of(cp.iter().copied());
        let min_angle = p.level_crossing_min_angle_deg.to_radians();
        let speeds = dz.speeds.get(&g.id);
        for l in &local {
            if !tb.overlaps(&l.bbox, 1.0) {
                continue;
            }
            let st = l.st;
            let mut hits = Vec::new();
            poly_cross(&cp, &l.pts, |h, i, j| hits.push((h, i, j)));
            for (h, i, j) in hits {
                let s = c[i].s + (c[i + 1].s - c[i].s) * h.t;
                if s < 0.5 || s > g.length - 0.5 {
                    continue;
                }
                // A street split into two ways at the crossing gives the same point twice.
                if out.iter().any(|x| x.track == g.id && x.p.dist(h.p) < 2.0) {
                    continue;
                }
                let order = g.order_at(s);
                let level = g.level_at(s);
                let name: Msg = if !st.name.is_empty() {
                    msg!("rail.street.named", name = st.name.clone())
                } else if st.path.is_some() {
                    msg!("rail.street.unnamed_path", class = street_class(&st.class))
                } else {
                    msg!(
                        "rail.street.unnamed_street",
                        class = street_class(&st.class)
                    )
                };
                if level.is_none() && order == Level::Street.order() {
                    iss.push(Issue::error(
                        msg!("rail.street.crosses_ramp", name = name.clone()),
                        Some(h.p),
                        g.id,
                    ));
                    continue;
                }
                if level.is_none() {
                    // On the part of a ramp that belongs to a tunnel or a bridge.
                    continue;
                }
                if level != Some(Level::Street) {
                    continue;
                }
                // A tram embedded in the street and meeting it at a flat angle runs along it.
                if mode.street_running() && embedded && h.angle < min_angle {
                    continue;
                }
                let deg = h.angle.to_degrees();
                let (sin, cos) = (h.angle.sin().max(0.05), h.angle.cos());
                let lanes = st.lanes.unwrap_or(if st.oneway {
                    (p.street_lanes / 2.0).max(1.0)
                } else {
                    p.street_lanes
                });
                let width = st.width_m.unwrap_or(if st.path.is_some() {
                    p.level_crossing_path_width_m
                } else {
                    lanes * p.street_lane_width_m
                });
                // The track's swept zone: both lines of a double track plus half the clearance
                // marker distance outside each.
                let ext = g.spacing_at(s) / 2.0 + p.clearance_marker_m / 2.0;
                let rail_zone = width / 2.0 / sin + ext * cos / sin;
                let keep_clear = (ext + p.road_stop_clearance_m) / sin + width / 2.0 * cos / sin;
                let line_speed = speeds
                    .and_then(|sp| {
                        let k = sp.s.iter().position(|x| *x >= s)?;
                        sp.limit.get(k).copied()
                    })
                    .unwrap_or(p.design_speed_kmh);
                let warning = p.level_crossing_warning_time_s;
                let protection = match (st.path, embedded) {
                    (Some(_), _) if mode.street_running() => Protection::Marked,
                    (Some(_), _) => Protection::PathGates,
                    (None, true) => Protection::TrafficSignals,
                    (None, false) => Protection::Barriers,
                };
                // Crossings outside the usual rules are possible with special safety measures,
                // so they are warnings that say which measures, not errors.
                let mut special: Vec<(&'static str, Msg)> = Vec::new();
                if p.level_crossing_permitted == "no" {
                    special.push((
                        "mode",
                        if st.path.is_some() {
                            msg!(
                                "rail.street.mode_no_crossing_path",
                                mode = mode.label_msg(),
                                name = name.clone()
                            )
                        } else {
                            msg!(
                                "rail.street.mode_no_crossing_street",
                                mode = mode.label_msg(),
                                name = name.clone()
                            )
                        },
                    ));
                }
                if third_rail {
                    special.push((
                        "third_rail",
                        msg!("rail.street.third_rail", name = name.clone()),
                    ));
                }
                if matches!(st.class.as_str(), "motorway" | "motorway_link") {
                    special.push((
                        "motorway",
                        msg!("rail.street.motorway", name = name.clone()),
                    ));
                }
                if line_speed > p.level_crossing_max_speed_kmh + 0.5 {
                    special.push((
                        "line_speed",
                        msg!(
                            "rail.street.line_speed",
                            name = name.clone(),
                            speed = format!("{line_speed:.0} km/h"),
                            limit = format!("{:.0} km/h", p.level_crossing_max_speed_kmh)
                        ),
                    ));
                }
                let standard = special.is_empty();
                let special_measures: Vec<&'static str> = special.iter().map(|x| x.0).collect();
                iss.extend(
                    special
                        .into_iter()
                        .map(|(_, m)| Issue::warning(m, Some(h.p), g.id)),
                );
                let cycle_angle = p.level_crossing_cycle_min_angle_deg;
                if st.path.is_some_and(|u| u.cycle()) && deg < cycle_angle {
                    iss.push(Issue::warning(
                        msg!(
                            "rail.street.cycle_angle",
                            name = name.clone(),
                            angle = format!("{deg:.0}°"),
                            limit = format!("{cycle_angle:.0}°")
                        ),
                        Some(h.p),
                        g.id,
                    ));
                } else if !(mode.street_running() && embedded) && h.angle < min_angle {
                    iss.push(Issue::warning(
                        msg!(
                            "rail.street.flat_angle",
                            name = name.clone(),
                            angle = format!("{deg:.0}°"),
                            limit = format!("{:.0}°", p.level_crossing_min_angle_deg)
                        ),
                        Some(h.p),
                        g.id,
                    ));
                }
                if st.trolley_wire && overhead {
                    let sys = supply.get(&p.electrification);
                    let label = sys.map_or(p.electrification.clone(), |s| s.label.clone());
                    if sys.is_some_and(|s| s.current == "ac") {
                        iss.push(Issue::warning(
                            msg!(
                                "rail.street.trolley_ac",
                                name = name.clone(),
                                system = label.clone()
                            ),
                            Some(h.p),
                            g.id,
                        ));
                    } else {
                        iss.push(Issue::warning(
                            msg!(
                                "rail.street.trolley_dc",
                                name = name.clone(),
                                system = label.clone()
                            ),
                            Some(h.p),
                            g.id,
                        ));
                    }
                }
                {
                    let how = match protection {
                        Protection::Barriers => msg!(
                            "rail.street.how.barriers",
                            warning = format!("{warning:.0} s"),
                            distance = format!("{:.0} m", warning * line_speed / 3.6),
                            speed = format!("{line_speed:.0} km/h")
                        ),
                        Protection::TrafficSignals => msg!("rail.street.how.traffic_signals"),
                        Protection::PathGates => {
                            msg!(
                                "rail.street.how.path_gates",
                                warning = format!("{warning:.0} s")
                            )
                        }
                        Protection::Marked => msg!("rail.street.how.marked"),
                    };
                    let text = match st.path {
                        Some(u) => msg!(
                            "rail.street.path_crossing",
                            name = name.clone(),
                            users = u.label_msg(),
                            angle = format!("{deg:.0}°"),
                            how = how,
                            distance = format!("{keep_clear:.1} m")
                        ),
                        None => msg!(
                            "rail.street.level_crossing",
                            name = name.clone(),
                            angle = format!("{deg:.0}°"),
                            how = how,
                            distance = format!("{keep_clear:.1} m")
                        ),
                    };
                    iss.push(Issue::info(text, Some(h.p), Some(g.id)));
                }
                let n = out
                    .iter()
                    .filter(|x| x.track == g.id && x.way == st.way)
                    .count();
                let off = l.cum[j] + l.pts[j].dist(h.p);
                out.push(LevelCrossing {
                    id: format!("lc{}-{}-{n}", g.id, st.way),
                    track: g.id,
                    mode,
                    s,
                    p: h.p,
                    angle: h.angle,
                    street_dir: l.pts[j + 1].sub(l.pts[j]).unit(),
                    way: st.way,
                    street: st.name.clone(),
                    class: st.class.clone(),
                    street_offset_m: off,
                    street_width_m: width,
                    protection,
                    rail_zone_m: rail_zone,
                    keep_clear_m: keep_clear,
                    line_speed_kmh: line_speed,
                    warning_time_s: warning,
                    approach_m: warning * line_speed / 3.6,
                    road_closure: RoadClosure::new(p, warning, rail_zone, line_speed),
                    trolley_wire: st.trolley_wire,
                    bus: st.bus,
                    path: st.path,
                    standard,
                    special_measures,
                });
            }
        }
    }
    out.sort_by(|a, b| a.track.cmp(&b.track).then(a.s.total_cmp(&b.s)));
    dz.level_crossings = out;
    dz.issues.extend(iss);
}

/// Purpose: a street's OpenStreetMap class as a message, or its words when the class is not a common one.
pub(crate) fn street_class(class: &str) -> engine_msg::Arg {
    if STREET_CLASSES.contains(&class) {
        Msg::new(&format!("osm.highway.{class}")).into()
    } else {
        class.replace('_', " ").into()
    }
}

/// OpenStreetMap street and path classes the messages name in the user's language.
const STREET_CLASSES: [&str; 22] = [
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
    "tertiary",
    "tertiary_link",
    "unclassified",
    "residential",
    "living_street",
    "service",
    "pedestrian",
    "track",
    "road",
    "busway",
    "footway",
    "cycleway",
    "path",
    "bridleway",
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::design::build_with_streets;
    use crate::issue::Severity;
    use crate::model::{Anchor, Bed, Network, Power, Track, TrackUse};
    use crate::proj::LocalTm;

    const ORIGIN: [f64; 2] = [7.0, 50.9];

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
            usage: TrackUse::Storage,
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
        });
        net
    }

    /// A street through the origin at `deg` degrees to the track.
    fn street(class: &str, deg: f64, tags: &[(&str, &str)]) -> Street {
        let proj = LocalTm::new(ORIGIN[0], ORIGIN[1]);
        let d = P2::dir(deg.to_radians());
        let mut t: BTreeMap<String, String> = tags
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        t.insert("highway".into(), class.into());
        t.insert("name".into(), "Mill Lane".into());
        let coords = vec![proj.to_lonlat(d.mul(-80.0)), proj.to_lonlat(d.mul(80.0))];
        street_from_osm(42, &t, coords).expect("a road")
    }

    fn errors(dz: &Design) -> Vec<&str> {
        issues(dz, Severity::Error)
    }

    fn issues(dz: &Design, sev: Severity) -> Vec<&str> {
        dz.issues
            .iter()
            .filter(|i| i.severity == sev)
            .map(|i| i.text.as_str())
            .collect()
    }

    #[test]
    fn a_regional_line_crossing_a_street_gets_a_level_crossing_with_barriers() {
        let dz = build_with_streets(
            &line(RailMode::RegionalRail, Level::Street),
            None,
            &[street("residential", 90.0, &[])],
        );
        assert!(errors(&dz).is_empty(), "{:?}", errors(&dz));
        let x = &dz.level_crossings[0];
        assert_eq!(x.id, "lc1-42-0");
        assert_eq!(x.protection, Protection::Barriers);
        assert!((x.s - 400.0).abs() < 1.0, "{}", x.s);
        assert!((x.street_offset_m - 80.0).abs() < 0.5);
        // Storage track runs at 25 km/h: 25 s of warning start about 174 m before.
        assert!(
            (x.approach_m - 25.0 * 25.0 / 3.6).abs() < 1.0,
            "{}",
            x.approach_m
        );
        assert!(x.keep_clear_m > x.street_width_m / 2.0);
    }

    #[test]
    fn metro_motorways_and_streets_on_bridges() {
        let dz = build_with_streets(
            &line(RailMode::Metro, Level::Street),
            None,
            &[street("residential", 90.0, &[])],
        );
        // Possible with special safety measures: a warning that says which, not an error.
        assert!(errors(&dz).is_empty(), "{:?}", errors(&dz));
        assert!(issues(&dz, Severity::Warning)
            .iter()
            .any(|e| e.contains("normally have no level crossings")));
        let x = &dz.level_crossings[0];
        assert!(!x.standard);
        assert!(x.special_measures.contains(&"mode"));
        let dz = build_with_streets(
            &line(RailMode::RegionalRail, Level::Street),
            None,
            &[street("motorway", 90.0, &[])],
        );
        assert!(issues(&dz, Severity::Warning)
            .iter()
            .any(|e| e.contains("motorway")));
        assert_eq!(dz.level_crossings[0].special_measures, vec!["motorway"]);
        let dz = build_with_streets(
            &line(RailMode::RegionalRail, Level::Street),
            None,
            &[street("primary", 90.0, &[("bridge", "yes")])],
        );
        assert!(dz.level_crossings.is_empty());
        let dz = build_with_streets(
            &line(RailMode::RegionalRail, Level::Underground),
            None,
            &[street("primary", 90.0, &[])],
        );
        assert!(dz.level_crossings.is_empty());
        let mut fast = line(RailMode::LongDistanceRail, Level::Street);
        fast.tracks[0].usage = TrackUse::Running;
        let dz = build_with_streets(&fast, None, &[street("residential", 90.0, &[])]);
        assert!(
            issues(&dz, Severity::Warning)
                .iter()
                .any(|e| e.contains("above the usual limit of 160 km/h")),
            "{:?}",
            dz.issues
        );
        assert!(dz.level_crossings[0]
            .special_measures
            .contains(&"line_speed"));
        // Steps are no level crossing (footways and cycle paths are, see below).
        assert!(street_from_osm(
            1,
            &BTreeMap::from([("highway".into(), "steps".into())]),
            vec![[0.0, 0.0], [0.0, 1.0]]
        )
        .is_none());
    }

    #[test]
    fn skewed_crossings_warn_and_trams_running_along_a_street_do_not_cross_it() {
        let dz = build_with_streets(
            &line(RailMode::RegionalRail, Level::Street),
            None,
            &[street("tertiary", 30.0, &[("lanes", "2")])],
        );
        assert!(dz
            .issues
            .iter()
            .any(|i| i.severity == Severity::Warning && i.text.contains("30°")));
        let x = &dz.level_crossings[0];
        // A 30° crossing covers twice the street's half width of track, plus the skew.
        assert!(x.rail_zone_m > x.street_width_m, "{}", x.rail_zone_m);
        let dz = build_with_streets(
            &line(RailMode::Tram, Level::Street),
            None,
            &[street("tertiary", 10.0, &[])],
        );
        assert!(dz.level_crossings.is_empty());
        let dz = build_with_streets(
            &line(RailMode::Tram, Level::Street),
            None,
            &[street("tertiary", 80.0, &[])],
        );
        assert_eq!(dz.level_crossings[0].protection, Protection::TrafficSignals);
    }

    #[test]
    fn footpaths_and_cycle_paths_cross_the_track_too() {
        // A footway over a regional line: lights and pedestrian gates, the default path width.
        let dz = build_with_streets(
            &line(RailMode::RegionalRail, Level::Street),
            None,
            &[street("footway", 90.0, &[])],
        );
        assert!(errors(&dz).is_empty(), "{:?}", errors(&dz));
        let x = &dz.level_crossings[0];
        assert_eq!(x.protection, Protection::PathGates);
        assert_eq!(x.path, Some(PathUse::Foot));
        let p = dz.params_for(RailMode::RegionalRail);
        assert!((x.street_width_m - p.level_crossing_path_width_m).abs() < 1e-9);
        assert!(issues(&dz, Severity::Info)
            .iter()
            .any(|t| t.starts_with("Path crossing with Mill Lane for people on foot")));
        // A shared path over tram track at a flat angle: a marked crossing, and a warning for
        // cyclists' wheels.
        let dz = build_with_streets(
            &line(RailMode::Tram, Level::Street),
            None,
            &[street("path", 50.0, &[])],
        );
        let x = &dz.level_crossings[0];
        assert_eq!(x.protection, Protection::Marked);
        assert_eq!(x.path, Some(PathUse::FootCycle));
        assert!(issues(&dz, Severity::Warning)
            .iter()
            .any(|t| t.contains("bicycle wheel")));
        // Who may use a path follows its tags; a path nobody may use is no crossing.
        let t = |class: &str, tags: &[(&str, &str)]| {
            let m: BTreeMap<String, String> = tags
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .chain([("highway".to_string(), class.to_string())])
                .collect();
            street_from_osm(1, &m, vec![[7.0, 50.9], [7.001, 50.9]]).and_then(|s| s.path)
        };
        assert_eq!(
            t("footway", &[("bicycle", "yes")]),
            Some(PathUse::FootCycle)
        );
        assert_eq!(t("cycleway", &[]), Some(PathUse::Cycle));
        assert_eq!(t("residential", &[]), None);
        assert!(street_from_osm(
            1,
            &[("highway", "path"), ("foot", "no"), ("bicycle", "no")]
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
            vec![[7.0, 50.9], [7.001, 50.9]]
        )
        .is_none());
    }
}
