//! Trains and storage tracks: where each train is, and the trains each storage track holds over
//! the day (a dead-end track is last in, first out).

use rail_model::Dir;

use crate::path::Place;

#[derive(Clone, Debug)]
pub(super) struct Vehicle {
    pub(super) at: Place,
    pub(super) arrive_dir: Dir,
    pub(super) ready_s: f64,
    pub(super) last_run: usize,
}

#[derive(Clone, Debug)]
pub(super) struct Stack {
    pub(super) track: usize,
    /// Length trains may stand on, m: the track less the stop margin, with one gap more (each train
    /// counts its length and a gap). Trains of different lengths share it (Syria N1: 179 m intercity
    /// trains and 71 m units; counted in trains of the first line, the units got a train a siding).
    pub(super) room_m: f64,
    /// Most trains at once: one on a track other trains run over.
    pub(super) max_trains: usize,
    pub(super) now: Vec<usize>,
    pub(super) morning: Vec<usize>,
    /// An end-station siding where trains only wait between trips: none stays overnight.
    pub(super) layover: bool,
    /// Each train's time on the track: (vehicle, arrival, departure); the morning trains arrive
    /// at 0 and a train still there leaves at infinity.
    pub(super) stays: Vec<(usize, f64, f64)>,
    /// Trains leave the way they came in (one end has no way out).
    pub(super) dead_end: bool,
}

impl Stack {
    /// Purpose: whether a train put away at `arrive_s` would stand in front of one that leaves
    /// later (a dead-end track is last in, first out).
    pub(super) fn blocks_one_leaving(&self, arrive_s: f64) -> bool {
        self.dead_end
            && self
                .stays
                .iter()
                .any(|&(_, a, d)| a < arrive_s && d.is_finite() && d > arrive_s)
    }

    /// Purpose: when the last train a train coming in at `arrive_s` would shut in leaves (see
    /// [`Stack::blocks_one_leaving`]), s; None when it shuts in none.
    pub(super) fn leaves_after(&self, arrive_s: f64) -> Option<f64> {
        if !self.dead_end {
            return None;
        }
        self.stays
            .iter()
            .filter(|&&(_, a, d)| a < arrive_s && d.is_finite() && d > arrive_s)
            .map(|&(_, _, d)| d)
            .reduce(f64::max)
    }

    /// Purpose: whether trains `on` (each `len(v)` long with its gap) leave room for one more of
    /// `extra_m`.
    pub(super) fn fits(&self, on: &[usize], len: &dyn Fn(usize) -> f64, extra_m: f64) -> bool {
        on.len() < self.max_trains
            && on.iter().map(|&v| len(v)).sum::<f64>() + extra_m <= self.room_m + 1e-6
    }

    /// Purpose: whether the track has room for one more train of `extra_m` all the time from
    /// `from_s` until `to_s`, with the trains it holds then.
    pub(super) fn room_during(
        &self,
        from_s: f64,
        to_s: f64,
        len: &dyn Fn(usize) -> f64,
        extra_m: f64,
    ) -> bool {
        std::iter::once(from_s)
            .chain(
                self.stays
                    .iter()
                    .map(|x| x.1)
                    .filter(|&a| a > from_s && a < to_s),
            )
            .all(|x| {
                let on: Vec<usize> = self
                    .stays
                    .iter()
                    .filter(|s| s.1 <= x && x < s.2)
                    .map(|s| s.0)
                    .collect();
                self.fits(&on, len, extra_m)
            })
    }

    /// Purpose: whether the trains on the track all the time from `from_s` on fit on it.
    pub(super) fn holds_from(&self, from_s: f64, len: &dyn Fn(usize) -> f64) -> bool {
        std::iter::once(from_s)
            .chain(self.stays.iter().map(|x| x.1).filter(|&a| a > from_s))
            .all(|x| {
                let on: Vec<usize> = self
                    .stays
                    .iter()
                    .filter(|s| s.1 <= x && x < s.2)
                    .map(|s| s.0)
                    .collect();
                on.len() <= self.max_trains
                    && on.iter().map(|&v| len(v)).sum::<f64>() <= self.room_m + 1e-6
            })
    }

    /// Purpose: note when train `v` leaves (a morning train: it was there from the start).
    pub(super) fn leave(&mut self, v: usize, at_s: f64) {
        match self
            .stays
            .iter_mut()
            .find(|x| x.0 == v && x.2 == f64::INFINITY)
        {
            Some(x) => x.2 = at_s,
            None => self.stays.push((v, 0.0, at_s)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_storage_track_holds_trains_by_their_length() {
        // A 400 m track (395 m less the stop margin, one 10 m gap more): one 179 m intercity train
        // and two 71 m units, or five units, not one train of whichever line came first (Syria N1).
        let st = Stack {
            track: 0,
            room_m: 405.0,
            max_trains: usize::MAX,
            now: Vec::new(),
            morning: Vec::new(),
            layover: false,
            stays: Vec::new(),
            dead_end: false,
        };
        let len = |v: usize| if v == 0 { 189.0 } else { 81.0 };
        assert!(st.fits(&[0], &len, 81.0));
        assert!(st.fits(&[0, 1], &len, 81.0));
        assert!(!st.fits(&[0, 1, 2], &len, 81.0));
        assert!(!st.fits(&[0, 1], &len, 189.0));
        assert!(st.fits(&[1, 2, 3, 4], &len, 81.0));
        // A track other trains run over holds one train.
        let shared = Stack {
            max_trains: 1,
            ..st.clone()
        };
        assert!(shared.fits(&[], &len, 81.0));
        assert!(!shared.fits(&[1], &len, 81.0));
        // In time: room once the long train has left.
        let mut busy = st.clone();
        busy.stays = vec![
            (0, 0.0, 3600.0),
            (1, 0.0, f64::INFINITY),
            (2, 0.0, f64::INFINITY),
        ];
        assert!(!busy.room_during(0.0, 7200.0, &len, 189.0));
        assert!(busy.room_during(3600.0, 7200.0, &len, 189.0));
    }
}
