import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { QUICK_READS, ToolSlots } from "../src/agents/tool-slots";

describe("the quick reads' line", () => {
  // The tool list as agents see it, pinned by agentToolsContract.test.ts.
  const tools = (
    JSON.parse(readFileSync(join(__dirname, "__snapshots__/agent-tools-contract.json"), "utf8")) as {
      tools: { name: string; annotations?: { readOnlyHint?: boolean } }[];
    }
  ).tools;

  it("takes only tools that exist and are read-only", () => {
    const readOnly = new Set(tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name));
    expect([...QUICK_READS].filter((n) => !readOnly.has(n))).toEqual([]);
  });

  it("leaves exports, analyses, maps and the bundle's reads in the main line", () => {
    const heavy = tools
      .map((t) => t.name)
      .filter((n) =>
        /^(export_|benchmark_|view_map|write_report|plan_journey|accessibility_|coverage_|run_plugin_)/.test(
          n,
        ),
      );
    expect(heavy.length).toBeGreaterThan(5);
    for (const n of [
      ...heavy,
      "read_schematic",
      "read_depots",
      "read_fleet",
      "get_appraisal",
      "get_cost_tables",
    ])
      expect(QUICK_READS.has(n)).toBe(false);
  });
});

describe("ToolSlots", () => {
  it("runs at most its size at once, the others in order", async () => {
    const slots = new ToolSlots(2);
    let now = 0;
    let most = 0;
    const order: number[] = [];
    const call = (n: number) =>
      slots.run(async () => {
        now++;
        most = Math.max(most, now);
        await new Promise((ok) => setTimeout(ok, 5));
        order.push(n);
        now--;
        return n;
      });
    expect(await Promise.all([1, 2, 3, 4, 5].map(call))).toEqual([1, 2, 3, 4, 5]);
    expect(most).toBe(2);
    expect(order.slice(2)).toEqual([3, 4, 5]);
    expect(slots.waiting).toBe(0);
  });

  it("frees the slot when a call fails", async () => {
    const slots = new ToolSlots(1);
    await expect(slots.run(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(await slots.run(async () => "yes")).toBe("yes");
  });

  it("lets a download wait without holding its slot, and takes a slot again after it (M8)", async () => {
    const slots = new ToolSlots(1);
    let release!: () => void;
    const download = new Promise<void>((r) => (release = r));
    const order: string[] = [];
    const importing = slots.run(async () => {
      order.push("import starts");
      await slots.outside(() => download);
      order.push("import saves");
      return "imported";
    });
    // Another agent's call runs while the download waits.
    await new Promise((r) => setTimeout(r, 5));
    expect(await slots.run(async () => (order.push("other call"), "other"))).toBe("other");
    release();
    expect(await importing).toBe("imported");
    expect(order).toEqual(["import starts", "other call", "import saves"]);
    expect(slots.waiting).toBe(0);
    // Outside a call, outside just runs.
    expect(await slots.outside(async () => 1)).toBe(1);
  });

  it("waits for a slot after the download when another call took it", async () => {
    const slots = new ToolSlots(1);
    let now = 0;
    let most = 0;
    const busy = async () => {
      now++;
      most = Math.max(most, now);
      await new Promise((r) => setTimeout(r, 10));
      now--;
    };
    await Promise.all([
      slots.run(async () => {
        await busy();
        await slots.outside(() => new Promise((r) => setTimeout(r, 1)));
        await busy();
      }),
      slots.run(busy),
      slots.run(busy),
    ]);
    expect(most).toBe(1);
  });

  it("takes the waiting callers in turn, so one agent's many calls do not hold up another's (23 Dec)", async () => {
    const slots = new ToolSlots(1);
    const order: string[] = [];
    let release!: () => void;
    const first = slots.run(() => new Promise<void>((r) => (release = r)), "a");
    // Agent a queues four calls, then agent b one: b's runs after a's first waiting call, not after all four.
    const calls = [
      ...[1, 2, 3, 4].map((n) => slots.run(async () => void order.push(`a${n}`), "a")),
      slots.run(async () => void order.push("b1"), "b"),
    ];
    expect(slots.waiting).toBe(5);
    await new Promise((r) => setTimeout(r, 1));
    release();
    await first;
    await Promise.all(calls);
    expect(order).toEqual(["a1", "b1", "a2", "a3", "a4"]);
    expect(slots.waiting).toBe(0);
  });

  it("keeps a caller's own calls in order and gives a slot back to the same caller after a download", async () => {
    const slots = new ToolSlots(1);
    const order: string[] = [];
    let release!: () => void;
    const download = new Promise<void>((r) => (release = r));
    const importing = slots.run(async () => {
      await slots.outside(() => download);
      order.push("a import saves");
    }, "a");
    await new Promise((r) => setTimeout(r, 5));
    let hold!: () => void;
    const b = slots.run(() => new Promise<void>((r) => (hold = r)), "b");
    const c = slots.run(async () => void order.push("c"), "c");
    release();
    await new Promise((r) => setTimeout(r, 5));
    hold();
    await Promise.all([importing, b, c]);
    // a went back into the line behind c, which was waiting first.
    expect(order).toEqual(["c", "a import saves"]);
  });
});
