//! Service lines from the railway editor: stops, a catalogue train and headways, planned on the
//! design's topology export and published for the journey planner in one call.

use rail_plan::{
    line_spec, publish_service, service_bands, train_params, train_params_with, ServiceLine,
    ServiceVehicle,
};

fn topology() -> String {
    std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../rail-model/tests/data/metro.json"
    ))
    .unwrap()
}

/// Stadler Class J (Berlin U-Bahn, 4 cars) from `vehicles/metro/stadler_bvg-j-4-car.json`.
fn class_j() -> ServiceVehicle {
    ServiceVehicle {
        id: "stadler_bvg-j-4-car".into(),
        name: "Stadler Class J".into(),
        length_m: 64.2,
        top_speed_kmh: 70.0,
        power_kw: Some(1200.0),
        empty_mass_t: None,
        capacity: 463.0,
    }
}

fn shuttle() -> ServiceLine {
    ServiceLine {
        id: "M7".into(),
        name: "M7".into(),
        color: Some("#1d4ed8".into()),
        stations: vec!["st1".into(), "st2".into()],
        vehicle: class_j(),
        units: 1,
        other_vehicles: Vec::new(),
        mode: "metro".into(),
        first_s: 6.0 * 3600.0,
        last_s: 10.0 * 3600.0,
        peak_headway_s: 600.0,
        offpeak_headway_s: 1200.0,
        peaks: vec![[7.0 * 3600.0, 9.0 * 3600.0]],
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
fn bands_follow_the_peaks_and_the_service_day() {
    let b = service_bands(&shuttle());
    let got: Vec<(f64, f64, f64)> = b
        .iter()
        .map(|b| (b.from_s / 3600.0, b.to_s / 3600.0, b.headway_s))
        .collect();
    // A gradual start and finish (Homlo, Damascus test): twice the off-peak headway at the start,
    // steps to and from the peak (each ramp takes half the short off-peak hour here), and twice
    // the off-peak headway again at the end of the day.
    assert_eq!(
        got,
        vec![
            (6.0, 6.25, 2400.0),
            (6.25, 6.5, 1800.0),
            (6.5, 6.75, 1020.0),
            (6.75, 7.0, 780.0),
            (7.0, 9.0, 600.0),
            (9.0, 9.25, 780.0),
            (9.25, 9.5, 1020.0),
            (9.5, 9.75, 1800.0),
            (9.75, 10.0, 2400.0),
        ]
    );
}

#[test]
fn a_long_off_peak_runs_at_its_headway_between_the_ramps() {
    let mut l = shuttle();
    l.first_s = 5.0 * 3600.0;
    l.last_s = 24.0 * 3600.0;
    l.peaks = vec![[7.0 * 3600.0, 9.0 * 3600.0], [16.0 * 3600.0, 19.0 * 3600.0]];
    let b = service_bands(&l);
    let at = |h: f64| {
        b.iter()
            .find(|x| x.from_s <= h * 3600.0 && h * 3600.0 < x.to_s)
            .map(|x| x.headway_s)
    };
    assert_eq!(at(5.1), Some(2400.0));
    assert_eq!(at(6.2), Some(1020.0));
    assert_eq!(at(8.0), Some(600.0));
    assert_eq!(at(12.0), Some(1200.0));
    assert_eq!(at(15.7), Some(780.0));
    assert_eq!(at(17.0), Some(600.0));
    assert_eq!(at(21.0), Some(1200.0));
    assert_eq!(at(23.8), Some(2400.0));
    // The bands cover the day without gaps.
    for w in b.windows(2) {
        assert!((w[0].to_s - w[1].from_s).abs() < 1e-6);
    }
}

#[test]
fn a_line_s_own_bands_replace_the_day_service_inside_their_hours() {
    let mut l = shuttle();
    l.first_s = 5.0 * 3600.0;
    l.last_s = 24.0 * 3600.0;
    let band = |from: f64, to: f64, h: f64| rail_plan::Band {
        from_s: from * 3600.0,
        to_s: to * 3600.0,
        headway_s: h,
    };
    // An evening band and a night band past the end of the day service; the night band comes later
    // in the list, so it runs where the two overlap.
    l.bands = vec![band(19.0, 23.5, 900.0), band(23.0, 29.0, 1800.0)];
    let b = service_bands(&l);
    let at = |h: f64| {
        b.iter()
            .find(|x| x.from_s <= h * 3600.0 && h * 3600.0 < x.to_s)
            .map(|x| x.headway_s)
    };
    assert_eq!(at(12.0), Some(1200.0));
    assert_eq!(at(19.0), Some(900.0));
    assert_eq!(at(22.9), Some(900.0));
    assert_eq!(at(23.0), Some(1800.0));
    assert_eq!(at(28.5), Some(1800.0));
    assert_eq!(at(29.0), None);
    for w in b.windows(2) {
        assert!((w[0].to_s - w[1].from_s).abs() < 1e-6);
    }
    // A band without a usable headway is left out.
    l.bands = vec![band(19.0, 23.0, 0.0)];
    assert!(service_bands(&l).iter().all(|x| x.headway_s != 0.0));
}

#[test]
fn a_headway_beyond_the_planners_longest_still_runs_its_train() {
    // The editor takes any headway, and the first and last half hour run at twice the off-peak one:
    // such a line must not have the plan of every line refused.
    let mut l = shuttle();
    l.peaks.clear();
    l.offpeak_headway_s = 2000.0 * 60.0;
    let longest = rail_plan::BAND_HEADWAY_S[1];
    assert!(service_bands(&l).iter().all(|b| b.headway_s <= longest));
    l.bands = vec![rail_plan::Band {
        from_s: l.first_s,
        to_s: l.last_s,
        headway_s: 5000.0 * 60.0,
    }];
    assert_eq!(service_bands(&l)[0].headway_s, longest);
    l.bands.clear();
    // Not planned here: the planner's search at this headway takes a minute in a debug build.
    let imp = rail_model::topology::import_json(&topology(), &Default::default()).unwrap();
    let m = rail_model::Model::compile(&imp.spec).unwrap();
    assert!(rail_plan::check_bands(&[line_spec(&l, &m)]).is_ok());
}

#[test]
fn a_night_band_after_the_day_service_runs_its_trains_in_the_published_timetable() {
    let mut l = shuttle();
    // 10:00 to 11:00, every 15 min, after the day service ends at 10:00.
    l.bands = vec![rail_plan::Band {
        from_s: 10.0 * 3600.0,
        to_s: 11.0 * 3600.0,
        headway_s: 900.0,
    }];
    let out = publish_service(&topology(), &[l], "weekday").unwrap();
    let late = out
        .timetable
        .trips
        .iter()
        .filter(|t| t.stop_times[0].departure_time >= 10 * 3600)
        .count();
    assert!(
        late >= 6,
        "{late} trips after 10:00: {:?}",
        out.lines[0].issues
    );
}

#[test]
fn train_estimates_are_plausible_for_a_metro() {
    let t = train_params(&class_j(), 2, "metro");
    assert!((t.length_m - 128.4).abs() < 1e-9);
    // About 1.5 t/m empty plus half the capacity at 75 kg.
    assert!(
        t.mass_kg > 180_000.0 && t.mass_kg < 240_000.0,
        "{}",
        t.mass_kg
    );
    assert!((t.power_w - 2.4e6).abs() < 1.0);
    let a0 = t.max_tractive_effort_n / (t.mass_kg * t.rotating_mass_factor);
    assert!((a0 - 1.1).abs() < 1e-9);
    assert!((t.max_speed_mps - 70.0 / 3.6).abs() < 1e-9);
}

#[test]
fn a_line_drawn_on_the_design_reaches_the_journey_planner() {
    let out = publish_service(&topology(), &[shuttle()], "weekday").unwrap();
    let r = &out.lines[0];
    // 7–9 every 10 min (12), and the ramps of the short off-peak hours either side, each band
    // from its start: 06:00 (40 min), 06:15 (30), 06:30 (17), 06:45 (13); 09:00 (13), 09:15 (17),
    // 09:30 (30), 09:45 (40): 20 departures out. 06:58 and 09:13 are left out, two minutes before
    // the next band's first train (Damascus test, bug 25). The return trips' pattern starts
    // later in the first band and leaves out one more: 19 back. The line has no storage track,
    // so its trains stay overnight in the terminal platforms, one in each: a third train for the
    // 06:30 trip would have stood all morning in a platform the other trains turn in (the kernel
    // stopped there), so that trip is left out: 38.
    assert_eq!(r.trips, 38, "{:?}", r.issues);
    assert!(r.trains >= 1);
    let run = r.outbound_s.unwrap();
    assert!(run > 30.0 && run < 900.0, "{run}");
    assert!(r.return_s.is_some());
    let tt = &out.timetable;
    assert_eq!(tt.routes.len(), 1);
    assert_eq!(tt.routes[0].route_id, "M7");
    assert_eq!(tt.routes[0].mode, "metro");
    assert_eq!(tt.routes[0].route_color.as_deref(), Some("1d4ed8"));
    assert_eq!(tt.trips.len(), 38);
    let names: std::collections::BTreeSet<&str> =
        tt.stops.iter().map(|s| s.stop_name.as_str()).collect();
    assert_eq!(
        names.into_iter().collect::<Vec<_>>(),
        ["Northgate", "Riverside"]
    );
    let first = tt
        .trips
        .iter()
        .map(|t| t.stop_times[0].departure_time)
        .min()
        .unwrap();
    assert!((6 * 3600..6 * 3600 + 300).contains(&first), "{first}");
}

#[test]
fn the_report_gives_the_length_along_the_track_also_for_a_line_without_trips() {
    let out = publish_service(&topology(), &[shuttle()], "weekday").unwrap();
    let r = &out.lines[0];
    let km = r.stations.last().unwrap().km;
    // Where a trip runs: its distance.
    assert_eq!(r.length_km, Some(km));
    // Without trips (no service in the day), the cost table still gets the length along the track,
    // not a straight line between the terminals (Syria test, B078).
    let none = ServiceLine {
        first_s: 6.0 * 3600.0,
        last_s: 6.0 * 3600.0,
        peaks: Vec::new(),
        ..shuttle()
    };
    let out = publish_service(&topology(), &[none], "weekday").unwrap();
    let r = &out.lines[0];
    assert_eq!(r.trips, 0, "{:?}", r.issues);
    assert!(r.stations.is_empty());
    // From signal to signal rather than from stop to stop: close to the trips' distance.
    let len = r.length_km.unwrap();
    assert!((len - km).abs() < 0.2 * km, "{len} vs {km}");
}

#[test]
fn the_report_gives_station_distances_for_the_time_distance_graph() {
    let out = publish_service(&topology(), &[shuttle()], "weekday").unwrap();
    let r = &out.lines[0];
    // st1 (Riverside) is the first terminal.
    let names: Vec<&str> = r.stations.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, ["Riverside", "Northgate"], "{:?}", r.stations);
    assert_eq!(r.stations[0].km, 0.0);
    let km = r.stations[1].km;
    assert!(km > 0.1 && km < 20.0, "{km}");
    // Every station id is the parent station of a published stop.
    for s in &r.stations {
        assert!(
            out.timetable
                .stops
                .iter()
                .any(|x| x.parent_station.as_deref() == Some(s.station_id.as_str())),
            "{}",
            s.station_id
        );
    }
    // An easy service: nothing dropped but the one trip that needs a third train, which has no
    // platform to stand in overnight (see above).
    assert!(r.unplaced.len() <= 1, "{:?}", r.unplaced);
}

#[test]
fn a_line_with_one_stop_or_an_unknown_station_is_refused() {
    let mut l = shuttle();
    l.stations.truncate(1);
    assert!(publish_service(&topology(), &[l], "weekday")
        .unwrap_err()
        .english()
        .contains("two stops"));
    let mut l = shuttle();
    l.stations[1] = "st99".into();
    assert!(publish_service(&topology(), &[l], "weekday")
        .unwrap_err()
        .english()
        .contains("st99"));
}

#[test]
fn trains_leave_a_station_whose_exit_signal_stands_beyond_the_platform() {
    // The regional example of the editor (exported 2026-11) keeps 40 m of track beyond each platform, so the exit signal stands
    // more than 30 m past the platform end; trains must still find their departure routes.
    let topo = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/data/regional-overrun.json"
    ))
    .unwrap();
    let mut l = shuttle();
    l.mode = "regional_rail".into();
    l.peak_headway_s = 1800.0;
    l.offpeak_headway_s = 3600.0;
    let out = publish_service(&topo, &[l], "weekday").unwrap();
    let r = &out.lines[0];
    assert!(
        !r.issues.iter().any(|i| i.starts_with("No track connects")),
        "{:?}",
        r.issues
    );
    assert!(r.trips > 0, "{:?}", r.issues);
}

#[test]
fn stations_joined_by_track_are_reachable_in_both_directions() {
    use rail_plan::station_reachable;
    let topo = topology();
    assert!(station_reachable(&topo, "st1", "st2").unwrap().ok);
    assert!(station_reachable(&topo, "st2", "st1").unwrap().ok);
    assert!(station_reachable(&topo, "st1", "st9").is_err());
}

#[test]
fn stations_stay_reachable_while_the_design_has_unrelated_errors() {
    // A service line gets its stops while the planner still fixes other errors (a crossover
    // that does not fit elsewhere); only publishing needs an error-free design.
    use rail_plan::station_reachable;
    let mut t: serde_json::Value = serde_json::from_str(&topology()).unwrap();
    t["valid"] = serde_json::Value::Bool(false);
    t["errors"] = serde_json::json!(["Crossover 7: the tracks are 3.00 m apart, too close"]);
    assert!(station_reachable(&t.to_string(), "st1", "st2").unwrap().ok);
}

#[test]
fn trams_leave_their_stops_although_they_drive_on_sight() {
    // Trams drive on sight: the design tool places signals only in front of switch areas and
    // crossings, none at the stops, yet a tram line over the editor's example must publish.
    use rail_design::{design::build, sample::sample, topology::topology, RailMode};
    use rail_plan::station_reachable;
    let topo =
        serde_json::to_string(&topology(&build(&sample(RailMode::Tram, 7.0, 50.9), None))).unwrap();
    assert!(station_reachable(&topo, "st1", "st2").unwrap().ok);
    assert!(station_reachable(&topo, "st2", "st1").unwrap().ok);
    let mut l = shuttle();
    l.id = "T4".into();
    l.name = "T4".into();
    l.mode = "tram".into();
    // Siemens Avenio (Munich, 4 sections) from `vehicles/tram/siemens_avenio-munich-4-car.json`.
    l.vehicle = ServiceVehicle {
        id: "siemens_avenio-munich-4-car".into(),
        name: "Siemens Avenio".into(),
        length_m: 36.85,
        top_speed_kmh: 70.0,
        power_kw: Some(600.0),
        empty_mass_t: None,
        capacity: 219.0,
    };
    let out = publish_service(&topo, &[l], "weekday").unwrap();
    let r = &out.lines[0];
    assert!(
        !r.issues.iter().any(|i| i.starts_with("No track connects")),
        "{:?}",
        r.issues
    );
    assert!(r.trips > 0, "{:?}", r.issues);
}

#[test]
fn every_trip_belongs_to_one_vehicle_block_in_time_order() {
    let out = publish_service(&topology(), &[shuttle()], "weekday").unwrap();
    let r = &out.lines[0];
    let service: usize = out
        .blocks
        .iter()
        .map(|b| b.runs.iter().filter(|x| x.kind == "service").count())
        .sum();
    assert_eq!(service, r.trips);
    // As many blocks as the line's trains, each run after the previous one, at the station it ended at.
    assert_eq!(out.blocks.len(), r.trains);
    for b in &out.blocks {
        for w in b.runs.windows(2) {
            assert!(w[1].depart_s >= w[0].arrive_s, "{:?}", b);
            if w[0].kind == "service" && w[1].kind == "service" {
                assert_eq!(w[0].to, w[1].from, "{:?}", b);
            }
        }
        for x in &b.runs {
            assert!(x.km >= 0.0 && x.km < 50.0, "{x:?}");
            assert_eq!(x.line, "M7");
            if x.kind == "service" {
                assert!(x.km > 0.1, "{x:?}");
                assert!(x.from.is_some() && x.to.is_some());
            }
        }
    }
    // Trips of the published timetable keep their ids in the blocks.
    let ids: std::collections::BTreeSet<&str> = out
        .timetable
        .trips
        .iter()
        .map(|t| t.trip_id.as_str())
        .collect();
    for b in &out.blocks {
        for x in b.runs.iter().filter(|x| x.kind == "service") {
            assert!(ids.contains(x.trip.as_str()), "{}", x.trip);
        }
    }
}

#[test]
fn a_shorter_terminal_wait_sends_trains_to_stabling_sooner() {
    let long = publish_service(&topology(), &[shuttle()], "weekday").unwrap();
    let opts = rail_plan::PublishOptions {
        max_idle_s: Some(0.0),
        ..Default::default()
    };
    let short =
        rail_plan::publish_service_with(&topology(), &[shuttle()], "weekday", &opts).unwrap();
    let pulls = |o: &rail_plan::ServicePublication| {
        o.blocks
            .iter()
            .flat_map(|b| &b.runs)
            .filter(|x| x.kind != "service")
            .count()
    };
    assert!(pulls(&short) >= pulls(&long));
}

#[test]
fn trains_per_hour_on_each_section_follow_the_timetable() {
    let out = publish_service(&topology(), &[shuttle()], "weekday").unwrap();
    assert!(!out.section_trains.is_empty());
    let topo: serde_json::Value = serde_json::from_str(&topology()).unwrap();
    let sections: Vec<&str> = topo["sections"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["id"].as_str().unwrap())
        .collect();
    for s in &out.section_trains {
        assert_eq!(s.line, "M7");
        assert!(sections.contains(&s.section.as_str()), "{}", s.section);
        // No trains before 06:00 or after 11:00.
        assert!(s.hours[..6].iter().all(|&n| n == 0), "{s:?}");
        assert!(s.hours[11..].iter().all(|&n| n == 0), "{s:?}");
    }
    // Some section carries both directions of the peak: 6 trips each way an hour, 12 in all.
    let busiest = out
        .section_trains
        .iter()
        .map(|s| s.hours[7] + s.hours[8])
        .max()
        .unwrap();
    assert!((20..=26).contains(&busiest), "{busiest}");
    // A section counts every trip at most once.
    let total: u32 = out
        .section_trains
        .iter()
        .map(|s| s.hours.iter().sum::<u32>())
        .max()
        .unwrap();
    assert!(total <= 44, "{total}");
}

#[test]
fn the_projects_acceleration_braking_and_supplement_replace_the_modes() {
    let t = train_params_with(&class_j(), 1, "metro", Some(0.8), Some(0.9));
    let a0 = t.max_tractive_effort_n / (t.mass_kg * t.rotating_mass_factor);
    assert!((a0 - 0.8).abs() < 1e-9);
    assert!((t.service_decel_mps2 - 0.9).abs() < 1e-9);
    // Nonsense keeps the mode's values.
    let d = train_params_with(&class_j(), 1, "metro", Some(-1.0), None);
    assert_eq!(d, train_params(&class_j(), 1, "metro"));
    let imp = rail_model::topology::import_json(
        &topology(),
        &rail_model::topology::ImportOptions::default(),
    )
    .unwrap();
    let m = rail_model::Model::compile(&imp.spec).unwrap();
    let l = ServiceLine {
        supplement_share: Some(0.08),
        ..shuttle()
    };
    assert!((line_spec(&l, &m).supplement_share - 0.08).abs() < 1e-9);
    assert!((line_spec(&shuttle(), &m).supplement_share - 0.05).abs() < 1e-9);
}

#[test]
fn a_siding_marked_for_layover_reaches_the_line() {
    // A storage track marked for layover on the drawing becomes an end-station siding of the line
    // (the import splits it at its signal); the planner brings trains to it from an overnight track.
    use rail_model::topology::{import_json, ImportOptions};
    let mut v: serde_json::Value = serde_json::from_str(&topology()).unwrap();
    for s in v["sections"].as_array_mut().unwrap() {
        if s["id"] == "t6.0.0" {
            s["storage_role"] = "layover".into();
        }
    }
    let imp = import_json(&v.to_string(), &ImportOptions::default()).unwrap();
    let m = rail_model::Model::compile(&imp.spec).unwrap();
    let spec = rail_plan::line_spec_with_roles(&shuttle(), &m, &imp.storage_roles);
    assert!(!spec.layover.is_empty());
    assert!(spec.layover.iter().all(|t| t.starts_with("t6.0.0")));
    assert!(spec.layover.iter().all(|t| spec.stabling.contains(t)));
    // Unmarked, no siding.
    let imp = import_json(&topology(), &ImportOptions::default()).unwrap();
    let m = rail_model::Model::compile(&imp.spec).unwrap();
    assert!(
        rail_plan::line_spec_with_roles(&shuttle(), &m, &imp.storage_roles)
            .layover
            .is_empty()
    );
}

#[test]
fn a_gradient_the_train_cannot_climb_is_reported_as_such_not_as_missing_track() {
    // Damascus test, bug 16: T4's track joins every pair of stops (the editor's check), but a
    // stretch too steep for the tram made the planner say "No track connects the stops".
    let mut t: serde_json::Value = serde_json::from_str(&topology()).unwrap();
    for s in t["sections"].as_array_mut().unwrap() {
        let (id, len) = (
            s["id"].as_str().unwrap().to_string(),
            s["length_m"].as_f64().unwrap(),
        );
        let g = match id.as_str() {
            "t3.0.0" | "t3.1.0" => 400.0,
            "t3.0.2" | "t3.1.1" => -400.0,
            _ => continue,
        };
        s["gradient_permille"] = serde_json::json!([{ "from_m": 0.0, "to_m": len, "value": g }]);
    }
    let out = publish_service(&t.to_string(), &[shuttle()], "weekday").unwrap();
    let r = &out.lines[0];
    assert!(
        !r.issues.iter().any(|i| i.starts_with("No track connects")),
        "{:?}",
        r.issues
    );
    assert!(
        r.issues
            .iter()
            .any(|i| i.starts_with("Track joins the stops") && i.contains("stalls on a gradient")),
        "{:?}",
        r.issues
    );
}

#[test]
fn the_system_tests_stop_dwells_reach_the_calls() {
    let imp = rail_model::topology::import_json(
        &topology(),
        &rail_model::topology::ImportOptions::default(),
    )
    .unwrap();
    let m = rail_model::Model::compile(&imp.spec).unwrap();
    let l = ServiceLine {
        dwell_s: Some(25.0),
        stop_dwells_s: Some(vec![None, Some(48.0)]),
        ..shuttle()
    };
    let spec = line_spec(&l, &m);
    assert_eq!(spec.dwell_s, 25.0);
    let dwells: Vec<Option<f64>> = spec.calls.iter().map(|c| c.dwell_s).collect();
    assert_eq!(dwells, vec![None, Some(48.0)]);
    // Without them, or with nonsense, every call keeps the line's dwell.
    assert!(line_spec(&shuttle(), &m)
        .calls
        .iter()
        .all(|c| c.dwell_s.is_none()));
    let bad = ServiceLine {
        stop_dwells_s: Some(vec![Some(f64::NAN), Some(-3.0)]),
        ..shuttle()
    };
    assert!(line_spec(&bad, &m)
        .calls
        .iter()
        .all(|c| c.dwell_s.is_none()));
}

/// Purpose: the regional test railway with its open line stretched `k` times, so its stations lie
/// far apart (chainages and lengths of the line's sections scaled).
fn stretched_regional(k: f64) -> String {
    let mut v: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../rail-model/tests/data/regional_rail.json"
        ))
        .unwrap(),
    )
    .unwrap();
    fn scale(x: &mut serde_json::Value, k: f64) {
        match x {
            serde_json::Value::Object(o) => {
                for (key, val) in o.iter_mut() {
                    if matches!(key.as_str(), "from_m" | "to_m" | "length_m") {
                        if let Some(n) = val.as_f64() {
                            *val = (n * k).into();
                        }
                    } else {
                        scale(val, k);
                    }
                }
            }
            serde_json::Value::Array(a) => a.iter_mut().for_each(|x| scale(x, k)),
            _ => {}
        }
    }
    for s in v["sections"].as_array_mut().unwrap() {
        let id = s["id"].as_str().unwrap_or("").to_string();
        if id.starts_with("t3.") || id.starts_with("t7.") {
            scale(s, k);
        }
    }
    v.to_string()
}

#[test]
fn a_train_starts_the_day_in_its_terminal_platform_before_one_comes_from_far_away() {
    // Syria test, B070: S1's trains came 100–200 km empty from other lines' sidings. Here the one
    // siding lies by one end of a line some 50 km long; trips from the other end take a train
    // that stood there overnight instead of one brought empty along the whole line.
    let topo = stretched_regional(12.0);
    let l = ServiceLine {
        id: "R9".into(),
        name: "R9".into(),
        mode: "regional_rail".into(),
        vehicle: ServiceVehicle {
            id: "flirt".into(),
            name: "FLIRT".into(),
            length_m: 75.0,
            top_speed_kmh: 160.0,
            power_kw: Some(2600.0),
            empty_mass_t: None,
            capacity: 400.0,
        },
        first_s: 6.0 * 3600.0,
        last_s: 9.0 * 3600.0,
        peak_headway_s: 3600.0,
        offpeak_headway_s: 3600.0,
        peaks: Vec::new(),
        ..shuttle()
    };
    let p = publish_service(&topo, &[l], "weekday").unwrap();
    let report = &p.lines[0];
    assert!(report.trips > 0, "{:?}", report.issues);
    assert!(
        !report.issues.iter().any(|i| i.contains("km empty")),
        "{:?}",
        report.issues
    );
    // Some train begins with a trip from a platform, with no pull-out before it.
    assert!(
        p.blocks
            .iter()
            .any(|b| b.runs.first().is_some_and(|r| r.kind == "service")),
        "{:?}",
        p.blocks
            .iter()
            .map(|b| b
                .runs
                .iter()
                .map(|r| (r.kind.clone(), r.km))
                .collect::<Vec<_>>())
            .collect::<Vec<_>>()
    );
}

/// A slower, shorter metro unit for the mixed-fleet tests.
fn old_unit() -> ServiceVehicle {
    ServiceVehicle {
        id: "old-unit".into(),
        name: "Old unit".into(),
        length_m: 48.0,
        top_speed_kmh: 60.0,
        power_kw: Some(600.0),
        empty_mass_t: None,
        capacity: 300.0,
    }
}

fn mixed(trains: u32) -> ServiceLine {
    ServiceLine {
        other_vehicles: vec![rail_plan::OtherVehicle {
            vehicle: old_unit(),
            units: 1,
            trains,
        }],
        ..shuttle()
    }
}

#[test]
fn a_mixed_fleet_lists_the_main_type_first_and_leaves_out_types_without_trains() {
    let l = mixed(2);
    let f = l.fleet();
    assert_eq!(f.len(), 2);
    assert_eq!(f[0].vehicle.id, "stadler_bvg-j-4-car");
    assert_eq!(f[0].trains, None);
    assert_eq!(f[1].trains, Some(2));
    assert_eq!(mixed(0).fleet().len(), 1);
    assert!(rail_plan::fleet_parts(&shuttle()).is_empty());
    assert_eq!(rail_plan::fleet_parts(&l).len(), 2);
}

#[test]
fn a_mixed_fleet_is_timed_on_its_slowest_type() {
    let pace = rail_plan::pacing_train(&mixed(1));
    let new = train_params(&class_j(), 1, "metro");
    let old = train_params(&old_unit(), 1, "metro");
    assert!((pace.max_speed_mps - old.max_speed_mps).abs() < 1e-9);
    assert!((pace.length_m - new.length_m).abs() < 1e-9);
    let per_t = |t: &rail_dynamics::TrainParams| t.power_w / t.mass_kg;
    assert!(per_t(&pace) <= per_t(&new).min(per_t(&old)) + 1e-9);
    // One type: its own train.
    assert_eq!(rail_plan::pacing_train(&shuttle()), new);
}

#[test]
fn each_train_of_a_mixed_fleet_keeps_one_type_and_the_other_types_get_their_numbers() {
    let one = publish_service(&topology(), &[shuttle()], "weekday").unwrap();
    let p = publish_service(&topology(), &[mixed(1)], "weekday").unwrap();
    let r = &p.lines[0];
    assert!(r.trains >= 2, "{r:?}");
    assert_eq!(r.fleet.len(), 2);
    assert_eq!(r.fleet[1].trains, 1, "{:?}", r.fleet);
    assert_eq!(r.fleet[0].trains, r.trains - 1);
    // Every train of the day says its type, and exactly one is the old unit.
    assert!(p.blocks.iter().all(|b| !b.vehicle_type.is_empty()));
    assert_eq!(
        p.blocks
            .iter()
            .filter(|b| b.vehicle_type == "old-unit")
            .count(),
        1
    );
    // The slower type makes the trips no faster.
    assert!(r.outbound_s.unwrap() >= one.lines[0].outbound_s.unwrap() - 1e-6);
    // More trains asked for than the line needs: all of them, and none of the main type.
    let all = publish_service(&topology(), &[mixed(99)], "weekday").unwrap();
    assert_eq!(all.lines[0].fleet[0].trains, 0);
    assert_eq!(all.lines[0].fleet[1].trains, all.lines[0].trains);
    // A line of one type reports it with all its trains.
    assert_eq!(one.lines[0].fleet.len(), 1);
    assert_eq!(one.lines[0].fleet[0].trains, one.lines[0].trains);
    assert!(one
        .blocks
        .iter()
        .all(|b| b.vehicle_type == "stadler_bvg-j-4-car"));
}

#[test]
fn two_lines_with_the_same_mixed_fleet_each_get_their_numbers() {
    let a = ServiceLine {
        peak_headway_s: 1200.0,
        offpeak_headway_s: 2400.0,
        ..mixed(1)
    };
    let b = ServiceLine {
        id: "M8".into(),
        name: "M8".into(),
        first_s: a.first_s + 600.0,
        ..a.clone()
    };
    // The same types and numbers on two lines: each line's fleet is its own, so they share no trains.
    assert_ne!(rail_plan::fleet_parts(&a), rail_plan::fleet_parts(&b));
    let p = publish_service(&topology(), &[a, b], "weekday").unwrap();
    for r in &p.lines {
        assert_eq!(r.fleet[1].trains, 1.min(r.trains), "{:?}", r.fleet);
    }
    assert_eq!(
        p.blocks
            .iter()
            .filter(|b| b.vehicle_type == "old-unit")
            .count(),
        p.lines.iter().map(|r| 1.min(r.trains)).sum::<usize>()
    );
}

#[test]
fn each_train_of_a_mixed_fleet_runs_with_its_own_figures() {
    let m = rail_model::Model::compile(
        &rail_model::topology::import_json(&topology(), &Default::default())
            .unwrap()
            .spec,
    )
    .unwrap();
    let l = mixed(1);
    let spec = line_spec(&l, &m);
    let mut p = rail_plan::plan(
        &m,
        std::slice::from_ref(&spec),
        &rail_plan::PlanParams::default(),
    )
    .unwrap();
    let types = rail_plan::fleet::give_types(std::slice::from_ref(&spec), &mut p);
    let old = train_params(&old_unit(), 1, "metro");
    let old_trains: Vec<usize> = types
        .iter()
        .filter(|(_, t)| t.1 == 1)
        .map(|(v, _)| *v)
        .collect();
    assert_eq!(old_trains.len(), 1);
    for r in &p.runs {
        if r.vehicle == old_trains[0] {
            assert_eq!(r.run.train, old);
        } else {
            assert_eq!(r.run.train, spec.fleet[0].train);
        }
    }
}

#[test]
fn a_train_shared_by_two_lines_is_in_one_line_s_fleet() {
    // Two lines on the same stations: the planner may run trips of both with one train. Each train
    // belongs to one line (the one it runs longest), so the lines' fleets add up to the trains of
    // the day; `trains` still counts every train that runs a line's trips (DAM-N3: the trams shared by
    // T1, T2 and T3 were bought once per line).
    let a = shuttle();
    let mut b = shuttle();
    b.id = "M8".into();
    b.name = "M8".into();
    b.first_s = 6.5 * 3600.0;
    let out = publish_service(&topology(), &[a, b], "weekday").unwrap();
    let with_trips: Vec<_> = out
        .blocks
        .iter()
        .filter(|b| b.runs.iter().any(|r| r.kind == "service"))
        .collect();
    let fleet: usize = out.lines.iter().map(|l| l.fleet_trains).sum();
    assert_eq!(fleet, with_trips.len());
    for b in &with_trips {
        assert!(
            b.runs
                .iter()
                .any(|r| r.kind == "service" && r.line == b.line),
            "block {} belongs to {}, which it does not run",
            b.vehicle,
            b.line
        );
    }
    for l in &out.lines {
        assert!(
            l.fleet_trains <= l.trains,
            "{}: {} > {}",
            l.id,
            l.fleet_trains,
            l.trains
        );
    }
}
