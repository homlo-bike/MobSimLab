import { crc32, deflateSync } from "node:zlib";

/** Purpose: a Terrarium PNG of 256 × 256 pixels whose height is `h(x, y)` metres (whole metres), with filter `f`. */
export function terrarium(h: (x: number, y: number) => number, f = 0): ArrayBuffer {
  const rows: number[] = [];
  for (let y = 0; y < 256; y++) {
    rows.push(f);
    const line: number[] = [];
    for (let x = 0; x < 256; x++) {
      const v = h(x, y) + 32768;
      line.push(Math.floor(v / 256), v % 256, 0);
    }
    // Filter 1 (sub): each byte minus the byte one pixel to the left.
    rows.push(...line.map((b, i) => (f === 1 ? (b - (i >= 3 ? line[i - 3]! : 0)) & 0xff : b)));
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(256, 0);
  ihdr.writeUInt32BE(256, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.from(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return new Uint8Array(png).buffer;
}
