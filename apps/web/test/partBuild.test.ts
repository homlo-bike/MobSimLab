/**
 * While a track is drawn or something is dragged, only the part of the drawing the edit moves is built
 * (partBuild.ts). The features it redraws must be those the whole network's build draws.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import { readZip } from "../src/features/gtfs/zip";
import { update } from "../src/features/railways/doc";
import { changedParts, partOf } from "../src/features/railways/partBuild";
import type { Network, Track } from "../src/features/railways/types";

const EXAMPLE = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
const GEOMETRY = ["tracks", "rails", "structures", "corridors", "wires", "markers", "platforms", "edges"];

let designer: railDesign.RailDesigner;
beforeAll(async () => {
  await railDesign.default({
    module_or_path: readFileSync(resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm")),
  });
  designer = new railDesign.RailDesigner();
});

async function docs(): Promise<[string, Network][]> {
  const files = await readZip(new Uint8Array(readFileSync(EXAMPLE)), (n) => n.startsWith("data/"));
  return [
    ["Damascus", (JSON.parse(files["data/railway.json"]!) as { doc: Network }).doc],
    [
      "Syria N1",
      JSON.parse(readFileSync(resolve(__dirname, "fixtures/syria-n1/railway.json"), "utf8")) as Network,
    ],
    ["sample", JSON.parse(railDesign.RailDesigner.sample("regional_rail", 36.28, 33.51)) as Network],
  ];
}

/** The features of a quick build whose `ref` is one of `refs`, per geometry layer, in a fixed order. */
function drawn(doc: Network, draft: number, refs: readonly number[], part = false): Record<string, string[]> {
  const text = JSON.stringify(doc);
  const parts = part ? designer.build_part_quick(text, draft) : designer.build_parts_quick(text, draft);
  const want = new Set(refs);
  const out: Record<string, string[]> = {};
  for (let i = 2; i + 1 < parts.length; i += 2) {
    if (!GEOMETRY.includes(parts[i]!)) continue;
    const lines = parts[i + 1] ? parts[i + 1]!.split("\n") : [];
    out[parts[i]!] = lines
      .filter((l) => want.has((JSON.parse(l) as { properties: { ref?: number } }).properties.ref ?? NaN))
      .sort();
  }
  return out;
}

/** Purpose: the part build of an edit draws what the whole build draws for the moved features. */
function samePart(before: Network, after: Network, draft = 0) {
  const changed = changedParts(before, after);
  expect(changed).not.toBeNull();
  const part = partOf(after, changed!);
  expect(part).not.toBeNull();
  expect(part!.refs.length).toBeGreaterThan(0);
  expect(drawn(part!.doc, draft, part!.refs, true)).toEqual(drawn(after, draft, part!.refs));
  return part!;
}

describe("building only the part an edit moves", () => {
  it("draws a moved track point as the whole build does", async () => {
    for (const [, doc] of await docs()) {
      for (const t of doc.tracks.filter((x) => x.points.length > 0).slice(0, 12)) {
        const after = update(doc, "tracks", t.id, (x) => {
          const tr = x as Track;
          return { ...tr, points: tr.points.map((p, i) => (i === 0 ? { ...p, x: p.x + 7, y: p.y - 4 } : p)) };
        });
        samePart(doc, after);
      }
    }
  });

  it("draws a rotated station and the tracks from it as the whole build does", async () => {
    for (const [, doc] of await docs()) {
      for (const s of doc.stations.slice(0, 8)) {
        const after = update(doc, "stations", s.id, (x) => ({
          ...x,
          rotation_deg: (x.rotation_deg + 10) % 360,
        }));
        const part = samePart(doc, after);
        expect(part.refs).toContain(s.id);
      }
    }
  });

  it("draws a track being drawn as the whole build does", async () => {
    for (const [, doc] of await docs()) {
      const from = doc.tracks.find((t) => t.start.type === "station")!;
      const id = Math.max(...doc.tracks.map((t) => t.id), ...doc.stations.map((s) => s.id)) + 1000;
      const draft: Track = {
        ...from,
        id,
        end: { type: "free", x: from.points[0]?.x ?? 0 + 300, y: (from.points[0]?.y ?? 0) + 400 },
        points: [],
      };
      const after = { ...doc, tracks: [...doc.tracks, draft] };
      const part = samePart(doc, after, id);
      expect(part.refs).toContain(id);
      // Only the draft and what it hangs from are built, not the network.
      expect(part.doc.tracks.length).toBeLessThan(Math.max(9, doc.tracks.length));
    }
  });

  it("draws a station again when a track leaves it", async () => {
    for (const [, doc] of await docs()) {
      for (const t of doc.tracks.filter((x) => x.end?.type === "station").slice(0, 6)) {
        const station = (t.end as { station: number }).station;
        const last = t.points.at(-1) ?? { x: 0, y: 0 };
        const after = update(doc, "tracks", t.id, (x) => ({
          ...(x as Track),
          end: { type: "free", x: last.x + 40, y: last.y + 30 },
        }));
        expect(samePart(doc, after).refs).toContain(station);
      }
    }
  });

  it("builds the whole network when something else changed", async () => {
    const doc = (await docs())[0]![1];
    expect(changedParts(doc, { ...doc, switches: doc.switches.slice(1) })).toBeNull();
    expect(changedParts(doc, { ...doc, tracks: doc.tracks.slice(1) })).toBeNull();
    expect(changedParts(doc, { ...doc, origin: [doc.origin[0] + 1, doc.origin[1]] })).toBeNull();
    expect(changedParts(doc, { ...doc })).toEqual({ tracks: [], stations: [], left: [] });
  });
});
