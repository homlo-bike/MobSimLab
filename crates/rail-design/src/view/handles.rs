//! The edit handles of the railway drawing view: the points of each track and of each abandoned track
//! that can be dragged, and each station's rotate, bend and end grips.

use super::Layers;
use crate::alignment::VertexKind;
use crate::design::Design;
use crate::model::Anchor;
use serde_json::{json, Value};

/// Purpose: the edit handles the view lists, with their positions in degrees.
/// Inputs: the design and the layers (for the projection).
/// Outputs: one JSON value per handle.
pub(super) fn handles(dz: &Design, ly: &Layers<'_>) -> Vec<Value> {
    let net = &dz.network;
    // Edit handles.
    let mut handles = Vec::new();
    let abandoned = dz.abandoned.iter().map(|(t, g)| (g, Some(t)));
    for (g, t) in dz
        .tracks
        .iter()
        .map(|g| (g, dz.doc_track(g.id)))
        .chain(abandoned)
    {
        let Some(t) = t else {
            continue;
        };
        for (i, v) in g.verts.iter().enumerate() {
            let kind = match g.kinds[i] {
                VertexKind::Pi => "pi",
                VertexKind::LeadStart => "lead_start",
                VertexKind::LeadEnd => "lead_end",
                VertexKind::End if matches!(t.end, Some(Anchor::Free { .. })) => "end",
                VertexKind::Start if matches!(t.start, Anchor::Free { .. }) => "start",
                _ => continue,
            };
            let mut h = json!({"track": g.id, "kind": kind, "index": g.pi_of[i], "lonlat": ly.ll(*v), "level": g.vert_levels[i]});
            // Past a curved station the lead's straight starts where the easing out of it ends; the lead's
            // length still counts from the station, so the easing's length comes with it.
            let from = match g.kinds[i] {
                VertexKind::LeadStart => g.verts.first().zip(g.vert_s.first().copied()),
                VertexKind::LeadEnd => g.verts.last().zip(g.vert_s.last().map(|s| g.length - s)),
                _ => None,
            };
            if let Some((f, eased)) = from {
                h["lead_from"] = json!(ly.ll(*f));
                h["lead_from_m"] = json!((eased * 10.0).round() / 10.0);
            }
            handles.push(h);
        }
    }
    for (st, doc) in dz.stations.iter().zip(&net.stations) {
        let rot = st.point(0.0, st.half_w + 14.0);
        handles.push(json!({"station": doc.id, "kind": "rotate", "lonlat": ly.ll(rot)}));
        // The bend grip faces the rotation grip across the station; the end grips sit past each end,
        // only where an end can taper (tracks round an island to bring together).
        let bend = st.point(0.0, -(st.half_w + 14.0));
        handles.push(json!({"station": doc.id, "kind": "bend", "lonlat": ly.ll(bend)}));
        if st.max_delta > 0.0 {
            for e in [0u8, 1] {
                let sg = if e == 1 { 1.0 } else { -1.0 };
                let at = st.point(st.end_a(e) + sg * 10.0, 0.0);
                let kind = if st.ends[e as usize].taper {
                    "end_taper"
                } else {
                    "end_parallel"
                };
                handles
                    .push(json!({"station": doc.id, "kind": kind, "end": e, "lonlat": ly.ll(at)}));
            }
        }
    }
    handles
}
