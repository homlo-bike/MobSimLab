//! A single-track stretch between two merges: a double track out of each station flows into one
//! track on its centre axis (Homlo, 20 Dec 2026). Trains of both directions run through both
//! merges and wait for each other at them.

use rail_design::design::build;
use rail_design::model::{Anchor, Level, Network, Station, Switch, SwitchKind, Track};
use rail_design::topology::topology;
use rail_design::{defaults, RailMode};
use rail_plan::{ServiceLine, ServiceVehicle};

fn track(id: u32, start: Anchor, end: Anchor, tracks: u8) -> Track {
    serde_json::from_value(serde_json::json!({
        "id": id, "start": start, "end": end, "tracks": tracks, "level": Level::Street,
    }))
    .unwrap()
}

fn network() -> String {
    let mode = RailMode::Tram;
    let p = defaults().mode(mode).clone();
    let mut net = Network::new(mode, [7.0, 50.9]);
    for (id, x) in [(1, 0.0), (2, 2000.0)] {
        net.stations.push(Station {
            id,
            name: format!("st{id}"),
            x,
            y: 0.0,
            rotation_deg: 0.0,
            level: Level::Street,
            side_platforms: 2,
            island_platforms: 0,
            platform_length_m: p.platform_length_m,
            mode: None,
            curve_radius_m: None,
            ends: Default::default(),
        });
    }
    let merge = |id: u32, on: u32, direction: i8| Switch {
        id,
        kind: SwitchKind::Merge,
        track: on,
        s: 0.0,
        element: p.default_turnout.clone(),
        side: 1,
        direction,
        flip: false,
        pin: None,
    };
    let station = |station: u32, end: u8| Anchor::Station {
        station,
        end,
        tracks: vec![0, 1],
    };
    let free = |x: f64| Anchor::Free {
        x,
        y: 0.0,
        level: None,
    };
    let leg = |switch: u32| Anchor::Switch { switch, leg: 0 };
    net.tracks.push(track(10, station(1, 1), free(700.0), 2));
    net.switches.push(merge(11, 10, 1));
    net.tracks.push(track(30, free(1300.0), station(2, 0), 2));
    net.switches.push(merge(31, 30, -1));
    net.tracks.push(track(20, leg(11), leg(31), 1));
    let dz = build(&net, None);
    let errors: Vec<_> = dz
        .issues
        .iter()
        .filter(|i| i.severity == rail_design::issue::Severity::Error)
        .collect();
    assert!(errors.is_empty(), "{errors:?}");
    let t = topology(&dz);
    assert!(t.valid, "{:?}", t.errors);
    serde_json::to_string(&t).unwrap()
}

fn line(headway_s: f64) -> ServiceLine {
    ServiceLine {
        id: "T1".into(),
        name: "T1".into(),
        color: None,
        stations: vec!["st1".into(), "st2".into()],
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
        peak_headway_s: headway_s,
        offpeak_headway_s: headway_s,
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

#[test]
fn trains_of_both_directions_run_through_two_merges() {
    let p = rail_plan::publish_service(&network(), &[line(900.0)], "weekday").unwrap();
    let r = &p.lines[0];
    // Every 15 minutes for 3 hours, both ways: 12 a way, less the first and last of the day that
    // the start-up and close-down leave out.
    assert!(r.issues.is_empty(), "{:?}", r.issues);
    assert!(
        r.trips >= 16,
        "{} trips: {:?} {:?}",
        r.trips,
        r.issues,
        r.unplaced
    );
    assert!(r.unplaced.is_empty(), "{:?}", r.unplaced);
}
