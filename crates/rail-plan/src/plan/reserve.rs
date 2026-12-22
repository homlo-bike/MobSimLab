//! Holding platforms and stretches of track for standing trains, and reserving the way out of a
//! platform for the train standing in it.

use rail_model::{Dir, RouteId};

use super::{Blocker, Planner, Trip, WAY_OUT_ROUTES};
use crate::blocking::{starts_between, Blocking, TrainRun};
use crate::path::{departure_routes, find_path, FoundPath, Place};

impl<'a> Planner<'a> {
    pub(super) fn vehicle_of(&self, run: usize) -> usize {
        self.runs[run].vehicle
    }

    /// Purpose: blocking overlaps of a set of blocks with placed runs of other vehicles.
    /// Output: (required later shift, required earlier shift, worst blocker).
    pub(super) fn overlaps(
        &self,
        blocks: &[Blocking],
        vehicle: usize,
        skip: Option<usize>,
    ) -> (f64, f64, Blocker) {
        let buf = self.p.min_buffer_s;
        let mut later: f64 = 0.0;
        let mut earlier: f64 = 0.0;
        let mut who: Blocker = None;
        for b in blocks {
            let Some(v) = self.index.get(&b.tds) else {
                continue;
            };
            for &(r, s, e, follow) in v {
                if Some(r) == skip || self.vehicle_of(r) == vehicle {
                    continue;
                }
                // Two trams running the same way on sight need the section only as each comes near it.
                let (bs, s) = starts_between((b.start_s, b.follow), (s, follow));
                if bs < e + buf - 1e-6 && s < b.end_s + buf - 1e-6 {
                    let l = e + buf - bs;
                    let er = b.end_s + buf - s;
                    if l > later {
                        later = l;
                        who = Some((r, b.tds));
                    }
                    earlier = earlier.max(er);
                    if who.is_none() {
                        who = Some((r, b.tds));
                    }
                }
            }
        }
        for b in blocks {
            let Some(v) = self.reserved.get(&b.tds) else {
                continue;
            };
            for &(veh, s, e) in v {
                let holder_run = self.vehicles.get(veh).map(|x| x.last_run);
                if veh == vehicle || (skip.is_some() && holder_run == skip) {
                    continue;
                }
                if b.start_s < e + buf - 1e-6 && s < b.end_s + buf - 1e-6 {
                    let l = e + buf - b.start_s;
                    if l > later || who.is_none() {
                        later = later.max(l);
                        who = Some((holder_run.unwrap_or(usize::MAX), b.tds));
                    }
                    earlier = earlier.max(b.end_s + buf - s);
                }
            }
        }
        (later, earlier, who)
    }

    /// Purpose: reserve the first route a standing train will leave by
    /// (approach locking of its departure), so no other train is planned
    /// across its way out before it has left.
    pub(super) fn reserve(&mut self, v: usize, routes: &[RouteId], at_s: f64) {
        let line = self.runs[self.vehicles[v].last_run].line;
        self.reserve_route(v, line, routes, at_s);
    }

    /// Purpose: the routes of a path that take a train from where it stands towards its first call,
    /// short of the route into it: its way out. Leaving a terminal by a crossover takes two or three routes, and reserving only the
    /// first left the crossover free for a train coming in, which then shut the waiting train in
    /// (Damascus T4 at Moadamiyeh West, bug 25). Inputs: the path. Output: its first routes (at
    /// least one).
    pub(super) fn way_out(&self, path: &FoundPath) -> Vec<RouteId> {
        let Some(first) = path.places.first() else {
            return path.routes.iter().take(1).copied().collect();
        };
        let track = first.range(self.m).0;
        let mut out = Vec::new();
        for &r in &path.routes {
            let reaches = self.m.routes[r as usize]
                .steps
                .iter()
                .any(|st| self.m.pieces[st.piece as usize].track == track);
            // The route into the first call is the next station's business, not the way out.
            if reaches && !out.is_empty() {
                break;
            }
            out.push(r);
            if reaches || out.len() >= WAY_OUT_ROUTES {
                break;
            }
        }
        out
    }

    pub(super) fn reserve_route(&mut self, v: usize, line: usize, routes: &[RouteId], at_s: f64) {
        let run = TrainRun {
            name: "reservation".into(),
            train: self.lines[line].train.clone(),
            routes: routes.to_vec(),
            start_m: 0.0,
            depart_s: at_s,
            stops: vec![],
            stop_at_end: false,
            end_m: None,
            occupy_until_s: None,
            supplement_share: self.lines[line].supplement_share,
        };
        if let Ok(t) = self.timing(&run, 0) {
            for b in t.blocking {
                self.reserved
                    .entry(b.tds)
                    .or_default()
                    .push((v, b.start_s, b.end_s));
            }
        }
    }

    /// Purpose: choose ahead the first platform of a trip that starts with a
    /// pull-out, and reserve the platform and its way out under a placeholder.
    /// Output: the platform, if one is free.
    pub(super) fn pre_pull_out(&mut self, trip: &Trip, holder: usize) -> Option<Place> {
        let line = trip.line;
        let l = &self.lines[line];
        for (cand, _) in self.candidates(line, trip.dir, 0) {
            // Reachable from a stabling track of the line?
            let reach = self.stacks.iter().any(|s| {
                l.stabling.contains(&self.m.tracks[s.track].id)
                    && [Dir::Up, Dir::Down].iter().any(|&d| {
                        let st = departure_routes(self.m, Place::Storage(s.track), d);
                        !st.is_empty()
                            && find_path(self.m, &st, &[vec![(cand, 0.0)]], self.p.max_routes)
                                .is_some()
                    })
            });
            if !reach {
                continue;
            }
            for d in [Dir::Up, Dir::Down] {
                let Some(first) = self
                    .trip_path(line, trip.dir, cand, d, &[])
                    .map(|p| self.way_out(&p))
                else {
                    continue;
                };
                let hold =
                    self.platform_hold(cand, trip.dep - self.p.pull_out_margin_s - 60.0, trip.dep);
                if !self.way_out_free(line, &first, trip.dep)
                    || self.overlaps(&hold, usize::MAX, None).2.is_some()
                {
                    continue;
                }
                for b in hold {
                    self.reserved
                        .entry(b.tds)
                        .or_default()
                        .push((holder, b.start_s, b.end_s));
                }
                self.reserve_route(holder, line, &first, trip.dep);
                return Some(cand);
            }
        }
        None
    }

    /// Purpose: blocking of a platform's sections over an interval.
    pub(super) fn platform_hold(&self, place: Place, from_s: f64, to_s: f64) -> Vec<Blocking> {
        let (track, a, b) = place.range(self.m);
        self.range_hold(track, a, b, from_s, to_s)
    }

    /// Purpose: where a train leaving a track by `route` stands before it leaves: the stretch of
    /// the track behind the route's entry, a train length and the stop margin long.
    /// Output: (track, from chainage, to chainage).
    pub(super) fn standing_range(
        &self,
        track: usize,
        route: RouteId,
        length_m: f64,
    ) -> (usize, f64, f64) {
        let m = self.m;
        let len = m.tracks[track].length_m;
        let d = length_m + self.p.stop_margin_m;
        let st = m.routes[route as usize].steps[0];
        let p = &m.pieces[st.piece as usize];
        let (at, up) = if p.track == track {
            match st.dir {
                Dir::Up => (p.from_m, true),
                Dir::Down => (p.to_m, false),
            }
        } else {
            let ps = m.track_pieces(track);
            let b_end = ps.last().is_some_and(|&l| {
                m.neighbours(l, rail_model::End::B)
                    .iter()
                    .any(|x| x.0 == st.piece)
            });
            if b_end {
                (len, true)
            } else {
                (0.0, false)
            }
        };
        if up {
            (track, (at - d).max(0.0), at)
        } else {
            (track, at, (at + d).min(len))
        }
    }

    /// Purpose: blocking of the sections of a stretch of track for a time.
    pub(super) fn range_hold(
        &self,
        track: usize,
        a: f64,
        b: f64,
        from_s: f64,
        to_s: f64,
    ) -> Vec<Blocking> {
        let mut out: Vec<Blocking> = Vec::new();
        for &pc in self.m.track_pieces(track) {
            let p = &self.m.pieces[pc as usize];
            if p.to_m > a && p.from_m < b && !out.iter().any(|x| x.tds == p.tds) {
                out.push(Blocking {
                    train: usize::MAX,
                    route: 0,
                    tds: p.tds,
                    start_s: from_s,
                    end_s: to_s,
                    overlap: false,
                    follow: None,
                });
            }
        }
        out
    }

    /// Purpose: whether a departure route is free of other trains at a time.
    pub(super) fn way_out_free(&self, line: usize, routes: &[RouteId], at_s: f64) -> bool {
        let run = TrainRun {
            name: "probe".into(),
            train: self.lines[line].train.clone(),
            routes: routes.to_vec(),
            start_m: 0.0,
            depart_s: at_s,
            stops: vec![],
            stop_at_end: false,
            end_m: None,
            occupy_until_s: None,
            supplement_share: self.lines[line].supplement_share,
        };
        match self.timing(&run, 0) {
            Ok(t) => self.overlaps(&t.blocking, usize::MAX, None).2.is_none(),
            Err(_) => false,
        }
    }

    pub(super) fn unreserve(&mut self, v: usize) {
        for x in self.reserved.values_mut() {
            x.retain(|e| e.0 != v);
        }
    }

    /// Purpose: reserve the way out of a train that has just arrived at a terminal.
    pub(super) fn reserve_way_out(&mut self, v: usize, next: Option<&Trip>, at_s: f64) {
        let ve = self.vehicles[v].clone();
        let dir = ve.arrive_dir.reverse();
        let first = match next {
            Some(t) => self
                .trip_path(t.line, t.dir, ve.at, dir, &[])
                .map(|p| self.way_out(&p)),
            None => {
                let line = self.runs[ve.last_run].line;
                let start = departure_routes(self.m, ve.at, dir);
                self.stacks
                    .iter()
                    .filter(|s| {
                        self.lines[line]
                            .stabling
                            .contains(&self.m.tracks[s.track].id)
                    })
                    .filter_map(|s| {
                        find_path(
                            self.m,
                            &start,
                            &[vec![(Place::Storage(s.track), 0.0)]],
                            self.p.max_routes,
                        )
                    })
                    .min_by(|a, b| a.cost.partial_cmp(&b.cost).unwrap())
                    .and_then(|p| p.routes.first().copied())
                    .map(|r| vec![r])
            }
        };
        if let Some(r) = first {
            self.reserve(v, &r, at_s);
        }
    }
}
