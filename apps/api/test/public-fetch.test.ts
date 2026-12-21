import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo, LookupFunction } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  fetchWith,
  NotPublicError,
  publicAddress,
  publicFetch,
  PublicHosts,
  publicLookup,
  readLimited,
} from "../src/gateway/public-fetch";

/** Whether openssl can make the test server's certificate here. */
function canMakeCertificate(): boolean {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("requests to public servers only (code review S2)", () => {
  it("refuses, at the connection, a name that resolves inside the server's network", async () => {
    await expect(
      new Promise((resolve, reject) =>
        publicLookup("localhost", {}, (err, address) => (err ? reject(err) : resolve(address))),
      ),
    ).rejects.toBeInstanceOf(NotPublicError);
    await expect(publicFetch("https://localhost/feed.json")).rejects.toBeInstanceOf(NotPublicError);
  });

  it("refuses IP addresses and plain http", async () => {
    await expect(publicFetch("https://127.0.0.1/")).rejects.toBeInstanceOf(NotPublicError);
    await expect(publicFetch("https://[::1]/")).rejects.toBeInstanceOf(NotPublicError);
    await expect(publicFetch("http://tiles.example.org/")).rejects.toBeInstanceOf(NotPublicError);
  });

  it("stops reading a body that passes its limit", async () => {
    expect((await readLimited(new Response("abc"), 10))?.toString()).toBe("abc");
    expect(await readLimited(new Response("x".repeat(5000)), 1000)).toBeNull();
    const declared = new Response("x", { headers: { "content-length": "5000" } });
    expect(await readLimited(declared, 1000)).toBeNull();
  });

  it("remembers checked hosts and tells unreachable from not public", async () => {
    let lookups = 0;
    const hosts = new PublicHosts(async (host) => {
      lookups++;
      if (host === "gone.example.org") throw new Error("ENOTFOUND");
      return host === "inside.example.org" ? ["93.184.215.14", "10.0.0.7"] : ["93.184.215.14"];
    });
    expect(await hosts.check("tiles.example.org")).toBe("ok");
    expect(await hosts.check("tiles.example.org")).toBe("ok");
    expect(lookups).toBe(1);
    expect(await hosts.check("inside.example.org")).toBe("not-public");
    expect(await hosts.check("gone.example.org")).toBe("unreachable");
  });
});

describe.skipIf(!canMakeCertificate())("answers of a server", () => {
  let server: Server;
  let dir: string;
  let base: string;
  /** Stands in for the public lookup: the test server listens on this machine. */
  const local: LookupFunction = (_host, options, callback) =>
    (options as { all?: boolean }).all
      ? (callback as unknown as (e: null, a: unknown[]) => void)(null, [{ address: "127.0.0.1", family: 4 }])
      : callback(null, "127.0.0.1", 4);
  const get = (path: string, init?: RequestInit) =>
    fetchWith(local, { rejectUnauthorized: false }, `${base}${path}`, init);

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "msl-public-fetch-"));
    execFileSync(
      "openssl",
      [
        ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=tiles.example.org"],
        ...["-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")],
      ],
      { stdio: "ignore" },
    );
    server = createServer(
      { key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) },
      (req, res) => {
        if (req.url === "/plain") {
          res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "max-age=60" });
          res.end(JSON.stringify({ agent: req.headers["user-agent"], accept: req.headers.accept }));
        } else if (req.url === "/gzip") {
          res.writeHead(200, { "Content-Type": "text/plain", "Content-Encoding": "gzip" });
          res.end(gzipSync("squeezed"));
        } else if (req.url === "/moved") {
          res.writeHead(302, { Location: "https://elsewhere.example.org/x" });
          res.end();
        } else if (req.url === "/nothing") {
          res.writeHead(204);
          res.end();
        } else if (req.url === "/big") {
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("x".repeat(200_000));
        } else if (req.url === "/slow") {
          // Never answers.
        } else {
          res.writeHead(404);
          res.end("no");
        }
      },
    );
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `https://tiles.example.org:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });

  it("returns status, headers and body, with the request's headers sent", async () => {
    const res = await get("/plain", {
      headers: { "User-Agent": "MobSimLab-test", Accept: "application/json" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("max-age=60");
    expect(await res.json()).toEqual({ agent: "MobSimLab-test", accept: "application/json" });
    expect((await get("/missing")).status).toBe(404);
    const empty = await get("/nothing");
    expect(empty.status).toBe(204);
    expect(empty.body).toBeNull();
  });

  it("unpacks a compressed body", async () => {
    const res = await get("/gzip");
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(await res.text()).toBe("squeezed");
  });

  it("never follows a redirect: refused, or handed back when asked for", async () => {
    await expect(get("/moved", { redirect: "error" })).rejects.toThrow("redirect");
    const res = await get("/moved", { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://elsewhere.example.org/x");
  });

  it("stops at a size limit and at a timeout", async () => {
    expect(await readLimited(await get("/big"), 1000)).toBeNull();
    await expect(get("/slow", { signal: AbortSignal.timeout(100) })).rejects.toMatchObject({
      name: "TimeoutError",
    });
  });
});

describe("addresses that lead back inside (code review 2026-12-21, M14)", () => {
  it("refuses IPv6 ranges that carry an IPv4 address or are not routed in public", () => {
    for (const ip of [
      "::127.0.0.1", // IPv4-compatible
      "::ffff:0:a00:1", // SIIT (10.0.0.1)
      "64:ff9b::a00:1", // NAT64 (10.0.0.1)
      "64:ff9b:1::a00:1", // local-use NAT64
      "2002:7f00:1::1", // 6to4 (127.0.0.1)
      "2001:0:4136:e378:8000:63bf:3fff:fdd2", // Teredo
      "2001:db8::1", // documentation
      "100::1", // discard-only
      "fec0::1", // site-local
      "192.0.2.1",
      "198.51.100.7",
      "203.0.113.9",
    ])
      expect(publicAddress(ip), ip).toBe(false);
  });

  it("still lets public addresses through", () => {
    for (const ip of [
      "2606:2800:21f:cb07:6820:80da:af6b:8b2c",
      "2a00:1450:4001:82a::200e",
      "::ffff:93.184.215.14",
    ])
      expect(publicAddress(ip), ip).toBe(true);
  });
});
