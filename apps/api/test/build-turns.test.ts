import { afterEach, describe, expect, it } from "vitest";
import { CallerGoneError } from "../src/agents/agent-call";
import { buildSlots, buildTurn } from "../src/simulation/project-runs/thread";

/** The turns of the agents' builds (project-runs/thread.ts): a few at once, round the agents that wait. */
describe("build turns", () => {
  const slots = buildSlots.slots;
  afterEach(() => {
    buildSlots.slots = slots;
  });

  it("runs as many builds at once as there are slots, and gives turns round the agents that wait", async () => {
    buildSlots.slots = 2;
    const order: string[] = [];
    const turn = (owner: string, name: string) =>
      buildTurn(owner, undefined).then((release) => {
        order.push(name);
        return release;
      });
    const a1 = await turn("a", "a1");
    const a2 = await turn("a", "a2");
    // Agent a asks for three more, then b for one: b goes next, not after all of a's.
    const a3 = turn("a", "a3");
    const a4 = turn("a", "a4");
    const a5 = turn("a", "a5");
    const b1 = turn("b", "b1");
    await Promise.resolve();
    expect(order).toEqual(["a1", "a2"]);
    a1();
    a1(); // Giving a turn back twice frees one slot only.
    await Promise.resolve();
    expect(order).toEqual(["a1", "a2", "a3"]);
    a2();
    await Promise.resolve();
    expect(order).toEqual(["a1", "a2", "a3", "b1"]);
    (await b1)();
    (await a3)();
    (await a4)();
    (await a5)();
    expect(order).toEqual(["a1", "a2", "a3", "b1", "a4", "a5"]);
  });

  it("gives a page's build the next turn, ahead of the agents that wait", async () => {
    buildSlots.slots = 1;
    const order: string[] = [];
    const turn = (owner: string, name: string) =>
      buildTurn(owner, undefined).then((release) => {
        order.push(name);
        return release;
      });
    const a1 = await turn("a", "a1");
    const a2 = turn("a", "a2");
    const b1 = turn("b", "b1");
    const page = turn("", "page");
    a1();
    await Promise.resolve();
    expect(order).toEqual(["a1", "page"]);
    (await page)();
    (await a2)();
    (await b1)();
    expect(order).toEqual(["a1", "page", "a2", "b1"]);
  });

  it("stops waiting when the agent hangs up, and keeps the slot for the others", async () => {
    buildSlots.slots = 1;
    const first = await buildTurn("a", undefined);
    const gone = new AbortController();
    const waited = buildTurn("b", gone.signal);
    const other = buildTurn("c", undefined);
    gone.abort();
    await expect(waited).rejects.toBeInstanceOf(CallerGoneError);
    first();
    const c = await other;
    c();
    // All slots free again: the next turn comes at once.
    (await buildTurn("d", undefined))();
  });
});
