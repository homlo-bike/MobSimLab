//! Pull-outs and pull-ins: bringing trains out of stabling for their first trip, and putting them
//! away after their last.

use engine_msg::{msg, Msg};
use rail_model::{Dir, RouteId, TrackUse};

use super::{
    Blocker, Issue, PlannedRun, Planner, PulledOut, RunKind, Stack, Trip, Vehicle, END_OF_DAY_S,
};
use crate::blocking::{route_steps, TrainRun};
use crate::path::{arrival_dir, departure_routes, FoundPath, Place};

/// The longest empty run to or from stabling while a place nearer the line's terminal will do, m
/// (path length with its penalties). Without it, a train reused from a siding or put away on one
/// counted as much as 100 km of track, a train left in a platform as 1,000 km, so every line of the
/// Syria test ran empty to and from the one siding at Daraa (B070).
const MAX_EMPTY_RUN_M: f64 = 30_000.0;

/// Purpose: try the stabling options within `MAX_EMPTY_RUN_M` of the train first, the farther ones
/// only when none of those can be used. `cost` is the option's cost, which is raised.
fn near_options<T>(opts: &mut [T], path: impl Fn(&T) -> f64, cost: impl Fn(&mut T) -> &mut f64) {
    for o in opts.iter_mut() {
        if path(o) > MAX_EMPTY_RUN_M {
            *cost(o) += 1.0e9;
        }
    }
}

impl<'a> Planner<'a> {
    /// Purpose: a train for a trip that has none: from stabling within [`MAX_EMPTY_RUN_M`] first,
    /// else one that starts the day in the trip's own first platform, and only then one brought
    /// from stabling farther away, which is reported (Syria test, B070: S1's trains came 100–200 km
    /// empty from Homs and Daraa once the two at Qadam were out, and those runs blocked its own
    /// turn-backs). Output: the pull-out run and train, or the train that started in the platform
    /// with the trip already placed.
    pub(super) fn pull_out_near_first(
        &mut self,
        trip: &Trip,
        banned: &[Place],
        dwells: &[Option<f64>],
        hold_until: f64,
    ) -> Result<PulledOut, (Msg, Blocker)> {
        self.far_ok = false;
        let near = self.pull_out(trip, banned);
        self.far_ok = true;
        if let Ok((po, v)) = near {
            return Ok(PulledOut::Run(po, v));
        }
        if let Some(v) = self.start_in_platform(trip, banned, dwells, hold_until) {
            return Ok(PulledOut::Started(v));
        }
        let (po, v) = self.pull_out(trip, banned)?;
        let r = &self.runs[po];
        let from = match r.calls.first().map(|c| c.place) {
            Some(Place::Storage(t)) => self.m.tracks[t].id.clone(),
            _ => String::new(),
        };
        let total: f64 = route_steps(self.m, &r.run.routes)
            .unwrap_or_default()
            .iter()
            .map(|s| self.m.pieces[s.piece as usize].length_m())
            .sum();
        let km = ((r.run.end_m.unwrap_or(total) - r.run.start_m) / 1000.0).max(0.0);
        self.issues.push(Issue::FarPullOut {
            trip: trip.name.clone(),
            track: from,
            km,
        });
        Ok(PulledOut::Run(po, v))
    }

    /// Purpose: whether train `v` is the kind of train line `line` runs (a train not yet given a
    /// line is): the same train, and the same mixed fleet where a line has one.
    pub(super) fn serves(&self, v: usize, line: usize) -> bool {
        self.vehicle_line.get(&v).is_none_or(|&l| {
            l == line
                || (self.lines[l].train == self.lines[line].train
                    && self.lines[l].fleet == self.lines[line].fleet)
        })
    }

    /// Purpose: a line's train on a storage track: its length and the gap to the next, m.
    pub(super) fn line_len(&self, line: usize) -> f64 {
        self.lines[line].train.length_m + self.p.stabling_gap_m
    }

    /// Purpose: a train's length on a storage track with its gap, m (see `train_len`).
    pub(super) fn len_of(&self, v: usize) -> f64 {
        self.train_len.get(&v).copied().unwrap_or(0.0)
    }

    /// Purpose: place a trip with a new train that stood overnight in the trip's first platform,
    /// a terminal platform the line may stable in: the platform is held from the start of the day
    /// until the train leaves. Output: the train, or None when no such platform is free.
    fn start_in_platform(
        &mut self,
        trip: &Trip,
        banned: &[Place],
        dwells: &[Option<f64>],
        hold_until: f64,
    ) -> Option<usize> {
        let lines = self.lines;
        let l = &lines[trip.line];
        for cand in self.candidates(trip.line, trip.dir, 0) {
            let Place::Platform(pf) = cand.0 else {
                continue;
            };
            if banned.contains(&cand.0) {
                continue;
            }
            let track = self.m.platforms[pf as usize].track;
            if !l.stabling.contains(&self.m.tracks[track].id) {
                continue;
            }
            // Only a platform no other line stops at: a train standing there all night and morning
            // would keep that line's trains out (Syria test: fewer trips ran when S1 took the
            // platforms at Qadam the trains from Daraa and Homs turn in).
            // A short turn's line is the same line.
            let group = |l: usize| self.lines[l].short.map_or(l, |x| x.of);
            let shared = self.cands.iter().enumerate().any(|(k, c)| {
                group(k) != group(trip.line)
                    && c.iter()
                        .flatten()
                        .flatten()
                        .any(|&q| self.m.platforms[q as usize].track == track)
            });
            if shared {
                continue;
            }
            let Some(si) = self.stacks.iter().position(|s| s.track == track) else {
                continue;
            };
            let latest = trip.dep + self.p.max_shift_s;
            let st = &self.stacks[si];
            let len = |v: usize| self.len_of(v);
            let need = self.line_len(trip.line);
            if st.layover
                || !st.now.is_empty()
                || !st.fits(&st.morning, &len, need)
                || !st.room_during(0.0, latest, &len, need)
            {
                continue;
            }
            for d in [Dir::Up, Dir::Down] {
                let Some(path) = self.trip_path(trip.line, trip.dir, cand.0, d, &[]) else {
                    continue;
                };
                let Some(&first) = path.routes.first() else {
                    continue;
                };
                // Free from the start of the day until the latest the trip may leave.
                let (tk, a, b) = self.standing_range(track, first, l.train.length_m);
                let free = self.range_hold(tk, a, b, 0.0, latest);
                if self.overlaps(&free, usize::MAX, None).2.is_some() {
                    continue;
                }
                let v = self.vehicles.len();
                self.vehicles.push(Vehicle {
                    at: cand.0,
                    arrive_dir: d.reverse(),
                    ready_s: 0.0,
                    last_run: usize::MAX,
                });
                self.train_len.insert(v, self.line_len(trip.line));
                self.vehicle_line.insert(v, trip.line);
                if self
                    .try_trip(trip, dwells, cand.0, d, trip.dep, v, None, hold_until)
                    .is_err()
                {
                    self.unreserve(v);
                    self.vehicles.pop();
                    continue;
                }
                let i = self.vehicles[v].last_run;
                let t = self.runs[i].run.depart_s;
                let mut hold = self.range_hold(tk, a, b, 0.0, t);
                for h in &mut hold {
                    h.train = i;
                }
                self.remove_index(i);
                self.stood.insert(i, hold.clone());
                self.runs[i].blocking.extend(hold);
                self.add_index(i);
                let s = &mut self.stacks[si];
                s.morning.push(v);
                s.leave(v, t);
                self.started_in.insert(i, si);
                return Some(v);
            }
        }
        None
    }

    /// Purpose: bring a train from stabling to the origin of a trip.
    /// Output: (pull-out run index, vehicle), or Err with the reason and blocker.
    pub(super) fn pull_out(
        &mut self,
        trip: &Trip,
        banned: &[Place],
    ) -> Result<(usize, usize), (Msg, Blocker)> {
        let lines = self.lines;
        let l = &lines[trip.line];
        let origin_c = self.candidates(trip.line, trip.dir, 0);
        // Options: (cost, stack index, path, dir).
        let mut opts: Vec<(f64, usize, FoundPath)> = Vec::new();
        for (si, s) in self.stacks.iter().enumerate() {
            if !l.stabling.contains(&self.m.tracks[s.track].id) {
                continue;
            }
            let has = !s.now.is_empty();
            // A train put away there is back in time to be reused (otherwise a new one comes out of
            // the morning stabling, and costs as much as one from any other track).
            let back = s.now.iter().any(|&v| {
                self.vehicles[v].ready_s <= trip.dep - self.p.pull_out_margin_s
                    && self.serves(v, trip.line)
            });
            // A train comes out of the morning stabling, or, on an end-station siding, from an
            // overnight track first (see `stage`).
            let len = |v: usize| self.len_of(v);
            let need = self.line_len(trip.line);
            if !has && (!s.fits(&s.morning, &len, need) || s.layover && !s.fits(&s.now, &len, need))
            {
                continue;
            }
            for d in [Dir::Up, Dir::Down] {
                let start = departure_routes(self.m, Place::Storage(s.track), d);
                if start.is_empty() {
                    continue;
                }
                for cand in origin_c.iter().filter(|c| !banned.contains(&c.0)) {
                    let e = 1 - trip.dir;
                    if let Some(fp) = self.depot_path(trip.line, e, &start, &[*cand], true) {
                        // Reuse a train already out of the morning stabling first; then a new
                        // one by way of an end-station siding, where it waits for its trip after
                        // coming out early; then one straight from its overnight track.
                        // A run against the lines' trains last among alike options.
                        let c = fp.cost
                            + self.depot_against_m(&fp)
                            + match (back, s.layover, has) {
                                (true, _, _) => 0.0,
                                (false, true, _) => 0.5e5,
                                (false, false, false) => 1.0e5,
                                // Trains put away there are still on their way: another track's
                                // first, to leave room for them.
                                (false, false, true) => 1.5e5,
                            };
                        opts.push((c, si, fp));
                    }
                }
            }
        }
        near_options(&mut opts, |o| o.2.cost, |o| &mut o.0);
        if !self.far_ok {
            opts.retain(|o| o.2.cost <= MAX_EMPTY_RUN_M);
        }
        opts.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap().then(a.1.cmp(&b.1)));
        if opts.is_empty() {
            // Name the terminal, so the planner knows where trains cannot turn.
            let at = origin_c.iter().find_map(|c| match c.0 {
                Place::Platform(pf) => {
                    let st = &self.m.stations[self.m.platforms[pf as usize].station as usize];
                    Some(self.m.groups[st.group as usize].name.clone())
                }
                _ => None,
            });
            // Every storage track of the line in use: say which, so the drawing can get more.
            let mine: Vec<&Stack> = self
                .stacks
                .iter()
                .filter(|s| l.stabling.contains(&self.m.tracks[s.track].id))
                .filter(|s| !self.m.platforms.iter().any(|p| p.track == s.track))
                .collect();
            let len = |v: usize| self.len_of(v);
            let need = self.line_len(trip.line);
            let full = !mine.is_empty()
                && mine
                    .iter()
                    .all(|s| s.now.is_empty() && !s.fits(&s.morning, &len, need));
            if full {
                // How many of the line's trains each track holds.
                let names: Vec<String> = mine
                    .iter()
                    .map(|s| {
                        let n = ((s.room_m + 1e-6) / need).floor().max(0.0) as usize;
                        format!(
                            "{} ({} trains)",
                            self.m.tracks[s.track].id,
                            n.min(s.max_trains)
                        )
                    })
                    .collect();
                return Err((
                    match at {
                        Some(at) => msg!(
                            "rail.plan.storage_full_at",
                            tracks = names.join(", "),
                            station = at
                        ),
                        None => msg!("rail.plan.storage_full", tracks = names.join(", ")),
                    },
                    None,
                ));
            }
            return Err((
                match at {
                    Some(name) => msg!("rail.plan.no_stabling_reaches_at", station = name),
                    None => msg!("rail.plan.no_stabling_reaches"),
                },
                None,
            ));
        }
        let mut last = (msg!("rail.plan.detail", detail = ""), None);
        // Each option once in order of cost; one whose platform's way out is taken at the
        // departure is passed over while other options are left, and tried again (without that
        // preference) after all of them. Dropping it outright left trips with no train and no
        // reason when the options after it failed (Damascus test, bug 20).
        let mut opts_left = opts.len();
        let mut queue: Vec<(usize, FoundPath, bool)> = opts
            .into_iter()
            .map(|(_, si, fp)| (si, fp, false))
            .collect();
        let mut qi = 0;
        while qi < queue.len() {
            let (si, fp, retry) = queue[qi].clone();
            qi += 1;
            let track = self.stacks[si].track;
            let origin = *fp.places.last().unwrap();
            // An empty end-station siding: bring a train to it from an overnight track first.
            if self.stacks[si].layover
                && self.stacks[si].now.is_empty()
                && !self.stage(trip.line, si, trip.dep - self.p.pull_out_margin_s - 600.0)
            {
                last = (
                    msg!(
                        "rail.plan.no_train_for_siding",
                        track = self.m.tracks[track].id.clone()
                    ),
                    None,
                );
                continue;
            }
            // Pull-out must also leave a service path from that platform.
            let steps = route_steps(self.m, &fp.routes).unwrap_or_default();
            // A train from the line turns back at the terminal; one from a siding beyond the
            // terminal's far end arrives facing the line already and runs straight on (Damascus
            // test, bug 20). `adir` is then the direction it is treated as having arrived in, so
            // the trip leaves in its reverse.
            let arrived = arrival_dir(self.m, &steps, origin).unwrap_or(Dir::Up);
            let way_on = [arrived, arrived.reverse()].into_iter().find_map(|a| {
                self.trip_path(trip.line, trip.dir, origin, a.reverse(), &[])
                    .map(|p| (a, self.way_out(&p)))
            });
            let Some((adir, first)) = way_on else {
                last = (
                    msg!(
                        "rail.plan.no_way_on",
                        track = self.m.tracks[track].id.clone(),
                        to = self.place_name(origin)
                    ),
                    None,
                );
                continue;
            };
            // Prefer a platform whose way out is free at the departure.
            if !retry && opts_left > 1 && !self.way_out_free(trip.line, &first, trip.dep) {
                opts_left -= 1;
                queue.push((si, fp, true));
                last = (
                    msg!("rail.plan.way_out_taken", place = self.place_name(origin)),
                    None,
                );
                continue;
            }
            let name = format!("{}-po", trip.name);
            let variants = self.depot_variants(trip.line, &name, &fp);
            if variants.is_empty() {
                last = (
                    msg!(
                        "rail.plan.no_run_built",
                        track = self.m.tracks[track].id.clone(),
                        to = self.place_name(origin)
                    ),
                    None,
                );
                continue;
            }
            for base in variants {
                let probe = match self.timing(&base, 0) {
                    Ok(p) => p,
                    Err(e) => {
                        last = (e, None);
                        continue;
                    }
                };
                let dur = probe.profile.total_time_s();
                let ideal = trip.dep - self.p.pull_out_margin_s - dur;
                let base2 = TrainRun {
                    occupy_until_s: Some(trip.dep),
                    ..base
                };
                let mk = |t: f64| TrainRun {
                    depart_s: t,
                    occupy_until_s: Some(trip.dep.max(t + dur)),
                    ..base2.clone()
                };
                // The vehicle: the front train of those there by then, or a new one in the
                // morning stabling. A train put away later than this one leaves is not in its
                // way: taking only the last one put away, a trip early in the day found it "not
                // back there in time" and had no train (Damascus test, T4).
                let s = &self.stacks[si];
                let there = s
                    .now
                    .iter()
                    .rposition(|&v| self.vehicles[v].ready_s <= ideal && self.serves(v, trip.line));
                let need = self.line_len(trip.line);
                let fresh = s.fits(&s.morning, &|v| self.len_of(v), need) && !s.layover;
                let (slot, vehicle) = match there {
                    Some(j) => (Some(j), s.now[j]),
                    None if s.now.is_empty() || fresh => (None, self.vehicles.len()),
                    // Every train put away there arrives later and the track has no room for more
                    // overnight.
                    None => (None, usize::MAX),
                };
                // A train already there leaves once it has arrived.
                let window = match slot {
                    Some(_) => self
                        .p
                        .max_depot_shift_s
                        .min(ideal - self.vehicles[vehicle].ready_s),
                    None if vehicle == usize::MAX => -1.0,
                    None => self.p.max_depot_shift_s,
                };
                if window < 0.0 {
                    last = (
                        msg!(
                            "rail.plan.next_train_late",
                            track = self.m.tracks[track].id.clone()
                        ),
                        None,
                    );
                    continue;
                }
                let idx = self.runs.len();
                // On a track other trains run over (a platform track used for stabling), the train
                // blocks it while it stands there: since it was put away, or since the start of the
                // day. Without this, trains were planned through a terminal platform with a train
                // stabled in it, and the kernel stopped there (Damascus test, Zahira).
                let shared = self.m.tracks[track].usage == TrackUse::Running
                    || self.m.platforms.iter().any(|p| p.track == track);
                // A train of the morning stabling whose pull-out was taken back stands there
                // still from the start of the day, like a new one (Damascus test, T5: a train
                // pulled into the terminal platform it stood in, and the kernel stopped there).
                let unmoved = slot.is_some()
                    && self.stacks[si].morning.contains(&vehicle)
                    && self.vehicles[vehicle].ready_s <= 0.0;
                let prev = slot
                    .filter(|_| shared && !unmoved)
                    .map(|_| self.vehicles[vehicle].last_run);
                match self.search_time(&mk, ideal, false, window, vehicle, prev, idx) {
                    Ok((mut timing, t, prev_t)) => {
                        // A train of the morning stabling stood there from the start of the day:
                        // the track must have had room for it with the trains put away since.
                        if slot.is_none()
                            && !self.stacks[si].room_during(0.0, t, &|v| self.len_of(v), need)
                        {
                            last = (msg!("rail.plan.no_stabling_room"), None);
                            continue;
                        }
                        if shared && (slot.is_none() || unmoved) {
                            let run = mk(t);
                            let (tk, a, b) =
                                self.standing_range(track, run.routes[0], run.train.length_m);
                            let mut hold = self.range_hold(tk, a, b, 0.0, t);
                            for b in &mut hold {
                                b.train = idx;
                            }
                            if let Some(who) = self.overlaps(&hold, vehicle, None).2 {
                                last = (msg!("rail.plan.cannot_wait"), Some(who));
                                continue;
                            }
                            self.stood.insert(idx, hold.clone());
                            timing.blocking.extend(hold);
                        }
                        let s = &mut self.stacks[si];
                        s.leave(vehicle, t);
                        if let Some(j) = slot {
                            s.now.remove(j);
                            // The trains behind it can only leave after it: a later pull-out may be
                            // placed earlier in time, and took a train blocked in by this one.
                            for &w in &s.now[..j] {
                                let ve = &mut self.vehicles[w];
                                ve.ready_s = ve.ready_s.max(t);
                            }
                        } else {
                            s.morning.push(vehicle);
                            self.vehicles.push(Vehicle {
                                at: Place::Storage(track),
                                arrive_dir: Dir::Up,
                                ready_s: 0.0,
                                last_run: 0,
                            });
                            self.train_len.insert(vehicle, need);
                            self.vehicle_line.insert(vehicle, trip.line);
                        }
                        let calls = self.call_list(&[Place::Storage(track), origin], &[None, None]);
                        let pr = PlannedRun {
                            name,
                            line: trip.line,
                            kind: RunKind::PullOut,
                            direction: trip.dir,
                            vehicle,
                            planned_depart_s: ideal,
                            run: mk(t),
                            calls,
                            blocking: Vec::new(),
                        };
                        let i = self.commit(pr, timing, prev.zip(prev_t));
                        self.pulled_from
                            .insert(i, (si, slot, self.vehicles[vehicle].clone()));
                        self.vehicles[vehicle] = Vehicle {
                            at: origin,
                            arrive_dir: adir,
                            ready_s: self.runs[i].arrive_s(),
                            last_run: i,
                        };
                        return Ok((i, vehicle));
                    }
                    Err(e) => last = e,
                }
            }
        }
        Err((msg!("rail.plan.pull_out", reason = last.0), last.1))
    }

    /// Purpose: send a train to stabling after its last trip.
    /// Inputs: the vehicle; `report`: record an issue when it cannot go.
    /// Output: true when a pull-in was placed.
    pub(super) fn pull_in(&mut self, v: usize, report: bool) -> bool {
        let ve = self.vehicles[v].clone();
        let line = self.runs[ve.last_run].line;
        let lines = self.lines;
        let l = &lines[line];
        // Back the way it came, or straight on into a siding beyond the terminal's far end: only
        // turning back sent trains at one end of the line to the sidings at the other end, empty
        // along the whole line against the service (Damascus test, bug 25).
        let starts: Vec<(Dir, Vec<RouteId>)> = [ve.arrive_dir.reverse(), ve.arrive_dir]
            .into_iter()
            .map(|d| (d, departure_routes(self.m, ve.at, d)))
            .filter(|(_, r)| !r.is_empty())
            .collect();
        let mut opts: Vec<(f64, usize, FoundPath, Dir)> = Vec::new();
        for (si, s) in self.stacks.iter().enumerate() {
            if !l.stabling.contains(&self.m.tracks[s.track].id)
                || !s.fits(&s.now, &|w| self.len_of(w), self.len_of(v))
            {
                continue;
            }
            let e = 1 - self.runs[ve.last_run].direction;
            let end = [(Place::Storage(s.track), 0.0)];
            for (d, start) in &starts {
                if let Some(fp) = self.depot_path(line, e, start, &end, false) {
                    // The overnight tracks first; an end-station siding when the line has no room
                    // to reach them now (the train goes on later, see `clear_layovers`); a terminal
                    // platform last. A train put away in a platform stands there until it is next
                    // needed, often for hours between the peaks, and the platform was cheaper to
                    // reach than the siding beyond it, so T1 trains stood in the Zahira platform T2
                    // turns in from late morning to mid-afternoon (Damascus test, bug 25).
                    let in_platform = self.m.tracks[s.track].usage == TrackUse::Running
                        || self.m.platforms.iter().any(|p| p.track == s.track);
                    let c = fp.cost
                        // Between storage tracks, the one reached without running against the lines'
                        // trains (Damascus: a siding off each track of the branch). Not between
                        // terminal platforms, where trains stand until needed: there the nearer one
                        // keeps the line's trains turning (metro sample, one line between two
                        // terminals without storage: 28 trips instead of 133).
                        + if in_platform { 0.0 } else { self.depot_against_m(&fp) }
                        + if s.layover { 1.0e5 } else { 0.0 }
                        + if in_platform { 1.0e6 } else { 0.0 };
                    opts.push((c, si, fp, *d));
                }
            }
        }
        near_options(&mut opts, |o| o.2.cost, |o| &mut o.0);
        opts.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap().then(a.1.cmp(&b.1)));
        let ideal = ve.ready_s + l.turnback_s;
        let mut why = msg!("rail.plan.no_stabling_room");
        for (_, si, fp, dir) in opts {
            let track = self.stacks[si].track;
            let name = format!("{}-pi", self.runs[ve.last_run].name);
            let variants = self.depot_variants(line, &name, &fp);
            // On a track other trains run over (a terminal platform used for stabling), the train
            // blocks where it stands until it leaves again (its pull-out shortens this).
            let shared = self.m.tracks[track].usage == TrackUse::Running
                || self.m.platforms.iter().any(|p| p.track == track);
            for base in variants {
                let mk = |t: f64| TrainRun {
                    depart_s: t,
                    occupy_until_s: if shared {
                        Some(END_OF_DAY_S)
                    } else {
                        base.occupy_until_s
                    },
                    ..base.clone()
                };
                let idx = self.runs.len();
                // Later first (the train waits for a gap); if it cannot wait that
                // long in its platform, leave earlier, after a short margin.
                let found = self
                    .search_time(
                        &mk,
                        ideal,
                        true,
                        self.p.max_depot_shift_s,
                        v,
                        Some(ve.last_run),
                        idx,
                    )
                    .or_else(|_| {
                        let room = (ideal - ve.ready_s - 60.0).max(0.0);
                        self.search_time(&mk, ideal, false, room, v, Some(ve.last_run), idx)
                    });
                // Not in front of a train that leaves after it arrives: then after that train has
                // left, if the train can wait that long (overtaking test: a regional train ran 43
                // min empty to the far end of the line while the siding next to its terminal held
                // an intercity train that left 4 min after it would have come in).
                let shut_in = found.as_ref().ok().and_then(|(timing, t, _)| {
                    let arrive = t + timing.profile.total_time_s();
                    Some((arrive - t, self.stacks[si].leaves_after(arrive)?))
                });
                let found = match shut_in {
                    Some((run_s, gone))
                        if gone + 60.0 - run_s - ideal <= self.p.max_depot_shift_s =>
                    {
                        let from = gone + 60.0 - run_s;
                        let left = ideal + self.p.max_depot_shift_s - from;
                        self.search_time(&mk, from, true, left, v, Some(ve.last_run), idx)
                    }
                    _ => found,
                };
                match found {
                    Ok((timing, t, prev_t)) => {
                        // Not in front of a train that leaves after it arrives.
                        let arrive = t + timing.profile.total_time_s();
                        let st = &self.stacks[si];
                        if st.blocks_one_leaving(arrive)
                            || !st.room_during(
                                arrive,
                                f64::INFINITY,
                                &|w| self.len_of(w),
                                self.len_of(v),
                            )
                        {
                            why = msg!("rail.plan.no_stabling_room");
                            continue;
                        }
                        let calls = self.call_list(&[ve.at, Place::Storage(track)], &[None, None]);
                        let pr = PlannedRun {
                            name,
                            line,
                            kind: RunKind::PullIn,
                            direction: self.runs[ve.last_run].direction,
                            vehicle: v,
                            planned_depart_s: ideal,
                            run: mk(t),
                            calls,
                            blocking: Vec::new(),
                        };
                        let i = self.commit(pr, timing, Some(ve.last_run).zip(prev_t));
                        self.pulled_in.insert(i, si);
                        self.stacks[si].now.push(v);
                        self.stacks[si].stays.push((v, arrive, f64::INFINITY));
                        self.vehicles[v] = Vehicle {
                            at: Place::Storage(track),
                            arrive_dir: dir,
                            ready_s: self.runs[i].arrive_s(),
                            last_run: i,
                        };
                        return true;
                    }
                    Err(e) => why = e.0,
                }
            }
        }
        if report {
            self.issues.push(Issue::NotStabled {
                vehicle: v,
                at: ve.at.id(self.m),
                reason: why,
            });
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stabling_farther_than_the_longest_empty_run_comes_last() {
        let mut opts = vec![
            (1_000.0, 5.0),
            (MAX_EMPTY_RUN_M, 6.0),
            (MAX_EMPTY_RUN_M + 1.0, 1.0),
        ];
        near_options(&mut opts, |o| o.0, |o| &mut o.1);
        assert_eq!(opts[0].1, 5.0);
        assert_eq!(opts[1].1, 6.0);
        assert_eq!(opts[2].1, 1.0 + 1.0e9);
    }
}
