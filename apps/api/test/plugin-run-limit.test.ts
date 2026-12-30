import { describe, expect, it, vi } from "vitest";
import { PluginCodeService, pluginRunLine } from "../src/plugins/code/code.service";
import type { ProjectActor } from "../src/projects/projects.service";

const actor = (userId: string) => ({ userId, role: "user", ipHash: null, requestId: null }) as ProjectActor;

/** A service whose sandbox runs end when the test says so. */
function service(slots: number) {
  const ends: (() => void)[] = [];
  const row = { executeTakeFirstOrThrow: async () => ({ plugin_memory_mb: 256, plugin_time_s: 30 }) };
  const files = { execute: async () => [{ path: "code/calc/glue.js", data: Buffer.from("x") }] };
  const query: object = {
    select: (c: string[]) => (c.includes("plugin_memory_mb") ? row : query),
    where: () => query,
    ...files,
  };
  const db = { selectFrom: () => query };
  const plugins = {
    forProject: async () => [
      {
        id: "p",
        bundled: false,
        enabled: true,
        version: "1",
        entry: { name: "P", calculations: [{ id: "c", runtime: "component", component: "calc" }] },
      },
    ],
  };
  const tools = {
    run: vi.fn(() => new Promise((ok) => ends.push(() => ok({ output: 1, logs: [] })))),
  };
  const s = new PluginCodeService(db as never, plugins as never, tools as never);
  s.line = pluginRunLine(slots);
  const run = (who: string) => s.run(actor(who), "project", "p", "calculation", "c", {});
  return { run, tools, ends };
}

/** Any project Viewer could start dozens of sandboxed processes at once (code review 2026-12-30, M5). */
describe("runs of plugin code at the same time", () => {
  it("runs two of one person at once, leaves a slot for others, and refuses the ones past its line", async () => {
    const { run, tools, ends } = service(3);
    const anas = Array.from({ length: 10 }, () => run("ana"));
    await vi.waitFor(() => expect(tools.run).toHaveBeenCalledTimes(2));
    await expect(run("ana")).rejects.toMatchObject({ status: 429 });
    const bens = run("ben");
    await vi.waitFor(() => expect(tools.run).toHaveBeenCalledTimes(3));
    for (let i = 0; i < 11; i++) {
      await vi.waitFor(() => expect(ends.length).toBeGreaterThan(i));
      ends[i]!();
    }
    expect(await Promise.all([...anas, bens])).toHaveLength(11);
  });

  it("runs one at a time where the server has one slot", async () => {
    const { run, tools, ends } = service(1);
    const both = [run("ana"), run("ben")];
    await vi.waitFor(() => expect(tools.run).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(tools.run).toHaveBeenCalledTimes(1);
    ends[0]!();
    await vi.waitFor(() => expect(tools.run).toHaveBeenCalledTimes(2));
    ends[1]!();
    await Promise.all(both);
  });
});
