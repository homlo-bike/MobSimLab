//! Snapshots of whole topologies, kept in `tests/snapshots/`. They pin down what the export gives
//! today, so a change that should not change it (moving code, renaming) shows up if it does.
//!
//! Each snapshot starts with a hash of the whole export (every field, geometry included, and the
//! generated plan, the signal plan and its issues that the JSON leaves out), then lists the
//! export without the section geometry, so a failure shows the first place that differs.
//!
//! When a change is meant to change the export, write the snapshots again with
//! `UPDATE_SNAPSHOTS=1 cargo test -p rail-design --test topology_snapshot` and check the
//! difference in the pull request.

use std::path::PathBuf;

use rail_design::topology::Topology;
use serde_json::{json, Value};

/// Purpose: compare a topology with its snapshot (or write the snapshot with
/// `UPDATE_SNAPSHOTS=1`).
/// Inputs: the snapshot's name (a file name without extension) and the topology.
pub fn check(name: &str, t: &Topology) {
    let text = render(t);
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
            "no snapshot {}: write it with UPDATE_SNAPSHOTS=1 cargo test -p rail-design",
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
        panic!("the topology differs from snapshot {name} only in blank lines at the end");
    };
    panic!(
        "the topology differs from snapshot {name} at line {}:\n  kept: {old}\n  now:  {new}\n\
         If the change is meant, write the snapshots again with UPDATE_SNAPSHOTS=1.",
        n + 1
    );
}

/// Purpose: the snapshot text of a topology.
pub fn render(t: &Topology) -> String {
    let mut full = json!({
        "export": serde_json::to_value(t).unwrap(),
        "generated": serde_json::to_value(&t.generated).unwrap(),
        "plan": serde_json::to_value(&t.plan).unwrap(),
        "signal_issues": serde_json::to_value(&t.signal_issues).unwrap(),
    });
    round(&mut full);
    let hash = fnv(full.to_string().as_bytes());
    // The geometry is in the hash; listing every point would make the files very long.
    if let Some(sections) = full["export"]["sections"].as_array_mut() {
        for s in sections {
            if let Some(o) = s.as_object_mut() {
                let points = o
                    .remove("geometry")
                    .and_then(|g| g.as_array().map(Vec::len));
                o.insert("geometry_points".into(), json!(points.unwrap_or(0)));
            }
        }
    }
    format!(
        "hash {hash:016x}\n{}\n",
        serde_json::to_string_pretty(&full).unwrap()
    )
}

/// Purpose: round every fractional number to 1/1000, so the hash does not depend on the last
/// bits of a float.
fn round(v: &mut Value) {
    match v {
        Value::Number(n) if n.is_f64() => {
            let x = (n.as_f64().unwrap() * 1000.0).round() / 1000.0;
            *v = json!(x);
        }
        Value::Array(a) => a.iter_mut().for_each(round),
        Value::Object(o) => o.values_mut().for_each(round),
        _ => {}
    }
}

/// Purpose: 64-bit FNV-1a hash.
fn fnv(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |h, &b| {
        (h ^ b as u64).wrapping_mul(0x0100_0000_01b3)
    })
}
