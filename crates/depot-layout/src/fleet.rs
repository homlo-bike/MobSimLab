//! A home depot and slot for every street vehicle of the project, across all its depots (Homlo, depot
//! assignment): the step that decides between depots, above [`crate::capacity::assign`], which places
//! vehicles within one depot.
//!
//! Each group of vehicles (a line's vehicles with spares, or the project's own fleet vehicles of a type)
//! passes layered checks against each depot, each layer only for the depots the layer before passed:
//!
//! 1. **mode**: the depot takes the group's mode;
//! 2. **size**: a parking, charging or reserve slot of the depot fits the vehicle (a depot not laid out yet
//!    passes: its room is not known);
//! 3. **reach**: the depot has a gate vehicles can leave by;
//! 4. **energy**: battery vehicles need a charging slot they fit (again unless not laid out yet);
//! 5. **capacity**: the depot still has room once the vehicles already placed have their slots.
//!
//! Among the depots left, a group goes where its dead running is shortest and stays together. The dead run
//! is the shortest way on the streets from the depot's exit gates to one of the group's terminals, as the
//! street line tool routes it for the line's vehicle (`dead_runs`); a depot it has none for (off the
//! streets loaded, added since, or a group without a line) counts the straight distance from its nearest
//! exit to the nearest terminal, made as much longer as the group's streets run longer than straight lines
//! to its other depots (the median of their ratios; none known: straight). So a depot that looks near but is
//! far by road (across a river, round a one-way system) is not picked. The group stays together: the whole group
//! goes to the nearest depot that holds all of it, and is split over depots only when none does, nearest
//! first. Groups that already have a depot keep it while it passes every check and has room (vehicles are
//! moved only when there is no room); a group the planner fixed to a depot stays there. New groups are placed
//! in the order of how much they lose by not getting their nearest depot (Vogel's approximation for the
//! transportation problem), so a group with one good depot is not crowded out by one with many.
//!
//! The answer depends only on the input: fixed order and tie-breaks, no randomness.

use crate::capacity::{assign, fits, Assignment};
use crate::model::{FleetGroup, Layout, LonLat, ZoneKind};
use crate::vehicle::VehicleSpec;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// A depot as the assignment sees it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FleetDepot {
    /// Depot id.
    pub id: String,
    /// Street modes it takes.
    pub modes: Vec<String>,
    /// Gates vehicles leave by, `[lon, lat]`.
    #[serde(default)]
    pub exits: Vec<LonLat>,
    /// The saved layout; None: not laid out yet (room unknown, every vehicle of its modes fits).
    #[serde(default)]
    pub layout: Option<Layout>,
}

/// Vehicles of one type that belong together (one line's vehicles with spares, or own fleet vehicles).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VehicleGroup {
    /// Stable id: `street:<index>` for a line, as the road simulation names it.
    pub id: String,
    /// Name for messages.
    #[serde(default)]
    pub name: String,
    /// Street mode.
    pub mode: String,
    /// The vehicle ([`VehicleSpec::key`]).
    pub vehicle: String,
    /// Vehicles.
    pub count: u32,
    /// Battery vehicles that charge in the depot.
    #[serde(default)]
    pub charging: bool,
    /// Terminals the vehicles start and end their day at, `[lon, lat]` (none: any depot is as near).
    #[serde(default)]
    pub ends: Vec<LonLat>,
    /// The depot the group has now; kept while it passes every check and has room.
    #[serde(default)]
    pub current: Option<String>,
    /// The planner chose `current` themselves: the group stays there even when a check fails.
    #[serde(default)]
    pub fixed: bool,
    /// The dead run on the streets from each depot it was routed from, m, by depot id (the street line
    /// tool's shortest pull-out to one of the line's terminals); depots missing: not known.
    #[serde(default)]
    pub dead_runs: BTreeMap<String, f64>,
}

/// The input of [`assign_fleet`].
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FleetInput {
    /// All street depots of the project.
    pub depots: Vec<FleetDepot>,
    /// Vehicle types of the groups.
    pub vehicles: Vec<VehicleSpec>,
    /// Vehicle groups.
    pub groups: Vec<VehicleGroup>,
}

/// The layer of the checks that stopped a vehicle from getting a home.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Layer {
    /// The project has no depot.
    NoDepot,
    /// No depot takes the mode.
    Mode,
    /// No slot of those depots fits the vehicle.
    Size,
    /// None of those depots has an exit gate.
    Reach,
    /// None of those depots has a charging slot the battery vehicle fits.
    Energy,
    /// Every depot that passed is full.
    Capacity,
}

/// Vehicles of a group in one depot.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Part {
    /// Depot id.
    pub depot: String,
    /// First vehicle number, from 1.
    pub first: u32,
    /// Vehicles.
    pub count: u32,
    /// The dead run from the depot to the group's nearest terminal, m: on the streets, or estimated from
    /// the straight distance (see the module); 0 without terminals.
    pub dead_run_m: f64,
}

/// Where a group's vehicles went.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct GroupHome {
    /// Group id.
    pub group: String,
    /// The depots, nearest first; vehicles are numbered on from one depot to the next.
    pub parts: Vec<Part>,
    /// Vehicles with no home (the last numbers of the group).
    pub unplaced: u32,
    /// The layer that stopped them, when some have no home.
    pub layer: Option<Layer>,
    /// The group's home is not the depot it had (moved for lack of room, or newly placed).
    pub moved: bool,
    /// A fixed group whose depot fails a check: the layer that failed.
    pub fixed_fails: Option<Layer>,
    /// The group's depot: where most of it went, else (no vehicles yet, or no room anywhere) the depot it
    /// keeps or the nearest that passes the checks; None when no depot passes.
    pub depot: Option<String>,
}

/// One vehicle's slot.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct VehicleSlot {
    /// Depot id.
    pub depot: String,
    /// Group id, vehicle number (from 1 within the group), lane, slot and charger.
    #[serde(flatten)]
    pub slot: Assignment,
}

/// How full a depot is.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DepotUse {
    /// Depot id.
    pub depot: String,
    /// Vehicles placed.
    pub vehicles: u32,
    /// Parking, charging and reserve slots; None: not laid out.
    pub slots: Option<u32>,
}

/// The answer of [`assign_fleet`].
#[derive(Debug, Clone, Serialize)]
pub struct FleetHomes {
    /// Per group, in input order.
    pub groups: Vec<GroupHome>,
    /// A slot for every placed vehicle in a laid-out depot.
    pub slots: Vec<VehicleSlot>,
    /// Per depot, in input order.
    pub depots: Vec<DepotUse>,
}

/// Purpose: straight distance between two points, m (haversine).
fn distance_m(a: LonLat, b: LonLat) -> f64 {
    let r = 6_371_008.8;
    let (la1, la2) = (a[1].to_radians(), b[1].to_radians());
    let dla = la2 - la1;
    let dlo = (b[0] - a[0]).to_radians();
    let h = (dla / 2.0).sin().powi(2) + la1.cos() * la2.cos() * (dlo / 2.0).sin().powi(2);
    2.0 * r * h.sqrt().min(1.0).asin()
}

/// Purpose: the dead run of a group from a depot, m: on the streets where known, else the straight distance
/// made longer by the group's ratio of street to straight distance at its other depots (see the module).
fn dead_run(d: &FleetDepot, g: &VehicleGroup, depots: &[FleetDepot]) -> f64 {
    if let Some(&m) = g.dead_runs.get(&d.id) {
        return m;
    }
    let mut ratios: Vec<f64> = depots
        .iter()
        .filter_map(|o| {
            let street = *g.dead_runs.get(&o.id)?;
            let straight = straight_run(o, g);
            (straight > 1.0).then(|| (street / straight).max(1.0))
        })
        .collect();
    ratios.sort_by(f64::total_cmp);
    let ratio = match ratios.len() {
        0 => 1.0,
        k if k % 2 == 1 => ratios[k / 2],
        k => (ratios[k / 2 - 1] + ratios[k / 2]) / 2.0,
    };
    straight_run(d, g) * ratio
}

/// Purpose: straight distance from a depot's nearest exit to a group's nearest terminal, m (0 without).
fn straight_run(d: &FleetDepot, g: &VehicleGroup) -> f64 {
    let mut best = f64::INFINITY;
    for &e in &d.exits {
        for &t in &g.ends {
            best = best.min(distance_m(e, t));
        }
    }
    if best.is_finite() {
        best
    } else {
        0.0
    }
}

/// Purpose: the first layer a group fails at a depot, or None when it passes all but capacity.
fn check(d: &FleetDepot, g: &VehicleGroup, v: Option<&VehicleSpec>) -> Option<Layer> {
    if !d.modes.contains(&g.mode) {
        return Some(Layer::Mode);
    }
    let usable: Vec<(f64, f64, bool)> = d
        .layout
        .as_ref()
        .map(|l| {
            l.lanes
                .iter()
                .filter(|l| l.kind != ZoneKind::Maintenance)
                .flat_map(|l| l.slots.iter().map(|s| (s.length_m, s.width_m, s.charger)))
                .collect()
        })
        .unwrap_or_default();
    let laid_out = d.layout.as_ref().is_some_and(|l| !l.lanes.is_empty());
    let Some(v) = v else {
        return Some(Layer::Size);
    };
    if laid_out && !usable.iter().any(|&(l, w, _)| fits(v, l, w)) {
        return Some(Layer::Size);
    }
    if d.exits.is_empty() {
        return Some(Layer::Reach);
    }
    if g.charging && laid_out && !usable.iter().any(|&(l, w, c)| c && fits(v, l, w)) {
        return Some(Layer::Energy);
    }
    None
}

/// A depot while vehicles are being placed in it.
struct Room<'a> {
    depot: &'a FleetDepot,
    laid_out: bool,
    fleet: Vec<FleetGroup>,
}

impl Room<'_> {
    /// Purpose: how many more of `g` (up to `want`) the depot holds with everything already in it placed.
    fn holds(&self, g: &VehicleGroup, want: u32, vehicles: &[VehicleSpec]) -> u32 {
        if !self.laid_out {
            return want;
        }
        let layout = self.depot.layout.as_ref().expect("laid out");
        let all_fit = |k: u32| {
            if k == 0 {
                return true;
            }
            let mut fleet = self.fleet.clone();
            fleet.push(group_of(g, k));
            let cap = assign(layout, vehicles, &fleet, 0.0);
            cap.assignments.len() as u32 == fleet.iter().map(|f| f.count).sum::<u32>()
        };
        if all_fit(want) {
            return want;
        }
        // The largest number that fits: placing one more never frees a slot, so this is monotone.
        let (mut lo, mut hi) = (0, want);
        while lo < hi {
            let mid = (lo + hi).div_ceil(2);
            if all_fit(mid) {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        lo
    }
}

/// Purpose: a fleet group for the within-depot slot assignment.
fn group_of(g: &VehicleGroup, count: u32) -> FleetGroup {
    FleetGroup {
        line: g.id.clone(),
        name: g.name.clone(),
        vehicle: g.vehicle.clone(),
        count,
        charging: g.charging,
    }
}

/// Purpose: a home depot and slot for every vehicle group (see the module documentation).
/// Inputs: the depots, vehicle types and groups. Output: where each group went, a slot per vehicle in
/// laid-out depots, and how full each depot is. Pure: the same input always gives the same answer.
pub fn assign_fleet(input: &FleetInput) -> FleetHomes {
    let spec = |key: &str| input.vehicles.iter().find(|v| v.key == key);
    let mut rooms: Vec<Room> = input
        .depots
        .iter()
        .map(|d| Room {
            depot: d,
            laid_out: d.layout.as_ref().is_some_and(|l| !l.lanes.is_empty()),
            fleet: Vec::new(),
        })
        .collect();
    let n = input.groups.len();
    // Per group: the depots that pass every layer but capacity, nearest first (then input order).
    let mut options: Vec<Vec<(usize, f64)>> = Vec::with_capacity(n);
    let mut deepest: Vec<Layer> = Vec::with_capacity(n);
    for g in &input.groups {
        let v = spec(&g.vehicle);
        let mut ok: Vec<(usize, f64)> = Vec::new();
        let mut worst = Layer::NoDepot;
        for (i, d) in input.depots.iter().enumerate() {
            match check(d, g, v) {
                None => ok.push((i, dead_run(d, g, &input.depots))),
                Some(l) => worst = worst.max(l),
            }
        }
        ok.sort_by(|a, b| a.1.total_cmp(&b.1).then(a.0.cmp(&b.0)));
        if !ok.is_empty() {
            worst = Layer::Capacity;
        }
        options.push(ok);
        deepest.push(worst);
    }
    let depot_at = |id: &Option<String>| {
        id.as_ref()
            .and_then(|id| input.depots.iter().position(|d| d.id == *id))
    };
    // Order: fixed groups, then groups keeping a depot that still passes, then new groups by regret.
    let rank = |k: usize| -> (u8, f64) {
        let g = &input.groups[k];
        if g.fixed && depot_at(&g.current).is_some() {
            return (0, 0.0);
        }
        if let Some(c) = depot_at(&g.current) {
            if options[k].iter().any(|o| o.0 == c) {
                return (1, 0.0);
            }
        }
        let o = &options[k];
        let regret = match (o.first(), o.get(1)) {
            (Some(_), None) => f64::INFINITY,
            (Some(a), Some(b)) => b.1 - a.1,
            _ => -1.0,
        };
        (2, -regret)
    };
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| {
        let (ra, rb) = (rank(a), rank(b));
        ra.0.cmp(&rb.0).then(ra.1.total_cmp(&rb.1)).then(a.cmp(&b))
    });
    let mut homes: Vec<Option<GroupHome>> = vec![None; n];
    for &k in &order {
        let g = &input.groups[k];
        let mut parts: Vec<Part> = Vec::new();
        let mut left = g.count;
        let mut fixed_fails = None;
        let current = depot_at(&g.current);
        let best: Option<usize>;
        let push =
            |parts: &mut Vec<Part>, rooms: &mut Vec<Room>, i: usize, take: u32, left: &mut u32| {
                if take == 0 {
                    return;
                }
                let first = g.count - *left + 1;
                rooms[i].fleet.push(group_of(g, take));
                parts.push(Part {
                    depot: input.depots[i].id.clone(),
                    first,
                    count: take,
                    dead_run_m: dead_run(&input.depots[i], g, &input.depots),
                });
                *left -= take;
            };
        if let (true, Some(i)) = (g.fixed, current) {
            // The planner's choice: all of the group there, whatever the checks say.
            best = Some(i);
            fixed_fails = check(&input.depots[i], g, spec(&g.vehicle));
            let take = if fixed_fails.is_none() {
                rooms[i].holds(g, left, &input.vehicles)
            } else {
                left
            };
            if fixed_fails.is_some() {
                // A failed check: the vehicles still belong there, without slots.
                parts.push(Part {
                    depot: input.depots[i].id.clone(),
                    first: 1,
                    count: left,
                    dead_run_m: dead_run(&input.depots[i], g, &input.depots),
                });
                left = 0;
            } else {
                push(&mut parts, &mut rooms, i, take, &mut left);
                if left > 0 {
                    fixed_fails = Some(Layer::Capacity);
                }
            }
        } else {
            let opts = &options[k];
            // Keep the depot it has while it passes; else the nearest that holds the whole group.
            let keep = current.filter(|c| opts.iter().any(|o| o.0 == *c));
            let whole = keep.or_else(|| {
                opts.iter()
                    .find(|o| rooms[o.0].holds(g, left, &input.vehicles) == left)
                    .map(|o| o.0)
            });
            best = whole.or(opts.first().map(|o| o.0));
            if let Some(i) = whole {
                let take = rooms[i].holds(g, left, &input.vehicles);
                push(&mut parts, &mut rooms, i, take, &mut left);
            }
            // The rest, nearest depot with room first.
            for &(i, _) in opts {
                if left == 0 {
                    break;
                }
                if parts.iter().any(|p| p.depot == input.depots[i].id) {
                    continue;
                }
                let take = rooms[i].holds(g, left, &input.vehicles);
                push(&mut parts, &mut rooms, i, take, &mut left);
            }
        }
        let moved = match (&g.current, parts.first()) {
            (Some(c), Some(p)) => *c != p.depot,
            (None, Some(_)) => true,
            _ => false,
        };
        // Most of the group; the first part on a tie.
        let depot = parts
            .iter()
            .max_by(|a, b| a.count.cmp(&b.count).then(b.first.cmp(&a.first)))
            .map(|p| p.depot.clone())
            .or(best.map(|i| input.depots[i].id.clone()));
        homes[k] = Some(GroupHome {
            group: g.id.clone(),
            parts,
            unplaced: left,
            layer: (left > 0).then_some(deepest[k]),
            moved,
            fixed_fails,
            depot,
        });
    }
    // Slots: each laid-out depot places its vehicles with the within-depot assignment, numbers continued.
    let mut slots = Vec::new();
    let mut depots = Vec::new();
    for room in &rooms {
        let d = room.depot;
        let placed: u32 = room.fleet.iter().map(|f| f.count).sum();
        let mut slot_count = None;
        if room.laid_out {
            let layout = d.layout.as_ref().expect("laid out");
            slot_count = Some(
                layout
                    .lanes
                    .iter()
                    .filter(|l| l.kind != ZoneKind::Maintenance)
                    .map(|l| l.slots.len() as u32)
                    .sum(),
            );
            let cap = assign(layout, &input.vehicles, &room.fleet, 0.0);
            for mut a in cap.assignments {
                let first = homes
                    .iter()
                    .flatten()
                    .find(|h| h.group == a.line)
                    .and_then(|h| h.parts.iter().find(|p| p.depot == d.id))
                    .map_or(1, |p| p.first);
                a.vehicle += first - 1;
                slots.push(VehicleSlot {
                    depot: d.id.clone(),
                    slot: a,
                });
            }
        }
        depots.push(DepotUse {
            depot: d.id.clone(),
            vehicles: placed,
            slots: slot_count,
        });
    }
    FleetHomes {
        groups: homes.into_iter().map(|h| h.expect("every group")).collect(),
        slots,
        depots,
    }
}
