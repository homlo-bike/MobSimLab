import { type DynamicModule, Module } from "@nestjs/common";
import { StorageUpkeep } from "./projects/upkeep";
import { APP_GUARD, DiscoveryModule } from "@nestjs/core";
import { AgentsModule } from "./agents/agents.module";
import { AdminController } from "./admin/admin.controller";
import { DataLimitsController } from "./admin/data-limits.controller";
import { DataLimitsService } from "./admin/data-limits.service";
import { UsersService } from "./admin/users.service";
import { AuditService } from "./audit/audit.service";
import { AuthController } from "./auth/auth.controller";
import { BasemapsController } from "./basemaps/basemaps.controller";
import { BasemapsService } from "./basemaps/basemaps.service";
import { EsriImageryClient } from "./basemaps/esri.client";
import { MapLayersController } from "./basemaps/map-layers.controller";
import { MapLayersService } from "./basemaps/map-layers.service";
import { OgcClient } from "./basemaps/ogc.client";
import { PanoramaxClient } from "./street-photos/panoramax.client";
import { StreetPhotosController } from "./street-photos/street-photos.controller";
import { StreetPhotosService } from "./street-photos/street-photos.service";
import { AuthService } from "./auth/auth.service";
import { CommentNoticesController, CommentsController } from "./comments/comments.controller";
import { CommentsService } from "./comments/comments.service";
import { LiveController } from "./collab/live.controller";
import { LiveGateway } from "./collab/live.gateway";
import { ComputeGateway } from "./compute/compute.gateway";
import { LiveModule } from "./collab/live.module";
import { OidcService } from "./auth/oidc.service";
import { PictureService } from "./auth/picture.service";
import { SessionService } from "./auth/session.service";
import { ConfigModule } from "./config/config.module";
import { CredentialsAtRest } from "./config/credentials-at-rest";
import type { AppConfig } from "./config/env";
import { HealthController } from "./health/health.controller";
import { LoggingModule } from "./logging/logging.module";
import { StreetNetworkModule } from "./street-network/street-network.module";
import { BenefitsModule } from "./benefits/benefits.module";
import { PopulationLayersController } from "./population/layers.controller";
import { AreaEstimateController, ProjectAreaController } from "./projects/area.controller";
import { AreaFactsService } from "./projects/area-facts";
import { AreaKeeperModule } from "./projects/area-keeper.module";
import { ProjectAreaService } from "./projects/area.service";
import { ProjectResultsController, ProjectResultsService } from "./projects/results";
import { PopulationLayersModule } from "./population/layers.module";
import { PopulationModule } from "./population/population.module";
import { EconomyModule } from "./economy/economy.module";
import { CalendarModule } from "./calendar/calendar.module";
import { PlacesModule } from "./places/places.module";
import { SchematicLayoutModule } from "./schematic-layout/layout.module";
import { TerrainModule } from "./terrain/terrain.module";
import { GeodataModule } from "./geodata/geodata.module";
import { AccessGuard } from "./iam/access.guard";
import { RateLimitService } from "./iam/rate-limit.service";
import { PluginsController } from "./plugins/plugins.controller";
import { PluginsModule } from "./plugins/plugins.module";
import { ProjectsController } from "./projects/projects.controller";
import { ProjectsService } from "./projects/projects.service";
import { SetupController } from "./setup/setup.controller";
import { RunsController } from "./simulation/runs.controller";
import { MslabController } from "./mslab/mslab.controller";
import { MslabContentsService } from "./mslab/contents";
import { MslabFetchedService } from "./mslab/fetched";
import { MslabService } from "./mslab/mslab.service";
import { MslabMapService } from "./mslab/map-data";
import { SimulationModule } from "./simulation/simulation.module";
import { ToolRunner } from "./tool-runner/runner";
import { OpenApiController } from "./openapi/openapi.controller";
import { ApiTokensController } from "./admin/api-tokens.controller";
import { ApiTokenService } from "./iam/api-token.service";

/** Root module. Every route passes the global AccessGuard. */
@Module({})
export class AppModule {
  /**
   * Purpose: assemble the application for a validated configuration.
   * Inputs: config. Output: the root dynamic module.
   */
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        DiscoveryModule,
        LoggingModule,
        LiveModule,
        StreetNetworkModule,
        GeodataModule,
        TerrainModule,
        PopulationModule,
        PopulationLayersModule,
        EconomyModule,
        CalendarModule,
        BenefitsModule,
        PlacesModule,
        SchematicLayoutModule,
        SimulationModule,
        PluginsModule,
        AgentsModule,
        AreaKeeperModule,
      ],
      controllers: [
        HealthController,
        AuthController,
        SetupController,
        AdminController,
        DataLimitsController,
        ProjectsController,
        CommentsController,
        CommentNoticesController,
        LiveController,
        PluginsController,
        BasemapsController,
        MapLayersController,
        StreetPhotosController,
        RunsController,
        MslabController,
        PopulationLayersController,
        ProjectAreaController,
        AreaEstimateController,
        ProjectResultsController,
        OpenApiController,
        ApiTokensController,
      ],
      providers: [
        AuditService,
        DataLimitsService,
        ApiTokenService,
        AuthService,
        CredentialsAtRest,
        BasemapsService,
        { provide: EsriImageryClient, useFactory: () => new EsriImageryClient() },
        MapLayersService,
        { provide: OgcClient, useFactory: () => new OgcClient() },
        StreetPhotosService,
        { provide: PanoramaxClient, useFactory: () => new PanoramaxClient() },
        CommentsService,
        LiveGateway,
        ComputeGateway,
        OidcService,
        PictureService,
        ProjectsService,
        RateLimitService,
        SessionService,
        UsersService,
        MslabService,
        MslabMapService,
        MslabContentsService,
        MslabFetchedService,
        ProjectAreaService,
        ProjectResultsService,
        AreaFactsService,
        ToolRunner,
        // Removes projects 30 days in the bin and ended sign-in sessions, hourly.
        StorageUpkeep,
        { provide: APP_GUARD, useClass: AccessGuard },
      ],
    };
  }
}
