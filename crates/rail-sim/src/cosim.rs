//! Street running with the road simulation (ADR-0007, amended 2026-12-22): the kernel's side of
//! the co-simulation.
//!
//! A **street stretch** is track that runs along a street (the topology export's
//! `street_running`). The tram keeps its place in the kernel the whole way, so the interlocking
//! still locks its routes, its sections stay occupied and level crossings are triggered as on its
//! own track. What changes on a stretch is who moves it:
//!
//! - **Hand out.** When its head reaches the stretch (the portal), the tram is *out*: from then
//!   on the road simulation drives it among the traffic and reports, each step, how far it went,
//!   its speed and whether it stands at a tram stop ([`NetworkSim::drive_on_street`]). The kernel
//!   takes that motion instead of its own, never past the end of the tram's authority. A tram the
//!   road simulation does not report on drives itself, as without co-simulation.
//! - **Entry.** The road simulation says whether there is room at each end of a stretch
//!   ([`NetworkSim::set_entry_open`]); a tram whose way enters a stretch with no room stops at
//!   the portal.
//! - **Take back.** When its head leaves the stretch, the kernel drives it again. The road
//!   simulation stops it before the end of its authority, which [`NetworkSim::street_trains`]
//!   gives, so a tram goes back onto its own track only once its route there is set.
//! - **Stops.** At a tram stop on the street, the road simulation holds the tram for the dwell
//!   and until the planned departure; the kernel records the call when the road simulation says
//!   it stands at the stop, and the departure when it moves the tram on.
//!
//! - **Waiting for the road.** A tram standing at a portal with no room, or in the street's
//!   traffic, waits for the road: the kernel's deadlock check does not count it as stuck.
//!
//! [`NetworkSim::street_events`] says when each tram was handed out and taken back.
//!
//! - **Level crossings.** The kernel's trains close them; [`NetworkSim::crossing_states`] gives
//!   each one's state, so the road simulation's barriers follow the trains as they run.

use engine_msg::{msg, Msg};
use rail_model::{Dir, Model, PieceId};
use serde::{Deserialize, Serialize};

use super::{NetworkSim, Path, Status, Train};

/// A tram reported at a stop this close to the kernel's stop point is put on it, m (the road
/// network's lanes are a little shorter or longer than the track).
const STOP_SNAP_M: f64 = 15.0;
/// Parts of one stretch closer than this on a train's path are one stretch, m.
const JOIN_M: f64 = 1.0;
/// How far ahead [`NetworkSim::street_trains`] lists a tram that has not reached a stretch, m.
const AHEAD_M: f64 = 500.0;

/// A level crossing's state, as the road simulation's barrier shows it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct CrossingView {
    /// Id on the compiled network: the topology export's id, `@` and the section's id.
    pub id: String,
    /// `open`, `closing` (warning lights on, barriers lowering) or `closed`.
    pub state: &'static str,
}

/// A street stretch on the compiled network.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub struct Stretch {
    /// Id from the topology export (`sr{track}-{way}-{n}`).
    pub id: String,
    /// Which line of the alignment (0, and 1 for the second track of a double track).
    pub line: u32,
    /// The track along the street, in order: (model track id, from, to), m along the track
    /// (`from` > `to` where the track runs against the stretch).
    pub parts: Vec<(String, f64, f64)>,
}

/// A piece of a stretch.
#[derive(Clone, Copy, Debug, PartialEq)]
struct StretchPiece {
    piece: PieceId,
    /// Chainage on the piece's track it covers.
    c0: f64,
    c1: f64,
    /// Where the part's `from` end is along the stretch, m; and the part's `from` chainage.
    offset: f64,
    from: f64,
    /// Whether the track's chainage grows along the stretch.
    up: bool,
}

impl StretchPiece {
    /// Purpose: how far along the stretch a point of the piece is, m.
    fn along(&self, ch: f64) -> f64 {
        self.offset
            + if self.up {
                ch - self.from
            } else {
                self.from - ch
            }
    }
}

/// What the road simulation reports about a tram it drives.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Driven {
    /// Distance driven in the step, m.
    ds: f64,
    /// Speed at the end of the step, m/s.
    v: f64,
    /// Whether it stands at a tram stop.
    at_stop: bool,
}

/// A stretch on a train's path: (start, end) in path coordinates, stretch index, end it enters,
/// and how far from that end the path comes onto it, m (a path that starts on the street: a run
/// from a stop there).
#[derive(Clone, Copy, Debug, PartialEq)]
struct OnPath {
    s0: f64,
    s1: f64,
    stretch: usize,
    end: u8,
    from: f64,
}

/// Per train: the stretches on its current path, whether it is out, and the street's report.
#[derive(Clone, Debug, Default)]
pub(super) struct TrainStreet {
    /// Stretches on the path, worked out when first needed for this path.
    on_path: Option<Vec<OnPath>>,
    /// The stretch it is out on.
    out: Option<OnPath>,
    /// The road simulation's report for the next step.
    pub(super) driven: Option<Driven>,
    /// Standing at a portal because the street has no room.
    pub(super) held: bool,
    /// The stretch it runs up to too fast to stop before its portal, which had room then: it goes
    /// in even if the street has none by the time it gets there.
    committed: Option<OnPath>,
}

impl TrainStreet {
    /// Purpose: the train has a new path (its next run): the stretches on it are worked out again.
    pub(super) fn new_path(&mut self) {
        self.on_path = None;
        self.driven = None;
        self.committed = None;
    }
}

/// The kernel's street stretches.
#[derive(Clone, Debug, Default)]
pub(super) struct Street {
    stretches: Vec<Stretch>,
    /// Pieces of each stretch.
    pieces: Vec<Vec<StretchPiece>>,
    /// Length of each stretch, m.
    lengths: Vec<f64>,
    /// Room at each end of each stretch.
    open: Vec<[bool; 2]>,
    events: Vec<StreetEvent>,
}

/// A tram moving between the kernel and the road simulation.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub enum StreetEvent {
    /// The tram's head reached the stretch: the road simulation drives it.
    HandedOut {
        /// Time, s.
        t: f64,
        /// Vehicle.
        train: usize,
        /// Stretch index.
        stretch: usize,
        /// End of the stretch it entered (0 its start, 1 its end).
        end: u8,
        /// Speed, m/s.
        speed_mps: f64,
    },
    /// The tram's head left the stretch: the kernel drives it.
    TakenBack {
        /// Time, s.
        t: f64,
        /// Vehicle.
        train: usize,
        /// Stretch index.
        stretch: usize,
        /// Speed, m/s.
        speed_mps: f64,
    },
}

/// A tram on or approaching a stretch, for the road simulation.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct StreetTrain {
    /// Vehicle.
    pub train: usize,
    /// Index of the line of its current run (in the planned lines).
    pub line: usize,
    /// Stretch index.
    pub stretch: usize,
    /// End of the stretch it enters (0 its start, 1 its end).
    pub end: u8,
    /// Whether the road simulation drives it now.
    pub out: bool,
    /// Its head from the portal it enters through, m (negative before it). A run that starts on
    /// the street starts past it.
    pub head_m: f64,
    /// Length of the stretch, m.
    pub length_m: f64,
    /// The end of its authority from the portal, m: the road simulation stops it before.
    pub authority_m: f64,
    /// Speed, m/s.
    pub speed_mps: f64,
    /// Highest speed the kernel permits at its head, m/s.
    pub max_speed_mps: f64,
    /// Train length, m.
    pub length_train_m: f64,
    /// Its stops on the stretch still ahead: from the portal, m; least dwell, s; planned
    /// departure, s (for the end of its run on the street: no dwell, the planned arrival). The
    /// road simulation holds it at each stop for the dwell and until the planned departure: the
    /// kernel lets it go when the road simulation moves it on.
    pub stops: Vec<(f64, f64, f64)>,
}

/// Purpose: the street stretches of a topology export on the network compiled from it.
/// Inputs: the export (JSON text) and the model.
/// Output: the stretches with their track in model terms. A stretch whose sections are not in
/// the model (left out by the import) is left out.
pub fn stretches_from_topology(json: &str, m: &Model) -> Result<Vec<Stretch>, Msg> {
    #[derive(Deserialize)]
    struct Source {
        #[serde(rename = "ref")]
        reference: u32,
        #[serde(default)]
        index: u32,
        #[serde(default)]
        chainage_m: Option<[f64; 2]>,
    }
    #[derive(Deserialize)]
    struct Section {
        id: String,
        source: Source,
        length_m: f64,
    }
    #[derive(Deserialize)]
    struct Run {
        id: String,
        track: u32,
        from_m: f64,
        to_m: f64,
        sections: Vec<String>,
    }
    #[derive(Deserialize)]
    struct Topo {
        sections: Vec<Section>,
        #[serde(default)]
        street_running: Vec<Run>,
    }
    let t: Topo = serde_json::from_str(json)
        .map_err(|e| msg!("rail.model.topology_unreadable", error = e.to_string()))?;
    let mut out = Vec::new();
    for r in &t.street_running {
        // Each line of a double track is a stretch of its own.
        let mut lines: std::collections::BTreeMap<u32, Vec<(f64, String, f64, f64)>> =
            Default::default();
        for sid in &r.sections {
            let Some(s) = t.sections.iter().find(|s| &s.id == sid) else {
                continue;
            };
            let Some([a, b]) = s.source.chainage_m else {
                continue;
            };
            if s.source.reference != r.track || (b - a).abs() < 1e-9 {
                continue;
            }
            // The stretch on the section, in the section's own metres.
            let k = s.length_m / (b - a).abs();
            let at = |c: f64| ((c - a) * (b - a).signum() * k).clamp(0.0, s.length_m);
            let (x0, x1) = (at(r.from_m).min(at(r.to_m)), at(r.from_m).max(at(r.to_m)));
            if x1 - x0 < 1e-6 {
                continue;
            }
            // The import splits a section into tracks `id/0`, `id/1`… one after the other.
            let subs: Vec<&rail_model::TrackSpec> = match m.tracks.iter().find(|x| x.id == s.id) {
                Some(x) => vec![x],
                None => (0..)
                    .map_while(|k| m.tracks.iter().find(|x| x.id == format!("{}/{k}", s.id)))
                    .collect(),
            };
            let mut from = 0.0;
            for sub in subs {
                let to = from + sub.length_m;
                let (u0, u1) = (x0.max(from), x1.min(to));
                if u1 - u0 > 1e-6 {
                    // Order along the stretch: its chainage at the part's start.
                    // Parts go the way of the alignment's chainage: a section drawn the other way
                    // is run from its end.
                    let c = a + (b - a).signum() * (u0.min(u1) / k);
                    let c = c.min(a + (b - a).signum() * (u1 / k));
                    let (p0, p1) = if b > a {
                        (u0 - from, u1 - from)
                    } else {
                        (u1 - from, u0 - from)
                    };
                    lines
                        .entry(s.source.index)
                        .or_default()
                        .push((c, sub.id.clone(), p0, p1));
                }
                from = to;
            }
        }
        for (line, mut parts) in lines {
            parts.sort_by(|x, y| x.0.total_cmp(&y.0));
            out.push(Stretch {
                id: r.id.clone(),
                line,
                parts: parts.into_iter().map(|(_, id, a, b)| (id, a, b)).collect(),
            });
        }
    }
    Ok(out)
}

impl NetworkSim<'_> {
    /// Purpose: set the street stretches the road simulation drives trams on.
    /// Inputs: the stretches, their tracks in model terms (a track not in the model is left out).
    pub fn set_street(&mut self, stretches: Vec<Stretch>) {
        let m = self.m;
        let mut pieces = Vec::with_capacity(stretches.len());
        let mut lengths = Vec::with_capacity(stretches.len());
        for st in &stretches {
            let mut ps = Vec::new();
            let mut offset = 0.0;
            for (id, from, to) in &st.parts {
                let Some(ti) = m.tracks.iter().position(|t| &t.id == id) else {
                    continue;
                };
                let (a, b) = (from.min(*to), from.max(*to));
                for (pi, pc) in m.pieces.iter().enumerate() {
                    if pc.track == ti && pc.to_m > a + 1e-9 && pc.from_m < b - 1e-9 {
                        ps.push(StretchPiece {
                            piece: pi as PieceId,
                            c0: pc.from_m.max(a),
                            c1: pc.to_m.min(b),
                            offset,
                            from: *from,
                            up: to >= from,
                        });
                    }
                }
                offset += b - a;
            }
            pieces.push(ps);
            lengths.push(offset);
        }
        self.street = super::cosim::Street {
            open: vec![[true; 2]; stretches.len()],
            stretches,
            pieces,
            lengths,
            events: Vec::new(),
        };
        for tr in &mut self.trains {
            tr.street = TrainStreet::default();
        }
    }

    /// Purpose: the street stretches set.
    pub fn stretches(&self) -> &[Stretch] {
        &self.street.stretches
    }

    /// Purpose: the ways the planned runs take along the street: each stretch end a run's path
    /// (with the way behind its start) enters by.
    /// Output: (stretch index, end: 0 its start, 1 its end), each once, in order.
    pub fn planned_street_entries(&self) -> Vec<(usize, u8)> {
        let mut out = std::collections::BTreeSet::new();
        if self.street.stretches.is_empty() {
            return Vec::new();
        }
        for tr in &self.trains {
            for run in tr.runs.iter().filter(|r| !r.routes.is_empty()) {
                let back = tr.params.length_m + 400.0;
                let path = super::build_path(self.m, &self.il, &run.routes, back, None);
                for o in on_path(self.m, &self.street, &path) {
                    out.insert((o.stretch, o.end));
                }
            }
        }
        out.into_iter().collect()
    }

    /// Purpose: say whether the street has room for a tram entering a stretch at one end.
    /// Inputs: stretch index, end (0 its start, 1 its end), whether there is room.
    pub fn set_entry_open(&mut self, stretch: usize, end: u8, open: bool) {
        if let Some(o) = self.street.open.get_mut(stretch) {
            o[usize::from(end.min(1))] = open;
        }
    }

    /// Purpose: report the road simulation's step of a tram it drives, for the kernel's next step.
    /// Inputs: vehicle, distance driven, m; speed, m/s; whether it stands at a tram stop.
    /// Output: false if the tram is not out on the street (the report is not used).
    pub fn drive_on_street(&mut self, train: usize, ds: f64, v: f64, at_stop: bool) -> bool {
        let Some(tr) = self.trains.iter_mut().find(|t| t.vehicle == train) else {
            return false;
        };
        if tr.street.out.is_none() || tr.status == Status::Done {
            return false;
        }
        tr.street.driven = Some(Driven {
            ds: ds.max(0.0),
            v: v.max(0.0),
            at_stop,
        });
        true
    }

    /// Purpose: the trams on a stretch, or within reach of one, for the road simulation.
    pub fn street_trains(&mut self) -> Vec<StreetTrain> {
        let mut out = Vec::new();
        for ti in 0..self.trains.len() {
            if self.trains[ti].status == Status::Done {
                continue;
            }
            ensure_on_path(self, ti);
            let tr = &self.trains[ti];
            let on_path = tr.street.on_path.as_deref().unwrap_or(&[]);
            let here = tr.street.out.or_else(|| {
                on_path
                    .iter()
                    .find(|o| o.s1 > tr.s && o.s0 - tr.s <= AHEAD_M)
                    .copied()
            });
            let Some(o) = here else { continue };
            let run = &tr.runs[tr.k];
            let on = |x: f64| x >= o.s0 - 1e-6 && x <= o.s1 + 1e-6;
            // From the stretch's end it enters through, whatever part of it the path covers: the
            // road simulation's way is the whole stretch.
            // Before the stretch (a track that joins it partway), from where the path comes on.
            let at = |x: f64| {
                if x < o.s0 {
                    x - o.s0
                } else {
                    x - o.s0 + o.from
                }
            };
            let mut stops: Vec<(f64, f64, f64)> = run.stops[tr.next_stop.min(run.stops.len())..]
                .iter()
                .filter(|x| on(x.0))
                .map(|x| (at(x.0), x.1, x.3))
                .collect();
            // A run that ends on the street ends at a stop there (a terminus in the street).
            if on(run.end_m) {
                stops.push((at(run.end_m), 0.0, run.timing.time_at(run.end_m, 0.0)));
            }
            let length_m = self.street.lengths.get(o.stretch).copied().unwrap_or(0.0);
            out.push(StreetTrain {
                train: tr.vehicle,
                line: run.line,
                stretch: o.stretch,
                end: o.end,
                out: tr.street.out.is_some(),
                head_m: at(tr.s),
                length_m: length_m.max(o.from + o.s1 - o.s0),
                authority_m: at(tr.last_eoa - self.p.eoa_margin_m),
                speed_mps: tr.v,
                max_speed_mps: self.static_speed(tr, tr.params.service_decel_mps2),
                length_train_m: tr.params.length_m,
                stops,
            });
        }
        out
    }

    /// Purpose: take the trams handed out and taken back since the last call.
    pub fn street_events(&mut self) -> Vec<StreetEvent> {
        std::mem::take(&mut self.street.events)
    }

    /// Purpose: each level crossing's state now, in model order.
    pub fn crossing_states(&self) -> Vec<CrossingView> {
        self.m
            .level_crossings
            .iter()
            .enumerate()
            .map(|(i, lc)| CrossingView {
                id: lc.spec.id.clone(),
                state: match self.il.crossing_state(i) {
                    rail_interlocking::CrossingState::Open => "open",
                    rail_interlocking::CrossingState::Closing { .. } => "closing",
                    rail_interlocking::CrossingState::Closed => "closed",
                },
            })
            .collect()
    }

    /// Purpose: the level crossings on some of the street stretches, by id (`id@section`).
    /// There a tram crosses the street in a junction of the road traffic, which gives way to it as
    /// to any vehicle: a barrier closing the street there holds cars inside the very junction the
    /// tram must cross (Damascus: a tram stood in a junction for the rest of the run).
    /// Inputs: indices of the stretches (as set by [`NetworkSim::set_street`]).
    pub fn street_crossings(&self, stretches: &[usize]) -> Vec<String> {
        self.m
            .level_crossings
            .iter()
            .filter(|lc| {
                let at = lc.spec.position_m;
                stretches
                    .iter()
                    .filter_map(|&k| self.street.pieces.get(k))
                    .flatten()
                    .any(|p| p.piece == lc.piece && at >= p.c0 - 1e-6 && at <= p.c1 + 1e-6)
            })
            .map(|lc| lc.spec.id.clone())
            .collect()
    }
}

/// Purpose: work out the stretches on a train's current path, once per path.
fn ensure_on_path(sim: &mut NetworkSim, ti: usize) {
    if sim.trains[ti].street.on_path.is_some() || sim.street.stretches.is_empty() {
        return;
    }
    let found = on_path(sim.m, &sim.street, &sim.trains[ti].path);
    sim.trains[ti].street.on_path = Some(found);
}

fn on_path(m: &Model, st: &Street, path: &Path) -> Vec<OnPath> {
    // Each piece of a stretch the path runs on: (start, end) in path coordinates, stretch, where it
    // enters and leaves along the stretch.
    let mut parts: Vec<(f64, f64, usize, f64, f64)> = Vec::new();
    for (i, step) in path.steps.iter().enumerate() {
        let pc = &m.pieces[step.piece as usize];
        for (k, ps) in st.pieces.iter().enumerate() {
            for sp in ps.iter().filter(|sp| sp.piece == step.piece) {
                let (u0, u1, in_ch, out_ch) = match step.dir {
                    Dir::Up => (sp.c0 - pc.from_m, sp.c1 - pc.from_m, sp.c0, sp.c1),
                    Dir::Down => (pc.to_m - sp.c1, pc.to_m - sp.c0, sp.c1, sp.c0),
                };
                let (s0, s1) = (path.start[i] + u0, path.start[i] + u1);
                parts.push((s0, s1, k, sp.along(in_ch), sp.along(out_ch)));
            }
        }
    }
    // In the order the path runs, the parts of one stretch that follow on are one stretch on the
    // path, whatever lies between them in that order: a piece that two stretches share puts a part
    // of the other in between (Damascus: a stretch cut in two by a few metres of the one before it
    // was a second portal 24 m into the street, and the end of the authority of a tram already on
    // it was put there while it ran at 40 km/h).
    parts.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut found: Vec<(OnPath, f64, f64)> = Vec::new();
    for (s0, s1, k, a0, a1) in parts {
        let joined = found.iter_mut().rev().find(|(l, b0, b1)| {
            l.stretch == k && (s0 - l.s1).abs() < JOIN_M && (b1 < b0) == (a1 < a0)
        });
        match joined {
            Some((l, _, out)) => {
                l.s1 = s1;
                *out = a1;
            }
            None => found.push((
                OnPath {
                    s0,
                    s1,
                    stretch: k,
                    end: 0,
                    from: 0.0,
                },
                a0,
                a1,
            )),
        }
    }
    // It enters by the stretch's end when it runs against the stretch.
    found
        .into_iter()
        .map(|(mut o, a0, a1)| {
            o.end = u8::from(a1 < a0);
            let length = st.lengths.get(o.stretch).copied().unwrap_or(0.0);
            o.from = if o.end == 0 { a0 } else { length - a0 }.max(0.0);
            o
        })
        .collect()
}

/// Purpose: the end of a train's authority with the street's room: a train whose way enters a
/// stretch with no room stops at its portal.
pub(super) fn entry_limit(sim: &NetworkSim, ti: usize, eoa: f64) -> f64 {
    let tr = &sim.trains[ti];
    let Some(on_path) = tr.street.on_path.as_deref() else {
        return eoa;
    };
    for o in on_path {
        if o.s0 < tr.s - 1e-6 || o.s0 > eoa {
            continue;
        }
        if !sim.street.open[o.stretch][usize::from(o.end)]
            && tr.street.out != Some(*o)
            && tr.street.committed != Some(*o)
        {
            return eoa.min(o.s0 + sim.p.eoa_margin_m).max(tr.s.min(eoa));
        }
        break;
    }
    eoa
}

/// Purpose: the step of a tram the road simulation drives: its distance (never past the end of
/// its authority) and speed. At its next stop (`stop`: the kernel's stop point), a tram the road
/// simulation stands at the stop, or drives past it, is put on the stop point: a call is never
/// missed, and the departure follows when the road simulation moves it on.
/// Output: (distance, speed).
pub(super) fn driven_motion(d: &Driven, s: f64, stop: Option<f64>, eoa: f64) -> (f64, f64) {
    let room = (eoa - s).max(0.0);
    let ds = d.ds.min(room);
    let v = if ds < d.ds { 0.0 } else { d.v };
    if let Some(x) = stop.filter(|x| *x >= s - 1e-9 && *x - s <= room) {
        let at = s + ds;
        if at >= x || (d.at_stop && (x - at).abs() <= STOP_SNAP_M) {
            return ((x - s).max(0.0), 0.0);
        }
    }
    (ds, v)
}

/// Purpose: for a tram dwelling at a street stop that the road simulation drives, whether it
/// leaves now: when the road simulation moves it on (None when it does not report on it).
pub(super) fn street_departs(tr: &Train) -> Option<bool> {
    tr.street.out?;
    tr.street.driven.map(|d| d.ds > 1e-6)
}

/// Purpose: whether the road simulation drives the train this step (the kernel does not supervise
/// a speed it did not choose).
pub(super) fn driven(tr: &Train) -> bool {
    tr.street.out.is_some() && tr.street.driven.is_some()
}

/// Purpose: the train has a new path (its next run): work out the stretches on it.
pub(super) fn path_changed(sim: &mut NetworkSim, ti: usize) {
    sim.trains[ti].street.new_path();
    ensure_on_path(sim, ti);
}

/// Room to the end of its authority beyond which a tram that stands on the street stands because of
/// the road, m: the road simulation stops it a metre or so short of that end.
const ROAD_ROOM_M: f64 = 5.0;

/// Purpose: after a train's step, hand it out at a portal or take it back at the far end.
pub(super) fn after_drive(sim: &mut NetworkSim, ti: usize) {
    sim.trains[ti].street.driven = None;
    sim.trains[ti].street.held = false;
    if sim.street.stretches.is_empty() {
        return;
    }
    ensure_on_path(sim, ti);
    let t = sim.t + sim.p.step_s;
    let margin = sim.p.eoa_margin_m;
    let tr = &mut sim.trains[ti];
    let on_path = tr.street.on_path.as_deref().unwrap_or(&[]);
    // Standing because of the road: at a portal with no room, or in the street's traffic. A tram on
    // the street that stands at the end of its authority waits for the railway, as any train: a
    // deadlock through it is still found.
    let standing = tr.v == 0.0 && matches!(tr.status, Status::Running);
    let room = tr.last_eoa - margin - tr.s > ROAD_ROOM_M;
    tr.street.held = standing
        && ((tr.street.out.is_some() && room)
            || on_path.iter().any(|o| {
                (o.s0 - tr.s).abs() <= margin + 1.0
                    && !sim.street.open[o.stretch][usize::from(o.end)]
            }));
    let inside = on_path
        .iter()
        .find(|o| tr.s > o.s0 + 1e-6 && tr.s < o.s1 - 1e-6)
        .copied();
    // A tram that can no longer stop before the next portal, which has room now, goes in
    // (Damascus: a car came onto the tram's lane as the tram ran up to the portal at 15 m/s, 26 m
    // before it, and the railway stopped on the overspeed).
    if let Some(o) = on_path.iter().find(|o| o.s0 >= tr.s - 1e-6).copied() {
        let reach = tr.params.braking_distance(tr.v) + tr.v * sim.p.step_s;
        if tr.v == 0.0 && o.s0 >= tr.s - 1e-6 {
            tr.street.committed = None; // It stopped short anyway: the portal asks again.
        } else if tr.street.committed != Some(o)
            && tr.v > 0.0
            && o.s0 - tr.s < reach
            && sim.street.open[o.stretch][usize::from(o.end)]
        {
            tr.street.committed = Some(o);
        }
    }
    // Out while it runs on the stretch; a run that ends there gives it back (the next one, the
    // other way, is handed out again when it leaves).
    let moving = matches!(tr.status, Status::Running | Status::Dwelling { .. });
    match (tr.street.out, inside) {
        (Some(o), now) if now != Some(o) || !moving => {
            tr.street.out = None;
            sim.street.events.push(StreetEvent::TakenBack {
                t,
                train: tr.vehicle,
                stretch: o.stretch,
                speed_mps: tr.v,
            });
        }
        (None, Some(o)) if moving => {
            tr.street.out = Some(o);
            sim.street.events.push(StreetEvent::HandedOut {
                t,
                train: tr.vehicle,
                stretch: o.stretch,
                end: o.end,
                speed_mps: tr.v,
            });
        }
        _ => {}
    }
}

/// Purpose: whether the road simulation drives trams on some street stretches.
pub(super) fn has_street(sim: &NetworkSim) -> bool {
    !sim.street.stretches.is_empty()
}

/// Purpose: whether the road simulation drives the train now.
pub(super) fn on_street(tr: &Train) -> bool {
    tr.street.out.is_some()
}

/// Purpose: whether the train's path runs on a street stretch.
pub(super) fn street_tram(tr: &Train) -> bool {
    tr.street.on_path.as_deref().is_some_and(|o| !o.is_empty())
}

/// Purpose: whether the train stands because of the road (at a portal with no room, or in the
/// street's traffic): it waits for the road, not for another train.
pub(super) fn road_holds(tr: &Train) -> bool {
    tr.street.held
}

#[cfg(test)]
mod tests {
    use rail_model::{examples, Model, TrainProtection};
    use rail_plan::{plan, PlanParams};

    use super::*;
    use crate::network::NetParams;

    /// Purpose: a tram on the street that stands with room ahead stands because of the road; one
    /// that stands at the end of its authority waits for the railway, so a deadlock through it is
    /// still found (review of the deadlock fix: such a tram hid a real one).
    #[test]
    fn a_tram_at_the_end_of_its_authority_on_the_street_waits_for_the_railway() {
        let mut spec = examples::metro_line();
        spec.default_overlap_m = 0.0;
        for t in &mut spec.tracks {
            t.protection = TrainProtection::LineOfSight;
        }
        let m = Model::compile(&spec).unwrap();
        let p = plan(
            &m,
            &[rail_plan::examples::metro_m1()],
            &PlanParams::default(),
        )
        .unwrap();
        let mut s = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
        s.set_street(vec![Stretch {
            id: "sr-high-street".into(),
            line: 0,
            parts: vec![("e1".into(), 100.0, 800.0), ("ea2".into(), 0.0, 150.0)],
        }]);
        // Until a tram is on the street (the kernel drives it: no road reports).
        let ti = loop {
            s.step().unwrap();
            if let Some(ti) = s.trains.iter().position(|tr| tr.street.out.is_some()) {
                break ti;
            }
            assert!(s.time() < 12.0 * 3600.0, "no tram went on the street");
        };
        let held = |s: &mut NetworkSim, room: f64| {
            let tr = &mut s.trains[ti];
            tr.v = 0.0;
            tr.status = Status::Running;
            tr.last_eoa = tr.s + s.p.eoa_margin_m + room;
            after_drive(s, ti);
            road_holds(&s.trains[ti])
        };
        assert!(held(&mut s, 50.0), "in the street's traffic");
        assert!(!held(&mut s, 1.0), "at the end of its authority");
    }

    /// Purpose: a stretch that runs on from a piece it shares with the stretch before it is one
    /// stretch on the path, not two: a second portal inside it would end the authority of a tram
    /// already on it (Damascus, 6:18: the railway stopped on a tram at 40 km/h 24 m into it).
    #[test]
    fn a_stretch_that_shares_a_piece_with_the_one_before_it_is_one_stretch_on_the_path() {
        let spec = examples::metro_line();
        let m = Model::compile(&spec).unwrap();
        let p = plan(
            &m,
            &[rail_plan::examples::metro_m1()],
            &PlanParams::default(),
        )
        .unwrap();
        let mut s = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
        // The later stretch on the way is listed first, so its part on the shared piece came first.
        s.set_street(vec![
            Stretch {
                id: "sr-after".into(),
                line: 0,
                parts: vec![("e1".into(), 700.0, 1000.0), ("ea2".into(), 0.0, 150.0)],
            },
            Stretch {
                id: "sr-before".into(),
                line: 0,
                parts: vec![("e1".into(), 100.0, 690.0)],
            },
        ]);
        let ti = loop {
            s.step().unwrap();
            let found = (0..s.trains.len()).find(|&ti| {
                ensure_on_path(&mut s, ti);
                s.trains[ti]
                    .street
                    .on_path
                    .as_deref()
                    .is_some_and(|o| o.iter().any(|o| o.stretch == 1))
            });
            if let Some(ti) = found {
                break ti;
            }
            assert!(s.time() < 12.0 * 3600.0, "no train on the stretches");
        };
        let on = s.trains[ti].street.on_path.clone().unwrap();
        for k in 0..2 {
            assert_eq!(
                on.iter().filter(|o| o.stretch == k).count(),
                1,
                "stretch {k}: {on:?}"
            );
        }
        assert!(
            on.windows(2).all(|w| w[0].s0 <= w[1].s0),
            "in order: {on:?}"
        );
    }

    /// Purpose: a train that waits for one that gets on (runs, dwells, or the road holds it) is
    /// not stuck; one that waits for a train that stands for good, or that has gone, is.
    #[test]
    fn a_train_waiting_for_one_that_gets_on_is_not_stuck() {
        let mut spec = examples::metro_line();
        spec.default_overlap_m = 0.0;
        for t in &mut spec.tracks {
            t.protection = TrainProtection::LineOfSight;
        }
        let m = Model::compile(&spec).unwrap();
        let p = plan(
            &m,
            &[rail_plan::examples::metro_m1()],
            &PlanParams::default(),
        )
        .unwrap();
        let mut s = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
        s.set_street(vec![Stretch {
            id: "sr-high-street".into(),
            line: 0,
            parts: vec![("e1".into(), 100.0, 800.0), ("ea2".into(), 0.0, 150.0)],
        }]);
        // The street has no room from 7:00: trams queue at its portal, until a train's authority
        // ends behind another train.
        let (ti, ahead) = loop {
            s.set_entry_open(0, 0, s.time() < 7.0 * 3600.0);
            s.step().unwrap();
            let found = (0..s.trains.len()).find_map(|ti| {
                (s.trains[ti].status == Status::Running)
                    .then(|| s.authority(ti).2)
                    .flatten()
                    .map(|a| (ti, a))
            });
            if let Some(x) = found {
                break x;
            }
            assert!(s.time() < 12.0 * 3600.0, "no train followed another");
        };
        s.trains[ti].v = 0.0;
        let set = |s: &mut NetworkSim, status: Status, v: f64| {
            s.trains[ahead].status = status;
            s.trains[ahead].v = v;
            s.trains[ahead].street.held = false;
            s.waits_on_progress(ti)
        };
        assert!(set(&mut s, Status::Running, 3.0), "it runs");
        assert!(
            set(&mut s, Status::Dwelling { until: 1e9 }, 0.0),
            "it dwells"
        );
        assert!(!set(&mut s, Status::Done, 0.0), "it has gone");
        // A dwell long over, off the street, that it cannot leave: it stands for good, and the walk
        // goes on from it (review: a cycle through such a train was hidden).
        let over = s.t - 1.0;
        let after_over = set(&mut s, Status::Dwelling { until: over }, 0.0);
        s.trains[ahead].street.out = None;
        let after_over = after_over && s.waits_on_progress(ti);
        let as_standing = {
            s.trains[ahead].status = Status::Running;
            s.waits_on_progress(ti)
        };
        assert_eq!(
            after_over, as_standing,
            "a dwell long over is like standing"
        );
        let stands = set(&mut s, Status::Running, 0.0);
        let behind_it = s
            .authority(ahead)
            .2
            .or_else(|| s.waits_for(ahead).map(|w| w.1));
        assert_eq!(
            stands,
            behind_it.is_some_and(|x| x != ti && s.trains[x].v > 0.0)
        );
        s.trains[ahead].street.held = true;
        assert!(s.waits_on_progress(ti), "the road holds it");
    }

    /// Purpose: a tram before a stretch it joins partway reads as before its portal (head below
    /// zero), and from the stretch's end once on it.
    #[test]
    fn a_tram_before_a_stretch_it_joins_partway_is_before_its_portal() {
        let spec = examples::metro_line();
        let m = Model::compile(&spec).unwrap();
        let p = plan(
            &m,
            &[rail_plan::examples::metro_m1()],
            &PlanParams::default(),
        )
        .unwrap();
        let mut s = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
        s.set_street(vec![Stretch {
            id: "sr-high-street".into(),
            line: 0,
            parts: vec![("e1".into(), 100.0, 800.0)],
        }]);
        while s.trains.iter().all(|tr| tr.status != Status::Running) {
            s.step().unwrap();
        }
        let ti = s
            .trains
            .iter()
            .position(|tr| tr.status == Status::Running)
            .unwrap();
        let (at, vehicle) = (s.trains[ti].s, s.trains[ti].vehicle);
        let join = |s0: f64| OnPath {
            s0,
            s1: s0 + 100.0,
            stretch: 0,
            end: 0,
            from: 300.0,
        };
        let head = |s: &mut NetworkSim, o: OnPath| {
            s.trains[ti].street.on_path = Some(vec![o]);
            s.street_trains()
                .into_iter()
                .find(|v| v.train == vehicle)
                .unwrap()
                .head_m
        };
        assert!(
            (head(&mut s, join(at + 10.0)) + 10.0).abs() < 1e-6,
            "10 m before the join"
        );
        assert!(
            (head(&mut s, join(at - 10.0)) - 310.0).abs() < 1e-6,
            "10 m past it, 300 m along"
        );
    }

    #[test]
    fn the_planned_ways_along_the_street_are_the_ways_trams_take() {
        let spec = examples::metro_line();
        let m = Model::compile(&spec).unwrap();
        let p = plan(
            &m,
            &[rail_plan::examples::metro_m1()],
            &PlanParams::default(),
        )
        .unwrap();
        let mut s = NetworkSim::new(&m, &p, NetParams::default()).unwrap();
        s.set_street(vec![
            Stretch {
                id: "sr-high-street".into(),
                line: 0,
                parts: vec![("e1".into(), 100.0, 800.0)],
            },
            Stretch {
                id: "sr-high-street".into(),
                line: 1,
                parts: vec![("w1".into(), 100.0, 800.0)],
            },
            Stretch {
                id: "sr-nowhere".into(),
                line: 0,
                parts: vec![("no-such-track".into(), 0.0, 100.0)],
            },
        ]);
        let planned = s.planned_street_entries();
        let mut taken = std::collections::BTreeSet::new();
        while s.time() < 6.0 * 3600.0 && s.trains.iter().any(|tr| tr.status != Status::Done) {
            s.step().unwrap();
            for e in s.street_events() {
                if let StreetEvent::HandedOut { stretch, end, .. } = e {
                    taken.insert((stretch, end));
                }
            }
        }
        assert_eq!(taken.len(), 2, "trams went along both tracks, one way each");
        assert_eq!(planned, taken.into_iter().collect::<Vec<_>>());
    }
}
