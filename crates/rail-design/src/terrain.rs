//! Terrain heights and the vertical profile of the tracks (ADR-0033 decision 18).
//!
//! The editor loads ground heights from the shared terrain source (Copernicus GLO-30, see
//! `apps/api/src/terrain`) in tiles of [`TILE_DEG`] degrees, each a grid of
//! ([`TILE_STEPS`] + 1)² points, and adds them with [`Terrain::add_tile`]. The build then gives
//! every track a vertical profile:
//!
//! - The ground is sampled along the centre line every [`PROFILE_STEP_M`] and smoothed over
//!   `terrain.smoothing_window_m`: a running median takes out buildings and trees (GLO-30 is a
//!   surface model), a running mean the remaining noise.
//! - The rail top is the smoothed ground plus the height of the track's level (street, elevated
//!   +1 or +2, underground −1 or −2), changing linearly along a ramp between two levels.
//! - Each ramp is sized again for the smoothed ground under it, so that its rail top climbs or falls
//!   at the mode's maximum gradient: longer where the ground rises with it, shorter where the ground
//!   falls away ([`crate::alignment::ramps_on_ground`]).
//! - Stations are level: the rail top along the platforms is the mean smoothed ground under them
//!   plus the station's level. A track starting or ending at a station, or at a switch on
//!   another track, ties in to that height and takes up the difference over a length set by
//!   `terrain.tie_in_gradient_share` of the mode's maximum gradient.
//! - The gradient follows from the rail top, and the build checks it against the mode's maximum
//!   gradient; street-level track that leaves the ground by more than
//!   `terrain.street_level_tolerance_m` is reported, as is a street-level station on a slope.
//!
//! Without terrain tiles nothing changes: tracks keep the flat-ground ramps of [`crate::alignment`].

use crate::alignment::TrackGeo;
use crate::design::Design;
use crate::geom::{at_s, nearest, P2};
use crate::issue::{fmt_m, msg, Issue};
use crate::model::{Anchor, Level, StructureSpan};
use crate::params::{ModeParams, RailMode};
use std::collections::BTreeMap;

/// Size of a terrain tile, degrees of longitude and latitude.
pub const TILE_DEG: f64 = 0.01;
/// Grid intervals per tile side: a tile holds (`TILE_STEPS` + 1)² heights, about 22–35 m apart in
/// mid latitudes, close to GLO-30's 30 m grid.
pub const TILE_STEPS: usize = 32;
/// Spacing of the profile samples along a track, m.
pub const PROFILE_STEP_M: f64 = 10.0;
/// Height tolerance when the profile is cut into stretches of constant gradient, m.
pub const PROFILE_SIMPLIFY_M: f64 = 0.05;
/// Gradient above the maximum that is still accepted, ‰ (rounding of the smoothed ground).
pub const GRADIENT_TOLERANCE_PERMILLE: f64 = 0.5;

/// Ground heights in tiles, metres above the EGM2008 geoid.
#[derive(Debug, Clone, Default)]
pub struct Terrain {
    tiles: BTreeMap<(i32, i32), Vec<Option<f32>>>,
}

impl Terrain {
    /// Purpose: no tiles; the build then uses flat ground.
    pub fn new() -> Self {
        Self::default()
    }
    /// Purpose: whether no tile is loaded.
    pub fn is_empty(&self) -> bool {
        self.tiles.is_empty()
    }
    /// Purpose: the tile holding a point.
    pub fn tile_of(lon: f64, lat: f64) -> (i32, i32) {
        (
            (lon / TILE_DEG).floor() as i32,
            (lat / TILE_DEG).floor() as i32,
        )
    }
    /// Purpose: the grid points of a tile, row by row from the south-west corner (longitude
    /// fastest), as [lon, lat]; the order [`Terrain::add_tile`] expects the heights in.
    pub fn tile_points(x: i32, y: i32) -> Vec<[f64; 2]> {
        let d = TILE_DEG / TILE_STEPS as f64;
        let mut out = Vec::with_capacity((TILE_STEPS + 1) * (TILE_STEPS + 1));
        for j in 0..=TILE_STEPS {
            for i in 0..=TILE_STEPS {
                out.push([
                    x as f64 * TILE_DEG + i as f64 * d,
                    y as f64 * TILE_DEG + j as f64 * d,
                ]);
            }
        }
        out
    }
    /// Purpose: add a tile's heights in the order of [`Terrain::tile_points`]; `None` where the
    /// source has no data. Errors when the count is wrong.
    pub fn add_tile(&mut self, x: i32, y: i32, heights: &[Option<f64>]) -> Result<(), String> {
        let n = (TILE_STEPS + 1) * (TILE_STEPS + 1);
        if heights.len() != n {
            return Err(format!(
                "terrain tile {x}/{y} has {} heights, expected {n}",
                heights.len()
            ));
        }
        self.tiles.insert(
            (x, y),
            heights.iter().map(|h| h.map(|v| v as f32)).collect(),
        );
        Ok(())
    }
    /// Purpose: whether a tile is loaded.
    pub fn has_tile(&self, x: i32, y: i32) -> bool {
        self.tiles.contains_key(&(x, y))
    }
    /// Purpose: forget all tiles.
    pub fn clear(&mut self) {
        self.tiles.clear();
    }
    /// Purpose: ground height at a point, interpolated bilinearly between the four grid points
    /// round it (corners without data are left out). `None` outside the loaded tiles or where
    /// the source has no data.
    pub fn height(&self, lon: f64, lat: f64) -> Option<f64> {
        let (x, y) = Self::tile_of(lon, lat);
        let t = self.tiles.get(&(x, y))?;
        let d = TILE_DEG / TILE_STEPS as f64;
        let fx = ((lon - x as f64 * TILE_DEG) / d).clamp(0.0, TILE_STEPS as f64);
        let fy = ((lat - y as f64 * TILE_DEG) / d).clamp(0.0, TILE_STEPS as f64);
        let (i, j) = (
            (fx.floor() as usize).min(TILE_STEPS - 1),
            (fy.floor() as usize).min(TILE_STEPS - 1),
        );
        let (u, v) = (fx - i as f64, fy - j as f64);
        let at = |i: usize, j: usize| t[j * (TILE_STEPS + 1) + i].map(f64::from);
        let mut sum = 0.0;
        let mut wsum = 0.0;
        for (h, w) in [
            (at(i, j), (1.0 - u) * (1.0 - v)),
            (at(i + 1, j), u * (1.0 - v)),
            (at(i, j + 1), (1.0 - u) * v),
            (at(i + 1, j + 1), u * v),
        ] {
            if let Some(h) = h {
                sum += h * w;
                wsum += w;
            }
        }
        (wsum > 1e-9).then_some(sum / wsum)
    }
}

/// Purpose: the terrain tiles a design needs and that are not loaded yet: those under its tracks
/// and stations, with one tile's margin round each point.
pub fn missing_tiles(dz: &Design, terrain: &Terrain) -> Vec<(i32, i32)> {
    let mut want: std::collections::BTreeSet<(i32, i32)> = Default::default();
    let mut add = |p: P2| {
        let [lon, lat] = dz.proj.to_lonlat(p);
        // Neighbours too when the point is near the tile's edge (the smoothing looks ahead).
        let m = 200.0 / 111_000.0;
        for (dx, dy) in [(-m, -m), (m, -m), (-m, m), (m, m), (0.0, 0.0)] {
            let lon2 = lon + dx / lat.to_radians().cos().max(0.1);
            want.insert(Terrain::tile_of(lon2, lat + dy));
        }
    };
    for g in &dz.tracks {
        let mut s = 0.0;
        while s <= g.length {
            add(at_s(&g.centre, s).p);
            s += 100.0;
        }
        if let Some(q) = g.centre.last() {
            add(q.p);
        }
    }
    for st in &dz.stations {
        add(st.point(st.end_a(0), 0.0));
        add(st.point(st.end_a(1), 0.0));
    }
    want.into_iter()
        .filter(|(x, y)| !terrain.has_tile(*x, *y))
        .collect()
}

/// The vertical profile of one track.
#[derive(Debug, Clone, PartialEq)]
pub struct Profile {
    /// Chainages along the centre line, m.
    pub s: Vec<f64>,
    /// Ground height from the source at each chainage (None without data), m above the geoid.
    pub ground: Vec<Option<f64>>,
    /// Smoothed ground, m.
    pub ground_smooth: Vec<f64>,
    /// Rail top, m.
    pub rail: Vec<f64>,
    /// Gradient between consecutive samples, ‰ (positive rising with chainage); one fewer than
    /// the samples.
    pub grade_permille: Vec<f64>,
}

impl Profile {
    /// Purpose: rail top at a chainage, interpolated.
    pub fn rail_at(&self, s: f64) -> f64 {
        interp(&self.s, &self.rail, s)
    }
    /// Purpose: steepest gradient, ‰ (signed).
    pub fn steepest(&self) -> f64 {
        self.grade_permille
            .iter()
            .copied()
            .fold(0.0, |a: f64, g| if g.abs() > a.abs() { g } else { a })
    }
}

/// Purpose: the profile's gradients as stretches of constant gradient for the track topology:
/// the rail top simplified to within [`PROFILE_SIMPLIFY_M`], each piece's gradient in ‰ to 0.1 ‰.
/// Level stretches are left out. Output: (from m, to m, ‰) along the centre line.
pub fn gradient_ranges(prof: &Profile) -> Vec<(f64, f64, f64)> {
    let pts: Vec<P2> = prof
        .s
        .iter()
        .zip(&prof.rail)
        .map(|(s, z)| P2::new(*s, *z))
        .collect();
    crate::geom::simplify(&pts, PROFILE_SIMPLIFY_M)
        .windows(2)
        .filter(|w| w[1].x - w[0].x > 1e-6)
        .map(|w| {
            let g = 1000.0 * (w[1].y - w[0].y) / (w[1].x - w[0].x);
            (w[0].x, w[1].x, (g * 10.0).round() / 10.0)
        })
        .filter(|r| r.2 != 0.0)
        .collect()
}

/// The height of a station, level along its platforms.
#[derive(Debug, Clone, PartialEq)]
pub struct StationHeight {
    /// Rail top along the station, m above the geoid.
    pub rail_m: f64,
    /// Lowest smoothed ground along the station tracks, m.
    pub ground_min_m: f64,
    /// Highest smoothed ground along the station tracks, m.
    pub ground_max_m: f64,
}

/// Heights of the whole design.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Heights {
    /// Profile per track id.
    pub tracks: BTreeMap<u32, Profile>,
    /// Height per station id.
    pub stations: BTreeMap<u32, StationHeight>,
}

fn interp(xs: &[f64], ys: &[f64], x: f64) -> f64 {
    if xs.is_empty() {
        return 0.0;
    }
    let i = xs.partition_point(|v| *v < x);
    if i == 0 {
        return ys[0];
    }
    if i >= xs.len() {
        return ys[xs.len() - 1];
    }
    let (x0, x1) = (xs[i - 1], xs[i]);
    let k = if x1 - x0 > 1e-9 {
        (x - x0) / (x1 - x0)
    } else {
        0.0
    };
    ys[i - 1] + (ys[i] - ys[i - 1]) * k
}

/// Purpose: fill gaps in a series from the nearest values either side (linear between them).
/// Output: None when every value is missing.
fn fill(s: &[f64], v: &[Option<f64>]) -> Option<Vec<f64>> {
    let known: Vec<(f64, f64)> = s
        .iter()
        .zip(v)
        .filter_map(|(s, v)| v.map(|v| (*s, v)))
        .collect();
    if known.is_empty() {
        return None;
    }
    let (ks, kv): (Vec<f64>, Vec<f64>) = known.into_iter().unzip();
    Some(s.iter().map(|x| interp(&ks, &kv, *x)).collect())
}

/// Purpose: smooth a ground series over a window: a running median over a window kept
/// symmetric (narrower near the ends), then a local straight-line fit over the window (cut at
/// the ends). Both keep a uniform slope as it is, also at the ends.
fn smooth(s: &[f64], v: &[f64], window: f64) -> Vec<f64> {
    let half = window / 2.0;
    let n = s.len();
    if n == 0 {
        return vec![];
    }
    let (first, last) = (s[0], s[n - 1]);
    let within = |i: usize, r: f64| {
        let a = s.partition_point(|x| *x < s[i] - r - 1e-9);
        let b = s.partition_point(|x| *x <= s[i] + r + 1e-9);
        a..b.max(i + 1)
    };
    let med: Vec<f64> = (0..n)
        .map(|i| {
            let r = half.min(s[i] - first).min(last - s[i]);
            let mut w: Vec<f64> = v[within(i, r)].to_vec();
            w.sort_by(f64::total_cmp);
            let k = w.len();
            if k % 2 == 1 {
                w[k / 2]
            } else {
                (w[k / 2 - 1] + w[k / 2]) / 2.0
            }
        })
        .collect();
    (0..n)
        .map(|i| {
            let idx = within(i, half);
            let k = idx.len() as f64;
            let (xs, ys) = (&s[idx.clone()], &med[idx]);
            let mx = xs.iter().sum::<f64>() / k;
            let my = ys.iter().sum::<f64>() / k;
            let sxx: f64 = xs.iter().map(|x| (x - mx).powi(2)).sum();
            let sxy: f64 = xs.iter().zip(ys).map(|(x, y)| (x - mx) * (y - my)).sum();
            let b = if sxx > 1e-9 { sxy / sxx } else { 0.0 };
            my + b * (s[i] - mx)
        })
        .collect()
}

/// Purpose: chainages every [`PROFILE_STEP_M`] from 0 to `len`, the end included.
fn stations_along(len: f64) -> Vec<f64> {
    let n = (len / PROFILE_STEP_M).ceil().max(1.0) as usize;
    (0..=n).map(|i| i as f64 * len / n as f64).collect()
}

/// Purpose: height of a level above the ground at a chainage of a track: the level's height, or
/// linear between the two levels along a ramp.
fn offset(g: &TrackGeo, s: f64, p: &ModeParams) -> f64 {
    let z = g.zone_at(s);
    match (z.level, z.ramp) {
        (Some(l), _) => l.height_m(p),
        (None, Some(r)) => {
            let r = &g.ramps[r];
            let k = if r.s1 - r.s0 > 1e-9 {
                ((s - r.s0) / (r.s1 - r.s0)).clamp(0.0, 1.0)
            } else {
                1.0
            };
            r.from.height_m(p) + (r.to.height_m(p) - r.from.height_m(p)) * k
        }
        _ => 0.0,
    }
}

/// Purpose: the height a track end must meet: the station's level rail top, or the rail top of
/// the track its switch sits on; None for a free end.
fn fixed_height(dz: &Design, h: &Heights, anchor: &Anchor, at: P2) -> Option<f64> {
    match anchor {
        Anchor::Station { station, .. } => h.stations.get(station).map(|s| s.rail_m),
        Anchor::Switch { switch, .. } => {
            let sw = dz.network.switches.iter().find(|w| w.id == *switch)?;
            let parent = dz.track(sw.track)?;
            let prof = h.tracks.get(&sw.track)?;
            let n = nearest(&parent.centre, at)?;
            Some(prof.rail_at(n.s))
        }
        Anchor::Free { .. } => None,
    }
}

/// Purpose: the parent track a track's anchors depend on (switch anchors).
fn parents(dz: &Design, id: u32) -> Vec<u32> {
    let Some(t) = dz.doc_track(id) else {
        return vec![];
    };
    [Some(&t.start), t.end.as_ref()]
        .into_iter()
        .flatten()
        .filter_map(|a| match a {
            Anchor::Switch { switch, .. } => dz
                .network
                .switches
                .iter()
                .find(|w| w.id == *switch)
                .map(|w| w.track)
                .filter(|p| *p != id),
            _ => None,
        })
        .collect()
}

/// Purpose: give every station and track its heights from the terrain and check the gradients.
/// Side effects: sets `dz.heights` and adds findings to `dz.issues`. Does nothing without terrain.
pub fn profiles(dz: &mut Design, terrain: &Terrain) {
    let designed = dz.network.tracks.iter().any(|t| t.design_profile.is_some());
    if terrain.is_empty() && !designed {
        return;
    }
    let mut h = Heights::default();
    let mut issues: Vec<Issue> = Vec::new();
    // Ramps sized for the ground under them, before the profiles that follow them.
    if !terrain.is_empty() {
        ramps_on_ground(dz, terrain, &mut issues);
    }
    let ground = |p: P2| {
        let [lon, lat] = dz.proj.to_lonlat(p);
        terrain.height(lon, lat)
    };

    // Stations: level, at the mean smoothed ground along the station tracks.
    for st in &dz.stations {
        let Some(doc) = dz.network.stations.iter().find(|s| s.id == st.id) else {
            continue;
        };
        let p = dz.params_for(dz.station_mode(doc)).clone();
        let s = stations_along(st.end_a(1) - st.end_a(0));
        let raw: Vec<Option<f64>> = s
            .iter()
            .map(|a| ground(st.point(a + st.end_a(0), 0.0)))
            .collect();
        let Some(filled) = fill(&s, &raw) else {
            continue;
        };
        let sm = smooth(&s, &filled, p.terrain_smoothing_window_m);
        let mean = sm.iter().sum::<f64>() / sm.len() as f64;
        let (lo, hi) = sm
            .iter()
            .fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), v| {
                (a.min(*v), b.max(*v))
            });
        let rail = mean + st.level.height_m(&p);
        let fall = hi - lo;
        let text = msg!(
            "rail.terrain.station_height",
            station = doc.name.clone(),
            rail = format!("{rail:.1} m"),
            low = format!("{lo:.1}"),
            high = format!("{hi:.1} m")
        );
        if st.level == Level::Street && fall > 2.0 * p.terrain_street_level_tolerance_m {
            issues.push(Issue::warning(
                msg!(
                    "rail.terrain.station_street_falls",
                    height = text,
                    fall = format!("{fall:.1} m"),
                    regrade = format!("{:.1} m", fall / 2.0)
                ),
                Some(st.centre),
                st.id,
            ));
        } else {
            issues.push(Issue::info(text, Some(st.centre), Some(st.id)));
        }
        h.stations.insert(
            st.id,
            StationHeight {
                rail_m: rail,
                ground_min_m: lo,
                ground_max_m: hi,
            },
        );
    }

    // Tracks, each after the tracks its switches sit on.
    let mut todo: Vec<u32> = dz.tracks.iter().map(|g| g.id).collect();
    for _ in 0..=todo.len() {
        if todo.is_empty() {
            break;
        }
        let ready: Vec<u32> = todo
            .iter()
            .copied()
            .filter(|id| {
                parents(dz, *id)
                    .iter()
                    .all(|p| !todo.contains(p) || dz.track(*p).is_none())
            })
            .collect();
        // A loop of switch anchors: take the rest as they are.
        let batch = if ready.is_empty() {
            todo.clone()
        } else {
            ready
        };
        for id in &batch {
            if let Some(prof) = track_profile(dz, &h, *id, &ground, &mut issues) {
                h.tracks.insert(*id, prof);
            }
        }
        todo.retain(|id| !batch.contains(id));
    }
    dz.issues.extend(issues);
    dz.heights = h;
}

/// Purpose: size and place every track's ramps again for the smoothed ground under it (the fitting
/// sized them for flat ground), so a ramp on a slope keeps its rail top within the mode's maximum
/// gradient: longer where the ground rises with it, shorter where the ground falls away. A track
/// with an imported rail top, or without ground data along it, keeps its ramps. The ramp findings
/// of the fitting, and the switches-on-a-ramp warnings, are given again for the ramps as they now
/// lie. Side effects: changes the tracks' ramps and level zones and the design's findings; adds
/// the new findings to `issues`.
fn ramps_on_ground(dz: &mut Design, terrain: &Terrain, issues: &mut Vec<Issue>) {
    let proj = dz.proj;
    let ground = |p: P2| {
        let [lon, lat] = proj.to_lonlat(p);
        terrain.height(lon, lat)
    };
    let mut moved: Vec<u32> = Vec::new();
    for k in 0..dz.tracks.len() {
        let id = dz.tracks[k].id;
        let Some(t) = dz.doc_track(id) else {
            continue;
        };
        if t.design_profile
            .as_ref()
            .is_some_and(|d| !d.pvis.is_empty())
        {
            continue;
        }
        let g = &dz.tracks[k];
        if g.ramps.is_empty() {
            continue;
        }
        let p = dz.track_params(id);
        let s = stations_along(g.length);
        let raw: Vec<Option<f64>> = s.iter().map(|x| ground(at_s(&g.centre, *x).p)).collect();
        let Some(filled) = fill(&s, &raw) else {
            continue;
        };
        let sm = smooth(&s, &filled, p.terrain_smoothing_window_m);
        let clear: Vec<[f64; 2]> = dz
            .switches
            .iter()
            .filter(|sw| sw.track == id)
            .map(|sw| [sw.s0, sw.s1])
            .collect();
        let (t, p) = (t.clone(), p.clone());
        let at = |x: f64| interp(&s, &sm, x);
        let found = crate::alignment::ramps_on_ground(&mut dz.tracks[k], &t, &p, &clear, &at);
        dz.issues.retain(|i| {
            !(i.ref_id == Some(id) && crate::alignment::RAMP_FINDINGS.contains(&i.msg.key.as_str()))
        });
        issues.extend(found);
        moved.push(id);
    }
    // Switches on a ramp, as the design checks give them, for the ramps that moved.
    let mut redone: Vec<u32> = Vec::new();
    for sw in &dz.switches {
        if !moved.contains(&sw.track) {
            continue;
        }
        let Some(g) = dz.track(sw.track) else {
            continue;
        };
        redone.push(sw.id);
        let no_room =
            sw.kind == crate::model::SwitchKind::Merge && (sw.s0 < -0.5 || sw.s1 > g.length + 0.5);
        if !no_room && g.ramps.iter().any(|r| !(sw.s1 < r.s0 || sw.s0 > r.s1)) {
            issues.push(Issue::warning(
                msg!("rail.switch.on_ramp", name = &sw.label),
                sw.toes.first().copied(),
                sw.id,
            ));
        }
    }
    dz.issues.retain(|i| {
        !(i.msg.key == "rail.switch.on_ramp" && i.ref_id.is_some_and(|r| redone.contains(&r)))
    });
}

/// Purpose: a rail top as near to `z` as the maximum gradient `g` (m per m) allows: half way between
/// the highest profile under `z` and the lowest above it that keep within the gradient. A fixed height
/// at an end (a station, a switch) is met exactly.
/// Output: None when the two fixed heights are further apart than the gradient allows over the
/// track's length; the profile then stays as it is and its steep stretches are reported.
fn within_gradient(
    s: &[f64],
    z: &[f64],
    g: f64,
    z0: Option<f64>,
    z1: Option<f64>,
) -> Option<Vec<f64>> {
    let n = z.len();
    let len = *s.last()?;
    if let (Some(a), Some(b)) = (z0, z1) {
        if (b - a).abs() > g * len {
            return None;
        }
    }
    let (mut lo, mut hi) = (z.to_vec(), z.to_vec());
    for i in 1..n {
        let d = g * (s[i] - s[i - 1]);
        lo[i] = lo[i].min(lo[i - 1] + d);
        hi[i] = hi[i].max(hi[i - 1] - d);
    }
    for i in (0..n.saturating_sub(1)).rev() {
        let d = g * (s[i + 1] - s[i]);
        lo[i] = lo[i].min(lo[i + 1] + d);
        hi[i] = hi[i].max(hi[i + 1] - d);
    }
    Some(
        (0..n)
            .map(|i| {
                let mut r = (lo[i] + hi[i]) / 2.0;
                // Within reach of the fixed heights at the ends.
                for (fixed, d) in [(z0, s[i]), (z1, len - s[i])] {
                    if let Some(f) = fixed {
                        r = r.clamp(f - g * d, f + g * d);
                    }
                }
                r
            })
            .collect(),
    )
}

/// Purpose: the rail top on the bridges, viaducts and tunnels a planner marked on a track (B101).
/// Inputs: the structures, the chainages, the rail top worked out from the ground (changed in place)
/// and the gradient the approaches climb at (m per m). A structure with its own rail top holds it
/// from end to end, and the track on either side climbs or falls to meet it at the gradient; one
/// without runs on a straight grade between the rail tops at its ends.
fn on_structures(spans: &[StructureSpan], s: &[f64], rail: &mut [f64], g: f64) {
    let Some(&len) = s.last() else {
        return;
    };
    for x in spans {
        let (a, b) = (x.from_m.min(x.to_m).max(0.0), x.from_m.max(x.to_m).min(len));
        if b <= a {
            continue;
        }
        let at = |rail: &[f64], c: f64| {
            let i = s.partition_point(|v| *v < c).min(s.len() - 1);
            if i == 0 || (s[i] - c).abs() < 1e-9 {
                return rail[i];
            }
            let k = (c - s[i - 1]) / (s[i] - s[i - 1]);
            rail[i - 1] + (rail[i] - rail[i - 1]) * k
        };
        let (za, zb) = (at(rail, a), at(rail, b));
        match x.rail_m {
            None => {
                for (c, r) in s.iter().zip(rail.iter_mut()) {
                    if *c >= a && *c <= b {
                        *r = za + (zb - za) * (c - a) / (b - a);
                    }
                }
            }
            Some(deck) => {
                let g = g.max(1e-4);
                let (la, lb) = ((deck - za).abs() / g, (deck - zb).abs() / g);
                for (c, r) in s.iter().zip(rail.iter_mut()) {
                    if *c >= a && *c <= b {
                        *r = deck;
                    } else if *c < a && a - c < la {
                        *r += (deck - za) * (1.0 - (a - c) / la);
                    } else if *c > b && c - b < lb {
                        *r += (deck - zb) * (1.0 - (c - b) / lb);
                    }
                }
            }
        }
    }
}

/// Purpose: say what keeping within the maximum gradient costs a track at ground level: one note for
/// its cuttings and one for its embankments, each with the greatest depth or height and the length in
/// all. Differences within the mode's tolerance for ground-level track are left out.
#[allow(clippy::too_many_arguments)]
fn earthworks(
    g: &TrackGeo,
    id: u32,
    s: &[f64],
    rail: &[f64],
    ground: &[f64],
    p: &ModeParams,
    spans: &[StructureSpan],
    issues: &mut Vec<Issue>,
) {
    let tol = p.terrain_street_level_tolerance_m;
    for (key, sign) in [
        ("rail.terrain.cutting", -1.0),
        ("rail.terrain.embankment", 1.0),
    ] {
        let (mut worst, mut length) = (None::<usize>, 0.0);
        for i in 0..s.len() {
            let off = sign * (rail[i] - ground[i]);
            if g.level_at(s[i]) != Some(Level::Street)
                || off <= tol
                || spans.iter().any(|x| x.holds(s[i]))
            {
                continue;
            }
            length += if i + 1 < s.len() {
                s[i + 1] - s[i]
            } else {
                0.0
            };
            if worst.is_none_or(|w| off > sign * (rail[w] - ground[w])) {
                worst = Some(i);
            }
        }
        let Some(w) = worst else {
            continue;
        };
        issues.push(Issue::info(
            crate::issue::Msg::new(key)
                .arg("height", format!("{:.1} m", (rail[w] - ground[w]).abs()))
                .arg("length", fmt_m(length.max(PROFILE_STEP_M)))
                .arg("at", format!("{:.2}", s[w] / 1000.0))
                .arg("max", format!("{:.1} ‰", p.max_gradient_permille)),
            Some(at_s(&g.centre, s[w]).p),
            Some(id),
        ));
    }
}

#[allow(clippy::type_complexity)]
fn track_profile(
    dz: &Design,
    h: &Heights,
    id: u32,
    ground: &dyn Fn(P2) -> Option<f64>,
    issues: &mut Vec<Issue>,
) -> Option<Profile> {
    let g = dz.track(id)?;
    let t = dz.doc_track(id)?;
    let p = dz.track_params(id);
    let s = stations_along(g.length);
    let raw: Vec<Option<f64>> = s.iter().map(|x| ground(at_s(&g.centre, *x).p)).collect();
    // An imported design keeps its own rail top (#291), with or without the ground under it.
    if let Some(dp) = t.design_profile.as_ref().filter(|d| !d.pvis.is_empty()) {
        return Some(design_profile(dp, g, p, id, s, raw, issues));
    }
    let filled = fill(&s, &raw)?;
    let sm = smooth(&s, &filled, p.terrain_smoothing_window_m);
    let mut rail: Vec<f64> = s
        .iter()
        .zip(&sm)
        .map(|(x, gz)| gz + offset(g, *x, p))
        .collect();

    // Tie in to the stations and switches at the ends.
    let at0 = g.centre.first().map(|q| q.p)?;
    let at1 = g.centre.last().map(|q| q.p)?;
    let z0 = fixed_height(dz, h, &t.start, at0);
    let z1 = t.end.as_ref().and_then(|e| fixed_height(dz, h, e, at1));
    let gt = (p.max_gradient() * p.terrain_tie_in_gradient_share).max(1e-4);
    let d0 = z0.map(|z| z - rail[0]).unwrap_or(0.0);
    let d1 = z1.map(|z| z - rail[rail.len() - 1]).unwrap_or(0.0);
    let (mut l0, mut l1) = (d0.abs() / gt, d1.abs() / gt);
    if l0 + l1 > g.length && l0 + l1 > 0.0 {
        let k = g.length / (l0 + l1);
        l0 *= k;
        l1 *= k;
    }
    for (x, r) in s.iter().zip(rail.iter_mut()) {
        if l0 > 1e-9 && *x < l0 {
            *r += d0 * (1.0 - x / l0);
        } else if l0 <= 1e-9 && *x <= 1e-9 {
            *r += d0;
        }
        let back = g.length - x;
        if l1 > 1e-9 && back < l1 {
            *r += d1 * (1.0 - back / l1);
        } else if l1 <= 1e-9 && back <= 1e-9 {
            *r += d1;
        }
    }
    // A railway off the street is built with cuttings and embankments: its rail top keeps within the
    // maximum gradient instead of following every rise of the ground model, which beside a cutting or
    // an embankment is not the height of the line (Syria test, bug 23: hundreds of gradients of 40 to
    // 580 ‰ on existing formation). A tram or light rail line runs in the street and follows it.
    let street_running = matches!(dz.track_mode(id), RailMode::Tram | RailMode::LightRail);
    if !street_running {
        if let Some(limited) = within_gradient(&s, &rail, p.max_gradient(), z0, z1) {
            rail = limited;
        }
    }
    // Bridges, viaducts and tunnels the planner marked carry the rail top over or under the ground.
    on_structures(&t.structures, &s, &mut rail, gt);
    let grade: Vec<f64> = s
        .windows(2)
        .zip(rail.windows(2))
        .map(|(a, b)| 1000.0 * (b[1] - b[0]) / (a[1] - a[0]).max(1e-9))
        .collect();

    // Too steep: one finding per stretch.
    let limit = p.max_gradient_permille + GRADIENT_TOLERANCE_PERMILLE;
    let mut i = 0;
    while i < grade.len() {
        if grade[i].abs() <= limit {
            i += 1;
            continue;
        }
        let a = i;
        while i < grade.len() && grade[i].abs() > limit {
            i += 1;
        }
        let worst = (a..i)
            .max_by(|x, y| grade[*x].abs().total_cmp(&grade[*y].abs()))
            .unwrap_or(a);
        let tie = (l0 > 0.0 && s[a] < l0) || (l1 > 0.0 && s[i] > g.length - l1);
        let why = if tie {
            msg!("rail.terrain.steep_tie_in")
        } else {
            msg!("rail.terrain.steep_ground")
        };
        issues.push(Issue::warning(
            crate::issue::Msg::new(if grade[worst] > 0.0 {
                "rail.terrain.track_climbs"
            } else {
                "rail.terrain.track_falls"
            })
            .arg("gradient", format!("{:.1} ‰", grade[worst].abs()))
            .arg("length", fmt_m(s[i] - s[a]))
            .arg("from", format!("{:.2}", s[a] / 1000.0))
            .arg("to", format!("{:.2}", s[i] / 1000.0))
            .arg("max", format!("{:.1} ‰", p.max_gradient_permille))
            .arg("why", why),
            Some(at_s(&g.centre, (s[worst] + s[worst + 1]) / 2.0).p),
            id,
        ));
    }

    // Street-level track lifted off or sunk into the ground by the tie-ins.
    let tol = p.terrain_street_level_tolerance_m;
    let spans = &t.structures;
    if !street_running {
        earthworks(g, id, &s, &rail, &sm, p, spans, issues);
    }
    let mut i = if street_running { 0 } else { s.len() };
    while i < s.len() {
        let off = rail[i] - sm[i];
        let street =
            g.level_at(s[i]) == Some(Level::Street) && !spans.iter().any(|x| x.holds(s[i]));
        if !street || off.abs() <= tol {
            i += 1;
            continue;
        }
        let a = i;
        let mut worst = i;
        while i < s.len()
            && g.level_at(s[i]) == Some(Level::Street)
            && !spans.iter().any(|x| x.holds(s[i]))
            && (rail[i] - sm[i]).abs() > tol
        {
            if (rail[i] - sm[i]).abs() > (rail[worst] - sm[worst]).abs() {
                worst = i;
            }
            i += 1;
        }
        let d = rail[worst] - sm[worst];
        issues.push(Issue::warning(
            crate::issue::Msg::new(if d > 0.0 {
                "rail.terrain.street_track_above"
            } else {
                "rail.terrain.street_track_below"
            })
            .arg("height", format!("{:.1} m", d.abs()))
            .arg("length", fmt_m(s[i - 1] - s[a]))
            .arg("tolerance", format!("{tol:.1} m")),
            Some(at_s(&g.centre, s[worst]).p),
            id,
        ));
    }

    Some(Profile {
        s,
        ground: raw,
        ground_smooth: sm,
        rail,
        grade_permille: grade,
    })
}

/// Purpose: the profile of a track whose rail top an imported design fixes: the design's heights along
/// the fitted track (its chainages stretched onto the track's length), with the ground where there is
/// some for the earthworks and street-level findings. Grades above the mode's maximum are reported.
fn design_profile(
    dp: &crate::model::DesignProfile,
    g: &TrackGeo,
    p: &crate::params::ModeParams,
    id: u32,
    s: Vec<f64>,
    raw: Vec<Option<f64>>,
    issues: &mut Vec<Issue>,
) -> Profile {
    let k = if dp.length_m > 0.0 && g.length > 0.0 {
        dp.length_m / g.length
    } else {
        1.0
    };
    let rail: Vec<f64> = s.iter().map(|x| dp.height_at(x * k)).collect();
    let sm = match fill(&s, &raw) {
        Some(f) => smooth(&s, &f, p.terrain_smoothing_window_m),
        None => rail.clone(),
    };
    let grade: Vec<f64> = s
        .windows(2)
        .zip(rail.windows(2))
        .map(|(a, b)| 1000.0 * (b[1] - b[0]) / (a[1] - a[0]).max(1e-9))
        .collect();
    let limit = p.max_gradient_permille + GRADIENT_TOLERANCE_PERMILLE;
    if let Some((i, gw)) = grade
        .iter()
        .enumerate()
        .max_by(|a, b| a.1.abs().total_cmp(&b.1.abs()))
        .filter(|(_, gw)| gw.abs() > limit)
    {
        issues.push(Issue::warning(
            crate::issue::Msg::new("rail.terrain.design_steep")
                .arg("gradient", format!("{:.1} ‰", gw.abs()))
                .arg("at", format!("{:.2}", s[i] / 1000.0))
                .arg("max", format!("{:.1} ‰", p.max_gradient_permille)),
            Some(at_s(&g.centre, (s[i] + s[i + 1]) / 2.0).p),
            id,
        ));
    }
    if raw.iter().any(|z| z.is_some()) {
        earthworks(g, id, &s, &rail, &sm, p, &[], issues);
    }
    Profile {
        s,
        ground: raw,
        ground_smooth: sm,
        rail,
        grade_permille: grade,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tile sloping east at `k` m per degree of longitude, `base` m at its west edge.
    fn slope(t: &mut Terrain, x: i32, y: i32, base: f64, k: f64) {
        let h: Vec<Option<f64>> = Terrain::tile_points(x, y)
            .iter()
            .map(|[lon, _]| Some(base + k * (lon - x as f64 * TILE_DEG)))
            .collect();
        t.add_tile(x, y, &h).unwrap();
    }

    #[test]
    fn a_design_profile_rounds_its_grade_changes() {
        use crate::model::{DesignProfile, DesignPvi};
        let dp = DesignProfile {
            length_m: 1000.0,
            pvis: vec![
                DesignPvi {
                    s_m: 0.0,
                    z_m: 100.0,
                    curve_m: 0.0,
                },
                DesignPvi {
                    s_m: 500.0,
                    z_m: 110.0,
                    curve_m: 200.0,
                },
                DesignPvi {
                    s_m: 1000.0,
                    z_m: 110.0,
                    curve_m: 0.0,
                },
            ],
        };
        assert!((dp.height_at(200.0) - 104.0).abs() < 1e-9);
        assert!((dp.height_at(800.0) - 110.0).abs() < 1e-9);
        // Mid curve: the PVI less a quarter of the grade change times an eighth of the length.
        assert!((dp.height_at(500.0) - (110.0 - 0.02 * 200.0 / 8.0)).abs() < 1e-9);
        // Tangent at both ends of the curve.
        assert!((dp.height_at(400.0) - 108.0).abs() < 1e-9);
        assert!((dp.height_at(600.0) - 110.0).abs() < 1e-9);
    }

    #[test]
    fn heights_interpolate_inside_a_tile() {
        let mut t = Terrain::new();
        slope(&mut t, 100, 500, 10.0, 1000.0);
        let h = t.height(1.005, 5.003).unwrap();
        assert!((h - 15.0).abs() < 1e-3, "{h}");
        assert!(t.height(2.0, 5.0).is_none());
        assert!(t.add_tile(0, 0, &[Some(1.0)]).is_err());
    }

    #[test]
    fn smoothing_takes_out_a_building() {
        let s: Vec<f64> = (0..41).map(|i| i as f64 * 10.0).collect();
        let mut v = vec![20.0; 41];
        for x in v.iter_mut().take(23).skip(19) {
            *x = 45.0; // a 30 m wide building
        }
        let sm = smooth(&s, &v, 100.0);
        assert!(sm.iter().all(|z| (z - 20.0).abs() < 1e-9), "{sm:?}");
        // A uniform slope stays as it is, also at the ends.
        let v: Vec<f64> = s.iter().map(|x| 5.0 + 0.03 * x).collect();
        let sm = smooth(&s, &v, 100.0);
        assert!(
            sm.iter().zip(&v).all(|(a, b)| (a - b).abs() < 1e-9),
            "{sm:?}"
        );
    }

    /// Builds the sample network on ground rising east at `per_mille`, loading the tiles the
    /// build asks for.
    fn on_slope(mode: crate::params::RailMode, per_mille: f64) -> Design {
        on_ground(&crate::sample::sample(mode, 13.4, 52.5), per_mille)
    }

    /// A design on ground rising east at `per_mille`.
    fn on_ground(net: &crate::model::Network, per_mille: f64) -> Design {
        on_heights(net, &|p| 100.0 + per_mille / 1000.0 * p.x)
    }

    /// A design on ground of the height `ground` gives each point (local metres).
    fn on_heights(net: &crate::model::Network, ground: &dyn Fn(P2) -> f64) -> Design {
        let none = BTreeMap::new();
        let mut t = Terrain::new();
        let mut dz = crate::design::build_with_terrain(net, None, &[], &[], &none, &t);
        for _ in 0..3 {
            let want = missing_tiles(&dz, &t);
            if want.is_empty() {
                break;
            }
            for (x, y) in want {
                let h: Vec<Option<f64>> = Terrain::tile_points(x, y)
                    .iter()
                    .map(|[lon, lat]| Some(ground(dz.proj.to_xy(*lon, *lat))))
                    .collect();
                t.add_tile(x, y, &h).unwrap();
            }
            dz = crate::design::build_with_terrain(net, None, &[], &[], &none, &t);
        }
        assert!(missing_tiles(&dz, &t).is_empty());
        dz
    }

    #[test]
    fn stations_are_level_and_tracks_tie_in_to_them() {
        let dz = on_slope(crate::params::RailMode::RegionalRail, 4.0);
        assert_eq!(dz.heights.stations.len(), dz.stations.len());
        for st in &dz.stations {
            let h = &dz.heights.stations[&st.id];
            // Level at the ground under the station's middle (street level, uniform slope).
            let want = 100.0 + 0.004 * st.centre.x;
            assert!((h.rail_m - want).abs() < 0.05, "{} vs {want}", h.rail_m);
            assert!(h.ground_max_m - h.ground_min_m > 0.5);
        }
        let g = dz.track(3).unwrap();
        let prof = &dz.heights.tracks[&3];
        let t = dz.doc_track(3).unwrap();
        let st = |a: &Anchor| match a {
            Anchor::Station { station, .. } => dz.heights.stations[station].rail_m,
            _ => panic!("station anchor"),
        };
        assert!((prof.rail[0] - st(&t.start)).abs() < 0.01);
        assert!((prof.rail.last().unwrap() - st(t.end.as_ref().unwrap())).abs() < 0.01);
        assert!((prof.s.last().unwrap() - g.length).abs() < 1e-6);
        // Gentle ground: within the maximum gradient, no warnings about it.
        let p = dz.track_params(3);
        assert!(prof.steepest().abs() <= p.max_gradient_permille + GRADIENT_TOLERANCE_PERMILLE);
        assert!(
            !dz.issues.iter().any(|i| i.text.contains("‰ over")),
            "{:?}",
            dz.issues
        );
        assert!(dz
            .issues
            .iter()
            .any(|i| i.text.contains("is level with its rails at")));
        // The topology carries the gradients.
        let topo = crate::topology::topology(&dz);
        let json = serde_json::to_value(&topo).unwrap();
        let graded = json["sections"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|s| !s["gradient_permille"].as_array().unwrap().is_empty())
            .count();
        assert!(graded > 0);
        // The view shows the profile and the station heights.
        let v = crate::view::view(&dz);
        let tr = v["tracks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["id"] == 3)
            .unwrap();
        assert!(tr["elevation"]["profile"].as_array().unwrap().len() > 10);
        assert!(v["stations"][0]["height"]["rail_m"].is_number());
    }

    #[test]
    fn steep_ground_is_reported() {
        let dz = on_slope(crate::params::RailMode::RegionalRail, 40.0);
        let steep: Vec<_> = dz
            .issues
            .iter()
            .filter(|i| i.text.contains("‰ over") && i.ref_id == Some(3))
            .collect();
        assert!(!steep.is_empty(), "{:?}", dz.issues);
        // Street-level stations on such a slope are flagged too.
        assert!(dz
            .issues
            .iter()
            .any(|i| i.text.contains("has to be regraded")));
    }

    #[test]
    fn a_profile_within_the_gradient_meets_its_fixed_ends() {
        let s: Vec<f64> = (0..101).map(|i| i as f64 * 10.0).collect();
        // Level ground with a 12 m ridge 200 m wide in the middle: its sides rise at 120 ‰.
        let z: Vec<f64> = s
            .iter()
            .map(|x| 50.0 + (12.0 - (x - 500.0).abs() * 0.12).max(0.0))
            .collect();
        let r = within_gradient(&s, &z, 0.02, Some(50.0), Some(51.0)).unwrap();
        assert!((r[0] - 50.0).abs() < 1e-9 && (r[100] - 51.0).abs() < 1e-9);
        for w in r.windows(2) {
            assert!((w[1] - w[0]).abs() <= 0.02 * 10.0 + 1e-9);
        }
        // Through the ridge, not over it: half cutting, half embankment on the way up to it.
        assert!(r[50] > 55.0 && r[50] < 59.0, "{}", r[50]);
        assert!(r.iter().zip(&z).all(|(a, b)| (a - b).abs() <= 6.5));
        // Ends further apart than the gradient allows: left as it is, to be reported.
        assert!(within_gradient(&s, &z, 0.02, Some(50.0), Some(80.0)).is_none());
    }

    /// The sample network of `mode` with track 3 raised onto a viaduct between its street-level
    /// stations, on ground rising east at `per_mille`: a ramp at each end of the track.
    fn viaduct_on_slope(mode: crate::params::RailMode, per_mille: f64) -> Design {
        let mut net = crate::sample::sample(mode, 13.4, 52.5);
        let t = net.tracks.iter_mut().find(|t| t.id == 3).unwrap();
        t.level = Level::Elevated;
        on_ground(&net, per_mille)
    }

    #[test]
    fn ramps_on_a_slope_follow_the_ground() {
        use crate::params::RailMode;
        for mode in [RailMode::Tram, RailMode::RegionalRail] {
            let flat = viaduct_on_slope(mode, 0.0);
            let dz = viaduct_on_slope(mode, 15.0);
            let (g0, g) = (flat.track(3).unwrap(), dz.track(3).unwrap());
            let p = dz.track_params(3);
            assert_eq!(
                g.ramps.len(),
                2,
                "{mode:?} {:?} {:?}",
                g.ramps,
                g.vert_levels
            );
            // Climbing east the ground adds to the ramp up onto the viaduct, which gets longer than
            // on flat ground; each ramp's straight part climbs or falls at the maximum gradient.
            for (r, r0) in g.ramps.iter().zip(&g0.ramps) {
                if r.to.height_m(p) > r.from.height_m(p) {
                    assert!(r.length > r0.length + 10.0, "{mode:?} {r:?} {r0:?}");
                }
                assert!((r.length - r0.length).abs() > 5.0, "{mode:?} {r:?} {r0:?}");
                assert!(
                    (r.gradient_permille - p.max_gradient_permille).abs() < 0.5,
                    "{mode:?} {r:?}"
                );
            }
            // The rail top keeps within the gradient along the ramps, and on the viaduct between
            // them it is the viaduct's height above the ground (not evened out).
            let prof = &dz.heights.tracks[&3];
            let limit = p.max_gradient_permille + GRADIENT_TOLERANCE_PERMILLE;
            for (i, gr) in prof.grade_permille.iter().enumerate() {
                let mid = (prof.s[i] + prof.s[i + 1]) / 2.0;
                if g.ramps.iter().any(|r| mid > r.s0 && mid < r.s1) {
                    // Away from the tie-ins to the stations at the ends.
                    let tie = prof.s[i] < 30.0 || prof.s[i + 1] > g.length - 30.0;
                    assert!(tie || gr.abs() <= limit, "{mode:?} {gr} ‰ at {mid}");
                }
            }
            let (a, b) = (g.ramps[0].s1, g.ramps[1].s0);
            let mid = (a + b) / 2.0;
            let i = prof.s.partition_point(|x| *x < mid);
            let over = prof.rail[i] - prof.ground_smooth[i];
            assert!(
                (over - Level::Elevated.height_m(p)).abs() < 0.5,
                "{mode:?} {over} m"
            );
            assert!(
                !dz.issues
                    .iter()
                    .any(|i| i.ref_id == Some(3) && i.text.contains("ramp")),
                "{mode:?} {:?}",
                dz.issues
            );
        }
    }

    #[test]
    fn a_railway_cuts_through_a_ridge_and_a_tram_climbs_it() {
        use crate::params::RailMode;
        let ridge = |mode: RailMode| {
            let net = crate::sample::sample(mode, 13.4, 52.5);
            let flat = crate::design::build(&net, None);
            let g = flat.track(3).unwrap();
            let mid = at_s(&g.centre, g.length / 2.0).p;
            // A ridge 20 m high across the middle of track 3, its sides far steeper than any railway.
            on_heights(&net, &|p| {
                100.0 + 20.0 * (-((p.x - mid.x).powi(2) + (p.y - mid.y).powi(2)) / 2.0e4).exp()
            })
        };
        let steep = |dz: &Design| {
            dz.issues
                .iter()
                .filter(|i| i.text.contains("‰ over") && i.ref_id == Some(3))
                .count()
        };
        let rail = ridge(RailMode::RegionalRail);
        assert_eq!(steep(&rail), 0, "{:?}", rail.issues);
        let p = rail.track_params(3);
        assert!(
            rail.heights.tracks[&3].steepest().abs()
                <= p.max_gradient_permille + GRADIENT_TOLERANCE_PERMILLE
        );
        let cut: Vec<_> = rail
            .issues
            .iter()
            .filter(|i| i.text.contains("runs in a cutting") && i.ref_id == Some(3))
            .collect();
        assert_eq!(cut.len(), 1, "{:?}", rail.issues);
        assert_eq!(cut[0].severity, crate::issue::Severity::Info);
        // A tram runs in the street: it follows the ground, and the gradient is reported.
        assert!(steep(&ridge(RailMode::Tram)) > 0);
    }

    #[test]
    fn a_bridge_marked_on_a_track_carries_it_over_a_valley_at_its_deck_level() {
        use crate::model::{SpanKind, StructureSpan};
        use crate::params::RailMode;
        let mut net = crate::sample::sample(RailMode::Tram, 13.4, 52.5);
        let flat = crate::design::build(&net, None);
        let g = flat.track(3).unwrap();
        let (len, mid) = (g.length, at_s(&g.centre, g.length / 2.0).p);
        // A valley 20 m deep across the middle of track 3: a tram follows the ground down and up.
        let w = 2.0 * (len / 8.0).powi(2);
        let valley = move |p: P2| {
            100.0 - 20.0 * (-((p.x - mid.x).powi(2) + (p.y - mid.y).powi(2)) / w).exp()
        };
        let on3 = |dz: &Design, what: &str| {
            dz.issues
                .iter()
                .filter(|i| i.text.contains(what) && i.ref_id == Some(3))
                .count()
        };
        assert!(on3(&on_heights(&net, &valley), "‰ over") > 0);
        // A bridge from valley side to valley side: a straight grade, nothing steep.
        let (a, b) = (len * 0.1, len * 0.9);
        let t3 = net.tracks.iter_mut().find(|t| t.id == 3).unwrap();
        t3.structures = vec![StructureSpan {
            from_m: a,
            to_m: b,
            kind: SpanKind::Bridge,
            rail_m: None,
        }];
        let dz = on_heights(&net, &valley);
        assert_eq!(on3(&dz, "‰ over"), 0, "{:?}", dz.issues);
        let prof = &dz.heights.tracks[&3];
        let at = |c: f64| prof.rail_at(c);
        assert!((at(len / 2.0) - (at(a) + at(b)) / 2.0).abs() < 0.2);
        assert_eq!(
            on3(&dz, "above the ground over") + on3(&dz, "below the ground over"),
            0
        );
        // A deck at 100 m: flat on the bridge.
        net.tracks
            .iter_mut()
            .find(|t| t.id == 3)
            .unwrap()
            .structures[0]
            .rail_m = Some(100.0);
        let dz = on_heights(&net, &valley);
        assert!((dz.heights.tracks[&3].rail_at(len / 2.0) - 100.0).abs() < 1e-6);
    }

    #[test]
    fn an_accepted_steep_stretch_is_information_with_its_reason() {
        use crate::issue::Severity;
        use crate::model::{AcceptKind, Accepted};
        let mut net = crate::sample::sample(crate::params::RailMode::RegionalRail, 13.4, 52.5);
        let steep = |dz: &Design| -> Vec<Issue> {
            dz.issues
                .iter()
                .filter(|i| i.accept == Some(AcceptKind::Gradient))
                .cloned()
                .collect()
        };
        let before = steep(&on_ground(&net, 40.0));
        assert!(!before.is_empty());
        assert!(before.iter().all(|i| i.severity == Severity::Warning));
        let (at, track) = (before[0].at.unwrap(), before[0].ref_id.unwrap());
        net.accepted.push(Accepted {
            kind: AcceptKind::Gradient,
            track,
            // Accepted a little beside the steepest spot, which shifts with the heights loaded.
            x: at.x + 30.0,
            y: at.y,
            reason: "Heights beside the cutting, not of the line".into(),
        });
        let after = steep(&on_ground(&net, 40.0));
        let kept: Vec<_> = after.iter().filter(|i| i.accepted.is_some()).collect();
        assert!(!kept.is_empty());
        assert!(kept
            .iter()
            .all(|i| i.severity == Severity::Info && i.ref_id == Some(track)));
        // Steep stretches of other tracks still count.
        assert_eq!(
            after.iter().filter(|i| i.ref_id != Some(track)).count(),
            before.iter().filter(|i| i.ref_id != Some(track)).count()
        );
    }

    #[test]
    fn without_terrain_nothing_changes() {
        let net = crate::sample::sample(crate::params::RailMode::Metro, 13.4, 52.5);
        let a = crate::design::build(&net, None);
        assert!(a.heights.tracks.is_empty());
        assert!(!a
            .issues
            .iter()
            .any(|i| i.text.contains("is level with its rails")));
    }
}
