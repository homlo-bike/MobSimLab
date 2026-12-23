//! The repair step: when lines cannot all run, trips of better-served lines are left out and the
//! day placed again, to share the day fairly between the lines.

use std::collections::{BTreeMap, HashMap, HashSet};

use engine_msg::msg;

use super::{better_service, line_service, Issue, Planner, RunKind, Trip};
use crate::line::LineSpec;

/// Most plans the repair step tries (each is a whole day's placing). With 12 the Syria N1 railway
/// still ended in two days far apart after small edits (B092 retest); with 16 or more, in the same
/// two close ones.
const REPAIR_TRIES: usize = 16;

/// How far below the best day so far a round's best may fall before the repair step stops (a share
/// of how well the best day serves the lines). On the Syria N1 railway the rounds that led to a
/// better day fell at most 5 % below it.
const REPAIR_GIVE_UP: f64 = 0.1;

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

/// Purpose: share the day fairly between lines whose trips cannot all run (B092). A line served
/// less than fully has its trips left out because a line served better took their track, platform
/// or train first (Syria N1: 2 of 17 IC1b trips and 3 of 16 IC1c trips ran, 57 of 96 S1 trips).
/// Each round, for every such line, the trips of better-served lines of the same or a lower rank
/// that blocked it are left out, the earliest first, and the day placed again. The round goes on
/// from the day that serves the lines best (`line_service`), even when it serves them less well
/// than the day before, and the best day of all the rounds is kept; the trips left out say for
/// which line.
///
/// Trying only the least-served line and stopping at the first repair that did not help made the
/// day depend on which trips happened to be named as blockers: moving Mahjah 36 m on the Syria N1
/// railway shifted S1 by 20 s, one more S1 trip was named, and IC1a went from 3 to 7 trips and IC1c
/// from 10 to 6 (B092 retest, Dec 2026). Going on past a round that does not help lets both days
/// reach a similar share.
/// Inputs: the lines, all trips, the planner with nothing placed, the best plan so far and the
/// longest a train waits in a terminal. Output: the plan kept.
pub(super) fn repair<'a>(
    lines: &[LineSpec],
    trips: &[Trip],
    base: &Planner<'a>,
    pl: Planner<'a>,
    max_idle_s: f64,
) -> Planner<'a> {
    let by_name: HashMap<&str, usize> = trips
        .iter()
        .enumerate()
        .map(|(i, t)| (t.name.as_str(), i))
        .collect();
    // A short turn's line goes with the line whose trips turn short: neither is served at the cost
    // of the other.
    let group = |l: usize| lines[l].short.map_or(l, |x| x.of);
    // The day the round goes on from, and the best day so far, each with the trips left out and
    // the line each was left out for.
    let mut now = (pl, BTreeMap::<usize, usize>::new());
    let mut kept_service = line_service(lines, trips, &now.0);
    let mut kept = now.clone();
    let mut tries = 0;
    while tries < REPAIR_TRIES {
        let share = line_shares(lines, trips, &now.0);
        // Each line served less than fully, least served first, with the trips that blocked it.
        let mut order: Vec<usize> = (0..lines.len())
            .filter(|&l| lines[l].short.is_none() && share[l] < 1.0)
            .collect();
        order.sort_by(|&a, &b| share[a].total_cmp(&share[b]).then(a.cmp(&b)));
        let mut cands: Vec<(usize, Vec<usize>)> = Vec::new();
        for s in order {
            let drop = blockers(lines, trips, &by_name, &now.0, &share, s, &group);
            if !drop.is_empty() && !cands.iter().any(|c| c.1 == drop) {
                cands.push((s, drop));
            }
        }
        let mut best: Option<Tried<'a>> = None;
        for (s, drop) in cands.into_iter().take(REPAIR_TRIES - tries) {
            tries += 1;
            let mut more = now.1.clone();
            more.extend(drop.iter().map(|&i| (i, s)));
            let gone: HashSet<usize> = more.keys().copied().collect();
            let mut alt = base.clone();
            alt.construct(without_trips(trips, &gone, max_idle_s, lines), false);
            let got = line_service(lines, trips, &alt);
            if best.as_ref().is_none_or(|b| better_service(&got, &b.2)) {
                best = Some((alt, more, got));
            }
        }
        let Some((alt, more, got)) = best else {
            break;
        };
        // A walk that has fallen far below the best day does not come back to it: on the Damascus
        // example every round served the lines a sixth less well than the day before the repair,
        // and the 7 more plans doubled the time to publish without one trip more.
        let total = |x: &[(u8, f64)]| x.iter().map(|y| y.1).sum::<f64>();
        if total(&got) < (1.0 - REPAIR_GIVE_UP) * total(&kept_service) {
            break;
        }
        if better_service(&got, &kept_service) {
            kept = (alt.clone(), more.clone());
            kept_service = got;
        }
        now = (alt, more);
    }
    let (mut pl, left_out) = kept;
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

/// A day placed again by the repair step: the plan, the trips left out with the line each was left
/// out for, and how well it serves the lines (`line_service`).
type Tried<'a> = (Planner<'a>, BTreeMap<usize, usize>, Vec<(u8, f64)>);

/// How much better a line must be served than the line served least for its trips to be left out
/// for it (a share of the trips).
const REPAIR_MIN_GAP: f64 = 0.1;

/// Purpose: the trips that kept line `s` from running: trips of better-served lines of the same or a
/// lower rank that blocked its trips, the earliest first, at most `REPAIR_DROP`.
fn blockers(
    lines: &[LineSpec],
    trips: &[Trip],
    by_name: &HashMap<&str, usize>,
    pl: &Planner,
    share: &[f64],
    s: usize,
    group: &dyn Fn(usize) -> usize,
) -> Vec<usize> {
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
        let (Some(&ti), Some(&bi)) = (by_name.get(trip_of_run(trip)), by_name.get(trip_of_run(b)))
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
    // A few at a time, the earliest first: leaving out every blocker at once left the line
    // served best with almost nothing (Damascus test: T1 from 130 trips to 28).
    drop.sort_by(|&a, &b| trips[a].dep.total_cmp(&trips[b].dep).then(a.cmp(&b)));
    drop.truncate(REPAIR_DROP);
    drop
}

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
