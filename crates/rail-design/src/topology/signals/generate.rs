//! Generating the signal plan on the sections: main signals in front of switch and crossing
//! areas, starters, storage exits, block, distant and speed signals.

use crate::design::Design;
use crate::topology::{
    outward, passes_through, section_scale, CrossingOut, LevelCrossingOut, NodeAt, PlatformEdge,
    Section, Seg, SwitchOut,
};
use std::collections::{BTreeMap, HashMap};

/// Purpose: the line speed at a distance along a section, km/h (None outside its ranges).
pub(in crate::topology) fn speed_at(s: &Section, x: f64) -> Option<f64> {
    s.speed_kmh
        .iter()
        .find(|r| x >= r.from_m - 1e-6 && x <= r.to_m + 1e-6)
        .map(|r| r.value)
}

/// A generated signal on a section.
pub(in crate::topology) struct SecSignal {
    pub(in crate::topology) seg: usize,
    pub(in crate::topology) x: f64,
    /// Governs trains moving from the section's `from` end towards its `to` end.
    pub(in crate::topology) to: bool,
    pub(in crate::topology) kind: crate::signal::SignalKind,
    /// What it is there for.
    pub(in crate::topology) purpose: Area,
    /// Speed shown by a speed signal, km/h.
    pub(in crate::topology) speed_kmh: Option<f64>,
}

/// What a generated signal protects, and what a stretch of section is kept clear for.
#[derive(Debug, Clone, PartialEq)]
pub(in crate::topology) enum Area {
    /// A switch's area up to its fouling points (document id).
    Switch(u32),
    /// A same-level crossing of two tracks (export id).
    Crossing(String),
    /// A level crossing with a street (export id).
    LevelCrossing(String),
    /// The end of a platform track (starter signal).
    Platform,
    /// The exit of a storage track joined straight to a running track.
    StorageExit,
    /// Plain line (block signal).
    Block,
    /// Announcing a main signal at braking distance (distant signal).
    Distant,
    /// A drop in line speed (speed signal, or its announcement).
    Speed,
}

impl Area {
    /// Purpose: the area in a sentence ("switch 5", "the crossing x3-7-0").
    pub(in crate::topology) fn label(&self) -> engine_msg::Msg {
        use engine_msg::msg;
        match self {
            Area::Switch(id) => msg!("rail.area.switch", id = id.to_string()),
            Area::Crossing(id) => msg!("rail.area.crossing", id = id.to_string()),
            Area::LevelCrossing(id) => msg!("rail.area.level_crossing", id = id.to_string()),
            Area::Platform => msg!("rail.area.platform"),
            Area::StorageExit => msg!("rail.area.storage_exit"),
            Area::Block => msg!("rail.area.block"),
            Area::Distant => msg!("rail.area.distant"),
            Area::Speed => msg!("rail.area.speed"),
        }
    }
}

/// The generated plan: on sections, in document form, and the areas no train may stand in.
pub(in crate::topology) struct Generated {
    /// Each generated signal on its section, with the same signal in document form (None when
    /// it has no document position).
    pub(in crate::topology) signals: Vec<(SecSignal, Option<crate::signal::Signal>)>,
    /// Per section: switch, crossing and level crossing areas `(from, to, what)`.
    pub(in crate::topology) areas: Vec<Vec<(f64, f64, Area)>>,
}

/// Purpose: a document signal's section and offset from the section's `from` end.
pub(in crate::topology) fn to_section(
    dz: &Design,
    segs: &[Seg],
    at: &crate::signal::SignalAt,
) -> Option<(usize, f64)> {
    use crate::signal::SignalAt;
    match *at {
        SignalAt::Track { track, line, s } => segs.iter().enumerate().find_map(|(i, g)| {
            let span = g.span?;
            (g.source.kind == "track"
                && g.source.id == track
                && g.source.index == line
                && s >= span[0] - 1e-6
                && s <= span[1] + 1e-6)
                .then(|| {
                    let (s0, k) = section_scale(g).unwrap_or((span[0], 1.0));
                    (i, (s - s0) * k)
                })
        }),
        SignalAt::Station { station, track, x } => {
            let st = dz.station(station)?;
            let i = segs
                .iter()
                .position(|g| g.id == format!("s{station}.{track}"))?;
            Some((i, st.track_s(track, x)))
        }
        SignalAt::Leg { switch, leg, x } => {
            let i = segs
                .iter()
                .position(|g| g.id == format!("w{switch}.{leg}"))?;
            Some((i, x))
        }
    }
}

/// Purpose: a section position in document form.
pub(in crate::topology) fn to_anchor(
    dz: &Design,
    g: &Seg,
    x: f64,
) -> Option<crate::signal::SignalAt> {
    use crate::signal::SignalAt;
    match g.source.kind {
        "track" => {
            let (s0, k) = section_scale(g)?;
            Some(SignalAt::Track {
                track: g.source.id,
                line: g.source.index,
                s: s0 + x / k,
            })
        }
        "station" => {
            let st = dz.station(g.source.id)?;
            Some(SignalAt::Station {
                station: g.source.id,
                track: g.source.index,
                x: st.track_a(g.source.index, x),
            })
        }
        _ => Some(SignalAt::Leg {
            switch: g.source.id,
            leg: g.source.index,
            x,
        }),
    }
}

/// Purpose: whether a train standing `rest_m` beyond one end of a section, on the sections joined
/// to it there, would stand in a switch, crossing or level crossing area.
/// Inputs: the segments, nodes, node of each section end, the areas and lengths per section, the
/// section end (section, 0 start / 1 end), the length beyond it, m, and how many sections deep to
/// look. Output: true when it would.
#[allow(clippy::too_many_arguments)]
pub(in crate::topology) fn fouls_behind(
    segs: &[Seg],
    nodes: &[NodeAt],
    node_of: &BTreeMap<(usize, usize), String>,
    areas: &[Vec<(f64, f64, Area)>],
    len: &[f64],
    (seg, end): (usize, usize),
    rest_m: f64,
    depth: u32,
) -> bool {
    let Some(id) = node_of.get(&(seg, end)) else {
        return false;
    };
    let Some(n) = nodes.iter().find(|n| &n.0 == id) else {
        return false;
    };
    let out = outward(&segs[seg].pts, end == 0);
    n.2.iter()
        .filter(|&&(si, e)| (si, e) != (seg, end))
        // Only the sections a train passes into from this one (as for the links).
        .filter(|&&(si, e)| passes_through(outward(&segs[si].pts, e == 0), out))
        .any(|&(si, e)| {
            let (lo, hi) = if e == 0 {
                (0.0, rest_m)
            } else {
                (len[si] - rest_m, len[si])
            };
            areas[si]
                .iter()
                .any(|(a, b, _)| *a < hi - 0.5 && *b > lo + 0.5)
                || (rest_m > len[si] + 0.5
                    && depth > 0
                    && fouls_behind(
                        segs,
                        nodes,
                        node_of,
                        areas,
                        len,
                        (si, 1 - e),
                        rest_m - len[si],
                        depth - 1,
                    ))
        })
}

/// Purpose: generate the signal plan (ADR-0030 point 7) on the sections, and the same plan in
/// document form. Rules (see [`crate::signal`]):
///
/// - main signals facing every switch area: `signal_before_switch_m` in front of a switch point,
///   at the fouling point on a leg; facing every same-level crossing at its fouling points;
///   none where it would stand inside another area, or where a train waiting at it would not
///   fit before the area behind it, on its section or the ones behind (the two areas are then
///   protected as one);
/// - starter signals at the ends of platform tracks that continue (not for driving on sight);
/// - block signals on plain running line, both directions, no further apart than the block
///   length (braking distance + sighting + overlap), avoiding switch areas, crossings and level
///   crossings (not for driving on sight).
#[allow(clippy::too_many_arguments)]
pub(in crate::topology) fn generate_signals(
    dz: &Design,
    segs: &[Seg],
    sections: &[Section],
    nodes: &[NodeAt],
    node_of: &BTreeMap<(usize, usize), String>,
    switches: &[SwitchOut],
    crossings: &[CrossingOut],
    level_crossings: &[LevelCrossingOut],
    platforms: &[PlatformEdge],
) -> Generated {
    use crate::signal::{block_length_m, system_of, SignalKind, System};
    let idx: BTreeMap<&str, usize> = segs
        .iter()
        .enumerate()
        .map(|(i, s)| (s.id.as_str(), i))
        .collect();
    let len: Vec<f64> = sections.iter().map(|s| s.length_m).collect();
    let storage = |i: usize| sections[i].usage == "storage";
    let params = |i: usize| dz.params_for(segs[i].mode);
    let mut areas: Vec<Vec<(f64, f64, Area)>> = vec![vec![]; segs.len()];
    let mut cands: Vec<SecSignal> = Vec::new();
    let main_kind = |i: usize| {
        if storage(i) {
            SignalKind::Shunting
        } else {
            SignalKind::Main
        }
    };

    // Switch areas, from the fouling points.
    for sw in switches {
        for f in &sw.fouling_points {
            let (Some(&si), Some(&ai)) =
                (idx.get(f.section.as_str()), idx.get(f.at_section.as_str()))
            else {
                continue;
            };
            let Some(n) = nodes.iter().find(|n| n.0 == f.node) else {
                continue;
            };
            let Some(&(_, e)) = n.2.iter().find(|x| x.0 == si) else {
                continue;
            };
            if si == ai {
                let d = f.distance_m.min(len[si]);
                let (x, to, (a0, a1)) = if e == 0 {
                    let x = if d == 0.0 {
                        params(si).signal_before_switch_m.min(len[si])
                    } else {
                        d
                    };
                    (x, false, (0.0, d))
                } else {
                    let x = if d == 0.0 {
                        (len[si] - params(si).signal_before_switch_m).max(0.0)
                    } else {
                        len[si] - d
                    };
                    (x, true, (len[si] - d, len[si]))
                };
                areas[si].push((a0, a1, Area::Switch(sw.id)));
                cands.push(SecSignal {
                    seg: si,
                    x,
                    to,
                    kind: main_kind(si),
                    purpose: Area::Switch(sw.id),
                    speed_kmh: None,
                });
            } else {
                areas[si].push((0.0, len[si], Area::Switch(sw.id)));
                let far = &node_of[&(si, 1 - e)];
                let entered_from = node_of.get(&(ai, 0)) == Some(far);
                let o = f.at_offset_m;
                if entered_from {
                    areas[ai].push((0.0, o, Area::Switch(sw.id)));
                    cands.push(SecSignal {
                        seg: ai,
                        x: o,
                        to: false,
                        kind: main_kind(ai),
                        purpose: Area::Switch(sw.id),
                        speed_kmh: None,
                    });
                } else {
                    areas[ai].push((o, len[ai], Area::Switch(sw.id)));
                    cands.push(SecSignal {
                        seg: ai,
                        x: o,
                        to: true,
                        kind: main_kind(ai),
                        purpose: Area::Switch(sw.id),
                        speed_kmh: None,
                    });
                }
            }
        }
    }
    // Same-level crossings of two alignments, at their fouling points.
    for c in crossings.iter().filter(|c| c.conflict) {
        for tr in &c.tracks {
            for sid in &tr.sections {
                let Some(&i) = idx.get(sid.as_str()) else {
                    continue;
                };
                let Some((s0, k)) = section_scale(&segs[i]) else {
                    continue;
                };
                let a = (tr.chainage_m - tr.fouling_before_m - s0) * k;
                let b = (tr.chainage_m + tr.fouling_after_m - s0) * k;
                areas[i].push((a.max(0.0), b.min(len[i]), Area::Crossing(c.id.clone())));
                if a >= 0.0 {
                    cands.push(SecSignal {
                        seg: i,
                        x: a,
                        to: true,
                        kind: main_kind(i),
                        purpose: Area::Crossing(c.id.clone()),
                        speed_kmh: None,
                    });
                }
                if b <= len[i] {
                    cands.push(SecSignal {
                        seg: i,
                        x: b,
                        to: false,
                        kind: main_kind(i),
                        purpose: Area::Crossing(c.id.clone()),
                        speed_kmh: None,
                    });
                }
            }
        }
    }
    // Level crossings: no train stands on them.
    for lc in level_crossings {
        for sid in &lc.sections {
            let Some(&i) = idx.get(sid.as_str()) else {
                continue;
            };
            let Some((s0, k)) = section_scale(&segs[i]) else {
                continue;
            };
            let (a, b) = (
                (lc.chainage_m - lc.rail_zone_m - s0) * k,
                (lc.chainage_m + lc.rail_zone_m - s0) * k,
            );
            areas[i].push((
                a.max(0.0),
                b.min(len[i]),
                Area::LevelCrossing(lc.id.clone()),
            ));
        }
    }
    let inside = |i: usize, x: f64, areas: &Vec<Vec<(f64, f64, Area)>>| {
        areas[i].iter().any(|(a, b, _)| x > a + 0.5 && x < b - 0.5)
    };
    let mut out: Vec<SecSignal> = Vec::new();
    // The signals of each section and direction, by their place in `out`: looking through all of them for
    // each new one took most of a large railway's build (Syria, 17 Dec).
    let mut by: HashMap<(usize, bool), Vec<usize>> = HashMap::new();
    let push =
        |out: &mut Vec<SecSignal>, by: &mut HashMap<(usize, bool), Vec<usize>>, sig: SecSignal| {
            let here = by.entry((sig.seg, sig.to)).or_default();
            if !here.iter().any(|&k| (out[k].x - sig.x).abs() < 1.0) {
                here.push(out.len());
                out.push(sig);
            }
        };
    // The legs of a double junction or scissors crossover cross the other track inside the
    // switch: the whole leg is one switch area for train detection, so a signal part-way along
    // it would split that area and the layout could not be used (Damascus test, bug 8). A
    // signal for trains coming off the leg's far end goes to that end, where the leg meets the
    // track beyond (so trains leaving a depot through the junction still get a route); one for
    // trains entering the leg from the switch is left out, the signals in front of the switch
    // protect it.
    let leg_of_junction = |seg: usize| {
        let g = &segs[seg];
        g.source.kind == "switch"
            && dz.switch(g.source.id).is_some_and(|w| {
                matches!(
                    w.kind,
                    crate::model::SwitchKind::DoubleJunction | crate::model::SwitchKind::Scissors
                )
            })
    };
    let mut moved: Vec<SecSignal> = Vec::new();
    for mut c in cands {
        if leg_of_junction(c.seg) && c.x > 0.5 && c.x < len[c.seg] - 0.5 {
            if c.to {
                continue;
            }
            // On the plain section beyond the leg's far end, at the end that meets the leg, so
            // a train standing there (for example on a depot's storage track) starts its route
            // at it; on the leg's end when nothing plain follows.
            let beyond = node_of.get(&(c.seg, 1)).and_then(|id| {
                nodes.iter().find(|n| &n.0 == id).and_then(|n| {
                    n.2.iter()
                        .find(|&&(si, _)| si != c.seg && segs[si].source.kind != "switch")
                        .copied()
                })
            });
            match beyond {
                Some((si, e)) => {
                    c.seg = si;
                    c.to = e == 1;
                    c.x = if e == 1 { len[si] } else { 0.0 };
                    c.kind = main_kind(si);
                }
                None => c.x = len[c.seg],
            }
        }
        moved.push(c);
    }
    for c in moved {
        if inside(c.seg, c.x, &areas) {
            continue;
        }
        // The train waits behind the signal: it must fit before the area behind it.
        let train = dz.train_length_for(segs[c.seg].mode);
        let (lo, hi) = if c.to {
            (c.x - train, c.x - 0.5)
        } else {
            (c.x + 0.5, c.x + train)
        };
        if areas[c.seg].iter().any(|(a, b, _)| *a < hi && *b > lo) {
            continue;
        }
        // Where the section is shorter than the train, the rest of it stands on the sections
        // behind: not in a switch area there either. Signal g27 of the Damascus drawing stood on a
        // 2 m piece between the two halves of scissors crossover w173, and a tram held at it stood
        // on the crossover's first half, which the next train's route needed (deadlock).
        let spill = if c.to {
            train - c.x
        } else {
            c.x + train - len[c.seg]
        };
        let back = usize::from(!c.to);
        if spill > 0.5 && fouls_behind(segs, nodes, node_of, &areas, &len, (c.seg, back), spill, 4)
        {
            continue;
        }
        push(&mut out, &mut by, c);
    }
    // Starters at the ends of platform tracks that continue.
    let mut seen = std::collections::BTreeSet::new();
    for pe in platforms {
        let Some(&i) = idx.get(pe.section.as_str()) else {
            continue;
        };
        if !seen.insert(i) || system_of(params(i)) == System::LineOfSight {
            continue;
        }
        for e in [0usize, 1] {
            let continues = nodes
                .iter()
                .find(|n| n.0 == node_of[&(i, e)])
                .is_some_and(|n| n.2.len() > 1);
            if continues {
                push(
                    &mut out,
                    &mut by,
                    SecSignal {
                        seg: i,
                        x: if e == 1 { len[i] } else { 0.0 },
                        to: e == 1,
                        kind: SignalKind::Main,
                        purpose: Area::Platform,
                        speed_kmh: None,
                    },
                );
            }
        }
    }
    // Exits of storage tracks joined straight to a running track (a siding beyond a terminal
    // station's end, with no switch): the signals in front of a switch do not cover them, so a
    // train put away there would have no signal to leave by (Damascus test, bug 15). On any
    // signalling system, trams included, since a route starts only at a signal.
    for i in (0..segs.len()).filter(|&i| storage(i)) {
        for e in [0usize, 1] {
            let Some(n) = node_of
                .get(&(i, e))
                .and_then(|id| nodes.iter().find(|n| &n.0 == id))
            else {
                continue;
            };
            let others: Vec<usize> = n.2.iter().map(|x| x.0).filter(|&s| s != i).collect();
            let plain_join = !others.is_empty()
                && others
                    .iter()
                    .all(|&s| !storage(s) && segs[s].source.kind != "switch");
            let to = e == 1;
            let x = if to { len[i] } else { 0.0 };
            if !plain_join || inside(i, x, &areas) || by.contains_key(&(i, to)) {
                continue;
            }
            push(
                &mut out,
                &mut by,
                SecSignal {
                    seg: i,
                    x,
                    to,
                    kind: SignalKind::Shunting,
                    purpose: Area::StorageExit,
                    speed_kmh: None,
                },
            );
        }
    }
    // Block signals on plain running line.
    for i in 0..segs.len() {
        let p = params(i);
        if segs[i].source.kind != "track" || storage(i) || system_of(p) == System::LineOfSight {
            continue;
        }
        let vmax = sections[i]
            .speed_kmh
            .iter()
            .map(|r| r.value)
            .fold(0.0, f64::max)
            .max(1.0);
        let block = block_length_m(p, vmax);
        for to in [true, false] {
            let mut cuts: Vec<f64> = vec![0.0, len[i]];
            cuts.extend(by.get(&(i, to)).into_iter().flatten().map(|&k| out[k].x));
            for (a, b, _) in &areas[i] {
                cuts.push(*a);
                cuts.push(*b);
            }
            cuts.retain(|x| *x >= 0.0 && *x <= len[i]);
            cuts.sort_by(f64::total_cmp);
            for w in cuts.windows(2) {
                let gap = w[1] - w[0];
                if inside(i, (w[0] + w[1]) / 2.0, &areas) {
                    continue;
                }
                let n = (gap / block).ceil() as usize;
                for k in 1..n {
                    let x = w[0] + gap * k as f64 / n as f64;
                    if !inside(i, x, &areas) {
                        push(
                            &mut out,
                            &mut by,
                            SecSignal {
                                seg: i,
                                x,
                                to,
                                kind: SignalKind::Block,
                                purpose: Area::Block,
                                speed_kmh: None,
                            },
                        );
                    }
                }
            }
        }
    }
    // Distant signals: a main signal with no main or block signal of its direction within a
    // block length behind it on its section is announced at braking distance plus sighting
    // distance (lineside fixed block only; under cab signalling the cab announces it).
    let mut distant = Vec::new();
    for o in out.iter().filter(|o| o.kind == SignalKind::Main) {
        let p = params(o.seg);
        if storage(o.seg) || system_of(p) != System::FixedBlock {
            continue;
        }
        let kmh = speed_at(&sections[o.seg], o.x).unwrap_or(p.design_speed_kmh);
        let back = |x: f64| if o.to { o.x - x } else { x - o.x };
        let block = block_length_m(p, kmh);
        let announced = by
            .get(&(o.seg, o.to))
            .into_iter()
            .flatten()
            .map(|&k| &out[k])
            .any(|q| {
                matches!(q.kind, SignalKind::Main | SignalKind::Block)
                    && back(q.x) > 0.5
                    && back(q.x) <= block
            });
        let d = crate::signal::braking_m(p, kmh) + p.sighting_m;
        let x = if o.to { o.x - d } else { o.x + d };
        if announced || x < 0.0 || x > len[o.seg] || inside(o.seg, x, &areas) {
            continue;
        }
        distant.push(SecSignal {
            seg: o.seg,
            x,
            to: o.to,
            kind: SignalKind::Distant,
            purpose: Area::Distant,
            speed_kmh: None,
        });
    }
    for d in distant {
        push(&mut out, &mut by, d);
    }
    // Speed signals where the line speed drops along a section, and their announcement at
    // braking distance from the higher speed to the lower (lineside fixed block only).
    for i in 0..segs.len() {
        let p = params(i);
        if segs[i].source.kind != "track" || storage(i) || system_of(p) != System::FixedBlock {
            continue;
        }
        let r = &sections[i].speed_kmh;
        for w in r.windows(2) {
            let (v1, v2) = (w[0].value, w[1].value);
            if (v1 - v2).abs() < 1.0 {
                continue;
            }
            // Trains moving to the `to` end slow down at the start of w[1]; trains moving the
            // other way at the end of w[0].
            let (to, x, high, low) = if v2 < v1 {
                (true, w[1].from_m, v1, v2)
            } else {
                (false, w[0].to_m, v2, v1)
            };
            let b = p.service_braking_ms2.max(0.1);
            let d = ((high / 3.6).powi(2) - (low / 3.6).powi(2)) / (2.0 * b) + p.sighting_m;
            push(
                &mut out,
                &mut by,
                SecSignal {
                    seg: i,
                    x,
                    to,
                    kind: SignalKind::Speed,
                    purpose: Area::Speed,
                    speed_kmh: Some(low),
                },
            );
            let xw = if to { x - d } else { x + d };
            if (0.0..=len[i]).contains(&xw) {
                push(
                    &mut out,
                    &mut by,
                    SecSignal {
                        seg: i,
                        x: xw,
                        to,
                        kind: SignalKind::SpeedWarning,
                        purpose: Area::Speed,
                        speed_kmh: Some(low),
                    },
                );
            }
        }
    }
    out.sort_by(|a, b| {
        segs[a.seg]
            .id
            .cmp(&segs[b.seg].id)
            .then(a.x.total_cmp(&b.x))
            .then(b.to.cmp(&a.to))
    });
    let mut id = crate::signal::next_id(&dz.network);
    let signals = out
        .into_iter()
        .map(|o| {
            // Leg and line sections run with their source's direction; station tracks too.
            let doc = to_anchor(dz, &segs[o.seg], o.x).map(|at| {
                let sig = crate::signal::Signal {
                    id,
                    at,
                    facing: if o.to { 1 } else { -1 },
                    kind: o.kind,
                    name: String::new(),
                    speed_kmh: o.speed_kmh,
                };
                id += 1;
                sig
            });
            (o, doc)
        })
        .collect();
    Generated { signals, areas }
}
