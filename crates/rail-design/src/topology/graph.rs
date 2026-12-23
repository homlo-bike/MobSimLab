//! The track graph: the sections a built design is cut into, the nodes where their ends meet
//! and the movements between them.

use super::{length, outward, passes_through, rd, End, Link, Node, Source, JOIN_M};
use crate::design::Design;
use crate::geom::{nearest, slice, with_headings, Sample, P2};
use crate::params::RailMode;
use std::collections::BTreeMap;

pub(super) struct Seg {
    pub(super) id: String,
    pub(super) source: Source,
    pub(super) pts: Vec<Sample>,
    /// Length along `pts`, m (asked for with every signal placed; measured once).
    pub(super) len: f64,
    pub(super) ends: [String; 2],
    pub(super) mode: RailMode,
    /// Track whose properties apply (switch legs: the parent track).
    pub(super) track: Option<u32>,
    /// Chainage on that track's centre line where the segment starts and ends.
    pub(super) span: Option<[f64; 2]>,
}

pub(super) type NodeAt = (String, P2, Vec<(usize, usize)>);

/// Purpose: the sections of a built design: station tracks, alignment lines cut at the switch
/// points on them, and switch legs.
pub(super) fn segments(dz: &Design) -> Vec<Seg> {
    let net = &dz.network;
    let mut segs: Vec<Seg> = Vec::new();

    // Station tracks.
    for (st, doc) in dz.stations.iter().zip(&net.stations) {
        let mode = dz.station_mode(doc);
        for i in 0..st.tracks.len() {
            let pts = with_headings(&st.track_points(i));
            segs.push(Seg {
                id: format!("s{}.{i}", st.id),
                source: Source {
                    kind: "station",
                    id: st.id,
                    index: i,
                    chainage_m: None,
                },
                len: length(&pts),
                pts,
                ends: [format!("s{}.{i}.a", st.id), format!("s{}.{i}.b", st.id)],
                mode,
                track: None,
                span: None,
            });
        }
    }
    // Alignment lines, cut at the switch points on them.
    for g in &dz.tracks {
        let mode = dz.track_mode(g.id);
        for (li, line) in g.lines.iter().enumerate() {
            let mut cuts: Vec<(f64, String)> = vec![
                (0.0, format!("t{}.{li}.a", g.id)),
                (g.length, format!("t{}.{li}.b", g.id)),
            ];
            for sw in dz.switches.iter().filter(|s| s.track == g.id) {
                for (k, toe) in sw.toes.iter().enumerate() {
                    if let Some(n) = nearest(line, *toe).filter(|n| n.d < JOIN_M) {
                        cuts.push((n.s, format!("w{}.{k}", sw.id)));
                    }
                }
                // A merge's legs leave the lines where they start to bend.
                if sw.kind == crate::model::SwitchKind::Merge {
                    for (k, path) in sw.paths.iter().enumerate() {
                        let Some(q) = path.first() else { continue };
                        if let Some(n) = nearest(line, q.p).filter(|n| n.d < JOIN_M) {
                            cuts.push((n.s, format!("w{}.m{k}", sw.id)));
                        }
                    }
                }
            }
            cuts.sort_by(|a, b| a.0.total_cmp(&b.0));
            cuts.dedup_by(|b, a| (b.0 - a.0).abs() < 0.05);
            for (k, w) in cuts.windows(2).enumerate() {
                // The right line is not built along a single-track stretch (B091), and neither
                // line over a merge.
                let inside = |d: &[f64; 2]| w[0].0 >= d[0] - 0.5 && w[1].0 <= d[1] + 0.5;
                if (li == 1 && g.dropped.iter().any(inside)) || g.merged.iter().any(inside) {
                    continue;
                }
                let pts = slice(line, w[0].0, w[1].0);
                if pts.len() < 2 {
                    continue;
                }
                segs.push(Seg {
                    id: format!("t{}.{li}.{k}", g.id),
                    source: Source {
                        kind: "track",
                        id: g.id,
                        index: li,
                        chainage_m: Some([rd(w[0].0), rd(w[1].0)]),
                    },
                    len: length(&pts),
                    pts,
                    ends: [w[0].1.clone(), w[1].1.clone()],
                    mode,
                    track: Some(g.id),
                    span: Some([w[0].0, w[1].0]),
                });
            }
        }
    }
    // Switch legs.
    for sw in &dz.switches {
        let mode = dz.track_mode(sw.track);
        for (k, path) in sw.paths.iter().enumerate() {
            segs.push(Seg {
                id: format!("w{}.{k}", sw.id),
                source: Source {
                    kind: "switch",
                    id: sw.id,
                    index: k,
                    chainage_m: None,
                },
                len: length(path),
                pts: path.clone(),
                // A merge's legs end at its one switch point, which names the node there.
                ends: [
                    format!("w{}.p{k}.a", sw.id),
                    if sw.kind == crate::model::SwitchKind::Merge {
                        format!("w{}.0", sw.id)
                    } else {
                        format!("w{}.p{k}.b", sw.id)
                    },
                ],
                mode,
                track: Some(sw.track),
                span: None,
            });
        }
    }
    segs
}

/// Purpose: the nodes where section ends meet, and the node of each section end.
pub(super) fn nodes(segs: &[Seg]) -> (Vec<NodeAt>, BTreeMap<(usize, usize), String>) {
    // Nodes: section ends that meet. Switch points name their node first.
    let mut ends: Vec<(usize, usize, P2, &String)> = Vec::new();
    for (i, s) in segs.iter().enumerate() {
        ends.push((i, 0, s.pts[0].p, &s.ends[0]));
        ends.push((i, 1, s.pts[s.pts.len() - 1].p, &s.ends[1]));
    }
    let rank = |l: &str| match l.as_bytes()[0] {
        b'w' if !l.contains(".p") => 0,
        b's' => 1,
        b't' => 2,
        _ => 3,
    };
    ends.sort_by(|a, b| rank(a.3).cmp(&rank(b.3)).then(a.3.cmp(b.3)));
    // (id, position, section ends: (segment, 0 start / 1 end))
    let mut nodes: Vec<NodeAt> = Vec::new();
    for (i, e, p, label) in ends {
        match nodes.iter_mut().find(|n| n.1.dist(p) < JOIN_M) {
            Some(n) => n.2.push((i, e)),
            None => nodes.push((label.clone(), p, vec![(i, e)])),
        }
    }
    let mut node_of: BTreeMap<(usize, usize), String> = BTreeMap::new();
    for n in &nodes {
        for k in &n.2 {
            node_of.insert(*k, n.0.clone());
        }
    }
    (nodes, node_of)
}

/// Purpose: the movements through the nodes, and for each section the sections it passes into.
pub(super) fn links(segs: &[Seg], nodes: &[NodeAt]) -> (Vec<Link>, BTreeMap<usize, Vec<usize>>) {
    // Movements: two ends at a node pass into each other when they leave it in roughly opposite
    // directions (so a train cannot run from one leg of a switch into the other).
    let end_name = |e: usize| if e == 0 { "from" } else { "to" };
    let mut links = Vec::new();
    let mut adj: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for n in nodes {
        for x in 0..n.2.len() {
            for y in x + 1..n.2.len() {
                let (a, b) = (n.2[x], n.2[y]);
                let (da, db) = (
                    outward(&segs[a.0].pts, a.1 == 0),
                    outward(&segs[b.0].pts, b.1 == 0),
                );
                if passes_through(da, db) {
                    links.push(Link {
                        node: n.0.clone(),
                        a: End {
                            section: segs[a.0].id.clone(),
                            end: end_name(a.1),
                        },
                        b: End {
                            section: segs[b.0].id.clone(),
                            end: end_name(b.1),
                        },
                    });
                    adj.entry(a.0).or_default().push(b.0);
                    adj.entry(b.0).or_default().push(a.0);
                }
            }
        }
    }
    (links, adj)
}

/// Purpose: the nodes in export form.
pub(super) fn node_out(nodes: &[NodeAt]) -> Vec<Node> {
    nodes
        .iter()
        .map(|n| Node {
            id: n.0.clone(),
            kind: match n.2.len() {
                1 => "end",
                2 => "join",
                _ => "switch",
            },
            switch: n
                .0
                .strip_prefix('w')
                .and_then(|r| r.split('.').next())
                .and_then(|v| v.parse().ok())
                .filter(|_| n.2.len() > 2),
            x: rd(n.1.x),
            y: rd(n.1.y),
        })
        .collect()
}

/// Purpose: the joins a train runs straight through: for a section end at a node with exactly
/// two ends, the other end.
pub(super) fn straight_through(
    nodes: &[NodeAt],
    adj: &BTreeMap<usize, Vec<usize>>,
) -> BTreeMap<(usize, usize), (usize, usize)> {
    // Joins a train runs straight through: the other end at a node with exactly two ends.
    let mut next_at: BTreeMap<(usize, usize), (usize, usize)> = BTreeMap::new();
    for n in nodes.iter().filter(|n| n.2.len() == 2) {
        let (a, b) = (n.2[0], n.2[1]);
        if adj.get(&a.0).is_some_and(|v| v.contains(&b.0)) {
            next_at.insert(a, b);
            next_at.insert(b, a);
        }
    }
    next_at
}
