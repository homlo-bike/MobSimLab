//! Short turns on a rail line (plan "Night service and short turns", step 7): some trips from the
//! first terminal turn back at a station before the last one and go back the way they came, on
//! a platform the trains can reverse in.

use rail_design::design::build;
use rail_design::model::{Anchor, Station};
use rail_design::sample::sample;
use rail_design::topology::topology;
use rail_design::RailMode;
use rail_plan::{ServiceLine, ServiceShortTurn, ServiceVehicle, ShortTrips};

/// The tram example (Riverside to Northgate, a crossover just outside Riverside) with a third
/// stop, Westbrook, beyond Riverside on a double track without a crossover.
/// With `turn`, a crossover just outside Riverside on the Westbrook side.
fn three_stops(turn: bool) -> String {
    let mut net = sample(RailMode::Tram, 7.0, 50.9);
    let rs = net.stations.iter().find(|s| s.id == 1).unwrap().clone();
    let len = rs.platform_length_m;
    net.stations.push(Station {
        id: 3,
        name: "Westbrook".into(),
        x: rs.x - 900.0,
        y: rs.y,
        ..rs.clone()
    });
    let mut t = net.tracks.iter().find(|t| t.id == 3).unwrap().clone();
    t.id = 30;
    t.start = Anchor::Station {
        station: 3,
        end: 1,
        tracks: vec![0, 1],
    };
    t.end = Some(Anchor::Station {
        station: 1,
        end: 0,
        tracks: vec![0, 1],
    });
    t.points = Vec::new();
    t.lead_start_m = 30.0;
    t.lead_end_m = 30.0;
    net.tracks.push(t);
    // A crossover just outside Westbrook, for its trains to turn.
    let xo = net.switches.iter().find(|s| s.id == 4).unwrap().clone();
    net.switches.push(rail_design::model::Switch {
        id: 31,
        track: 30,
        s: 60.0,
        ..xo.clone()
    });
    if turn {
        let len = build(&net, None).track(30).unwrap().length;
        net.switches.push(rail_design::model::Switch {
            id: 32,
            track: 30,
            s: len - 120.0,
            ..xo.clone()
        });
    }
    // A storage siding beyond Westbrook, where the trains of the day come from.
    let end = (rs.x - 900.0 - len / 2.0 - 250.0, rs.y);
    net.tracks.push(
        serde_json::from_value(serde_json::json!({
            "id": 40,
            "use": "storage",
            "level": "street",
            "tracks": 1,
            "start": { "type": "station", "station": 3, "end": 0, "tracks": [1] },
            "end": { "type": "free", "x": end.0, "y": end.1 },
            "points": [],
        }))
        .unwrap(),
    );
    let t = topology(&build(&net, None));
    assert!(t.valid, "{:?}", t.errors);
    serde_json::to_string(&t).unwrap()
}

fn line(stations: &[&str]) -> ServiceLine {
    ServiceLine {
        id: "T1".into(),
        name: "T1".into(),
        color: None,
        stations: stations.iter().map(|s| s.to_string()).collect(),
        vehicle: ServiceVehicle {
            id: "tram".into(),
            name: "Tram".into(),
            length_m: 30.0,
            top_speed_kmh: 70.0,
            power_kw: Some(420.0),
            empty_mass_t: None,
            capacity: 200.0,
        },
        units: 1,
        other_vehicles: Vec::new(),
        mode: "tram".into(),
        first_s: 6.0 * 3600.0,
        last_s: 9.0 * 3600.0,
        peak_headway_s: 1200.0,
        offpeak_headway_s: 1200.0,
        peaks: vec![],
        dwell_s: None,
        stop_dwells_s: None,
        turnback_s: None,
        accel_ms2: None,
        decel_ms2: None,
        supplement_share: None,
        reverse_at: Vec::new(),
        reverse_s: None,
        bands: Vec::new(),
        short_turns: Vec::new(),
    }
}

fn every_second() -> ServiceLine {
    let mut l = line(&["st3", "st1", "st2"]);
    l.short_turns = vec![ServiceShortTurn {
        at: 1,
        trips: ShortTrips::Every { every: 2 },
    }];
    l
}

#[test]
fn every_second_trip_turns_back_at_the_station_with_a_crossover() {
    let topo = three_stops(true);
    let plain =
        rail_plan::publish_service(&topo, &[line(&["st3", "st1", "st2"])], "weekday").unwrap();
    let out = rail_plan::publish_service(&topo, &[every_second()], "weekday").unwrap();
    let r = &out.lines[0];
    assert!(
        !r.issues.iter().any(|i| i.contains("turn back")),
        "{:?}",
        r.issues
    );
    // The line's figures are those of its whole trips.
    assert_eq!(r.outbound_s, plain.lines[0].outbound_s);
    assert_eq!(r.stations.len(), 3);
    let mut outs: Vec<_> = out
        .timetable
        .trips
        .iter()
        .filter(|t| t.trip_id.starts_with("T1-0-"))
        .collect();
    outs.sort_by_key(|t| t.stop_times[0].departure_time);
    assert!(outs.len() >= 6, "{}", outs.len());
    let short: Vec<bool> = outs.iter().map(|t| t.stop_times.len() == 2).collect();
    // Every second departure from Westbrook ends at Riverside.
    for (k, s) in short.iter().enumerate() {
        assert_eq!(*s, k % 2 == 1, "{k}: {short:?}");
    }
    let rs = &outs[1].stop_times[1];
    // The train goes straight back from the platform it came into, after the turn-back time.
    let back = out
        .timetable
        .trips
        .iter()
        .find(|t| {
            t.stop_times.len() == 2
                && t.stop_times[0].stop_id == rs.stop_id
                && t.trip_id.starts_with("T1-1-")
        })
        .expect("a trip back from Riverside");
    let wait = back.stop_times[0].departure_time - rs.arrival_time;
    assert!((60..=900).contains(&wait), "{wait}");
    assert!(
        back.stop_times[1].stop_id.starts_with("p3."),
        "{:?}",
        back.stop_times
    );
    // The trips' time and distance count the short ones as short.
    let full = &plain.lines[0];
    let per_trip = full.train_km / full.trips as f64;
    assert!(
        (per_trip - full.length_km.unwrap()).abs() < 0.01,
        "{per_trip}"
    );
    assert!(
        r.train_km < r.trips as f64 * per_trip - 0.1,
        "{}",
        r.train_km
    );
    assert!(r.service_s < r.trips as f64 * full.service_s / full.trips as f64);
    // No trip runs out to Northgate and back for the ones that turned short.
    let to_far = out
        .timetable
        .trips
        .iter()
        .filter(|t| t.stop_times.len() == 3)
        .count();
    let all = plain.timetable.trips.len();
    assert!(to_far < all, "{to_far} of {all}");
}

#[test]
fn a_station_without_a_track_to_turn_on_is_reported_and_its_trips_run_the_whole_line() {
    let topo = three_stops(false);
    let out = rail_plan::publish_service(&topo, &[every_second()], "weekday").unwrap();
    let r = &out.lines[0];
    assert!(
        r.issues
            .iter()
            .any(|i| i == "Riverside: no track where a train can turn back."),
        "{:?}",
        r.issues
    );
    assert!(out.timetable.trips.iter().all(|t| t.stop_times.len() == 3));
}

#[test]
fn a_window_adds_short_trips_half_a_headway_after_each_departure() {
    let topo = three_stops(true);
    let mut l = line(&["st3", "st1", "st2"]);
    l.last_s = 13.0 * 3600.0;
    let whole_line = l.clone();
    l.short_turns = vec![ServiceShortTurn {
        at: 1,
        trips: ShortTrips::Window {
            from_s: 9.0 * 3600.0,
            to_s: 11.0 * 3600.0,
        },
    }];
    let plain = rail_plan::publish_service(&topo, &[whole_line], "weekday").unwrap();
    let out = rail_plan::publish_service(&topo, &[l], "weekday").unwrap();
    let extra: Vec<_> = out
        .timetable
        .trips
        .iter()
        .filter(|t| t.trip_id.contains("-x"))
        .collect();
    assert!(
        !extra.is_empty(),
        "{:?} / plain {:?}",
        out.lines[0].issues,
        plain.lines[0].issues
    );
    assert!(extra.iter().all(|t| t.stop_times.len() == 2));
    for t in extra.iter().filter(|t| t.trip_id.starts_with("T1-0-")) {
        let d = t.stop_times[0].departure_time;
        assert!((9 * 3600..11 * 3600 + 900).contains(&d), "{d}");
    }
    // The whole line's own trips all still run.
    let whole = out
        .timetable
        .trips
        .iter()
        .filter(|t| t.stop_times.len() == 3)
        .count();
    assert_eq!(
        whole,
        plain.timetable.trips.len(),
        "{:?}",
        out.lines[0].issues
    );
}

#[test]
fn which_departures_turn_short() {
    let every = ShortTrips::Every { every: 3 };
    let got: Vec<usize> = (0..9).filter(|&i| every.takes(i)).collect();
    assert_eq!(got, [2, 5, 8]);
    let share = ShortTrips::Share { share: 0.3 };
    let got: Vec<usize> = (0..10).filter(|&i| share.takes(i)).collect();
    assert_eq!(got, [3, 6, 9]);
    assert!(!ShortTrips::Window {
        from_s: 0.0,
        to_s: 10.0
    }
    .takes(0));
    assert!(!ShortTrips::Every { every: 5 }.usable());
    assert!(!ShortTrips::Share { share: 0.0 }.usable());
    assert!(!ShortTrips::Window {
        from_s: 10.0,
        to_s: 10.0
    }
    .usable());
    // As the editor sends them.
    let t: ShortTrips = serde_json::from_str(r#"{"share":0.5}"#).unwrap();
    assert_eq!(t, ShortTrips::Share { share: 0.5 });
    let t: ShortTrips = serde_json::from_str(r#"{"from_s":1.0,"to_s":2.0}"#).unwrap();
    assert_eq!(
        t,
        ShortTrips::Window {
            from_s: 1.0,
            to_s: 2.0
        }
    );
}
