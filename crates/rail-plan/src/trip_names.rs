//! Trips named as people name them: by line and departure time ("T1 06:12"), not by the planner's
//! trip ids ("line2-1-003"), in the messages of the timetable and the capacity test.

use std::collections::{BTreeMap, HashMap};

use engine_msg::{msg, Msg};

use crate::plan::Plan;

/// The readable names of a plan's trips and runs.
pub struct TripNames {
    /// By whole trip id (a trip that reverses on the way is one trip): its name.
    trips: HashMap<String, Msg>,
    /// Line ids and their public names, longest id first (so `line10` wins over `line1`).
    lines: Vec<(String, String)>,
}

/// What the planner gives as the run in the way while a pull-out is still being placed (it has no
/// name yet).
pub(crate) const PULL_OUT_UNDER_WAY: &str = "a train being brought out of stabling";

/// Purpose: the trip a part of a trip that reverses on the way belongs to (`<trip>~<n>`).
pub(crate) fn trip_of_part(name: &str) -> &str {
    match name.rsplit_once('~') {
        Some((trip, n)) if !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) => trip,
        _ => name,
    }
}

/// Purpose: a time of day as `HH:MM` (rounded to the minute; past midnight as 24:10…).
pub(crate) fn clock(s: f64) -> String {
    let m = (s / 60.0).round() as i64;
    format!("{:02}:{:02}", m / 60, m % 60)
}

impl TripNames {
    /// Purpose: the names of a plan's trips.
    /// Inputs: the plan, and per planned line (the index its trips carry) the line's id and public
    /// name. Output: a trip is named by its line and clock-face departure; where two trips of a
    /// line leave in the same minute, also by the station each leaves from.
    pub fn new(plan: &Plan, lines: &[(String, String)]) -> Self {
        // A trip that reverses on the way is named by its first part.
        let mut whole: BTreeMap<&str, (&str, f64, &str)> = BTreeMap::new();
        for (name, s) in &plan.trip_starts {
            let Some((_, line)) = lines.get(s.line) else {
                continue;
            };
            let e = whole
                .entry(trip_of_part(name))
                .or_insert((line, s.depart_s, &s.from));
            if s.depart_s < e.1 {
                *e = (line, s.depart_s, &s.from);
            }
        }
        let mut same_minute: HashMap<(&str, String), usize> = HashMap::new();
        for (line, dep, _) in whole.values() {
            *same_minute.entry((line, clock(*dep))).or_default() += 1;
        }
        let trips = whole
            .iter()
            .map(|(id, (line, dep, from))| {
                let time = clock(*dep);
                let name = if same_minute[&(*line, time.clone())] > 1 && !from.is_empty() {
                    msg!(
                        "rail.plan.trip_name_from",
                        line = *line,
                        time = time,
                        from = *from
                    )
                } else {
                    msg!("rail.plan.trip_name", line = *line, time = time)
                };
                (id.to_string(), name)
            })
            .collect();
        let mut lines = lines.to_vec();
        lines.sort_by_key(|(id, _)| std::cmp::Reverse(id.len()));
        Self { trips, lines }
    }

    /// Purpose: a trip or run of the plan by name.
    /// Inputs: a trip id, a part of a trip, or a run (a pull-out `-po`, a pull-in `-pi`, an empty
    /// run of a line `<line>-stage-<n>` or `<line>-night-<n>`, a run taken back `(cancelled)`).
    /// Output: its readable name; the id itself for anything else.
    pub fn name(&self, run: &str) -> Msg {
        let run = run.trim_end_matches(" (cancelled)");
        if run == PULL_OUT_UNDER_WAY {
            return msg!("rail.plan.run_from_stabling");
        }
        if let Some(trip) = run.strip_suffix("-po") {
            return msg!("rail.plan.run_to_trip", trip = self.name(trip));
        }
        if let Some(trip) = run.strip_suffix("-pi") {
            return msg!("rail.plan.run_after_trip", trip = self.name(trip));
        }
        if let Some(m) = self.trips.get(trip_of_part(run)) {
            return m.clone();
        }
        for (id, line) in &self.lines {
            let empty = run
                .strip_prefix(id.as_str())
                .and_then(|r| {
                    r.strip_prefix("-stage-")
                        .or_else(|| r.strip_prefix("-night-"))
                })
                .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
            if empty {
                return msg!("rail.plan.empty_run_of_line", line = line);
            }
        }
        msg!("rail.plan.detail", detail = run)
    }

    /// Purpose: [`Self::name`] in English.
    pub fn english(&self, run: &str) -> String {
        self.name(run).english()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plan::TripStart;

    fn plan(starts: &[(&str, usize, f64, &str)]) -> Plan {
        Plan {
            runs: vec![],
            issues: vec![],
            vehicles: 0,
            stabling_start: Default::default(),
            stabling_end: Default::default(),
            trip_starts: starts
                .iter()
                .map(|&(n, line, depart_s, from)| {
                    let s = TripStart {
                        line,
                        depart_s,
                        from: from.into(),
                    };
                    (n.to_string(), s)
                })
                .collect(),
        }
    }

    fn lines() -> Vec<(String, String)> {
        vec![
            ("line1".into(), "T1".into()),
            ("line10".into(), "M2".into()),
        ]
    }

    #[test]
    fn names_trips_by_line_and_departure() {
        let p = plan(&[
            ("line1-0-000", 0, 6.0 * 3600.0 + 12.0 * 60.0, "Mezzeh"),
            ("line1-1-000", 0, 6.0 * 3600.0 + 20.0 * 60.0, "Bab Touma"),
            ("line10-0-003", 1, 25.0 * 3600.0 + 5.0 * 60.0, "Qaboun"),
        ]);
        let n = TripNames::new(&p, &lines());
        assert_eq!(n.english("line1-0-000"), "T1 06:12");
        assert_eq!(n.english("line10-0-003"), "M2 25:05");
        assert_eq!(
            n.name("line1-1-000"),
            msg!("rail.plan.trip_name", line = "T1", time = "06:20")
        );
    }

    #[test]
    fn trips_leaving_in_the_same_minute_also_say_where_from() {
        let p = plan(&[
            ("line1-0-000", 0, 6.0 * 3600.0, "Mezzeh"),
            ("line1-1-000", 0, 6.0 * 3600.0 + 10.0, "Bab Touma"),
            ("line10-0-000", 1, 6.0 * 3600.0, "Qaboun"),
        ]);
        let n = TripNames::new(&p, &lines());
        assert_eq!(n.english("line1-0-000"), "T1 06:00 from Mezzeh");
        assert_eq!(n.english("line1-1-000"), "T1 06:00 from Bab Touma");
        assert_eq!(n.english("line10-0-000"), "M2 06:00");
    }

    #[test]
    fn names_parts_pull_outs_and_empty_runs() {
        let p = plan(&[
            ("line1-0-004~1", 0, 7.0 * 3600.0, "Mezzeh"),
            ("line1-0-004~2", 0, 7.0 * 3600.0 + 900.0, "Hijaz"),
        ]);
        let n = TripNames::new(&p, &lines());
        assert_eq!(n.english("line1-0-004~2"), "T1 07:00");
        assert_eq!(n.english("line1-0-004~1-po"), "the empty run to T1 07:00");
        assert_eq!(
            n.english("line1-0-004~2-pi"),
            "the empty run after T1 07:00"
        );
        assert_eq!(n.english("line1-0-004~1 (cancelled)"), "T1 07:00");
        assert_eq!(n.english("line10-stage-12"), "an empty run of M2");
        assert_eq!(n.english("line1-night-3"), "an empty run of T1");
        assert_eq!(n.english("reservation"), "reservation");
        assert_eq!(n.english(PULL_OUT_UNDER_WAY), PULL_OUT_UNDER_WAY);
        assert_eq!(
            n.name(PULL_OUT_UNDER_WAY).key,
            "rail.plan.run_from_stabling"
        );
    }
}
