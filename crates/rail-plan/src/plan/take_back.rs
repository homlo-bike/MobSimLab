//! Taking placed runs back: at the day boundary, for a train that cannot leave its platform, and
//! handing trips over from a pulled-out train to one already standing in the platform.

use engine_msg::msg;
use rail_model::Dir;

use super::{Issue, Planner, RunKind, Trip, Vehicle, END_OF_DAY_S};
use crate::blocking::route_steps;
use crate::path::{arrival_dir, Place};

impl<'a> Planner<'a> {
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
    pub(super) fn take_back(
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
    pub(super) fn hand_over(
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
