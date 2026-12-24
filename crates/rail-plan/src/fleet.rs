//! Mixed fleets: lines whose trains are of several types ([`crate::LineSpec::fleet`]). The trips
//! are timed on the slowest type; once the day is planned, each train is given one type for the
//! whole day and runs with that type's figures.

use std::collections::BTreeMap;

use crate::{LineSpec, Plan};

/// Purpose: give each train of a mixed fleet its type. The trains of lines with the same fleet
/// (they share trains) are taken in the order of their first departure. Each type with a number
/// of trains gets that many (in the fleet's order, as long as trains are left); the main type gets
/// the rest. The types are spread through the day: each train goes to the type furthest behind
/// its part of the trains so far. Every run of a train then carries its type's figures.
/// Inputs: the plan's lines and the plan. Output: per train of a mixed fleet, the index of its
/// first run's line and of its type in that line's fleet.
pub fn give_types(lines: &[LineSpec], p: &mut Plan) -> BTreeMap<usize, (usize, usize)> {
    // Each train's first departure and line.
    let mut first: BTreeMap<usize, (f64, usize)> = BTreeMap::new();
    for r in &p.runs {
        let e = first.entry(r.vehicle).or_insert((f64::INFINITY, r.line));
        if r.depart_s() < e.0 {
            *e = (r.depart_s(), r.line);
        }
    }
    // Trains by fleet (each names its service line): the first plan line with it stands for it.
    let mut groups: BTreeMap<usize, Vec<(f64, usize, usize)>> = BTreeMap::new();
    for (&v, &(dep, line)) in &first {
        let Some(l) = lines.get(line) else { continue };
        if l.fleet.len() < 2 {
            continue;
        }
        let key = lines
            .iter()
            .position(|x| x.fleet == l.fleet)
            .unwrap_or(line);
        groups.entry(key).or_default().push((dep, v, line));
    }
    let mut out = BTreeMap::new();
    for (key, mut trains) in groups {
        trains.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        let fleet = &lines[key].fleet;
        let n = trains.len();
        let mut left = n;
        let mut want: Vec<usize> = fleet
            .iter()
            .map(|f| match f.trains {
                Some(k) => {
                    let k = (k as usize).min(left);
                    left -= k;
                    k
                }
                None => 0,
            })
            .collect();
        // The main type (or the first type, when none is marked main) runs the rest.
        let main = fleet.iter().position(|f| f.trains.is_none()).unwrap_or(0);
        want[main] += left;
        let mut given = vec![0usize; fleet.len()];
        for (k, &(_, v, line)) in trains.iter().enumerate() {
            let behind = |i: usize| want[i] as f64 * (k + 1) as f64 / n as f64 - given[i] as f64;
            let t = (0..fleet.len())
                .filter(|&i| given[i] < want[i])
                .max_by(|&a, &b| behind(a).total_cmp(&behind(b)).then(b.cmp(&a)))
                .unwrap_or(main);
            given[t] += 1;
            out.insert(v, (line, t));
        }
    }
    for r in &mut p.runs {
        if let Some(&(line, t)) = out.get(&r.vehicle) {
            if let Some(f) = lines.get(line).and_then(|l| l.fleet.get(t)) {
                r.run.train = f.train.clone();
            }
        }
    }
    out
}
