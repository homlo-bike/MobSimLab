import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newJourneyPlanner, newWalkAnalysis, streetLineDefaults, wasmDir } from "../src/agents/wasm";

const WASM = existsSync(join(wasmDir(), "street-routing", "street_routing_wasm.js"));

describe.skipIf(!WASM)("the analysis thread (code review P1)", () => {
  it("keeps objects in the thread and answers their methods with promises", async () => {
    const w = await newWalkAnalysis();
    // A handle is not a promise: awaiting it gives the handle back.
    expect((w as unknown as { then?: unknown }).then).toBeUndefined();
    expect(await w.ready()).toBe(false);
    await w.set_profile("walk");
    w.free();
    await expect(w.ready()).rejects.toThrow("gone");
    const d = await streetLineDefaults("bus");
    expect(JSON.parse(d.profile)).toBeTypeOf("object");
    expect(JSON.parse(d.rules)).toBeTypeOf("object");
  });

  it("passes an engine's error on as a rejected promise, and goes on working", async () => {
    await expect(newJourneyPlanner("not a timetable", "{}")).rejects.toThrow();
    const w = await newWalkAnalysis();
    expect(await w.ready()).toBe(false);
    w.free();
  });
});
