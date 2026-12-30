import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import { scenarioView } from "../src/features/scenarios/model";
import {
  BATCH_BUDGET_MS,
  checkBatch,
  MAX_BATCH,
  type RailBatchAsk,
  railwayChange,
} from "../src/server/railEdit";
import { stageBatch, stageOf } from "../src/server/railStages";
import type { Network } from "../src/features/railways/types";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];
const deg = (x: number, y: number): [number, number] => [
  ORIGIN[0] + x / (111_320 * Math.cos((ORIGIN[1] * Math.PI) / 180)),
  ORIGIN[1] + y / 110_574,
];
const heights = async (pts: [number, number][]) => pts.map(() => 100);

/** Two single tracks drawn eastwards, 5 m apart, 3 km long. */
function twoTracks(): Network {
  const base = emptyNetwork("regional_rail", ORIGIN);
  const opts = {
    tracks: 1 as const,
    level: "street" as const,
    power: "none" as const,
    use: "running" as const,
  };
  const line = (id: number, y: number) => ({
    ...newTrack(base, { type: "free", x: 0, y }, opts),
    id,
    end: { type: "free" as const, x: 3000, y },
  });
  return { ...base, tracks: [line(10, 0), line(11, 5)] };
}

/** Purpose: the changes made one call at a time, as the single tools make them. */
async function oneByOne(start: Network | null, changes: RailBatchAsk[]) {
  let doc = start;
  const made: (number | string | null)[] = [];
  for (const c of changes) {
    const r = await railwayChange(doc, null, c, heights);
    doc = r.doc;
    made.push(r.made);
  }
  return { doc: doc!, made };
}

describe("an agent's batch of railway changes", () => {
  it("makes the changes in order and gives the same railway as one call each", async () => {
    const changes: RailBatchAsk[] = [
      { action: "add_crossovers", near: [deg(800, 0), deg(800, 5)] },
      { action: "add_crossovers", near: [deg(2200, 5), deg(2200, 0)] },
      { action: "add_signal", near: deg(1500, -3), kind: "speed", speed_kmh: 60, facing: 1 },
      { action: "change_track", track: 10, name: "Main" },
    ];
    const batch = await railwayChange(twoTracks(), null, { action: "batch", changes }, heights);
    const single = await oneByOne(twoTracks(), changes);
    expect(batch.doc).toEqual(single.doc);
    expect(batch.items!.map((it) => it.action)).toEqual(changes.map((c) => c.action));
    expect(batch.items!.map((it) => it.made)).toEqual(single.made);
    expect(typeof batch.items![0]!.made).toBe("number");
    expect(batch.made).toBeNull();
    expect(batch.doc.switches).toHaveLength(4);
    expect(batch.doc.signals).toHaveLength(1);
    expect(batch.doc.tracks.find((t) => t.id === 10)?.name).toBe("Main");
  });

  it("compares the checks before and after when asked to (a dry run), and gives the same railway", async () => {
    const changes: RailBatchAsk[] = [
      { action: "add_crossovers", near: [deg(800, 0), deg(800, 5)] },
      { action: "change_track", track: 10, name: "Main" },
    ];
    const plain = await railwayChange(twoTracks(), null, { action: "batch", changes }, heights);
    const checked = await railwayChange(
      twoTracks(),
      null,
      { action: "batch", changes },
      heights,
      undefined,
      undefined,
      {
        check: true,
      },
    );
    expect(plain.check).toBeUndefined();
    expect(checked.doc).toEqual(plain.doc);
    expect(checked.check).toMatchObject({
      errors_after: plain.summary.errors,
      warnings_after: plain.summary.warnings,
    });
    expect(checked.check!.switches_removed).toEqual([]);
    // Moving a crossover's switches along the track is listed as a switch move.
    const start = checked.doc;
    const sw = start.switches[0]!;
    const moved = await railwayChange(
      start,
      null,
      { action: "batch", changes: [{ action: "change_switch", switch: sw.id, along_m: 40 }] },
      heights,
      undefined,
      undefined,
      { check: true },
    );
    expect(moved.check!.switches_moved.map((m) => m.id)).toContain(sw.id);
  });

  it("starts a railway where its first change does", async () => {
    const changes: RailBatchAsk[] = [
      { action: "add_station", lonlat: deg(0, 0), name: "West", network_mode: "regional_rail" },
      { action: "add_station", lonlat: deg(4000, 0), name: "East" },
      { action: "add_track", from: { lonlat: deg(100, 300) }, to: { lonlat: deg(3900, 300) }, tracks: 1 },
    ];
    const batch = await railwayChange(null, null, { action: "batch", changes }, heights);
    const single = await oneByOne(null, changes);
    expect(batch.doc).toEqual(single.doc);
    expect(batch.doc.mode).toBe("regional_rail");
    expect(batch.doc.stations.map((s) => s.name)).toEqual(["West", "East"]);
    expect(batch.items!.map((it) => it.made)).toEqual(single.made);
  });

  it("makes nothing when one change fails, and names it", async () => {
    const changes: RailBatchAsk[] = [
      { action: "add_signal", near: deg(1500, -3) },
      // No track within 30 m.
      { action: "add_switch", kind: "turnout", near: deg(1500, 900) },
      { action: "change_track", track: 10, name: "Main" },
    ];
    const start = twoTracks();
    const before = structuredClone(start);
    const err = await railwayChange(start, null, { action: "batch", changes }, heights).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/^change 2 of 3 \(add_switch\): /);
    expect(err.message).toContain("Nothing was saved");
    // The railway it was given is left as it was.
    expect(start).toEqual(before);
  });

  it("stops a batch that takes too long for the railway, says how many changes fit, and makes nothing", async () => {
    const changes: RailBatchAsk[] = [
      { action: "add_signal", near: deg(500, -3) },
      { action: "add_signal", near: deg(1000, -3) },
      { action: "add_signal", near: deg(1500, -3) },
      { action: "add_signal", near: deg(2000, -3) },
    ];
    // Each look at the clock is a minute later than the one before.
    let t = 0;
    const clock = () => (t += 60_000);
    const err = await railwayChange(
      twoTracks(),
      null,
      { action: "batch", changes },
      heights,
      undefined,
      clock,
    ).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/^change 4 of 4 \(add_signal\): the batch stopped/);
    expect(err.message).toContain("Nothing was saved: send at most 2 changes per batch");
    // Within the time, the same batch goes through.
    const ok = await railwayChange(
      twoTracks(),
      null,
      { action: "batch", changes },
      heights,
      undefined,
      () => 0,
    );
    expect(ok.items).toHaveLength(4);
    expect(BATCH_BUDGET_MS).toBeLessThan(5 * 60_000);
    // With streets still to load in the final build, their wait comes out of the batch's time.
    t = 0;
    const streets = await railwayChange(
      twoTracks(),
      null,
      { action: "batch", changes },
      heights,
      undefined,
      clock,
      { streetTile: async () => "<osm/>" },
    ).catch((e) => e);
    expect(streets.message).toMatch(/^change 3 of 4 \(add_signal\): the batch stopped/);
    // A dry run's build of the railway as it is counts too, and the advice says a save fits more.
    t = 0;
    const dry = await railwayChange(
      twoTracks(),
      null,
      { action: "batch", changes },
      heights,
      undefined,
      clock,
      { check: true },
    ).catch((e) => e);
    expect(dry).toBeInstanceOf(Error);
    expect(dry.message).toMatch(/^change 2 of 4 \(add_signal\): the batch stopped/);
    expect(dry.message).toContain("send at most 1 changes per batch (this dry run first built the railway");
    expect(dry.message).toContain("a save without dry_run fits more");
  });

  it("refuses an empty batch, one too long and a change a batch does not take", async () => {
    expect(() => checkBatch([])).toThrow("no changes");
    expect(() => checkBatch(Array.from({ length: MAX_BATCH + 1 }, () => ({ action: "add_signal" })))).toThrow(
      `at most ${MAX_BATCH}`,
    );
    expect(() => checkBatch([{ action: "add_signal" }, { action: "remove" }])).toThrow(
      "change 2 (remove) cannot be in a batch",
    );
    expect(() => checkBatch([{ action: "batch" }])).toThrow("cannot be in a batch");
    expect(() => checkBatch([{ action: "take_over" }])).toThrow("cannot be in a batch");
    const nested = { action: "batch", changes: [{ action: "remove", id: 10 }] } as never;
    await expect(railwayChange(twoTracks(), null, nested, heights)).rejects.toThrow("cannot be in a batch");
  });
});

describe("a batch in a stage", () => {
  const LIST = {
    scenarios: [],
    list: ["s1", "s2", "s3"].map((id) => ({ id, name: id.toUpperCase() })),
    base: "s1",
  };

  it("gives each change's element under the id the stage's merge gives it", () => {
    const full = {
      ...emptyNetwork("regional_rail", ORIGIN),
      stations: [
        { id: 1, name: "Hijaz", scenarios: ["s1", "s2", "s3"] },
        { id: 2, name: "Qadam", scenarios: ["s1", "s2", "s3"] },
      ],
    } as unknown as Network;
    const where = stageOf(LIST, { scenario: "s2" });
    const view = scenarioView("railway", full, "s2", "s1") as Network;
    const next = structuredClone(view);
    next.stations[0]!.name = "Hijaz (new)";
    next.stations.push({ ...structuredClone(next.stations[1]!), id: 3, name: "Kadam" });
    const r = stageBatch(
      full,
      view,
      {
        doc: next,
        items: [
          { action: "change_station", made: 1 },
          { action: "accept_finding", made: null },
          { action: "add_station", made: 3 },
        ],
      },
      where,
      undefined,
    );
    // The changed station is a new version in s2 on, with a new id; the one added keeps its own.
    expect(r.items[0]!.made).not.toBe(1);
    expect(r.doc.stations.find((s) => s.id === r.items[0]!.made)).toMatchObject({ name: "Hijaz (new)" });
    expect(r.items[1]!.made).toBeNull();
    expect(r.doc.stations.find((s) => s.id === r.items[2]!.made)).toMatchObject({ name: "Kadam" });
    expect(r.versions?.[0]).toMatchObject({ from: 1, to: r.items[0]!.made });
  });
});
