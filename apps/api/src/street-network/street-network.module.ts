import { Module } from "@nestjs/common";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { INTERACTIVE_DEADLINE_MS, OverpassClient } from "../gateway/overpass.client";
import { StreetNetworkController } from "./street-network.controller";
import { StreetNetworkService } from "./street-network.service";

/** Streets for the street line editor (ADR-0031), from the project's OSM import when it has one (ADR-0046). */
@Module({
  controllers: [StreetNetworkController],
  providers: [
    StreetNetworkService,
    {
      provide: OverpassClient,
      // Street tiles use up to 3 of a server's slots at once (the main mirror has 8; O76); the jobs process, which
      // loads runs' tiles, 2 more.
      useFactory: (config?: AppConfig) =>
        new OverpassClient({ deadlineMs: INTERACTIVE_DEADLINE_MS, parallel: config?.jobsProcess ? 2 : 3 }),
      inject: [{ token: APP_CONFIG, optional: true }],
    },
  ],
  exports: [StreetNetworkService],
})
export class StreetNetworkModule {}
