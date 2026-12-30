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
    /// Each held railway's box in degrees `[west, south, east, north]`, in the order of `rail_list`.
    rail_boxes: Vec<[f64; 4]>,
    /// Streets or railways were added since their lists were made: made again before they are used
    /// (`refresh_lists`), not after every tile. Making them after each tile made loading the tiles under a
    /// national drawing take minutes, each tile longer than the one before (Syria, SYR-2).
    streets_stale: bool,
    rails_stale: bool,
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
    /// What the editor was sent of the views before ([`RailDesigner::build_patch`]), by the layers it is
    /// sent: whole builds and part builds of one editor's layers share it, and an engine that answers
    /// two editors (the geometry and the checks of one page, in tests) keeps them apart.
    sent: BTreeMap<String, rail_design::view::ViewSent>,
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
            rail_boxes: Vec::new(),
            streets_stale: false,
            rails_stale: false,
            osm_features: Default::default(),
            values: BTreeMap::new(),
            switch_choice: SwitchChoice::default(),
            terrain: Terrain::new(),
            topology_json: OnceCell::new(),
            reach_model: OnceCell::new(),
            view_cache: rail_design::view::ViewCache::default(),
            part_cache: rail_design::view::ViewCache::default(),
            sent: BTreeMap::new(),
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

    /// Purpose: [`RailDesigner::build`] with only the map layers of its checks (as
    /// [`RailDesigner::build_parts_checks`] gives them), the rest of the view whole, as one JSON text: for a
    /// caller that reads the view's lists and findings and draws no map (the server's railway changes for
    /// agents, which made and read about 50 MB of map layers on each build of the Syria railway, SYR-B10).
    pub fn build_checks(&mut self, doc: &str, draft: u32) -> Result<String, JsError> {
        Ok(self.build_design(doc, draft, false, true, true)?.json())
    }

    /// Purpose: build only the geometry and return where the tracks lie, as JSON
    /// (`rail_design::view::track_lines_json`): for a caller that loads the terrain and street tiles under a
    /// railway before the build it wants. The server built the whole Syria railway with its checks once for
    /// that on every call (SYR-B11). Side effects: the design is kept, so
    /// [`RailDesigner::missing_terrain_tiles`] answers for it.
    pub fn build_lines(&mut self, doc: &str) -> Result<String, JsError> {
        self.refresh_lists();
        let net: Network = serde_json::from_str(doc).map_err(js)?;
        let d = build_geometry(
            &net,
            None,
            &self.street_list,
            &self.values,
            &self.switch_choice,
            &self.terrain,
        );
        let out = rail_design::view::track_lines_json(&d, &mut self.part_cache);
        self.design = Some(d);
        self.topology_json = OnceCell::new();
        self.reach_model = OnceCell::new();
        Ok(out)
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

    /// Purpose: [`RailDesigner::build_parts`] with only the map layers a full build adds from its checks
    /// (`rail_design::view::CHECK_LAYERS`), the rest of the view whole: what the railway editor's checks worker
    /// sends, whose other layers come from the quick build of its geometry worker.
    pub fn build_parts_checks(&mut self, doc: &str, draft: u32) -> Result<Vec<String>, JsError> {
        let v = self.build_design(doc, draft, false, true, true)?;
        Ok(Self::flat(v))
    }

    /// Purpose: [`RailDesigner::build_parts`] of a quick build ([`RailDesigner::build_quick`]).
    pub fn build_parts_quick(&mut self, doc: &str, draft: u32) -> Result<Vec<String>, JsError> {
        self.parts(doc, draft, true)
    }

    /// Purpose: [`RailDesigner::build_parts_quick`] of part of a drawing (the tracks an edit moves,
    /// while a track is drawn or something is dragged), without keeping it: the queries go on
    /// answering on the last whole build.
    pub fn build_part_quick(&mut self, doc: &str, draft: u32) -> Result<Vec<String>, JsError> {
        let v = self.build_design(doc, draft, true, false, false)?;
        Ok(Self::flat(v))
    }

    /// Purpose: build, and answer only what changed since the views this engine answered before,
    /// for an editor that applies every answer in order (`rail_design::view::ViewSent::build`): the
    /// rest of the view as its members that changed, then for each layer that changed its name, the
    /// numbers of the features gone and of those new (comma-separated) and the new features' JSON
    /// text, one per line. `quick` builds the geometry only ([`RailDesigner::build_quick`]); `layers`
    /// says which layers the editor is sent: "all" (those of the geometry after a quick build),
    /// "geometry" (all but those of the checks) or "checks" (only those, which a full build then makes
    /// alone, as [`RailDesigner::build_parts_checks`]). What was sent is kept by `layers`.
    pub fn build_patch(
        &mut self,
        doc: &str,
        draft: u32,
        quick: bool,
        layers: &str,
    ) -> Result<Vec<String>, JsError> {
        use rail_design::view::SendLayers;
        let send =
            SendLayers::from_name(layers).ok_or_else(|| js(format!("no such layers: {layers}")))?;
        // A quick build makes no checks: of all layers it sends those of the geometry.
        let send = if quick && send == SendLayers::All {
            SendLayers::Geometry
        } else {
            send
        };
        let checks_only = !quick && send == rail_design::view::SendLayers::Checks;
        let v = self.build_design(doc, draft, quick, true, checks_only)?;
        Ok(self
            .sent
            .entry(layers.to_string())
            .or_default()
            .build(&v, send))
    }

    /// Purpose: forget what the editor that is sent `layers` was sent ([`RailDesigner::build_patch`]),
    /// for an editor that could not apply an answer: its next build is answered whole.
    pub fn forget_sent(&mut self, layers: &str) {
        self.sent.remove(layers);
    }

    /// Purpose: [`RailDesigner::build_part_quick`], answering only what changed in the features of the
    /// tracks, stations and switches `refs` (JSON array of ids), as [`RailDesigner::build_patch`] with
    /// the same `layers` answers the layers (without the rest of the view, which stays as answered before).
    pub fn build_part_patch(
        &mut self,
        doc: &str,
        draft: u32,
        refs: &str,
        layers: &str,
    ) -> Result<Vec<String>, JsError> {
        let refs: Vec<u64> = serde_json::from_str(refs).map_err(js)?;
        let v = self.build_design(doc, draft, true, false, false)?;
        Ok(self
            .sent
            .entry(layers.to_string())
            .or_default()
            .part(&v, &refs))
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
        let mut out = vec![v.head(), v.tail()];
        for (name, features) in v.layers() {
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
        self.build_design(doc, draft, quick, keep, false)
    }

    /// Purpose: [`RailDesigner::build_view`], with only the checks' map layers when `checks_only`.
    fn build_design(
        &mut self,
        doc: &str,
        draft: u32,
        quick: bool,
        keep: bool,
        checks_only: bool,
    ) -> Result<rail_design::view::ViewParts, JsError> {
        self.refresh_lists();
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
        let v = if checks_only {
            rail_design::view::view_parts_checks(&d, cache)
        } else {
            rail_design::view::view_parts(&d, cache)
        };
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

    /// Purpose: [`RailDesigner::add_terrain_tile`] with the heights as numbers, NaN where the source has no
    /// data: no JSON text to write and read for each of the thousands of tiles a national railway needs (a
    /// server change of the Syria railway gave about 4,400 on every write, SYR-B10). Side effects: as
    /// [`RailDesigner::add_terrain_tile`].
    pub fn add_terrain_tile_values(
        &mut self,
        x: i32,
        y: i32,
        heights: &[f64],
    ) -> Result<(), JsError> {
        let h: Vec<Option<f64>> = heights
            .iter()
            .map(|v| (!v.is_nan()).then_some(*v))
            .collect();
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
        self.streets_stale = true;
        Ok(self.streets.len() as u32)
    }

    /// Purpose: set the planner's street setups from the GIS tab (JSON list of
    /// `street_routing::StreetSetup`). Side effects: the next build uses them.
    pub fn set_street_setups(&mut self, json: &str) -> Result<(), JsError> {
        self.setups = serde_json::from_str(json).map_err(js)?;
        self.streets_stale = true;
        Ok(())
    }

    /// Purpose: forget all streets. Side effects: the next build has no level crossings.
    pub fn clear_streets(&mut self) {
        self.streets.clear();
        self.street_list.clear();
        self.streets_stale = false;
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
        self.rails_stale = true;
        Ok(self.rails.len() as u32)
    }

    /// Purpose: the existing railways held to take over as project tracks (see
    /// `rail_design::takeover`). Inputs: the drawing's origin, the project area as JSON
    /// `[[[lon, lat], …], …]` (polygons; `[]` for everything held) and a JSON filter
    /// `{statuses, kinds, ways}`. Output: JSON array of lines in the drawing's local metres, each
    /// with `osm_lonlat`, its OSM line in degrees for the map.
    pub fn takeover_lines(
        &mut self,
        origin_lon: f64,
        origin_lat: f64,
        area: &str,
        filter: &str,
    ) -> Result<String, JsValue> {
        self.refresh_lists();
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
        &mut self,
        origin_lon: f64,
        origin_lat: f64,
        lines: &str,
    ) -> Result<String, JsValue> {
        self.refresh_lists();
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
        self.rail_boxes.clear();
        self.rails_stale = false;
        self.osm_features.clear();
    }

    /// Purpose: the nearest point on an existing railway within `max_m` metres, to snap a track
    /// point onto (also a disused or abandoned line, whose formation a reopened line follows), as JSON `{lonlat, heading_deg (anticlockwise from east), way, name,
    /// railway}`, or `null`. Needs a build first (for the local frame).
    pub fn existing_snap(&mut self, lon: f64, lat: f64, max_m: f64) -> String {
        let Some(proj) = self.design.as_ref().map(|d| d.proj) else {
            return "null".into();
        };
        self.refresh_lists();
        let d = self.design.as_ref().expect("built above");
        // From the railways held, not the last full build's: a quick build (the editor's geometry worker,
        // which answers what is under the pointer) has none, and the snap waited behind the whole network's
        // checks in the other worker, seconds on a national drawing (Syria, SYR-2). Ways taken over as tracks
        // are the tracks now, as for the build (`rail_design::existing::locate`).
        let taken: std::collections::BTreeSet<i64> = d
            .network
            .tracks
            .iter()
            .flat_map(|t| t.osm_ways.iter().copied())
            .collect();
        // Only railways whose box comes within `max_m` (in degrees, a little wide) are looked at.
        let dlat = max_m / 111_000.0 + 1e-6;
        let dlon = dlat / lat.to_radians().cos().max(0.01);
        let q = proj.to_xy(lon, lat);
        let mut best: Option<(f64, serde_json::Value)> = None;
        for (r, b) in self.rail_list.iter().zip(&self.rail_boxes) {
            if lon < b[0] - dlon || lon > b[2] + dlon || lat < b[1] - dlat || lat > b[3] + dlat {
                continue;
            }
            if taken.contains(&r.way) {
                continue;
            }
            let pts: Vec<P2> = r.coords.iter().map(|c| proj.to_xy(c[0], c[1])).collect();
            let Some((dist, p, dir, _)) = nearest_on(&pts, q) else {
                continue;
            };
            if dist > max_m || best.as_ref().is_some_and(|b| dist >= b.0) {
                continue;
            }
            best = Some((
                dist,
                serde_json::json!({"lonlat": proj.to_lonlat(p), "heading_deg": dir.heading().to_degrees(),
                                   "way": r.way, "name": r.name, "railway": r.kind}),
            ));
        }
        best.map_or("null".into(), |b| b.1.to_string())
    }

    /// Purpose: make the street and railway lists again from what is held, where something was added since.
    fn refresh_lists(&mut self) {
        if self.streets_stale {
            self.refresh_streets();
            self.streets_stale = false;
        }
        if self.rails_stale {
            self.rail_list = self.rails.values().cloned().collect();
            self.rail_boxes = self
                .rail_list
                .iter()
                .map(|r| {
                    r.coords.iter().fold(
                        [
                            f64::INFINITY,
                            f64::INFINITY,
                            f64::NEG_INFINITY,
                            f64::NEG_INFINITY,
                        ],
                        |b, c| {
                            [
                                b[0].min(c[0]),
                                b[1].min(c[1]),
                                b[2].max(c[0]),
                                b[3].max(c[1]),
                            ]
                        },
                    )
                })
                .collect();
            self.rails_stale = false;
        }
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

    /// Purpose: the abandoned track nearest to a map position within `max_m` metres, as JSON
    /// `{track, distance}`, or `null`. Abandoned tracks are drawn only and are not in the design's
    /// tracks, so [`Self::nearest_track`] never finds them: an edit aimed at one would otherwise
    /// land on the nearest track in use (Syria, 23 Dec: two turnouts meant for abandoned track 688
    /// were put on track 966).
    pub fn nearest_abandoned(&self, lon: f64, lat: f64, max_m: f64) -> String {
        let Some(d) = &self.design else {
            return "null".into();
        };
        let q = d.proj.to_xy(lon, lat);
        d.abandoned
            .iter()
            .filter_map(|(_, g)| nearest(&g.centre, q).map(|r| (r.d, g.id)))
            .filter(|(dist, _)| *dist <= max_m)
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .map_or("null".into(), |(dist, id)| {
                serde_json::json!({"track": id, "distance": dist}).to_string()
            })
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
        let t = serde_json::to_string(&*rail_design::topology::built_topology(d)).map_err(js)?;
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
            serde_json::to_string(&rail_design::topology::built_topology(d).generated)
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

    /// Purpose: corner moves (and radius changes) that lift the last build's tight curves to a target speed
    /// (`rail_design::design::Design::corner_moves`; JSON `CornerMoveAsk` in, JSON `CornerMoves` out). Nothing
    /// is changed. Errors when nothing was built yet or the ask cannot be read.
    pub fn corner_moves(&mut self, ask: &str) -> Result<String, JsError> {
        // The streets the build had, for the room a tram curve has at a street corner.
        self.refresh_lists();
        let d = self
            .design
            .as_ref()
            .ok_or_else(|| js("the railway was not built yet"))?;
        let ask: rail_design::design::CornerMoveAsk = serde_json::from_str(ask).map_err(js)?;
        serde_json::to_string(&d.corner_moves(&ask, &self.street_list)).map_err(js)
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

#[cfg(test)]
mod tests {
    use super::*;

    /// An OSM tile with one railway way along `lat`, from `lon0` to `lon1`.
    fn rail_tile(way: i64, lat: f64, lon0: f64, lon1: f64) -> String {
        format!(
            "<osm version=\"0.6\"><node id=\"{a}\" lat=\"{lat}\" lon=\"{lon0}\"/><node id=\"{b}\" lat=\"{lat}\" lon=\"{lon1}\"/>\
             <way id=\"{way}\"><nd ref=\"{a}\"/><nd ref=\"{b}\"/><tag k=\"railway\" v=\"rail\"/><tag k=\"name\" v=\"Old line\"/></way></osm>",
            a = way * 10,
            b = way * 10 + 1
        )
    }

    #[test]
    fn existing_snap_answers_from_the_railways_held_after_a_quick_build() {
        // SYR-2: the editor asks its geometry worker, which only makes quick builds.
        let net = rail_design::sample::sample(RailMode::RegionalRail, 7.0, 50.9);
        let doc = serde_json::to_string(&net).unwrap();
        let mut d = RailDesigner::new();
        d.add_rail_tile(&rail_tile(7, 50.95, 6.9, 7.1)).unwrap();
        // Before any build there is no local frame.
        assert_eq!(d.existing_snap(7.0, 50.9501, 50.0), "null");
        d.build_quick(&doc, 0).unwrap();
        let near: serde_json::Value =
            serde_json::from_str(&d.existing_snap(7.0, 50.9501, 50.0)).unwrap();
        assert_eq!(near["way"], 7);
        assert_eq!(near["name"], "Old line");
        assert!((near["lonlat"][1].as_f64().unwrap() - 50.95).abs() < 1e-4);
        // Too far, and a railway added later is found without a build in between.
        assert_eq!(d.existing_snap(7.0, 50.96, 50.0), "null");
        d.add_rail_tile(&rail_tile(8, 50.96, 6.9, 7.1)).unwrap();
        let later: serde_json::Value =
            serde_json::from_str(&d.existing_snap(7.0, 50.9601, 50.0)).unwrap();
        assert_eq!(later["way"], 8);
        // The same answer after a full build.
        let quick = d.existing_snap(7.0, 50.9501, 50.0);
        d.build(&doc, 0).unwrap();
        assert_eq!(d.existing_snap(7.0, 50.9501, 50.0), quick);
        // A way taken over as a track is that track now.
        let mut taken = net.clone();
        taken.tracks[0].osm_ways = vec![7];
        d.build_quick(&serde_json::to_string(&taken).unwrap(), 0)
            .unwrap();
        assert_eq!(d.existing_snap(7.0, 50.9501, 50.0), "null");
        d.clear_rails();
        d.build_quick(&doc, 0).unwrap();
        assert_eq!(d.existing_snap(7.0, 50.9601, 50.0), "null");
    }

    #[test]
    fn streets_and_railways_added_tile_by_tile_are_all_built_with() {
        let doc =
            serde_json::to_string(&rail_design::sample::sample(RailMode::Tram, 7.0, 50.9)).unwrap();
        let mut d = RailDesigner::new();
        d.build(&doc, 0).unwrap();
        for (i, lat) in [50.90, 50.91, 50.92].into_iter().enumerate() {
            let way = 100 + i as i64;
            d.add_street_tile(&format!(
                "<osm version=\"0.6\"><node id=\"{a}\" lat=\"{lat}\" lon=\"6.9\"/><node id=\"{b}\" lat=\"{lat}\" lon=\"7.1\"/>\
                 <way id=\"{way}\"><nd ref=\"{a}\"/><nd ref=\"{b}\"/><tag k=\"highway\" v=\"residential\"/></way></osm>",
                a = way * 10,
                b = way * 10 + 1
            ))
            .unwrap();
            d.add_rail_tile(&rail_tile(200 + i as i64, lat + 0.005, 6.9, 7.1))
                .unwrap();
        }
        d.build(&doc, 0).unwrap();
        assert_eq!(d.street_list.len(), 3);
        assert_eq!(d.rail_list.len(), 3);
        assert_eq!(d.rail_boxes.len(), 3);
        assert_eq!(d.design.as_ref().unwrap().existing.len(), 3);
        d.clear_streets();
        d.build(&doc, 0).unwrap();
        assert!(d.street_list.is_empty());
    }
}
