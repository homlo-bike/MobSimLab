/**
 * A writer of Apache Parquet files, just enough for tables of numbers and texts: one row group, one plain,
 * uncompressed data page per column, with nulls. A geometry column of points (WKB) with the `geo` file
 * metadata makes the file a GeoParquet 1.1 file. Written by hand because the app has no Parquet library;
 * the format is documented at https://parquet.apache.org/docs/file-format/ and
 * https://geoparquet.org/releases/v1.1.0/.
 */

export type LonLat = [number, number];

/** A column: whole numbers (64-bit), numbers (64-bit floating point), texts, or points (WKB, GeoParquet). */
export type Column =
  | { name: string; type: "int"; values: (number | null)[] }
  | { name: string; type: "double"; values: (number | null)[] }
  | { name: string; type: "text"; values: (string | null)[] }
  | { name: string; type: "point"; values: (LonLat | null)[] };

const encoder = new TextEncoder();

/** A growing run of bytes. */
class Bytes {
  private buf = new Uint8Array(1024);
  length = 0;

  private need(n: number): DataView {
    if (this.length + n > this.buf.length) {
      const next = new Uint8Array(Math.max(this.buf.length * 2, this.length + n));
      next.set(this.buf.subarray(0, this.length));
      this.buf = next;
    }
    return new DataView(this.buf.buffer);
  }

  byte(b: number): this {
    this.need(1);
    this.buf[this.length++] = b;
    return this;
  }

  bytes(b: Uint8Array): this {
    this.need(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
    return this;
  }

  u32(x: number): this {
    this.need(4).setUint32(this.length, x, true);
    this.length += 4;
    return this;
  }

  i64(x: number): this {
    this.need(8).setBigInt64(this.length, BigInt(Math.round(x)), true);
    this.length += 8;
    return this;
  }

  f64(x: number): this {
    this.need(8).setFloat64(this.length, x, true);
    this.length += 8;
    return this;
  }

  /** An unsigned LEB128 number. */
  varint(x: number): this {
    let v = BigInt(x);
    while (v >= 0x80n) {
      this.byte(Number(v & 0x7fn) | 0x80);
      v >>= 7n;
    }
    return this.byte(Number(v));
  }

  done(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

/** Thrift's compact protocol, as far as Parquet's metadata needs it. */
class Thrift {
  readonly out = new Bytes();
  private last = [0];

  private field(id: number, type: number): void {
    const delta = id - this.last[this.last.length - 1]!;
    if (delta > 0 && delta <= 15) this.out.byte((delta << 4) | type);
    else this.out.byte(type).varint(id << 1);
    this.last[this.last.length - 1] = id;
  }

  private zigzag(x: number): void {
    const v = BigInt(Math.round(x));
    this.out.varint(Number(BigInt.asUintN(64, (v << 1n) ^ (v >> 63n))));
  }

  i32(id: number, x: number): this {
    this.field(id, 5);
    this.zigzag(x);
    return this;
  }

  i64(id: number, x: number): this {
    this.field(id, 6);
    this.zigzag(x);
    return this;
  }

  text(id: number, s: string): this {
    this.field(id, 8);
    const b = encoder.encode(s);
    this.out.varint(b.length).bytes(b);
    return this;
  }

  /** A list of structs, each written by `item`. */
  structs<T>(id: number, items: T[], item: (t: Thrift, x: T) => void): this {
    this.field(id, 9);
    this.listHead(items.length, 12);
    for (const x of items) {
      this.last.push(0);
      item(this, x);
      this.out.byte(0);
      this.last.pop();
    }
    return this;
  }

  i32s(id: number, xs: number[]): this {
    this.field(id, 9);
    this.listHead(xs.length, 5);
    for (const x of xs) this.zigzag(x);
    return this;
  }

  texts(id: number, xs: string[]): this {
    this.field(id, 9);
    this.listHead(xs.length, 8);
    for (const s of xs) {
      const b = encoder.encode(s);
      this.out.varint(b.length).bytes(b);
    }
    return this;
  }

  struct(id: number, body: (t: Thrift) => void): this {
    this.field(id, 12);
    this.last.push(0);
    body(this);
    this.out.byte(0);
    this.last.pop();
    return this;
  }

  private listHead(n: number, type: number): void {
    if (n < 15) this.out.byte((n << 4) | type);
    else this.out.byte(0xf0 | type).varint(n);
  }

  /** Ends the outermost struct. */
  done(): Uint8Array {
    return this.out.byte(0).done();
  }
}

const PHYSICAL = { int: 2, double: 5, text: 6, point: 6 } as const; // INT64, DOUBLE, BYTE_ARRAY

/** A point as little-endian WKB. */
function wkbPoint([lon, lat]: LonLat): Uint8Array {
  const b = new Uint8Array(21);
  const v = new DataView(b.buffer);
  b[0] = 1;
  v.setUint32(1, 1, true);
  v.setFloat64(5, lon, true);
  v.setFloat64(13, lat, true);
  return b;
}

/** The page of one column: which values are there (when any is null), then the values, plainly. */
function page(c: Column): { body: Uint8Array; nulls: boolean } {
  const nulls = c.values.some((x) => x === null);
  const out = new Bytes();
  if (nulls) {
    // Definition levels (0 null, 1 there) as runs of equal values, after their length in bytes.
    const runs = new Bytes();
    let i = 0;
    while (i < c.values.length) {
      const there = c.values[i] !== null;
      let n = 1;
      while (i + n < c.values.length && (c.values[i + n] !== null) === there) n++;
      runs.varint(n * 2).byte(there ? 1 : 0);
      i += n;
    }
    out.u32(runs.length).bytes(runs.done());
  }
  for (const x of c.values) {
    if (x === null) continue;
    if (c.type === "int") out.i64(x as number);
    else if (c.type === "double") out.f64(x as number);
    else {
      const b = c.type === "text" ? encoder.encode(x as string) : wkbPoint(x as LonLat);
      out.u32(b.length).bytes(b);
    }
  }
  return { body: out.done(), nulls };
}

/**
 * Purpose: a table as a Parquet file. A `point` column is written as WKB and described in the `geo` metadata
 * (GeoParquet 1.1, longitude and latitude in WGS 84), with the first one as the primary geometry.
 * Inputs: the columns, all of the same length; who wrote the file.
 * Output: the file's bytes.
 */
export function parquetFile(columns: Column[], createdBy = "MobSimLab"): Uint8Array {
  const rows = columns[0]?.values.length ?? 0;
  if (columns.some((c) => c.values.length !== rows)) throw new Error("columns of different lengths");
  const file = new Bytes().bytes(encoder.encode("PAR1"));
  const chunks = columns.map((c) => {
    const { body, nulls } = page(c);
    const header = new Thrift()
      .i32(1, 0) // a data page
      .i32(2, body.length)
      .i32(3, body.length)
      .struct(5, (t) => t.i32(1, rows).i32(2, 0).i32(3, 3).i32(4, 3)) // plain values, RLE levels
      .done();
    const offset = file.length;
    file.bytes(header).bytes(body);
    return { c, nulls, offset, size: header.length + body.length };
  });
  const points = columns.filter((c) => c.type === "point");
  const geo = points.length
    ? JSON.stringify({
        version: "1.1.0",
        primary_column: points[0]!.name,
        columns: Object.fromEntries(
          points.map((c) => {
            const at = c.values.filter((p): p is LonLat => p !== null);
            const box = at.length
              ? [
                  at.reduce((m, p) => Math.min(m, p[0]), Infinity),
                  at.reduce((m, p) => Math.min(m, p[1]), Infinity),
                  at.reduce((m, p) => Math.max(m, p[0]), -Infinity),
                  at.reduce((m, p) => Math.max(m, p[1]), -Infinity),
                ]
              : undefined;
            return [c.name, { encoding: "WKB", geometry_types: ["Point"], ...(box && { bbox: box }) }];
          }),
        ),
      })
    : null;
  const meta = new Thrift()
    .i32(1, 2) // format version
    .structs(2, [null, ...chunks], (t, x) => {
      if (!x) {
        t.text(4, "schema").i32(5, columns.length);
        return;
      }
      t.i32(1, PHYSICAL[x.c.type])
        .i32(3, x.nulls ? 1 : 0)
        .text(4, x.c.name);
      if (x.c.type === "text") t.i32(6, 0); // UTF-8
    })
    .i64(3, rows)
    .structs(4, [chunks], (t, cs) => {
      t.structs(1, cs, (u, x) => {
        u.i64(2, x.offset).struct(3, (m) =>
          m
            .i32(1, PHYSICAL[x.c.type])
            .i32s(2, [0, 3])
            .texts(3, [x.c.name])
            .i32(4, 0) // not compressed
            .i64(5, rows)
            .i64(6, x.size)
            .i64(7, x.size)
            .i64(9, x.offset),
        );
      })
        .i64(
          2,
          cs.reduce((n, x) => n + x.size, 0),
        )
        .i64(3, rows);
    });
  if (geo) meta.structs(5, [geo], (t, value) => t.text(1, "geo").text(2, value));
  const footer = meta.text(6, createdBy).done();
  return file.bytes(footer).u32(footer.length).bytes(encoder.encode("PAR1")).done();
}
