//! RAPTOR journey planner (Delling, Pajor & Werneck, "Round-Based Public Transit Routing", Transportation
//! Science 49(3), 2015).
//!
//! Round k finds the earliest arrival at every stop with at most k vehicles. Trips with the same stop
//! sequence form a route; a route whose trips overtake each other is split so that every route is FIFO and
//! the earliest catchable trip can be found by binary search. Walking from the origin, between stops and to
//! the destination uses straight-line distance times a detour factor, timed
//! on the slope between the two ends when their ground heights are known (Tobler's hiking function).
//! A question may bring the walks from the origin and to the destination, and walks between stops at a
//! change, routed along the streets ([`RoutedWalks`], [`Planner::plan_with_walks`]): their times and
//! distances then replace the estimate.
//! Arrive-by queries search for the latest departure whose earliest arrival is not after the asked time:
//! the earliest arrival never decreases with a later departure, so a binary search is exact.

use std::collections::HashMap;

use engine_msg::{msg, Msg};
use serde::{Deserialize, Serialize};

use crate::journey::{Journey, Leg, ParkMode, Place, WaitKind, WalkKind};
use crate::settings::Settings;
use crate::timetable::{Route as RouteInfo, Timetable, Trip};

const INF: u32 = u32::MAX;

/// Depart at, or arrive by, the asked time.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TimeMode {
    DepartAt,
    ArriveBy,
}

/// One A-to-B question.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Query {
    /// `[lon, lat]` of A.
    pub from: [f64; 2],
    /// `[lon, lat]` of B.
    pub to: [f64; 2],
    pub time_s: u32,
    pub mode: TimeMode,
    /// Ground height of A in metres; walks from A are timed on their slope when it and the stop's are known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_elevation_m: Option<f64>,
    /// Ground height of B in metres.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_elevation_m: Option<f64>,
}

/// One walk routed along the streets between A or B and a stop.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoutedWalk {
    pub stop_id: String,
    /// Metres along the streets.
    pub distance_m: f64,
    /// Seconds, with slopes and waits at crossings.
    pub duration_s: u32,
}

/// A trip by car or bike from A to a station with parking (park and ride, bike and ride), routed along the
/// streets. It is offered whatever the distance, besides the walks to the stops near A.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoutedPark {
    pub stop_id: String,
    pub mode: ParkMode,
    /// Metres along the streets.
    pub distance_m: f64,
    /// Seconds driving or cycling, then parking and walking to the platform (`park_s` included).
    pub duration_s: u32,
    /// Seconds of `duration_s` spent parking and walking to the platform.
    pub park_s: u32,
}

/// One walk at a change routed along the streets, from one stop to another.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoutedTransfer {
    pub from_stop_id: String,
    pub to_stop_id: String,
    /// Metres along the streets.
    pub distance_m: f64,
    /// Seconds, with slopes and waits at crossings.
    pub duration_s: u32,
}

/// The walks of one question routed along the streets (the walk graph), which replace the planner's
/// straight line times the detour factor. A stop or pair of stops that is not listed keeps the
/// straight-line estimate (the streets around it are not loaded).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct RoutedWalks {
    /// From A to stops.
    pub access: Vec<RoutedWalk>,
    /// From stops to B.
    pub egress: Vec<RoutedWalk>,
    /// From A to B all the way: metres.
    pub direct_m: Option<f64>,
    /// From A to B all the way: seconds.
    pub direct_s: Option<u32>,
    /// Walks at a change between two stops. A walk the timetable fixes (a GTFS transfer with a minimum
    /// time) keeps that time; one between stops of a station adds the level change.
    pub transfers: Vec<RoutedTransfer>,
    /// By car or bike from A to stations with parking.
    pub park: Vec<RoutedPark>,
}

/// [`RoutedWalks`] by stop index: `(seconds, metres)`.
#[derive(Debug, Clone)]
struct Routed {
    access: Vec<Option<(u32, f64)>>,
    egress: Vec<Option<(u32, f64)>>,
    direct: Option<(u32, f64)>,
    /// By `(from, to)` stop index.
    transfers: HashMap<(usize, usize), (u32, f64)>,
    /// By stop index: `(seconds, metres, parking seconds, mode)`.
    park: Vec<Option<(u32, f64, u32, ParkMode)>>,
}

/// The same question asked every `step_s` from `start_s` to `end_s` (inclusive).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileQuery {
    pub from: [f64; 2],
    pub to: [f64; 2],
    pub mode: TimeMode,
    pub start_s: u32,
    pub end_s: u32,
    pub step_s: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_elevation_m: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_elevation_m: Option<f64>,
}

/// The answer to one question: the fastest journey first, then journeys with fewer changes that take longer.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Plan {
    pub query: Query,
    pub journeys: Vec<Journey>,
    /// No journey by transit was found (A or B too far from a stop, or no service), so the one journey is
    /// a walk all the way, however long.
    #[serde(default)]
    pub walk_only: bool,
}

/// One point of a time-of-day profile.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfilePoint {
    pub time_s: u32,
    pub journey: Option<Journey>,
}

/// Counts shown next to the planner so the planner knows what it is routing on.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkSummary {
    pub stops: usize,
    pub routes: usize,
    pub trips: usize,
    pub raptor_routes: usize,
    pub footpaths: usize,
    /// Stations with more than one stop (platforms of one station, a station group, or same-name stops).
    #[serde(default)]
    pub stations: usize,
    /// Stops joined into a station because they share a name with a stop close by.
    #[serde(default)]
    pub joined_by_name: usize,
    pub first_departure_s: Option<u32>,
    pub last_arrival_s: Option<u32>,
    /// In English.
    pub warnings: Vec<String>,
    /// The same as keys and values, for the app to show in the user's language.
    #[serde(default)]
    pub warning_msgs: Vec<Msg>,
}

#[derive(Debug, Clone)]
struct StopData {
    place: Place,
    x: f64,
    y: f64,
    /// Ground height in metres, when the timetable gives it.
    z: Option<f64>,
    change_s: u32,
    change_guaranteed: bool,
    /// A journey may start, end, board or alight here: always, or with step-free journeys only at stops
    /// whose `wheelchair_boarding` is 1.
    usable: bool,
}

#[derive(Debug, Clone)]
struct TripData {
    trip_id: String,
    route: usize,
    arr: Vec<u32>,
    dep: Vec<u32>,
    board: Vec<bool>,
    alight: Vec<bool>,
}

#[derive(Debug, Clone)]
struct RaptorRoute {
    stops: Vec<usize>,
    trips: Vec<TripData>,
}

#[derive(Debug, Clone, Copy)]
struct Foot {
    to: usize,
    dur: u32,
    straight_m: f64,
    guaranteed: bool,
    /// Seconds added to the walk itself (the level change between stops of one station).
    extra_s: u32,
    /// The time comes from the timetable's transfer rules, not from the walk.
    fixed: bool,
}

#[derive(Debug, Clone, Copy)]
enum VLabel {
    None,
    Ride {
        route: u32,
        trip: u32,
        board: u32,
        alight: u32,
        from_foot: bool,
    },
}

#[derive(Debug, Clone, Copy)]
enum FLabel {
    None,
    Access {
        dur: u32,
        walk_m: f64,
    },
    Park {
        dur: u32,
        m: f64,
        park_s: u32,
        mode: ParkMode,
    },
    Walk {
        from: usize,
        foot: usize,
    },
}

/// The climb from height `a` to height `b`, when both are known.
fn rise(a: Option<f64>, b: Option<f64>) -> Option<f64> {
    Some(b? - a?)
}

/// A or B of a question: `[lon, lat]` and the ground height when known.
#[derive(Debug, Clone, Copy)]
struct Point {
    lonlat: [f64; 2],
    z: Option<f64>,
}

impl Point {
    fn new(lonlat: [f64; 2], z: Option<f64>) -> Self {
        Point {
            lonlat,
            z: z.filter(|z| z.is_finite()),
        }
    }
}

/// A timetable compiled for routing.
#[derive(Debug, Clone)]
pub struct Planner {
    settings: Settings,
    stops: Vec<StopData>,
    lines: Vec<RouteInfo>,
    routes: Vec<RaptorRoute>,
    stop_routes: Vec<Vec<(usize, usize)>>,
    footpaths: Vec<Vec<Foot>>,
    summary: NetworkSummary,
    k_lat: f64,
    k_lon: f64,
}

/// Union-find over stop indices: the stations.
struct Stations {
    parent: Vec<usize>,
}

impl Stations {
    fn new(n: usize) -> Self {
        Self {
            parent: (0..n).collect(),
        }
    }
    fn find(&mut self, i: usize) -> usize {
        let mut r = i;
        while self.parent[r] != r {
            r = self.parent[r];
        }
        let mut j = i;
        while self.parent[j] != r {
            let next = self.parent[j];
            self.parent[j] = r;
            j = next;
        }
        r
    }
    fn union(&mut self, a: usize, b: usize) {
        let (ra, rb) = (self.find(a), self.find(b));
        if ra != rb {
            self.parent[ra.max(rb)] = ra.min(rb);
        }
    }
}

/// Purpose: the key two stop names are compared by; case, accents and spacing are ignored (as
/// `rail_model::normalise_name` and the web app's `normaliseName`).
pub fn normalise_name(name: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    let stripped: String = name
        .nfd()
        .filter(|c| !unicode_normalization::char::is_combining_mark(*c))
        .collect::<String>()
        .to_lowercase();
    stripped
        .split(|c: char| c.is_whitespace() || c == '-' || c == '.' || c == '_')
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Departure times with the index of their trip.
type Departures = Vec<(u32, usize)>;

/// Purpose: trips a passenger can stay on through an end stop. A vehicle that ends a trip at a stop and
/// starts its next trip of the same line there (a circuit line turning at its end, or a loop line coming
/// round) keeps its passengers, so riding on is one ride, not a change.
/// Inputs: every trip (exact and expanded) and the stops (for station groups).
/// Output: one joined trip (`<first>+<next>`) per trip that has a next trip: the next trip of the same
/// vehicle block from the same stop or station when the trip has a `block_id`, otherwise the first trip of
/// the same line and day type that leaves the stop where this one ends, no earlier than it arrives.
fn through_trips(trips: &[Trip], stops: &[crate::timetable::Stop]) -> Vec<Trip> {
    let station: HashMap<&str, &str> = stops
        .iter()
        .map(|s| {
            (
                s.stop_id.as_str(),
                s.parent_station.as_deref().unwrap_or(s.stop_id.as_str()),
            )
        })
        .collect();
    let sorted = |t: &Trip| {
        let mut st = t.stop_times.clone();
        st.sort_by_key(|s| s.stop_sequence);
        st
    };
    // Trips without a block, by (line, day type, first stop), in order of departure.
    let mut starts: HashMap<(&str, &str, &str), Departures> = HashMap::new();
    // Trips of a block, in order of departure.
    let mut blocks: HashMap<(&str, &str), Departures> = HashMap::new();
    for (i, t) in trips.iter().enumerate() {
        let Some(first) = t.stop_times.iter().min_by_key(|s| s.stop_sequence) else {
            continue;
        };
        match &t.block_id {
            Some(b) => blocks
                .entry((b.as_str(), t.service_id.as_str()))
                .or_default()
                .push((first.departure_time, i)),
            None => starts
                .entry((
                    t.route_id.as_str(),
                    t.service_id.as_str(),
                    first.stop_id.as_str(),
                ))
                .or_default()
                .push((first.departure_time, i)),
        }
    }
    starts.values_mut().for_each(|v| v.sort_unstable());
    blocks.values_mut().for_each(|v| v.sort_unstable());
    let mut out = Vec::new();
    for t in trips {
        let st = sorted(t);
        let (Some(first), Some(last)) = (st.first(), st.last()) else {
            continue;
        };
        if st.len() < 2 {
            continue;
        }
        let next = match &t.block_id {
            Some(b) => blocks
                .get(&(b.as_str(), t.service_id.as_str()))
                .and_then(|v| {
                    v.iter()
                        .find(|&&(dep, _)| dep >= last.arrival_time && dep > first.departure_time)
                })
                .map(|&(_, j)| &trips[j])
                .filter(|n| {
                    n.route_id == t.route_id
                        && n.stop_times
                            .iter()
                            .min_by_key(|s| s.stop_sequence)
                            .is_some_and(|f| {
                                station.get(f.stop_id.as_str())
                                    == station.get(last.stop_id.as_str())
                            })
                }),
            None => starts
                .get(&(
                    t.route_id.as_str(),
                    t.service_id.as_str(),
                    last.stop_id.as_str(),
                ))
                .and_then(|v| {
                    let k = v.partition_point(|&(dep, _)| dep < last.arrival_time);
                    v.get(k)
                })
                .map(|&(_, j)| &trips[j]),
        };
        let Some(next) = next else { continue };
        let nst = sorted(next);
        if nst.len() < 2 {
            continue;
        }
        let mut stop_times = st.clone();
        let mut rest = &nst[..];
        if nst[0].stop_id == last.stop_id {
            // Same stop: one call, arriving with this trip and leaving with the next.
            let end = stop_times.last_mut().unwrap();
            end.departure_time = nst[0].departure_time.max(end.arrival_time);
            end.pickup_type = nst[0].pickup_type;
            rest = &nst[1..];
        }
        stop_times.extend(rest.iter().cloned());
        for (k, s) in stop_times.iter_mut().enumerate() {
            s.stop_sequence = k as u32;
        }
        out.push(Trip {
            trip_id: format!("{}+{}", t.trip_id, next.trip_id),
            route_id: t.route_id.clone(),
            direction_id: t.direction_id,
            service_id: t.service_id.clone(),
            block_id: t.block_id.clone(),
            stop_times,
        });
    }
    out
}

/// Mean Earth radius in metres.
const EARTH_RADIUS_M: f64 = 6_371_008.8;

/// Most stop calls the frequency patterns may expand to: about 235,000 trips of 30 stops, more than a
/// city's day. A pattern past it is left out with a warning, instead of using up the memory.
const MAX_EXPANDED_CALLS: u64 = 8_000_000;
/// Longest time range of a profile, s: two days.
const MAX_PROFILE_S: u32 = 48 * 3600;
/// Latest time a profile asks for, s after midnight (999 hours), so that journeys from it fit in u32.
const MAX_QUERY_S: u32 = 999 * 3600;

impl Planner {
    /// Purpose: compile a timetable (exact trips plus expanded frequency patterns) for routing.
    /// Output: the planner; problems that make data unusable (unknown stops or routes) are warnings.
    pub fn new(tt: &Timetable, settings: Settings) -> Planner {
        let mut warnings: Vec<Msg> = Vec::new();
        let lat0 = if tt.stops.is_empty() {
            0.0
        } else {
            tt.stops.iter().map(|s| s.stop_lat).sum::<f64>() / tt.stops.len() as f64
        };
        let k_lat = EARTH_RADIUS_M * std::f64::consts::PI / 180.0;
        let k_lon = k_lat * lat0.to_radians().cos();
        let mut stop_index = HashMap::new();
        let mut stops = Vec::with_capacity(tt.stops.len());
        let mut parent: Vec<Option<&String>> = Vec::with_capacity(tt.stops.len());
        for s in &tt.stops {
            if stop_index.contains_key(&s.stop_id) {
                warnings.push(msg!("journey.stop_twice", stop = &s.stop_id));
                continue;
            }
            stop_index.insert(s.stop_id.clone(), stops.len());
            parent.push(s.parent_station.as_ref());
            stops.push(StopData {
                place: Place {
                    name: s.stop_name.clone(),
                    stop_id: Some(s.stop_id.clone()),
                    platform_code: s.platform_code.clone(),
                    lon: s.stop_lon,
                    lat: s.stop_lat,
                },
                x: s.stop_lon * k_lon,
                y: s.stop_lat * k_lat,
                z: s.elevation_m.filter(|z| z.is_finite()),
                change_s: settings.min_change_s,
                change_guaranteed: false,
                usable: !settings.step_free || s.wheelchair_boarding == Some(1),
            });
        }
        let mut lines = tt.routes.clone();
        let mut line_index: HashMap<String, usize> = lines
            .iter()
            .enumerate()
            .map(|(i, r)| (r.route_id.clone(), i))
            .collect();

        // Exact trips, then frequency patterns expanded into trips.
        let mut all_trips = tt.trips.clone();
        let mut calls = 0u64;
        for p in &tt.frequency_patterns {
            // Trips of another service are not used: do not make them.
            if settings
                .service_id
                .as_ref()
                .is_some_and(|sid| &p.service_id != sid)
            {
                continue;
            }
            // Each trip takes memory of its own besides its calls: counted as four more calls.
            let n = p.departure_count().saturating_mul(p.stops.len() as u64 + 4);
            if calls.saturating_add(n) > MAX_EXPANDED_CALLS {
                warnings.push(msg!("journey.pattern_too_many", pattern = &p.pattern_id));
                continue;
            }
            calls += n;
            all_trips.extend(p.expand());
        }
        // Trips joined through an end stop come last and are not counted as trips of their own.
        let own_trips = all_trips.len();
        let through = through_trips(&all_trips, &tt.stops);
        all_trips.extend(through);
        let mut by_seq: HashMap<Vec<usize>, Vec<TripData>> = HashMap::new();
        let mut n_trips = 0;
        let (mut first, mut last) = (INF, 0u32);
        for (ti, t) in all_trips.iter().enumerate() {
            if let Some(sid) = &settings.service_id {
                if &t.service_id != sid {
                    continue;
                }
            }
            let route = *line_index.entry(t.route_id.clone()).or_insert_with(|| {
                warnings.push(msg!("journey.route_unlisted", route = &t.route_id));
                lines.push(RouteInfo {
                    route_id: t.route_id.clone(),
                    route_short_name: t.route_id.clone(),
                    mode: "bus".into(),
                    route_color: None,
                });
                lines.len() - 1
            });
            let mut st: Vec<_> = t.stop_times.iter().collect();
            st.sort_by_key(|s| s.stop_sequence);
            let mut seq = Vec::with_capacity(st.len());
            let mut ok = st.len() >= 2;
            for s in &st {
                match stop_index.get(&s.stop_id) {
                    Some(&i) => seq.push(i),
                    None => {
                        warnings.push(msg!(
                            "journey.trip_unknown_stop",
                            trip = &t.trip_id,
                            stop = &s.stop_id
                        ));
                        ok = false;
                        break;
                    }
                }
            }
            let arr: Vec<u32> = st.iter().map(|s| s.arrival_time).collect();
            let dep: Vec<u32> = st
                .iter()
                .map(|s| s.departure_time.max(s.arrival_time))
                .collect();
            if ok && (1..arr.len()).any(|i| arr[i] < dep[i - 1]) {
                warnings.push(msg!("journey.trip_back_in_time", trip = &t.trip_id));
                ok = false;
            }
            if !ok {
                continue;
            }
            first = first.min(dep[0]);
            last = last.max(*arr.last().unwrap());
            if ti < own_trips {
                n_trips += 1;
            }
            let usable: Vec<bool> = seq.iter().map(|&p| stops[p].usable).collect();
            by_seq.entry(seq).or_default().push(TripData {
                trip_id: t.trip_id.clone(),
                route,
                arr,
                dep,
                board: st
                    .iter()
                    .zip(&usable)
                    .map(|(s, &u)| s.pickup_type != 1 && u)
                    .collect(),
                alight: st
                    .iter()
                    .zip(&usable)
                    .map(|(s, &u)| s.drop_off_type != 1 && u)
                    .collect(),
            });
        }

        // FIFO routes: trips sorted by first departure, split where one would overtake another.
        let mut seqs: Vec<_> = by_seq.into_iter().collect();
        seqs.sort_by(|a, b| a.0.cmp(&b.0));
        let mut routes: Vec<RaptorRoute> = Vec::new();
        for (seq, mut trips) in seqs {
            trips.sort_by(|a, b| a.dep[0].cmp(&b.dep[0]).then(a.arr.cmp(&b.arr)));
            let mut groups: Vec<Vec<TripData>> = Vec::new();
            for t in trips {
                let fits = |g: &Vec<TripData>| {
                    let p = g.last().unwrap();
                    (0..t.arr.len()).all(|i| t.arr[i] >= p.arr[i] && t.dep[i] >= p.dep[i])
                };
                match groups.iter_mut().find(|g| fits(g)) {
                    Some(g) => g.push(t),
                    None => groups.push(vec![t]),
                }
            }
            for g in groups {
                routes.push(RaptorRoute {
                    stops: seq.clone(),
                    trips: g,
                });
            }
        }
        let mut stop_routes = vec![Vec::new(); stops.len()];
        for (r, route) in routes.iter().enumerate() {
            for (i, &s) in route.stops.iter().enumerate() {
                stop_routes[s].push((r, i));
            }
        }

        // Stations: stops sharing a `parent_station`, and stops with the same name close to each other
        // (a street line's stop named like the railway station beside it), are one station. Every pair of
        // stops of one station gets a walk with the level change, whatever the distance.
        let mut station = Stations::new(stops.len());
        let mut by_parent: HashMap<&String, usize> = HashMap::new();
        for (i, p) in parent.iter().enumerate() {
            if let Some(p) = p {
                match by_parent.get(p) {
                    Some(&j) => station.union(i, j),
                    None => {
                        by_parent.insert(p, i);
                    }
                }
            }
        }
        let mut by_name: HashMap<String, Vec<usize>> = HashMap::new();
        for (i, s) in stops.iter().enumerate() {
            let key = normalise_name(&s.place.name);
            if !key.is_empty() {
                by_name.entry(key).or_default().push(i);
            }
        }
        let mut joined_by_name = 0usize;
        for members in by_name.values() {
            for (n, &a) in members.iter().enumerate() {
                for &b in &members[n + 1..] {
                    let d = ((stops[a].x - stops[b].x).powi(2) + (stops[a].y - stops[b].y).powi(2))
                        .sqrt();
                    if d <= settings.same_name_station_m && station.find(a) != station.find(b) {
                        station.union(a, b);
                        joined_by_name += 1;
                    }
                }
            }
        }
        let root: Vec<usize> = (0..stops.len()).map(|i| station.find(i)).collect();

        // Footpaths: walks within reach, the stops of one station, then explicit transfer rules.
        let mut foot: HashMap<(usize, usize), Foot> = HashMap::new();
        let mut order: Vec<usize> = (0..stops.len()).collect();
        order.sort_by(|&a, &b| stops[a].x.total_cmp(&stops[b].x));
        let estimate = |a: usize, b: usize, stops: &Vec<StopData>| {
            let d = ((stops[a].x - stops[b].x).powi(2) + (stops[a].y - stops[b].y).powi(2)).sqrt();
            let same_station = root[a] == root[b];
            let dur = settings.walk_s_rise(d, rise(stops[a].z, stops[b].z))
                + if same_station {
                    settings.level_change_s
                } else {
                    0
                };
            Foot {
                to: b,
                dur,
                straight_m: d,
                guaranteed: false,
                extra_s: if same_station {
                    settings.level_change_s
                } else {
                    0
                },
                fixed: false,
            }
        };
        for (n, &a) in order.iter().enumerate() {
            for &b in &order[n + 1..] {
                if stops[b].x - stops[a].x > settings.max_transfer_m {
                    break;
                }
                let f = estimate(a, b, &stops);
                if f.straight_m <= settings.max_transfer_m {
                    foot.insert((a, b), f);
                    foot.insert((b, a), Foot { to: a, ..f });
                }
            }
        }
        let mut groups: HashMap<usize, Vec<usize>> = HashMap::new();
        for (i, &r) in root.iter().enumerate() {
            groups.entry(r).or_default().push(i);
        }
        for members in groups.values().filter(|m| m.len() > 1) {
            for &a in members {
                for &b in members {
                    if a != b {
                        foot.entry((a, b)).or_insert_with(|| estimate(a, b, &stops));
                    }
                }
            }
        }
        let stations = groups.values().filter(|m| m.len() > 1).count();
        for t in &tt.transfers {
            let (Some(&a), Some(&b)) = (
                stop_index.get(&t.from_stop_id),
                stop_index.get(&t.to_stop_id),
            ) else {
                warnings.push(msg!(
                    "journey.transfer_unknown_stop",
                    from = &t.from_stop_id,
                    to = &t.to_stop_id
                ));
                continue;
            };
            let guaranteed = t.transfer_type == 1;
            if a == b {
                match t.transfer_type {
                    3 => stops[a].change_s = INF,
                    _ => {
                        stops[a].change_s = t.min_transfer_time.unwrap_or(if guaranteed {
                            0
                        } else {
                            settings.min_change_s
                        });
                        stops[a].change_guaranteed = guaranteed;
                    }
                }
                continue;
            }
            if t.transfer_type == 3 {
                foot.remove(&(a, b));
                continue;
            }
            let mut f = estimate(a, b, &stops);
            if let Some(m) = t.min_transfer_time {
                f.dur = m;
                f.fixed = true;
            }
            f.guaranteed = guaranteed;
            foot.insert((a, b), f);
        }
        let mut footpaths = vec![Vec::new(); stops.len()];
        let n_foot = foot.len();
        let mut fl: Vec<_> = foot.into_iter().collect();
        fl.sort_by_key(|((a, b), _)| (*a, *b));
        for ((a, _), f) in fl {
            footpaths[a].push(f);
        }

        let summary = NetworkSummary {
            stops: stops.len(),
            routes: lines.len(),
            trips: n_trips,
            raptor_routes: routes.len(),
            footpaths: n_foot,
            stations,
            joined_by_name,
            first_departure_s: (first != INF).then_some(first),
            last_arrival_s: (n_trips > 0).then_some(last),
            warnings: warnings.iter().map(Msg::english).collect(),
            warning_msgs: warnings,
        };
        Planner {
            settings,
            stops,
            lines,
            routes,
            stop_routes,
            footpaths,
            summary,
            k_lat,
            k_lon,
        }
    }

    pub fn summary(&self) -> &NetworkSummary {
        &self.summary
    }

    pub fn settings(&self) -> &Settings {
        &self.settings
    }

    /// Purpose: answer one question.
    /// Output: journeys (fastest first); empty when B cannot be reached.
    pub fn plan(&self, q: &Query) -> Plan {
        self.plan_routed(q, None)
    }

    /// Purpose: answer one question with the walks from A and to B taken from the streets
    /// ([`RoutedWalks`]) instead of the straight line times the detour factor.
    pub fn plan_with_walks(&self, q: &Query, walks: &RoutedWalks) -> Plan {
        self.plan_routed(q, Some(&self.routed(walks)))
    }

    fn routed(&self, w: &RoutedWalks) -> Routed {
        let index: HashMap<&str, usize> = self
            .stops
            .iter()
            .enumerate()
            .filter_map(|(i, s)| s.place.stop_id.as_deref().map(|id| (id, i)))
            .collect();
        let by_stop = |list: &[RoutedWalk]| {
            let mut out = vec![None; self.stops.len()];
            for r in list {
                if let Some(&i) = index.get(r.stop_id.as_str()) {
                    if r.distance_m.is_finite() && r.distance_m >= 0.0 {
                        out[i] = Some((r.duration_s, r.distance_m));
                    }
                }
            }
            out
        };
        let mut transfers = HashMap::new();
        for t in &w.transfers {
            if let (Some(&a), Some(&b)) = (
                index.get(t.from_stop_id.as_str()),
                index.get(t.to_stop_id.as_str()),
            ) {
                if a != b && t.distance_m.is_finite() && t.distance_m >= 0.0 {
                    transfers.insert((a, b), (t.duration_s, t.distance_m));
                }
            }
        }
        let mut park = vec![None; self.stops.len()];
        for r in &w.park {
            if let Some(&i) = index.get(r.stop_id.as_str()) {
                if r.distance_m.is_finite() && r.distance_m >= 0.0 {
                    park[i] = Some((
                        r.duration_s,
                        r.distance_m,
                        r.park_s.min(r.duration_s),
                        r.mode,
                    ));
                }
            }
        }
        Routed {
            transfers,
            park,
            access: by_stop(&w.access),
            egress: by_stop(&w.egress),
            direct: w
                .direct_s
                .zip(w.direct_m)
                .filter(|(_, m)| m.is_finite() && *m >= 0.0),
        }
    }

    /// Purpose: the time and the distance of a walk at a change from stop `from` along `f`: routed along
    /// the streets when the question brings that walk and the timetable does not fix its time, else the
    /// estimate. Output: `(seconds, metres)`.
    fn foot_walk(&self, from: usize, f: &Foot, routed: Option<&Routed>) -> (u32, f64) {
        if !f.fixed {
            if let Some(&(dur, m)) = routed.and_then(|r| r.transfers.get(&(from, f.to))) {
                return (dur.saturating_add(f.extra_s), m);
            }
        }
        (f.dur, self.settings.walk_m(f.straight_m))
    }

    fn plan_routed(&self, q: &Query, routed: Option<&Routed>) -> Plan {
        let (from, to) = (
            Point::new(q.from, q.from_elevation_m),
            Point::new(q.to, q.to_elevation_m),
        );
        let journeys = match q.mode {
            TimeMode::DepartAt => {
                let mut js = self.depart_at_points(from, to, q.time_s, routed);
                js.reverse();
                js
            }
            TimeMode::ArriveBy => self.arrive_by(from, to, q.time_s, routed),
        };
        if !journeys.is_empty() {
            return Plan {
                query: q.clone(),
                journeys,
                walk_only: false,
            };
        }
        // Nothing by transit: walking all the way is still an answer.
        let (oxy, dxy) = (self.xy(q.from), self.xy(q.to));
        let direct_m = self.dist(oxy, dxy);
        let (dur, walk_m) = routed.and_then(|r| r.direct).unwrap_or((
            self.settings.walk_s_rise(direct_m, rise(from.z, to.z)),
            self.settings.walk_m(direct_m),
        ));
        let depart = match q.mode {
            TimeMode::DepartAt => q.time_s,
            TimeMode::ArriveBy => q.time_s.saturating_sub(dur),
        };
        let place = |name: &str, p: [f64; 2]| Place {
            name: name.into(),
            stop_id: None,
            platform_code: None,
            lon: p[0],
            lat: p[1],
        };
        let mut j = Journey::from_legs(
            depart,
            depart,
            vec![Leg::Walk {
                kind: WalkKind::Direct,
                from: place("A", q.from),
                to: place("B", q.to),
                start_s: depart,
                end_s: depart + dur,
                distance_m: walk_m,
            }],
        );
        j.query_s = q.time_s;
        Plan {
            query: q.clone(),
            journeys: vec![j],
            walk_only: true,
        }
    }

    /// Purpose: the fastest journey for each time of a profile query, for at most the first 48 hours of its
    /// range.
    pub fn profile(&self, q: &ProfileQuery) -> Vec<ProfilePoint> {
        self.profile_routed(q, None)
    }

    /// Purpose: the profile with the walks from A and to B taken from the streets ([`RoutedWalks`]).
    pub fn profile_with_walks(&self, q: &ProfileQuery, walks: &RoutedWalks) -> Vec<ProfilePoint> {
        self.profile_routed(q, Some(&self.routed(walks)))
    }

    fn profile_routed(&self, q: &ProfileQuery, routed: Option<&Routed>) -> Vec<ProfilePoint> {
        let step = q.step_s.max(60);
        let mut out = Vec::new();
        let end = q
            .end_s
            .min(q.start_s.saturating_add(MAX_PROFILE_S))
            .min(MAX_QUERY_S);
        for t in (u64::from(q.start_s)..=u64::from(end)).step_by(step as usize) {
            let t = t as u32;
            let query = Query {
                from: q.from,
                to: q.to,
                time_s: t,
                mode: q.mode,
                from_elevation_m: q.from_elevation_m,
                to_elevation_m: q.to_elevation_m,
            };
            out.push(ProfilePoint {
                time_s: t,
                journey: self.plan_routed(&query, routed).journeys.into_iter().next(),
            });
        }
        out
    }

    fn xy(&self, p: [f64; 2]) -> (f64, f64) {
        (p[0] * self.k_lon, p[1] * self.k_lat)
    }

    fn dist(&self, a: (f64, f64), b: (f64, f64)) -> f64 {
        ((a.0 - b.0).powi(2) + (a.1 - b.1).powi(2)).sqrt()
    }

    /// Purpose: latest departure that still arrives by `target`, then the journeys from it.
    fn arrive_by(
        &self,
        from: Point,
        to: Point,
        target: u32,
        routed: Option<&Routed>,
    ) -> Vec<Journey> {
        let arrival = |t: u32| {
            self.depart_at_points(from, to, t, routed)
                .last()
                .map(|j| j.arrive_s)
        };
        let mut lo = target.saturating_sub(self.settings.arrive_by_window_s);
        if !arrival(lo).is_some_and(|a| a <= target) {
            return Vec::new();
        }
        let mut hi = target;
        // Invariant: arrival(lo) <= target; find the largest such lo.
        while lo < hi {
            let mid = lo + (hi - lo).div_ceil(2);
            if arrival(mid).is_some_and(|a| a <= target) {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        let mut js: Vec<Journey> = self
            .depart_at_points(from, to, lo, routed)
            .into_iter()
            .filter(|j| j.arrive_s <= target)
            .map(|mut j| {
                j.query_s = target;
                j.breakdown.early_arrival_s = target - j.arrive_s;
                j.total_s = target - j.depart_s;
                j
            })
            .collect();
        js.reverse();
        js
    }

    /// Purpose: RAPTOR from `from` leaving at `t0`.
    /// Output: Pareto-optimal journeys by number of vehicles, fewest vehicles first (each strictly faster).
    /// Heights are unknown, so every walk is timed as flat; see [`Planner::plan`] for walks on slopes.
    pub fn depart_at(&self, from: [f64; 2], to: [f64; 2], t0: u32) -> Vec<Journey> {
        self.depart_at_points(Point::new(from, None), Point::new(to, None), t0, None)
    }

    fn depart_at_points(
        &self,
        a: Point,
        b: Point,
        t0: u32,
        routed: Option<&Routed>,
    ) -> Vec<Journey> {
        let (from, to) = (a.lonlat, b.lonlat);
        let n = self.stops.len();
        let (oxy, dxy) = (self.xy(from), self.xy(to));
        let origin = Place {
            name: "A".into(),
            stop_id: None,
            platform_code: None,
            lon: from[0],
            lat: from[1],
        };
        let dest = Place {
            name: "B".into(),
            stop_id: None,
            platform_code: None,
            lon: to[0],
            lat: to[1],
        };
        let mut result = Vec::new();
        let direct_m = self.dist(oxy, dxy);
        let mut best_dest = INF;
        if direct_m <= self.settings.max_walk_only_m {
            let (dur, walk_m) = routed.and_then(|r| r.direct).unwrap_or((
                self.settings.walk_s_rise(direct_m, rise(a.z, b.z)),
                self.settings.walk_m(direct_m),
            ));
            best_dest = t0 + dur;
            result.push(Journey::from_legs(
                t0,
                t0,
                vec![Leg::Walk {
                    kind: WalkKind::Direct,
                    from: origin.clone(),
                    to: dest.clone(),
                    start_s: t0,
                    end_s: t0 + dur,
                    distance_m: walk_m,
                }],
            ));
        }
        if n == 0 {
            return result;
        }
        let egress: Vec<Option<(u32, f64)>> = self
            .stops
            .iter()
            .enumerate()
            .map(|(i, s)| {
                let d = self.dist((s.x, s.y), dxy);
                (s.usable && d <= self.settings.max_access_m).then(|| {
                    routed.and_then(|r| r.egress[i]).unwrap_or((
                        self.settings.walk_s_rise(d, rise(s.z, b.z)),
                        self.settings.walk_m(d),
                    ))
                })
            })
            .collect();
        let k_max = self.settings.max_rides.max(1);
        let mut tau_v = vec![vec![INF; n]; k_max + 1];
        let mut tau_f = vec![vec![INF; n]; k_max + 1];
        let mut lab_v = vec![vec![VLabel::None; n]; k_max + 1];
        let mut lab_f = vec![vec![FLabel::None; n]; k_max + 1];
        let mut best_v = vec![INF; n];
        let mut best_f = vec![INF; n];
        let mut marked = vec![false; n];
        for (i, s) in self.stops.iter().enumerate() {
            if !s.usable {
                continue;
            }
            let d = self.dist((s.x, s.y), oxy);
            if d <= self.settings.max_access_m {
                let (dur, walk_m) = routed.and_then(|r| r.access[i]).unwrap_or((
                    self.settings.walk_s_rise(d, rise(a.z, s.z)),
                    self.settings.walk_m(d),
                ));
                tau_f[0][i] = t0 + dur;
                best_f[i] = t0 + dur;
                lab_f[0][i] = FLabel::Access { dur, walk_m };
                marked[i] = true;
            }
            // By car or bike to a station with parking, when that is sooner than walking.
            if let Some((dur, m, park_s, mode)) = routed.and_then(|r| r.park[i]) {
                if t0.saturating_add(dur) < tau_f[0][i] {
                    tau_f[0][i] = t0 + dur;
                    best_f[i] = t0 + dur;
                    lab_f[0][i] = FLabel::Park {
                        dur,
                        m,
                        park_s,
                        mode,
                    };
                    marked[i] = true;
                }
            }
        }
        for k in 1..=k_max {
            // Routes to scan, from the earliest marked stop on each.
            let mut scan: HashMap<usize, usize> = HashMap::new();
            for p in (0..n).filter(|&p| marked[p]) {
                for &(r, i) in &self.stop_routes[p] {
                    scan.entry(r).and_modify(|e| *e = (*e).min(i)).or_insert(i);
                }
            }
            marked.iter_mut().for_each(|m| *m = false);
            let mut improved = Vec::new();
            let mut scan: Vec<_> = scan.into_iter().collect();
            scan.sort_unstable();
            for (r, start) in scan {
                let route = &self.routes[r];
                let mut cur: Option<(usize, usize, bool)> = None; // (trip, board pos, from_foot)
                for i in start..route.stops.len() {
                    let p = route.stops[i];
                    if let Some((t, b, ff)) = cur {
                        let trip = &route.trips[t];
                        let a = trip.arr[i];
                        if trip.alight[i] && a < best_v[p] && a < best_dest {
                            tau_v[k][p] = a;
                            best_v[p] = a;
                            lab_v[k][p] = VLabel::Ride {
                                route: r as u32,
                                trip: t as u32,
                                board: b as u32,
                                alight: i as u32,
                                from_foot: ff,
                            };
                            improved.push(p);
                        }
                    }
                    let from_vehicle =
                        if k > 1 && tau_v[k - 1][p] != INF && self.stops[p].change_s != INF {
                            tau_v[k - 1][p].saturating_add(self.stops[p].change_s)
                        } else {
                            INF
                        };
                    let from_foot = tau_f[k - 1][p];
                    let (ready, ff) = if from_foot <= from_vehicle {
                        (from_foot, true)
                    } else {
                        (from_vehicle, false)
                    };
                    if ready == INF {
                        continue;
                    }
                    if let Some((t, _, _)) = cur {
                        if route.trips[t].dep[i] < ready {
                            continue;
                        }
                    }
                    let mut j = route.trips.partition_point(|t| t.dep[i] < ready);
                    while j < route.trips.len() && !route.trips[j].board[i] {
                        j += 1;
                    }
                    if j < route.trips.len() && cur.is_none_or(|(t, _, _)| j < t) {
                        cur = Some((j, i, ff));
                    }
                }
            }
            improved.sort_unstable();
            improved.dedup();
            // Destination reached with k vehicles?
            let mut cand: Option<(u32, usize)> = None;
            for &p in &improved {
                if let Some((w, _)) = egress[p] {
                    let a = tau_v[k][p] + w;
                    if a < best_dest && cand.is_none_or(|(c, _)| a < c) {
                        cand = Some((a, p));
                    }
                }
            }
            if let Some((a, p)) = cand {
                best_dest = a;
                let mut legs = self.reconstruct(k, p, &tau_v, &lab_v, &lab_f, &origin, routed);
                let (w, d) = egress[p].unwrap();
                let arr = tau_v[k][p];
                legs.push(Leg::Walk {
                    kind: WalkKind::Egress,
                    from: self.stops[p].place.clone(),
                    to: dest.clone(),
                    start_s: arr,
                    end_s: arr + w,
                    distance_m: d,
                });
                result.push(self.timed(t0, legs));
            }
            // Walks from stops reached by vehicle in this round.
            for &p in &improved {
                marked[p] = true;
                for (fi, f) in self.footpaths[p].iter().enumerate() {
                    let a = tau_v[k][p].saturating_add(self.foot_walk(p, f, routed).0);
                    if a < best_f[f.to]
                        && a < best_v[f.to].saturating_add(self.stops[f.to].change_s)
                        && a < best_dest
                    {
                        tau_f[k][f.to] = a;
                        best_f[f.to] = a;
                        lab_f[k][f.to] = FLabel::Walk { from: p, foot: fi };
                        marked[f.to] = true;
                    }
                }
            }
            if !marked.iter().any(|&m| m) {
                break;
            }
        }
        result
    }

    /// Purpose: earliest arrival at every stop when leaving `from` at `t0`, by walking or by any number of
    /// vehicles up to `max_rides` (the RAPTOR rounds without a destination, used for accessibility).
    /// Output: one entry per stop, in the order of [`Planner::stop_ids`]; `None` where the stop cannot be
    /// reached. Walking from the origin goes up to `max_access_m`.
    pub fn reach(&self, from: [f64; 2], t0: u32) -> Vec<Option<u32>> {
        let n = self.stops.len();
        let oxy = self.xy(from);
        let k_max = self.settings.max_rides.max(1);
        // Earliest arrival by vehicle and on foot, overall and in the previous round.
        let mut best_v = vec![INF; n];
        let mut best_f = vec![INF; n];
        let mut prev_v = vec![INF; n];
        let mut prev_f = vec![INF; n];
        let mut marked = vec![false; n];
        for (i, s) in self.stops.iter().enumerate() {
            let d = self.dist((s.x, s.y), oxy);
            if s.usable && d <= self.settings.max_access_m {
                let a = t0 + self.settings.walk_s(d);
                prev_f[i] = a;
                best_f[i] = a;
                marked[i] = true;
            }
        }
        for k in 1..=k_max {
            let mut scan: HashMap<usize, usize> = HashMap::new();
            for p in (0..n).filter(|&p| marked[p]) {
                for &(r, i) in &self.stop_routes[p] {
                    scan.entry(r).and_modify(|e| *e = (*e).min(i)).or_insert(i);
                }
            }
            marked.iter_mut().for_each(|m| *m = false);
            let mut cur_v = vec![INF; n];
            let mut cur_f = vec![INF; n];
            let mut improved = Vec::new();
            for (r, start) in scan {
                let route = &self.routes[r];
                let mut cur: Option<usize> = None;
                for i in start..route.stops.len() {
                    let p = route.stops[i];
                    if let Some(t) = cur {
                        let trip = &route.trips[t];
                        let a = trip.arr[i];
                        if trip.alight[i] && a < best_v[p] {
                            cur_v[p] = a;
                            best_v[p] = a;
                            improved.push(p);
                        }
                    }
                    let from_vehicle = if k > 1 && prev_v[p] != INF && self.stops[p].change_s != INF
                    {
                        prev_v[p].saturating_add(self.stops[p].change_s)
                    } else {
                        INF
                    };
                    let ready = prev_f[p].min(from_vehicle);
                    if ready == INF {
                        continue;
                    }
                    if let Some(t) = cur {
                        if route.trips[t].dep[i] < ready {
                            continue;
                        }
                    }
                    let mut j = route.trips.partition_point(|t| t.dep[i] < ready);
                    while j < route.trips.len() && !route.trips[j].board[i] {
                        j += 1;
                    }
                    if j < route.trips.len() && cur.is_none_or(|t| j < t) {
                        cur = Some(j);
                    }
                }
            }
            improved.sort_unstable();
            improved.dedup();
            for &p in &improved {
                marked[p] = true;
                for f in &self.footpaths[p] {
                    let a = cur_v[p].saturating_add(f.dur);
                    if a < best_f[f.to]
                        && a < best_v[f.to].saturating_add(self.stops[f.to].change_s)
                    {
                        cur_f[f.to] = a;
                        best_f[f.to] = a;
                        marked[f.to] = true;
                    }
                }
            }
            prev_v = cur_v;
            prev_f = cur_f;
            if !marked.iter().any(|&m| m) {
                break;
            }
        }
        (0..n)
            .map(|i| {
                let a = best_v[i].min(best_f[i]);
                (a != INF).then_some(a)
            })
            .collect()
    }

    /// Purpose: the stop ids in the order [`Planner::reach`] answers.
    pub fn stop_ids(&self) -> Vec<String> {
        self.stops
            .iter()
            .map(|s| s.place.stop_id.clone().unwrap_or_default())
            .collect()
    }

    /// Purpose: walk back from a vehicle arrival at `p` in round `k` to the origin.
    /// Output: legs without waits, in travel order (times of walks are filled by `timed`).
    #[allow(clippy::too_many_arguments)]
    fn reconstruct(
        &self,
        mut k: usize,
        mut p: usize,
        tau_v: &[Vec<u32>],
        lab_v: &[Vec<VLabel>],
        lab_f: &[Vec<FLabel>],
        origin: &Place,
        routed: Option<&Routed>,
    ) -> Vec<Leg> {
        let mut legs = Vec::new();
        let mut on_foot = false;
        let mut guaranteed_next = false;
        loop {
            if on_foot {
                match lab_f[k][p] {
                    FLabel::Access { dur, walk_m } => {
                        legs.push(Leg::Walk {
                            kind: WalkKind::Access,
                            from: origin.clone(),
                            to: self.stops[p].place.clone(),
                            start_s: 0,
                            end_s: dur,
                            distance_m: walk_m,
                        });
                        break;
                    }
                    FLabel::Park {
                        dur,
                        m,
                        park_s,
                        mode,
                    } => {
                        legs.push(Leg::ParkRide {
                            mode,
                            from: origin.clone(),
                            to: self.stops[p].place.clone(),
                            start_s: 0,
                            end_s: dur,
                            distance_m: m,
                            park_s,
                        });
                        break;
                    }
                    FLabel::Walk { from, foot } => {
                        let f = self.footpaths[from][foot];
                        let (dur, walk_m) = self.foot_walk(from, &f, routed);
                        let start = tau_v[k][from];
                        legs.push(Leg::Walk {
                            kind: WalkKind::Transfer,
                            from: self.stops[from].place.clone(),
                            to: self.stops[p].place.clone(),
                            start_s: start,
                            end_s: start + dur,
                            distance_m: walk_m,
                        });
                        guaranteed_next = f.guaranteed;
                        p = from;
                        on_foot = false;
                    }
                    FLabel::None => break,
                }
                continue;
            }
            let VLabel::Ride {
                route,
                trip,
                board,
                alight,
                from_foot,
            } = lab_v[k][p]
            else {
                break;
            };
            let r = &self.routes[route as usize];
            let t = &r.trips[trip as usize];
            let line = &self.lines[t.route];
            let (b, a) = (board as usize, alight as usize);
            let bp = r.stops[b];
            // Patch the guarantee of the ride boarded after this one (legs are pushed backwards).
            if let Some(Leg::Ride { guaranteed, .. }) = legs
                .iter_mut()
                .rev()
                .find(|l| matches!(l, Leg::Ride { .. }))
            {
                *guaranteed = *guaranteed || guaranteed_next;
            }
            guaranteed_next = false;
            legs.push(Leg::Ride {
                route_id: line.route_id.clone(),
                route_short_name: line.route_short_name.clone(),
                mode: line.mode.clone(),
                route_color: line.route_color.clone(),
                trip_id: t.trip_id.clone(),
                from: self.stops[bp].place.clone(),
                to: self.stops[p].place.clone(),
                start_s: t.dep[b],
                end_s: t.arr[a],
                intermediate_stops: (a - b - 1) as u32,
                guaranteed: false,
            });
            if !from_foot {
                guaranteed_next = self.stops[bp].change_guaranteed;
            }
            k -= 1;
            p = bp;
            on_foot = from_foot;
        }
        if let Some(Leg::Ride { guaranteed, .. }) = legs
            .iter_mut()
            .rev()
            .find(|l| matches!(l, Leg::Ride { .. }))
        {
            *guaranteed = *guaranteed || guaranteed_next;
        }
        legs.reverse();
        // The first ride is never "guaranteed": there is no feeder.
        if let Some(Leg::Ride { guaranteed, .. }) =
            legs.iter_mut().find(|l| matches!(l, Leg::Ride { .. }))
        {
            *guaranteed = false;
        }
        legs
    }

    /// Purpose: give the access walk its real times and insert the waits before each ride.
    fn timed(&self, t0: u32, legs: Vec<Leg>) -> Journey {
        let mut out: Vec<Leg> = Vec::with_capacity(legs.len() * 2);
        let mut clock = t0;
        let mut rides = 0;
        for mut l in legs {
            if let Leg::Walk {
                kind: WalkKind::Access,
                start_s,
                end_s,
                ..
            }
            | Leg::ParkRide { start_s, end_s, .. } = &mut l
            {
                let d = *end_s - *start_s;
                *start_s = clock;
                *end_s = clock + d;
            }
            if let Leg::Ride { start_s, from, .. } = &l {
                if *start_s > clock {
                    out.push(Leg::Wait {
                        kind: if rides == 0 {
                            WaitKind::Initial
                        } else {
                            WaitKind::Transfer
                        },
                        at: from.clone(),
                        start_s: clock,
                        end_s: *start_s,
                    });
                }
                rides += 1;
            }
            clock = l.end_s();
            out.push(l);
        }
        Journey::from_legs(t0, t0, out)
    }
}
