import { Module } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import { GbfsClient } from "../gateway/gbfs.client";
import { JobQueueModule } from "../jobs/job-queue.module";
import { ProjectsService } from "../projects/projects.service";
import { StreetNetworkModule } from "../street-network/street-network.module";
import { TerrainModule } from "../terrain/terrain.module";
import { DrawnNetworkService } from "./drawn-network";
import { RunQueue } from "./queue";
import { RunsService } from "./runs.service";
import { LineDesignService } from "./line-design.service";

/**
 * Simulation runs on the background worker (ADR-0023). One module, so the planners' API and the agent tools
 * (ADR-0035 §7) share one pg-boss client.
 */
@Module({
  imports: [JobQueueModule, StreetNetworkModule, TerrainModule],
  providers: [
    AuditService,
    DrawnNetworkService,
    ProjectsService,
    RunQueue,
    RunsService,
    LineDesignService,
    { provide: GbfsClient, useFactory: () => new GbfsClient() },
  ],
  exports: [ProjectsService, RunsService, DrawnNetworkService, LineDesignService],
})
export class SimulationModule {}
