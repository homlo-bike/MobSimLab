import { HttpException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { CallerTurns, TurnAbortedError } from "../src/caller-turns";

/** A task that ends when told. */
function held() {
  let end!: () => void;
  const until = new Promise<void>((r) => (end = r));
  let started = false;
  return {
    task: async () => {
      started = true;
      await until;
    },
    end: () => end(),
    started: () => started,
  };
}
const soon = () => new Promise((r) => setTimeout(r, 0));
const limits = { atOnce: 2, perCaller: 1, waitingPerCaller: 2, waiting: 3 };

describe("turns for heavy work", () => {
  it("runs one task a caller and two in all, and starts the waiting ones in order", async () => {
    const turns = new CallerTurns(limits, "busy");
    const [a1, a2, b1, c1] = [held(), held(), held(), held()];
    const all = [turns.run("a", a1.task), turns.run("a", a2.task), turns.run("b", b1.task)];
    all.push(turns.run("c", c1.task));
    await soon();
    expect([a1, a2, b1, c1].map((t) => t.started())).toEqual([true, false, true, false]);
    // `a` still works on its first task: its second is passed over for `c`.
    b1.end();
    await soon();
    expect([a2, c1].map((t) => t.started())).toEqual([false, true]);
    a1.end();
    await soon();
    expect(a2.started()).toBe(true);
    a2.end();
    c1.end();
    await Promise.all(all);
  });

  it("refuses with 429 once too much waits, for a caller and in all", async () => {
    const turns = new CallerTurns(limits, "busy");
    const h = held();
    const all = [1, 2, 3].map(() => turns.run("a", h.task));
    const refused = await turns.run("a", h.task).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(HttpException);
    expect((refused as HttpException).getStatus()).toBe(429);
    all.push(turns.run("b", h.task), turns.run("b", h.task));
    await expect(turns.run("c", h.task)).rejects.toThrow("busy");
    h.end();
    await Promise.all(all);
  });

  it("takes a stopped task out of the queue, and frees the turn of one that fails", async () => {
    const turns = new CallerTurns(limits, "busy");
    const h = held();
    const first = turns.run("a", async () => {
      await h.task();
      throw new Error("failed");
    });
    const stop = new AbortController();
    const gone = held();
    const waiting = turns.run("a", gone.task, stop.signal);
    stop.abort();
    await expect(waiting).rejects.toBeInstanceOf(TurnAbortedError);
    h.end();
    await expect(first).rejects.toThrow("failed");
    expect(gone.started()).toBe(false);
    expect(await turns.run("a", async () => 1)).toBe(1);
  });
});
