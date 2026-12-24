import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { format, resolveConfig } from "prettier";
import { expect } from "vitest";

/**
 * Fingerprints of the project runs bundle's outputs, pinned before the bundle is split into parts (refactor lane
 * A): `pin` compares what a build gave with a file snapshot in __snapshots__/project-runs/, so a move that changed
 * any output fails. The tests that call it say what the outputs mean; the pins only say that they stay the same.
 */

/** Purpose: the files of a zip, by name. */
export function unzip(b: Buffer): Map<string, Buffer> {
  let end = b.length - 22;
  while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
  const count = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    const method = b.readUInt16LE(at + 10);
    const size = b.readUInt32LE(at + 20);
    const nameLen = b.readUInt16LE(at + 28);
    const skip = nameLen + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    const name = b.toString("utf8", at + 46, at + 46 + nameLen);
    const local = b.readUInt32LE(at + 42);
    const data = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(data, data + size);
    out.set(name, method === 8 ? inflateRawSync(raw) : raw);
    at += 46 + skip;
  }
  return out;
}

/**
 * Purpose: a text with the stamps of when it was made taken out, and nothing else: the ISO stamp in a GeoPackage's
 * contents and an IFC header, the LandXML header's date and time, and the date in a schematic map's footer ("Dec 24,
 * 2026"). Stop times, service dates asked for and ids stay as they are.
 */
const unstamped = (t: string) =>
  t
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?/g, "<stamp>")
    .replace(/(<LandXML\b[^>]*?) date="[^"]*" time="[^"]*"/, '$1 date="<date>" time="<time>"')
    .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}, \d{4}\b/g, "<date>");

/**
 * Purpose: a dBASE table (a shapefile's .dbf) with the date of its last update, bytes 1–3 of its header, taken out:
 * the export writes the day it was made there, so the pins changed at midnight UTC (main went red on 24 Dec).
 */
const undated = (dbf: Buffer) => {
  const b = Buffer.from(dbf);
  if (b.length >= 4) b.fill(0, 1, 4);
  return b;
};

/** The GTFS files whose dates run for a year from the day the feed is made. */
const FROM_TODAY = new Set(["feed_info.txt", "calendar.txt", "calendar_dates.txt"]);

/** Purpose: a value as JSON written the way the repository's Prettier writes .json files, for a file snapshot. */
export const asJson = async (v: unknown) =>
  format(JSON.stringify(v), { ...(await resolveConfig(__filename)), parser: "json" });

/** Purpose: a short hash of a text (as UTF-8) or of bytes, with their made-at stamps taken out. */
const hash = (b: string | Uint8Array) =>
  typeof b === "string"
    ? createHash("sha256").update(unstamped(b), "utf8").digest("hex").slice(0, 16)
    : createHash("sha256")
        .update(unstamped(Buffer.from(b).toString("latin1")), "latin1")
        .digest("hex")
        .slice(0, 16);

/**
 * Purpose: a number as the pins compare it: to 9 significant digits. Node versions may compute `Math.pow` and the
 * like a last bit apart (Node 24 against Node 22), which no move of code causes and no table shows.
 */
const rounded = (x: number) => (Number.isInteger(x) || !Number.isFinite(x) ? x : Number(x.toPrecision(9)));

/** Purpose: JSON text with its numbers rounded as `rounded` does. */
const roundedJson = (v: unknown) =>
  JSON.stringify(v, (_k, x: unknown) => (typeof x === "number" ? rounded(x) : x));

/**
 * Purpose: a stable fingerprint of a build's output: the outline of its first levels, below that a hash; texts and
 * bytes by hash, a zip by its files' hashes. Numbers are rounded (`rounded`), also in texts that are JSON.
 */
export function fingerprint(v: unknown, depth = 0): unknown {
  if (v instanceof Uint8Array) {
    const b = Buffer.from(v);
    if (b.readUInt32LE(0) === 0x04034b50)
      return Object.fromEntries(
        [...unzip(b)]
          .sort(([a], [c]) => a.localeCompare(c))
          .map(([k, x]) => [
            k,
            FROM_TODAY.has(k)
              ? hash(x.toString("utf8").replace(/\b20\d{6}\b/g, "<date>"))
              : hash(k.endsWith(".dbf") ? undated(x) : x),
          ]),
      );
    return `<${b.length} bytes ${hash(b)}>`;
  }
  if (typeof v === "string") {
    if (v.length <= 120) return v;
    if (/^\s*[[{]/.test(v))
      try {
        return `<${v.length} chars of JSON ${hash(roundedJson(JSON.parse(v)))}>`;
      } catch {
        // Not JSON after all: hashed as text below.
      }
    return `<${v.length} chars ${hash(v)}>`;
  }
  if (typeof v === "number") return rounded(v);
  if (v && typeof v === "object" && depth >= 2)
    return `<${Array.isArray(v) ? "array" : "object"} ${hash(roundedJson(v))}>`;
  if (Array.isArray(v)) return v.map((x) => fingerprint(x, depth + 1));
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fingerprint(x, depth + 1)]));
  return v;
}

/** Purpose: compare a build's output, as its fingerprint, with its file snapshot `__snapshots__/project-runs/<name>.json`. */
export async function pin(name: string, output: unknown): Promise<void> {
  await expect(await asJson(fingerprint(output))).toMatchFileSnapshot(
    `./__snapshots__/project-runs/${name}.json`,
  );
}
