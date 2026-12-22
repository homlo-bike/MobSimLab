//! Home depots for the whole street fleet (`fleet::assign_fleet`): the layered checks, nearest depot that
//! holds a whole line, splitting only when none has room, kept homes, and the rules that must always hold:
//! every vehicle has one home or a stated reason, no slot holds two vehicles, no depot holds more than it
//! fits, the same input gives the same answer, and adding a vehicle moves no other while there is room.

use depot_layout::fleet::{assign_fleet, FleetDepot, FleetInput, Layer, VehicleGroup};
use depot_layout::model::{Lane, Layout, LonLat, Slot, ZoneKind};
use depot_layout::vehicle::VehicleSpec;
use std::collections::BTreeSet;

fn bus(key: &str, length_m: f64) -> VehicleSpec {
    VehicleSpec {
        key: key.into(),
        name: key.into(),
        length_m,
        width_m: 2.55,
        articulations: 0,
        axles_m: None,
        turning_circle_m: None,
    }
}

/// A laid-out depot at `at` with `lanes` lanes of `per_lane` slots of `len` m; `chargers`: every slot has one.
fn depot(
    id: &str,
    at: LonLat,
    lanes: usize,
    per_lane: usize,
    len: f64,
    chargers: bool,
) -> FleetDepot {
    let lanes = (0..lanes)
        .map(|l| Lane {
            id: format!("{id}-l{l}"),
            zone: "z".into(),
            kind: if chargers {
                ZoneKind::Charging
            } else {
                ZoneKind::Parking
            },
            entry: at,
            exit: at,
            width_m: 3.5,
            aisle_in: None,
            aisle_out: None,
            dead_end: None,
            slots: (0..per_lane)
                .map(|s| Slot {
                    id: format!("{id}-l{l}-s{s}"),
                    center: at,
                    heading_deg: 0.0,
                    length_m: len,
                    width_m: 3.5,
                    charger: chargers,
                })
                .collect(),
        })
        .collect();
    FleetDepot {
        id: id.into(),
        modes: vec!["bus".into()],
        exits: vec![at],
        layout: Some(Layout {
            lanes,
            aisles: vec![],
        }),
    }
}

fn line(id: &str, count: u32, end: LonLat) -> VehicleGroup {
    VehicleGroup {
        id: id.into(),
        name: id.into(),
        mode: "bus".into(),
        vehicle: "b12".into(),
        count,
        charging: false,
        ends: vec![end],
        current: None,
        fixed: false,
        dead_runs: Default::default(),
    }
}

const WEST: LonLat = [8.50, 47.37];
const EAST: LonLat = [8.60, 47.37];

/// Purpose: the rules every answer must hold.
fn invariants(input: &FleetInput) {
    let out = assign_fleet(input);
    assert_eq!(out.groups.len(), input.groups.len());
    for (g, h) in input.groups.iter().zip(&out.groups) {
        let placed: u32 = h.parts.iter().map(|p| p.count).sum();
        assert_eq!(
            placed + h.unplaced,
            g.count,
            "{}: each vehicle one home or a reason",
            g.id
        );
        assert_eq!(
            h.unplaced > 0,
            h.layer.is_some(),
            "{}: a reason exactly when unplaced",
            g.id
        );
    }
    let mut taken = BTreeSet::new();
    for s in &out.slots {
        assert!(
            taken.insert((s.depot.clone(), s.slot.slot.clone())),
            "slot {} twice",
            s.slot.slot
        );
    }
    let mut vehicles = BTreeSet::new();
    for s in &out.slots {
        assert!(
            vehicles.insert((s.slot.line.clone(), s.slot.vehicle)),
            "vehicle twice"
        );
    }
    for u in &out.depots {
        if let Some(n) = u.slots {
            assert!(u.vehicles <= n, "{} over full", u.depot);
            let slotted = out.slots.iter().filter(|s| s.depot == u.depot).count() as u32;
            assert_eq!(
                slotted, u.vehicles,
                "{}: a slot for every vehicle placed",
                u.depot
            );
        }
    }
}

fn input(depots: Vec<FleetDepot>, groups: Vec<VehicleGroup>) -> FleetInput {
    FleetInput {
        depots,
        vehicles: vec![bus("b12", 12.0), bus("b18", 18.0)],
        groups,
    }
}

#[test]
fn a_line_goes_whole_to_the_nearest_depot_with_room() {
    let i = input(
        vec![
            depot("w", WEST, 2, 5, 12.5, false),
            depot("e", EAST, 2, 5, 12.5, false),
        ],
        vec![
            line("street:0", 8, [8.51, 47.37]),
            line("street:1", 6, [8.59, 47.37]),
        ],
    );
    let out = assign_fleet(&i);
    assert_eq!(out.groups[0].parts.len(), 1);
    assert_eq!(out.groups[0].parts[0].depot, "w");
    assert_eq!(out.groups[1].parts[0].depot, "e");
    invariants(&i);
}

#[test]
fn a_depot_near_in_a_straight_line_but_far_by_road_is_not_picked() {
    // Line 0 ends 750 m from the west depot and 6.7 km from the east one, but the west depot is across
    // a river: 9 km by road.
    let mut l = line("street:0", 4, [8.51, 47.37]);
    l.dead_runs = [("w".to_string(), 9_000.0), ("e".to_string(), 7_000.0)].into();
    let i = input(
        vec![
            depot("w", WEST, 2, 5, 12.5, false),
            depot("e", EAST, 2, 5, 12.5, false),
        ],
        vec![l],
    );
    let out = assign_fleet(&i);
    assert_eq!(out.groups[0].depot.as_deref(), Some("e"));
    assert_eq!(out.groups[0].parts[0].dead_run_m, 7_000.0);
    invariants(&i);
}

#[test]
fn a_depot_without_a_street_dead_run_is_estimated_by_the_line_s_detour() {
    // Known on the streets from the east depot only: 1.5 times its straight distance (6.7 km). The west
    // depot (750 m straight) counts as 1.1 km, still the nearer one.
    let mut l = line("street:0", 4, [8.51, 47.37]);
    let i0 = input(
        vec![
            depot("w", WEST, 2, 5, 12.5, false),
            depot("e", EAST, 2, 5, 12.5, false),
        ],
        vec![l.clone()],
    );
    let straight_e = assign_fleet(&i0).groups[0].parts[0].dead_run_m; // to the west depot, straight
    assert!(straight_e > 700.0 && straight_e < 800.0);
    l.dead_runs = [("e".to_string(), 1.5 * 6_700.0)].into();
    let i = input(i0.depots.clone(), vec![l]);
    let out = assign_fleet(&i);
    assert_eq!(out.groups[0].depot.as_deref(), Some("w"));
    let w = out.groups[0].parts[0].dead_run_m;
    assert!((w / straight_e - 1.5).abs() < 0.02, "{w} vs {straight_e}");
}

#[test]
fn a_line_too_big_for_the_nearest_goes_whole_to_one_that_holds_it() {
    let i = input(
        vec![
            depot("w", WEST, 1, 5, 12.5, false),
            depot("e", EAST, 3, 5, 12.5, false),
        ],
        vec![line("street:0", 8, [8.51, 47.37])],
    );
    let out = assign_fleet(&i);
    assert_eq!(out.groups[0].parts.len(), 1, "kept together");
    assert_eq!(out.groups[0].parts[0].depot, "e");
    invariants(&i);
}

#[test]
fn a_line_is_split_only_when_no_depot_holds_it_and_numbers_go_on() {
    let i = input(
        vec![
            depot("w", WEST, 1, 5, 12.5, false),
            depot("e", EAST, 1, 5, 12.5, false),
        ],
        vec![line("street:0", 8, [8.51, 47.37])],
    );
    let out = assign_fleet(&i);
    let p = &out.groups[0].parts;
    assert_eq!((p[0].depot.as_str(), p[0].first, p[0].count), ("w", 1, 5));
    assert_eq!((p[1].depot.as_str(), p[1].first, p[1].count), ("e", 6, 3));
    let east: BTreeSet<u32> = out
        .slots
        .iter()
        .filter(|s| s.depot == "e")
        .map(|s| s.slot.vehicle)
        .collect();
    assert_eq!(east, BTreeSet::from([6, 7, 8]));
    invariants(&i);
}

#[test]
fn vehicles_without_room_get_the_capacity_reason() {
    let i = input(
        vec![depot("w", WEST, 1, 3, 12.5, false)],
        vec![line("street:0", 5, [8.51, 47.37])],
    );
    let out = assign_fleet(&i);
    assert_eq!(out.groups[0].unplaced, 2);
    assert_eq!(out.groups[0].layer, Some(Layer::Capacity));
    invariants(&i);
}

#[test]
fn each_layer_names_itself() {
    // Mode.
    let mut tram = line("street:0", 1, WEST);
    tram.mode = "trolleybus".into();
    let out = assign_fleet(&input(
        vec![depot("w", WEST, 1, 3, 12.5, false)],
        vec![tram],
    ));
    assert_eq!(out.groups[0].layer, Some(Layer::Mode));
    // Size.
    let mut long = line("street:0", 1, WEST);
    long.vehicle = "b18".into();
    let out = assign_fleet(&input(
        vec![depot("w", WEST, 1, 3, 12.5, false)],
        vec![long],
    ));
    assert_eq!(out.groups[0].layer, Some(Layer::Size));
    // Reach.
    let mut gateless = depot("w", WEST, 1, 3, 12.5, false);
    gateless.exits.clear();
    let out = assign_fleet(&input(vec![gateless], vec![line("street:0", 1, WEST)]));
    assert_eq!(out.groups[0].layer, Some(Layer::Reach));
    // Energy.
    let mut battery = line("street:0", 1, WEST);
    battery.charging = true;
    let out = assign_fleet(&input(
        vec![depot("w", WEST, 1, 3, 12.5, false)],
        vec![battery.clone()],
    ));
    assert_eq!(out.groups[0].layer, Some(Layer::Energy));
    let out = assign_fleet(&input(
        vec![depot("w", WEST, 1, 3, 12.5, true)],
        vec![battery],
    ));
    assert_eq!(out.groups[0].unplaced, 0);
    // No depot.
    let out = assign_fleet(&input(vec![], vec![line("street:0", 1, WEST)]));
    assert_eq!(out.groups[0].layer, Some(Layer::NoDepot));
}

#[test]
fn a_line_without_vehicles_yet_still_gets_its_depot() {
    let out = assign_fleet(&input(
        vec![
            depot("w", WEST, 1, 5, 12.5, false),
            depot("e", EAST, 1, 5, 12.5, false),
        ],
        vec![line("street:0", 0, [8.59, 47.37])],
    ));
    assert!(out.groups[0].parts.is_empty());
    assert_eq!(out.groups[0].depot.as_deref(), Some("e"));
}

#[test]
fn a_depot_not_laid_out_takes_its_modes_without_slots() {
    let mut d = depot("w", WEST, 0, 0, 0.0, false);
    d.layout = None;
    let i = input(vec![d], vec![line("street:0", 40, WEST)]);
    let out = assign_fleet(&i);
    assert_eq!(out.groups[0].parts[0].count, 40);
    assert!(out.slots.is_empty());
    assert_eq!(out.depots[0].slots, None);
}

#[test]
fn a_kept_depot_stays_while_it_passes_even_if_another_is_nearer() {
    let mut g = line("street:0", 4, [8.51, 47.37]);
    g.current = Some("e".into());
    let i = input(
        vec![
            depot("w", WEST, 1, 5, 12.5, false),
            depot("e", EAST, 1, 5, 12.5, false),
        ],
        vec![g],
    );
    let out = assign_fleet(&i);
    assert_eq!(out.groups[0].parts[0].depot, "e");
    assert!(!out.groups[0].moved);
}

#[test]
fn a_fixed_depot_that_fails_a_check_keeps_the_vehicles_and_says_why() {
    let mut g = line("street:0", 2, WEST);
    g.vehicle = "b18".into();
    g.current = Some("w".into());
    g.fixed = true;
    let out = assign_fleet(&input(vec![depot("w", WEST, 1, 3, 12.5, false)], vec![g]));
    assert_eq!(out.groups[0].parts[0].count, 2);
    assert_eq!(out.groups[0].fixed_fails, Some(Layer::Size));
    assert!(out.slots.is_empty());
}

#[test]
fn a_line_with_one_good_depot_is_not_crowded_out() {
    // Line A could use either depot (nearly as near); line B only fits the west one's room.
    let a = line("street:0", 5, [8.549, 47.37]);
    let b = line("street:1", 5, [8.50, 47.37]);
    let mut i = input(
        vec![
            depot("w", WEST, 1, 5, 12.5, false),
            depot("e", EAST, 1, 5, 12.5, false),
        ],
        vec![a, b],
    );
    let out = assign_fleet(&i);
    assert_eq!(out.groups[1].parts[0].depot, "w");
    assert_eq!(out.groups[0].parts[0].depot, "e");
    invariants(&i);
    i.groups.reverse();
    invariants(&i);
}

#[test]
fn the_same_input_gives_the_same_answer() {
    let i = input(
        vec![
            depot("w", WEST, 2, 4, 12.5, false),
            depot("e", EAST, 2, 4, 18.5, false),
        ],
        (0..6)
            .map(|k| line(&format!("street:{k}"), 3, [8.5 + 0.02 * k as f64, 47.37]))
            .collect(),
    );
    let a = serde_json::to_string(&assign_fleet(&i)).unwrap();
    let b = serde_json::to_string(&assign_fleet(&i)).unwrap();
    assert_eq!(a, b);
}

#[test]
fn adding_vehicles_one_by_one_moves_no_other_while_there_is_room() {
    let depots = vec![
        depot("w", WEST, 3, 4, 12.5, false),
        depot("e", EAST, 3, 4, 12.5, false),
    ];
    let mut groups: Vec<VehicleGroup> = Vec::new();
    for k in 0..8 {
        groups.push(line(
            &format!("street:{k}"),
            2,
            [8.5 + 0.0125 * k as f64, 47.37],
        ));
        let i = input(depots.clone(), groups.clone());
        let out = assign_fleet(&i);
        invariants(&i);
        // Every earlier line kept its depot: feed the answer back as the current depot.
        for (g, h) in groups.iter_mut().zip(&out.groups) {
            if let Some(c) = &g.current {
                assert_eq!(&h.parts[0].depot, c, "{} moved", g.id);
            }
            g.current = h.parts.first().map(|p| p.depot.clone());
        }
    }
}

/// Small random cases: the invariants hold whatever the fleet and depots (a fixed seed keeps it repeatable).
#[test]
fn invariants_hold_on_many_random_cases() {
    let mut seed: u64 = 0x5eed;
    let mut next = |n: u64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % n
    };
    for _ in 0..400 {
        let depots: Vec<FleetDepot> = (0..1 + next(3))
            .map(|d| {
                let mut dp = depot(
                    &format!("d{d}"),
                    [8.5 + 0.01 * next(10) as f64, 47.37],
                    next(3) as usize,
                    1 + next(4) as usize,
                    if next(2) == 0 { 12.5 } else { 18.5 },
                    next(3) == 0,
                );
                if next(5) == 0 {
                    dp.layout = None;
                }
                dp
            })
            .collect();
        let groups: Vec<VehicleGroup> = (0..1 + next(5))
            .map(|k| {
                let mut g = line(
                    &format!("street:{k}"),
                    next(6) as u32,
                    [8.5 + 0.01 * next(10) as f64, 47.37],
                );
                g.vehicle = if next(3) == 0 {
                    "b18".into()
                } else {
                    "b12".into()
                };
                g.charging = next(4) == 0;
                if next(3) == 0 {
                    g.current = Some(format!("d{}", next(3)));
                    g.fixed = next(2) == 0;
                }
                g
            })
            .collect();
        invariants(&input(depots, groups));
    }
}
