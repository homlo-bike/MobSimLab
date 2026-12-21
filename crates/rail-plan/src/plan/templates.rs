//! The tracks each line keeps to and its nominal run per direction, and why a line cannot run when
//! it cannot.

use std::collections::{HashMap, HashSet};

use engine_msg::{msg, Msg};
use rail_model::{Dir, PieceId, PlatformId, RouteId, TdsId};

use super::{Blocks, Planner, Trip};
use crate::blocking::route_steps;
use crate::path::{arrival_dir, departure_routes, find_path, Candidate, FoundPath, Place};

impl<'a> Planner<'a> {
    /// Purpose: choose the platforms of a line before its trips, so its two directions run on
    /// different tracks of a double track and each terminal platform leads out on the other direction's
    /// track. Chosen trip by trip, the first train of a direction takes the best platforms with no
    /// thought for the return: at Ahmad Kiftaro (Damascus T1) it arrived in the platform whose way out
    /// joins the track it came in on, so every return train met the next train coming in (bug 9).
    /// Inputs: the line. Effect: the remembered platform of each call and the terminal platforms.
    pub(super) fn seed_tracks(&mut self, line: usize) {
        let n = self.cands[line][0].len();
        if n < 2 {
            return;
        }
        let last = n - 1;
        // The detection sections a path runs over, outside its two end stations: where trains of
        // the two directions would meet.
        let sections = |pl: &Planner, p: &FoundPath| -> HashSet<TdsId> {
            let Ok(steps) = route_steps(pl.m, &p.routes) else {
                return HashSet::new();
            };
            let ends: Vec<usize> = [p.places.first(), p.places.last()]
                .iter()
                .flatten()
                .map(|x| x.range(pl.m).0)
                .collect();
            steps
                .iter()
                .map(|st| &pl.m.pieces[st.piece as usize])
                .filter(|pc| !ends.contains(&pc.track))
                .map(|pc| pc.tds)
                .collect()
        };
        let set = |pl: &mut Planner, p: &FoundPath, dir: u8| {
            for (k, x) in p.places.iter().enumerate() {
                if let Place::Platform(pid) = *x {
                    pl.set_platform(line, dir, (k + 1 < last).then_some(k + 1), pid);
                }
            }
        };
        let clear = |pl: &mut Planner| {
            pl.memory.retain(|k, _| k.0 != line);
            pl.ends.retain(|k, _| k.0 != line);
            pl.forget_paths();
        };
        // On a main line, the way back keeps off the track the way out runs on: with four-track
        // stations, both directions took the same track all the way (test line).
        let main_line = self.lines[line].priority > 0;
        let ret = |pl: &mut Planner, p: &FoundPath, dir: u8| -> Option<FoundPath> {
            let end = *p.places.last()?;
            let steps = route_steps(pl.m, &p.routes).ok()?;
            let d = arrival_dir(pl.m, &steps, end)?.reverse();
            if !main_line {
                return pl.trip_path(line, 1 - dir, end, d, &[]);
            }
            let old = pl.heads.insert(
                (line, dir),
                steps.iter().map(|st| (st.piece, st.dir)).collect(),
            );
            pl.forget_paths();
            let back = pl.trip_path(line, 1 - dir, end, d, &[]);
            match old {
                Some(h) => pl.heads.insert((line, dir), h),
                None => pl.heads.remove(&(line, dir)),
            };
            pl.forget_paths();
            back
        };
        // Outbound paths to try: the best from each first platform, and each with one of its places
        // banned (another platform at a station, or another terminal platform).
        let mut outs: Vec<FoundPath> = Vec::new();
        for (start, _) in self.candidates(line, 0, 0) {
            for d in [Dir::Up, Dir::Down] {
                let Some(first) = self.trip_path(line, 0, start, d, &[]) else {
                    continue;
                };
                for pl in first.places.clone() {
                    if let Some(alt) = self.trip_path(line, 0, start, d, &[pl]) {
                        if !outs.iter().any(|o| o.routes == alt.routes) {
                            outs.push(alt);
                        }
                    }
                }
                if !outs.iter().any(|o| o.routes == first.routes) {
                    outs.push(first);
                }
                // Each platform of the far terminal, so lines that share it can turn in different
                // ones (the third platform at Zahira was never tried).
                let far: Vec<Place> = self.cands[line][0][last]
                    .iter()
                    .map(|&p| Place::Platform(p))
                    .collect();
                for &p in &far {
                    let banned: Vec<Place> = far.iter().copied().filter(|&x| x != p).collect();
                    if let Some(alt) = self.trip_path(line, 0, start, d, &banned) {
                        if !outs.iter().any(|o| o.routes == alt.routes) {
                            outs.push(alt);
                        }
                    }
                }
            }
        }
        // Track the lines planned before run the other way: where lines share a double track,
        // each runs on the track of its travel direction. Seeded alone, Damascus T3 took the track
        // T1 and T2 ran towards Zahira on to leave it, and met their trains head on all the way
        // (all lines together: 6 of its 208 trips ran).
        let end_tracks: HashSet<usize> = [0, last]
            .iter()
            .flat_map(|&i| self.cands[line][0][i].iter())
            .flat_map(|&p| {
                let st = self.m.platforms[p as usize].station;
                self.m.stations[st as usize].platforms.clone()
            })
            .map(|p| self.m.platforms[p as usize].track)
            .collect();
        let others: HashSet<(PieceId, Dir)> = self
            .heads
            .iter()
            .filter(|(k, _)| k.0 != line)
            .flat_map(|(_, h)| h.iter().copied())
            .collect();
        let against_others = |pl: &Planner, p: &FoundPath| -> f64 {
            route_steps(pl.m, &p.routes)
                .unwrap_or_default()
                .iter()
                .filter(|st| others.contains(&(st.piece, st.dir.reverse())))
                .map(|st| &pl.m.pieces[st.piece as usize])
                .filter(|pc| !end_tracks.contains(&pc.track))
                .map(|pc| pc.length_m())
                .sum()
        };
        // The terminal platforms other lines turn in: where lines share a terminal, each turns in
        // a platform of its own while there are enough. Seeded alone, T1, T2 and T3 all turned in
        // the same platform at Zahira and never used its third (Damascus test).
        let taken: HashSet<PlatformId> = self
            .ends
            .iter()
            .filter(|(k, _)| k.0 != line)
            .map(|(_, &p)| p)
            .collect();
        let shared_ends = |p: &FoundPath| -> usize {
            match p.places.last() {
                Some(Place::Platform(x)) if taken.contains(x) => 1,
                _ => 0,
            }
        };
        // (track run against other lines in 100 m, sections shared, terminal platforms shared with
        // other lines, cost, out path, back path)
        type Seed = (u64, usize, usize, f64, FoundPath, FoundPath);
        let mut best: Option<Seed> = None;
        for out in outs {
            clear(self);
            set(self, &out, 0);
            let Some(back) = ret(self, &out, 0) else {
                continue;
            };
            set(self, &back, 1);
            let so = sections(self, &out);
            let sb = sections(self, &back);
            let mut sh = so.intersection(&sb).count();
            // The next outbound trip, from where the return ends, should run as this one does.
            match ret(self, &back, 1) {
                Some(again) => sh += sections(self, &again).intersection(&sb).count(),
                None => sh += 1000,
            }
            let cost = out.cost + back.cost;
            let against =
                ((against_others(self, &out) + against_others(self, &back)) / 100.0).floor() as u64;
            let shared = shared_ends(&out) + shared_ends(&back);
            if best
                .as_ref()
                .is_none_or(|b| (against, shared, sh, cost) < (b.0, b.1, b.2, b.3 - 1e-6))
            {
                best = Some((against, shared, sh, cost, out, back));
            }
        }
        clear(self);
        if let Some((_, _, _, _, out, back)) = best {
            set(self, &out, 0);
            set(self, &back, 1);
        }
    }

    /// Purpose: nominal running time of a line direction and the sections it blocks (start and end
    /// relative to its departure), from the best origin platform.
    /// Output: Err with why trains cannot run it when the track joins the stops but no run along it
    /// can be built or timed (a platform too short for the train, a gradient it cannot climb); Err
    /// with None when no track joins the stops.
    pub(super) fn template_run(
        &self,
        line: usize,
        dir: u8,
    ) -> Result<(f64, Blocks, Vec<RouteId>), Option<Msg>> {
        let mut best: Option<(f64, f64, Blocks, Vec<RouteId>)> = None;
        let mut why: Option<Msg> = None;
        for (pl, _) in self.candidates(line, dir, 0) {
            for d in [Dir::Up, Dir::Down] {
                let Some(path) = self.trip_path(line, dir, pl, d, &[]) else {
                    continue;
                };
                let dw = self.dwells(line, dir);
                let built = self.build_run(line, "template", &path.routes, &path.places, &dw, 0.0);
                let timed = built
                    .as_ref()
                    .map_err(|e| e.clone())
                    .and_then(|(run, _)| self.timing(run, 0));
                let t = match timed {
                    Ok(t) => t,
                    Err(e) => {
                        let stuck = built
                            .as_ref()
                            .ok()
                            .and_then(|(_, pos)| self.stuck_after(&e, pl, &path.places, pos));
                        why.get_or_insert(stuck.unwrap_or_else(|| without_run_name(e)));
                        continue;
                    }
                };
                let total = t.profile.total_time_s();
                if best.as_ref().is_none_or(|(c, _, _, _)| path.cost < *c) {
                    let blocks = t
                        .blocking
                        .iter()
                        .map(|b| (b.tds, b.start_s, b.end_s))
                        .collect();
                    best = Some((path.cost, total, blocks, path.routes.clone()));
                }
            }
        }
        best.map(|(_, t, b, r)| (t, b, r)).ok_or(why)
    }

    /// Purpose: where the track stops leading on along a line no path runs through: the furthest
    /// stop a train from the first can reach while calling at the stops before it, and the next
    /// one, which it cannot reach from there. A line whose stops each reach the next can still have
    /// none when the track trains arrive on at a station is not the one that leads on, as when the
    /// through tracks meet other station tracks at each end of a station (Syria intercity test,
    /// bug 11). Inputs: the line and direction. Output: the sentence, or None when a path does run
    /// through every stop once the line's platform choices are left aside.
    pub(super) fn track_gap(&self, line: usize, dir: u8) -> Option<Msg> {
        let cands = &self.cands[line][dir as usize];
        let stop = |pids: &[PlatformId]| -> Vec<Candidate> {
            pids.iter().map(|&p| (Place::Platform(p), 0.0)).collect()
        };
        let starts = |pids: &[PlatformId]| -> Vec<RouteId> {
            pids.iter()
                .flat_map(|&p| {
                    [Dir::Up, Dir::Down]
                        .into_iter()
                        .flat_map(move |d| departure_routes(self.m, Place::Platform(p), d))
                })
                .collect()
        };
        let name = |pids: &[PlatformId]| {
            pids.first().map_or(String::new(), |&p| {
                let st = self.m.platforms[p as usize].station;
                self.m.stations[st as usize].name.clone()
            })
        };
        let origin = starts(&cands[0]);
        // The most stops in a row a train from the first can call at.
        let mut k = 0;
        while k + 1 < cands.len() {
            let calls: Vec<Vec<Candidate>> = cands[1..=k + 1].iter().map(|c| stop(c)).collect();
            if find_path(self.m, &origin, &calls, self.p.max_routes).is_none() {
                break;
            }
            k += 1;
        }
        if k + 1 >= cands.len() {
            return None;
        }
        let (at, next) = (name(&cands[k]), name(&cands[k + 1]));
        let pair = find_path(
            self.m,
            &starts(&cands[k]),
            &[stop(&cands[k + 1])],
            self.p.max_routes,
        );
        Some(if k > 0 && pair.is_some() {
            msg!(
                "rail.plan.gap_does_not_lead_on",
                from = name(&cands[0]),
                at = at,
                next = next
            )
        } else {
            msg!("rail.plan.gap_no_track", from = at, to = next)
        })
    }

    /// Purpose: a run that stalls on a gradient, said where: the station it last left and how far
    /// beyond it. Inputs: the timing error, the origin, the places of the path and the head's stop
    /// position at each. Output: the sentence, or None for any other error.
    pub(super) fn stuck_after(
        &self,
        err: &Msg,
        origin: Place,
        places: &[Place],
        pos: &[f64],
    ) -> Option<Msg> {
        if err.key != "rail.plan.cannot_move" {
            return None;
        }
        let x: f64 = err
            .text_arg("position")?
            .trim_end_matches(" m")
            .parse()
            .ok()?;
        let k = pos.iter().take_while(|&&p| p <= x).count();
        let (from, at) = match k {
            0 => (origin, 0.0),
            _ => (places[k - 1], pos[k - 1]),
        };
        let name = |pl: Place| match pl {
            Place::Platform(p) => {
                let st = self.m.platforms[p as usize].station;
                self.m.stations[st as usize].name.clone()
            }
            Place::Storage(t) => self.m.tracks[t].id.clone(),
        };
        let distance = format!("{:.0} m", (x - at).max(0.0));
        Some(match places.get(k) {
            Some(&next) => msg!(
                "rail.plan.stalls_between",
                from = name(from),
                to = name(next),
                distance = distance
            ),
            None => msg!(
                "rail.plan.stalls_after",
                from = name(from),
                distance = distance
            ),
        })
    }

    /// Purpose: the phase of a line (ADR-0032 §3 step 4a, lines sharing track): a shift of all its
    /// departures, less than its shortest headway, so its trains run in the gaps of the lines already
    /// phased on the sections they share, instead of every line leaving its terminals at the same times.
    /// Inputs: the line's trips (unshifted), the sections each direction blocks relative to departure,
    /// and the nominal occupation of the lines phased before it. Output: the shift, s, on a 10 s grid:
    /// the least overlap (with the minimum buffer), then the smallest shift.
    pub(super) fn line_phase(
        &self,
        trips: &[Trip],
        blocks: &[Vec<(TdsId, f64, f64)>; 2],
        h: f64,
        placed: &HashMap<TdsId, Vec<(f64, f64)>>,
    ) -> f64 {
        if placed.is_empty() || !h.is_finite() || h <= 0.0 {
            return 0.0;
        }
        let shared = |d: usize| blocks[d].iter().any(|b| placed.contains_key(&b.0));
        if !shared(0) && !shared(1) {
            return 0.0;
        }
        let buf = self.p.min_buffer_s;
        let overlap = |phi: f64| -> f64 {
            let mut sum = 0.0;
            for t in trips {
                for &(tds, s0, e0) in &blocks[t.dir as usize] {
                    let Some(v) = placed.get(&tds) else { continue };
                    let (s, e) = (t.dep + phi + s0 - buf, t.dep + phi + e0 + buf);
                    // Intervals are sorted by start; none of them is longer than a run.
                    let hi = v.partition_point(|x| x.0 < e);
                    for x in v[..hi].iter().rev() {
                        if x.0 < s - 3600.0 {
                            break;
                        }
                        let o = e.min(x.1) - s.max(x.0);
                        if o > 0.0 {
                            sum += o;
                        }
                    }
                }
            }
            sum
        };
        let mut best = (overlap(0.0), 0.0);
        let mut phi = 10.0;
        while phi < h - 1e-6 && best.0 > 0.0 {
            let o = overlap(phi);
            if o < best.0 - 1e-6 {
                best = (o, phi);
            }
            phi += 10.0;
        }
        best.1
    }
}

/// Purpose: an error of the template run (run name "template") without the run name in front.
fn without_run_name(e: Msg) -> Msg {
    if e.text_arg("run") != Some("template") {
        return e;
    }
    match e.key.as_str() {
        "rail.plan.cannot_move" => msg!(
            "rail.plan.cannot_move_here",
            position = e.text_arg("position").unwrap_or_default()
        ),
        "rail.plan.run_failed" => msg!(
            "rail.plan.detail",
            detail = e.text_arg("detail").unwrap_or_default()
        ),
        _ => e,
    }
}
