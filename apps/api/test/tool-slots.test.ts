import { describe, expect, it } from "vitest";
import { ToolSlots } from "../src/agents/tool-slots";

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
});
