/**
 * A writer of SQLite database files, just enough for a GeoPackage: tables with rowids, the automatic
 * indexes of PRIMARY KEY and UNIQUE constraints (small ones, on one page), and values that overflow a page.
 * Written by hand because the app has no SQLite library; the file format is documented at
 * https://www.sqlite.org/fileformat2.html. Nothing is ever read back or changed: the file is made once.
 */

/** A value of a row: an integer (a plain number), a real, a text, bytes or NULL. */
export type SqlValue = null | number | string | Uint8Array | { real: number };

export interface SqlTable {
  name: string;
  /** The CREATE TABLE statement, as SQLite would keep it in its schema. */
  sql: string;
  /**
   * The rows in ascending rowid order. An INTEGER PRIMARY KEY column is the rowid: its value in `values`
   * is NULL, as SQLite stores it.
   */
  rows: { rowid: number; values: SqlValue[] }[];
  /**
   * The automatic indexes of the table's PRIMARY KEY (not the rowid) and UNIQUE constraints, in the order
   * the statement declares them: the positions in `values` of each one's columns.
   */
  uniques?: number[][];
}

export interface SqlFileOptions {
  /** `PRAGMA application_id` (a GeoPackage is 0x47504b47, "GPKG"). */
  applicationId?: number;
  /** `PRAGMA user_version`. */
  userVersion?: number;
}

const PAGE = 4096;
/** Most children of an interior table page (4 bytes of page number and up to 9 of key each). */
const FANOUT = 250;
const encoder = new TextEncoder();

/** Purpose: SQLite's variable-length integer (1 to 9 bytes, big-endian) of a 64-bit two's complement value. */
export function varint(value: number | bigint): number[] {
  let v = BigInt.asUintN(64, BigInt(value));
  if (v >> 56n) {
    const out = new Array<number>(9);
    out[8] = Number(v & 0xffn);
    v >>= 8n;
    for (let i = 7; i >= 0; i--) {
      out[i] = Number(v & 0x7fn) | 0x80;
      v >>= 7n;
    }
    return out;
  }
  const out = [Number(v & 0x7fn)];
  v >>= 7n;
  while (v) {
    out.unshift(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
  }
  return out;
}

/** The serial type and the bytes of one value in a record. */
function serial(v: SqlValue): [number, Uint8Array] {
  if (v === null) return [0, new Uint8Array(0)];
  if (typeof v === "string") {
    const b = encoder.encode(v);
    return [13 + 2 * b.length, b];
  }
  if (v instanceof Uint8Array) return [12 + 2 * v.length, v];
  if (typeof v === "object") {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, v.real);
    return [7, b];
  }
  if (!Number.isSafeInteger(v)) throw new Error(`not an integer: ${v}`);
  if (v === 0) return [8, new Uint8Array(0)];
  if (v === 1) return [9, new Uint8Array(0)];
  const sizes: [number, number][] = [
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 4],
    [5, 6],
    [6, 8],
  ];
  for (const [type, n] of sizes) {
    const lim = 2 ** (8 * n - 1);
    if (n < 8 && (v < -lim || v >= lim)) continue;
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, BigInt(v));
    return [type, b.slice(8 - n)];
  }
  throw new Error("unreachable");
}

/** Purpose: one row in SQLite's record format: the header of serial types, then the values. */
export function record(values: SqlValue[]): Uint8Array {
  const parts = values.map(serial);
  const types = parts.flatMap(([t]) => varint(t));
  // The header's own length counts itself: one byte up to 126 bytes of types, two beyond.
  const head = types.length + 1 < 128 ? types.length + 1 : types.length + 2;
  const sizeBytes = varint(head);
  const out = new Uint8Array(sizeBytes.length + types.length + parts.reduce((n, [, b]) => n + b.length, 0));
  out.set(sizeBytes, 0);
  out.set(types, sizeBytes.length);
  let p = sizeBytes.length + types.length;
  for (const [, b] of parts) {
    out.set(b, p);
    p += b.length;
  }
  return out;
}

/** SQLite's BINARY collation and type order, as far as indexes here need it: NULL, numbers, text by bytes. */
function compare(a: SqlValue[], b: SqlValue[]): number {
  for (let i = 0; i < a.length; i++) {
    const [x, y] = [a[i]!, b[i]!];
    const rank = (v: SqlValue) =>
      v === null ? 0 : typeof v === "number" || (typeof v === "object" && "real" in v) ? 1 : 2;
    if (rank(x) !== rank(y)) return rank(x) - rank(y);
    if (typeof x === "string" && typeof y === "string") {
      const [p, q] = [encoder.encode(x), encoder.encode(y)];
      for (let k = 0; k < Math.min(p.length, q.length); k++) if (p[k] !== q[k]) return p[k]! - q[k]!;
      if (p.length !== q.length) return p.length - q.length;
    } else if (typeof x === "number" && typeof y === "number" && x !== y) return x - y;
  }
  return 0;
}

class Pages {
  readonly pages: Uint8Array[] = [];

  /** A new empty page; output: its number (pages count from 1). */
  add(): number {
    this.pages.push(new Uint8Array(PAGE));
    return this.pages.length;
  }

  page(n: number): Uint8Array {
    return this.pages[n - 1]!;
  }

  /**
   * Purpose: the cell part of a payload: all of it when it fits on a page, else its start and the number of
   * the first of the overflow pages that hold the rest.
   * Inputs: the payload; the most a page of this kind keeps (`max`).
   */
  local(payload: Uint8Array, max: number): Uint8Array {
    if (payload.length <= max) return payload;
    const min = Math.floor(((PAGE - 12) * 32) / 255) - 23;
    const k = min + ((payload.length - min) % (PAGE - 4));
    const keep = k <= max ? k : min;
    const out = new Uint8Array(keep + 4);
    out.set(payload.subarray(0, keep));
    let at = keep;
    let link: DataView = new DataView(out.buffer, keep, 4);
    while (at < payload.length) {
      const n = this.add();
      link.setUint32(0, n);
      const page = this.page(n);
      page.set(payload.subarray(at, at + PAGE - 4), 4);
      link = new DataView(page.buffer, 0, 4);
      at += PAGE - 4;
    }
    return out;
  }

  /**
   * Purpose: write a b-tree page: its header, the cell pointers in order and the cells from the page's end.
   * Inputs: the page number; the page type (13 table leaf, 5 table interior, 10 index leaf); the cells; for
   * an interior page the right-most child.
   */
  write(n: number, type: number, cells: Uint8Array[], rightMost?: number): void {
    const page = this.page(n);
    const v = new DataView(page.buffer);
    const base = n === 1 ? 100 : 0;
    const head = type === 5 ? 12 : 8;
    let end = PAGE;
    cells.forEach((c, i) => {
      end -= c.length;
      page.set(c, end);
      v.setUint16(base + head + 2 * i, end);
    });
    if (end < base + head + 2 * cells.length) throw new Error("the cells do not fit their page");
    page[base] = type;
    v.setUint16(base + 3, cells.length);
    v.setUint16(base + 5, end === 65536 ? 0 : end);
    if (rightMost !== undefined) v.setUint32(base + 8, rightMost);
  }
}

/** Room for cells and their pointers on a page of the given header size. */
const room = (page1: boolean, head: number) => PAGE - head - (page1 ? 100 : 0);

/**
 * Purpose: the b-tree of a table. Output: its root page. With `root1` the root is page 1 (the schema table),
 * which must exist already.
 */
function tableTree(db: Pages, rows: { rowid: number; payload: Uint8Array }[], root1 = false): number {
  const cells = rows.map((r) => {
    const local = db.local(r.payload, PAGE - 35);
    return {
      rowid: r.rowid,
      bytes: Uint8Array.from([...varint(r.payload.length), ...varint(r.rowid), ...local]),
    };
  });
  const size = cells.reduce((n, c) => n + c.bytes.length + 2, 0);
  if (root1 && size <= room(true, 8)) {
    db.write(
      1,
      13,
      cells.map((c) => c.bytes),
    );
    return 1;
  }
  // Leaves, filled in rowid order.
  let level: { page: number; max: number }[] = [];
  let batch: typeof cells = [];
  let used = 0;
  const flush = () => {
    const page = db.add();
    db.write(
      page,
      13,
      batch.map((c) => c.bytes),
    );
    level.push({ page, max: batch.length ? batch[batch.length - 1]!.rowid : 0 });
    batch = [];
    used = 0;
  };
  for (const c of cells) {
    if (used + c.bytes.length + 2 > room(false, 8)) flush();
    batch.push(c);
    used += c.bytes.length + 2;
  }
  if (batch.length || !level.length) flush();
  // Interior pages above them, until one page holds the rest.
  while (level.length > 1 || root1) {
    const next: typeof level = [];
    const top = level.length <= FANOUT;
    for (let i = 0; i < level.length; i += FANOUT) {
      const kids = level.slice(i, i + FANOUT);
      const page = top && root1 ? 1 : db.add();
      const last = kids[kids.length - 1]!;
      db.write(
        page,
        5,
        kids.slice(0, -1).map((k) => {
          const b = new Uint8Array(4);
          new DataView(b.buffer).setUint32(0, k.page);
          return Uint8Array.from([...b, ...varint(k.max)]);
        }),
        last.page,
      );
      next.push({ page, max: last.max });
    }
    level = next;
    if (top) break;
  }
  return level[0]!.page;
}

/** Purpose: the b-tree of an automatic index, on one page. Output: its root page. */
function indexTree(db: Pages, table: SqlTable, columns: number[]): number {
  const keys = table.rows
    .map((r) => [...columns.map((c) => r.values[c] ?? null), r.rowid] as SqlValue[])
    .sort(compare);
  const cells = keys.map((k) => {
    const payload = record(k);
    const max = Math.floor(((PAGE - 12) * 64) / 255) - 23;
    if (payload.length > max) throw new Error(`a key of ${table.name} is too long for its index`);
    return Uint8Array.from([...varint(payload.length), ...payload]);
  });
  if (cells.reduce((n, c) => n + c.length + 2, 0) > room(false, 8))
    throw new Error(`the index of ${table.name} does not fit one page`);
  const page = db.add();
  db.write(page, 10, cells);
  return page;
}

/**
 * Purpose: a SQLite database file with the given tables.
 * Inputs: the tables with their rows; the application id and user version of the file header.
 * Output: the file's bytes. Pages are 4096 bytes, texts UTF-8.
 */
export function sqliteFile(tables: SqlTable[], options: SqlFileOptions = {}): Uint8Array {
  const db = new Pages();
  db.add(); // page 1: the file header and the root of the schema table
  const schema: SqlValue[][] = [];
  for (const t of tables) {
    const root = tableTree(
      db,
      t.rows.map((r) => ({ rowid: r.rowid, payload: record(r.values) })),
    );
    schema.push(["table", t.name, t.name, root, t.sql]);
    (t.uniques ?? []).forEach((columns, i) => {
      schema.push(["index", `sqlite_autoindex_${t.name}_${i + 1}`, t.name, indexTree(db, t, columns), null]);
    });
  }
  tableTree(
    db,
    schema.map((values, i) => ({ rowid: i + 1, payload: record(values) })),
    true,
  );
  const out = new Uint8Array(db.pages.length * PAGE);
  db.pages.forEach((p, i) => out.set(p, i * PAGE));
  out.set(encoder.encode("SQLite format 3\0"), 0);
  const v = new DataView(out.buffer);
  v.setUint16(16, PAGE);
  out.set([1, 1, 0, 64, 32, 32], 18); // rollback journal, no reserved bytes, the fixed payload fractions
  v.setUint32(24, 1); // file change counter
  v.setUint32(28, db.pages.length);
  v.setUint32(40, 1); // schema cookie
  v.setUint32(44, 4); // schema format
  v.setUint32(56, 1); // UTF-8
  v.setUint32(60, options.userVersion ?? 0);
  v.setUint32(68, options.applicationId ?? 0);
  v.setUint32(92, 1); // version-valid-for: the change counter
  v.setUint32(96, 3_045_000); // written as by SQLite 3.45
  return out;
}
