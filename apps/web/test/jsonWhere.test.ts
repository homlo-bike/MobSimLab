import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import { readZip } from "../src/features/gtfs/zip";
import type { Network } from "../src/features/railways/types";
import { jsonPathAt, namedReadError } from "../src/server/jsonWhere";
import { railwayCheck } from "../src/server/railEdit";

let railway: Network;

beforeAll(async () => {
  const wasm = readFileSync(resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm"));
  await railDesign.default({ module_or_path: wasm });
  const file = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
  const files = await readZip(new Uint8Array(readFileSync(file)), (n) => n.startsWith("data/"));
  railway = (JSON.parse(files["data/railway.json"]!) as { doc: Network }).doc;
}, 120_000);

describe("naming what the rail engine could not read", () => {
  it("finds the keys and list positions at a character of JSON text", () => {
    const text = JSON.stringify({ a: [1, { b: "x,]}", c: [2, 3] }] });
    expect(jsonPathAt(text, text.indexOf("3"))).toEqual(["a", 1, "c", 1]);
    expect(jsonPathAt(text, text.indexOf("x"))).toEqual(["a", 1, "b"]);
  });

  it("names the station a field is missing from, counting the reader's columns in bytes", () => {
    const doc = {
      origin: [36.3, 33.5],
      mode: "metro",
      stations: [
        { id: 1, name: "دمشق", x: 0, y: 0 },
        { id: 7, name: "Rayak", y: 4 },
      ],
      tracks: [],
    };
    const text = JSON.stringify(doc);
    // The reader stops at the closing brace of the station without x; its column counts UTF-8 bytes.
    const column = new TextEncoder().encode(text.slice(0, text.indexOf('"y":4}') + 6)).length;
    expect(namedReadError(doc, new Error(`missing field \`x\` at line 1 column ${column}`))).toBe(
      'missing field `x` in stations › 1 (id 7, "Rayak")',
    );
  });

  it("names the field that could not be read, and keeps a message without a position", () => {
    const doc = { tracks: [{ id: 3, points: [{ x: "a", y: 1 }] }] };
    const text = JSON.stringify(doc);
    const column = text.indexOf('"a"') + 3;
    expect(
      namedReadError(doc, new Error(`invalid type: string "a", expected f64 at line 1 column ${column}`)),
    ).toBe('invalid type: string "a", expected f64 in tracks › 0 › points › 0 › x');
    expect(namedReadError(doc, new Error("unknown mode"))).toBe("unknown mode");
  });

  it("names the element of a railway the engine refuses (a station given by lonlat, without x)", async () => {
    const doc = structuredClone(railway);
    const s = doc.stations[doc.stations.length - 1]!;
    const rest: Partial<typeof s> = { ...s };
    delete rest.x;
    delete rest.y;
    doc.stations[doc.stations.length - 1] = {
      ...rest,
      name: `${s.name} محطة`,
      lonlat: [36.01, 33.85],
    } as never;
    await expect(railwayCheck(doc, null, async (p) => p.map(() => 0))).rejects.toThrow(
      `missing field \`x\` in stations › ${doc.stations.length - 1} (id ${s.id}, "${s.name} محطة")`,
    );
  }, 120_000);
});
