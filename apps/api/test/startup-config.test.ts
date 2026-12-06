import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env";
import { createApp, testConfig } from "./support/app";

/**
 * Start-up settings that are wrong make the app stop with a message, never run quietly in a broken way.
 *
 * - A secret file that is there but can't be read (wrong owner or mode) stops the start, naming the file. The
 *   OIDC client secret was once taken as "no secret", so the app ran as a public client and every sign-in
 *   failed at the provider (Authentik test, bug 1). The check makes every secret file the start-up reads
 *   unreadable in turn, so a secret added later is covered too.
 * - Whatever the public address, the trusted proxy list and the `X-Forwarded-Proto` header, a request is
 *   redirected only from http to https through a trusted proxy, never to the address it came from (Authentik
 *   test, bug 3: an endless 308 loop when the proxy was not in the list).
 */

const strong = (n = 44) => "Zx9!kQ2#vB7@mN4$pL6%tR8^yW3&cF5*hJ1(dS0)".repeat(3).slice(0, n);
const ENV = {
  MOBSIMLAB_PUBLIC_URL: "http://127.0.0.1:8080",
  MOBSIMLAB_DB_HOST: "postgres",
  MOBSIMLAB_SECRETS_DIR: "/s",
  MOBSIMLAB_LOCAL_MODE: "true",
  MOBSIMLAB_LISTEN_HOST: "127.0.0.1",
};
/** Every secret file there, with a strong value. */
const FILES: Record<string, string> = {
  "/s/db_app_password": strong(32),
  "/s/db_password": strong(32),
  "/s/master_key": strong(),
  "/s/session_secret": strong(),
  "/s/oidc_client_secret": strong(),
  "/s/local_launch_key": strong(),
};

/**
 * Secret files whose unreadable state is taken today as "not there": the start-up goes on without them. Each one is
 * an open bug found by this check and runs as an expected failure; once it is fixed the test fails, and the entry
 * must be removed so the fix stays guarded.
 */
const KNOWN_OPEN: Record<string, string> = {
  db_app_password:
    "An unreadable db_app_password is skipped and db_password is used instead, so the app connects with " +
    "the shared password without a word.",
  master_key:
    "An unreadable master_key counts as not given: the API makes its own key, and API keys and passwords " +
    "stored with the operator's key can no longer be read.",
  session_secret:
    "An unreadable session_secret counts as not given: a random key is made at each start, so CSRF tokens " +
    "end at every restart.",
};

/** Purpose: the secret files the start-up reads with every file there. */
function filesRead(): string[] {
  const read = new Set<string>();
  loadConfig(ENV, (p) => {
    read.add(p);
    const v = FILES[p];
    if (v === undefined) throw Object.assign(new Error(`ENOENT ${p}`), { code: "ENOENT" });
    return v;
  });
  return [...read].filter((p) => p.startsWith("/s/")).sort();
}

const denied = (file: string) => (p: string) => {
  if (p === file) throw Object.assign(new Error(`EACCES ${p}`), { code: "EACCES" });
  const v = FILES[p];
  if (v === undefined) throw Object.assign(new Error(`ENOENT ${p}`), { code: "ENOENT" });
  return v;
};

describe("start-up stops on a secret file it can't read", () => {
  const read = filesRead();

  it("reads the secret files (the scan works)", () => {
    for (const f of ["db_app_password", "oidc_client_secret", "local_launch_key"])
      expect(read).toContain(`/s/${f}`);
  });

  const cases = read.map((p) => p.slice(3));
  it.each(cases)("%s", (name) => {
    const run = () => expect(() => loadConfig(ENV, denied(`/s/${name}`))).toThrow(new RegExp(name));
    if (KNOWN_OPEN[name]) expect(run).toThrow();
    else run();
  });

  it("every secret listed as a known open bug is still read and still skipped", () => {
    for (const name of Object.keys(KNOWN_OPEN)) {
      expect(cases).toContain(name);
      expect(() => loadConfig(ENV, denied(`/s/${name}`))).not.toThrow();
    }
  });
});

describe("no redirect loop behind a proxy", () => {
  const publicUrls = ["http://plans.example.org", "https://plans.example.org"];
  const proxyLists: string[][] = [[], ["loopback"], ["10.9.8.7"]];
  const protos = [undefined, "http", "https"];

  it("redirects only http to https through a trusted proxy, and never to the same address", async () => {
    const wrong: string[] = [];
    for (const pub of publicUrls) {
      for (const trustedProxies of proxyLists) {
        const app = await createApp(testConfig({ publicUrl: new URL(pub), trustedProxies }));
        try {
          for (const proto of protos) {
            const req = request(app.getHttpServer()).get("/api/health");
            const res = proto ? await req.set("X-Forwarded-Proto", proto) : await req;
            // The address the client used, as the proxy saw it.
            const seen = `${proto ?? "http"}://plans.example.org/api/health`;
            const should = pub.startsWith("https") && trustedProxies.includes("loopback") && proto === "http";
            const what = `public ${pub}, trusted [${trustedProxies.join(", ")}], X-Forwarded-Proto ${proto ?? "none"}`;
            if (res.status === 308 && res.headers.location === seen) wrong.push(`${what}: redirect loop`);
            else if (should && res.status !== 308) wrong.push(`${what}: not sent to https (${res.status})`);
            else if (!should && res.status !== 200) wrong.push(`${what}: answered ${res.status}`);
          }
        } finally {
          await app.close();
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});
