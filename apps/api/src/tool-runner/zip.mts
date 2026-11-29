import { closeSync, fstatSync, openSync, readSync, writeSync } from "node:fs";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { ToolError } from "./errors.mts";

/**
 * Safe ZIP reading and writing for files people upload (05 §3.3): limits on the number of entries, on each
 * entry's and the total unpacked size and on the compression ratio, so an upload can never unpack to more than
 * the limit, and no entry may have an absolute, `..`, hidden or odd path. Plain ESM with erasable types only,
 * so the sandboxed tool host (host.mts) can load it without a build step in tests.
 */

/** Limits for one ZIP file. */
export interface ZipLimits {
  /** Size of the ZIP file itself. */
  zipBytes: number;
  /** Number of entries, folders included. */
  entries: number;
  /** Unpacked size of one file. */
  fileBytes: number;
  /** Unpacked size of all files together. */
  totalBytes: number;
  /** Largest unpacked size ÷ packed size of a file over 1 MB unpacked (a ratio far above JSON's is a ZIP bomb). */
  maxRatio: number;
}

/** A ZIP file that cannot be read safely; the message is shown to the person who uploaded it. */
export class ZipError extends ToolError {}

/** Allowed entry paths: relative, forward slashes, no `..`, no hidden or odd characters, at most 200 characters. */
const SAFE_PATH = /^(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9_][A-Za-z0-9_.-]*(\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/;

const MB = 1024 * 1024;

/** Purpose: a size in MB for messages. */
function mb(bytes: number): string {
  return `${Math.round(bytes / MB)} MB`;
}

/** One file entry of a ZIP, checked against the limits; its data is not read yet. */
interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  /** Offset of the entry's packed data in the ZIP file. */
  start: number;
}

/**
 * Purpose: read and check a ZIP file's directory: entry count, names, sizes, ratio and the local headers, before
 * anything is unpacked. Inputs: a reader of byte ranges, the file's size and its limits. Output: the file entries
 * (folder entries are skipped). Throws a ZipError for anything over the limits or damaged.
 */
function scanZip(at: (pos: number, len: number) => Buffer, fileSize: number, limits: ZipLimits): ZipEntry[] {
  if (fileSize > limits.zipBytes) throw new ZipError(`the file is larger than ${mb(limits.zipBytes)}`);
  if (fileSize < 22) throw new ZipError("the file is not a ZIP file");
  // End of central directory: 22 bytes plus a comment of up to 65535 bytes, at the end of the file.
  const tailStart = Math.max(0, fileSize - 22 - 0xffff);
  const tail = at(tailStart, fileSize - tailStart);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError("the file is not a ZIP file");
  const count = tail.readUInt16LE(eocd + 10);
  const cdSize = tail.readUInt32LE(eocd + 12);
  const cdOffset = tail.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new ZipError("ZIP64 files are not supported");
  if (count > limits.entries) throw new ZipError(`the file has more than ${limits.entries} entries`);
  const eocdAt = tailStart + eocd;
  if (cdOffset + cdSize > eocdAt) throw new ZipError("the ZIP directory is damaged");
  const b = at(cdOffset, cdSize);

  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  let total = 0;
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50)
      throw new ZipError("the ZIP directory is damaged");
    const madeBy = b.readUInt16LE(p + 4) >> 8;
    const flags = b.readUInt16LE(p + 8);
    const method = b.readUInt16LE(p + 10);
    const crc = b.readUInt32LE(p + 16);
    const compressed = b.readUInt32LE(p + 20);
    const size = b.readUInt32LE(p + 24);
    const nameLen = b.readUInt16LE(p + 28);
    const extraLen = b.readUInt16LE(p + 30);
    const commentLen = b.readUInt16LE(p + 32);
    const external = b.readUInt32LE(p + 38);
    const local = b.readUInt32LE(p + 42);
    if (p + 46 + nameLen > b.length) throw new ZipError("the ZIP directory is damaged");
    const name = b.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    // Unix file type in the high bits of the external attributes: 0o120000 is a symbolic link.
    if (madeBy === 3 && ((external >>> 16) & 0o170000) === 0o120000)
      throw new ZipError(`${name.slice(0, 80)}: symbolic links are not allowed`);
    if (name.endsWith("/")) {
      if (!SAFE_PATH.test(name.slice(0, -1)))
        throw new ZipError(`${name.slice(0, 80)}: not an allowed folder name`);
      continue;
    }
    if (flags & 0x1) throw new ZipError(`${name.slice(0, 80)}: encrypted files are not supported`);
    if (!SAFE_PATH.test(name) || name.length > 200)
      throw new ZipError(`${name.slice(0, 80)}: not an allowed file name`);
    if (names.has(name)) throw new ZipError(`${name}: the file has this entry twice`);
    names.add(name);
    if (size > limits.fileBytes) throw new ZipError(`${name}: larger than ${mb(limits.fileBytes)} unpacked`);
    if (size > MB && size / Math.max(compressed, 1) > limits.maxRatio)
      throw new ZipError(`${name}: packed too tightly to be a real file (a ZIP bomb?)`);
    total += size;
    if (total > limits.totalBytes)
      throw new ZipError(`the file unpacks to more than ${mb(limits.totalBytes)}`);
    if (method !== 0 && method !== 8)
      throw new ZipError(`${name}: compression method ${method} is not supported`);

    if (local + 30 > fileSize) throw new ZipError(`${name}: the ZIP entry is damaged`);
    const head = at(local, 30);
    if (head.length < 30 || head.readUInt32LE(0) !== 0x04034b50)
      throw new ZipError(`${name}: the ZIP entry is damaged`);
    const start = local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
    if (start + compressed > fileSize) throw new ZipError(`${name}: the ZIP entry is damaged`);
    entries.push({ name, method, crc, compressed, size, start });
  }
  return entries;
}

/** Purpose: unpack one entry's packed bytes and check its size and CRC. */
function unpack(e: ZipEntry, raw: Buffer): Buffer {
  let data: Buffer;
  if (e.method === 0) data = Buffer.from(raw);
  else {
    try {
      data = inflateRawSync(raw, { maxOutputLength: Math.max(e.size, 1) });
    } catch {
      throw new ZipError(`${e.name}: could not be unpacked`);
    }
  }
  if (data.length !== e.size)
    throw new ZipError(`${e.name}: the unpacked size does not match the ZIP directory`);
  if (crc32(data) >>> 0 !== e.crc) throw new ZipError(`${e.name}: the file is damaged (CRC mismatch)`);
  return data;
}

/**
 * Purpose: unpack a ZIP file into memory, safely.
 * Inputs: the file's bytes and its limits. Output: path → bytes, for files only (folder entries are skipped).
 * Only stored and deflated entries are accepted; encrypted entries, ZIP64, symbolic links, absolute or `..`
 * paths, duplicate names and anything over the limits are refused with a ZipError, before more than the limit
 * is inflated.
 */
export function readZip(buf: Uint8Array, limits: ZipLimits): Map<string, Buffer> {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const files = new Map<string, Buffer>();
  for (const e of scanZip((pos, len) => b.subarray(pos, pos + len), b.length, limits))
    files.set(e.name, unpack(e, b.subarray(e.start, e.start + e.compressed)));
  return files;
}

/**
 * The files of a ZIP on disk, unpacked one at a time when asked for, so a file of a gigabyte is read without
 * holding it in memory. A Map of path → bytes to its users: `get` and iteration unpack (and check) the entry;
 * the last one read is kept, so reading a file twice in a row unpacks it once. `set` keeps a replacement in
 * memory (format migrations).
 */
export class ZipFileEntries extends Map<string, Buffer> {
  private readonly fd: number;
  private readonly byName = new Map<string, ZipEntry>();
  private readonly replaced = new Map<string, Buffer>();
  private last: [string, Buffer] | null = null;

  constructor(fd: number, entries: ZipEntry[]) {
    super();
    this.fd = fd;
    for (const e of entries) {
      this.byName.set(e.name, e);
      // The Map holds the names (for has, keys and size); the bytes are read on demand.
      super.set(e.name, EMPTY);
    }
  }

  override get(name: string): Buffer | undefined {
    const r = this.replaced.get(name);
    if (r) return r;
    const e = this.byName.get(name);
    if (!e || !super.has(name)) return undefined;
    if (this.last?.[0] === name) return this.last[1];
    const raw = Buffer.alloc(e.compressed);
    if (e.compressed && readSync(this.fd, raw, 0, e.compressed, e.start) !== e.compressed)
      throw new ZipError(`${name}: the ZIP entry is damaged`);
    const data = unpack(e, raw);
    this.last = [name, data];
    return data;
  }

  override set(name: string, value: Buffer): this {
    super.set(name, EMPTY);
    this.replaced.set(name, value);
    return this;
  }

  override delete(name: string): boolean {
    this.replaced.delete(name);
    if (this.last?.[0] === name) this.last = null;
    return super.delete(name);
  }

  override *entries(): MapIterator<[string, Buffer]> {
    for (const name of super.keys()) yield [name, this.get(name)!];
  }

  override *values(): MapIterator<Buffer> {
    for (const name of super.keys()) yield this.get(name)!;
  }

  override [Symbol.iterator](): MapIterator<[string, Buffer]> {
    return this.entries();
  }

  override forEach(fn: (value: Buffer, key: string, map: Map<string, Buffer>) => void): void {
    for (const [k, v] of this.entries()) fn(v, k, this);
  }

  /** Purpose: the unpacked size of a file, without unpacking it. */
  sizeOf(name: string): number | undefined {
    return this.replaced.get(name)?.length ?? (super.has(name) ? this.byName.get(name)?.size : undefined);
  }

  /** Purpose: close the file. */
  close() {
    closeSync(this.fd);
  }
}

const EMPTY = Buffer.alloc(0);

/**
 * Purpose: open a ZIP file on disk safely, with the same checks as `readZip`, without unpacking it.
 * Inputs: the path and the limits. Output: its files, unpacked when read (close it when done).
 */
export function openZipFile(path: string, limits: ZipLimits): ZipFileEntries {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const at = (pos: number, len: number) => {
      const out = Buffer.alloc(Math.max(0, Math.min(len, size - pos)));
      const got = out.length ? readSync(fd, out, 0, out.length, pos) : 0;
      return out.subarray(0, got);
    };
    return new ZipFileEntries(fd, scanZip(at, size, limits));
  } catch (e) {
    closeSync(fd);
    throw e;
  }
}

/** One file packed for a ZIP: its local header and data, and its central directory record (offset still 0). */
interface PackedEntry {
  head: Buffer;
  body: Buffer;
  dir: Buffer;
  /** Unpacked size. */
  size: number;
}

/** Purpose: deflate one file and make its ZIP headers. */
function pack(name: string, value: Uint8Array | string): PackedEntry {
  const data = typeof value === "string" ? Buffer.from(value, "utf8") : Buffer.from(value);
  const body = deflateRawSync(data);
  const nameBuf = Buffer.from(name, "utf8");
  const crc = crc32(data) >>> 0;
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE(20, 4);
  head.writeUInt16LE(0x800, 6);
  head.writeUInt16LE(8, 8);
  head.writeUInt32LE(crc, 14);
  head.writeUInt32LE(body.length, 18);
  head.writeUInt32LE(data.length, 22);
  head.writeUInt16LE(nameBuf.length, 26);
  const dir = Buffer.alloc(46);
  dir.writeUInt32LE(0x02014b50, 0);
  dir.writeUInt16LE(20, 4);
  dir.writeUInt16LE(20, 6);
  dir.writeUInt16LE(0x800, 8);
  dir.writeUInt16LE(8, 10);
  dir.writeUInt32LE(crc, 16);
  dir.writeUInt32LE(body.length, 20);
  dir.writeUInt32LE(data.length, 24);
  dir.writeUInt16LE(nameBuf.length, 28);
  return {
    head: Buffer.concat([head, nameBuf]),
    body,
    dir: Buffer.concat([dir, nameBuf]),
    size: data.length,
  };
}

/** Purpose: the end of central directory record. */
function endRecord(count: number, cdBytes: number, cdOffset: number): Buffer {
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(cdBytes, 12);
  end.writeUInt32LE(cdOffset, 16);
  return end;
}

/**
 * Purpose: write files into a ZIP, deflated, with UTF-8 names.
 * Inputs: path → bytes or text, in the order they should appear. Output: the ZIP file's bytes.
 * Entries are limited to 4 GB each and 65535 in all (no ZIP64), far above what a project holds.
 */
export function writeZip(files: Iterable<[string, Uint8Array | string]>): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, value] of files) {
    const e = pack(name, value);
    e.dir.writeUInt32LE(offset, 42);
    parts.push(e.head, e.body);
    central.push(e.dir);
    offset += e.head.length + e.body.length;
  }
  const cd = Buffer.concat(central);
  return Buffer.concat([...parts, cd, endRecord(central.length, cd.length, offset)]);
}

/**
 * A ZIP written straight to a file, one entry at a time, so a file of a gigabyte is saved without holding it
 * in memory: each entry is deflated and written when added; only the central directory stays in memory. As
 * `writeZip`, limited to 4 GB in all and 65535 entries (no ZIP64).
 */
export class ZipFileWriter {
  private readonly fd: number;
  private readonly central: Buffer[] = [];
  private offset = 0;
  private done = false;
  /** Unpacked bytes of the entries so far. */
  unpacked = 0;

  constructor(path: string) {
    this.fd = openSync(path, "wx", 0o600);
  }

  /** Bytes written so far (packed). */
  get bytes(): number {
    return this.offset;
  }

  /** Number of entries so far. */
  get count(): number {
    return this.central.length;
  }

  /** Purpose: deflate an entry without writing it, so its packed size can be weighed first. */
  pack(name: string, value: Uint8Array | string): PackedEntry {
    return pack(name, value);
  }

  /** Purpose: write an entry (from `pack`, or bytes or text to pack now). */
  add(name: string, value: Uint8Array | string | PackedEntry) {
    if (this.done) throw new Error("the ZIP file is already finished");
    const e = typeof value === "string" || value instanceof Uint8Array ? pack(name, value) : value;
    if (this.offset + e.head.length + e.body.length > 0xffffffff || this.central.length >= 0xffff)
      throw new Error("the ZIP file would need ZIP64");
    e.dir.writeUInt32LE(this.offset, 42);
    this.write(e.head);
    this.write(e.body);
    this.central.push(e.dir);
    this.unpacked += e.size;
  }

  /** Purpose: write the central directory and close the file. Output: the file's size. */
  finish(): number {
    if (this.done) return this.offset;
    const cd = Buffer.concat(this.central);
    const start = this.offset;
    this.write(cd);
    this.write(endRecord(this.central.length, cd.length, start));
    this.done = true;
    closeSync(this.fd);
    return this.offset;
  }

  /** Purpose: close the file without finishing it (the caller removes it). */
  abort() {
    if (this.done) return;
    this.done = true;
    closeSync(this.fd);
  }

  private write(b: Buffer) {
    let at = 0;
    while (at < b.length) at += writeSync(this.fd, b, at, b.length - at);
    this.offset += b.length;
  }
}
