//! Snapshots of whole planned days, kept in `tests/snapshots/`. They pin down what the planner
//! makes today, so a change that should not change the timetable (moving code, renaming) shows
//! up if it does.
//!
//! Each snapshot starts with a hash of the whole plan (every run, route, blocking interval, call
//! time, issue and stabling, times rounded to 1 ms), then lists every run with its calls, the
//! issues and the stabling, so a failure shows the first run that differs.
//!
//! When a change is meant to change the timetable, write the snapshots again with
//! `UPDATE_SNAPSHOTS=1 cargo test -p rail-plan` and check the difference in the pull request.
#![allow(dead_code)]

use std::path::PathBuf;

use rail_plan::Plan;

/// Purpose: compare a planned day with its snapshot (or write the snapshot with
/// `UPDATE_SNAPSHOTS=1`).
/// Inputs: the snapshot's name (a file name without extension) and the plan.
pub fn check(name: &str, plan: &Plan) {
    let text = render(plan);
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/snapshots")
        .join(format!("{name}.txt"));
    if std::env::var_os("UPDATE_SNAPSHOTS").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &text).unwrap();
        return;
    }
    let kept = std::fs::read_to_string(&path).unwrap_or_else(|_| {
        panic!(
            "no snapshot {}: write it with UPDATE_SNAPSHOTS=1 cargo test -p rail-plan",
            path.display()
        )
    });
    // A checkout with Windows line endings keeps the same snapshot.
    let kept = kept.replace("\r\n", "\n");
    if kept == text {
        return;
    }
    let rows = kept.lines().count().max(text.lines().count());
    let Some((n, (old, new))) = kept
        .lines()
        .chain(std::iter::repeat(""))
        .zip(text.lines().chain(std::iter::repeat("")))
        .take(rows)
        .enumerate()
        .find(|(_, (a, b))| a != b)
    else {
        panic!("the plan differs from snapshot {name} only in blank lines at the end");
    };
    panic!(
        "the plan differs from snapshot {name} at line {}:\n  kept: {old}\n  now:  {new}\n\
         If the change is meant, write the snapshots again with UPDATE_SNAPSHOTS=1.",
        n + 1
    );
}

/// Purpose: the snapshot text of a plan.
pub fn render(plan: &Plan) -> String {
    let mut out = String::new();
    let mut full = serde_json::to_value(plan).unwrap();
    round(&mut full);
    out += &format!(
        "hash {:016x}\nvehicles {}\nruns {}\n\n",
        fnv(full.to_string().as_bytes()),
        plan.vehicles,
        plan.runs.len()
    );
    for r in &plan.runs {
        out += &format!(
            "{} {:?} dir {} train {} slot {} blocks {}\n",
            r.name,
            r.kind,
            r.direction,
            r.vehicle,
            clock(Some(r.planned_depart_s)),
            r.blocking.len()
        );
        let calls: Vec<String> = r
            .calls
            .iter()
            .map(|c| {
                format!(
                    "{}{} {}-{}",
                    c.id,
                    if c.stop { "" } else { " (pass)" },
                    clock(c.arrive_s),
                    clock(c.depart_s)
                )
            })
            .collect();
        out += &format!("  {}\n", calls.join(", "));
    }
    out += "\nissues\n";
    for i in &plan.issues {
        let mut v = serde_json::to_value(i).unwrap();
        round(&mut v);
        out += &format!("  {v}\n");
    }
    for (title, st) in [
        ("stabling at the start", &plan.stabling_start),
        ("stabling at the end", &plan.stabling_end),
    ] {
        out += &format!("\n{title}\n");
        for (track, trains) in st {
            out += &format!("  {track}: {trains:?}\n");
        }
    }
    out
}

/// Purpose: a time of day as h:mm:ss.s, or "" for none.
fn clock(s: Option<f64>) -> String {
    let Some(s) = s else {
        return String::new();
    };
    let t = (s * 10.0).round() as i64;
    let (sign, t) = if t < 0 { ("-", -t) } else { ("", t) };
    format!(
        "{sign}{}:{:02}:{:02}.{}",
        t / 36_000,
        t / 600 % 60,
        t / 10 % 60,
        t % 10
    )
}

/// Purpose: round every fractional number to 1/1000, so the hash does not depend on the last
/// bits of a float.
fn round(v: &mut serde_json::Value) {
    match v {
        serde_json::Value::Number(n) if n.is_f64() => {
            let x = (n.as_f64().unwrap() * 1000.0).round() / 1000.0;
            *v = serde_json::json!(x);
        }
        serde_json::Value::Array(a) => a.iter_mut().for_each(round),
        serde_json::Value::Object(o) => o.values_mut().for_each(round),
        _ => {}
    }
}

/// Purpose: 64-bit FNV-1a hash.
fn fnv(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |h, &b| {
        (h ^ b as u64).wrapping_mul(0x0100_0000_01b3)
    })
}
