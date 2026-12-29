import { describe, expect, it } from "vitest";
import { FREED_GRACE_MS, type HeldTile, tileChange, tilesChange } from "../src/geodata/area-tiles";
import type { AreaTile } from "../src/projects/area-polygons";

const NOW = new Date("2026-12-29T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const held = (x: number, detail: "full" | "main", freedAt: Date | null = null): HeldTile => ({
  x,
  y: 1,
  detail,
  freedAt,
});
const want = (x: number, detail: "full" | "main"): AreaTile => ({ x, y: 1, detail });
const xs = (ts: readonly AreaTile[]) => ts.map((t) => `${t.x}:${t.detail}`);

/** Map data that follows the project area tile by tile: what an area change adds, frees, keeps and removes. */
describe("the tiles an area change touches", () => {
  it("fetches only the tiles the area adds", () => {
    const c = tileChange(
      [held(1, "full"), held(2, "main")],
      [want(1, "full"), want(2, "main"), want(3, "main")],
      NOW,
    );
    expect(xs(c.fetch)).toEqual(["3:main"]);
    expect([c.free, c.keep, c.drop, c.demote].every((l) => !l.length)).toBe(true);
    expect(c.nextDropAt).toBeNull();
  });

  it("changes nothing when the area keeps the same tiles", () => {
    const c = tileChange([held(1, "full"), held(2, "main")], [want(2, "main"), want(1, "full")], NOW);
    expect(tilesChange(c)).toBe(false);
  });

  it("frees the tiles the area no longer needs, keeping their data for the grace", () => {
    const c = tileChange([held(1, "full"), held(2, "main")], [want(1, "full")], NOW);
    expect(xs(c.free)).toEqual(["2:main"]);
    expect(c.drop).toEqual([]);
    expect(c.nextDropAt).toEqual(new Date(NOW.getTime() + FREED_GRACE_MS));
  });

  it("keeps a freed tile the area needs again within its grace, fetching nothing (undo)", () => {
    const c = tileChange(
      [held(1, "full"), held(2, "main", ago(60_000))],
      [want(1, "full"), want(2, "main")],
      NOW,
    );
    expect(xs(c.keep)).toEqual(["2:main"]);
    expect(c.fetch).toEqual([]);
    expect(c.nextDropAt).toBeNull();
  });

  it("drops a freed tile once its grace is over, and says when the next one ends", () => {
    const c = tileChange(
      [held(1, "full"), held(2, "main", ago(FREED_GRACE_MS)), held(3, "main", ago(FREED_GRACE_MS - 5_000))],
      [want(1, "full")],
      NOW,
    );
    expect(xs(c.drop)).toEqual(["2:main"]);
    expect(c.free).toEqual([]);
    expect(c.nextDropAt).toEqual(new Date(NOW.getTime() + 5_000));
  });

  it("fetches a tile again when the area needs it at full detail where it held main roads only", () => {
    const c = tileChange([held(1, "main")], [want(1, "full")], NOW);
    expect(xs(c.fetch)).toEqual(["1:full"]);
  });

  it("keeps a tile's full data for the grace when the area needs it at main detail only, then demotes it", () => {
    const first = tileChange([held(1, "full")], [want(1, "main")], NOW);
    expect(xs(first.free)).toEqual(["1:full"]);
    expect(first.fetch).toEqual([]);
    const during = tileChange([held(1, "full", ago(1_000))], [want(1, "main")], NOW);
    expect(tilesChange(during)).toBe(false);
    const after = tileChange([held(1, "full", ago(FREED_GRACE_MS))], [want(1, "main")], NOW);
    expect(xs(after.demote)).toEqual(["1:main"]);
    // Needed at full detail again within the grace: kept as it is.
    const back = tileChange([held(1, "full", ago(1_000))], [want(1, "full")], NOW);
    expect(xs(back.keep)).toEqual(["1:full"]);
  });
});
