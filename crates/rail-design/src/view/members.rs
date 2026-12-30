//! The members of the railway drawing view outside its map layers: the stations, tracks, switches,
//! findings, crossings, signals and the rest the side panels and the editor read, and the view's JSON
//! text before and after its layers.

use super::cache::Feature;
use super::{cache, Layers};
use crate::design::Design;
use crate::geom::P2;
use crate::issue::Severity;
use crate::model::TrackUse;
use crate::params::defaults;
use serde_json::{json, Map, Value};

/// A member of the view outside its layers: its value as JSON text, or a list's entries as JSON
/// text each (sent entry by entry, see [`super::ViewSent`]).
pub(super) enum Member {
    Whole(String),
    List(Vec<Feature>),
}

/// Purpose: write a member as `"key":value`.
pub(super) fn write_member(out: &mut String, key: &str, v: &Member) {
    out.push_str(&Value::String(key.to_string()).to_string());
    out.push(':');
    match v {
        Member::Whole(text) => out.push_str(text),
        Member::List(entries) => {
            out.push('[');
            for (i, e) in entries.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&e.text);
            }
            out.push(']');
        }
    }
}

/// Purpose: a list member's entries from JSON values.
fn list(values: Vec<Value>) -> Member {
    Member::List(
        values
            .into_iter()
            .map(|v| Feature::new(v.to_string()))
            .collect(),
    )
}

/// Purpose: the view's members outside its layers.
/// Inputs: the design, the layers drawn (for the projection and the cache of the tracks' text),
/// and the connection points, changeover points, signals and edit handles the drawing listed.
/// Outputs: the members in alphabetical order (the order `serde_json` writes an object in), each
/// list entry by entry.
/// Side effects: the cache keeps the coordinates and entries of the tracks' text.
pub(super) fn members(
    dz: &Design,
    ly: &mut Layers<'_>,
    conn_out: Vec<Value>,
    changeovers: Vec<Value>,
    signal_list: Vec<Feature>,
    handles: Vec<Value>,
) -> Vec<(&'static str, Member)> {
    let net = &dz.network;
    let stations: Vec<Value> = dz
        .stations
        .iter()
        .zip(&net.stations)
        .map(|(st, doc)| {
            let layout: Vec<&str> = {
                let mut v = Vec::new();
                let mut plats = st.platforms.iter().peekable();
                let mut tracks = st.tracks.iter().peekable();
                // right to left: platforms and tracks interleave by offset
                loop {
                    match (plats.peek(), tracks.peek()) {
                        (Some(pl), Some(tr)) if pl.n0 < tr.n => {
                            v.push(if pl.island { "I" } else { "S" });
                            plats.next();
                        }
                        (_, Some(_)) => {
                            v.push("│");
                            tracks.next();
                        }
                        (Some(pl), None) => {
                            v.push(if pl.island { "I" } else { "S" });
                            plats.next();
                        }
                        (None, None) => break,
                    }
                }
                v
            };
            json!({
                "id": doc.id, "name": doc.name, "tracks": st.tracks.len(),
                "platform_edges": st.tracks.iter().filter(|t| t.platform_left || t.platform_right).count(),
                "layout": layout.join(" "), "box_length_m": st.end_a(1) - st.end_a(0), "box_width_m": st.half_w * 2.0,
                "platform_height_mm": dz.params_for(dz.station_mode(doc)).platform_height_mm, "lonlat": ly.ll(st.centre),
                "mode": dz.station_mode(doc),
                "shape": station_shape(st, dz.params_for(dz.station_mode(doc))),
                "height": dz.heights.stations.get(&st.id).map(|h| json!({
                    "rail_m": h.rail_m, "ground_min_m": h.ground_min_m, "ground_max_m": h.ground_max_m})),
            })
        })
        .collect();

    // Each track as JSON text.
    let tracks = cache::tracks(dz, ly);

    let drawn_switches: std::collections::HashMap<u32, &crate::model::Switch> =
        dz.network.switches.iter().map(|w| (w.id, w)).collect();
    let switches: Vec<Value> = dz
        .switches
        .iter()
        .map(|s| {
            let mut v = json!({"id": s.id, "track": s.track, "label": s.label, "element": s.element, "kind": s.kind, "length_m": s.s1 - s.s0,
                   "diverging_speed_kmh": s.turnout.diverging_kmh, "crossing_ratio_n": s.turnout.n, "radius_m": s.turnout.radius,
                   "s0": s.s0, "s1": s.s1});
            // The pin a save gives the switch: where it was built, local m, with its chainage (`SwitchPin`).
            let drawn = drawn_switches.get(&s.id).filter(|w| w.kind != crate::model::SwitchKind::Merge);
            if let (Some(w), Some(g)) = (drawn, dz.track(s.track)) {
                let p = crate::geom::at_s(&g.centre, w.s).p;
                v["pin"] = json!({"x": p.x, "y": p.y, "s": w.s});
            }
            v
        })
        .collect();

    let issues: Vec<Value> = dz
        .issues
        .iter()
        .map(|i| {
            let mut v = json!({"severity": i.severity, "text": i.text, "msg": i.msg, "at": i.at.map(|a| ly.ll(a)), "ref_id": i.ref_id});
            // What the editor stores when the planner accepts the finding, and their reason once they did.
            if let (Some(kind), Some(at), Some(track)) = (i.accept, i.at, i.ref_id) {
                v["accept"] = json!({"kind": kind, "track": track, "x": at.x, "y": at.y});
            }
            if let Some(reason) = &i.accepted {
                v["accepted"] = json!(reason);
            }
            if i.grouped {
                v["grouped"] = json!(true);
            }
            v
        })
        .collect();

    let all: Vec<P2> = dz
        .tracks
        .iter()
        .flat_map(|g| g.centre.iter().map(|q| q.p))
        .chain(
            dz.stations
                .iter()
                .flat_map(|s| [0u8, 1].into_iter().map(move |e| s.point(s.end_a(e), 0.0))),
        )
        .collect();
    let bbox = if all.is_empty() {
        Value::Null
    } else {
        let b = crate::geom::BBox::of(all);
        let (sw, ne) = (ly.ll(b.min), ly.ll(b.max));
        json!([sw[0], sw[1], ne[0], ne[1]])
    };

    let counts = json!({
        "errors": dz.issues.iter().filter(|i| i.severity == Severity::Error).count(),
        "warnings": dz.issues.iter().filter(|i| i.severity == Severity::Warning).count(),
        "track_km": dz.tracks.iter().map(|g| g.length * g.ntracks as f64 - g.dropped.iter().chain(&g.merged).map(|d| d[1] - d[0]).sum::<f64>() - g.merged.iter().map(|d| d[1] - d[0]).sum::<f64>()).sum::<f64>() / 1000.0,
        "route_km": dz.tracks.iter().filter(|g| dz.doc_track(g.id).is_some_and(|t| t.usage == TrackUse::Running)).map(|g| g.length).sum::<f64>() / 1000.0,
    });

    let crossings: Vec<Value> = dz.crossings.iter().map(|c| json!({
        "id": c.id, "kind": format!("{:?}", c.kind).to_lowercase(), "tracks": c.tracks, "modes": c.modes,
        "angle_deg": c.angle.to_degrees(), "ratio_n": 1.0 / c.angle.tan().max(1e-6), "lonlat": ly.ll(c.p),
        "single_tracks": c.tracks.iter().all(|t| dz.track(*t).is_some_and(|g| g.ntracks == 1)),
    })).collect();
    let slip_elements: Vec<Value> = defaults()
        .switches
        .iter()
        .filter(|s| matches!(s.element, crate::params::Element::SingleSlip | crate::params::Element::DoubleSlip))
        .filter(|s| dz.switch_choice.uses(&s.id))
        .map(|s| json!({"id": s.id, "label": s.label, "element": s.element, "crossing_ratio_n": s.crossing_ratio_n,
                        "typical_modes": s.typical_modes, "diverging_speed_kmh": s.diverging_speed_kmh}))
        .collect();

    let level_crossings: Vec<Value> = dz
        .level_crossings
        .iter()
        .map(|x| {
            json!({
                "id": x.id, "track": x.track, "mode": x.mode, "street": x.street, "class": x.class,
                "angle_deg": x.angle.to_degrees(), "protection": x.protection, "standard": x.standard, "special_measures": x.special_measures,
                "bus": x.bus, "trolley_wire": x.trolley_wire, "keep_clear_m": x.keep_clear_m, "path": x.path,
                "approach_m": x.approach_m, "lonlat": ly.ll(x.p),
            })
        })
        .collect();

    let street_running: Vec<Value> = dz.street_running.iter().map(|r| json!({
            "id": r.id, "track": r.track, "running": r.running, "speed_limit_kmh": r.speed_limit_kmh,
            "length_m": r.to_m - r.from_m, "street": r.street.name, "class": r.street.class, "bus": r.street.bus,
            "stops": r.stops, "way": r.street.way, "separated": r.separated, "source": r.source,
            "bike_lane": r.street.bike_lane, "traffic_delay_share": r.traffic_delay_share,
            "lonlat": dz.track(r.track).map(|g| ly.ll(crate::geom::at_s(&g.centre, (r.from_m + r.to_m) / 2.0).p)),
        })).collect::<Vec<_>>();

    let existing_joins: Vec<Value> = dz
        .joins
        .iter()
        .map(|j| {
            json!({
                "track": j.track, "end": j.end, "way": j.way, "name": j.name, "railway": j.kind,
                "continues": j.continues, "angle_deg": j.angle_deg, "lonlat": ly.ll(j.p),
            })
        })
        .collect();
    let existing_count = dz.existing.len();
    let slips: Vec<Value> = dz
        .slips
        .iter()
        .map(|s| {
            json!({"crossing": s.crossing, "element": s.element, "kind": s.kind, "tracks": s.tracks,
                   "routes": s.routes.len(), "diverging_speed_kmh": s.diverging_speed_kmh, "ok": s.ok})
        })
        .collect();

    let whole = |v: Value| Member::Whole(v.to_string());
    let mut out: Vec<(&'static str, Member)> = vec![
        ("connections", list(conn_out)),
        ("handles", list(handles)),
        ("stations", list(stations)),
        ("tracks", Member::List(tracks)),
        ("switches", list(switches)),
        ("issues", list(issues)),
        ("params", whole(json!(dz.params))),
        ("train_length_m", whole(json!(dz.train_length))),
        (
            "turnouts",
            whole(json!(turnouts(dz.mode, &dz.switch_choice))),
        ),
        (
            "modes",
            whole(json!(dz
                .modes
                .iter()
                .map(|(m, p)| (
                    m.id().to_string(),
                    json!({"params": p, "turnouts": turnouts(*m, &dz.switch_choice)})
                ))
                .collect::<Map<String, Value>>())),
        ),
        ("crossings", list(crossings)),
        ("changeovers", list(changeovers)),
        ("level_crossings", list(level_crossings)),
        ("signals", Member::List(signal_list)),
        ("street_running", list(street_running)),
        ("existing_joins", list(existing_joins)),
        ("slips", list(slips)),
        ("slip_elements", list(slip_elements)),
        ("existing_count", whole(json!(existing_count))),
        (
            "signals_edited",
            whole(json!(
                net.signals.as_ref().is_some_and(|l| !l.is_empty())
                    || !net.signals_removed.is_empty()
            )),
        ),
        ("signals_removed", whole(json!(net.signals_removed.len()))),
        ("counts", whole(counts)),
        ("bbox", whole(bbox)),
    ];
    // In alphabetical order, as `serde_json` writes an object.
    out.sort_by(|a, b| a.0.cmp(b.0));
    out
}

/// Purpose: a mode's catalogue turnouts the project uses, for the panel.
fn turnouts(m: crate::params::RailMode, choice: &crate::params::SwitchChoice) -> Vec<Value> {
    defaults()
        .turnouts_for(m)
        .iter()
        .filter(|s| choice.uses(&s.id))
        .map(|s| {
            json!({
                "id": s.id, "label": s.label, "radius_m": s.radius_m, "crossing_ratio_n": s.crossing_ratio_n,
                "diverging_speed_kmh": s.diverging_speed_kmh, "total_length_m": s.total_length_m, "length_a_m": s.length_a_m,
            })
        })
        .collect()
}

/// Purpose: what the station panel shows about a station's curve and ends, with the limits its grips
/// keep to. Output: JSON (radii in m, the door gap in mm; infinite radii as null).
fn station_shape(st: &crate::station::StationGeo, p: &crate::params::ModeParams) -> Value {
    let fin = |r: f64| {
        if r.is_finite() {
            json!(rd1(r))
        } else {
            Value::Null
        }
    };
    let (taper_min, taper_auto) = crate::station::taper_bounds(p, st.max_delta);
    let ends: Vec<Value> = st
        .ends
        .iter()
        .map(|e| {
            json!({"taper": e.taper, "past_platform_m": rd1(e.reach - st.platform_half),
                   "radius_m": fin(e.radius), "into_platform_m": rd1((st.platform_half - e.start).max(0.0))})
        })
        .collect();
    json!({
        "curve_radius_m": if st.k == 0.0 { Value::Null } else { json!(rd1(1.0 / st.k)) },
        "platform_radius_m": fin(st.platform_radius_m()),
        "door_gap_mm": st.curve_gap_mm().round(),
        "usable_platform_m": rd1(st.usable_platform_m()),
        "platform_length_m": rd1(2.0 * st.platform_half),
        "can_taper": st.max_delta > 0.0,
        "max_delta_m": st.max_delta,
        "ends": ends,
        "taper_min_m": rd1(taper_min),
        "taper_auto_m": rd1(taper_auto),
        "min_radius_m": p.min_radius_m,
        "recommended_radius_m": p.recommended_radius_m,
        "platform_min_radius_m": p.platform_min_radius_m,
        "half_width_m": rd1(st.half_w),
        "inner_offset_m": rd1(st.tracks.iter().map(|t| t.n.abs()).fold(0.0, f64::max)),
    })
}

/// Purpose: a number rounded to 0.1.
fn rd1(x: f64) -> f64 {
    (x * 10.0).round() / 10.0
}
