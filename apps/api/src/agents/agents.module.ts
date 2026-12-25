import { Module } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import { SessionService } from "../auth/session.service";
import { RateLimitService } from "../iam/rate-limit.service";
import { StreetNetworkModule } from "../street-network/street-network.module";
import { StreetNetworkService } from "../street-network/street-network.service";
import { PluginsModule } from "../plugins/plugins.module";
import { MslabContentsService } from "../mslab/contents";
import { MslabService } from "../mslab/mslab.service";
import { MslabMapService } from "../mslab/map-data";
import { MslabFetchedService } from "../mslab/fetched";
import { ToolRunner } from "../tool-runner/runner";
import { GeodataModule } from "../geodata/geodata.module";
import { PopulationModule } from "../population/population.module";
import { PopulationLayersModule } from "../population/layers.module";
import { ProjectResultsService } from "../projects/results";
import { BenefitsModule } from "../benefits/benefits.module";
import { EconomyModule } from "../economy/economy.module";
import { AreaFactsService } from "../projects/area-facts";
import { AreaKeeperModule } from "../projects/area-keeper.module";
import { ProjectAreaService } from "../projects/area.service";
import { CommentsService } from "../comments/comments.service";
import { BasemapsService } from "../basemaps/basemaps.service";
import { EsriImageryClient } from "../basemaps/esri.client";
import { TerrainModule } from "../terrain/terrain.module";
import { ProjectRunsService } from "../simulation/project-runs";
import { SimulationModule } from "../simulation/simulation.module";
import { AccessService } from "./access.service";
import { AgentEditsService } from "./edits.service";
import { AgentsController } from "./agents.controller";
import { AssignmentsController } from "./assignments.controller";
import { AssignmentsService } from "./assignments.service";
import { AgentChatController } from "./chat.controller";
import { AgentChatService } from "./chat.service";
import { ChatRetention } from "./chat-retention";
import { AnalysisService } from "./analysis.service";
import { McpController } from "./mcp.controller";
import { NetworkService, TILE_SOURCE } from "./network.service";
import { OAuthController } from "./oauth.controller";
import { OAuthService } from "./oauth.service";
import { ScenariosService } from "./scenarios.service";

/**
 * AI agent integration (ADR-0035): the MCP endpoint, its OAuth 2.1 authorization server, agent scenarios and
 * the analyses agents run. MobSimLab never calls a model; agents connect from outside.
 */
@Module({
  imports: [
    StreetNetworkModule,
    SimulationModule,
    PluginsModule,
    BenefitsModule,
    EconomyModule,
    TerrainModule,
    GeodataModule,
    PopulationModule,
    PopulationLayersModule,
    AreaKeeperModule,
  ],
  controllers: [McpController, OAuthController, AgentsController, AgentChatController, AssignmentsController],
  providers: [
    AuditService,
    SessionService,
    RateLimitService,
    OAuthService,
    AssignmentsService,
    ScenariosService,
    AgentChatService,
    // Deletes chat messages past their project's time limit, hourly.
    ChatRetention,
    AnalysisService,
    AccessService,
    // What agents changed, with undo, and their proposals (Connected agents).
    AgentEditsService,
    NetworkService,
    ProjectResultsService,
    MslabContentsService,
    // The .mslab file an agent saves (export_project_file), as the project's Save as file makes it.
    MslabService,
    MslabMapService,
    MslabFetchedService,
    ToolRunner,
    ProjectRunsService,
    AreaFactsService,
    // Projects, their area and comments as agents change them (manage.tools.ts).
    ProjectAreaService,
    CommentsService,
    // Aerial imagery under the pictures agents look at (view.tools.ts).
    BasemapsService,
    { provide: EsriImageryClient, useFactory: () => new EsriImageryClient() },
    { provide: TILE_SOURCE, useExisting: StreetNetworkService },
  ],
  // The simulation runs' controller builds a simulation's Ridership step input with it.
  exports: [ProjectRunsService],
})
export class AgentsModule {}
