import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Web Locks as a browser gives them to every tab of one origin; enough for the draft store. */
function fakeLocks() {
  const held = new Set<string>();
  const waiting = new Map<string, (() => void)[]>();
  const release = (name: string) => {
    held.delete(name);
    waiting.get(name)?.shift()?.();
  };
  const request = async (
    name: string,
    a: unknown,
    b?: (lock: unknown) => Promise<unknown>,
  ): Promise<unknown> => {
    const opts = (b ? a : {}) as { ifAvailable?: boolean; signal?: AbortSignal };
    const cb = (b ?? a) as (lock: unknown) => Promise<unknown>;
    if (held.has(name)) {
      if (opts.ifAvailable) return cb(null);
      await new Promise<void>((ok, fail) => {
        waiting.set(name, [...(waiting.get(name) ?? []), ok]);
        opts.signal?.addEventListener("abort", () =>
          fail(new DOMException("The lock request was aborted", "AbortError")),
        );
      });
    }
    held.add(name);
    try {
      return await cb({ name });
    } finally {
      release(name);
    }
  };
  return { held, request, query: async () => ({ held: [...held].map((name) => ({ name })) }) };
}

/** A fresh page: the draft store module loaded anew, as on a reload. */
const load = async () => {
  vi.resetModules();
  const { indexedDbDrafts } = await import("../src/workspace/localDraft");
  const store = indexedDbDrafts();
  if (!store) throw new Error("no draft store");
  // Settles the tab's id (exclusive waits for it).
  await store.exclusive("p0", async () => undefined);
  return store;
};

describe("which tab a draft belongs to", () => {
  let locks: ReturnType<typeof fakeLocks>;
  beforeEach(() => {
    locks = fakeLocks();
    vi.stubGlobal("indexedDB", {});
    vi.stubGlobal("navigator", { ...navigator, locks });
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the tab's id across a reload, so its own drafts come back", async () => {
    const first = (await load()).tab;
    // The page is reloaded: its locks go with it.
    locks.held.clear();
    expect((await load()).tab).toBe(first);
  });

  it("gives a duplicated tab its own id, although it starts with its original's", async () => {
    const first = (await load()).tab;
    // The original tab stays open and holds its lock; the duplicate starts with a copy of its sessionStorage.
    const copy = await load();
    expect(copy.tab).not.toBe(first);
    expect(sessionStorage.getItem("mobsimlab-tab-id")).toBe(copy.tab);
  });

  it("counts a tab as having a project open only until it leaves the project", async () => {
    const store = await load();
    const leave = store.enter("p1");
    await vi.waitFor(async () => expect(await store.openTabs("p1")).toEqual(new Set([store.tab])));
    expect(await store.openTabs("p2")).toEqual(new Set());
    leave();
    await vi.waitFor(async () => expect(await store.openTabs("p1")).toEqual(new Set()));
  });

  it("does not run the work again without the lock when the work itself fails with AbortError", async () => {
    const store = await load();
    const fn = vi.fn(async () => {
      throw new DOMException("stopped", "AbortError");
    });
    await expect(store.exclusive("p1", fn)).rejects.toThrow("stopped");
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
