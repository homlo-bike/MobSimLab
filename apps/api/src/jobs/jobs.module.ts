import { type DynamicModule, Module } from "@nestjs/common";
import { ConfigModule } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { LoggingModule } from "../logging/logging.module";
import { GeodataModule } from "../geodata/geodata.module";
import { PopulationLayersModule } from "../population/layers.module";
import { SimulationModule } from "../simulation/simulation.module";
import { JobQueueModule } from "./job-queue.module";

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
        JobQueueModule,
        GeodataModule,
        PopulationLayersModule,
        SimulationModule,
      ],
    };
  }
}
