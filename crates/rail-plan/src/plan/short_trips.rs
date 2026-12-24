//! Short turns: trips of a line that turn back before its end, and the platforms where trains can
//! turn.

use std::collections::HashSet;

use rail_model::{Dir, PlatformId};

use super::{Issue, Planner, ShortTrip, Trip, AGAINST_TOLERANCE_M};
use crate::blocking::route_steps;
use crate::line::ShortTrips;
use crate::path::{arrival_dir, Place};

impl<'a> Planner<'a> {
    /// Purpose: the short turns of a line that its trains can make: the line made for each
    /// ([`crate::line::LineSpec::short`]) with usable trips, a path each way, and a platform at its station
    /// where trains can come in and leave back the way they came. A short turn whose station has
    /// none is reported ([`Issue::NoTurnTrack`]), and its trips run the whole line.
    /// Inputs: the line. Output: per usable short turn, its line and running time each way, s.
    pub(super) fn short_turns(&mut self, li: usize) -> Vec<(usize, [f64; 2])> {
        let lines = self.lines;
        let mut out = Vec::new();
        for s in 0..lines.len() {
            let Some(short) = lines[s].short.filter(|x| x.of == li) else {
                continue;
            };
            if !short.trips.usable() {
                continue;
            }
            // The short trips keep to the tracks the whole line's trains run on each way.
            for dir in 0..2u8 {
                let heads = self.heads.get(&(li, dir)).cloned().unwrap_or_default();
                self.heads.insert((s, dir), heads);
            }
            self.forget_heads();
            // They turn only in the platforms trains can turn in.
            let turn = self.turn_platforms(s, li);
            let mut ok = !turn.is_empty();
            let mut t_s = [0.0f64; 2];
            if ok {
                let n = self.cands[s][0].len();
                self.cands[s][0][n - 1] = turn.clone();
                self.cands[s][1][0] = turn;
                self.seed_tracks(s);
                self.forget_paths();
                for dir in 0..2u8 {
                    match self.template_run(s, dir) {
                        Ok((t, _, _)) => t_s[dir as usize] = t,
                        Err(_) => ok = false,
                    }
                }
            }
            if ok {
                out.push((s, t_s));
            } else {
                let station = self.cands[s][0]
                    .last()
                    .and_then(|c| c.first())
                    .map(|&p| {
                        let st = self.m.platforms[p as usize].station;
                        self.m.stations[st as usize].name.clone()
                    })
                    .unwrap_or_default();
                self.issues.push(Issue::NoTurnTrack {
                    line: lines[li].id.clone(),
                    station,
                });
            }
        }
        out
    }

    /// Purpose: where the trains of a short turn's line can turn at its last station: the platforms
    /// there that trains come into on the way out and leave from back the way they came, neither
    /// way running against the other direction for more than a crossover's length outside the
    /// station, on the track the whole line's trains use: trains would otherwise run back on the
    /// track the trains behind them come in on.
    /// Inputs: the short turn's line and the whole line, with the whole line's paths worked out
    /// ([`Planner::template_run`]). Output: the platforms trains can turn in.
    pub(super) fn turn_platforms(&self, s: usize, li: usize) -> Vec<PlatformId> {
        let Some(last) = self.cands[s][0].last() else {
            return Vec::new();
        };
        let st = self.m.platforms[last[0] as usize].station;
        let origins: Vec<Place> = self.candidates(s, 0, 0).into_iter().map(|c| c.0).collect();
        last.iter()
            .copied()
            .filter(|&p| {
                let end = Place::Platform(p);
                let banned: Vec<Place> = last
                    .iter()
                    .filter(|&&x| x != p)
                    .map(|&x| Place::Platform(x))
                    .collect();
                origins.iter().any(|&o| {
                    [Dir::Up, Dir::Down].into_iter().any(|d| {
                        let Some(path) = self.trip_path(s, 0, o, d, &banned) else {
                            return false;
                        };
                        if self.against_m(li, 0, &path.routes, st) > AGAINST_TOLERANCE_M {
                            return false;
                        }
                        let Some(a) = route_steps(self.m, &path.routes)
                            .ok()
                            .and_then(|steps| arrival_dir(self.m, &steps, end))
                        else {
                            return false;
                        };
                        self.trip_path(s, 1, end, a.reverse(), &[])
                            .is_some_and(|back| {
                                self.against_m(li, 1, &back.routes, st) <= AGAINST_TOLERANCE_M
                            })
                    })
                })
            })
            .collect()
    }

    /// Purpose: take the trips that turn short out of a line's trips, before they are matched.
    /// The Nth departure from the first terminal (every 2nd to 4th, or a share spread evenly) takes
    /// the first short turn that picks it, and the Nth return trip is not run: its train is the
    /// short trip's, coming back from the turn. In a short turn's window, an extra short trip leaves
    /// half a headway after each departure (when that is still in the window).
    /// Inputs: the day's trips (the line's from `first`), the usable short turns ([`Planner::
    /// short_turns`]).
    /// Output: the short trips to add ([`Planner::add_short_trips`]); the trips they replace are
    /// gone from `trips`.
    pub(super) fn take_short_trips(
        &self,
        trips: &mut Vec<Trip>,
        first: usize,
        usable: &[(usize, [f64; 2])],
    ) -> Vec<ShortTrip> {
        let mut out: Vec<ShortTrip> = Vec::new();
        if usable.is_empty() {
            return out;
        }
        let lines = self.lines;
        let by_dep = |dir: u8, trips: &[Trip]| {
            let mut v: Vec<usize> = (first..trips.len())
                .filter(|&i| trips[i].dir == dir)
                .collect();
            v.sort_by(|&a, &b| trips[a].dep.total_cmp(&trips[b].dep));
            v
        };
        let outs = by_dep(0, trips);
        let backs = by_dep(1, trips);
        let Some(id) = outs.first().map(|&i| lines[trips[i].line].id.clone()) else {
            return out;
        };
        let trips_of = |s: usize| lines[s].short.map(|x| x.trips);
        let mut gone: HashSet<usize> = HashSet::new();
        for (n, &i) in outs.iter().enumerate() {
            let Some(&(s, t_s)) = usable
                .iter()
                .find(|(s, _)| trips_of(*s).is_some_and(|t| t.takes(n)))
            else {
                continue;
            };
            let back = backs.get(n).copied();
            gone.insert(i);
            gone.extend(back);
            out.push(ShortTrip {
                line: s,
                run_s: t_s,
                dep: trips[i].dep,
                out_name: trips[i].name.clone(),
                back_name: back
                    .map_or_else(|| format!("{id}-1-s{n:03}"), |b| trips[b].name.clone()),
            });
        }
        let mut x = 0;
        for &(s, t_s) in usable {
            let Some(ShortTrips::Window { from_s, to_s }) = trips_of(s) else {
                continue;
            };
            for w in outs.windows(2) {
                let (a, b) = (trips[w[0]].dep, trips[w[1]].dep);
                let at = a + ((b - a) / 2.0).round();
                if a >= from_s && at < to_s && !out.iter().any(|t| (t.dep - at).abs() < 1.0) {
                    out.push(ShortTrip {
                        line: s,
                        run_s: t_s,
                        dep: at,
                        out_name: format!("{id}-0-x{x:03}"),
                        back_name: format!("{id}-1-x{x:03}"),
                    });
                    x += 1;
                }
            }
        }
        let tail: Vec<Trip> = trips
            .split_off(first)
            .into_iter()
            .enumerate()
            .filter(|(j, _)| !gone.contains(&(first + j)))
            .map(|(_, t)| t)
            .collect();
        trips.extend(tail);
        out
    }

    /// Purpose: add a line's short trips, out to the turn and back, the train going straight back
    /// after the line's turn-back time, and match the trains at the first terminal again with
    /// the short trips in: a train back from a short turn takes a departure left without a train,
    /// and a short trip takes a train left standing there.
    /// Inputs: the day's trips (the line's from `first`, matched), the line, its short trips
    /// ([`Planner::take_short_trips`]) and the line's phase, s. Effect: the trips added and linked.
    pub(super) fn add_short_trips(
        &self,
        trips: &mut Vec<Trip>,
        first: usize,
        li: usize,
        shorts: Vec<ShortTrip>,
        phase: f64,
        one_platform: bool,
    ) {
        if shorts.is_empty() {
            return;
        }
        let lines = self.lines;
        for t in shorts {
            let tb = lines[t.line].turnback_s;
            let dep = t.dep + phase;
            let arr = dep + t.run_s[0];
            // Straight back: a train standing longer in a platform trains run through holds up
            // the trains behind it.
            let back = arr + tb;
            let o = trips.len();
            trips.push(Trip {
                line: t.line,
                dir: 0,
                extra_s: 0.0,
                dep,
                arr,
                name: t.out_name,
                pred: None,
                succ: Some(o + 1),
                turn_s: None,
            });
            trips.push(Trip {
                line: t.line,
                dir: 1,
                extra_s: 0.0,
                dep: back,
                arr: back + t.run_s[1],
                name: t.back_name,
                pred: Some(o),
                succ: None,
                turn_s: Some(tb),
            });
        }
        let ours = |t: &Trip| t.line == li || lines[t.line].short.is_some_and(|x| x.of == li);
        let tb = lines[li].turnback_s;
        if one_platform {
            // Trains leave the one platform in the order they came: matched again from the start.
            for a in first..trips.len() {
                if let Some(d) = trips[a].succ {
                    if ours(&trips[a]) && trips[a].dir == 1 && trips[d].dir == 0 {
                        trips[a].succ = None;
                        trips[d].pred = None;
                    }
                }
            }
            let arr: Vec<usize> = (first..trips.len())
                .filter(|&i| ours(&trips[i]) && trips[i].dir == 1 && trips[i].succ.is_none())
                .collect();
            let dep: Vec<usize> = (first..trips.len())
                .filter(|&i| {
                    ours(&trips[i])
                        && trips[i].dir == 0
                        && trips[i].pred.is_none()
                        && trips[i].turn_s.is_none()
                })
                .collect();
            self.match_in_order(trips, arr, dep, tb);
            return;
        }
        let mut arr: Vec<usize> = (first..trips.len())
            .filter(|&i| ours(&trips[i]) && trips[i].dir == 1 && trips[i].succ.is_none())
            .collect();
        arr.sort_by(|&a, &b| trips[a].arr.total_cmp(&trips[b].arr));
        let mut dep: Vec<usize> = (first..trips.len())
            .filter(|&i| {
                ours(&trips[i])
                    && trips[i].dir == 0
                    && trips[i].pred.is_none()
                    && trips[i].turn_s.is_none()
            })
            .collect();
        dep.sort_by(|&a, &b| trips[a].dep.total_cmp(&trips[b].dep));
        for d in dep {
            let td = trips[d].dep;
            let pick = arr
                .iter()
                .copied()
                .filter(|&a| {
                    trips[a].succ.is_none()
                        && trips[a].arr + tb <= td + 1e-6
                        && td - trips[a].arr <= self.p.max_idle_s
                })
                .max_by(|&a, &b| trips[a].arr.total_cmp(&trips[b].arr));
            if let Some(a) = pick {
                trips[a].succ = Some(d);
                trips[d].pred = Some(a);
            }
        }
    }

    /// Purpose: how many platforms of the terminal a line direction ends at its trains can turn in:
    /// reach on the way in and leave from on the way back. Moadamiyeh West (Damascus T4) has two
    /// platforms, but its crossover lets arriving trams reach only one of them.
    /// Inputs: the line and the arriving direction. Output: the count (0 when none is found).
    pub(super) fn turning_platforms(&self, line: usize, dir: u8) -> usize {
        let ends = &self.cands[line][dir as usize];
        let Some(last) = ends.last() else {
            return 0;
        };
        let st = self.m.platforms[last[0] as usize].station;
        let origins: Vec<Place> = self
            .candidates(line, dir, 0)
            .into_iter()
            .map(|c| c.0)
            .collect();
        last.iter()
            .filter(|&&p| {
                let banned: Vec<Place> = last
                    .iter()
                    .filter(|&&x| x != p)
                    .map(|&x| Place::Platform(x))
                    .collect();
                origins.iter().any(|&o| {
                    [Dir::Up, Dir::Down].into_iter().any(|d| {
                        let Some(path) = self.trip_path(line, dir, o, d, &banned) else {
                            return false;
                        };
                        let end = Place::Platform(p);
                        if self.against_m(line, dir, &path.routes, st) > AGAINST_TOLERANCE_M {
                            return false;
                        }
                        let Some(a) = route_steps(self.m, &path.routes)
                            .ok()
                            .and_then(|st| arrival_dir(self.m, &st, end))
                        else {
                            return false;
                        };
                        self.trip_path(line, 1 - dir, end, a.reverse(), &[])
                            .is_some()
                    })
                })
            })
            .count()
    }
}
