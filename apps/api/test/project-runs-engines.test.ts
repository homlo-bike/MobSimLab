/**
 * The project runs' engines are compiled once and shared by every build thread (SYR-B10: each railway change of
 * an agent ran in a new thread that compiled the engine again, and its first build there was about twice as slow).
 */
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { engineModule } from "../src/simulation/project-runs/thread";

/** The smallest WebAssembly module: its magic number and version, nothing else. */
const EMPTY_MODULE = Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00);

let dir = "";

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "project-runs-engines-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the engines given to a build thread", () => {
  it("compiles an engine once and gives every build the same module", async () => {
    const file = join(dir, "engine.wasm");
    writeFileSync(file, EMPTY_MODULE);
    const first = await engineModule(file);
    expect(first).toBeInstanceOf(WebAssembly.Module);
    expect(await engineModule(file)).toBe(first);
    // A thread can be given it, as the build threads are.
    const got = await new Promise((done, fail) => {
      const t = new Worker(
        `const { parentPort, workerData } = require("node:worker_threads");
         parentPort.postMessage(workerData.m instanceof WebAssembly.Module);`,
        { eval: true, workerData: { m: first } },
      );
      t.once("message", (v) => {
        void t.terminate();
        done(v);
      });
      t.once("error", fail);
    });
    expect(got).toBe(true);
  });

  it("compiles a file written since again", async () => {
    const file = join(dir, "rewritten.wasm");
    writeFileSync(file, EMPTY_MODULE);
    const first = await engineModule(file);
    writeFileSync(file, EMPTY_MODULE);
    utimesSync(file, new Date(), new Date(Date.now() + 5_000));
    const second = await engineModule(file);
    expect(second).toBeInstanceOf(WebAssembly.Module);
    expect(second).not.toBe(first);
  });

  it("gives the file's path when it cannot be compiled or read, so the thread reads it itself as before", async () => {
    const broken = join(dir, "broken.wasm");
    writeFileSync(broken, "");
    expect(await engineModule(broken)).toBe(broken);
    const missing = join(dir, "missing.wasm");
    expect(await engineModule(missing)).toBe(missing);
  });
});
