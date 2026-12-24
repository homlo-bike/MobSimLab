//! The build itself: the document without its abandoned tracks, and the passes that fit its tracks, place its
//! switches and the crossovers at the ends of single-track stretches, lay out its stations and check the result.

use super::findings::finish_issues;
use super::joins::join_levels;
use super::{
    continued_ends, ends_met, mode_of, on_straight_parallel_track, pinned_s, refers_to_missing,
    resolve, validate, Design,
};
use crate::alignment::{fit, FitInput, ResolvedAnchor, TrackGeo};
use crate::geom::at_s;
use crate::issue::{msg, Issue};
use crate::model::{Anchor, Bed, Network, SwitchKind, Track};
use crate::params::{defaults, ModeParams, RailMode};
use crate::proj::LocalTm;
use crate::station::{layout, StationGeo};
use crate::switch::{place, SwitchGeo};
use std::collections::BTreeMap;

/// Purpose: the document without its abandoned tracks and what lies on them: the switches on
/// them, the planner's signals on them or on those switches, slips in their crossings and their
/// places in yards. A track in use that starts or ends at a switch on an abandoned track gets a
/// free end there, where the switch's leg was built (`built`, the whole drawing's switches; pure).
pub(super) fn without_abandoned(net: &Network, built: &[SwitchGeo]) -> Network {
    use crate::signal::SignalAt;
    let gone: std::collections::BTreeSet<u32> = net
        .tracks
        .iter()
        .filter(|t| t.abandoned())
        .map(|t| t.id)
        .collect();
    let mut used = net.clone();
    used.tracks.retain(|t| !gone.contains(&t.id));
    used.switches.retain(|s| !gone.contains(&s.track));
    let switches: std::collections::BTreeSet<u32> = used.switches.iter().map(|s| s.id).collect();
    let on_used = |at: &SignalAt| match at {
        SignalAt::Track { track, .. } => !gone.contains(track),
        SignalAt::Leg { switch, .. } => switches.contains(switch),
        SignalAt::Station { .. } => true,
    };
    if let Some(signals) = used.signals.as_mut() {
        signals.retain(|s| on_used(&s.at));
    }
    used.signals_removed.retain(|k| on_used(&k.at));
    // A crossing's id is `x{trackA}-{trackB}-{n}`.
    used.slips.retain(|s| {
        !s.crossing
            .trim_start_matches('x')
            .split('-')
            .take(2)
            .filter_map(|id| id.parse::<u32>().ok())
            .any(|id| gone.contains(&id))
    });
    for y in &mut used.yards {
        y.tracks.retain(|id| !gone.contains(id));
    }
    let free = |a: &mut Anchor| {
        let Anchor::Switch { switch, leg } = *a else {
            return;
        };
        if switches.contains(&switch) {
            return;
        }
        let at = built
            .iter()
            .find(|g| g.id == switch)
            .and_then(|g| g.anchors.get(leg));
        if let Some(r) = at {
            *a = Anchor::Free {
                x: r.p.x,
                y: r.p.y,
                level: r.level,
            };
        }
    };
    for t in &mut used.tracks {
        free(&mut t.start);
        if let Some(e) = t.end.as_mut() {
            free(e);
        }
    }
    used
}

/// Purpose: [`build_with_choice`] for a document without abandoned tracks; with `checks` false,
/// only the geometry of its stations, tracks and switches (pure).
#[allow(clippy::too_many_arguments)]
pub(super) fn build_used(
    net: &Network,
    draft: Option<u32>,
    streets: &[crate::street::Street],
    railways: &[crate::existing::ExistingRail],
    values: &BTreeMap<String, f64>,
    choice: &crate::params::SwitchChoice,
    terrain: &crate::terrain::Terrain,
    checks: bool,
) -> Design {
    let d = defaults();
    let params = net
        .params
        .clone()
        .unwrap_or_else(|| d.mode(net.mode).clone())
        .with_mode_values(net.mode, values)
        .with_switch_choice(net.mode, choice);
    let track_modes: BTreeMap<u32, RailMode> = net
        .tracks
        .iter()
        .map(|t| (t.id, mode_of(net, t, 0)))
        .collect();
    let mut modes: BTreeMap<RailMode, ModeParams> = BTreeMap::new();
    modes.insert(net.mode, params.clone());
    for m in net
        .stations
        .iter()
        .filter_map(|s| s.mode)
        .chain(track_modes.values().copied())
    {
        modes.entry(m).or_insert_with(|| {
            d.mode(m)
                .with_mode_values(m, values)
                .with_switch_choice(m, choice)
        });
    }
    let mode_params = |m: RailMode| modes.get(&m).unwrap_or(&params);
    let storage_radius = |p: &ModeParams| {
        d.switch(&p.default_turnout)
            .and_then(|s| s.radius_m)
            .unwrap_or(p.min_radius_m)
    };
    // Streets at ground level, for the room a curve at a street corner has (O80).
    let corners =
        crate::street_running::corner_streets(streets, &LocalTm::new(net.origin[0], net.origin[1]));
    let half_widths = |t: &Track, tm: RailMode, tp: &ModeParams, embedded: bool| {
        if embedded && tm.street_running() && !streets.is_empty() {
            crate::street_running::corner_half_widths(t, tp, &corners)
        } else {
            Vec::new()
        }
    };
    let stations: Vec<StationGeo> = net
        .stations
        .iter()
        .map(|s| layout(s, mode_params(s.mode.unwrap_or(net.mode))))
        .collect();
    let mut tracks: Vec<TrackGeo> = Vec::new();
    let mut switches: Vec<SwitchGeo> = Vec::new();
    let mut switch_errors: Vec<Issue> = Vec::new();
    // Ends at switches that came only after their track was built, from the first round: tracks
    // that join each other's switches in a ring (taken-over networks, alpha retest 10 Dec) are
    // built again with these, so no end is lost.
    let mut late_ends: BTreeMap<u32, ResolvedAnchor> = BTreeMap::new();
    // Tracks with leads set for a free end that continues another track (`continued_ends`).
    let mut continued: BTreeMap<u32, crate::model::Track> = BTreeMap::new();
    // The chainages pinned switches were built at, by id.
    let mut pinned: BTreeMap<u32, f64> = BTreeMap::new();
    for round in 0..2 {
        pinned.clear();
        tracks.clear();
        switches.clear();
        switch_errors.clear();
        // Each pass builds the tracks whose anchors resolve and the switches on built tracks, until a
        // pass adds nothing; then passes that build the tracks whose end switch has not come, without
        // their end, go on while they add anything. A taken-over network chains tracks through
        // switches far deeper than a drawn one.
        let mut last = false;
        let mut pass = 0;
        loop {
            let before = (tracks.len(), switches.len(), switch_errors.len());
            for t in &net.tracks {
                if tracks.iter().any(|g| g.id == t.id) {
                    continue;
                }
                let Some(start) = resolve(&t.start, &stations, &switches) else {
                    continue;
                };
                let end = match &t.end {
                    None => None,
                    Some(a) => match resolve(a, &stations, &switches) {
                        Some(r) => Some(r),
                        None if late_ends.contains_key(&t.id) => late_ends.get(&t.id).copied(),
                        None if !last
                            && !refers_to_missing(a, net)
                            && matches!(a, Anchor::Switch { .. }) =>
                        {
                            continue
                        }
                        None => None,
                    },
                };
                // A free end on another track's free end leaves in that track's direction.
                let (start, end, own) = continued_ends(net, t, start, end, &tracks);
                let t = match own {
                    Some(o) => {
                        continued.insert(t.id, o);
                        &continued[&t.id]
                    }
                    None => {
                        continued.remove(&t.id);
                        t
                    }
                };
                let tm = track_modes[&t.id];
                let tp = mode_params(tm);
                let embedded = match t.bed {
                    Bed::Embedded => true,
                    Bed::Ballast => false,
                    Bed::Auto => tm.street_running(),
                };
                tracks.push(fit(&FitInput {
                    track: t,
                    start,
                    end,
                    params: tp,
                    storage_radius: storage_radius(tp),
                    embedded,
                    keep_clear: &[],
                    street_half_width: &half_widths(t, tm, tp, embedded),
                }));
            }
            let narrowing = narrowings(net, &tracks, |id| {
                let p = mode_params(track_modes[&id]);
                d.switch(&p.default_turnout)
                    .and_then(|x| x.turnout_geometry())
                    .map(|g| (p.default_turnout.clone(), g))
            });
            for sw in net.switches.iter().chain(&narrowing) {
                if switches.iter().any(|g| g.id == sw.id)
                    || switch_errors.iter().any(|i| i.ref_id == Some(sw.id))
                {
                    continue;
                }
                let Some(parent) = tracks.iter().find(|g| g.id == sw.track) else {
                    continue;
                };
                let Some(spec) = d.switch(&sw.element) else {
                    switch_errors.push(Issue::error(
                        msg!("rail.switch.unknown_element", element = sw.element.clone()),
                        None,
                        sw.id,
                    ));
                    continue;
                };
                // A pinned switch goes to the point of its track nearest its pin, wherever the track's curves
                // have moved the chainage it was saved with.
                let at_pin = pinned_s(sw, parent).map(|s| crate::model::Switch {
                    s,
                    pin: sw.pin.map(|p| crate::model::SwitchPin { s, ..p }),
                    ..sw.clone()
                });
                let sw = at_pin.as_ref().unwrap_or(sw);
                let placed_before = switches.len();
                let mode = track_modes[&sw.track];
                match place(sw, parent, spec, mode_params(mode)) {
                    Ok(g)
                        if !g.fits
                            && matches!(sw.kind, SwitchKind::Crossover | SwitchKind::Scissors) =>
                    {
                        // The chosen turnout's legs cannot meet at this track spacing (the tram
                        // default R 50 m 1:6 in a scissors at 3.00 m): build it from the first
                        // turnout of the mode that fits, and say so, rather than block publishing.
                        let other = d
                            .turnouts_for(mode)
                            .into_iter()
                            .filter(|o| o.id != spec.id)
                            .find_map(|o| {
                                place(sw, parent, o, mode_params(mode))
                                    .ok()
                                    .filter(|x| x.fits)
                            });
                        match other {
                            Some(x) => {
                                switch_errors.push(Issue::info(
                                    msg!(
                                        "rail.switch.built_with_legs",
                                        switch = x.label.clone(),
                                        built = d
                                            .switch(&x.element)
                                            .map_or(x.element.as_str(), |o| o.label.as_str()),
                                        chosen = spec.label.clone(),
                                        spacing = format!("{:.2} m", parent.spacing_at(sw.s))
                                    ),
                                    x.toes.first().copied(),
                                    Some(sw.id),
                                ));
                                switches.push(x);
                            }
                            None => switches.push(g),
                        }
                    }
                    Ok(g)
                        if sw.kind == SwitchKind::Scissors
                            && g.diamonds.is_empty()
                            && !on_straight_parallel_track(parent, g.s0, g.s1) =>
                    {
                        // A scissors built as two crossovers in a row is twice as long as one
                        // crossover and can run onto a curve or into the spread towards the platforms
                        // where the drawn element fitted: build it towards the other side of its
                        // position, else with the overlapping diamond of a turnout that has room for
                        // it, as before (Damascus test).
                        let back = crate::model::Switch {
                            direction: -sw.direction,
                            ..sw.clone()
                        };
                        let reversed = place(&back, parent, spec, mode_params(mode))
                            .ok()
                            .filter(|x| x.fits && on_straight_parallel_track(parent, x.s0, x.s1));
                        let overlapping = || {
                            d.turnouts_for(mode)
                                .into_iter()
                                .filter(|o| o.id != spec.id)
                                .find_map(|o| {
                                    place(sw, parent, o, mode_params(mode)).ok().filter(|x| {
                                        x.fits
                                            && !x.diamonds.is_empty()
                                            && on_straight_parallel_track(parent, x.s0, x.s1)
                                    })
                                })
                        };
                        match reversed {
                            Some(x) => switches.push(x),
                            None => match overlapping() {
                                Some(x) => {
                                    switch_errors.push(Issue::info(
                                        msg!(
                                            "rail.switch.built_with_scissors",
                                            switch = x.label.clone(),
                                            built = d
                                                .switch(&x.element)
                                                .map_or(x.element.as_str(), |o| o.label.as_str()),
                                            chosen = spec.label.clone()
                                        ),
                                        x.toes.first().copied(),
                                        Some(sw.id),
                                    ));
                                    switches.push(x);
                                }
                                None => switches.push(g),
                            },
                        }
                    }
                    Ok(g) => switches.push(g),
                    Err(e) => switch_errors.push(Issue::error(
                        e,
                        Some(at_s(&parent.centre, sw.s).p),
                        sw.id,
                    )),
                }
                // Only a switch built where its pin put it is measured there from here on.
                if switches.len() > placed_before {
                    if let Some(x) = &at_pin {
                        pinned.insert(x.id, x.s);
                    }
                }
            }
            pass += 1;
            let after = (tracks.len(), switches.len(), switch_errors.len());
            if after == before && last {
                break;
            }
            last = last || after == before || pass > net.tracks.len() + net.switches.len() + 2;
        }
        if round == 0 {
            for t in &net.tracks {
                let Some(a @ Anchor::Switch { .. }) = &t.end else {
                    continue;
                };
                if tracks.iter().any(|g| g.id == t.id && g.end.is_none()) {
                    if let Some(r) = resolve(a, &stations, &switches) {
                        late_ends.insert(t.id, r);
                    }
                }
            }
            if late_ends.is_empty() {
                break;
            }
        }
    }
    // From here on the drawing holds the pinned switches where they were built, so the checks, the
    // signals and the topology measure them there too.
    let with_pins;
    let net = if pinned.is_empty() {
        net
    } else {
        let mut n = net.clone();
        for sw in &mut n.switches {
            if let Some(&s) = pinned.get(&sw.id) {
                sw.s = s;
                if let Some(p) = sw.pin.as_mut() {
                    p.s = s;
                }
            }
        }
        with_pins = n;
        &with_pins
    };
    // A ramp from a track's ends should not run through switches on the track: fit those tracks
    // again with the switches kept clear (their line stays the same, so the switches still fit).
    for g in tracks.iter_mut() {
        let clear: Vec<[f64; 2]> = switches
            .iter()
            .filter(|sw| sw.track == g.id)
            .map(|sw| [sw.s0, sw.s1])
            .collect();
        let Some(t) = continued
            .get(&g.id)
            .or_else(|| net.tracks.iter().find(|t| t.id == g.id))
        else {
            continue;
        };
        if clear.is_empty()
            || g.ramps.len() != 1
            || !g
                .ramps
                .iter()
                .any(|r| clear.iter().any(|c| c[1] > r.s0 && c[0] < r.s1))
        {
            continue;
        }
        let tm = track_modes[&t.id];
        let tp = mode_params(tm);
        let embedded = match t.bed {
            Bed::Embedded => true,
            Bed::Ballast => false,
            Bed::Auto => tm.street_running(),
        };
        let again = fit(&FitInput {
            track: t,
            start: g.start,
            end: g.end,
            params: tp,
            storage_radius: storage_radius(tp),
            embedded,
            keep_clear: &clear,
            street_half_width: &half_widths(t, tm, tp, embedded),
        });
        if again.centre.len() == g.centre.len() {
            *g = again;
        }
    }
    // The right line is not built along a single-track stretch, from the crossover that leads it
    // onto the left line to the one that leads it off again (B091). Noted after the refit above,
    // which builds a track's geometry anew.
    for g in tracks.iter_mut() {
        let Some(t) = net.tracks.iter().find(|t| t.id == g.id) else {
            continue;
        };
        for k in 0..t.single.len() {
            let (a, b) = narrowing_ids(t.id, k);
            let on = switches.iter().find(|x| x.id == a);
            let off = switches.iter().find(|x| x.id == b);
            if let (Some(on), Some(off)) = (on, off) {
                g.dropped.push([on.s0, off.s1]);
            }
        }
        // Neither line is built over a merge: its two legs take their place.
        for sw in switches
            .iter()
            .filter(|x| x.track == g.id && x.kind == SwitchKind::Merge)
        {
            g.merged.push([sw.s0, sw.s1]);
        }
    }
    let train_length = net
        .train_length_m
        .unwrap_or(params.platform_length_m - params.stopping_tolerance_m)
        .max(1.0);
    let mut design = Design {
        mode: net.mode,
        params,
        modes,
        track_modes,
        proj: LocalTm::new(net.origin[0], net.origin[1]),
        train_length,
        stations,
        tracks,
        abandoned: vec![],
        switches,
        crossings: vec![],
        level_crossings: vec![],
        street_running: vec![],
        existing: vec![],
        joins: vec![],
        ends_met: Default::default(),
        slips: vec![],
        speed_caps: BTreeMap::new(),
        speeds: BTreeMap::new(),
        issues: switch_errors,
        heights: Default::default(),
        signals: vec![],
        topology: None,
        network: net.clone(),
        switch_choice: choice.clone(),
    };
    // Ends that meet in the quick build too: the editor draws the buffer stops from it, and put them on both
    // lines of a double track's end that single tracks carry on from (Hijaz, 17 Dec).
    design.ends_met = ends_met(&design);
    if !checks {
        return design;
    }
    design.existing = crate::existing::locate(&design, railways);
    // Joins before the checks: an end joining an existing railway is not an open end.
    design.joins = crate::existing::joins(&design);
    validate(&mut design, draft);
    crate::existing::check(&mut design);
    crate::slip::check(&mut design);
    // Street running first: the street's speed limit caps the tram's speed, which the level
    // crossings' approach distances use.
    crate::street_running::street_running(&mut design, streets);
    crate::street::level_crossings(&mut design, streets);
    crate::terrain::profiles(&mut design, terrain);
    join_levels(&mut design);
    crate::signal::check(&mut design);
    // Signals follow the design: generated on every build, with the planner's changes on top.
    let mut t = crate::topology::topology(&design);
    design.signals = t.plan.clone();
    design.issues.extend(t.signal_issues.iter().cloned());
    finish_issues(&mut design);
    // The topology as the finished design gives it: only its errors change with the findings added since.
    t.errors = crate::topology::design_errors(&design);
    t.valid = t.errors.is_empty();
    design.topology = Some(std::sync::Arc::new(t));
    design
}

/// Ids of the crossovers built at the ends of single-track stretches: above any drawn element's.
const NARROWING_ID: u32 = 3_000_000_000;

/// Purpose: the ids of the two crossovers of a track's single-track stretch `k` (onto the left
/// line at its start, off it at its end).
fn narrowing_ids(track: u32, k: usize) -> (u32, u32) {
    let base = NARROWING_ID
        .wrapping_add(track.wrapping_mul(64))
        .wrapping_add(2 * k as u32);
    (base, base + 1)
}

/// Purpose: the crossovers at the ends of the single-track stretches of double tracks (B091):
/// at the start one from the right line onto the left one, ending where the stretch starts; at
/// the end one from the left line back to the right one, starting where it ends. A stretch is
/// kept clear of the track's ends by a crossover length; one with no room left is not built.
/// Inputs: the drawing, the tracks fitted so far, and the default turnout of a track's mode
/// (its id and geometry). Output: the crossovers, as switches of the drawing.
fn narrowings(
    net: &Network,
    tracks: &[TrackGeo],
    turnout: impl Fn(u32) -> Option<(String, crate::params::TurnoutGeometry)>,
) -> Vec<crate::model::Switch> {
    let mut out = Vec::new();
    for t in net
        .tracks
        .iter()
        .filter(|t| t.tracks == 2 && !t.single.is_empty())
    {
        let (Some(g), Some((element, tg))) = (tracks.iter().find(|g| g.id == t.id), turnout(t.id))
        else {
            continue;
        };
        let lx = crate::switch::crossover_path(&tg, g.spacing).1;
        for (k, span) in t.single.iter().enumerate() {
            let a = span[0].min(span[1]).max(lx + g.spread_start + 1.0);
            let b = span[0].max(span[1]).min(g.length - lx - g.spread_end - 1.0);
            if b <= a {
                continue;
            }
            let (on, off) = narrowing_ids(t.id, k);
            let base = crate::model::Switch {
                id: on,
                kind: SwitchKind::Crossover,
                track: t.id,
                s: a - lx,
                element: element.clone(),
                side: 1,
                direction: 1,
                flip: false,
                pin: None,
            };
            out.push(crate::model::Switch {
                id: off,
                s: b,
                flip: true,
                ..base.clone()
            });
            out.push(base);
        }
    }
    out
}
