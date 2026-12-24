//! The checks of trips that could not run say how many trips each costs and what to open: the
//! line they belong to, and the drawn track where other trains held them up. The app lists the
//! costliest first and opens the line or the track from the check.

use rail_design::design::build;
use rail_design::model::TrackUse;
use rail_design::sample::sample;
use rail_design::topology::topology;
use rail_design::RailMode;
use rail_plan::ServiceLine;

/// The tram example with half of its longest double-track stretch made single, and that track's id.
fn tram_with_single_track() -> (String, u32) {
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
    let (mid, half) = ((lo + hi) / 2.0, 0.6 * (hi - lo) / 2.0);
    net.tracks.iter_mut().find(|t| t.id == main).unwrap().single = vec![[mid - half, mid + half]];
    let t = topology(&build(&net, None));
    assert!(t.valid, "{:?}", t.errors);
    (serde_json::to_string(&t).unwrap(), main)
}

/// A tram line every 2 minutes, more than the single track lets through (read from JSON so that
/// fields added to the line later take their defaults).
fn line() -> ServiceLine {
    serde_json::from_value(serde_json::json!({
        "id": "T1",
        "name": "Tram 1",
        "stations": ["st1", "st2"],
        "vehicle": {
            "id": "tram",
            "name": "Tram",
            "length_m": 30.0,
            "top_speed_kmh": 70.0,
            "power_kw": 420.0,
            "capacity": 200.0
        },
        "units": 1,
        "mode": "tram",
        "first_s": 21600.0,
        "last_s": 32400.0,
        "peak_headway_s": 120.0,
        "offpeak_headway_s": 120.0,
        "dwell_s": null
    }))
    .unwrap()
}

#[test]
fn trips_that_cannot_run_name_their_line_and_the_track_that_held_them() {
    let (topo, main) = tram_with_single_track();
    let p = rail_plan::publish_service(&topo, &[line()], "weekday").unwrap();
    let r = &p.lines[0];
    assert!(!r.unplaced.is_empty(), "{} trips: {:?}", r.trips, r.issues);

    // The line's check opens the line and counts every trip it lost.
    let of_line: Vec<_> = p
        .checks
        .iter()
        .filter(|f| f.msg.key == "rail.check.trips_not_run")
        .collect();
    assert_eq!(of_line.len(), 1, "{:?}", p.checks);
    assert_eq!(of_line[0].line.as_deref(), Some("T1"));
    assert_eq!(of_line[0].trips_lost, Some(r.unplaced.len()));

    // Trips held up by other trains name the track it happened on, costliest first, and never
    // count more trips than the line lost.
    let held: Vec<_> = p
        .checks
        .iter()
        .filter(|f| f.msg.key == "rail.check.trips_held_here")
        .collect();
    assert!(!held.is_empty(), "{:?} {:?}", p.checks, r.unplaced);
    assert!(held
        .iter()
        .all(|f| f.ref_id.is_some() && f.trips_lost.unwrap_or(0) > 0));
    assert!(held.windows(2).all(|w| w[0].trips_lost >= w[1].trips_lost));
    let at_places: usize = held.iter().filter_map(|f| f.trips_lost).sum();
    assert!(
        at_places <= r.unplaced.len(),
        "{at_places} of {}",
        r.unplaced.len()
    );
    assert!(held[0].text.contains("Tram 1"), "{}", held[0].text);
    // Every trip held up by another train is counted at its place, and the single track is one.
    let held_trips = r.unplaced.iter().filter(|u| u.section.is_some()).count();
    assert_eq!(at_places, held_trips, "{:?}", held);
    assert!(held.iter().any(|f| f.ref_id == Some(main)), "{:?}", held);
}
