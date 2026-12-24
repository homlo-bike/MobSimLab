//! A single-track stretch inside a double track (Syria test, B091: a single-track tram bridge):
//! trains of both directions share the stretch and wait for each other at its ends.

use rail_design::design::build;
use rail_design::model::TrackUse;
use rail_design::sample::sample;
use rail_design::topology::topology;
use rail_design::RailMode;
use rail_plan::{ServiceLine, ServiceVehicle};

/// The tram example, its main line single along `share` of its longest stretch clear of switches.
fn tram(share: f64) -> String {
    let mut net = sample(RailMode::Tram, 7.0, 50.9);
    let d = build(&net, None);
    let main = net
        .tracks
        .iter()
        .filter(|t| t.tracks == 2 && t.usage == TrackUse::Running)
        .max_by(|a, b| {
            let len = |id| d.track(id).map_or(0.0, |g| g.length);
            len(a.id).total_cmp(&len(b.id))
        })
        .unwrap()
        .id;
    let len = d.track(main).unwrap().length;
    let mut ends = vec![0.0];
    let mut used: Vec<[f64; 2]> = d
        .switches
        .iter()
        .filter(|x| x.track == main)
        .map(|x| [x.s0, x.s1])
        .collect();
    used.sort_by(|x, y| x[0].total_cmp(&y[0]));
    for u in &used {
        ends.extend(u);
    }
    ends.push(len);
    let (lo, hi) = ends
        .chunks(2)
        .map(|c| (c[0], c[1]))
        .max_by(|x, y| (x.1 - x.0).total_cmp(&(y.1 - y.0)))
        .unwrap();
    if share > 0.0 {
        let mid = (lo + hi) / 2.0;
        let half = share * (hi - lo) / 2.0;
        net.tracks.iter_mut().find(|t| t.id == main).unwrap().single =
            vec![[mid - half, mid + half]];
    }
    let dz = build(&net, None);
    if share > 0.0 {
        assert_eq!(dz.track(main).unwrap().dropped.len(), 1, "{:?}", dz.issues);
    }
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
fn trains_of_both_directions_share_a_single_track_stretch() {
    let double = rail_plan::publish_service(&tram(0.0), &[line(600.0)], "weekday").unwrap();
    let single = rail_plan::publish_service(&tram(0.3), &[line(600.0)], "weekday").unwrap();
    let (d, s) = (&double.lines[0], &single.lines[0]);
    assert!(d.trips > 20, "{:?}", d.issues);
    // Every 10 minutes the trains meet clear of a short stretch: all of them still run.
    assert!(
        s.trips >= d.trips,
        "{} of {}: {:?} {:?}",
        s.trips,
        d.trips,
        s.issues,
        s.unplaced
    );
}

#[test]
fn trips_that_cannot_run_are_an_error_of_the_timetable() {
    // Syria test, O91: 83 trips could not run while the result said "0 errors". Trains every
    // 2 minutes cannot all pass a single track along much of the line.
    // An id other than the name, to tell which of the two the check carries.
    let t1 = ServiceLine {
        id: "line-7".into(),
        ..line(120.0)
    };
    let p = rail_plan::publish_service(&tram(0.6), &[t1], "weekday").unwrap();
    let r = &p.lines[0];
    assert!(!r.unplaced.is_empty(), "{} trips: {:?}", r.trips, r.issues);
    let errors: Vec<_> = p
        .checks
        .iter()
        .filter(|f| f.msg.key == "rail.check.trips_not_run")
        .collect();
    assert_eq!(errors.len(), 1, "{:?}", p.checks);
    assert_eq!(errors[0].severity, "error");
    // It names the line by id, so choosing it in Checks opens the line; the other checks name none.
    assert_eq!(errors[0].line.as_deref(), Some("line-7"));
    assert_eq!(serde_json::to_value(errors[0]).unwrap()["line"], "line-7");
    assert!(p
        .checks
        .iter()
        .filter(|f| f.msg.key != "rail.check.trips_not_run")
        .all(|f| f.line.is_none() && serde_json::to_value(f).unwrap().get("line").is_none()));
    let planned = (r.trips + r.unplaced.len()).to_string();
    assert!(
        errors[0]
            .text
            .contains(&format!("{} of {planned}", r.unplaced.len())),
        "{}",
        errors[0].text
    ); // Trips are named by line and clock-face departure ("T1 06:12"), not by the planner's ids
       // (Damascus test: "line4-0-001 is in the way").
       // "T1 06:12", or "T1 06:12 from Riverside" where both directions leave in the same minute.
    let name = |n: &str| n.starts_with("T1 ") && n.get(5..6) == Some(":");
    for u in &r.unplaced {
        assert!(name(&u.name), "{}", u.name);
        if let Some(b) = &u.blocked_by_name {
            assert!(!b.contains("T1-"), "{b}");
        }
    }
    let not_run = r
        .issues
        .iter()
        .find(|i| i.contains("could not run"))
        .unwrap();
    assert!(!not_run.contains("T1-"), "{not_run}");
    assert!(name(&not_run["Trip ".len()..14]), "{not_run}");
}
