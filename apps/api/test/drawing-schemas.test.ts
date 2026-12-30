import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { DRAWING_KINDS, sameDocument, withoutThumb } from "../src/projects/drawings";

/**
 * What the web app saves in a drawing comes back as it was saved: the API never drops part of it without a word.
 *
 * - A zod `z.object` in a drawing's schema quietly strips every key it does not list. A field the web app adds
 *   later is then saved, answered as saved, and gone after a reload: a tool setting or an accepted finding
 *   comes back as it was (Syria test: B017 track settings after reload, B053 accepted findings lost). Drawing
 *   schemas use `z.looseObject` (keep) or `z.strictObject` (refuse, so the save fails visibly). The objects
 *   that strip today list every field the web app writes; they are named below, and a new one fails this test.
 * - The web app and the API know the same drawing kinds: a kind only the web app has is refused on every save.
 */

/** Stripping objects that exist today, by path in their drawing's schema, with why stripping is safe there. */
const STRIPS_ON_PURPOSE: Record<string, string> = {
  "junction-setups[]":
    "Lists nodes, controls, lonlat, name and scenarios: every field the GIS tab writes for a junction.",
  "schematic.thumb": "The card picture the Schematic tab writes: w, h and lines, nothing else.",
  "schematic.thumb.lines[]": "A line of the card picture: color and points, nothing else.",
};

type Def = { type: string; catchall?: z.ZodType; [k: string]: unknown };
const defOf = (s: unknown): Def | null =>
  s && typeof s === "object" && "_zod" in s ? ((s as { _zod: { def: Def } })._zod.def ?? null) : null;

/** Purpose: the paths of the objects that strip unknown keys in a schema, walking every part of it. */
function strippingObjects(schema: unknown, path: string, out: string[], seen = new Set<unknown>()): string[] {
  const def = defOf(schema);
  if (!def || seen.has(schema)) return out;
  seen.add(schema);
  if (def.type === "object") {
    if (!def.catchall) out.push(path);
    for (const [k, v] of Object.entries(def.shape as Record<string, unknown>))
      strippingObjects(v, `${path}.${k}`, out, seen);
    if (def.catchall) strippingObjects(def.catchall, `${path}.*`, out, seen);
    return out;
  }
  const step: Record<string, string> = { array: "[]", record: "{}", set: "[]" };
  for (const [k, v] of Object.entries(def)) {
    if (k === "type" || k === "checks") continue;
    const sub = def.type === "array" || def.type === "set" ? `${path}${step[def.type]}` : path;
    const next = def.type === "record" && k === "valueType" ? `${path}{}` : sub;
    if (defOf(v)) strippingObjects(v, next, out, seen);
    else if (Array.isArray(v)) for (const x of v) strippingObjects(x, next, out, seen);
  }
  // z.lazy: its schema comes from a getter.
  if (def.type === "lazy" && typeof def.getter === "function")
    strippingObjects((def.getter as () => unknown)(), path, out, seen);
  return out;
}

const found = Object.entries(DRAWING_KINDS).flatMap(([kind, { schema }]) =>
  strippingObjects(schema, kind, []),
);

describe("drawings come back as they were saved", () => {
  it("walks the schemas (the scan works)", () => {
    // The known stripping objects are found, so the walk reaches into arrays and optional fields.
    for (const p of Object.keys(STRIPS_ON_PURPOSE)) expect(found).toContain(p);
  });

  it("no part of a drawing's schema drops keys it does not list, unless named here", () => {
    expect(found.filter((p) => !STRIPS_ON_PURPOSE[p])).toEqual([]);
  });

  it("the web app and the API know the same drawing kinds", () => {
    const web = readFileSync(join(__dirname, "../../web/src/projects/drawings.ts"), "utf8");
    const union = /export type DrawingKind =([^;]+);/.exec(web)?.[1] ?? "";
    const webKinds = [...union.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]).sort();
    expect(webKinds.length).toBeGreaterThan(5);
    expect(webKinds).toEqual(Object.keys(DRAWING_KINDS).sort());
  });

  it("takes every station status the Schematic tab offers", () => {
    const web = readFileSync(join(__dirname, "../../web/src/features/stations/features.tsx"), "utf8");
    const list = /export const STATION_STATUSES = \[([^\]]+)\]/.exec(web)?.[1] ?? "";
    const statuses = [...list.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]!);
    expect(statuses).toContain("under_construction");
    const doc = { pins: {}, labels: {}, statuses: { centraal: statuses } };
    expect(DRAWING_KINDS.schematic.schema.safeParse(doc).success).toBe(true);
  });
});

describe("junction setups", () => {
  it("keep the scenarios they belong to", () => {
    const doc = [
      { nodes: [1, 2], control: "signals", signals: true, lonlat: [36.3, 33.5], scenarios: ["s2"] },
    ];
    expect(DRAWING_KINDS["junction-setups"].schema.parse(doc)).toEqual(doc);
  });
});

describe("other projects shown as layers (#319)", () => {
  const schema = DRAWING_KINDS["other-projects"].schema;
  const feature = (type: string, coordinates: unknown[]) => ({
    type: "Feature",
    properties: { kind: "station", name: "Kadam" },
    geometry: { type, coordinates },
  });
  const layer = {
    projectId: "11111111-1111-4111-8111-111111111111",
    name: "Syria rail",
    show: { lines: true, stops: true, depots: false, tracks: true },
    takenAt: "2026-12-08T09:00:00.000Z",
    snapshot: { lines: [], stops: [feature("Point", [36.28, 33.48])], depots: [], tracks: [] },
  };

  it("keeps a layer with its snapshot as it was saved", () => {
    const r = schema.safeParse({ layers: [layer] });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ layers: [layer] });
  });

  it("refuses a layer without a project id, an unknown geometry, or more than ten projects", () => {
    expect(schema.safeParse({ layers: [{ ...layer, projectId: "syria" }] }).success).toBe(false);
    const odd = { ...layer, snapshot: { ...layer.snapshot, stops: [feature("GeometryCollection", [])] } };
    expect(schema.safeParse({ layers: [odd] }).success).toBe(false);
    expect(schema.safeParse({ layers: Array.from({ length: 11 }, () => layer) }).success).toBe(false);
  });
});

describe("story map (#290)", () => {
  const schema = DRAWING_KINDS.story.schema;
  const chapter = {
    id: "ch-1",
    title: "Marjeh Square",
    text: "The new tram stops here.",
    view: { center: [36.3, 33.51], zoom: 15.5, bearing: -20, pitch: 45 },
    layers: { visible: { "element:tracks": true, "base:esri": true }, opacity: { "base:esri": 0.6 } },
  };

  it("keeps the chapters as they were saved", () => {
    const r = schema.safeParse({ chapters: [chapter] });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ chapters: [chapter] });
  });

  it("keeps a chapter without a map view (the map stays where it is)", () => {
    const noView: Partial<typeof chapter> = { ...chapter };
    delete noView.view;
    expect(schema.safeParse({ chapters: [noView] }).success).toBe(true);
  });

  it("refuses a place off the earth, too long a text or too many chapters", () => {
    const far = { ...chapter, view: { ...chapter.view, center: [200, 33] } };
    expect(schema.safeParse({ chapters: [far] }).success).toBe(false);
    expect(schema.safeParse({ chapters: [{ ...chapter, text: "x".repeat(5001) }] }).success).toBe(false);
    expect(schema.safeParse({ chapters: Array.from({ length: 101 }, () => chapter) }).success).toBe(false);
  });
});

describe("a save with nothing new (O17, O32)", () => {
  it("compares documents by content, whatever the order of their keys", () => {
    const saved = { lines: [{ id: "L1", points: [{ lonlat: [36.3, 33.5], kind: "stop" }] }] };
    expect(
      sameDocument(saved, { lines: [{ points: [{ kind: "stop", lonlat: [36.3, 33.5] }], id: "L1" }] }),
    ).toBe(true);
    // A key left undefined is not sent, so it is no change.
    expect(sameDocument(saved, { ...saved, color: undefined })).toBe(true);
    expect(sameDocument(saved, { lines: [{ id: "L1", points: [] }] })).toBe(false);
    // Order within a list is content.
    expect(sameDocument([1, 2], [2, 1])).toBe(false);
  });

  it("leaves the schematic's card picture out of the comparison only when asked", () => {
    const edits = { pins: {}, labels: { a: 2 } };
    const pictured = { ...edits, thumb: { w: 280, h: 96, lines: [] } };
    expect(sameDocument(edits, pictured)).toBe(false);
    expect(sameDocument(withoutThumb(edits), withoutThumb(pictured))).toBe(true);
  });
});
