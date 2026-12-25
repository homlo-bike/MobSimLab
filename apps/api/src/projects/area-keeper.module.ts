import { Module } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import { JobQueueModule } from "../jobs/job-queue.module";
import { AreaKeeper } from "./area-keeper";

/** The area keeper (projects/area-keeper.ts): one per process, shared by the API's modules and the jobs process. */
@Module({ imports: [JobQueueModule], providers: [AreaKeeper, AuditService], exports: [AreaKeeper] })
export class AreaKeeperModule {}
