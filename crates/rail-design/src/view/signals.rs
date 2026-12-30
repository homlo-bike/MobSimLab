//! The existing railways from OpenStreetMap on the map, with the joins of new track to them, and the
//! signals of the effective plan. Only a full build draws them.

use super::cache::{Feature, Fingerprint, SIGNAL_KIND};
use super::Layers;
use crate::design::Design;
use crate::geom::P2;
use serde_json::json;

/// Purpose: draw the existing railways from OpenStreetMap and where new track joins them.
/// Inputs: the design and the layers drawn into.
/// Side effects: adds the features to the `existing` layer.
pub(super) fn existing(dz: &Design, ly: &mut Layers<'_>) {
    // Existing railways from OpenStreetMap, under the design, and where new track joins them.
    for e in &dz.existing {
        let r = &e.rail;
        ly.line(
            "existing",
            &e.pts,
            json!({"kind": r.kind, "status": r.status, "name": r.name, "way": r.way,
                   "z": r.level().order(), "electrified": r.electrified, "service": r.service}),
        );
    }
    for j in &dz.joins {
        ly.point(
            "existing",
            j.p,
            json!({"kind": "join", "ref": j.track, "way": j.way, "continues": j.continues}),
        );
    }
}

/// Purpose: draw the signals of the effective plan: a post on the right of the track in the
/// direction of travel, and a short arm pointing that way. A signal drawn from the same inputs as
/// in the build before is taken from the cache, with its entry in the view's `signals` list.
/// Inputs: the design and the layers drawn into.
/// Outputs: the signals' entries in the view's `signals` list, as JSON text.
/// Side effects: adds each signal's line and point to the `signals` layer.
pub(super) fn signals(dz: &Design, ly: &mut Layers<'_>) -> Vec<Feature> {
    // Signals of the effective plan: a post on the right of the track in the direction of travel, and a
    // short arm pointing that way, so the facing reads on the map.
    let mut signal_list = Vec::new();
    for ps in &dz.signals {
        let sg = &ps.signal;
        let Some((p, h)) = crate::signal::locate(dz, &sg.at) else {
            continue;
        };
        let z = match sg.at {
            crate::signal::SignalAt::Track { track, s, .. } => {
                dz.track(track).map_or(2, |g| g.order_at(s))
            }
            crate::signal::SignalAt::Station { station, .. } => {
                dz.station(station).map_or(2, |st| st.level.order())
            }
            crate::signal::SignalAt::Leg { switch, .. } => dz
                .switch(switch)
                .and_then(|sw| dz.track(sw.track).map(|g| g.order_at(sw.s0)))
                .unwrap_or(2),
        };
        let lineside = !(sg.kind == crate::signal::SignalKind::Block
            && dz
                .signal_params(&sg.at)
                .is_some_and(|p| crate::signal::system_of(p) == crate::signal::System::Cab));
        // Everything the signal's features and entry are made of.
        let mut f = Fingerprint::new(SIGNAL_KIND);
        f.add_p(p);
        f.add_f(h);
        f.add_h(&(sg.id, sg.facing, z, lineside, ps.auto, sg.name.as_str()));
        f.add_h(&std::mem::discriminant(&sg.kind));
        f.add_h(&sg.speed_kmh.map(f64::to_bits));
        match sg.at {
            crate::signal::SignalAt::Track { track, line, s } => {
                f.add_h(&(0u8, track, line));
                f.add_f(s);
            }
            crate::signal::SignalAt::Station { station, track, x } => {
                f.add_h(&(1u8, station, track));
                f.add_f(x);
            }
            crate::signal::SignalAt::Leg { switch, leg, x } => {
                f.add_h(&(2u8, switch, leg));
                f.add_f(x);
            }
        }
        let entry = ly.drawn(f.key(), |ly| {
            let dir = P2::dir(h).mul(f64::from(sg.facing.signum()));
            let right = dir.left().mul(-1.0);
            let props = |kind: &str| json!({"kind": kind, "z": z, "ref": sg.id, "signal": sg.kind, "lineside": lineside, "auto": ps.auto});
            let (foot, head) = (p.add(right.mul(1.6)), p.add(right.mul(3.0)));
            // Post and arm in one line, and only what draws it: a network of a few hundred kilometres has
            // thousands of signals, each two lines with every property made the layer megabytes.
            ly.line(
                "signals",
                &[foot, head, head.add(dir.mul(2.0))],
                json!({"kind": "signal_post"}),
            );
            ly.point("signals", head, props("signal"));
            Some(
                json!({
                    "id": sg.id, "kind": sg.kind, "name": sg.name, "facing": sg.facing, "at": sg.at,
                    "lineside": lineside, "lonlat": ly.ll(head), "auto": ps.auto, "speed_kmh": sg.speed_kmh,
                })
                .to_string(),
            )
        });
        signal_list.extend(entry);
    }
    signal_list
}
