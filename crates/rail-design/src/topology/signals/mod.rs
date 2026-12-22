//! The signal plan of the topology: generating it on the sections, and the planner's changes on
//! top of it.

mod assess;
mod generate;

pub(super) use assess::{signal_plan, SignalPlan};
use generate::{generate_signals, to_section, Area, Generated};
