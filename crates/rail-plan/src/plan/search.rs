//! Run timing, the index of blocking times, and the search for the earliest departure that fits.

use std::sync::Arc;

use engine_msg::{msg, Msg};
use rail_dynamics::{SpeedProfile, Stop};

use super::{set_call_times, Blocker, PlannedRun, Planner};
use crate::blocking::{run_profile, timing_with_profile, RunTiming, TrainRun};

impl<'a> Planner<'a> {
    /// Purpose: [`crate::blocking::run_timing`] with the speed profile worked out once per run
    /// shape (see [`Planner::profiles`]). Inputs and output as for `run_timing`.
    pub(super) fn timing(&self, run: &TrainRun, index: usize) -> Result<RunTiming, Msg> {
        let key = profile_key(run);
        let dwells: Vec<f64> = run.stops.iter().map(|s| s.dwell_s).collect();
        let known = self.profiles.borrow().get(&key).cloned();
        let profile = match known {
            Some((p, had)) if had == dwells => p,
            Some((p, had)) => {
                // The last other dwells of this shape are kept too: a departure is tried at many
                // times with the same dwells (copying the profile of a 141 km line for each took most
                // of the planning time on the Syria test line).
                let last = self.other_dwells.borrow().get(&key).cloned();
                match last {
                    Some((q, d)) if d == dwells => q,
                    _ => {
                        let q = Arc::new(with_dwells(
                            SpeedProfile::clone(&p),
                            &had,
                            run.start_m,
                            &run.stops,
                        ));
                        self.other_dwells
                            .borrow_mut()
                            .insert(key, (Arc::clone(&q), dwells));
                        q
                    }
                }
            }
            None => {
                let p = Arc::new(run_profile(self.m, run)?);
                self.profiles
                    .borrow_mut()
                    .insert(key, (Arc::clone(&p), dwells));
                p
            }
        };
        Ok(timing_with_profile(
            self.m,
            run,
            profile,
            index,
            &self.p.blocking,
        ))
    }

    pub(super) fn add_index(&mut self, run: usize) {
        for b in &self.runs[run].blocking {
            self.index
                .entry(b.tds)
                .or_default()
                .push((run, b.start_s, b.end_s, b.follow));
        }
    }

    pub(super) fn remove_index(&mut self, run: usize) {
        for v in self.index.values_mut() {
            v.retain(|x| x.0 != run);
        }
    }

    /// Purpose: find a conflict-free departure for a run.
    /// Inputs: a run builder per departure time, the ideal departure, the
    /// search direction (later or earlier), the shift limit, the vehicle, and
    /// the vehicle's previous run (its occupation is extended to the departure).
    /// Output: the timing and departure, or the blocker.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn search_time(
        &self,
        mk: &dyn Fn(f64) -> TrainRun,
        ideal: f64,
        later: bool,
        max_shift: f64,
        vehicle: usize,
        prev: Option<usize>,
        index_as: usize,
    ) -> Result<(RunTiming, f64, Option<RunTiming>), (Msg, Blocker)> {
        let mut t = ideal;
        let mut last_who: Blocker = None;
        for _ in 0..60 {
            if (t - ideal).abs() > max_shift + 1e-6 {
                break;
            }
            let run = mk(t);
            let timing = self.timing(&run, index_as).map_err(|e| (e, None))?;
            let (l, e, who) = self.overlaps(&timing.blocking, vehicle, None);
            if who.is_some() {
                last_who = who;
                if later {
                    t += l.max(1.0);
                } else {
                    t -= e.max(1.0);
                }
                continue;
            }
            // Extend the previous run's occupation of its last place to this departure.
            let mut prev_t = None;
            if let Some(pr) = prev {
                let mut r = self.runs[pr].run.clone();
                r.occupy_until_s = Some(t);
                let pt = self.timing(&r, pr).map_err(|e| (e, None))?;
                let (_, _, who) = self.overlaps(&pt.blocking, vehicle, Some(pr));
                if who.is_some() {
                    return Err((msg!("rail.plan.cannot_wait"), who));
                }
                prev_t = Some(pt);
            }
            return Ok((timing, t, prev_t));
        }
        Err((
            msg!("rail.plan.no_slot", shift = format!("{max_shift:.0} s")),
            last_who,
        ))
    }

    /// Purpose: commit a placed run (and the extended previous run).
    pub(super) fn commit(
        &mut self,
        mut pr: PlannedRun,
        timing: RunTiming,
        prev: Option<(usize, RunTiming)>,
    ) -> usize {
        let idx = self.runs.len();
        self.unreserve(pr.vehicle);
        set_call_times(&mut pr.calls, pr.run.depart_s, &timing);
        pr.blocking = timing.blocking;
        self.runs.push(pr);
        if let Some((p, pt)) = prev {
            self.remove_index(p);
            let until = self.runs[idx].run.depart_s;
            self.runs[p].run.occupy_until_s = Some(until);
            if let Some(last) = self.runs[p].calls.last_mut() {
                last.depart_s = Some(until);
            }
            self.set_blocking(p, pt.blocking);
            self.add_index(p);
        }
        self.add_index(idx);
        idx
    }

    pub(super) fn blocker_text(&self, who: Blocker) -> (Option<String>, Option<String>) {
        match who {
            Some((r, t)) => (
                Some(
                    self.runs
                        .get(r)
                        .map_or("a train being brought out of stabling".into(), |x| {
                            x.name.clone()
                        }),
                ),
                Some(self.m.tds[t as usize].id.clone()),
            ),
            None => (None, None),
        }
    }
}

/// Purpose: what a run's speeds depend on ([`run_profile`]), as a map key: everything but its
/// name, departure time, dwells and how long it stays at the end.
fn profile_key(r: &TrainRun) -> String {
    let stops: Vec<f64> = r.stops.iter().map(|s| s.position_m).collect();
    format!(
        "{:?}|{:?}|{:?}|{:?}|{:?}|{}|{:?}",
        r.train, r.routes, r.start_m, r.end_m, stops, r.stop_at_end, r.supplement_share
    )
}

/// Purpose: a speed profile worked out for other dwells at the same stops, with the times moved
/// on by the difference in dwell from each stop onwards (running times do not depend on dwells).
/// Inputs: the profile, the dwells it was worked out for, the run's start on its path and stops.
/// Output: the profile for the run's dwells.
fn with_dwells(mut p: SpeedProfile, had: &[f64], start_m: f64, stops: &[Stop]) -> SpeedProfile {
    for (i, st) in stops.iter().enumerate() {
        let d = st.dwell_s - had.get(i).copied().unwrap_or(st.dwell_s);
        if d == 0.0 {
            continue;
        }
        let pos = st.position_m - start_m;
        // The stop is on the grid point nearest to it.
        let n = p.position_m.len();
        let mut j = p.position_m.partition_point(|&x| x < pos).min(n - 1);
        if j > 0 && (pos - p.position_m[j - 1]).abs() <= (p.position_m[j] - pos).abs() {
            j -= 1;
        }
        p.depart_s[j] += d;
        for k in j + 1..p.position_m.len() {
            p.arrive_s[k] += d;
            p.depart_s[k] += d;
        }
        if let Some(t) = p.stops.get_mut(i) {
            t.1 += d;
        }
        for t in p.stops.iter_mut().skip(i + 1) {
            t.0 += d;
            t.1 += d;
        }
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_kept_profile_moved_on_by_longer_dwells_matches_one_worked_out_for_them() {
        // Profiles are kept once per path and stops; a wait at a stop only moves the times on.
        let train = crate::examples::metro_train();
        let segs = [rail_dynamics::Segment {
            length_m: 6000.0,
            speed_mps: 22.0,
            gradient: 0.0,
        }];
        let opt = rail_dynamics::RunOptions {
            start_speed_mps: 0.0,
            stop_at_end: true,
            step_m: 1.0,
        };
        let stops = |a: f64, b: f64| {
            [
                Stop {
                    position_m: 2000.4,
                    dwell_s: a,
                },
                Stop {
                    position_m: 4000.6,
                    dwell_s: b,
                },
            ]
        };
        let had = rail_dynamics::run(&train, &segs, &stops(30.0, 30.0), &opt).unwrap();
        let want = rail_dynamics::run(&train, &segs, &stops(150.0, 60.0), &opt).unwrap();
        let got = with_dwells(had, &[30.0, 30.0], 0.0, &stops(150.0, 60.0));
        for (g, w) in got.stops.iter().zip(&want.stops) {
            assert!(
                (g.0 - w.0).abs() < 1e-6 && (g.1 - w.1).abs() < 1e-6,
                "{g:?} {w:?}"
            );
        }
        for k in 0..want.arrive_s.len() {
            assert!(
                (got.arrive_s[k] - want.arrive_s[k]).abs() < 1e-6,
                "arrive at {k}"
            );
            assert!(
                (got.depart_s[k] - want.depart_s[k]).abs() < 1e-6,
                "depart at {k}"
            );
        }
    }
}
