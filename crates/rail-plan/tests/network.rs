//! The network check of service lines on drawn track (layer 2): both directions on the track of
//! their direction, turning at the terminals and places for a faster line to pass a slower one.
//! The drawings are small versions of the Syria test's problems (B070).

use rail_design::model::{Anchor, Bed, Level, Power, Station, Switch, SwitchKind, Track, TrackUse};
use rail_design::{build, params::defaults, topology::topology, Network, RailMode};
use rail_plan::{check_lines, ServiceLine, ServiceVehicle};

fn station(id: u32, x: f64, side: u8, island: u8) -> Station {
    Station {
        id,
        name: format!("S{id}"),
        x,
        y: 0.0,
        rotation_deg: 0.0,
        level: Level::Street,
        side_platforms: side,
        island_platforms: island,
        platform_length_m: 170.0,
        mode: None,
        curve_radius_m: None,
        ends: Default::default(),
    }
}

/// A double track from station `a` (east end, station tracks `ta`) to station `b` (west end, `tb`).
fn double(id: u32, a: (u32, Vec<usize>), b: (u32, Vec<usize>)) -> Track {
    Track {
        id,
        name: String::new(),
        start: Anchor::Station {
            station: a.0,
            end: 1,
            tracks: a.1,
        },
        end: Some(Anchor::Station {
            station: b.0,
            end: 0,
            tracks: b.1,
        }),
        points: vec![],
        tracks: 2,
        level: Level::Street,
        power: Power::Auto,
        usage: TrackUse::Running,
        bed: Bed::Auto,
        tunnel: Default::default(),
        structure: Default::default(),
        lead_start_m: 30.0,
        lead_end_m: 30.0,
        radius_start_m: None,
        radius_end_m: None,
        station_curve_start_m: None,
        station_curve_end_m: None,
        directions: vec![],
        mode: None,
        storage_role: None,
        renews_existing: false,
        osm_ways: Vec::new(),
        existing_track: None,
        osm_source: None,
        single: Vec::new(),
        design_profile: None,
        structures: Vec::new(),
    }
}

fn crossover(id: u32, track: u32, s: f64) -> Switch {
    Switch {
        id,
        kind: SwitchKind::Crossover,
        track,
        s,
        element: defaults()
            .mode(RailMode::RegionalRail)
            .default_turnout
            .clone(),
        side: 1,
        direction: 1,
        flip: false,
        pin: None,
    }
}

/// Three stations 4 km apart, each with an island platform, joined by double track; `middle` gives
/// the middle station's platforms and the station tracks each side of it joins.
fn corridor(middle: (u8, u8), west: Vec<usize>, east: Vec<usize>) -> Network {
    let mut net = Network::new(RailMode::RegionalRail, [36.3, 33.5]);
    net.stations = vec![
        station(1, 0.0, 0, 1),
        station(2, 4000.0, middle.0, middle.1),
        station(3, 8000.0, 0, 1),
    ];
    net.tracks = vec![
        double(10, (1, vec![0, 1]), (2, west)),
        double(11, (2, east), (3, vec![0, 1])),
    ];
    net
}

fn train(top_speed_kmh: f64) -> ServiceVehicle {
    ServiceVehicle {
        id: "test".into(),
        name: "test".into(),
        length_m: 120.0,
        top_speed_kmh,
        power_kw: Some(3000.0),
        empty_mass_t: Some(200.0),
        capacity: 400.0,
    }
}

fn line(name: &str, stops: &[u32], mode: &str) -> ServiceLine {
    ServiceLine {
        id: name.into(),
        name: name.into(),
        color: None,
        stations: stops.iter().map(|s| format!("st{s}")).collect(),
        vehicle: train(160.0),
        units: 1,
        other_vehicles: Vec::new(),
        mode: mode.into(),
        first_s: 6.0 * 3600.0,
        last_s: 20.0 * 3600.0,
        peak_headway_s: 1800.0,
        offpeak_headway_s: 3600.0,
        peaks: vec![],
        dwell_s: None,
        stop_dwells_s: None,
        turnback_s: Some(600.0),
        accel_ms2: None,
        decel_ms2: None,
        supplement_share: None,
        reverse_at: Vec::new(),
        reverse_s: None,
        bands: Vec::new(),
        short_turns: Vec::new(),
    }
}

fn check(net: &Network, lines: &[ServiceLine]) -> Vec<(String, Option<u32>, String)> {
    let d = build(net, None);
    let errors: Vec<_> = d
        .issues
        .iter()
        .filter(|i| i.severity == rail_design::issue::Severity::Error)
        // The design's own check of a terminus without a crossover: the check runs regardless.
        .filter(|i| !i.msg.key.starts_with("rail.station.terminus_no_crossover"))
        .map(|i| i.text.clone())
        .collect();
    assert!(errors.is_empty(), "{errors:?}");
    let t = serde_json::to_string(&topology(&d)).unwrap();
    check_lines(&t, lines)
        .unwrap()
        .into_iter()
        .map(|f| (f.msg.key.clone(), f.ref_id, f.text))
        .collect()
}

#[test]
fn a_terminal_without_a_crossover_turns_no_train_onto_the_other_track() {
    let mut net = corridor((0, 1), vec![0, 1], vec![0, 1]);
    let r = [line("R1", &[1, 2, 3], "regional_rail")];
    let found = check(&net, &r);
    let turning: Vec<_> = found
        .iter()
        .filter(|f| f.0 == "rail.check.no_turning_platform")
        .collect();
    assert_eq!(turning.len(), 2, "{found:?}");
    assert!(turning.iter().any(|f| f.1 == Some(1)));
    assert!(turning.iter().any(|f| f.1 == Some(3)));
    assert!(turning[0].2.starts_with("Trains of R1 turn at S"));
    // A crossover before each terminal (Daraa, Al Kiswah): trains arrive on one track and leave on the other.
    net.switches = vec![crossover(20, 10, 300.0), crossover(21, 11, 3500.0)];
    let found = check(&net, &r);
    assert!(
        !found.iter().any(|f| f.0.contains("turning_platform")),
        "{found:?}"
    );
    // Two lines turning in the one platform a crossover serves (Daraa: IC1a and R1).
    let two = [
        line("R1", &[1, 2, 3], "regional_rail"),
        line("IC1a", &[1, 3], "long_distance_rail"),
    ];
    let found = check(&net, &two);
    assert!(
        found
            .iter()
            .any(|f| f.0 == "rail.check.one_turning_platform" && f.2.contains("R1 and IC1a")),
        "{found:?}"
    );
}

#[test]
fn a_double_track_narrowing_in_a_station_makes_one_direction_run_against_the_other() {
    // Hama: station tracks 2–3 on the west side, 1–2 on the east side; only track 2 runs through.
    let mut net = corridor((1, 1), vec![1, 2], vec![0, 1]);
    net.switches = vec![crossover(20, 10, 300.0), crossover(21, 11, 3500.0)];
    let found = check(&net, &[line("R3", &[1, 2, 3], "regional_rail")]);
    let against: Vec<_> = found
        .iter()
        .filter(|f| f.0 == "rail.check.against")
        .collect();
    assert!(!against.is_empty(), "{found:?}");
    assert!(against[0].2.contains("trains of R3"));
    assert!(against.iter().all(|f| f.1 == Some(10) || f.1 == Some(11)));
    // The same station tracks on both sides: both directions keep to their track.
    let mut even = corridor((1, 1), vec![0, 1], vec![0, 1]);
    even.switches = net.switches.clone();
    let found = check(&even, &[line("R3", &[1, 2, 3], "regional_rail")]);
    assert!(
        !found.iter().any(|f| f.0 == "rail.check.against"),
        "{found:?}"
    );
}

#[test]
fn a_faster_line_with_no_loop_on_the_shared_track_is_flagged() {
    // Daraa – Damascus: each station has one track per direction, so the IC cannot pass R1.
    let mut net = corridor((0, 1), vec![0, 1], vec![0, 1]);
    net.switches = vec![crossover(20, 10, 300.0), crossover(21, 11, 3500.0)];
    let lines = [
        line("R1", &[1, 2, 3], "regional_rail"),
        line("IC1a", &[1, 3], "long_distance_rail"),
    ];
    let found = check(&net, &lines);
    let pass: Vec<_> = found
        .iter()
        .filter(|f| f.0.starts_with("rail.check.no_overtaking"))
        .collect();
    assert_eq!(pass.len(), 1, "{found:?}");
    assert!(pass[0].2.starts_with("IC1a and R1 share the track"));
    // Lines that stop at the same stations with the same trains: neither catches the other up.
    let same = [
        line("R1", &[1, 2, 3], "regional_rail"),
        line("R2", &[1, 2, 3], "regional_rail"),
    ];
    assert!(!check(&net, &same)
        .iter()
        .any(|f| f.0.starts_with("rail.check.no_overtaking")));
}

#[test]
fn publishing_reports_stabling_terminal_waits_and_line_section_capacity() {
    let mut net = corridor((0, 1), vec![0, 1], vec![0, 1]);
    net.switches = vec![crossover(20, 10, 300.0), crossover(21, 11, 3500.0)];
    let d = build(&net, None);
    let t = serde_json::to_string(&topology(&d)).unwrap();
    let mut r1 = line("R1", &[1, 2, 3], "regional_rail");
    // Every two hours outside the peaks: trains wait far longer than 20 min at the terminals.
    r1.offpeak_headway_s = 7200.0;
    let p = rail_plan::publish_service(&t, &[r1], "weekday").unwrap();
    let keys: Vec<&str> = p.checks.iter().map(|f| f.msg.key.as_str()).collect();
    // No storage track: every train stands somewhere overnight.
    assert!(keys.contains(&"rail.check.no_stabling"), "{keys:?}");
    assert!(keys.contains(&"rail.check.long_terminal_waits"), "{keys:?}");
    // UIC 406 per line section, between two stations, with its hour and the recommended limit.
    let cap = p
        .checks
        .iter()
        .find(|f| f.layer == 3)
        .expect("a capacity finding");
    assert!(
        cap.text.contains("S1–S2") || cap.text.contains("S2–S3"),
        "{}",
        cap.text
    );
    assert!(cap.text.contains("75 %"), "{}", cap.text);
}
