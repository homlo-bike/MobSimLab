import { startEngine } from "../../shell/serverWorker";
import { tNow } from "../../i18n/i18n";
import type { StreetInfo, StreetInfoLoader } from "../street-setup/types";
import type {
  CatchmentGeoJson,
  CoverageResult,
  SpacingResult,
  WalkEngine,
  WalkPath,
  WalkEngineLoader,
  WalkTileFetcher,
} from "../walk/types";
import type {
  CorridorTiles,
  EngineLoader,
  LegView,
  LineView,
  Mode,
  RoutingRules,
  StreetEngine,
  TileFetcher,
  VehicleProfile,
} from "./types";
import { awayCalls, canRunAway } from "../../shell/awayCalls";
import { withProject } from "../../geodata/projectData";
import { fetchTileWithRetry } from "../../geodata/tileFetch";

let wasmModule: Promise<typeof import("../../wasm/street-routing/street_routing_wasm.js")> | null = null;

/**
 * Purpose: load and instantiate the WebAssembly wasmModule once. Two concurrent instantiations (React
 * mounts effects twice in development) would swap the wasmModule's memory under live editor objects.
 */
function initWasm() {
  wasmModule ??= import("../../wasm/street-routing/street_routing_wasm.js").then(async (wasm) => {
    await wasm.default();
    return wasm;
  });
  return wasmModule;
}

/**
 * Purpose: load the street-routing WebAssembly wasmModule and create an empty editor.
 * Output: the engine. Streets are added tile by tile with `addOsm` and `rebuild`.
 * Dependencies: apps/web/src/wasm/street-routing, built by tools/wasm/build-street-routing.sh.
 */
export const loadWasmEngine: EngineLoader = async () => {
  const wasm = await initWasm();
  const ed = new wasm.StreetLineEditor();
  const v = (json: string): LineView => JSON.parse(json) as LineView;
  const engine: StreetEngine = {
    addOsm: (xml) => ed.add_osm(xml),
    setLanguage: (lang) => ed.set_language(lang),
    rebuild: () => v(ed.rebuild()),
    ready: () => ed.ready(),
    view: () => v(ed.view()),
    insertPoint: (seq, [lon, lat], kind) => v(ed.insert_point(seq, lon, lat, kind)),
    movePoint: (id, [lon, lat]) => v(ed.move_point(id, lon, lat)),
    deletePoint: (id) => v(ed.delete_point(id)),
    clear: () => v(ed.clear()),
    setKind: (id, kind) => v(ed.set_kind(id, kind)),
    switchSide: (id) => v(ed.switch_side(id)),
    sideCost: (id) => ed.side_cost(id),
    turnLeg: (from, to) => JSON.parse(ed.turn_leg(from, to)) as LegView | null,
    setName: (id, name) => v(ed.set_name(id, name)),
    setDesign: (id, design) => v(ed.set_design(id, design)),
    setDepot: ([lon, lat]) => v(ed.set_depot(lon, lat)),
    clearDepot: () => v(ed.clear_depot()),
    setDepotGates: (exits, entrances) =>
      v(ed.set_depot_gates(JSON.stringify(exits), JSON.stringify(entrances))),
    depotDeadRuns: (depots) => JSON.parse(ed.depot_dead_runs(JSON.stringify(depots))),
    optimise: () => v(ed.optimise()),
    setSettings: (p, r) => v(ed.set_settings(JSON.stringify(p), JSON.stringify(r))),
    setLevelCrossings: (topology, closures) => v(ed.set_level_crossings(topology, closures)),
    setStreetSetups: (s) => v(ed.set_street_setups(JSON.stringify(s))),
    setDelayShares: (d) => v(ed.set_delay_shares(JSON.stringify(d))),
    setJunctions: (j) => v(ed.set_junctions(JSON.stringify(j))),
    setJunctionWaits: (w) => v(ed.set_junction_waits(JSON.stringify(w))),
    usableRoads: () => JSON.parse(ed.usable_roads()),
    defaultProfile: (mode: Mode) => JSON.parse(wasm.StreetLineEditor.default_profile(mode)) as VehicleProfile,
    defaultRules: () => JSON.parse(wasm.StreetLineEditor.default_rules()) as RoutingRules,
    dispose: () => ed.free(),
  };
  return engine;
};

/**
 * Purpose: the streets of one OSM XML tile that the GIS tab can set up, with what OSM says about them.
 * Dependencies: the street-routing WebAssembly module (same parser and lane rules as routing).
 */
export const loadStreetInfos: StreetInfoLoader = async () => {
  const wasm = await initWasm();
  return (xml) => JSON.parse(wasm.street_infos(xml)) as StreetInfo[];
};

/** Purpose: fetch one street tile from the API (OSM streets, fetched and cached server-side). */
export const fetchStreetTile: TileFetcher = async (x, y, light) => {
  const res = await fetchTileWithRetry(
    withProject(`/api/street-network/tiles/14/${x}/${y}${light ? "?light=1" : ""}`),
  );
  if (res.status === 401) throw new Error(tNow("street.osmUnauthorised"));
  if (!res.ok)
    throw new Error(res.status === 400 ? tNow("rail.osmInvalidTile") : tNow("street.osmUnavailable"));
  return res.text();
};

/**
 * Purpose: the tiles of the open project held at "Main roads and railways only" (large-area projects, step 3), and
 * the tiles of its Full polygons, as `x/y` keys: the editor loads the main roads of all of them, so a line can be
 * routed between towns and through the towns on the way.
 * Output: both empty without an open project, without main polygons, or where the API cannot answer (static
 * viewer).
 */
export async function fetchMainTiles(): Promise<CorridorTiles> {
  const none: CorridorTiles = { main: [], full: [] };
  const url = withProject("/api/street-network/main-tiles");
  if (!url.includes("project=")) return none;
  const keys = (v: unknown) => (Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []);
  try {
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) return none;
    const body = (await res.json()) as { tiles?: unknown; full?: unknown };
    return { main: keys(body.tiles), full: keys(body.full) };
  } catch {
    return none;
  }
}

/**
 * Purpose: the walk analysis of the GIS tab (walk coverage, gaps and stop spacing, ADR-0035 §5–§6), on the
 * same street-routing WebAssembly module as the street line tool.
 * Output: an engine with no walk network; walk tiles are added with `addOsm` and `build`. It runs in a Web
 * Worker (walk.worker.ts) where the browser has them, so building the network and working out the coverage do not
 * hold the page; `dispose` ends the worker.
 */
export const loadWalkEngine: WalkEngineLoader = async () => {
  if (canRunAway()) {
    const away = awayCalls(
      // On the server (shell/serverWorker.ts); in the page only in the static viewer.
      startEngine("walk", () => new Worker(new URL("./walk.worker.ts", import.meta.url), { type: "module" })),
      "the walk analysis stopped",
      "walk",
    );
    const json = async <T>(method: string, ...args: unknown[]) =>
      JSON.parse(await away.call<string>(method, ...args)) as T;
    return {
      setProfile: (profile) => away.call<void>("set_profile", profile),
      addOsm: (xml) => away.call<void>("add_osm", xml),
      setJunctions: (j) => away.call<void>("set_junctions", JSON.stringify(j)),
      build: () => away.call<void>("build"),
      ready: () => away.call<boolean>("ready"),
      heightCells: (cellM) => json<[number, number][]>("height_cells", cellM),
      setHeights: (cellM, heights) => away.call<number>("set_heights", cellM, JSON.stringify(heights)),
      coverage: (req) => json<CoverageResult>("coverage", JSON.stringify(req)),
      catchment: (stops, maxMinutes, settings) =>
        json<CatchmentGeoJson>("catchment", JSON.stringify(stops), maxMinutes, JSON.stringify(settings)),
      spacing: (req) => json<SpacingResult>("spacing", JSON.stringify(req)),
      walkPaths: (point, others, awayFrom, limitS, settings) =>
        json<(WalkPath | null)[]>(
          "walk_paths",
          point[0],
          point[1],
          JSON.stringify(others),
          awayFrom,
          limitS,
          JSON.stringify(settings),
        ),
      dispose: () => away.end(),
    } satisfies WalkEngine;
  }
  const wasm = await initWasm();
  const w = new wasm.WalkAnalysis();
  return {
    setProfile: (profile) => w.set_profile(profile),
    addOsm: (xml) => w.add_osm(xml),
    setJunctions: (j) => w.set_junctions(JSON.stringify(j)),
    build: () => w.build(),
    ready: () => w.ready(),
    heightCells: (cellM) => JSON.parse(w.height_cells(cellM)) as [number, number][],
    setHeights: (cellM, heights) => w.set_heights(cellM, JSON.stringify(heights)),
    coverage: (req) => JSON.parse(w.coverage(JSON.stringify(req))) as CoverageResult,
    catchment: (stops, maxMinutes, settings) =>
      JSON.parse(
        w.catchment(JSON.stringify(stops), maxMinutes, JSON.stringify(settings)),
      ) as CatchmentGeoJson,
    spacing: (req) => JSON.parse(w.spacing(JSON.stringify(req))) as SpacingResult,
    walkPaths: (point, others, awayFrom, limitS, settings) =>
      JSON.parse(
        w.walk_paths(point[0], point[1], JSON.stringify(others), awayFrom, limitS, JSON.stringify(settings)),
      ) as (WalkPath | null)[],
    dispose: () => w.free(),
  } satisfies WalkEngine;
};

/** Purpose: fetch the walkable ways of one zoom-14 tile from the API (OSM, fetched and cached server-side). */
export const fetchWalkTile: WalkTileFetcher = async (x, y) => {
  const res = await fetchTileWithRetry(withProject(`/api/street-network/walk-tiles/14/${x}/${y}`));
  if (res.status === 401) throw new Error(tNow("street.osmUnauthorised"));
  if (!res.ok)
    throw new Error(res.status === 400 ? tNow("rail.osmInvalidTile") : tNow("walk.osmUnavailable"));
  return res.text();
};
