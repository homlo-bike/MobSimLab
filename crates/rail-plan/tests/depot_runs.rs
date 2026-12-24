//! Empty runs to and from the depot on the Damascus tram network (the example project): its one
//! depot lies on a branch, with a siding off each track, and the terminals of T1 have a crossover
//! that lets arriving trams into one platform only. An empty run that went from the siding on the
//! wrong side ran kilometres against the trams coming the other way, found no gap at an 8-minute
//! headway, and the trips it was for did not run; how many did changed with the length of the tram.

use rail_plan::{publish_service, ServiceLine};

fn topology() -> String {
    let net: rail_design::Network =
        serde_json::from_str(include_str!("data/damascus-trams.json")).unwrap();
    let t = rail_design::topology::topology(&rail_design::build(&net, None));
    serde_json::to_string(&t).unwrap()
}

/// T1 (Zahira to Ahmad Kiftaro) as drawn, with its tram `length_m` long.
fn t1(length_m: f64) -> ServiceLine {
    serde_json::from_value(serde_json::json!({
        "id": "line2", "name": "T1", "color": "#b91c1c",
        "stations": ["st1", "st2", "st3", "st4", "st30", "st6", "st7", "st8", "st9", "st25", "st26", "st12"],
        "vehicle": {"id": "pesa_swing-120na-warsaw", "name": "PESA Swing", "length_m": length_m,
                    "top_speed_kmh": 70.0, "power_kw": 420.0, "empty_mass_t": null, "capacity": 201.0},
        "units": 1, "mode": "tram", "first_s": 19800.0, "last_s": 84600.0,
        "peak_headway_s": 480.0, "offpeak_headway_s": 720.0, "dwell_s": 25.0, "turnback_s": 300.0,
        "supplement_share": 0.12, "accel_ms2": 1.2, "decel_ms2": 1.3
    }))
    .unwrap()
}

#[test]
fn a_longer_tram_runs_about_as_many_trips() {
    let topo = topology();
    let trips = |len: f64| publish_service(&topo, &[t1(len)], "weekday").unwrap().lines[0].trips;
    let usual = trips(30.12);
    let longer = trips(37.12);
    println!("trips: {usual} with the usual tram, {longer} with a longer one");
    // A floor too, so that both counts falling together does not pass (120 of 211 today).
    assert!(usual >= 110, "{usual} trips with the usual tram");
    assert!(
        longer * 10 >= usual * 8,
        "{longer} trips with a longer tram, {usual} with the usual"
    );
}
