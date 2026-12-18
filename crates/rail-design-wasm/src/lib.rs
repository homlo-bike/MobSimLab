//! WebAssembly bindings of `rail-design` for the railway editor.
//!
//! The editor keeps the design document (stations, tracks, switches) and sends it after every
//! edit to [`RailDesigner::build`], which returns the map layers, edit handles, summaries and
//! checks as JSON (see `rail_design::view`). Geometry runs in the browser, so dragging a point
//! refits the curves at once, with the same code the simulation will use.
//!
//! The editor also passes the street tiles on screen (OSM XML from the API, the same tiles the
//! street line tool uses) to [`RailDesigner::add_street_tile`], so the build finds level
//! crossings with the streets, and the railway tiles to [`RailDesigner::add_rail_tile`], so new
//! track can join the existing railways. The planner's street setups from the GIS tab
//! ([`RailDesigner::set_street_setups`]) are applied over the OSM tags, so a street set up with a
//! separated tram lane is built as one.

use engine_msg::js_error;
use rail_design::design::build_geometry;
use rail_design::existing::{nearest_on, rail_from_osm, ExistingRail};
use rail_design::geom::{nearest, P2};
use rail_design::params::SwitchChoice;
use rail_design::proj::LocalTm;
use rail_design::street::{street_from_osm, Street};
use rail_design::terrain::Terrain;
use rail_design::{build_with_choice, Design, Network, RailMode};
use std::cell::OnceCell;
use std::collections::{BTreeMap, HashMap};
use street_routing::osm::Tags;
use street_routing::StreetSetup;
use wasm_bindgen::prelude::*;

fn mode(s: &str) -> Result<RailMode, JsError> {
    serde_json::from_value(serde_json::Value::String(s.into()))
        .map_err(|_| JsError::new(&format!("unknown rail mode {s}")))
}

/// Purpose: the railways of OSM XML, each way with its node ids.
fn rails_from_xml(xml: &str) -> Result<Vec<ExistingRail>, JsValue> {
    rails_with_features(xml, &mut rail_design::takeover_plan::OsmFeatures::default())
}

/// Purpose: the existing railways of an OSM XML railway tile, reading its stations, platforms
/// and switches into `features` on the way.
fn rails_with_features(
    xml: &str,
    features: &mut rail_design::takeover_plan::OsmFeatures,
) -> Result<Vec<ExistingRail>, JsValue> {
    let data = street_routing::osm::parse_osm_xml(xml).map_err(|e| js_error(&e))?;
    let nodes: HashMap<i64, [f64; 2]> = data.nodes.iter().map(|n| (n.id, [n.lon, n.lat])).collect();
    for n in &data.nodes {
        if n.tags.contains_key("railway") {
            features.add(n.id, true, &n.tags, &[[n.lon, n.lat]]);
        }
    }
    Ok(data
        .ways
        .iter()
        .filter_map(|w| {
            let (ids, coords): (Vec<i64>, Vec<[f64; 2]>) = w
                .nodes
                .iter()
                .filter_map(|n| nodes.get(n).map(|c| (*n, *c)))
                .unzip();
            features.add(w.id, false, &w.tags, &coords);
            let mut r = rail_from_osm(w.id, &w.tags, coords)?;
            r.nodes = ids;
            Some(r)
        })
        .collect())
}

fn js(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

/// Railway editor engine: holds the last built design for queries.
#[wasm_bindgen]
pub struct RailDesigner {
    design: Option<Design>,
    /// OSM tags and shape per street way, as loaded.
    streets: BTreeMap<i64, (Tags, Vec<[f64; 2]>)>,
    setups: Vec<StreetSetup>,
    street_list: Vec<Street>,
    rails: BTreeMap<i64, ExistingRail>,
    rail_list: Vec<ExistingRail>,
    /// Stations, platforms and switches of the railway tiles, for taking them over.
    osm_features: rail_design::takeover_plan::OsmFeatures,
    values: BTreeMap<String, f64>,
    switch_choice: SwitchChoice,
    terrain: Terrain,
    /// The topology of the last build as JSON, worked out on first use: publishing every day type
    /// and checking station pairs would otherwise export it again each time (bug 21).
    topology_json: OnceCell<String>,
    /// The operations model of the last build for checking station pairs, compiled on first use:
    /// compiling it for each pair made the railway check take minutes on a national network.
    reach_model: OnceCell<Result<rail_model::Model, engine_msg::Msg>>,
    /// What the last build drew, so the next one draws only what changed.
    view_cache: rail_design::view::ViewCache,
    /// The view cache of part builds ([`RailDesigner::build_part_quick`]): one of their own, so a part
    /// does not make the whole build's cache forget the coordinates of every track outside it.
    part_cache: rail_design::view::ViewCache,
}

impl Default for RailDesigner {
    fn default() -> Self {
        Self::new()
    }
}

#[wasm_bindgen]
impl RailDesigner {
    /// Purpose: an engine with nothing built yet.
    #[wasm_bindgen(constructor)]
    pub fn new() -> RailDesigner {
        Self {
            design: None,
            streets: BTreeMap::new(),
            setups: Vec::new(),
            street_list: Vec::new(),
            rails: BTreeMap::new(),
            rail_list: Vec::new(),
            osm_features: Default::default(),
            values: BTreeMap::new(),
            switch_choice: SwitchChoice::default(),
            terrain: Terrain::new(),
            topology_json: OnceCell::new(),
            reach_model: OnceCell::new(),
            view_cache: rail_design::view::ViewCache::default(),
            part_cache: rail_design::view::ViewCache::default(),
        }
    }

    /// Purpose: set design values the project's preferences change (JSON object by design value
    /// name for every mode, for example `{"street_mixed_traffic_delay_share": 0.3}`, or by
    /// `<mode>.<name>` for one mode, for example `{"tram.min_radius_m": 25}`). Text values set the
    /// text fields, for example `{"tram.electrification": "ocl-600v-dc"}`.
    /// Side effects: the next build uses them.
    pub fn set_values(&mut self, json: &str) -> Result<(), JsError> {
        let all: BTreeMap<String, serde_json::Value> = serde_json::from_str(json).map_err(js)?;
        self.values = all
            .iter()
            .filter_map(|(k, v)| v.as_f64().map(|n| (k.clone(), n)))
            .collect();
        self.switch_choice.texts = all
            .into_iter()
            .filter_map(|(k, v)| v.as_str().map(|t| (k, t.to_string())))
            .collect();
        Ok(())
    }

    /// Purpose: set the project's choice from the switches and crossings catalogue (JSON
    /// `{"off": [ids], "default_turnout": {"tram": id}}`).
    /// Side effects: the next build offers only the elements the project uses.
    pub fn set_switch_choice(&mut self, json: &str) -> Result<(), JsError> {
        let texts = std::mem::take(&mut self.switch_choice.texts);
        self.switch_choice = serde_json::from_str(json).map_err(js)?;
        // The text values come with the other design values (`set_values`).
        self.switch_choice.texts = texts;
        Ok(())
    }

    /// Purpose: build the design from the document (JSON) and return the view (JSON).
    /// `draft` is the id of a track still being drawn (0 for none).
    pub fn build(&mut self, doc: &str, draft: u32) -> Result<String, JsError> {
        Ok(self.build_view(doc, draft, false, true)?.json())
    }

    /// Purpose: [`RailDesigner::build`] of the geometry only, without the checks, terrain profiles,
    /// street running and level crossings (`rail_design::design::build_geometry`): what the editor
    /// shows while something is dragged or a track is drawn, followed by a full build.
    pub fn build_quick(&mut self, doc: &str, draft: u32) -> Result<String, JsError> {
        Ok(self.build_view(doc, draft, true, true)?.json())
    }

    /// Purpose: [`RailDesigner::build`] with the view in parts, for an editor that redraws only
    /// what changed: the view's JSON text before and after the value of its `layers` member, then
    /// for each layer its name and its GeoJSON features as JSON text, one feature per line.
    pub fn build_parts(&mut self, doc: &str, draft: u32) -> Result<Vec<String>, JsError> {
        self.parts(doc, draft, false)
    }

    /// Purpose: [`RailDesigner::build_parts`] of a quick build ([`RailDesigner::build_quick`]).
    pub fn build_parts_quick(&mut self, doc: &str, draft: u32) -> Result<Vec<String>, JsError> {
        self.parts(doc, draft, true)
    }

    /// Purpose: [`RailDesigner::build_parts_quick`] of part of a drawing (the tracks an edit moves,
    /// while a track is drawn or something is dragged), without keeping it: the queries go on
    /// answering on the last whole build.
    pub fn build_part_quick(&mut self, doc: &str, draft: u32) -> Result<Vec<String>, JsError> {
        let v = self.build_view(doc, draft, true, false)?;
        Ok(Self::flat(v))
    }
}

impl RailDesigner {
    /// Purpose: the view of a build in parts (see [`RailDesigner::build_parts`]).
    fn parts(&mut self, doc: &str, draft: u32, quick: bool) -> Result<Vec<String>, JsError> {
        let v = self.build_view(doc, draft, quick, true)?;
        Ok(Self::flat(v))
    }

    /// Purpose: a view's parts in the order [`RailDesigner::build_parts`] answers them.
    fn flat(v: rail_design::view::ViewParts) -> Vec<String> {
        let mut out = vec![v.head, v.tail];
        for (name, features) in v.layers {
            out.push(name);
            out.push(features);
        }
        out
    }

    /// Purpose: build the design from the document and, with `keep`, keep it for the queries;
    /// `quick` builds the geometry only.
    fn build_view(
        &mut self,
        doc: &str,
        draft: u32,
        quick: bool,
        keep: bool,
    ) -> Result<rail_design::view::ViewParts, JsError> {
        let net: Network = serde_json::from_str(doc).map_err(js)?;
        let draft = (draft != 0).then_some(draft);
        let d = if quick {
            build_geometry(
                &net,
                draft,
                &self.street_list,
                &self.values,
                &self.switch_choice,
                &self.terrain,
            )
        } else {
            build_with_choice(
                &net,
                draft,
                &self.street_list,
                &self.rail_list,
                &self.values,
                &self.switch_choice,
                &self.terrain,
            )
        };
        let cache = if keep {
            &mut self.view_cache
        } else {
            &mut self.part_cache
        };
        let v = rail_design::view::view_parts(&d, cache);
        if keep {
            self.design = Some(d);
            self.topology_json = OnceCell::new();
            self.reach_model = OnceCell::new();
        }
        Ok(v)
    }
}

#[wasm_bindgen]
impl RailDesigner {
    /// Purpose: the terrain tiles the last build needs and that are not loaded yet, as JSON
    /// `[[x, y], ...]` (see `rail_design::terrain`); empty before the first build.
    pub fn missing_terrain_tiles(&self) -> String {
        let tiles = self.design.as_ref().map_or(vec![], |d| {
            rail_design::terrain::missing_tiles(d, &self.terrain)
        });
        serde_json::to_string(&tiles).unwrap_or_else(|_| "[]".into())
    }

    /// Purpose: the grid points of a terrain tile to fetch heights for, as JSON `[[lon, lat], ...]`
    /// in the order [`RailDesigner::add_terrain_tile`] expects the heights.
    pub fn terrain_tile_points(x: i32, y: i32) -> String {
        serde_json::to_string(&Terrain::tile_points(x, y)).unwrap_or_else(|_| "[]".into())
    }

    /// Purpose: the alignments of a LandXML 1.2 file as tracks to add (#291), in the local metres
    /// of `origin_json` (JSON `[lon, lat]`, the drawing's origin) or, with "null", of the middle of
    /// the file's alignments. The file must name its grid: UTM or one of the national grids of
    /// `rail_design::exchange::grids`.
    /// Output: JSON `rail_design::exchange::landxml_read::Imported`; Err (engine message) for a
    /// file that is not LandXML, has no known grid or no alignments.
    pub fn read_landxml(xml: &str, origin_json: &str) -> Result<String, JsValue> {
        let origin: Option<[f64; 2]> = serde_json::from_str(origin_json).map_err(js)?;
        let r = rail_design::exchange::landxml_read::read(xml, origin).map_err(|e| js_error(&e))?;
        serde_json::to_string(&r).map_err(js).map_err(JsValue::from)
    }

    /// Purpose: add a terrain tile's heights (JSON list of metres or null, in the order of
    /// [`RailDesigner::terrain_tile_points`]). Side effects: the next build gives the tracks
    /// vertical profiles over it.
    pub fn add_terrain_tile(&mut self, x: i32, y: i32, heights: &str) -> Result<(), JsError> {
        let h: Vec<Option<f64>> = serde_json::from_str(heights).map_err(js)?;
        self.terrain.add_tile(x, y, &h).map_err(js)
    }

    /// Purpose: forget all terrain tiles. Side effects: the next build uses flat ground.
    pub fn clear_terrain(&mut self) {
        self.terrain.clear();
    }

    /// Purpose: add the streets of one OSM XML tile, for level crossings. A way already known is
    /// kept with the longer of its two shapes (a way cut at a tile edge). Output: number of streets.
    /// Side effects: the next build checks the tracks against these streets.
    pub fn add_street_tile(&mut self, xml: &str) -> Result<u32, JsValue> {
        let data = street_routing::osm::parse_osm_xml(xml).map_err(|e| js_error(&e))?;
        let nodes: HashMap<i64, [f64; 2]> =
            data.nodes.iter().map(|n| (n.id, [n.lon, n.lat])).collect();
        for w in &data.ways {
            let coords: Vec<[f64; 2]> = w
                .nodes
                .iter()
                .filter_map(|n| nodes.get(n).copied())
                .collect();
            if street_from_osm(w.id, &w.tags, coords.clone()).is_none() {
                continue;
            }
            if self
                .streets
                .get(&w.id)
                .is_none_or(|old| old.1.len() < coords.len())
            {
                self.streets.insert(w.id, (w.tags.clone(), coords));
            }
        }
        self.refresh_streets();
        Ok(self.streets.len() as u32)
    }

    /// Purpose: set the planner's street setups from the GIS tab (JSON list of
    /// `street_routing::StreetSetup`). Side effects: the next build uses them.
    pub fn set_street_setups(&mut self, json: &str) -> Result<(), JsError> {
        self.setups = serde_json::from_str(json).map_err(js)?;
        self.refresh_streets();
        Ok(())
    }

    /// Purpose: forget all streets. Side effects: the next build has no level crossings.
    pub fn clear_streets(&mut self) {
        self.streets.clear();
        self.street_list.clear();
    }

    /// Purpose: add the existing railways of one OSM XML railway tile. A way already known is kept
    /// with the longer of its two shapes. Output: number of existing railways.
    /// Side effects: the next build draws them and joins new track ends to them.
    pub fn add_rail_tile(&mut self, xml: &str) -> Result<u32, JsValue> {
        for r in rails_with_features(xml, &mut self.osm_features)? {
            if self
                .rails
                .get(&r.way)
                .is_none_or(|old| old.coords.len() < r.coords.len())
            {
                self.rails.insert(r.way, r);
            }
        }
        self.rail_list = self.rails.values().cloned().collect();
        Ok(self.rails.len() as u32)
    }

    /// Purpose: the existing railways held to take over as project tracks (see
    /// `rail_design::takeover`). Inputs: the drawing's origin, the project area as JSON
    /// `[[[lon, lat], …], …]` (polygons; `[]` for everything held) and a JSON filter
    /// `{statuses, kinds, ways}`. Output: JSON array of lines in the drawing's local metres, each
    /// with `osm_lonlat`, its OSM line in degrees for the map.
    pub fn takeover_lines(
        &self,
        origin_lon: f64,
        origin_lat: f64,
        area: &str,
        filter: &str,
    ) -> Result<String, JsValue> {
        let tm = LocalTm::new(origin_lon, origin_lat);
        let polys: Vec<Vec<[f64; 2]>> = serde_json::from_str(area).map_err(js)?;
        let area: Vec<Vec<rail_design::geom::P2>> = polys
            .iter()
            .map(|p| p.iter().map(|c| tm.to_xy(c[0], c[1])).collect())
            .collect();
        let f: rail_design::takeover::Filter = serde_json::from_str(filter).map_err(js)?;
        let lines = rail_design::takeover::lines_with(
            &self.rail_list,
            &tm,
            &area,
            &f,
            &self.osm_features.buffer_stops,
        );
        let out: Vec<serde_json::Value> = lines
            .iter()
            .map(|l| {
                let mut v = serde_json::to_value(l).unwrap_or_default();
                v["osm_lonlat"] = l
                    .osm
                    .iter()
                    .map(|p| tm.to_lonlat(rail_design::geom::P2::new(p[0], p[1])))
                    .collect::<Vec<_>>()
                    .into();
                v
            })
            .collect();
        Ok(serde_json::Value::from(out).to_string())
    }

    /// Purpose: the stations, switches and tracks of a take-over (see
    /// `rail_design::takeover_plan`). Inputs: the drawing's origin and the chosen lines as JSON
    /// (as `takeover_lines` gave them, read with `through`). Output: JSON
    /// `{tracks, stations, switches, slips, stations_left_out}` in the drawing's local metres.
    pub fn takeover_plan(
        &self,
        origin_lon: f64,
        origin_lat: f64,
        lines: &str,
    ) -> Result<String, JsValue> {
        let tm = LocalTm::new(origin_lon, origin_lat);
        let lines: Vec<rail_design::takeover_plan::PlanLine> =
            serde_json::from_str(lines).map_err(js)?;
        let p = rail_design::takeover_plan::plan(&lines, &self.rail_list, &self.osm_features, &tm);
        serde_json::to_string(&p).map_err(js).map_err(JsValue::from)
    }

    /// Purpose: what changed in OpenStreetMap under the tracks taken over from it (see
    /// `rail_design::osm_changes`). Inputs: OSM XML of the railways of the project's current
    /// import, the taken-over tracks as JSON `[{track, ways, nodes, status, maxspeed_kmh,
    /// gauge_mm, marks, neighbours}]`, and every OSM way the drawing has taken over as JSON
    /// `[way, …]`. Output: JSON array of changes, one per track with any.
    pub fn takeover_changes(xml: &str, tracks: &str, taken: &str) -> Result<String, JsValue> {
        let rails = rails_from_xml(xml)?;
        let tracks: Vec<rail_design::osm_changes::Taken> =
            serde_json::from_str(tracks).map_err(js)?;
        let taken: std::collections::BTreeSet<i64> = serde_json::from_str(taken).map_err(js)?;
        let out = rail_design::osm_changes::changes(&rails, &tracks, &taken);
        serde_json::to_string(&out).map_err(|e| js(e).into())
    }

    /// Purpose: forget all existing railways. Side effects: the next build has none.
    pub fn clear_rails(&mut self) {
        self.rails.clear();
        self.rail_list.clear();
        self.osm_features.clear();
    }

    /// Purpose: the nearest point on an existing railway within `max_m` metres, to snap a track
    /// point onto (also a disused or abandoned line, whose formation a reopened line follows), as JSON `{lonlat, heading_deg (anticlockwise from east), way, name,
    /// railway}`, or `null`. Needs a build first (for the local frame).
    pub fn existing_snap(&self, lon: f64, lat: f64, max_m: f64) -> String {
        let Some(d) = &self.design else {
            return "null".into();
        };
        let q = d.proj.to_xy(lon, lat);
        let mut best: Option<(f64, serde_json::Value)> = None;
        for e in &d.existing {
            let Some((dist, p, dir, _)) = nearest_on(&e.pts, q) else {
                continue;
            };
            if dist > max_m || best.as_ref().is_some_and(|b| dist >= b.0) {
                continue;
            }
            best = Some((
                dist,
                serde_json::json!({"lonlat": d.proj.to_lonlat(p), "heading_deg": dir.heading().to_degrees(),
                                   "way": e.rail.way, "name": e.rail.name, "railway": e.rail.kind}),
            ));
        }
        best.map_or("null".into(), |b| b.1.to_string())
    }

    /// Purpose: rebuild the street list from the loaded ways with the setups applied.
    fn refresh_streets(&mut self) {
        let by_way: HashMap<i64, &StreetSetup> = self.setups.iter().map(|s| (s.way, s)).collect();
        self.street_list = self
            .streets
            .iter()
            .filter_map(|(way, (tags, coords))| {
                let mut t = tags.clone();
                if let Some(s) = by_way.get(way) {
                    s.apply(&mut t);
                }
                street_from_osm(*way, &t, coords.clone())
            })
            .collect();
    }

    /// Purpose: the track nearest to a map position within `max_m` metres, as JSON
    /// `{track, s, side, distance, tracks, straight, spacing, straight_m}`, or `null`; `straight_m` is the
    /// straight stretch around the point, `[from, to]` m, null on a curve.
    pub fn nearest_track(&self, lon: f64, lat: f64, max_m: f64) -> String {
        let Some(d) = &self.design else {
            return "null".into();
        };
        let q = d.proj.to_xy(lon, lat);
        let mut best: Option<(f64, serde_json::Value)> = None;
        for g in &d.tracks {
            let Some(r) = nearest(&g.centre, q) else {
                continue;
            };
            let tol = max_m + g.spacing_at(r.s) / 2.0;
            if r.d > tol || best.as_ref().is_some_and(|b| r.d >= b.0) {
                continue;
            }
            let straight = !g.curves.iter().any(|c| r.s >= c.s0 && r.s <= c.s1);
            // The straight stretch around the click: from the curve before it to the next one, so that a
            // switch longer than the click point can be kept on it (B051).
            let mut from = 0.0_f64;
            let mut to = g.length;
            for (a, b) in g.curves.iter().map(|c| (c.s0, c.s1)) {
                if b <= r.s {
                    from = from.max(b);
                } else if a >= r.s {
                    to = to.min(a);
                }
            }
            best = Some((
                r.d,
                serde_json::json!({"track": g.id, "s": r.s, "side": r.side.signum(), "distance": r.d,
                                   "tracks": g.ntracks, "straight": straight, "spacing": g.spacing_at(r.s),
                                   "straight_m": if straight { Some([from, to]) } else { None }}),
            ));
        }
        best.map_or("null".into(), |b| b.1.to_string())
    }

    /// Purpose: the track topology of the last build for railway operations, as JSON
    /// (`contracts/rail-topology.schema.json`); "null" before the first build.
    pub fn topology(&self) -> String {
        self.design.as_ref().map_or("null".into(), |d| {
            self.topology_of(d)
                .map_or_else(|_| "null".into(), str::to_string)
        })
    }

    /// Purpose: the topology of the last build as JSON, kept until the next build.
    fn topology_of(&self, d: &Design) -> Result<&str, JsError> {
        if let Some(t) = self.topology_json.get() {
            return Ok(t);
        }
        let t = serde_json::to_string(&rail_design::topology::topology(d)).map_err(js)?;
        Ok(self.topology_json.get_or_init(|| t))
    }

    /// Purpose: plan the service lines drawn in the editor on the last built design and publish them
    /// for the journey planner (`rail_plan::service`).
    /// Inputs: JSON list of `rail_plan::ServiceLine`, the day type id.
    /// Output: JSON `rail_plan::ServicePublication` (timetable, report per line, notes); Err before a
    /// build, for a design with errors or for a line with fewer than two stops.
    pub fn publish_lines(&self, lines: &str, service_id: &str) -> Result<String, JsValue> {
        let d = self
            .design
            .as_ref()
            .ok_or_else(|| js_error(&engine_msg::msg!("rail.error.nothing_drawn")))?;
        let lines: Vec<rail_plan::ServiceLine> = serde_json::from_str(lines).map_err(js)?;
        let topo = self.topology_of(d)?;
        let out = rail_plan::publish_service(topo, &lines, service_id).map_err(|e| js_error(&e))?;
        serde_json::to_string(&out)
            .map_err(js)
            .map_err(JsValue::from)
    }

    /// Purpose: [`Self::publish_lines`] with the project's settings.
    /// Inputs: JSON lines, the day type id, JSON `rail_plan::PublishOptions` (for example the longest
    /// wait in a terminal before a train goes to stabling).
    pub fn publish_lines_with(
        &self,
        lines: &str,
        service_id: &str,
        options: &str,
    ) -> Result<String, JsValue> {
        let d = self
            .design
            .as_ref()
            .ok_or_else(|| js_error(&engine_msg::msg!("rail.error.nothing_drawn")))?;
        let lines: Vec<rail_plan::ServiceLine> = serde_json::from_str(lines).map_err(js)?;
        let opts: rail_plan::PublishOptions = serde_json::from_str(options).map_err(js)?;
        let topo = self.topology_of(d)?;
        let out = rail_plan::publish_service_with(topo, &lines, service_id, &opts)
            .map_err(|e| js_error(&e))?;
        serde_json::to_string(&out)
            .map_err(js)
            .map_err(JsValue::from)
    }

    /// Purpose: [`Self::publish_lines_with`] on a topology given as JSON (from [`Self::topology`]), without
    /// an engine, so a Web Worker can plan while the page stays responsive (publishing the Syria test line
    /// held the page for 12 s).
    /// Inputs: JSON topology, JSON lines, the day type id, JSON `rail_plan::PublishOptions` ("" for the
    /// defaults). Output: JSON `rail_plan::ServicePublication`; Err for a line with fewer than two stops.
    pub fn publish_on_topology(
        topology: &str,
        lines: &str,
        service_id: &str,
        options: &str,
    ) -> Result<String, JsValue> {
        let lines: Vec<rail_plan::ServiceLine> = serde_json::from_str(lines).map_err(js)?;
        let opts: rail_plan::PublishOptions = if options.is_empty() {
            rail_plan::PublishOptions::default()
        } else {
            serde_json::from_str(options).map_err(js)?
        };
        let out = rail_plan::publish_service_with(topology, &lines, service_id, &opts)
            .map_err(|e| js_error(&e))?;
        serde_json::to_string(&out)
            .map_err(js)
            .map_err(JsValue::from)
    }

    /// Purpose: the network check of the service lines on the last built design, before planning
    /// (`rail_plan::check_lines`): both directions on the track of their direction, turning at the
    /// terminals, places for a faster line to pass a slower one.
    /// Inputs: JSON list of `rail_plan::ServiceLine`. Output: JSON list of `rail_plan::Finding`; Err
    /// before a build.
    pub fn network_check(&self, lines: &str) -> Result<String, JsValue> {
        let d = self
            .design
            .as_ref()
            .ok_or_else(|| js_error(&engine_msg::msg!("rail.error.nothing_drawn")))?;
        let lines: Vec<rail_plan::ServiceLine> = serde_json::from_str(lines).map_err(js)?;
        let topo = self.topology_of(d)?;
        let out = rail_plan::check_lines(topo, &lines).map_err(|e| js_error(&e))?;
        serde_json::to_string(&out)
            .map_err(js)
            .map_err(JsValue::from)
    }

    /// Purpose: whether a train can run from station `from` to station `to` (document ids) on the
    /// last built design, for picking a service line's stations in order.
    /// Output: JSON `rail_plan::Reach`; Err before a build or for a design with errors.
    pub fn reachable(&self, from: u32, to: u32) -> Result<String, JsValue> {
        let d = self
            .design
            .as_ref()
            .ok_or_else(|| js_error(&engine_msg::msg!("rail.error.nothing_drawn")))?;
        if self.reach_model.get().is_none() {
            let m = rail_plan::reach_model(self.topology_of(d)?);
            let _ = self.reach_model.set(m);
        }
        let m = match self.reach_model.get() {
            Some(Ok(m)) => m,
            Some(Err(e)) => return Err(js_error(e)),
            None => unreachable!(),
        };
        let r = rail_plan::station_reachable_in(m, &format!("st{from}"), &format!("st{to}"))
            .map_err(|e| js_error(&e))?;
        serde_json::to_string(&r).map_err(js).map_err(JsValue::from)
    }

    /// Purpose: the last built design's alignments as a file for civil and BIM tools (#291):
    /// `format` "landxml" (LandXML 1.2) or "ifc" (IFC 4.3, IFC4X3_ADD2), in the UTM zone of the
    /// drawing's origin. `project` names the project in the file, `file_name` is the IFC header's,
    /// `stamp` the time written (ISO 8601 `YYYY-MM-DDThh:mm:ss`).
    /// Output: the file's text; Err before a build, with nothing to export or for another format.
    pub fn export_alignments(
        &self,
        format: &str,
        project: &str,
        file_name: &str,
        stamp: &str,
    ) -> Result<String, JsValue> {
        use rail_design::exchange::{collect, crs::Grid, ifc, landxml};
        let nothing = || js_error(&engine_msg::msg!("rail.error.nothing_drawn"));
        let d = self.design.as_ref().ok_or_else(nothing)?;
        let ex = collect(d);
        if ex.alignments.is_empty() {
            return Err(nothing());
        }
        let grid = Grid::for_origin(ex.origin);
        let (date, time) = stamp.split_once('T').unwrap_or((stamp, "00:00:00"));
        match format {
            "landxml" => Ok(landxml::write(&ex, &grid, project, date, time)),
            "ifc" => Ok(ifc::write(&ex, &grid, project, file_name, stamp)),
            other => Err(JsError::new(&format!("unknown export format {other}")).into()),
        }
    }

    /// Purpose: a signal plan generated from the last built design (JSON list of document
    /// signals, ids continuing the document's), for "Generate signals". "[]" before a build.
    pub fn generate_signals(&self) -> String {
        self.design.as_ref().map_or("[]".into(), |d| {
            serde_json::to_string(&rail_design::topology::topology(d).generated)
                .unwrap_or_else(|_| "[]".into())
        })
    }

    /// Purpose: where a signal placed at a map position would stand (JSON anchor: a track line,
    /// station track or switch leg within `max_m`), or "null".
    pub fn signal_anchor(&self, lon: f64, lat: f64, max_m: f64) -> String {
        let Some(d) = &self.design else {
            return "null".into();
        };
        rail_design::signal::nearest_anchor(d, d.proj.to_xy(lon, lat), max_m)
            .and_then(|(at, _)| serde_json::to_string(&at).ok())
            .unwrap_or_else(|| "null".into())
    }

    /// Purpose: chainage on a given track nearest to a map position (NaN when the track is unknown).
    pub fn chainage(&self, track: u32, lon: f64, lat: f64) -> f64 {
        let Some(d) = &self.design else {
            return f64::NAN;
        };
        let Some(g) = d.track(track) else {
            return f64::NAN;
        };
        nearest(&g.centre, d.proj.to_xy(lon, lat)).map_or(f64::NAN, |r| r.s)
    }

    /// Purpose: degrees to local metres `[x, y]` around an origin.
    pub fn to_local(origin_lon: f64, origin_lat: f64, lon: f64, lat: f64) -> Vec<f64> {
        let p = LocalTm::new(origin_lon, origin_lat).to_xy(lon, lat);
        vec![p.x, p.y]
    }

    /// Purpose: local metres to degrees `[lon, lat]` around an origin.
    pub fn to_lonlat(origin_lon: f64, origin_lat: f64, x: f64, y: f64) -> Vec<f64> {
        LocalTm::new(origin_lon, origin_lat)
            .to_lonlat(P2::new(x, y))
            .to_vec()
    }

    /// Purpose: the design values of a mode from the assumption library (JSON).
    pub fn default_params(m: &str) -> Result<String, JsError> {
        serde_json::to_string(rail_design::defaults().mode(mode(m)?)).map_err(js)
    }

    /// Purpose: an example line for a mode around a position (document JSON).
    pub fn sample(m: &str, lon: f64, lat: f64) -> Result<String, JsError> {
        serde_json::to_string(&rail_design::sample::sample(mode(m)?, lon, lat)).map_err(js)
    }
}
