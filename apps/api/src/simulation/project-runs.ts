import { Inject, Injectable, Optional } from "@nestjs/common";
import { BenefitsService } from "../benefits/benefits.service";
import { EconomyService } from "../economy/economy.service";
import { AreaFactsService } from "../projects/area-facts";
import { GebcoClient } from "../gateway/gebco.client";
import { PopulationService } from "../population/population.service";
import { TerrainService } from "../terrain/terrain.service";
import { DATABASE, type Database } from "../db/database";
import { AreaDetailService } from "../geodata/area-detail";
import { ProjectDataCache } from "../projects/data-cache";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";
import { PluginsService } from "../plugins/plugins.service";
import { StreetNetworkService } from "../street-network/street-network.service";
import { RunsService } from "./runs.service";
import { ProjectResultsService } from "../projects/results";
import { type DataCall } from "./project-runs/thread";
import {
  type RoadRunAsk,
  type RoadRunBuilt,
  type CostTablesBuilt,
  type ScenarioComparisonBuilt,
  type BenefitTablesBuilt,
  type NetworkTablesBuilt,
  type FareTablesBuilt,
  type AppraisalTablesBuilt,
  type FitReportBuilt,
  type CalendarRunAsk,
  type CalendarRunBuilt,
  type DemandRunBuilt,
} from "./project-runs/tables";
import { ProjectRunsData } from "./project-runs/data";
import { ProjectRunsTables } from "./project-runs/tables";
import { ProjectRunsExports } from "./project-runs/exports";
import { ProjectRunsEdits } from "./project-runs/edits";
import {
  type CornerMovesAsk,
  type CornerMovesFound,
  ProjectRunsCornerMoves,
} from "./project-runs/corner-moves";
import { type ExportedFile, type MapViewAsk, type MapView } from "./project-runs/exports";
import {
  type StreetLineAsk,
  type StreetLineSaved,
  type RailwayExisting,
  type RailwaySaved,
  type RailwayChecked,
  type RailFindingsPage,
  type FileImported,
  type RailwayPublished,
  type StreetLayoutChange,
  type ProjectScenariosDone,
} from "./project-runs/edits";
export {
  type StreetLineAsk,
  type StreetLineDone,
  type StreetLineSaved,
  type RailwayDone,
  type RailwayExisting,
  railwayUnchanged,
  type RailwaySaved,
  type RailwayChecked,
  type RailFindingsPage,
  type RailwayPublishDone,
  type FileImportDone,
  type FileImported,
  type RailwayPublished,
  type StreetLayoutChange,
  type ProjectScenariosDone,
} from "./project-runs/edits";
export { type ExportedFile, type MapViewAsk, type MapView } from "./project-runs/exports";
export {
  type RoadRunAsk,
  type RoadRunBuilt,
  type CostTablesBuilt,
  type ScenarioComparisonBuilt,
  type BenefitTablesBuilt,
  type NetworkTablesBuilt,
  type FareTablesBuilt,
  type AppraisalTablesBuilt,
  type FitReportBuilt,
  type CalendarRunAsk,
  type CalendarRunBuilt,
  type DemandRunBuilt,
} from "./project-runs/tables";
export { withoutOutsideImages, svgToPng } from "./project-runs/png";
export { type DataCall, projectRunsDir, projectRunsBuilt, buildInThread } from "./project-runs/thread";

/** Builds the page's runs and table calculations of a project on the server, for agents. */
@Injectable()
export class ProjectRunsService {
  constructor(
    projects: ProjectsService,
    runs: RunsService,
    benefits: BenefitsService,
    streets: StreetNetworkService,
    plugins: PluginsService,
    @Optional() kept?: ProjectDataCache,
    @Optional() details?: AreaDetailService,
    @Optional() economy?: EconomyService,
    @Optional() terrain?: TerrainService,
    @Optional() facts?: AreaFactsService,
    @Optional() @Inject(DATABASE) db?: Database,
    @Optional() results?: ProjectResultsService,
    @Optional() gebco?: GebcoClient | null,
    @Optional() people?: PopulationService,
  ) {
    this.dataCalls = new ProjectRunsData(
      benefits,
      streets,
      kept,
      details,
      economy,
      terrain,
      db,
      gebco,
      people,
    );
    this.tables = new ProjectRunsTables(projects, runs, plugins, (id) => this.data(id), facts, db, results);
    this.exports = new ProjectRunsExports(projects, runs, plugins, (id) => this.data(id));
    this.edits = new ProjectRunsEdits(projects, runs, plugins, (id) => this.data(id), db, results);
    this.corners = new ProjectRunsCornerMoves(projects, plugins, (id) => this.data(id));
  }

  /** The page's data calls (project-runs/data.ts). */
  private readonly dataCalls: ProjectRunsData;
  /** The runs and Tables tab calculations (project-runs/tables.ts). */
  private readonly tables: ProjectRunsTables;
  /** The exports and map drawings (project-runs/exports.ts). */
  private readonly exports: ProjectRunsExports;
  /** The edits (project-runs/edits.ts). */
  private readonly edits: ProjectRunsEdits;
  /** The corner moves that lift tight curves (project-runs/corner-moves.ts). */
  private readonly corners: ProjectRunsCornerMoves;

  /** Purpose: the page's data calls for one project (ProjectRunsData.data). */
  private data(projectId: string): DataCall {
    return this.dataCalls.data(projectId);
  }

  /** See ProjectRunsTables.roadRun. */
  roadRun(actor: ProjectActor, projectId: string, ask: RoadRunAsk): Promise<RoadRunBuilt> {
    return this.tables.roadRun(actor, projectId, ask);
  }

  /** See ProjectRunsTables.costTables. */
  costTables(actor: ProjectActor, projectId: string): Promise<CostTablesBuilt> {
    return this.tables.costTables(actor, projectId);
  }

  /** See ProjectRunsTables.scenarioComparison. */
  scenarioComparison(actor: ProjectActor, projectId: string): Promise<ScenarioComparisonBuilt> {
    return this.tables.scenarioComparison(actor, projectId);
  }

  /** See ProjectRunsTables.benefitTables. */
  benefitTables(actor: ProjectActor, projectId: string): Promise<BenefitTablesBuilt> {
    return this.tables.benefitTables(actor, projectId);
  }

  /** See ProjectRunsTables.networkTables. */
  networkTables(actor: ProjectActor, projectId: string): Promise<NetworkTablesBuilt> {
    return this.tables.networkTables(actor, projectId);
  }

  /** See ProjectRunsTables.fareTables. */
  fareTables(actor: ProjectActor, projectId: string): Promise<FareTablesBuilt> {
    return this.tables.fareTables(actor, projectId);
  }

  /** See ProjectRunsTables.fitReport. */
  fitReport(actor: ProjectActor, projectId: string): Promise<FitReportBuilt> {
    return this.tables.fitReport(actor, projectId);
  }

  /** See ProjectRunsTables.appraisalTables. */
  appraisalTables(actor: ProjectActor, projectId: string): Promise<AppraisalTablesBuilt> {
    return this.tables.appraisalTables(actor, projectId);
  }

  /** See ProjectRunsExports.gisExport. */
  gisExport(
    actor: ProjectActor,
    projectId: string,
    format: "gpkg" | "shp" | "geojson" | "kml",
  ): Promise<ExportedFile | null> {
    return this.exports.gisExport(actor, projectId, format);
  }

  /** See ProjectRunsExports.alignmentExport. */
  alignmentExport(
    actor: ProjectActor,
    projectId: string,
    format: "landxml" | "ifc",
  ): Promise<ExportedFile | null> {
    return this.exports.alignmentExport(actor, projectId, format);
  }

  /** See ProjectRunsExports.timetableExport. */
  timetableExport(
    actor: ProjectActor,
    projectId: string,
    format: "csv" | "gtfs",
    feed: { agencyUrl: string; timezone: string },
  ): Promise<ExportedFile | null> {
    return this.exports.timetableExport(actor, projectId, format, feed);
  }

  /** See ProjectRunsExports.demandZonesExport. */
  demandZonesExport(actor: ProjectActor, projectId: string): Promise<ExportedFile | null> {
    return this.exports.demandZonesExport(actor, projectId);
  }

  /** See ProjectRunsExports.roadParquet. */
  roadParquet(actor: ProjectActor, projectId: string, runId: string): Promise<ExportedFile> {
    return this.exports.roadParquet(actor, projectId, runId);
  }

  /** See ProjectRunsExports.schematicMap. */
  schematicMap(
    actor: ProjectActor,
    projectId: string,
    ask: { line: string | null; format: "svg" | "png" },
  ): Promise<ExportedFile | null> {
    return this.exports.schematicMap(actor, projectId, ask);
  }

  /** See ProjectRunsEdits.streetLineChange. */
  streetLineChange(
    actor: ProjectActor,
    projectId: string,
    ask: StreetLineAsk,
    baseVersion: number | null,
    dryRun = false,
  ): Promise<StreetLineSaved> {
    return this.edits.streetLineChange(actor, projectId, ask, baseVersion, dryRun);
  }

  /** See ProjectRunsEdits.fleetEdit. */
  fleetEdit(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<{ version: number | null; updatedAt: string | null } & Record<string, unknown>> {
    return this.edits.fleetEdit(actor, projectId, ask, baseVersion);
  }

  /** See ProjectRunsEdits.noiseMap. */
  noiseMap(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { level: string; run_ids?: [string, string]; compare?: string | null },
  ): Promise<Record<string, unknown>> {
    return this.edits.noiseMap(actor, projectId, ask);
  }

  /** See ProjectRunsEdits.pluginLineEdit. */
  pluginLineEdit(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<{ version: number | null; updatedAt: string | null } & Record<string, unknown>> {
    return this.edits.pluginLineEdit(actor, projectId, ask, baseVersion);
  }

  /** See ProjectRunsEdits.otherProjectSnapshot. */
  otherProjectSnapshot(
    actor: ProjectActor,
    otherId: string,
  ): Promise<{ name: string; snapshot: unknown; counts: Record<string, number> }> {
    return this.edits.otherProjectSnapshot(actor, otherId);
  }

  /** See ProjectRunsEdits.tableSettings. */
  tableSettings(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string; table?: string },
    baseVersion: number | null,
  ): Promise<Record<string, unknown>> {
    return this.edits.tableSettings(actor, projectId, ask, baseVersion);
  }

  /** See ProjectRunsEdits.schematicEdit. */
  schematicEdit(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<{ version: number | null; updatedAt: string | null } & Record<string, unknown>> {
    return this.edits.schematicEdit(actor, projectId, ask, baseVersion);
  }

  /** See ProjectRunsEdits.projectPreferences. */
  projectPreferences(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<{ version: number | null; updatedAt: string | null } & Record<string, unknown>> {
    return this.edits.projectPreferences(actor, projectId, ask, baseVersion);
  }

  /** See ProjectRunsEdits.signalCorridors. */
  signalCorridors(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<{ version: number | null; updatedAt: string | null; corridors: unknown }> {
    return this.edits.signalCorridors(actor, projectId, ask, baseVersion);
  }

  /** See ProjectRunsEdits.depotEdit. */
  depotEdit(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<{ version: number | null; updatedAt: string | null; depots: unknown; layout_issues?: unknown }> {
    return this.edits.depotEdit(actor, projectId, ask, baseVersion);
  }

  /** See ProjectRunsEdits.railwayEdit. */
  railwayEdit(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
    dryRun = false,
  ): Promise<RailwaySaved> {
    return this.edits.railwayEdit(actor, projectId, ask, baseVersion, dryRun);
  }

  /** See ProjectRunsEdits.projectScenarios. */
  projectScenarios(
    actor: ProjectActor,
    projectId: string,
    ask:
      | { action: "list" }
      | { action: "create"; name: string; copy_from?: string | null }
      | { action: "rename"; scenario: string; name: string },
  ): Promise<ProjectScenariosDone> {
    return this.edits.projectScenarios(actor, projectId, ask);
  }

  /** See ProjectRunsEdits.railwayExisting. */
  railwayExisting(
    actor: ProjectActor,
    projectId: string,
    ask: { statuses?: string[]; kinds?: string[]; limit?: number },
  ): Promise<RailwayExisting | null> {
    return this.edits.railwayExisting(actor, projectId, ask);
  }

  /** See ProjectRunsEdits.railwayChecks. */
  railwayChecks(
    actor: ProjectActor,
    projectId: string,
    scenario?: string,
    findings?: RailFindingsPage,
  ): Promise<RailwayChecked | null> {
    return this.edits.railwayChecks(actor, projectId, scenario, findings);
  }

  /** See ProjectRunsEdits.railwayPins. */
  railwayPins(actor: ProjectActor, projectId: string, railway: unknown): Promise<unknown> {
    return this.edits.railwayPins(actor, projectId, railway);
  }

  /** See ProjectRunsEdits.designChecks. */
  designChecks(
    actor: ProjectActor,
    projectId: string,
    ask: {
      parts?: string[];
      line?: string;
      swept?: boolean;
      include_off?: boolean;
      from?: number;
      count?: number;
    },
  ): Promise<Record<string, unknown>> {
    return this.edits.designChecks(actor, projectId, ask);
  }

  /** See ProjectRunsEdits.railwayPublish. */
  railwayPublish(
    actor: ProjectActor,
    projectId: string,
    baseVersion: number | null,
    scenario?: string,
  ): Promise<RailwayPublished> {
    return this.edits.railwayPublish(actor, projectId, baseVersion, scenario);
  }

  /** See ProjectRunsEdits.fileImport. */
  fileImport(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { kind: string },
  ): Promise<FileImported> {
    return this.edits.fileImport(actor, projectId, ask);
  }

  /** See ProjectRunsEdits.streetLayoutRead. */
  streetLayoutRead(
    actor: ProjectActor,
    projectId: string,
    ask: { action: "read"; bbox: [number, number, number, number]; include_lanes?: boolean },
  ): Promise<unknown> {
    return this.edits.streetLayoutRead(actor, projectId, ask);
  }

  /** See ProjectRunsExports.mapView. */
  mapView(actor: ProjectActor, projectId: string, ask: MapViewAsk): Promise<MapView> {
    return this.exports.mapView(actor, projectId, ask);
  }

  /** See ProjectRunsEdits.streetLayoutChange. */
  streetLayoutChange(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
  ): Promise<Omit<StreetLayoutChange, "doc"> & { version: number; updatedAt: string }> {
    return this.edits.streetLayoutChange(actor, projectId, ask);
  }

  /** See ProjectRunsTables.calendarRun. */
  calendarRun(actor: ProjectActor, projectId: string, ask: CalendarRunAsk): Promise<CalendarRunBuilt> {
    return this.tables.calendarRun(actor, projectId, ask);
  }

  /** See ProjectRunsTables.demandRun. */
  demandRun(actor: ProjectActor, projectId: string): Promise<DemandRunBuilt> {
    return this.tables.demandRun(actor, projectId);
  }

  /** See ProjectRunsCornerMoves.cornerMoves. */
  railwayCornerMoves(
    actor: ProjectActor,
    projectId: string,
    ask: CornerMovesAsk,
  ): Promise<CornerMovesFound | null> {
    return this.corners.cornerMoves(actor, projectId, ask);
  }
}
