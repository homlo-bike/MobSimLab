//! Times the map view of a saved drawing after one edit, as the railway editor redraws it: the view
//! in parts, and what the editor is sent of it (only what changed since the build before).
//! Usage: `cargo run --release --example view_edit -p rail-design -- drawing.json [out-dir]`.
use rail_design::{
    build,
    view::{view_parts, SendLayers, ViewCache, ViewSent},
    Network,
};
use std::time::Instant;

fn main() {
    let path = std::env::args().nth(1).expect("the drawing's file");
    let out = std::env::args().nth(2);
    let text = std::fs::read_to_string(path).expect("readable file");
    let mut net: Network = serde_json::from_str(&text).expect("a railway drawing");
    let mut cache = ViewCache::default();
    let mut sent = ViewSent::default();
    for pass in 0..3 {
        mark(pass);
        if pass == 2 {
            // Move a corner of a track by 5 m.
            let t = net
                .tracks
                .iter_mut()
                .filter(|t| t.points.len() > 1)
                .nth(10)
                .expect("a track with corners");
            t.points[1].x += 5.0;
        }
        let t0 = Instant::now();
        let d = build(&net, None);
        let t1 = Instant::now();
        let v = view_parts(&d, &mut cache);
        let t2 = Instant::now();
        let patch = sent.build(&v, SendLayers::All);
        let t3 = Instant::now();
        let whole = v.json().len();
        println!(
            "pass {pass} build {:>7.1} ms  view {:>7.1} ms  sent {:>6.1} ms  whole {:>6} kB  sent {:>6} kB",
            (t1 - t0).as_secs_f64() * 1e3,
            (t2 - t1).as_secs_f64() * 1e3,
            (t3 - t2).as_secs_f64() * 1e3,
            whole / 1024,
            patch.iter().map(String::len).sum::<usize>() / 1024,
        );
        if let Some(dir) = &out {
            std::fs::write(
                format!("{dir}/sent{pass}.json"),
                serde_json::to_string(&patch).expect("text"),
            )
            .expect("written");
            let mut parts = vec![v.head(), v.tail()];
            for (k, f) in v.layers() {
                parts.push(k);
                parts.push(f);
            }
            std::fs::write(
                format!("{dir}/pass{pass}.json"),
                serde_json::to_string(&parts).expect("text"),
            )
            .expect("written");
        }
    }
}

/// A place for a profiler to cut the passes apart (`valgrind --dump-before=*mark*`).
#[inline(never)]
fn mark(pass: usize) {
    std::hint::black_box(pass);
}
