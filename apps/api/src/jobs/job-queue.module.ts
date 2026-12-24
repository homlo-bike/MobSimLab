import { Module } from "@nestjs/common";
import { JobQueue } from "./job-queue";

/** The background jobs' queues (ADR-0054), one instance per process: the API sends jobs, the jobs process takes them. */
@Module({ providers: [JobQueue], exports: [JobQueue] })
export class JobQueueModule {}
