//! Speed along each track: the design speed capped by curves, switch legs, storage track and the
//! speed limits street running and slips set, with acceleration and braking between.

use super::{Design, SpeedProfile};
use crate::alignment::TrackGeo;
use crate::model::{Anchor, Track, TrackUse};

/// Purpose: speed along a track: design speed capped by each curve, by the diverging speed when
/// it starts from a switch leg, 25 km/h on storage track; stops at station and buffer ends; mode
/// acceleration and braking between.
/// Purpose: lower a track's permitted speed on stretches `(from, to, km/h)` of its chainage (a
/// street's speed limit) and run its speed profile again.
/// Side effects: replaces `dz.speeds` for the track.
pub(crate) fn cap_speeds(dz: &mut Design, track: u32, caps: &[(f64, f64, f64)]) {
    let (Some(t), Some(g)) = (dz.doc_track(track).cloned(), dz.track(track).cloned()) else {
        return;
    };
    // Caps add up: street running and slips may both limit one track.
    let all = dz.speed_caps.entry(track).or_default();
    all.extend_from_slice(caps);
    let all = all.clone();
    let sp = speed_profile_capped(dz, &t, &g, &all);
    dz.speeds.insert(track, sp);
}

pub(super) fn speed_profile(dz: &Design, t: &Track, g: &TrackGeo) -> SpeedProfile {
    speed_profile_capped(dz, t, g, &[])
}

fn speed_profile_capped(
    dz: &Design,
    t: &Track,
    g: &TrackGeo,
    caps: &[(f64, f64, f64)],
) -> SpeedProfile {
    let p = dz.track_params(t.id);
    let train_length = dz.train_length_for(dz.track_mode(t.id));
    let tot = g.length;
    if tot < 1.0 {
        return SpeedProfile::default();
    }
    let ds = (tot / 500.0).clamp(2.0, 40.0);
    let vdiv = match &t.start {
        Anchor::Switch { switch, .. } => dz.switch(*switch).map(|s| s.turnout.diverging_kmh),
        _ => None,
    };
    let (mut s, mut lim) = (Vec::new(), Vec::new());
    let mut x: f64 = 0.0;
    loop {
        let sv = x.min(tot);
        let mut l = if t.usage == TrackUse::Storage {
            p.design_speed_kmh.min(25.0)
        } else {
            p.design_speed_kmh
        };
        for c in &g.curves {
            if sv >= c.s0 - 1.0 && sv <= c.s1 + 1.0 {
                l = l.min(c.speed_kmh);
            }
        }
        if let Some(v) = vdiv {
            if sv < train_length {
                l = l.min(v);
            }
        }
        for (a, b, v) in caps {
            if sv >= *a - 1.0 && sv <= *b + 1.0 {
                l = l.min(*v);
            }
        }
        s.push(sv);
        lim.push(l);
        if sv >= tot {
            break;
        }
        x += ds;
    }
    let n = s.len();
    let mut v: Vec<f64> = lim.iter().map(|l| l / 3.6).collect();
    if vdiv.is_none() {
        v[0] = 0.0;
    }
    if !matches!(t.end, Some(Anchor::Switch { .. })) {
        v[n - 1] = 0.0;
    }
    for i in 1..n {
        v[i] = v[i].min((v[i - 1].powi(2) + 2.0 * p.acceleration_ms2 * (s[i] - s[i - 1])).sqrt());
    }
    for i in (0..n - 1).rev() {
        v[i] =
            v[i].min((v[i + 1].powi(2) + 2.0 * p.service_braking_ms2 * (s[i + 1] - s[i])).sqrt());
    }
    let mut time = 0.0;
    for i in 1..n {
        time += (s[i] - s[i - 1]) / ((v[i] + v[i - 1]) / 2.0).max(0.5);
    }
    let vmax = v.iter().copied().fold(0.0, f64::max) * 3.6;
    SpeedProfile {
        s,
        limit: lim,
        v: v.iter().map(|x| x * 3.6).collect(),
        time_s: time,
        vmax,
    }
}
