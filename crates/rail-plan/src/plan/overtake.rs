//! Overtaking and waiting: a train waits at a station, or is held back, to let a faster or
//! higher-ranked one pass, with the changes undone when that does not help.

use std::collections::HashMap;

use rail_model::{Dir, TdsId};

use super::{set_call_times, PlannedRun, Planner, RunKind, Trip, Vehicle, OTHER_TRACK_TOLERANCE_M};
use crate::blocking::{Blocking, RunTiming, TrainRun};
use crate::path::{departure_routes, FoundPath, Place};

/// A run with a wait at a station: the run, its timing, the wait (s) and the dwells.
type Waited = (TrainRun, RunTiming, f64, Vec<Option<f64>>);

/// A change made to let a train pass, with what was there before.
enum Undo {
    /// A run that now waits at a station: run index, run and train as they were.
    Run(usize, Box<PlannedRun>, Vehicle),
    /// The way out reserved for a standing train, given up: the reservations.
    Reserved(Vec<(TdsId, (usize, f64, f64))>),
}

/// Purpose: whether two runs block a section at the same time, with the buffer between them.
/// Inputs: the blocks of both runs and the buffer, s. Output: true when they do.
fn blocks_meet(a: &[Blocking], b: &[Blocking], buf: f64) -> bool {
    let mut by: HashMap<TdsId, Vec<(f64, f64)>> = HashMap::new();
    for x in b {
        by.entry(x.tds).or_default().push((x.start_s, x.end_s));
    }
    a.iter().any(|x| {
        by.get(&x.tds).is_some_and(|v| {
            v.iter()
                .any(|&(s, e)| x.start_s < e + buf - 1e-6 && s < x.end_s + buf - 1e-6)
        })
    })
}

impl<'a> Planner<'a> {
    /// Purpose: let a trip keep its time where a train of another rank is in its way: lower-ranked
    /// trains in its way wait at a station for it to pass, or, when a higher-ranked train is in its
    /// way, it waits at a station for that one, whichever applies, within
    /// [`crate::plan::PlanParams::max_overtake_wait_s`].
    /// Inputs: the trip, its usual path and dwells, where and which way it starts, its earliest
    /// departure, train, previous run, how long it holds its last platform, and how much later it
    /// could leave without this (None: not at all). Output: the departure, path, run, timing, the
    /// previous run's timing and, when the trip itself waits, its dwells; None when neither helps.
    /// Effect: the runs that wait for it are changed.
    #[allow(clippy::too_many_arguments, clippy::type_complexity)]
    pub(super) fn overtake(
        &mut self,
        trip: &Trip,
        path: &FoundPath,
        dwells: &[Option<f64>],
        origin: Place,
        depart_dir: Dir,
        earliest: f64,
        vehicle: usize,
        prev: Option<usize>,
        hold_until: f64,
        shift: Option<f64>,
    ) -> Option<(
        f64,
        FoundPath,
        TrainRun,
        RunTiming,
        Option<RunTiming>,
        Option<Vec<Option<f64>>>,
    )> {
        let rank = self.lines[trip.line].priority;
        if self.lines.iter().all(|l| l.priority == rank) {
            return None;
        }
        let idx = self.runs.len();
        let occupy = |t: f64| Some(hold_until + (t - trip.dep).max(0.0));
        let (base, _) = self
            .build_run(
                trip.line,
                &trip.name,
                &path.routes,
                &path.places,
                dwells,
                0.0,
            )
            .ok()?;
        let mk = |t: f64| TrainRun {
            depart_s: t,
            occupy_until_s: occupy(t),
            ..base.clone()
        };
        let blocker = |pl: &Planner, run: &TrainRun| -> Option<usize> {
            let timing = pl.timing(run, idx).ok()?;
            pl.overlaps(&timing.blocking, vehicle, None)
                .2
                .map(|(r, _)| r)
        };
        let limit = shift.unwrap_or(self.p.max_shift_s + 1.0);
        // A lower-ranked train may wait longer than a departure may move, for the higher-ranked.
        let wait_limit = shift.unwrap_or(self.p.max_overtake_wait_s + 1.0);
        let mut t = earliest;
        for _ in 0..60 {
            if t - earliest >= limit - 0.5 {
                break;
            }
            let Ok(timing) = self.timing(&mk(t), idx) else {
                return None;
            };
            let (later, _, who) = self.overlaps(&timing.blocking, vehicle, None);
            let Some((first, _)) = who else {
                if let Ok((tm, t2, prev_t)) =
                    self.search_time(&mk, t, true, 0.0, vehicle, prev, idx)
                {
                    return Some((t2, path.clone(), mk(t2), tm, prev_t, None));
                }
                return None;
            };
            let other =
                (first < self.runs.len()).then(|| self.lines[self.runs[first].line].priority);
            if other.is_some_and(|o| o < rank) {
                // The trains in the way wait for this one, one after the other.
                let mut undo: Vec<Undo> = Vec::new();
                let mut who = Some(first);
                for _ in 0..6 {
                    let Some(r) = who.filter(|&r| r < self.runs.len()) else {
                        break;
                    };
                    if self.lines[self.runs[r].line].priority >= rank {
                        break;
                    }
                    let Ok(timing) = self.timing(&mk(t), idx) else {
                        break;
                    };
                    // The run itself is in the way, or the way out reserved for its train standing
                    // in a terminal platform: that train then leaves after this one has passed.
                    let buf = self.p.min_buffer_s;
                    let moved = if blocks_meet(&timing.blocking, &self.runs[r].blocking, buf) {
                        self.hold_back(r, rank, &timing.blocking, t <= earliest + 0.5, &mut undo)
                    } else {
                        self.give_up_way_out(self.runs[r].vehicle, &mut undo)
                    };
                    if !moved {
                        break;
                    }
                    who = blocker(self, &mk(t));
                    if who.is_none() {
                        if let Ok((tm, t2, prev_t)) =
                            self.search_time(&mk, t, true, 0.0, vehicle, prev, idx)
                        {
                            return Some((t2, path.clone(), mk(t2), tm, prev_t, None));
                        }
                        break;
                    }
                }
                self.undo(undo);
            } else if other.is_some_and(|o| o > rank) {
                // This train waits for the higher-ranked one, if that is sooner than leaving later.
                let most = wait_limit - (t - earliest);
                let mut found: Option<(f64, FoundPath, Vec<Option<f64>>)> = None;
                for (k, wp) in
                    self.wait_paths(trip.line, trip.dir, origin, depart_dir, path, dwells)
                {
                    let most = found.as_ref().map_or(most, |f| f.0);
                    let ok = |pl: &Planner, tm: &RunTiming| {
                        pl.overlaps(&tm.blocking, vehicle, None).2.is_none()
                    };
                    if let Some((_, _, w, dw)) = self.try_waits(
                        trip.line,
                        &trip.name,
                        k,
                        &wp,
                        dwells,
                        t,
                        occupy(t),
                        idx,
                        most,
                        &ok,
                    ) {
                        found = Some((w, wp, dw));
                    }
                }
                // Or it waits at several stations, for one higher-ranked train after another
                // (where a trip is overtaken by more than one).
                // Tried at its own departure only: each later departure would search the same loops
                // again, and leaving later is tried below anyway.
                let several = if found.is_none() && t <= earliest + 0.5 {
                    let alts = |k: usize, p: &FoundPath| {
                        self.wait_paths(trip.line, trip.dir, origin, depart_dir, p, dwells)
                            .into_iter()
                            .filter(|(at, _)| *at == k)
                            .map(|(_, a)| a)
                            .collect()
                    };
                    let clear =
                        |pl: &Planner, b: &[Blocking]| pl.overlaps(b, vehicle, None).2.is_none();
                    self.wait_as_needed(
                        trip.line,
                        &trip.name,
                        path,
                        dwells,
                        t,
                        occupy(t),
                        idx,
                        self.p.max_overtake_wait_s,
                        &alts,
                        &clear,
                    )
                } else {
                    None
                };
                if let Some((_, _, wp, dw)) = several {
                    let total: f64 = dw
                        .iter()
                        .zip(dwells)
                        .map(|(a, b)| a.unwrap_or(0.0) - b.unwrap_or(0.0))
                        .sum();
                    found = Some((total, wp, dw));
                }
                // Or it leaves later, after the higher-ranked train.
                let late_most = self.p.max_overtake_wait_s.min(most - 1.0).max(0.0);
                let late = self
                    .search_time(&mk, t, true, late_most, vehicle, prev, idx)
                    .ok()
                    .filter(|x| found.as_ref().is_none_or(|f| x.1 - t < f.0));
                if let Some((tm, t2, prev_t)) = late {
                    return Some((t2, path.clone(), mk(t2), tm, prev_t, None));
                }
                if let Some((_, wp, dw)) = found {
                    if let Ok((b2, _)) =
                        self.build_run(trip.line, &trip.name, &wp.routes, &wp.places, &dw, 0.0)
                    {
                        let mk2 = |t: f64| TrainRun {
                            depart_s: t,
                            occupy_until_s: occupy(t),
                            ..b2.clone()
                        };
                        if let Ok((tm, t2, prev_t)) =
                            self.search_time(&mk2, t, true, 0.0, vehicle, prev, idx)
                        {
                            return Some((t2, wp, mk2(t2), tm, prev_t, Some(dw)));
                        }
                    }
                }
            }
            t += later.max(1.0);
        }
        None
    }

    /// Purpose: the paths on which a train can wait at a station for another to pass: at each stop,
    /// its own path, and the path with another platform there (a loop, or the far side of an
    /// island), unless that leads onto the other direction's track.
    /// Inputs: the line, direction, where and which way it starts, its path and dwells.
    /// Output: (index of the stop among the path's places, path) pairs.
    fn wait_paths(
        &self,
        line: usize,
        dir: u8,
        origin: Place,
        depart_dir: Dir,
        path: &FoundPath,
        dwells: &[Option<f64>],
    ) -> Vec<(usize, FoundPath)> {
        let usual = self.against_between(line, dir, origin, path);
        let mut out = Vec::new();
        for k in 0..path.places.len().saturating_sub(1) {
            if dwells.get(k).copied().flatten().is_none() {
                continue;
            }
            out.push((k, path.clone()));
            if let Some(alt) = self.trip_path(line, dir, origin, depart_dir, &[path.places[k]]) {
                if alt.places.len() == path.places.len()
                    && alt.routes != path.routes
                    && self.against_between(line, dir, origin, &alt)
                        <= usual + OTHER_TRACK_TOLERANCE_M
                {
                    out.push((k, alt));
                }
            }
        }
        out
    }

    /// Purpose: the shortest wait at one stop of a path that makes a run acceptable.
    /// Inputs: the line, run name, stop index, path, dwells, departure, how long it holds its last
    /// platform (moved on by the wait), index of the run, the longest wait to try and the test.
    /// Output: the run, its timing, the wait and the dwells, or None.
    #[allow(clippy::too_many_arguments)]
    fn try_waits(
        &self,
        line: usize,
        name: &str,
        k: usize,
        path: &FoundPath,
        dwells: &[Option<f64>],
        depart_s: f64,
        occupy_until_s: Option<f64>,
        index: usize,
        most_s: f64,
        ok: &dyn Fn(&Planner, &RunTiming) -> bool,
    ) -> Option<Waited> {
        let step = 30.0;
        let mut w = step;
        while w <= self.p.max_overtake_wait_s.min(most_s - 1.0) + 1e-6 {
            let mut dw = dwells.to_vec();
            dw[k] = dw[k].map(|d| d + w);
            let (mut run, _) = self
                .build_run(line, name, &path.routes, &path.places, &dw, depart_s)
                .ok()?;
            run.occupy_until_s = occupy_until_s.map(|o| o + w);
            let timing = self.timing(&run, index).ok()?;
            if ok(self, &timing) {
                return Some((run, timing, w, dw));
            }
            w += step;
        }
        None
    }

    /// Purpose: a run that waits at as many of its stops as needed, each time for as short as it
    /// can, so that it keeps clear of the trains in its way, the way a dispatcher holds a slow train
    /// in one loop after another for each faster train to pass. Each round finds the run's first
    /// conflict and the shortest wait (or another platform, such as a loop) at the last stop or
    /// two before it that moves the first conflict later or removes it; it is kept only once it is
    /// clear in full. Inputs: the line, run name, path, dwells, departure, how long it holds its last
    /// platform, index of the run, the longest single wait, the other platforms to try at a stop,
    /// and the test of a run's blocks. Output: the run, its timing, its path and its dwells, or None
    /// when it does not change or cannot get clear.
    #[allow(clippy::too_many_arguments)]
    fn wait_as_needed(
        &self,
        line: usize,
        name: &str,
        path: &FoundPath,
        dwells: &[Option<f64>],
        depart_s: f64,
        occupy_until_s: Option<f64>,
        index: usize,
        max_wait_s: f64,
        alternatives: &dyn Fn(usize, &FoundPath) -> Vec<FoundPath>,
        clear: &dyn Fn(&Planner, &[Blocking]) -> bool,
    ) -> Option<(TrainRun, RunTiming, FoundPath, Vec<Option<f64>>)> {
        const ROUNDS: usize = 8;
        if std::env::var("NOMULTI").is_ok() {
            return None;
        }
        let step = 30.0;
        let build = |path: &FoundPath, dw: &[Option<f64>]| {
            let waited: f64 = dw
                .iter()
                .zip(dwells)
                .map(|(a, b)| a.unwrap_or(0.0) - b.unwrap_or(0.0))
                .sum();
            let (mut run, _) = self
                .build_run(line, name, &path.routes, &path.places, dw, depart_s)
                .ok()?;
            run.occupy_until_s = occupy_until_s.map(|o| o + waited);
            let timing = self.timing(&run, index).ok()?;
            Some((run, timing))
        };
        // When the run's first block in conflict starts, s; None when it is clear.
        let first_conflict = |tm: &RunTiming| -> Option<f64> {
            if clear(self, &tm.blocking) {
                return None;
            }
            tm.blocking
                .iter()
                .filter(|b| !clear(self, std::slice::from_ref(*b)))
                .map(|b| b.start_s)
                .min_by(f64::total_cmp)
        };
        // Whether a block that starts by `until` is in conflict.
        let conflict_by = |tm: &RunTiming, until: f64| {
            tm.blocking
                .iter()
                .any(|b| b.start_s <= until && !clear(self, std::slice::from_ref(b)))
        };
        // The stops of the path: index among its places, in order.
        let stops: Vec<usize> = (0..path.places.len().saturating_sub(1))
            .filter(|&k| dwells.get(k).copied().flatten().is_some())
            .collect();
        let mut path = path.clone();
        let mut dw = dwells.to_vec();
        let mut changed = false;
        for _ in 0..ROUNDS {
            let (run, tm) = build(&path, &dw)?;
            let Some(fc) = first_conflict(&tm) else {
                return changed.then_some((run, tm, path, dw));
            };
            // The last two stops the train reaches before its first conflict.
            let reached: Vec<(usize, usize)> = stops
                .iter()
                .enumerate()
                .filter(|(si, _)| {
                    tm.profile
                        .stops
                        .get(*si)
                        .is_some_and(|&(a, _)| depart_s + a < fc)
                })
                .map(|(si, &k)| (si, k))
                .collect();
            let mut found: Option<(f64, FoundPath, Vec<Option<f64>>)> = None;
            for &(_, k) in reached.iter().rev().take(2) {
                let mut ways = vec![path.clone()];
                ways.extend(alternatives(k, &path).into_iter().filter(|a| {
                    a.places.len() == path.places.len()
                        && a.places[..k] == path.places[..k]
                        && a.routes != path.routes
                }));
                for (wi, way) in ways.iter().enumerate() {
                    let most = found.as_ref().map_or(max_wait_s, |f| f.0 - step);
                    // On its own platform it has to wait; another platform may do without.
                    let mut w = if wi == 0 { step } else { 0.0 };
                    while w <= most + 1e-6 {
                        let mut d2 = dw.clone();
                        d2[k] = d2[k].map(|d| d + w);
                        let Some((_, t2)) = build(way, &d2) else {
                            break;
                        };
                        if std::env::var("DBG").is_ok()
                            && name == "r1-1-000"
                            && w + step > most + 1e-6
                        {
                            for b in t2
                                .blocking
                                .iter()
                                .filter(|b| !clear(self, std::slice::from_ref(*b)))
                                .take(2)
                            {
                                eprintln!(
                                    "    k={} way {:?} w={} blk tds={} route={} ov={} {:.0}-{:.0}",
                                    k,
                                    way.places.iter().map(|x| x.id(self.m)).collect::<Vec<_>>(),
                                    w,
                                    self.m.tds[b.tds as usize].id,
                                    self.m.routes[b.route as usize].id,
                                    b.overlap,
                                    b.start_s,
                                    b.end_s
                                );
                            }
                            eprintln!(
                                "    stops {:?}",
                                t2.profile
                                    .stops
                                    .iter()
                                    .map(|x| ((depart_s + x.0) as i64, (depart_s + x.1) as i64))
                                    .collect::<Vec<_>>()
                            );
                        }
                        if !conflict_by(&t2, fc + 0.5) {
                            found = Some((w, way.clone(), d2));
                            break;
                        }
                        w += step;
                    }
                }
            }
            let (_, way, d2) = found?;
            path = way;
            dw = d2;
            changed = true;
        }
        None
    }

    /// Purpose: have a placed run of a lower rank wait at one of its stations so that a train of
    /// the given rank can pass. Only the last run of its train is changed, before its next trip is
    /// placed. Inputs: the run, the rank, the passing train's blocks, whether it may wait at several
    /// stations, and the list of changes.
    /// Output: whether it now waits clear of the passing train. Effect: the run, its train and the
    /// list of changes (for [`Planner::undo`]).
    fn hold_back(
        &mut self,
        r: usize,
        rank: u8,
        passing: &[Blocking],
        several: bool,
        undo: &mut Vec<Undo>,
    ) -> bool {
        let Some(pr) = self.runs.get(r).cloned() else {
            return false;
        };
        if pr.kind != RunKind::Service || self.lines[pr.line].priority >= rank {
            return false;
        }
        let v = pr.vehicle;
        if self.vehicles.get(v).map(|x| x.last_run) != Some(r) || pr.calls.len() < 3 {
            return false;
        }
        let Some(first_route) = pr.run.routes.first() else {
            return false;
        };
        let origin = pr.calls[0].place;
        let Some(depart_dir) = [Dir::Up, Dir::Down]
            .into_iter()
            .find(|&d| departure_routes(self.m, origin, d).contains(first_route))
        else {
            return false;
        };
        let n = pr.calls.len();
        let dwells: Vec<Option<f64>> = pr.calls[1..]
            .iter()
            .enumerate()
            .map(
                |(i, c)| match (c.stop && i + 2 < n, c.arrive_s, c.depart_s) {
                    (true, Some(a), Some(d)) => Some(d - a),
                    _ => None,
                },
            )
            .collect();
        let path = FoundPath {
            routes: pr.run.routes.clone(),
            places: pr.calls[1..].iter().map(|c| c.place).collect(),
            cost: 0.0,
        };
        let buf = self.p.min_buffer_s;
        let ok = |pl: &Planner, tm: &RunTiming| {
            !blocks_meet(&tm.blocking, passing, buf)
                && pl.overlaps(&tm.blocking, v, Some(r)).2.is_none()
        };
        let mut found: Option<(Waited, FoundPath)> = None;
        for (k, wp) in self.wait_paths(pr.line, pr.direction, origin, depart_dir, &path, &dwells) {
            let most = found.as_ref().map_or(f64::INFINITY, |f| f.0 .2);
            if let Some((run, tm, w, dw)) = self.try_waits(
                pr.line,
                &pr.name,
                k,
                &wp,
                &dwells,
                pr.run.depart_s,
                pr.run.occupy_until_s,
                r,
                most,
                &ok,
            ) {
                found = Some(((run, tm, w, dw), wp));
            }
        }
        // Or it waits at several stations, where more trains of the rank pass it on its way (when
        // asked to: for the passing train's own departure only, as each later one would search the
        // same loops again).
        if found.is_none() && several {
            let alts = |k: usize, p: &FoundPath| {
                self.wait_paths(pr.line, pr.direction, origin, depart_dir, p, &dwells)
                    .into_iter()
                    .filter(|(at, _)| *at == k)
                    .map(|(_, a)| a)
                    .collect()
            };
            let clear = |pl: &Planner, b: &[Blocking]| {
                !blocks_meet(b, passing, buf) && pl.overlaps(b, v, Some(r)).2.is_none()
            };
            if let Some((run, tm, wp, dw)) = self.wait_as_needed(
                pr.line,
                &pr.name,
                &path,
                &dwells,
                pr.run.depart_s,
                pr.run.occupy_until_s,
                r,
                self.p.max_overtake_wait_s,
                &alts,
                &clear,
            ) {
                found = Some(((run, tm, 0.0, dw), wp));
            }
        }
        let Some(((run, tm, _, dw), wp)) = found else {
            return false;
        };
        undo.push(Undo::Run(r, Box::new(pr.clone()), self.vehicles[v].clone()));
        let mut places = vec![origin];
        places.extend(wp.places.iter().copied());
        let mut d = vec![None];
        d.extend(dw.iter().copied());
        let mut calls = self.call_list(&places, &d);
        set_call_times(&mut calls, run.depart_s, &tm);
        self.remove_index(r);
        self.runs[r].run = run;
        self.runs[r].calls = calls;
        self.set_blocking(r, tm.blocking);
        self.add_index(r);
        self.vehicles[v].ready_s = self.runs[r].arrive_s();
        true
    }

    /// Purpose: put back runs changed to let a train pass. Input: the changes, oldest first.
    fn undo(&mut self, undo: Vec<Undo>) {
        for u in undo.into_iter().rev() {
            match u {
                Undo::Run(r, pr, ve) => {
                    self.remove_index(r);
                    let v = pr.vehicle;
                    self.runs[r] = *pr;
                    self.add_index(r);
                    self.vehicles[v] = ve;
                }
                Undo::Reserved(entries) => {
                    for (tds, e) in entries {
                        self.reserved.entry(tds).or_default().push(e);
                    }
                }
            }
        }
    }

    /// Purpose: give up the way out reserved for a standing train, so a higher-ranked train can
    /// pass first; the standing train's next trip then leaves after it.
    /// Inputs: the train and the list of changes. Output: whether it had a way out reserved.
    /// Effect: the reservations and the list of changes (for [`Planner::undo`]).
    fn give_up_way_out(&mut self, v: usize, undo: &mut Vec<Undo>) -> bool {
        let entries: Vec<(TdsId, (usize, f64, f64))> = self
            .reserved
            .iter()
            .flat_map(|(&tds, x)| x.iter().filter(|e| e.0 == v).map(move |&e| (tds, e)))
            .collect();
        if entries.is_empty() {
            return false;
        }
        self.unreserve(v);
        undo.push(Undo::Reserved(entries));
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block(tds: TdsId, start_s: f64, end_s: f64) -> Blocking {
        Blocking {
            train: 0,
            route: 0,
            tds,
            start_s,
            end_s,
            overlap: false,
            follow: None,
        }
    }

    #[test]
    fn runs_meet_only_on_the_same_section_within_the_buffer() {
        let a = [block(1, 100.0, 200.0)];
        // Another section at the same time.
        assert!(!blocks_meet(&a, &[block(2, 100.0, 200.0)], 30.0));
        // The same section, overlapping.
        assert!(blocks_meet(&a, &[block(1, 150.0, 250.0)], 0.0));
        // Just apart without a buffer; within a 30 s buffer.
        assert!(!blocks_meet(&a, &[block(1, 200.0, 300.0)], 0.0));
        assert!(blocks_meet(&a, &[block(1, 220.0, 300.0)], 30.0));
        assert!(!blocks_meet(&a, &[block(1, 230.0, 300.0)], 30.0));
        // Before it, the same way round.
        assert!(blocks_meet(&a, &[block(1, 0.0, 80.0)], 30.0));
        assert!(!blocks_meet(&a, &[block(1, 0.0, 70.0)], 30.0));
        assert!(!blocks_meet(&[], &a, 30.0));
    }
}
