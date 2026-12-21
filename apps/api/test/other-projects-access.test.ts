import { describe, expect, it } from "vitest";
import { keepHiddenSnapshots, otherProjectsAsSeen } from "../src/projects/other-projects-access";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const shot = (name: string) => ({
  lines: [],
  stops: [{ type: "Feature", properties: { name }, geometry: { type: "Point", coordinates: [0, 0] } }],
  depots: [],
  tracks: [],
});
const layer = (projectId: string, name: string) => ({
  projectId,
  name,
  show: { lines: true, stops: true, depots: true, tracks: true },
  takenAt: "2026-12-01T00:00:00.000Z",
  snapshot: shot(name),
});

/** Other projects shown as layers: each reader gets only the snapshots of projects they may open (H5). */
describe("other project layers by reader", () => {
  it("hides the snapshots of projects the reader may not open, asking once per project", async () => {
    const doc = { layers: [layer(A, "open"), layer(B, "closed")] };
    const asked: string[] = [];
    const seen = (await otherProjectsAsSeen(doc, async (id) => {
      asked.push(id);
      return id === A;
    })) as typeof doc;
    expect(seen.layers[0]).toBe(doc.layers[0]);
    expect(seen.layers[1]).toMatchObject({ projectId: B, name: "closed", unavailable: true });
    expect(seen.layers[1]!.snapshot.stops).toEqual([]);
    expect(asked).toEqual([A, B]);
    // Nothing hidden: the same document.
    expect(await otherProjectsAsSeen(doc, async () => true)).toBe(doc);
    expect(await otherProjectsAsSeen(null, async () => false)).toBeNull();
    // For a copy or file of the reader's own, the layer is left out.
    expect(await otherProjectsAsSeen(doc, async (id) => id === A, true)).toEqual({ layers: [doc.layers[0]] });
  });

  it("keeps the stored snapshot of a layer the saver was not shown, and drops one it cannot match", () => {
    const stored = { layers: [layer(A, "open"), layer(B, "closed")] };
    const hidden = {
      ...layer(B, "closed"),
      snapshot: shot("forged"),
      unavailable: true,
      show: { ...stored.layers[1]!.show, stops: false },
    };
    const sent = { layers: [layer(A, "open again"), hidden] };
    const kept = keepHiddenSnapshots(sent, stored) as { layers: Record<string, unknown>[] };
    expect(kept.layers[0]).toEqual(sent.layers[0]);
    expect(kept.layers[1]).toMatchObject({
      projectId: B,
      snapshot: stored.layers[1]!.snapshot,
      show: { stops: false },
    });
    expect(kept.layers[1]).not.toHaveProperty("unavailable");
    // A hidden layer the project no longer has stored is left out rather than saved empty.
    expect(keepHiddenSnapshots(sent, { layers: [layer(A, "open")] })).toEqual({ layers: [sent.layers[0]] });
    // Nothing hidden: saved as sent.
    expect(keepHiddenSnapshots(stored, null)).toBe(stored);
  });
});
