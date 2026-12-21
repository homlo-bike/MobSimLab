//! The periodic pattern of each line, and how well a plan serves the lines of each rank.

use super::{Planner, RunKind, Trip};
use crate::line::LineSpec;

/// Purpose: trips per line rank, highest rank first, to compare plans by the trains of the higher
/// ranks they run. Inputs: the lines and the line of each trip. Output: (rank, trips) pairs.
/// Purpose: how well a plan serves each rank, highest first: the sum over the rank's lines of the
/// square root of the share of the line's trips that run. The root makes the first trips of a line
/// count most, so a line left with none weighs more than a few trips more on a busy line, while
/// one or two trips of a line do not outweigh many more of the others.
pub(super) fn line_service(lines: &[LineSpec], trips: &[Trip], pl: &Planner) -> Vec<(u8, f64)> {
    let mut wanted = vec![0usize; lines.len()];
    for t in trips {
        wanted[t.line] += 1;
    }
    let mut got = vec![0usize; lines.len()];
    for r in &pl.runs {
        if r.kind == RunKind::Service && !r.calls.is_empty() {
            got[r.line] += 1;
        }
    }
    let mut out: Vec<(u8, f64)> = ranked_counts(lines, std::iter::empty())
        .into_iter()
        .map(|(r, _)| (r, 0.0))
        .collect();
    for (l, line) in lines.iter().enumerate() {
        if wanted[l] == 0 {
            continue;
        }
        if let Some(x) = out.iter_mut().find(|x| x.0 == line.priority) {
            x.1 += (got[l] as f64 / wanted[l] as f64).sqrt();
        }
    }
    out
}

/// Purpose: whether the service `a` beats `b`, rank by rank from the highest; a near tie is no gain.
pub(super) fn better_service(a: &[(u8, f64)], b: &[(u8, f64)]) -> bool {
    for (x, y) in a.iter().zip(b) {
        if x.1 > y.1 + 1e-9 {
            return true;
        }
        if x.1 < y.1 - 1e-9 {
            return false;
        }
    }
    false
}

pub(super) fn ranked_counts(
    lines: &[LineSpec],
    trip_lines: impl Iterator<Item = usize>,
) -> Vec<(u8, usize)> {
    let mut ranks: Vec<u8> = lines.iter().map(|l| l.priority).collect();
    ranks.sort_unstable_by(|a, b| b.cmp(a));
    ranks.dedup();
    let mut out: Vec<(u8, usize)> = ranks.into_iter().map(|r| (r, 0)).collect();
    for l in trip_lines {
        if let Some(x) = out.iter_mut().find(|x| x.0 == lines[l].priority) {
            x.1 += 1;
        }
    }
    out
}

/// The periodic pattern of a line in one band.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Pattern {
    /// Return-direction departures relative to outbound ones, s.
    pub(super) offset_s: f64,
    /// Extra time added to a round trip (half per direction), s.
    pub(super) extra_s: f64,
}

/// Purpose: the periodic pattern of one line in one band (a one-line periodic
/// timetable, ADR-0032 §3 step 4a, until the network PESP takes over).
/// Inputs: headway, nominal running times of both directions, minimum
/// turn-back time and the separation wanted between an arrival and a
/// departure at the same terminal.
/// Output: the return offset and extra round-trip time, on a 5 s grid,
/// chosen lexicographically: (1) at least the minimum separation; (2) the
/// fewest trains; (3) the largest separation (in 10 s steps); (4) the least
/// extra time; (5) the smallest offset. The arrival times at the two terminals sum to the
/// round-trip running time modulo the headway, so a separation can need
/// extra running time; this is how the Swiss periodic timetable sets running
/// times to fit the cycle.
#[allow(clippy::too_many_arguments)]
pub(super) fn periodic_pattern(
    h: f64,
    offsets: &[f64],
    extra: f64,
    t_out: f64,
    t_back: f64,
    turnback: f64,
    target: f64,
    one_platform: [bool; 2],
    meets: &dyn Fn(f64, f64) -> bool,
) -> Pattern {
    let circ = |x: f64| {
        let r = x.rem_euclid(h);
        r.min(h - r)
    };
    // Layover from an arrival at `a` (relative to the departure grid) to the first departure it can make.
    let layover = |a: f64| (-(a + turnback)).rem_euclid(h) + turnback;
    // At a terminal with one platform trains can turn in, a train must have left before the next
    // one comes in: its layover at most the headway less the separation.
    let crowded = |a: f64, one: bool| one && layover(a) > h - target + 1e-6;
    // Lexicographic key: (too close, a one-platform terminal overfull, the directions meet, fleet,
    // -separation, extra time, offset).
    type Key = (f64, f64, f64, f64, f64, f64, f64);
    let mut best: Option<(Key, Pattern)> = None;
    // Free search on a 5 s grid, or only the given offsets with the given extra time.
    let grid: Vec<f64> = (0..(h / 5.0).ceil() as usize)
        .map(|i| i as f64 * 5.0)
        .collect();
    let (es, offs): (Vec<f64>, &[f64]) =
        if offsets.len() > 1 || offsets.first().is_some_and(|&o| o != 0.0) {
            (vec![extra], offsets)
        } else {
            (grid.clone(), &grid)
        };
    for &e in &es {
        for &off in offs {
            let far = t_out + e / 2.0 - off;
            let home = off + t_back + e / 2.0;
            let sep = circ(far).min(circ(home));
            let fleet = ((t_out + t_back + e + layover(far) + layover(home)) / h).round();
            // Separation counts in 10 s steps, so a fraction of a second never costs extra time.
            let mut key = (
                (sep < target) as u8 as f64,
                (crowded(far, one_platform[0]) as u8 + crowded(home, one_platform[1]) as u8) as f64,
                0.0,
                fleet,
                -(sep / 10.0).floor(),
                e,
                off,
            );
            // Whether the directions meet is by far the dearest part of the key: asked only when the
            // offset can still beat the best one even if they do not meet. A free search over a 4-hour
            // headway is 2,880 × 2,880 offsets, and asking each took the Syria test's IC1N two minutes
            // (B067).
            if best.as_ref().is_some_and(|(k, _)| key >= *k) {
                continue;
            }
            key.2 = meets(off, e) as u8 as f64;
            if best.as_ref().is_none_or(|(k, _)| key < *k) {
                best = Some((
                    key,
                    Pattern {
                        offset_s: off,
                        extra_s: e,
                    },
                ));
            }
        }
    }
    best.map_or(
        Pattern {
            offset_s: 0.0,
            extra_s: 0.0,
        },
        |b| b.1,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pattern_keeps_the_two_directions_apart_where_they_share_track() {
        // Without the check, the best offset puts the two directions in the junction together.
        let free = periodic_pattern(
            600.0,
            &[0.0],
            0.0,
            1500.0,
            1500.0,
            240.0,
            120.0,
            [false; 2],
            &|_, _| false,
        );
        let meets = move |off: f64, _e: f64| (off - free.offset_s).rem_euclid(600.0) < 120.0;
        let p = periodic_pattern(
            600.0,
            &[0.0],
            0.0,
            1500.0,
            1500.0,
            240.0,
            120.0,
            [false; 2],
            &meets,
        );
        assert!(!meets(p.offset_s, p.extra_s), "{p:?}");
    }

    #[test]
    fn at_a_one_platform_terminal_a_train_leaves_before_the_next_comes_in() {
        // Headway 420 s, turn-back 180 s: with two platforms the fewest trains can leave a train
        // waiting almost a whole headway; with one, it must be gone 90 s before the next arrives.
        let run = |one: [bool; 2]| {
            periodic_pattern(
                420.0,
                &[],
                0.0,
                4229.0,
                4233.0,
                180.0,
                90.0,
                one,
                &|_, _| false,
            )
        };
        let layover = |a: f64| (-(a + 180.0)).rem_euclid(420.0) + 180.0;
        let far = |p: Pattern| 4229.0 + p.extra_s / 2.0 - p.offset_s;
        let home = |p: Pattern| p.offset_s + 4233.0 + p.extra_s / 2.0;
        let p = run([true, true]);
        assert!(layover(far(p)) <= 420.0 - 90.0 + 1e-6, "{p:?}");
        assert!(layover(home(p)) <= 420.0 - 90.0 + 1e-6, "{p:?}");
    }

    #[test]
    fn trips_are_counted_by_rank_from_the_highest() {
        let line = |priority: u8| LineSpec {
            priority,
            ..crate::examples::metro_m1()
        };
        let lines = [line(1), line(3), line(1), line(2)];
        assert_eq!(
            ranked_counts(&lines, [0, 1, 1, 2, 3].into_iter()),
            vec![(3, 2), (2, 1), (1, 2)]
        );
        assert_eq!(
            ranked_counts(&lines, std::iter::empty()),
            vec![(3, 0), (2, 0), (1, 0)]
        );
    }

    #[test]
    fn better_service_is_decided_by_the_highest_rank_that_differs() {
        assert!(better_service(&[(3, 1.0), (1, 0.0)], &[(3, 0.5), (1, 2.0)]));
        assert!(!better_service(
            &[(3, 0.5), (1, 2.0)],
            &[(3, 1.0), (1, 0.0)]
        ));
        assert!(better_service(&[(3, 1.0), (1, 2.0)], &[(3, 1.0), (1, 1.0)]));
        // A near tie is no gain.
        assert!(!better_service(&[(3, 1.0 + 1e-12)], &[(3, 1.0)]));
        assert!(!better_service(&[(3, 1.0)], &[(3, 1.0)]));
    }
}
