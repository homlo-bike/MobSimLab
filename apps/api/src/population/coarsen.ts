import { giveWay } from "../give-way";
import { AreaIndex, type AreaPolygon } from "../projects/area-polygons";

/** The population grid of "Main roads and railways only" polygons: 30 arc-seconds, about 1 km. */
export const MAIN_CELL_DEG = 1 / 120;

/** Grid cells as parallel arrays: west, south, east, north (degrees) and people. */
export interface Cells {
  w: number[];
  s: number[];
  e: number[];
  n: number[];
  p: number[];
}

/**
 * Purpose: keep the population of Full polygons at the grid's own resolution and sum the cells that lie only in
 * "Main roads and railways only" polygons into 30 arc-second cells, about 1 km (large-area projects, step 3).
 * Inputs: the cells (each already inside some polygon), the area's polygons. Output: the cells to store; the
 * total of people is unchanged. Without main polygons the cells come back as they are. Lets requests through every
 * few thousand cells, as it runs on the API's one thread.
 */
export async function coarsenMain(cells: Cells, polygons: readonly AreaPolygon[]): Promise<Cells> {
  if (!polygons.some((q) => q.detail === "main")) return cells;
  const kept = new CellCollector(polygons, Infinity, () => new Error("unreachable"));
  const pause = giveWay();
  for (let k = 0; k < cells.p.length; k++) {
    if (k % 4096 === 0) await pause();
    kept.add(cells.w[k]!, cells.s[k]!, cells.e[k]!, cells.n[k]!, cells.p[k]!);
  }
  return kept.cells();
}

/**
 * The cells of a population import as they are read, kept as `coarsenMain` keeps them: cells in Full polygons at
 * the grid's resolution, the others summed into 30 arc-second cells at once. The limit on cells counts what is
 * stored, so an area of long "Main roads and railways only" corridors is not refused for the 100 m cells it never
 * keeps (Syria, 23 Dec 2026: 48 polygons refused as "more than 2,000,000 cells with people").
 */
export class CellCollector {
  private readonly full: AreaIndex | null;
  private readonly out: Cells = { w: [], s: [], e: [], n: [], p: [] };
  private readonly blocks = new Map<string, { i: number; j: number; p: number }>();

  /**
   * Inputs: the area's polygons, the most cells that may be stored, and the error thrown once there would be
   * more.
   */
  constructor(
    polygons: readonly AreaPolygon[],
    private readonly max: number,
    private readonly tooMany: () => Error,
  ) {
    const main = polygons.some((q) => q.detail === "main");
    this.full = main ? new AreaIndex(polygons.filter((q) => q.detail !== "main")) : null;
  }

  /** Purpose: the number of cells stored so far. */
  get size(): number {
    return this.out.p.length + this.blocks.size;
  }

  /**
   * Purpose: keep one cell that lies in the area. Throws `tooMany` when the cells stored would be more than the
   * limit.
   */
  add(w: number, s: number, e: number, n: number, people: number): void {
    const cx = (w + e) / 2;
    const cy = (s + n) / 2;
    if (!this.full || this.full.contains(cx, cy)) {
      if (this.size >= this.max) throw this.tooMany();
      this.out.w.push(w);
      this.out.s.push(s);
      this.out.e.push(e);
      this.out.n.push(n);
      this.out.p.push(people);
      return;
    }
    const i = Math.floor(cx / MAIN_CELL_DEG);
    const j = Math.floor(cy / MAIN_CELL_DEG);
    const key = `${i}/${j}`;
    const b = this.blocks.get(key);
    if (b) b.p += people;
    else {
      if (this.size >= this.max) throw this.tooMany();
      this.blocks.set(key, { i, j, p: people });
    }
  }

  /** Purpose: the cells to store: the Full ones as read, then the summed 30 arc-second cells. */
  cells(): Cells {
    const out: Cells = {
      w: [...this.out.w],
      s: [...this.out.s],
      e: [...this.out.e],
      n: [...this.out.n],
      p: [...this.out.p],
    };
    for (const b of this.blocks.values()) {
      out.w.push(b.i * MAIN_CELL_DEG);
      out.s.push(b.j * MAIN_CELL_DEG);
      out.e.push((b.i + 1) * MAIN_CELL_DEG);
      out.n.push((b.j + 1) * MAIN_CELL_DEG);
      out.p.push(b.p);
    }
    return out;
  }
}
