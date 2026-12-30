//! Rail line authoring (ADR-0032 §2): a line is an ordered list of calls,
//! each picking a station group, one station part or platform edges.

use engine_msg::{msg, Msg};
use rail_dynamics::TrainParams;
use rail_model::{normalise_name, Model, PlatformId};
use serde::{Deserialize, Serialize};

use crate::demand::Band;

/// What a call picks.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum Pick {
    /// A station group by name (all parts with the same normalised name): any platform.
    Group(String),
    /// One station part by id: any of its platforms.
    Station(String),
    /// Platform edges by id: the first is preferred, the rest are allowed alternatives.
    Platforms(Vec<String>),
}

/// One call of a line.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Call {
    /// Where.
    pub pick: Pick,
    /// Whether the train stops (false = passes through).
    pub stop: bool,
    /// Dwell, s (None = the line's default dwell).
    pub dwell_s: Option<f64>,
}

impl Call {
    /// Purpose: a stopping call at a station group with the line's default dwell.
    pub fn at(group: &str) -> Call {
        Call {
            pick: Pick::Group(group.into()),
            stop: true,
            dwell_s: None,
        }
    }
}

/// A rail line with its service for one day type.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LineSpec {
    /// Stable id.
    pub id: String,
    /// Public name.
    pub name: String,
    /// Calls from the first terminal to the last; the return direction runs them in reverse.
    pub calls: Vec<Call>,
    /// The train type (from the vehicle catalogue; units coupled).
    pub train: TrainParams,
    /// Default dwell at intermediate calls, s (`mode.dwell_s`, or from demand).
    pub dwell_s: f64,
    /// Minimum turn-back time in a terminal platform, s (`timetable.layover_min`).
    pub turnback_s: f64,
    /// Running-time supplement share (`timetable.recovery_share`).
    pub supplement_share: f64,
    /// Storage tracks (depot and stabling sidings) the line's trains may use.
    pub stabling: Vec<String>,
    /// Those of them where trains only wait between trips (end-station sidings): no train stays
    /// there overnight, so trains come to them from an overnight track before they are needed.
    #[serde(default)]
    pub layover: Vec<String>,
    /// Service bands of the outbound direction (from [`crate::demand::bands`]).
    pub bands: Vec<Band>,
    /// Offset of the return direction's departures from the outbound ones, s.
    /// None = chosen by the planner so that, at both terminals, arrivals fall
    /// as far as possible from departures (no crossing moves at the same time
    /// in the terminal throat).
    pub return_offset_s: Option<f64>,
    /// Rank of the line's trains where lines share track: a train of a higher rank keeps its
    /// time, and a train of a lower rank waits for it at a station, on a loop or another
    /// platform track, to let it pass. 0 for lines that never overtake (tram, metro).
    #[serde(default)]
    pub priority: u8,
    /// Set on the parts of a line whose trains reverse at stations between its terminals: each
    /// part is a line of its own from one reversal to the next, and its trains run straight on
    /// into the next part after reversing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chain: Option<Chain>,
    /// Set on a line made for a short turn of another line: its calls are that line's from the
    /// first terminal to the station where the short trips turn back. It has no service of its
    /// own; the other line's trips that turn short run on it, out and back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub short: Option<Short>,
    /// A line whose trains are of several types (a mixed fleet): each type with its own train
    /// figures and number of trains, the main type first. `train` is then the slowest of them, so
    /// every train keeps the timetable; after planning, each train runs with its own type's
    /// figures ([`crate::fleet::give_types`]). Trains go from one line to another only where both
    /// have the same train and the same fleet. Empty for a line of one type.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fleet: Vec<FleetPart>,
}

/// Shortest and longest headway of a service band the planner takes, s: from 30 s (no railway runs trains
/// closer) to a day (a train a day). The planner's search takes four times as long at twice the headway.
pub const BAND_HEADWAY_S: [f64; 2] = [30.0, 86_400.0];
/// The times of a service band lie within this of midnight at the start of the day, s (a week).
pub const BAND_TIME_S: f64 = 604_800.0;
/// Most departures of all the lines planned together, each direction counted.
pub const MAX_DEPARTURES: f64 = 200_000.0;

/// Purpose: whether the planner can work with the lines' service bands. A headway of 0 or below gave
/// trips without end, and a huge one a search grid of any size, so the run hung or used up the memory.
/// Inputs: the lines. Output: an error naming the line whose band is out of bounds ([`BAND_HEADWAY_S`],
/// [`BAND_TIME_S`]), or the number of departures when they are more than [`MAX_DEPARTURES`]. A band that
/// ends before it starts is no error: it has no departures.
pub fn check_bands(lines: &[LineSpec]) -> Result<(), Msg> {
    let [min, max] = BAND_HEADWAY_S;
    let mut departures = 0.0;
    for l in lines {
        for b in &l.bands {
            let time_ok = |t: f64| t.abs() <= BAND_TIME_S;
            if !(min..=max).contains(&b.headway_s) || !time_ok(b.from_s) || !time_ok(b.to_s) {
                return Err(msg!(
                    "rail.plan.band_out_of_bounds",
                    line = &l.id,
                    from = b.from_s.to_string(),
                    to = b.to_s.to_string(),
                    headway = b.headway_s.to_string(),
                    min = min.to_string(),
                    max = max.to_string()
                ));
            }
            departures += 2.0 * ((b.to_s - b.from_s) / b.headway_s).ceil().max(0.0);
        }
    }
    if departures > MAX_DEPARTURES {
        return Err(msg!(
            "rail.plan.too_many_departures",
            departures = departures.to_string(),
            max = MAX_DEPARTURES.to_string()
        ));
    }
    Ok(())
}

/// One train type of a line with a mixed fleet ([`LineSpec::fleet`]).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FleetPart {
    /// Catalogue id of the type.
    pub id: String,
    /// Units coupled per train.
    pub units: u32,
    /// The type's own train figures (all its units).
    pub train: TrainParams,
    /// Trains of this type; None for the main type, which runs the rest.
    #[serde(default)]
    pub trains: Option<u32>,
    /// The service line the fleet belongs to: two lines with the same types and numbers keep
    /// their own trains, so each gets its numbers.
    #[serde(default)]
    pub line: String,
}

/// A short turn of a line, set on the line made for it ([`LineSpec::short`]).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Short {
    /// The line whose trips turn short, as an index into the plan's lines.
    pub of: usize,
    /// Which of its trips do.
    pub trips: ShortTrips,
}

/// Which trips of a line make a short turn, as on street lines.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ShortTrips {
    /// Every 2nd, 3rd or 4th departure from the first terminal (counted from the first of the day).
    Every {
        /// 2, 3 or 4.
        every: u32,
    },
    /// This share of the departures (0 to 1), spread evenly over the day.
    Share {
        /// The share.
        share: f64,
    },
    /// In this window, extra trips leave half a headway after each departure, s after midnight.
    Window {
        /// Window start.
        from_s: f64,
        /// Window end.
        to_s: f64,
    },
}

impl ShortTrips {
    /// Purpose: whether the trips are usable: every 2nd to 4th, a share above 0 up to 1, or a
    /// window that is not empty.
    pub fn usable(&self) -> bool {
        match *self {
            ShortTrips::Every { every } => (2..=4).contains(&every),
            ShortTrips::Share { share } => share.is_finite() && share > 0.0 && share <= 1.0,
            ShortTrips::Window { from_s, to_s } => {
                from_s.is_finite() && to_s.is_finite() && to_s > from_s
            }
        }
    }

    /// Purpose: whether departure `i` (from 0) of the day turns short: every Nth, or a share
    /// spread evenly (departure i turns when the share's running count reaches a new whole
    /// number there). A window takes none of the line's own departures.
    pub fn takes(&self, i: usize) -> bool {
        match *self {
            ShortTrips::Every { every } => every > 0 && (i + 1).is_multiple_of(every as usize),
            ShortTrips::Share { share } => {
                ((i + 1) as f64 * share + 1e-9).floor() > (i as f64 * share + 1e-9).floor()
            }
            ShortTrips::Window { .. } => false,
        }
    }
}

/// Where a line part sits in a line whose trains reverse on the way: the parts are consecutive
/// lines of the plan, the first one first.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Chain {
    /// This part's place, 0 for the part from the first terminal.
    pub part: usize,
    /// How many parts the line has (≥ 2).
    pub parts: usize,
    /// Time standing at a reversal, s: the driver changes ends.
    pub reverse_s: f64,
}

/// Purpose: candidate platforms of a pick, in preference order.
/// Output: platform ids, or Err naming the unknown pick.
pub fn resolve(m: &Model, pick: &Pick) -> Result<Vec<PlatformId>, engine_msg::Msg> {
    match pick {
        Pick::Group(name) => {
            let key = normalise_name(name);
            let g = m
                .groups
                .iter()
                .find(|g| g.key == key || g.key == *name)
                .ok_or_else(|| engine_msg::msg!("rail.plan.unknown_station", station = name))?;
            Ok(g.stations
                .iter()
                .flat_map(|&s| m.stations[s as usize].platforms.iter().copied())
                .collect())
        }
        Pick::Station(id) => m
            .stations
            .iter()
            .find(|s| s.id == *id)
            .map(|s| s.platforms.clone())
            .ok_or_else(|| engine_msg::msg!("rail.plan.unknown_station_part", part = id)),
        Pick::Platforms(ids) => ids
            .iter()
            .map(|i| {
                m.platform(i)
                    .ok_or_else(|| engine_msg::msg!("rail.plan.unknown_platform", platform = i))
            })
            .collect(),
    }
}
