import { describe, expect, it } from "vitest";
import type { JobQueueSpec } from "../src/jobs/job-queue";
import { RunsNetworks } from "../src/simulation/runs/networks";
import { STREET_TILES_QUEUE, type StreetsJob } from "../src/simulation/runs.service";

type Internals = { loadStreets(job: StreetsJob): Promise<void> };

/** The runs' choice between the queue and this process: loading and settling are stand-ins that note it. */
function service(jobs: unknown) {
  const s = Object.create(RunsNetworks.prototype) as RunsNetworks;
  const notes: string[] = [];
  Object.assign(s, {
    jobs,
    log: { warn: () => {} },
    prepareStreets: async (id: string, _p: string, kind: string, tiles: unknown[]) => {
      notes.push(`load ${kind} ${id} ${tiles.length}`);
    },
    runQueue: {
      settle: async (id: string, status: string, error: string) => {
        notes.push(`${status} ${id}: ${error}`);
        return true;
      },
    },
  });
  return { x: s as unknown as Internals, notes };
}

const job: StreetsJob = {
  runId: "r1",
  projectId: "p1",
  kind: "simulation",
  tiles: [
    [1, 2],
    [3, 4],
  ],
  simulation: { roadTiles: 1, bikesFor: [[3, 4]] },
};

describe("street tiles on the queue (ADR-0054)", () => {
  it("queues the run's tiles by its id and loads nothing itself", async () => {
    const sent: { q: string; data: unknown; key?: string }[] = [];
    const { x, notes } = service({
      queued: true,
      send: async (q: JobQueueSpec, data: unknown, o: { singletonKey?: string }) => {
        sent.push({ q: q.name, data, key: o.singletonKey });
        return "j1";
      },
    });
    await x.loadStreets(job);
    expect(notes).toEqual([]);
    expect(sent).toEqual([{ q: STREET_TILES_QUEUE.name, data: job, key: "r1" }]);
  });

  it("fails the run when the queue cannot be reached", async () => {
    const { x, notes } = service({
      queued: true,
      send: async () => {
        throw new Error("queue down");
      },
    });
    await x.loadStreets(job);
    expect(notes).toEqual(["failed r1: the run could not be queued; try again in a moment"]);
  });

  it("loads them in this process when jobs run here", async () => {
    for (const jobs of [undefined, { queued: false }]) {
      const { x, notes } = service(jobs);
      await x.loadStreets(job);
      await new Promise((r) => setTimeout(r, 0));
      expect(notes).toEqual(["load simulation r1 2"]);
    }
  });
});
