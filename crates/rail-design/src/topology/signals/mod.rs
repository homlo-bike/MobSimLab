//! The signal plan of the topology: generating it on the sections, and the planner's changes on
//! top of it.

mod assess;
mod generate;

use crate::signal::{same_signal, Signal};
use crate::topology::Section;

pub(super) use assess::{signal_plan, SignalPlan};
use generate::{generate_signals, to_section, Area, Generated};

/// Purpose: the line speed at a distance along a section, km/h (None outside its ranges).
fn speed_at(s: &Section, x: f64) -> Option<f64> {
    s.speed_kmh
        .iter()
        .find(|r| x >= r.from_m - 1e-6 && x <= r.to_m + 1e-6)
        .map(|r| r.value)
}

/// Purpose: whether one of the planner's signals takes the place of a generated one.
fn replaced_by(planner: &[&Signal], d: &Signal) -> bool {
    planner
        .iter()
        .any(|p| same_signal(&p.at, p.facing, &d.at, d.facing))
}

/// Purpose: the switch, crossing or level crossing area of a section that a point stands in
/// (more than half a metre inside it), if any.
fn area_at(areas: &[(f64, f64, Area)], x: f64) -> Option<&(f64, f64, Area)> {
    areas.iter().find(|(a, b, _)| x > a + 0.5 && x < b - 0.5)
}

/// Purpose: the stretch of section a train waiting at a signal stands on, from–to.
/// Inputs: the signal's offset, whether it governs towards the section's `to` end, the train
/// length, m.
fn waiting_train(x: f64, to: bool, train: f64) -> (f64, f64) {
    if to {
        (x - train, x - 0.5)
    } else {
        (x + 0.5, x + train)
    }
}
