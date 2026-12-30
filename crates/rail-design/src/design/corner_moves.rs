//! Corner moves that lift a track's tight curves to a target speed: for each curve below the radius its
//! speed needs (most often one squeezed between corner points too close together to fit it, or a corner that
//! turns too sharply for any curve), the engine tries moving that corner point and its neighbours by at most
//! a set distance, and the radii the planner set, with the track's own curve fitting (`alignment::vertex_fit`,
//! `alignment::squeeze`), and keeps the moves that lift the curve without making another curve of the track
//! tighter. Nothing is saved: the answer is the track's corner points as `change_rail_track` takes them.

use super::anchors::{continued_ends, resolve};
use super::Design;
use crate::alignment::{
    curve_speed, fit, min_radius, radius_for_speed, squeeze, vertex_fit, Curve, FitInput, TrackGeo,
    VertexFit, VertexInfo, VertexKind,
};
use crate::geom::{nearest, poly_cross, BBox, P2};
use crate::model::{Bed, Level, Track, TrackUse};
use crate::params::defaults;
use crate::street::Street;
use crate::street_running::{corner_half_widths, corner_streets, CornerStreets};
use serde::{Deserialize, Serialize};

/// Farthest a corner point may move by default, m.
pub const DEFAULT_MAX_MOVE_M: f64 = 50.0;
/// Farthest a corner point may move at all, m.
pub const MAX_MOVE_M: f64 = 500.0;
/// Most tracks one answer proposes changes for (apply_rail_changes takes 50 changes in one call).
pub const MAX_TRACKS: usize = 50;
/// Corners on each side of a moved one whose curves a candidate move is judged on: a move changes the
/// curves of the corner and its two neighbours, and their room passes on along tight stretches.
const WINDOW: usize = 8;
/// Rounds of moves tried for each tight curve.
const ROUNDS: usize = 6;
/// Directions a corner is tried in.
const DIRECTIONS: usize = 16;
/// Distances tried in each direction, as shares of the farthest move.
const REACH: [f64; 7] = [0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 1.0];
/// What a metre of moving costs in the search's score: small, so that of two moves that do as well the
/// shorter wins.
const COST_PER_M: f64 = 0.0005;
/// What changing a corner's radius costs in the score.
const COST_RADIUS: f64 = 0.01;
/// How far from where a curve was accepted its track's nearest bend is still matched to the acceptance, m: the
/// value the checks use (`findings::ACCEPTED_CURVE_MOVED_M`).
const ACCEPTED_CURVE_MOVED_M: f64 = 300.0;
/// How far along the track from a crossing the changes made a tight curve is held for it, m.
const CROSSED_NEAR_M: f64 = 1500.0;
/// How far beyond the stretch a corner's change can reshape a switch still holds the corner where it is, m.
const HOLD_CLEAR_M: f64 = 20.0;
/// The stretch of track a diamond crossing holds on each side of where the tracks cross, m.
const CROSSING_HALF_M: f64 = 10.0;
/// What making another curve of the track tighter than it was (and than the target) costs: far more than all
/// the tight curves lifted are worth, so no move trades one curve for another.
const COST_WORSE: f64 = 1000.0;
/// A curve this close to its target radius reaches it (the checks' own margin).
const MARGIN: f64 = 0.995;

/// What to look for.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct CornerMoveAsk {
    /// The tracks to look at; none: every track (with `area`, those with a tight curve in it).
    #[serde(default)]
    pub tracks: Option<Vec<u32>>,
    /// Only curves at corner points inside this box, `[west, south, east, north]` in degrees.
    #[serde(default)]
    pub area: Option<[f64; 4]>,
    /// Farthest a corner point may move, m (default [`DEFAULT_MAX_MOVE_M`]).
    #[serde(default)]
    pub max_move_m: Option<f64>,
    /// The speed the curves should allow, km/h; none: the speed each track is checked against (its own
    /// speed from OSM for an existing railway kept as it is, else the mode's design speed).
    #[serde(default)]
    pub target_speed_kmh: Option<f64>,
}

/// A tight curve, as it is and as the moves leave it.
#[derive(Debug, Clone, Serialize)]
pub struct CurveFix {
    /// The corner point it is at, from 0 in the track's corner points.
    pub corner: usize,
    /// Where that corner point is now, [longitude, latitude].
    pub lonlat: [f64; 2],
    /// The radius the target speed needs, m.
    pub target_radius_m: f64,
    /// Its radius now, m (null where the corner turns too sharply for a curve).
    pub radius_m: Option<f64>,
    /// Its speed now, km/h.
    pub speed_kmh: Option<f64>,
    /// Whether it is squeezed now: its corner points are too close together for the radius it asks for.
    pub squeezed: bool,
    /// Its radius after the changes, m.
    pub new_radius_m: Option<f64>,
    /// Its speed after the changes, km/h.
    pub new_speed_kmh: Option<f64>,
    /// Whether it reaches the target radius after the changes.
    pub reached: bool,
    /// What keeps its corner point, or a neighbour it needs, where it is: something fixed to the track on the
    /// stretch a change there would reshape (`switch`, `slip`, `crossing`, `structure`, `single_track`,
    /// `track_end`); none when nothing does.
    pub held_by: Option<&'static str>,
}

/// A corner point moved.
#[derive(Debug, Clone, Serialize)]
pub struct CornerMove {
    /// The corner point, from 0.
    pub corner: usize,
    /// Where it is, [longitude, latitude].
    pub from: [f64; 2],
    /// Where it goes.
    pub to: [f64; 2],
    /// How far, m.
    pub moved_m: f64,
}

/// A corner point's radius changed.
#[derive(Debug, Clone, Serialize)]
pub struct RadiusChange {
    /// The corner point, from 0.
    pub corner: usize,
    /// Its radius now, m (null: the design's).
    pub from: Option<f64>,
    /// Its radius after the change, m.
    pub to: f64,
}

/// A corner point as change_rail_track's `corners` take it.
#[derive(Debug, Clone, Serialize)]
pub struct CornerOut {
    /// [longitude, latitude].
    pub lonlat: [f64; 2],
    /// Its radius, m; null: the design's.
    pub radius_m: Option<f64>,
    /// Its transitions, m; null: the design's.
    pub transition_m: Option<f64>,
    /// Its level; null: the track's.
    pub level: Option<Level>,
}

/// What the search proposes for one track.
#[derive(Debug, Clone, Serialize)]
pub struct TrackCornerMoves {
    /// The track's id.
    pub track: u32,
    /// The speed its curves were lifted to, km/h.
    pub target_speed_kmh: f64,
    /// Its tight curves, as they are and as the changes leave them.
    pub curves: Vec<CurveFix>,
    /// The corner points moved.
    pub moves: Vec<CornerMove>,
    /// The corner points whose radius changes.
    pub radius_changes: Vec<RadiusChange>,
    /// Other curves of the track that come out tighter than they were (none when the search could help it):
    /// look at them before applying.
    pub tighter: Vec<CurveFix>,
    /// All the track's corner points after the changes, for change_rail_track (it replaces them all); none
    /// when nothing would change.
    pub corners: Option<Vec<CornerOut>>,
}

/// The search's answer.
#[derive(Debug, Clone, Serialize)]
pub struct CornerMoves {
    /// The tracks with a tight curve, at most [`MAX_TRACKS`], each with what would lift it.
    pub tracks: Vec<TrackCornerMoves>,
    /// Tracks asked for that could not be looked at, with why.
    pub skipped: Vec<(u32, String)>,
    /// More tracks have tight curves than one answer holds: ask again for these.
    pub more_tracks: Vec<u32>,
}

/// One track's polygon as the search changes it.
#[derive(Clone)]
struct State {
    verts: Vec<P2>,
    radii: Vec<Option<f64>>,
    /// Each corner's curve before the squeeze; None for the ends and straight corners.
    info: Vec<Option<VertexInfo>>,
    /// Corners that turn too sharply for a curve.
    sharp: Vec<bool>,
}

impl Design {
    /// Purpose: propose corner moves of at most `max_move_m` (and radius changes) that lift the tight curves
    /// of the tracks asked for (or of every track, or of those with a tight curve in the box) to the target
    /// speed, without making any other curve of the track tighter.
    /// Output: for each track with a tight curve, the curves before and after, the moves, and the track's
    /// corner points as change_rail_track takes them. Nothing is changed.
    pub fn corner_moves(&self, ask: &CornerMoveAsk, streets: &[Street]) -> CornerMoves {
        let max_move = ask
            .max_move_m
            .filter(|m| m.is_finite())
            .unwrap_or(DEFAULT_MAX_MOVE_M)
            .clamp(0.0, MAX_MOVE_M);
        let mut out = CornerMoves {
            tracks: Vec::new(),
            skipped: Vec::new(),
            more_tracks: Vec::new(),
        };
        let mut ids: Vec<u32> = match &ask.tracks {
            Some(ids) => ids.clone(),
            None => self.tracks.iter().map(|g| g.id).collect(),
        };
        // Each track once, in the order asked.
        let mut seen = std::collections::BTreeSet::new();
        ids.retain(|id| seen.insert(*id));
        let corners = corner_streets(streets, &self.proj);
        let corners = (!streets.is_empty()).then_some(&corners);
        for id in ids {
            // Past the most one answer holds, a track is only looked at for whether it has a tight curve.
            let full = out.tracks.len() < MAX_TRACKS;
            match self.track_corner_moves(id, ask, max_move, corners, full) {
                Ok(None) => {}
                Ok(Some(r)) if full => out.tracks.push(r),
                Ok(Some(r)) => out.more_tracks.push(r.track),
                Err(why) if ask.tracks.is_some() => out.skipped.push((id, why)),
                Err(_) => {}
            }
        }
        out
    }

    /// Purpose: [`Design::corner_moves`] for one track. Output: None when it has no tight curve (in the box);
    /// Err with why when it cannot be looked at.
    fn track_corner_moves(
        &self,
        id: u32,
        ask: &CornerMoveAsk,
        max_move: f64,
        streets: Option<&CornerStreets>,
        full: bool,
    ) -> Result<Option<TrackCornerMoves>, String> {
        let t = self
            .network
            .track(id)
            .ok_or_else(|| format!("track {id} is not in the railway"))?;
        let g = self
            .track(id)
            .ok_or_else(|| format!("track {id} is not built (its start joins nothing that is)"))?;
        if t.usage == TrackUse::Storage {
            return Err(format!(
                "track {id} is a storage track: its curves follow its turnouts, not a speed"
            ));
        }
        let mode = self.track_modes.get(&id).copied().unwrap_or(self.mode);
        let p = self.modes.get(&mode).unwrap_or(&self.params);
        let embedded = match t.bed {
            Bed::Embedded => true,
            Bed::Ballast => false,
            Bed::Auto => mode.street_running(),
        };
        let storage_radius = defaults()
            .switch(&p.default_turnout)
            .and_then(|s| s.radius_m)
            .unwrap_or(p.min_radius_m);
        // The track's anchors as the build resolved them (the built track keeps them eased out of a curved
        // station, which a fit would ease again), and a free end carrying on another track's as the build does.
        let start = resolve(&t.start, &self.stations, &self.switches).unwrap_or(g.start);
        let end = match &t.end {
            Some(a) => resolve(a, &self.stations, &self.switches).or(g.end),
            None => None,
        };
        let (start, end, own) = continued_ends(&self.network, t, start, end, &self.tracks);
        let built = own.as_ref().unwrap_or(t);
        // The room a curve has at a street corner, as the build gives it (O80).
        let half_widths = match streets {
            Some(c) if embedded && mode.street_running() => corner_half_widths(built, p, c),
            _ => Vec::new(),
        };
        let inp = FitInput {
            track: built,
            start,
            end,
            params: p,
            storage_radius,
            embedded,
            keep_clear: &[],
            street_half_width: &half_widths,
        };
        let (target_speed, target) =
            match ask.target_speed_kmh.filter(|v| v.is_finite() && *v > 0.0) {
                Some(v) => {
                    let v = v.min(p.design_speed_kmh);
                    (v, radius_for_speed(v, p, embedded))
                }
                None => {
                    let r = min_radius(&inp);
                    (curve_speed(r, p, embedded).speed_kmh, r)
                }
            };
        let n = g.verts.len();
        if n < 3 {
            return Ok(None);
        }
        let radius_of = |i: usize, t: &Track| match g.kinds[i] {
            VertexKind::Pi => g.pi_of[i]
                .and_then(|j| t.points.get(j))
                .and_then(|q| q.radius_m),
            VertexKind::LeadStart => t.radius_start_m,
            VertexKind::LeadEnd => t.radius_end_m,
            _ => None,
        };
        let pis = &g.pi_of;
        let base = state(
            &inp,
            g.verts.clone(),
            (0..n).map(|i| radius_of(i, built)).collect(),
            pis,
        );
        let base_r = fitted(&base);
        let inside = |q: P2| match ask.area {
            None => true,
            Some([w, s, e, nn]) => {
                let [lon, lat] = self.proj.to_lonlat(q);
                lon >= w && lon <= e && lat >= s && lat <= nn
            }
        };
        // The curves the planner accepted as they are (a speed limit on an existing line, most often): their
        // corners, each the track's bend nearest to where it was accepted, as the checks match them.
        let accepted = self.accepted_corners(id, g);
        let targets: Vec<usize> = (1..n - 1)
            .filter(|&i| g.kinds[i] == VertexKind::Pi && g.pi_of[i].is_some())
            .filter(|&i| !accepted.contains(&i))
            .filter(|&i| base.sharp[i] || base_r[i].is_some_and(|r| r < target * MARGIN))
            .filter(|&i| inside(g.verts[i]))
            .collect();
        if targets.is_empty() {
            return Ok(None);
        }
        if !full {
            return Ok(Some(TrackCornerMoves {
                track: id,
                target_speed_kmh: target_speed,
                curves: Vec::new(),
                moves: Vec::new(),
                radius_changes: Vec::new(),
                tighter: Vec::new(),
                corners: None,
            }));
        }
        // A corner stays where it is, with its radius, when something fixed to the track by its chainage stands
        // on the stretch a change of it can reshape (the curves of the corner and its neighbours at their full
        // radius, as far again as it may move): a switch or slip (a curve moved under a turnout or a crossover
        // puts it on a curve or in the spread towards the platforms, Syria test 30 Dec 2026), a diamond crossing,
        // a bridge or tunnel, a single-track stretch of a double track, or an end another track carries on from.
        let mut fixed = self.fixed_on(id, t, g);
        // An accepted curve stays as it is too: reshaped, it is matched to its acceptance no more and stands as
        // an error again (live Syria railway, 30 Dec 2026).
        for &k in &accepted {
            let t = base.info[k].as_ref().map_or(0.0, |v| v.tangent);
            fixed.push(([g.vert_s[k] - t, g.vert_s[k] + t], "accepted_curve"));
        }
        let reach = |k: usize| {
            let t = base.info[k].as_ref().map_or(0.0, |v| v.tangent);
            let r = t + max_move + HOLD_CLEAR_M;
            [g.vert_s[k] - r, g.vert_s[k] + r]
        };
        let held_by: Vec<Option<&'static str>> = (0..n)
            .map(|i| {
                (i.saturating_sub(1)..=(i + 1).min(n - 1)).find_map(|k| {
                    let [a, b] = reach(k);
                    fixed
                        .iter()
                        .find(|([s0, s1], _)| *s1 >= a && *s0 <= b)
                        .map(|(_, what)| *what)
                })
            })
            .collect();
        let held: Vec<bool> = held_by.iter().map(Option::is_some).collect();
        // Search with every tight curve, then without those the moves cannot lift to the target (a curve
        // moved but left short would lose its acceptance and stand as an error again) or that left another
        // curve tighter in the track's full fit, until what remains is lifted.
        let mut active = vec![false; n];
        for &i in &targets {
            active[i] = true;
        }
        let mut s = base.clone();
        for _ in 0..5 {
            if !active.contains(&true) {
                break;
            }
            let found = search(&inp, g, &base, &base_r, &active, &held, target, max_move);
            let after = self.changed(g, &inp, &base, &found).1;
            let short: Vec<usize> = (0..n)
                .filter(|&i| {
                    active[i] && g.pi_of[i].is_some_and(|j| !reached_in(&after, j, target))
                })
                .collect();
            let tighter = tighter_in(g, &after, &active, target);
            let crossed = self.new_crossings(g, &after);
            if short.is_empty() && tighter.is_empty() && crossed.is_empty() {
                s = found;
                break;
            }
            let before = active.iter().filter(|a| **a).count();
            for i in short {
                active[i] = false;
            }
            // The tight curves near a curve the changes left tighter; failing those, the nearest to it.
            for &k in &tighter {
                let near: Vec<usize> = (0..n)
                    .filter(|&i| active[i] && i.abs_diff(k) <= WINDOW)
                    .collect();
                let nearest = (0..n).filter(|&i| active[i]).min_by_key(|&i| i.abs_diff(k));
                for i in near.into_iter().chain(nearest) {
                    active[i] = false;
                }
            }
            // The tight curves near where the changed track now crosses another (a move towards a track
            // alongside made a diamond too flat to build, live Syria railway, 30 Dec 2026); failing those, the
            // nearest to it.
            for &c in &crossed {
                let near: Vec<usize> = (0..n)
                    .filter(|&i| active[i] && (g.vert_s[i] - c).abs() <= CROSSED_NEAR_M)
                    .collect();
                let nearest = (0..n)
                    .filter(|&i| active[i])
                    .min_by(|&a, &b| (g.vert_s[a] - c).abs().total_cmp(&(g.vert_s[b] - c).abs()));
                for i in near.into_iter().chain(nearest) {
                    active[i] = false;
                }
            }
            if active.iter().filter(|a| **a).count() == before {
                break;
            }
        }
        Ok(Some(self.answer(
            t,
            g,
            &inp,
            target_speed,
            target,
            &targets,
            &held_by,
            &base,
            &s,
        )))
    }

    /// Purpose: the track's planner's points with the search's moves and radius changes, and its full fit.
    /// Output: the changed track, its fit, the moves and the radius changes.
    fn changed(
        &self,
        g: &TrackGeo,
        inp: &FitInput,
        base: &State,
        s: &State,
    ) -> (Track, TrackGeo, Vec<CornerMove>, Vec<RadiusChange>) {
        let ll = |q: P2| self.ll(q);
        // The track as the build fits it (a free end carrying on another track's takes that track's leads):
        // its corner points are the drawing's own.
        let mut changed = inp.track.clone();
        let mut moves = Vec::new();
        let mut radius_changes = Vec::new();
        for i in 0..g.verts.len() {
            let Some(j) = g.pi_of[i].filter(|_| g.kinds[i] == VertexKind::Pi) else {
                continue;
            };
            let Some(q) = changed.points.get_mut(j) else {
                continue;
            };
            let moved = s.verts[i].dist(g.verts[i]);
            if moved >= 0.01 {
                q.x = s.verts[i].x;
                q.y = s.verts[i].y;
                moves.push(CornerMove {
                    corner: j,
                    from: ll(g.verts[i]),
                    to: ll(s.verts[i]),
                    moved_m: round2(moved),
                });
            }
            if s.radii[i] != base.radii[i] {
                if let Some(to) = s.radii[i] {
                    q.radius_m = Some(to);
                    radius_changes.push(RadiusChange {
                        corner: j,
                        from: base.radii[i],
                        to,
                    });
                }
            }
        }
        let after = fit(&FitInput {
            track: &changed,
            ..*inp
        });
        (changed, after, moves, radius_changes)
    }

    /// Purpose: the stretches of built track `g` (drawn as `t`) where something is fixed to it by its chainage,
    /// each with what it is: its switches and slips, its diamond crossings, its bridges and tunnels, its
    /// single-track stretches, and an end another track carries on from.
    fn fixed_on(&self, id: u32, t: &Track, g: &TrackGeo) -> Vec<([f64; 2], &'static str)> {
        let mut out: Vec<([f64; 2], &'static str)> = Vec::new();
        for sw in self.switches.iter().filter(|sw| sw.track == id) {
            out.push(([sw.s0.min(sw.s1), sw.s0.max(sw.s1)], "switch"));
        }
        for sl in &self.slips {
            for k in 0..2 {
                if sl.tracks[k] == id {
                    let (s, h) = (sl.s[k], sl.half_length_m);
                    out.push(([s - h, s + h], "slip"));
                }
            }
        }
        for c in self.crossings.iter().filter(|c| c.tracks.contains(&id)) {
            if let Some(q) = nearest(&g.centre, c.p) {
                out.push(([q.s - CROSSING_HALF_M, q.s + CROSSING_HALF_M], "crossing"));
            }
        }
        for sp in &t.structures {
            out.push((
                [sp.from_m.min(sp.to_m), sp.from_m.max(sp.to_m)],
                "structure",
            ));
        }
        for st in &t.single {
            out.push(([st[0].min(st[1]), st[0].max(st[1])], "single_track"));
        }
        if self.ends_met.contains(&(id, 0)) {
            out.push(([0.0, 0.0], "track_end"));
        }
        if self.ends_met.contains(&(id, 1)) {
            out.push(([g.length, g.length], "track_end"));
        }
        out
    }

    /// Purpose: where the changed fit `after` of built track `g` crosses another track more often than `g` did,
    /// counted on the centre lines as the crossing check samples them (`coarse`), so a flat
    /// crossing that check would find is counted. The crossings it had shift along a flat-angled track by far more
    /// than a corner moves, so the extra ones are those farthest from any crossing the two had.
    /// Output: their chainages along `after`, m.
    fn new_crossings(&self, g: &TrackGeo, after: &TrackGeo) -> Vec<f64> {
        let (cg, ca) = (coarse(g), coarse(after));
        let line = |c: &[crate::geom::Sample]| -> Vec<P2> { c.iter().map(|q| q.p).collect() };
        let (pg, pa) = (line(&cg), line(&ca));
        let reach = BBox::of(pg.iter().chain(pa.iter()).copied());
        let mut out = Vec::new();
        for o in self.tracks.iter().filter(|o| o.id != g.id) {
            if !reach.overlaps(&BBox::of(o.centre.iter().map(|q| q.p)), 0.0) {
                continue;
            }
            let po = line(&coarse(o));
            // A crossing exactly at a sample point is found on both neighbouring segments: once within a metre.
            let hits = |p: &[P2], c: &[crate::geom::Sample]| {
                let mut v: Vec<(P2, f64)> = Vec::new();
                poly_cross(p, &po, |h, i, _| {
                    if !v.iter().any(|(q, _)| q.dist(h.p) < 1.0) {
                        v.push((h.p, c[i].s + (c[i + 1].s - c[i].s) * h.t));
                    }
                });
                v
            };
            let (was, now) = (hits(&pg, &cg), hits(&pa, &ca));
            if now.len() <= was.len() {
                continue;
            }
            let far = |q: P2| {
                was.iter()
                    .map(|(w, _)| w.dist(q))
                    .fold(f64::INFINITY, f64::min)
            };
            let mut now = now;
            now.sort_by(|a, b| far(b.0).total_cmp(&far(a.0)));
            out.extend(now.iter().take(now.len() - was.len()).map(|(_, s)| *s));
        }
        out
    }

    /// Purpose: the corners of built track `g` whose curves the planner accepted: for each accepted curve of the
    /// track, its bend nearest to where it was accepted, within what the checks still match
    /// (`ACCEPTED_CURVE_MOVED_M`).
    fn accepted_corners(&self, id: u32, g: &TrackGeo) -> std::collections::BTreeSet<usize> {
        let n = g.verts.len();
        self.network
            .accepted
            .iter()
            .filter(|a| a.kind == crate::model::AcceptKind::Curve && a.track == id)
            .filter_map(|a| {
                let q = P2::new(a.x, a.y);
                (1..n.saturating_sub(1))
                    .map(|i| (i, g.verts[i].dist(q)))
                    .min_by(|a, b| a.1.total_cmp(&b.1))
                    .filter(|&(_, d)| d <= ACCEPTED_CURVE_MOVED_M)
                    .map(|(i, _)| i)
            })
            .collect()
    }

    /// Purpose: a local point in degrees, to 7 decimals (about a centimetre).
    fn ll(&self, q: P2) -> [f64; 2] {
        let [lon, lat] = self.proj.to_lonlat(q);
        [round7(lon), round7(lat)]
    }

    /// Purpose: the search's result for one track, from a full fit of the track with the changes (so the
    /// curves after are the engine's own, leads and all).
    #[allow(clippy::too_many_arguments)]
    fn answer(
        &self,
        t: &Track,
        g: &TrackGeo,
        inp: &FitInput,
        target_speed: f64,
        target: f64,
        targets: &[usize],
        held_by: &[Option<&'static str>],
        base: &State,
        s: &State,
    ) -> TrackCornerMoves {
        let ll = |q: P2| self.ll(q);
        let (changed, after, moves, radius_changes) = self.changed(g, inp, base, s);
        // A corner is held when it or a neighbour it would need to move is.
        let held_at = |i: usize| {
            (i.saturating_sub(1)..=(i + 1).min(held_by.len() - 1)).find_map(|k| held_by[k])
        };
        let fix = |i: usize, j: usize, at: P2| {
            let now = curve_at(g, j);
            let then = curve_at(&after, j);
            CurveFix {
                corner: j,
                lonlat: ll(at),
                target_radius_m: round2(target),
                radius_m: now.map(|c| round2(c.radius)),
                speed_kmh: now.map(|c| c.speed_kmh),
                squeezed: now.is_some_and(|c| c.radius < c.nominal_radius * 0.999),
                new_radius_m: then.map(|c| round2(c.radius)),
                new_speed_kmh: then.map(|c| c.speed_kmh),
                reached: reached_in(&after, j, target),
                held_by: held_at(i),
            }
        };
        let curves: Vec<CurveFix> = targets
            .iter()
            .filter_map(|&i| g.pi_of[i].map(|j| fix(i, j, g.verts[i])))
            .collect();
        let mut is_target = vec![false; g.verts.len()];
        for &i in targets {
            is_target[i] = true;
        }
        let tighter: Vec<CurveFix> = tighter_in(g, &after, &is_target, target)
            .into_iter()
            .filter_map(|i| g.pi_of[i].map(|j| fix(i, j, g.verts[i])))
            .collect();
        let corners = (!moves.is_empty() || !radius_changes.is_empty()).then(|| {
            changed
                .points
                .iter()
                .map(|q| CornerOut {
                    lonlat: ll(P2::new(q.x, q.y)),
                    radius_m: q.radius_m,
                    transition_m: q.transition_m,
                    level: q.level,
                })
                .collect()
        });
        TrackCornerMoves {
            track: t.id,
            target_speed_kmh: target_speed,
            curves,
            moves,
            radius_changes,
            tighter,
            corners,
        }
    }
}

/// Purpose: a track's centre line as the crossing check samples it (`checks::crossings::between_tracks`): at most
/// about 600 of its samples, and its last one, so a flat crossing is counted as that check will find it.
fn coarse(g: &TrackGeo) -> Vec<crate::geom::Sample> {
    let k = (g.centre.len() / 600).max(1);
    let mut v: Vec<crate::geom::Sample> = g.centre.iter().step_by(k).copied().collect();
    if let Some(l) = g.centre.last() {
        if v.last() != Some(l) {
            v.push(*l);
        }
    }
    v
}

/// Purpose: the curve of a track's fit at its planner's point `j`.
fn curve_at(geo: &TrackGeo, j: usize) -> Option<&Curve> {
    geo.curves
        .iter()
        .find(|c| c.pi == Some(j) && c.kind == VertexKind::Pi)
}

/// Purpose: whether the curve at planner's point `j` of a fit reaches the target radius; with no curve there
/// the track runs straight on, which reaches it unless the point turns too sharply for any curve.
fn reached_in(after: &TrackGeo, j: usize, target: f64) -> bool {
    match curve_at(after, j) {
        Some(c) => c.radius >= target * MARGIN,
        None => !after.issues.iter().any(|x| {
            x.msg.key == "rail.alignment.turn_too_sharp"
                && x.at.is_some_and(|q| {
                    after
                        .pi_of
                        .iter()
                        .position(|p| *p == Some(j))
                        .is_some_and(|i| q.dist(after.verts[i]) < 0.5)
                })
        }),
    }
}

/// Purpose: the corners of the built track `g` (not among `targets`) whose curve comes out of the fit `after`
/// tighter than it was and than the target.
fn tighter_in(g: &TrackGeo, after: &TrackGeo, is_target: &[bool], target: f64) -> Vec<usize> {
    (0..g.verts.len())
        .filter(|&i| !is_target[i] && g.kinds[i] == VertexKind::Pi)
        .filter(|&i| {
            let Some(j) = g.pi_of[i] else {
                return false;
            };
            let Some(then) = curve_at(after, j) else {
                return false;
            };
            let was = curve_at(g, j).map_or(f64::INFINITY, |c| c.radius);
            then.radius < was.min(target) * MARGIN
        })
        .collect()
}

/// Purpose: the moves of corners (and radius changes) that lift the curves at `targets` of the built track `g`
/// towards the target radius, each corner at most `max_move` from where it is, judged on the polygon (`base`).
#[allow(clippy::too_many_arguments)]
fn search(
    inp: &FitInput,
    g: &TrackGeo,
    base: &State,
    base_r: &[Option<f64>],
    is_target: &[bool],
    held: &[bool],
    target: f64,
    max_move: f64,
) -> State {
    let n = g.verts.len();
    let pis = &g.pi_of;
    let p = inp.params;
    let judge = Judge {
        target,
        is_target,
        base_r,
        base_sharp: &base.sharp,
        origin: &g.verts,
        base_radii: &base.radii,
    };
    // The stretch a change at corner `i` is judged on: its curves and those its room passes on to.
    let window = |i: usize| (i.saturating_sub(WINDOW + 1), (i + WINDOW + 1).min(n - 1));
    let targets: Vec<usize> = (0..n).filter(|&i| is_target[i]).collect();
    let mut s = base.clone();
    // A corner whose own radius is below the target asks for a tighter curve than it needs.
    for &i in &targets {
        if !held[i] && s.radii[i].is_some_and(|r| r < target) {
            let (lo, hi) = window(i);
            let now = judge.score(&s, lo, hi);
            let change = Change::Radius(target.ceil());
            if trial(inp, pis, &mut s, i, change, |c| judge.score(c, lo, hi)) <= now {
                apply(inp, pis, &mut s, i, change);
            }
        }
    }
    let movable = |i: usize| g.kinds[i] == VertexKind::Pi && g.pi_of[i].is_some() && !held[i];
    for &i in &targets {
        let (lo, hi) = window(i);
        for _ in 0..ROUNDS {
            if reaches(&judge, &s, i, lo, hi) {
                break;
            }
            let now = judge.score(&s, lo, hi);
            // Each candidate is tried on the polygon itself and undone: a copy of the whole polygon for each
            // made long tracks quadratic (review of #1185).
            let mut best: Option<(f64, usize, Change)> = None;
            for v in i.saturating_sub(1)..=(i + 1).min(n - 2) {
                if !movable(v) {
                    continue;
                }
                let mut tries: Vec<Change> = Vec::with_capacity(DIRECTIONS * REACH.len() + 1);
                // A neighbour asking for more than the target radius can give some of its room.
                if v != i && s.radii[v].unwrap_or(p.recommended_radius_m) > target.ceil() {
                    tries.push(Change::Radius(target.ceil()));
                }
                for k in 0..DIRECTIONS {
                    let dir = P2::dir(k as f64 * std::f64::consts::TAU / DIRECTIONS as f64);
                    for share in REACH {
                        let to = g.verts[v].add(dir.mul(share * max_move));
                        if to.dist(s.verts[v]) >= 0.01 {
                            tries.push(Change::Move(to));
                        }
                    }
                }
                for change in tries {
                    let score = trial(inp, pis, &mut s, v, change, |c| judge.score(c, lo, hi));
                    if score < now - 1e-9 && best.as_ref().is_none_or(|(b, _, _)| score < *b) {
                        best = Some((score, v, change));
                    }
                }
            }
            match best {
                Some((_, v, change)) => apply(inp, pis, &mut s, v, change),
                None => break,
            }
        }
    }
    // Each move as short as it can be for the same score: the directions and distances tried are coarse.
    for i in 1..n - 1 {
        if s.verts[i].dist(g.verts[i]) < 0.01 {
            continue;
        }
        let (lo, hi) = window(i);
        let (from, to) = (g.verts[i], s.verts[i]);
        let now = judge.score(&s, lo, hi) + 1e-9;
        let (mut short, mut long) = (0.0, 1.0);
        for _ in 0..12 {
            let m = (short + long) / 2.0;
            let at = Change::Move(from.add(to.sub(from).mul(m)));
            if trial(inp, pis, &mut s, i, at, |c| judge.score(c, lo, hi)) <= now {
                long = m;
            } else {
                short = m;
            }
        }
        if long < 1.0 {
            apply(
                inp,
                pis,
                &mut s,
                i,
                Change::Move(from.add(to.sub(from).mul(long))),
            );
        }
    }
    s
}

/// A change of one corner the search tries.
#[derive(Debug, Clone, Copy)]
enum Change {
    /// The corner moves here.
    Move(P2),
    /// The corner gets this radius.
    Radius(f64),
}

/// Purpose: make a change at corner `v` and fit the curves it changes again.
fn apply(inp: &FitInput, pis: &[Option<usize>], s: &mut State, v: usize, change: Change) {
    match change {
        Change::Move(to) => s.verts[v] = to,
        Change::Radius(r) => s.radii[v] = Some(r),
    }
    let (from, to) = match change {
        Change::Move(_) => (v.saturating_sub(1), v + 1),
        Change::Radius(_) => (v, v),
    };
    refit(inp, s, pis, from, to);
}

/// Purpose: what `judge` makes of `s` with a change at corner `v`, leaving `s` as it was.
fn trial(
    inp: &FitInput,
    pis: &[Option<usize>],
    s: &mut State,
    v: usize,
    change: Change,
    judge: impl FnOnce(&State) -> f64,
) -> f64 {
    let n = s.verts.len();
    let (lo, hi) = (v.saturating_sub(1), (v + 1).min(n - 1));
    let (vert, radius) = (s.verts[v], s.radii[v]);
    let info: Vec<Option<VertexInfo>> = s.info[lo..=hi].to_vec();
    let sharp: Vec<bool> = s.sharp[lo..=hi].to_vec();
    apply(inp, pis, s, v, change);
    let score = judge(s);
    s.verts[v] = vert;
    s.radii[v] = radius;
    s.info[lo..=hi].clone_from_slice(&info);
    s.sharp[lo..=hi].copy_from_slice(&sharp);
    score
}

/// How the search scores a track's polygon: the shortfall of its tight curves below the target radius, far
/// more for any other curve made tighter than it was, and a little for each metre moved and radius changed.
struct Judge<'a> {
    target: f64,
    /// Whether each corner is a tight curve to lift.
    is_target: &'a [bool],
    /// Each corner's fitted radius before any change.
    base_r: &'a [Option<f64>],
    base_sharp: &'a [bool],
    origin: &'a [P2],
    base_radii: &'a [Option<f64>],
}

impl Judge<'_> {
    /// Purpose: the score of corners `lo..=hi` of `s` (lower is better), squeezed within that stretch.
    fn score(&self, s: &State, lo: usize, hi: usize) -> f64 {
        let mut info: Vec<Option<VertexInfo>> = s.info[lo..=hi].to_vec();
        squeeze(&mut info, &s.verts[lo..=hi]);
        let mut cost = 0.0;
        for (k, v) in info.iter().enumerate() {
            let i = lo + k;
            let target = self.is_target[i];
            if s.sharp[i] {
                cost += if target || self.base_sharp[i] {
                    1.0
                } else {
                    COST_WORSE
                };
            }
            if let Some(v) = v {
                let r = v.radius * v.k;
                if target {
                    cost += ((self.target - r) / self.target).max(0.0);
                } else {
                    let was = self.base_r[i].unwrap_or(f64::INFINITY).min(self.target);
                    if r < was * MARGIN {
                        cost += COST_WORSE;
                    }
                }
            }
            cost += COST_PER_M * s.verts[i].dist(self.origin[i]);
            if s.radii[i] != self.base_radii[i] {
                cost += COST_RADIUS;
            }
        }
        cost
    }
}

/// Purpose: a polygon with each corner's curve fitted (before the squeeze).
fn state(inp: &FitInput, verts: Vec<P2>, radii: Vec<Option<f64>>, pis: &[Option<usize>]) -> State {
    let n = verts.len();
    let mut s = State {
        verts,
        radii,
        info: (0..n).map(|_| None).collect(),
        sharp: vec![false; n],
    };
    refit(inp, &mut s, pis, 1, n.saturating_sub(2));
    s
}

/// Purpose: fit the curves of corners `from..=to` again (each from 1 to the last corner but one). `pis`: each
/// corner's planner's point, whose own transitions it keeps (the search changes no transition).
fn refit(inp: &FitInput, s: &mut State, pis: &[Option<usize>], from: usize, to: usize) {
    let n = s.verts.len();
    for i in from.max(1)..=to.min(n.saturating_sub(2)) {
        let (info, sharp) = match vertex_fit(inp, &s.verts, &s.radii, pis, i) {
            VertexFit::Straight => (None, false),
            VertexFit::TooSharp => (None, true),
            VertexFit::Curve(v) => (Some(v), false),
        };
        s.info[i] = info;
        s.sharp[i] = sharp;
    }
}

/// Purpose: each corner's radius after the squeeze; None for straight corners and the ends.
fn fitted(s: &State) -> Vec<Option<f64>> {
    let mut info = s.info.clone();
    squeeze(&mut info, &s.verts);
    info.iter()
        .map(|v| v.as_ref().map(|v| v.radius * v.k))
        .collect()
}

/// Purpose: whether corner `i` of `s` reaches the target radius, squeezed within corners `lo..=hi`.
fn reaches(judge: &Judge, s: &State, i: usize, lo: usize, hi: usize) -> bool {
    if s.sharp[i] {
        return false;
    }
    let mut info: Vec<Option<VertexInfo>> = s.info[lo..=hi].to_vec();
    squeeze(&mut info, &s.verts[lo..=hi]);
    info[i - lo]
        .as_ref()
        .is_some_and(|v| v.radius * v.k >= judge.target * MARGIN)
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn round7(v: f64) -> f64 {
    (v * 1e7).round() / 1e7
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::design::build;
    use crate::model::{Anchor, Network, Pi, Power};
    use crate::params::RailMode;

    /// A regional railway track from (0, 0) to `end` bending at `points` (local metres).
    fn track(id: u32, end: (f64, f64), points: &[(f64, f64)]) -> Track {
        Track {
            id,
            name: String::new(),
            start: Anchor::Free {
                x: 0.0,
                y: 0.0,
                level: None,
            },
            end: Some(Anchor::Free {
                x: end.0,
                y: end.1,
                level: None,
            }),
            points: points
                .iter()
                .map(|&(x, y)| Pi {
                    x,
                    y,
                    radius_m: None,
                    transition_m: None,
                    level: None,
                })
                .collect(),
            tracks: 1,
            level: Level::Street,
            power: Power::Auto,
            usage: TrackUse::Running,
            bed: Bed::Auto,
            tunnel: Default::default(),
            structure: Default::default(),
            lead_start_m: 30.0,
            lead_end_m: 30.0,
            radius_start_m: None,
            radius_end_m: None,
            station_curve_start_m: None,
            station_curve_end_m: None,
            directions: vec![],
            mode: None,
            storage_role: None,
            renews_existing: false,
            osm_ways: Vec::new(),
            existing_track: None,
            osm_source: None,
            single: Vec::new(),
            design_profile: None,
            structures: Vec::new(),
        }
    }

    fn net(t: Track) -> Network {
        let mut net = Network::new(RailMode::RegionalRail, [36.3, 33.5]);
        net.tracks.push(t);
        net
    }

    /// A reverse curve whose two bends of 20° stand 160 m apart: each curve is squeezed to about 360 m.
    fn squeezed() -> Network {
        net(track(1, (3000.0, 54.6), &[(1000.0, 0.0), (1150.0, 54.6)]))
    }

    /// The track's corner points as the answer gives them, back in the drawing.
    fn applied(net: &Network, d: &Design, r: &TrackCornerMoves) -> Network {
        let mut net = net.clone();
        let t = net
            .tracks
            .iter_mut()
            .find(|t| t.id == r.track)
            .expect("the track");
        t.points = r
            .corners
            .as_ref()
            .expect("changes")
            .iter()
            .map(|c| {
                let q = d.proj.to_xy(c.lonlat[0], c.lonlat[1]);
                Pi {
                    x: q.x,
                    y: q.y,
                    radius_m: c.radius_m,
                    transition_m: c.transition_m,
                    level: c.level,
                }
            })
            .collect();
        net
    }

    fn tight_curve_errors(d: &Design) -> usize {
        d.issues
            .iter()
            .filter(|i| i.msg.key.starts_with("rail.alignment.radius_below_minimum"))
            .count()
    }

    #[test]
    fn a_squeezed_reverse_curve_is_lifted_by_moves_within_the_limit() {
        let net = squeezed();
        let d = build(&net, None);
        assert_eq!(tight_curve_errors(&d), 2);
        let r = d.corner_moves(&CornerMoveAsk::default(), &[]);
        assert_eq!(r.tracks.len(), 1);
        let t = &r.tracks[0];
        assert_eq!(t.curves.len(), 2);
        assert!(t
            .curves
            .iter()
            .all(|c| c.squeezed && c.radius_m.unwrap() < 600.0));
        assert!(
            t.curves
                .iter()
                .all(|c| c.reached && c.new_radius_m.unwrap() >= 597.0),
            "{t:?}"
        );
        assert!(!t.moves.is_empty());
        assert!(t
            .moves
            .iter()
            .all(|m| m.moved_m <= DEFAULT_MAX_MOVE_M + 0.01));
        assert!(t.tighter.is_empty());
        // Saved as change_rail_track would save it, the railway has no tight curve left.
        let after = build(&applied(&net, &d, t), None);
        assert_eq!(tight_curve_errors(&after), 0, "{:?}", after.issues);
    }

    #[test]
    fn moves_are_no_longer_than_they_need_to_be() {
        let d = build(&squeezed(), None);
        let short = d.corner_moves(&CornerMoveAsk::default(), &[]);
        let long = d.corner_moves(
            &CornerMoveAsk {
                max_move_m: Some(150.0),
                ..Default::default()
            },
            &[],
        );
        let total = |r: &CornerMoves| r.tracks[0].moves.iter().map(|m| m.moved_m).sum::<f64>();
        assert!(long.tracks[0].curves.iter().all(|c| c.reached));
        assert!(
            total(&long) <= total(&short) * 1.5,
            "{} vs {}",
            total(&long),
            total(&short)
        );
    }

    #[test]
    fn without_room_to_move_nothing_is_proposed_and_the_curves_stay_short() {
        let d = build(&squeezed(), None);
        let r = d.corner_moves(
            &CornerMoveAsk {
                max_move_m: Some(0.0),
                ..Default::default()
            },
            &[],
        );
        let t = &r.tracks[0];
        assert!(t.moves.is_empty() && t.radius_changes.is_empty() && t.corners.is_none());
        assert!(t.curves.iter().all(|c| !c.reached));
    }

    #[test]
    fn a_faster_target_asks_for_a_larger_radius_and_says_when_it_is_not_reached() {
        let d = build(&squeezed(), None);
        let r = d.corner_moves(
            &CornerMoveAsk {
                target_speed_kmh: Some(160.0),
                ..Default::default()
            },
            &[],
        );
        let t = &r.tracks[0];
        assert_eq!(t.target_speed_kmh, 160.0);
        for c in &t.curves {
            assert!((c.target_radius_m - 11.8 * 160.0 * 160.0 / 290.0).abs() < 0.1);
            assert_eq!(
                c.reached,
                c.new_radius_m
                    .is_some_and(|r| r >= c.target_radius_m * MARGIN)
            );
        }
        // Above the design speed the target is the design speed.
        let r = d.corner_moves(
            &CornerMoveAsk {
                target_speed_kmh: Some(300.0),
                ..Default::default()
            },
            &[],
        );
        assert_eq!(r.tracks[0].target_speed_kmh, 160.0);
    }

    #[test]
    fn a_track_without_tight_curves_or_curves_outside_the_box_gives_nothing() {
        let d = build(&net(track(1, (3000.0, 500.0), &[(1500.0, 0.0)])), None);
        assert!(d
            .corner_moves(&CornerMoveAsk::default(), &[])
            .tracks
            .is_empty());
        let d = build(&squeezed(), None);
        let away = CornerMoveAsk {
            area: Some([36.0, 33.0, 36.1, 33.1]),
            ..Default::default()
        };
        assert!(d.corner_moves(&away, &[]).tracks.is_empty());
        let around = CornerMoveAsk {
            area: Some([36.31, 33.49, 36.32, 33.51]),
            ..Default::default()
        };
        assert_eq!(d.corner_moves(&around, &[]).tracks.len(), 1);
    }

    #[test]
    fn a_corner_asking_for_too_small_a_radius_gets_the_target_radius() {
        let mut t = track(1, (3000.0, 800.0), &[(1500.0, 0.0)]);
        t.points[0].radius_m = Some(300.0);
        let net = net(t);
        let d = build(&net, None);
        let r = d.corner_moves(&CornerMoveAsk::default(), &[]);
        let t = &r.tracks[0];
        assert_eq!(t.radius_changes.len(), 1);
        assert_eq!(t.radius_changes[0].from, Some(300.0));
        assert_eq!(t.radius_changes[0].to, 600.0);
        assert!(t.moves.is_empty());
        assert!(t.curves[0].reached && !t.curves[0].squeezed);
        assert_eq!(tight_curve_errors(&build(&applied(&net, &d, t), None)), 0);
    }

    #[test]
    fn a_storage_track_or_an_unknown_one_asked_for_is_skipped_with_why() {
        let mut t = track(1, (3000.0, 54.6), &[(1000.0, 0.0), (1150.0, 54.6)]);
        t.usage = TrackUse::Storage;
        let d = build(&net(t), None);
        let r = d.corner_moves(
            &CornerMoveAsk {
                tracks: Some(vec![1, 9]),
                ..Default::default()
            },
            &[],
        );
        assert!(r.tracks.is_empty());
        assert_eq!(r.skipped.len(), 2);
        assert!(r.skipped[0].1.contains("storage"));
        assert!(r.skipped[1].1.contains("not in the railway"));
    }

    #[test]
    fn a_switch_on_the_stretch_a_corner_shapes_holds_it_where_it_is() {
        let mut net = squeezed();
        // A turnout on the straight between the two bends, and one far away that holds nothing.
        for (id, s) in [(2, 1080.0), (3, 2800.0)] {
            net.switches.push(crate::model::Switch {
                id,
                kind: crate::model::SwitchKind::Turnout,
                track: 1,
                s,
                element: "db-ew-500-1-12".into(),
                side: -1,
                direction: 1,
                flip: false,
                pin: None,
            });
        }
        let d = build(&net, None);
        let r = d.corner_moves(&CornerMoveAsk::default(), &[]);
        let t = &r.tracks[0];
        assert!(t.moves.is_empty() && t.corners.is_none(), "{t:?}");
        assert!(t
            .curves
            .iter()
            .all(|c| c.held_by == Some("switch") && !c.reached));
        net.switches.retain(|sw| sw.id == 3);
        let d = build(&net, None);
        let t = &d.corner_moves(&CornerMoveAsk::default(), &[]).tracks[0];
        assert!(
            t.curves.iter().all(|c| c.held_by.is_none() && c.reached),
            "{t:?}"
        );
    }

    #[test]
    fn a_bridge_on_the_stretch_holds_the_corners_and_says_so() {
        let mut t = track(1, (3000.0, 54.6), &[(1000.0, 0.0), (1150.0, 54.6)]);
        t.structures.push(crate::model::StructureSpan {
            from_m: 1050.0,
            to_m: 1100.0,
            kind: crate::model::SpanKind::Bridge,
            rail_m: None,
        });
        let d = build(&net(t), None);
        let r = d.corner_moves(&CornerMoveAsk::default(), &[]);
        let t = &r.tracks[0];
        assert!(t.moves.is_empty());
        assert!(
            t.curves.iter().all(|c| c.held_by == Some("structure")),
            "{t:?}"
        );
    }

    #[test]
    fn an_accepted_curve_is_left_as_it_is_and_holds_its_neighbours() {
        // The planner accepted the first bend of the squeezed reverse curve: it is not lifted, and the second
        // bend, whose fix would reshape it, stays put too.
        let mut n = squeezed();
        n.accepted.push(crate::model::Accepted {
            kind: crate::model::AcceptKind::Curve,
            track: 1,
            x: 1000.0,
            y: 0.0,
            reason: "existing line, 80 km/h".into(),
        });
        let d = build(&n, None);
        let r = d.corner_moves(&CornerMoveAsk::default(), &[]);
        let t = &r.tracks[0];
        assert!(t.moves.is_empty() && t.radius_changes.is_empty(), "{t:?}");
        assert_eq!(t.curves.len(), 1, "{t:?}");
        assert_eq!(t.curves[0].held_by, Some("accepted_curve"));
    }

    #[test]
    fn a_move_that_would_cross_a_track_alongside_is_not_proposed() {
        // A short track beside the first bend, which lifting the bend would move the line across.
        let mut net = squeezed();
        let mut beside = track(2, (900.0, 30.0), &[]);
        beside.start = Anchor::Free {
            x: 600.0,
            y: 5.0,
            level: None,
        };
        net.tracks.push(beside);
        let d = build(&net, None);
        assert!(d.crossings.is_empty());
        let r = d.corner_moves(
            &CornerMoveAsk {
                tracks: Some(vec![1]),
                ..Default::default()
            },
            &[],
        );
        let t = &r.tracks[0];
        if t.corners.is_some() {
            let after = build(&applied(&net, &d, t), None);
            assert!(after.crossings.is_empty(), "{t:?}");
        }
        assert!(t.curves.iter().any(|c| !c.reached), "{t:?}");
    }

    #[test]
    fn a_track_named_twice_is_looked_at_once() {
        let d = build(&squeezed(), None);
        let r = d.corner_moves(
            &CornerMoveAsk {
                tracks: Some(vec![1, 1, 1]),
                ..Default::default()
            },
            &[],
        );
        assert_eq!(r.tracks.len(), 1);
    }

    #[test]
    fn a_kink_too_sharp_for_any_curve_is_reported_without_a_radius() {
        let d = build(
            &net(track(1, (0.0, 400.0), &[(1000.0, 0.0), (900.0, 60.0)])),
            None,
        );
        let r = d.corner_moves(&CornerMoveAsk::default(), &[]);
        let c = r.tracks[0]
            .curves
            .iter()
            .find(|c| c.corner == 0)
            .expect("the kink");
        assert!(c.radius_m.is_none() && !c.reached);
    }

    #[test]
    #[ignore]
    fn timing_of_a_long_zigzag() {
        let pts: Vec<(f64, f64)> = (1..400)
            .map(|k| (k as f64 * 200.0, if k % 2 == 0 { 0.0 } else { 40.0 }))
            .collect();
        let d = build(&net(track(1, (80_000.0, 0.0), &pts)), None);
        let t0 = std::time::Instant::now();
        let r = d.corner_moves(&CornerMoveAsk::default(), &[]);
        let t = &r.tracks[0];
        eprintln!(
            "{} curves, {} reached, {} moves in {:?}",
            t.curves.len(),
            t.curves.iter().filter(|c| c.reached).count(),
            t.moves.len(),
            t0.elapsed()
        );
    }
}
