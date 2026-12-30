/**
 * Street tiles kept in memory between the server's railway builds. Each build of a railway asks for every street
 * tile under it, 2,600 for the Syria railway, while `StreetNetworkService` keeps the last 256 it read for every
 * tool: none was ever found again, so each agent's change read and unpacked all of them from the database on the
 * API's thread (Syria, 30 Dec 2026: 163 s of reads in 22 minutes; SYR-B11). They are kept gzipped, about a tenth
 * of their text, and the build's own thread unpacks them.
 */
import { promisify } from "node:util";
import { gzip } from "node:zlib";

const pack = promisify(gzip);

/** Most bytes of packed tiles kept, over every project. */
export const MAX_PACKED_BYTES = 128 * 1024 * 1024;

/** One project's packed tiles. */
interface Kept {
  tiles: Map<string, Uint8Array>;
  bytes: number;
}

export class PackedTiles {
  /** Projects by ID, least recently used first. */
  private readonly projects = new Map<string, Kept>();
  /** How many times each project was forgotten: a tile read before that is not kept after it. */
  private readonly forgotten = new Map<string, number>();
  private bytes = 0;

  constructor(private readonly maxBytes = MAX_PACKED_BYTES) {}

  /**
   * Purpose: a tile, packed when it is kept, else as `read` gives it (then kept for the next build).
   * Inputs: the project, the tile's key and how to read it. Output: the gzipped UTF-8 text, or the text.
   * Throws what `read` throws. Side effects: packs and keeps a tile read, after it was answered.
   */
  async through(projectId: string, key: string, read: () => Promise<string>): Promise<string | Uint8Array> {
    const own = this.projects.get(projectId);
    const hit = own?.tiles.get(key);
    if (own && hit) {
      this.projects.delete(projectId);
      this.projects.set(projectId, own);
      return hit;
    }
    const turn = this.forgotten.get(projectId) ?? 0;
    const text = await read();
    void pack(text, { level: 1 }).then(
      (packed) => {
        // A copy of its own size: gzip gives a small tile as a part of Node's shared 8 KB pool, which it would
        // hold whole, past what is counted here, and which would be copied whole to the build's thread.
        if ((this.forgotten.get(projectId) ?? 0) === turn) this.keep(projectId, key, new Uint8Array(packed));
      },
      // Not kept: read again next time.
      () => undefined,
    );
    return text;
  }

  /** Purpose: forget a project's tiles, when its imported data changes. */
  forget(projectId: string): void {
    this.forgotten.set(projectId, (this.forgotten.get(projectId) ?? 0) + 1);
    this.drop(projectId);
  }

  private drop(projectId: string): void {
    this.bytes -= this.projects.get(projectId)?.bytes ?? 0;
    this.projects.delete(projectId);
  }

  /**
   * Purpose: keep a packed tile, making room from the projects used longest ago. A project's own tiles are never
   * pushed out for more of its own: each build would then push out the tiles the next one asks for first.
   */
  private keep(projectId: string, key: string, packed: Uint8Array): void {
    for (const other of this.projects.keys()) {
      if (this.bytes + packed.length <= this.maxBytes) break;
      if (other !== projectId) this.drop(other);
    }
    let own = this.projects.get(projectId);
    if (own?.tiles.has(key) || this.bytes + packed.length > this.maxBytes) return;
    if (!own) this.projects.set(projectId, (own = { tiles: new Map(), bytes: 0 }));
    own.tiles.set(key, packed);
    own.bytes += packed.length;
    this.bytes += packed.length;
  }
}
