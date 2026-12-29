import { describe, expect, it, vi } from "vitest";
import { Logger } from "@nestjs/common";
import type { Request, Response } from "express";
import { OverpassClient, overpassEndpoints } from "../src/gateway/overpass.client";
import { addToLogContext, requestLogContext } from "../src/logging/context";

/** One server: the tests of one server's queue, retries and deadline. */
const ONE = "https://overpass.test/api/interpreter";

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
    const c = new OverpassClient({ endpoint: ONE, fetchImpl, sleep, minIntervalMs: 0, backoffMs: [100] });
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
    const c = new OverpassClient({ endpoint: ONE, fetchImpl, minIntervalMs: 0 });
    await Promise.all([c.run("1"), c.run("2"), c.run("3")]);
    expect(most).toBe(1);
  });

  it("sends up to `parallel` requests at once when set, as for street tiles", async () => {
    let open = 0;
    let most = 0;
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((r) => setTimeout(r, 5));
      open -= 1;
      return new Response(new URLSearchParams(init.body).get("data") ?? "", { status: 200 });
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ endpoint: ONE, fetchImpl, minIntervalMs: 0, parallel: 3 });
    const answers = await Promise.all(["1", "2", "3", "4", "5", "6", "7"].map((q) => c.run(q)));
    expect(answers).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(most).toBe(3);
  });

  it("serves people in turn, so one person's many tiles do not hold up another's", async () => {
    const order: string[] = [];
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      const q = new URLSearchParams(init.body).get("data") ?? "";
      order.push(q);
      return new Response(q, { status: 200 });
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ endpoint: ONE, fetchImpl, minIntervalMs: 0 });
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
    const c = new OverpassClient({ endpoint: ONE, fetchImpl, minIntervalMs: 0, backoffMs: [1, 1, 1] });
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
    const c = new OverpassClient({ endpoint: ONE, fetchImpl, minIntervalMs: 0, deadlineMs: 50 });
    const t0 = Date.now();
    await expect(c.run("A")).rejects.toMatchObject({ status: 503 });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(calls).toBe(1);
  });

  it("waits longer for a query given its own deadline (an import in the background)", async () => {
    // Answers after 120 ms: past the client's deadline, within the query's own.
    const fetchImpl = (() =>
      new Promise((r) =>
        setTimeout(() => r(new Response("ok", { status: 200 })), 120),
      )) as unknown as typeof fetch;
    for (const endpoints of [[ONE], [ONE, "https://overpass2.test/api/interpreter"]]) {
      const c = new OverpassClient({ endpoints, fetchImpl, minIntervalMs: 0, deadlineMs: 50 });
      await expect(c.run("A", undefined, undefined, { deadlineMs: 2_000 })).resolves.toBe("ok");
    }
  });

  it("does not sleep through its deadline while backing off before a retry", async () => {
    const fetchImpl = (async () => new Response("busy", { status: 503 })) as unknown as typeof fetch;
    const c = new OverpassClient({
      endpoint: ONE,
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
    const c = new OverpassClient({
      endpoint: ONE,
      fetchImpl,
      minIntervalMs: 0,
      deadlineMs: 50,
      slowForMs: 300,
    });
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
    const c = new OverpassClient({
      endpoint: ONE,
      fetchImpl,
      minIntervalMs: 0,
      deadlineMs: 50,
      slowForMs: 100,
    });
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
    const c = new OverpassClient({
      endpoint: ONE,
      fetchImpl,
      minIntervalMs: 0,
      deadlineMs: 60,
      timeoutMs: 20,
    });
    const first = c.run("A").catch((e: unknown) => e);
    await expect(c.run("B")).resolves.toBe("<osm/>");
    await first;
    await expect(c.run("C")).resolves.toBe("<osm/>");
  });
});

describe("Overpass servers (B093)", () => {
  const A = "https://a.test/api/interpreter";
  const B = "https://b.test/api/interpreter";

  it("asks the next server at once when one answers busy, and that one first for a minute", async () => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string) => {
      asked.push(new URL(url).host);
      return url === A ? new Response("busy", { status: 502 }) : new Response("ok", { status: 200 });
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ endpoints: [A, B], fetchImpl, minIntervalMs: 0, backoffMs: [1, 1] });
    expect(await c.run("Q")).toBe("ok");
    // No retries on the first server while another is left.
    expect(asked).toEqual(["a.test", "b.test"]);
    expect(await c.run("Q")).toBe("ok");
    expect(asked).toEqual(["a.test", "b.test", "b.test"]);
  });

  it("does not ask a server that failed a moment ago, and only the longest failed one when all did (SYR-B3)", async () => {
    const C = "https://c.test/api/interpreter";
    const asked: string[] = [];
    let up = false;
    const fetchImpl = (async (url: string) => {
      asked.push(new URL(url).host);
      return up && url === C ? new Response("ok", { status: 200 }) : new Response("busy", { status: 502 });
    }) as unknown as typeof fetch;
    // Every failure within one millisecond, as on a fast CI runner: the order they failed in still counts.
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const c = new OverpassClient({ endpoints: [A, B, C], fetchImpl, minIntervalMs: 0, backoffMs: [1] });
    await expect(c.run("Q")).rejects.toThrow(/No OpenStreetMap Overpass server answered/);
    expect(asked).toEqual(["a.test", "b.test", "c.test", "c.test"]);
    // Every server failed a moment ago: one request asks one server, the one that failed first.
    asked.length = 0;
    await expect(c.run("Q")).rejects.toThrow();
    expect(asked).toEqual(["a.test", "a.test"]);
    asked.length = 0;
    up = true;
    await expect(c.run("Q")).rejects.toThrow();
    expect(await c.run("Q")).toBe("ok");
    expect(asked).toEqual(["b.test", "b.test", "c.test"]);
    now.mockRestore();
  });

  it("still tries a server that failed a moment ago, last, when the others fail now", async () => {
    const asked: string[] = [];
    let aUp = true;
    let bUp = false;
    const fetchImpl = (async (url: string) => {
      asked.push(new URL(url).host);
      const up = url === A ? aUp : bUp;
      return up ? new Response("ok", { status: 200 }) : new Response("busy", { status: 502 });
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ endpoints: [B, A], fetchImpl, minIntervalMs: 0, backoffMs: [1] });
    // B fails, A answers.
    expect(await c.run("Q")).toBe("ok");
    expect(asked).toEqual(["b.test", "a.test"]);
    // Now A fails and B is back: B, which failed a moment ago, is still asked, last.
    aUp = false;
    bUp = true;
    asked.length = 0;
    expect(await c.run("Q")).toBe("ok");
    expect(asked).toEqual(["a.test", "b.test"]);
  });

  it("does not take a server as slow when the request only waited here for its turn (SYR-B3)", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const asked: string[] = [];
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      const q = new URLSearchParams(init.body).get("data") ?? "";
      asked.push(q);
      // The one slot is taken by a long request (an import in the background).
      if (q === "long") await held;
      return new Response(`ok ${q}`, { status: 200 });
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ endpoints: [A], fetchImpl, minIntervalMs: 0 });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const long = c.run("long", undefined, undefined, { deadlineMs: 600_000 });
      await vi.advanceTimersByTimeAsync(0);
      const p = c.run("Q", undefined, undefined, { deadlineMs: 40_000 });
      const failed = expect(p).rejects.toMatchObject({
        status: 503,
        notSent: true,
        message: expect.stringMatching(/too many requests from this server waiting/),
      });
      await vi.advanceTimersByTimeAsync(40_000);
      await failed;
      release();
      expect(await long).toBe("ok long");
      // The server answered nothing in those 40 s, yet it is asked again at once: it was not its fault.
      expect(await c.run("R", undefined, undefined, { deadlineMs: 40_000 })).toBe("ok R");
    } finally {
      vi.useRealTimers();
    }
    expect(asked).toEqual(["long", "R"]);
  });

  it("tells the caller which server answered", async () => {
    const fetchImpl = (async (url: string) =>
      url === A
        ? new Response("busy", { status: 502 })
        : new Response("ok", { status: 200 })) as unknown as typeof fetch;
    const c = new OverpassClient({ endpoints: [A, B], fetchImpl, minIntervalMs: 0, backoffMs: [1] });
    const answered: string[] = [];
    await c.run("Q", undefined, (e) => answered.push(e));
    expect(answered).toEqual([B]);
  });

  it("asks four public servers by default", () => {
    expect(overpassEndpoints({}).map((u) => new URL(u).host)).toEqual([
      "overpass-api.de",
      "maps.mail.ru",
      "overpass.private.coffee",
      "overpass.kumi.systems",
    ]);
  });

  it("logs which server answered when another did not", async () => {
    const logged = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    const warned = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const fetchImpl = (async (url: string) =>
      url === A
        ? new Response("busy", { status: 502 })
        : new Response("ok", { status: 200 })) as unknown as typeof fetch;
    const c = new OverpassClient({ endpoints: [A, B], fetchImpl, minIntervalMs: 0, backoffMs: [1] });
    expect(await c.run("Q")).toBe("ok");
    expect(warned.mock.calls.map((x) => String(x[0]))).toEqual([
      expect.stringMatching(/^a\.test did not answer/),
    ]);
    expect(logged.mock.calls.map((x) => String(x[0]))).toEqual([
      expect.stringMatching(/^b\.test answered after: a\.test: /),
    ]);
    logged.mockRestore();
    warned.mockRestore();
  });

  it("waits a short while for a server that does not answer when others are left", async () => {
    const fetchImpl = (async (url: string, init: { signal: AbortSignal }) => {
      if (url === B) return new Response("ok", { status: 200 });
      return new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ endpoints: [A, B], fetchImpl, minIntervalMs: 0, deadlineMs: 40_000 });
    // The first server is given 15 s of the 40 s, then the second is asked.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const p = c.run("Q");
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await p).toBe("ok");
    } finally {
      vi.useRealTimers();
    }
  });

  it("names what each server did when none answered", async () => {
    const fetchImpl = (async (url: string) =>
      new Response("busy", { status: url === A ? 502 : 504 })) as unknown as typeof fetch;
    const c = new OverpassClient({ endpoints: [A, B], fetchImpl, minIntervalMs: 0, backoffMs: [1] });
    const err = c.run("Q");
    await expect(err).rejects.toThrow(
      /No OpenStreetMap Overpass server answered\. a\.test: .*502.* b\.test: .*504/,
    );
    await expect(err).rejects.toMatchObject({ status: 502 });
  });

  it("does not ask another server when the query is rejected", async () => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string) => {
      asked.push(url);
      return new Response("bad query", { status: 400 });
    }) as unknown as typeof fetch;
    const c = new OverpassClient({ endpoints: [A, B], fetchImpl, minIntervalMs: 0 });
    await expect(c.run("Q")).rejects.toThrow(/400/);
    expect(asked).toEqual([A]);
  });

  it("asks the next server when one refuses this server (403) or has moved (404)", async () => {
    for (const status of [403, 404]) {
      const asked: string[] = [];
      const fetchImpl = (async (url: string) => {
        asked.push(url);
        return url === A ? new Response("forbidden", { status }) : new Response("<osm/>", { status: 200 });
      }) as unknown as typeof fetch;
      const c = new OverpassClient({ endpoints: [A, B], fetchImpl, minIntervalMs: 0 });
      await expect(c.run("Q")).resolves.toBe("<osm/>");
      expect(asked).toEqual([A, B]);
    }
  });

  it("reads several servers from MOBSIMLAB_OVERPASS_URL, and asks public servers by default", () => {
    expect(overpassEndpoints({ MOBSIMLAB_OVERPASS_URL: `${A}, ${B}` })).toEqual([A, B]);
    expect(overpassEndpoints({}).length).toBeGreaterThan(1);
    expect(() => overpassEndpoints({ MOBSIMLAB_OVERPASS_URL: `${A},http://b.test/api` })).toThrow();
  });
});

describe("an Overpass server that answers with an error page", () => {
  const PAGE =
    '<?xml version="1.0" encoding="UTF-8"?><html><body><p><strong style="color:#FF0000">Error</strong>: ' +
    "runtime error: open64: 2 No such file or directory /opt/osm/db//osm3s_osm_base Unix_Socket::7 </p></body></html>";

  it("asks the next server instead of returning the page as data", async () => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string) => {
      asked.push(url);
      if (url === "https://a.example/api/interpreter")
        return new Response(PAGE, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
      return new Response('{"elements":[]}', {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    const c = new OverpassClient({
      endpoints: ["https://a.example/api/interpreter", "https://b.example/api/interpreter"],
      fetchImpl,
      minIntervalMs: 0,
      backoffMs: [],
    });
    expect(await c.run("[out:json];node(1);out;")).toBe('{"elements":[]}');
    expect(asked).toEqual(["https://a.example/api/interpreter", "https://b.example/api/interpreter"]);
  });

  it("says what the page says when no server has the data", async () => {
    const fetchImpl = (async () =>
      new Response(PAGE, {
        status: 200,
        headers: { "content-type": "text/html" },
      })) as unknown as typeof fetch;
    const c = new OverpassClient({
      endpoint: "https://a.example/api/interpreter",
      fetchImpl,
      minIntervalMs: 0,
    });
    await expect(c.run("[out:json];node(1);out;")).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining("runtime error: open64"),
    });
  });
});
