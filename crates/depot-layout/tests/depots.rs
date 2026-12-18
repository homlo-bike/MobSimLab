//! Depot layouts for three outline shapes (12-implementation-plan Phase 4 exit: "depot generator produces
//! valid layouts for 3 polygon shapes"): every generated lane passes the swept-path check, can be reached
//! from an entrance and left to an exit, and every vehicle of the fleet gets its own slot.

use depot_layout::geom::{inside_margin, rect, ring_distance, V2};
use depot_layout::model::{
    heading_rad, DepotInput, FleetGroup, Gate, GateKind, LonLat, Proj, Rules, Zone, ZoneKind,
};
use depot_layout::vehicle::VehicleSpec;
use depot_layout::{analyse, generate};

const ORIGIN: LonLat = [8.54, 47.37];

/// Purpose: degrees for local metres about a fixed origin.
fn ll(proj: &Proj, x: f64, y: f64) -> LonLat {
    proj.ll(V2::new(x, y))
}

fn ring(proj: &Proj, pts: &[(f64, f64)]) -> Vec<LonLat> {
    pts.iter().map(|(x, y)| ll(proj, *x, *y)).collect()
}

fn vehicles() -> Vec<VehicleSpec> {
    vec![
        VehicleSpec {
            key: "e12".into(),
            name: "12 m battery bus".into(),
            length_m: 12.13,
            width_m: 2.55,
            articulations: 0,
            axles_m: Some(vec![2.805, 8.705]),
            turning_circle_m: Some(21.2),
        },
        VehicleSpec {
            key: "d18".into(),
            name: "18 m articulated bus".into(),
            length_m: 18.0,
            width_m: 2.55,
            articulations: 1,
            axles_m: None,
            turning_circle_m: None,
        },
    ]
}

fn fleet(a: u32, b: u32) -> Vec<FleetGroup> {
    vec![
        FleetGroup {
            line: "street:0".into(),
            name: "Line 1".into(),
            vehicle: "d18".into(),
            count: a,
            charging: false,
        },
        FleetGroup {
            line: "street:1".into(),
            name: "Line 2".into(),
            vehicle: "e12".into(),
            count: b,
            charging: true,
        },
    ]
}

fn zone(id: &str, kind: ZoneKind, ring: Vec<LonLat>, angle: f64, vehicle: Option<&str>) -> Zone {
    Zone {
        id: id.into(),
        kind,
        ring,
        angle_deg: angle,
        vehicles_per_lane: None,
        vehicle: vehicle.map(str::to_string),
        aisle_width_m: None,
        heading_deg: None,
    }
}

fn depot(
    outline: &[(f64, f64)],
    gates: &[(f64, f64, GateKind)],
    zones: Vec<Zone>,
    fleet: Vec<FleetGroup>,
) -> DepotInput {
    let proj = Proj::around(&[ORIGIN]);
    DepotInput {
        boundary: ring(&proj, outline),
        gates: gates
            .iter()
            .enumerate()
            .map(|(i, (x, y, k))| Gate {
                id: format!("g{i}"),
                kind: *k,
                lonlat: ll(&proj, *x, *y),
            })
            .collect(),
        zones,
        vehicles: vehicles(),
        fleet,
        rules: Rules::default(),
        layout: None,
    }
}

fn check(mut d: DepotInput, min_slots: usize) {
    let g = generate(&d);
    let slots: usize = g.layout.lanes.iter().map(|l| l.slots.len()).sum();
    assert!(slots >= min_slots, "only {slots} slots: {:?}", g.issues);
    // No two parked vehicles overlap, and every slot is inside the outline.
    let proj = Proj::around(&d.boundary);
    let outline: Vec<V2> = d.boundary.iter().map(|p| proj.xy(*p)).collect();
    let rects: Vec<[V2; 4]> = g
        .layout
        .lanes
        .iter()
        .flat_map(|l| l.slots.iter())
        .map(|s| {
            let dir = V2::dir(heading_rad(s.heading_deg));
            rect(
                proj.xy(s.center).sub(dir.mul(s.length_m / 2.0)),
                dir,
                s.length_m,
                2.55,
            )
        })
        .collect();
    for (i, a) in rects.iter().enumerate() {
        assert!(
            inside_margin(a, &outline) >= 0.0,
            "slot {i} outside the depot"
        );
        for b in &rects[i + 1..] {
            assert!(ring_distance(a, b) > 0.5, "slots overlap");
        }
    }
    d.layout = Some(g.layout);
    let r = analyse(&d);
    for l in &r.lanes {
        assert!(
            l.entry_ok && l.exit_ok,
            "lane {} fails: {:?}",
            l.lane,
            l.message
        );
    }
    for x in &r.reach {
        assert!(
            x.from_entrance && x.to_exit,
            "lane {} unreachable: {:?}",
            x.lane,
            r.issues
        );
    }
    let fleet: u32 = d.fleet.iter().map(|g| g.count).sum();
    assert_eq!(
        r.capacity.assignments.len() as u32,
        fleet,
        "{:?}",
        r.capacity.issues
    );
    let mut ids: Vec<_> = r
        .capacity
        .assignments
        .iter()
        .map(|a| a.slot.clone())
        .collect();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len() as u32, fleet, "one vehicle per slot");
    assert!(r.network.edges.iter().any(|e| e.kind == "drive"));
    assert!(!depot_layout::size(&d).footprints.is_empty());
}

#[test]
fn rectangle_with_parking_and_charging() {
    let p = Proj::around(&[ORIGIN]);
    let zones = vec![
        zone(
            "park",
            ZoneKind::Parking,
            ring(&p, &[(10., 10.), (150., 10.), (150., 70.), (10., 70.)]),
            90.0,
            None,
        ),
        zone(
            "charge",
            ZoneKind::Charging,
            ring(&p, &[(10., 80.), (150., 80.), (150., 125.), (10., 125.)]),
            60.0,
            Some("e12"),
        ),
    ];
    let d = depot(
        &[(0., 0.), (180., 0.), (180., 140.), (0., 140.)],
        &[
            (180., 30., GateKind::Entrance),
            (180., 110., GateKind::Exit),
        ],
        zones,
        fleet(8, 6),
    );
    check(d, 20);
}

/// A zone drawn over the whole outline: its aisles run up to the fence, and the gates still reach them.
#[test]
fn zone_over_the_whole_outline() {
    let p = Proj::around(&[ORIGIN]);
    let outline = [(0., 0.), (180., 0.), (180., 140.), (0., 140.)];
    for angle in [90.0, 45.0] {
        let zones = vec![zone(
            "all",
            ZoneKind::Parking,
            ring(&p, &outline),
            angle,
            None,
        )];
        let d = depot(
            &outline,
            &[
                (180., 30., GateKind::Entrance),
                (180., 110., GateKind::Exit),
            ],
            zones,
            fleet(8, 0),
        );
        check(d, 20);
    }
}

#[test]
fn l_shaped_depot() {
    let p = Proj::around(&[ORIGIN]);
    let outline = [
        (0., 0.),
        (200., 0.),
        (200., 70.),
        (90., 70.),
        (90., 160.),
        (0., 160.),
    ];
    let zones = vec![
        zone(
            "south",
            ZoneKind::Parking,
            ring(&p, &[(5., 5.), (195., 5.), (195., 60.), (5., 60.)]),
            45.0,
            None,
        ),
        zone(
            "west",
            ZoneKind::Charging,
            ring(&p, &[(5., 75.), (85., 75.), (85., 155.), (5., 155.)]),
            90.0,
            Some("e12"),
        ),
    ];
    let d = depot(&outline, &[(200., 35., GateKind::Both)], zones, fleet(6, 4));
    check(d, 12);
}

#[test]
fn skewed_quadrilateral() {
    let p = Proj::around(&[ORIGIN]);
    let outline = [(0., 0.), (170., 30.), (190., 150.), (-10., 120.)];
    let zones = vec![zone(
        "all",
        ZoneKind::Parking,
        ring(&p, &[(10., 10.), (165., 38.), (182., 142.), (0., 112.)]),
        60.0,
        None,
    )];
    let d = depot(
        &outline,
        &[(85., 15., GateKind::Entrance), (90., 135., GateKind::Exit)],
        zones,
        fleet(10, 0),
    );
    check(d, 15);
}

#[test]
fn too_small_a_depot_reports_a_shortfall() {
    let p = Proj::around(&[ORIGIN]);
    let zones = vec![zone(
        "park",
        ZoneKind::Parking,
        ring(&p, &[(2., 2.), (68., 2.), (68., 48.), (2., 48.)]),
        90.0,
        None,
    )];
    let mut d = depot(
        &[(0., 0.), (70., 0.), (70., 50.), (0., 50.)],
        &[(70., 25., GateKind::Both)],
        zones,
        fleet(40, 0),
    );
    d.layout = Some(generate(&d).layout);
    let r = analyse(&d);
    assert!(r
        .issues
        .iter()
        .any(|i| i.severity == "error" && i.message.contains("no slot")));
    let need = &depot_layout::size(&d).footprints[0];
    assert!(need.area_m2 > 3500.0, "{need:?}");
}

/// Intercity coaches get their own slots: a zone sized for a coach no line uses yet holds coach-length
/// slots, while the other zones stay sized for the lines' 12 m buses.
#[test]
fn a_zone_for_coaches_gets_its_own_slots() {
    let p = Proj::around(&[ORIGIN]);
    let zones = vec![
        zone(
            "park",
            ZoneKind::Parking,
            ring(&p, &[(10., 10.), (150., 10.), (150., 70.), (10., 70.)]),
            90.0,
            None,
        ),
        zone(
            "coaches",
            ZoneKind::Parking,
            ring(&p, &[(10., 80.), (150., 80.), (150., 125.), (10., 125.)]),
            90.0,
            Some("mode:intercity_bus:13"),
        ),
    ];
    let mut d = depot(
        &[(0., 0.), (180., 0.), (180., 140.), (0., 140.)],
        &[
            (180., 30., GateKind::Entrance),
            (180., 110., GateKind::Exit),
        ],
        zones,
        vec![FleetGroup {
            line: "street:1".into(),
            name: "Line 2".into(),
            vehicle: "e12".into(),
            count: 6,
            charging: false,
        }],
    );
    d.vehicles.retain(|v| v.key == "e12");
    d.vehicles.push(VehicleSpec {
        key: "mode:intercity_bus:13".into(),
        name: "Typical intercity bus".into(),
        length_m: 13.0,
        width_m: 2.55,
        articulations: 0,
        axles_m: None,
        turning_circle_m: None,
    });
    let g = generate(&d);
    let longest = |zone: &str| {
        g.layout
            .lanes
            .iter()
            .filter(|l| l.zone == zone)
            .flat_map(|l| l.slots.iter().map(|s| s.length_m))
            .fold(0.0_f64, f64::max)
    };
    assert!(longest("coaches") >= 13.0, "{:?}", g.issues);
    assert!(
        longest("park") > 12.0 && longest("park") < 13.0,
        "the bus zone is sized for the 12 m bus, not the coach: {}",
        longest("park")
    );
}

/// A zone with room for one aisle only (#292): its lanes are closed where no aisle fits behind them, the
/// reverse move at the open end passes the swept-path check, and the network drives in and out there.
#[test]
fn lanes_without_room_for_an_aisle_behind_are_dead_ends() {
    use depot_layout::layout::{min_aisle, pattern};
    use depot_layout::model::DeadEnd;
    use depot_layout::vehicle::body;
    let p = Proj::around(&[ORIGIN]);
    let rules = Rules::default();
    let v = &vehicles()[1];
    let aisle = min_aisle(v, &body(v, rules.turning_circle_m), 90.0, 1, &rules).unwrap();
    let pat = pattern(v, 90.0, 1, aisle, &rules);
    let h = pat.depth + aisle + 2.0;
    let mut z = zone(
        "edge",
        ZoneKind::Parking,
        ring(
            &p,
            &[(10., 10.), (170., 10.), (170., 10. + h), (10., 10. + h)],
        ),
        90.0,
        Some("d18"),
    );
    z.vehicles_per_lane = Some(1);
    z.heading_deg = Some(90.0);
    let mut d = depot(
        &[(0., 0.), (200., 0.), (200., h + 60.), (0., h + 60.)],
        &[
            (200., 20., GateKind::Entrance),
            (200., h + 40., GateKind::Exit),
        ],
        vec![z],
        fleet(4, 0),
    );
    let g = generate(&d);
    assert!(!g.layout.lanes.is_empty(), "{:?}", g.issues);
    assert!(
        g.layout.lanes.iter().all(|l| l.dead_end.is_some()),
        "{:?}",
        g.layout
            .lanes
            .iter()
            .map(|l| l.dead_end)
            .collect::<Vec<_>>()
    );
    for l in &g.layout.lanes {
        match l.dead_end {
            Some(DeadEnd::BackIn) => assert!(l.aisle_in.is_none() && l.aisle_out.is_some()),
            Some(DeadEnd::BackOut) => assert!(l.aisle_in.is_some() && l.aisle_out.is_none()),
            None => unreachable!(),
        }
    }
    assert_eq!(g.layout.aisles.len(), 1);
    check(d.clone(), 4);
    d.layout = Some(g.layout.clone());
    let r = analyse(&d);
    let lane_edges: Vec<_> = r
        .network
        .edges
        .iter()
        .filter(|e| e.kind == "lane")
        .collect();
    assert_eq!(lane_edges.len(), g.layout.lanes.len());
    assert!(lane_edges
        .iter()
        .all(|e| !e.one_way && e.to.starts_with("lane:")));
    // The same lanes as drive-through have no aisle behind them.
    let mut through = g.layout.clone();
    for l in &mut through.lanes {
        l.dead_end = None;
    }
    d.layout = Some(through);
    let r = analyse(&d);
    assert!(r.lanes.iter().all(|l| l
        .message_msg
        .as_ref()
        .is_some_and(|m| m.key.starts_with("depot.lane.no_aisle"))));
}

/// A vehicle given as no wider than nothing (0 m or less, with no lateral spacing) gets no lanes, and the
/// layout ends: the lanes were laid at one place along the aisle for ever.
#[test]
fn vehicle_without_width_ends() {
    let p = Proj::around(&[ORIGIN]);
    let mut d = depot(
        &[(0., 0.), (180., 0.), (180., 140.), (0., 140.)],
        &[
            (180., 30., GateKind::Entrance),
            (180., 110., GateKind::Exit),
        ],
        vec![Zone {
            aisle_width_m: Some(10.0),
            ..zone(
                "park",
                ZoneKind::Parking,
                ring(&p, &[(10., 10.), (150., 10.), (150., 70.), (10., 70.)]),
                90.0,
                None,
            )
        }],
        fleet(3, 0),
    );
    for v in &mut d.vehicles {
        v.width_m = -3.0;
    }
    d.rules.lateral_spacing_m = 0.0;
    let g = generate(&d);
    assert!(g.layout.lanes.is_empty());
    // A width too small to step along the aisle ends the same way.
    for v in &mut d.vehicles {
        v.width_m = 1e-15;
    }
    assert!(generate(&d).layout.lanes.is_empty());
}
