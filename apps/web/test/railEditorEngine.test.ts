import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { loadEditorEngine, type RailEditorEngine } from "../src/features/railways/editorEngine";
import type { LayerFeature } from "../src/features/railways/editorLayers";
import { loadRailEngine } from "../src/features/railways/engine";
import type { Network } from "../src/features/railways/types";

/** The messages the page sent to the workers, by engine call (a build with its worker's layers). */
const posted: string[] = [];

/**
 * A worker that runs railEdit.worker.ts in the test's own thread: messages cross as copies, a task later, as
 * they do between a page and its worker. The editor's two workers share the one engine of the test's thread;
 * each answer goes to both, and each takes only its own (the call numbers are unique).
 */
class WorkerInTest {
  static all: WorkerInTest[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  private ended = false;
  constructor() {
    WorkerInTest.all.push(this);
  }
  postMessage(msg: { method: string; args?: unknown[] }) {
    // A build says which of the two workers it is for, by the layers it sends.
    posted.push(msg.method === "build" ? `build:${String(msg.args?.[3])}` : msg.method);
    const data = structuredClone(msg);
    setTimeout(() => {
      if (!this.ended) (self as unknown as { onmessage: (e: { data: unknown }) => void }).onmessage({ data });
    }, 0);
  }
  terminate() {
    this.ended = true;
  }
}

const ORIGIN: [number, number] = [7, 50.9];
let sample: Network;
let e: RailEditorEngine;

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
  sample = JSON.parse(wasm.RailDesigner.sample("regional_rail", ORIGIN[0], ORIGIN[1])) as Network;
  vi.stubGlobal("Worker", WorkerInTest);
  // What the worker answers goes to the page's side of the worker.
  vi.stubGlobal("postMessage", (a: unknown) => {
    const data = structuredClone(a);
    setTimeout(() => {
      for (const w of WorkerInTest.all) w.onmessage?.({ data });
    }, 0);
  });
  await import("../src/features/railways/railEdit.worker");
  e = await loadEditorEngine();
});

afterAll(() => {
  e.dispose();
  vi.unstubAllGlobals();
});

describe("the railway editor's engine in a worker", () => {
  it("builds the same view as the engine in the page, its layers feature by feature", async () => {
    const inPage = await loadRailEngine();
    const want = inPage.build(sample, null);
    const view = (await e.build(sample, null))!;
    expect(view.issues).toEqual(want.issues);
    expect(view.signals).toEqual(want.signals);
    for (const [name, fc] of Object.entries(want.layers)) {
      const got = view.layers[name as keyof typeof view.layers].features as LayerFeature[];
      expect(got.map((f) => ({ ...f, id: undefined }))).toEqual(fc.features);
      expect(new Set(got.map((f) => f.id)).size).toBe(got.length);
    }
    expect(view.layers).toEqual(e.layers.all());
    inPage.dispose();
  });

  it("exports the last build's alignments as LandXML and IFC 4.3 (#291)", async () => {
    await e.build(sample, null);
    const xml = await e.exportAlignments("landxml", "Köln & Bonn", "x.xml", "2026-12-08T10:00:00");
    expect(xml).toContain('<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2"');
    // 7° E 50.9° N is in UTM zone 32 north.
    expect(xml).toContain('epsgCode="32632"');
    expect(xml).toContain("Köln &amp; Bonn");
    expect(xml.match(/<Alignment /g)!.length).toBeGreaterThanOrEqual(sample.tracks.length);
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    const ifc = await e.exportAlignments("ifc", "Köln & Bonn", "x.ifc", "2026-12-08T10:00:00");
    expect(ifc).toMatch(/^ISO-10303-21;/);
    expect(ifc).toContain("FILE_SCHEMA(('IFC4X3_ADD2'));");
    expect(ifc).toContain("IFCMAPCONVERSION(");
    expect(ifc).toContain("'EPSG:32632'");
  });

  it("gives the map only the features of the track that moved", async () => {
    await e.build(sample, null);
    const before = e.layers.version("tracks");
    const all = e.layers.collection("tracks").features.length;
    const moved = structuredClone(sample);
    moved.tracks.find((t) => t.points.length)!.points[0]!.y += 5;
    await e.build(moved, null);
    const steps = e.layers.since("tracks", before);
    if (!Array.isArray(steps)) throw new Error("expected the difference");
    expect(steps).toHaveLength(1);
    expect(steps[0]!.add.length).toBeGreaterThan(0);
    expect(steps[0]!.add.length).toBeLessThan(all);
    expect(e.layers.collection("tracks").features).toHaveLength(all);
  });

  it("starts anew when the page cannot apply an answer, instead of applying later ones on the wrong base", async () => {
    const inPage = await loadRailEngine();
    await e.build(sample, null);
    const moved = structuredClone(sample);
    moved.tracks.find((t) => t.points.length)!.points[0]!.y += 7;
    // The page fails to apply the answer to this edit (in either worker's lane).
    const apply = vi.spyOn(e.layers, "apply").mockRejectedValueOnce(new Error("lost"));
    await expect(e.build(moved, null)).rejects.toThrow("lost");
    apply.mockRestore();
    // The next build is sent whole: the page has every feature once, as the engine in the page draws them.
    moved.tracks.find((t) => t.points.length)!.points[0]!.y += 3;
    const view = (await e.build(moved, null))!;
    const want = inPage.build(moved, null);
    for (const [name, fc] of Object.entries(want.layers)) {
      // Features that changed come last on the page: compared in any order.
      const sorted = (fs: unknown[]) => fs.map((f) => JSON.stringify(f)).sort();
      const got = view.layers[name as keyof typeof view.layers].features as LayerFeature[];
      expect(sorted(got.map((f) => ({ ...f, id: undefined }))), name).toEqual(sorted(fc.features));
      expect(new Set(got.map((f) => f.id)).size, name).toBe(got.length);
    }
    expect(view.tracks).toEqual(want.tracks);
    expect(view.signals).toEqual(want.signals);
    inPage.dispose();
  });

  it("builds the geometry only when asked for a quick build, keeping the layers of the checks, then in full", async () => {
    const full = (await e.build(sample, null))!;
    expect(full.quick).toBeUndefined();
    const signals = e.layers.collection("signals").features.length;
    expect(signals).toBeGreaterThan(0);
    const moved = structuredClone(sample);
    moved.tracks.find((t) => t.points.length)!.points[0]!.y += 5;
    const quick = (await e.build(moved, null, false, true))!;
    expect(quick.quick).toBe(true);
    // No checks: no generated signals, and the layer drawn from the full build stays as it was.
    expect(quick.issues.length).toBeLessThan(full.issues.length);
    expect(quick.signals).toEqual([]);
    expect(e.layers.collection("signals").features).toHaveLength(signals);
    expect(quick.tracks.map((t) => t.id)).toEqual(full.tracks.map((t) => t.id));
    // The same drawing in full is built again, with its checks; a build that must run is never quick.
    const again = (await e.build(moved, null))!;
    expect(again.quick).toBeUndefined();
    expect(again.signals.length).toBeGreaterThan(0);
    expect((await e.build(moved, null, true, true))!.quick).toBeUndefined();
  });

  it("builds only the latest of the edits made while a build runs", async () => {
    const at = (k: number) => {
      const n = structuredClone(sample);
      n.stations[0]!.name = `Edit ${k}`;
      return n;
    };
    posted.length = 0;
    const builds = [1, 2, 3, 4].map((k) => e.build(at(k), null));
    const views = await Promise.all(builds);
    // The first runs; the second and third gave way to the fourth, in each worker.
    expect(views.map((v) => v !== null)).toEqual([true, false, false, true]);
    expect(posted.filter((m) => m === "build:geometry")).toHaveLength(2);
    expect(posted.filter((m) => m === "build:checks")).toHaveLength(2);
    expect(views[3]!.stations.map((s) => s.name)).toContain("Edit 4");
    // The same drawing again is the build just made.
    posted.length = 0;
    expect(await e.build(at(4), null)).toEqual(views[3]);
    expect(posted).toEqual([]);
  });

  it("does not start the build that waits for a question about the pointer, but for any other", async () => {
    const at = (k: number) => {
      const n = structuredClone(sample);
      n.stations[0]!.name = `Drag ${k}`;
      return n;
    };
    // A point of a track between the stations.
    const open = e.layers.collection("tracks").features.find((f) => f.properties!.kind !== "station")!;
    const [lon, lat] = (open.geometry as { coordinates: [number, number][] }).coordinates[1]!;
    posted.length = 0;
    const first = e.build(at(1), null);
    const second = e.build(at(2), null);
    const hit = e.nearestTrack([lon, lat], 50);
    expect(posted).toEqual(["build:geometry", "build:checks", "nearest_track"]);
    const third = e.build(at(3), null);
    // The topology is of the last build asked for: that one is built before it is answered.
    const topology = e.topology();
    expect(posted).toEqual(["build:geometry", "build:checks", "nearest_track", "build:checks", "topology"]);
    expect((await hit)!.distance).toBeLessThan(10);
    expect(await first).not.toBeNull();
    expect(await second).toBeNull();
    expect((await third)!.stations.map((s) => s.name)).toContain("Drag 3");
    expect(await topology).toBeTruthy();
  });

  it("builds at once what must be built, and tells of an engine error", async () => {
    const other = structuredClone(sample);
    other.stations[0]!.name = "Must";
    posted.length = 0;
    const running = e.build(sample, null);
    const must = e.build(other, null, true);
    expect(posted).toEqual(["build:geometry", "build:checks", "build:geometry", "build:checks"]);
    expect(await running).not.toBeNull();
    expect((await must)!.stations.map((s) => s.name)).toContain("Must");
    await expect(e.build({ nonsense: true } as unknown as Network, null, true)).rejects.toThrow();
    // The engine goes on after an error.
    expect(await e.build(sample, null, true)).not.toBeNull();
  });

  it("builds an edit's geometry in one worker and its checks in the other, each once", async () => {
    const moved = structuredClone(sample);
    moved.stations[0]!.x += 3;
    posted.length = 0;
    const quick = e.build(moved, null, false, true);
    const full = e.build(moved, null);
    expect((await quick)?.quick).toBe(true);
    const done = await full;
    expect(done?.quick).toBeUndefined();
    expect(done!.signals.length).toBeGreaterThan(0);
    expect(posted).toEqual(["build:geometry", "build:checks"]);
    // The same drawing asked again, quick or not: nothing is built again.
    posted.length = 0;
    expect((await e.build(moved, null, false, true))?.quick).toBe(true);
    expect((await e.build(moved, null))?.quick).toBeUndefined();
    expect(posted).toEqual([]);
  });

  it("answers what is under the pointer while the checks of the last edit are still being built", async () => {
    const moved = structuredClone(sample);
    moved.stations[0]!.x += 5;
    const open = e.layers.collection("tracks").features.find((f) => f.properties!.kind !== "station")!;
    const [lon, lat] = (open.geometry as { coordinates: [number, number][] }).coordinates[1]!;
    posted.length = 0;
    const full = e.build(moved, null);
    const hit = e.nearestTrack([lon, lat], 50);
    // The question goes to the geometry worker, not behind the full build.
    expect(posted).toEqual(["build:geometry", "build:checks", "nearest_track"]);
    expect((await hit)!.distance).toBeLessThan(10);
    expect(await full).not.toBeNull();
  });

  // Last: it stops the engine the other tests share.
  it("fails later calls at once once its engine on the server stopped, instead of waiting for ever", async () => {
    expect(e.stopped?.()).toBe(false);
    for (const w of WorkerInTest.all) w.onerror?.({ message: "the connection to the server was lost" });
    const moved = structuredClone(sample);
    moved.stations[0]!.x += 7;
    posted.length = 0;
    await expect(e.build(moved, null)).rejects.toThrow("the connection to the server was lost");
    expect(posted).toEqual([]);
    expect(e.stopped?.()).toBe(true);
  });
});
