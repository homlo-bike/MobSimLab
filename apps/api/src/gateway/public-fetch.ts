import { lookup as dnsLookup } from "node:dns";
import { lookup } from "node:dns/promises";
import { request, type RequestOptions } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { USER_AGENT } from "./user-agent";

/**
 * Requests to addresses that people type or that other servers name (GBFS feeds, map layer services, street
 * photos): a part of the outbound gateway (ADR-0017). Such an address may only lead to a public server, so a
 * request can never be pointed inside the network the API sits in (SSRF). The host's addresses are checked where
 * the connection is made, with the very addresses it then connects to, so a name that answers with a public
 * address first and an internal one a moment later (DNS rebinding) is refused too.
 */

/**
 * Addresses a host may not resolve to (security review, SSRF): loopback, private, link-local (cloud
 * metadata), carrier-grade NAT, multicast, reserved and unspecified ranges, IPv4 and IPv6.
 */
const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  NOT_PUBLIC.addSubnet(net, bits, "ipv4");
// Ranges that carry an IPv4 address inside (IPv4-compatible, SIIT, NAT64, 6to4, Teredo) are refused whole: the
// address inside may be an internal one, which the network would reach through a translator or relay (code review
// 2026-12-21, M14; IPv6 is on in compose.yaml). IPv4-mapped addresses are judged by the IPv4 address inside, below.
for (const [net, bits] of [
  ["::", 96],
  ["::ffff:0:0:0", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32],
  ["2001:10::", 28],
  ["2001:20::", 28],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
  ["5f00::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const)
  NOT_PUBLIC.addSubnet(net, bits, "ipv6");

/** Purpose: whether an IP address is a public one (not loopback, private, link-local, reserved…). */
export function publicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 0) return false;
  if (family === 6) {
    // IPv4-mapped (::ffff:a.b.c.d, also written ::ffff:hhhh:hhhh): judge the IPv4 address inside.
    const h = new URL(`http://[${ip}]`).hostname.slice(1, -1).toLowerCase();
    const m = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
    if (m) {
      const n = (parseInt(m[1]!, 16) << 16) | parseInt(m[2]!, 16);
      return publicAddress([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join("."));
    }
  }
  return !NOT_PUBLIC.check(ip, family === 4 ? "ipv4" : "ipv6");
}

/** Purpose: whether a URL may be read: https, a host name (no IP address, no local or internal name). */
export function publicUrlAllowed(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    u.protocol === "https:" &&
    !u.username &&
    !u.password &&
    !isIP(host) &&
    host.includes(".") &&
    !/(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(host)
  );
}

/** Purpose: every address a host name resolves to (the default of the clients' `resolveImpl`). */
export const resolveHost = async (host: string): Promise<string[]> =>
  (await lookup(host, { all: true })).map((a) => a.address);

/** Thrown by `publicFetch` when a host resolves to an address that is not public. */
export class NotPublicError extends Error {
  constructor() {
    super("the host resolves to an address that is not public");
    this.name = "NotPublicError";
  }
}

/**
 * Purpose: the name lookup of a connection, which hands the socket only public addresses: when any address of
 * the host is not public, the connection fails with NotPublicError. The socket connects to the addresses checked
 * here and never looks the name up again.
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    const list = addresses as unknown as { address: string; family: number }[];
    if (list.length === 0 || !list.every((a) => publicAddress(a.address)))
      return callback(new NotPublicError() as NodeJS.ErrnoException, "", 0);
    if ((options as { all?: boolean }).all)
      return (callback as unknown as (e: null, a: typeof list) => void)(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
};

/** Statuses whose answers never have a body. */
const NO_BODY = new Set([101, 204, 205, 304]);

/**
 * Purpose: `fetch` for https addresses of public servers. Inputs: the address and, of `fetch`'s options, the
 * headers, `redirect` ("error" refuses a redirect, "manual" returns it; redirects are never followed) and
 * `signal`. Output: the answer as a `Response`, its body decompressed. Throws NotPublicError when the host
 * resolves inside a private network, a TypeError for other failures, and the signal's reason when it aborts.
 */
export const publicFetch: typeof fetch = (input, init) => fetchWith(publicLookup, {}, input, init);

/**
 * Purpose: `publicFetch` with the name lookup and extra connection options given (tests reach a local server
 * with them); everything else is the same.
 */
export const fetchWith = (
  lookupImpl: LookupFunction,
  extra: RequestOptions,
  input: Parameters<typeof fetch>[0],
  init: Parameters<typeof fetch>[1] = {},
): Promise<Response> =>
  new Promise<Response>((resolve, reject) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.protocol !== "https:" || isIP(url.hostname.replace(/^\[|\]$/g, "")))
      return reject(new NotPublicError());
    const signal = init.signal ?? undefined;
    if (signal?.aborted) return reject(signal.reason);
    const headers: Record<string, string> = { "Accept-Encoding": "gzip, deflate, br" };
    new Headers(init.headers).forEach((v, k) => (headers[k] = v));
    const req = request(
      url,
      { ...extra, method: "GET", headers, lookup: lookupImpl, agent: false },
      (res) => {
        const status = res.statusCode ?? 502;
        const out = new Headers();
        for (const [k, v] of Object.entries(res.headers))
          for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v]) out.append(k, one);
        if (status >= 300 && status < 400 && init.redirect !== "manual") {
          res.destroy();
          return reject(new TypeError("the server answered with a redirect"));
        }
        if (NO_BODY.has(status)) {
          res.resume();
          return resolve(new Response(null, { status, headers: out }));
        }
        const encoding = (res.headers["content-encoding"] ?? "").trim().toLowerCase();
        const decoder =
          encoding === "gzip" || encoding === "x-gzip"
            ? createGunzip()
            : encoding === "deflate"
              ? createInflate()
              : encoding === "br"
                ? createBrotliDecompress()
                : null;
        let body: Readable = res;
        if (decoder) {
          res.on("error", (e) => decoder.destroy(e));
          body = res.pipe(decoder);
          out.delete("content-encoding");
          out.delete("content-length");
        }
        // A reader that stops early (a size limit) ends the download.
        body.on("close", () => res.destroy());
        resolve(new Response(Readable.toWeb(body) as ReadableStream<Uint8Array>, { status, headers: out }));
      },
    );
    const abort = () => req.destroy(signal!.reason as Error);
    signal?.addEventListener("abort", abort, { once: true });
    req.on("close", () => signal?.removeEventListener("abort", abort));
    req.on("error", (e) =>
      reject(
        e instanceof NotPublicError || e === signal?.reason ? e : new TypeError("fetch failed", { cause: e }),
      ),
    );
    req.end();
  });

/** How long a host's checked addresses are trusted before they are looked up again. */
const RESOLVE_CACHE_MS = 5 * 60_000;

/**
 * Checks, before a request, that a host resolves to public addresses only, remembering good hosts for a while.
 * It gives the person a clear answer early; `publicFetch` checks again at the connection itself.
 */
export class PublicHosts {
  private readonly checked = new Map<string, number>();

  constructor(private readonly resolveImpl: (host: string) => Promise<string[]>) {}

  /**
   * Purpose: judge a host. Output: "ok", "unreachable" when its name cannot be looked up, or "not-public" when
   * any of its addresses lies inside a private network.
   */
  async check(host: string): Promise<"ok" | "unreachable" | "not-public"> {
    const at = this.checked.get(host);
    if (at !== undefined && Date.now() - at < RESOLVE_CACHE_MS) return "ok";
    let addresses: string[];
    try {
      addresses = await this.resolveImpl(host);
    } catch {
      return "unreachable";
    }
    if (addresses.length === 0 || !addresses.every(publicAddress)) return "not-public";
    if (this.checked.size > 1000) this.checked.clear();
    this.checked.set(host, Date.now());
    return "ok";
  }
}

/**
 * Purpose: an answer's body, stopping as soon as it passes `max` bytes (a huge answer is never held in full).
 * Output: the bytes, or null when the body is larger than `max`.
 */
export async function readLimited(res: Response, max: number): Promise<Buffer | null> {
  const length = Number(res.headers.get("content-length") ?? "0");
  if (length > max) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!res.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export { USER_AGENT };
