//! Paths through the network for trips and depot runs, with the answers kept between searches,
//! and the train runs built along them.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::hash::Hash;
use std::rc::Rc;

use engine_msg::Msg;
use rail_dynamics::Stop;
use rail_model::{Dir, PieceId, PlatformId, RouteId};

use super::Planner;
use crate::blocking::{route_steps, TrainRun};
use crate::path::{
    departure_routes, find_path, find_path_costed, stop_at, Candidate, FoundPath, Place,
};

/// How much more a metre of empty run against the way the lines run costs than one with it.
const AGAINST_FACTOR: f64 = 2.0;
/// The most [`Planner::depot_against_m`] adds to a depot run's rank, m: below the gap between the
/// ranks' tiers in `depot.rs` (0.5e5) less the longest near run (`MAX_EMPTY_RUN_M`, 30 km), so it
/// orders runs within a tier and never moves one into another.
const AGAINST_CAP_M: f64 = 15_000.0;

/// What [`Planner::against_cost`] works with: the track pieces the lines' usual runs pass, with
/// the direction they run them in, the tracks with a platform, and the cost of each route asked
/// for so far.
pub(super) struct Against {
    ways: HashSet<(PieceId, Dir)>,
    stations: HashSet<usize>,
    cost: RefCell<HashMap<RouteId, f64>>,
}

impl<'a> Planner<'a> {
    /// Purpose: candidates with penalties for call `i` of a line direction.
    pub(super) fn candidates(&self, line: usize, dir: u8, i: usize) -> Vec<Candidate> {
        // Terminal platforms alternate with the turn-backs; only through calls keep a platform.
        let last = self.cands[line][dir as usize].len() - 1;
        let mem = if i == 0 {
            None
        } else if i == last {
            self.ends.get(&(line, dir)).copied()
        } else {
            self.memory.get(&(line, dir, i)).copied()
        };
        // The track the other direction stops on here: running on it too puts both directions on one
        // track of a double track, where every train meets the one coming the other way (Damascus T1).
        let other = if i == 0 || i == last {
            None
        } else {
            self.memory
                .get(&(line, 1 - dir, last - i))
                .map(|&p| self.m.platforms[p as usize].track)
        };
        self.cands[line][dir as usize][i]
            .iter()
            .enumerate()
            .map(|(rank, &pid)| {
                let mut pen = rank as f64 * self.p.alternative_penalty_m;
                match mem {
                    Some(x) if x == pid => pen = 0.0,
                    Some(_) => pen += self.p.change_penalty_m,
                    None => {}
                }
                if mem.is_none() && other == Some(self.m.platforms[pid as usize].track) {
                    pen += self.p.change_penalty_m;
                }
                (Place::Platform(pid), pen)
            })
            .collect()
    }

    /// Purpose: the service path of a trip from an origin place, with platforms banned.
    /// The search depends on the platforms the line remembers, so the answers kept in
    /// [`Planner::paths`] are dropped whenever those change ([`Planner::set_platform`]).
    pub(super) fn trip_path(
        &self,
        line: usize,
        dir: u8,
        origin: Place,
        depart_dir: Dir,
        banned: &[Place],
    ) -> Option<FoundPath> {
        let key = (line, dir, origin, depart_dir, banned.to_vec());
        kept_path(&self.paths, key, || {
            self.find_trip_path(line, dir, origin, depart_dir, banned)
        })
    }

    /// Purpose: remember the platform a line direction uses at a call (`None`: its last call, the
    /// terminal it arrives in), dropping the kept trip paths when it changes.
    pub(super) fn set_platform(
        &mut self,
        line: usize,
        dir: u8,
        call: Option<usize>,
        pid: PlatformId,
    ) {
        let old = match call {
            Some(k) => self.memory.insert((line, dir, k), pid),
            None => self.ends.insert((line, dir), pid),
        };
        if old != Some(pid) {
            self.forget_paths();
        }
    }

    /// Purpose: drop the kept trip and depot paths, after the remembered platforms changed.
    pub(super) fn forget_paths(&self) {
        self.paths.borrow_mut().clear();
        self.depot_paths.borrow_mut().clear();
    }

    /// Purpose: [`Planner::forget_paths`] after the lines' usual runs (`heads`) changed, dropping
    /// also what [`Planner::against_cost`] keeps.
    pub(super) fn forget_heads(&self) {
        self.forget_paths();
        *self.against.borrow_mut() = None;
    }

    /// Purpose: [`Planner::trip_path`] without the kept answers.
    pub(super) fn find_trip_path(
        &self,
        line: usize,
        dir: u8,
        origin: Place,
        depart_dir: Dir,
        banned: &[Place],
    ) -> Option<FoundPath> {
        let n = self.cands[line][dir as usize].len();
        let calls: Vec<Vec<Candidate>> = (1..n)
            .map(|i| {
                self.candidates(line, dir, i)
                    .into_iter()
                    .filter(|(pl, _)| !banned.contains(pl))
                    .collect()
            })
            .collect();
        // Track the other direction runs the other way costs its length again, so where two ways
        // lead out of a terminal the train takes the crossover onto its own track rather than
        // running back along the arrival track to one further on (Damascus test, bug 25).
        let against = self.heads.get(&(line, 1 - dir));
        // On a main line, track other lines run only the other way costs its length again too:
        // a train that passes stations without stopping is held to no platform there, and took
        // the track of the trains coming the other way (test line with regional, IC and ICE).
        let others = (self.lines[line].priority > 0).then(|| self.other_heads(line));
        let extra = |r: RouteId| -> f64 {
            self.m.routes[r as usize]
                .steps
                .iter()
                .filter(|st| {
                    let back = (st.piece, st.dir.reverse());
                    against.is_some_and(|a| a.contains(&back))
                        || others
                            .as_ref()
                            .is_some_and(|o| o.contains(&back) && !o.contains(&(st.piece, st.dir)))
                })
                .map(|st| self.m.pieces[st.piece as usize].length_m())
                .sum()
        };
        find_path_costed(
            self.m,
            &departure_routes(self.m, origin, depart_dir),
            &calls,
            self.p.max_routes,
            &extra,
        )
    }

    /// Purpose: the track pieces the other lines' usual runs pass, with the direction they run
    /// them in. Input: the line. Output: the pieces and directions.
    pub(super) fn other_heads(&self, line: usize) -> HashSet<(PieceId, Dir)> {
        self.heads
            .iter()
            .filter(|(k, _)| k.0 != line)
            .flat_map(|(_, h)| h.iter().copied())
            .collect()
    }

    /// Purpose: build a train run along a path.
    /// Inputs: line, path (routes and places), which places are stops with which
    /// dwell, departure time. The last place is the destination.
    /// Output: the run and the head position at each place.
    pub(super) fn build_run(
        &self,
        line: usize,
        name: &str,
        routes: &[RouteId],
        places: &[Place],
        dwell: &[Option<f64>],
        depart_s: f64,
    ) -> Result<(TrainRun, Vec<f64>), Msg> {
        let l = &self.lines[line];
        let steps = route_steps(self.m, routes)?;
        let mut pos = Vec::new();
        let mut stops = Vec::new();
        for (i, &pl) in places.iter().enumerate() {
            let x = stop_at(self.m, &steps, pl, l.train.length_m, self.p.stop_margin_m)?;
            pos.push(x);
            if i + 1 < places.len() {
                if let Some(d) = dwell[i] {
                    stops.push(Stop {
                        position_m: x,
                        dwell_s: d,
                    });
                }
            }
        }
        Ok((
            TrainRun {
                name: name.into(),
                train: l.train.clone(),
                routes: routes.to_vec(),
                start_m: 0.0,
                depart_s,
                stops,
                stop_at_end: true,
                end_m: pos.last().copied(),
                occupy_until_s: None,
                supplement_share: l.supplement_share,
            },
            pos,
        ))
    }

    /// Purpose: the path of a depot run along the line, through the platforms the line's trains use
    /// when they run the same way, so a train going to or from the depot runs on the right track behind
    /// the service trains instead of the shortest way, which can be against them (Damascus T1, bug 9).
    /// Inputs: the line, the direction `e` of travel, the routes the run can start with, the candidates
    /// for its end, and whether it ends at the end of direction `e` (a pull-out to a terminal) or starts
    /// at its start (a pull-in). Output: the path, its places being the platforms passed and then the
    /// end; the plain shortest path when no path along the line is short enough.
    pub(super) fn depot_path(
        &self,
        line: usize,
        e: u8,
        start: &[RouteId],
        end: &[Candidate],
        to_terminal: bool,
    ) -> Option<FoundPath> {
        let ends: Vec<(Place, u64)> = end.iter().map(|&(p, c)| (p, c.to_bits())).collect();
        let key = (line, e, start.to_vec(), ends, to_terminal);
        kept_path(&self.depot_paths, key, || {
            self.find_depot_path(line, e, start, end, to_terminal)
        })
    }

    /// Purpose: the extra cost of a route for an empty run: the track between stations it runs on
    /// against the way the lines' trains run there (pieces they pass only the other way), m, times
    /// [`AGAINST_FACTOR`]. Station tracks are left out: a run into or out of a terminal platform
    /// crosses to the other track there whichever way it comes.
    pub(super) fn against_cost(&self) -> impl Fn(RouteId) -> f64 + '_ {
        let kept = self.against.borrow().clone();
        let a = kept.unwrap_or_else(|| {
            let a = Rc::new(Against {
                ways: self.heads.values().flatten().copied().collect(),
                stations: self.m.platforms.iter().map(|p| p.track).collect(),
                cost: RefCell::new(HashMap::new()),
            });
            *self.against.borrow_mut() = Some(Rc::clone(&a));
            a
        });
        move |r: RouteId| -> f64 {
            if let Some(&c) = a.cost.borrow().get(&r) {
                return c;
            }
            let c = self.m.routes[r as usize]
                .steps
                .iter()
                .filter(|st| {
                    a.ways.contains(&(st.piece, st.dir.reverse()))
                        && !a.ways.contains(&(st.piece, st.dir))
                })
                .map(|st| &self.m.pieces[st.piece as usize])
                .filter(|pc| !a.stations.contains(&pc.track))
                .map(|pc| pc.length_m())
                .sum::<f64>()
                * AGAINST_FACTOR;
            a.cost.borrow_mut().insert(r, c);
            c
        }
    }

    /// Purpose: the extra cost of a depot run's path for the track it runs against the lines'
    /// trains ([`Planner::against_cost`]), m. Inputs: the path. Output: the cost, to add to its
    /// length where depot runs are ranked, at most [`AGAINST_CAP_M`].
    pub(super) fn depot_against_m(&self, fp: &FoundPath) -> f64 {
        let extra = self.against_cost();
        fp.routes
            .iter()
            .map(|&r| extra(r))
            .sum::<f64>()
            .min(AGAINST_CAP_M)
    }

    /// Purpose: [`Planner::depot_path`] without the kept answers. A path is chosen keeping off the
    /// track the lines' trains run the other way ([`Planner::against_cost`]), as long as it is not
    /// much longer than the shortest; its cost is its length and penalties without that extra cost
    /// (callers compare it with distances such as `MAX_EMPTY_RUN_M`, and add [`Planner::depot_against_m`]
    /// where they rank).
    pub(super) fn find_depot_path(
        &self,
        line: usize,
        e: u8,
        start: &[RouteId],
        end: &[Candidate],
        to_terminal: bool,
    ) -> Option<FoundPath> {
        let extra = self.against_cost();
        let real = |mut fp: FoundPath| -> FoundPath {
            fp.cost -= fp.routes.iter().map(|&r| extra(r)).sum::<f64>();
            fp
        };
        let shortest = find_path(self.m, start, &[end.to_vec()], self.p.max_routes)?;
        let limit = shortest.cost * 1.5 + 1000.0;
        let way = |calls: &[Vec<Candidate>]| -> Option<FoundPath> {
            find_path_costed(self.m, start, calls, self.p.max_routes, &extra)
                .map(real)
                .filter(|fp| fp.cost <= limit)
        };
        let last = self.cands[line][e as usize].len() - 1;
        let via: Vec<Place> = (1..last)
            .filter_map(|i| self.memory.get(&(line, e, i)).map(|&p| Place::Platform(p)))
            .collect();
        // The longest stretch of the line first.
        for k in (1..=via.len()).rev() {
            let part = if to_terminal {
                &via[via.len() - k..]
            } else {
                &via[..k]
            };
            let mut calls: Vec<Vec<Candidate>> = part.iter().map(|&p| vec![(p, 0.0)]).collect();
            calls.push(end.to_vec());
            // Along the line the other way's track only if no way along it keeps off it (bug 9: a
            // run along the line is kept before a shorter one off it).
            let plain = || {
                find_path(self.m, start, &calls, self.p.max_routes).filter(|fp| fp.cost <= limit)
            };
            if let Some(fp) = way(&calls).or_else(plain) {
                return Some(fp);
            }
        }
        // A detour of no more than half again keeps off the other direction's track; a longer one
        // holds the track longer than waiting for a gap would.
        Some(way(&[end.to_vec()]).unwrap_or(shortest))
    }

    /// Purpose: the runs a depot run can make along its path: straight through first, then stopping at
    /// the platforms it passes for the line's dwell, as a service train does, so it can follow one along
    /// the line instead of catching it up. Inputs: the line, the run's name and its path (the last place
    /// is its end). Output: the runs, without a departure time.
    pub(super) fn depot_variants(&self, line: usize, name: &str, fp: &FoundPath) -> Vec<TrainRun> {
        let end = *fp.places.last().unwrap();
        let mut out = Vec::new();
        if let Ok((plain, _)) = self.build_run(line, name, &fp.routes, &[end], &[], 0.0) {
            out.push(plain);
        }
        if fp.places.len() > 1 {
            let mut dw = vec![Some(self.lines[line].dwell_s); fp.places.len() - 1];
            dw.push(None);
            if let Ok((stopping, _)) = self.build_run(line, name, &fp.routes, &fp.places, &dw, 0.0)
            {
                out.push(stopping);
            }
        }
        out
    }

    /// Purpose: dwell per call of a trip (None = pass), destination excluded.
    pub(super) fn dwells(&self, line: usize, dir: u8) -> Vec<Option<f64>> {
        let l = &self.lines[line];
        let mut calls: Vec<_> = l.calls.iter().collect();
        if dir == 1 {
            calls.reverse();
        }
        calls[1..]
            .iter()
            .map(|c| c.stop.then(|| c.dwell_s.unwrap_or(l.dwell_s)))
            .collect()
    }
}

/// Purpose: the path kept for `key`, or the one `find` works out, kept for next time.
/// Inputs: the kept paths, the key and the search. Output: the path (None: there is none).
fn kept_path<K: Eq + Hash>(
    kept: &RefCell<HashMap<K, Option<FoundPath>>>,
    key: K,
    find: impl FnOnce() -> Option<FoundPath>,
) -> Option<FoundPath> {
    if let Some(found) = kept.borrow().get(&key) {
        return found.clone();
    }
    let found = find();
    kept.borrow_mut().insert(key, found.clone());
    found
}
