import { describe, expect, it } from "vitest";
import { type AwayMessage, answerCalls, awayCalls } from "../src/shell/awayCalls";

/** A worker and its global scope joined in memory: what one posts, the other receives a moment later. */
function pair() {
  const scope = {
    onmessage: null as ((e: MessageEvent<AwayMessage>) => void) | null,
    postMessage: (m: unknown) => void Promise.resolve().then(() => worker.onmessage?.({ data: m })),
  };
  const worker = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    onerror: null as ((e: { message: string }) => void) | null,
    terminated: false,
    postMessage: (m: AwayMessage) =>
      void Promise.resolve().then(() => scope.onmessage?.({ data: m } as MessageEvent<AwayMessage>)),
    terminate() {
      this.terminated = true;
    },
  };
  return { scope, worker };
}

describe("calls to an engine in a worker (code review P2)", () => {
  it("answers calls in the order they were made, also when one takes longer", async () => {
    const { scope, worker } = pair();
    const ran: string[] = [];
    answerCalls(scope, async (method, args) => {
      if (method === "slow") await new Promise((ok) => setTimeout(ok, 20));
      ran.push(method);
      return `${method}:${args.join(",")}`;
    });
    const away = awayCalls(worker as unknown as Worker, "stopped");
    const [a, b] = await Promise.all([away.call<string>("slow", 1), away.call<string>("fast", 2, 3)]);
    expect([a, b]).toEqual(["slow:1", "fast:2,3"]);
    expect(ran).toEqual(["slow", "fast"]);
  });

  it("passes an engine's error on with its message key", async () => {
    const { scope, worker } = pair();
    answerCalls(scope, () => {
      throw Object.assign(new Error("no route"), { msg: { key: "engine.noRoute", args: {} } });
    });
    const away = awayCalls(worker as unknown as Worker, "stopped");
    const err = await away.call("plan").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("no route");
    expect((err as Error & { msg?: unknown }).msg).toEqual({ key: "engine.noRoute", args: {} });
  });

  it("fails the waiting calls when the worker ends or breaks, and refuses later ones", async () => {
    const { worker } = pair();
    const away = awayCalls(worker as unknown as Worker, "the walk analysis stopped");
    const waiting = away.call("build").catch((e: Error) => e.message);
    away.end();
    expect(await waiting).toBe("the walk analysis stopped");
    expect(worker.terminated).toBe(true);
    await expect(away.call("ready")).rejects.toThrow("stopped");

    const broken = pair();
    const calls = awayCalls(broken.worker as unknown as Worker, "stopped");
    const lost = calls.call("coverage").catch((e: Error) => e.message);
    broken.worker.onerror?.({ message: "out of memory" });
    expect(await lost).toBe("out of memory");
  });

  it("refuses calls at once after the engine stopped, instead of waiting for ever", async () => {
    // The server's engine ended with the connection: what is posted to it after that is never answered.
    const { worker } = pair();
    const posted: string[] = [];
    const post = worker.postMessage;
    worker.postMessage = (m: AwayMessage) => {
      posted.push(m.method);
      post(m);
    };
    const away = awayCalls(worker as unknown as Worker, "the journey planner stopped");
    worker.onerror?.({ message: "the connection to the server was lost" });
    await expect(away.call("plan")).rejects.toThrow("the connection to the server was lost");
    expect(posted).toEqual([]);
  });
});
