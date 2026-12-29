import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type QueryResult,
} from "kysely";
import type { JobQueueSpec, JobSelector } from "../src/jobs/job-queue";
import {
  GeodataService,
  MAP_DATA_QUEUE,
  type MapDataJob,
  type MapDataTask,
  OVERPASS_QUEUE,
} from "../src/geodata/geodata.service";

/** A queue that keeps what is sent, cancelled and asked about, and can be made to fail. */
function fakeQueue(o: { fail?: boolean; pending?: string[]; states?: Record<string, string> } = {}) {
  const sent: { queue: string; data: MapDataJob; key?: string }[] = [];
  const cancelled: { queue: string; which: JobSelector }[] = [];
  type Worker = (d: MapDataJob, job: { id: string; signal: AbortSignal }) => Promise<void>;
  const workers = new Map<string, Worker>();
  const q = {
    queued: true,
    send: async (spec: JobQueueSpec, data: MapDataJob, opt: { singletonKey?: string }) => {
      if (o.fail) throw new Error("queue down");
      sent.push({ queue: spec.name, data, key: opt.singletonKey });
      return "job";
    },
    cancelWhere: async (spec: JobQueueSpec, which: JobSelector) => {
      cancelled.push({ queue: spec.name, which });
    },
    pending: async (_spec: JobQueueSpec, which: { data: { importId: string } }) =>
      (o.pending ?? []).includes(which.data.importId),
    work: async (spec: JobQueueSpec, fn: Worker) => {
      workers.set(spec.name, fn);
    },
    state: async (_spec: JobQueueSpec, id: string) => o.states?.[id] ?? null,
  };
  return { q, sent, cancelled, workers };
}

type Internals = {
  enqueue: (id: string, projectId: string, lane: "own" | "shared", task: MapDataTask) => void;
  stop: (id: string) => void;
  failLost: (jobs: unknown) => Promise<void>;
  importsMoved: (projectId: string) => void;
  runQueued: (id: string, job: () => Promise<void>) => Promise<void>;
  cancelled: Set<string>;
  aborts: Map<string, AbortController>;
  sweep: NodeJS.Timeout | null;
  idle: () => Promise<void>;
  runTask: (id: string, projectId: string, task: MapDataTask) => Promise<void>;
  importsMissed: (since: Date) => Promise<void>;
  dirs: { uploads: string };
  workQueue: () => Promise<void>;
};

/** A database that answers every query with `answer(sql)`'s rows. */
function fakeDb(answer: (sql: string) => unknown[]) {
  const connection: DatabaseConnection = {
    executeQuery: async <R>(q: CompiledQuery): Promise<QueryResult<R>> => ({ rows: answer(q.sql) as R[] }),
    // eslint-disable-next-line require-yield
    streamQuery: async function* () {
      throw new Error("not streamed");
    },
  };
  const driver: Driver = {
    init: async () => {},
    acquireConnection: async () => connection,
    beginTransaction: async () => {},
    commitTransaction: async () => {},
    rollbackTransaction: async () => {},
    releaseConnection: async () => {},
    destroy: async () => {},
  };
  return new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
}

/** The service's queue path alone, with a database that answers `answer`. */
function service(jobs: unknown, answer: (sql: string) => unknown[] = () => []) {
  const s = Object.create(GeodataService.prototype) as GeodataService;
  const notes: string[] = [];
  Object.assign(s, {
    jobs,
    log: { warn: (m: string) => notes.push(`warn ${m}`) },
    cancelled: new Set(),
    aborts: new Map(),
    sending: new Set(),
    lanes: { idle: async () => {} },
    listeners: [(p: string) => notes.push(`changed ${p}`)],
    moving: new Map(),
    finished: new Map(),
    sweep: null,
    followSweep: { timer: null },
    followers: new Map(),
    followTimers: new Map(),
    dirs: { uploads: join(tmpdir(), "msl-no-uploads") },
    db: fakeDb(answer),
    fail: async (id: string, e: Error) => {
      notes.push(`failed ${id}: ${e.message}`);
    },
  });
  return { x: s as unknown as Internals, notes };
}

describe("map data imports on the queues (ADR-0054)", () => {
  it("puts an Overpass import on the per-project queue and the others on the shared one", async () => {
    const { q, sent } = fakeQueue();
    const { x } = service(q);
    x.enqueue("i1", "p1", "own", { kind: "osm", planned: false, regions: [] });
    x.enqueue("i2", "p1", "shared", { kind: "dem" });
    x.enqueue("i3", "p2", "shared", { kind: "osm", planned: true, upload: "/data/up.osm.pbf" });
    await x.idle();
    expect(sent).toEqual([
      {
        queue: OVERPASS_QUEUE.name,
        key: "p1",
        data: { importId: "i1", projectId: "p1", task: { kind: "osm", planned: false, regions: [] } },
      },
      {
        queue: MAP_DATA_QUEUE.name,
        key: "i2",
        data: { importId: "i2", projectId: "p1", task: { kind: "dem" } },
      },
      {
        queue: MAP_DATA_QUEUE.name,
        key: "i3",
        data: {
          importId: "i3",
          projectId: "p2",
          task: { kind: "osm", planned: true, upload: "/data/up.osm.pbf" },
        },
      },
    ]);
  });

  it("fails the import when its queue cannot be reached", async () => {
    const { q } = fakeQueue({ fail: true });
    const { x, notes } = service(q);
    x.enqueue("i1", "p1", "shared", { kind: "dem" });
    await x.idle();
    expect(notes.filter((n) => n.startsWith("failed"))).toEqual([
      "failed i1: The import could not be started; start it again",
    ]);
  });

  it("cancels a running import's job on both queues", async () => {
    const { q, cancelled } = fakeQueue();
    const { x } = service(q);
    x.stop("i1");
    // It runs in the jobs process: nothing is noted here, where the set would only grow.
    expect(x.cancelled.has("i1")).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(cancelled).toEqual([
      { queue: MAP_DATA_QUEUE.name, which: { data: { importId: "i1" } } },
      { queue: OVERPASS_QUEUE.name, which: { data: { importId: "i1" } } },
    ]);
  });

  it("stops an import whose job was cancelled, as a Cancel; one stopped otherwise is not a cancel", async () => {
    // j1 was cancelled from the API; j2's claim went for another reason (its heartbeat was lost).
    const { q, workers } = fakeQueue({ states: { j1: "cancelled", j2: "failed" } });
    const { x } = service(q);
    let seen: AbortSignal | undefined;
    Object.assign(x, {
      runQueued: async (id: string, job: () => Promise<void>) => {
        const ac = new AbortController();
        x.aborts.set(id, ac);
        seen = ac.signal;
        void job;
        await new Promise((r) => setTimeout(r, 10));
      },
    });
    await x.workQueue();
    if (x.sweep) clearInterval(x.sweep);
    const handle = workers.get(MAP_DATA_QUEUE.name)!;
    const claim = new AbortController();
    const running = handle(
      { importId: "i1", projectId: "p1", task: { kind: "dem" } },
      { id: "j1", signal: claim.signal },
    );
    claim.abort(new Error("job j1 is no longer active under this worker's claim"));
    await running;
    expect(seen?.aborted).toBe(true);
    expect(x.cancelled.has("i1")).toBe(true);

    const shutdown = new AbortController();
    const other = handle(
      { importId: "i2", projectId: "p1", task: { kind: "dem" } },
      { id: "j2", signal: shutdown.signal },
    );
    shutdown.abort(new Error("job j2 is no longer active under this worker's claim"));
    await other;
    expect(x.cancelled.has("i2")).toBe(false);
    expect(workers.has(OVERPASS_QUEUE.name)).toBe(true);
  });

  it("marks failed the imports left with no job, and leaves those with one", async () => {
    const { q } = fakeQueue({ pending: ["i2"] });
    const updates: string[] = [];
    const { x } = service(q, (t) => {
      if (t.trim().startsWith("UPDATE")) updates.push(t);
      return t.trim().startsWith("SELECT") ? [{ id: "i1" }, { id: "i2" }] : [];
    });
    await x.failLost(q);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatch(/SET status = 'failed'/);
  });

  it("in the API, drops what readers kept only when a project's finished imports change", async () => {
    const { q } = fakeQueue();
    let done = "a";
    const { x, notes } = service(q, () => [{ ids: done }]);
    const settle = () => new Promise((r) => setTimeout(r, 1_100));
    x.importsMoved("p1");
    x.importsMoved("p1");
    await settle();
    expect(notes).toEqual(["changed p1"]);
    // Progress of a running import: nothing finished.
    x.importsMoved("p1");
    await settle();
    expect(notes).toEqual(["changed p1"]);
    done = "a,b";
    x.importsMoved("p1");
    await settle();
    expect(notes).toEqual(["changed p1", "changed p1"]);
  }, 10_000);

  it("removes an import's upload once it has run, also when it was cancelled before it ran", async () => {
    const uploads = mkdtempSync(join(tmpdir(), "msl-uploads-"));
    try {
      const { q } = fakeQueue();
      const { x } = service(q);
      // Cancelled while it waited: runQueued finds it no longer queued and does nothing.
      Object.assign(x, { dirs: { uploads }, runQueued: async () => {} });
      const file = join(uploads, "a.osm.pbf");
      writeFileSync(file, "x");
      await x.runTask("i1", "p1", { kind: "osm", planned: false, upload: file });
      expect(existsSync(file)).toBe(false);
    } finally {
      rmSync(uploads, { recursive: true, force: true });
    }
  });

  it("refuses an upload path outside the uploads folder, and leaves that file alone", async () => {
    const uploads = mkdtempSync(join(tmpdir(), "msl-uploads-"));
    const elsewhere = mkdtempSync(join(tmpdir(), "msl-elsewhere-"));
    try {
      const { q } = fakeQueue();
      const { x } = service(q);
      let error = "";
      Object.assign(x, {
        dirs: { uploads },
        get: async (id: string) => ({ id }),
        runQueued: async (_id: string, job: () => Promise<void>) => {
          await job().catch((e: Error) => (error = e.message));
        },
      });
      const file = join(elsewhere, "keep.tif");
      writeFileSync(file, "x");
      await x.runTask("i1", "p1", {
        kind: "dem_upload",
        file,
        options: {
          upload: { name: "keep.tif", bytes: 1 },
          crs: null,
          sourceName: null,
          licence: null,
          accuracyM: null,
        },
      });
      expect(error).toMatch(/not in the uploads folder/);
      expect(existsSync(file)).toBe(true);
    } finally {
      rmSync(uploads, { recursive: true, force: true });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it("in the API, reads again the projects whose imports finished while announcements were missed", async () => {
    const { q } = fakeQueue();
    const { x, notes } = service(q, () => [{ project_id: "p1" }, { project_id: "p2" }]);
    await x.importsMissed(new Date());
    expect(notes).toEqual(["changed p1", "changed p2"]);
  });
});

describe("map data following the area on the queue (optional project area, phase 4.4)", () => {
  /** A queue holding at most one follow per project, with when it is due. */
  function followQueue() {
    const planned = new Map<string, number>();
    const log: string[] = [];
    const q = {
      queued: true,
      send: async (spec: JobQueueSpec, data: { projectId: string }, o: { startAfterSeconds?: number }) => {
        planned.set(data.projectId, o.startAfterSeconds ?? 0);
        log.push(`send ${spec.name} ${o.startAfterSeconds ?? 0}`);
        return "job";
      },
      waiting: async (_spec: JobQueueSpec, key: string) => planned.has(key),
      dropWaiting: async (_spec: JobQueueSpec, key: string) => {
        if (planned.delete(key)) log.push("drop");
      },
    };
    return { q, planned, log };
  }

  it("plans a follow soon in place of one planned for the end of a grace, and never the other way", async () => {
    const { q, planned, log } = followQueue();
    const { x } = service(q, (sql) => (sql.includes("EXISTS") ? [{ has: true }] : []));
    const s = x as unknown as { planFollow: (p: string, ms?: number) => Promise<void> };
    await s.planFollow("p1", 24 * 3600_000);
    await s.planFollow("p1");
    expect(planned.get("p1")).toBe(30);
    await s.planFollow("p1", 24 * 3600_000);
    expect(planned.get("p1")).toBe(30);
    expect(log).toEqual(["send map-data-follow 86400", "drop", "send map-data-follow 30"]);
  });
});
