mod common;
mod snapshot;

use std::collections::BTreeMap;
use std::sync::OnceLock;

use rail_model::{examples, Model};
use rail_plan::{
    find_path, plan, publish, report, resolve, Call, Pick, Place, Plan, PlanParams, RunKind,
};

fn model() -> &'static Model {
    static M: OnceLock<Model> = OnceLock::new();
    M.get_or_init(|| Model::compile(&examples::metro_line()).unwrap())
}

fn day() -> &'static Plan {
    static P: OnceLock<Plan> = OnceLock::new();
    P.get_or_init(|| {
        let p = plan(model(), &[common::metro_m1()], &PlanParams::default()).unwrap();
        snapshot::check("metro-m1-day", &p);
        p
    })
}

fn ids() -> Vec<String> {
    vec!["M1".to_string()]
}

#[test]
fn stations_with_the_same_name_are_one_pick() {
    let m = model();
    let alder = resolve(m, &Call::at("alder").pick).unwrap();
    assert_eq!(alder.len(), 2, "both Alder platforms");
    let one = resolve(m, &Pick::Platforms(vec!["alder-2".into()])).unwrap();
    assert_eq!(one.len(), 1);
    assert!(resolve(m, &Call::at("Nowhere").pick).is_err());
}

#[test]
fn path_runs_through_one_platform_per_call_in_the_running_direction() {
    let m = model();
    let cand = |name: &str| -> Vec<(Place, f64)> {
        resolve(m, &Call::at(name).pick)
            .unwrap()
            .into_iter()
            .map(|p| (Place::Platform(p), 0.0))
            .collect()
    };
    let start = vec![
        m.route("S_WP1>E0B").unwrap(),
        m.route("S_WP1>E0B#1").unwrap(),
    ];
    let calls: Vec<_> = ["Alder", "Birch", "Cedar", "Eastgate"]
        .iter()
        .map(|s| cand(s))
        .collect();
    let p = find_path(m, &start, &calls, 64).expect("a path");
    let names: Vec<String> = p.places.iter().map(|pl| pl.id(m)).collect();
    assert_eq!(&names[..3], &["alder-1", "birch-1", "cedar-1"]);
    assert!(names[3].starts_with("eastgate-"), "{names:?}");
    // The direct starter route is shorter than the one via the crossover.
    assert_eq!(p.routes[0], start[0]);
}

#[test]
fn a_day_is_planned_without_conflicts_or_issues() {
    let m = model();
    let p = day();
    assert!(p.issues.is_empty(), "{:?}", p.issues);
    let r = report(m, p, &ids(), PlanParams::default().min_buffer_s, 0.15, 0.85);
    assert!(
        r.conflicts.is_empty(),
        "{:?}",
        &r.conflicts[..r.conflicts.len().min(3)]
    );
    // 05:00-24:00, every 10 min plus every 5 min in 5.5 peak hours, both ways.
    let per_dir = 19 * 6 + 55 / 10 * 6 + 3;
    assert!(r.trips >= 2 * (per_dir - 3), "{} trips", r.trips);
    assert_eq!(r.trips, 294);
    // A 5 min service on a ~19 min round trip needs four trains.
    assert_eq!(p.vehicles, 4);
    assert_eq!(r.peak_out, 4);
    assert_eq!(r.reserve, 1);
}

#[test]
fn every_train_runs_a_consistent_chain_from_stabling_to_stabling() {
    let p = day();
    let mut by_vehicle: BTreeMap<usize, Vec<&rail_plan::PlannedRun>> = BTreeMap::new();
    for r in &p.runs {
        by_vehicle.entry(r.vehicle).or_default().push(r);
    }
    for (v, runs) in &mut by_vehicle {
        runs.sort_by(|a, b| a.depart_s().partial_cmp(&b.depart_s()).unwrap());
        assert_eq!(runs.first().unwrap().kind, RunKind::PullOut, "train {v}");
        assert_eq!(runs.last().unwrap().kind, RunKind::PullIn, "train {v}");
        for w in runs.windows(2) {
            let (a, b) = (w[0], w[1]);
            assert_eq!(
                a.calls.last().unwrap().id,
                b.calls.first().unwrap().id,
                "train {v}: {} ends where {} starts",
                a.name,
                b.name
            );
            assert!(b.depart_s() >= a.arrive_s(), "{} after {}", b.name, a.name);
            if a.kind == RunKind::Service && b.kind == RunKind::Service {
                assert!(b.depart_s() - a.arrive_s() >= 179.0, "turn-back {}", b.name);
            }
        }
    }
}

#[test]
fn through_stations_use_the_same_platform_per_direction() {
    let p = day();
    let mut seen: BTreeMap<(u8, usize), String> = BTreeMap::new();
    for r in p.runs.iter().filter(|r| r.kind == RunKind::Service) {
        let n = r.calls.len();
        for (i, c) in r.calls.iter().enumerate().take(n - 1).skip(1) {
            let usual = seen.entry((r.direction, i)).or_insert_with(|| c.id.clone());
            assert_eq!(*usual, c.id, "{} at call {i}", r.name);
        }
    }
}

#[test]
fn stabling_never_exceeds_track_capacity() {
    let p = day();
    // 400 m storage tracks hold three 120 m trains with 10 m gaps.
    for (track, vs) in p.stabling_start.iter().chain(p.stabling_end.iter()) {
        assert!(vs.len() <= 3, "{track}: {vs:?}");
    }
    let morning: usize = p.stabling_start.values().map(|v| v.len()).sum();
    let night: usize = p.stabling_end.values().map(|v| v.len()).sum();
    assert_eq!(morning, p.vehicles);
    assert_eq!(night, p.vehicles);
}

#[test]
fn capacity_names_the_terminal_as_the_limit_in_the_peak() {
    let m = model();
    let r = report(
        m,
        day(),
        &ids(),
        PlanParams::default().min_buffer_s,
        0.15,
        0.85,
    );
    let peak = r
        .capacity
        .iter()
        .find(|c| c.hour == 8 && c.direction == 0)
        .unwrap();
    assert_eq!(peak.trains, 12);
    assert!(peak.consumption > 0.3 && peak.consumption < 1.0, "{peak:?}");
    assert!(peak.terminal_share > peak.consumption, "{peak:?}");
    let noon = r
        .capacity
        .iter()
        .find(|c| c.hour == 12 && c.direction == 0)
        .unwrap();
    assert_eq!(noon.trains, 6);
    assert!(noon.consumption < peak.consumption);
    for x in &r.max_capacity {
        assert_eq!(x.planned_per_hour, 12);
        assert!(x.theoretical_per_hour >= 12.0, "{x:?}");
        assert!((x.practical_per_hour - 0.85 * x.theoretical_per_hour).abs() < 1e-9);
    }
}

#[test]
fn published_timetable_is_consistent() {
    let m = model();
    let p = day();
    let t = publish(m, p, &ids());
    assert_eq!(t.trips.len(), 294);
    assert_eq!(t.stop_times.len(), 294 * 5);
    let stations: Vec<_> = t.stops.iter().filter(|s| s.location_type == 1).collect();
    assert_eq!(stations.len(), 5);
    for s in t.stops.iter().filter(|s| s.location_type == 0) {
        let parent = s.parent_station.as_ref().expect("platform has a station");
        assert!(stations.iter().any(|st| &st.stop_id == parent));
    }
    for trip in &t.trips {
        assert!(trip.block_id.starts_with("train-"));
        let st: Vec<_> = t
            .stop_times
            .iter()
            .filter(|s| s.trip_id == trip.trip_id)
            .collect();
        assert_eq!(st.len(), 5);
        assert_eq!(st[0].drop_off_type, 1);
        assert_eq!(st[4].pickup_type, 1);
        for w in st.windows(2) {
            assert!(w[1].stop_sequence > w[0].stop_sequence);
            assert!(w[1].arrival_time > w[0].departure_time, "{}", trip.trip_id);
        }
        for s in &st {
            assert!(s.departure_time >= s.arrival_time);
        }
    }
}

#[test]
fn trains_come_to_an_end_station_siding_from_an_overnight_track() {
    // Homlo (Damascus test): trains go from the overnight depot to the end-station sidings before
    // they are needed and wait there; when no longer needed they go back to the overnight depot.
    // The Eastgate sidings as layover sidings, the Westpark depot for the night.
    let m = model();
    let mut line = common::metro_m1();
    line.layover = vec!["es1".into(), "es2".into()];
    let p = plan(m, &[line], &PlanParams::default()).unwrap();
    snapshot::check("m1-end-station-siding", &p);
    for t in ["es1", "es2"] {
        assert!(
            p.stabling_start.get(t).is_none_or(|v| v.is_empty()),
            "{:?}",
            p.stabling_start
        );
        assert!(
            p.stabling_end.get(t).is_none_or(|v| v.is_empty()),
            "{:?}",
            p.stabling_end
        );
    }
    let sidings = [
        Place::Storage(m.track("es1").unwrap()),
        Place::Storage(m.track("es2").unwrap()),
    ];
    let mut runs: Vec<_> = p.runs.iter().collect();
    runs.sort_by(|a, b| a.depart_s().total_cmp(&b.depart_s()));
    let mut left = 0;
    for (k, r) in runs.iter().enumerate() {
        let Some(siding) = r
            .calls
            .first()
            .map(|c| c.place)
            .filter(|p| sidings.contains(p))
        else {
            continue;
        };
        // The train came to the siding on its previous run.
        let before = runs[..k]
            .iter()
            .rev()
            .find(|x| x.vehicle == r.vehicle)
            .unwrap();
        assert_eq!(
            before.calls.last().map(|c| c.place),
            Some(siding),
            "{}",
            r.name
        );
        left += 1;
    }
    let names: Vec<&str> = p.runs.iter().map(|r| r.name.as_str()).collect();
    assert!(
        left > 0,
        "the sidings are not used: {names:?} {:?}",
        p.issues
    );
    assert!(names.iter().any(|n| n.contains("-stage-")), "{names:?}");
}

#[test]
fn a_headway_step_keeps_the_trains_apart() {
    // Damascus test, bug 25: each band of a gradual start or a ramp to a peak started its own
    // pattern at the band's start, so a train could follow the last one of the band before by a
    // minute or two, and the two got in each other's way.
    let mut l = common::metro_m1();
    let band = |a: f64, b: f64, h: f64| rail_plan::Band {
        from_s: a * 3600.0,
        to_s: b * 3600.0,
        headway_s: h,
    };
    l.bands = vec![
        band(5.0, 5.4, 1200.0),
        band(5.4, 6.0, 840.0),
        band(6.0, 8.0, 600.0),
    ];
    let p = plan(model(), &[l.clone()], &PlanParams::default()).unwrap();
    snapshot::check("m1-headway-step", &p);
    let mut deps: Vec<f64> = p
        .runs
        .iter()
        .filter(|r| r.kind == RunKind::Service && r.direction == 0)
        .map(|r| r.planned_depart_s)
        .collect();
    deps.sort_by(f64::total_cmp);
    assert!(deps.len() > 10);
    // The 05:00 band's last train (05:20) is four minutes before the 05:24 band's first: it is
    // left out. No two trains are closer than half the shortest headway.
    for w in deps.windows(2) {
        assert!(w[1] - w[0] >= 300.0 - 1e-6, "outbound departures {w:?}");
    }
}

#[test]
fn trains_are_put_away_on_sidings_rather_than_in_a_terminal_platform() {
    // Damascus test, bug 25: a tram sent to stabling between the peaks stood in a Zahira platform
    // another line turns in for three and a half hours, because the platform was nearer than the
    // siding beyond it. The service line editor lets trains stable in the terminal platforms too
    // (for a design without sidings), so M1 is given its platform tracks as well, and the Eastgate
    // sidings are for layovers only (the dearest kind of siding to put a train away on).
    let m = model();
    let mut line = common::metro_m1();
    line.layover = vec!["es1".into(), "es2".into()];
    let platform_tracks: Vec<String> = m
        .stations
        .iter()
        .flat_map(|s| s.platforms.iter())
        .map(|&p| m.tracks[m.platforms[p as usize].track].id.clone())
        .collect();
    for t in &platform_tracks {
        if !line.stabling.contains(t) {
            line.stabling.push(t.clone());
        }
    }
    let p = plan(m, &[line], &PlanParams::default()).unwrap();
    snapshot::check("m1-sidings-not-platforms", &p);
    let pull_ins: Vec<_> = p
        .runs
        .iter()
        .filter(|r| r.kind == RunKind::PullIn)
        .collect();
    assert!(!pull_ins.is_empty());
    for r in pull_ins {
        let end = r.calls.last().unwrap();
        assert!(
            !(matches!(end.place, Place::Storage(_)) && platform_tracks.contains(&end.id)),
            "{} is put away in platform track {}",
            r.name,
            end.id
        );
    }
}

#[test]
fn a_train_only_serves_lines_that_run_its_kind_of_train() {
    // Two lines on the same tracks and stabling, with trains of different lengths: a train put
    // away by one line is not taken out for the other (Syria national: a 71 m unit came back out
    // as a 179 m intercity train, and the kernel found it standing off the end of its siding).
    let m = model();
    let m1 = common::metro_m1();
    let mut short = common::metro_m1();
    short.id = "S1".into();
    short.name = "S1".into();
    short.train.length_m = 60.0;
    short.bands.retain(|b| b.headway_s == 300.0);
    for b in &mut short.bands {
        b.headway_s = 1200.0;
        b.from_s += 150.0;
    }
    let p = plan(m, &[m1, short], &PlanParams::default()).unwrap();
    snapshot::check("m1-with-short-line-by-train-kind", &p);
    let mut len: BTreeMap<usize, f64> = BTreeMap::new();
    for r in &p.runs {
        let was = *len.entry(r.vehicle).or_insert(r.run.train.length_m);
        assert_eq!(
            was, r.run.train.length_m,
            "train {} runs {} with another train's length",
            r.vehicle, r.name
        );
    }
    assert!(p.runs.iter().any(|r| r.run.train.length_m == 60.0));
}

#[test]
fn a_train_standing_at_the_end_of_its_day_does_not_count_as_running_on_the_line() {
    // Syria R3, visual retest: a train standing over a switch where its last trip ended, to the
    // end of the day, gave "in use 3901 %" for one train an hour.
    let m = model();
    let mut base = day().clone();
    let i = base
        .runs
        .iter()
        .position(|r| r.kind == RunKind::Service && r.depart_s() >= 8.0 * 3600.0)
        .unwrap();
    let (v, arrive) = (base.runs[i].vehicle, base.runs[i].arrive_s());
    // The train does not leave again: what came after is another train's.
    let spare = base.runs.iter().map(|r| r.vehicle).max().unwrap() + 1;
    for r in &mut base.runs {
        if r.vehicle == v && r.depart_s() > arrive {
            r.vehicle = spare;
        }
    }
    let mut stands = base.clone();
    // A section half way along the line.
    let own = &stands.runs[i].blocking;
    let mut b = own[own.len() / 2];
    b.start_s = arrive - 30.0;
    b.end_s = 48.0 * 3600.0;
    stands.runs[i].blocking.push(b);
    let cons = |p: &Plan| -> Vec<(u8, u32, f64)> {
        report(m, p, &ids(), PlanParams::default().min_buffer_s, 0.15, 0.85)
            .capacity
            .iter()
            .map(|c| (c.direction, c.hour, c.consumption))
            .collect()
    };
    let (a, z) = (cons(&base), cons(&stands));
    assert_eq!(a.len(), z.len());
    for (x, y) in a.iter().zip(&z) {
        // At most the 30 s before it arrives.
        assert!(y.2 - x.2 < 30.0 / 3600.0 + 1e-9, "{x:?} {y:?}");
    }
}
