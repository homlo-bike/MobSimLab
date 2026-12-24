//! The live checks of a design (06 §9.2), by what they look at. `validate` calls them in a fixed order:
//! findings of the same severity keep the order they were found in.

pub(super) mod crossings;
pub(super) mod stations;
pub(super) mod switches;
pub(super) mod tracks;
