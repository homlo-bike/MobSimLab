//! All checks of one depot: swept path of every lane, the driving network from the gates, and capacity
//! against the fleet with a slot per vehicle. Dynamic sizing is separate ([`crate::sizing`]): it lays out
//! the whole outline several times.

use crate::capacity::{assign, Capacity};
use crate::check::{back_in, back_out, drive_in, drive_out, near, AisleGeo, Around, Fail, LaneGeo};
use crate::geom::{centroid, clean_ring, dist_point_segment, V2};
use crate::layout::{design_vehicle, parked, Issue};
use crate::model::{heading_rad, DeadEnd, DepotInput, Layout, LonLat, Proj, ZoneKind};
use crate::network::{build, NetInput, NetLane, Network, Reach};
use crate::sweep::Path;
use crate::vehicle::{body, Body, VehicleSpec};
use engine_msg::{msg, Msg};
use serde::Serialize;

/// The swept-path result of one lane.
#[derive(Debug, Clone, Serialize)]
pub struct LaneCheck {
    /// Lane id.
    pub lane: String,
    /// The vehicle the check drove (the zone's sizing vehicle).
    pub vehicle: String,
    /// Driving in works.
    pub entry_ok: bool,
    /// Driving out works.
    pub exit_ok: bool,
    /// Why not, when one fails, in English.
    pub message: Option<String>,
    /// The same as a key and values, for the app to show in the user's language.
    pub message_msg: Option<Msg>,
}

/// Everything the depot tool shows about a depot.
#[derive(Debug, Clone, Serialize)]
pub struct Report {
    /// Swept path per lane.
    pub lanes: Vec<LaneCheck>,
    /// Driving network for the road simulation.
    pub network: Network,
    /// Reach of each lane from the gates.
    pub reach: Vec<Reach>,
    /// Slots against the fleet, with a slot per vehicle.
    pub capacity: Capacity,
    /// All problems, worst first.
    pub issues: Vec<Issue>,
}

/// A depot's layout in local metres, with each lane's vehicle and aisles resolved.
pub struct Prepared {
    /// Projection.
    pub proj: Proj,
    /// Outline.
    pub boundary: Vec<V2>,
    /// Lanes.
    pub lanes: Vec<LaneGeo>,
    /// Aisles.
    pub aisles: Vec<AisleGeo>,
    /// Per lane: aisle index in and out (a dead-end lane's open aisle for both).
    pub lane_aisles: Vec<(Option<usize>, Option<usize>)>,
    /// Per lane: closed at one end (#292).
    pub lane_dead: Vec<Option<DeadEnd>>,
    /// Per lane: the vehicle checked and its body.
    pub lane_vehicle: Vec<(VehicleSpec, Body)>,
}

/// Purpose: the layout in local metres. Lanes without a saved aisle take the nearest aisle at each end;
/// a dead-end lane only at its open end.
pub fn prepare(input: &DepotInput, layout: &Layout) -> Prepared {
    let proj = Proj::around(&input.boundary);
    let boundary = clean_ring(
        &input
            .boundary
            .iter()
            .map(|p| proj.xy(*p))
            .collect::<Vec<_>>(),
    );
    let aisles: Vec<AisleGeo> = layout
        .aisles
        .iter()
        .map(|a| AisleGeo {
            a: proj.xy(a.coords[0]),
            b: proj.xy(*a.coords.last().unwrap_or(&a.coords[0])),
            width: a.width_m,
            two_way: a.two_way,
        })
        .collect();
    let mut lanes = Vec::new();
    let mut lane_aisles = Vec::new();
    let mut lane_vehicle = Vec::new();
    let mut lane_dead = Vec::new();
    for l in &layout.lanes {
        let zone = input.zones.iter().find(|z| z.id == l.zone);
        let v = design_vehicle(zone, &input.vehicles, &input.fleet);
        let b = body(&v, input.rules.turning_circle_m);
        let entry = proj.xy(l.entry);
        let exit = proj.xy(l.exit);
        let parked_rects = l
            .slots
            .iter()
            .map(|s| {
                let d = V2::dir(heading_rad(s.heading_deg));
                let vl = v.length_m.min(s.length_m);
                let vw = v.width_m.min(s.width_m);
                parked(proj.xy(s.center), d, s.length_m, vl, vw)
            })
            .collect();
        let find = |id: &Option<String>, at: V2| -> Option<usize> {
            if let Some(i) = id
                .as_ref()
                .and_then(|id| layout.aisles.iter().position(|a| &a.id == id))
            {
                return Some(i);
            }
            aisles
                .iter()
                .enumerate()
                .map(|(i, a)| (i, dist_point_segment(at, a.a, a.b), a.width))
                .filter(|(_, d, w)| *d <= w / 2.0 + l.width_m + 1.0)
                .min_by(|x, y| x.1.total_cmp(&y.1))
                .map(|(i, ..)| i)
        };
        lane_aisles.push(match l.dead_end {
            None => (find(&l.aisle_in, entry), find(&l.aisle_out, exit)),
            Some(DeadEnd::BackIn) => {
                let a = find(&l.aisle_out, exit);
                (a, a)
            }
            Some(DeadEnd::BackOut) => {
                let a = find(&l.aisle_in, entry);
                (a, a)
            }
        });
        lane_dead.push(l.dead_end);
        lanes.push(LaneGeo {
            entry,
            exit,
            width: l.width_m,
            parked: parked_rects,
        });
        lane_vehicle.push((v, b));
    }
    Prepared {
        proj,
        boundary,
        lanes,
        aisles,
        lane_aisles,
        lane_dead,
        lane_vehicle,
    }
}

/// Purpose: why a lane cannot be driven into (`into`) or out of; `reverse` for a move that backs.
fn why(f: Fail, into: bool, reverse: bool) -> Msg {
    match (f, into) {
        (Fail::NoRoom, true) if reverse => msg!("depot.lane.no_room_back_in"),
        (Fail::NoRoom, false) if reverse => msg!("depot.lane.no_room_back_out"),
        (Fail::Obstacle, true) if reverse => msg!("depot.lane.obstacle_back_in"),
        (Fail::Obstacle, false) if reverse => msg!("depot.lane.obstacle_back_out"),
        (Fail::Outside, true) if reverse => msg!("depot.lane.outside_back_in"),
        (Fail::Outside, false) if reverse => msg!("depot.lane.outside_back_out"),
        (Fail::NoAisle, true) => msg!("depot.lane.no_aisle_entry"),
        (Fail::NoAisle, false) => msg!("depot.lane.no_aisle_exit"),
        (Fail::TooSharp, _) => msg!("depot.lane.too_sharp"),
        (Fail::NoRoom, true) => msg!("depot.lane.no_room_in"),
        (Fail::NoRoom, false) => msg!("depot.lane.no_room_out"),
        (Fail::Obstacle, true) => msg!("depot.lane.obstacle_in"),
        (Fail::Obstacle, false) => msg!("depot.lane.obstacle_out"),
        (Fail::Outside, true) => msg!("depot.lane.outside_in"),
        (Fail::Outside, false) => msg!("depot.lane.outside_out"),
    }
}

/// Purpose: the swept-path manoeuvres of one lane: (in, out). A dead-end lane's reverse move is swept
/// as the forward drive through the same poses ([`back_in`], [`back_out`]).
pub fn manoeuvres(
    p: &Prepared,
    i: usize,
    clearance: f64,
) -> (Result<Path, Fail>, Result<Path, Fail>) {
    let around = Around {
        obstacles: near(&p.lanes, i, 60.0),
        boundary: Some(&p.boundary),
        clearance,
    };
    let b = &p.lane_vehicle[i].1;
    let (ain, aout) = p.lane_aisles[i];
    let (lane, dead) = (&p.lanes[i], p.lane_dead[i]);
    let rin = match ain {
        Some(a) if dead == Some(DeadEnd::BackIn) => back_in(b, lane, &p.aisles[a], &around),
        Some(a) => drive_in(b, lane, &p.aisles[a], &around),
        None => Err(Fail::NoAisle),
    };
    let rout = match aout {
        Some(a) if dead == Some(DeadEnd::BackOut) => back_out(b, lane, &p.aisles[a], &around),
        Some(a) => drive_out(b, lane, &p.aisles[a], &around),
        None => Err(Fail::NoAisle),
    };
    (rin, rout)
}

/// Purpose: the driving network of a layout from the gates, and which lanes it reaches.
pub fn drives(input: &DepotInput, layout: &Layout, p: &Prepared) -> (Network, Vec<Reach>) {
    let clearance = input.rules.swept_clearance_m;
    let widest = input
        .vehicles
        .iter()
        .map(|v| v.width_m)
        .fold(2.55f64, f64::max);
    let gates: Vec<_> = input
        .gates
        .iter()
        .map(|g| (g.id.clone(), g.kind, p.proj.xy(g.lonlat)))
        .collect();
    let mut yard = Vec::new();
    for z in input
        .zones
        .iter()
        .filter(|z| z.kind == ZoneKind::Circulation)
    {
        let ring: Vec<V2> = clean_ring(&z.ring.iter().map(|q| p.proj.xy(*q)).collect::<Vec<_>>());
        if ring.len() < 3 {
            continue;
        }
        let c = centroid(&ring);
        yard.push(c);
        for q in &ring {
            let d = c.sub(*q);
            let step = (widest / 2.0 + clearance + 0.5).min(d.len() * 0.5);
            yard.push(q.add(d.unit().mul(step)));
        }
    }
    let net_in = NetInput {
        proj: &p.proj,
        boundary: &p.boundary,
        gates,
        aisles: layout
            .aisles
            .iter()
            .zip(&p.aisles)
            .map(|(a, g)| (a.id.clone(), g.a, g.b, a.two_way))
            .collect(),
        lanes: layout
            .lanes
            .iter()
            .zip(&p.lanes)
            .zip(&p.lane_aisles)
            .map(|((l, g), (ai, ao))| NetLane {
                id: l.id.clone(),
                entry: g.entry,
                exit: g.exit,
                aisle_in: *ai,
                aisle_out: *ao,
                dead_end: l.dead_end,
            })
            .collect(),
        parked: p
            .lanes
            .iter()
            .flat_map(|l| l.parked.iter().copied())
            .collect(),
        yard,
        keep_off: widest / 2.0 + clearance,
        perimeter_inset: input.rules.aisle_width_m / 2.0,
    };
    let (network, reach) = build(&net_in);
    (network, reach)
}

/// Purpose: all checks of a depot with its current layout.
pub fn analyse(input: &DepotInput) -> Report {
    let layout = input.layout.clone().unwrap_or_default();
    let mut issues: Vec<Issue> = Vec::new();
    if input.boundary.len() < 3 {
        issues.push(Issue::new("error", None, msg!("depot.outline_first")));
    }
    let p = prepare(input, &layout);
    let clearance = input.rules.swept_clearance_m;
    let mut lanes = Vec::new();
    for (i, l) in layout.lanes.iter().enumerate() {
        let (rin, rout) = manoeuvres(&p, i, clearance);
        let dead = p.lane_dead[i];
        let message_msg = match (&rin, &rout) {
            // A dead-end lane has an aisle at its open end only.
            (Err(Fail::NoAisle), _) if dead == Some(DeadEnd::BackIn) => {
                Some(why(Fail::NoAisle, false, false))
            }
            (Err(f), _) => Some(why(*f, true, dead == Some(DeadEnd::BackIn))),
            (_, Err(f)) => Some(why(*f, false, dead == Some(DeadEnd::BackOut))),
            _ => None,
        };
        let message = message_msg.as_ref().map(Msg::english);
        if let Some(m) = &message_msg {
            issues.push(Issue::new("error", Some(&l.id), m.clone()));
        }
        lanes.push(LaneCheck {
            lane: l.id.clone(),
            vehicle: p.lane_vehicle[i].0.key.clone(),
            entry_ok: rin.is_ok(),
            exit_ok: rout.is_ok(),
            message,
            message_msg,
        });
    }
    let (network, reach) = drives(input, &layout, &p);
    if !input.gates.iter().any(|g| g.kind.enters()) {
        issues.push(Issue::new("error", None, msg!("depot.no_entrance")));
    }
    if !input.gates.iter().any(|g| g.kind.leaves()) {
        issues.push(Issue::new("error", None, msg!("depot.no_exit")));
    }
    let has_gates =
        input.gates.iter().any(|g| g.kind.enters()) && input.gates.iter().any(|g| g.kind.leaves());
    if has_gates {
        let cut_in = reach.iter().filter(|r| !r.from_entrance).count();
        let cut_out = reach.iter().filter(|r| !r.to_exit).count();
        for r in reach.iter().filter(|r| !r.from_entrance || !r.to_exit) {
            let m = match (r.from_entrance, r.to_exit) {
                (false, false) => msg!("depot.no_drive_both"),
                (false, true) => msg!("depot.no_drive_in"),
                _ => msg!("depot.no_drive_out"),
            };
            issues.push(Issue::new("error", Some(&r.lane), m));
        }
        if cut_in + cut_out > 0 {
            issues.push(Issue::new("info", None, msg!("depot.straight_drives")));
        }
    }
    let capacity = assign(
        &layout,
        &input.vehicles,
        &input.fleet,
        input.rules.charger_power_kw,
    );
    issues.extend(capacity.issues.iter().cloned());
    if layout.lanes.is_empty() && input.boundary.len() >= 3 {
        issues.push(Issue::new("warning", None, msg!("depot.no_slots")));
    }
    let rank = |s: &str| match s {
        "error" => 0,
        "warning" => 1,
        _ => 2,
    };
    issues.sort_by_key(|i| rank(i.severity));
    Report {
        lanes,
        network,
        reach,
        capacity,
        issues,
    }
}

/// Purpose: the outlines a vehicle sweeps driving into and out of one lane, for drawing (every ~1.2 m),
/// as rings of `[lon, lat]`.
pub fn envelope(input: &DepotInput, lane_id: &str) -> Vec<Vec<LonLat>> {
    let layout = input.layout.clone().unwrap_or_default();
    let Some(i) = layout.lanes.iter().position(|l| l.id == lane_id) else {
        return Vec::new();
    };
    let p = prepare(input, &layout);
    let (rin, rout) = manoeuvres(&p, i, input.rules.swept_clearance_m);
    let b = &p.lane_vehicle[i].1;
    let mut out = Vec::new();
    // A dead-end lane's two moves pass the same poses: draw them once.
    let rout = if p.lane_dead[i].is_some() {
        Err(Fail::NoAisle)
    } else {
        rout
    };
    for mut path in [rin.ok(), rout.ok()].into_iter().flatten() {
        // Draw until the vehicle is straight again, not the whole run along the aisle.
        let keep = (path.arc_to + 30).min(path.pts.len());
        path.pts.truncate(keep);
        let from = path.arc_from.saturating_sub(30);
        path.pts.drain(..from);
        let scene = crate::sweep::Scene {
            obstacles: Vec::new(),
            boundary: None,
            clearance: 0.0,
        };
        let mut k = 0;
        crate::sweep::sweep_with(b, &path, &scene, (0, 0), |units| {
            if k % 3 == 0 {
                for u in units {
                    let mut ring: Vec<LonLat> = u.iter().map(|q| p.proj.ll(*q)).collect();
                    ring.push(ring[0]);
                    out.push(ring);
                }
            }
            k += 1;
        });
    }
    out
}
