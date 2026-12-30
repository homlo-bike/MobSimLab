import { EventEmitter } from "node:events";
import type { StreamableFile } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { MslabController } from "../src/mslab/mslab.controller";
import type { MslabService, SavedMslab } from "../src/mslab/mslab.service";

const ID = "00000000-0000-4000-8000-000000000001";
const req = { session: { actor: { userId: "u", role: "user" } }, ip: "127.0.0.1", headers: {} } as never;
const sessions = { ipHash: () => "h" } as never;

/** A response that can hang up like a socket: emits close while unfinished. */
function response() {
  const res = Object.assign(new EventEmitter(), {
    writableFinished: false,
    destroyed: false,
    setHeader: vi.fn(),
  });
  const hangUp = () => {
    res.destroyed = true;
    res.emit("close");
  };
  return { res, hangUp };
}

/** A caller that hangs up stops the save, and a file finished for nobody is removed (Webtop, 2026-12-23). */
describe("mslab save when the caller hangs up", () => {
  it("stops the save and answers nothing", async () => {
    const { res, hangUp } = response();
    let seen: AbortSignal | undefined;
    const mslab = {
      export: (...args: unknown[]) => {
        seen = args[9] as AbortSignal;
        return new Promise<SavedMslab>((_, reject) =>
          seen!.addEventListener("abort", () => reject(seen!.reason)),
        );
      },
    } as unknown as MslabService;
    const c = new MslabController(mslab, {} as never, sessions);
    const answer = c.export(ID, {}, req, res as never);
    hangUp();
    await expect(answer).resolves.toBeUndefined();
    expect(seen!.aborted).toBe(true);
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it("removes a file finished after the caller hung up", async () => {
    const { res, hangUp } = response();
    const done = vi.fn(() => Promise.resolve());
    const mslab = {
      // Finishes without looking at the signal, as a save past its last check does.
      export: () => {
        hangUp();
        return Promise.resolve({ fileName: "a.mslab", bytes: 1, path: "/nonexistent", done });
      },
    } as unknown as MslabService;
    const c = new MslabController(mslab, {} as never, sessions);
    await expect(c.export(ID, {}, req, res as never)).resolves.toBeUndefined();
    expect(done).toHaveBeenCalledOnce();
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it("stops listening once the file is sent", async () => {
    const { res } = response();
    const mslab = {
      export: () =>
        Promise.resolve({ fileName: "a.mslab", bytes: 1, path: __filename, done: () => Promise.resolve() }),
    } as unknown as MslabService;
    const c = new MslabController(mslab, {} as never, sessions);
    const file = await c.export(ID, {}, req, res as never);
    expect(file).toBeDefined();
    expect(res.setHeader).toHaveBeenCalledWith("Content-Length", "1");
    (file as StreamableFile).getStream().destroy();
  });
});

/** Saves without `Prefer: respond-async` had no limit: thirty at once filled /tmp (code review 2026-12-30, M6). */
describe("mslab saves of one person at the same time", () => {
  /** A controller whose saves end when the test says so. */
  function controller() {
    const ends: { ok: () => void; fail: () => void }[] = [];
    const mslab = {
      export: () =>
        new Promise<SavedMslab>((ok, fail) =>
          ends.push({
            ok: () => ok({ fileName: "a.mslab", bytes: 1, path: __filename, done: () => Promise.resolve() }),
            fail: () => fail(new Error("no")),
          }),
        ),
    } as unknown as MslabService;
    return { c: new MslabController(mslab, {} as never, sessions), ends };
  }
  const as = (userId: string, prefer?: string) =>
    ({
      session: { actor: { userId, role: "user" } },
      ip: "127.0.0.1",
      headers: prefer ? { prefer } : {},
    }) as never;
  const save = (c: MslabController, who: unknown) =>
    c.export(ID, {}, who as never, Object.assign(response().res, { status: vi.fn() }) as never);

  it("refuses a third one, whichever way the first two were started, and not another person's", async () => {
    const { c, ends } = controller();
    const first = save(c, as("u"));
    expect(await save(c, as("u", "respond-async"))).toHaveProperty("job");
    await expect(save(c, as("u"))).rejects.toMatchObject({ status: 429 });
    await expect(save(c, as("u", "respond-async"))).rejects.toMatchObject({ status: 429 });
    const other = save(c, as("v"));
    expect(ends).toHaveLength(3);
    // One that failed makes room again.
    ends[0]!.fail();
    await expect(first).rejects.toThrow("no");
    const next = save(c, as("u"));
    expect(ends).toHaveLength(4);
    ends.slice(1).forEach((e) => e.ok());
    for (const f of await Promise.all([other, next])) (f as StreamableFile).getStream().destroy();
    c.onModuleDestroy();
  });

  it("counts a file until it is sent and removed", async () => {
    const { c, ends } = controller();
    const files: StreamableFile[] = [];
    for (let i = 0; i < 4; i++) {
      const f = save(c, as("u"));
      ends[i]!.ok();
      files.push((await f) as StreamableFile);
    }
    await expect(save(c, as("u"))).rejects.toMatchObject({ status: 429 });
    files[0]!.getStream().destroy();
    await vi.waitFor(() => {
      void save(c, as("u")).catch(() => undefined);
      expect(ends).toHaveLength(5);
    });
    for (const f of files) f.getStream().destroy();
  });
});
