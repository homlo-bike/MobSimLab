//! What changed in OpenStreetMap under tracks taken over from it.
//!
//! A track taken over ([`crate::takeover`]) keeps the OSM ways it came from, and for each way a
//! mark of its shape and of its tags ([`way_marks`]), with the ways that touched it then
//! ([`neighbours`]). After the project's OSM import is refreshed, [`changes`] compares the new
//! import with them and lists, per track:
//!
//! - **deleted**: ways that are no longer in OSM;
//! - **geometry**: ways whose nodes or their positions changed;
//! - **tags**: ways whose railway tags changed (status, speed, gauge, power, name, bridge…), with
//!   the status, speed and gauge OSM gives now where they differ from those taken over;
//! - **split**: new ways that run along the track (a mapper split one of its ways);
//! - **neighbours**: new ways that join the track (a new branch, siding or connection).
//!
//! Nothing is changed: the planner decides what to do. Ways the project took over since count as
//! neither split nor neighbour.

use std::collections::{BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::existing::ExistingRail;

/// Purpose: a 32-bit FNV-1a hash, the same on every platform and build.
fn fnv(bytes: impl IntoIterator<Item = u8>) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    for b in bytes {
        h ^= u32::from(b);
        h = h.wrapping_mul(0x0100_0193);
    }
    h
}

/// Purpose: the marks of a way: `[shape, tags]`. The shape mark covers its node ids and their
/// positions to 1e-6 degree (about 0.1 m); the tags mark covers every railway tag the take-over
/// reads (kind, status, name, gauge, power, speed, service, levels, usage, tracks…).
pub fn way_marks(r: &ExistingRail) -> [u32; 2] {
    let mut shape: Vec<u8> = vec![];
    for (k, c) in r.coords.iter().enumerate() {
        shape.extend(r.nodes.get(k).copied().unwrap_or(0).to_le_bytes());
        shape.extend(((c[0] * 1e6).round() as i64).to_le_bytes());
        shape.extend(((c[1] * 1e6).round() as i64).to_le_bytes());
    }
    let mut tags = r.clone();
    tags.nodes.clear();
    tags.coords.clear();
    tags.way = 0;
    let text = serde_json::to_string(&tags).unwrap_or_default();
    [fnv(shape), fnv(text.into_bytes())]
}

/// Ways by the nodes they pass through.
pub struct NodeIndex(HashMap<i64, Vec<usize>>);

impl NodeIndex {
    /// Purpose: index the railways by their nodes.
    pub fn new(rails: &[ExistingRail]) -> Self {
        let mut at: HashMap<i64, Vec<usize>> = HashMap::new();
        for (i, r) in rails.iter().enumerate() {
            for n in &r.nodes {
                let v = at.entry(*n).or_default();
                if v.last() != Some(&i) {
                    v.push(i);
                }
            }
        }
        NodeIndex(at)
    }
}

/// Purpose: the ways that share a node with any of `ways`, other than those, sorted.
pub fn neighbours(rails: &[ExistingRail], index: &NodeIndex, ways: &[i64]) -> Vec<i64> {
    let own: HashSet<i64> = ways.iter().copied().collect();
    let mut out = BTreeSet::new();
    for r in rails.iter().filter(|r| own.contains(&r.way)) {
        for n in &r.nodes {
            for &j in index.0.get(n).map(Vec::as_slice).unwrap_or(&[]) {
                if !own.contains(&rails[j].way) {
                    out.insert(rails[j].way);
                }
            }
        }
    }
    out.into_iter().collect()
}

/// A taken-over track as the drawing keeps it (`osm_ways` and `osm_source`).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Taken {
    /// The track's id in the drawing.
    pub track: i64,
    /// Its OSM ways.
    pub ways: Vec<i64>,
    /// OSM nodes along it when taken over.
    #[serde(default)]
    pub nodes: Vec<i64>,
    /// OSM status when taken over.
    #[serde(default)]
    pub status: String,
    /// Speed limit from OSM when taken over, km/h.
    #[serde(default)]
    pub maxspeed_kmh: Option<f64>,
    /// Gauge from OSM when taken over, mm.
    #[serde(default)]
    pub gauge_mm: Option<f64>,
    /// Marks of each way when taken over, as [`way_marks`] gives them, in the order of `ways`;
    /// `[0, 0]` for a way known to be gone. Absent for a track taken over before marks were kept.
    #[serde(default)]
    pub marks: Option<Vec<[u32; 2]>>,
    /// Ways that touched it when taken over. Absent: not known.
    #[serde(default)]
    pub neighbours: Option<Vec<i64>>,
}

/// What OSM says now where it differs from what the track was taken over with.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Now {
    /// Status now.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    /// Speed limit now (`null`: none tagged any more).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub maxspeed_kmh: Option<Option<f64>>,
    /// Gauge now (`null`: none tagged any more), mm.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gauge_mm: Option<Option<f64>>,
}

/// The state of a track's ways in the new import, to keep once the planner has checked the
/// changes: the next comparison starts from it.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Seen {
    /// Marks of the track's ways now, `[0, 0]` for one gone.
    pub marks: Vec<[u32; 2]>,
    /// Ways that touch it now.
    pub neighbours: Vec<i64>,
}

/// What changed in OSM under one taken-over track.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Change {
    /// The track's id.
    pub track: i64,
    /// Its ways no longer in OSM.
    pub deleted: Vec<i64>,
    /// Its ways whose nodes or their positions changed.
    pub geometry: Vec<i64>,
    /// Its ways whose railway tags changed.
    pub tags: Vec<i64>,
    /// New ways along it (one of its ways split).
    pub split: Vec<i64>,
    /// New ways joining it.
    pub neighbours: Vec<i64>,
    /// Status, speed and gauge now, where they differ from those taken over.
    pub now: Now,
    /// The state to keep once the planner has checked the changes.
    pub seen: Seen,
}

impl Change {
    fn any(&self) -> bool {
        !(self.deleted.is_empty()
            && self.geometry.is_empty()
            && self.tags.is_empty()
            && self.split.is_empty()
            && self.neighbours.is_empty())
            || self.now != Now::default()
    }
}

/// Purpose: what changed in OSM under each taken-over track.
/// Inputs: the railways of the new import, the taken-over tracks, and every OSM way the drawing
/// has taken over (those are not reported as new). Output: one entry per track with a change, in
/// the order of `tracks`.
pub fn changes(rails: &[ExistingRail], tracks: &[Taken], taken: &BTreeSet<i64>) -> Vec<Change> {
    let by_way: HashMap<i64, &ExistingRail> = rails.iter().map(|r| (r.way, r)).collect();
    let index = NodeIndex::new(rails);
    let mut out = vec![];
    for t in tracks {
        let mut c = Change {
            track: t.track,
            ..Default::default()
        };
        let present: Vec<i64> = t
            .ways
            .iter()
            .copied()
            .filter(|w| by_way.contains_key(w))
            .collect();
        let mut nodes_now: HashSet<i64> = HashSet::new();
        for (k, w) in t.ways.iter().enumerate() {
            let was = t.marks.as_ref().and_then(|m| m.get(k).copied());
            match by_way.get(w) {
                None => {
                    if was != Some([0, 0]) {
                        c.deleted.push(*w);
                    }
                    c.seen.marks.push([0, 0]);
                }
                Some(r) => {
                    nodes_now.extend(r.nodes.iter().copied());
                    let m = way_marks(r);
                    if let Some(was) = was {
                        if was[0] != m[0] {
                            c.geometry.push(*w);
                        }
                        if was[1] != m[1] {
                            c.tags.push(*w);
                        }
                    }
                    c.seen.marks.push(m);
                }
            }
        }
        // Without marks (an older take-over): a node it ran through that its ways have no more.
        if t.marks.is_none() && !present.is_empty() {
            let lost = t.nodes.iter().any(|n| !nodes_now.contains(n));
            if lost {
                c.geometry = present.clone();
            }
        }
        // The status, speed and gauge OSM gives now, from the first way still there.
        if let Some(r) = present.first().and_then(|w| by_way.get(w)) {
            if !t.status.is_empty() && r.status != t.status {
                c.now.status = Some(r.status.clone());
            }
            if r.maxspeed_kmh != t.maxspeed_kmh {
                c.now.maxspeed_kmh = Some(r.maxspeed_kmh);
            }
            let gauge = r.gauge_mm.first().copied();
            if gauge != t.gauge_mm {
                c.now.gauge_mm = Some(gauge);
            }
        }
        // Ways that touch it now and did not then.
        let now = neighbours(rails, &index, &present);
        let before: Option<HashSet<i64>> =
            t.neighbours.as_ref().map(|v| v.iter().copied().collect());
        let along: HashSet<i64> = t
            .nodes
            .iter()
            .copied()
            .chain(nodes_now.iter().copied())
            .collect();
        let inner: HashSet<i64> = if t.nodes.len() > 2 {
            t.nodes[1..t.nodes.len() - 1].iter().copied().collect()
        } else {
            HashSet::new()
        };
        for w in &now {
            if taken.contains(w) || before.as_ref().is_some_and(|b| b.contains(w)) {
                continue;
            }
            let Some(r) = by_way.get(w) else { continue };
            let shared = r.nodes.iter().filter(|n| along.contains(n)).count();
            if shared >= 2 {
                c.split.push(*w);
            } else if before.is_some() || r.nodes.iter().any(|n| inner.contains(n)) {
                // Without the neighbours of the take-over, only a way joining it between its ends
                // is surely new: the line was cut wherever a way met it.
                c.neighbours.push(*w);
            }
        }
        c.seen.neighbours = now;
        if c.any() {
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn way(id: i64, nodes: &[i64]) -> ExistingRail {
        ExistingRail {
            way: id,
            kind: "rail".into(),
            status: "active".into(),
            nodes: nodes.to_vec(),
            coords: nodes
                .iter()
                .map(|&n| [36.0 + n as f64 * 1e-3, 33.0])
                .collect(),
            ..Default::default()
        }
    }

    /// A track taken over from `ways` of `rails`, with its marks and neighbours then.
    fn taken(rails: &[ExistingRail], ways: &[i64]) -> Taken {
        let idx = NodeIndex::new(rails);
        Taken {
            track: 7,
            ways: ways.to_vec(),
            nodes: rails
                .iter()
                .filter(|r| ways.contains(&r.way))
                .flat_map(|r| r.nodes.clone())
                .collect(),
            status: "active".into(),
            marks: Some(
                ways.iter()
                    .map(|w| way_marks(rails.iter().find(|r| r.way == *w).unwrap()))
                    .collect(),
            ),
            neighbours: Some(neighbours(rails, &idx, ways)),
            ..Default::default()
        }
    }

    #[test]
    fn nothing_changed_lists_nothing() {
        let rails = vec![way(1, &[1, 2, 3]), way(2, &[3, 4]), way(9, &[3, 50])];
        let t = taken(&rails, &[1, 2]);
        assert_eq!(t.neighbours, Some(vec![9]));
        assert!(changes(&rails, &[t], &BTreeSet::from([1, 2])).is_empty());
    }

    #[test]
    fn finds_deleted_moved_retagged_and_new_ways() {
        let before = vec![way(1, &[1, 2, 3]), way(2, &[3, 4, 5])];
        let t = taken(&before, &[1, 2]);
        let mut moved = way(1, &[1, 2, 3]);
        moved.coords[1][1] += 1e-4;
        let mut retagged = way(2, &[3, 4]);
        retagged.status = "disused".into();
        retagged.maxspeed_kmh = Some(80.0);
        let after = vec![
            moved,
            retagged,
            // A mapper split way 2: its end is a way of its own now.
            way(20, &[4, 5]),
            // A new siding off the middle of way 1.
            way(30, &[2, 31]),
            // Taken over since: not new.
            way(40, &[3, 41]),
        ];
        let c = changes(&after, &[t], &BTreeSet::from([1, 2, 40]));
        assert_eq!(c.len(), 1);
        let c = &c[0];
        assert_eq!(c.track, 7);
        assert!(c.deleted.is_empty());
        assert_eq!(c.geometry, vec![1, 2]);
        assert_eq!(c.tags, vec![2]);
        assert_eq!(c.split, vec![20]);
        assert_eq!(c.neighbours, vec![30]);
        // Way 1 is the first one still there: its status and speed stand for the track.
        assert_eq!(c.now, Now::default());
        assert_eq!(c.seen.neighbours, vec![20, 30, 40]);
    }

    #[test]
    fn deleted_way_and_new_status_from_the_first_way_left() {
        let before = vec![way(1, &[1, 2]), way(2, &[2, 3])];
        let t = taken(&before, &[1, 2]);
        let mut left = way(2, &[2, 3]);
        left.status = "abandoned".into();
        let c = changes(&[left], &[t], &BTreeSet::new());
        assert_eq!(c[0].deleted, vec![1]);
        assert_eq!(c[0].now.status.as_deref(), Some("abandoned"));
        assert_eq!(c[0].seen.marks[0], [0, 0]);
    }

    #[test]
    fn checked_state_lists_nothing_again() {
        let before = vec![way(1, &[1, 2]), way(2, &[2, 3])];
        let mut t = taken(&before, &[1, 2]);
        let after = vec![way(2, &[2, 3]), way(5, &[2, 9])];
        let c = changes(&after, std::slice::from_ref(&t), &BTreeSet::new());
        assert_eq!(
            (c[0].deleted.clone(), c[0].neighbours.clone()),
            (vec![1], vec![5])
        );
        t.marks = Some(c[0].seen.marks.clone());
        t.neighbours = Some(c[0].seen.neighbours.clone());
        assert!(changes(&after, &[t], &BTreeSet::new()).is_empty());
    }

    #[test]
    fn older_take_over_without_marks() {
        let before = vec![way(1, &[1, 2, 3, 4])];
        let mut t = taken(&before, &[1]);
        t.marks = None;
        t.neighbours = None;
        // A node gone from the way, a way joining at its end (it was cut there) and one between.
        let after = vec![way(1, &[1, 2, 4]), way(8, &[4, 80]), way(9, &[2, 90])];
        let c = changes(&after, &[t], &BTreeSet::new());
        assert_eq!(c[0].geometry, vec![1]);
        assert_eq!(c[0].neighbours, vec![9]);
    }
}
