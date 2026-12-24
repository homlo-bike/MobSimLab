//! A line whose trains reverse at a station between its terminals (Syria test, B065): from
//! Northgate to Riverside, where the trains reverse, and on along a branch to Hillside that leaves
//! the main line facing Northgate. One train runs the whole line, and passengers stay on board.

use rail_design::design::build;
use rail_design::geom::P2;
use rail_design::model::{Anchor, Station, TrackUse};
use rail_design::sample::sample;
use rail_design::topology::topology;
use rail_design::RailMode;
use rail_plan::{ServiceLine, ServiceVehicle};

/// The tram example with its stabling siding made a running branch to a third stop, Hillside.
fn branch_topology() -> String {
    let mut net = sample(RailMode::Tram, 7.0, 50.9);
    let g = build(&net, None);
    let siding = g.track(6).expect("the example has its siding").clone();
    let n = siding.centre.len();
    let (a, b) = (siding.centre[n - 2].p, siding.centre[n - 1].p);
    let ux = b.sub(a).mul(1.0 / b.sub(a).len());
    let len = net.stations[0].platform_length_m;
    let at = b.add(ux.mul(len / 2.0 + 60.0));
    net.stations.push(Station {
        id: 3,
        name: "Hillside".into(),
        x: at.x,
        y: at.y,
        rotation_deg: ux.y.atan2(ux.x).to_degrees(),
        level: net.stations[0].level,
        side_platforms: 1,
        island_platforms: 0,
        platform_length_m: len,
        mode: None,
        curve_radius_m: None,
        ends: Default::default(),
    });
    let t = net.tracks.iter_mut().find(|t| t.id == 6).unwrap();
    t.usage = TrackUse::Running;
    t.name = String::new();
    t.end = Some(Anchor::Station {
        station: 3,
        end: 0,
        tracks: vec![0],
    });
    // A storage siding beyond each terminal, where the trains of the day come from.
    let beyond = |id: u32, station: u32, at: P2, ux: P2| -> rail_design::model::Track {
        let end = at.add(ux.mul(len / 2.0 + 250.0));
        serde_json::from_value(serde_json::json!({
            "id": id,
            "use": "storage",
            "level": "street",
            "tracks": 1,
            "start": { "type": "station", "station": station, "end": 1, "tracks": [0] },
            "end": { "type": "free", "x": end.x, "y": end.y },
            "points": [],
        }))
        .unwrap()
    };
    net.tracks.push(beyond(20, 3, at, ux));
    let ng = net.stations.iter().find(|s| s.id == 2).unwrap();
    let r = ng.rotation_deg.to_radians();
    let ng_at = P2::new(ng.x, ng.y);
    net.tracks
        .push(beyond(21, 2, ng_at, P2::new(r.cos(), r.sin())));
    let t = topology(&build(&net, None));
    assert!(t.valid, "{:?}", t.errors);
    serde_json::to_string(&t).unwrap()
}

fn line(reverse: bool) -> ServiceLine {
    ServiceLine {
        id: "T1".into(),
        name: "T1".into(),
        color: None,
        stations: vec!["st2".into(), "st1".into(), "st3".into()],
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
        reverse_at: if reverse { vec![1] } else { Vec::new() },
        reverse_s: Some(240.0),
        bands: Vec::new(),
        short_turns: Vec::new(),
    }
}

#[test]
fn a_train_reverses_at_a_station_between_the_terminals_and_runs_the_whole_line() {
    let topo = branch_topology();
    // Without the reversal the branch cannot be reached from Northgate.
    let straight = rail_plan::publish_service(&topo, &[line(false)], "weekday").unwrap();
    assert_eq!(straight.lines[0].trips, 0, "{:?}", straight.lines[0].issues);

    let out = rail_plan::publish_service(&topo, &[line(true)], "weekday").unwrap();
    let r = &out.lines[0];
    assert!(r.issues.is_empty(), "{:?}", r.issues);
    // As many trips as a line without a reversal at the same times: each counted once, not once
    // per part.
    let mut plain = line(false);
    plain.stations.truncate(2);
    let plain = rail_plan::publish_service(&topo, &[plain], "weekday").unwrap();
    assert!(plain.lines[0].trips > 10);
    assert_eq!(r.trips, plain.lines[0].trips, "{:?}", r.unplaced);
    assert_eq!(out.timetable.trips.len(), r.trips);
    let names: Vec<&str> = r.stations.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, ["Northgate", "Riverside", "Hillside"]);
    assert!(
        r.stations.windows(2).all(|w| w[1].km > w[0].km),
        "{:?}",
        r.stations
    );
    for t in &out.timetable.trips {
        assert!(!t.trip_id.contains('~'), "{}", t.trip_id);
        let st = &t.stop_times;
        assert_eq!(st.len(), 3, "{}: one stop per station", t.trip_id);
        // Passengers stay on board while the driver changes ends.
        let mid = &st[1];
        assert!(
            mid.departure_time >= mid.arrival_time + 240,
            "{}: {mid:?}",
            t.trip_id
        );
        assert_eq!((mid.pickup_type, mid.drop_off_type), (0, 0));
        assert_eq!(st[0].drop_off_type, 1);
        assert_eq!(st[2].pickup_type, 1);
        assert!(st
            .windows(2)
            .all(|w| w[1].arrival_time > w[0].departure_time));
    }
    // The running time from end to end takes in the reversal.
    assert!(r.outbound_s.unwrap() > 240.0 && r.return_s.unwrap() > 240.0);
}

#[test]
fn a_reversal_at_a_terminal_or_out_of_range_is_left_out() {
    let m = rail_model::Model::compile(
        &rail_model::topology::import_json(&branch_topology(), &Default::default())
            .unwrap()
            .spec,
    )
    .unwrap();
    let mut l = line(true);
    l.reverse_at = vec![0, 2, 7];
    let spec = rail_plan::line_spec(&l, &m);
    assert_eq!(rail_plan::line_parts(&l, spec.clone()), vec![spec.clone()]);
    l.reverse_at = vec![1, 1];
    let parts = rail_plan::line_parts(&l, spec.clone());
    assert_eq!(parts.len(), 2);
    assert_eq!(parts[0].calls, spec.calls[..2]);
    assert_eq!(parts[1].calls, spec.calls[1..]);
    let c = parts[1].chain.unwrap();
    assert_eq!((c.part, c.parts, c.reverse_s), (1, 2, 240.0));
}
