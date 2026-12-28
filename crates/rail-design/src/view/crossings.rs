//! What the checks find where the railway meets other ways on the map: crossings of two tracks, the
//! system changeover points, level crossings and street running. Only a full build draws them.

use super::{offset_line, Layers};
use crate::design::{CrossingKind, Design};
use crate::geom::{slice, P2};
use crate::model::Level;
use serde_json::{json, Value};

/// Purpose: draw the crossings of two tracks.
/// Inputs: the design and the layers drawn into.
/// Side effects: adds a feature for each to the layers.
pub(super) fn crossings(dz: &Design, ly: &mut Layers<'_>) {
    // Crossings of two tracks come from the checks: drawn with the level crossings, which only a full
    // build makes, so the editor can draw the geometry from a quick build and these from the full one.
    for c in &dz.crossings {
        let kind = match c.kind {
            CrossingKind::Diamond => "diamond",
            CrossingKind::GradeSeparated => "bridge",
            CrossingKind::Clash => "clash",
        };
        ly.point(
            "level_crossings",
            c.p,
            json!({"kind": kind, "z": 4, "ref": c.tracks[1]}),
        );
    }
}

/// Purpose: draw the system changeover points.
/// Inputs: the design and the layers drawn into.
/// Outputs: the changeover points as the view lists them, with the railway systems that join at
/// each.
/// Side effects: adds a marker for each to the layers.
pub(super) fn changeovers(dz: &Design, ly: &mut Layers<'_>) -> Vec<Value> {
    let net = &dz.network;
    // System changeover points, with the railway systems that join at each.
    let mut changeovers = Vec::new();
    for c in &net.changeovers {
        let p = P2::new(c.x, c.y);
        ly.point(
            "markers",
            p,
            json!({"kind": "changeover", "z": 5, "ref": c.id, "name": c.name}),
        );
        changeovers.push(json!({
            "id": c.id, "lonlat": ly.ll(p),
            "joins": crate::design::changeover_modes(dz, c, None),
        }));
    }
    changeovers
}

/// Purpose: draw the level crossings.
/// Inputs: the design and the layers drawn into.
/// Side effects: adds each crossing's street surface, stop lines and barriers to the layers.
pub(super) fn level_crossings(dz: &Design, ly: &mut Layers<'_>) {
    // Level crossings: the street surface across the sleepers (rails stay on top), the stop
    // lines road vehicles wait behind and, where the crossing has them, the barriers.
    for x in &dz.level_crossings {
        let Some(g) = dz.track(x.track) else {
            continue;
        };
        let p = dz.track_params(x.track);
        let ds = x.street_dir;
        let dt = P2::dir(crate::geom::at_s(&g.centre, x.s).h);
        let sin = x.angle.sin().max(0.05);
        // The deck covers the sleepers of every line: half the spacing plus half a sleeper.
        let deck = g.spacing_at(x.s) / 2.0 + (p.gauge_m() + 1.165) / 2.0 + 0.3;
        let (a, b) = (deck / sin, x.street_width_m / 2.0 / sin);
        let corner = |i: f64, j: f64| x.p.add(ds.mul(i * a)).add(dt.mul(j * b));
        let z = Level::Street.order();
        let props = |kind: &str| json!({"kind": kind, "z": z, "ref": x.track, "id": x.id, "standard": x.standard, "path": x.path});
        ly.polygon(
            "level_crossings",
            &[
                corner(-1.0, -1.0),
                corner(1.0, -1.0),
                corner(1.0, 1.0),
                corner(-1.0, 1.0),
            ],
            props("deck"),
        );
        let n = ds.left();
        let half = x.street_width_m / 2.0;
        for k in [-1.0, 1.0] {
            let c = x.p.add(ds.mul(k * x.keep_clear_m));
            ly.line(
                "level_crossings",
                &[c.add(n.mul(-half)), c.add(n.mul(half))],
                props("stop_line"),
            );
            if matches!(
                x.protection,
                crate::street::Protection::Barriers | crate::street::Protection::PathGates
            ) {
                // A half barrier across the lane that approaches the crossing (right-hand
                // traffic), 1 m beyond the stop line.
                let c = x.p.add(ds.mul(k * (x.keep_clear_m - 1.0)));
                let side = n.mul(k);
                ly.line(
                    "level_crossings",
                    &[c.add(side.mul(half)), c],
                    props("barrier"),
                );
            }
        }
    }
}

/// Purpose: draw the street running.
/// Inputs: the design and the layers drawn into.
/// Side effects: adds the edges of each stretch's lane or swept space to the layers.
pub(super) fn street_running(dz: &Design, ly: &mut Layers<'_>) {
    // Street running: the edges of the tram's own lane (solid) or, in mixed traffic, of the
    // space the tram sweeps in the traffic lane (dashed).
    for r in &dz.street_running {
        let Some(g) = dz.track(r.track) else {
            continue;
        };
        if r.running == crate::street_running::Running::PedestrianZone {
            continue;
        }
        let pts = slice(&g.centre, r.from_m, r.to_m);
        let z = Level::Street.order();
        let kind = match r.running {
            crate::street_running::Running::Reserved => "tram_lane",
            _ => "shared_lane",
        };
        for side in [-1.0, 1.0] {
            ly.line(
                "street_running",
                &offset_line(&pts, |_| side * r.tram_lane_m / 2.0),
                json!({"kind": kind, "z": z, "ref": r.track, "id": r.id}),
            );
        }
    }
}
