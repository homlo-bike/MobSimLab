//! The trips of each line, from its service bands, matched into the circulations of its trains.

use std::collections::{HashMap, HashSet};

use rail_model::{RouteId, TdsId};

use super::{periodic_pattern, split_into_parts, Issue, Pattern, Planner, Trip};
use crate::blocking::route_steps;
use crate::path::{FoundPath, Place};

impl<'a> Planner<'a> {
    /// Purpose: generate trips with nominal times and match them into circulations.
    pub(super) fn trips(&mut self) -> Vec<Trip> {
        let mut trips = Vec::new();
        // Nominal occupation of the lines phased so far, per section, sorted by start.
        let mut placed: HashMap<TdsId, Vec<(f64, f64)>> = HashMap::new();
        // Higher-ranked lines choose their tracks first, and the others keep to the same side.
        let mut order: Vec<usize> = (0..self.lines.len()).collect();
        order.sort_by_key(|&li| std::cmp::Reverse(self.lines[li].priority));
        for li in order {
            // A line made for a short turn is planned with the line whose trips turn short.
            if self.lines[li].short.is_some() {
                continue;
            }
            // A line whose trains reverse on the way is planned as one line over its parts.
            let (parts, reverse_s) = match self.lines[li].chain {
                Some(c) if c.part > 0 => continue,
                Some(c) => (c.parts.max(1), c.reverse_s),
                None => (1, 0.0),
            };
            let last = li + parts - 1;
            let mut t_part = vec![[0.0f64; 2]; parts];
            let mut b_part: Vec<[Vec<(TdsId, f64, f64)>; 2]> = Vec::with_capacity(parts);
            let mut failed = false;
            for part in li..=last {
                self.seed_tracks(part);
                let mut b2: [Vec<(TdsId, f64, f64)>; 2] = [Vec::new(), Vec::new()];
                for dir in 0..2u8 {
                    match self.template_run(part, dir) {
                        Ok((t, b, routes)) => {
                            t_part[part - li][dir as usize] = t;
                            b2[dir as usize] = b;
                            // The other direction's paths avoid running against this one.
                            let heads = route_steps(self.m, &routes)
                                .unwrap_or_default()
                                .iter()
                                .map(|st| (st.piece, st.dir))
                                .collect();
                            self.heads.insert((part, dir), heads);
                            self.forget_paths();
                        }
                        Err(reason) => {
                            let gap = if reason.is_none() {
                                self.track_gap(part, dir)
                            } else {
                                None
                            };
                            self.issues.push(Issue::NoPath {
                                line: self.lines[part].id.clone(),
                                direction: dir,
                                reason,
                                gap,
                            });
                            failed = true;
                        }
                    }
                }
                b_part.push(b2);
            }
            if failed {
                continue;
            }
            // The whole line: the parts one after the other, with the reversals between them
            // (the return direction from the last part to the first).
            let mut t_run = [0.0f64; 2];
            let mut blocks: [Vec<(TdsId, f64, f64)>; 2] = [Vec::new(), Vec::new()];
            // Each part's start after the trip's departure, per direction.
            let mut part_start = vec![[0.0f64; 2]; parts];
            for dir in 0..2usize {
                let order: Vec<usize> = if dir == 0 {
                    (0..parts).collect()
                } else {
                    (0..parts).rev().collect()
                };
                let mut at = 0.0;
                for (k, &j) in order.iter().enumerate() {
                    if k > 0 {
                        at += reverse_s;
                    }
                    part_start[j][dir] = at;
                    blocks[dir].extend(
                        b_part[j][dir]
                            .iter()
                            .map(|&(t, s0, e0)| (t, s0 + at, e0 + at)),
                    );
                    at += t_part[j][dir];
                }
                t_run[dir] = at;
            }
            let usable = self.short_turns(li);
            // Whether the terminal each direction ends at has only one platform trains can turn in.
            let one_platform = [
                self.turning_platforms(last, 0) == 1,
                self.turning_platforms(li, 1) == 1,
            ];
            let lines = self.lines;
            let l = &lines[li];
            let first = trips.len();
            // A line with no service in the day has no trips: its headway pattern would be
            // searched over an infinite headway (a first departure equal to the last one crashed
            // the planner).
            if l.bands.is_empty() {
                continue;
            }
            let mut k = [0usize; 2];
            // The pattern of the shortest headway; longer headways that are a
            // multiple of it run a subset of its slots, so the change between
            // periods is smooth.
            let h_min = l
                .bands
                .iter()
                .map(|b| b.headway_s)
                .fold(f64::INFINITY, f64::min);
            // Whether the two directions meet on track they share outside the end stations (a double
            // junction whose crossing move is the line's own, a single-track stretch), for a return
            // offset and headway; the pattern avoids it (Damascus T2, bug 9).
            let end_tds: HashSet<TdsId> = [self.cands[li][0].first(), self.cands[last][0].last()]
                .into_iter()
                .flatten()
                .flat_map(|c| c.iter())
                .flat_map(|&p| {
                    let st = self.m.platforms[p as usize].station;
                    self.m.stations[st as usize].platforms.clone()
                })
                .flat_map(|p| {
                    let tr = self.m.platforms[p as usize].track;
                    self.m
                        .track_pieces(tr)
                        .iter()
                        .map(|&pc| self.m.pieces[pc as usize].tds)
                })
                .collect();
            let buf = self.p.min_buffer_s;
            // The pairs of outbound and return blockings of one section outside the end stations,
            // found once: the pattern search below asks for thousands of offsets (bug 21).
            let pairs: Vec<(f64, f64, f64, f64)> = blocks[0]
                .iter()
                .filter(|b| !end_tds.contains(&b.0))
                .flat_map(|&(t0, s0, e0)| {
                    blocks[1]
                        .iter()
                        .filter(move |b| b.0 == t0)
                        .map(move |&(_, s1, e1)| (s0, e0, s1, e1))
                })
                .collect();
            let meets_at = |off: f64, e: f64, h: f64| -> bool {
                for &(s0, e0, s1, e1) in &pairs {
                    let (a0, a1) = (s0 - buf, e0 + e / 2.0 + buf);
                    let (b0, b1) = (off + s1, off + e1 + e / 2.0);
                    for k in -4..=4 {
                        let d = k as f64 * h;
                        if a0 < b1 + d && b0 + d < a1 {
                            return true;
                        }
                    }
                }
                false
            };
            let base = periodic_pattern(
                h_min,
                &[0.0],
                0.0,
                t_run[0],
                t_run[1],
                l.turnback_s,
                self.p.terminal_separation_s,
                one_platform,
                &|o, e| meets_at(o, e, h_min),
            );
            let pats: Vec<Pattern> = l
                .bands
                .iter()
                .map(|b| {
                    let ratio = b.headway_s / h_min;
                    match l.return_offset_s {
                        Some(o) => Pattern {
                            offset_s: o,
                            extra_s: 0.0,
                        },
                        None if (ratio - ratio.round()).abs() < 1e-6 => {
                            let offs: Vec<f64> = (0..ratio.round() as usize)
                                .map(|i| base.offset_s + i as f64 * h_min)
                                .collect();
                            periodic_pattern(
                                b.headway_s,
                                &offs,
                                base.extra_s,
                                t_run[0],
                                t_run[1],
                                l.turnback_s,
                                self.p.terminal_separation_s,
                                one_platform,
                                &|o, e| meets_at(o, e, b.headway_s),
                            )
                        }
                        None => periodic_pattern(
                            b.headway_s,
                            &[],
                            0.0,
                            t_run[0],
                            t_run[1],
                            l.turnback_s,
                            self.p.terminal_separation_s,
                            one_platform,
                            &|o, e| meets_at(o, e, b.headway_s),
                        ),
                    }
                })
                .collect();
            for (bi, b) in l.bands.iter().enumerate() {
                let pat = pats[bi];
                // A band runs from its start, and each direction's last departure in it keeps at
                // least half a headway (the shorter of the two) before that direction's first in
                // the next band. A band whose headway is not a multiple of the shortest has its
                // own pattern, so its last train could leave a minute or two before the next
                // band's first, and the two got in each other's way at each step of a gradual
                // start or a ramp to a peak (Damascus test, bug 25).
                let next = l
                    .bands
                    .get(bi + 1)
                    .filter(|n| (n.from_s - b.to_s).abs() < 1e-6)
                    .map(|n| (n, pats[bi + 1]));
                for dir in 0..2u8 {
                    let off = if dir == 0 { 0.0 } else { pat.offset_s };
                    let extra = pat.extra_s / 2.0;
                    let mut end = b.to_s + off - 1e-6;
                    if let Some((n, np)) = next {
                        let n_off = if dir == 0 { 0.0 } else { np.offset_s };
                        end = end.min(n.from_s + n_off - 0.5 * n.headway_s.min(b.headway_s) + 1e-6);
                    }
                    let mut t = b.from_s + off;
                    while t < end {
                        trips.push(Trip {
                            line: li,
                            dir,
                            extra_s: extra,
                            dep: t,
                            arr: t + t_run[dir as usize] + extra,
                            name: format!("{}-{}-{:03}", l.id, dir, k[dir as usize]),
                            pred: None,
                            succ: None,
                            turn_s: None,
                        });
                        k[dir as usize] += 1;
                        t += b.headway_s;
                    }
                }
            }
            let shorts = self.take_short_trips(&mut trips, first, &usable);
            // Minimum-layover matching at each terminal; at a terminal with one platform trains can
            // turn in, first in, first out (see `match_one_platform`).
            for term_dir in 0..2u8 {
                if one_platform[term_dir as usize] {
                    self.match_one_platform(&mut trips, first, term_dir);
                    continue;
                }
                // Arrivals of direction d end where direction 1 - d starts.
                let mut arr: Vec<usize> = (first..trips.len())
                    .filter(|&i| trips[i].dir == term_dir)
                    .collect();
                arr.sort_by(|&a, &b| trips[a].arr.partial_cmp(&trips[b].arr).unwrap());
                let mut dep: Vec<usize> = (first..trips.len())
                    .filter(|&i| trips[i].dir != term_dir)
                    .collect();
                dep.sort_by(|&a, &b| trips[a].dep.partial_cmp(&trips[b].dep).unwrap());
                for d in dep {
                    let td = trips[d].dep;
                    let pick = arr
                        .iter()
                        .copied()
                        .filter(|&a| {
                            trips[a].succ.is_none()
                                && trips[a].arr + l.turnback_s <= td + 1e-6
                                && td - trips[a].arr <= self.p.max_idle_s
                        })
                        .max_by(|&a, &b| trips[a].arr.partial_cmp(&trips[b].arr).unwrap());
                    if let Some(a) = pick {
                        trips[a].succ = Some(d);
                        trips[d].pred = Some(a);
                    }
                }
            }
            // Shift the whole line into the gaps of the lines before it on shared track.
            let phase = self.line_phase(&trips[first..], &blocks, h_min, &placed);
            for t in &mut trips[first..] {
                t.dep += phase;
                t.arr += phase;
            }
            for t in &trips[first..] {
                for &(tds, s0, e0) in &blocks[t.dir as usize] {
                    placed
                        .entry(tds)
                        .or_default()
                        .push((t.dep + s0, t.dep + e0));
                }
            }
            for v in placed.values_mut() {
                v.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
            }
            if parts > 1 {
                let whole = trips.split_off(first);
                trips.extend(split_into_parts(
                    &whole,
                    first,
                    li,
                    &t_part,
                    &part_start,
                    reverse_s,
                ));
            }
            self.add_short_trips(&mut trips, first, li, shorts, phase, one_platform[1]);
        }
        trips
    }

    /// Purpose: how far a path runs against the other direction of its line, on track the other
    /// direction's usual run passes the other way, outside the platforms of one station.
    /// Inputs: the line, the direction, the routes and the station. Output: the length, m.
    pub(super) fn against_m(&self, line: usize, dir: u8, routes: &[RouteId], station: u32) -> f64 {
        let Some(heads) = self.heads.get(&(line, 1 - dir)) else {
            return 0.0;
        };
        let own: HashSet<usize> = self.m.stations[station as usize]
            .platforms
            .iter()
            .map(|&p| self.m.platforms[p as usize].track)
            .collect();
        route_steps(self.m, routes)
            .unwrap_or_default()
            .iter()
            .filter(|st| heads.contains(&(st.piece, st.dir.reverse())))
            .map(|st| &self.m.pieces[st.piece as usize])
            .filter(|pc| !own.contains(&pc.track))
            .map(|pc| pc.length_m())
            .sum()
    }

    /// Purpose: how far a path runs against the other direction of its line between its first and
    /// last station, on track the other direction's usual run passes the other way. Another
    /// platform at a station with loops can lead onto the other direction's track all the way to
    /// the next station, where it meets every train coming the other way (four-track stations on
    /// a main line); such a path is no alternative to the usual one.
    /// Inputs: the line, the direction, where the path starts and the path. Output: the length, m.
    pub(super) fn against_between(
        &self,
        line: usize,
        dir: u8,
        origin: Place,
        path: &FoundPath,
    ) -> f64 {
        let none = HashSet::new();
        let heads = self.heads.get(&(line, 1 - dir)).unwrap_or(&none);
        let others = (self.lines[line].priority > 0).then(|| self.other_heads(line));
        let ends: HashSet<usize> = [Some(&origin), path.places.last()]
            .into_iter()
            .flatten()
            .filter_map(|pl| match *pl {
                Place::Platform(p) => Some(self.m.platforms[p as usize].station),
                _ => None,
            })
            .flat_map(|st| self.m.stations[st as usize].platforms.iter())
            .map(|&p| self.m.platforms[p as usize].track)
            .collect();
        route_steps(self.m, &path.routes)
            .unwrap_or_default()
            .iter()
            .filter(|st| {
                let back = (st.piece, st.dir.reverse());
                heads.contains(&back)
                    || others
                        .as_ref()
                        .is_some_and(|o| o.contains(&back) && !o.contains(&(st.piece, st.dir)))
            })
            .map(|st| &self.m.pieces[st.piece as usize])
            .filter(|pc| !ends.contains(&pc.track))
            .map(|pc| pc.length_m())
            .sum()
    }

    /// Purpose: match the arrivals of a line direction at a terminal with one platform trains can
    /// turn in to the departures back. Trains there leave in the order they came, and each must be
    /// gone before the next comes in; matched as at other terminals (the latest arrival that can
    /// make a departure), a train could wait for a later departure while the next one came into its
    /// platform, and both trips were lost (Damascus test, T4 at Moadamiyeh West).
    /// Inputs: the line's trips and the arriving direction. Effect: their successors and
    /// predecessors at that terminal; an arrival with none goes to stabling, a departure with none
    /// gets a train brought out of stabling.
    pub(super) fn match_one_platform(&self, trips: &mut [Trip], first: usize, term_dir: u8) {
        let Some(line) = trips.get(first).map(|t| t.line) else {
            return;
        };
        let tb = self.lines[line].turnback_s;
        let arr: Vec<usize> = (first..trips.len())
            .filter(|&i| trips[i].dir == term_dir)
            .collect();
        let dep: Vec<usize> = (first..trips.len())
            .filter(|&i| trips[i].dir != term_dir)
            .collect();
        self.match_in_order(trips, arr, dep, tb);
    }

    /// Purpose: match arrivals at a terminal with one platform trains can turn in to the
    /// departures back, in the order the trains come ([`Planner::match_one_platform`]).
    /// Inputs: the trips, the arrivals and departures to match, and the turn-back time, s.
    /// Effect: their successors and predecessors.
    pub(super) fn match_in_order(
        &self,
        trips: &mut [Trip],
        mut arr: Vec<usize>,
        mut dep: Vec<usize>,
        tb: f64,
    ) {
        arr.sort_by(|&a, &b| trips[a].arr.total_cmp(&trips[b].arr));
        dep.sort_by(|&a, &b| trips[a].dep.total_cmp(&trips[b].dep));
        let mut j = 0;
        for (k, &a) in arr.iter().enumerate() {
            let ta = trips[a].arr;
            while j < dep.len() && trips[dep[j]].dep < ta + tb - 1e-6 {
                j += 1;
            }
            let Some(&d) = dep.get(j) else {
                break;
            };
            let td = trips[d].dep;
            let next = arr.get(k + 1).map_or(f64::INFINITY, |&n| trips[n].arr);
            if td - ta <= self.p.max_idle_s && td <= next - self.p.min_buffer_s + 1e-6 {
                trips[a].succ = Some(d);
                trips[d].pred = Some(a);
                j += 1;
            }
        }
    }
}
