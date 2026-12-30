//! Snapshots of whole topologies and whole designs, kept in `tests/snapshots/` (designs in
//! `tests/snapshots/design/`). They pin down what the export and the build give today, so a change
//! that should not change them (moving code, renaming) shows up if it does.
//!
//! Each topology snapshot starts with a hash of the whole export (every field, geometry included,
//! and the generated plan, the signal plan and its issues that the JSON leaves out), then lists the
//! export without the section geometry, so a failure shows the first place that differs.
//!
//! Each design snapshot starts with a hash of every part of the design (geometry included, numbers
//! rounded to 1/1000), then lists the findings in order, the switches, crossings, tracks and their
//! top speeds, so a failure shows the part that differs.
//!
//! Each view snapshot (in `tests/snapshots/view/`) starts with a hash of the whole view text the railway
//! editor gets (`rail_design::view::view_parts`, joined) and of the checks-only view
//! (`view_parts_checks`), then lists each map layer with its feature count and hash, and each
//! other member of the view with its hash. The text is hashed with every number rounded to six
//! decimals (a tenth of a metre in degrees, far finer elsewhere) and nothing else changed, so the
//! order of every member and feature counts, and the last bits of a float do not.
//!
//! When a change is meant to change the export or the build, write the snapshots again with
//! `UPDATE_SNAPSHOTS=1 cargo test -p rail-design --test topology_snapshot` and check the
//! difference in the pull request.
#![allow(dead_code)]

use std::path::PathBuf;

use rail_design::design::Design;
use rail_design::topology::Topology;
use rail_design::view::{view_parts, view_parts_checks, ViewCache, ViewParts};
use serde_json::{json, Value};

/// Purpose: compare a topology with its snapshot (or write the snapshot with
/// `UPDATE_SNAPSHOTS=1`).
/// Inputs: the snapshot's name (a file name without extension) and the topology.
pub fn check(name: &str, t: &Topology) {
    compare("topology", name, "", &render(t));
}

/// Purpose: compare a design with its snapshot in `tests/snapshots/design/` (or write the snapshot
/// with `UPDATE_SNAPSHOTS=1`).
/// Inputs: the snapshot's name (a file name without extension) and the design.
pub fn check_design(name: &str, dz: &Design) {
    compare("design", name, "design", &render_design(dz));
}

/// Purpose: compare the view of a design (the whole one and the checks-only one) with its snapshot in
/// `tests/snapshots/view/` (or write the snapshot with `UPDATE_SNAPSHOTS=1`).
/// Inputs: the snapshot's name (a file name without extension) and the design.
pub fn check_view(name: &str, dz: &Design) {
    compare("view", name, "view", &render_view(dz));
}

/// Purpose: the snapshot text of a design's view: the hashes of the whole and the checks-only view
/// text, then each layer of both with its feature count and hash, and each other member of the
/// view with its hash. Panics if the view drawn a second time from the first one's cache differs.
pub fn render_view(dz: &Design) -> String {
    let mut cache = ViewCache::default();
    let whole = view_parts(dz, &mut cache);
    let checks = view_parts_checks(dz, &mut ViewCache::default());
    let whole_text = whole.json();
    // A view drawn again with the cache the first one left (each track's text kept) is the same.
    assert_eq!(
        view_parts(dz, &mut cache).json(),
        whole_text,
        "the view drawn from the cache differs from the view drawn anew"
    );
    let mut out = format!(
        "hash {:016x}\nchecks {:016x}\n",
        view_hash(&whole_text),
        view_hash(&checks.json())
    );
    for (title, parts) in [("layers", &whole), ("checks layers", &checks)] {
        out += &layers(title, parts);
    }
    let v: Value = serde_json::from_str(&whole_text).unwrap();
    let members = v.as_object().unwrap();
    out += &format!("members {}\n", members.len() - 1);
    for (k, m) in members.iter().filter(|(k, _)| k.as_str() != "layers") {
        let n = m
            .as_array()
            .map_or(String::new(), |a| format!(" ({} items)", a.len()));
        out += &format!("  {k} {:016x}{n}\n", view_hash(&m.to_string()));
    }
    for k in ["counts", "bbox"] {
        let m = members.get(k).unwrap_or(&Value::Null);
        out += &format!("{k} {}\n", rounded_to(&m.to_string(), 6));
    }
    out
}

/// Purpose: the snapshot lines of a view's layers: each layer's name, feature count and hash.
fn layers(title: &str, parts: &ViewParts) -> String {
    let layers = parts.layers();
    let mut out = format!("{title} {}\n", layers.len());
    for (k, f) in &layers {
        let n = if f.is_empty() {
            0
        } else {
            f.split('\n').count()
        };
        out += &format!("  {k} {n} features {:016x}\n", view_hash(f));
    }
    out
}

/// Purpose: the hash of a piece of view text, with its numbers rounded to six decimals.
fn view_hash(text: &str) -> u64 {
    fnv(rounded_to(text, 6).as_bytes())
}

/// Purpose: compare a text with the snapshot `name` in `tests/snapshots/<dir>` (or write it with
/// `UPDATE_SNAPSHOTS=1`); `what` names the thing in the failure message.
fn compare(what: &str, name: &str, dir: &str, text: &str) {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/snapshots")
        .join(dir)
        .join(format!("{name}.txt"));
    if std::env::var_os("UPDATE_SNAPSHOTS").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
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
        panic!("the {what} differs from snapshot {name} only in blank lines at the end");
    };
    panic!(
        "the {what} differs from snapshot {name} at line {}:\n  kept: {old}\n  now:  {new}\n\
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

/// Purpose: the snapshot text of a design: a hash of each part (its debug form with every number
/// rounded to 1/1000), then the findings in order, the switches, the crossings and the tracks with
/// their length and top speed. The topology a full build keeps is left out: the topology
/// snapshots cover it.
pub fn render_design(dz: &Design) -> String {
    let parts: Vec<(&str, String)> = vec![
        ("mode", format!("{:?} {:?}", dz.mode, dz.train_length)),
        ("params", format!("{:?} {:?}", dz.params, dz.modes)),
        ("track_modes", format!("{:?}", dz.track_modes)),
        ("proj", format!("{:?}", dz.proj)),
        ("stations", format!("{:?}", dz.stations)),
        ("tracks", format!("{:?}", dz.tracks)),
        ("abandoned", format!("{:?}", dz.abandoned)),
        ("switches", format!("{:?}", dz.switches)),
        ("crossings", format!("{:?}", dz.crossings)),
        ("level_crossings", format!("{:?}", dz.level_crossings)),
        ("street_running", format!("{:?}", dz.street_running)),
        ("existing", format!("{:?}", dz.existing)),
        ("joins", format!("{:?}", dz.joins)),
        ("ends_met", format!("{:?}", dz.ends_met)),
        ("slips", format!("{:?}", dz.slips)),
        ("speed_caps", format!("{:?}", dz.speed_caps)),
        ("speeds", format!("{:?}", dz.speeds)),
        ("issues", format!("{:?}", dz.issues)),
        ("heights", format!("{:?}", dz.heights)),
        ("signals", format!("{:?}", dz.signals)),
        ("topology", format!("{:?}", dz.topology.is_some())),
        ("network", format!("{:?}", dz.network)),
        ("switch_choice", format!("{:?}", dz.switch_choice)),
    ];
    let mut out = String::new();
    let mut all = 0xcbf2_9ce4_8422_2325u64;
    let mut each = String::new();
    for (name, text) in &parts {
        let h = fnv(rounded(text).as_bytes());
        all = (all ^ h).wrapping_mul(0x0100_0000_01b3);
        each += &format!("  {name} {h:016x}\n");
    }
    out += &format!("hash {all:016x}\n{each}\n");
    out += &format!("issues {}\n", dz.issues.len());
    for i in &dz.issues {
        out += &format!(
            "  {:?} {} ref {} at {} | {}{}\n",
            i.severity,
            i.msg.key,
            i.ref_id.map_or("-".to_string(), |r| r.to_string()),
            i.at.map_or("-".to_string(), |p| format!("{:.1},{:.1}", p.x, p.y)),
            i.text,
            i.accepted
                .as_ref()
                .map_or(String::new(), |r| format!(" (accepted: {r})"))
        );
    }
    out += &format!("switches {}\n", dz.switches.len());
    for s in &dz.switches {
        out += &format!(
            "  {} {:?} {} on track {} at {:.1}-{:.1} fits {}\n",
            s.id, s.kind, s.label, s.track, s.s0, s.s1, s.fits
        );
    }
    out += &format!("crossings {}\n", dz.crossings.len());
    for c in &dz.crossings {
        out += &format!("  {} {:?} {:?}\n", c.id, c.kind, c.modes);
    }
    out += &format!("tracks {}\n", dz.tracks.len());
    for g in &dz.tracks {
        out += &format!(
            "  {} x{} {:.1} m top {} km/h\n",
            g.id,
            g.ntracks,
            g.length,
            dz.speeds
                .get(&g.id)
                .map_or("-".to_string(), |s| format!("{:.1}", s.vmax))
        );
    }
    out
}

/// Purpose: a debug text with every fractional number rounded to 1/1000 (and `-0.000` written
/// `0.000`), so a hash of it does not depend on the last bits of a float.
fn rounded(text: &str) -> String {
    rounded_to(text, 3)
}

/// Purpose: a text with every fractional number rounded to `places` decimals (and a negative zero
/// written without its sign), the rest of the text as it is.
fn rounded_to(text: &str, places: usize) -> String {
    let b = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        let starts = (c.is_ascii_digit()
            || (c == b'-' && b.get(i + 1).is_some_and(u8::is_ascii_digit)))
            && (i == 0
                || !(b[i - 1].is_ascii_alphanumeric() || b[i - 1] == b'_' || b[i - 1] == b'.'));
        if !starts {
            let ch = text[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }
        let mut j = i + usize::from(c == b'-');
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        let mut real = false;
        if j + 1 < b.len() && b[j] == b'.' && b[j + 1].is_ascii_digit() {
            real = true;
            j += 1;
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
        }
        if j < b.len() && (b[j] == b'e' || b[j] == b'E') {
            let mut k = j + 1;
            if k < b.len() && (b[k] == b'-' || b[k] == b'+') {
                k += 1;
            }
            if k < b.len() && b[k].is_ascii_digit() {
                real = true;
                j = k;
                while j < b.len() && b[j].is_ascii_digit() {
                    j += 1;
                }
            }
        }
        let token = &text[i..j];
        if real {
            let x: f64 = token.parse().unwrap();
            let scale = 10f64.powi(places as i32);
            let r = format!("{:.places$}", (x * scale).round() / scale);
            match r.strip_prefix('-') {
                Some(abs) if abs.bytes().all(|c| c == b'0' || c == b'.') => out += abs,
                _ => out += &r,
            }
        } else {
            out += token;
        }
        i = j;
    }
    out
}
