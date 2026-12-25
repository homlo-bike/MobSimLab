import { type DynamicModule, Module } from "@nestjs/common";
import { LiveModule } from "../collab/live.module";
import { ConfigModule } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { LoggingModule } from "../logging/logging.module";
import { GeodataModule } from "../geodata/geodata.module";
import { PopulationLayersModule } from "../population/layers.module";
import { SimulationModule } from "../simulation/simulation.module";
import { JobQueueModule } from "./job-queue.module";
import { AreaKeeperModule } from "../projects/area-keeper.module";

/**
 * What the jobs process (`src/jobs.ts`, ADR-0054) loads: the configuration, the database, the log, and the
 * modules whose jobs it runs. No HTTP server, controllers or upkeep: those stay in the API.
 */
@Module({})
export class JobsModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: JobsModule,
      imports: [
        ConfigModule.forRoot(config),
        LoggingModule,
        // The database's announcements: an import removed in the API drops what this process's readers kept of it.
        LiveModule,
        JobQueueModule,
        GeodataModule,
        PopulationLayersModule,
        SimulationModule,
        // The automatic project areas (projects/area-keeper.ts).
        AreaKeeperModule,
      ],
    };
  }
}
