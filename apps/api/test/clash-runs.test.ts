import { describe, expect, it } from "vitest";
import {
  buildingClashes,
  type ClashItem,
  MAX_TILES,
  NEAR_M,
  TOUCH_M,
  tilesFor,
  tooManyPieces,
} from "../src/street-network/building-clashes";
import {
  ClashRuns,
  ClashStoppedError,
  ClashTooLargeError,
  clashKey,
  startClashThread,
} from "../src/street-network/clash-runs";
import { StreetNetworkController } from "../src/street-network/street-network.controller";
import type { BuildingFootprint } from "../src/street-network/street-network.service";

/** Squares of about 10 m along a row of zoom-14 tiles near Damascus, `per` to a tile, some on the line. */
const lat = 33.5;
const line: ClashItem = {
  kind: "line",
  level: "street",
  coords: [
    [36.2, lat],
    [36.32, lat],
  ],
};
const tile = (x: number, y: number, per: number) => {
  const w = (x / 2 ** 14) * 360 - 180;
  const span = 360 / 2 ** 14;
  const buildings = [];
  for (let i = 0; i < per; i++) {
    const lon = w + (span * i) / per;
    // Every tenth sits on the line; the others a little north of it, some within 5 m.
    const la = i % 10 === 0 ? lat - 0.00005 : lat + 0.00002 * (i % 7);
    const d = 0.0001;
    buildings.push({
      id: `${x}/${i}`,
      ring: [
        [lon, la],
        [lon + d, la],
        [lon + d, la + d],
        [lon, la + d],
        [lon, la],
      ],
    });
  }
  return JSON.stringify({ buildings });
};

/** The controller with tiles read from memory, counting reads; each read waits a moment as a database read does. */
function setup(per = 2000, make = (x: number, y: number) => tile(x, y, per)) {
  let reads = 0;
  const tiles = new Map<string, string>();
  const streets = {
    clashes: new ClashRuns(),
    buildingTile: async (x: number, y: number) => {
      reads++;
      await new Promise((r) => setTimeout(r, 2));
      const k = `${x}/${y}`;
      if (!tiles.has(k)) tiles.set(k, make(x, y));
      return tiles.get(k)!;
    },
  };
  /** Builds every tile the check reads beforehand, so the test's own tile building is not counted as the check's. */
  const warm = () => {
    for (const k of tilesFor([line], NEAR_M + TOUCH_M)) {
      const [x, y] = k.split("/").map(Number) as [number, number];
      tiles.set(`${x}/${y}`, tile(x, y, per));
    }
  };
  const c = new StreetNetworkController(streets as never);
  const ask = (signal?: AbortSignal, items: ClashItem[] = [line]) => {
    const closers: (() => void)[] = [];
    signal?.addEventListener("abort", () => closers.forEach((f) => f()));
    return c.buildingClashes({ items }, undefined, {} as never, {
      on: (_: "close", f: () => void) => closers.push(f),
      writableFinished: false,
    });
  };
  return { ask, reads: () => reads, tiles, warm };
}

describe("building checks off the main thread", () => {
  it("finds in its thread what the check finds in place", async () => {
    const { ask, tiles } = setup(300);
    const out = await ask();
    const all = [...tiles.values()].flatMap(
      (j) => (JSON.parse(j) as { buildings: BuildingFootprint[] }).buildings,
    );
    const here = buildingClashes([line], all);
    expect(out.truncated).toBe(false);
    expect(out.features.length).toBeGreaterThan(0);
    expect(new Set(out.features.map((f) => `${f.properties.id} ${f.properties.clash}`))).toEqual(
      new Set(here.features.map((f) => `${f.properties.id} ${f.properties.clash}`)),
    );
  });

  it("shares one check among identical requests asked at once, and gives the answer again after", async () => {
    const { ask, reads } = setup(200);
    const answers = await Promise.all([ask(), ask(), ask(), ask(), ask()]);
    const once = reads();
    expect(once).toBeGreaterThan(0);
    for (const a of answers) expect(a).toEqual(answers[0]);
    await ask();
    expect(reads()).toBe(once);
  });

  it("keeps the event loop answering while a large check runs", async () => {
    const { ask, warm } = setup(20_000);
    // Building 20,000 buildings a tile takes the test itself a while; on a busy machine six of them read at once held
    // the loop for most of a second, which is the test's work, not the check's.
    warm();
    let gap = 0;
    let last = performance.now();
    const tick = setInterval(() => {
      const now = performance.now();
      gap = Math.max(gap, now - last);
      last = now;
    }, 5);
    const t0 = performance.now();
    await ask();
    const took = performance.now() - t0;
    clearInterval(tick);
    // The check takes far longer than the longest the loop was held.
    expect(gap).toBeLessThan(Math.max(250, took / 4));
  });

  it("stops reading tiles once every caller hung up, and not while one still waits", async () => {
    const { ask, reads } = setup(50);
    const a = new AbortController();
    const b = new AbortController();
    const pa = ask(a.signal);
    const pb = ask(b.signal);
    // Hung up while the tiles are being read.
    await new Promise((r) => setTimeout(r, 20));
    a.abort();
    await expect(pa).rejects.toBeInstanceOf(ClashStoppedError);
    b.abort();
    await expect(pb).rejects.toBeInstanceOf(ClashStoppedError);
    const at = reads();
    await new Promise((r) => setTimeout(r, 100));
    expect(reads()).toBeLessThanOrEqual(at + 6);

    const kept = setup(50);
    const c = new AbortController();
    const pc = kept.ask(c.signal);
    const pd = kept.ask();
    await new Promise((r) => setTimeout(r, 20));
    c.abort();
    await expect(pc).rejects.toBeInstanceOf(ClashStoppedError);
    expect((await pd).features.length).toBeGreaterThan(0);
  });

  it("refuses items round the world at once, before a check starts", async () => {
    const { ask, reads } = setup(1);
    const around: ClashItem = {
      ...line,
      coords: Array.from({ length: 20_000 }, (_, i) => (i % 2 ? [180, 89] : [-180, -89]) as [number, number]),
    };
    const t = performance.now();
    await expect(ask(undefined, [around, around, around])).rejects.toThrow(/too long to check/);
    expect(performance.now() - t).toBeLessThan(1000);
    expect(reads()).toBe(0);
    expect(tooManyPieces([line])).toBe(false);
  });

  it("reads at most MAX_TILES tiles of a long network and says so", async () => {
    const { ask, reads } = setup(1);
    const long: ClashItem = {
      ...line,
      coords: [
        [30, 33.5],
        [42, 33.5],
      ],
    };
    expect((await ask(undefined, [long])).truncated).toBe(true);
    expect(reads()).toBe(MAX_TILES);
  });

  it("reads no more tiles once the thread has ended early", async () => {
    const { ask, reads } = setup(1, () => "not JSON");
    const long: ClashItem = {
      ...line,
      coords: [
        [30, 33.5],
        [42, 33.5],
      ],
    };
    await expect(ask(undefined, [long])).rejects.toThrow(/JSON/);
    expect(reads()).toBeLessThan(MAX_TILES / 2);
  });

  // Node lets a --max-old-space-size of the whole process win over a thread's own limit (the API runs without one).
  const noHeapLimit = process.env.NODE_OPTIONS?.includes("max-old-space-size") ?? false;
  it.skipIf(noHeapLimit)("fails a check that needs more memory than its thread may use", async () => {
    const wide: ClashItem = {
      ...line,
      coords: [
        [-170, -60],
        [170, 60],
      ],
    };
    const t = startClashThread([wide, wide, wide], 5, 16);
    await expect(t.tiles().then(() => t.finish())).rejects.toBeInstanceOf(ClashTooLargeError);
  });

  it("works on one check of a person at a time and two in all", async () => {
    const runs = new ClashRuns();
    let now = 0;
    let most = 0;
    const seen: string[] = [];
    const work = (name: string) => async () => {
      seen.push(name);
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 10));
      now--;
      return { type: "FeatureCollection" as const, features: [], truncated: false };
    };
    const all = ["a1", "a2", "b1", "c1"].map((k) => runs.get(k, work(k), undefined, k[0]));
    await Promise.all(all);
    expect(most).toBe(2);
    // The second check of `a` waits for the first; `b` goes ahead of it.
    expect(seen.slice(0, 2)).toEqual(["a1", "b1"]);
    expect(new Set(seen).size).toBe(4);
  });

  it("fails a check whose thread was stopped", async () => {
    const t = startClashThread([line], 5);
    t.stop();
    await expect(t.finish()).rejects.toBeInstanceOf(ClashStoppedError);
  });

  it("keys checks by project, items and distance", () => {
    expect(clashKey("p", [line], 5)).toBe(clashKey("p", [line], 5));
    expect(clashKey("p", [line], 5)).not.toBe(clashKey("q", [line], 5));
    expect(clashKey("p", [line], 5)).not.toBe(clashKey("p", [line], 6));
  });

  it("forgets a project's answers, and answers older than the time kept", async () => {
    let now = 0;
    const runs = new ClashRuns(() => now);
    let worked = 0;
    const work = () => {
      worked++;
      return Promise.resolve({ type: "FeatureCollection" as const, features: [], truncated: false });
    };
    await runs.get("p:a", work);
    await runs.get("p:a", work);
    expect(worked).toBe(1);
    runs.forgetProject("p");
    await runs.get("p:a", work);
    expect(worked).toBe(2);
    now += 11 * 60_000;
    await runs.get("p:a", work);
    expect(worked).toBe(3);
  });
});
