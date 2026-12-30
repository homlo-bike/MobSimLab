//! Journey planner scenarios on a small made-up network around (8.0 E, 47.0 N).
//!
//! Metro M1 runs west–east S1 – Central – S3; tram T1 runs from Central (another platform, 50 m away) north
//! to North. A slow bus B9 runs from S1 directly to North. Times are seconds after midnight.

use journey_planner::timetable::{
    FrequencyPattern, PatternStop, Period, PeriodKind, Route, Stop, StopTime, Transfer, Trip,
};
use journey_planner::{
    Journey, Leg, ParkMode, Planner, ProfileQuery, Query, RoutedPark, RoutedTransfer, RoutedWalk,
    RoutedWalks, Settings, TimeMode, Timetable, WaitKind, WalkKind,
};

const H: u32 = 3600;
const M: u32 = 60;

fn ll(x: f64, y: f64) -> [f64; 2] {
    let k = 111_320.0;
    [8.0 + x / (k * 47f64.to_radians().cos()), 47.0 + y / k]
}

fn stop(id: &str, name: &str, x: f64, y: f64, parent: Option<&str>) -> Stop {
    let p = ll(x, y);
    Stop {
        stop_id: id.into(),
        stop_name: name.into(),
        stop_lon: p[0],
        stop_lat: p[1],
        parent_station: parent.map(Into::into),
        platform_code: None,
        elevation_m: None,
        wheelchair_boarding: None,
    }
}

fn route(id: &str, mode: &str) -> Route {
    Route {
        route_id: id.into(),
        route_short_name: id.into(),
        mode: mode.into(),
        route_color: None,
    }
}

fn period(from: u32, to: u32, headway: u32, kind: PeriodKind) -> Period {
    Period {
        start_time: from,
        end_time: to,
        headway_secs: headway,
        offset_secs: Some(0),
        kind,
    }
}

fn pattern(id: &str, route: &str, stops: &[(&str, u32)], periods: Vec<Period>) -> FrequencyPattern {
    FrequencyPattern {
        pattern_id: id.into(),
        route_id: route.into(),
        direction_id: 0,
        service_id: "weekday".into(),
        stops: stops
            .iter()
            .map(|(s, run)| PatternStop {
                stop_id: (*s).into(),
                run_time: *run,
                dwell_time: if *run == 0 { 0 } else { 30 },
            })
            .collect(),
        periods,
    }
}

/// Peak 07:00–09:00, off-peak 06:00–07:00 and 09:00–22:00, no service otherwise.
fn day(peak: u32, off_peak: u32) -> Vec<Period> {
    vec![
        period(6 * H, 7 * H, off_peak, PeriodKind::OffPeak),
        period(7 * H, 9 * H, peak, PeriodKind::Peak),
        period(9 * H, 22 * H, off_peak, PeriodKind::OffPeak),
    ]
}

fn network() -> Timetable {
    Timetable {
        stops: vec![
            stop("s1", "West", 0.0, 0.0, None),
            stop("c_m", "Central", 2000.0, 0.0, Some("central")),
            stop("s3", "East", 4000.0, 0.0, None),
            stop("c_t", "Central", 2000.0, 50.0, Some("central")),
            stop("n", "North", 2000.0, 3000.0, None),
        ],
        routes: vec![
            route("M1", "metro"),
            route("T1", "tram"),
            route("B9", "bus"),
        ],
        trips: vec![],
        transfers: vec![],
        frequency_patterns: vec![
            pattern(
                "m1",
                "M1",
                &[("s1", 0), ("c_m", 120), ("s3", 120)],
                day(5 * M, 10 * M),
            ),
            pattern("t1", "T1", &[("c_t", 0), ("n", 420)], day(5 * M, 15 * M)),
            pattern("b9", "B9", &[("s1", 0), ("n", 1800)], day(30 * M, 60 * M)),
        ],
    }
}

fn depart(p: &Planner, from: [f64; 2], to: [f64; 2], t: u32) -> Vec<Journey> {
    p.plan(&Query {
        from,
        to,
        time_s: t,
        mode: TimeMode::DepartAt,
        from_elevation_m: None,
        to_elevation_m: None,
    })
    .journeys
}

fn kinds(j: &Journey) -> Vec<&'static str> {
    j.legs
        .iter()
        .map(|l| match l {
            Leg::Walk { .. } => "walk",
            Leg::Wait {
                kind: WaitKind::Initial,
                ..
            } => "wait",
            Leg::Wait {
                kind: WaitKind::Transfer,
                ..
            } => "change_wait",
            Leg::Ride { .. } => "ride",
            Leg::ParkRide { .. } => "park_ride",
        })
        .collect()
}

fn assert_consistent(j: &Journey) {
    assert_eq!(j.breakdown.total(), j.total_s, "parts add up: {j:?}");
    for w in j.legs.windows(2) {
        assert_eq!(
            w[0].end_s(),
            w[1].start_s(),
            "legs are contiguous: {:?}",
            j.legs
        );
    }
    assert_eq!(j.legs.first().unwrap().start_s(), j.depart_s);
    assert_eq!(j.legs.last().unwrap().end_s(), j.arrive_s);
}

#[test]
fn metro_then_tram_with_every_part_of_the_time() {
    let p = Planner::new(&network(), Settings::default());
    // 200 m south of West, to 200 m north of North, leaving 10:02.
    let js = depart(&p, ll(0.0, -200.0), ll(2000.0, 3200.0), 10 * H + 2 * M);
    let j = &js[0];
    assert_consistent(j);
    assert_eq!(
        kinds(j),
        [
            "walk",
            "wait",
            "ride",
            "walk",
            "change_wait",
            "ride",
            "walk"
        ]
    );
    assert_eq!(j.transfers, 1);
    // Walk 200 m × 1.3 at 1.25 m/s = 208 s, then the 10:10 metro, 2 min to Central.
    assert_eq!(j.breakdown.walk_s, 208 * 2);
    assert_eq!(j.breakdown.wait_s, 10 * H + 10 * M - (10 * H + 2 * M + 208));
    // 50 m between platforms: 52 s walk + 60 s level change; the 10:15 tram.
    assert_eq!(j.breakdown.transfer_walk_s, 112);
    let Leg::Ride {
        start_s, route_id, ..
    } = &j.legs[5]
    else {
        panic!()
    };
    assert_eq!((route_id.as_str(), *start_s), ("T1", 10 * H + 15 * M));
    assert_eq!(j.breakdown.in_vehicle_s, 120 + 420);
    // Leaving later avoids the wait at the first stop.
    assert_eq!(j.leave_s, 10 * H + 10 * M - 208);
    assert_eq!(j.door_to_door_s, j.arrive_s - j.leave_s);
}

#[test]
fn fewer_changes_offered_when_slower() {
    let p = Planner::new(&network(), Settings::default());
    let js = depart(&p, ll(0.0, -200.0), ll(2000.0, 3200.0), 10 * H + 2 * M);
    assert!(js.len() >= 2, "{js:?}");
    assert_eq!(js[0].rides, 2);
    let direct = js
        .iter()
        .find(|j| j.rides == 1)
        .expect("bus B9 without change");
    assert!(direct.arrive_s > js[0].arrive_s);
    assert_consistent(direct);
}

#[test]
fn arrive_by_finds_the_latest_departure() {
    let p = Planner::new(&network(), Settings::default());
    let (a, b) = (ll(0.0, -200.0), ll(2000.0, 3200.0));
    let target = 12 * H;
    let js = p
        .plan(&Query {
            from: a,
            to: b,
            time_s: target,
            mode: TimeMode::ArriveBy,
            from_elevation_m: None,
            to_elevation_m: None,
        })
        .journeys;
    let j = &js[0];
    assert!(j.arrive_s <= target);
    assert_eq!(j.breakdown.early_arrival_s, target - j.arrive_s);
    assert_eq!(j.breakdown.total(), j.total_s);
    assert_eq!(j.total_s, target - j.depart_s);
    // One second later no longer makes it.
    let later = depart(&p, a, b, j.depart_s + 1);
    assert!(later[0].arrive_s > target);
}

#[test]
fn night_without_service_waits_for_the_first_train() {
    let p = Planner::new(&network(), Settings::default());
    let js = depart(&p, ll(0.0, -200.0), ll(4000.0, 200.0), 2 * H);
    let j = &js[0];
    assert_eq!(j.rides, 1);
    let Leg::Ride { start_s, .. } = &j.legs[2] else {
        panic!()
    };
    assert_eq!(*start_s, 6 * H);
    assert!(j.breakdown.wait_s > 3 * H);
}

#[test]
fn peak_is_faster_than_off_peak_on_average() {
    let p = Planner::new(&network(), Settings::default());
    let prof = |start, end| {
        let pts = p.profile(&ProfileQuery {
            from: ll(0.0, -200.0),
            to: ll(2000.0, 3200.0),
            mode: TimeMode::DepartAt,
            start_s: start,
            end_s: end,
            step_s: 60,
            from_elevation_m: None,
            to_elevation_m: None,
        });
        let totals: Vec<u32> = pts
            .iter()
            .map(|pt| pt.journey.as_ref().unwrap().total_s)
            .collect();
        totals.iter().sum::<u32>() as f64 / totals.len() as f64
    };
    let peak = prof(7 * H, 8 * H + 30 * M);
    let off = prof(10 * H, 11 * H + 30 * M);
    assert!(peak + 180.0 < off, "peak {peak} off-peak {off}");
}

#[test]
fn short_trip_is_walked() {
    let p = Planner::new(&network(), Settings::default());
    let js = depart(&p, ll(0.0, 0.0), ll(300.0, 0.0), 10 * H);
    assert_eq!(js[0].rides, 0);
    assert_eq!(js[0].breakdown.walk_s, js[0].total_s);
}

#[test]
fn guaranteed_connection_uses_planned_change_time() {
    let mut tt = network();
    tt.transfers.push(Transfer {
        from_stop_id: "c_m".into(),
        to_stop_id: "c_t".into(),
        transfer_type: 1,
        min_transfer_time: Some(30),
        max_wait_s: Some(120),
        estimated: false,
    });
    // A tram timed to leave 1 minute after the 10:10 metro reaches Central (10:12).
    tt.trips.push(Trip {
        trip_id: "t1-timed".into(),
        route_id: "T1".into(),
        direction_id: 0,
        service_id: "weekday".into(),
        block_id: None,
        stop_times: vec![
            st("c_t", 0, 10 * H + 13 * M, 10 * H + 13 * M),
            st("n", 1, 10 * H + 20 * M, 10 * H + 20 * M),
        ],
    });
    let p = Planner::new(&tt, Settings::default());
    let j = &depart(&p, ll(0.0, -200.0), ll(2000.0, 3200.0), 10 * H + 2 * M)[0];
    let Leg::Ride {
        trip_id,
        guaranteed,
        ..
    } = &j.legs[5]
    else {
        panic!("{:?}", j.legs)
    };
    assert_eq!(trip_id, "t1-timed");
    assert!(*guaranteed);
    assert_consistent(j);
}

#[test]
fn forbidden_transfer_and_no_pickup_are_respected() {
    let mut tt = network();
    tt.transfers.push(Transfer {
        from_stop_id: "c_m".into(),
        to_stop_id: "c_t".into(),
        transfer_type: 3,
        min_transfer_time: None,
        max_wait_s: None,
        estimated: false,
    });
    let p = Planner::new(&tt, Settings::default());
    let js = depart(&p, ll(0.0, -200.0), ll(2000.0, 3200.0), 10 * H + 2 * M);
    assert!(
        js.iter().all(|j| j.rides <= 1),
        "only the bus remains: {js:?}"
    );

    // A trip that does not pick up at its first stop cannot be boarded there.
    let mut tt = network();
    tt.frequency_patterns.clear();
    let mut first = st("s1", 0, 10 * H, 10 * H);
    first.pickup_type = 1;
    tt.trips.push(Trip {
        trip_id: "x".into(),
        route_id: "M1".into(),
        direction_id: 0,
        service_id: "weekday".into(),
        block_id: None,
        stop_times: vec![first, st("s3", 1, 10 * H + 300, 10 * H + 300)],
    });
    let p = Planner::new(&tt, Settings::default());
    assert!(depart(&p, ll(0.0, 0.0), ll(4000.0, 0.0), 9 * H)
        .iter()
        .all(|j| j.rides == 0));
}

#[test]
fn overtaking_express_is_found() {
    let mut tt = network();
    tt.frequency_patterns.clear();
    // Slow train leaves first but arrives later than the express on the same stops.
    for (id, dep, arr) in [
        ("slow", 10 * H, 10 * H + 40 * M),
        ("fast", 10 * H + 5 * M, 10 * H + 15 * M),
    ] {
        tt.trips.push(Trip {
            trip_id: id.into(),
            route_id: "M1".into(),
            direction_id: 0,
            service_id: "weekday".into(),
            block_id: None,
            stop_times: vec![st("s1", 0, dep, dep), st("s3", 1, arr, arr)],
        });
    }
    let p = Planner::new(&tt, Settings::default());
    assert_eq!(p.summary().raptor_routes, 2);
    let j = &depart(&p, ll(0.0, 0.0), ll(4000.0, 0.0), 9 * H + 50 * M)[0];
    let Leg::Ride { trip_id, .. } = &j.legs[2] else {
        panic!()
    };
    assert_eq!(trip_id, "fast");
}

#[test]
fn service_day_filter() {
    let mut tt = network();
    for p in &mut tt.frequency_patterns {
        p.service_id = "sunday".into();
    }
    let s = Settings {
        service_id: Some("weekday".into()),
        ..Settings::default()
    };
    let p = Planner::new(&tt, s);
    assert_eq!(p.summary().trips, 0);
    // No trip runs on a weekday: the answer is the walk all the way.
    let plan = p.plan(&Query {
        from: ll(0.0, 0.0),
        to: ll(4000.0, 0.0),
        time_s: 10 * H,
        mode: TimeMode::DepartAt,
        from_elevation_m: None,
        to_elevation_m: None,
    });
    assert!(plan.walk_only);
    assert_eq!(plan.journeys.len(), 1);
    assert_eq!(kinds(&plan.journeys[0]), ["walk"]);
}

#[test]
fn a_walk_all_the_way_when_no_stop_is_in_reach() {
    let p = Planner::new(&network(), Settings::default());
    // 6 km south of the network: no stop within 1 km of A, and too far for the usual walk-only answer.
    for mode in [TimeMode::DepartAt, TimeMode::ArriveBy] {
        let plan = p.plan(&Query {
            from: ll(0.0, -6000.0),
            to: ll(4000.0, 0.0),
            time_s: 10 * H,
            mode,
            from_elevation_m: None,
            to_elevation_m: None,
        });
        assert!(plan.walk_only);
        let j = &plan.journeys[0];
        assert_eq!(kinds(j), ["walk"]);
        // About 7.2 km straight, 1.3 × that on foot at 4.5 km/h: a little over two hours.
        assert!(
            j.total_s > 2 * H && j.total_s < 2 * H + 20 * M,
            "{}",
            j.total_s
        );
        if mode == TimeMode::ArriveBy {
            assert_eq!(j.arrive_s, 10 * H);
        } else {
            assert_eq!(j.depart_s, 10 * H);
        }
    }
    // A journey by transit is no walk-only answer.
    let plan = p.plan(&Query {
        from: ll(0.0, 0.0),
        to: ll(4000.0, 0.0),
        time_s: 10 * H,
        mode: TimeMode::DepartAt,
        from_elevation_m: None,
        to_elevation_m: None,
    });
    assert!(!plan.walk_only);
}

fn st(stop: &str, seq: u32, arr: u32, dep: u32) -> StopTime {
    StopTime {
        stop_id: stop.into(),
        stop_sequence: seq,
        arrival_time: arr,
        departure_time: dep,
        pickup_type: 0,
        drop_off_type: 0,
    }
}

#[test]
fn reach_matches_the_fastest_journey_to_every_stop() {
    let p = Planner::new(&network(), Settings::default());
    let t0 = 10 * H + 2 * M;
    let from = ll(0.0, 0.0);
    let ids = p.stop_ids();
    let arrive = p.reach(from, t0);
    assert_eq!(ids.len(), arrive.len());
    let at = |id: &str| arrive[ids.iter().position(|s| s == id).unwrap()];
    // West is where we stand.
    assert_eq!(at("s1"), Some(t0));
    // East: the 10:10 metro, 2 + 2 min with a 30 s dwell at Central.
    assert_eq!(at("s3"), Some(10 * H + 10 * M + 120 + 30 + 120));
    // Each stop's time equals the journey planner's arrival at that stop (destination = the stop).
    for id in ["c_m", "n", "s3"] {
        let s = network()
            .stops
            .into_iter()
            .find(|s| s.stop_id == id)
            .unwrap();
        let j = depart(&p, from, [s.stop_lon, s.stop_lat], t0);
        assert_eq!(
            at(id),
            Some(j[0].arrive_s),
            "{id}: reach and plan agree ({j:?})"
        );
    }
    // The tram platform: the change walk between the two platforms (52 s plus 60 s level change).
    assert_eq!(at("c_t"), at("c_m").map(|a| a + 112));
}

#[test]
fn reach_leaves_unreachable_stops_empty() {
    let mut tt = network();
    tt.stops.push(stop("far", "Far away", 50_000.0, 0.0, None));
    let p = Planner::new(&tt, Settings::default());
    let ids = p.stop_ids();
    let arrive = p.reach(ll(0.0, 0.0), 10 * H);
    assert_eq!(arrive[ids.iter().position(|s| s == "far").unwrap()], None);
}

/// A circuit line: direction 0 runs West – Mid – End, direction 1 turns at End and comes back by Hill.
fn circuit() -> Timetable {
    let mut out = pattern(
        "c-0",
        "C",
        &[("w", 0), ("mid", 300), ("end", 300)],
        day(10 * M, 10 * M),
    );
    let mut back = pattern(
        "c-1",
        "C",
        &[("end", 0), ("hill", 400), ("w", 400)],
        day(10 * M, 10 * M),
    );
    out.direction_id = 0;
    back.direction_id = 1;
    Timetable {
        stops: vec![
            stop("w", "West", 0.0, 0.0, None),
            stop("mid", "Mid", 2000.0, 0.0, None),
            stop("end", "End", 4000.0, 0.0, None),
            stop("hill", "Hill", 4000.0, 3500.0, None),
        ],
        routes: vec![route("C", "bus")],
        trips: vec![],
        transfers: vec![],
        frequency_patterns: vec![out, back],
    }
}

#[test]
fn riders_stay_on_board_where_a_circuit_line_turns() {
    let p = Planner::new(&circuit(), Settings::default());
    let js = depart(&p, ll(2000.0, 0.0), ll(4000.0, 3500.0), 10 * H);
    let j = js.first().expect("a journey");
    assert_consistent(j);
    assert_eq!(j.rides, 1, "one ride through End, no change: {:?}", j.legs);
    assert_eq!(j.transfers, 0);
    let Some(Leg::Ride {
        from, to, trip_id, ..
    }) = j.legs.iter().find(|l| matches!(l, Leg::Ride { .. }))
    else {
        panic!("a ride");
    };
    assert_eq!((from.name.as_str(), to.name.as_str()), ("Mid", "Hill"));
    assert!(trip_id.contains('+'), "the joined trip: {trip_id}");
}

#[test]
fn riders_stay_on_board_of_a_train_that_continues_in_its_block() {
    let trip = |id: &str, dir: u8, a: &str, b: &str, t: u32| Trip {
        trip_id: id.into(),
        route_id: "R".into(),
        direction_id: dir,
        service_id: "weekday".into(),
        block_id: Some("train-1".into()),
        stop_times: vec![st(a, 0, t, t), st(b, 1, t + 600, t + 600)],
    };
    let tt = Timetable {
        stops: vec![
            stop("a", "A", 0.0, 0.0, None),
            stop("b", "B", 5000.0, 0.0, None),
            stop("c", "C", 5000.0, 5000.0, None),
        ],
        routes: vec![route("R", "tram")],
        trips: vec![
            trip("r1", 0, "a", "b", 10 * H),
            // The same train leaves B five minutes after it arrives, on to C.
            trip("r2", 1, "b", "c", 10 * H + 900),
        ],
        transfers: vec![],
        frequency_patterns: vec![],
    };
    let p = Planner::new(&tt, Settings::default());
    let j = depart(&p, ll(0.0, 0.0), ll(5000.0, 5000.0), 9 * H + 55 * M)
        .into_iter()
        .next()
        .expect("a journey");
    assert_eq!(j.rides, 1, "{:?}", j.legs);
    assert_eq!(j.arrive_s, 10 * H + 1500);
}

/// A walk from A to B, 785 m apart and far from every stop, climbing `rise_m`.
fn hill_walk(settings: Settings, rise_m: Option<f64>) -> Journey {
    let p = Planner::new(&network(), settings);
    let plan = p.plan(&Query {
        from: ll(10_000.0, 10_000.0),
        to: ll(10_000.0, 10_785.0),
        time_s: 10 * H,
        mode: TimeMode::DepartAt,
        from_elevation_m: Some(751.0),
        to_elevation_m: rise_m.map(|r| 751.0 + r),
    });
    assert_eq!(kinds(&plan.journeys[0]), ["walk"]);
    plan.journeys[0].clone()
}

#[test]
fn walking_up_a_hillside_takes_longer() {
    // Muhajreen (751 m) to Qasioun (995 m): 785 m straight, about 1 km on foot, 244 m of climb.
    let flat = hill_walk(Settings::default(), None).total_s;
    let up = hill_walk(Settings::default(), Some(244.0)).total_s;
    let down = hill_walk(Settings::default(), Some(-244.0)).total_s;
    // Flat: 1,020 m at 4.5 km/h, a little under 14 minutes.
    assert!((800..840).contains(&flat), "{flat}");
    // Uphill at a 24 % average gradient Tobler's function walks at 43 % of the flat speed: about 31 minutes.
    assert!((31 * M..32 * M).contains(&up), "{up}");
    // Steep downhill is slower than the flat too, but faster than uphill.
    assert!(down > flat && down < up, "{down}");
    // The same height at both ends is the flat walk, and k = 0 ignores the climb.
    assert_eq!(hill_walk(Settings::default(), Some(0.0)).total_s, flat);
    let no_slope = Settings {
        walk_slope_k: 0.0,
        ..Settings::default()
    };
    assert_eq!(hill_walk(no_slope, Some(244.0)).total_s, flat);
}

#[test]
fn walks_to_and_between_stops_use_their_heights() {
    // West stands 60 m above A, 300 m away; the change at Central climbs 20 m to the tram stop.
    let mut tt = network();
    tt.stops[0].elevation_m = Some(60.0);
    tt.stops[1].elevation_m = Some(0.0);
    tt.stops[3].elevation_m = Some(20.0);
    let p = Planner::new(&tt, Settings::default());
    let flat = Planner::new(&network(), Settings::default());
    let q = |from_z: Option<f64>| Query {
        from: ll(0.0, -300.0),
        to: ll(2000.0, 3000.0),
        time_s: 10 * H,
        mode: TimeMode::DepartAt,
        from_elevation_m: from_z,
        to_elevation_m: None,
    };
    let walk_s = |j: &Journey, kind: WalkKind| -> u32 {
        j.legs
            .iter()
            .filter_map(|l| match l {
                Leg::Walk {
                    kind: k,
                    start_s,
                    end_s,
                    ..
                } if *k == kind => Some(end_s - start_s),
                _ => None,
            })
            .sum()
    };
    let hill = &p.plan(&q(Some(0.0))).journeys[0];
    let level = &flat.plan(&q(Some(0.0))).journeys[0];
    assert!(walk_s(hill, WalkKind::Access) > walk_s(level, WalkKind::Access) + 60);
    assert!(walk_s(hill, WalkKind::Transfer) > walk_s(level, WalkKind::Transfer));
    // Without the origin's height the access walk is timed as flat.
    let unknown = &p.plan(&q(None)).journeys[0];
    assert_eq!(
        walk_s(unknown, WalkKind::Access),
        walk_s(level, WalkKind::Access)
    );
}

#[test]
fn walks_routed_along_the_streets_replace_the_straight_line_estimate() {
    let p = Planner::new(&network(), Settings::default());
    let q = Query {
        from: ll(0.0, 300.0),
        to: ll(4000.0, 300.0),
        time_s: 10 * H,
        mode: TimeMode::DepartAt,
        from_elevation_m: None,
        to_elevation_m: None,
    };
    let plain = p.plan(&q).journeys.remove(0);
    // The streets make the walk to West 700 m and 600 s; the walk from East is not listed.
    let walks = RoutedWalks {
        access: vec![RoutedWalk {
            stop_id: "s1".into(),
            distance_m: 700.0,
            duration_s: 600,
        }],
        ..RoutedWalks::default()
    };
    let routed = p.plan_with_walks(&q, &walks).journeys.remove(0);
    let walk = |j: &Journey, i: usize| match &j.legs[i] {
        Leg::Walk {
            start_s,
            end_s,
            distance_m,
            ..
        } => (*end_s - *start_s, *distance_m),
        _ => panic!("leg {i} is not a walk"),
    };
    assert_eq!(walk(&routed, 0), (600, 700.0));
    assert!((walk(&plain, 0).1 - 390.0).abs() < 1.0);
    // The last walk keeps the estimate of the plain plan.
    let last = routed.legs.len() - 1;
    assert_eq!(walk(&routed, last), walk(&plain, plain.legs.len() - 1));
    assert!(routed.arrive_s >= plain.arrive_s);
    // A walk all the way takes the routed walk too.
    let far = Query {
        to: ll(0.0, 900.0),
        ..q.clone()
    };
    let direct = RoutedWalks {
        direct_m: Some(1500.0),
        direct_s: Some(1200),
        ..RoutedWalks::default()
    };
    let j = p.plan_with_walks(&far, &direct).journeys.remove(0);
    assert_eq!(kinds(&j), ["walk"]);
    assert_eq!(walk(&j, 0), (1200, 1500.0));
}

#[test]
fn walks_at_a_change_routed_along_the_streets_replace_the_estimate() {
    let p = Planner::new(&network(), Settings::default());
    let q = Query {
        from: ll(0.0, -200.0),
        to: ll(2000.0, 3200.0),
        time_s: 10 * H + 2 * M,
        mode: TimeMode::DepartAt,
        from_elevation_m: None,
        to_elevation_m: None,
    };
    let change = |j: &Journey| {
        j.legs
            .iter()
            .find_map(|l| match l {
                Leg::Walk {
                    kind: journey_planner::WalkKind::Transfer,
                    start_s,
                    end_s,
                    distance_m,
                    ..
                } => Some((*end_s - *start_s, *distance_m)),
                _ => None,
            })
            .expect("a walk at a change")
    };
    let plain = p.plan(&q).journeys.remove(0);
    // 50 m between the platforms at Central: 52 s walk + 60 s level change.
    assert_eq!(change(&plain).0, 112);
    // The streets make it 180 m and 150 s; the level change between platforms is still added.
    let walks = RoutedWalks {
        transfers: vec![RoutedTransfer {
            from_stop_id: "c_m".into(),
            to_stop_id: "c_t".into(),
            distance_m: 180.0,
            duration_s: 150,
        }],
        ..RoutedWalks::default()
    };
    let routed = p.plan_with_walks(&q, &walks).journeys.remove(0);
    assert_consistent(&routed);
    assert_eq!(change(&routed), (210, 180.0));
    assert_eq!(routed.breakdown.transfer_walk_s, 210);
    // The other direction is not listed and keeps the estimate.
    let back = RoutedWalks {
        transfers: vec![RoutedTransfer {
            from_stop_id: "c_t".into(),
            to_stop_id: "c_m".into(),
            distance_m: 180.0,
            duration_s: 150,
        }],
        ..RoutedWalks::default()
    };
    assert_eq!(
        change(&p.plan_with_walks(&q, &back).journeys.remove(0)).0,
        112
    );
}

#[test]
fn a_change_time_fixed_by_the_timetable_is_not_replaced_by_the_streets() {
    let mut tt = network();
    tt.transfers.push(Transfer {
        from_stop_id: "c_m".into(),
        to_stop_id: "c_t".into(),
        transfer_type: 2,
        min_transfer_time: Some(300),
        max_wait_s: None,
        estimated: false,
    });
    let p = Planner::new(&tt, Settings::default());
    let q = Query {
        from: ll(0.0, -200.0),
        to: ll(2000.0, 3200.0),
        time_s: 10 * H + 2 * M,
        mode: TimeMode::DepartAt,
        from_elevation_m: None,
        to_elevation_m: None,
    };
    let walks = RoutedWalks {
        transfers: vec![RoutedTransfer {
            from_stop_id: "c_m".into(),
            to_stop_id: "c_t".into(),
            distance_m: 180.0,
            duration_s: 150,
        }],
        ..RoutedWalks::default()
    };
    let j = p.plan_with_walks(&q, &walks).journeys.remove(0);
    assert_eq!(j.breakdown.transfer_walk_s, 300);
}

#[test]
fn step_free_journeys_use_only_step_free_stops() {
    // Central's metro platform is step-free, its tram stop is not; West, East and North are step-free.
    let mut tt = network();
    for s in &mut tt.stops {
        s.wheelchair_boarding = Some(if s.stop_id == "c_t" { 2 } else { 1 });
    }
    let from = ll(0.0, -200.0);
    let to = ll(2000.0, 3200.0);
    let any = Planner::new(&tt, Settings::default());
    let fast = depart(&any, from, to, 10 * H + 2 * M).remove(0);
    assert!(fast
        .legs
        .iter()
        .any(|l| matches!(l, Leg::Ride { route_id, .. } if route_id == "T1")));
    let step_free = Planner::new(
        &tt,
        Settings {
            step_free: true,
            ..Settings::default()
        },
    );
    // Without the tram stop the only way to North is the slower bus.
    for j in depart(&step_free, from, to, 10 * H + 2 * M) {
        assert_consistent(&j);
        assert!(j.legs.iter().all(|l| match l {
            Leg::Ride { route_id, .. } => route_id == "B9",
            _ => true,
        }));
    }
    // A stop of unknown access counts as not step-free.
    tt.stops
        .iter_mut()
        .for_each(|s| s.wheelchair_boarding = None);
    let unknown = Planner::new(
        &tt,
        Settings {
            step_free: true,
            ..Settings::default()
        },
    );
    let p = depart(&unknown, from, to, 10 * H + 2 * M);
    assert!(p.iter().all(|j| j.rides == 0));
    assert!(unknown.reach(from, 10 * H).iter().all(Option::is_none));
}

#[test]
fn park_and_ride_reaches_a_far_station_by_car() {
    let p = Planner::new(&network(), Settings::default());
    // 5 km west of West: too far to walk to any stop.
    let q = Query {
        from: ll(-5000.0, 0.0),
        to: ll(4000.0, 300.0),
        time_s: 10 * H,
        mode: TimeMode::DepartAt,
        from_elevation_m: None,
        to_elevation_m: None,
    };
    assert!(p.plan(&q).walk_only);
    let walks = RoutedWalks {
        park: vec![RoutedPark {
            stop_id: "s1".into(),
            mode: ParkMode::Car,
            distance_m: 6000.0,
            duration_s: 900,
            park_s: 300,
        }],
        ..RoutedWalks::default()
    };
    let plan = p.plan_with_walks(&q, &walks);
    assert!(!plan.walk_only);
    let j = &plan.journeys[0];
    assert_consistent(j);
    assert_eq!(kinds(j)[0], "park_ride");
    match &j.legs[0] {
        Leg::ParkRide {
            mode,
            start_s,
            end_s,
            distance_m,
            park_s,
            ..
        } => {
            assert_eq!(*mode, ParkMode::Car);
            assert_eq!((*start_s, *end_s), (10 * H, 10 * H + 900));
            assert_eq!((*distance_m, *park_s), (6000.0, 300));
        }
        l => panic!("not a park and ride leg: {l:?}"),
    }
    assert_eq!(j.breakdown.park_ride_s, 900);
    assert_eq!(
        j.walk_m.round(),
        j.legs
            .iter()
            .map(|l| match l {
                Leg::Walk { distance_m, .. } => *distance_m,
                _ => 0.0,
            })
            .sum::<f64>()
            .round()
    );
}

#[test]
fn a_pattern_with_millions_of_departures_is_left_out_with_a_warning() {
    // A saved timetable can hold one from an import made before departures were counted.
    let mut tt = network();
    tt.frequency_patterns.push(pattern(
        "flood",
        "B9",
        &[("s1", 0), ("n", 1800)],
        vec![period(0, 999 * H, 1, PeriodKind::OffPeak)],
    ));
    let p = Planner::new(&tt, Settings::default());
    let keys: Vec<&str> = p
        .summary()
        .warning_msgs
        .iter()
        .map(|w| w.key.as_str())
        .collect();
    assert_eq!(keys, ["journey.pattern_too_many"]);
    // The other lines still run.
    let q = Query {
        from: ll(0.0, 0.0),
        to: ll(4000.0, 0.0),
        time_s: 8 * H,
        mode: TimeMode::DepartAt,
        from_elevation_m: None,
        to_elevation_m: None,
    };
    assert!(!p.plan(&q).journeys.is_empty());
}

#[test]
fn a_profile_covers_at_most_two_days_and_ends_near_the_largest_time() {
    let p = Planner::new(&network(), Settings::default());
    let profile = |start_s: u32, end_s: u32| {
        p.profile(&ProfileQuery {
            from: ll(0.0, 0.0),
            to: ll(4000.0, 0.0),
            start_s,
            end_s,
            step_s: 1800,
            mode: TimeMode::DepartAt,
            from_elevation_m: None,
            to_elevation_m: None,
        })
    };
    // The time passed u32 and started again from 0: the list never ended.
    assert!(profile(u32::MAX - 95, u32::MAX).is_empty());
    let pts = profile(7 * H, 4_000_000_000);
    assert_eq!(pts.len(), 97);
    assert_eq!(pts.last().unwrap().time_s, (7 + 48) * H);
}
