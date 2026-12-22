//! Timetable construction (ADR-0032 §3 steps 4b to 7): train paths placed on
//! blocking times, consistent platforms, circulation with turn-back in the
//! platform, and depot pull-out and pull-in runs with stabling.
//!
//! 1. **Templates.** For each line and direction the cheapest path through its
//!    calls gives the nominal running time.
//! 2. **Trips** are generated from the service bands (outbound, and the return
//!    direction offset by `return_offset_s`).
//! 3. **Circulation.** At each terminal an arriving trip continues as the
//!    departing trip with the shortest layover that still respects the
//!    turn-back time and `max_idle_s` (minimum-layover matching; with regular
//!    headways it uses no more trains than first-in-first-out matching and
//!    keeps fewer trains standing in the terminal platforms). Departures left
//!    without an arrival start with a **pull-out**; arrivals left without a
//!    departure end with a **pull-in** (this also gives mid-day returns
//!    between the peaks).
//! 4. **Construction.** Trips are placed in order of departure, each with a
//!    space-time search over its departure time and its platforms: the run is
//!    moved later (pull-outs earlier) by the shortfall of every blocking-time
//!    overlap, plus the minimum buffer time, until it fits, within a bounded
//!    shift; then another platform is tried. A train that waits in a platform
//!    blocks it until it leaves, so turn-backs are checked like any other
//!    occupation. A trip that cannot be placed is reported with the train and
//!    section that block it, never dropped silently.
//! 5. **Stabling.** Each storage track is a stack (dead-end sidings are
//!    last-in, first-out): a pull-out takes the train nearest the exit and a
//!    pull-in puts the train in front, so no train is ever blocked in by one
//!    that leaves later. Trains are added to the morning stabling only where
//!    the track is empty at that moment.

use engine_msg::{msg, Msg};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::rc::Rc;
use std::sync::Arc;

use rail_model::{Dir, Model, PieceId, PlatformId, RouteId, TdsId, TrackUse};

use crate::blocking::{route_steps, Blocking, RunTiming, TrainRun};
use crate::line::{resolve, LineSpec};
use crate::path::{arrival_dir, departure_routes, find_path, FoundPath, Place};
use rail_dynamics::SpeedProfile;

mod construct;
mod depot;
mod overtake;
mod paths;
mod pattern;
mod repair;
mod reserve;
mod search;
mod short_trips;
mod stabling;
mod templates;
mod trips;
mod types;

use pattern::{better_service, line_service, periodic_pattern, ranked_counts, Pattern};
use repair::repair;
use stabling::{Stack, Vehicle};
pub use types::{CallTime, Issue, Plan, PlanParams, PlannedRun, RunKind};

#[derive(Clone, Debug)]
struct Trip {
    line: usize,
    dir: u8,
    /// Extra time held at the last intermediate stop (periodic pattern), s.
    extra_s: f64,
    dep: f64,
    arr: f64,
    name: String,
    pred: Option<usize>,
    succ: Option<usize>,
    /// Set on a trip that goes on from the one before it after reversing on the way (a part of a
    /// line's trip, see [`crate::line::Chain`]): the time standing there, s. Such a trip runs
    /// only after the one before it.
    turn_s: Option<f64>,
}

/// A trip that turns short, before it is added ([`Planner::add_short_trips`]).
struct ShortTrip {
    /// The line made for the short turn.
    line: usize,
    /// Its running time out and back, s.
    run_s: [f64; 2],
    /// Departure from the first terminal, s (before the line's phase).
    dep: f64,
    out_name: String,
    back_name: String,
}

/// Where a trip's train came from when it had none ([`Planner::pull_out_near_first`]).
enum PulledOut {
    /// Brought out of stabling by the pull-out run (run index, train).
    Run(usize, usize),
    /// Stood overnight in the trip's first platform; the trip is placed (train).
    Started(usize),
}

/// A speed profile kept for a run shape, with the dwells it was worked out for.
type KeptProfile = (Arc<SpeedProfile>, Vec<f64>);

/// Sections a run blocks, with start and end relative to its departure, s.
type Blocks = Vec<(TdsId, f64, f64)>;

/// A conflict that stops a placement: (other run, section).
type Blocker = Option<(usize, TdsId)>;

/// A placed run's blocking of one section: (run, start, end, following on sight, see
/// [`Blocking::follow`]).
type Placed = (usize, f64, f64, Option<(Dir, f64)>);

#[derive(Clone)]
struct Planner<'a> {
    m: &'a Model,
    lines: &'a [LineSpec],
    p: &'a PlanParams,
    cands: Vec<[Vec<Vec<PlatformId>>; 2]>,
    runs: Vec<PlannedRun>,
    /// Placed blocking per section.
    index: BTreeMap<TdsId, Vec<Placed>>,
    issues: Vec<Issue>,
    memory: HashMap<(usize, u8, usize), PlatformId>,
    /// The terminal platform each line direction arrives in: the one its trains leave from on the
    /// track the other direction runs on.
    ends: HashMap<(usize, u8), PlatformId>,
    /// The track pieces each line direction's usual run passes, with the direction it runs them in.
    heads: HashMap<(usize, u8), HashSet<(PieceId, Dir)>>,
    vehicles: Vec<Vehicle>,
    /// Each train's length with the gap to the next on a storage track, m, by vehicle.
    train_len: HashMap<usize, f64>,
    /// The line each train first came out for, by vehicle: a train is reused only for trips of a
    /// line with the same train (Syria national: a 71 m unit came back out as a 179 m intercity
    /// train, and the morning stabling it was counted in no longer fitted on its track).
    vehicle_line: HashMap<usize, usize>,
    stacks: Vec<Stack>,
    /// Whether a pull-out may bring a train from stabling farther than `depot::MAX_EMPTY_RUN_M` away:
    /// only once neither a nearer one nor a train starting the day in the trip's own platform can.
    far_ok: bool,
    /// Departure routes reserved for trains standing in a platform: (vehicle, start, end) per section.
    reserved: BTreeMap<TdsId, Vec<(usize, f64, f64)>>,
    /// Speed profiles already worked out, by `search::profile_key`, with the dwells they were worked
    /// out for: the search for a free slot tries a run at many departure times and dwells, and the
    /// speeds do not change with them (a long run's profile takes megabytes, so one is kept per
    /// path and stops, not per dwell). Shared by the copies of a planner that try other orders of
    /// placing the trips: a profile depends on the run only, and working out the same long pull-outs
    /// again for each copy took most of a plan's time (Syria national, Webtop retest 2026-12-10).
    profiles: Rc<RefCell<HashMap<String, KeptProfile>>>,
    /// The last profile of each run shape worked out for other dwells than those in
    /// [`Planner::profiles`], with those dwells; shared as that is.
    other_dwells: Rc<RefCell<HashMap<String, KeptProfile>>>,
    /// Trip paths already found ([`Planner::trip_path`]), by line, direction, origin, departure
    /// direction and banned places.
    paths: RefCell<TripPaths>,
    /// Depot paths already found ([`Planner::depot_path`]), dropped with the trip paths.
    depot_paths: RefCell<DepotPaths>,
    /// The trip each placed passenger run serves, by run index.
    trip_of_run: HashMap<usize, usize>,
    /// Where each placed pull-out took its train from, by run index: the stack, the train's
    /// place in it (None for a train of the morning stabling), and the train as it stood there.
    pulled_from: HashMap<usize, (usize, Option<usize>, Vehicle)>,
    /// The hold of a first run off a shared track its train stood on since the start of the day,
    /// by run: kept when the run's blocking is worked out again (sample metro, Northgate: a
    /// train's pull-out was lengthened for its next trip, lost that hold, and another train was
    /// planned into the platform it still stood in; the kernel stopped there).
    stood: HashMap<usize, Vec<Blocking>>,
    /// The stack each pull-in placed by [`Planner::pull_in`] took its train to, by run index.
    pulled_in: HashMap<usize, usize>,
    /// The stack of the terminal platform each train placed by [`Planner::start_in_platform`]
    /// stood in overnight, by the run of its first trip.
    started_in: HashMap<usize, usize>,
    /// Trains left standing because their runs were taken back: the run they stand after, and
    /// from when they stand there in place of the run taken back, s.
    left_standing: HashMap<usize, (usize, f64)>,
}

type TripPaths = HashMap<(usize, u8, Place, Dir, Vec<Place>), Option<FoundPath>>;
type DepotPaths = HashMap<(usize, u8, Vec<RouteId>, Vec<(Place, u64)>, bool), Option<FoundPath>>;

/// Purpose: plan a day of service for a set of lines.
/// Inputs: the model, the lines (calls, train, bands, stabling) and settings.
/// Output: the plan with every run, its blocking times and the issues found;
/// Err for an unknown station, platform or storage track.
pub fn plan(m: &Model, lines: &[LineSpec], p: &PlanParams) -> Result<Plan, Msg> {
    let mut cands = Vec::new();
    for l in lines {
        let out: Vec<Vec<PlatformId>> = l
            .calls
            .iter()
            .map(|c| resolve(m, &c.pick))
            .collect::<Result<_, _>>()
            .map_err(|e| msg!("rail.plan.line_error", line = &l.id, error = e))?;
        let mut back = out.clone();
        back.reverse();
        cands.push([out, back]);
    }
    let mut stacks = Vec::new();
    for l in lines {
        for s in &l.stabling {
            let t = m
                .track(s)
                .ok_or_else(|| msg!("rail.plan.unknown_storage", line = &l.id, track = s))?;
            if stacks.iter().any(|x: &Stack| x.track == t) {
                continue;
            }
            let room_m = (m.tracks[t].length_m - p.stop_margin_m + p.stabling_gap_m).max(0.0);
            // On a track other trains run over (a terminal platform), one train: a route into
            // the track needs it free, so a second train could not get in behind the first
            // (Damascus test: the kernel stopped with a train waiting to enter such a platform).
            let shared =
                m.tracks[t].usage == TrackUse::Running || m.platforms.iter().any(|p| p.track == t);
            stacks.push(Stack {
                track: t,
                room_m,
                max_trains: if shared { 1 } else { usize::MAX },
                now: Vec::new(),
                morning: Vec::new(),
                layover: lines.iter().any(|x| x.layover.contains(s)),
                stays: Vec::new(),
                dead_end: [Dir::Up, Dir::Down]
                    .iter()
                    .filter(|&&d| !departure_routes(m, Place::Storage(t), d).is_empty())
                    .count()
                    < 2,
            });
        }
    }
    // Planned in one order of departure; where that leaves out trips of a higher-ranked line, planned
    // again with the higher ranks first, and that plan kept if it runs more trains of the higher
    // ranks (fast trains first where they cannot all fit, as at a terminal with one platform the
    // trains come into: Syria test line, 2 of 22 high-speed trips with regional trains every 20 min).
    // The trips and their paths are worked out once; each order of placing them starts from there
    // (working out the trips was most of the time a plan took: Syria test, B092).
    let mut base = planner(m, lines, p, cands, stacks);
    let trips = base.trips();
    let mut pl = base.clone();
    pl.construct(trips.clone(), false);
    let lowest = lines.iter().map(|l| l.priority).min().unwrap_or(0);
    let wanted = ranked_counts(lines, trips.iter().map(|t| t.line));
    let placed = |pl: &Planner| {
        ranked_counts(
            lines,
            pl.runs
                .iter()
                .filter(|r| r.kind == RunKind::Service && !r.calls.is_empty())
                .map(|r| r.line),
        )
    };
    let got = placed(&pl);
    if got
        .iter()
        .zip(&wanted)
        .any(|(g, w)| g.0 > lowest && g.1 < w.1)
    {
        let mut first = base.clone();
        first.construct(trips.clone(), true);
        if placed(&first) > got {
            pl = first;
        }
    }
    // Where trips are still left out, the lines are also placed one after another, each for the
    // whole day, in a few orders (within each rank), and the plan that serves the lines best is
    // kept (`line_service`). Which line got a platform or a path first decided how many trips
    // ran, so a small edit could swing the count (Syria test: 15 to 56 trips of the same lines,
    // B092). Not simply the most trips: a line of many short trips placed first ran 2 trips more
    // in all while both intercity lines lost every trip (Syria N1 retest, B092).
    let nl = lines.len();
    // Lines planned on their own: a short turn's line goes with its line.
    let own = lines.iter().filter(|l| l.short.is_none()).count();
    let service = |pl: &Planner| line_service(lines, &trips, pl);
    let total = |x: &[(u8, usize)]| x.iter().map(|y| y.1).sum::<usize>();
    if own > 1 && total(&placed(&pl)) < trips.len() {
        let count = |l: usize| trips.iter().filter(|t| t.line == l).count();
        let mut most: Vec<usize> = (0..nl).collect();
        most.sort_by_key(|&l| (std::cmp::Reverse(count(l)), l));
        let mut orders: Vec<Vec<usize>> = vec![
            (0..nl).collect(),
            (0..nl).rev().collect(),
            most.clone(),
            most.iter().rev().copied().collect(),
        ];
        orders.dedup();
        for order in orders {
            // Higher ranks first all the same; the order decides within a rank.
            let mut key = vec![0u32; nl];
            for (i, &l) in order.iter().enumerate() {
                key[l] = u32::from(lines[l].priority) * nl as u32 + (nl - i) as u32;
            }
            // A short turn's trips go with the line whose trips turn short.
            for l in 0..nl {
                if let Some(sh) = lines[l].short {
                    key[l] = key[sh.of];
                }
            }
            let mut alt = base.clone();
            alt.construct_by(trips.clone(), Some(&key));
            if better_service(&service(&alt), &service(&pl)) {
                pl = alt;
            }
        }
    }
    if own > 1 {
        pl = repair(lines, &trips, &base, pl, p.max_idle_s);
    }
    pl.clear_layovers();
    // Drop pull-outs that were taken back, renumbering the blocking intervals.
    let keep: Vec<bool> = pl.runs.iter().map(|r| !r.calls.is_empty()).collect();
    let mut new_index = vec![usize::MAX; pl.runs.len()];
    let mut n = 0;
    for (i, &k) in keep.iter().enumerate() {
        if k {
            new_index[i] = n;
            n += 1;
        }
    }
    let mut runs: Vec<PlannedRun> = Vec::with_capacity(n);
    for (i, mut r) in std::mem::take(&mut pl.runs).into_iter().enumerate() {
        if keep[i] {
            for b in r.blocking.iter_mut() {
                b.train = new_index[i];
            }
            runs.push(r);
        }
    }
    pl.runs = runs;
    // The morning stack in the order the trains leave: a pull-out may be placed
    // earlier than one for an earlier trip, and the front train has to go first.
    let mut first_dep: HashMap<usize, f64> = HashMap::new();
    for r in &pl.runs {
        let d = first_dep.entry(r.vehicle).or_insert(f64::INFINITY);
        *d = d.min(r.run.depart_s);
    }
    for s in &mut pl.stacks {
        s.morning.sort_by(|a, b| {
            let da = first_dep.get(a).copied().unwrap_or(f64::INFINITY);
            let db = first_dep.get(b).copied().unwrap_or(f64::INFINITY);
            da.total_cmp(&db)
        });
    }
    let name = |t: usize| m.tracks[t].id.clone();
    Ok(Plan {
        vehicles: pl.vehicles.len(),
        stabling_start: pl
            .stacks
            .iter()
            .map(|s| (name(s.track), s.morning.clone()))
            .collect(),
        stabling_end: pl
            .stacks
            .iter()
            .map(|s| (name(s.track), s.now.iter().rev().copied().collect()))
            .collect(),
        runs: pl.runs,
        issues: pl.issues,
    })
}

/// Purpose: a planner with nothing placed yet. Inputs: the model, lines, parameters, candidate
/// platforms per line and direction, and the stabling stacks.
fn planner<'a>(
    m: &'a Model,
    lines: &'a [LineSpec],
    p: &'a PlanParams,
    cands: Vec<[Vec<Vec<PlatformId>>; 2]>,
    stacks: Vec<Stack>,
) -> Planner<'a> {
    Planner {
        m,
        lines,
        p,
        cands,
        runs: Vec::new(),
        index: BTreeMap::new(),
        issues: Vec::new(),
        memory: HashMap::new(),
        ends: HashMap::new(),
        heads: HashMap::new(),
        vehicles: Vec::new(),
        train_len: HashMap::new(),
        vehicle_line: HashMap::new(),
        stacks,
        far_ok: true,
        reserved: BTreeMap::new(),
        profiles: Rc::new(RefCell::new(HashMap::new())),
        other_dwells: Rc::new(RefCell::new(HashMap::new())),
        paths: RefCell::new(HashMap::new()),
        depot_paths: RefCell::new(HashMap::new()),
        trip_of_run: HashMap::new(),
        pulled_from: HashMap::new(),
        stood: HashMap::new(),
        pulled_in: HashMap::new(),
        started_in: HashMap::new(),
        left_standing: HashMap::new(),
    }
}

/// Purpose: the trips of a line whose trains reverse on the way, as trips of its parts.
/// Inputs: the line's trips over all parts (at positions `first..` of the day's trips, with their
/// circulation), the first part's line, each part's running time and start after the trip's
/// departure per direction, and the time standing at a reversal.
/// Output: per trip, one trip per part in running order, linked one after the other; the trip's
/// extra time held on its last part. Named `<trip>~<n>`, n = 1, 2… in running order.
fn split_into_parts(
    whole: &[Trip],
    first: usize,
    line: usize,
    t_part: &[[f64; 2]],
    part_start: &[[f64; 2]],
    reverse_s: f64,
) -> Vec<Trip> {
    let parts = t_part.len();
    let at = |i: usize, k: usize| first + i * parts + k;
    let mut out = Vec::with_capacity(whole.len() * parts);
    for (i, t) in whole.iter().enumerate() {
        let d = t.dir as usize;
        for k in 0..parts {
            let j = if d == 0 { k } else { parts - 1 - k };
            let dep = t.dep + part_start[j][d];
            let last = k + 1 == parts;
            let extra = if last { t.extra_s } else { 0.0 };
            out.push(Trip {
                line: line + j,
                dir: t.dir,
                extra_s: extra,
                dep,
                arr: dep + t_part[j][d] + extra,
                name: format!("{}~{}", t.name, k + 1),
                pred: if k == 0 {
                    t.pred.map(|p| at(p - first, parts - 1))
                } else {
                    Some(at(i, k - 1))
                },
                succ: if last {
                    t.succ.map(|s| at(s - first, 0))
                } else {
                    Some(at(i, k + 1))
                },
                turn_s: (k > 0).then_some(reverse_s),
            });
        }
    }
    out
}
/// Track a path into a terminal platform may run on against the other direction (the crossover
/// itself), m; more and the platform is no place for trains to turn ([`Planner::turning_platforms`]).
const AGAINST_TOLERANCE_M: f64 = 500.0;

/// How much further than its usual path another path of a train may run against the trains
/// coming the other way between its first and last station, m: crossing over between stations of
/// a main line, where crossovers lie a kilometre or more beyond the platforms, takes that much;
/// a path that keeps to the other direction's track to the next station runs many kilometres.
const OTHER_TRACK_TOLERANCE_M: f64 = 3000.0;

/// Most routes a way out from a platform reserves ([`Planner::way_out`]).
const WAY_OUT_ROUTES: usize = 4;

/// Placeholder holders of pull-out reservations start here (never a vehicle number).
const PRE_BASE: usize = usize::MAX / 2;

/// Tries to send a train to stabling after its last trip, one `max_depot_shift_s` apart.
const PULL_IN_TRIES: u32 = 8;

/// A train that never gets to stabling holds its place until this time, s (two days).
const END_OF_DAY_S: f64 = 2.0 * 86_400.0;

/// Most trips taken back to make room for one train that cannot leave its platform.
const MAX_TAKEN_BACK: u32 = 8;

/// Purpose: the arrival and departure times of a run's calls from its timing.
/// Inputs: the calls, the departure and the timing. Effect: the calls' times.
fn set_call_times(calls: &mut [CallTime], depart_s: f64, timing: &RunTiming) {
    let n = calls.len();
    let mut k = 0;
    for (i, c) in calls.iter_mut().enumerate() {
        if i == 0 {
            c.depart_s = Some(depart_s);
        } else if i + 1 == n {
            c.arrive_s = Some(depart_s + timing.profile.total_time_s());
        } else if c.stop {
            let (a, d) = timing.profile.stops[k];
            k += 1;
            c.arrive_s = Some(depart_s + a);
            c.depart_s = Some(depart_s + d);
        }
    }
}

impl<'a> Planner<'a> {
    /// Purpose: whether a path stops, at a station it passes through, on the track the line's
    /// other direction stops on there instead of its own: on double track it would run against the
    /// trains coming the other way, from the station before to the one after, and often all the
    /// way to the end (Damascus test, bug 25). Such a path is no alternative to the usual one.
    /// Inputs: the line, the direction and the path's places (calls after the origin, the last
    /// being the destination). Output: true when it does.
    fn against_the_other_way(&self, line: usize, dir: u8, places: &[Place]) -> bool {
        let last = self.cands[line][dir as usize].len() - 1;
        places.iter().enumerate().any(|(k, pl)| {
            let i = k + 1;
            let Place::Platform(pid) = *pl else {
                return false;
            };
            if i >= last {
                return false;
            }
            let own = self.memory.get(&(line, dir, i)).copied();
            let other = self.memory.get(&(line, 1 - dir, last - i)).copied();
            match (own, other) {
                (Some(o), Some(x)) => {
                    let track = |p: PlatformId| self.m.platforms[p as usize].track;
                    o != pid && track(x) == track(pid) && track(o) != track(pid)
                }
                _ => false,
            }
        })
    }

    fn call_list(&self, places: &[Place], dwell: &[Option<f64>]) -> Vec<CallTime> {
        places
            .iter()
            .enumerate()
            .map(|(i, &pl)| CallTime {
                place: pl,
                id: pl.id(self.m),
                stop: i == 0 || i + 1 == places.len() || dwell.get(i).copied().flatten().is_some(),
                arrive_s: None,
                depart_s: None,
            })
            .collect()
    }

    /// Purpose: remember the platforms a line uses, and report changes.
    fn remember(&mut self, trip: &Trip, places: &[Place]) {
        let n = places.len();
        for (k, pl) in places.iter().enumerate() {
            let Place::Platform(pid) = *pl else { continue };
            let key = (trip.line, trip.dir, k + 1);
            match self.memory.get(&key) {
                None => self.set_platform(key.0, key.1, Some(key.2), pid),
                Some(&u) if u != pid && k + 1 < n => {
                    self.issues.push(Issue::PlatformChange {
                        trip: trip.name.clone(),
                        usual: self.m.platforms[u as usize].id.clone(),
                        used: self.m.platforms[pid as usize].id.clone(),
                    });
                }
                _ => {}
            }
        }
    }

    /// Purpose: set a run's blocking worked out again, with the hold it keeps from the start of
    /// the day where it is a pull-out off a shared track (see `stood`).
    fn set_blocking(&mut self, run: usize, mut blocking: Vec<Blocking>) {
        if let Some(h) = self.stood.get(&run) {
            blocking.extend(h.iter().cloned());
        }
        self.runs[run].blocking = blocking;
    }

    fn unplace_pull_out(&mut self, run: usize, vehicle: usize) {
        self.stood.remove(&run);
        self.remove_index(run);
        // Push the train back onto its track.
        let track = match self.runs[run].calls.first().map(|c| c.place) {
            Some(Place::Storage(t)) => t,
            _ => return,
        };
        self.runs[run].blocking.clear();
        self.runs[run].calls.clear();
        self.runs[run].name = format!("{} (cancelled)", self.runs[run].name);
        if let Some(s) = self.stacks.iter_mut().find(|s| s.track == track) {
            s.now.push(vehicle);
        }
        // Back on its track: a pull-in still to be placed for it has nothing to do.
        self.vehicles[vehicle].at = Place::Storage(track);
        // It stands there again as it did before the pull-out: a train of the morning stabling
        // from the start of the day, so a later pull-out holds its track from then (Damascus
        // test, T5: a train was planned into the terminal platform it stood in, and the kernel
        // stopped there).
        if let Some((_, _, was)) = self.pulled_from.remove(&run) {
            self.vehicles[vehicle] = was;
        }
        self.hold_again(vehicle);
    }

    /// Purpose: whether other trains run over a track (a running track or a platform's).
    fn shared_track(&self, t: usize) -> bool {
        self.m.tracks[t].usage == TrackUse::Running || self.m.platforms.iter().any(|p| p.track == t)
    }

    /// Purpose: a train whose pull-out was taken back holds the track it stands on again, where
    /// other trains run over it (a terminal platform used for stabling): the pull-out had
    /// shortened that hold to its departure (Damascus test: the trains of another line were
    /// planned through the platform a train stood in, and the kernel stopped there).
    fn hold_again(&mut self, v: usize) {
        if let Place::Storage(t) = self.vehicles[v].at {
            let shared = self.shared_track(t);
            let lr = self.vehicles[v].last_run;
            if shared && self.runs.get(lr).is_some_and(|r| r.vehicle == v) {
                let _ = self.hold_last_place(v, END_OF_DAY_S);
            }
        }
    }

    /// Purpose: a place as the planner's notes name it: the station of a platform (with the
    /// platform id), or the storage track's id.
    fn place_name(&self, place: Place) -> String {
        match place {
            Place::Platform(p) => {
                let pf = &self.m.platforms[p as usize];
                let st = &self.m.stations[pf.station as usize];
                format!("{} ({})", st.name, pf.id)
            }
            Place::Storage(t) => self.m.tracks[t].id.clone(),
        }
    }

    /// Purpose: the ways from a place to a storage track: straight on, or by way of one or two end
    /// platforms of the line, where the train reverses (sidings and depots behind stub terminals
    /// are entered from a platform). Output: each way's legs, cheapest way first.
    fn shunt_ways(&self, line: usize, from: Place, to: usize) -> Vec<Vec<FoundPath>> {
        let l = &self.lines[line];
        let ends: Vec<PlatformId> = [l.calls.first(), l.calls.last()]
            .into_iter()
            .flatten()
            .flat_map(|c| resolve(self.m, &c.pick).unwrap_or_default())
            .collect();
        let goal = vec![(Place::Storage(to), 0.0)];
        let mut ways: Vec<(f64, Vec<FoundPath>)> = Vec::new();
        // (place, directions it may leave in, cost so far, legs so far)
        let mut front: Vec<(Place, Vec<Dir>, f64, Vec<FoundPath>)> =
            vec![(from, vec![Dir::Up, Dir::Down], 0.0, Vec::new())];
        for reversals in 0..3 {
            let mut next = Vec::new();
            for (at, dirs, cost, legs) in &front {
                for &d in dirs {
                    let start = departure_routes(self.m, *at, d);
                    if start.is_empty() {
                        continue;
                    }
                    if let Some(fp) = find_path(
                        self.m,
                        &start,
                        std::slice::from_ref(&goal),
                        self.p.max_routes,
                    ) {
                        let mut w = legs.clone();
                        let c = cost + fp.cost;
                        w.push(fp);
                        ways.push((c, w));
                    }
                    if reversals == 2 {
                        continue;
                    }
                    for &pf in &ends {
                        let p = Place::Platform(pf);
                        if p == *at {
                            continue;
                        }
                        let Some(fp) =
                            find_path(self.m, &start, &[vec![(p, 0.0)]], self.p.max_routes)
                        else {
                            continue;
                        };
                        let steps = route_steps(self.m, &fp.routes).unwrap_or_default();
                        let Some(adir) = arrival_dir(self.m, &steps, p) else {
                            continue;
                        };
                        let mut w = legs.clone();
                        let c = cost + fp.cost;
                        w.push(fp);
                        next.push((p, vec![adir.reverse()], c, w));
                    }
                }
            }
            if !ways.is_empty() {
                break;
            }
            front = next;
        }
        ways.sort_by(|a, b| a.0.total_cmp(&b.0));
        ways.into_iter().map(|w| w.1).collect()
    }

    /// Purpose: move train `v`, standing at `from` and ready at `ready_s` after run `prev`, to the
    /// storage track `to`, straight on or reversing in an end platform of the line.
    /// Inputs: `by_s` = Some(time): arrive as close before it as possible; None: leave as soon as
    /// the line has room (within 6 h). Run names start with `name`.
    /// Output: the last run's index and the train's arrival direction, or None with nothing changed.
    #[allow(clippy::too_many_arguments)]
    fn shunt(
        &mut self,
        line: usize,
        v: usize,
        from: Place,
        prev: Option<usize>,
        ready_s: f64,
        to: usize,
        by_s: Option<f64>,
        name: &str,
        kind: RunKind,
        direction: u8,
    ) -> Option<(usize, Dir)> {
        let turn = self.lines[line].turnback_s;
        for legs in self.shunt_ways(line, from, to) {
            // Running time of each leg (its first variant).
            let mut times = Vec::new();
            for (k, fp) in legs.iter().enumerate() {
                let t = self
                    .depot_variants(line, name, fp)
                    .first()
                    .and_then(|r| self.timing(r, k).ok())
                    .map(|x| x.profile.total_time_s());
                times.push(t);
            }
            let Some(times) = times.into_iter().collect::<Option<Vec<f64>>>() else {
                continue;
            };
            let total: f64 = times.iter().sum::<f64>() + turn * (legs.len() - 1) as f64;
            // Saved state, to undo a way that fails half-way.
            let n0 = self.runs.len();
            let saved_prev = prev.map(|p| self.runs[p].clone());
            let saved_v = self.vehicles[v].clone();
            let saved_res = self.reserved.clone();
            let mut at = (prev, ready_s, from, Dir::Up);
            let mut ok = true;
            for (k, fp) in legs.iter().enumerate() {
                let (ideal, later, shift) = match (k, by_s) {
                    (0, Some(by)) => {
                        let ideal = by - total;
                        if ideal < ready_s {
                            ok = false;
                            break;
                        }
                        (ideal, false, ideal - ready_s)
                    }
                    (_, Some(by)) => {
                        let ideal = at.1 + turn;
                        (ideal, true, (by - times[k] - ideal).max(0.0))
                    }
                    (0, None) => (ready_s + 60.0, true, 6.0 * 3600.0),
                    (_, None) => (at.1 + turn, true, 6.0 * 3600.0),
                };
                let leg_name = if k == 0 {
                    name.to_string()
                } else {
                    format!("{name}-{k}")
                };
                let mut placed = None;
                for base in self.depot_variants(line, &leg_name, fp) {
                    let mk = |t: f64| TrainRun {
                        depart_s: t,
                        ..base.clone()
                    };
                    let idx = self.runs.len();
                    if let Ok((timing, t, prev_t)) =
                        self.search_time(&mk, ideal, later, shift, v, at.0, idx)
                    {
                        placed = Some((mk(t), timing, prev_t));
                        break;
                    }
                }
                let Some((run, timing, prev_t)) = placed else {
                    ok = false;
                    break;
                };
                let dest = *fp.places.last().unwrap();
                let calls = self.call_list(&[at.2, dest], &[None, None]);
                let pr = PlannedRun {
                    name: leg_name,
                    line,
                    kind,
                    direction,
                    vehicle: v,
                    planned_depart_s: ideal,
                    run,
                    calls,
                    blocking: Vec::new(),
                };
                let i = self.commit(pr, timing, at.0.zip(prev_t));
                let steps = route_steps(self.m, &fp.routes).unwrap_or_default();
                let adir = arrival_dir(self.m, &steps, dest).unwrap_or(Dir::Up);
                self.vehicles[v] = Vehicle {
                    at: dest,
                    arrive_dir: adir,
                    ready_s: self.runs[i].arrive_s(),
                    last_run: i,
                };
                at = (Some(i), self.runs[i].arrive_s(), dest, adir);
            }
            if ok {
                return at.0.map(|i| (i, at.3));
            }
            for i in (n0..self.runs.len()).rev() {
                self.remove_index(i);
            }
            self.runs.truncate(n0);
            self.stood.retain(|&r, _| r < n0);
            if let (Some(p), Some(r)) = (prev, saved_prev) {
                self.remove_index(p);
                self.runs[p] = r;
                self.add_index(p);
            }
            self.vehicles[v] = saved_v;
            self.reserved = saved_res;
        }
        None
    }

    /// Purpose: bring a train from an overnight track to an end-station siding, early, while the line
    /// has room, so it waits there until it is needed (Homlo, Damascus test: trains go from the
    /// overnight depot to the end stations before their time comes).
    /// Inputs: the line, the siding's stack and the time the train is needed there by, s.
    /// Output: whether a train is now on the siding. Effect: the runs, the vehicle and both stacks.
    fn stage(&mut self, line: usize, si: usize, by_s: f64) -> bool {
        let lines = self.lines;
        let l = &lines[line];
        let target = self.stacks[si].track;
        // From an hour before the line's first trip.
        let day = l
            .bands
            .iter()
            .map(|b| b.from_s)
            .fold(f64::INFINITY, f64::min)
            - 3600.0;
        // Overnight tracks with a train standing, then those with a train left for the morning.
        let mut srcs: Vec<usize> = (0..self.stacks.len())
            .filter(|&oi| {
                let o = &self.stacks[oi];
                oi != si
                    && !o.layover
                    && l.stabling.contains(&self.m.tracks[o.track].id)
                    && !self.m.platforms.iter().any(|p| p.track == o.track)
                    && (!o.now.is_empty()
                        || o.fits(&o.morning, &|v| self.len_of(v), self.line_len(line)))
            })
            .collect();
        srcs.sort_by_key(|&oi| self.stacks[oi].now.is_empty());
        for oi in srcs {
            let from = Place::Storage(self.stacks[oi].track);
            let (v, fresh) = match self.stacks[oi].now.last() {
                Some(&v) if self.serves(v, line) => (v, false),
                Some(_) => continue,
                None => {
                    self.vehicles.push(Vehicle {
                        at: from,
                        arrive_dir: Dir::Up,
                        ready_s: 0.0,
                        last_run: 0,
                    });
                    self.train_len
                        .insert(self.vehicles.len() - 1, self.line_len(line));
                    self.vehicle_line.insert(self.vehicles.len() - 1, line);
                    (self.vehicles.len() - 1, true)
                }
            };
            let (prev, ready) = if fresh {
                (None, day.min(by_s))
            } else {
                let ve = &self.vehicles[v];
                (Some(ve.last_run), ve.ready_s)
            };
            let name = format!("{}-stage-{}", l.id, self.runs.len());
            match self.shunt(
                line,
                v,
                from,
                prev,
                ready,
                target,
                Some(by_s),
                &name,
                RunKind::PullOut,
                0,
            ) {
                Some(_) => {
                    let left = self
                        .runs
                        .iter()
                        .find(|r| r.name == name)
                        .map_or(ready, |r| r.run.depart_s);
                    let arrive = self.vehicles[v].ready_s;
                    let o = &mut self.stacks[oi];
                    o.leave(v, left);
                    if fresh {
                        o.morning.push(v);
                    } else {
                        o.now.pop();
                    }
                    self.stacks[si].now.push(v);
                    self.stacks[si].stays.push((v, arrive, f64::INFINITY));
                    return true;
                }
                None => {
                    if fresh {
                        self.unreserve(v);
                        self.vehicles.pop();
                    }
                }
            }
        }
        false
    }

    /// Purpose: at the end of the day, take the trains left on end-station sidings to overnight
    /// tracks, as soon as the line has room for each run (Homlo, Damascus test). A train that
    /// cannot go stays on its siding, and the issues say so.
    fn clear_layovers(&mut self) {
        for si in 0..self.stacks.len() {
            if !self.stacks[si].layover {
                continue;
            }
            while let Some(&v) = self.stacks[si].now.last() {
                let ve = self.vehicles[v].clone();
                let line = self.runs[ve.last_run].line;
                let lines = self.lines;
                let l = &lines[line];
                let direction = self.runs[ve.last_run].direction;
                let mut done = false;
                for oi in 0..self.stacks.len() {
                    let o = &self.stacks[oi];
                    if o.layover
                        || !o.fits(&o.now, &|w| self.len_of(w), self.len_of(v))
                        || !l.stabling.contains(&self.m.tracks[o.track].id)
                    {
                        continue;
                    }
                    let name = format!("{}-night-{}", l.id, self.runs.len());
                    let to = o.track;
                    if self
                        .shunt(
                            line,
                            v,
                            ve.at,
                            Some(ve.last_run),
                            ve.ready_s,
                            to,
                            None,
                            &name,
                            RunKind::PullIn,
                            direction,
                        )
                        .is_some()
                    {
                        self.stacks[si].now.pop();
                        self.stacks[oi].now.push(v);
                        done = true;
                        break;
                    }
                }
                if !done {
                    self.issues.push(Issue::NotStabled {
                        vehicle: v,
                        at: ve.at.id(self.m),
                        reason: msg!("rail.plan.no_overnight_from_siding"),
                    });
                    break;
                }
            }
        }
    }

    /// Purpose: keep a train that could not be stabled in its last place.
    /// Inputs: the vehicle and the time it holds the place until, s.
    /// Output: Ok when the longer occupation fits (it is then committed); else the run in the
    /// way (None when the occupation cannot be worked out).
    fn hold_last_place(&mut self, v: usize, until: f64) -> Result<(), Blocker> {
        let pr = self.vehicles[v].last_run;
        let mut r = self.runs[pr].run.clone();
        if r.occupy_until_s.is_some_and(|u| u >= until) {
            return Ok(());
        }
        r.occupy_until_s = Some(until);
        let Ok(pt) = self.timing(&r, pr) else {
            return Err(None);
        };
        if let Some(who) = self.overlaps(&pt.blocking, v, Some(pr)).2 {
            return Err(Some(who));
        }
        self.remove_index(pr);
        self.runs[pr].run.occupy_until_s = Some(until);
        self.set_blocking(pr, pt.blocking);
        self.add_index(pr);
        Ok(())
    }

    /// Purpose: a train's placed runs around a time: its last run leaving before it, and its runs
    /// leaving at or after it, in order.
    fn day_split(&self, w: usize, dep: f64) -> (Option<usize>, Vec<usize>) {
        let mut own: Vec<usize> = (0..self.runs.len())
            .filter(|&i| self.runs[i].vehicle == w && !self.runs[i].calls.is_empty())
            .collect();
        own.sort_by(|&a, &b| {
            self.runs[a]
                .run
                .depart_s
                .total_cmp(&self.runs[b].run.depart_s)
        });
        let k = own.partition_point(|&i| self.runs[i].run.depart_s < dep);
        (k.checked_sub(1).map(|j| own[j]), own[k..].to_vec())
    }

    /// Purpose: whether a placed run can be taken back: a passenger trip, or a pull-out or pull-in
    /// whose stack is known.
    fn can_take_back(&self, i: usize) -> bool {
        match self.runs[i].kind {
            RunKind::Service => self.trip_of_run.contains_key(&i),
            RunKind::PullOut => self.pulled_from.contains_key(&i),
            RunKind::PullIn => self.pulled_in.contains_key(&i),
        }
    }

    /// Purpose: take back a run that is in the way of a train standing in a platform it cannot
    /// leave, with the rest of that run's train's day, so the plan does not send two trains into
    /// one place.
    /// Inputs: the run in the way, the standing train, the trips and the train of each placed trip
    /// (both updated: a later trip of the circulation starts with a pull-out).
    /// Output: the train of the run taken back, which now stands where its run before ended (a
    /// platform, from where it is to be sent to stabling, or its storage track); None when the run
    /// cannot be taken back (the standing train's own, or one of the runs is not known).
    fn take_back(
        &mut self,
        run: usize,
        standing: usize,
        trips: &mut [Trip],
        trip_vehicle: &mut [Option<usize>],
    ) -> Option<usize> {
        let r = self.runs.get(run)?;
        let w = r.vehicle;
        let kind = r.kind;
        if r.calls.is_empty() || w == standing || !self.can_take_back(run) {
            return None;
        }
        let dep = r.run.depart_s;
        let (before, later) = self.day_split(w, dep);
        // A train brought out of stabling for this trip goes back with it.
        if let Some(b) = before.filter(|&b| {
            kind == RunKind::Service
                && self.runs[b].kind == RunKind::PullOut
                && self.pulled_from.contains_key(&b)
        }) {
            // Unless it cannot go back (its track has been planned over since): then it stays in
            // the trip's first platform, to be sent to stabling from there.
            if let Some(x) = self.take_back(b, standing, trips, trip_vehicle) {
                return Some(x);
            }
        }
        // A train brought out of stabling goes back onto its track; any other stays where its run
        // before ended, a platform.
        // A train that started the day in its first trip's platform is taken back with it: it
        // never stood there (Damascus test, T5: a train that could not be stabled stood in that
        // platform, and the trip of the train that started there could not be taken back).
        let started = before.is_none() && self.started_in.contains_key(&run);
        let at = match before {
            Some(b) => self.runs[b].calls.last()?.place,
            None if kind == RunKind::PullOut || started => self.runs[run].calls.first()?.place,
            None => return None,
        };
        let pull_out = kind == RunKind::PullOut;
        if later.first() != Some(&run)
            || matches!(at, Place::Storage(_)) != pull_out
            || later.iter().any(|&i| !self.can_take_back(i))
        {
            return None;
        }
        // Back on a track other trains run over (a terminal platform used for stabling), the
        // train stands there for the rest of the day: not when another train has been planned
        // over it since it left (Damascus test: a train put back into such a platform with
        // another planned into it after, and the kernel stopped there).
        if let (true, Place::Storage(t), Some(b)) = (pull_out, at, before) {
            if self.shared_track(t) {
                let mut r = self.runs[b].run.clone();
                r.occupy_until_s = Some(END_OF_DAY_S);
                let free = self
                    .timing(&r, b)
                    .is_ok_and(|pt| self.overlaps(&pt.blocking, w, Some(b)).2.is_none());
                if !free {
                    return None;
                }
            }
        }
        // Only the first run decides where the train ends up: a pull-out after a pull-in of its
        // day finds the train gone from that track as well.
        if !self.room_to_put_back(run) {
            return None;
        }
        let blocked_by = self.runs[self.vehicles[standing].last_run].name.clone();
        // The latest first, so each train goes back onto its track as it stood.
        for &i in later.iter().rev() {
            match self.runs[i].kind {
                RunKind::PullOut => {
                    self.cancel_pull_out(i);
                    continue;
                }
                RunKind::PullIn => {
                    self.cancel_pull_in(i);
                    continue;
                }
                RunKind::Service => {}
            }
            self.remove_index(i);
            let ti = self.trip_of_run.remove(&i)?;
            trip_vehicle[ti] = None;
            if let Some(s) = trips[ti].succ {
                trips[s].pred = None;
            }
            let name = self.runs[i].name.clone();
            self.issues.retain(|x| {
                !matches!(x, Issue::Shifted { run, .. } | Issue::PlatformChange { trip: run, .. } if *run == name)
            });
            self.issues.push(Issue::Unplaced {
                trip: name.clone(),
                reason: msg!("rail.plan.platform_taken"),
                blocked_by: Some(blocked_by.clone()),
                section: None,
            });
            self.stood.remove(&i);
            self.runs[i].blocking.clear();
            self.runs[i].calls.clear();
            self.runs[i].name = format!("{name} (cancelled)");
        }
        self.unreserve(w);
        // It is sent to stabling again, and says so again if it cannot go.
        self.issues
            .retain(|x| !matches!(x, Issue::NotStabled { vehicle, .. } if *vehicle == w));
        self.vehicles[w] = self.state_after(before, at);
        if started {
            if let Some(si) = self.started_in.remove(&run) {
                let s = &mut self.stacks[si];
                s.morning.retain(|&x| x != w);
                s.stays.retain(|x| x.0 != w);
                // Out of the plan: nothing is left to send to stabling.
                self.vehicles[w].at = Place::Storage(s.track);
            }
        }
        Some(w)
    }

    /// Purpose: a train's state after a run, or on its storage track before any run.
    fn state_after(&self, before: Option<usize>, at: Place) -> Vehicle {
        match before {
            Some(bi) => {
                let b = &self.runs[bi];
                let steps = route_steps(self.m, &b.run.routes).unwrap_or_default();
                Vehicle {
                    at,
                    arrive_dir: arrival_dir(self.m, &steps, at).unwrap_or(Dir::Up),
                    ready_s: b.arrive_s(),
                    last_run: bi,
                }
            }
            None => Vehicle {
                at,
                arrive_dir: Dir::Up,
                ready_s: 0.0,
                last_run: 0,
            },
        }
    }

    /// Purpose: whether a train whose pull-out is taken back (with the rest of its day) still
    /// finds room on its storage track: other trains may have been put away there since it left
    /// (Damascus test: a third train pulled into a two-train siding after one had left, that
    /// train's pull-out was taken back, and the kernel stopped there).
    /// Inputs: a placed run's index. Output: true for any run other than such a pull-out.
    fn room_to_put_back(&self, run: usize) -> bool {
        let Some(&(si, _, _)) = self.pulled_from.get(&run) else {
            return true;
        };
        let w = self.runs[run].vehicle;
        let dep = self.runs[run].run.depart_s;
        let st = &self.stacks[si];
        let mut after = st.clone();
        // Its later stays on the track go with the rest of its day; it stays from then on.
        after.stays.retain(|x| !(x.0 == w && x.1 > dep));
        if let Some(x) = after.stays.iter_mut().find(|x| x.0 == w && x.2 == dep) {
            x.2 = f64::INFINITY;
        }
        after.holds_from(dep, &|v| self.len_of(v))
    }

    /// Purpose: take back a placed pull-out: its train goes back onto its storage track where it
    /// stood. Inputs: the pull-out's run index (one in `pulled_from`).
    fn cancel_pull_out(&mut self, run: usize) {
        self.stood.remove(&run);
        let Some((si, slot, was)) = self.pulled_from.remove(&run) else {
            return;
        };
        let w = self.runs[run].vehicle;
        let dep = self.runs[run].run.depart_s;
        self.remove_index(run);
        self.runs[run].blocking.clear();
        self.runs[run].calls.clear();
        self.runs[run].name = format!("{} (cancelled)", self.runs[run].name);
        let st = &mut self.stacks[si];
        if let Some(x) = st.stays.iter_mut().find(|x| x.0 == w && x.2 == dep) {
            x.2 = f64::INFINITY;
        }
        match slot {
            Some(j) => st.now.insert(j.min(st.now.len()), w),
            // A train of the morning stabling (it stays one) that has not left yet: at the
            // buffer end, behind the trains put away since.
            None => st.now.insert(0, w),
        }
        // It stands there as it did before the pull-out (see `unplace_pull_out`).
        self.vehicles[w] = was;
        self.hold_again(w);
    }

    /// Purpose: take back a placed pull-in: its train is no longer on the storage track.
    /// Inputs: the pull-in's run index (one in `pulled_in`).
    fn cancel_pull_in(&mut self, run: usize) {
        let Some(si) = self.pulled_in.remove(&run) else {
            return;
        };
        let w = self.runs[run].vehicle;
        let arrive = self.runs[run].arrive_s();
        self.remove_index(run);
        self.runs[run].blocking.clear();
        self.runs[run].calls.clear();
        self.runs[run].name = format!("{} (cancelled)", self.runs[run].name);
        let st = &mut self.stacks[si];
        st.now.retain(|&x| x != w);
        st.stays
            .retain(|x| !(x.0 == w && (x.1 - arrive).abs() < 1.0));
    }

    /// Purpose: a train standing in a platform it cannot leave runs the trips of a train brought
    /// out of stabling to that platform for them; that train stays on its storage track.
    /// Inputs: the pull-out in the way, the standing train, the trips and the train of each
    /// placed trip (updated).
    /// Output: None when it cannot be done (not such a pull-out, or the standing train cannot
    /// wait until the first trip leaves); else the time to send the standing train to stabling
    /// after its new last trip, if that trip ends the circulation.
    fn hand_over(
        &mut self,
        run: usize,
        standing: usize,
        trips: &[Trip],
        trip_vehicle: &mut [Option<usize>],
    ) -> Option<Option<f64>> {
        let r = self.runs.get(run)?;
        let w = r.vehicle;
        let at = self.vehicles[standing].at;
        if r.kind != RunKind::PullOut
            || !self.pulled_from.contains_key(&run)
            || w == standing
            || r.calls.last().map(|c| c.place) != Some(at)
        {
            return None;
        }
        let dep = r.run.depart_s;
        let (before, later) = self.day_split(w, dep);
        let services = later.get(1..)?;
        let first = *services.first()?;
        if later[0] != run
            || self.runs[first].calls.first().map(|c| c.place) != Some(at)
            || services.iter().any(|&i| {
                self.runs[i].kind != RunKind::Service || !self.trip_of_run.contains_key(&i)
            })
        {
            return None;
        }
        if !self.room_to_put_back(run) {
            return None;
        }
        // Try: without the pull-out, and with the trips its own, the standing train waits for the
        // first one.
        self.remove_index(run);
        for &i in services {
            self.runs[i].vehicle = standing;
        }
        let leave = self.runs[first].run.depart_s;
        if self.hold_last_place(standing, leave).is_err() {
            for &i in services {
                self.runs[i].vehicle = w;
            }
            self.add_index(run);
            return None;
        }
        let held = self.vehicles[standing].last_run;
        if let Some(c) = self.runs[held].calls.last_mut() {
            c.depart_s = Some(leave);
        }
        self.cancel_pull_out(run);
        for &i in services {
            trip_vehicle[self.trip_of_run[&i]] = Some(standing);
        }
        self.unreserve(w);
        self.unreserve(standing);
        self.vehicles[standing] = self.vehicles[w].clone();
        self.vehicles[w] = match before {
            Some(b) => self.state_after(Some(b), self.runs[b].calls.last()?.place),
            None => {
                let track = self.stacks[self.stacks.iter().position(|s| s.now.contains(&w))?].track;
                self.state_after(None, Place::Storage(track))
            }
        };
        // The way out after its new last trip, as it was reserved for the other train.
        let last = *services.last()?;
        let ti = self.trip_of_run[&last];
        Some(match trips[ti].succ {
            Some(s) => {
                self.reserve_way_out(standing, Some(&trips[s]), trips[s].dep);
                None
            }
            None => {
                Some(self.vehicles[standing].ready_s + self.lines[self.runs[last].line].turnback_s)
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_train_is_reused_only_for_lines_with_the_same_train() {
        // Syria national: a 71 m unit put away by one line came back out as another line's 179 m
        // intercity train, and the kernel found it standing off the end of its siding.
        let m = rail_model::Model::compile(&rail_model::examples::metro_line()).unwrap();
        let unit = crate::examples::metro_m1();
        let mut same = unit.clone();
        same.id = "M2".into();
        let mut long = unit.clone();
        long.id = "IC".into();
        long.train.length_m += 100.0;
        let lines = [unit, same, long];
        let p = PlanParams::default();
        let mut pl = planner(&m, &lines, &p, Vec::new(), Vec::new());
        // A train not out yet serves any line.
        assert!(pl.serves(0, 2));
        pl.vehicle_line.insert(0, 0);
        assert!(pl.serves(0, 0));
        assert!(pl.serves(0, 1));
        assert!(!pl.serves(0, 2));
    }

    #[test]
    fn a_trip_that_reverses_on_the_way_is_split_into_its_parts_in_running_order() {
        let trip = |dir: u8, dep: f64, pred: Option<usize>, succ: Option<usize>| Trip {
            line: 4,
            dir,
            extra_s: 30.0,
            dep,
            arr: dep + 1000.0,
            name: format!("L-{dir}"),
            pred,
            succ,
            turn_s: None,
        };
        // Out at 0, back at 2000; parts of 600 s and 340 s out, 610 s and 330 s back, 60 s to reverse.
        let whole = [
            trip(0, 0.0, None, Some(11)),
            trip(1, 2000.0, Some(10), None),
        ];
        let t_part = [[600.0, 610.0], [340.0, 330.0]];
        let start = [[0.0, 390.0], [660.0, 0.0]];
        let parts = split_into_parts(&whole, 10, 4, &t_part, &start, 60.0);
        let got: Vec<_> = parts
            .iter()
            .map(|t| {
                (
                    t.name.as_str(),
                    t.line,
                    t.dep,
                    t.arr,
                    t.pred,
                    t.succ,
                    t.turn_s,
                )
            })
            .collect();
        assert_eq!(
            got,
            [
                ("L-0~1", 4, 0.0, 600.0, None, Some(11), None),
                ("L-0~2", 5, 660.0, 1030.0, Some(10), Some(12), Some(60.0)),
                ("L-1~1", 5, 2000.0, 2330.0, Some(11), Some(13), None),
                ("L-1~2", 4, 2390.0, 3030.0, Some(12), None, Some(60.0)),
            ]
        );
        assert_eq!(parts[0].extra_s, 0.0);
        assert_eq!(parts[1].extra_s, 30.0);
    }

    // Safety tests for the small helpers, written before plan.rs is split into parts: they pin
    // down what each does today.

    fn call(stop: bool) -> CallTime {
        CallTime {
            place: Place::Platform(0),
            id: "p".into(),
            stop,
            arrive_s: None,
            depart_s: None,
        }
    }

    #[test]
    fn call_times_come_from_the_profile_stops_in_order() {
        let profile = SpeedProfile {
            position_m: vec![0.0, 500.0, 1000.0],
            speed_mps: vec![0.0, 0.0, 0.0],
            arrive_s: vec![0.0, 60.0, 150.0],
            depart_s: vec![0.0, 90.0, 150.0],
            stops: vec![(60.0, 90.0)],
            supplement_share: 0.0,
        };
        let timing = RunTiming {
            profile: Arc::new(profile),
            depart_s: 1000.0,
            blocking: Vec::new(),
        };
        // Origin, a station passed, a stop, the destination.
        let mut calls = vec![call(true), call(false), call(true), call(true)];
        set_call_times(&mut calls, 1000.0, &timing);
        let times: Vec<_> = calls.iter().map(|c| (c.arrive_s, c.depart_s)).collect();
        assert_eq!(
            times,
            vec![
                (None, Some(1000.0)),
                (None, None),
                (Some(1060.0), Some(1090.0)),
                (Some(1150.0), None),
            ]
        );
    }
}
