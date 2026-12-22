import { describe, expect, it, vi } from "vitest";
import { MAX_MAP_REQUESTS } from "../src/geodata/mapRequests";
import { fetchTileWithRetry } from "../src/geodata/tileFetch";

// The railway engine's WebAssembly is not needed to fetch its tiles.
vi.mock("../src/wasm/rail-design/rail_design_wasm.js", () => ({ default: async () => undefined }));

const answer = (status: number) => new Response("<osm/>", { status });

describe("fetching a tile from a busy OpenStreetMap", () => {
  it("tries again after a 502 and gets the tile", async () => {
    const f = vi.fn().mockResolvedValueOnce(answer(502)).mockResolvedValueOnce(answer(200));
    const wait = vi.fn(async () => {});
    const res = await fetchTileWithRetry("/t", {}, f as unknown as typeof fetch, wait);
    expect(res.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(1000);
  });

  it("gives up after a few tries, and does not retry a bad request", async () => {
    const busy = vi.fn(async () => answer(504));
    expect((await fetchTileWithRetry("/t", {}, busy as unknown as typeof fetch, async () => {})).status).toBe(
      504,
    );
    expect(busy).toHaveBeenCalledTimes(4);
    const bad = vi.fn(async () => answer(400));
    expect((await fetchTileWithRetry("/t", {}, bad as unknown as typeof fetch, async () => {})).status).toBe(
      400,
    );
    expect(bad).toHaveBeenCalledTimes(1);
  });

  it("waits longer when the API says the person has too many map requests waiting (B109)", async () => {
    const f = vi.fn();
    for (let i = 0; i < 5; i++) f.mockResolvedValueOnce(answer(429));
    f.mockResolvedValueOnce(answer(200));
    const waits: number[] = [];
    const res = await fetchTileWithRetry("/t", {}, f as unknown as typeof fetch, async (ms) => {
      waits.push(ms);
    });
    expect(res.status).toBe(200);
    // Well over a minute of waiting in all, where three short tries gave up after 12 s.
    expect(waits.reduce((a, b) => a + b, 0)).toBeGreaterThan(60_000);
    const refused = vi.fn(async () => answer(429));
    expect(
      (await fetchTileWithRetry("/t", {}, refused as unknown as typeof fetch, async () => {})).status,
    ).toBe(429);
  });

  it("does not try again when the server cannot reach OpenStreetMap at all (503)", async () => {
    const down = vi.fn(async () => answer(503));
    expect((await fetchTileWithRetry("/t", {}, down as unknown as typeof fetch, async () => {})).status).toBe(
      503,
    );
    expect(down).toHaveBeenCalledTimes(1);
  });

  it("asks for only a few tiles at once, however many the page wants (B109)", async () => {
    let now = 0;
    let most = 0;
    const slow = vi.fn(async () => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      return answer(200);
    });
    const all = await Promise.all(
      Array.from({ length: 30 }, (_, i) => fetchTileWithRetry(`/t${i}`, {}, slow as unknown as typeof fetch)),
    );
    expect(all.every((r) => r.status === 200)).toBe(true);
    expect(slow).toHaveBeenCalledTimes(30);
    expect(most).toBe(MAX_MAP_REQUESTS);
  });
});

describe("railway tiles", () => {
  it("take their turn with the other map data and are tried again when busy (Syria, 22 Dec)", async () => {
    const { fetchRailTile } = await import("../src/features/railways/engine");
    let under = 0;
    let most = 0;
    const tries = new Map<string, number>();
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        under++;
        most = Math.max(most, under);
        await Promise.resolve();
        under--;
        const n = (tries.get(url) ?? 0) + 1;
        tries.set(url, n);
        // Each tile is refused once (the person has many requests waiting), then answered.
        return answer(n === 1 ? 429 : 200);
      }),
    );
    try {
      const all = Promise.all(Array.from({ length: 20 }, (_, i) => fetchRailTile(i, 0)));
      await vi.runAllTimersAsync();
      expect(await all).toEqual(Array.from({ length: 20 }, () => "<osm/>"));
      expect(most).toBeLessThanOrEqual(MAX_MAP_REQUESTS);
      expect([...tries.values()].every((n) => n === 2)).toBe(true);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
