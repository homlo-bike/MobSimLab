//! Catalogue switches placed on a track (ADR-0030 point 5): turnouts, double junctions,
//! crossovers and scissors crossovers, built from a catalogue turnout's real angle, radius and
//! lengths (`assumptions/switches.yaml`, geometry model in `assumptions/README.md`).
//!
//! Each switch is laid out in a local frame at its start: x along the track (in the switch's
//! facing direction), y to the left of the track's drawing direction.

use crate::alignment::{ResolvedAnchor, TrackGeo};
use crate::geom::{at_s, with_headings, Sample, P2};
use crate::model::{Switch, SwitchKind};
use crate::params::{ModeParams, SwitchSpec, TurnoutGeometry};

/// Derived switch geometry.
#[derive(Debug, Clone, PartialEq)]
pub struct SwitchGeo {
    /// Switch id.
    pub id: u32,
    /// Kind.
    pub kind: SwitchKind,
    /// Track it sits on.
    pub track: u32,
    /// Diverging centre lines (the through track is the parent track itself).
    pub paths: Vec<Vec<Sample>>,
    /// Blade tips.
    pub toes: Vec<P2>,
    /// Legs a new track can start from.
    pub anchors: Vec<ResolvedAnchor>,
    /// Chainage range it occupies on its track.
    pub s0: f64,
    /// End of the range.
    pub s1: f64,
    /// Diamond crossings inside the element.
    pub diamonds: Vec<P2>,
    /// The turnout it is built from.
    pub turnout: TurnoutGeometry,
    /// Catalogue id of the turnout.
    pub element: String,
    /// Display name.
    pub label: String,
    /// Built from the catalogue values without changes (false when the track spacing is too
    /// small for the legs to meet).
    pub fits: bool,
}

/// Purpose: diverging centre line of one turnout with its toe at `(x0, y0)`, diverging to side
/// `sg` (+1 left): lead straight, arc, straight leg to `b` past the intersection point.
fn turnout_path(t: &TurnoutGeometry, x0: f64, y0: f64, sg: f64) -> Vec<P2> {
    let mut v = vec![P2::new(x0, y0)];
    if t.lead > 1e-6 {
        v.push(P2::new(x0 + t.lead, y0));
    }
    let n = 24;
    for i in 1..=n {
        let f = t.alpha * i as f64 / n as f64;
        v.push(P2::new(
            x0 + t.lead + t.radius * f.sin(),
            y0 + sg * t.radius * (1.0 - f.cos()),
        ));
    }
    v.push(P2::new(
        x0 + t.a + t.b * t.alpha.cos(),
        y0 + sg * t.b * t.alpha.sin(),
    ));
    v
}

/// Straight between the heel of the first crossover and the toe of the second when a scissors
/// crossover is built as two crossovers one after the other, m. Assumption: a short closure rail
/// keeps the two switches' blades and joints apart (range 0.5 to 6 m; the shortest keeps the
/// layout compact, any value in the range behaves the same for running).
const SPLIT_GAP_M: f64 = 2.0;

/// Purpose: half of a crossover: from the toe at `(0, −e/2)` up to the middle `(xm, 0)`. When
/// the tracks are too close for the catalogue angle, the curve stops at a smaller angle.
fn crossover_half(t: &TurnoutGeometry, e: f64) -> (Vec<P2>, f64) {
    let need = t.radius * (1.0 - t.alpha.cos());
    let mut v = vec![P2::new(0.0, -e / 2.0)];
    if t.lead > 1e-6 {
        v.push(P2::new(t.lead, -e / 2.0));
    }
    let n = 16;
    if 2.0 * need >= e {
        let a = (1.0 - e / (2.0 * t.radius)).acos();
        for i in 1..=n {
            let f = a * i as f64 / n as f64;
            v.push(P2::new(
                t.lead + t.radius * f.sin(),
                -e / 2.0 + t.radius * (1.0 - f.cos()),
            ));
        }
        // two arcs of radius R turning by `a` rise exactly e: the arc ends in the middle
        let last = *v.last().unwrap();
        return (v, last.x);
    }
    for i in 1..=n {
        let f = t.alpha * i as f64 / n as f64;
        v.push(P2::new(
            t.lead + t.radius * f.sin(),
            -e / 2.0 + t.radius * (1.0 - f.cos()),
        ));
    }
    let xm = t.a + e / 2.0 * t.n;
    v.push(P2::new(xm, 0.0));
    (v, xm)
}

/// Purpose: a whole crossover from `(0, −e/2)` to `(2·xm, e/2)`, point-symmetric about the middle.
pub(crate) fn crossover_path(t: &TurnoutGeometry, e: f64) -> (Vec<P2>, f64) {
    let (half, xm) = crossover_half(t, e);
    let mut v = half.clone();
    let mid = P2::new(xm, 0.0);
    for q in half.iter().rev() {
        let r = mid.mul(2.0).sub(*q);
        if v.last().is_none_or(|l| l.dist(r) > 1e-6) {
            v.push(r);
        }
    }
    (v, 2.0 * xm)
}

/// Purpose: half of a merge's leg, for the line on side `sg` (+1 left): from `(0, sg·e/2)` turning
/// towards the axis on the symmetric turnout's radius by half the crossing angle, then straight, up
/// to the middle of the reverse curve, a quarter of the track spacing from the axis. When the
/// arcs alone would rise more than e/2, they turn by a smaller angle and meet with no straight.
/// Output: the points and the middle.
fn merge_half(t: &TurnoutGeometry, e: f64, sg: f64) -> (Vec<P2>, P2) {
    let r = t.radius;
    let half = e / 2.0;
    let mut beta = t.alpha / 2.0;
    if 2.0 * r * (1.0 - beta.cos()) > half {
        beta = (1.0 - half / (2.0 * r)).clamp(-1.0, 1.0).acos();
    }
    let n = 16;
    let mut v = Vec::with_capacity(n + 2);
    for i in 0..=n {
        let f = beta * i as f64 / n as f64;
        v.push(P2::new(r * f.sin(), sg * (half - r * (1.0 - f.cos()))));
    }
    let end = *v.last().unwrap();
    // The straight runs on at −β to the middle, a quarter of the spacing from the axis.
    let rise = (end.y.abs() - e / 4.0).max(0.0);
    let mid = if beta > 1e-9 {
        P2::new(end.x + rise / beta.tan(), sg * e / 4.0)
    } else {
        end
    };
    if mid.dist(end) > 1e-6 {
        v.push(mid);
    }
    (v, mid)
}

/// Purpose: a whole leg of a merge, from its line at `(0, sg·e/2)` to the axis at `(L, 0)`,
/// point-symmetric about the middle of its reverse curve; and L.
pub(crate) fn merge_path(t: &TurnoutGeometry, e: f64, sg: f64) -> (Vec<P2>, f64) {
    let (half, mid) = merge_half(t, e, sg);
    let mut v = half.clone();
    for q in half.iter().rev() {
        let r = mid.mul(2.0).sub(*q);
        if v.last().is_none_or(|l| l.dist(r) > 1e-6) {
            v.push(r);
        }
    }
    (v, 2.0 * mid.x)
}

/// Purpose: the length of the merge a catalogue turnout makes at track spacing `e`, m.
pub fn merge_length(t: &TurnoutGeometry, e: f64) -> f64 {
    merge_path(&t.symmetric(), e, 1.0).1
}

/// Purpose: place a switch on its track.
/// Inputs: the switch, its track's geometry, the catalogue turnout, the mode's values.
/// Output: the geometry, or a message when the switch cannot be built there.
pub fn place(
    sw: &Switch,
    parent: &TrackGeo,
    spec: &SwitchSpec,
    p: &ModeParams,
) -> Result<SwitchGeo, engine_msg::Msg> {
    let t = spec.turnout_geometry().ok_or_else(|| {
        engine_msg::msg!("rail.switch.incomplete_geometry", element = spec.id.clone())
    })?;
    let d = if sw.direction < 0 { -1.0 } else { 1.0 };
    // A merge stays at the end of its track that it faces, whatever chainage the drawing holds:
    // its x = 0, where both lines start to bend, lies its length back from that end.
    let merge = (sw.kind == SwitchKind::Merge).then(|| {
        let end_s = if d > 0.0 { parent.length } else { 0.0 };
        let e = parent.spacing_at(end_s);
        let sym = t.symmetric();
        let l = merge_path(&sym, e, 1.0).1;
        (sym, e, l, end_s - d * l)
    });
    let s_at = merge.map_or(sw.s, |m| m.3);
    // The local x runs along the parent's centre line, not along the tangent at the start: on
    // a track that curves within the switch, its ends stay on the tracks they join.
    let centre = &parent.centre;
    let frame = |x: f64| -> (P2, P2, P2) {
        let s = s_at + d * x;
        let q = match (centre.first(), centre.last()) {
            (Some(f), _) if s < f.s => {
                let mut q = *f;
                q.p = f.p.add(P2::dir(f.h).mul(s - f.s));
                q
            }
            (_, Some(l)) if s > l.s => {
                let mut q = *l;
                q.p = l.p.add(P2::dir(l.h).mul(s - l.s));
                q
            }
            _ => at_s(centre, s),
        };
        let ux = P2::dir(q.h);
        (q.p, ux, ux.left())
    };
    let world = |l: P2| {
        let (p0, _, uy) = frame(l.x);
        p0.add(uy.mul(l.y))
    };
    let world_dir = |at: P2, l: P2| {
        let (_, ux, uy) = frame(at.x);
        ux.mul(d * l.x).add(uy.mul(l.y))
    };
    let double = parent.ntracks == 2;
    let e = merge.map_or_else(|| parent.spacing_at(s_at), |m| m.1);
    let side = if sw.side < 0 { -1.0 } else { 1.0 };
    let (ca, sa) = (t.alpha.cos(), t.alpha.sin());
    let mut paths: Vec<Vec<P2>> = Vec::new();
    let mut toes = Vec::new();
    let mut anchors = Vec::new();
    let mut diamonds = Vec::new();
    let mut fits = true;
    match sw.kind {
        SwitchKind::Turnout => {
            // On double track the turnout is on the track of the side it diverges to.
            let y0 = if double { side * e / 2.0 } else { 0.0 };
            let path = turnout_path(&t, 0.0, y0, side);
            toes.push(P2::new(0.0, y0));
            anchors.push((*path.last().unwrap(), P2::new(ca, side * sa), 0.0));
            paths.push(path);
        }
        SwitchKind::DoubleJunction => {
            if !double {
                return Err(engine_msg::msg!("rail.switch.junction_needs_double"));
            }
            // Computed for a branch to the left, then mirrored. The far turnout's leg runs
            // parallel to the near one, one track spacing behind it, and crosses the near track
            // in a diamond at the crossing angle.
            let near = turnout_path(&t, 0.0, e / 2.0, 1.0);
            let xf = e * (t.alpha / 2.0).tan();
            let far = turnout_path(&t, xf, -e / 2.0, 1.0);
            let dv = P2::new(ca, sa);
            let along = |v: P2| v.dot(dv);
            let ip_f = P2::new(xf + t.a, -e / 2.0);
            let clear = ip_f.add(dv.mul((e + p.clearance_marker_m) / sa));
            let (ne, fe) = (*near.last().unwrap(), *far.last().unwrap());
            let a_end = along(clear).max(along(ne)).max(along(fe)) + 1.0;
            let mut near = near;
            let mut far = far;
            near.push(ne.add(dv.mul(a_end - along(ne))));
            far.push(fe.add(dv.mul(a_end - along(fe))));
            let diamond = P2::new(xf + t.a + e * t.n, e / 2.0);
            let m = |v: P2| P2::new(v.x, side * v.y);
            let (n_end, f_end) = (*near.last().unwrap(), *far.last().unwrap());
            toes.push(m(P2::new(0.0, e / 2.0)));
            toes.push(m(P2::new(xf, -e / 2.0)));
            anchors.push((m(n_end.add(f_end).mul(0.5)), P2::new(ca, side * sa), e));
            diamonds.push(m(diamond));
            paths.push(near.into_iter().map(m).collect());
            paths.push(far.into_iter().map(m).collect());
        }
        SwitchKind::Crossover | SwitchKind::Scissors => {
            if !double {
                return Err(engine_msg::msg!("rail.switch.crossover_needs_double"));
            }
            let scissors = sw.kind == SwitchKind::Scissors;
            // Catalogue rule: the two turnout legs must meet between the tracks
            // (e·√(n²+1) ≥ b, twice that for a scissors, whose diamond sits in the middle).
            let room = e * t.n.hypot(1.0);
            fits = room >= t.b - 1e-6;
            // A scissors whose diamond does not fit between the tracks (the tram default R 50 m
            // 1:6 at 3.00 m track centres) is built as two crossovers one after the other, the
            // second mirrored: trains still cross both ways, with the project's own turnout.
            let split = scissors && room < 2.0 * t.b - 1e-6;
            let (path, lx) = crossover_path(&t, e);
            let flips: &[bool] = if scissors { &[false, true] } else { &[sw.flip] };
            for (k, &f) in flips.iter().enumerate() {
                let x0 = if split && k == 1 {
                    lx + SPLIT_GAP_M
                } else {
                    0.0
                };
                let my = |v: P2| P2::new(x0 + v.x, if f { -v.y } else { v.y });
                toes.push(my(P2::new(0.0, -e / 2.0)));
                toes.push(my(P2::new(lx, e / 2.0)));
                paths.push(path.iter().map(|v| my(*v)).collect());
            }
            if scissors && !split {
                diamonds.push(P2::new(lx / 2.0, 0.0));
            }
        }
        SwitchKind::Merge => {
            if !double {
                return Err(engine_msg::msg!("rail.switch.merge_needs_double"));
            }
            let (sym, e, l, _) = merge.expect("set for a merge");
            // Left line first, as the track's lines are.
            for sg in [1.0, -1.0] {
                paths.push(merge_path(&sym, e, sg).0);
            }
            toes.push(P2::new(l, 0.0));
            anchors.push((P2::new(l, 0.0), P2::new(1.0, 0.0), 0.0));
        }
    }
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    for v in paths.iter().flatten() {
        lo = lo.min(d * v.x);
        hi = hi.max(d * v.x);
    }
    let level = parent.level_at(s_at);
    let label = match sw.kind {
        SwitchKind::Turnout => spec.label.clone(),
        SwitchKind::DoubleJunction => format!("Double junction with {}", spec.label),
        SwitchKind::Crossover => {
            format!("Crossover with {} at {:.2} m track centres", spec.label, e)
        }
        SwitchKind::Scissors if diamonds.is_empty() => format!(
            "Scissors crossover as two crossovers in a row with {} at {:.2} m track centres",
            spec.label, e
        ),
        SwitchKind::Scissors => format!(
            "Scissors crossover with {} at {:.2} m track centres",
            spec.label, e
        ),
        SwitchKind::Merge => format!(
            "Merge to single track, derived from {} at {:.2} m track centres",
            spec.label, e
        ),
    };
    Ok(SwitchGeo {
        id: sw.id,
        kind: sw.kind,
        track: sw.track,
        paths: paths
            .iter()
            .map(|v| with_headings(&v.iter().map(|x| world(*x)).collect::<Vec<_>>()))
            .collect(),
        toes: toes.into_iter().map(world).collect(),
        anchors: anchors
            .into_iter()
            .map(|(pt, dir, spacing)| ResolvedAnchor {
                p: world(pt),
                dir: Some(world_dir(pt, dir).unit()),
                spacing,
                level,
                k: 0.0,
            })
            .collect(),
        s0: s_at + lo,
        s1: s_at + hi,
        diamonds: diamonds.into_iter().map(world).collect(),
        turnout: merge.map_or(t, |m| m.0),
        element: spec.id.clone(),
        label,
        fits,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tg(id: &str) -> TurnoutGeometry {
        crate::params::defaults()
            .switch(id)
            .unwrap()
            .turnout_geometry()
            .unwrap()
    }

    #[test]
    fn turnout_leg_passes_through_the_intersection_point() {
        let t = tg("db-ew-300-1-9");
        let path = turnout_path(&t, 0.0, 0.0, 1.0);
        // the arc end lies on the line from IP = (a, 0) at angle α
        let arc_end = path[path.len() - 2];
        let on_line = (arc_end.x - t.a) * t.alpha.tan();
        assert!(
            (arc_end.y - on_line).abs() < 1e-6,
            "{} vs {}",
            arc_end.y,
            on_line
        );
        let end = *path.last().unwrap();
        assert!((end.dist(P2::new(t.a, 0.0)) - t.b).abs() < 1e-6);
    }

    #[test]
    fn crossover_length_is_2a_plus_e_n() {
        let t = tg("db-ew-190-1-9");
        let (path, lx) = crossover_path(&t, 4.5);
        assert!((lx - 64.944).abs() < 0.01, "{lx}");
        assert!((path.last().unwrap().y - 2.25).abs() < 1e-9);
    }
}
