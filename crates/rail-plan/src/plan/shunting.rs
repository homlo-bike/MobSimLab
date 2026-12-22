//! Shunting: moving a train between tracks to clear a platform, staging trains for the morning and
//! clearing layovers at the end of the day.

use engine_msg::msg;
use rail_model::{Dir, PlatformId};

use super::{Blocker, Issue, PlannedRun, Planner, RunKind, Vehicle};
use crate::blocking::{route_steps, TrainRun};
use crate::line::resolve;
use crate::path::{arrival_dir, departure_routes, find_path, FoundPath, Place};

impl<'a> Planner<'a> {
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
    pub(super) fn stage(&mut self, line: usize, si: usize, by_s: f64) -> bool {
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
    pub(super) fn clear_layovers(&mut self) {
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
    pub(super) fn hold_last_place(&mut self, v: usize, until: f64) -> Result<(), Blocker> {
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
}
