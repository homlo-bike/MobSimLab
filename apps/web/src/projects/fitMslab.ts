/**
 * A `.mslab` file larger than the MobSimLab that opens it accepts still opens: the browser leaves out the largest
 * kinds of data that can be downloaded again (the map extract, elevation, population, tiles fetched live, the
 * static viewer's map data), largest first, until the file fits, and the project offers them for download after
 * opening (decision of 25 Nov 2026). The entries kept are copied as they are, packed; only the manifest is written
 * again, without the files left out, so every checksum the reader checks still holds.
 */
import { crc32 } from "../features/gtfs/zip";
import type { SavedDataId } from "../workspace/savedFiles";

/** How large a file the server opens (GET /api/projects/import/limits). */
export interface MslabLimits {
  maxBytes: number;
  maxUnpackedBytes: number;
}

/** The kinds that may be left out, with the entries that hold them. */
const DROPPABLE: { id: SavedDataId; test: RegExp }[] = [
  { id: "viewerMap", test: /^map\// },
  { id: "osm", test: /^fetched\/osm(\.json|-\d+\.osm\.pbf)$/ },
  { id: "elevation", test: /^fetched\/elevation(\.json|-\d+\.bin)$/ },
  { id: "population", test: /^fetched\/population(\.json|-\d+-\d+\.ndjson)$/ },
  { id: "liveTiles", test: /^fetched\/live-[a-z]+-\d+\.json$/ },
];

/** A file entry of the ZIP's central directory. */
interface Entry {
  name: string;
  /** The central directory record as it is. */
  record: Uint8Array<ArrayBuffer>;
  local: number;
  compressed: number;
  size: number;
  method: number;
}

/** A file that cannot be made to fit; the message is for the person. */
export class MslabTooLarge extends Error {}

const MANIFEST = "manifest.json";

/** Purpose: the bytes of part of a file. */
async function bytes(file: Blob, start: number, end: number): Promise<Uint8Array> {
  const part = file.slice(start, end);
  return new Uint8Array(
    typeof part.arrayBuffer === "function"
      ? await part.arrayBuffer()
      : await new Response(part).arrayBuffer(),
  );
}

/** Purpose: unpack a deflated entry. */
async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const source = new ReadableStream<BufferSource>({
    start(c) {
      c.enqueue(data as Uint8Array<ArrayBuffer>);
      c.close();
    },
  });
  return new Uint8Array(
    await new Response(source.pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer(),
  );
}

/** Purpose: the file entries of a ZIP's central directory; null when it is not a ZIP this can read. */
async function directory(file: Blob): Promise<Entry[] | null> {
  if (file.size < 22) return null;
  const tailStart = Math.max(0, file.size - 22 - 0xffff);
  const tail = await bytes(file, tailStart, file.size);
  const tv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--)
    if (tv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) return null;
  const count = tv.getUint16(eocd + 10, true);
  const cdSize = tv.getUint32(eocd + 12, true);
  const cdOffset = tv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset + cdSize > file.size) return null;
  const cd = await bytes(file, cdOffset, cdOffset + cdSize);
  const v = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const out: Entry[] = [];
  const names = new TextDecoder();
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.length || v.getUint32(p, true) !== 0x02014b50) return null;
    const nameLen = v.getUint16(p + 28, true);
    const len = 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    const name = names.decode(cd.subarray(p + 46, p + 46 + nameLen));
    if (!name.endsWith("/"))
      out.push({
        name,
        record: cd.slice(p, p + len),
        local: v.getUint32(p + 42, true),
        compressed: v.getUint32(p + 20, true),
        size: v.getUint32(p + 24, true),
        method: v.getUint16(p + 10, true),
      });
    p += len;
  }
  return out;
}

/** Purpose: the length of an entry's local header (with its name and extra field). */
async function localHeader(file: Blob, e: Entry): Promise<number> {
  const h = await bytes(file, e.local, e.local + 30);
  const v = new DataView(h.buffer, h.byteOffset, h.byteLength);
  if (h.length < 30 || v.getUint32(0, true) !== 0x04034b50) throw new MslabTooLarge("the file is damaged");
  return 30 + v.getUint16(26, true) + v.getUint16(28, true);
}

/**
 * Purpose: a file that fits the server's limits, leaving out the largest kinds of downloadable data as needed.
 * Inputs: the file and the server's limits. Output: the file to upload (the same file when it fits or is not a
 * ZIP this can read, so the server answers for it) and the kinds left out, largest first.
 * Throws MslabTooLarge when it does not fit even without all of them.
 */
export async function fitMslab(
  file: Blob,
  limits: MslabLimits,
): Promise<{ file: Blob; leftOut: SavedDataId[] }> {
  if (file.size <= limits.maxBytes) {
    // Small enough packed; the unpacked size is checked too, from the directory.
    const entries = await directory(file);
    if (!entries || entries.reduce((s, e) => s + e.size, 0) <= limits.maxUnpackedBytes)
      return { file, leftOut: [] };
    return shrink(file, entries, limits);
  }
  const entries = await directory(file);
  if (!entries) return { file, leftOut: [] };
  return shrink(file, entries, limits);
}

async function shrink(
  file: Blob,
  entries: Entry[],
  limits: MslabLimits,
): Promise<{ file: Blob; leftOut: SavedDataId[] }> {
  const kind = (name: string) => DROPPABLE.find((d) => d.test.test(name))?.id ?? null;
  // Packed bytes an entry takes: its local header (about 30 bytes and its name), data and directory record.
  const weight = (e: Entry) => 30 + e.record.length - 46 + e.compressed + e.record.length;
  const groups = new Map<SavedDataId, { packed: number; unpacked: number }>();
  for (const e of entries) {
    const k = kind(e.name);
    if (!k) continue;
    const g = groups.get(k) ?? { packed: 0, unpacked: 0 };
    g.packed += weight(e);
    g.unpacked += e.size;
    groups.set(k, g);
  }
  let packed = file.size;
  let unpacked = entries.reduce((s, e) => s + e.size, 0);
  const leftOut: SavedDataId[] = [];
  // The manifest gets shorter but is stored unpacked: keep some room for it.
  const room = 1024 * 1024;
  for (const [id, g] of [...groups].sort((a, b) => b[1].packed - a[1].packed)) {
    if (packed + room <= limits.maxBytes && unpacked <= limits.maxUnpackedBytes) break;
    leftOut.push(id);
    packed -= g.packed;
    unpacked -= g.unpacked;
  }
  if (packed + room > limits.maxBytes || unpacked > limits.maxUnpackedBytes)
    throw new MslabTooLarge(
      `the file is larger than the ${Math.round(limits.maxBytes / 1024 / 1024)} MB this MobSimLab opens, even without its downloadable data`,
    );

  const drop = new Set(leftOut);
  const kept = entries.filter((e) => {
    const k = kind(e.name);
    return !k || !drop.has(k);
  });
  const manifestEntry = kept.find((e) => e.name === MANIFEST);
  if (!manifestEntry) return { file, leftOut: [] };

  // The manifest without the files left out.
  const head = await localHeader(file, manifestEntry);
  const raw = await bytes(
    file,
    manifestEntry.local + head,
    manifestEntry.local + head + manifestEntry.compressed,
  );
  const manifest = JSON.parse(
    new TextDecoder().decode(manifestEntry.method === 8 ? await inflate(raw) : raw),
  ) as { files?: Record<string, unknown> };
  for (const e of entries) if (!kept.includes(e)) delete manifest.files?.[e.name];
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest, null, 1));

  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const e of kept) {
    if (e === manifestEntry) continue;
    const len = (await localHeader(file, e)) + e.compressed;
    const rec = e.record.slice();
    new DataView(rec.buffer).setUint32(42, offset, true);
    central.push(rec);
    parts.push(file.slice(e.local, e.local + len));
    offset += len;
  }
  // The manifest, stored: local header, data, and its directory record.
  const name = new TextEncoder().encode(MANIFEST);
  const crc = crc32(manifestBytes);
  const local = new Uint8Array(30 + name.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(6, 0x800, true);
  lv.setUint16(8, 0, true);
  lv.setUint32(14, crc, true);
  lv.setUint32(18, manifestBytes.length, true);
  lv.setUint32(22, manifestBytes.length, true);
  lv.setUint16(26, name.length, true);
  local.set(name, 30);
  const dir = new Uint8Array(46 + name.length);
  const dv = new DataView(dir.buffer);
  dv.setUint32(0, 0x02014b50, true);
  dv.setUint16(4, 20, true);
  dv.setUint16(6, 20, true);
  dv.setUint16(8, 0x800, true);
  dv.setUint16(10, 0, true);
  dv.setUint32(16, crc, true);
  dv.setUint32(20, manifestBytes.length, true);
  dv.setUint32(24, manifestBytes.length, true);
  dv.setUint16(28, name.length, true);
  dv.setUint32(42, offset, true);
  dir.set(name, 46);
  parts.push(local, manifestBytes);
  central.push(dir);
  offset += local.length + manifestBytes.length;

  const cdBytes = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, cdBytes, true);
  ev.setUint32(16, offset, true);
  parts.push(...central, end);
  return { file: new Blob(parts as BlobPart[], { type: file.type }), leftOut };
}
