import { Global, Module } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import { SessionService } from "../auth/session.service";
import { CopernicusDemClient } from "../gateway/copernicus-dem.client";
import { TerrainTilesClient, terrainTilesSettings } from "../gateway/terrain-tiles.client";
import { JobQueueModule } from "../jobs/job-queue.module";
import { ProjectDataCache } from "../projects/data-cache";
import { ProjectsService } from "../projects/projects.service";
import { AreaDetailService } from "./area-detail";
import { GeodataController } from "./geodata.controller";
import { GeodataReader } from "./geodata-reader";
import { GeodataService } from "./geodata.service";
import { ProjectGate } from "./project-gate";
import { SharedDataStore } from "./shared-data";

/**
 * OpenStreetMap and elevation imported per project area (06-gis §2 and §4, ADR-0046), and the readers the
 * street-network and terrain services use when a project has an import. Global, so those modules take the
 * readers as optional dependencies: assembled without this module (as some tests do), they serve live data only.
 */
@Global()
@Module({
  imports: [JobQueueModule],
  controllers: [GeodataController],
  providers: [
    AuditService,
    ProjectsService,
    SessionService,
    GeodataService,
    ProjectGate,
    AreaDetailService,
    GeodataReader,
    ProjectDataCache,
    SharedDataStore,
    {
      provide: CopernicusDemClient,
      useFactory: (shared: SharedDataStore) => new CopernicusDemClient({ store: shared.glo30() }),
      inject: [SharedDataStore],
    },
    {
      // Heights for cells the GLO-30 bucket cannot give; none when MOBSIMLAB_TERRAIN_TILES=off.
      provide: TerrainTilesClient,
      useFactory: () => {
        const s = terrainTilesSettings();
        return s ? new TerrainTilesClient(s) : null;
      },
    },
  ],
  exports: [
    GeodataService,
    GeodataReader,
    ProjectGate,
    AreaDetailService,
    ProjectsService,
    ProjectDataCache,
    SharedDataStore,
  ],
})
export class GeodataModule {}
