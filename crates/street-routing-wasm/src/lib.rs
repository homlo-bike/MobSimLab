//! WebAssembly bindings of `street-routing` for the map editor.
//!
//! The editor owns one [`StreetLineEditor`]. Street data arrives tile by tile as the planner
//! moves the map ([`StreetLineEditor::add_osm`] then [`StreetLineEditor::rebuild`]); every edit
//! returns the whole line view as JSON (see `street_routing::LineView`). Routing runs in the
//! browser, so dragging a point re-routes instantly, and it is the same code the simulation
//! worker uses.

use engine_msg::{js_error, msg};
use std::collections::HashMap;
use street_routing::access::{MatrixRequest, PtalRequest, ReachCountRequest};
use street_routing::closures::{bus_closures, Closed};
use street_routing::geo::LocalProjection;
use street_routing::line::{PointKind, StopDesign, StreetLine};
use street_routing::osm::OsmData;
use street_routing::walk::{
    apply_junction_signals, stop_spacing, CoverageRequest, JunctionSignals, NetworkProfile,
    SpacingRequest, StopPoint, SuggestRequest, WalkGraph, WalkSettings,
};
use street_routing::{
    apply_setups,
    junctions::{apply_junction_setups, JunctionSetup},
    parse_osm_xml, DelayShares, Mode, RoadGraph, RoutingRules, StreetSetup, VehicleProfile,
};
use wasm_bindgen::prelude::*;

fn kind(s: &str) -> Result<PointKind, JsError> {
    match s {
        "via" => Ok(PointKind::Via),
        "stop" => Ok(PointKind::Stop),
        "end_stop" => Ok(PointKind::EndStop),
        _ => Err(JsError::new(&format!("unknown point kind {s}"))),
    }
}

fn not_ready() -> JsError {
    JsError::new(
        "Streets for this area are still loading. Zoom in to street level and wait a moment.",
    )
}

/// Street line editor state: the streets loaded so far plus the line being drawn.
#[wasm_bindgen]
pub struct StreetLineEditor {
    data: OsmData,
    proj: Option<LocalProjection>,
    graph: Option<RoadGraph>,
    /// The same streets without the setups, built only when the setups close streets to buses: the
    /// line is routed on it as well, to say where it now goes round a closed street.
    free_graph: Option<RoadGraph>,
    /// What the setups close to buses, by OSM way.
    closed: HashMap<i64, Closed>,
    line: StreetLine,
    setups: Vec<StreetSetup>,
    delays: DelayShares,
    /// The planner's junction setups from the GIS tab: lights, stop signs, priority crossings.
    junctions: Vec<JunctionSetup>,
    /// Language of the street names (`name:<lang>`); empty: the local `name`.
    language: String,
}

impl Default for StreetLineEditor {
    fn default() -> Self {
        Self::new()
    }
}

#[wasm_bindgen]
impl StreetLineEditor {
    /// Purpose: empty editor with a 12 m bus and default project rules.
    #[wasm_bindgen(constructor)]
    pub fn new() -> StreetLineEditor {
        Self {
            data: OsmData::default(),
            proj: None,
            graph: None,
            free_graph: None,
            closed: HashMap::new(),
            setups: Vec::new(),
            delays: DelayShares::default(),
            junctions: Vec::new(),
            language: String::new(),
            line: StreetLine::new(
                VehicleProfile::default_for(Mode::Bus),
                RoutingRules::default(),
            ),
        }
    }

    /// Purpose: add streets (OSM XML for one tile) to the network. Call `rebuild` afterwards.
    pub fn add_osm(&mut self, osm_xml: &str) -> Result<(), JsValue> {
        let mut d = parse_osm_xml(osm_xml).map_err(|e| js_error(&e))?;
        street_routing::osm::prefer_language(&mut d, &self.language);
        self.data.merge(d);
        Ok(())
    }

    /// Purpose: name streets, and the stops named after them, in a language where OSM has it (`name:en`).
    /// Side effects: applies to the streets added afterwards.
    pub fn set_language(&mut self, lang: &str) {
        self.language = lang.to_string();
    }

    /// Purpose: rebuild the road network from all streets added so far and re-route the line.
    /// Output: the view, or an error when no street usable by buses has been loaded yet.
    pub fn rebuild(&mut self) -> Result<String, JsValue> {
        let g = if self.setups.is_empty() && self.junctions.is_empty() {
            RoadGraph::from_osm_with_delays(&self.data, self.proj, &self.delays)
        } else {
            let mut data = self.data.clone();
            apply_setups(&mut data, &self.setups);
            apply_junction_setups(&mut data, &self.junctions);
            RoadGraph::from_osm_with_delays(&data, self.proj, &self.delays)
        }
        .map_err(|e| js_error(&e))?;
        self.proj = Some(g.proj);
        self.closed = bus_closures(&self.data, &self.setups);
        self.free_graph = if self.closed.is_empty() {
            None
        } else {
            RoadGraph::from_osm_with_delays(&self.data, Some(g.proj), &self.delays).ok()
        };
        self.line.rebuild(&g);
        self.graph = Some(g);
        Ok(self.view())
    }

    /// Purpose: set the planner's street setups from the GIS tab (JSON list of `StreetSetup`).
    /// Output: the view, re-routed on the changed streets when a network is loaded.
    /// Side effects: every later rebuild applies them.
    pub fn set_street_setups(&mut self, json: &str) -> Result<String, JsValue> {
        self.setups = serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))?;
        if self.graph.is_some() {
            return self.rebuild();
        }
        Ok(self.view())
    }

    /// Purpose: set the planner's junction setups from the GIS tab (JSON list of `JunctionSetup`):
    /// traffic lights, stop signs and priority crossings, whose expected waits go into running times.
    /// Output: the view, re-routed when a network is loaded. Side effects: every later rebuild applies them.
    pub fn set_junctions(&mut self, json: &str) -> Result<String, JsValue> {
        self.junctions = serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))?;
        if self.graph.is_some() {
            return self.rebuild();
        }
        Ok(self.view())
    }

    /// Purpose: set the expected waits at junctions (JSON `JunctionWaits`: `signals_s`, `stop_s`,
    /// `all_way_stop_s`, `zebra_s`, `zebra_person_s`, `people_per_hour`; missing values take the
    /// library's). Output: the view with the running times worked out again.
    pub fn set_junction_waits(&mut self, json: &str) -> Result<String, JsValue> {
        self.line.junction_waits =
            serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))?;
        Ok(self.view())
    }

    /// Purpose: set the project's delays in traffic (JSON `DelayShares`: `mixed_traffic`,
    /// `bus_lane`, shares of the free-flow running time; missing values take the library's).
    /// Output: the view, re-routed when a network is loaded. Side effects: every later rebuild
    /// uses them.
    pub fn set_delay_shares(&mut self, json: &str) -> Result<String, JsValue> {
        let d: DelayShares =
            serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))?;
        if d == self.delays {
            return Ok(self.view());
        }
        self.delays = d;
        if self.graph.is_some() {
            return self.rebuild();
        }
        Ok(self.view())
    }

    /// Purpose: whether a road network is loaded.
    pub fn ready(&self) -> bool {
        self.graph.is_some()
    }

    /// Purpose: set vehicle and project rules from JSON (`VehicleProfile`, `RoutingRules`); re-routes everything.
    pub fn set_settings(
        &mut self,
        profile_json: &str,
        rules_json: &str,
    ) -> Result<String, JsValue> {
        let profile: VehicleProfile =
            serde_json::from_str(profile_json).map_err(|e| JsError::new(&e.to_string()))?;
        self.line.rules =
            serde_json::from_str(rules_json).map_err(|e| JsError::new(&e.to_string()))?;
        match &self.graph {
            Some(g) => self.line.set_profile(g, profile),
            None => self.line.profile = profile,
        }
        Ok(self.view())
    }

    /// Purpose: default vehicle for a mode (`bus`, `brt`, `trolleybus`, `intercity_bus`) as JSON.
    pub fn default_profile(mode: &str) -> Result<String, JsValue> {
        let m: Mode = serde_json::from_str(&format!("\"{mode}\""))
            .map_err(|e| JsError::new(&e.to_string()))?;
        Ok(serde_json::to_string(&VehicleProfile::default_for(m)).unwrap_or_default())
    }

    /// Purpose: default project rules as JSON.
    pub fn default_rules() -> String {
        serde_json::to_string(&RoutingRules::default()).unwrap_or_default()
    }

    /// Purpose: level crossings with railways from the railway tool's track topology export,
    /// with timetable closures (`rail-plan`'s level crossing closures) or `""` for the service
    /// assumed in the topology. Every crossing a leg passes adds its expected wait to the
    /// running time. An empty topology string removes them. Returns the view.
    pub fn set_level_crossings(
        &mut self,
        topology_json: &str,
        closures_json: &str,
    ) -> Result<String, JsValue> {
        self.line.level_crossings = if topology_json.trim().is_empty() {
            Vec::new()
        } else {
            street_routing::crossings::from_topology(topology_json, closures_json)
                .map_err(|e| JsError::new(&e))?
        };
        Ok(self.view())
    }

    /// Purpose: insert a point at circuit position `seq` (`seq >= count` appends). Returns the view.
    pub fn insert_point(
        &mut self,
        seq: usize,
        lon: f64,
        lat: f64,
        point_kind: &str,
    ) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(not_ready)?;
        self.line.insert_point(g, seq, lon, lat, kind(point_kind)?);
        Ok(self.view())
    }

    /// Purpose: move a point. Returns the view.
    pub fn move_point(&mut self, id: u32, lon: f64, lat: f64) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(not_ready)?;
        self.line
            .move_point(g, id, lon, lat)
            .map_err(|e| js_error(&e))?;
        Ok(self.view())
    }

    /// Purpose: put a stop on the other sidewalk of its street. Returns the view.
    pub fn switch_side(&mut self, id: u32) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(not_ready)?;
        self.line.switch_side(g, id).map_err(|e| js_error(&e))?;
        Ok(self.view())
    }

    /// Purpose: metres the circuit would gain (positive) or save (negative) with the stop on the
    /// other sidewalk; NaN when that cannot be worked out.
    pub fn side_cost(&self, id: u32) -> f64 {
        self.graph
            .as_ref()
            .and_then(|g| self.line.side_cost_m(g, id))
            .unwrap_or(f64::NAN)
    }

    /// Purpose: delete a point. Returns the view.
    pub fn delete_point(&mut self, id: u32) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(not_ready)?;
        self.line.delete_point(g, id).map_err(|e| js_error(&e))?;
        Ok(self.view())
    }

    /// Purpose: delete every point (the depot stays). Returns the view.
    pub fn clear(&mut self) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(not_ready)?;
        let ids: Vec<u32> = self.line.view(g).points.iter().map(|p| p.id).collect();
        for id in ids {
            self.line.delete_point(g, id).map_err(|e| js_error(&e))?;
        }
        Ok(self.view())
    }

    /// Purpose: set a point's kind (`via`, `stop`, `end_stop`). Returns the view.
    pub fn set_kind(&mut self, id: u32, point_kind: &str) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(not_ready)?;
        self.line
            .set_kind(g, id, kind(point_kind)?)
            .map_err(|e| js_error(&e))?;
        Ok(self.view())
    }

    /// Purpose: set how a stop is built (`curbside` or `bay`). Returns the view.
    pub fn set_design(&mut self, id: u32, design: &str) -> Result<String, JsValue> {
        let d = match design {
            "curbside" => StopDesign::Curbside,
            "bay" => StopDesign::Bay,
            _ => return Err(JsError::new(&format!("unknown stop design {design}")).into()),
        };
        self.line.set_design(id, d).map_err(|e| js_error(&e))?;
        Ok(self.view())
    }

    /// Purpose: set or clear (empty string) a point's name. Returns the view.
    pub fn set_name(&mut self, id: u32, name: &str) -> Result<String, JsValue> {
        self.line
            .set_name(id, Some(name.to_string()))
            .map_err(|e| js_error(&e))?;
        Ok(self.view())
    }

    /// Purpose: place the depot gate. Returns the view.
    pub fn set_depot(&mut self, lon: f64, lat: f64) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(not_ready)?;
        self.line.set_depot(g, Some((lon, lat)));
        Ok(self.view())
    }

    /// Purpose: use a shared depot by its gates: `exits_json` and `entrances_json` are lists of
    /// [lon, lat]; pull-out leaves by the quickest exit, pull-in comes in by the quickest entrance.
    /// Returns the view.
    pub fn set_depot_gates(
        &mut self,
        exits_json: &str,
        entrances_json: &str,
    ) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(not_ready)?;
        let parse = |j: &str| -> Result<Vec<(f64, f64)>, JsError> {
            let v: Vec<[f64; 2]> =
                serde_json::from_str(j).map_err(|e| JsError::new(&e.to_string()))?;
            Ok(v.into_iter().map(|p| (p[0], p[1])).collect())
        };
        self.line
            .set_depot_gates(g, &parse(exits_json)?, &parse(entrances_json)?);
        Ok(self.view())
    }

    /// Purpose: the dead run on the streets from each of several depots to this line (`depots_json`: a
    /// list of `{id, exits: [[lon, lat]]}`): JSON list of `{depot, length_m}` in the same order, `length_m`
    /// null where no way was found; an empty list before the streets are loaded.
    pub fn depot_dead_runs(&self, depots_json: &str) -> Result<String, JsValue> {
        let Some(g) = self.graph.as_ref() else {
            return Ok("[]".to_string());
        };
        let depots: Vec<street_routing::line::DepotGates> =
            serde_json::from_str(depots_json).map_err(|e| JsError::new(&e.to_string()))?;
        serde_json::to_string(&self.line.depot_dead_runs(g, &depots))
            .map_err(|e| JsError::new(&e.to_string()).into())
    }

    /// Purpose: remove the depot. Returns the view.
    pub fn clear_depot(&mut self) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(not_ready)?;
        self.line.set_depot(g, None);
        Ok(self.view())
    }

    /// Purpose: re-choose travel directions for the shortest whole circuit. Returns the view.
    pub fn optimise(&mut self) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(not_ready)?;
        self.line.reroute_all(g);
        Ok(self.view())
    }

    /// Purpose: roads usable by the current vehicle as GeoJSON (see `RoadGraph::usable_roads_geojson`).
    pub fn usable_roads(&self) -> String {
        match &self.graph {
            Some(g) => g.usable_roads_geojson(&self.line.profile),
            None => r#"{"type":"FeatureCollection","features":[]}"#.to_string(),
        }
    }

    /// Purpose: the route of a short turn from point `from` to point `to` (ids), as a leg view in JSON; "null" when
    /// the streets are not loaded or a point is not on the line.
    pub fn turn_leg(&self, from: u32, to: u32) -> String {
        match &self.graph {
            Some(g) => serde_json::to_string(&self.line.turn_leg(g, from, to))
                .unwrap_or_else(|_| "null".into()),
            None => "null".to_string(),
        }
    }

    /// Purpose: current line view as JSON (an empty line before streets are loaded).
    pub fn view(&self) -> String {
        match &self.graph {
            Some(g) => {
                let mut v = self.line.view(g);
                if let Some(free) = &self.free_graph {
                    self.line.mark_setup_closures(&mut v, g, free, &self.closed);
                }
                serde_json::to_string(&v).unwrap_or_default()
            }
            None => r#"{"points":[],"legs":[],"directions":[],"station_groups":[],"depot":null,"depot_trips":[],"issues":[],"length_m":0,"time_s":0,"traffic_delay_s":0,"mixed_traffic_m":0,"bus_lane_m":0,"mixed_streets":[],"level_crossings":[],"crossing_wait_s":0,"junction_waits":{"signals":0,"stops":0,"all_way_stops":0,"zebras":0,"wait_s":0}}"#.to_string(),
        }
    }
}

/// Purpose: the streets of one OSM XML tile that the GIS tab can set up (JSON list of
/// `street_routing::setup::StreetInfo`: shape, class, lanes, width, bus and bike lanes, tram rails).
#[wasm_bindgen]
pub fn street_infos(osm_xml: &str) -> Result<String, JsValue> {
    let d = parse_osm_xml(osm_xml).map_err(|e| js_error(&e))?;
    Ok(
        serde_json::to_string(&street_routing::setup::street_infos(&d))
            .map_err(|e| JsError::new(&e.to_string()))?,
    )
}

/// Walk network analysis (ADR-0035): 15-minute walk coverage, SDG 11.2.1, catchments and stop spacing
/// along the walk network. The API runs it (WebAssembly for Node) for the agent tools; the map editor
/// can run the same code for live layers.
#[wasm_bindgen]
pub struct WalkAnalysis {
    data: OsmData,
    graph: Option<WalkGraph>,
    profile: NetworkProfile,
    junctions: Vec<JunctionSignals>,
}

impl Default for WalkAnalysis {
    fn default() -> Self {
        Self::new()
    }
}

fn parse_json<T: serde::de::DeserializeOwned>(what: &str, json: &str) -> Result<T, JsError> {
    serde_json::from_str(json).map_err(|e| JsError::new(&format!("invalid {what}: {e}")))
}

#[wasm_bindgen]
impl WalkAnalysis {
    /// Purpose: empty analysis with no walk network loaded.
    #[wasm_bindgen(constructor)]
    pub fn new() -> WalkAnalysis {
        Self {
            data: OsmData::default(),
            graph: None,
            profile: NetworkProfile::Walk,
            junctions: Vec::new(),
        }
    }

    /// Purpose: build the next graph from walkable ways (`walk`, the default) or from ways open to
    /// bicycles (`cycle`, for the 15-minute city by bicycle). Call before `build`.
    pub fn set_profile(&mut self, profile: &str) -> Result<(), JsValue> {
        self.profile = parse_json("profile", &format!("\"{profile}\""))?;
        Ok(())
    }

    /// Purpose: add walkable ways (OSM XML for one tile). Call `build` after a batch.
    pub fn add_osm(&mut self, osm_xml: &str) -> Result<(), JsValue> {
        let d = parse_osm_xml(osm_xml).map_err(|e| js_error(&e))?;
        self.data.merge(d);
        Ok(())
    }

    /// Purpose: the planner's junction setup (JSON list of `JunctionSignals`: OSM `nodes`, `signals`):
    /// junctions given traffic lights or without them. Applies from the next `build`.
    pub fn set_junctions(&mut self, json: &str) -> Result<(), JsValue> {
        self.junctions = parse_json("junction setup", json)?;
        Ok(())
    }

    /// Purpose: build the walk graph from everything added so far, with the junction setup applied.
    /// Output: an error when no walkable way has been loaded.
    pub fn build(&mut self) -> Result<(), JsValue> {
        let proj = self.graph.as_ref().map(|g| g.proj);
        let graph = if self.junctions.is_empty() {
            WalkGraph::from_osm_profile(&self.data, proj, self.profile)
        } else {
            let mut data = self.data.clone();
            apply_junction_signals(&mut data, &self.junctions);
            WalkGraph::from_osm_profile(&data, proj, self.profile)
        };
        self.graph = Some(graph.map_err(|e| js_error(&e))?);
        Ok(())
    }

    /// Purpose: whether a walk graph is built.
    pub fn ready(&self) -> bool {
        self.graph.is_some()
    }

    /// Purpose: the points to take ground heights at for walks on slopes: the middle of every square
    /// cell of `cell_m` metres that holds a node of the built graph. Output: JSON list of `[lon, lat]`.
    pub fn height_cells(&self, cell_m: f64) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(no_walk_graph)?;
        Ok(serde_json::to_string(&g.height_cells(cell_m)).unwrap_or_default())
    }

    /// Purpose: give the built graph its ground heights (JSON list, one per `height_cells` point in
    /// that order, `null` where unknown), so walks are timed on their slopes. Applies until the next
    /// `build`. Output: how many nodes got a height.
    pub fn set_heights(&mut self, cell_m: f64, heights_json: &str) -> Result<usize, JsValue> {
        let g = self.graph.as_mut().ok_or_else(no_walk_graph)?;
        let heights: Vec<Option<f64>> = parse_json("heights", heights_json)?;
        g.set_cell_heights(cell_m, &heights)
            .map_err(|e| JsError::new(&e).into())
    }

    /// Purpose: answer a coverage question (JSON `walk::CoverageRequest`). Output: JSON `CoverageResult`.
    pub fn coverage(&self, request_json: &str) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(no_walk_graph)?;
        let req: CoverageRequest = parse_json("coverage request", request_json)?;
        Ok(serde_json::to_string(&g.coverage(&req)).unwrap_or_default())
    }

    /// Purpose: walk network coloured by minutes to the nearest stop, as GeoJSON.
    /// Inputs: stops (JSON list of `StopPoint`), the largest minutes to include, settings (JSON).
    pub fn catchment(
        &self,
        stops_json: &str,
        max_minutes: f64,
        settings_json: &str,
    ) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(no_walk_graph)?;
        let stops: Vec<StopPoint> = parse_json("stops", stops_json)?;
        let settings: WalkSettings = parse_json("settings", settings_json)?;
        Ok(g.catchment_geojson(&stops, max_minutes, &settings))
    }

    /// Purpose: the quickest walks between one point and several others, with their paths (journey
    /// planner). Inputs: the point, the others as JSON `[[lon, lat], ...]`, whether people walk away
    /// from the point, the longest walk in seconds, settings (JSON).
    /// Output: JSON list of `walk::WalkPath` or `null` per other point.
    pub fn walk_paths(
        &self,
        lon: f64,
        lat: f64,
        others_json: &str,
        away: bool,
        limit_s: f64,
        settings_json: &str,
    ) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(no_walk_graph)?;
        let others: Vec<[f64; 2]> = parse_json("points", others_json)?;
        let settings: WalkSettings = parse_json("settings", settings_json)?;
        Ok(
            serde_json::to_string(&g.walk_paths([lon, lat], &others, away, limit_s, &settings))
                .unwrap_or_default(),
        )
    }

    /// Purpose: suggest new stop locations (JSON `walk::SuggestRequest`). Output: JSON `SuggestResult`.
    pub fn suggest_stops(&self, request_json: &str) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(no_walk_graph)?;
        let req: SuggestRequest = parse_json("suggestion request", request_json)?;
        Ok(serde_json::to_string(&g.suggest_stops(&req)).unwrap_or_default())
    }

    /// Purpose: TfL PTAL on the walk network (JSON `access::PtalRequest`). Output: JSON `PtalResult`.
    pub fn ptal(&self, request_json: &str) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(no_walk_graph)?;
        let req: PtalRequest = parse_json("PTAL request", request_json)?;
        Ok(serde_json::to_string(&g.ptal(&req)).unwrap_or_default())
    }

    /// Purpose: destinations per category within a time limit of each origin (JSON
    /// `access::ReachCountRequest`). Output: JSON `ReachCountResult`.
    pub fn reach_counts(&self, request_json: &str) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(no_walk_graph)?;
        let req: ReachCountRequest = parse_json("destination request", request_json)?;
        Ok(serde_json::to_string(&g.reach_counts(&req)).unwrap_or_default())
    }

    /// Purpose: sparse travel-cost matrix (JSON `access::MatrixRequest`). Output: JSON `MatrixResult`.
    pub fn matrix(&self, request_json: &str) -> Result<String, JsValue> {
        let g = self.graph.as_ref().ok_or_else(no_walk_graph)?;
        let req: MatrixRequest = parse_json("matrix request", request_json)?;
        Ok(serde_json::to_string(&g.matrix(&req)).unwrap_or_default())
    }

    /// Purpose: stop spacing along a route and on foot (JSON `walk::SpacingRequest`).
    /// Works without a walk graph (then `walk_m` is empty). Output: JSON `SpacingResult`.
    pub fn spacing(&self, request_json: &str) -> Result<String, JsValue> {
        let req: SpacingRequest = parse_json("spacing request", request_json)?;
        Ok(serde_json::to_string(&stop_spacing(&req, self.graph.as_ref())).unwrap_or_default())
    }
}

fn no_walk_graph() -> JsValue {
    js_error(&msg!("street.error.no_walk_network"))
}
