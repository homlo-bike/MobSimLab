//! Construction: placing the trips of the day in order, each at the earliest time and platform
//! that fits.

use std::collections::{BinaryHeap, HashMap, HashSet};

use engine_msg::{msg, Msg};
use rail_model::Dir;

use super::{
    Blocker, Issue, PlannedRun, Planner, PulledOut, RunKind, Trip, Vehicle, END_OF_DAY_S,
    MAX_TAKEN_BACK, OTHER_TRACK_TOLERANCE_M, PRE_BASE, PULL_IN_TRIES,
};
use crate::blocking::{route_steps, RunTiming, TrainRun};
use crate::path::{arrival_dir, FoundPath, Place};

impl<'a> Planner<'a> {
    /// Purpose: place every trip, with pull-outs and pull-ins.
    pub(super) fn construct(&mut self, trips: Vec<Trip>, rank_first: bool) {
        let keys: Option<Vec<u32>> =
            rank_first.then(|| self.lines.iter().map(|l| u32::from(l.priority)).collect());
        self.construct_by(trips, keys.as_deref());
    }

    pub(super) fn construct_by(&mut self, mut trips: Vec<Trip>, rank_key: Option<&[u32]>) {
        let mut queue = BinaryHeap::new();
        let mut seq = 0u64;
        let mut trip_vehicle: Vec<Option<usize>> = vec![None; trips.len()];
        let mut pulled: HashMap<usize, Place> = HashMap::new();
        // Trips a train left standing in their first platform runs, in place of one brought out of
        // stabling for them, by trip.
        let mut takeover: HashMap<usize, usize> = HashMap::new();
        let mut pull_in_tries: HashMap<usize, u32> = HashMap::new();
        // Trains standing in a platform take back the runs in their way, which can leave other
        // trains standing that take back runs in turn: a bound on all of them, so two trains
        // cannot take each other's runs back for ever (sample metro: publishing never finished).
        let mut take_backs_left = 20 * trips.len() + 100;
        // With `rank_first`, the lines of the highest rank are planned for the whole day first, then
        // each lower rank around them: a train of a higher rank gets its path and its terminal
        // platform first, and a lower-ranked train waits for it, leaves later or does not run.
        // Otherwise all lines in one order of departure.
        let mut ranks: Vec<Option<u32>> = if let Some(k) = rank_key {
            trips.iter().map(|t| Some(k[t.line])).collect()
        } else {
            vec![None]
        };
        ranks.sort_unstable_by(|a, b| b.cmp(a));
        ranks.dedup();
        let lines = self.lines;
        let key = |l: usize| rank_key.map_or(u32::from(lines[l].priority), |k| k[l]);
        let in_pass = |t: &Trip, rank: Option<u32>| rank.is_none_or(|r| key(t.line) == r);
        for rank in ranks {
            for (i, t) in trips.iter().enumerate() {
                if !in_pass(t, rank) {
                    continue;
                }
                queue.push(Queued(t.dep, seq, Task::Trip(i)));
                seq += 1;
            }
            // Pull-outs are planned ahead of the trips they serve, so the train is in
            // its platform (and its way out reserved) before later trains are placed.
            for (i, t) in trips.iter().enumerate() {
                if t.pred.is_none() && in_pass(t, rank) {
                    let lead = self.lines[t.line].turnback_s + 300.0;
                    queue.push(Queued(t.dep - lead, seq, Task::PullOut(i)));
                    seq += 1;
                }
            }
            while let Some(Queued(at_s, _, task)) = queue.pop() {
                match task {
                    Task::PullOut(i) => {
                        // Choose the first platform now and reserve it with its way
                        // out, so trains placed before the trip leave room for it;
                        // the pull-out run itself is placed with the trip.
                        if let Some(origin) = self.pre_pull_out(&trips[i], PRE_BASE + i) {
                            pulled.insert(i, origin);
                        }
                    }
                    Task::Trip(i) => {
                        // The rest of a trip whose part before the reversal did not run does not
                        // run either: no train is there to go on.
                        if trips[i].turn_s.is_some() && trips[i].pred.is_none() {
                            // A short trip's way back: the trip out is reported already.
                            if self.lines[trips[i].line].short.is_some() {
                                continue;
                            }
                            self.issues.push(Issue::Unplaced {
                                trip: trips[i].name.clone(),
                                reason: msg!("rail.plan.part_before_not_run"),
                                blocked_by: None,
                                section: None,
                            });
                            if let Some(s) = trips[i].succ {
                                trips[s].pred = None;
                            }
                            continue;
                        }
                        let pred_v = takeover
                            .remove(&i)
                            .or_else(|| trips[i].pred.and_then(|a| trip_vehicle[a]));
                        // The train holds its last platform until its next departure.
                        let hold = match trips[i].succ {
                            Some(s) => trips[s].dep,
                            None => trips[i].arr + self.lines[trips[i].line].turnback_s,
                        };
                        self.unreserve(PRE_BASE + i);
                        match self.place_trip(&trips[i], pred_v, pulled.remove(&i), hold) {
                            Ok(v) => {
                                trip_vehicle[i] = Some(v);
                                self.trip_of_run.insert(self.vehicles[v].last_run, i);
                                let next = trips[i].succ.map(|s| trips[s].clone());
                                let out_at = match &next {
                                    Some(n) => n.dep,
                                    None => {
                                        self.vehicles[v].ready_s
                                            + self.lines[trips[i].line].turnback_s
                                    }
                                };
                                // A train going to stabling can wait for a gap, so only a
                                // train with a next trip has its way out reserved.
                                if next.is_some() {
                                    self.reserve_way_out(v, next.as_ref(), out_at);
                                }
                                if trips[i].succ.is_none() {
                                    let at = self.vehicles[v].ready_s
                                        + self.lines[trips[i].line].turnback_s;
                                    let run = self.vehicles[v].last_run;
                                    queue.push(Queued(at, seq, Task::PullIn(v, run)));
                                    seq += 1;
                                }
                            }
                            Err(left) => {
                                // The trip is cancelled; the next trip of the circulation
                                // starts with a pull-out, and a train left at the origin goes to stabling.
                                if let Some(s) = trips[i].succ {
                                    trips[s].pred = None;
                                }
                                // Right away: its platform is free for the next train only from
                                // the planned departure, so the train has to leave by then.
                                if let Some(v) = left {
                                    let run = self.vehicles[v].last_run;
                                    queue.push(Queued(trips[i].dep, seq, Task::PullIn(v, run)));
                                    seq += 1;
                                }
                            }
                        }
                    }
                    Task::PullIn(v, run) => {
                        // The train has been put away, or given other work, since.
                        if self.vehicles[v].last_run != run
                            || matches!(self.vehicles[v].at, Place::Storage(_))
                        {
                            continue;
                        }
                        let n = pull_in_tries.entry(v).or_insert(0);
                        *n += 1;
                        let last = *n >= PULL_IN_TRIES;
                        if !self.pull_in(v, false) {
                            // The train stays in its platform: it holds it until the next try, or
                            // for the rest of the day, so no other train is planned into it.
                            let retry = self.vehicles[v].ready_s + self.p.max_depot_shift_s;
                            let until = if last { END_OF_DAY_S } else { retry };
                            let mut held = self.hold_last_place(v, until);
                            // Trains already planned into the platform cannot come while it stands
                            // there (example metro line at 2 minute headways, where the kernel
                            // stopped on such a plan). A train brought out of stabling for a trip
                            // from this platform leaves the trip to this one; trips of others are
                            // taken back, one at a time, until it can leave or stay.
                            let mut taken = 0;
                            let mut gone = false;
                            while let Err(Some((r, tds))) = held {
                                // In the way of a platform reserved for a train still to be brought
                                // out of stabling for a later trip: that trip finds its platform
                                // again when it is placed (Damascus test, T2: a train left standing
                                // held no platform, another was planned into it, and the kernel
                                // stopped there).
                                if r == usize::MAX {
                                    let pre: Vec<usize> = self
                                        .reserved
                                        .get(&tds)
                                        .map(|x| {
                                            x.iter()
                                                .map(|e| e.0)
                                                .filter(|&h| h >= PRE_BASE)
                                                .collect()
                                        })
                                        .unwrap_or_default();
                                    if pre.is_empty() {
                                        break;
                                    }
                                    // The train standing there runs the first of those trips of its own
                                    // line that leave after it is ready, as a train brought out for it
                                    // would have.
                                    let ve = &self.vehicles[v];
                                    let line = self.runs[ve.last_run].line;
                                    let own = pre
                                        .iter()
                                        .map(|&h| h - PRE_BASE)
                                        .filter(|&k| {
                                            trips[k].line == line
                                                && trips[k].dep >= ve.ready_s
                                                && pulled.get(&k) == Some(&ve.at)
                                        })
                                        .min_by(|&a, &b| trips[a].dep.total_cmp(&trips[b].dep));
                                    for h in pre {
                                        self.unreserve(h);
                                    }
                                    if let Some(k) = own {
                                        if self.hold_last_place(v, trips[k].dep).is_ok() {
                                            pulled.remove(&k);
                                            takeover.insert(k, v);
                                            gone = true;
                                            break;
                                        }
                                    }
                                    held = self.hold_last_place(v, until);
                                    continue;
                                }
                                if let Some(pull_in_at) =
                                    self.hand_over(r, v, &trips, &mut trip_vehicle)
                                {
                                    if let Some(at) = pull_in_at {
                                        let run = self.vehicles[v].last_run;
                                        queue.push(Queued(at, seq, Task::PullIn(v, run)));
                                        seq += 1;
                                    }
                                    gone = true;
                                    break;
                                }
                                // A train left standing because its own runs were taken back takes back
                                // only runs leaving after it was left there: one leaving earlier would
                                // leave another train standing earlier in the day, and on a busy line
                                // that ran back through the whole day and cancelled most of its trips.
                                // The first is taken back all the same: a train left in a platform with
                                // another planned into it stopped the kernel (Damascus test, T4).
                                if taken >= MAX_TAKEN_BACK
                                    || take_backs_left == 0
                                    || taken > 0
                                        && self.left_standing.get(&v).is_some_and(
                                            |&(run, since)| {
                                                // The holder of a reservation is not a placed run (B066).
                                                run == self.vehicles[v].last_run
                                                    && self
                                                        .runs
                                                        .get(r)
                                                        .is_none_or(|x| x.run.depart_s < since)
                                            },
                                        )
                                {
                                    break;
                                }
                                let Some(w) = self.take_back(r, v, &mut trips, &mut trip_vehicle)
                                else {
                                    break;
                                };
                                take_backs_left -= 1;
                                taken += 1;
                                let since = self.vehicles[w].ready_s;
                                self.left_standing
                                    .insert(w, (self.vehicles[w].last_run, since));
                                if !matches!(self.vehicles[w].at, Place::Storage(_)) {
                                    let run = self.vehicles[w].last_run;
                                    queue.push(Queued(at_s, seq, Task::PullIn(w, run)));
                                    seq += 1;
                                }
                                if self.pull_in(v, false) {
                                    gone = true;
                                    break;
                                }
                                held = self.hold_last_place(v, until);
                            }
                            if gone {
                                continue;
                            }
                            if held.is_ok() && !last {
                                self.vehicles[v].ready_s = retry;
                                let run = self.vehicles[v].last_run;
                                let at = retry + self.lines[self.runs[run].line].turnback_s;
                                queue.push(Queued(at, seq, Task::PullIn(v, run)));
                                seq += 1;
                            } else {
                                // The last try, or no place to wait: say why it stays.
                                let _ = self.pull_in(v, true);
                            }
                        }
                    }
                }
            }
        }
        // Last, no train is planned into a place where another stands for the rest of the day: a
        // train left where its last run ended holds that place, and runs in its way are taken back
        // (Damascus test: trains that could not be stabled stood in terminal platforms with others
        // planned into them, and the kernel stopped there). The reservations were for placing.
        // Taking back the runs of the trains in the way leaves those trains standing earlier, which
        // on a line between two one-platform terminals ran back through the whole day (Damascus
        // retest, T5: 21 of 219 trips). Taking back the standing train's own last runs instead can
        // keep more: both are tried, and the plan that runs more trips is kept.
        self.reserved.clear();
        let mut own = self.clone();
        let (mut own_trips, mut own_tv) = (trips.clone(), trip_vehicle.clone());
        self.settle_day(&mut trips, &mut trip_vehicle, false);
        own.settle_day(&mut own_trips, &mut own_tv, true);
        if own.service_count() > self.service_count() {
            *self = own;
        }
    }

    /// Purpose: the number of passenger trips placed.
    pub(super) fn service_count(&self) -> usize {
        self.runs
            .iter()
            .filter(|r| r.kind == RunKind::Service && !r.calls.is_empty())
            .count()
    }

    /// Purpose: leave no train planned into a place where another stands for the rest of the day.
    /// Every train not put away on a track of its own holds where its last run ended; a run in its
    /// way is taken back with the rest of its train's day, or, with `own_first`, the standing
    /// train's own last run is taken back first, so it stands where its run before ended.
    /// Inputs: the trips and the train of each placed trip (both updated as runs are taken back).
    pub(super) fn settle_day(
        &mut self,
        trips: &mut [Trip],
        trip_vehicle: &mut [Option<usize>],
        own_first: bool,
    ) {
        let mut work: Vec<usize> = (0..self.vehicles.len()).rev().collect();
        let mut budget = 20 * self.vehicles.len() + 100;
        let mut sent = HashSet::new();
        while let Some(v) = work.pop() {
            let ve = &self.vehicles[v];
            let lr = ve.last_run;
            if self
                .runs
                .get(lr)
                .is_none_or(|r| r.vehicle != v || r.calls.is_empty())
            {
                continue;
            }
            // A train put away on a track no other train runs over is out of the way there.
            if matches!(ve.at, Place::Storage(t) if !self.shared_track(t)) {
                continue;
            }
            while budget > 0 {
                budget -= 1;
                match self.hold_last_place(v, END_OF_DAY_S) {
                    Err(Some((r, _))) if r < self.runs.len() => {
                        let other = self.runs[r].vehicle;
                        let taken = if own_first && other != v {
                            self.take_back(lr, other, trips, trip_vehicle)
                        } else {
                            None
                        };
                        let taken = match taken {
                            Some(w) => Some(w),
                            None => self.take_back(r, v, trips, trip_vehicle),
                        };
                        let Some(w) = taken else {
                            break;
                        };
                        // The train taken back is sent to stabling from where it now stands, if
                        // it can be.
                        if !matches!(self.vehicles[w].at, Place::Storage(_)) && sent.insert(w) {
                            let _ = self.pull_in(w, false);
                        }
                        work.push(w);
                        if w == v {
                            // It stands somewhere else now: looked at again from there.
                            break;
                        }
                    }
                    _ => break,
                }
            }
        }
    }

    /// Purpose: place one trip. Inputs: the trip and the vehicle of its predecessor.
    /// Output: the vehicle that runs it, or Err with the vehicle left standing (if any).
    pub(super) fn place_trip(
        &mut self,
        trip: &Trip,
        pred_v: Option<usize>,
        pre_origin: Option<Place>,
        hold_until: f64,
    ) -> Result<usize, Option<usize>> {
        let lines = self.lines;
        let l = &lines[trip.line];
        let mut dwells = self.dwells(trip.line, trip.dir);
        // Hold the pattern's extra time at the last intermediate stop (a timing point).
        let n = dwells.len();
        if let Some(d) = dwells[..n.saturating_sub(1)]
            .iter_mut()
            .rev()
            .find_map(|d| d.as_mut())
        {
            *d += trip.extra_s;
        }
        match pred_v {
            Some(v) => {
                let ve = self.vehicles[v].clone();
                let earliest = trip
                    .dep
                    .max(ve.ready_s + trip.turn_s.unwrap_or(l.turnback_s));
                match self.try_trip(
                    trip,
                    &dwells,
                    ve.at,
                    ve.arrive_dir.reverse(),
                    earliest,
                    v,
                    Some(ve.last_run),
                    hold_until,
                ) {
                    Ok(()) => Ok(v),
                    Err(e) => {
                        self.unplaced(trip, e.0, e.1);
                        Err(Some(v))
                    }
                }
            }
            None => {
                // A train from stabling: the one pulled out ahead, then each first platform it can reach.
                let mut banned: Vec<Place> = Vec::new();
                let mut first_err: Option<(Msg, Blocker)> = None;
                let mut pre = pre_origin;
                loop {
                    let got = match pre.take() {
                        Some(o) => {
                            // The platform chosen ahead first.
                            let others: Vec<Place> = self
                                .candidates(trip.line, trip.dir, 0)
                                .into_iter()
                                .map(|c| c.0)
                                .filter(|&c| c != o)
                                .collect();
                            match self.pull_out(trip, &others) {
                                Ok((po, v)) => Ok(PulledOut::Run(po, v)),
                                Err(_) => {
                                    self.pull_out_near_first(trip, &banned, &dwells, hold_until)
                                }
                            }
                        }
                        None => self.pull_out_near_first(trip, &banned, &dwells, hold_until),
                    };
                    let got = match got {
                        Ok(PulledOut::Started(v)) => return Ok(v),
                        Ok(PulledOut::Run(po, v)) => Ok((po, v)),
                        Err(e) => Err(e),
                    };
                    match got {
                        Ok((po, v)) => {
                            let ve = self.vehicles[v].clone();
                            let earliest = trip.dep.max(ve.ready_s + self.p.pull_out_margin_s);
                            match self.try_trip(
                                trip,
                                &dwells,
                                ve.at,
                                ve.arrive_dir.reverse(),
                                earliest,
                                v,
                                Some(po),
                                hold_until,
                            ) {
                                Ok(()) => return Ok(v),
                                Err(e) => {
                                    self.unplace_pull_out(po, v);
                                    // The cancelled pull-out's far run is no longer made: its
                                    // note goes with it, or the next try adds a second one (O21,
                                    // "205 km empty" listed twice).
                                    self.issues.retain(|x| {
                                        !matches!(x, Issue::FarPullOut { trip: t, .. } if *t == trip.name)
                                    });
                                    banned.push(ve.at);
                                    first_err.get_or_insert(e);
                                }
                            }
                        }
                        Err((reason, who)) => {
                            let e = first_err
                                .unwrap_or((msg!("rail.plan.no_train", reason = reason), who));
                            self.unplaced(trip, e.0, e.1);
                            return Err(None);
                        }
                    }
                }
            }
        }
    }

    pub(super) fn unplaced(&mut self, trip: &Trip, reason: Msg, who: Blocker) {
        let (b, s) = self.blocker_text(who);
        self.issues.push(Issue::Unplaced {
            trip: trip.name.clone(),
            reason,
            blocked_by: b,
            section: s,
        });
    }

    /// Purpose: place a trip from a given origin with its train; commits on success.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn try_trip(
        &mut self,
        trip: &Trip,
        dwells: &[Option<f64>],
        origin: Place,
        depart_dir: Dir,
        earliest: f64,
        vehicle: usize,
        prev: Option<usize>,
        hold_until: f64,
    ) -> Result<(), (Msg, Blocker)> {
        // Paths to try: the best, then each with one of its platforms banned.
        let mut attempts: Vec<FoundPath> = Vec::new();
        if let Some(best) = self.trip_path(trip.line, trip.dir, origin, depart_dir, &[]) {
            let usual = self.against_between(trip.line, trip.dir, origin, &best);
            for pl in &best.places {
                if let Some(alt) = self.trip_path(trip.line, trip.dir, origin, depart_dir, &[*pl]) {
                    if !attempts.iter().any(|a| a.routes == alt.routes)
                        && alt.routes != best.routes
                        && !self.against_the_other_way(trip.line, trip.dir, &alt.places)
                        && self.against_between(trip.line, trip.dir, origin, &alt)
                            <= usual + OTHER_TRACK_TOLERANCE_M
                    {
                        attempts.push(alt);
                    }
                }
            }
            // On a main line, every platform of the terminal: a train held to the two nearest
            // ones could not get in while trains of other lines stood in both (test line, IC).
            if self.lines[trip.line].priority > 0 {
                let last = self.cands[trip.line][trip.dir as usize].len() - 1;
                let far: Vec<Place> = self.cands[trip.line][trip.dir as usize][last]
                    .iter()
                    .map(|&p| Place::Platform(p))
                    .collect();
                for &p in &far {
                    let banned: Vec<Place> = far.iter().copied().filter(|&x| x != p).collect();
                    if let Some(alt) =
                        self.trip_path(trip.line, trip.dir, origin, depart_dir, &banned)
                    {
                        if !attempts.iter().any(|a| a.routes == alt.routes)
                            && alt.routes != best.routes
                            && self.against_between(trip.line, trip.dir, origin, &alt)
                                <= usual + OTHER_TRACK_TOLERANCE_M
                        {
                            attempts.push(alt);
                        }
                    }
                }
            }
            attempts.insert(0, best);
        }
        let mut last_err: (Msg, Blocker) = (msg!("rail.plan.no_path_calls"), None);
        let mut first_err: Option<(Msg, Blocker)> = None;
        // Each path is searched for its earliest conflict-free departure; the one
        // that departs earliest wins (another platform before a later departure).
        let mut best: Option<(f64, FoundPath, TrainRun, RunTiming, Option<RunTiming>)> = None;
        for path in attempts.iter() {
            let built = self.build_run(
                trip.line,
                &trip.name,
                &path.routes,
                &path.places,
                dwells,
                0.0,
            );
            let Ok((base, _)) = built else {
                last_err = (built.err().unwrap(), None);
                continue;
            };
            let mk = |t: f64| TrainRun {
                depart_s: t,
                occupy_until_s: Some(hold_until + (t - trip.dep).max(0.0)),
                ..base.clone()
            };
            let idx = self.runs.len();
            match self.search_time(&mk, earliest, true, self.p.max_shift_s, vehicle, prev, idx) {
                Ok((timing, t, prev_t)) => {
                    if best.as_ref().is_none_or(|b| t < b.0 - 0.5) {
                        best = Some((t, path.clone(), mk(t), timing, prev_t));
                    }
                    if t <= earliest + 0.5 {
                        break;
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e.clone());
                    }
                    last_err = e;
                }
            }
        }
        // Where lines of different ranks share track, a train that would leave late or not at all
        // has the lower-ranked trains in its way wait at a station for it, or waits there itself
        // for a higher-ranked one, if that costs less time.
        let mut waited: Option<Vec<Option<f64>>> = None;
        if best.as_ref().is_none_or(|b| b.0 > earliest + 0.5) && !attempts.is_empty() {
            let shift = best.as_ref().map(|b| b.0 - earliest);
            // On its usual path first, then on the others (another platform at the terminal, where
            // a higher-ranked train stands in the usual one).
            for path in &attempts {
                if let Some((t, path, run, timing, prev_t, dw)) = self.overtake(
                    trip, path, dwells, origin, depart_dir, earliest, vehicle, prev, hold_until,
                    shift,
                ) {
                    best = Some((t, path, run, timing, prev_t));
                    waited = dw;
                    break;
                }
            }
        }
        if let Some((t, path, run, timing, prev_t)) = best {
            let dwells = waited.as_deref().unwrap_or(dwells);
            let mut places = vec![origin];
            places.extend(path.places.iter().copied());
            let mut dw = vec![None];
            dw.extend(dwells.iter().copied());
            let calls = self.call_list(&places, &dw);
            let steps = route_steps(self.m, &path.routes).unwrap_or_default();
            let end = *places.last().unwrap();
            let pr = PlannedRun {
                name: trip.name.clone(),
                line: trip.line,
                kind: RunKind::Service,
                direction: trip.dir,
                vehicle,
                planned_depart_s: trip.dep,
                run,
                calls,
                blocking: Vec::new(),
            };
            let i = self.commit(pr, timing, prev.zip(prev_t));
            if (t - trip.dep).abs() > 0.5 {
                self.issues.push(Issue::Shifted {
                    run: trip.name.clone(),
                    by_s: t - trip.dep,
                });
            }
            if waited.is_none() {
                self.remember(trip, &path.places);
            }
            let arr = self.runs[i].arrive_s();
            self.vehicles[vehicle] = Vehicle {
                at: end,
                arrive_dir: arrival_dir(self.m, &steps, end).unwrap_or(Dir::Up),
                ready_s: arr,
                last_run: i,
            };
            return Ok(());
        }
        Err(first_err.unwrap_or(last_err))
    }
}

#[derive(PartialEq)]
enum Task {
    PullOut(usize),
    Trip(usize),
    /// Send a train to stabling: the train and its run the task is for (the task is dropped once
    /// the train has run another since).
    PullIn(usize, usize),
}

#[derive(PartialEq)]
struct Queued(f64, u64, Task);
impl Eq for Queued {}
impl PartialOrd for Queued {
    fn partial_cmp(&self, o: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Queued {
    fn cmp(&self, o: &Self) -> std::cmp::Ordering {
        o.0.partial_cmp(&self.0)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| o.1.cmp(&self.1))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_task_queue_gives_the_earliest_task_first_then_the_first_queued() {
        let mut q = BinaryHeap::new();
        q.push(Queued(300.0, 0, Task::Trip(0)));
        q.push(Queued(100.0, 2, Task::PullOut(1)));
        q.push(Queued(100.0, 1, Task::Trip(2)));
        q.push(Queued(200.0, 3, Task::PullIn(3, 4)));
        let order: Vec<(f64, u64)> = std::iter::from_fn(|| q.pop().map(|x| (x.0, x.1))).collect();
        assert_eq!(order, vec![(100.0, 1), (100.0, 2), (200.0, 3), (300.0, 0)]);
    }
}
