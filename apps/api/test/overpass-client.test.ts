import { describe, expect, it } from "vitest";
import type { Request, Response } from "express";
import { OverpassClient } from "../src/gateway/overpass.client";
import { addToLogContext, requestLogContext } from "../src/logging/context";

describe("Overpass client queue", () => {
  it("lets the next query go while a failed one backs off before its retry", async () => {
    const order: string[] = [];
    let release: () => void = () => {};
    const backingOff = new Promise<void>((r) => (release = r));
    let firstA = true;
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      const q = new URLSearchParams(init.body).get("data") ?? "";
      order.push(q);
      if (q === "A" && firstA) {
        firstA = false;
        return new Response("busy", { status: 503 });
      }
      return new Response(`ok ${q}`, { status: 200 });
    }) as unknown as typeof fetch;
    // The back-off before A's retry lasts until B has answered.
    const sleep = (ms: number) => (ms >= 100 ? backingOff : Promise.resolve());
    const c = new OverpassClient({ fetchImpl, sleep, minIntervalMs: 0, backoffMs: [100] });
    const a = c.run("A");
    const b = c.run("B");
    expect(await b).toBe("ok B");
    release();
    expect(await a).toBe("ok A");
    expect(order).toEqual(["A", "B", "A"]);
  });

  it("still sends one request at a time", async () => {
    let open = 0;
    let most = 0;
    const fetchImpl = (async () => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((r) => setTimeout(r, 5));
      open -= 1;
      return new Response("ok", { status: 200 });
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ fetchImpl, minIntervalMs: 0 });
    await Promise.all([c.run("1"), c.run("2"), c.run("3")]);
    expect(most).toBe(1);
  });

  it("serves people in turn, so one person's many tiles do not hold up another's", async () => {
    const order: string[] = [];
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      const q = new URLSearchParams(init.body).get("data") ?? "";
      order.push(q);
      return new Response(q, { status: 200 });
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ fetchImpl, minIntervalMs: 0 });
    const as = (userId: string, f: () => Promise<string>) =>
      new Promise<string>((ok, fail) =>
        requestLogContext({} as Request, {} as Response, () => {
          addToLogContext({ userId });
          f().then(ok, fail);
        }),
      );
    const all = [
      ...["a1", "a2", "a3", "a4"].map((q) => as("ann", () => c.run(q))),
      as("ben", () => c.run("b1")),
      as("ben", () => c.run("b2")),
      c.run("job"),
    ];
    await Promise.all(all);
    // Ann's first goes at once; from then on each person and the background work get one request per round.
    expect(order).toEqual(["a1", "a2", "b1", "job", "a3", "b2", "a4"]);
  });

  it("fails at once, without retries, when the server refuses the connection, and for a minute after", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ fetchImpl, minIntervalMs: 0, backoffMs: [1, 1, 1] });
    await expect(c.run("A")).rejects.toMatchObject({ status: 503 });
    await expect(c.run("B")).rejects.toThrow(/cannot be reached.*ECONNREFUSED/);
    expect(calls).toBe(1);
  });

  it("answers within its deadline when Overpass is slow, without retrying", async () => {
    let calls = 0;
    const fetchImpl = ((_u: string, init: { signal: AbortSignal }) => {
      calls++;
      return new Promise((_r, reject) =>
        init.signal.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ fetchImpl, minIntervalMs: 0, deadlineMs: 50 });
    const t0 = Date.now();
    await expect(c.run("A")).rejects.toMatchObject({ status: 503 });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(calls).toBe(1);
  });

  it("does not sleep through its deadline while backing off before a retry", async () => {
    const fetchImpl = (async () => new Response("busy", { status: 503 })) as unknown as typeof fetch;
    const c = new OverpassClient({
      fetchImpl,
      minIntervalMs: 0,
      deadlineMs: 50,
      backoffMs: [60_000],
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    });
    const t0 = Date.now();
    await expect(c.run("A")).rejects.toMatchObject({ status: 503 });
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("does not ask a server again that just ran a request into the deadline, and says so (#331)", async () => {
    let calls = 0;
    let hang = true;
    const fetchImpl = ((_u: string, init: { signal: AbortSignal }) => {
      calls++;
      if (!hang) return Promise.resolve(new Response("<osm/>", { status: 200 }));
      return new Promise((_r, reject) =>
        init.signal.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ fetchImpl, minIntervalMs: 0, deadlineMs: 50, slowForMs: 300 });
    await expect(c.run("A")).rejects.toThrow(/did not answer within 0 s\. /);
    // The next tiles are answered at once, without holding a connection for the deadline again.
    const t0 = Date.now();
    await expect(c.run("B")).rejects.toThrow(/a moment ago, so it is not asked again for 1 s/);
    await expect(c.run("C")).rejects.toMatchObject({ status: 503 });
    expect(Date.now() - t0).toBeLessThan(40);
    expect(calls).toBe(1);
    // After the pause it is asked again.
    hang = false;
    await new Promise((r) => setTimeout(r, 320));
    await expect(c.run("D")).resolves.toBe("<osm/>");
    expect(calls).toBe(2);
  });

  it("tries a slow server again with one request only, and waits longer each time (#383)", async () => {
    let calls = 0;
    let hang = true;
    const fetchImpl = ((_u: string, init: { signal: AbortSignal }) => {
      calls++;
      if (!hang) return Promise.resolve(new Response("<osm/>", { status: 200 }));
      return new Promise((_r, reject) =>
        init.signal.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ fetchImpl, minIntervalMs: 0, deadlineMs: 50, slowForMs: 100 });
    await expect(c.run("A")).rejects.toMatchObject({ status: 503 });
    await new Promise((r) => setTimeout(r, 120));
    // The pause is over: a screen of tiles asks at once. One tries the server, the others are answered at once.
    const t0 = Date.now();
    const probe = c.run("B");
    await expect(c.run("C")).rejects.toThrow(/is being tried again now/);
    await expect(c.run("D")).rejects.toMatchObject({ status: 503 });
    expect(Date.now() - t0).toBeLessThan(40);
    await expect(probe).rejects.toMatchObject({ status: 503 });
    expect(calls).toBe(2);
    // Still slow: the next pause is twice as long.
    await new Promise((r) => setTimeout(r, 120));
    await expect(c.run("E")).rejects.toThrow(/not asked again/);
    expect(calls).toBe(2);
    // Back again: everything is asked as before.
    hang = false;
    await new Promise((r) => setTimeout(r, 100));
    await expect(c.run("F")).resolves.toBe("<osm/>");
    await expect(Promise.all([c.run("G"), c.run("H")])).resolves.toEqual(["<osm/>", "<osm/>"]);
  });

  it("keeps asking a server that answers other requests while one is late for its turn", async () => {
    let n = 0;
    const fetchImpl = ((_u: string, init: { signal: AbortSignal }) => {
      n++;
      // The first request hangs; the others are answered.
      if (n === 1)
        return new Promise((_r, reject) =>
          init.signal.addEventListener("abort", () => reject(new Error("aborted"))),
        );
      return Promise.resolve(new Response("<osm/>", { status: 200 }));
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ fetchImpl, minIntervalMs: 0, deadlineMs: 60, timeoutMs: 20 });
    const first = c.run("A").catch((e: unknown) => e);
    await expect(c.run("B")).resolves.toBe("<osm/>");
    await first;
    await expect(c.run("C")).resolves.toBe("<osm/>");
  });
});
