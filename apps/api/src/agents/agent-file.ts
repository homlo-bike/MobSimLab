import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import {
  NotPublicError,
  publicFetch,
  publicUrlAllowed,
  readLimited,
  USER_AGENT,
} from "../gateway/public-fetch";
import { AgentRefusal } from "./raw";
import { agentToolSlots } from "./tool-slots";

/**
 * A file an agent hands to an import (batch 6): sent in the call (text, or base64 for binary files such as a GTFS
 * zip or a GeoTIFF), or a public https link the server downloads. The product owner (2026-12-09) chose both. A
 * link is read through `publicFetch` (public addresses only, checked where the connection is made), redirects are
 * followed only to other public https links, and every download has a size cap and a time limit.
 */

/** A file an agent's import tool refused (too large, unreadable, a link that cannot be read). */
export class AgentFileError extends AgentRefusal {}

/** Largest file sent in the call, bytes (as the run files: `MAX_RUN_FILE_BYTES`). */
export const MAX_INLINE_FILE_BYTES = 20 * 1024 * 1024;
/** Most redirects followed for a link. */
const MAX_REDIRECTS = 5;
/** How long a download may take in all, ms (a large OpenStreetMap extract). */
export const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;

const fileName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^/\\]+$/, "a file name without folders");

/** Purpose: the tool argument for a file, with what the import reads described by the tool. */
export const agentFile = (what: string) =>
  z
    .union([
      z.strictObject({
        name: fileName.describe("the file's name, with its extension"),
        content: z
          .string()
          .max(Math.ceil((MAX_INLINE_FILE_BYTES * 4) / 3) + 4)
          .describe("the file's content: text as it is, or base64 with encoding base64"),
        encoding: z.enum(["text", "base64"]).optional().describe("default text; base64 for binary files"),
      }),
      z.strictObject({
        url: z.string().max(2000).describe("a public https link the server downloads the file from"),
        name: fileName.optional().describe("the file's name; default the link's last part"),
      }),
    ])
    .describe(
      `${what}: sent in the call (at most 20 MB) or as a public https link the server downloads (larger files, ` +
        "up to the import's own limit)",
    );

export type AgentFile = z.infer<ReturnType<typeof agentFile>>;

/** The fetch and timing a download uses (tests give their own). */
export interface FileFetchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Purpose: a link's file name: its last path part, or `fallback`. */
function nameOf(url: URL, fallback: string): string {
  const last = decodeURIComponent(url.pathname.split("/").filter(Boolean).at(-1) ?? "").trim();
  return last && !/[/\\]/.test(last) ? last.slice(0, 200) : fallback;
}

/**
 * Purpose: open a link for reading, following redirects only to other public https links.
 * Output: the answer (status 200) and the final address. Throws AgentFileError with a message for the agent.
 */
async function openLink(raw: string, o: FileFetchOptions): Promise<{ res: Response; url: URL }> {
  const fetchImpl = o.fetchImpl ?? publicFetch;
  const signal = AbortSignal.timeout(o.timeoutMs ?? DOWNLOAD_TIMEOUT_MS);
  let at = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!publicUrlAllowed(at))
      throw new AgentFileError(
        `${hop ? "the link redirects to" : "the link must be"} a public https address with a host name (${at.slice(0, 200)})`,
      );
    let res: Response;
    try {
      res = await fetchImpl(at, { headers: { "User-Agent": USER_AGENT }, redirect: "manual", signal });
    } catch (e) {
      if (e instanceof NotPublicError) throw new AgentFileError("the link's host is not a public server");
      throw new AgentFileError(
        signal.aborted
          ? "the download took too long"
          : `the link could not be read (${(e as Error).message})`,
      );
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      await res.body?.cancel().catch(() => undefined);
      if (!next) throw new AgentFileError(`the link answered ${res.status} without a new address`);
      at = new URL(next, at).href;
      continue;
    }
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      throw new AgentFileError(`the link answered ${res.status}`);
    }
    return { res, url: new URL(at) };
  }
  throw new AgentFileError(`the link redirects more than ${MAX_REDIRECTS} times`);
}

/** Purpose: decode a file sent in the call. Throws AgentFileError when it is too large or not base64. */
function inline(f: { content: string; encoding?: "text" | "base64" | undefined }, max: number): Buffer {
  let bytes: Buffer;
  if (f.encoding === "base64") {
    const clean = f.content.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(clean)) throw new AgentFileError("content is not base64");
    bytes = Buffer.from(clean, "base64");
  } else bytes = Buffer.from(f.content, "utf8");
  if (bytes.length > Math.min(max, MAX_INLINE_FILE_BYTES))
    throw new AgentFileError(
      `the file is larger than ${Math.round(Math.min(max, MAX_INLINE_FILE_BYTES) / 1e6)} MB`,
    );
  return bytes;
}

/**
 * Purpose: an agent's file as bytes, at most `max` bytes. Output: its name and bytes.
 * Throws AgentFileError with a message for the agent.
 */
export async function readAgentFile(
  f: AgentFile,
  max: number,
  fallbackName: string,
  o: FileFetchOptions = {},
): Promise<{ name: string; bytes: Buffer }> {
  if ("content" in f) return { name: f.name, bytes: inline(f, max) };
  const link = f.url;
  // The download waits on the other server, so the call gives its tool slot to other agents meanwhile (M8).
  return agentToolSlots.outside(async () => {
    const { res, url } = await openLink(link, o);
    let bytes: Buffer | null;
    try {
      bytes = await readLimited(res, max);
    } catch {
      throw new AgentFileError("the download stopped before the end");
    }
    if (!bytes) throw new AgentFileError(`the file is larger than ${Math.round(max / 1e6)} MB`);
    return { name: f.name ?? nameOf(url, fallbackName), bytes };
  });
}

/**
 * Purpose: an agent's file as a stream, for imports that stream to disk with their own size limit (an
 * OpenStreetMap extract, an elevation grid). Output: its name and the stream.
 * Throws AgentFileError with a message for the agent.
 */
export async function streamAgentFile(
  f: AgentFile,
  fallbackName: string,
  o: FileFetchOptions = {},
): Promise<{ name: string; body: Readable }> {
  if ("content" in f) return { name: f.name, body: Readable.from([inline(f, MAX_INLINE_FILE_BYTES)]) };
  const { res, url } = await openLink(f.url, o);
  const body = res.body
    ? Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>)
    : Readable.from([]);
  return { name: f.name ?? nameOf(url, fallbackName), body };
}

/**
 * Purpose: an agent's file written to a temporary file, at most `max` bytes, for imports that open a file from
 * disk (a .mslab project of up to a gigabyte). Output: its name, path and size; `remove` deletes it.
 * Throws AgentFileError when it is larger or the download stops.
 */
export async function saveAgentFile(
  f: AgentFile,
  max: number,
  fallbackName: string,
  o: FileFetchOptions = {},
): Promise<{ name: string; file: string; bytes: number; remove: () => Promise<void> }> {
  const { name, body } = await streamAgentFile(f, fallbackName, o);
  const file = join(tmpdir(), `msl-agent-${randomUUID()}`);
  const remove = () => rm(file, { force: true });
  let bytes = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _enc, done) {
      bytes += chunk.length;
      if (bytes > max) done(new AgentFileError(`the file is larger than ${Math.round(max / 1e6)} MB`));
      else done(null, chunk);
    },
  });
  try {
    // A download: the call gives its tool slot to other agents meanwhile (M8).
    await agentToolSlots.outside(() => pipeline(body, limit, createWriteStream(file)));
  } catch (e) {
    await remove();
    if (e instanceof AgentFileError) throw e;
    throw new AgentFileError("the download stopped before the end");
  }
  return { name, file, bytes, remove };
}
