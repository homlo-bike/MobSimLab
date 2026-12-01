import { afterEach, describe, expect, it, vi } from "vitest";
import { publishInWorker } from "../src/features/railways/engine";
import type { EngineServiceLine } from "../src/features/railways/types";

/** A planner worker that stops with a WebAssembly trap on any plan with the leg Qadam → Homs. */
class FaultyPlanner {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  postMessage(msg: { lines: string }) {
    const lines = JSON.parse(msg.lines) as EngineServiceLine[];
    const bad = lines.some((l) => l.stations.join(",").includes("st1,st2"));
    setTimeout(() => this.onmessage?.({ data: bad ? { error: "unreachable" } : { out: "{}" } }), 0);
  }
  terminate() {}
}

const line = (name: string, stations: string[]) => ({ name, stations }) as unknown as EngineServiceLine;
const topology = JSON.stringify({
  platform_edges: [
    { station: 1, station_name: "Qadam" },
    { station: 2, station_name: "Homs" },
  ],
});

afterEach(() => vi.unstubAllGlobals());

describe("a planner that stops on a fault of its own", () => {
  it("is reported with the line and the leg at fault, not as 'unreachable' (#50)", async () => {
    vi.stubGlobal("Worker", FaultyPlanner);
    const lines = JSON.stringify([line("R1", ["st3", "st1"]), line("IC1", ["st3", "st1", "st2", "st4"])]);
    await expect(publishInWorker(topology, lines, "weekday", "")).rejects.toThrow(
      /line IC1, between Qadam and Homs/,
    );
  });

  it("passes other errors on as they are", async () => {
    class Refusing extends FaultyPlanner {
      override postMessage() {
        setTimeout(() => this.onmessage?.({ data: { error: "no service lines" } }), 0);
      }
    }
    vi.stubGlobal("Worker", Refusing);
    await expect(publishInWorker(topology, "[]", "weekday", "")).rejects.toThrow("no service lines");
  });
});
