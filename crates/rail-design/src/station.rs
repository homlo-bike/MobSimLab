//! Station layout: side and island platforms, one track per platform edge (ADR-0030 point 1).
//!
//! In the station frame `a` runs along the platforms (the rotation direction) and `n` across
//! them, positive to the left. The frame follows one constant curve when the station is curved
//! (ADR-0030 point 2 allows a large constant radius, checked by the platform-gap rule); straight is
//! the case of zero curvature. Each end is parallel, or tapered: the tracks round an island close up
//! to the normal track spacing on a pair of reverse curves, so a double-track line plugs straight in.
//! Tracks end in connection points at both ends of the station, singly or as adjacent pairs, which
//! the line's tracks must meet tangentially.

use crate::geom::P2;
use crate::model::{Level, Station};
use crate::params::ModeParams;

/// A station track.
#[derive(Debug, Clone, PartialEq)]
pub struct StationTrack {
    /// Offset across the station along the platforms, m (positive left).
    pub n: f64,
    /// Offset at a tapered end, where the tracks are at the normal track spacing, m.
    pub n_end: f64,
    /// Platform edge on the left of the track (looking along the rotation).
    pub platform_left: bool,
    /// Platform edge on the right.
    pub platform_right: bool,
}

/// A platform.
#[derive(Debug, Clone, PartialEq)]
pub struct Platform {
    /// Right edge offset, m.
    pub n0: f64,
    /// Left edge offset, m.
    pub n1: f64,
    /// Island (two edges) or side platform.
    pub island: bool,
    /// Station track along the right edge, if any.
    pub track_right: Option<usize>,
    /// Station track along the left edge, if any.
    pub track_left: Option<usize>,
}

/// A place where line tracks attach to the station.
#[derive(Debug, Clone, PartialEq)]
pub struct Connection {
    /// 0 behind the station, 1 ahead.
    pub end: u8,
    /// Station track indices (one, or two adjacent).
    pub tracks: Vec<usize>,
    /// Position (the middle of a pair).
    pub p: P2,
    /// Unit direction pointing out of the station.
    pub dir: P2,
    /// Track centre distance of a pair (0 for one track).
    pub spacing: f64,
    /// Curvature of the track here, going out of the station (1/m, left positive; 0 when straight), so a
    /// line track can ease out of a curved station instead of leaving it with a kink in curvature.
    pub k: f64,
}

/// One end of the station as built.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct EndGeo {
    /// The tracks close up to the normal spacing at this end.
    pub taper: bool,
    /// Distance from the centre to the end of the station tracks, m (positive).
    pub reach: f64,
    /// Distance from the centre to where the tracks start to close up, m (positive).
    pub start: f64,
    /// Length of the closing-up reverse curves, m.
    pub len: f64,
    /// Radius of the outermost track's reverse curves, m (infinite when parallel).
    pub radius: f64,
}

/// Derived station geometry.
#[derive(Debug, Clone, PartialEq)]
pub struct StationGeo {
    /// Station id.
    pub id: u32,
    /// Level.
    pub level: Level,
    /// Centre.
    pub centre: P2,
    /// Unit vector along the platforms at the centre.
    pub u: P2,
    /// Unit vector across, to the left, at the centre.
    pub v: P2,
    /// Curvature of the station's centre line, 1/m (positive turns left, 0 straight).
    pub k: f64,
    /// Both ends: 0 behind the centre, 1 ahead.
    pub ends: [EndGeo; 2],
    /// Half the width of the station box, m.
    pub half_w: f64,
    /// Half the platform length, m.
    pub platform_half: f64,
    /// Largest offset change of a track at a tapered end, m (0 when no track moves).
    pub max_delta: f64,
    /// Tracks, right to left.
    pub tracks: Vec<StationTrack>,
    /// Platforms, right to left.
    pub platforms: Vec<Platform>,
    /// Connection points at both ends.
    pub connections: Vec<Connection>,
}

/// Purpose: offset of a reverse curve of radius `r` that moves sideways by `delta` over `len`, at `x`.
fn reverse_curve(x: f64, len: f64, r: f64, delta: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    if x >= len {
        return delta;
    }
    let f = |w: f64| r - (r * r - w * w).max(0.0).sqrt();
    if x <= len / 2.0 {
        f(x)
    } else {
        delta - f(len - x)
    }
}

/// Purpose: length of a pair of reverse curves of radius `r` that move a track sideways by `delta`, m.
pub fn taper_length(r: f64, delta: f64) -> f64 {
    if delta <= 0.0 {
        return 0.0;
    }
    let h = r - delta / 2.0;
    2.0 * (r * r - h * h).max(0.0).sqrt()
}

/// Purpose: radius of the reverse curves that move a track sideways by `delta` over `len`, m.
pub fn taper_radius(len: f64, delta: f64) -> f64 {
    if delta <= 0.0 {
        return f64::INFINITY;
    }
    ((len / 2.0).powi(2) + (delta / 2.0).powi(2)) / delta
}

impl StationGeo {
    /// Purpose: a point on the centre line `a` metres along it from the centre.
    pub fn centre_at(&self, a: f64) -> P2 {
        if self.k == 0.0 {
            return self.centre.add(self.u.mul(a));
        }
        let th = self.k * a;
        self.centre
            .add(self.u.mul(th.sin() / self.k))
            .add(self.v.mul((1.0 - th.cos()) / self.k))
    }
    /// Purpose: the unit direction of the centre line at `a` (towards end 1).
    pub fn dir_at(&self, a: f64) -> P2 {
        let th = self.k * a;
        self.u.mul(th.cos()).add(self.v.mul(th.sin()))
    }
    /// Purpose: a point in the station frame (`a` along the centre line, `n` across) in local metres.
    pub fn point(&self, a: f64, n: f64) -> P2 {
        self.centre_at(a).add(self.dir_at(a).left().mul(n))
    }
    /// Purpose: the station frame coordinates (`a`, `n`) of a local point.
    pub fn local(&self, q: P2) -> (f64, f64) {
        if self.k == 0.0 {
            let d = q.sub(self.centre);
            return (d.dot(self.u), d.dot(self.v));
        }
        let c = self.centre.add(self.v.mul(1.0 / self.k));
        let w = q.sub(c);
        let r = w.len();
        let th = if self.k > 0.0 {
            w.dot(self.u).atan2(-w.dot(self.v))
        } else {
            (-w.dot(self.u)).atan2(w.dot(self.v))
        };
        (th / self.k, (1.0 - r * self.k.abs()) / self.k)
    }
    /// Purpose: the signed position of an end along the centre line (negative for end 0), m.
    pub fn end_a(&self, end: u8) -> f64 {
        let e = &self.ends[end.min(1) as usize];
        if end == 1 {
            e.reach
        } else {
            -e.reach
        }
    }
    /// Purpose: the offset of station track `i` at `a`, following the tapers.
    pub fn track_n(&self, i: usize, a: f64) -> f64 {
        let t = &self.tracks[i];
        let mut n = t.n;
        if self.max_delta <= 0.0 {
            return n;
        }
        for (e, end) in self.ends.iter().enumerate() {
            if !end.taper {
                continue;
            }
            let x = if e == 1 { a } else { -a } - end.start;
            let f = reverse_curve(x, end.len, end.radius, self.max_delta) / self.max_delta;
            n += (t.n_end - t.n) * f;
        }
        n
    }
    /// Purpose: the offset of station track `i` at an end of the station.
    pub fn track_n_end(&self, i: usize, end: u8) -> f64 {
        self.track_n(i, self.end_a(end))
    }
    /// Purpose: whether the station is a straight box with parallel tracks.
    fn plain(&self) -> bool {
        self.k == 0.0 && !self.ends.iter().any(|e| e.taper)
    }
    /// Purpose: positions along the centre line to sample a line in the station at, from `a0` to `a1`.
    pub fn stations_between(&self, a0: f64, a1: f64) -> Vec<f64> {
        if self.plain() {
            return vec![a0, a1];
        }
        let n = ((a1 - a0).abs() / 2.0).ceil().max(1.0) as usize;
        (0..=n)
            .map(|i| a0 + (a1 - a0) * i as f64 / n as f64)
            .collect()
    }
    /// Purpose: the line of station track `i` from end 0 to end 1.
    pub fn track_points(&self, i: usize) -> Vec<P2> {
        self.stations_between(self.end_a(0), self.end_a(1))
            .into_iter()
            .map(|a| self.point(a, self.track_n(i, a)))
            .collect()
    }
    /// Purpose: the line at a fixed offset `n` from end 0 to end 1 (the box sides and centre line).
    pub fn offset_points(&self, n: f64) -> Vec<P2> {
        self.stations_between(self.end_a(0), self.end_a(1))
            .into_iter()
            .map(|a| self.point(a, n))
            .collect()
    }
    /// Purpose: the distance along station track `i` from end 0 to the station position `a`, m.
    pub fn track_s(&self, i: usize, a: f64) -> f64 {
        let a = a.clamp(self.end_a(0), self.end_a(1));
        if self.plain() {
            return a - self.end_a(0);
        }
        let mut s = 0.0;
        let mut prev: Option<P2> = None;
        for x in self.stations_between(self.end_a(0), a) {
            let p = self.point(x, self.track_n(i, x));
            if let Some(q) = prev {
                s += p.dist(q);
            }
            prev = Some(p);
        }
        s
    }
    /// Purpose: the station position `a` at distance `s` along station track `i` from end 0.
    pub fn track_a(&self, i: usize, s: f64) -> f64 {
        if self.plain() {
            return s + self.end_a(0);
        }
        let (mut lo, mut hi) = (self.end_a(0), self.end_a(1));
        for _ in 0..40 {
            let mid = (lo + hi) / 2.0;
            if self.track_s(i, mid) < s {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        (lo + hi) / 2.0
    }
    /// Purpose: the right and left edge offsets of platform `j` at `a`; edges move with their tracks.
    pub fn platform_edges(&self, j: usize, a: f64) -> (f64, f64) {
        let pl = &self.platforms[j];
        let shift = |t: Option<usize>| t.map(|i| self.track_n(i, a) - self.tracks[i].n);
        let (sr, sl) = (shift(pl.track_right), shift(pl.track_left));
        let n0 = pl.n0 + sr.or(sl).unwrap_or(0.0);
        let n1 = pl.n1 + sl.or(sr).unwrap_or(0.0);
        (n0, n1)
    }
    /// Purpose: the platform positions along the centre line where platform `j` is at least 0.6 m wide.
    fn platform_span(&self, j: usize) -> (f64, f64) {
        let wide = |a: f64| {
            let (n0, n1) = self.platform_edges(j, a);
            n1 - n0 >= 0.6
        };
        let (mut a0, mut a1) = (-self.platform_half, self.platform_half);
        while a0 < a1 && !wide(a0) {
            a0 += 0.25;
        }
        while a1 > a0 && !wide(a1) {
            a1 -= 0.25;
        }
        (a0, a1)
    }
    /// Purpose: the outline of platform `j` (narrowed tips included, down to 0.6 m wide).
    pub fn platform_ring(&self, j: usize) -> Vec<P2> {
        let mut ring = self.platform_edge_points(j, false);
        ring.extend(self.platform_edge_points(j, true).into_iter().rev());
        ring
    }
    /// Purpose: one edge line of platform `j` from end 0 to end 1 (`left` true: its left edge).
    pub fn platform_edge_points(&self, j: usize, left: bool) -> Vec<P2> {
        let (a0, a1) = self.platform_span(j);
        self.stations_between(a0, a1)
            .into_iter()
            .map(|a| {
                let (n0, n1) = self.platform_edges(j, a);
                self.point(a, if left { n1 } else { n0 })
            })
            .collect()
    }
    /// Purpose: the platform length at full width, between the tapers, m.
    pub fn usable_platform_m(&self) -> f64 {
        let (a0, a1) = self.usable_span();
        a1 - a0
    }
    /// Purpose: the part of the platforms at full width, as `a` from and to (the tapered tips left out).
    pub fn usable_span(&self) -> (f64, f64) {
        let part = |e: &EndGeo| {
            if e.taper {
                e.start.min(self.platform_half)
            } else {
                self.platform_half
            }
        };
        (-part(&self.ends[0]), part(&self.ends[1]))
    }
    /// Purpose: the smallest radius of the track along the platforms, m (infinite when straight).
    pub fn platform_radius_m(&self) -> f64 {
        if self.k == 0.0 {
            return f64::INFINITY;
        }
        self.tracks
            .iter()
            .filter(|t| t.platform_left || t.platform_right)
            .map(|t| (1.0 - self.k * t.n).abs() / self.k.abs())
            .fold(f64::INFINITY, f64::min)
    }
    /// Purpose: extra gap at the doors from the curve, mm (`63000 / (2 R)`, 0 when straight).
    pub fn curve_gap_mm(&self) -> f64 {
        let r = self.platform_radius_m();
        if r.is_finite() {
            63_000.0 / (2.0 * r)
        } else {
            0.0
        }
    }
    /// Purpose: the connection point for an end and a set of station tracks, if it exists.
    pub fn connection(&self, end: u8, tracks: &[usize]) -> Option<&Connection> {
        self.connections
            .iter()
            .find(|c| c.end == end && c.tracks == tracks)
    }
}

/// Purpose: the shortest and the automatic taper length past the platform end for a mode, m, given
/// how far the outermost track moves (`delta`): the reverse curves at the mode's smallest radius and
/// at its recommended radius.
pub fn taper_bounds(p: &ModeParams, delta: f64) -> (f64, f64) {
    (
        taper_length(p.min_radius_m, delta),
        taper_length(p.recommended_radius_m, delta),
    )
}

/// The most side platforms a station has: one along each outer edge.
pub const MAX_SIDE_PLATFORMS: u8 = 2;
/// The most island platforms a station is laid out with (the editors offer no more).
pub const MAX_ISLAND_PLATFORMS: u8 = 10;

enum El {
    Platform { w: f64, island: bool },
    Track,
}

/// Purpose: lay out a station's platforms and tracks from the mode's dimensions.
/// Inputs: the station and the mode's design values. Output: the geometry (no side effects).
pub fn layout(st: &Station, p: &ModeParams) -> StationGeo {
    let (mut sides, islands) = (
        st.side_platforms.min(MAX_SIDE_PLATFORMS),
        st.island_platforms.min(MAX_ISLAND_PLATFORMS),
    );
    if sides + islands == 0 {
        sides = 1;
    }
    let mut els = Vec::new();
    if sides >= 1 {
        els.push(El::Platform {
            w: p.side_platform_width_m,
            island: false,
        });
        els.push(El::Track);
    }
    for _ in 0..islands {
        els.push(El::Track);
        els.push(El::Platform {
            w: p.island_platform_width_m,
            island: true,
        });
        els.push(El::Track);
    }
    if sides >= 2 {
        els.push(El::Track);
        els.push(El::Platform {
            w: p.side_platform_width_m,
            island: false,
        });
    }
    // Walk across the station from the right: platform edges sit at the edge offset from the track
    // centre; adjacent tracks with no platform between them are one track spacing apart.
    let edge = p.platform_edge_offset_m;
    let sleeper_half = p.gauge_m() / 2.0 + 0.6;
    let mut pos: Vec<(f64, f64)> = Vec::new(); // (start, end) per element; tracks: (n, n)
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    for (i, el) in els.iter().enumerate() {
        let prev = i.checked_sub(1).map(|j| (&els[j], pos[j]));
        match el {
            El::Platform { w, .. } => {
                let start = match prev {
                    Some((El::Track, (n, _))) => n + edge,
                    Some((El::Platform { .. }, (_, e))) => e,
                    None => 0.0,
                };
                pos.push((start, start + w));
                lo = lo.min(start);
                hi = hi.max(start + w);
            }
            El::Track => {
                let n = match prev {
                    None => 0.0,
                    Some((El::Platform { .. }, (_, e))) => e + edge,
                    Some((El::Track, (m, _))) => m + p.track_centre_m,
                };
                pos.push((n, n));
                lo = lo.min(n - sleeper_half);
                hi = hi.max(n + sleeper_half);
            }
        }
    }
    let mid = (lo + hi) / 2.0;
    let mut tracks: Vec<StationTrack> = Vec::new();
    let mut track_of = vec![None; els.len()];
    for (i, el) in els.iter().enumerate() {
        if let El::Track = el {
            track_of[i] = Some(tracks.len());
            tracks.push(StationTrack {
                n: pos[i].0 - mid,
                n_end: 0.0,
                platform_right: i > 0 && matches!(els[i - 1], El::Platform { .. }),
                platform_left: matches!(els.get(i + 1), Some(El::Platform { .. })),
            });
        }
    }
    let mut platforms = Vec::new();
    for (i, el) in els.iter().enumerate() {
        if let El::Platform { island, .. } = el {
            platforms.push(Platform {
                n0: pos[i].0 - mid,
                n1: pos[i].1 - mid,
                island: *island,
                track_right: i.checked_sub(1).and_then(|j| track_of[j]),
                track_left: track_of.get(i + 1).copied().flatten(),
            });
        }
    }
    // At a tapered end the tracks close up to the normal spacing, centred on the tracks. Only an island
    // keeps tracks apart, so a station without one has nothing to close up.
    let count = tracks.len();
    let centre = tracks.iter().map(|t| t.n).sum::<f64>() / (count.max(1) as f64);
    for (i, t) in tracks.iter_mut().enumerate() {
        t.n_end = centre + (i as f64 - (count as f64 - 1.0) / 2.0) * p.track_centre_m;
    }
    let max_delta = tracks
        .iter()
        .map(|t| (t.n_end - t.n).abs())
        .fold(0.0, f64::max);
    let has_island = platforms.iter().any(|pl| pl.island);
    let max_delta = if !has_island || max_delta < 0.01 {
        0.0
    } else {
        max_delta
    };
    let half_w = (hi - lo) / 2.0 + 1.2;
    let rot = st.rotation_deg.to_radians();
    let u = P2::dir(rot);
    let v = u.left();
    let platform_half = st.platform_length_m.max(1.0) / 2.0;
    // One constant curve, never tighter than the mode allows for the innermost track (the grips stop
    // there too); a radius past 20 km is drawn straight.
    let k = match st.curve_radius_m {
        Some(r) if r.is_finite() && r.abs() < 20_000.0 && r.abs() > 0.0 => {
            let inner = tracks.iter().map(|t| t.n.abs()).fold(0.0, f64::max);
            let r = r.signum() * r.abs().max(p.min_radius_m + inner);
            1.0 / r
        }
        _ => 0.0,
    };
    let (min_len, auto_len) = taper_bounds(p, max_delta);
    let end_geo = |e: usize| {
        let doc = st.ends[e];
        if !doc.taper || max_delta <= 0.0 {
            return EndGeo {
                taper: false,
                reach: platform_half + p.track_beyond_platform_m,
                start: platform_half,
                len: 0.0,
                radius: f64::INFINITY,
            };
        }
        // The reach is how far past the platform end the tracks are back at the normal spacing. Below
        // the shortest reverse curves the mode allows, the curves start inside the platform.
        let want = doc
            .taper_length_m
            .filter(|l| l.is_finite())
            .unwrap_or(auto_len)
            .max(0.0);
        let (start, len) = if want >= min_len {
            (platform_half, want)
        } else {
            ((platform_half - (min_len - want)).max(0.0), min_len)
        };
        EndGeo {
            taper: true,
            reach: start + len,
            start,
            len,
            radius: taper_radius(len, max_delta),
        }
    };
    let mut g = StationGeo {
        id: st.id,
        level: st.level,
        centre: P2::new(st.x, st.y),
        u,
        v,
        k,
        ends: [end_geo(0), end_geo(1)],
        half_w,
        platform_half,
        max_delta,
        tracks,
        platforms,
        connections: vec![],
    };
    for end in [0u8, 1] {
        let sg = if end == 1 { 1.0 } else { -1.0 };
        let a = g.end_a(end);
        let dir = g.dir_at(a).mul(sg);
        let ns: Vec<f64> = (0..g.tracks.len()).map(|i| g.track_n(i, a)).collect();
        // A track `n` to the left of the centre line runs on radius R − n; going out at the end behind,
        // a left curve turns right.
        let k_at = |n: f64| {
            if g.k == 0.0 {
                0.0
            } else {
                sg * g.k / (1.0 - g.k * n)
            }
        };
        for (i, n) in ns.iter().enumerate() {
            g.connections.push(Connection {
                end,
                tracks: vec![i],
                p: g.point(a, *n),
                dir,
                spacing: 0.0,
                k: k_at(*n),
            });
        }
        for i in 0..ns.len().saturating_sub(1) {
            let (n0, n1) = (ns[i], ns[i + 1]);
            g.connections.push(Connection {
                end,
                tracks: vec![i, i + 1],
                p: g.point(a, (n0 + n1) / 2.0),
                dir,
                spacing: n1 - n0,
                k: k_at((n0 + n1) / 2.0),
            });
        }
    }
    g
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::params::{defaults, RailMode};

    fn station(sides: u8, islands: u8) -> Station {
        Station {
            id: 1,
            name: "A".into(),
            x: 0.0,
            y: 0.0,
            rotation_deg: 0.0,
            level: Level::Street,
            side_platforms: sides,
            island_platforms: islands,
            platform_length_m: 120.0,
            mode: None,
            curve_radius_m: None,
            ends: Default::default(),
        }
    }

    #[test]
    fn island_station_has_two_tracks_an_island_width_apart() {
        let p = defaults().mode(RailMode::Metro);
        let g = layout(&station(0, 1), p);
        assert_eq!(g.tracks.len(), 2);
        let spacing = g.tracks[1].n - g.tracks[0].n;
        let want = p.island_platform_width_m + 2.0 * p.platform_edge_offset_m;
        assert!((spacing - want).abs() < 1e-9);
        assert!(g.tracks[0].platform_left && g.tracks[1].platform_right);
        // two single connections and one pair at each end
        assert_eq!(g.connections.len(), 6);
    }

    #[test]
    fn two_side_platforms_and_an_island_give_four_tracks() {
        let p = defaults().mode(RailMode::RegionalRail);
        let g = layout(&station(2, 1), p);
        assert_eq!(g.tracks.len(), 4);
        assert_eq!(g.platforms.len(), 3);
        // the two middle tracks share no platform with each other: one track spacing apart?
        // No: track 1 and 2 face the island on both sides.
        assert!(g.tracks[1].platform_left && g.tracks[2].platform_right);
    }

    #[test]
    fn a_big_station_takes_up_to_ten_islands() {
        // Homlo, 22 Dec 2026: island platforms stopped at three.
        let g = layout(&station(2, 6), defaults().mode(RailMode::RegionalRail));
        assert_eq!((g.tracks.len(), g.platforms.len()), (14, 8));
        assert!(g.tracks.windows(2).all(|w| w[1].n > w[0].n));
        let g = layout(&station(0, 40), metro());
        assert_eq!(g.tracks.len(), 2 * usize::from(MAX_ISLAND_PLATFORMS));
    }

    #[test]
    fn a_station_with_no_platforms_gets_one_side_platform() {
        let g = layout(&station(0, 0), metro());
        assert_eq!((g.tracks.len(), g.platforms.len()), (1, 1));
    }

    fn metro() -> &'static ModeParams {
        defaults().mode(RailMode::Metro)
    }

    #[test]
    fn straight_parallel_station_keeps_its_old_box() {
        let g = layout(&station(0, 1), metro());
        assert_eq!(g.k, 0.0);
        assert!((g.end_a(1) - (60.0 + metro().track_beyond_platform_m)).abs() < 1e-9);
        assert_eq!(g.track_points(0).len(), 2);
        assert!(g.platform_radius_m().is_infinite());
        assert!((g.usable_platform_m() - 120.0).abs() < 1e-9);
    }

    #[test]
    fn curved_station_follows_one_radius_and_round_trips_its_frame() {
        let mut st = station(0, 1);
        st.curve_radius_m = Some(500.0);
        st.rotation_deg = 54.0;
        let g = layout(&st, metro());
        // every point of a track is the same distance from the curve's centre
        let c = g.centre.add(g.v.mul(500.0));
        let r: Vec<f64> = g.track_points(0).iter().map(|p| p.dist(c)).collect();
        assert!(r.iter().all(|x| (x - r[0]).abs() < 1e-6));
        // the tightest platform track is the inner one: 500 m less its offset
        let inner = g.tracks.iter().map(|t| t.n).fold(f64::MIN, f64::max);
        assert!((g.platform_radius_m() - (500.0 - inner)).abs() < 1e-6);
        for (a, n) in [(-40.0, 3.0), (0.0, -5.0), (70.0, 2.0)] {
            let (a2, n2) = g.local(g.point(a, n));
            assert!(
                (a - a2).abs() < 1e-6 && (n - n2).abs() < 1e-6,
                "{a},{n} -> {a2},{n2}"
            );
        }
        // a right-hand curve too
        st.curve_radius_m = Some(-800.0);
        let g = layout(&st, metro());
        let (a2, n2) = g.local(g.point(30.0, 4.0));
        assert!((a2 - 30.0).abs() < 1e-6 && (n2 - 4.0).abs() < 1e-6);
        assert!(g.curve_gap_mm() > 0.0);
    }

    #[test]
    fn a_curve_never_gets_tighter_than_the_mode_allows() {
        let mut st = station(0, 1);
        st.curve_radius_m = Some(10.0);
        let g = layout(&st, metro());
        assert!(1.0 / g.k.abs() >= metro().min_radius_m);
    }

    #[test]
    fn tapered_end_brings_island_tracks_to_the_normal_spacing() {
        let p = metro();
        let mut st = station(0, 1);
        st.ends[1].taper = true;
        let g = layout(&st, p);
        let (min, auto) = taper_bounds(p, g.max_delta);
        assert!(min < auto);
        // automatic: reverse curves at the recommended radius, starting at the platform end
        assert!((g.ends[1].radius - p.recommended_radius_m).abs() < 1e-6);
        assert!((g.end_a(1) - (60.0 + auto)).abs() < 1e-6);
        let pair = g.connection(1, &[0, 1]).unwrap();
        assert!((pair.spacing - p.track_centre_m).abs() < 1e-9);
        // the other end stays parallel at the island spacing
        let back = g.connection(0, &[0, 1]).unwrap();
        assert!((back.spacing - (g.tracks[1].n - g.tracks[0].n)).abs() < 1e-9);
        // the whole platform is still usable
        assert!((g.usable_platform_m() - 120.0).abs() < 1e-6);
        // the line leaves the tapered end straight along the station
        assert!(pair.dir.dot(g.u) > 0.999_999);
    }

    #[test]
    fn a_short_taper_reaches_into_the_platform_at_the_smallest_radius() {
        // Hijaz: a tunnel portal close to the platform end.
        let p = metro();
        let mut st = station(0, 1);
        st.ends[1] = crate::model::StationEnd {
            taper: true,
            taper_length_m: Some(10.0),
        };
        let g = layout(&st, p);
        let (min, _) = taper_bounds(p, g.max_delta);
        assert!((g.ends[1].radius - p.min_radius_m).abs() < 1e-6);
        assert!((g.end_a(1) - 70.0).abs() < 1e-6);
        let into = min - 10.0;
        assert!((g.usable_platform_m() - (120.0 - into)).abs() < 1e-6);
        // the platform narrows to a tip but keeps its outline
        let ring = g.platform_ring(0);
        assert!(ring.len() > 4);
    }

    #[test]
    fn side_platform_stations_cannot_taper() {
        // Two side platforms, one side platform (a lopsided box) and the default with no platforms.
        for (sides, islands) in [(2, 0), (1, 0), (0, 0)] {
            let mut st = station(sides, islands);
            st.ends = [crate::model::StationEnd {
                taper: true,
                taper_length_m: None,
            }; 2];
            let g = layout(&st, metro());
            assert_eq!(g.max_delta, 0.0, "{sides} sides, {islands} islands");
            assert!(!g.ends[0].taper && !g.ends[1].taper);
        }
    }

    #[test]
    fn an_island_beside_a_side_platform_closes_up_about_its_tracks() {
        let mut st = station(1, 1);
        st.ends[1].taper = true;
        let g = layout(&st, metro());
        assert!(g.max_delta > 0.0);
        let n: Vec<f64> = g.tracks.iter().map(|t| t.n).collect();
        let e: Vec<f64> = (0..g.tracks.len()).map(|i| g.track_n_end(i, 1)).collect();
        let mean = |v: &[f64]| v.iter().sum::<f64>() / v.len() as f64;
        assert!((mean(&n) - mean(&e)).abs() < 1e-9);
    }

    #[test]
    fn two_islands_close_up_to_four_tracks_at_normal_spacing() {
        let p = metro();
        let mut st = station(0, 2);
        st.ends[0].taper = true;
        st.curve_radius_m = Some(900.0);
        let g = layout(&st, p);
        assert_eq!(g.tracks.len(), 4);
        let ns: Vec<f64> = (0..4).map(|i| g.track_n_end(i, 0)).collect();
        for w in ns.windows(2) {
            assert!((w[1] - w[0] - p.track_centre_m).abs() < 1e-6, "{ns:?}");
        }
        // the station track lengths follow their lines
        let s_end = g.track_s(0, g.end_a(1));
        assert!((g.track_a(0, s_end) - g.end_a(1)).abs() < 1e-3);
    }

    #[test]
    fn old_files_load_straight_and_save_unchanged() {
        let json = r#"{"id":1,"name":"A","x":0,"y":0,"level":"street","side_platforms":0,"island_platforms":1,"platform_length_m":120}"#;
        let st: Station = serde_json::from_str(json).unwrap();
        assert!(st.curve_radius_m.is_none());
        assert!(crate::model::StationEnd::both_parallel(&st.ends));
        let out = serde_json::to_string(&st).unwrap();
        assert!(
            !out.contains("ends") && !out.contains("curve_radius_m"),
            "{out}"
        );
    }
}
