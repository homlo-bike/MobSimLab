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
function fakeQueue(o: { fail?: boolean; pending?: string[] } = {}) {
  const sent: { queue: string; data: MapDataJob; key?: string }[] = [];
  const cancelled: { queue: string; which: JobSelector }[] = [];
  const workers = new Map<string, (d: MapDataJob, job: { signal: AbortSignal }) => Promise<void>>();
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
    work: async (spec: JobQueueSpec, fn: (d: MapDataJob, job: { signal: AbortSignal }) => Promise<void>) => {
      workers.set(spec.name, fn);
    },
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
    await new Promise((r) => setTimeout(r, 0));
    expect(cancelled).toEqual([
      { queue: MAP_DATA_QUEUE.name, which: { data: { importId: "i1" } } },
      { queue: OVERPASS_QUEUE.name, which: { data: { importId: "i1" } } },
    ]);
    expect(x.cancelled.has("i1")).toBe(true);
  });

  it("stops an import whose job was cancelled, as a Cancel; one stopped otherwise is not a cancel", async () => {
    const { q, workers } = fakeQueue();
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
      { signal: claim.signal },
    );
    claim.abort(new Error("job j1 is no longer active under this worker's claim"));
    await running;
    expect(seen?.aborted).toBe(true);
    expect(x.cancelled.has("i1")).toBe(true);

    const shutdown = new AbortController();
    const other = handle(
      { importId: "i2", projectId: "p1", task: { kind: "dem" } },
      { signal: shutdown.signal },
    );
    shutdown.abort(new Error("stopping"));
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
});
