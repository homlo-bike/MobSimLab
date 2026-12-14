import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, rm, stat, writeFile } from "node:fs/promises";

/**
 * Downloads that continue where they stopped, and the checks that a finished file is whole. A download writes to
 * `<file>.part`; beside it, `<file>.part.json` holds the address and the server's version marks (ETag,
 * Last-Modified) and the full size. When the download breaks, the next attempt asks for the rest with a Range
 * request tied to the same version (If-Range): the server sends the rest (206) or, when the file changed, all
 * of it again (200). A finished file is kept only when its size is the size announced and, where the server
 * publishes one, its MD5 checksum matches.
 */

/** What the partial file of a download was started from. */
export interface PartInfo {
  url: string;
  etag: string | null;
  lastModified: string | null;
  /** Size of the whole file, bytes; null when the server did not say. */
  total: number | null;
}

/** Purpose: the partial file of a download and the bytes it holds, when it can be continued from `url`. */
export async function partToResume(
  part: string,
  url: string,
): Promise<{ bytes: number; info: PartInfo } | null> {
  const st = await stat(part).catch(() => null);
  if (!st?.isFile() || st.size === 0) return null;
  const info = await readFile(`${part}.json`, "utf8")
    .then((t) => JSON.parse(t) as PartInfo)
    .catch(() => null);
  // Without a version mark the rest could come from a newer file: start again.
  if (!info || info.url !== url || !(info.etag || info.lastModified)) return null;
  if (info.total !== null && st.size >= info.total) return null;
  return { bytes: st.size, info };
}

/** Purpose: the request headers that ask for the rest of a partial file, tied to its version. */
export function resumeHeaders(have: { bytes: number; info: PartInfo } | null): Record<string, string> {
  if (!have) return {};
  return { Range: `bytes=${have.bytes}-`, "If-Range": (have.info.etag ?? have.info.lastModified)! };
}

/**
 * Purpose: where the body of an answer goes in the partial file, and the whole file's size.
 * Output: `start` 0 for a whole file (200), the partial file's size for the rest of it (206 with a matching
 * Content-Range); null when the answer does not fit the partial file (start again).
 */
export function answerPlace(
  res: Response,
  have: { bytes: number } | null,
): { start: number; total: number | null } | null {
  if (res.status === 206) {
    const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(res.headers.get("content-range") ?? "");
    if (!have || !m || Number(m[1]) !== have.bytes) return null;
    return { start: have.bytes, total: m[3] === "*" ? null : Number(m[3]) };
  }
  return { start: 0, total: Number(res.headers.get("content-length") ?? 0) || null };
}

/** Purpose: note what a partial file is being written from, so a broken download can continue. */
export async function writePartInfo(
  part: string,
  res: Response,
  url: string,
  total: number | null,
): Promise<void> {
  const info: PartInfo = {
    url,
    etag: res.headers.get("etag"),
    lastModified: res.headers.get("last-modified"),
    total,
  };
  await writeFile(`${part}.json`, JSON.stringify(info));
}

/** Purpose: remove a partial file and its note. */
export async function dropPart(part: string): Promise<void> {
  await rm(part, { force: true });
  await rm(`${part}.json`, { force: true });
}

/** Purpose: the MD5 checksum of a file, hex. */
export async function md5Of(path: string): Promise<string> {
  const h = createHash("md5");
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return h.digest("hex");
}

/**
 * Purpose: the checksum in an `.md5` file as `md5sum` writes it ("<hex>  <name>"), lower case; null when the text
 * holds none.
 */
export function parseMd5(text: string): string | null {
  const m = /^\s*([0-9a-fA-F]{32})\b/.exec(text);
  return m ? m[1]!.toLowerCase() : null;
}
