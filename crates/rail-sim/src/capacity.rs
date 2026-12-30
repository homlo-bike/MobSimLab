//! The **capacity run** of the simulator tab (ADR-0032 §3 step 8 and §4).
//!
//! For one period of the day (for example the morning peak 07:00–09:00) it
//! answers three questions for every rail line, in plain terms:
//!
//! 1. **Does the plan fit the infrastructure?** The timetable planner places
//!    every trip of the period on blocking times (trips it cannot place are
//!    counted), and the UIC 406 compression method gives the **capacity
//!    consumption** of the line and of its busier terminal, with the
//!    bottleneck section, against the recommended limit
//!    (`capacity.occupancy_limit_share`).
//! 2. **Does it run?** The planned period is run through the interlocking and
//!    train protection of the network kernel ([`crate::network`]): punctuality
//!    (`recording.late_threshold_s`), the worst delay, and any event (deadlock,
//!    overspeed braking, a train held at a level crossing).
//! 3. **Is it stable?** The **stability test** runs the period again
//!    `stability.runs` times with seeded random **primary delays** at the
//!    origin of a share of the trips (`stability.delayed_share`, exponential
//!    with mean `stability.primary_delay_mean_s`, capped at
//!    `stability.primary_delay_max_s`). It measures the **knock-on delay**
//!    (delay at the destination beyond the trip's own primary delay) and the
//!    **residual delay**: the mean arrival delay in the last 15 minutes of a
//!    recovery time after the period (`stability.recovery_s`), with no new
//!    primary delays. Delays **die out** when the residual delay stays under
//!    `stability.residual_delay_s`; otherwise they **pile up**.
//!
//! The **frequency sweep** ([`sweep_point`]) replans the period with shorter
//! clock-face headways for one line ([`sweep_headways`]) and repeats the three
//! checks. The **practical maximum** is the highest frequency that is placed
//! without conflicts, stays under the occupancy limit and passes the stability
//! test; the theoretical one comes from the compression (100 %).
//!
//! Only the period and its margins are planned: service from `warmup_s` before
//! the period (so the line is full when it starts) to `recovery_s` after it.
//! Everything is deterministic for a given seed (NFR-ACC-02).

use std::collections::BTreeMap;

use engine_msg::{msg, Msg};
use rail_model::spec::TrainProtection;
use rail_model::Model;
use rail_plan::{
    plan, report, Band, Call, Issue, LineSpec, Pick, Plan, PlanParams, RunKind,
    CLOCK_FACE_HEADWAYS_S,
};
use serde::{Deserialize, Serialize};

use crate::network::{NetEvent, NetParams, NetworkSim, PlanTimings};

/// Settings of a capacity run (assumption library keys in brackets).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CapacityParams {
    /// Start of the period measured, s from the start of the service day.
    pub from_s: f64,
    /// End of the period, s.
    pub to_s: f64,
    /// Service planned before the period so that the line is full when it starts, s.
    pub warmup_s: f64,
    /// Service planned and run after the period, without new primary delays,
    /// to see whether delays die out, s (`stability.recovery_s`).
    pub recovery_s: f64,
    /// Minimum buffer time between two trains on a section, s (`timetable.min_buffer_s`).
    pub min_buffer_s: f64,
    /// Recommended capacity consumption limit (`capacity.occupancy_limit_share`).
    pub occupancy_limit_share: f64,
    /// Reserve trains as a share of the trains in service (`mode.spare_share`).
    pub spare_share: f64,
    /// A call counts as late from this delay on, s (`recording.late_threshold_s`).
    pub late_threshold_s: f64,
    /// Runs with random primary delays in the stability test (`stability.runs`).
    pub stability_runs: usize,
    /// Share of the period's trips that get a primary delay (`stability.delayed_share`).
    pub delayed_share: f64,
    /// Mean primary delay, s (`stability.primary_delay_mean_s`).
    pub primary_delay_mean_s: f64,
    /// Largest primary delay, s (`stability.primary_delay_max_s`).
    pub primary_delay_max_s: f64,
    /// Delays have died out when the mean arrival delay at the end of the
    /// recovery time is under this, s (`stability.residual_delay_s`).
    pub residual_delay_s: f64,
    /// Seed of the random primary delays.
    pub seed: u64,
    /// Most runs of the kernel side by side for one check (the clean run and the
    /// stability runs); 0, the default, uses every core ([`crate::parallel::threads`]).
    /// Results do not depend on it.
    #[serde(skip_serializing_if = "is_zero")]
    pub threads: usize,
    /// The project's signalling and driving values; absent ones keep the kernels' defaults.
    #[serde(skip_serializing_if = "Signalling::is_empty")]
    pub signalling: Signalling,
}

/// The project's signalling and driving values for a capacity run (assumption library keys in
/// brackets). A value left out keeps the planner's, interlocking's or kernel's default.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Signalling {
    /// Interlocking processing time to set a route, s (`signalling.route_setting_s`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub route_setting_s: Option<f64>,
    /// Driver's sight and reaction time at the approach point, s (`signalling.sight_reaction_s`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sight_reaction_s: Option<f64>,
    /// Section release after the tail clears it, s (`signalling.release_s`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_s: Option<f64>,
    /// Sighting distance added to the braking distance, m (`signalling.sighting_m`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sighting_m: Option<f64>,
    /// Standing time before the overlap is released, s (`signalling.overlap_release_s`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub overlap_release_s: Option<f64>,
    /// Approach locking time of a cancelled route, s (`signalling.approach_release_s`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub approach_release_s: Option<f64>,
    /// Closing time of a level crossing with barriers, s (`level_crossing.barrier_closing_s`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub barrier_closing_s: Option<f64>,
    /// Closing time of a level crossing with road signals, s (`level_crossing.signal_closing_s`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signal_closing_s: Option<f64>,
    /// Margin behind the train ahead in moving block or on sight, m (`signalling.moving_block_margin_m`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub moving_block_margin_m: Option<f64>,
    /// Overspeed allowed before the protection brakes, km/h (`signalling.supervision_tolerance_kmh`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub supervision_tolerance_kmh: Option<f64>,
    /// Emergency braking as a multiple of service braking (`sim.emergency_brake_factor`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub emergency_brake_factor: Option<f64>,
    /// Share of the service braking rate the driver model uses (`sim.ato_brake_share`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ato_brake_share: Option<f64>,
    /// Separation of two trains at a terminal, s (`timetable.terminal_separation_s`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub terminal_separation_s: Option<f64>,
}

impl Signalling {
    /// Purpose: whether no value is set.
    pub fn is_empty(&self) -> bool {
        *self == Signalling::default()
    }

    /// Purpose: the planner's values with the project's applied.
    pub fn plan(&self, mut pp: PlanParams) -> PlanParams {
        let b = &mut pp.blocking;
        set(&mut b.route_setting_s, self.route_setting_s);
        set(&mut b.sight_reaction_s, self.sight_reaction_s);
        set(&mut b.release_s, self.release_s);
        set(&mut b.sighting_m, self.sighting_m);
        set(&mut b.follow_margin_m, self.moving_block_margin_m);
        set(&mut pp.terminal_separation_s, self.terminal_separation_s);
        pp
    }

    /// Purpose: the network kernel's values with the project's applied.
    pub fn net(&self, mut np: NetParams) -> NetParams {
        set(&mut np.request_margin_m, self.sighting_m);
        set(&mut np.follow_margin_m, self.moving_block_margin_m);
        set(
            &mut np.supervision_tol_mps,
            self.supervision_tolerance_kmh.map(|v| v / 3.6),
        );
        set(&mut np.emergency_factor, self.emergency_brake_factor);
        set(&mut np.driver_brake_share, self.ato_brake_share);
        let il = &mut np.interlocking;
        set(&mut il.route_setting_s, self.route_setting_s);
        set(&mut il.overlap_release_s, self.overlap_release_s);
        set(&mut il.approach_release_s, self.approach_release_s);
        set(&mut il.barrier_closing_s, self.barrier_closing_s);
        set(&mut il.signal_closing_s, self.signal_closing_s);
        np
    }
}

/// Purpose: whether a count is 0 (left out when the settings are written).
fn is_zero(n: &usize) -> bool {
    *n == 0
}

/// Purpose: replace `field` with `v` when it is a finite, non-negative number.
fn set(field: &mut f64, v: Option<f64>) {
    if let Some(v) = v.filter(|v| v.is_finite() && *v >= 0.0) {
        *field = v;
    }
}

impl Default for CapacityParams {
    /// Purpose: the morning peak 07:00–09:00 with the metro values of the
    /// assumption library (central values).
    fn default() -> Self {
        CapacityParams {
            from_s: 7.0 * 3600.0,
            to_s: 9.0 * 3600.0,
            warmup_s: 1800.0,
            recovery_s: 1800.0,
            min_buffer_s: 20.0,
            occupancy_limit_share: 0.85,
            spare_share: 0.15,
            late_threshold_s: 120.0,
            stability_runs: 8,
            delayed_share: 0.2,
            primary_delay_mean_s: 45.0,
            primary_delay_max_s: 180.0,
            residual_delay_s: 30.0,
            seed: 1,
            threads: 0,
            signalling: Signalling::default(),
        }
    }
}

/// The plain verdict for a line (or the whole run: the worst line).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
    /// Placed, under the occupancy limit with margin, and delays die out.
    Works,
    /// Works, but the capacity consumption is within 10 % of the limit.
    NearLimit,
    /// Placed and stable, but above the recommended occupancy limit.
    OverLimit,
    /// Delays pile up in the stability test (or the kernel deadlocked with delays).
    DelaysPileUp,
    /// Trips of the period could not be placed, or the plan does not run.
    NotEnoughCapacity,
}

/// What the bottleneck section is, for the advice after a run.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SectionKind {
    /// Plain line between signals.
    Plain,
    /// A switch area (two legs of a switch, or one leg in a section shorter than a block).
    Switches,
    /// A platform track.
    Platform,
    /// Running track driven on sight (trams), or a track with line-of-sight protection.
    OnSight,
}

/// The bottleneck section of a line: what it is, how long, and how long a block needs to be on it,
/// so the app can advise where a block signal would help (rule-based, no extra run).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct BottleneckSection {
    /// What it is.
    pub kind: SectionKind,
    /// Length of the section, m.
    pub length_m: f64,
    /// Track (topology section id) of its longest piece.
    pub track: String,
    /// Start chainage of that piece on the track, m.
    pub from_m: f64,
    /// End chainage of that piece on the track, m.
    pub to_m: f64,
    /// Line speed of that track, km/h.
    pub speed_kmh: f64,
    /// Shortest block at that speed for the line's train: its service braking distance plus the
    /// sighting distance (`signalling.sighting_m`, lineside signals only), m.
    pub block_m: f64,
    /// Train protection of the track.
    pub protection: TrainProtection,
}

/// Purpose: describe the detection section `id` for the advice (see [`BottleneckSection`]).
/// Inputs: the network, the section id, the line's train and the sighting distance, m.
/// Output: None when there is no such section.
pub fn bottleneck_section(
    m: &Model,
    id: &str,
    line: &LineSpec,
    sighting_m: f64,
) -> Option<BottleneckSection> {
    let ti = m.tds.iter().position(|t| t.id == id)?;
    let tds = &m.tds[ti];
    let pieces: Vec<_> = tds.pieces.iter().map(|&p| &m.pieces[p as usize]).collect();
    let length_m: f64 = pieces.iter().map(|p| p.length_m()).sum();
    let main = pieces
        .iter()
        .max_by(|a, b| a.length_m().total_cmp(&b.length_m()))?;
    let track = m.tracks.get(main.track)?;
    let inside = |p: u32| {
        m.pieces
            .get(p as usize)
            .is_some_and(|x| x.tds as usize == ti)
    };
    let sighting = if track.protection == TrainProtection::FixedBlock {
        sighting_m
    } else {
        0.0
    };
    let block_m = line.train.braking_distance(track.line_speed_mps) + sighting;
    // A switch area: two legs of a switch in the section, or one leg in a section shorter than a
    // block (the piece between a switch and its signal). A long plain section that merely starts
    // at a switch is plain line.
    let switches = m.switches.iter().any(|sw| {
        let legs = [sw.common.0, sw.straight.0, sw.diverging.0]
            .into_iter()
            .filter(|&p| inside(p))
            .count();
        legs >= 2 || (legs == 1 && length_m < block_m)
    });
    let platform = m.platforms.iter().any(|pl| {
        pieces
            .iter()
            .any(|p| p.track == pl.track && p.from_m < pl.to_m && pl.from_m < p.to_m)
    });
    let kind = if platform {
        SectionKind::Platform
    } else if switches {
        SectionKind::Switches
    } else if tds.on_sight || track.protection == TrainProtection::LineOfSight {
        SectionKind::OnSight
    } else {
        SectionKind::Plain
    };
    Some(BottleneckSection {
        kind,
        length_m,
        track: track.id.clone(),
        from_m: main.from_m,
        to_m: main.to_m,
        speed_kmh: track.line_speed_mps * 3.6,
        block_m,
        protection: track.protection,
    })
}

/// One frequency of a line, as planned, run and tested.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Point {
    /// Headway in the period, s.
    pub headway_s: f64,
    /// Trains per hour and direction in the period.
    pub per_hour: f64,
    /// Trips of the line that could not be placed (a direction without a path counts all its trips).
    pub unplaced: usize,
    /// Passenger trips of the line that were placed and run, over the period and its margins.
    pub trips: usize,
    /// Highest capacity consumption of the line in an hour of the period (either direction).
    pub consumption: f64,
    /// Busier terminal and its blocked share in that hour.
    pub terminal: String,
    /// Blocked share of the terminal's platforms.
    pub terminal_share: f64,
    /// Section with the longest blocking in that hour.
    pub bottleneck: String,
    /// Its blocked share of the hour.
    pub bottleneck_share: f64,
    /// What the bottleneck section is (None when the section is not found).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bottleneck_section: Option<BottleneckSection>,
    /// Trains per hour at 100 % consumption (UIC 406 theoretical maximum).
    pub theoretical_per_hour: f64,
    /// Trains per hour at the recommended occupancy limit.
    pub limit_per_hour: f64,
    /// Share of the line's calls in the period that were on time, run without disturbances.
    pub punctuality: f64,
    /// Worst arrival delay in the period, run without disturbances, s.
    pub max_delay_s: f64,
    /// Mean knock-on delay per trip in the stability test, s.
    pub knock_on_s: f64,
    /// Share of calls on time in the stability test.
    pub disturbed_punctuality: f64,
    /// Mean arrival delay at the end of the recovery time in the stability test, s.
    pub residual_delay_s: f64,
    /// Mean lateness of the line's calls in the stability test, s: arrival delay with early arrivals as on
    /// time (TAG unit A1.3, 6.5.6), over the calls of every run; 0 without stability runs.
    pub mean_lateness_s: f64,
    /// Standard deviation of that lateness, s: the measure of reliability that TAG A1.3 values (#304).
    pub sd_lateness_s: f64,
    /// Mean planned time of a trip in the period from its first departure to its last arrival, s: how long
    /// riders spend on board, for the crowding benefit (#304); 0 without trips in the period.
    pub run_s: f64,
    /// Whether delays die out (mean residual delay of the stability runs under the limit, no deadlock).
    pub stable: bool,
    /// Kernel events or errors (deadlocks, overspeed braking), as text in English.
    pub problems: Vec<String>,
    /// The same as keys and values, for the app to show in the user's language.
    pub problem_msgs: Vec<Msg>,
    /// The verdict at this frequency.
    pub verdict: Verdict,
}

/// One line of the capacity run.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct LineResult {
    /// Line id.
    pub line: String,
    /// Public name.
    pub name: String,
    /// The line as planned (its headway in the period).
    pub planned: Point,
}

/// Trains and fleet over the run.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Fleet {
    /// Service trips planned (period and margins).
    pub trips: usize,
    /// Trains used.
    pub vehicles: usize,
    /// Most trains out of stabling at once.
    pub peak_out: usize,
    /// Reserve trains.
    pub reserve: usize,
    /// Routes the interlocking locked in the undisturbed run.
    pub routes_locked: u64,
}

/// The result of a capacity run.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct CapacityRun {
    /// The settings used.
    pub params: CapacityParams,
    /// The worst verdict of all lines.
    pub verdict: Verdict,
    /// Per line.
    pub lines: Vec<LineResult>,
    /// Fleet.
    pub fleet: Fleet,
    /// Planner issues other than shifted departures, as text in English.
    pub issues: Vec<String>,
    /// The same as keys and values, for the app to show in the user's language.
    pub issue_msgs: Vec<Msg>,
}

/// A deterministic random generator (SplitMix64), so runs repeat exactly.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// Uniform in (0, 1).
    fn unit(&mut self) -> f64 {
        ((self.next() >> 11) as f64 + 0.5) / (1u64 << 53) as f64
    }
}

/// Purpose: the line's service cut to the period and its margins, with the
/// headway inside the period replaced when `headway_s` is given.
fn cut(l: &LineSpec, p: &CapacityParams, headway_s: Option<f64>) -> LineSpec {
    let (a, b) = (p.from_s - p.warmup_s, p.to_s + p.recovery_s);
    let mut bands = Vec::new();
    for band in &l.bands {
        let (s, e) = (band.from_s.max(a), band.to_s.min(b));
        if e <= s {
            continue;
        }
        match headway_s {
            None => bands.push(Band {
                from_s: s,
                to_s: e,
                headway_s: band.headway_s,
            }),
            Some(h) => {
                // Split at the period: inside it the new headway, outside the old.
                let parts = [
                    (s, e.min(p.from_s), band.headway_s),
                    (s.max(p.from_s), e.min(p.to_s), h),
                    (s.max(p.to_s), e, band.headway_s),
                ];
                for (x, y, hw) in parts {
                    if y > x {
                        bands.push(Band {
                            from_s: x,
                            to_s: y,
                            headway_s: hw,
                        });
                    }
                }
            }
        }
    }
    // Merge neighbours with the same headway, so a band boundary does not
    // reset the pattern inside the period.
    let mut merged: Vec<Band> = Vec::new();
    for band in bands {
        match merged.last_mut() {
            Some(m) if (m.to_s - band.from_s).abs() < 1e-6 && m.headway_s == band.headway_s => {
                m.to_s = band.to_s
            }
            _ => merged.push(band),
        }
    }
    let mut out = l.clone();
    out.bands = merged;
    out
}

/// Purpose: the lines that run in the period, each cut to the period and its margins (warm-up
/// before, recovery after), as a capacity run plans them.
/// Output: the cut lines; empty when no line runs in the period.
pub fn lines_in_period(lines: &[LineSpec], p: &CapacityParams) -> Vec<LineSpec> {
    lines
        .iter()
        .filter(|l| period_headway(l, p).is_some())
        .map(|l| cut(l, p, None))
        .collect()
}

/// Purpose: the line's headway in the period: the shortest of the bands that overlap it.
/// Output: None when the line has no service in the period.
pub fn period_headway(l: &LineSpec, p: &CapacityParams) -> Option<f64> {
    l.bands
        .iter()
        .filter(|b| b.to_s > p.from_s && b.from_s < p.to_s)
        .map(|b| b.headway_s)
        .reduce(f64::min)
}

/// Purpose: the headways the frequency sweep tries for a line: shorter
/// clock-face headways than the planned one, nearest first, and, when the
/// planned frequency does not work, longer ones.
/// Inputs: the line, the settings, and whether the planned frequency works.
/// Output: headways in s, at most four shorter or three longer.
pub fn sweep_headways(l: &LineSpec, p: &CapacityParams, planned_works: bool) -> Vec<f64> {
    let Some(h) = period_headway(l, p) else {
        return Vec::new();
    };
    if planned_works {
        CLOCK_FACE_HEADWAYS_S
            .iter()
            .rev()
            .copied()
            .filter(|&x| x < h - 1e-6)
            .take(4)
            .collect()
    } else {
        CLOCK_FACE_HEADWAYS_S
            .iter()
            .copied()
            .filter(|&x| x > h + 1e-6)
            .take(3)
            .collect()
    }
}

/// Purpose: how many departures one direction of a line has in its bands
/// (the planner's slots, from each band's start every headway).
fn departures(l: &LineSpec) -> usize {
    l.bands
        .iter()
        .filter(|b| b.headway_s > 0.0 && b.to_s > b.from_s)
        .map(|b| ((b.to_s - b.from_s) / b.headway_s - 1e-9).ceil().max(0.0) as usize)
        .sum()
}

/// Line index of a trip name `{line}-{direction}-{number}`.
fn trip_line(name: &str, ids: &[String]) -> Option<usize> {
    let mut it = name.rsplitn(3, '-');
    let (_, _, id) = (it.next()?, it.next()?, it.next()?);
    ids.iter().position(|x| x == id)
}

/// Delay statistics of one kernel run for one line.
#[derive(Default)]
struct RunStats {
    calls: usize,
    on_time: usize,
    max_delay: f64,
    knock_on_sum: f64,
    trips: usize,
    residual_sum: f64,
    residual_n: usize,
    /// Sum and sum of squares of the lateness of the calls in the period (early counts as 0), s and s².
    late_sum: f64,
    late_sq: f64,
    /// Sum of the planned times from first departure to last arrival of the trips in the period, s.
    run_sum: f64,
    run_n: usize,
}

/// Purpose: the mean and standard deviation of lateness over the calls of several runs, pooled (each call of
/// each run counts once). Output: (0, 0) without calls.
fn lateness<'a>(runs: impl Iterator<Item = &'a RunStats>) -> (f64, f64) {
    let (mut n, mut sum, mut sq) = (0usize, 0.0, 0.0);
    for s in runs {
        n += s.calls;
        sum += s.late_sum;
        sq += s.late_sq;
    }
    if n == 0 {
        return (0.0, 0.0);
    }
    let mean = sum / n as f64;
    (mean, (sq / n as f64 - mean * mean).max(0.0).sqrt())
}

/// Purpose: the problem an event of the kernel is, and the line that has it: the line of the run the train
/// was on, as a train may serve several lines in a day.
/// Inputs: the event and the plan's runs. Output: the line's index and the message; None for an event that
/// is no problem of a line.
fn event_problem(ev: &NetEvent, runs: &[rail_plan::PlannedRun]) -> Option<(usize, Msg)> {
    match ev {
        NetEvent::Overspeed { t, train, run, .. } => Some((
            runs[*run].line,
            msg!(
                "rail.sim.overspeed_braking",
                train = train.to_string(),
                t = format!("{t:.0}")
            ),
        )),
        NetEvent::HeldAtCrossing {
            t,
            train,
            run,
            crossing,
        } => Some((
            runs[*run].line,
            msg!(
                "rail.sim.held_at_crossing",
                train = train.to_string(),
                crossing = crossing.to_string(),
                t = format!("{t:.0}")
            ),
        )),
        NetEvent::Deadlock { .. } | NetEvent::Swapped { .. } => None,
    }
}

/// Purpose: run the plan through the kernel, optionally with primary delays.
/// Output: per line statistics and problems (events, kernel errors).
fn run_kernel(
    m: &Model,
    pl: &Plan,
    timings: &Result<PlanTimings, Msg>,
    lines: usize,
    p: &CapacityParams,
    seed: Option<u64>,
) -> (Vec<RunStats>, Vec<Vec<Msg>>, u64) {
    let mut stats: Vec<RunStats> = (0..lines).map(|_| RunStats::default()).collect();
    let mut problems: Vec<Vec<Msg>> = vec![Vec::new(); lines];
    let np = p.signalling.net(NetParams {
        check_invariants: true,
        ..NetParams::default()
    });
    let built = match timings {
        Ok(t) => NetworkSim::with_timings(m, pl, np, t),
        Err(e) => Err(e.clone()),
    };
    let mut sim = match built {
        Ok(s) => s,
        Err(e) => {
            for pr in &mut problems {
                pr.push(msg!("rail.sim.kernel_failed", why = e.clone()));
            }
            return (stats, problems, 0);
        }
    };
    // Primary delays at the origin of a share of the period's trips.
    let mut primary: BTreeMap<usize, f64> = BTreeMap::new();
    if let Some(seed) = seed {
        let mut rng = Rng(seed);
        for (i, r) in pl.runs.iter().enumerate() {
            if r.kind != RunKind::Service || r.depart_s() < p.from_s || r.depart_s() >= p.to_s {
                continue;
            }
            // Draw both numbers for every trip, so the sequence does not depend on the share.
            let (u, v) = (rng.unit(), rng.unit());
            if u < p.delayed_share {
                let d = (-p.primary_delay_mean_s * v.ln()).min(p.primary_delay_max_s);
                if sim.delay_departure(i, d) {
                    primary.insert(i, d);
                }
            }
        }
    }
    let t_end = p.to_s + p.recovery_s;
    let result = sim.run_until(t_end + 900.0);
    let t_now = sim.time();
    if let Err(e) = &result {
        // A deadlock or a safety violation: name it on every line that has trains.
        for pr in &mut problems {
            pr.push(e.clone());
        }
    }
    for ev in sim.events() {
        if let Some((line, problem)) = event_problem(ev, &pl.runs) {
            problems[line].push(problem);
        }
    }
    // Per trip: the latest arrival delay at its destination.
    let mut last_arrival: BTreeMap<usize, (f64, f64)> = BTreeMap::new();
    for c in sim.calls() {
        let r = &pl.runs[c.run];
        let Some(pa) = c.planned_arrive_s else {
            continue;
        };
        // An arrival that did not happen by the end counts as late as the end.
        let delay = match c.arrive_s {
            Some(a) => a - pa,
            None if pa < t_now => t_now - pa,
            None => continue,
        };
        let s = &mut stats[r.line];
        if pa >= p.from_s && pa < p.to_s {
            s.calls += 1;
            if delay < p.late_threshold_s {
                s.on_time += 1;
            }
            let late = delay.max(0.0);
            s.late_sum += late;
            s.late_sq += late * late;
            s.max_delay = s.max_delay.max(delay);
        }
        if pa >= t_end - 900.0 && pa < t_end {
            s.residual_sum += delay.max(0.0);
            s.residual_n += 1;
        }
        let e = last_arrival.entry(c.run).or_insert((pa, delay));
        if pa >= e.0 {
            *e = (pa, delay);
        }
    }
    for (run, (pa, delay)) in last_arrival {
        let r = &pl.runs[run];
        if r.depart_s() < p.from_s || r.depart_s() >= p.to_s {
            continue;
        }
        let own = primary.get(&run).copied().unwrap_or(0.0);
        let s = &mut stats[r.line];
        s.trips += 1;
        if r.kind == RunKind::Service {
            s.run_sum += (pa - r.depart_s()).max(0.0);
            s.run_n += 1;
        }
        s.knock_on_sum += (delay - own).max(0.0);
    }
    for pr in &mut problems {
        pr.sort_by_key(|m| m.english());
        pr.dedup();
        pr.truncate(5);
    }
    (stats, problems, sim.interlocking().routes_locked)
}

/// Purpose: plan, measure, run and test one set of lines.
/// Output: the plan, a point per line, the fleet and the issues; Err when the
/// lines cannot be planned at all (an unknown station or storage track).
/// `stop` is asked before each run of the kernel; when it says yes, the
/// evaluation ends with `Ok(None)`.
#[allow(clippy::type_complexity)]
fn evaluate(
    m: &Model,
    lines: &[LineSpec],
    p: &CapacityParams,
    stop: &dyn Fn() -> bool,
) -> Result<Option<(Vec<Point>, Fleet, Vec<Msg>)>, Msg> {
    let pp = p.signalling.plan(PlanParams {
        min_buffer_s: p.min_buffer_s,
        ..PlanParams::default()
    });
    let mut pl = plan(m, lines, &pp)?;
    // A mixed fleet: each train runs with its own type's figures.
    rail_plan::fleet::give_types(lines, &mut pl);
    let ids: Vec<String> = lines.iter().map(|l| l.id.clone()).collect();
    let rep = report(
        m,
        &pl,
        &ids,
        p.min_buffer_s,
        p.spare_share,
        p.occupancy_limit_share,
    );
    let line_names: Vec<(String, String)> = lines
        .iter()
        .map(|l| (l.id.clone(), l.name.clone()))
        .collect();
    let trip_names = rail_plan::trip_names::TripNames::new(&pl, &line_names);
    let mut unplaced = vec![0usize; lines.len()];
    let mut issues = Vec::new();
    for i in &pl.issues {
        match i {
            Issue::Shifted { .. } => continue,
            Issue::Unplaced { trip, .. } => {
                if let Some(li) = trip_line(trip, &ids) {
                    unplaced[li] += 1;
                }
            }
            Issue::NoPath { line, .. } => {
                if let Some(li) = ids.iter().position(|x| x == line) {
                    unplaced[li] += departures(&lines[li]).max(1);
                }
            }
            _ => {}
        }
        issues.push(rail_plan::service::issue_message(i, m, &trip_names));
    }
    // The clean run (0) and the stability runs (1 …) side by side; each keeps
    // its own seed, so the result is the same on any number of cores. They share
    // the plan's run timings (worked out once, not once per run).
    let timings = PlanTimings::of(m, &pl);
    let Some(mut runs) = crate::parallel::map_until(1 + p.stability_runs, p.threads, stop, |k| {
        let seed = (k > 0).then(|| p.seed.wrapping_mul(1_000_003).wrapping_add(k as u64 - 1));
        run_kernel(m, &pl, &timings, lines.len(), p, seed)
    }) else {
        return Ok(None);
    };
    let (clean, clean_problems, routes_locked) = runs.remove(0);
    let mut disturbed: Vec<Vec<RunStats>> = Vec::new();
    let mut disturbed_problems: Vec<Vec<Msg>> = vec![Vec::new(); lines.len()];
    for (s, pr, _) in runs {
        for (li, x) in pr.into_iter().enumerate() {
            disturbed_problems[li].extend(
                x.into_iter()
                    .map(|e| msg!("rail.sim.with_delays", what = e)),
            );
        }
        disturbed.push(s);
    }
    let first_h = (p.from_s / 3600.0).floor() as u32;
    let last_h = ((p.to_s / 3600.0).ceil() as u32).saturating_sub(1);
    let mut points = Vec::new();
    for (li, l) in lines.iter().enumerate() {
        let hw = period_headway(l, p).unwrap_or(f64::INFINITY);
        // The busiest hour of the period, either direction.
        let worst = rep
            .capacity
            .iter()
            .filter(|c| c.line == l.id && c.hour >= first_h && c.hour <= last_h)
            .max_by(|a, b| {
                a.consumption
                    .max(a.terminal_share)
                    .partial_cmp(&b.consumption.max(b.terminal_share))
                    .unwrap()
            });
        let (consumption, terminal, terminal_share, bottleneck, bottleneck_share, trains) =
            match worst {
                Some(c) => (
                    c.consumption,
                    c.terminal.clone(),
                    c.terminal_share,
                    c.bottleneck.clone(),
                    c.bottleneck_share,
                    c.trains,
                ),
                None => (0.0, String::new(), 0.0, String::new(), 0.0, 0),
            };
        // No train of the line ran in the period (every trip unplaced): name its terminals, so
        // that the advice does not read "crossovers at , or" (Syria IC1b, visual retest).
        let terminal = if terminal.is_empty() {
            terminal_names(m, l)
        } else {
            terminal
        };
        let tight = consumption.max(terminal_share);
        let theoretical = if tight > 1e-9 {
            trains as f64 / tight
        } else {
            0.0
        };
        let c = &clean[li];
        let punctuality = if c.calls > 0 {
            c.on_time as f64 / c.calls as f64
        } else {
            1.0
        };
        let n = disturbed.len().max(1) as f64;
        let mut knock = 0.0;
        let mut dp = 0.0;
        let mut residual = 0.0;
        for d in &disturbed {
            let s = &d[li];
            knock += if s.trips > 0 {
                s.knock_on_sum / s.trips as f64
            } else {
                0.0
            };
            dp += if s.calls > 0 {
                s.on_time as f64 / s.calls as f64
            } else {
                1.0
            };
            residual += if s.residual_n > 0 {
                s.residual_sum / s.residual_n as f64
            } else {
                0.0
            };
        }
        if disturbed.is_empty() {
            dp = 1.0;
        }
        let (knock, dp, residual) = (knock / n, dp / n, residual / n);
        let (mean_lateness, sd_lateness) = lateness(disturbed.iter().map(|d| &d[li]));
        let deadlocked = disturbed_problems[li]
            .iter()
            .any(|e| e.english().contains("deadlock"));
        let stable = residual <= p.residual_delay_s && !deadlocked;
        let mut problem_msgs = clean_problems[li].clone();
        let mut dprob = disturbed_problems[li].clone();
        dprob.sort_by_key(|m| m.english());
        dprob.dedup();
        problem_msgs.extend(dprob.into_iter().take(3));
        let problems = problem_msgs.iter().map(Msg::english).collect();
        let verdict = if unplaced[li] > 0 || !clean_problems[li].is_empty() || tight > 1.0 {
            Verdict::NotEnoughCapacity
        } else if !stable {
            Verdict::DelaysPileUp
        } else if tight > p.occupancy_limit_share {
            Verdict::OverLimit
        } else if tight > 0.9 * p.occupancy_limit_share {
            Verdict::NearLimit
        } else {
            Verdict::Works
        };
        points.push(Point {
            headway_s: hw,
            per_hour: if hw.is_finite() { 3600.0 / hw } else { 0.0 },
            unplaced: unplaced[li],
            trips: pl
                .runs
                .iter()
                .filter(|r| r.line == li && r.kind == RunKind::Service)
                .count(),
            consumption,
            terminal,
            terminal_share,
            bottleneck_section: bottleneck_section(m, &bottleneck, l, pp.blocking.sighting_m),
            bottleneck,
            bottleneck_share,
            theoretical_per_hour: theoretical,
            limit_per_hour: theoretical * p.occupancy_limit_share,
            punctuality,
            max_delay_s: c.max_delay.max(0.0),
            knock_on_s: knock,
            disturbed_punctuality: dp,
            residual_delay_s: residual,
            mean_lateness_s: mean_lateness,
            sd_lateness_s: sd_lateness,
            run_s: if c.run_n > 0 {
                c.run_sum / c.run_n as f64
            } else {
                0.0
            },
            stable,
            problems,
            problem_msgs,
            verdict,
        });
    }
    let fleet = Fleet {
        trips: rep.trips,
        vehicles: rep.vehicles,
        peak_out: rep.peak_out,
        reserve: rep.reserve,
        routes_locked,
    };
    Ok(Some((points, fleet, issues)))
}

/// Purpose: the capacity run of the planned lines over one period.
/// Inputs: the compiled network, the lines with their service for the day,
/// and the settings.
/// Output: the verdict, a result per line and the fleet, or Err when a line
/// refers to a station or storage track that is not on the network.
/// Side effects: none (deterministic for a given seed).
pub fn capacity_run(m: &Model, lines: &[LineSpec], p: &CapacityParams) -> Result<CapacityRun, Msg> {
    Ok(capacity_run_until(m, lines, p, &|| false)?.expect("never stopped"))
}

/// Purpose: `capacity_run` that can be stopped: `stop` is asked between the
/// runs of the kernel (the clean run and each stability run), so a cancelled
/// run ends within one of them instead of after all.
/// Output: `Ok(None)` when `stop` said yes.
pub fn capacity_run_until(
    m: &Model,
    lines: &[LineSpec],
    p: &CapacityParams,
    stop: &dyn Fn() -> bool,
) -> Result<Option<CapacityRun>, Msg> {
    if p.to_s <= p.from_s {
        return Err(msg!("rail.sim.period_reversed"));
    }
    // Only lines with service in the period are planned (the others do not
    // use the network then).
    let active: Vec<&LineSpec> = lines
        .iter()
        .filter(|l| period_headway(l, p).is_some())
        .collect();
    if active.is_empty() {
        return Err(msg!("rail.sim.no_service"));
    }
    let cut_lines: Vec<LineSpec> = active.iter().map(|l| cut(l, p, None)).collect();
    let Some((points, fleet, issues)) = evaluate(m, &cut_lines, p, stop)? else {
        return Ok(None);
    };
    let results: Vec<LineResult> = active
        .iter()
        .zip(points)
        .map(|(l, pt)| LineResult {
            line: l.id.clone(),
            name: l.name.clone(),
            planned: pt,
        })
        .collect();
    let verdict = results
        .iter()
        .map(|r| r.planned.verdict)
        .max()
        .unwrap_or(Verdict::Works);
    Ok(Some(CapacityRun {
        params: p.clone(),
        verdict,
        lines: results,
        fleet,
        issues: issues.iter().map(Msg::english).collect(),
        issue_msgs: issues,
    }))
}

/// Purpose: one point of the frequency sweep: the period replanned with
/// another headway for one line (the other lines as planned), measured, run
/// and tested.
/// Inputs: network, lines, settings, the line's index and the headway, s.
/// Output: the line's point at that headway.
pub fn sweep_point(
    m: &Model,
    lines: &[LineSpec],
    p: &CapacityParams,
    line: usize,
    headway_s: f64,
) -> Result<Point, Msg> {
    Ok(sweep_point_until(m, lines, p, line, headway_s, &|| false)?.expect("never stopped"))
}

/// Purpose: `sweep_point` that can be stopped: `stop` is asked between the
/// runs of the kernel, as in `capacity_run_until`, so Pause and Stop take
/// effect within one run instead of after the whole point.
/// Output: `Ok(None)` when `stop` said yes.
pub fn sweep_point_until(
    m: &Model,
    lines: &[LineSpec],
    p: &CapacityParams,
    line: usize,
    headway_s: f64,
    stop: &dyn Fn() -> bool,
) -> Result<Option<Point>, Msg> {
    if line >= lines.len() {
        return Err(msg!("rail.sim.no_line", line = line.to_string()));
    }
    if period_headway(&lines[line], p).is_none() {
        return Err(msg!("rail.sim.line_no_service", line = &lines[line].id));
    }
    let mut at = 0;
    let mut cut_lines = Vec::new();
    for (i, l) in lines.iter().enumerate() {
        if period_headway(l, p).is_none() {
            continue;
        }
        if i == line {
            at = cut_lines.len();
        }
        cut_lines.push(cut(l, p, (i == line).then_some(headway_s)));
    }
    let Some((mut points, _, _)) = evaluate(m, &cut_lines, p, stop)? else {
        return Ok(None);
    };
    Ok(Some(points.swap_remove(at)))
}

/// Purpose: the practical maximum from the planned point and the sweep: the
/// highest frequency that works (placed, under the occupancy limit, stable).
/// Output: trains per hour, or None if no frequency tried works.
pub fn practical_maximum(points: &[&Point]) -> Option<f64> {
    points
        .iter()
        .filter(|x| x.verdict <= Verdict::NearLimit)
        .map(|x| x.per_hour)
        .reduce(f64::max)
}

/// One train of the replay.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ReplayTrain {
    /// Vehicle number from the plan.
    pub vehicle: usize,
    /// Index of its line in [`Replay::lines`] (the line of its first passenger trip).
    pub line: usize,
    /// Three numbers per frame: index in [`Replay::tracks`], chainage of the middle of the train on that track (m,
    /// to 0.1 m) and speed (km/h, to 0.1); the track index is -1 for a frame without a position.
    pub s: Vec<f64>,
    /// The way the train went between two frames where it changed tracks between them: from the
    /// frame before to frame k, under key k, three numbers per stretch of track in travel order:
    /// index in [`Replay::tracks`], chainage where it entered and where it left that stretch (m,
    /// to 0.1 m), so the map follows the track through the switches and curves in between.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub via: BTreeMap<usize, Vec<f64>>,
    /// Its passenger calls in time order, five numbers each: planned departure, arrival and
    /// departure (s after midnight, -1 when it did not get there), the kind (0 along a trip,
    /// 2 the last call of its last trip) and the index of the call's platform in
    /// [`Replay::stops`] (-1 for a call that is not at a platform).
    pub st: Vec<f64>,
}

/// A platform the trains of the replay call at, for naming the calls.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ReplayStop {
    /// The platform edge id: the published timetable's `stop_id` (see `rail_plan::published`).
    pub id: String,
    /// The station's name (its group's, as the published timetable names it).
    pub name: String,
    /// The station group's key: the published timetable's `parent_station` is `group:<key>`.
    pub group: String,
    /// The platform label passengers see, if it has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<String>,
    /// Where the middle of the platform is: index in [`Replay::tracks`] and chainage on that
    /// track (m, to 0.1 m), as the trains' positions are given.
    pub track: usize,
    /// See `track`.
    pub chainage_m: f64,
}

/// The replay of a capacity run's period without random delays: where every train is, frame by
/// frame, for the map.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Replay {
    /// Time of the first frame, s after midnight.
    pub begin: f64,
    /// Time between frames, s.
    pub frame_s: f64,
    /// Number of frames.
    pub frames: usize,
    /// The tracks the trains' positions refer to: the topology section id and where the track
    /// starts on that section, m (a section the import split into tracks `{id}/{k}`).
    pub tracks: Vec<(String, f64)>,
    /// The lines with service in the period: id and name.
    pub lines: Vec<(String, String)>,
    /// The trains.
    pub trains: Vec<ReplayTrain>,
    /// The platforms the trains call at, in order of first call; the fifth number of each call
    /// in [`ReplayTrain::st`] is an index into it.
    pub stops: Vec<ReplayStop>,
    /// Why the run stopped early (a deadlock or a safety check), if it did, in English.
    pub stopped: Option<String>,
    /// The same as a message, to show in the app language.
    pub stopped_msg: Option<Msg>,
}

/// Purpose: the topology section of a track and where the track starts on it, m. The topology
/// import splits a section into tracks `{id}/0`, `{id}/1`, ... in order along it.
fn topology_place(m: &Model, track: usize) -> (String, f64) {
    let id = &m.tracks[track].id;
    if let Some((base, k)) = id.rsplit_once('/') {
        if let Ok(k) = k.parse::<usize>() {
            let parts: Option<Vec<f64>> = (0..k)
                .map(|j| {
                    let want = format!("{base}/{j}");
                    m.tracks.iter().find(|t| t.id == want).map(|t| t.length_m)
                })
                .collect();
            if let Some(parts) = parts {
                return (base.to_string(), parts.iter().sum());
            }
        }
    }
    (id.clone(), 0.0)
}

/// Purpose: the replay of the period as planned and run through the kernel without random delays
/// (the same run as the capacity run's on-time figures), with warm-up and recovery.
/// Inputs: network, lines, settings, and the time between frames, s.
/// Output: the replay, or Err when the lines cannot be planned or the period is empty.
/// Side effects: none (deterministic).
pub fn replay(
    m: &Model,
    lines: &[LineSpec],
    p: &CapacityParams,
    frame_s: f64,
) -> Result<Replay, Msg> {
    if p.to_s <= p.from_s {
        return Err(msg!("rail.sim.period_reversed"));
    }
    let active: Vec<&LineSpec> = lines
        .iter()
        .filter(|l| period_headway(l, p).is_some())
        .collect();
    if active.is_empty() {
        return Err(msg!("rail.sim.no_service"));
    }
    let cut_lines: Vec<LineSpec> = active.iter().map(|l| cut(l, p, None)).collect();
    let pp = p.signalling.plan(PlanParams {
        min_buffer_s: p.min_buffer_s,
        ..PlanParams::default()
    });
    let mut pl = plan(m, &cut_lines, &pp)?;
    rail_plan::fleet::give_types(&cut_lines, &mut pl);
    let np = p.signalling.net(NetParams::default());
    let mut sim = NetworkSim::new(m, &pl, np)?;
    let frame_s = frame_s.max(1.0);
    let begin = p.from_s - p.warmup_s;
    let end = p.to_s + p.recovery_s;
    let frames = ((end - begin) / frame_s).floor() as usize + 1;
    let vehicles: Vec<usize> = {
        let mut v: Vec<usize> = pl.runs.iter().map(|r| r.vehicle).collect();
        v.sort_unstable();
        v.dedup();
        v
    };
    let slot: BTreeMap<usize, usize> = vehicles.iter().enumerate().map(|(i, &v)| (v, i)).collect();
    let mut samples: Vec<Vec<f64>> = vec![Vec::with_capacity(frames * 3); vehicles.len()];
    let mut track_index: BTreeMap<usize, usize> = BTreeMap::new();
    let mut tracks: Vec<(String, f64)> = Vec::new();
    let mut stopped = None;
    let mut vias: Vec<BTreeMap<usize, Vec<f64>>> = vec![BTreeMap::new(); vehicles.len()];
    // Where each train was at the frame before: its run, its middle along the run's path, its track.
    let mut before: Vec<Option<(usize, f64, usize)>> = vec![None; vehicles.len()];
    for k in 0..frames {
        let t = begin + k as f64 * frame_s;
        if stopped.is_none() {
            if let Err(e) = sim.run_until(t) {
                stopped = Some(e);
            }
        }
        let mut seen = vec![false; vehicles.len()];
        for at in sim.positions() {
            let Some(&i) = slot.get(&at.vehicle) else {
                continue;
            };
            if seen[i] {
                continue;
            }
            seen[i] = true;
            let mut index_of = |track: usize| {
                *track_index.entry(track).or_insert_with(|| {
                    tracks.push(topology_place(m, track));
                    tracks.len() - 1
                })
            };
            let ti = index_of(at.track);
            if let Some((run_k, from_m, track)) = before[i] {
                if track != at.track {
                    if let Some(way) = sim.walked(at.vehicle, run_k, from_m, at.along_m) {
                        if run_k == at.run_k && way.len() > 1 {
                            let r = |x: f64| (x * 10.0).round() / 10.0;
                            let flat = way
                                .into_iter()
                                .flat_map(|(t, a, b)| [index_of(t) as f64, r(a), r(b)])
                                .collect();
                            vias[i].insert(k, flat);
                        }
                    }
                }
            }
            before[i] = Some((at.run_k, at.along_m, at.track));
            samples[i].extend([
                ti as f64,
                (at.chainage_m * 10.0).round() / 10.0,
                (at.speed_mps * 36.0).round() / 10.0,
            ]);
        }
        for (i, s) in seen.iter().enumerate() {
            if !s {
                before[i] = None;
                samples[i].extend([-1.0, 0.0, 0.0]);
            }
        }
    }
    // Each train's line: that of its first passenger trip (else its first run).
    let line_of = |v: usize| {
        pl.runs
            .iter()
            .filter(|r| r.vehicle == v)
            .find(|r| r.kind == RunKind::Service)
            .or_else(|| pl.runs.iter().find(|r| r.vehicle == v))
            .map(|r| r.line)
            .unwrap_or(0)
    };
    // Passenger calls per train, in time order, with the platform each is at.
    let platform_of: BTreeMap<&str, usize> = m
        .platforms
        .iter()
        .enumerate()
        .map(|(i, pf)| (pf.id.as_str(), i))
        .collect();
    let mut stop_index: BTreeMap<usize, usize> = BTreeMap::new();
    let mut stops: Vec<ReplayStop> = Vec::new();
    let mut calls: Vec<Vec<(f64, f64, f64, f64)>> = vec![Vec::new(); vehicles.len()];
    for c in sim.calls() {
        let r = &pl.runs[c.run];
        let Some(&i) = slot.get(&r.vehicle) else {
            continue;
        };
        let Some(planned) = c.planned_depart_s.or(c.planned_arrive_s) else {
            continue;
        };
        let arrive = c.arrive_s.or(c.depart_s).unwrap_or(-1.0);
        let depart = c.depart_s.or(if c.planned_depart_s.is_none() {
            c.arrive_s
        } else {
            None
        });
        let stop = match platform_of.get(c.place.as_str()) {
            Some(&p) => *stop_index.entry(p).or_insert_with(|| {
                let pf = &m.platforms[p];
                let station = &m.stations[pf.station as usize];
                let group = &m.groups[station.group as usize];
                let track = *track_index.entry(pf.track).or_insert_with(|| {
                    tracks.push(topology_place(m, pf.track));
                    tracks.len() - 1
                });
                stops.push(ReplayStop {
                    id: pf.id.clone(),
                    name: group.name.clone(),
                    group: group.key.clone(),
                    platform: pf.label.clone(),
                    track,
                    chainage_m: ((pf.from_m + pf.to_m) / 2.0 * 10.0).round() / 10.0,
                });
                stops.len() - 1
            }) as f64,
            None => -1.0,
        };
        calls[i].push((planned, arrive, depart.unwrap_or(-1.0), stop));
    }
    let trains = vehicles
        .iter()
        .enumerate()
        .map(|(i, &v)| {
            let mut cs = std::mem::take(&mut calls[i]);
            cs.sort_by(|a, b| a.0.total_cmp(&b.0));
            let n = cs.len();
            let st = cs
                .into_iter()
                .enumerate()
                .flat_map(|(j, (pd, a, d, stop))| {
                    [pd, a, d, if j + 1 == n { 2.0 } else { 0.0 }, stop]
                })
                .collect();
            ReplayTrain {
                vehicle: v,
                line: line_of(v),
                s: std::mem::take(&mut samples[i]),
                via: std::mem::take(&mut vias[i]),
                st,
            }
        })
        .collect();
    Ok(Replay {
        begin,
        frame_s,
        frames,
        tracks,
        lines: active
            .iter()
            .map(|l| (l.id.clone(), l.name.clone()))
            .collect(),
        trains,
        stops,
        stopped: stopped.as_ref().map(Msg::english),
        stopped_msg: stopped,
    })
}

/// Purpose: the names of a line's first and last call, as "A / B" (one name for a loop).
fn terminal_names(m: &Model, l: &LineSpec) -> String {
    let station = |i: usize| m.groups[m.stations[i].group as usize].name.clone();
    let name = |c: &Call| -> Option<String> {
        match &c.pick {
            Pick::Group(g) => m
                .groups
                .iter()
                .find(|x| x.key == *g || x.name == *g)
                .map(|x| x.name.clone()),
            Pick::Station(id) => m.stations.iter().position(|s| s.id == *id).map(station),
            Pick::Platforms(ids) => ids.first().and_then(|id| {
                m.platforms
                    .iter()
                    .find(|p| p.id == *id)
                    .map(|p| station(p.station as usize))
            }),
        }
    };
    let mut names: Vec<String> = [l.calls.first(), l.calls.last()]
        .into_iter()
        .flatten()
        .filter_map(name)
        .collect();
    names.dedup();
    names.join(" / ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_event_counts_against_the_line_the_train_was_running() {
        // A train shared by two lines: its first run is of line 0, the event happens on one of line 1.
        let m = Model::compile(&rail_model::examples::metro_line()).unwrap();
        let lines = [rail_plan::examples::metro_m1()];
        let mut p = plan(&m, &lines, &PlanParams::default()).unwrap();
        let train = p.runs[0].vehicle;
        let later = p.runs.iter().rposition(|r| r.vehicle == train).unwrap();
        assert!(later > 0);
        p.runs[later].line = 1;
        let held = NetEvent::HeldAtCrossing {
            t: 60.0,
            train,
            run: later,
            crossing: 0,
        };
        let braked = NetEvent::Overspeed {
            t: 60.0,
            train,
            run: later,
            speed_mps: 20.0,
            permitted_mps: 15.0,
        };
        for ev in [held, braked] {
            assert_eq!(event_problem(&ev, &p.runs).unwrap().0, 1);
        }
    }

    #[test]
    fn a_line_with_no_train_in_the_period_names_its_terminals() {
        let m = Model::compile(&rail_model::examples::metro_line()).unwrap();
        let l = rail_plan::examples::metro_m1();
        let names = terminal_names(&m, &l);
        let ends: Vec<&str> = names.split(" / ").collect();
        assert_eq!(ends.len(), 2, "{names}");
        assert!(ends.iter().all(|n| !n.is_empty()), "{names}");
    }

    #[test]
    fn the_lines_of_a_period_run_only_in_it_and_its_margins() {
        let l = rail_plan::examples::metro_m1();
        let p = CapacityParams {
            from_s: 17.0 * 3600.0,
            to_s: 18.0 * 3600.0,
            ..CapacityParams::default()
        };
        let cut = lines_in_period(std::slice::from_ref(&l), &p);
        assert_eq!(cut.len(), 1);
        assert!(!cut[0].bands.is_empty());
        let (a, b) = (p.from_s - p.warmup_s, p.to_s + p.recovery_s);
        for band in &cut[0].bands {
            assert!(band.from_s >= a && band.to_s <= b, "{band:?}");
        }
        // A period with no service: no line.
        let night = CapacityParams {
            from_s: 2.0 * 3600.0,
            to_s: 2.5 * 3600.0,
            warmup_s: 0.0,
            recovery_s: 0.0,
            ..CapacityParams::default()
        };
        assert!(lines_in_period(std::slice::from_ref(&l), &night).is_empty());
    }
}
