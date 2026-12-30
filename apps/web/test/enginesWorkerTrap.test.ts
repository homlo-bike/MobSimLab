import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AwayMessage } from "../src/shell/awayCalls";

const importGtfs = vi.fn();
const routerFree = vi.fn();
vi.mock("../src/wasm/gtfs/gtfs_wasm.js", () => ({
  default: async () => undefined,
  import_gtfs: (text: string) => importGtfs(text) as string,
  export_gtfs: () => "{}",
}));
vi.mock("../src/wasm/cargo-bike/cargo_bike_wasm.js", () => ({
  default: async () => undefined,
  CargoBikeRouter: class {
    add_osm() {}
    set_street_setups() {}
    build(): number {
      throw new WebAssembly.RuntimeError("memory access out of bounds");
    }
    free() {
      routerFree();
      throw new Error("attempted to take ownership of Rust value while it was borrowed");
    }
  },
}));

/** What the worker answered. */
let answers: { id: number; out?: unknown; error?: string }[] = [];
/** What the worker left to run outside its calls (its timers). */
let later: (() => void)[] = [];
const runLater = () => later.forEach((f) => f());
let logged: ReturnType<typeof vi.spyOn>;
/** Asks the worker's module, as a message from the page does. */
let ask: (id: number, method: string, ...args: unknown[]) => void;

beforeEach(async () => {
  vi.resetModules();
  answers = [];
  later = [];
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("setTimeout", (f: () => void) => void later.push(f));
  const scope = {
    onmessage: null as ((e: { data: AwayMessage }) => void) | null,
    postMessage: (m: (typeof answers)[number]) => void answers.push(m),
  };
  vi.stubGlobal("self", scope);
  await import("../src/server/engines.worker");
  ask = (id, method, ...args) => scope.onmessage?.({ data: { id, method, args } });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  importGtfs.mockReset();
  routerFree.mockReset();
});

describe("the engines worker after a call that broke its module (code review 30 Dec 2026, M13)", () => {
  it("stops with an error of its own instead of answering later calls from the broken module", async () => {
    importGtfs.mockImplementation(() => {
      throw new WebAssembly.RuntimeError("memory access out of bounds");
    });
    ask(1, "gtfs.import", "{}");
    ask(2, "gtfs.export", "{}");
    // Thrown outside the call: the worker's own error, which ends it on the server and in the page.
    await vi.waitFor(() => expect(runLater).toThrow(/gtfs\.import stopped on an internal error/));
    // Not read as the server's heap limit (compute.threads.ts); the trap itself is in the log.
    expect(runLater).not.toThrow(/memory/i);
    expect(logged).toHaveBeenCalledWith(expect.any(String), expect.any(WebAssembly.RuntimeError));
    expect(answers).toEqual([]);
  });

  it("goes on after an engine's ordinary error", async () => {
    importGtfs.mockImplementation(() => {
      throw new Error("The feed has no stops.txt.");
    });
    ask(1, "gtfs.import", "{}");
    ask(2, "gtfs.export", "{}");
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    expect(answers[0]).toMatchObject({ id: 1, error: "The feed has no stops.txt." });
    expect(answers[1]).toMatchObject({ id: 2, out: "{}" });
    expect(runLater).not.toThrow();
  });

  it("does not hide a trap behind the error of freeing a broken router", async () => {
    ask(1, "cargo.route", [], "{}", "{}");
    await vi.waitFor(() => expect(runLater).toThrow(/cargo\.route stopped on an internal error/));
    expect(routerFree).not.toHaveBeenCalled();
  });
});
