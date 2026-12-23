//! The planner's settings and its result: the runs it places, their call times and the issues it
//! reports.

use std::collections::BTreeMap;

use engine_msg::Msg;
use serde::Serialize;

use crate::blocking::{Blocking, BlockingParams, TrainRun};
use crate::path::Place;

/// Planner settings.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct PlanParams {
    /// Signalling timing.
    pub blocking: BlockingParams,
    /// Minimum buffer time between two trains on a section, s (`timetable.min_buffer_s`).
    pub min_buffer_s: f64,
    /// Stop short of the platform end or buffer stop, m.
    pub stop_margin_m: f64,
    /// Most a service departure may move from its slot, s.
    pub max_shift_s: f64,
    /// Most a pull-out or pull-in may move from its ideal time, s.
    pub max_depot_shift_s: f64,
    /// Longest a train waits in a terminal for its next trip before it is
    /// sent to stabling instead, s.
    pub max_idle_s: f64,
    /// Penalty per rank for a platform that is not the planner's first choice, m.
    pub alternative_penalty_m: f64,
    /// Penalty for leaving the platform the line uses in this direction, m.
    pub change_penalty_m: f64,
    /// Gap between trains stabled on one track, m.
    pub stabling_gap_m: f64,
    /// Most routes in one path.
    pub max_routes: usize,
    /// Minimum separation the periodic pattern keeps between an arrival and a
    /// departure at the same terminal, s (crossing moves in the throat).
    pub terminal_separation_s: f64,
    /// Time a train brought out of stabling stands in its first platform
    /// before departure (boarding), s.
    pub pull_out_margin_s: f64,
    /// Longest a train waits at a station for a train of a higher-ranked line to pass, s.
    pub max_overtake_wait_s: f64,
}

impl Default for PlanParams {
    /// Purpose: metro planning defaults (min buffer from the assumption library's
    /// metro value, 4 min shift (2 min left too many trips out where lines of different headways share track, Damascus test), 15 min for depot moves, 20 min idle limit, 10 min longest wait
    /// to be overtaken).
    fn default() -> Self {
        Self {
            blocking: BlockingParams::default(),
            min_buffer_s: 20.0,
            stop_margin_m: 5.0,
            max_shift_s: 240.0,
            max_depot_shift_s: 900.0,
            max_idle_s: 1200.0,
            alternative_penalty_m: 500.0,
            change_penalty_m: 2000.0,
            stabling_gap_m: 10.0,
            max_routes: 400,
            terminal_separation_s: 90.0,
            pull_out_margin_s: 90.0,
            max_overtake_wait_s: 600.0,
        }
    }
}

/// What a run is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum RunKind {
    /// A passenger trip.
    Service,
    /// From a storage track to the first platform of the day (or after a break).
    PullOut,
    /// From the last platform to a storage track.
    PullIn,
}

/// When a train is at one place of a run.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct CallTime {
    /// The place.
    pub place: Place,
    /// Its id (platform edge or storage track).
    pub id: String,
    /// Whether the train stops there.
    pub stop: bool,
    /// Arrival, s (None at the origin).
    pub arrive_s: Option<f64>,
    /// Departure, s (None at the destination).
    pub depart_s: Option<f64>,
}

/// One placed run.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct PlannedRun {
    /// Name (trip id).
    pub name: String,
    /// Index of the line.
    pub line: usize,
    /// Kind.
    pub kind: RunKind,
    /// 0 = outbound (the line's call order), 1 = return.
    pub direction: u8,
    /// Vehicle (train) number.
    pub vehicle: usize,
    /// Slot departure before conflict resolution, s.
    pub planned_depart_s: f64,
    /// The run as placed (routes, stops, departure, occupation of its last place).
    pub run: TrainRun,
    /// Origin, calls and destination with times.
    pub calls: Vec<CallTime>,
    /// Blocking intervals (train index = this run's index).
    pub blocking: Vec<Blocking>,
}

impl PlannedRun {
    /// Purpose: departure from the origin, s.
    pub fn depart_s(&self) -> f64 {
        self.run.depart_s
    }
    /// Purpose: arrival at the destination, s.
    pub fn arrive_s(&self) -> f64 {
        self.calls
            .last()
            .and_then(|c| c.arrive_s)
            .unwrap_or(self.run.depart_s)
    }
}

/// Something the planner reports.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub enum Issue {
    /// A line has no path through its calls.
    NoPath {
        /// Line id.
        line: String,
        /// Direction.
        direction: u8,
        /// Why trains cannot run it when track does join the stops (a platform too short for the
        /// train, a gradient it cannot climb); None when no track joins them.
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<Msg>,
        /// When no track joins the stops: where the track stops leading on (the stop trains get to
        /// and the next one they cannot reach from there); None when that cannot be said.
        #[serde(skip_serializing_if = "Option::is_none")]
        gap: Option<Msg>,
    },
    /// A trip could not be placed.
    Unplaced {
        /// Trip id.
        trip: String,
        /// Why.
        reason: Msg,
        /// The run that blocks it, if a conflict.
        blocked_by: Option<String>,
        /// The section where, if a conflict.
        section: Option<String>,
    },
    /// A departure was moved from its slot.
    Shifted {
        /// Run.
        run: String,
        /// By how much, s (positive = later).
        by_s: f64,
    },
    /// A trip uses another platform than its line normally uses there.
    PlatformChange {
        /// Trip.
        trip: String,
        /// Usual platform.
        usual: String,
        /// Platform used.
        used: String,
    },
    /// A trip's train was brought empty from stabling farther than the planner keeps empty runs
    /// when it can: no stabling nearby had a train, and no terminal platform of the trip was free
    /// for one to stand in overnight.
    FarPullOut {
        /// Trip.
        trip: String,
        /// The storage track the train came from.
        track: String,
        /// The empty run, km.
        km: f64,
    },
    /// A short turn's station has no track where the trains can turn back: its trips run the
    /// whole line.
    NoTurnTrack {
        /// Line id.
        line: String,
        /// The station's name.
        station: String,
    },
    /// A train could not be stabled and stays in its last platform.
    NotStabled {
        /// Vehicle.
        vehicle: usize,
        /// Where it stays.
        at: String,
        /// Why.
        reason: Msg,
    },
}

/// The result of planning.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Plan {
    /// All runs, in the order placed.
    pub runs: Vec<PlannedRun>,
    /// Reported issues.
    pub issues: Vec<Issue>,
    /// Trains used (stabled in the morning or pulled out during the day).
    pub vehicles: usize,
    /// Morning stabling: per storage track, vehicles front (exit) first.
    pub stabling_start: BTreeMap<String, Vec<usize>>,
    /// Night stabling: per storage track, vehicles front (exit) first.
    pub stabling_end: BTreeMap<String, Vec<usize>>,
    /// Every trip of the day by its id, placed or not: its line and clock-face departure, so that
    /// messages can name a trip as people do ("T1 06:12") instead of by its id. Not serialised:
    /// the runs already carry the times.
    #[serde(skip)]
    pub trip_starts: BTreeMap<String, TripStart>,
}

/// When and where a trip of the day starts, as planned (before any shift to keep clear of other
/// trains).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct TripStart {
    /// The line (index of the planned lines).
    pub line: usize,
    /// Clock-face departure, s after midnight.
    pub depart_s: f64,
    /// The station it leaves from.
    pub from: String,
}

impl Plan {
    /// Purpose: every blocking interval of the plan.
    pub fn blocks(&self) -> Vec<Blocking> {
        self.runs
            .iter()
            .flat_map(|r| r.blocking.iter().copied())
            .collect()
    }
    /// Purpose: the vehicle of each run, by run index.
    pub fn vehicle_of(&self) -> Vec<usize> {
        self.runs.iter().map(|r| r.vehicle).collect()
    }
}
