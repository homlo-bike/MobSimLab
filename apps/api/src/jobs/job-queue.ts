import { Inject, Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";
import type { PgBoss, Job } from "pg-boss" with { "resolution-mode": "import" };
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { inBackground } from "../logging/activity";
import { outsideRequest } from "../logging/context";
import { QUEUE_SCHEMA, queueError } from "../simulation/queue";

/**
 * The background jobs' queues (ADR-0054). The API puts a job on a queue and answers at once; the jobs process
 * (`src/jobs.ts`) takes it. A job names only its row (a population layer, an import), which stays the source of
 * truth for status and progress.
 */

/** One queue: its name, how many of its jobs one jobs process runs at once, and how long a job may take. */
export interface JobQueueSpec {
  name: string;
  /** Jobs of this queue one jobs process runs at the same time. */
  atOnce: number;
  /** A job still active after this long is failed by pg-boss (it may be retried, see `retryLimit`). */
  expireInSeconds: number;
  /** How often a job whose process stopped is taken again. */
  retryLimit: number;
  /**
   * pg-boss's queue policy, fixed when the queue is made. "singleton": one job running per `singletonKey` (a
   * project's Overpass imports, one after another), others waiting. Default "standard".
   */
  policy?: "standard" | "singleton";
  /**
   * How often a running job's claim is renewed, s (default 60). A job cancelled from another process
   * (`cancelWhere`) has its `signal` aborted at the next renewal.
   */
  renewSeconds?: number;
}

/** Which jobs of a queue: by their `singletonKey`, or by fields of their data. */
export type JobSelector = { key: string } | { data: object };

/**
 * Sends jobs to their queues and, in the jobs process, takes them. pg-boss starts on first use, so a process that
 * never queues a job never touches it.
 */
@Injectable()
export class JobQueue implements OnApplicationShutdown {
  private readonly log = new Logger("JobQueue");
  private boss: Promise<PgBoss> | null = null;
  private readonly made = new Set<string>();

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Purpose: whether jobs go on the queues (`MOBSIMLAB_JOBS=queue`), not run in the process that starts them. */
  get queued(): boolean {
    return this.config.jobs === "queue";
  }

  /**
   * Purpose: put a job on its queue. `singletonKey` names what the job is about (a layer, an import, a project), for
   * `dropWaiting` and `pending`. On a standard queue it does not stop a second job with the same key; on a singleton
   * queue one job per key runs at a time. Output: the pg-boss job ID. Throws when the queue cannot be reached.
   */
  async send<T extends object>(
    q: JobQueueSpec,
    data: T,
    o: { singletonKey?: string; startAfterSeconds?: number } = {},
  ): Promise<string | null> {
    const boss = await this.queue(q);
    return boss.send(
      q.name,
      { ...data },
      {
        ...(o.singletonKey ? { singletonKey: o.singletonKey } : {}),
        ...(o.startAfterSeconds ? { startAfter: o.startAfterSeconds } : {}),
      },
    );
  }

  /**
   * Purpose: take back the jobs with this key that wait on the queue and have not started (a try planned for later,
   * when the person starts it again now). Running jobs are left alone.
   */
  async dropWaiting(q: JobQueueSpec, key: string): Promise<void> {
    const boss = await this.queue(q);
    const waiting = await boss.findJobs(q.name, { key, queued: true });
    if (waiting.length)
      await boss.deleteJob(
        q.name,
        waiting.map((j) => j.id),
      );
  }

  /** Purpose: whether a job with this key waits on the queue or for another try, not counting one that runs. */
  async waiting(q: JobQueueSpec, key: string): Promise<boolean> {
    return (await this.live(q, key)).some((j) => j.state === "created" || j.state === "retry");
  }

  /** Purpose: whether a job with this key (or data) waits on the queue, waits for another try, or runs. */
  async pending(q: JobQueueSpec, which: string | JobSelector): Promise<boolean> {
    return (await this.live(q, which)).length > 0;
  }

  /**
   * Purpose: cancel the jobs that wait or run (a map data import the person cancelled). A running job's handler
   * sees its `signal` aborted at the next renewal of its claim (`renewSeconds`).
   */
  async cancelWhere(q: JobQueueSpec, which: JobSelector): Promise<void> {
    const ids = (await this.live(q, which)).map((j) => j.id);
    if (ids.length) await (await this.queue(q)).cancel(q.name, ids);
  }

  /** Purpose: a job's state (created, retry, active, completed, cancelled or failed), or null when it is gone. */
  async state(q: JobQueueSpec, id: string): Promise<string | null> {
    const boss = await this.queue(q);
    return (await boss.findJobs(q.name, { id }))[0]?.state ?? null;
  }

  private async live(q: JobQueueSpec, which: string | JobSelector) {
    const boss = await this.queue(q);
    const sel = typeof which === "string" ? { key: which } : which;
    const jobs = await boss.findJobs(q.name, sel);
    return jobs.filter((j) => j.state === "created" || j.state === "retry" || j.state === "active");
  }

  /**
   * Purpose: in the jobs process, take the queue's jobs, at most `atOnce` at a time, and run `handle` for each,
   * outside any request and noted as under way (logging/activity.ts). A job whose handler throws fails; pg-boss
   * takes it again up to `retryLimit` times, as it does a job whose process stopped. `again` says how often this
   * job was taken before.
   */
  async work<T extends object>(
    q: JobQueueSpec,
    handle: (data: T, job: { id: string; again: number; signal: AbortSignal }) => Promise<void>,
  ): Promise<void> {
    const boss = await this.queue(q);
    await boss.work<T>(
      q.name,
      {
        localConcurrency: q.atOnce,
        batchSize: 1,
        ...(q.renewSeconds ? { heartbeatRefreshSeconds: q.renewSeconds } : {}),
      },
      async (jobs: Job<T>[]) => {
        for (const job of jobs)
          await inBackground(`${q.name} ${job.id}`, () =>
            handle(job.data, { id: job.id, again: job.retryCount, signal: job.signal }),
          );
      },
    );
  }

  async onApplicationShutdown(): Promise<void> {
    const b = this.boss;
    this.boss = null;
    if (b) await (await b.catch(() => null))?.stop({ graceful: true, close: true, timeout: 10_000 });
  }

  private async queue(q: JobQueueSpec): Promise<PgBoss> {
    const boss = await this.started();
    if (!this.made.has(q.name)) {
      const settings = {
        retryLimit: q.retryLimit,
        retryDelay: 30,
        expireInSeconds: q.expireInSeconds,
        retentionSeconds: 7 * 24 * 3600,
        deleteAfterSeconds: 7 * 24 * 3600,
      };
      // A queue made by an earlier build takes this build's settings.
      if (await boss.getQueue(q.name)) await boss.updateQueue(q.name, settings);
      else
        await boss.createQueue(q.name, {
          ...settings,
          ...(q.policy ? { policy: q.policy } : {}),
          // The jobs process beats every 60 s; a job of a process that stopped is taken again after 2 minutes.
          heartbeatSeconds: 120,
        });
      this.made.add(q.name);
    }
    return boss;
  }

  private started(): Promise<PgBoss> {
    // Outside any request: pg-boss's timers would otherwise log as the request that started it (simulation/queue.ts).
    this.boss ??= outsideRequest(() => this.start()).catch((e: unknown) => {
      this.boss = null;
      throw e;
    });
    return this.boss;
  }

  private async start(): Promise<PgBoss> {
    const { PgBoss } = await import("pg-boss");
    const boss = new PgBoss({
      host: this.config.db.host,
      port: this.config.db.port,
      database: this.config.db.name,
      user: "mobsimlab_app",
      password: this.config.secrets.db_app_password,
      application_name: "mobsimlab-jobs-queue",
      schema: QUEUE_SCHEMA,
      max: 2,
      createSchema: false,
      migrate: true,
      supervise: true,
      schedule: false,
    });
    boss.on("error", (e: unknown) => this.log.warn(`job queue: ${queueError(e)}`));
    await boss.start();
    return boss;
  }
}
