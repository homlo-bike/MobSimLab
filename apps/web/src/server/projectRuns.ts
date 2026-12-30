/**
 * The Simulator tab's road run as the page builds it, for the API (MCP `start_road_run`), and the Tables tab's
 * cost estimate as the page works it out (MCP `get_cost_tables`). Built by `vite build -c vite.runs.config.ts`
 * into apps/api/wasm/project-runs, so an agent's run is the same run a planner starts with the same project (the
 * same lines, depots, street and junction setups, depot layouts and dwells from passengers), and its costs the
 * costs the planner reads.
 *
 * It runs in a worker thread of the API, one project at a time: the project's weekday service day, own vehicles
 * and plugins are set for the whole module, as the Workspace sets them for the open project. The data the page
 * asks the API for (country figures, population, buildings and places of a tile, terrain heights) the thread asks
 * the API for.
 *
 * This file is the bundle's entry: the code lives in ./runs (engines, tables, exports, runs, streetLine, edits) and
 * this file re-exports what the API calls.
 */
export {
  railwayEdit,
  type TerrainTilesApi,
  type RailAreaApi,
  railwayExisting,
  depotEdit,
  railwayChecks,
  railwayPins,
  type RailwayChecksDone,
  railwayPublish,
  fileImport,
  designChecks,
  otherProjectSnapshot,
  tableSettings,
  schematicEdit,
  fleetEdit,
  projectPreferences,
  signalCorridors,
  streetLayout,
  type PluginLineApi,
  pluginLineEdit,
  type NoiseApi,
  type NoiseMapDone,
  noiseMap,
} from "./runs/edits";
export {
  type StreetPointAsk,
  type StreetLineAsk,
  type StreetLineDone,
  MAX_AGENT_LINE_TILES,
  streetLineChange,
} from "./runs/streetLine";
export {
  type RoadRunAsk,
  type RoadRunBuilt,
  roadRun,
  type CalendarRunAsk,
  type CalendarRunBuilt,
  calendarRun,
  type DemandRunBuilt,
  demandRun,
} from "./runs/runs";
export {
  type ExportedFile,
  mapView,
  gisExport,
  alignmentExport,
  type FeedAsk,
  timetableExport,
  demandZonesExport,
  roadParquet,
  type WaterApi,
  standaloneSvg,
  type MapAsk,
  type MapDrawn,
  schematicMap,
} from "./runs/exports";
export {
  type CostTablesBuilt,
  costTables,
  type ScenarioComparisonBuilt,
  scenarioComparison,
  type BenefitTablesBuilt,
  benefitTables,
  type NetworkTablesBuilt,
  networkTables,
  type FareTablesBuilt,
  fareTables,
  type AppraisalRowOut,
  type AppraisalTablesBuilt,
  appraisalTables,
} from "./runs/tables";
export {
  initEngines,
  type ProjectDocs,
  type DemandRunIn,
  type CostApi,
  type RailBuilt,
  type StreetTileApi,
} from "./runs/engines";

/** The fit report: the base scenario's full simulation against what was observed (`runs/fit.ts`). */
export { fitReportBuilt } from "./runs/fit";
export type { FitReport } from "../features/fit/report";

/** Corner moves that lift the railway's tight curves, for an agent (`railCornerMoves.ts`). */
export { type CornerMovesAsk, type CornerMovesDone, railwayCornerMoves } from "./railCornerMoves";

/** The project's scenarios for an agent: list, create and rename them (`scenarioEdit.ts`). */
export { scenarioEdit } from "./scenarioEdit";
