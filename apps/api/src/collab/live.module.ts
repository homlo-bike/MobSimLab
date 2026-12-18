import { Global, Module } from "@nestjs/common";
import { LiveChanges } from "./live-changes";
import { LiveHub } from "./live.hub";

/**
 * The live change feed for every module (10 §1.2): global, so the projects service each module provides (the
 * agents' and the runs' among them) tells the people who have a project open about a save, and the agent tools
 * show agents at work, through the one hub the live gateway serves.
 */
@Global()
@Module({ providers: [LiveHub, LiveChanges], exports: [LiveHub] })
export class LiveModule {}
