import { describe, expect, it } from "vitest";
import type { JobQueueSpec } from "../src/jobs/job-queue";
import {
  POPULATION_QUEUE,
  PopulationLayersService,
  type PopulationJob,
} from "../src/population/layers.service";
import type { ProjectActor } from "../src/projects/projects.service";

const actor: ProjectActor = {
  userId: "u1",
  role: "member" as ProjectActor["role"],
  ipHash: null,
  requestId: "r1",
  agent: { connectionId: "c1", client: "test", tool: "set_project_area" },
};

interface Sent {
  data: PopulationJob;
  o: { singletonKey?: string; startAfterSeconds?: number };
}

/** A queue that keeps what is sent and taken back, and can be made to fail. */
function fakeQueue(fail = false) {
  const sent: Sent[] = [];
  const dropped: string[] = [];
  const q = {
    queued: true,
    send: async (_q: JobQueueSpec, data: PopulationJob, o: Sent["o"]) => {
      if (fail) throw new Error("queue down");
      sent.push({ data: JSON.parse(JSON.stringify(data)) as PopulationJob, o });
      return "job-1";
    },
    dropWaiting: async (_q: JobQueueSpec, key: string) => {
      if (fail) throw new Error("queue down");
      dropped.push(key);
    },
  };
  return { q, sent, dropped };
}

type Internals = {
  launch: (
    actor: ProjectActor,
    projectId: string,
    id: string,
    run: () => Promise<void>,
    origin?: { replaces?: string },
  ) => void;
  fromQueue: (job: PopulationJob, again: number) => Promise<void>;
  running: Set<Promise<void>>;
};

/**
 * The service's queue path alone: the import itself, the layer, reopening and marking failed are stand-ins that note
 * what happened.
 */
function service(jobs: unknown, o: { status?: string; reopens?: boolean; fails?: Error } = {}) {
  const s = Object.create(PopulationLayersService.prototype) as PopulationLayersService;
  const notes: string[] = [];
  Object.assign(s, {
    jobs,
    running: new Set(),
    retries: new Map(),
    retryAfterMs: [300_000, 900_000],
    log: { warn: () => {} },
    inTurn: async (_id: string, run: () => Promise<void>) => {
      if ((o.status ?? "importing") !== "importing") return false;
      await run();
      return true;
    },
    reopen: async (id: string) => {
      notes.push(`reopen ${id}`);
      return o.reopens ?? true;
    },
    layer: async (_p: string, id: string) => ({ id, source: "worldpop", options: {} }),
    rerun: () => async () => {
      notes.push("import");
      if (o.fails) throw o.fails;
    },
    failed: async (id: string, msg: string) => {
      notes.push(`failed ${id}: ${msg}`);
    },
    replace: async (_a: ProjectActor, _p: string, earlier: string, by: string) => {
      notes.push(`replace ${earlier} by ${by}`);
    },
  });
  const x = s as unknown as Internals;
  const settle = () => Promise.all([...x.running]);
  return { x, notes, settle };
}

const temporary = Object.assign(new Error("WorldPop is busy"), { temporary: true });

describe("population imports on the queue (ADR-0054)", () => {
  it("queues an import by its layer alone, taking back a later try that waited for it", async () => {
    const { q, sent, dropped } = fakeQueue();
    const { x, notes, settle } = service(q);
    let ranHere = false;
    x.launch(actor, "p1", "l1", async () => void (ranHere = true), { replaces: "l0" });
    await settle();
    expect(ranHere).toBe(false);
    expect(notes).toEqual([]);
    expect(dropped).toEqual(["l1"]);
    expect(sent).toEqual([
      {
        data: { layerId: "l1", projectId: "p1", actor, replaces: "l0", tries: 0 },
        o: { singletonKey: "l1" },
      },
    ]);
  });

  it("marks the layer failed when the queue cannot be reached", async () => {
    const { q } = fakeQueue(true);
    const { x, notes, settle } = service(q);
    x.launch(actor, "p1", "l1", async () => {});
    await settle();
    expect(notes).toEqual(["failed l1: The import could not be started; start it again"]);
  });

  it("runs a queued import and lets it take the place of the earlier layer", async () => {
    const { q, sent } = fakeQueue();
    const { x, notes } = service(q);
    await x.fromQueue({ layerId: "l1", projectId: "p1", actor, replaces: "l0", tries: 0 }, 0);
    expect(notes).toEqual(["import", "replace l0 by l1"]);
    expect(sent).toEqual([]);
  });

  it("puts the next try on the queue for later after an outage that passes", async () => {
    const { q, sent } = fakeQueue();
    const { x, notes } = service(q, { fails: temporary });
    const job = { layerId: "l1", projectId: "p1", actor, tries: 0 };
    await x.fromQueue(job, 0);
    expect(notes).toEqual(["import", "failed l1: WorldPop is busy"]);
    expect(sent).toEqual([{ data: { ...job, tries: 1 }, o: { singletonKey: "l1", startAfterSeconds: 300 } }]);
  });

  it("does not try again after the last wait, nor after a lasting failure", async () => {
    const { q, sent } = fakeQueue();
    await service(q, { fails: temporary }).x.fromQueue(
      { layerId: "l1", projectId: "p1", actor, tries: 2 },
      0,
    );
    await service(q, { fails: new Error("no such year") }).x.fromQueue(
      { layerId: "l2", projectId: "p1", actor, tries: 0 },
      0,
    );
    expect(sent).toEqual([]);
  });

  it("starts a later try only while the layer is still failed", async () => {
    const { q } = fakeQueue();
    const started = service(q, { reopens: false });
    await started.x.fromQueue({ layerId: "l1", projectId: "p1", actor, tries: 1 }, 0);
    expect(started.notes).toEqual(["reopen l1"]);
    const still = service(q);
    await still.x.fromQueue({ layerId: "l1", projectId: "p1", actor, tries: 1 }, 0);
    expect(still.notes).toEqual(["reopen l1", "import"]);
  });

  it("goes on with a job taken again after its jobs process stopped, while the layer is importing", async () => {
    const { q } = fakeQueue();
    const { x, notes } = service(q, { reopens: false });
    await x.fromQueue({ layerId: "l1", projectId: "p1", actor, tries: 1 }, 1);
    expect(notes).toEqual(["import"]);
  });

  it("leaves a layer that is no longer importing alone", async () => {
    const { q } = fakeQueue();
    const { x, notes } = service(q, { status: "ready" });
    await x.fromQueue({ layerId: "l1", projectId: "p1", actor, tries: 0 }, 0);
    expect(notes).toEqual([]);
  });

  it("runs one import at a time, as in the API", () => {
    expect(POPULATION_QUEUE.atOnce).toBe(1);
  });
});
