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
