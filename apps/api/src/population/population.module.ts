import { Module } from "@nestjs/common";
import { INTERACTIVE_DEADLINE_MS, OverpassClient } from "../gateway/overpass.client";
import { GhslClient } from "../gateway/ghsl.client";
import { HrslClient, hrslSettings } from "../gateway/hrsl.client";
import { WorldPopClient } from "../gateway/worldpop.client";
import { PopulationController } from "./population.controller";
import { PopulationService } from "./population.service";

/**
 * People per 100 m cell for the noise map's population exposure (ADR-0038): from WorldPop, else GHSL, else
 * Meta's high-resolution maps. The GHSL client is shared with the population layers, so both use one download
 * folder.
 */
@Module({
  controllers: [PopulationController],
  providers: [
    PopulationService,
    {
      provide: OverpassClient,
      useFactory: () => new OverpassClient({ deadlineMs: INTERACTIVE_DEADLINE_MS }),
    },
    { provide: WorldPopClient, useFactory: () => new WorldPopClient() },
    { provide: GhslClient, useFactory: () => new GhslClient() },
    {
      // The last source for people counts; none when MOBSIMLAB_HRSL=off.
      provide: HrslClient,
      useFactory: () => {
        const s = hrslSettings();
        return s ? new HrslClient(s) : null;
      },
    },
  ],
  exports: [PopulationService, WorldPopClient, GhslClient],
})
export class PopulationModule {}
