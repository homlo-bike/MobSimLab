import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "../src/db/database";
import type { OverpassClient } from "../src/gateway/overpass.client";
import { AreaDetailService } from "../src/geodata/area-detail";
import type { GeodataReader } from "../src/geodata/geodata-reader";
import { PackedTiles } from "../src/street-network/packed-tiles";
import { StreetNetworkService } from "../src/street-network/street-network.service";

/**
 * What the server keeps between an agent's railway builds (SYR-B11): the street tiles, packed, and the project's
 * area, read once by the tiles asked for together.
 */

/** A tile's text that packs to about the same size whatever its number, and the bytes one takes packed. */
const text = (n: number) => createHash("sha512").update(String(n)).digest("base64").repeat(3);
const PACKED = gzipSync(text(1), { level: 1 }).length;
const unpacked = (t: string | Uint8Array) => (typeof t === "string" ? t : gunzipSync(t).toString("utf8"));

/** Purpose: ask for tiles until each is answered packed, so it is known to be kept. */
async function keepAll(p: PackedTiles, project: string, keys: number[]) {
  for (const k of keys)
    await vi.waitFor(async () =>
      expect(typeof (await p.through(project, String(k), async () => text(k)))).toBe("object"),
    );
}

describe("street tiles kept packed", () => {
  it("reads a tile once, then answers it packed, the same text", async () => {
    const p = new PackedTiles();
    const xml = `<osm>${"شارع بغداد ".repeat(200)}</osm>`;
    const read = vi.fn(async () => xml);
    expect(await p.through("a", "road/1/2", read)).toBe(xml);
    await vi.waitFor(async () => expect(await p.through("a", "road/1/2", read)).toBeInstanceOf(Uint8Array));
    const reads = read.mock.calls.length;
    const again = await p.through("a", "road/1/2", read);
    expect(unpacked(again)).toBe(xml);
    expect(again.length).toBeLessThan(xml.length / 5);
    expect(read).toHaveBeenCalledTimes(reads);
    // Another project's tile is its own.
    expect(await p.through("b", "road/1/2", async () => "other")).toBe("other");
  });

  it("holds only a small tile's own bytes, not the pool gzip took them from", async () => {
    const p = new PackedTiles();
    await keepAll(p, "a", [1]);
    const kept = (await p.through("a", "1", async () => text(1))) as Uint8Array;
    expect(kept.buffer.byteLength).toBe(kept.length);
  });

  it("keeps no tile that did not load", async () => {
    const p = new PackedTiles();
    await expect(p.through("a", "1", () => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
    expect(await p.through("a", "1", async () => "now")).toBe("now");
  });

  it("forgets a project's tiles, also one still being read when they changed", async () => {
    const p = new PackedTiles();
    await keepAll(p, "a", [1]);
    await keepAll(p, "b", [1]);
    let answer: (t: string) => void = () => undefined;
    const slow = p.through("a", "2", () => new Promise((r) => (answer = r)));
    p.forget("a");
    answer("old");
    expect(await slow).toBe("old");
    // Long enough for the old tile to have been packed, were it kept.
    await new Promise((r) => setTimeout(r, 50));
    expect(await p.through("a", "2", async () => "new")).toBe("new");
    expect(await p.through("a", "1", async () => "new")).toBe("new");
    expect(await p.through("b", "1", async () => "new")).toBeInstanceOf(Uint8Array);
  });

  it("makes room from the project used longest ago, never from the project's own tiles", async () => {
    const room = PACKED * 3.5;
    const p = new PackedTiles(room);
    const kept = async (project: string, k: number) =>
      typeof (await p.through(project, String(k), async () => text(k))) !== "string";
    await keepAll(p, "a", [1]);
    await keepAll(p, "b", [1]);
    // "a" was used last, so "b" goes when "c" needs room.
    expect(await kept("a", 1)).toBe(true);
    await keepAll(p, "c", [1, 2]);
    expect(await kept("a", 1)).toBe(true);
    await expect(kept("b", 1)).resolves.toBe(false);
    // One project with more tiles than there is room for keeps the first ones.
    const own = new PackedTiles(room);
    for (let k = 1; k <= 8; k++) await own.through("a", String(k), async () => text(k));
    await new Promise((r) => setTimeout(r, 50));
    const held: boolean[] = [];
    for (let k = 1; k <= 8; k++)
      held.push(typeof (await own.through("a", String(k), async () => text(k))) !== "string");
    expect(held.filter(Boolean)).toHaveLength(3);
  });
});

describe("the street network's tiles for a server build", () => {
  it("finds every tile of a large railway again, and reads them again after the import changed", async () => {
    let changed: (projectId: string) => void = () => undefined;
    const tileXml = vi.fn(async (_p: string, kind: string) => `<osm kind="${kind}"/>`);
    const imported = { onChange: (fn: typeof changed) => (changed = fn), tileXml };
    const s = new StreetNetworkService({} as OverpassClient, imported as unknown as GeodataReader);
    // More tiles than the service keeps for its other callers.
    const all = () =>
      Promise.all(Array.from({ length: 300 }, (_, i) => s.keptTile(9_800 + i, 6_500, "p", i % 2 === 1)));
    const first = await all();
    expect(first[0]).toBe('<osm kind="road"/>');
    expect(first[1]).toBe('<osm kind="roadMain"/>');
    expect(tileXml).toHaveBeenCalledTimes(300);
    await vi.waitFor(async () => expect((await all()).every((t) => typeof t !== "string")).toBe(true));
    tileXml.mockClear();
    expect((await all()).map(unpacked)).toEqual(first);
    expect(tileXml).not.toHaveBeenCalled();
    changed("p");
    expect(await all()).toEqual(first);
    expect(tileXml).toHaveBeenCalledTimes(300);
  });

  it("keeps no tile whose reading began before the import changed", async () => {
    let changed: (projectId: string) => void = () => undefined;
    let answer: (xml: string) => void = () => undefined;
    const tileXml = vi.fn(async () => "new");
    tileXml.mockImplementationOnce(() => new Promise<string>((r) => (answer = r)));
    const imported = { onChange: (fn: typeof changed) => (changed = fn), tileXml };
    const s = new StreetNetworkService({} as OverpassClient, imported as unknown as GeodataReader);
    // A map page reads the tile while the import is replaced.
    const slow = s.tile(9_800, 6_500, "p");
    await vi.waitFor(() => expect(tileXml).toHaveBeenCalledTimes(1));
    changed("p");
    answer("old");
    expect(await slow).toBe("old");
    expect(await s.keptTile(9_800, 6_500, "p")).toBe("new");
    expect(await s.tile(9_800, 6_500, "p")).toBe("new");
    expect(tileXml).toHaveBeenCalledTimes(2);
  });
});

describe("a project's area for its tiles", () => {
  it("is read once by the tiles asked for together, and again after a failure", async () => {
    const read = vi.fn(async (): Promise<unknown> => undefined);
    const q = { select: () => q, where: () => q, executeTakeFirst: read };
    const s = new AreaDetailService({ selectFrom: () => q } as unknown as Database);
    read.mockRejectedValueOnce(new Error("database gone"));
    await expect(s.isMain("p", 1, 1)).rejects.toThrow("database gone");
    const main = await Promise.all(Array.from({ length: 48 }, (_, i) => s.isMain("p", i, 1)));
    expect(main.every((m) => m === false)).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
