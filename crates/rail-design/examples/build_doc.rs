//! Times building and viewing a saved drawing with terrain under it (the editor rebuilds on each edit).
//! Usage: `cargo run --release --example build_doc -p rail-design -- drawing.json [passes]`.
use rail_design::{
    build_with_terrain,
    terrain::{missing_tiles, Terrain},
    view::{view_json, ViewCache},
    Network,
};
use std::collections::BTreeMap;
use std::time::Instant;

fn main() {
    let path = std::env::args().nth(1).expect("the drawing's file");
    let passes: usize = std::env::args()
        .nth(2)
        .map_or(4, |n| n.parse().expect("passes"));
    let text = std::fs::read_to_string(path).expect("readable file");
    let net: Network = serde_json::from_str(&text).expect("a railway drawing");
    let mut terrain = Terrain::new();
    let mut drawn = ViewCache::default();
    for pass in 0..passes {
        let t0 = Instant::now();
        let d = build_with_terrain(&net, None, &[], &[], &BTreeMap::new(), &terrain);
        let t1 = Instant::now();
        let v = view_json(&d, &mut drawn);
        let t2 = Instant::now();
        let miss = missing_tiles(&d, &terrain);
        println!(
            "pass {pass} build {:>7.1} ms  view {:>7.1} ms  json {:>6} kB  issues {}  missing tiles {}",
            (t1 - t0).as_secs_f64() * 1e3,
            (t2 - t1).as_secs_f64() * 1e3,
            v.len() / 1024,
            d.issues.len(),
            miss.len()
        );
        // Rolling ground, so every track gets a profile with gradients.
        for (x, y) in miss {
            let h: Vec<Option<f64>> = Terrain::tile_points(x, y)
                .iter()
                .map(|p| {
                    Some(
                        300.0
                            + 200.0 * (p[0] * 7.0).sin() * (p[1] * 5.0).cos()
                            + 20.0 * (p[0] * 300.0).sin(),
                    )
                })
                .collect();
            terrain.add_tile(x, y, &h).expect("a whole tile");
        }
    }
}
