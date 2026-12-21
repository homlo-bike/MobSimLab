//! The repair step: when lines cannot all run, trips of better-served lines are left out and the
//! day placed again, to share the day fairly between the lines.

use std::collections::{BTreeMap, HashMap, HashSet};

use engine_msg::msg;

use super::{better_service, line_service, Issue, Planner, RunKind, Trip};
use crate::line::LineSpec;

/// Most plans the repair step tries (each is a whole day's placing).
const REPAIR_TRIES: usize = 3;

/// Most blocking trips the repair step leaves out at a time.
const REPAIR_DROP: usize = 12;

/// Purpose: the trip a run belongs to, by name (a pull-out `-po`, a pull-in `-pi`, a run taken
/// back `(cancelled)`).
fn trip_of_run(name: &str) -> &str {
    let mut n = name.trim_end_matches(" (cancelled)");
    loop {
        match n.strip_suffix("-po").or_else(|| n.strip_suffix("-pi")) {
            Some(x) => n = x,
            None => return n,
        }
    }
}

/// Purpose: share the day fairly between lines whose trips cannot all run (B092). The line served
/// least often has its trips left out because a line served better took their track, platform or
/// train first (Syria N1: 2 of 17 IC1b trips and 3 of 16 IC1c trips ran, 57 of 96 S1 trips). The
/// trips of better-served lines of the same or a lower rank that blocked it are left out, the
/// earliest first, and the day placed again; the new plan is kept only when it serves the lines
/// better (`line_service`), and the trips left out say for which line.
/// Inputs: the lines, all trips, the planner with nothing placed, the best plan so far and the
/// longest a train waits in a terminal. Output: the plan kept.
pub(super) fn repair<'a>(
    lines: &[LineSpec],
    trips: &[Trip],
    base: &Planner<'a>,
    mut pl: Planner<'a>,
    max_idle_s: f64,
) -> Planner<'a> {
    let by_name: HashMap<&str, usize> = trips
        .iter()
        .enumerate()
        .map(|(i, t)| (t.name.as_str(), i))
        .collect();
    // Trips left out, with the line each was left out for.
    let mut left_out: BTreeMap<usize, usize> = BTreeMap::new();
    // Lines a repair did not serve better are not tried again. A short turn's line goes with the
    // line whose trips turn short: neither is served at the cost of the other.
    let mut done: Vec<bool> = lines.iter().map(|l| l.short.is_some()).collect();
    let group = |l: usize| lines[l].short.map_or(l, |x| x.of);
    let mut tries = 0;
    while tries < REPAIR_TRIES {
        let share = line_shares(lines, trips, &pl);
        let Some(s) = (0..lines.len())
            .filter(|&l| !done[l] && share[l] < 1.0)
            .min_by(|&a, &b| share[a].total_cmp(&share[b]).then(a.cmp(&b)))
        else {
            break;
        };
        let mut drop: Vec<usize> = Vec::new();
        for x in &pl.issues {
            let Issue::Unplaced {
                trip,
                blocked_by: Some(b),
                ..
            } = x
            else {
                continue;
            };
            let (Some(&ti), Some(&bi)) =
                (by_name.get(trip_of_run(trip)), by_name.get(trip_of_run(b)))
            else {
                continue;
            };
            let bl = trips[bi].line;
            if trips[ti].line == s
                && group(bl) != s
                && lines[bl].priority <= lines[s].priority
                && lines[bl].chain.is_none()
                && share[bl] > share[s] + REPAIR_MIN_GAP
                && !drop.contains(&bi)
            {
                drop.push(bi);
            }
        }
        if drop.is_empty() {
            done[s] = true;
            continue;
        }
        // A few at a time, the earliest first: leaving out every blocker at once left the line
        // served best with almost nothing (Damascus test: T1 from 130 trips to 28).
        drop.sort_by(|&a, &b| trips[a].dep.total_cmp(&trips[b].dep).then(a.cmp(&b)));
        drop.truncate(REPAIR_DROP);
        tries += 1;
        let mut more = left_out.clone();
        more.extend(drop.iter().map(|&i| (i, s)));
        let gone: HashSet<usize> = more.keys().copied().collect();
        let mut alt = base.clone();
        alt.construct(without_trips(trips, &gone, max_idle_s, lines), false);
        if better_service(
            &line_service(lines, trips, &alt),
            &line_service(lines, trips, &pl),
        ) {
            pl = alt;
            left_out = more;
        } else {
            done[s] = true;
        }
    }
    for (&i, &s) in &left_out {
        pl.issues.push(Issue::Unplaced {
            trip: trips[i].name.clone(),
            reason: msg!("rail.plan.left_out_for_line", line = &lines[s].name),
            blocked_by: None,
            section: None,
        });
    }
    pl
}

/// How much better a line must be served than the line served least for its trips to be left out
/// for it (a share of the trips).
const REPAIR_MIN_GAP: f64 = 0.1;

/// Purpose: the share of each line's trips that a plan runs (1 for a line with no trips).
fn line_shares(lines: &[LineSpec], trips: &[Trip], pl: &Planner) -> Vec<f64> {
    let mut wanted = vec![0usize; lines.len()];
    for t in trips {
        wanted[t.line] += 1;
    }
    let mut got = vec![0usize; lines.len()];
    for r in &pl.runs {
        if r.kind == RunKind::Service && !r.calls.is_empty() {
            got[r.line] += 1;
        }
    }
    (0..lines.len())
        .map(|l| {
            if wanted[l] == 0 {
                1.0
            } else {
                got[l] as f64 / wanted[l] as f64
            }
        })
        .collect()
}

/// Purpose: the trips without those in `drop`, the trips of each line left linked again at its
/// terminals (the latest arrival within `max_idle_s` before each departure, after the turnback).
fn without_trips(
    trips: &[Trip],
    drop: &HashSet<usize>,
    max_idle_s: f64,
    lines: &[LineSpec],
) -> Vec<Trip> {
    let mut new_ix = vec![usize::MAX; trips.len()];
    let mut out: Vec<Trip> = Vec::new();
    for (i, t) in trips.iter().enumerate() {
        if !drop.contains(&i) {
            new_ix[i] = out.len();
            out.push(t.clone());
        }
    }
    let map = |x: Option<usize>| x.and_then(|j| (new_ix[j] != usize::MAX).then_some(new_ix[j]));
    for t in out.iter_mut() {
        t.pred = map(t.pred);
        t.succ = map(t.succ);
    }
    let touched: HashSet<usize> = drop.iter().map(|&i| trips[i].line).collect();
    for l in touched {
        let tb = lines[l].turnback_s;
        for term_dir in 0..2u8 {
            let mut arr: Vec<usize> = (0..out.len())
                .filter(|&i| out[i].line == l && out[i].dir == term_dir && out[i].succ.is_none())
                .collect();
            arr.sort_by(|&a, &b| out[a].arr.total_cmp(&out[b].arr));
            let dep: Vec<usize> = (0..out.len())
                .filter(|&i| out[i].line == l && out[i].dir != term_dir && out[i].pred.is_none())
                .collect();
            for d in dep {
                let td = out[d].dep;
                let pick = arr
                    .iter()
                    .copied()
                    .filter(|&a| {
                        out[a].succ.is_none()
                            && out[a].arr + tb <= td + 1e-6
                            && td - out[a].arr <= max_idle_s
                    })
                    .max_by(|&a, &b| out[a].arr.total_cmp(&out[b].arr));
                if let Some(a) = pick {
                    out[a].succ = Some(d);
                    out[d].pred = Some(a);
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_run_name_gives_its_trip() {
        assert_eq!(trip_of_run("M1-0-003"), "M1-0-003");
        assert_eq!(trip_of_run("M1-0-003-po"), "M1-0-003");
        assert_eq!(trip_of_run("M1-1-007-pi"), "M1-1-007");
        assert_eq!(trip_of_run("M1-1-007-pi (cancelled)"), "M1-1-007");
        assert_eq!(trip_of_run("M1-0-003-po-pi"), "M1-0-003");
        // Only endings count; a run cancelled twice is still its trip.
        assert_eq!(trip_of_run("po-M1"), "po-M1");
        assert_eq!(trip_of_run("X (cancelled) (cancelled)"), "X");
    }
}
