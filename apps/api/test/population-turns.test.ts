import { describe, expect, it } from "vitest";
import { PopulationLayersService } from "../src/population/layers.service";

/** The service's import queue alone: a database that says every layer is still importing, and a progress write. */
function queue(progress: (id: string) => Promise<void>) {
  const s = Object.create(PopulationLayersService.prototype) as PopulationLayersService;
  const db = {
    selectFrom: () => ({
      select: () => ({ where: () => ({ executeTakeFirst: async () => ({ status: "importing" }) }) }),
    }),
    deleteFrom: () => ({ where: () => ({ execute: async () => [] }) }),
  };
  Object.assign(s, { db, importing: 0, waitingTurn: [], importsAtOnce: 1, progress });
  return (id: string, run: () => Promise<void>) =>
    (s as unknown as { inTurn: (id: string, run: () => Promise<void>) => Promise<boolean> }).inTurn(id, run);
}

describe("population imports taking turns", () => {
  it("runs one at a time, oldest first", async () => {
    const inTurn = queue(async () => {});
    const order: string[] = [];
    let now = 0;
    let most = 0;
    const job = (id: string) =>
      inTurn(id, async () => {
        most = Math.max(most, ++now);
        order.push(id);
        await new Promise((r) => setTimeout(r, 5));
        now--;
      });
    expect(await Promise.all([job("a"), job("b"), job("c")])).toEqual([true, true, true]);
    expect(order).toEqual(["a", "b", "c"]);
    expect(most).toBe(1);
  });

  it("gives the turn to an import that was still noting that it waits when the running one ended", async () => {
    let wrote = () => {};
    const writing = new Promise<void>((r) => (wrote = r));
    // The second import's "waiting" write is held until the first has ended.
    const inTurn = queue((id) => (id === "b" ? writing : Promise.resolve()));
    let firstDone = () => {};
    const first = inTurn("a", () => new Promise<void>((r) => (firstDone = r)));
    await new Promise((r) => setTimeout(r, 0));
    let ran = false;
    const second = inTurn("b", async () => {
      ran = true;
    });
    await new Promise((r) => setTimeout(r, 0));
    firstDone();
    await first;
    wrote();
    expect(await Promise.race([second, new Promise((r) => setTimeout(() => r("stuck"), 500))])).toBe(true);
    expect(ran).toBe(true);
  });
});
