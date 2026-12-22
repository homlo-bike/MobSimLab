//! The signal plan of the topology: generating it on the sections, and the planner's changes on
//! top of it.

mod generate;

pub(super) use generate::{generate_signals, to_section, Area, Generated};
