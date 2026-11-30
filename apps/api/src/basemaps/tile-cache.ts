import type { Tile } from "./esri.client";

/** Longest a tile is kept, however long its service allows, s. */
export const TILE_CACHE_MAX_AGE_S = 3_600;
/** Most memory the kept tiles take together, bytes. */
export const TILE_CACHE_BYTES = 64 * 1024 * 1024;

/**
 * Map layer tiles kept in memory for a short time (code review P5), so several people looking at the same area
 * cost the tile service one request per tile, not one per person. A tile is kept only as long as its service
 * allows browsers to keep it (`Cache-Control: max-age`), at most an hour, and never when the service forbids
 * it. Nothing is written to disk, saved with a project or exported; a restart empties it.
 */
export class TileCache {
  private readonly m = new Map<string, { tile: Tile; until: number }>();
  private bytes = 0;

  constructor(
    private readonly maxBytes = TILE_CACHE_BYTES,
    private readonly now: () => number = Date.now,
  ) {}

  /** Purpose: a kept tile that may still be used, with the time it has left as its `maxAgeS`. */
  get(key: string): Tile | undefined {
    const hit = this.m.get(key);
    if (!hit) return undefined;
    const left = Math.floor((hit.until - this.now()) / 1000);
    if (left <= 0) {
      this.drop(key);
      return undefined;
    }
    // Read last, dropped last.
    this.m.delete(key);
    this.m.set(key, hit);
    return { ...hit.tile, maxAgeS: left };
  }

  /** Purpose: keep a tile for as long as its service allows. Tiles that may not be kept are left out. */
  set(key: string, tile: Tile): void {
    this.drop(key);
    const age = Math.min(tile.maxAgeS, TILE_CACHE_MAX_AGE_S);
    if (age <= 0 || tile.body.byteLength > this.maxBytes / 8) return;
    this.m.set(key, { tile, until: this.now() + age * 1000 });
    this.bytes += tile.body.byteLength;
    while (this.bytes > this.maxBytes) this.drop(this.m.keys().next().value as string);
  }

  /** Purpose: forget every tile (a service was changed, hidden or removed). */
  clear(): void {
    this.m.clear();
    this.bytes = 0;
  }

  private drop(key: string): void {
    const old = this.m.get(key);
    if (!old) return;
    this.m.delete(key);
    this.bytes -= old.tile.body.byteLength;
  }
}
